import test from 'node:test'
import assert from 'node:assert/strict'
import { lineVariance, linesNet, quotedLines } from '../src/lib/lineVariance'
import { soProgress } from '../src/lib/soProgress'
import { statusReader } from '../src/lib/shownStatus'
import { DEC28_AR } from '../src/lib/i18n-dec28'
import type { Data } from '../src/lib/types'

/* UAT sales review of 28 Dec: what the order says about its quotation, how much is invoiced, and one status everywhere. */

test('a price raised, a line added, a quantity changed and a line left out are each named', () => {
  const v = lineVariance([{ sku: 'PART1', qty: 1, price: 190 }, { sku: 'A', qty: 10, price: 5 }, { sku: 'B', qty: 2, price: 1 }], [{ sku: 'PART1', qty: 1, price: 200 }, { sku: 'A', qty: 4, price: 5 }, { sku: 'SERV', qty: 1, price: 25 }])
  assert.deepEqual(v.map(x => [x.sku, x.kind, x.from, x.to]), [['PART1', 'price', 190, 200], ['A', 'qty', 10, 4], ['SERV', 'added', 0, 1], ['B', 'left_out', 2, 0]])
})

test('the same lines are no difference, however they are split or rounded', () => {
  assert.deepEqual(lineVariance([{ sku: 'A', qty: 12, price: 0.7 }], [{ sku: 'A', qty: 6, price: 8.399999999999999 / 12 }, { sku: 'A', qty: 6, price: 0.7 }]), [])
  assert.deepEqual(lineVariance([], []), [])
})

test('an order from several quotations is compared with all of them, without what the customer declined', () => {
  const d = { quotations: [{ id: 'q1', no: 'QT-1', soId: 'so1', lines: [{ sku: 'A', qty: 5, price: 10, lineNo: 1 }], declines: [{ lineNo: 1, sku: 'A', qty: 2, value: 20, reason: 'x' }] }, { id: 'q2', no: 'QT-2', soId: 'so1', lines: [{ sku: 'B', qty: 1, price: 7 }] }, { id: 'q3', no: 'QT-3', lines: [{ sku: 'C', qty: 1, price: 1 }] }] } as unknown as Data
  const q = quotedLines(d, { id: 'so1' })
  assert.deepEqual(q.nos, ['QT-1', 'QT-2'])
  assert.deepEqual(lineVariance(q.lines, [{ sku: 'A', qty: 3, price: 10 }, { sku: 'B', qty: 1, price: 7 }]), [])
  assert.equal(linesNet(q.lines), 37)
})

test('what is left to invoice is at the order prices, and an order closed short leaves nothing it gave up', () => {
  const lines = [{ lineNo: 1, sku: 'A', qty: 10, price: 100 }, { lineNo: 2, sku: 'S', qty: 1, price: 25 }]
  const flow = { lines: [{ lineNo: 1, kind: 'stock', delivered: 4, invoiced: 4 }, { lineNo: 2, kind: 'service', delivered: 0, invoiced: 0 }] }
  const p = soProgress({ status: 'Partly delivered', lines }, flow)!
  assert.equal(p.toBill, 625); assert.equal(Math.round(p.billedShare * 100), 39)
  assert.equal(soProgress({ status: 'Delivered', closedShort: true, lines }, flow)!.toBill, 25)
  assert.equal(soProgress({ status: 'Draft', lines }, flow), null)
})

test('an order reads the same status in the register as on its own screen', () => {
  const so = { id: 'so1', status: 'Confirmed', wh: 'W', lines: [{ lineNo: 1, sku: 'A', qty: 10, price: 1 }], serverFlow: { actions: [], lines: [{ lineNo: 1, sku: 'A', kind: 'stock', delivered: 0, toDeliver: 10, toInvoice: 0, invoiced: 0 }] } }
  const read = statusReader({ salesOrders: [so, { ...so, id: 'so2', status: 'Awaiting approval' }] } as unknown as Data)
  assert.equal(read('so', 'so1'), 'Pending Delivery')
  assert.equal(read('so', 'so2'), 'Awaiting approval')
  assert.equal(read('so', 'not-loaded'), undefined)
  assert.equal(read('payment', 'x'), undefined)
})

test('each Arabic text keeps the places its values go in', () => {
  for (const [en, ar] of Object.entries(DEC28_AR)) assert.deepEqual([...(ar.match(/\{\w+\}/g) ?? [])].sort(), [...(en.match(/\{\w+\}/g) ?? [])].sort(), en)
})
