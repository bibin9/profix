// UAT check of the graphics (11 Dec): the "Delivered so far" bar read 0% on every order in the server build,
// even on a Delivered one, because it only counted the demo's delivery events.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { soShippedShare } from '../src/lib/engine'
import type { SalesOrder } from '../src/lib/types'

const so = (x: Partial<SalesOrder>) => ({ id: 's1', no: 'SO-1', date: '2026-12-01', customerId: 'c1', wh: 'w1', status: 'Confirmed', lines: [], ...x }) as SalesOrder
const flow = (lines: { lineNo: number; sku: string; kind: string; delivered: number; toDeliver: number }[]) => ({ actions: [], lines: lines.map(l => ({ ...l, toInvoice: 0 })) })

test('server order: counts what the server says went out, per stock line', () => {
  const o = so({ status: 'Partly delivered', lines: [{ sku: 'A', qty: 10, price: 5, lineNo: 1 }, { sku: 'B', qty: 10, price: 5, lineNo: 2 }],
    serverFlow: flow([{ lineNo: 1, sku: 'A', kind: 'stock', delivered: 10, toDeliver: 0 }, { lineNo: 2, sku: 'B', kind: 'stock', delivered: 5, toDeliver: 5 }]) })
  assert.equal(soShippedShare(o), 0.75)
})

test('server order: a service line never goes out, so it does not hold the bar back', () => {
  const o = so({ status: 'Delivered', lines: [{ sku: 'A', qty: 4, price: 5, lineNo: 1 }, { sku: 'SVC', qty: 1, price: 100, lineNo: 2 }],
    serverFlow: flow([{ lineNo: 1, sku: 'A', kind: 'stock', delivered: 4, toDeliver: 0 }, { lineNo: 2, sku: 'SVC', kind: 'service', delivered: 0, toDeliver: 0 }]) })
  assert.equal(soShippedShare(o), 1)
})

test('server order with only services: Delivered reads 100%, anything else has no bar', () => {
  const lines = [{ sku: 'SVC', qty: 1, price: 100, lineNo: 1 }]
  const f = flow([{ lineNo: 1, sku: 'SVC', kind: 'service', delivered: 0, toDeliver: 0 }])
  assert.equal(soShippedShare(so({ status: 'Delivered', lines, serverFlow: f })), 1)
  assert.equal(soShippedShare(so({ status: 'Confirmed', lines, serverFlow: f })), null)
})

test('server order without per-line figures: its delivery notes are counted', () => {
  const o = so({ status: 'Partly delivered', lines: [{ sku: 'A', qty: 8, price: 5 }],
    serverDeliveries: [{ invoiceId: '', event: { id: 'd1', no: 'DN-1', date: '2026-12-02', wh: 'w1', lines: [{ sku: 'A', qty: 2 }] } }] } as Partial<SalesOrder>)
  assert.equal(soShippedShare(o), 0.25)
})

test('demo order: partial quantities and a nothing-yet order', () => {
  const o = so({ status: 'Partly delivered', lines: [{ sku: 'A', qty: 3, price: 5 }],
    deliveries: [{ invoiceId: 'i1', event: { id: 'd1', no: 'DN-1', date: '2026-12-02', wh: 'w1', lines: [{ sku: 'A', qty: 1 }] } }] } as Partial<SalesOrder>)
  assert.equal(Math.round(soShippedShare(o)! * 100), 33)
  assert.equal(soShippedShare(so({ lines: [{ sku: 'A', qty: 3, price: 5 }] })), 0)
})

test('an order marked Delivered with nothing counted (older data) reads as all gone out, never 0%', () => {
  assert.equal(soShippedShare(so({ status: 'Delivered', lines: [{ sku: 'A', qty: 3, price: 5 }] })), 1)
})
