import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const xml = readFileSync(new URL('./fixtures/sample-tally-masters.xml', import.meta.url), 'utf8')
const bal = async (code: string) => {
  const r = (await get('/api/trial-balance', FIN)).json().rows.find((x: Row) => x.code === code)
  return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0
}

test('only an administrator can import; a file that is not a Tally export is refused', async () => {
  assert.equal((await send('POST', '/api/import/tally/preview', { xml }, WH)).statusCode, 403)
  assert.equal((await send('POST', '/api/import/tally/preview', { xml }, FIN)).statusCode, 403)
  const bad = await send('POST', '/api/import/tally/preview', { xml: '<html><body>not tally</body></html>' }, OWN)
  assert.equal(bad.statusCode, 400); assert.match(bad.json().message, /does not look like a Tally XML export/)
})

test('preview shows what would be created and posted, the godown mapping and problems, and changes nothing', async () => {
  const r = await send('POST', '/api/import/tally/preview', { xml }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  const pl = r.json()
  assert.equal(pl.tallyCompany, 'Desert Rose Electricals LLC')
  assert.deepEqual(pl.godowns.map((g: Row) => [g.godown, g.wh, g.how]), [['Main Location', null, 'none'], ['Sharjah Store', 'WH-SHJ', 'matched']])
  assert.ok(pl.errors.some((e: string) => /Main Location has stock: choose the warehouse/.test(e)))
  assert.ok(pl.errors.some((e: string) => /Choose the branch/.test(e)))
  assert.deepEqual(pl.units.map((u: Row) => [u.tally, u.uom]), [['Nos', 'PCS'], ['Mtr', 'MTR']])
  assert.deepEqual(pl.counts, { newCustomers: 2, newSuppliers: 1, newAccounts: 5, newItems: 2, stockLots: 5, openingInvoices: 3, openingBills: 1, vouchersIgnored: 0 })
  assert.deepEqual(pl.totals, { stockValue: '6240.00', receivables: '27500.00', payables: '22000.00', customerAdvances: '0.00', supplierAdvances: '0.00',
    ledgerDebits: '134500.00', ledgerCredits: '146240.00', difference: '0.00' }) // Tally's opening trial balance agrees
  assert.ok(pl.warnings.some((w: string) => /Closing Stock: stock comes from the stock items/.test(w)))
  // Cash and Profit & Loss go to our own accounts; the others are new.
  assert.deepEqual(pl.balances.filter((b: Row) => b.account).map((b: Row) => b.account).sort(), ['1120', '3200'])
  assert.equal((await send('POST', '/api/import/tally', { xml }, OWN)).statusCode, 400) // errors block the import
  assert.equal((await get('/api/customers?q=Al Wasl', OWN)).json().total, 0)
})

test('import: masters, opening invoices and bills, opening stock by godown and batch, ledger balances; books balance', async () => {
  const opening0 = await bal('3100')
  const r = await send('POST', '/api/import/tally', { xml, defaultWh: 'WH-DXB-MAIN', branchId: 'BR-DXB' }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().stockDocuments, 2)
  // Customer with credit terms, limit and TRN; their open bills are receivable and aged.
  const c = (await get('/api/customers?q=Al Wasl', OWN)).json().rows[0]
  assert.equal(c.creditDays, 45); assert.equal(c.creditLimit, '60000.00'); assert.equal(c.trn, '100456789000003'); assert.equal(c.city, 'Dubai')
  const inv = (await get(`/api/sales-invoices?customerId=${c.id}`, FIN)).json() as Row[]
  assert.deepEqual(inv.map(i => [i.customerRef, i.total]).sort(), [['DRE/2526/0412', '12000.00'], ['DRE/2526/0448', '6000.00']])
  assert.match(inv[0]!.docNo!, /^OB-INV-/)
  const ar = (await get('/api/receivables', FIN)).json().rows.find((x: Row) => x.customerId === c.id)
  assert.equal(ar.outstanding, '18000.00')
  // A receipt settles an opening invoice like any other.
  const one = inv.find(i => i.customerRef === 'DRE/2526/0412')!
  assert.equal((await send('POST', '/api/customer-receipts', { customerId: c.id, bankAccount: '1110', amount: '12000', allocations: [{ invoiceId: one.id, amount: '12000' }] }, FIN)).statusCode, 200)
  // Supplier bill payable.
  const s = (await get('/api/suppliers?q=Gulf Cables', OWN)).json().rows[0]
  assert.equal((await get('/api/payables', FIN)).json().rows.find((x: Row) => x.supplierId === s.id).outstanding, '22000.00')
  // Items get generated codes; stock lands in the mapped warehouses; batches keep their expiry.
  const cable = (await get('/api/items?q=Copper Cable 2.5 sq', OWN)).json().rows[0]
  assert.match(cable.sku, /^ITM-\d{5}$/); assert.equal(cable.uom, 'MTR'); assert.equal(cable.category, 'Electrical'); assert.equal(cable.group, 'Cables')
  const st = Object.fromEntries(((await get(`/api/stock?sku=${cable.sku}`, OWN)).json() as Row[]).map(x => [x.wh, Number(x.onHand)]))
  assert.deepEqual(st, { 'WH-DXB-MAIN': 800, 'WH-SHJ': 400 })
  const seal = (await get('/api/items?q=Silicone Sealant Clear', OWN)).json().rows[0]
  assert.equal(seal.batchTracked, true); assert.equal(seal.hasExpiry, true)
  const b = (await get(`/api/stock/batches?sku=${seal.sku}`, OWN)).json() as Row[]
  assert.deepEqual(b.map(x => [x.batchNo, Number(x.onHand), x.expiryDate]), [['SL-2411', 120, '2028-03-31'], ['SL-2502', 80, '2028-09-30']])
  assert.equal((await get('/api/settings/batches', OWN)).json().batchTracking, true)
  // Ledgers: the bank account is new and can receive money; balances are posted.
  const accts = (await get('/api/accounts', FIN)).json() as Row[]
  const bank = accts.find(a => a.name === 'Mashreq Bank Current A/c')!
  assert.equal(bank.type, 'Asset'); assert.equal(bank.bank, true as unknown as string)
  assert.equal(await bal(bank.code!), 120000)
  assert.equal(accts.find(a => a.name === 'Vehicle Loan - Mashreq')!.type, 'Liability')
  // Tally's opening trial balance agreed, so Opening Balance Equity is unchanged; the books balance.
  assert.equal(Math.round((await bal('3100') - opening0) * 100) / 100, 0)
  const tb = (await get('/api/trial-balance', FIN)).json().rows as Row[]
  assert.equal(Math.round(tb.reduce((x, y) => x + Number(y.debit), 0) * 100), Math.round(tb.reduce((x, y) => x + Number(y.credit), 0) * 100))
})

test('the same file cannot be imported twice; a second preview says so', async () => {
  const again = await send('POST', '/api/import/tally', { xml, defaultWh: 'WH-DXB-MAIN', branchId: 'BR-DXB' }, OWN)
  assert.equal(again.statusCode, 409); assert.match(again.json().message, /already been imported/)
  const pv = (await send('POST', '/api/import/tally/preview', { xml, defaultWh: 'WH-DXB-MAIN', branchId: 'BR-DXB' }, OWN)).json()
  assert.ok(pv.errors.some((e: string) => /already been imported/.test(e)))
  assert.equal(pv.counts.newCustomers, 0) // they exist now and would be reused, not duplicated
})
