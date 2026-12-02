import { pool } from './db.js'
import { log } from './log.js'
import { createDrop } from './store.js'

const minutes = (n) => new Date(Date.now() + n * 60000)
const DROPS = [
  { name: 'Aurora 01', description: 'Maille boréale, semelle translucide.', color: '#1f7a5c', price_cents: 18900, stock: 100, opens_at: minutes(-5) },
  { name: 'Tarmac GT', description: 'Cuir noir et gomme brute, série atelier.', color: '#4a3444', price_cents: 15900, stock: 40, opens_at: minutes(10) },
  { name: 'Lagune Low', description: 'Toile recyclée, teinte lagon.', color: '#4d86ff', price_cents: 12900, stock: 60, opens_at: minutes(120) },
]

// Demonstration data, only in an empty database.
try {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM drops')
  if (rows[0].n === 0) for (const drop of DROPS) await createDrop(drop)
  log.info({ existing: rows[0].n }, 'seed done')
} catch (err) {
  log.error({ err: err.message }, 'seed failed')
  process.exitCode = 1
} finally {
  await pool.end()
}
