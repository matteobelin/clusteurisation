import { expect, test } from 'vitest'
import { currentStep } from '../src/steps.js'

test('a step cannot be skipped', () => {
  expect(currentStep({ address: null, delivery: null }, 'paiement')).toBe(0)
  expect(currentStep({ address: {}, delivery: null }, 'paiement')).toBe(1)
  expect(currentStep({ address: {}, delivery: 'express' }, undefined)).toBe(2)
})

test('an earlier step can be changed', () => {
  expect(currentStep({ address: {}, delivery: 'express' }, 'adresse')).toBe(0)
})
