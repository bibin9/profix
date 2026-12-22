import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { createSO, deliverSO, lastDeliveryDate } from '../src/lib/engine'
import type { SalesOrder, SODelivery } from '../src/lib/types'

/* QA round 21 Dec: the Sales Orders list's Delivered column. The server build keeps its delivery notes in serverDeliveries,
   so the column read empty for every order on UAT. */
const ev = (date: string, no: string): SODelivery => ({ event: { id: no, no, date, lines: [] } as unknown as SODelivery['event'], invoiceId: '' })

test('server build: the Delivered date is the latest delivery note on the order', () => {
  const so = { id: 'x', no: 'SO-1', date: '2026-12-01', customerId: 'c1', wh: 'WH', status: 'Partly delivered', lines: [],
    serverDeliveries: [ev('2026-12-18', 'DN-2'), ev('2026-12-21', 'DN-3'), ev('2026-12-17', 'DN-1')] } as unknown as SalesOrder
  assert.equal(lastDeliveryDate(so), '2026-12-21')
})

test('nothing delivered yet: no date', () => {
  const so = { id: 'x', no: 'SO-1', date: '2026-12-01', customerId: 'c1', wh: 'WH', status: 'Confirmed', lines: [], serverDeliveries: [] } as unknown as SalesOrder
  assert.equal(lastDeliveryDate(so), '')
})

test('demo: a delivered order still shows its delivery date', () => {
  const d = seedData()
  const so = createSO(d, { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2, price: 38 }] })
  deliverSO(d, so.id)
  const after = d.salesOrders.find(s => s.id === so.id)!
  assert.ok(lastDeliveryDate(after), 'a date is shown')
})
