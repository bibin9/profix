import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { money, readTally } from '../src/tally.js'
import { L, xml } from './fixtures/tallyRealCompany.js'

/* 2 Jan 2027: what real Tally companies hold that a tidy sample does not: balances in a foreign currency, money on account,
   advances, sub-groups, compound and alternate units, part quantities, stock below zero, batches without an expiry date; and
   masters brought in first with the balances at go-live. */
let app: FastifyInstance, teardown: () => Promise<void>, OWN = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  ;[OWN, FIN] = await Promise.all(['layla', 'arjun'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string]
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = async (url: string, cookie = OWN) => { const r = await app.inject({ method: 'GET', url, headers: { cookie } }); assert.equal(r.statusCode, 200, r.body); return r.json() }
const post = (url: string, payload: object, cookie = OWN) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const opts = { defaultWh: 'WH-DXB-MAIN', branchId: 'BR-DXB' }
const code = async (name: string) => ((await get('/api/accounts', FIN)) as Row[]).find(a => a.name === name)
const bal = async (name: string) => { const r = (await get('/api/trial-balance', FIN)).rows.find((x: Row) => x.name === name); return r ? Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100 : 0 }

test('amounts: signs, commas, and a foreign currency balance taken in the base currency', () => {
  for (const [text, n] of [['-1,250.00', -1250], ['4500.00', 4500], ['-$1000.00 @ AED 3.6725/$ = -AED 3672.50', -3672.5], ['$10.00 @ AED 3.6725/$ = AED 36.73', 36.73], ['-AED 20.00', -20], ['(-)75.50', -75.5], ['', 0]] as const) assert.equal(money(text), n, text)
})

test('units: a box of 12 is counted in pieces, and an alternate unit becomes a pack', () => {
  const f = readTally(xml('X'))
  const it = (n: string) => f.items.find(i => i.name === n)!
  assert.deepEqual([it('Hinges').unit, it('Hinges').lots[0]!.qty, it('Hinges').price, it('Hinges').packs], ['Nos', 126, 2, [{ unit: 'Box', factor: 12 }]])
  assert.deepEqual([it('Door Lock').lots[0]!.qty, it('Door Lock').negative[0]!.qty, it('Door Lock').packs], [40, -5, [{ unit: 'Box', factor: 20 }]])
  assert.equal(f.units.find(u => u.name === 'Sq.Ft')!.decimals, 2)
  assert.ok(!f.units.some(u => /of 12/.test(u.name)))
})

test('masters only: everything is added and nothing is posted; the balances come later, once', async () => {
  const x = xml('Real World LLC'), journals = async () => Number((await get('/api/trial-balance', FIN)).rows.reduce((s: number, r: Row) => s + Number(r.debit), 0).toFixed(2))
  const before = await journals()
  const pre = (await post('/api/import/tally/preview', { xml: x, bring: 'masters' })).json()
  assert.deepEqual(pre.errors, []); assert.equal(pre.counts.stockLots + pre.counts.openingInvoices + pre.counts.openingBills + pre.balances.length, 0)
  const r = await post('/api/import/tally', { xml: x, bring: 'masters' })
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(await journals(), before)
  // sub-groups of the chart of accounts come across, one under the other
  const groups = (await get('/api/account-groups', FIN)) as Row[], staff = groups.find(g => g.name === 'Staff Costs')!, site = groups.find(g => g.name === 'Site Staff')!
  assert.equal(staff.parentId, 'g-indirect-exp'); assert.equal(site.parentId, staff.id)
  assert.equal((await code('Site Wages'))!.groupId, site.id)
  assert.ok(!groups.some(g => g.name === 'Export Debtors')) // its ledgers are customers
  const lock = (await get('/api/items?q=Door Lock')).rows[0]
  const full = await get(`/api/items/${lock.sku}`)
  assert.deepEqual(full.units.map((u: Row) => [u.uom, Number(u.factor)]), [['BOX', 20]]); assert.ok(full.catId)

  // go-live: the same file again, now with its balances
  const eq0 = await bal('Opening Balance Equity')
  const p2 = (await post('/api/import/tally/preview', { xml: x, ...opts })).json()
  assert.deepEqual(p2.errors, [])
  for (const w of [/Partly On Account LLC.*2,000\.00 comes in as an advance/, /Lump Sum Trading.*800\.00 comes in as one open amount/, /Door Lock: Tally shows -5/, /Inventory: PROfixs keeps an account of this name/]) assert.ok(p2.warnings.some((t: string) => w.test(t)), String(w) + JSON.stringify(p2.warnings))
  const r2 = await post('/api/import/tally', { xml: x, ...opts })
  assert.equal(r2.statusCode, 200, r2.body)
  assert.equal(r2.json().counts.newCustomers, 0) // the masters are reused, not doubled
  const owed = Object.fromEntries(((await get('/api/receivables', FIN)).rows as Row[]).map(c => [c.name ?? c.customerName ?? c.customer, c.outstanding]))
  const cust = async (n: string) => (await get(`/api/customers?q=${encodeURIComponent(n)}`)).rows[0]
  const out = async (n: string) => { const id = (await cust(n)).id; return ((await get('/api/receivables', FIN)).rows as Row[]).find(c => c.customerId === id)?.outstanding }
  assert.ok(owed)
  assert.equal(await out('Nairobi Traders'), '3672.50'); assert.equal(await out('Partly On Account'), '10000.00'); assert.equal(await out('Lump Sum'), '5000.00')
  assert.equal((await cust('Lump Sum')).trn, '100456789000003')
  assert.equal(await bal('Emirates NBD'), 50000); assert.equal(await bal('Inventory (Tally)'), 700); assert.equal(await bal('Site Wages'), 3000)
  // debits 50000+3000+700+1561+ (3672.50+8000+5000), credits 40000+9000: the rest is Tally's own difference, plus cost rounding
  const diff = Number(r2.json().totals.difference)
  assert.equal(diff, 22943.5)
  assert.ok(Math.abs(await bal('Opening Balance Equity') - eq0 + diff) < 0.05)
  const slab = (await get('/api/items?q=Marble')).rows[0]
  assert.equal(slab.uom, 'SQFT'); assert.equal(Number((await get(`/api/stock?sku=${slab.sku}`))[0].onHand), 10.25)
  const ep = (await get('/api/items?q=Epoxy')).rows[0]
  assert.equal(ep.batchTracked, true); assert.equal(ep.hasExpiry, false)

  // a corrected export is a new file: its balances are refused, its new masters are welcome
  const y = xml('Real World LLC', L('New Customer Co', 'Sundry Debtors', '-100.00'))
  const p3 = (await post('/api/import/tally/preview', { xml: y, ...opts })).json()
  assert.ok(p3.errors.some((e: string) => /already brought in on .*Masters only/.test(e)))
  assert.equal((await post('/api/import/tally', { xml: y, ...opts })).statusCode, 400)
  const r3 = await post('/api/import/tally', { xml: y, bring: 'masters' })
  assert.equal(r3.statusCode, 200, r3.body); assert.equal(r3.json().counts.newCustomers, 1)
  assert.equal(await out('New Customer'), undefined)
})

test('closed books: a go-live date inside them is refused; older open bills come in on the go-live date', async () => {
  const c = await post('/api/period-close', { through: '2026-11-30' }, FIN)
  assert.equal(c.statusCode, 200, c.body)
  const x = xml('Second Company LLC')
  assert.ok((await post('/api/import/tally/preview', { xml: x, date: '2026-11-30', ...opts })).json().errors.some((e: string) => /closed up to 2026-11-30/.test(e)))
  const p = (await post('/api/import/tally/preview', { xml: x, date: '2026-12-31', ...opts })).json()
  assert.ok(p.warnings.some((w: string) => /EXP-1 is already an opening invoice here/.test(w)))
  assert.equal((await post('/api/import/tally', { xml: x, date: '2026-12-31', ...opts })).statusCode, 200)
})
