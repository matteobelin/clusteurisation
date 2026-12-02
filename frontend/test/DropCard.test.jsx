import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import DropCard from '../src/DropCard.jsx'
import { countdown, price, timer } from '../src/format.js'

const now = Date.parse('2030-01-01T12:00:00Z')
const drop = { id: 1, name: 'Aurora', description: '', color: '#000000', price_cents: 1000, stock: 10, remaining: 4, opens_at: '2030-01-01T11:00:00Z' }
const onBuy = vi.fn()
const show = (over) => render(<DropCard drop={{ ...drop, ...over }} now={now} onBuy={onBuy} featured />)

afterEach(cleanup)

test('a live drop is bought once a size is chosen', () => {
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Acheter' }))
  expect(onBuy).not.toHaveBeenCalled()
  expect(screen.getByText('Choisissez votre pointure.')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '42' }))
  fireEvent.click(screen.getByRole('button', { name: 'Acheter' }))
  expect(onBuy).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 42)
})

test('a sold out drop cannot be bought', () => {
  show({ remaining: 0 })
  expect(screen.getByRole('button', { name: 'Épuisé' }).disabled).toBe(true)
})

test('an upcoming drop shows its countdown', () => {
  show({ opens_at: '2030-01-01T12:01:05Z' })
  expect(screen.getByText('Ouverture dans 00:01:05')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

test('countdown never goes below zero', () => {
  expect(countdown(-5000)).toBe('00:00:00')
})

test('reservation timer and free delivery', () => {
  expect(timer(299000)).toBe('04:59')
  expect(timer(-1)).toBe('00:00')
  expect(price(0)).toBe('Offert')
})
