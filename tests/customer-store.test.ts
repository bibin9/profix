import { test } from 'node:test'
import assert from 'node:assert/strict'
import { customerStore } from '../src/lib/selling'
import type { Data } from '../src/lib/types'

// UX review 11 Dec, problem 11: Ship from follows the customer, not always Dubai Main
const warehouses = [
  { id: 'WH-DXB-MAIN', code: 'DXB', name: 'Dubai Main Warehouse', branchId: 'DXB' },
  { id: 'WH-SHJ-MAIN', code: 'SHJ', name: 'Sharjah Main Warehouse', branchId: 'SHJ' },
  { id: 'WH-SUB', code: 'SUB', name: 'At subcontractor', branchId: 'SHJ', subcontractor: 's1' },
] as Data['warehouses']
const so = (no: string, date: string, customerId: string, wh: string) => ({ id: no, no, date, customerId, wh, status: 'Open', lines: [] })
const inv = (no: string, date: string, customerId: string, branchId: string) => ({ id: no, no, date, dueDate: date, customerId, branchId, net: 0, vat: 0, total: 0, paid: 0 })

test('the store on the newest sales order wins', () => {
  const d = { warehouses, salesOrders: [so('SO-1', '2026-10-01', 'c1', 'WH-DXB-MAIN'), so('SO-2', '2026-11-01', 'c1', 'WH-SHJ-MAIN')], invoices: [] } as unknown as Data
  assert.equal(customerStore(d, 'c1'), 'WH-SHJ-MAIN')
})
test('with no order, the main store of the branch that billed them last', () => {
  const d = { warehouses, salesOrders: [], invoices: [inv('INV-1', '2026-11-01', 'c2', 'SHJ')] } as unknown as Data
  assert.equal(customerStore(d, 'c2'), 'WH-SHJ-MAIN')
})
test('a new customer, or one only served from a subcontractor, keeps the form default', () => {
  const d = { warehouses, salesOrders: [so('SO-3', '2026-11-01', 'c3', 'WH-SUB')], invoices: [] } as unknown as Data
  assert.equal(customerStore(d, 'c3'), undefined)
  assert.equal(customerStore(d, 'new'), undefined)
  assert.equal(customerStore(d, ''), undefined)
})
