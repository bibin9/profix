import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lotGap, takesBatch } from '../src/components/BatchBoxes'
import type { Data, Item } from '../src/lib/types'

/* 27 Dec: what a line bringing a batch item into stock still needs, said before the draft is saved. */
const data = (batchTracking?: boolean) => ({ company: { batchTracking } }) as unknown as Data
const it = (sku: string, over: Partial<Item> = {}) => [sku, { sku, name: sku, batchTracked: true, hasExpiry: true, ...over } as Item] as const
const items = new Map([it('PAINT'), it('GROUT', { hasExpiry: false }), it('TAP', { batchTracked: false, hasExpiry: false })])
const gap = (l: Parameters<typeof lotGap>[2], on: boolean | undefined = true) => lotGap(data(on), items, l)

test('a batch item asks for its batch, and its expiry when it has one', () => {
  assert.equal(gap([{ sku: 'PAINT', qty: 5 }]), 'PAINT is tracked by batch: enter its batch number and expiry date.')
  assert.equal(gap([{ sku: 'PAINT', qty: 5, lot: { batch: '  ', expiry: '2027-01-01' } }]), 'PAINT is tracked by batch: enter its batch number.')
  assert.equal(gap([{ sku: 'PAINT', qty: 5, lot: { batch: 'B1' } }]), 'PAINT: enter the expiry date of its batch.')
  assert.equal(gap([{ sku: 'PAINT', qty: 5, lot: { batch: 'B1', expiry: '2027-01-01' } }]), '')
  assert.equal(gap([{ sku: 'GROUT', qty: 1 }]), 'GROUT is tracked by batch: enter its batch number.')
  assert.equal(gap([{ sku: 'GROUT', qty: 1, lot: { batch: 'G1' } }]), '')
  assert.equal(gap([{ sku: 'PAINT', qty: 5, on: 'PO-7' }]), 'PAINT on PO-7 is tracked by batch: enter its batch number and expiry date.')
})
test('a batch cannot expire on or before the day it was made', () => {
  assert.equal(gap([{ sku: 'PAINT', qty: 5, lot: { batch: 'B1', mfg: '2027-01-01', expiry: '2027-01-01' } }]), 'PAINT: the expiry date must be after the made-on date.')
})
test('nothing is asked for a line left out, an item without batches, an unknown item, or a company with tracking off', () => {
  assert.equal(gap([{ sku: 'PAINT', qty: 0 }, { sku: 'TAP', qty: 3 }, { sku: 'NOPE', qty: 3 }]), '')
  assert.equal(gap([{ sku: 'PAINT', qty: 5 }], false), '')
  assert.equal(takesBatch(data(undefined), items.get('PAINT')), true)
})
