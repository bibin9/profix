// Record preview cards (13 Dec requirement): one central definition per kind of record, every field shown only to the
// roles that may see it, nothing made up for a missing value, and the record behind a name found from its words.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { seedRoles } from '../src/lib/access'
import { buildPreview, initialsOf, listKind, previewCache, recordNamed, shortText, RECORD_PREVIEWS, type PreviewCtx, type RecKind } from '../src/lib/preview/records'
import type { ModuleId, PermAction } from '../src/lib/types'

const d = seedData()
const idx = buildIndex(d)
const roles = Object.fromEntries(seedRoles().map(r => [r.id, r]))
const ctxAs = (role: string, branches: string[] | 'all' = 'all'): PreviewCtx => ({
  idx, branches, can: (m: ModuleId, a: PermAction) => roles[role].perms[m]?.includes(a) ?? false,
  fmtMoney: v => `AED ${v.toFixed(2)}`, fmtQty: v => String(v), fmtDate: s => s,
})
const labels = (r: ReturnType<typeof buildPreview>) => (r.ok ? r.rec.fields.map(f => f.label) : [])
const sectionIds = (r: ReturnType<typeof buildPreview>) => (r.ok ? r.rec.sections.map(s => s.id) : [])
const allRows = (r: ReturnType<typeof buildPreview>) => (r.ok ? r.rec.sections.flatMap(s => s.rows.map(x => x.label)) : [])
const sku = d.items.find(i => !i.kind)!.sku
const cust = d.customers[0], supp = d.suppliers[0], emp = d.employees[0]

test('every kind has one definition, and a card has the same layout: name, code, status, fields and a full record', () => {
  for (const k of Object.keys(RECORD_PREVIEWS) as RecKind[]) assert.ok(RECORD_PREVIEWS[k].label)
  const r = buildPreview(ctxAs('owner'), 'item', sku)
  assert.ok(r.ok)
  assert.equal(r.rec.code, sku)
  assert.ok(r.rec.name && r.rec.status.label && r.rec.initials)
  assert.deepEqual(r.rec.open, { kind: 'item', sku })
})

test('item card: SKU, category, unit, selling price, available stock and warehouse, in that order', () => {
  const r = buildPreview(ctxAs('owner'), 'item', sku)
  assert.deepEqual(labels(r), ['SKU', 'Category', 'Unit', 'Selling price', 'Available stock', 'Warehouse'])
  assert.deepEqual(sectionIds(r), ['overview', 'pricing', 'inventory', 'history'])
})

test('customer card: company name, primary contact, email, phone and outstanding balance', () => {
  const r = buildPreview(ctxAs('owner'), 'customer', cust.id)
  assert.deepEqual(labels(r), ['Company name', 'Primary contact', 'Email', 'Phone', 'Outstanding balance'])
  assert.ok(r.ok && r.rec.kindLabel === 'Customer')
})

test('vendor card: primary contact, email, phone, payment terms and outstanding payable', () => {
  const r = buildPreview(ctxAs('owner'), 'supplier', supp.id)
  assert.deepEqual(labels(r), ['Primary contact', 'Email', 'Phone', 'Payment terms', 'Outstanding payable'])
  assert.ok(r.ok && r.rec.kindLabel === 'Vendor')
})

test('employee card: employee ID, department, designation and work contact (HR); others see who they are only', () => {
  assert.deepEqual(labels(buildPreview(ctxAs('hr'), 'employee', emp.id)), ['Employee ID', 'Department', 'Designation', 'Work contact'])
  const sales = buildPreview(ctxAs('sales'), 'employee', emp.id)
  assert.deepEqual(labels(sales), ['Employee ID', 'Department', 'Designation'])
  assert.ok(sales.ok && sales.rec.open === null, 'no full HR record for sales')
  assert.ok(!allRows(sales).includes('Work email'))
})

test('sales staff never see cost; Finance and buyers do', () => {
  for (const role of ['sales', 'warehouse']) assert.ok(!allRows(buildPreview(ctxAs(role), 'item', sku)).includes('Standard cost'), role)
  for (const role of ['owner', 'finance', 'purchaser']) assert.ok(allRows(buildPreview(ctxAs(role), 'item', sku)).includes('Standard cost'), role)
  assert.ok(labels(buildPreview(ctxAs('sales'), 'item', sku)).includes('Selling price'))
})

test('bank details only for Finance: hidden from sales, warehouse and buyers', () => {
  assert.ok(sectionIds(buildPreview(ctxAs('finance'), 'supplier', supp.id)).includes('bank'))
  assert.ok(sectionIds(buildPreview(ctxAs('owner'), 'supplier', supp.id)).includes('bank'))
  for (const role of ['warehouse', 'purchaser']) assert.ok(!sectionIds(buildPreview(ctxAs(role), 'supplier', supp.id)).includes('bank'), role)
})

test('the warehouse sees a vendor but not what is owed to it; sales and HR do not get a vendor card at all', () => {
  const wh = buildPreview(ctxAs('warehouse'), 'supplier', supp.id)
  assert.ok(wh.ok)
  assert.ok(!labels(wh).includes('Outstanding payable') && !labels(wh).includes('Payment terms'))
  for (const role of ['sales', 'hr', 'user_admin']) assert.deepEqual(buildPreview(ctxAs(role), 'supplier', supp.id), { ok: false, reason: 'denied' }, role)
})

test('customer balance only for sales and Finance; HR and the user administrator get no customer card', () => {
  assert.ok(labels(buildPreview(ctxAs('sales'), 'customer', cust.id)).includes('Outstanding balance'))
  assert.ok(labels(buildPreview(ctxAs('finance'), 'customer', cust.id)).includes('Outstanding balance'))
  for (const role of ['hr', 'user_admin']) assert.deepEqual(buildPreview(ctxAs(role), 'customer', cust.id), { ok: false, reason: 'denied' }, role)
  assert.deepEqual(buildPreview(ctxAs('hr'), 'item', sku), { ok: false, reason: 'denied' })
})

test('stock only from the branches a user works in', () => {
  const b = d.warehouses[0].branchId
  const r = buildPreview(ctxAs('warehouse', [b]), 'item', sku)
  assert.ok(r.ok)
  const inv = r.rec.sections.find(s => s.id === 'inventory')!
  const others = d.warehouses.filter(w => w.branchId !== b).map(w => w.name)
  for (const n of others) assert.ok(!inv.rows.some(x => x.label === n), n)
})

test('a missing value is "not set" (null), never made up; an unknown record is missing', () => {
  const it = d.items.find(i => !i.hsCode)!
  const r = buildPreview(ctxAs('owner'), 'item', it.sku)
  assert.ok(r.ok)
  assert.equal(r.rec.sections[0].rows.find(x => x.label === 'HS code')!.value, null)
  assert.deepEqual(buildPreview(ctxAs('owner'), 'item', 'NO-SUCH'), { ok: false, reason: 'missing' })
})

test('long descriptions: the card shows whole words and an ellipsis; the panel keeps the full text', () => {
  const long = 'Slim LED panel with an aluminium frame and opal diffuser, suitable for suspended ceilings in offices, schools and hospitals, with a five year warranty'
  const s = shortText(long, 80)!
  assert.ok(s.cut && s.text.endsWith('…') && s.text.length <= 81 && !s.text.includes('  '))
  assert.deepEqual(shortText('Short one'), { text: 'Short one', cut: false })
  assert.equal(shortText(null), null)
})

test('the record behind a name: item code, "code · name", customer, vendor and employee names; nothing for other words', () => {
  assert.deepEqual(recordNamed(idx, sku), { kind: 'item', id: sku })
  assert.deepEqual(recordNamed(idx, `${sku} · whatever`), { kind: 'item', id: sku })
  assert.deepEqual(recordNamed(idx, cust.name), { kind: 'customer', id: cust.id })
  assert.deepEqual(recordNamed(idx, ` ${supp.name.toUpperCase()} `), { kind: 'supplier', id: supp.id })
  assert.deepEqual(recordNamed(idx, emp.name), { kind: 'employee', id: emp.id })
  assert.equal(recordNamed(idx, 'Save draft'), null)
  assert.equal(recordNamed(idx, ''), null)
})

test('a dropdown is recognised by its options: items, customers, vendors, employees, warehouses', () => {
  assert.equal(listKind(idx, ['', ...d.items.slice(0, 5).map(i => i.sku), '__new__']), 'item')
  assert.equal(listKind(idx, d.customers.slice(0, 4).map(c => c.id)), 'customer')
  assert.equal(listKind(idx, d.warehouses.map(w => w.id)), 'warehouse')
  assert.equal(listKind(idx, ['Cash', 'Card', 'Cheque']), null)
})

test('previews are cached for the same books and built again when the books change', () => {
  const cache = previewCache()
  const c = ctxAs('owner')
  const a = cache(c, 'item', sku), b = cache(c, 'item', sku)
  assert.equal(a, b)
  const c2 = { ...c, idx: buildIndex(d) }
  assert.notEqual(cache(c2, 'item', sku), a)
})

test('initials: first letters of the first two words that start with a letter', () => {
  assert.equal(initialsOf('LED Panel 12W'), 'LP')
  assert.equal(initialsOf('Al Majaz Electrical Works'), 'AM')
  assert.equal(initialsOf('12W'), '12')
})
