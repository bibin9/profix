import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addLot, dropLot, lotGap, lotQtys, partsOf, takesBatch, type Lot } from '../src/lib/lots'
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

/* 27 Dec (client: "of 500, 200 are one batch, 100 another and the rest a third, each with its own expiry") */
test('one line in several batches: the new batch takes what the others leave, until its own quantity is typed', () => {
  const one = { batch: 'A', expiry: '2027-01-01' }
  assert.deepEqual(lotQtys(one, 500), [500])
  const two = addLot(one, 500)
  assert.deepEqual([two.qty, two.expiry, two.more], ['500', '2027-01-01', [{ batch: '' }]])
  const a = { ...two, qty: '200', more: [{ batch: 'B', expiry: '2027-02-01' }] }
  assert.deepEqual(lotQtys(a, 500), [200, 300])
  const three = addLot(a, 500)
  assert.deepEqual(three.more!.map(b => b.qty), ['300', undefined])
  const b = { ...three, more: [{ ...three.more![0]!, qty: '100' }, { batch: 'C', expiry: '2027-03-01' }] }
  assert.deepEqual(lotQtys(b, 500), [200, 100, 200]); assert.deepEqual(lotQtys(b, 450.5), [200, 100, 150.5])
  assert.deepEqual(lotQtys({ ...a, qty: '', more: a.more }, 500), [0, 500]) // two left open: the last takes the rest
  assert.equal(gap([{ sku: 'PAINT', qty: 500, lot: b }]), '')
})
test('a batch taken off leaves its quantity to the last one', () => {
  const l = { batch: 'A', qty: '200', more: [{ batch: 'B', qty: '100' }, { batch: 'C', qty: '200' }] }
  assert.deepEqual(lotQtys(dropLot(l, 1), 500), [200, 300]); assert.deepEqual(partsOf(dropLot(l, 0)).map(p => p.batch), ['B', 'C'])
  assert.deepEqual(dropLot(dropLot(l, 2), 0), { batch: 'B' })
})
test('several batches: what is still missing is said for the batch it is about', () => {
  const E = '2027-01-01', of = (first: object, ...more: object[]) => gap([{ sku: 'PAINT', qty: 10, lot: { batch: 'A', expiry: E, ...first, more } as Lot }])
  assert.equal(of({ qty: '4' }, { batch: '' }), 'PAINT: enter the number of batch 2, or remove it.')
  assert.equal(of({ qty: '4' }, { batch: ' a ', expiry: E }), 'PAINT: batch A is entered twice.')
  assert.equal(of({ qty: '4' }, { batch: 'b' }), 'PAINT: enter the expiry date of batch B.')
  assert.equal(of({ qty: '4' }, { batch: 'B', expiry: E, qty: '3' }), 'PAINT: the batches add up to 7 of 10.')
  assert.equal(of({ qty: '8' }, { batch: 'B', expiry: E, qty: '3' }), 'PAINT: the batches add up to 11, more than the 10 coming in.')
  assert.equal(of({ qty: '10' }, { batch: 'B', expiry: E }), 'PAINT: enter how many came in batch B.')
  assert.equal(of({ qty: '0.1' }, { batch: 'B', expiry: E, qty: '9.7' }, { batch: 'C', expiry: E, qty: '0.2' }), '')
})
