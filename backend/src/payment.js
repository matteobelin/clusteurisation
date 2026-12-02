// Simulated payment provider. The security code (CVC) chooses the answer of the bank.
// `code` follows the usual response codes of card networks. `final`: no retry, the pair goes back on sale.
export const OUTCOMES = {
  approved: { cvc: '123', code: '00' },
  do_not_honor: { cvc: '200', code: '05' },
  insufficient_funds: { cvc: '201', code: '51' },
  expired_card: { cvc: '202', code: '54' },
  limit_exceeded: { cvc: '203', code: '61' },
  issuer_unavailable: { cvc: '204', code: '91' },
  timeout: { cvc: '205', code: '68', delayMs: 5000 },
  stolen_card: { cvc: '206', code: '43', final: true },
  incorrect_cvc: { code: '82' }, // any other code
}

/** Fictitious prefix: no real card starts with it, so a real card can never be used here. */
export const TEST_PREFIX = '9999'

export function luhn(number) {
  let sum = 0
  for (let i = 0; i < number.length; i++) {
    const digit = Number(number[number.length - 1 - i])
    const doubled = i % 2 ? digit * 2 : digit
    sum += doubled > 9 ? doubled - 9 : doubled
  }
  return sum % 10 === 0
}

const string = (v) => (typeof v === 'string' ? v : '')

/** Returns { errors } or { value: { outcome, last4 } }. */
export function readCard(card, now = new Date()) {
  const number = string(card?.number).replace(/[\s-]/g, '')
  const expiry = /^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/.exec(string(card?.expiry).trim())
  const cvc = string(card?.cvc)
  const holder = string(card?.holder).trim()
  const errors = {}
  if (!/^\d{16}$/.test(number) || !luhn(number)) errors.number = 'invalid'
  else if (!number.startsWith(TEST_PREFIX)) errors.number = 'test_card_only'
  if (!expiry) errors.expiry = 'invalid'
  // A card is valid until the end of its month.
  else if (Date.UTC(2000 + Number(expiry[2]), Number(expiry[1]), 1) <= now.getTime()) errors.expiry = 'expired'
  if (!/^\d{3}$/.test(cvc)) errors.cvc = 'invalid'
  if (!holder || holder.length > 80) errors.holder = 'invalid'
  if (Object.keys(errors).length) return { errors }
  const outcome = Object.keys(OUTCOMES).find((key) => OUTCOMES[key].cvc === cvc) ?? 'incorrect_cvc'
  return { value: { outcome, last4: number.slice(-4) } }
}
