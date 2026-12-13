import http from 'node:http'
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client'
import { config } from './config.js'
import { pool } from './db.js'
import { log } from './log.js'
import { CACHE, CHANNEL, QUEUE, newRedis } from './redis.js'
import { purgeSessions } from './accounts.js'
import { OUTCOMES } from './payment.js'
import { paymentOf, purgeCardTokens, releaseExpired, settleOrder, stalePendingOrders } from './store.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const redis = newRedis()
const blocking = newRedis()
const inFlight = new Set()
let running = true

// Métriques du worker, lues par Prometheus sur :9464/metrics (réseau interne seulement, pas de route Traefik)
const registry = new Registry()
collectDefaultMetrics({ register: registry })
const payments = new Counter({ name: 'lastpair_payments_total', help: 'Payments handled by the worker, by result', labelNames: ['result'], registers: [registry] })
const paymentDuration = new Histogram({ name: 'lastpair_payment_duration_seconds', help: 'Time to settle one payment', buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10], registers: [registry] })
const metrics = http.createServer(async (req, res) => {
  if (req.url !== '/metrics') return res.writeHead(404).end()
  res.setHeader('content-type', registry.contentType)
  res.end(await registry.metrics())
}).listen(config.metricsPort)

/** Answer of the simulated payment provider. */
async function pay(outcome) {
  const { code, final, delayMs } = OUTCOMES[outcome] ?? OUTCOMES.do_not_honor
  await sleep(delayMs ?? config.paymentDelayMs)
  if (outcome !== 'approved') return { code, final, error: outcome }
  return Math.random() < config.paymentFailureRate ? { code: OUTCOMES.issuer_unavailable.code, error: 'issuer_unavailable' } : { code }
}

async function announce(what) {
  await redis.del(CACHE).catch(() => {})
  await redis.publish(CHANNEL, what).catch(() => {})
}

async function handle(id) {
  const end = paymentDuration.startTimer()
  const outcome = await paymentOf(id)
  if (!outcome) {
    payments.inc({ result: 'already_settled' })
    return log.info({ id }, 'order already settled')
  }
  const result = await pay(outcome)
  if (!(await settleOrder(id, result))) {
    payments.inc({ result: 'already_settled' })
    return log.info({ id }, 'order already settled')
  }
  payments.inc({ result: result.error ? 'refused' : 'paid' })
  end()
  log.info({ id, code: result.code, error: result.error }, result.error ? 'payment refused' : 'order paid')
  await announce('settled')
}

async function consume() {
  while (running) {
    try {
      const item = await blocking.brPop(QUEUE, 2)
      if (!item) continue
      const work = handle(item.element).catch((err) => {
        payments.inc({ result: 'postponed' })
        log.warn({ err: err.message }, 'payment postponed')
      }).finally(() => inFlight.delete(work))
      inFlight.add(work)
      if (inFlight.size >= config.paymentConcurrency) await Promise.race(inFlight)
    } catch (err) {
      if (running) log.warn({ err: err.message }, 'worker waiting')
      await sleep(1000)
    }
  }
}

/** Abandoned checkouts give their pair back. */
async function release() {
  while (running) {
    await sleep(2000)
    try {
      const drops = await releaseExpired()
      if (drops.length) {
        log.info({ drops }, 'expired reservations released')
        await announce('released')
      }
      await purgeSessions()
      await purgeCardTokens()
    } catch (err) {
      log.warn({ err: err.message }, 'release postponed')
    }
  }
}

/** Orders lost between the database and the queue (crash, Redis restart) are found here. */
async function recover() {
  while (running) {
    await sleep(5000)
    try {
      for (const id of await stalePendingOrders(30)) {
        if (!running) break
        await handle(id)
      }
    } catch (err) {
      log.warn({ err: err.message }, 'recovery postponed')
    }
  }
}

async function stop(signal) {
  log.info({ signal }, 'worker finishing its current orders')
  running = false
}
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('SIGINT', () => stop('SIGINT'))

redis.connect().catch(() => {})
blocking.connect().catch(() => {})
log.info('worker started')
recover()
release()
await consume()
await Promise.all(inFlight)
metrics.close()
redis.destroy()
blocking.destroy()
await pool.end()
log.info('worker stopped')
process.exit(0)
