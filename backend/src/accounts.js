import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { pool } from './db.js'

const scrypt = promisify(scryptCallback)
const SESSION_DAYS = 7
export const COOKIE = 'lastpair_session'

export async function hashPassword(password) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`
}

// Checked when the account does not exist, so that both cases take the same time.
const DECOY = await hashPassword(randomBytes(16).toString('hex'))

export async function verifyPassword(password, stored) {
  const [salt, hash] = (stored ?? DECOY).split(':')
  const same = timingSafeEqual(await scrypt(String(password), Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'))
  return same && Boolean(stored)
}

const digest = (token) => createHash('sha256').update(token).digest('hex')

export async function openSession(userId) {
  const token = randomBytes(32).toString('hex')
  await pool.query(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => ${SESSION_DAYS}))`, [digest(token), userId])
  return token
}

export const sessionCookie = { httpOnly: true, sameSite: 'lax', path: '/', maxAge: SESSION_DAYS * 86400000 }

export function readToken(req) {
  const found = (req.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))
  return found?.slice(COOKIE.length + 1)
}

export async function userOf(token) {
  if (!token) return undefined
  const sql = `SELECT u.id, u.email, u.address FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token_hash = $1 AND s.expires_at > now()`
  return (await pool.query(sql, [digest(token)])).rows[0]
}

export const closeSession = (token) => pool.query('DELETE FROM sessions WHERE token_hash = $1', [digest(token)])
export const closeOtherSessions = (userId, token) => pool.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, digest(token)])
export const purgeSessions = () => pool.query('DELETE FROM sessions WHERE expires_at < now()')

/** Returns the new user, or undefined when the address is already taken. */
export async function createUser({ email, password }) {
  const sql = `INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING
               RETURNING id, email, address`
  return (await pool.query(sql, [email, await hashPassword(password)])).rows[0]
}

export async function findLogin(email) {
  return (await pool.query('SELECT id, email, address, password_hash FROM users WHERE email = $1', [email])).rows[0]
}

export async function changePassword(userId, password) {
  await pool.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, await hashPassword(password)])
}

export async function saveAddress(userId, address) {
  await pool.query('UPDATE users SET address = $2 WHERE id = $1', [userId, address])
}

/** Buyers for a load test: no password, one session each. */
export async function createTestBuyers(count) {
  const batch = randomBytes(4).toString('hex')
  const tokens = Array.from({ length: count }, () => randomBytes(32).toString('hex'))
  await pool.query(
    `WITH t AS (SELECT * FROM unnest($1::text[]) WITH ORDINALITY AS x(hash, n)),
          u AS (INSERT INTO users (email) SELECT 'rush-' || $2::text || '-' || n || '@example.com' FROM t RETURNING id, email)
     INSERT INTO sessions (token_hash, user_id, expires_at)
     SELECT t.hash, u.id, now() + interval '1 hour' FROM t JOIN u ON u.email = 'rush-' || $2::text || '-' || t.n || '@example.com'`,
    [tokens.map(digest), batch])
  return tokens
}
