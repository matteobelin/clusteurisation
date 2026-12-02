export const TEST_PREFIX = '9999'

/** Answers of the simulated bank, chosen by the security code. */
export const ANSWERS = [
  ['123', '00', 'Paiement accepté'],
  ['200', '05', 'Refus de la banque'],
  ['201', '51', 'Provision insuffisante'],
  ['202', '54', 'Carte expirée'],
  ['203', '61', 'Plafond dépassé'],
  ['204', '91', 'Banque indisponible'],
  ['205', '68', 'Délai dépassé (5 s)'],
  ['206', '43', 'Carte volée : commande annulée'],
  ['autre', '82', 'Cryptogramme incorrect'],
]

export function luhn(number) {
  let sum = 0
  for (let i = 0; i < number.length; i++) {
    const digit = Number(number[number.length - 1 - i])
    const doubled = i % 2 ? digit * 2 : digit
    sum += doubled > 9 ? doubled - 9 : doubled
  }
  return sum % 10 === 0
}

const digitsOf = (text, max) => text.replace(/\D/g, '').slice(0, max)
export const formatNumber = (text) => digitsOf(text, 16).replace(/(\d{4})(?=\d)/g, '$1 ')
export const formatCvc = (text) => digitsOf(text, 3)

export function formatExpiry(text) {
  let d = digitsOf(text, 4)
  if (/^[2-9]/.test(d)) d = `0${d}`.slice(0, 4)
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d
}

export function testNumber() {
  const base = TEST_PREFIX.padEnd(15, '0')
  return formatNumber(base + [...'0123456789'].find((d) => luhn(base + d)))
}

/** Checked before anything leaves the browser: a real card is never sent. */
export function cardErrors({ number, expiry, cvc, holder }, now) {
  const digits = number.replace(/\s/g, '')
  const errors = {}
  if (digits.length >= 4 && !digits.startsWith(TEST_PREFIX)) errors.number = 'test_card_only'
  else if (digits.length !== 16 || !luhn(digits)) errors.number = 'invalid'
  const date = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(expiry)
  if (!date) errors.expiry = 'invalid'
  else if (Date.UTC(2000 + Number(date[2]), Number(date[1]), 1) <= now) errors.expiry = 'expired'
  if (cvc.length !== 3) errors.cvc = 'invalid'
  if (!holder.trim()) errors.holder = 'invalid'
  return errors
}
