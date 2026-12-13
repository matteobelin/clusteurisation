import { config } from './config.js'
import { pool, transaction } from './db.js'

export class OrderRefused extends Error {
  constructor(code, status = 409) {
    super(code)
    this.code = code
    this.status = status
  }
}

export const isId = (id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

export async function listDrops() {
  return (await pool.query('SELECT * FROM drops ORDER BY opens_at, id')).rows
}

export async function createDrop(d) {
  const sql = `INSERT INTO drops (name, description, color, price_cents, stock, remaining, opens_at)
               VALUES ($1, $2, $3, $4, $5, $5, $6) RETURNING *`
  return (await pool.query(sql, [d.name, d.description, d.color, d.price_cents, d.stock, d.opens_at])).rows[0]
}

/**
 * Reserves one pair for a limited time. The conditional UPDATE is what prevents overselling.
 * A buyer who already holds a reservation gets it back.
 */
export async function reserve(dropId, userId, size) {
  const held = await pool.query(
    `SELECT id, status, expires_at FROM orders WHERE drop_id = $1 AND user_id = $2 AND status IN ('reserved', 'pending', 'paid')`, [dropId, userId])
  if (held.rows[0]) {
    if (held.rows[0].status === 'paid') throw new OrderRefused('already_ordered')
    await pool.query(`UPDATE orders SET size = $2 WHERE id = $1 AND status = 'reserved'`, [held.rows[0].id, size])
    return { ...held.rows[0], resumed: true }
  }
  try {
    return await transaction(async (tx) => {
      const taken = await tx.query(
        'UPDATE drops SET remaining = remaining - 1 WHERE id = $1 AND remaining > 0 AND opens_at <= now() RETURNING price_cents', [dropId])
      if (taken.rowCount === 0) {
        const { rows } = await tx.query('SELECT opens_at > now() AS upcoming FROM drops WHERE id = $1', [dropId])
        if (rows.length === 0) throw new OrderRefused('drop_not_found', 404)
        throw new OrderRefused(rows[0].upcoming ? 'drop_not_open' : 'sold_out')
      }
      const { rows } = await tx.query(
        `INSERT INTO orders (drop_id, user_id, price_cents, size, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
         RETURNING id, status, expires_at`,
        [dropId, userId, taken.rows[0].price_cents, size, config.reservationSeconds])
      return rows[0]
    })
  } catch (err) {
    if (err.code === '23505') throw new OrderRefused('already_ordered')
    throw err
  }
}

// The steps of the checkout. Each one returns undefined when the reservation is no longer active.
const LIVE = `id = $1 AND user_id = $2 AND status = 'reserved' AND expires_at > now()`
const step = async (id, userId, set, values) =>
  (await pool.query(`UPDATE orders SET ${set} WHERE ${LIVE} RETURNING id, status`, [id, userId, ...values])).rows[0]

export const setAddress = (id, userId, address) => step(id, userId, 'address = $3', [address])
export const setDelivery = (id, userId, delivery, cents) => step(id, userId, 'delivery = $3, shipping_cents = $4', [delivery, cents])

export async function createCardToken(userId, { outcome, last4 }) {
  return (await pool.query('INSERT INTO card_tokens (user_id, outcome, last4) VALUES ($1, $2, $3) RETURNING id', [userId, outcome, last4])).rows[0].id
}
export const purgeCardTokens = () => pool.query('DELETE FROM card_tokens WHERE expires_at < now()')

/** Sends a complete order to payment. The card token is used only if the order can be paid. */
export async function submitOrder(id, userId, token) {
  try {
    return await transaction(async (tx) => {
      const card = (await tx.query(
        `UPDATE card_tokens SET used_at = now() WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING outcome, last4`,
        [token, userId])).rows[0]
      if (!card) throw new OrderRefused('card_token_invalid', 422)
      const { rows } = await tx.query(
        `UPDATE orders SET status = 'pending', payment = $3, card_last4 = $4, payment_error = NULL, payment_code = NULL, submitted_at = now()
         WHERE ${LIVE} AND address IS NOT NULL AND delivery IS NOT NULL RETURNING id, status`, [id, userId, card.outcome, card.last4])
      if (!rows[0]) throw new OrderRefused('reservation_lost')
      return rows[0]
    })
  } catch (err) {
    if (err instanceof OrderRefused && err.code === 'reservation_lost') return undefined
    throw err
  }
}

const ORDER = `SELECT o.id, o.number, o.status, o.price_cents, o.shipping_cents, o.delivery, o.size, o.address,
  o.card_last4, o.payment_code, o.payment_error, o.created_at, o.expires_at, o.settled_at, d.id AS drop_id, d.name AS drop_name, d.color
  FROM orders o JOIN drops d ON d.id = o.drop_id`

/** An order of this user only: someone else's order is "not found". */
export async function getOrder(id, userId) {
  if (!isId(id)) return undefined
  return (await pool.query(`${ORDER} WHERE o.id = $1 AND o.user_id = $2`, [id, userId])).rows[0]
}

export async function listOrders(userId) {
  return (await pool.query(`${ORDER} WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [userId])).rows
}

/** Gives the pair of a reservation back. Returns false when there was nothing to give back. */
export async function cancelOrder(id, userId) {
  return transaction(async (tx) => {
    const { rows } = await tx.query(
      `UPDATE orders SET status = 'cancelled', settled_at = now() WHERE id = $1 AND user_id = $2 AND status = 'reserved' RETURNING drop_id`, [id, userId])
    if (rows.length === 0) return false
    await tx.query('UPDATE drops SET remaining = remaining + 1 WHERE id = $1', [rows[0].drop_id])
    return true
  })
}

/** Puts the pairs of abandoned checkouts back on sale. Returns the drops that changed. */
export async function releaseExpired() {
  const sql = `WITH e AS (
      UPDATE orders SET status = 'expired', settled_at = now() WHERE id IN (
        SELECT id FROM orders WHERE status = 'reserved' AND expires_at < now() LIMIT 500 FOR UPDATE SKIP LOCKED)
      RETURNING drop_id),
    c AS (SELECT drop_id, count(*)::int AS n FROM e GROUP BY drop_id)
    UPDATE drops SET remaining = remaining + c.n FROM c WHERE drops.id = c.drop_id RETURNING drops.id`
  return (await transaction((tx) => tx.query(sql))).rows.map((r) => r.id)
}

export async function paymentOf(id) {
  return (await pool.query(`SELECT payment FROM orders WHERE id = $1 AND status = 'pending'`, [id])).rows[0]?.payment
}

/**
 * Records the answer of the payment provider, once, even if the order is delivered twice.
 * A refusal keeps the pair reserved for at least two minutes, to try another card,
 * unless it is final: the order is cancelled and the pair goes back on sale.
 */
export async function settleOrder(id, { code = '00', error = null, final = false } = {}) {
  if (!error) {
    const sql = `UPDATE orders SET status = 'paid', settled_at = now(), payment_code = $2 WHERE id = $1 AND status = 'pending'`
    return (await pool.query(sql, [id, code])).rowCount === 1
  }
  if (!final) {
    const sql = `UPDATE orders SET status = 'reserved', payment_code = $2, payment_error = $3,
      expires_at = greatest(expires_at, now() + interval '2 minutes') WHERE id = $1 AND status = 'pending'`
    return (await pool.query(sql, [id, code, error])).rowCount === 1
  }
  return transaction(async (tx) => {
    const { rows } = await tx.query(
      `UPDATE orders SET status = 'cancelled', settled_at = now(), payment_code = $2, payment_error = $3
       WHERE id = $1 AND status = 'pending' RETURNING drop_id`, [id, code, error])
    if (rows.length === 0) return false
    await tx.query('UPDATE drops SET remaining = remaining + 1 WHERE id = $1', [rows[0].drop_id])
    return true
  })
}

export async function stalePendingOrders(seconds) {
  const sql = `SELECT id FROM orders WHERE status = 'pending' AND submitted_at < now() - make_interval(secs => $1) ORDER BY submitted_at LIMIT 500`
  return (await pool.query(sql, [seconds])).rows.map((r) => r.id)
}

/** Live state for the monitoring (/metrics): the most recent drops and the payment backlog. */
export async function liveStats(drops = 10) {
  const n = (status) => `count(o.id) FILTER (WHERE o.status = '${status}')::int AS ${status}`
  const recent = await pool.query(
    `SELECT d.id, d.name, d.stock, d.remaining, ${['reserved', 'pending', 'paid'].map(n).join(', ')}
     FROM drops d LEFT JOIN orders o ON o.drop_id = d.id GROUP BY d.id ORDER BY d.id DESC LIMIT $1`, [drops])
  const backlog = await pool.query(
    `SELECT count(*)::int AS pending, coalesce(extract(epoch FROM now() - min(submitted_at)), 0)::float AS oldest
     FROM orders WHERE status = 'pending'`)
  return { drops: recent.rows, ...backlog.rows[0] }
}

/** Invariant of the whole application: stock = remaining + reserved + pending + paid. */
export async function audit() {
  const n = (status) => `count(o.id) FILTER (WHERE o.status = '${status}')::int AS ${status}`
  const sql = `SELECT d.id, d.name, d.stock, d.remaining, ${['reserved', 'pending', 'paid', 'expired', 'cancelled'].map(n).join(', ')}
    FROM drops d LEFT JOIN orders o ON o.drop_id = d.id GROUP BY d.id ORDER BY d.id`
  const { rows } = await pool.query(sql)
  return rows.map((r) => ({ ...r, consistent: r.stock === r.remaining + r.reserved + r.pending + r.paid }))
}
