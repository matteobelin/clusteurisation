// Needs PostgreSQL and Redis (DB_* and REDIS_* variables), without a worker. Adds test data: use a dedicated database.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { COOKIE, createTestBuyers } from '../../src/accounts.js'
import { createApp } from '../../src/app.js'
import { pool } from '../../src/db.js'
import { migrate } from '../../src/migrate.js'
import { OUTCOMES, TEST_PREFIX, luhn } from '../../src/payment.js'
import { newRedis } from '../../src/redis.js'
import { audit, createDrop, releaseExpired, settleOrder } from '../../src/store.js'

const redis = newRedis()
let server
let url
const newDrop = (over = {}) => createDrop({ name: 'Test', description: '', color: '#000000', price_cents: 100, stock: 10, opens_at: new Date(Date.now() - 1000), ...over })
const call = (method, path, token, body) => fetch(`${url}${path}`, {
  method, headers: { 'content-type': 'application/json', cookie: `${COOKIE}=${token}` }, body: body && JSON.stringify(body),
})
const reserve = (drop, token) => call('POST', `/api/drops/${drop.id}/orders`, token, { size: 42 })
const row = async (drop) => (await audit()).find((r) => r.id === drop.id)
const address = { name: 'Ada', street: '1 rue du Port', zip: '44000', city: 'Nantes' }
const step = (method, id, name, token, body) => call(method, `/api/orders/${id}/${name}`, token, body)
const fill = async (id, token) => {
  assert.equal((await step('PUT', id, 'address', token, { address, save: true })).status, 200)
  assert.equal((await step('PUT', id, 'delivery', token, { delivery: 'express' })).status, 200)
}
const digits = TEST_PREFIX.padEnd(15, '0')
const card = { number: digits + [...'0123456789'].find((d) => luhn(digits + d)), expiry: '12/99', cvc: OUTCOMES.approved.cvc, holder: 'Ada Martin' }
const tokenize = async (token, over) => (await (await call('POST', '/api/provider/tokens', token, { ...card, ...over })).json()).token
const pay = async (id, token, over) => step('POST', id, 'pay', token, { token: await tokenize(token, over) })

before(async () => {
  await migrate()
  await redis.connect()
  server = createApp({ redis }).listen(0)
  url = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  server.close()
  server.closeAllConnections()
  redis.destroy()
  await pool.end()
})

test('200 buyers, 50 pairs: exactly 50 reservations', async () => {
  const drop = await newDrop({ stock: 50 })
  const tokens = await createTestBuyers(200)
  const answers = await Promise.all(tokens.map((t) => reserve(drop, t)))
  assert.equal(answers.filter((r) => r.status === 201).length, 50)
  assert.equal(answers.filter((r) => r.status === 409).length, 150)
  const r = await row(drop)
  assert.equal(r.remaining, 0)
  assert.ok(r.consistent)
})

test('the same buyer clicking 20 times at once holds one pair', async () => {
  const drop = await newDrop()
  const [token] = await createTestBuyers(1)
  await Promise.all(Array.from({ length: 20 }, () => reserve(drop, token)))
  assert.equal((await row(drop)).remaining, 9)
})

test('a visitor cannot reserve', async () => {
  assert.equal((await reserve(await newDrop(), 'nobody')).status, 401)
})

test('a drop that is not open refuses reservations', async () => {
  const [token] = await createTestBuyers(1)
  const res = await reserve(await newDrop({ opens_at: new Date(Date.now() + 60000) }), token)
  assert.equal((await res.json()).error, 'drop_not_open')
})

test('checkout: refused payment, second try, then paid', async () => {
  const drop = await newDrop()
  const [token] = await createTestBuyers(1)
  const { id } = await (await reserve(drop, token)).json()
  const submit = () => pay(id, token)
  assert.equal((await submit()).status, 409, 'no payment before the address and the delivery')
  await fill(id, token)
  const read = async () => (await call('GET', `/api/orders/${id}`, token)).json()
  assert.equal((await submit()).status, 202)
  assert.equal((await submit()).status, 409)
  assert.equal(await settleOrder(id, { code: '51', error: 'insufficient_funds' }), true)
  assert.equal((await read()).payment_error, 'insufficient_funds')
  assert.equal((await submit()).status, 202)
  assert.equal(await settleOrder(id), true)
  assert.equal(await settleOrder(id), false)
  const order = await read()
  assert.equal(order.status, 'paid')
  assert.equal(order.payment_code, '00')
  assert.equal(order.card_last4, card.number.slice(-4))
  assert.equal(order.shipping_cents, 990)
  assert.equal((await reserve(drop, token)).status, 409)
  assert.ok((await row(drop)).consistent)
})

// Protège l'invariant du drop : une paire remise en vente ne peut être vendue qu'une fois
test('a pair given back goes to exactly one of the buyers rushing for it', async () => {
  const drop = await newDrop({ stock: 1 })
  const [first, ...others] = await createTestBuyers(21)
  const { id } = await (await reserve(drop, first)).json()
  assert.equal((await reserve(drop, others[0])).status, 409, 'sold out while the pair is held')
  assert.equal((await call('POST', `/api/orders/${id}/cancel`, first)).status, 204)
  const answers = await Promise.all(others.map((t) => reserve(drop, t)))
  assert.equal(answers.filter((r) => r.status === 201).length, 1)
  assert.equal(answers.filter((r) => r.status === 409).length, 19)
  const r = await row(drop)
  assert.equal(r.remaining, 0)
  assert.ok(r.consistent)
})

test('a paid order cannot be cancelled: its pair never goes back on sale', async () => {
  const drop = await newDrop({ stock: 1 })
  const [buyer, other] = await createTestBuyers(2)
  const { id } = await (await reserve(drop, buyer)).json()
  await fill(id, buyer)
  assert.equal((await pay(id, buyer)).status, 202)
  assert.equal((await call('POST', `/api/orders/${id}/cancel`, buyer)).status, 409, 'not while the payment is pending')
  assert.equal(await settleOrder(id), true)
  assert.equal((await call('POST', `/api/orders/${id}/cancel`, buyer)).status, 409, 'not once paid')
  assert.equal((await reserve(drop, other)).status, 409)
  const r = await row(drop)
  assert.equal(r.remaining, 0)
  assert.ok(r.consistent)
})

test('the size is required, and can be changed while the pair is held', async () => {
  const drop = await newDrop()
  const [token] = await createTestBuyers(1)
  const ask = (size) => call('POST', `/api/drops/${drop.id}/orders`, token, { size })
  assert.equal((await ask(12)).status, 400)
  const { id } = await (await ask(41)).json()
  assert.equal((await ask(43)).status, 200)
  assert.equal((await (await call('GET', `/api/orders/${id}`, token)).json()).size, 43)
  assert.equal((await row(drop)).remaining, 9)
})

test('a final refusal cancels the order and gives the pair back, once', async () => {
  const drop = await newDrop({ stock: 1 })
  const [token] = await createTestBuyers(1)
  const { id } = await (await reserve(drop, token)).json()
  await fill(id, token)
  assert.equal((await pay(id, token, { cvc: OUTCOMES.stolen_card.cvc })).status, 202)
  const answer = { code: '43', error: 'stolen_card', final: true }
  assert.equal(await settleOrder(id, answer), true)
  assert.equal(await settleOrder(id, answer), false)
  const r = await row(drop)
  assert.equal(r.remaining, 1)
  assert.equal(r.cancelled, 1)
  assert.ok(r.consistent)
})

test('a card token is personal, single-use, and not spent when the order cannot be paid', async () => {
  const drop = await newDrop()
  const [a, b] = await createTestBuyers(2)
  const { id } = await (await reserve(drop, a)).json()
  const mine = await tokenize(a)
  const use = (token) => step('POST', id, 'pay', a, { token })
  assert.equal((await use(mine)).status, 409, 'address and delivery are missing')
  await fill(id, a)
  assert.equal((await use(await tokenize(b))).status, 422)
  assert.equal((await use(mine)).status, 202)
  await settleOrder(id, { code: '05', error: 'do_not_honor' })
  assert.equal((await use(mine)).status, 422)
})

test('an invalid card is refused field by field, and nothing of it is stored', async () => {
  const [token] = await createTestBuyers(1)
  const res = await call('POST', '/api/provider/tokens', token, { ...card, cvc: '1', expiry: '01/20' })
  assert.equal(res.status, 422)
  assert.deepEqual((await res.json()).fields, { cvc: 'invalid', expiry: 'expired' })
  await tokenize(token)
  const { rows } = await pool.query('SELECT row_to_json(t)::text AS t FROM card_tokens t')
  assert.ok(rows.every((r) => !r.t.includes(card.number)))
})

test('nobody else can fill or pay an order', async () => {
  const drop = await newDrop()
  const [a, b] = await createTestBuyers(2)
  const { id } = await (await reserve(drop, a)).json()
  assert.equal((await step('PUT', id, 'address', b, { address })).status, 409)
  await fill(id, a)
  assert.equal((await pay(id, b)).status, 409)
})

test('an abandoned or cancelled reservation gives the pair back, once', async () => {
  const drop = await newDrop({ stock: 2 })
  const [a, b] = await createTestBuyers(2)
  const first = await (await reserve(drop, a)).json()
  const second = await (await reserve(drop, b)).json()
  await pool.query(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = $1`, [first.id])
  assert.equal((await step('PUT', first.id, 'address', a, { address })).status, 409)
  await Promise.all([releaseExpired(), releaseExpired()])
  const cancel = (token) => call('POST', `/api/orders/${second.id}/cancel`, token)
  assert.equal((await cancel(a)).status, 409)
  assert.equal((await cancel(b)).status, 204)
  assert.equal((await cancel(b)).status, 409)
  const r = await row(drop)
  assert.equal(r.remaining, 2)
  assert.ok(r.consistent)
})

test('account: register, sign out, sign in, change password', async () => {
  const email = `${randomUUID()}@example.com`
  const [first, second] = [randomUUID(), randomUUID()]
  const send = (path, body, cookie = '') => fetch(`${url}/api/account/${path}`, {
    method: path === 'password' ? 'PUT' : 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
  })
  const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0]
  const registered = await send('register', { email, password: first })
  assert.equal(registered.status, 201)
  assert.match(registered.headers.get('set-cookie'), /HttpOnly/)
  assert.equal((await send('register', { email, password: first })).status, 409)
  const cookie = cookieOf(registered)
  await send('logout', {}, cookie)
  assert.equal(await (await fetch(`${url}/api/account`, { headers: { cookie } })).json(), null)
  assert.equal((await send('login', { email, password: second })).status, 401)
  const login = await send('login', { email: email.toUpperCase(), password: first })
  assert.equal(login.status, 200)
  assert.equal((await send('password', { current: first, password: second }, cookieOf(login))).status, 204)
  assert.equal((await send('login', { email, password: first })).status, 401)
})

test('repeated wrong passwords are slowed down', async () => {
  const body = JSON.stringify({ email: `${randomUUID()}@example.com`, password: 'x' })
  let status
  for (let i = 0; i < 11; i++) status = (await fetch(`${url}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status
  assert.equal(status, 429)
})

test('administration requires the token', async () => {
  assert.equal((await fetch(`${url}/api/admin/audit`)).status, 401)
})

// Sécurité : défauts corrigés (voir docs/securite/application.md)
test('a buyer cannot read the order of another buyer', async () => {
  const drop = await newDrop()
  const [owner, other] = await createTestBuyers(2)
  const order = await (await reserve(drop, owner)).json()
  assert.equal((await call('GET', `/api/orders/${order.id}`, owner)).status, 200)
  const res = await call('GET', `/api/orders/${order.id}`, other)
  assert.equal(res.status, 404)
  assert.deepEqual(await res.json(), { error: 'order_not_found' })
})

test('the old default admin token is refused', async () => {
  assert.equal((await fetch(`${url}/api/admin/audit`, { headers: { 'x-admin-token': 'admin' } })).status, 401)
})

test('errors do not leak internals to the client', async () => {
  const res = await fetch(`${url}/api/account/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":' })
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { error: 'bad_request' })
  assert.equal(res.headers.get('x-powered-by'), null)
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

// Module M1 : l'état métier est lisible par Prometheus
test('metrics expose the drop state and the payment backlog', async () => {
  const drop = await newDrop({ stock: 3 })
  const [buyer] = await createTestBuyers(1)
  assert.equal((await reserve(drop, buyer)).status, 201)
  const body = await (await fetch(`${url}/metrics`)).text()
  const line = (state) => new RegExp(`lastpair_drop_pairs\\{drop="${drop.id} · Test",state="${state}"\\} (\\d+)`)
  assert.equal(body.match(line('remaining'))?.[1], '2')
  assert.equal(body.match(line('reserved'))?.[1], '1')
  assert.match(body, /lastpair_payments_pending \d+/)
  assert.match(body, /lastpair_payment_oldest_pending_seconds [\d.]+/)
  assert.match(body, /lastpair_queue_length \d+/)
  assert.match(body, /lastpair_metrics_source_up\{source="database"\} 1/)
})
