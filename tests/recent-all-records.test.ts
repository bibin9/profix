/* "Recently opened" (21 Dec, UAT: the latest sales order was not listed; "recheck all, not only sales orders"):
 * every record panel that has its own address (the same list as Open in new window) is named in Recent, and the
 * panels that load their record from the server name it themselves. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { RECORD_PANELS } from '../src/lib/panelLink'
import { describe as named } from '../src/components/Recent'
import { noted, noteRecent, LOADS_ITSELF } from '../src/lib/recentNoted'
import type { DrawerSpec } from '../src/lib/store'
import { AR } from '../src/lib/i18n'

const d = seedData()
const idx = buildIndex(d)
const first = <T extends { id: string }>(l: T[] | undefined) => { assert.ok(l?.length, 'sample data has one'); return l![0]!.id }
const grn = { id: 'g-test', no: 'GRN-T-1', date: d.pos[0]!.date, supplierId: d.pos[0]!.supplierId, wh: d.pos[0]!.wh, branchId: 'b1', deliveryNote: '', lines: [] }
const SPEC: Record<string, () => DrawerSpec> = {
  account: () => ({ kind: 'account', code: d.accounts[0]!.code }), asset: () => ({ kind: 'asset', id: first(d.assets) }), bill: () => ({ kind: 'bill', id: first(d.bills) }),
  bom: () => ({ kind: 'bom', id: first(d.boms) }), claim: () => ({ kind: 'claim', id: first(d.claims) }), deal: () => ({ kind: 'deal', id: first(d.deals) }),
  employee: () => ({ kind: 'employee', id: first(d.employees) }), enquiry: () => ({ kind: 'enquiry', id: first(d.enquiries) }), grn: () => ({ kind: 'grn', id: grn.id }),
  invoice: () => ({ kind: 'invoice', id: first(d.invoices) }), item: () => ({ kind: 'item', sku: d.items[0]!.sku }), journal: () => ({ kind: 'journal', id: first(d.journals) }),
  lcv: () => ({ kind: 'lcv', id: first(d.landedCosts) }), lead: () => ({ kind: 'lead', id: first(d.leads) }), mr: () => ({ kind: 'mr', id: first(d.materialRequests) }),
  opening: () => ({ kind: 'opening', id: first(d.openings) }), party: () => ({ kind: 'party', type: 'customers', id: first(d.customers) }), payment: () => ({ kind: 'payment', id: first(d.payments) }),
  payroll: () => ({ kind: 'payroll', id: first(d.payrolls) }), payslip: () => ({ kind: 'payslip', runId: first(d.payrolls), empId: d.payrolls[0]!.lines[0]!.empId }),
  pdc: () => ({ kind: 'pdc', id: first(d.pdcs) }), po: () => ({ kind: 'po', id: first(d.pos) }), prn: () => ({ kind: 'prn', id: first(d.purchaseReturns) }),
  project: () => ({ kind: 'project', id: first(d.projects) }), quote: () => ({ kind: 'quote', id: first(d.quotations) }), rfq: () => ({ kind: 'rfq', id: first(d.rfqs) }),
  service: () => ({ kind: 'service', id: first(d.serviceCalls) }), so: () => ({ kind: 'so', id: first(d.salesOrders) }), srn: () => ({ kind: 'srn', id: first(d.salesReturns) }),
  ste: () => ({ kind: 'ste', id: first(d.stockEntries) }), transfer: () => ({ kind: 'transfer', id: first(d.transfers) }), wo: () => ({ kind: 'wo', id: first(d.workOrders) }),
  retreq: () => ({ kind: 'retreq', id: 'rr-1' }), deposit: () => ({ kind: 'deposit', side: 'customer', id: 'adv-test' }),
}

test('every record panel with its own address is named in Recent, with its number and a kind', () => {
  d.grns = [grn as never]
  d.customerAdvances = [{ id: 'adv-test', no: 'ADV-T-1', date: d.pos[0]!.date, customerId: d.customers[0]!.id, amount: 100 } as never]
  const ix = buildIndex(d)
  noteRecent('retreq', 'rr-1', 'RR-2026-00001 · Gulf Spark Contracting LLC', 'Return request')
  for (const kind of Object.keys(RECORD_PANELS)) {
    assert.ok(SPEC[kind], `a test record for ${kind}`)
    const got = named(ix, SPEC[kind]!())
    assert.ok(got, `${kind} is listed`)
    assert.ok(got!.title.trim() && got!.type.trim(), `${kind} has a name and a kind`)
  }
  // a link to a profile is the same page, so the same record in Recent (one page per customer, supplier and item, 25 Dec)
  assert.equal(named(ix, { kind: 'profile', of: { type: 'customers', id: first(d.customers) } })?.type, 'Customer')
})

test('sales order, enquiry and goods receipt read as the user knows them', () => {
  const so = d.salesOrders[0]!
  assert.deepEqual(named(idx, { kind: 'so', id: so.id }), { title: `${so.no} · ${idx.customers.get(so.customerId)!.name}`, type: 'Sales order' })
  const e = d.enquiries[0]!
  assert.deepEqual(named(idx, { kind: 'enquiry', id: e.id }), { title: `${e.no} · ${idx.customers.get(e.customerId)!.name}`, type: 'Enquiry' })
})

test('a project or service call on the server is named by its panel once loaded; not before', () => {
  const empty = buildIndex({ ...d, projects: [], serviceCalls: [] })
  assert.equal(named(empty, { kind: 'project', id: 'p-srv' }), null)
  noteRecent('project', 'p-srv', 'PRJ-0009 · Fit-out', 'Project')
  assert.deepEqual(named(empty, { kind: 'project', id: 'p-srv' }), { title: 'PRJ-0009 · Fit-out', type: 'Project' })
  assert.ok(noted.has('project:p-srv'))
  assert.deepEqual([...LOADS_ITSELF].sort(), ['project', 'retreq', 'service'])
})

test('a record no longer in the books is not named (so it is left out of the list)', () => {
  assert.equal(named(idx, { kind: 'so', id: 'gone' }), null)
  assert.equal(named(idx, { kind: 'enquiry', id: 'gone' }), null)
})

test('the new kinds have Arabic', () => {
  for (const w of ['Sales order', 'Enquiry', 'Deal', 'Goods receipt', 'Material request', 'Request for quotation', 'Return request', 'Post-dated cheque', 'Landed cost', 'Work order', 'Bill of materials', 'Project', 'Service call', 'Asset', 'Expense claim', 'Opening stock', 'Payroll run', 'Payslip', 'Lead', 'Customer profile', 'Supplier profile', 'Item profile'])
    assert.ok(AR[w], `Arabic for ${w}`)
})

test('a panel is recorded when it opens, not again when the panel over it closes', () => {
  const src = readFileSync(new URL('../src/components/Recent.tsx', import.meta.url), 'utf8')
  assert.match(src, /if \(!before\.includes\(top\)\) waiting\.current = top/)
  assert.match(src, /if \(waiting\.current !== top\) return/)
})
