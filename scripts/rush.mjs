import { OUTCOMES, TEST_PREFIX, luhn } from '../backend/src/payment.js'

// Crowd simulator: opens a drop, sends many buyers through the whole checkout, then audits the stock.
// The API must run with LOAD_TEST=true (test buyers).
//   ADMIN_TOKEN=... node scripts/rush.mjs [base URL] [buyers] [stock] [share of abandoned checkouts, 0 to 1]
const [base = 'http://localhost:3000', buyers = '500', stock = '100', abandon = '0.1'] = process.argv.slice(2)
const admin = { 'content-type': 'application/json', 'x-admin-token': process.env.ADMIN_TOKEN ?? 'admin' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (message) => { console.error(message); process.exit(1) }

async function setup(path, body) {
  const res = await fetch(`${base}/api/admin/${path}`, { method: 'POST', headers: admin, body: JSON.stringify(body) })
  if (res.status !== 201) fail(`${path}: ${res.status} ${await res.text()}`)
  return res.json()
}
const { cookie, tokens } = await setup('test-buyers', { count: Number(buyers) })
const drop = await setup('drops', { name: `Rush ${new Date().toISOString().slice(11, 19)}`, price_cents: 9900, stock: Number(stock), opens_at: new Date(Date.now() - 1000) })
console.log(`drop ${drop.id}: ${stock} pairs, ${buyers} buyers`)

const results = {}
const count = (key) => { results[key] = (results[key] ?? 0) + 1 }
async function call(method, path, token, body) {
  try {
    const res = await fetch(`${base}/api/${path}`, { method, headers: { 'content-type': 'application/json', cookie: `${cookie}=${token}` }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) })
    const data = await res.json().catch(() => ({}))
    count(`${path.split('/').at(-1)} ${res.status} ${data.error ?? ''}`.trim())
    return res.ok ? data : undefined
  } catch (err) {
    count(`network ${err.name}`)
    return undefined
  }
}
const digits = TEST_PREFIX.padEnd(15, '0')
const card = { number: digits + [...'0123456789'].find((d) => luhn(digits + d)), expiry: '12/99', cvc: OUTCOMES.approved.cvc, holder: 'Rush' }
const address = { name: 'Rush', street: '1 rue du Test', zip: '44000', city: 'Nantes' }

async function buy(token) {
  const order = await call('POST', `drops/${drop.id}/orders`, token, { size: 42 })
  if (!order) return
  const step = (method, name, body) => call(method, `orders/${order.id}/${name}`, token, body)
  if (Math.random() < Number(abandon)) await step('POST', 'cancel')
  else if (await step('PUT', 'address', { address }) && await step('PUT', 'delivery', { delivery: 'standard' })) {
    const paid = await call('POST', 'provider/tokens', token, card)
    if (paid) await step('POST', 'pay', { token: paid.token })
  }
}
const started = Date.now()
let next = 0
await Promise.all(Array.from({ length: 100 }, async () => { while (next < tokens.length) await buy(tokens[next++]) }))
console.log(`${Date.now() - started} ms`, results)

for (let i = 0; i < 120; i++) {
  const res = await fetch(`${base}/api/admin/audit`, { headers: admin }).catch(() => null)
  const row = res?.ok ? (await res.json()).find((r) => r.id === drop.id) : null
  if (row && row.pending === 0) {
    const ok = row.consistent && row.paid <= row.stock
    console.log(row)
    if (!ok) fail('ERROR: inconsistent stock')
    console.log('OK: no overselling')
    process.exit(0)
  }
  await sleep(1000)
}
fail('orders still pending: is the worker running?')
