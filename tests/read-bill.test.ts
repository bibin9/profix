import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { billPoints, needsValue, WORDS, type BillFill, type BillFlag, type BillReading } from '../src/lib/readBill'
import { READ_BILL_AR } from '../src/lib/i18n-readbill'

const flag = (field: BillFlag['field'], code: string, key = code): BillFlag => ({ key, field, code, p: {} })
const fill = (o: Partial<BillFill> = {}): BillFill => ({ mode: 'po', supplierId: 's1', newSupplier: null, ref: 'A-1', date: '2026-12-01', currency: 'AED', net: '', total: '', memo: '', poId: 'p1', items: [], flags: [], duplicate: null,
  orders: [{ poId: 'p1', docNo: 'PO-1', lines: [], extra: [], billDiscount: '', flags: [flag('lines', 'price_over')] }, { poId: 'p2', docNo: 'PO-2', lines: [], extra: [], billDiscount: '', flags: [] }], ...o })
const reading = (o: Partial<BillFill> = {}, ticked: string[] = []): BillReading => ({ file: 'a.pdf', fill: fill(o), ticked })
const now = { supplier: 's1', ref: 'A-1', date: '2026-12-01', po: 'p1' }
const open = (r: BillReading, n = now, onOrder = true) => billPoints(r, n, onOrder).filter(x => !x.done).map(x => x.flag.code)

test('a point stays open until it is ticked, or its value is corrected; emptying the value does not settle it', () => {
  const r = reading({ flags: [flag('ref', 'unclear_invoice_number'), flag('bill', 'total_sum')] })
  assert.deepEqual(open(r), ['unclear_invoice_number', 'total_sum', 'price_over'])
  assert.deepEqual(open(r, { ...now, ref: 'A-7' }), ['total_sum', 'price_over'])
  assert.deepEqual(open(r, { ...now, ref: '' }), ['unclear_invoice_number', 'total_sum', 'price_over'])
  assert.deepEqual(open({ ...r, ticked: ['total_sum', 'price_over', 'unclear_invoice_number'] }), [])
})
test('the points of an order show only while that order is picked', () => {
  assert.deepEqual(open(reading(), { ...now, po: 'p2' }), [])
  assert.deepEqual(open(reading(), now, false), [])
})
test('a point about something missing cannot be ticked while it is still missing', () => {
  assert.equal(needsValue(flag('supplier', 'supplier_new'), { ...now, supplier: '' }, false), true)
  assert.equal(needsValue(flag('po', 'po_choose'), { ...now, po: '' }, true), true)
  assert.equal(needsValue(flag('po', 'po_unknown'), { ...now, po: '' }, false), false)
  assert.equal(needsValue(flag('ref', 'no_ref'), now, true), false)
})
test('every point the server can raise has its words, in English and Arabic', () => {
  const src = readFileSync(new URL('../server/src/readBill.ts', import.meta.url), 'utf8')
  const raised = new Set([...src.matchAll(/flag\('\w+', '(\w+)'/g)].map(m => m[1]!))
  for (const m of src.matchAll(/\? '(supplier_\w+)' : '(supplier_\w+)'/g)) { raised.add(m[1]!); raised.add(m[2]!) }
  for (const u of /const UNCLEAR = \[(.+?)\]/.exec(src)![1]!.matchAll(/'(\w+)'/g)) raised.add(`unclear_${u[1]}`)
  assert.ok(raised.size > 25)
  assert.deepEqual([...raised].filter(c => !WORDS[c]), [])
  assert.deepEqual(Object.values(WORDS).filter(w => !READ_BILL_AR[w]), [])
})
