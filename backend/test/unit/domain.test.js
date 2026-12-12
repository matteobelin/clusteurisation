import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setting } from '../../src/config.js'
import { dropStatus, normalizeEmail, presentDrop, parseAddress, parseDrop, parseRegistration, shippingCents } from '../../src/domain.js'

const now = new Date('2030-01-15T12:00:00Z')
const address = { name: 'Ada', street: '1 rue du Port', zip: '44000', city: 'Nantes' }

test('a drop is upcoming before its opening time', () => {
  assert.equal(dropStatus({ opens_at: '2030-01-15T12:00:01Z', remaining: 5 }, now), 'upcoming')
})

test('an e-mail address is normalized', () => {
  assert.equal(normalizeEmail('  Ada@Example.com '), 'ada@example.com')
  assert.equal(normalizeEmail('ada'), null)
})

test('a password has at least 10 characters', () => {
  assert.deepEqual(parseRegistration({ email: 'a@b.fr', password: 'short' }).errors, { password: 'invalid' })
})

test('the price of a delivery mode', () => {
  assert.equal(shippingCents('standard'), 0)
  assert.equal(shippingCents('express'), 990)
  assert.equal(shippingCents('toString'), undefined)
})

test('an address reports every invalid field at once', () => {
  assert.deepEqual(Object.keys(parseAddress({ ...address, zip: '440', city: ' ' }).errors).sort(), ['city', 'zip'])
})

test('a setting can be read from a secret file', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'lastpair-')), 'secret')
  writeFileSync(file, 'from-file\n')
  assert.equal(setting('DB_PASSWORD', 'x', { DB_PASSWORD_FILE: file, DB_PASSWORD: 'ignored' }), 'from-file')
})

test('a drop sent to buyers exposes only its public fields', () => {
  const row = { id: 7, name: 'Air', description: 'd', color: '#000', price_cents: 9900, stock: 10, remaining: 3,
    opens_at: '2030-01-15T11:00:00Z', internal_note: 'secret', created_by: 42 }
  assert.deepEqual(presentDrop(row, now), {
    id: 7, name: 'Air', description: 'd', color: '#000', price_cents: 9900, stock: 10, remaining: 3,
    opens_at: '2030-01-15T11:00:00Z', status: 'live',
  })
})

test('a drop with no pair left is sold out, even once open', () => {
  assert.equal(dropStatus({ opens_at: '2030-01-15T11:00:00Z', remaining: 0 }, now), 'sold_out')
  assert.equal(dropStatus({ opens_at: '2030-01-15T11:00:00Z', remaining: 1 }, now), 'live')
})

test('an invalid drop is refused before reaching the database', () => {
  const valid = { name: ' Air ', price_cents: 9900, stock: 10, opens_at: '2030-01-15T11:00:00Z' }
  assert.deepEqual(parseDrop(valid), { name: 'Air', description: '', color: '#f0b429', price_cents: 9900, stock: 10, opens_at: new Date(valid.opens_at) })
  for (const bad of [
    { stock: 0 }, { stock: -5 }, { stock: 1.5 }, { stock: 100001 },
    { price_cents: 0 }, { price_cents: 99.9 }, { price_cents: '9900' },
    { name: '   ' }, { color: 'red' }, { opens_at: 'demain' },
  ]) assert.equal(parseDrop({ ...valid, ...bad }), null, JSON.stringify(bad))
  assert.equal(parseDrop(undefined), null)
})
