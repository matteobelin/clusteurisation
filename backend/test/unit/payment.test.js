import test from 'node:test'
import assert from 'node:assert/strict'
import { OUTCOMES, TEST_PREFIX, luhn, readCard } from '../../src/payment.js'

const now = new Date('2030-01-15T12:00:00Z')
const complete = (prefix) => {
  const base = prefix.padEnd(15, '0')
  return base + '0123456789'.split('').find((d) => luhn(base + d))
}
const card = { number: complete(TEST_PREFIX), expiry: '01/30', cvc: '123', holder: 'Ada Martin' }
const errorsOf = (over) => readCard({ ...card, ...over }, now).errors

test('each security code has its own answer', () => {
  for (const [outcome, { cvc }] of Object.entries(OUTCOMES)) {
    assert.equal(readCard({ ...card, cvc: cvc ?? '999' }, now).value.outcome, outcome)
  }
  const codes = Object.values(OUTCOMES).map((o) => o.code)
  assert.equal(new Set(codes).size, codes.length)
})

test('only the last four digits are kept', () => {
  assert.deepEqual(readCard(card, now).value, { outcome: 'approved', last4: card.number.slice(-4) })
})

test('spaces are accepted, a wrong check digit is not', () => {
  assert.equal(errorsOf({ number: card.number.replace(/(.{4})/g, '$1 ') }), undefined)
  const wrong = card.number.slice(0, 15) + ((Number(card.number[15]) + 1) % 10)
  assert.deepEqual(errorsOf({ number: wrong }), { number: 'invalid' })
})

test('a card outside the test range is refused', () => {
  assert.deepEqual(errorsOf({ number: complete('1234') }), { number: 'test_card_only' })
})

test('a card is valid until the end of its month', () => {
  assert.equal(errorsOf({ expiry: '01/30' }), undefined)
  assert.deepEqual(errorsOf({ expiry: '12/29' }), { expiry: 'expired' })
  assert.deepEqual(errorsOf({ expiry: '13/30' }), { expiry: 'invalid' })
})

test('every invalid field is reported', () => {
  assert.deepEqual(Object.keys(readCard({}, now).errors).sort(), ['cvc', 'expiry', 'holder', 'number'])
})
