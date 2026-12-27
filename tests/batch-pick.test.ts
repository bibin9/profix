import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allFrom, deliverBody, fitPick, joinBatches, nearestFirst, pickBody, pickOf, type StockBatch } from '../src/lib/batchPick'

/* 27 Dec: the batch a line is sold from, and how the choice follows the line. */
const b = (batchNo: string, onHand: number, expiryDate: string | null, expired = false): StockBatch => ({ sku: 'PAINT', wh: 'W1', whName: 'Main', batchNo, onHand, expiryDate, daysToExpiry: null, expired })
const stock = [b('OLD', 9, '2026-12-01', true), b('SOON', 4, '2027-01-10'), b('MID', 10, '2027-05-01'), b('LATE', 50, '2028-01-01')]
const said = (p: { batchNo: string; qty: number }[]) => p.map(x => `${x.batchNo}:${x.qty}`).join(' ')

test('without a choice the batch that expires first goes, over as many as it takes, and never an expired one', () => {
  assert.equal(said(nearestFirst(stock, 3)), 'SOON:3')
  assert.equal(said(nearestFirst(stock, 16)), 'SOON:4 MID:10 LATE:2')
  assert.equal(said(nearestFirst(stock, 100)), 'SOON:4 MID:10 LATE:50')
})
test('all of a line from one batch; what it lacks comes from the nearest expiry', () => {
  assert.equal(said(allFrom(stock, 'LATE', 8)), 'LATE:8')
  assert.equal(said(allFrom(stock, 'MID', 13)), 'MID:10 SOON:3')
  assert.equal(said(allFrom(stock, 'NOPE', 1)), '')
})
test('the choice follows the quantity: less comes off the last batch, more is added to it as far as the store has it', () => {
  const p = [{ batchNo: 'LATE', qty: 5, has: 50 }, { batchNo: 'MID', qty: 3, has: 10 }]
  assert.equal(said(fitPick(p, 6)), 'LATE:5 MID:1'); assert.equal(said(fitPick(p, 4)), 'LATE:4')
  assert.equal(said(fitPick(p, 11)), 'LATE:5 MID:6'); assert.equal(said(fitPick(p, 40)), 'LATE:5 MID:10')
  assert.equal(said(fitPick([{ batchNo: 'LATE', qty: 5 }], 9)), 'LATE:5') // read back from a saved document: what the store holds is not known
  assert.equal(said(p), 'LATE:5 MID:3') // what was chosen stays as it was
})
test('a choice made in one store does not follow the line to another', () => {
  const p = [{ batchNo: 'LATE', qty: 5, wh: 'W1' }]
  assert.equal(said(fitPick(p, 5, 'W1')), 'LATE:5'); assert.equal(said(fitPick(p, 5, 'W2')), '')
})
test('what is sent: nothing without a choice; a delivery lets the rest go nearest expiry first', () => {
  const l = { qty: 5, batches: [{ batchNo: 'LATE', qty: 3, expiryDate: '2028-01-01' }] }
  assert.deepEqual(pickBody({ qty: 5 }), {}); assert.deepEqual(deliverBody({ qty: 5, batches: [] }), {})
  assert.deepEqual(pickBody(l), { batches: [{ batchNo: 'LATE', qty: '3', expiryDate: '2028-01-01' }] })
  assert.deepEqual(deliverBody(l), { batches: [{ batchNo: 'LATE', qty: '3', expiryDate: '2028-01-01' }], restNearest: true })
  assert.deepEqual(pickOf([{ batchNo: 'LATE', qty: '3.0000', expiryDate: null }]), [{ batchNo: 'LATE', qty: 3 }]); assert.equal(pickOf(null), undefined)
})
test('a pick list line for several orders names each batch once, with what to take of it', () => {
  assert.equal(joinBatches(['LATE × 5', 'LATE × 3, MID × 1']), 'LATE × 8, MID × 1'); assert.equal(joinBatches(['SOON', 'SOON', '']), 'SOON'); assert.equal(joinBatches(['SOON', 'LATE × 2']), 'SOON, LATE × 2')
})
