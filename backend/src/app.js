import express from 'express'
import os from 'node:os'
import { timingSafeEqual } from 'node:crypto'
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client'
import { config } from './config.js'
import { log } from './log.js'
import { pool } from './db.js'
import { CACHE, CHANNEL, QUEUE } from './redis.js'
import { SIZES, normalizeEmail, parseAddress, parseDrop, parseRegistration, presentDrop, shippingCents, validPassword } from './domain.js'
import { readCard } from './payment.js'
import * as accounts from './accounts.js'
import * as store from './store.js'

/** Express application. `events` is the set of open live-stock connections of this replica. */
export function createApp({ redis, events = new Set(), state = { stopping: false } }) {
  const app = express()
  const registry = new Registry()
  collectDefaultMetrics({ register: registry })
  const duration = new Histogram({ name: 'http_request_duration_seconds', help: 'HTTP request duration', labelNames: ['method', 'route', 'status'], registers: [registry] })
  const orders = new Counter({ name: 'lastpair_orders_total', help: 'Orders by result', labelNames: ['result'], registers: [registry] })
  // État métier, relu en base et dans Redis à chaque collecte (toutes les répliques donnent la même
  // valeur : dans Prometheus, prendre max() et non sum()).
  const gauge = (name, help, labelNames = []) => new Gauge({ name, help, labelNames, registers: [registry] })
  const pairs = gauge('lastpair_drop_pairs', 'Pairs of the 10 most recent drops, by state', ['drop', 'state'])
  const pending = gauge('lastpair_payments_pending', 'Orders submitted and waiting for the payment worker')
  const oldest = gauge('lastpair_payment_oldest_pending_seconds', 'Age of the oldest order waiting for payment')
  const queue = gauge('lastpair_queue_length', 'Orders waiting in the Redis payment queue')
  const sourceUp = gauge('lastpair_metrics_source_up', 'Business metrics could be read from this source', ['source'])
  async function refreshBusinessMetrics() {
    try {
      const live = await store.liveStats()
      pairs.reset()
      for (const d of live.drops) {
        for (const state of ['remaining', 'reserved', 'pending', 'paid']) pairs.set({ drop: `${d.id} · ${d.name}`, state }, d[state])
      }
      pending.set(live.pending)
      oldest.set(live.oldest)
      sourceUp.set({ source: 'database' }, 1)
    } catch {
      sourceUp.set({ source: 'database' }, 0)
    }
    try {
      queue.set(await redis.lLen(QUEUE))
      sourceUp.set({ source: 'redis' }, 1)
    } catch {
      sourceUp.set({ source: 'redis' }, 0)
    }
  }

  // Sécurité : pas de bannière « X-Powered-By: Express » qui annonce la technologie aux attaquants
  app.disable('x-powered-by')
  // Sécurité : plus de cors() ouvert à toutes les origines. Le front appelle l'API sur la même origine
  // (nginx en production, proxy de Vite en développement) : aucun autre site n'a à l'appeler.
  app.use(express.json())
  app.use((req, res, next) => {
    const end = duration.startTimer()
    res.on('finish', () => end({ method: req.method, route: req.route?.path ?? 'other', status: res.statusCode }))
    next()
  })

  // Redis is an accelerator here: if it is down, the shop stays open.
  const quietly = async (work) => {
    try {
      return await work()
    } catch (err) {
      log.warn({ err: err.message }, 'redis unavailable')
      return undefined
    }
  }
  const changed = (dropId) => quietly(async () => {
    await redis.del(CACHE)
    await redis.publish(CHANNEL, String(dropId))
  })

  app.get('/api/drops', async (req, res) => {
    let drops = await quietly(async () => JSON.parse(await redis.get(CACHE)))
    res.set('X-Cache', drops ? 'hit' : 'miss')
    if (!drops) {
      drops = await store.listDrops()
      await quietly(() => redis.set(CACHE, JSON.stringify(drops), { EX: 2 }))
    }
    res.json(drops.map((d) => presentDrop(d)))
  })

  // Accounts
  const profile = (u) => ({ email: u.email, address: u.address })
  const startSession = async (res, user) =>
    res.cookie(accounts.COOKIE, await accounts.openSession(user.id), { ...accounts.sessionCookie, secure: config.cookieSecure })
  const signedIn = async (req, res, next) => {
    req.token = accounts.readToken(req)
    req.user = await accounts.userOf(req.token)
    if (!req.user) return res.status(401).json({ error: 'not_signed_in' })
    next()
  }
  // Counted in Redis, so that the limit is shared by all replicas.
  const tooMany = async (key, max, seconds) => Boolean(await quietly(async () => {
    const n = await redis.incr(key)
    if (n === 1) await redis.expire(key, seconds)
    return n > max
  }))

  app.post('/api/account/register', async (req, res) => {
    const { value, errors } = parseRegistration(req.body)
    if (errors) return res.status(400).json({ error: 'invalid', fields: errors })
    const user = await accounts.createUser(value)
    if (!user) return res.status(409).json({ error: 'email_taken' })
    await startSession(res, user)
    res.status(201).json(profile(user))
  })
  app.post('/api/account/login', async (req, res) => {
    const email = normalizeEmail(req.body?.email)
    if (email && await tooMany(`login:${email}`, 10, 300)) return res.status(429).json({ error: 'too_many_attempts' })
    const user = email ? await accounts.findLogin(email) : undefined
    if (!(await accounts.verifyPassword(req.body?.password ?? '', user?.password_hash))) return res.status(401).json({ error: 'bad_credentials' })
    await quietly(() => redis.del(`login:${email}`))
    await startSession(res, user)
    res.json(profile(user))
  })
  app.post('/api/account/logout', async (req, res) => {
    const token = accounts.readToken(req)
    if (token) await accounts.closeSession(token)
    res.clearCookie(accounts.COOKIE, { path: '/' }).status(204).end()
  })
  app.get('/api/account', async (req, res) => {
    const user = await accounts.userOf(accounts.readToken(req))
    res.json(user ? profile(user) : null)
  })
  app.put('/api/account/address', signedIn, async (req, res) => {
    const { value, errors } = parseAddress(req.body)
    if (errors) return res.status(400).json({ error: 'invalid', fields: errors })
    await accounts.saveAddress(req.user.id, value)
    res.json({ ...profile(req.user), address: value })
  })
  app.put('/api/account/password', signedIn, async (req, res) => {
    const login = await accounts.findLogin(req.user.email)
    if (!(await accounts.verifyPassword(req.body?.current ?? '', login?.password_hash))) return res.status(403).json({ error: 'bad_credentials' })
    const password = validPassword(req.body?.password)
    if (!password) return res.status(400).json({ error: 'invalid', fields: { password: 'invalid' } })
    await accounts.changePassword(req.user.id, password)
    await accounts.closeOtherSessions(req.user.id, req.token)
    res.status(204).end()
  })

  // Checkout: each step is saved, so that a page can be reloaded or an earlier step changed.
  const invalid = (res, fields) => res.status(400).json({ error: 'invalid', fields })
  const answer = (res, order, status = 200) => (order ? res.status(status).json(order) : res.status(409).json({ error: 'reservation_lost' }))
  const validId = (req, res, next) => (store.isId(req.params.id) ? next() : res.status(404).json({ error: 'order_not_found' }))
  app.post('/api/drops/:id/orders', signedIn, async (req, res) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return res.status(404).json({ error: 'drop_not_found' })
    const size = req.body?.size
    if (!SIZES.includes(size)) return invalid(res, { size: 'invalid' })
    try {
      const { resumed, ...order } = await store.reserve(id, req.user.id, size)
      if (!resumed) {
        orders.inc({ result: 'reserved' })
        await changed(id)
      }
      res.status(resumed ? 200 : 201).json(order)
    } catch (err) {
      if (!(err instanceof store.OrderRefused)) throw err
      orders.inc({ result: err.code })
      res.status(err.status).json({ error: err.code })
    }
  })
  app.get('/api/orders', signedIn, async (req, res) => res.json(await store.listOrders(req.user.id)))
  app.get('/api/orders/:id', signedIn, async (req, res) => {
    // Sécurité : seulement les commandes du compte connecté (avant : n'importe quelle commande par son id)
    const order = await store.getOrder(req.params.id, req.user.id)
    if (!order) return res.status(404).json({ error: 'order_not_found' })
    res.json(order)
  })
  app.put('/api/orders/:id/address', signedIn, validId, async (req, res) => {
    const { value, errors } = parseAddress(req.body?.address)
    if (errors) return invalid(res, errors)
    const order = await store.setAddress(req.params.id, req.user.id, value)
    if (order && req.body.save === true) await accounts.saveAddress(req.user.id, value)
    answer(res, order)
  })
  app.put('/api/orders/:id/delivery', signedIn, validId, async (req, res) => {
    const cents = shippingCents(req.body?.delivery)
    if (cents === undefined) return invalid(res, { delivery: 'invalid' })
    answer(res, await store.setDelivery(req.params.id, req.user.id, req.body.delivery, cents))
  })
  // Simulated payment provider: in real life, the browser calls the provider directly and the shop never sees the card.
  app.post('/api/provider/tokens', signedIn, async (req, res) => {
    if (await tooMany(`card:${req.user.id}`, 30, 300)) return res.status(429).json({ error: 'too_many_cards' })
    const { value, errors } = readCard(req.body)
    if (errors) return res.status(422).json({ error: 'card_invalid', fields: errors })
    res.status(201).json({ token: await store.createCardToken(req.user.id, value), last4: value.last4 })
  })
  app.post('/api/orders/:id/pay', signedIn, validId, async (req, res) => {
    const token = req.body?.token
    if (typeof token !== 'string' || !store.isId(token)) return invalid(res, { token: 'invalid' })
    try {
      const order = await store.submitOrder(req.params.id, req.user.id, token)
      if (order) {
        orders.inc({ result: 'submitted' })
        // If this push fails, the worker finds the order in the database later.
        await quietly(() => redis.lPush(QUEUE, order.id))
      }
      answer(res, order, 202)
    } catch (err) {
      if (!(err instanceof store.OrderRefused)) throw err
      res.status(err.status).json({ error: err.code })
    }
  })
  app.post('/api/orders/:id/cancel', signedIn, async (req, res) => {
    const done = store.isId(req.params.id) && await store.cancelOrder(req.params.id, req.user.id)
    if (!done) return res.status(409).json({ error: 'reservation_lost' })
    orders.inc({ result: 'cancelled' })
    await changed('cancelled')
    res.status(204).end()
  })

  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
    res.write(': connected\n\n')
    events.add(res)
    req.on('close', () => events.delete(res))
  })

  // Sécurité : aucun jeton par défaut (avant : « admin »). Sans ADMIN_TOKEN, l'administration est fermée.
  // Comparaison en temps constant, pour ne pas laisser deviner le jeton caractère par caractère.
  const adminToken = config.adminToken ? Buffer.from(config.adminToken) : undefined
  const isAdmin = (given) => {
    if (!adminToken || typeof given !== 'string') return false
    const candidate = Buffer.from(given)
    return candidate.length === adminToken.length && timingSafeEqual(candidate, adminToken)
  }
  const admin = (req, res, next) => (isAdmin(req.get('x-admin-token')) ? next() : res.status(401).json({ error: 'unauthorized' }))

  app.post('/api/admin/drops', admin, async (req, res) => {
    const drop = parseDrop(req.body)
    if (!drop) return res.status(400).json({ error: 'invalid_drop' })
    const created = await store.createDrop(drop)
    await changed(created.id)
    res.status(201).json(presentDrop(created))
  })
  if (config.loadTest) {
    app.post('/api/admin/test-buyers', admin, async (req, res) => {
      const count = Number(req.body?.count)
      if (!Number.isInteger(count) || count < 1 || count > 5000) return res.status(400).json({ error: 'invalid_count' })
      res.status(201).json({ cookie: accounts.COOKIE, tokens: await accounts.createTestBuyers(count) })
    })
  }
  app.get('/api/admin/audit', admin, async (req, res) => res.json(await store.audit()))

  app.get('/api/version', (req, res) =>
    res.json({ env: config.appEnv, version: config.version, commit: config.commit, replica: os.hostname() }))
  app.get('/health/live', (req, res) => res.json({ status: 'ok' }))
  app.get('/health/ready', async (req, res) => {
    const database = await pool.query('SELECT 1').then(() => true, () => false)
    const ready = database && !state.stopping
    res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'unavailable', database, redis: redis.isReady })
  })
  app.get('/metrics', async (req, res) => {
    await refreshBusinessMetrics()
    res.type(registry.contentType).send(await registry.metrics())
  })

  app.use((req, res) => res.status(404).json({ error: 'not_found' }))
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    log.error({ err: err.message, path: req.path }, 'request failed')
    // Sécurité : ni message interne ni pile d'appels envoyés au client (avant : err.message et err.stack).
    // Le détail reste dans les journaux. Les erreurs 4xx d'Express (JSON invalide…) gardent leur statut.
    const status = err.status >= 400 && err.status < 500 ? err.status : 500
    res.status(status).json({ error: status === 500 ? 'internal_error' : 'bad_request' })
  })
  return app
}
