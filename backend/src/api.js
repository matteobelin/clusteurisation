import { createApp } from './app.js'
import { config } from './config.js'
import { pool } from './db.js'
import { log } from './log.js'
import { CHANNEL, newRedis } from './redis.js'

const events = new Set()
const state = { stopping: false }
const redis = newRedis()
const subscriber = newRedis()

redis.connect().catch(() => {})
subscriber.connect()
  .then(() => subscriber.subscribe(CHANNEL, (id) => events.forEach((res) => res.write(`data: ${id}\n\n`))))
  .catch((err) => log.warn({ err: err.message }, 'live updates unavailable'))
setInterval(() => events.forEach((res) => res.write(': ping\n\n')), 15000).unref()

const server = createApp({ redis, events, state }).listen(config.port, () => log.info({ port: config.port }, 'api started'))

async function stop(signal) {
  if (state.stopping) return
  state.stopping = true
  log.info({ signal }, 'draining')
  await new Promise((r) => setTimeout(r, config.shutdownDelayMs))
  events.forEach((res) => res.end())
  server.close(async () => {
    redis.destroy()
    subscriber.destroy()
    await pool.end()
    log.info('api stopped')
    process.exit(0)
  })
  server.closeIdleConnections()
}
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))
