import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'
import { setup, login } from './helpers.js'

/* Report step 11, phase A (21 Dec): how each bill is paid, the cash-payment input VAT limit (Ministerial Decision
   No. 256 of 2026: from 1 Jan 2027, cash over AED 100,000 a supply, or over AED 1,000,000 in any 12 months in a row),
   warnings and the report. Nothing changes a posting or a VAT 201 figure. Each scenario runs in its own new company so
   the 12-month cash totals start at nothing. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const PW = 'Ledger-river-2026'
let FIN = '', SALES = '', OWNER = ''
type Co = { cookie: string; supplier: string }
const cos: Record<string, Co> = {}
before(async () => {
  ({ app, owner, teardown } = await setup())
  OWNER = await login(app, 'layla@marwacoast.example')
  FIN = await login(app, 'arjun@marwacoast.example')
  SALES = await login(app, 'aisha@marwacoast.example')
  for (const id of ['cv-supply', 'cv-rolling', 'cv-parts', 'cv-other']) {
    await createCompany(owner, { id, name: `${id} Trading`, owner: { email: `boss@${id}.example`, name: 'Boss', password: PW } })
    await owner.query(`INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,'BR-DXB','DXB','Dubai','Dubai')`, [id])
    await owner.query(`INSERT INTO warehouse (company_id, id, code, name, branch_id) VALUES ($1,'WH-DXB','DXB-MAIN','Dubai main store','BR-DXB')`, [id])
    const cookie = await login(app, `boss@${id}.example`, PW)
    const s = await ok(req('POST', '/api/suppliers', cookie, { name: 'Gulf Steel Trading LLC', phone: '04 555 0101', city: 'Dubai' }))
    cos[id] = { cookie, supplier: s.id }
  }
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0
/** An expense bill at 5% VAT, net as given. */
const bill = async (co: Co, net: string, extra: object = {}, date?: string) => ok(req('POST', '/api/purchase-bills', co.cookie, {
  supplierId: co.supplier, supplierInvoiceNo: `GST-${++n}`, branchId: 'BR-DXB', ...(date ? { date } : {}), lines: [{ account: '6200', description: 'Steel sheets delivery', unitPrice: net, taxCode: 'SR' }], ...extra }))
const settings = (co: Co, over: object) => ok(req('PUT', '/api/cash-vat/settings', co.cookie, { cashMethods: ['cash', 'other'], supplyLimit: 100000, rollingLimit: 1000000, effectiveFrom: '2027-01-01', measure: 'gross', ...over }))
const one = async (co: Co, id: string) => (await ok(req('GET', `/api/cash-vat/bills/${id}`, co.cookie))).bill
const report = (co: Co, q = '') => ok(req('GET', `/api/cash-vat/report${q}`, co.cookie))

test('settings start at the announced limits; Finance reads them, only an administrator changes them, and each change is in the Audit Log', async () => {
  const s = await ok(req('GET', '/api/cash-vat/settings', FIN))
  assert.deepEqual([s.supplyLimit, s.rollingLimit, s.effectiveFrom, s.measure, s.saved], ['100000.00', '1000000.00', '2027-01-01', 'gross', false])
  assert.deepEqual(s.cashMethods, ['cash', 'other'])
  assert.equal(s.canEdit, false)
  assert.equal(s.accountMethods['1110'], 'bank_transfer', 'the bank current account is a bank transfer')
  assert.equal(s.accountMethods['1120'], 'cash', 'petty cash is cash')
  assert.equal((await req('PUT', '/api/cash-vat/settings', FIN, { cashMethods: [], supplyLimit: 1, rollingLimit: 1, effectiveFrom: '2027-01-01', measure: 'net' })).statusCode, 403)
  assert.equal((await req('GET', '/api/cash-vat/settings', SALES)).statusCode, 403)
  // cash always counts as cash, whatever is ticked
  const saved = await ok(req('PUT', '/api/cash-vat/settings', OWNER, { cashMethods: [], supplyLimit: 100000, rollingLimit: 1000000, effectiveFrom: '2027-01-01', measure: 'gross' }))
  assert.deepEqual(saved.cashMethods, ['cash'])
  await ok(req('PUT', '/api/cash-vat/settings', OWNER, { cashMethods: ['cash', 'other'], supplyLimit: 100000, rollingLimit: 1000000, effectiveFrom: '2027-01-01', measure: 'gross' }))
  const log = (await owner.query(`SELECT before, after FROM audit_log WHERE company_id='marwa' AND entity='cash_vat_settings' ORDER BY at`)).rows
  assert.equal(log.length, 2)
  assert.deepEqual(log[0].after.cashMethods, ['cash'])
})

test('per supply: AED 100,000 is within the limit and AED 100,001 is over it from 1 Jan 2027, by date of supply; a day before, no warning', async () => {
  const co = cos['cv-supply']!
  await settings(co, { measure: 'net' })
  const at = await bill(co, '100000.00', { payIntent: 'cash', supplyDate: '2027-01-01' })
  const over = await bill(co, '100001.00', { payIntent: 'cash', supplyDate: '2027-01-01' })
  const before = await bill(co, '100001.00', { payIntent: 'cash', supplyDate: '2026-12-31' })
  const a = await one(co, at.id), o = await one(co, over.id), b = await one(co, before.id)
  assert.equal(a.overSupply, false); assert.equal(a.cash, '105000.00', 'the whole bill, with its VAT, is to be paid in cash')
  assert.equal(o.overSupply, true); assert.deepEqual(o.flags, ['over_supply']); assert.equal(o.vatAtRisk, '5000.05')
  assert.equal(b.overSupply, true); assert.equal(b.inForce, false); assert.deepEqual(b.flags, []); assert.equal(b.vatAtRisk, '0.00')
  // the form check says the same, before the bill is saved
  const w = await ok(req('POST', '/api/cash-vat/check', co.cookie, { date: '2027-01-01', method: 'cash', supplierId: co.supplier, value: '157500.00', net: '150000.00', vat: '7500.00' }))
  assert.deepEqual(w.warnings.map((x: { kind: string }) => x.kind).filter((k: string) => k === 'over_supply'), ['over_supply'])
  assert.equal(w.warnings.find((x: { kind: string }) => x.kind === 'over_supply').values.vat, '7500.00')
  const early = await ok(req('POST', '/api/cash-vat/check', co.cookie, { date: '2026-12-31', method: 'cash', supplierId: co.supplier, value: '157500.00', net: '150000.00', vat: '7500.00' }))
  assert.ok(!early.warnings.some((x: { kind: string }) => x.kind === 'over_supply'))
  const bank = await ok(req('POST', '/api/cash-vat/check', co.cookie, { date: '2027-01-01', method: 'bank_transfer', value: '157500.00', vat: '7500.00' }))
  assert.deepEqual(bank, { ...bank, cash: false, warnings: [] }, 'paying by bank transfer gives no warning')
  // measured with VAT (gross), AED 96,000 + VAT is over; measured without it (net), it is not
  const g = await bill(co, '96000.00', { payIntent: 'cash', supplyDate: '2027-01-02' })
  assert.equal((await one(co, g.id)).overSupply, false)
  await settings(co, { measure: 'gross' })
  assert.equal((await one(co, g.id)).overSupply, true)
  // the date of supply and how it is paid are kept on the bill and written to the Audit Log
  const log = (await owner.query(`SELECT after FROM audit_log WHERE company_id='cv-supply' AND entity='purchase_bill' AND entity_id=$1 AND action='update'`, [over.id])).rows
  assert.deepEqual(log.map(r => r.after), [{ payIntent: 'cash', supplyDate: '2027-01-01' }])
})

test('12 months in a row: twelve cash bills of AED 90,000 warn at 80% and 95%, the twelfth goes over, and room comes back once the oldest drops out', async () => {
  const co = cos['cv-rolling']!
  await settings(co, { measure: 'net', effectiveFrom: '2025-01-01' })
  const months = ['2025-12-15', '2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15', '2026-06-15', '2026-07-15', '2026-08-15', '2026-09-15', '2026-10-15', '2026-11-15']
  const levels: (string | null)[] = []
  for (const d of months) {
    const w = await ok(req('POST', '/api/cash-vat/check', co.cookie, { date: d, method: 'cash', supplierId: co.supplier, value: '94500.00', net: '90000.00', vat: '4500.00' }))
    levels.push(w.warnings.find((x: { kind: string }) => x.kind === 'rolling')?.level ?? null)
    await bill(co, '90000.00', { payIntent: 'cash' }, d)
  }
  assert.deepEqual(levels, [null, null, null, null, null, null, null, null, 'p80', 'p80', 'p95', 'over'])
  const r = await report(co, '?asOf=2026-11-15&to=2026-11-15')
  assert.equal(r.rolling.total, '1080000.00'); assert.equal(r.rolling.level, 'over'); assert.equal(r.rolling.oldestDropsOn, '2026-12-15')
  const flagged = r.rows.filter((x: { flags: string[] }) => x.flags.includes('over_rolling'))
  assert.deepEqual(flagged.map((x: { supplyDate: string }) => x.supplyDate), ['2026-11-15'], 'only the bill that crosses AED 1,000,000 is flagged')
  assert.equal(flagged[0].vatAtRisk, '4500.00')
  const later = await report(co, '?asOf=2026-12-16&to=2026-12-16')
  assert.equal(later.rolling.total, '990000.00'); assert.equal(later.rolling.headroom, '10000.00')
})

test('part cash, part bank on one AED 120,000 bill is shown as both, never as all one or the other', async () => {
  const co = cos['cv-parts']!
  const b = await bill(co, '114285.71') // 120,000.00 with VAT
  assert.equal(b.total ?? (await one(co, b.id)).total, (await one(co, b.id)).total)
  const before = await one(co, b.id)
  assert.equal(before.unknown, '120000.00'); assert.equal(before.cash, '0.00')
  await ok(req('POST', '/api/supplier-payments', co.cookie, { supplierId: co.supplier, bankAccount: '1120', amount: '60000.00', allocations: [{ billId: b.id, amount: '60000.00' }] }))
  await ok(req('POST', '/api/supplier-payments', co.cookie, { supplierId: co.supplier, bankAccount: '1110', amount: '60000.00', allocations: [{ billId: b.id, amount: '60000.00' }] }))
  const x = await one(co, b.id)
  assert.deepEqual([x.cash, x.bank, x.unknown, x.partCash, x.cashShare], ['60000.00', '60000.00', '0.00', true, '0.5000'])
  assert.deepEqual(x.parts.map((p: { method: string; from: string }) => [p.method, p.from]), [['cash', 'account'], ['bank_transfer', 'account']])
  assert.ok(x.flags.includes('part_cash'))
  const r = await report(co)
  assert.equal(r.totals.cash, '60000.00'); assert.equal(r.totals.bank, '60000.00')
})

test('a payment says how it was made, which comes before its account; a change is audited; a reversed payment no longer counts', async () => {
  const co = cos['cv-other']!
  const b = await bill(co, '40000.00')
  const pay = await ok(req('POST', '/api/supplier-payments', co.cookie, { supplierId: co.supplier, bankAccount: '1110', amount: '42000.00', payMethod: 'cash', allocations: [{ billId: b.id, amount: '42000.00' }] }))
  let x = await one(co, b.id)
  assert.deepEqual([x.cash, x.parts[0].from], ['42000.00', 'payment'])
  await ok(req('PUT', `/api/cash-vat/payments/${pay.id}`, co.cookie, { payMethod: 'card' }))
  x = await one(co, b.id)
  assert.deepEqual([x.cash, x.bank], ['0.00', '42000.00'])
  const log = (await owner.query(`SELECT before, after FROM audit_log WHERE company_id='cv-other' AND entity='supplier_payment' AND entity_id=$1 AND action='update'`, [pay.id])).rows
  assert.deepEqual(log.map(r => [r.before.payMethod, r.after.payMethod]), [['cash', 'card']])
  await ok(req('POST', `/api/settlements/supplier-payments/${pay.id}/reverse`, co.cookie, { reason: 'Paid twice by mistake' }))
  x = await one(co, b.id)
  assert.deepEqual([x.bank, x.unknown], ['0.00', '42000.00'], 'reversed: the bill is open again, and how it will be paid is not known')
})

test('older bills start as method unknown: shown as unclassified, never in the cash total, and sorted in bulk with each change audited', async () => {
  const co = cos['cv-other']!
  const a = await bill(co, '10000.00'), b = await bill(co, '20000.00')
  let r = await report(co, '?show=unknown')
  assert.ok(r.rows.some((x: { billId: string }) => x.billId === a.id))
  assert.ok(r.totals.unknownBills >= 2)
  assert.equal(r.rolling.total, '0.00', 'unknown never counts as cash')
  await ok(req('POST', '/api/cash-vat/bills/set-method', co.cookie, { billIds: [a.id, b.id], payIntent: 'cash' }))
  r = await report(co)
  assert.equal(r.rolling.total, '31500.00')
  const log = (await owner.query(`SELECT entity_id FROM audit_log WHERE company_id='cv-other' AND entity='purchase_bill' AND action='update' AND entity_id = ANY($1)`, [[a.id, b.id]])).rows
  assert.equal(log.length, 2)
})

test('a foreign-currency bill counts at its AED value, with its own currency and amount beside it', async () => {
  // since 26 Dec a supplier is bought from only in the currencies on its record: this one is allowed USD, as a user would set it
  await owner.query(`UPDATE party SET allowed_currencies='{USD}' WHERE id='s4' AND kind='supplier'`)
  const b = await ok(req('POST', '/api/purchase-bills', FIN, { supplierId: 's4', supplierInvoiceNo: `CV-USD-${Date.now() % 100000}`, branchId: 'BR-DXB', fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' },
    lines: [{ account: '6200', description: 'Freight', unitPrice: '30000', taxCode: 'SR' }], payIntent: 'cash' }))
  const x = (await ok(req('GET', `/api/cash-vat/bills/${b.id}`, FIN))).bill
  assert.equal(x.currency, 'USD'); assert.equal(x.fxRate, '3.672500'); assert.equal(x.fxTotal, '31500.0000')
  assert.equal(x.total, '115683.75'); assert.equal(x.cash, '115683.75')
})

test('the cash-payment screens are Finance\'s: Sales is refused, and one company never sees another\'s bills', async () => {
  assert.equal((await req('GET', '/api/cash-vat/report', SALES)).statusCode, 403)
  assert.equal((await req('POST', '/api/cash-vat/check', SALES, { date: '2027-01-01', method: 'cash', value: '1' })).statusCode, 403)
  const other = cos['cv-other']!
  const b = await bill(other, '500.00')
  assert.equal((await req('GET', `/api/cash-vat/bills/${b.id}`, FIN)).statusCode, 404)
  assert.equal((await req('PUT', `/api/cash-vat/bills/${b.id}`, FIN, { payIntent: 'cash' })).statusCode, 404)
  const mine = await report(cos['cv-supply']!)
  assert.ok(mine.rows.every((x: { supplierId: string }) => x.supplierId === cos['cv-supply']!.supplier))
})

test('nothing here changes a posting or the VAT 201 figures', async () => {
  const co = cos['cv-supply']!
  const q = (await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='cv-supply'`)).rows[0].n
  const vat = await ok(req('GET', '/api/reports/vat-return?from=2026-12-01&to=2026-12-31', co.cookie))
  await settings(co, { measure: 'net', supplyLimit: 1 })
  await ok(req('POST', '/api/cash-vat/bills/set-method', co.cookie, { billIds: (await report(co, '?to=2027-01-31')).rows.map((x: { billId: string }) => x.billId), payIntent: 'cash' }))
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM journal WHERE company_id='cv-supply'`)).rows[0].n, q)
  assert.deepEqual(await ok(req('GET', '/api/reports/vat-return?from=2026-12-01&to=2026-12-31', co.cookie)), vat)
})

test('several cash bills from one supplier just under AED 100,000 within 30 days: a soft flag to keep payment evidence, never a block', async () => {
  const co = cos['cv-parts']!
  await settings(co, { measure: 'net' })
  const a = await bill(co, '95000.00', { payIntent: 'cash' }, '2026-12-01')
  const w = await ok(req('POST', '/api/cash-vat/check', co.cookie, { date: '2026-12-10', method: 'cash', supplierId: co.supplier, value: '102900.00', net: '98000.00', vat: '4900.00' }))
  assert.deepEqual(w.warnings.find((x: { kind: string }) => x.kind === 'near_limit_pattern')?.values, { count: '2', limit: '100000.00' })
  const b = await bill(co, '98000.00', { payIntent: 'cash' }, '2026-12-10')
  const r = await report(co, '?to=2026-12-31&from=2026-12-01')
  for (const id of [a.id, b.id]) assert.ok(r.rows.find((x: { billId: string }) => x.billId === id).flags.includes('near_limit_pattern'))
})

test('an advance paid in cash and set off against the bill counts as cash; one paid from the bank does not', async () => {
  const co = cos['cv-other']!
  const adv = (bankAccount: string) => ok(req('POST', '/api/supplier-advances', co.cookie, { partyId: co.supplier, amount: '126000.00', bankAccount, recoveryPct: 100, branchId: 'BR-DXB' }))
  const cash = await adv('1120'), bank = await adv('1110')
  const a = await bill(co, '120000.00', { supplyDate: '2027-01-03', advances: [{ id: cash.id, amount: '126000.00' }] })
  const b = await bill(co, '120000.00', { supplyDate: '2027-01-03', advances: [{ id: bank.id, amount: '126000.00' }] })
  const x = await one(co, a.id), y = await one(co, b.id)
  assert.deepEqual([x.cash, x.other, x.vatAtRisk, x.flags.includes('over_supply')], ['126000.00', '0.00', '6000.00', true])
  assert.deepEqual([y.cash, y.bank, y.vatAtRisk], ['0.00', '126000.00', '0.00'])
})

test('exactly AED 1,000,000 in 12 months is within the limit; one fils more is over it', async () => {
  const id = 'cv-exact'
  await createCompany(owner, { id, name: `${id} Trading`, owner: { email: `boss@${id}.example`, name: 'Boss', password: PW } })
  await owner.query(`INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,'BR-DXB','DXB','Dubai','Dubai')`, [id])
  const cookie = await login(app, `boss@${id}.example`, PW)
  const co: Co = { cookie, supplier: (await ok(req('POST', '/api/suppliers', cookie, { name: 'Gulf Steel Trading LLC', phone: '04 555 0101', city: 'Dubai' }))).id }
  const level = async (value: string) => (await ok(req('POST', '/api/cash-vat/check', cookie, { date: '2027-01-20', method: 'cash', value }))).warnings.find((x: { kind: string }) => x.kind === 'rolling')?.level
  for (let i = 0; i < 10; i++) {
    if (i === 9) { assert.equal(await level('100000.00'), 'p95'); assert.equal(await level('100000.01'), 'over') }
    await bill(co, '0', { payIntent: 'cash', supplyDate: '2027-01-05', lines: [{ account: '6200', description: 'Steel', unitPrice: '100000', taxCode: 'ZR' }] })
  }
  const r = await report(co, '?to=2027-01-31&asOf=2027-01-31')
  assert.equal(r.rolling.total, '1000000.00'); assert.equal(r.rolling.level, 'p95')
})

test('a Finance user who works in one branch sees the company\'s 12-month cash and room left, with their branch\'s share, but only their branch\'s bills (28 Dec)', async () => {
  const id = 'cv-branch'
  await createCompany(owner, { id, name: `${id} Trading`, owner: { email: `boss@${id}.example`, name: 'Boss', password: PW } })
  await owner.query(`INSERT INTO branch (company_id, id, code, name, city) VALUES ($1,'BR-DXB','DXB','Dubai','Dubai'), ($1,'BR-SHJ','SHJ','Sharjah','Sharjah')`, [id])
  const cookie = await login(app, `boss@${id}.example`, PW)
  const s = await ok(req('POST', '/api/suppliers', cookie, { name: 'Gulf Steel Trading LLC', phone: '04 555 0101', city: 'Dubai' }))
  const co: Co = { cookie, supplier: s.id }
  await settings(co, { measure: 'net', effectiveFrom: '2025-01-01' })
  const dubai = await bill(co, '900000.00', { payIntent: 'cash' }, '2026-10-10')
  const sharjah = await bill(co, '150000.00', { payIntent: 'cash', branchId: 'BR-SHJ' }, '2026-11-10')
  await ok(req('POST', '/api/users', cookie, { email: `noura@${id}.example`, name: 'Noura Saeed', roleId: 'finance', branches: ['BR-SHJ'], password: PW }))
  await owner.query('UPDATE app_user SET must_change_pw=false WHERE email=$1', [`noura@${id}.example`])
  const fin = await login(app, `noura@${id}.example`, PW)
  const mine = await ok(req('GET', '/api/cash-vat/report?asOf=2026-11-30&to=2026-11-30&show=all', fin))
  assert.equal(mine.scope, 'branches')
  assert.equal(mine.rolling.total, '1050000.00', 'the 12-month total is the whole company\'s, as the limit is')
  assert.equal(mine.rolling.level, 'over')
  assert.equal(mine.rolling.headroom, '0.00', 'no room is shown left once the company is over the limit')
  assert.equal(mine.branchCash, '150000.00', 'their own branch\'s share is shown beside it')
  assert.deepEqual(mine.rows.map((r: { billId: string }) => r.billId), [sharjah.id], 'only their branch\'s bills are listed')
  assert.equal(JSON.stringify(mine).includes(dubai.id), false, 'nothing names the other branch\'s bill')
  assert.equal((await req('GET', `/api/cash-vat/bills/${dubai.id}`, fin)).statusCode >= 400, true, 'the other branch\'s bill cannot be opened')
  const all = await ok(req('GET', '/api/cash-vat/report?asOf=2026-11-30&to=2026-11-30&show=all', cookie))
  assert.equal(all.scope, 'company'); assert.equal(all.rolling.total, '1050000.00'); assert.equal(all.branchCash, null)
  assert.equal(all.rows.length, 2)
})
