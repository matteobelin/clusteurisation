import { expect, test } from 'vitest'
import { ANSWERS, cardErrors, formatExpiry, formatNumber, testNumber } from '../src/card.js'
import { OUTCOMES } from '../../backend/src/payment.js'

const now = Date.parse('2030-01-15T12:00:00Z')
const card = { number: testNumber(), expiry: '01/30', cvc: '123', holder: 'Ada' }

test('the test card is accepted by the form', () => {
  expect(cardErrors(card, now)).toEqual({})
})

test('a card outside the test range never leaves the browser', () => {
  expect(cardErrors({ ...card, number: '1234' }, now).number).toBe('test_card_only')
})

test('the fields are formatted while typing', () => {
  expect(formatNumber('99990000a1')).toBe('9999 0000 1')
  expect(formatExpiry('1230')).toBe('12/30')
  expect(formatExpiry('5')).toBe('05')
})

test('the answers shown match those of the simulated bank', () => {
  expect(ANSWERS.map(([cvc, code]) => [cvc, code])).toEqual(Object.values(OUTCOMES).map((o) => [o.cvc ?? 'autre', o.code]))
})
