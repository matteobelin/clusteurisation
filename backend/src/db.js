import pg from 'pg'
import { config } from './config.js'
import { log } from './log.js'

export const pool = new pg.Pool({ ...config.db, max: 10, connectionTimeoutMillis: 3000 })
pool.on('error', (err) => log.error({ err: err.message }, 'idle database client error'))

/** Runs `work` in a transaction. A deadlock is safe to retry: nothing was written. */
export async function transaction(work, attempts = 3) {
  try {
    return await once(work)
  } catch (err) {
    if (err.code === '40P01' && attempts > 1) return transaction(work, attempts - 1)
    throw err
  }
}

async function once(work) {
  const client = await pool.connect()
  // A connection lost mid-transaction must not crash the process.
  const onError = (err) => log.error({ err: err.message }, 'database connection lost')
  client.on('error', onError)
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.off('error', onError)
    client.release()
  }
}
