import { readFile, readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { pool } from './db.js'
import { log } from './log.js'

const FOLDER = new URL('../migrations/', import.meta.url)

/** Applies the missing migrations, in order. The advisory lock lets several replicas start together. */
export async function migrate() {
  const client = await pool.connect()
  try {
    await client.query('SELECT pg_advisory_lock(4242)')
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())')
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name))
    const files = (await readdir(FOLDER)).filter((f) => f.endsWith('.sql')).sort()
    for (const name of files.filter((f) => !done.has(f))) {
      await client.query('BEGIN')
      try {
        await client.query(await readFile(new URL(name, FOLDER), 'utf8'))
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
        await client.query('COMMIT')
      } catch (err) {
        await client.query('ROLLBACK')
        throw err
      }
      log.info({ name }, 'migration applied')
    }
  } finally {
    client.release(true) // closing the connection releases the lock
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await migrate()
    log.info('database up to date')
  } catch (err) {
    log.error({ err: err.message }, 'migration failed')
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}
