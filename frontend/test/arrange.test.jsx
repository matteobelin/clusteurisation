import { expect, test } from 'vitest'
import { arrange } from '../src/arrange.js'

const now = Date.parse('2030-01-01T12:00:00Z')
const drop = (id, opens_at, remaining = 1) => ({ id, opens_at, remaining })

test('the latest live drop is featured, sold out drops go last', () => {
  const result = arrange([drop(1, '2030-01-01T10:00:00Z'), drop(2, '2030-01-01T11:00:00Z'), drop(3, '2030-01-01T11:30:00Z', 0), drop(4, '2030-01-01T13:00:00Z')], now)
  expect(result.featured.id).toBe(2)
  expect(result.others.map((d) => d.id)).toEqual([1, 4])
  expect(result.gone.map((d) => d.id)).toEqual([3])
})

test('without a live drop, the next one is featured', () => {
  expect(arrange([drop(1, '2030-01-01T14:00:00Z'), drop(2, '2030-01-01T13:00:00Z')], now).featured.id).toBe(2)
})
