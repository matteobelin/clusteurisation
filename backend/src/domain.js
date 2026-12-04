const PUBLIC_DROP_FIELDS = ['id', 'name', 'description', 'color', 'price_cents', 'stock', 'remaining', 'opens_at']

export function dropStatus(drop, now = new Date()) {
  if (new Date(drop.opens_at) > now) return 'upcoming'
  return drop.remaining > 0 ? 'live' : 'sold_out'
}

export function presentDrop(drop, now = new Date()) {
  // Équivalent de _.pick : seulement les champs publics présents dans la ligne
  const fields = Object.fromEntries(PUBLIC_DROP_FIELDS.filter((key) => key in drop).map((key) => [key, drop[key]]))
  return { ...fields, status: dropStatus(drop, now) }
}

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  return email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

const text = (value, max) => {
  const t = typeof value === 'string' ? value.trim() : ''
  return t.length > 0 && t.length <= max ? t : null
}

/** Returns { value } or { errors: { field: code } }. */
function check(fields) {
  const errors = {}
  for (const [name, value] of Object.entries(fields)) if (value === null) errors[name] = 'invalid'
  return Object.keys(errors).length ? { errors } : { value: fields }
}

export const validPassword = (p) => (typeof p === 'string' && p.length >= 10 && p.length <= 200 ? p : null)

export function parseRegistration(body) {
  return check({ email: normalizeEmail(body?.email), password: validPassword(body?.password) })
}

export function parseAddress(a) {
  return check({
    name: text(a?.name, 80),
    street: text(a?.street, 120),
    zip: typeof a?.zip === 'string' && /^\d{5}$/.test(a.zip) ? a.zip : null,
    city: text(a?.city, 80),
  })
}

export const SIZES = [38, 39, 40, 41, 42, 43, 44, 45, 46]
export const SHIPPING = { standard: 0, express: 990 }

/** Price of a delivery mode, or undefined when the mode does not exist. */
export const shippingCents = (delivery) => (typeof delivery === 'string' && Object.hasOwn(SHIPPING, delivery) ? SHIPPING[delivery] : undefined)

export function parseDrop(body) {
  const { name, description = '', color = '#f0b429', price_cents, stock, opens_at } = body ?? {}
  const date = new Date(opens_at)
  const valid = typeof name === 'string' && name.trim() && typeof description === 'string' && /^#[0-9a-f]{6}$/i.test(color)
    && Number.isInteger(price_cents) && price_cents > 0 && Number.isInteger(stock) && stock > 0 && stock <= 100000
    && !Number.isNaN(date.getTime())
  return valid ? { name: name.trim(), description, color, price_cents, stock, opens_at: date } : null
}
