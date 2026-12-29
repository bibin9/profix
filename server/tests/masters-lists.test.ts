import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { ibanOk } from '../src/routes/banks.js'

/* Masters on the server: stock categories and groups, cost centres (one per department plus head office) on items, parties,
   journal lines and bank accounts, the company's own lists shown as fields on items and customers, and the bank
   account master with IBAN checks and an opening balance. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }

test('stock categories and groups: add, group under its category, rename, deactivate; an item must use listed values', async () => {
  await ok(req('POST', '/api/lists/item_category', OWN, { name: 'Solar' }))
  const g = await ok(req('POST', '/api/lists/item_group', OWN, { name: 'Solar Panels', parent: 'Solar' }))
  assert.equal(g.parent, 'Solar')
  assert.equal((await req('POST', '/api/lists/item_group', OWN, { name: 'Inverters' })).statusCode, 400, 'a group needs its category')
  assert.equal((await req('POST', '/api/lists/item_category', SAL, { name: 'Tools' })).statusCode, 403, 'sales cannot add stock categories')
  assert.equal((await req('POST', '/api/lists/item_category', OWN, { name: 'solar' })).statusCode, 409, 'no duplicates, any case')
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'SOL-1', name: 'Power cable 2.5mm', uom: 'PCS', category: 'solar', group: 'Solar Panels' }))
  assert.equal(it.category, 'Solar')
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'SOL-2', name: 'x', uom: 'PCS', category: 'Nope' })).statusCode, 400)
  // rename keeps the code, so the item still points at it; deactivate takes it off new items only
  const ren = await ok(req('PUT', '/api/lists/item_group/Solar%20Panels', OWN, { name: 'Solar Modules', parent: 'Solar', version: g.version }))
  assert.equal(ren.code, 'Solar Panels'); assert.equal(ren.name, 'Solar Modules')
  await ok(req('PUT', '/api/lists/item_group/Solar%20Panels', OWN, { name: 'Solar Modules', parent: 'Solar', active: false, version: ren.version }))
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'SOL-3', name: 'x', uom: 'PCS', category: 'Solar', group: 'Solar Panels' })).statusCode, 400, 'inactive group')
  const cur = await ok(req('GET', '/api/items/SOL-1', OWN))
  await ok(req('PUT', '/api/items/SOL-1', OWN, { ...cur, name: 'Power cable 2.5mm sq', version: cur.version }))
})

test('cost centres: head office and each department, not the branches; finance adds more; on items and customers', async () => {
  const all = await ok(req('GET', '/api/list-values', SAL))
  const cc = all.filter((v: { list: string }) => v.list === 'cost_centre').map((v: { code: string }) => v.code).sort()
  const depts = (await owner.query(`SELECT cost_centre AS c FROM department WHERE company_id='marwa'`)).rows.map(r => String(r.c))
  assert.ok(depts.includes('SALES') && depts.includes('HR-ADMIN'), depts.join())
  assert.deepEqual(cc, ['HO', ...depts].sort())
  assert.equal((await req('POST', '/api/lists/cost_centre', SAL, { code: 'PRJ1', name: 'Projects' })).statusCode, 403)
  assert.equal((await req('POST', '/api/lists/cost_centre', FIN, { name: 'Projects' })).statusCode, 400, 'a cost centre needs a code')
  await ok(req('POST', '/api/lists/cost_centre', FIN, { code: 'prj', name: 'Projects' }))
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'CC-1', name: 'Site lamp', uom: 'PCS', costCentre: 'PRJ' }))
  assert.equal(it.costCentre, 'PRJ')
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'CC-2', name: 'x', uom: 'PCS', costCentre: 'ZZZ' })).statusCode, 400)
  const cur = await ok(req('GET', '/api/items/CC-1', OWN))
  const kept = await ok(req('PUT', '/api/items/CC-1', OWN, { name: cur.name, uom: 'PCS', version: cur.version }))
  assert.equal(kept.costCentre, 'PRJ', 'left out = unchanged')
  const cleared = await ok(req('PUT', '/api/items/CC-1', OWN, { name: cur.name, uom: 'PCS', costCentre: '', version: kept.version }))
  assert.equal(cleared.costCentre, null)
  const c = await ok(req('POST', '/api/customers', OWN, { name: 'Projects Customer LLC', costCentre: 'SALES' }))
  assert.equal(c.costCentre, 'SALES')
  const s = await ok(req('POST', '/api/suppliers', OWN, { name: 'Projects Supplier LLC', costCentre: 'WAREHOUSE' }))
  assert.equal(s.costCentre, 'WAREHOUSE')
})

test('a manual journal carries cost centres (the journal\'s, or a line\'s own); the cost centre report totals income and expense', async () => {
  const j = await ok(req('POST', '/api/journals', FIN, { branchId: 'BR-DXB', narration: 'Site rent for the project', costCentre: 'PRJ',
    lines: [{ account: '6100', debit: '1200' }, { account: '6100', debit: '300', costCentre: 'HO' }, { account: '1110', credit: '1500' }] }))
  const lines = await ok(req('GET', `/api/journals?sourceId=${j.sourceId}`, FIN))
  const by = Object.fromEntries(lines.filter((l: { debit: string }) => Number(l.debit) > 0).map((l: { costCentre: string; debit: string }) => [l.costCentre, Number(l.debit)]))
  assert.deepEqual(by, { PRJ: 1200, HO: 300 })
  assert.equal((await req('POST', '/api/journals', FIN, { branchId: 'BR-DXB', narration: 'x', costCentre: 'NOPE', lines: [{ account: '6100', debit: '1' }, { account: '1110', credit: '1' }] })).statusCode, 400)
  const rep = await ok(req('GET', '/api/reports/cost-centres', FIN))
  const prj = rep.find((r: { costCentre: string }) => r.costCentre === 'PRJ')
  assert.equal(Number(prj.expense), 1200); assert.equal(prj.name, 'Projects')
  assert.equal((await req('GET', '/api/reports/cost-centres', SAL)).statusCode, 403)
})

test('your own lists: the owner adds Warranty for items and Region for customers; values are added and picked; checked on save', async () => {
  assert.equal((await req('POST', '/api/list-defs', FIN, { label: 'Warranty', appliesTo: ['item'] })).statusCode, 403, 'only the owner or admin adds a list')
  const w = await ok(req('POST', '/api/list-defs', OWN, { label: 'Warranty', appliesTo: ['item'] }))
  assert.equal(w.list, 'u_warranty')
  assert.equal((await req('POST', '/api/list-defs', OWN, { label: 'warranty' })).statusCode, 409)
  assert.equal((await req('POST', '/api/list-defs', OWN, { label: 'Item groups' })).statusCode, 409, 'not the name of a built-in list')
  const r = await ok(req('POST', '/api/list-defs', OWN, { label: 'Sales Region', appliesTo: ['customer'] }))
  const lists = await ok(req('GET', '/api/lists', SAL))
  const mine = lists.find((l: { list: string }) => l.list === 'u_warranty')
  assert.equal(mine.custom, true); assert.equal(mine.canCreate, false, 'sales cannot add item values')
  assert.equal((await req('POST', '/api/lists/u_warranty', SAL, { name: '1 year' })).statusCode, 403)
  await ok(req('POST', '/api/lists/u_warranty', OWN, { name: '1 year' }))
  await ok(req('POST', '/api/lists/u_warranty', OWN, { name: '2 years' }))
  await ok(req('POST', '/api/lists/u_sales_region', SAL, { name: 'Northern Emirates' }))
  const it = await ok(req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'WAR-1', name: 'Floodlight 100W', uom: 'PCS', attrs: { u_warranty: '2 YEARS' } }))
  assert.deepEqual(it.attrs, { u_warranty: '2 years' })
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'WAR-2', name: 'x', uom: 'PCS', attrs: { u_warranty: '5 years' } })).statusCode, 400, 'value not on the list')
  assert.equal((await req('POST', '/api/items', OWN, { brand: 'Generic', sku: 'WAR-3', name: 'x', uom: 'PCS', attrs: { u_sales_region: 'Northern Emirates' } })).statusCode, 400, 'region is not an item field')
  const c = await ok(req('POST', '/api/customers', SAL, { name: 'Ras Al Khaimah Traders', attrs: { u_sales_region: 'Northern Emirates' } }))
  assert.deepEqual(c.attrs, { u_sales_region: 'Northern Emirates' })
  // clearing one value keeps the others; switching the list off keeps the values already on records
  const cur = await ok(req('GET', '/api/items/WAR-1', OWN))
  const upd = await ok(req('PUT', '/api/items/WAR-1', OWN, { name: cur.name, uom: 'PCS', attrs: { u_warranty: '' }, version: cur.version }))
  assert.deepEqual(upd.attrs, {})
  await ok(req('PUT', '/api/list-defs/u_sales_region', OWN, { label: 'Region', appliesTo: ['customer', 'supplier'], version: r.version }))
  const after = await ok(req('GET', '/api/lists', SAL))
  assert.equal(after.find((l: { list: string }) => l.list === 'u_sales_region').label, 'Region')
  const vals = await ok(req('GET', '/api/lists/u_sales_region', WH))
  assert.equal(vals.rows[0].name, 'Northern Emirates')
})

test('brands, divisions, departments and item types typed on an item join their lists', async () => {
  await ok(req('POST', '/api/items', OWN, { sku: 'BRD-1', name: 'Philips bulb', uom: 'PCS', brand: 'Philips', division: 'Retail', department: 'Bulbs', itemType: 'Finished good' }))
  const all = await ok(req('GET', '/api/list-values', SAL))
  for (const [l, v] of [['brand', 'Philips'], ['division', 'Retail'], ['department', 'Bulbs'], ['item_type', 'Finished good']])
    assert.ok(all.some((x: { list: string; code: string }) => x.list === l && x.code === v), `${l} ${v}`)
})

test('IBAN check', () => {
  assert.equal(ibanOk('AE070331234567890123456'), true)
  assert.equal(ibanOk('AE070331234567890123457'), false, 'check digits')
  assert.equal(ibanOk('AE07033123456789012345'), false, 'UAE length')
  assert.equal(ibanOk('GB82WEST12345698765432'), true)
})

test('bank accounts: existing bank ledgers already have one; a new one makes its ledger account and posts the opening balance; IBAN and SWIFT checked', async () => {
  const list = await ok(req('GET', '/api/bank-accounts', FIN))
  assert.ok(list.some((b: { account: string }) => b.account === '1110'), 'the main bank account has its master')
  assert.ok(!list.some((b: { account: string }) => b.account === '1120' || b.account === '1130'), 'petty cash and till are not banks')
  assert.equal((await req('POST', '/api/bank-accounts', SAL, { bankName: 'Emirates NBD' })).statusCode, 403)
  assert.equal((await req('POST', '/api/bank-accounts', FIN, { bankName: 'Emirates NBD', iban: 'AE07 0331 2345 6789 0123 457' })).statusCode, 400, 'bad IBAN')
  assert.equal((await req('POST', '/api/bank-accounts', FIN, { bankName: 'Emirates NBD', swift: 'EBI' })).statusCode, 400, 'bad SWIFT')
  const b = await ok(req('POST', '/api/bank-accounts', FIN, { bankName: 'Emirates NBD', accountName: 'Marwa Coast Trading LLC', accountNo: '1015123456701',
    iban: 'ae07 0331 2345 6789 0123 456', swift: 'ebiliaead'.slice(0, 8), bankBranch: 'Deira', currency: 'aed', branchId: 'BR-DXB', costCentre: 'SALES', openingBalance: '25000', openingDate: '2026-01-01' }))
  assert.equal(b.iban, 'AE070331234567890123456'); assert.equal(b.account, '1111'); assert.equal(b.ledgerName, 'Emirates NBD 6701')
  assert.equal(Number(b.balance), 25000); assert.ok(b.openingDocNo)
  const accs = await ok(req('GET', '/api/accounts', FIN))
  const a = accs.find((x: { code: string }) => x.code === '1111')
  assert.equal(a.bank, true); assert.equal(a.type, 'Asset')
  assert.equal((await req('POST', '/api/bank-accounts', FIN, { bankName: 'Other', iban: 'AE070331234567890123456' })).statusCode, 409, 'one IBAN once')
  // a USD account; then close the AED one: its ledger account goes inactive too
  const usd = await ok(req('POST', '/api/bank-accounts', FIN, { bankName: 'Mashreq', accountNo: '019100223344', currency: 'USD', swift: 'BOMLAEAD' }))
  assert.equal(usd.account, '1112'); assert.equal(usd.currency, 'USD')
  const closed = await ok(req('PUT', `/api/bank-accounts/${b.id}`, FIN, { ...b, iban: b.iban, active: false, version: b.version }))
  assert.equal(closed.active, false)
  const a2 = (await ok(req('GET', '/api/accounts', FIN))).find((x: { code: string }) => x.code === '1111')
  assert.equal(a2.active, false)
  // the main bank is a system account: closing its details keeps the ledger account active
  const main = list.find((x: { account: string }) => x.account === '1110')
  await ok(req('PUT', `/api/bank-accounts/${main.id}`, FIN, { bankName: 'ADCB', accountNo: '12345678', active: false, version: main.version }))
  assert.equal((await ok(req('GET', '/api/accounts', FIN))).find((x: { code: string }) => x.code === '1110').active, true)
})

test('bank account opening balance with no branch chosen (UAT 8 Dec): booked once, to the first branch, not refused', async () => {
  const nb = await ok(req('POST', '/api/bank-accounts', FIN, { bankName: 'Commercial Bank of Dubai', accountNo: '000111', openingBalance: '1000' }))
  assert.equal(Number(nb.balance), 1000); assert.ok(nb.openingDocNo, 'opening posted without a branch')
  assert.equal(nb.branchId, null, 'the bank itself stays for any branch')
})
