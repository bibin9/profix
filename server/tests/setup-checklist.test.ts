import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { createCompany } from '../src/company.js'
import { setup, login } from './helpers.js'

/* Report step 4 (21 Dec): the setup checklist on a new company's Home, for its Owner.
   The sample company (made before, like every company on UAT today) has none. A new company starts with all eight steps
   open; each ticks itself from the company's records; Do later and Hide are the Owner's, kept per company and audited. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
const PW = 'Fresh-setup-2026'
let MARWA = '', FRESH = '', FIN = '', OTHER = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  MARWA = await login(app, 'layla@marwacoast.example')
  await createCompany(owner, { id: 'fresh-setup', name: 'Fresh Setup Trading', owner: { email: 'boss@freshsetup.example', name: 'Boss', password: PW } })
  await createCompany(owner, { id: 'other-setup', name: 'Other Setup Trading', owner: { email: 'zed@othersetup.example', name: 'Zed', password: PW } })
  FRESH = await login(app, 'boss@freshsetup.example', PW)
  OTHER = await login(app, 'zed@othersetup.example', PW)
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
type Step = { id: string; done: boolean; later: boolean }
const list = async (cookie: string) => ok(req('GET', '/api/setup-checklist', cookie)) as Promise<{ show: boolean; steps?: Step[]; done?: number; total?: number }>
const step = async (cookie: string, id: string) => (await list(cookie)).steps!.find(s => s.id === id)!

test('the sample company, made before the checklist, has none: its Owner sees Home as before', async () => {
  assert.deepEqual(await list(MARWA), { show: false })
  assert.equal((await req('POST', '/api/setup-checklist/hide', MARWA)).statusCode, 404)
})

test('a new company starts with all eight steps open, in order, for its Owner', async () => {
  const l = await list(FRESH)
  assert.equal(l.show, true)
  assert.deepEqual(l.steps!.map(s => s.id), ['company', 'vat', 'branches', 'import', 'opening', 'users', 'first-sale', 'einvoicing'])
  assert.equal(l.done, 0); assert.equal(l.total, 8)
  assert.ok(l.steps!.every(s => !s.done && !s.later))
})

test('each step ticks itself from the company\'s own records', async () => {
  // company details and VAT number, on Company Profile
  const co = await ok(req('GET', '/api/company', FRESH))
  await ok(req('PUT', '/api/company', FRESH, { version: co.version, name: co.name, legalName: 'Fresh Setup Trading LLC', address: 'Shop 2, Al Quoz 1, Dubai', trn: '100777888900003' }))
  assert.equal((await step(FRESH, 'company')).done, true)
  assert.equal((await step(FRESH, 'vat')).done, true)
  // a branch with a warehouse
  assert.equal((await step(FRESH, 'branches')).done, false)
  await owner.query(`INSERT INTO branch (company_id, id, code, name, city) VALUES ('fresh-setup','BR-DXB','DXB','Dubai','Dubai')`)
  assert.equal((await step(FRESH, 'branches')).done, false, 'a branch with no warehouse is not done')
  await owner.query(`INSERT INTO warehouse (company_id, id, code, name, branch_id) VALUES ('fresh-setup','WH-DXB-MAIN','DXB-MAIN','Dubai main store','BR-DXB')`)
  assert.equal((await step(FRESH, 'branches')).done, true)
  // items and customers or suppliers
  await ok(req('POST', '/api/items', FRESH, { brand: 'Generic', sku: 'FS-1', name: 'Fresh item', uom: 'PCS', salePrice: '20', reorderLevel: '1' }))
  assert.equal((await step(FRESH, 'import')).done, false, 'items alone are not done')
  const cust = await ok(req('POST', '/api/customers', FRESH, { name: 'First Customer LLC', city: 'Dubai', country: 'AE', vatTreatment: 'standard' }))
  assert.equal((await step(FRESH, 'import')).done, true)
  // opening stock
  await ok(req('POST', '/api/items/FS-1/opening-stock', FRESH, { qty: '10', unitCost: '8', stores: [{ wh: 'WH-DXB-MAIN', qty: '10' }] }))
  assert.equal((await step(FRESH, 'opening')).done, true)
  // a second user
  const roles = await ok(req('GET', '/api/roles', FRESH))
  const fin = (roles.roles ?? roles).find((r: { id: string }) => r.id === 'finance')
  assert.ok(fin, 'a finance role')
  await ok(req('POST', '/api/users', FRESH, { email: 'fin@freshsetup.example', name: 'Fin', roleId: 'finance', branches: 'all', password: 'Copper-ledger-2026' }))
  assert.equal((await step(FRESH, 'users')).done, true)
  // the starting password is changed in a step of its own, not part of this test
  await owner.query(`UPDATE app_user SET must_change_pw=false WHERE company_id='fresh-setup' AND email='fin@freshsetup.example'`)
  FIN = await login(app, 'fin@freshsetup.example', 'Copper-ledger-2026')
  // a first quotation
  await ok(req('POST', '/api/quotations', FRESH, { customerId: cust.id, branchId: 'BR-DXB', lines: [{ sku: 'FS-1', qty: 1 }] }))
  assert.equal((await step(FRESH, 'first-sale')).done, true)
  // e-invoicing set up with an appointed ASP and the trade licence
  await ok(req('PUT', '/api/einvoicing/settings', FRESH, { asp: 'wafeq', appointed: false, licenceNo: 'CN-777888' }))
  assert.equal((await step(FRESH, 'einvoicing')).done, false, 'an ASP not yet appointed is not done')
  await ok(req('PUT', '/api/einvoicing/settings', FRESH, { asp: 'wafeq', appointed: true, licenceNo: 'CN-777888' }))
  const l = await list(FRESH)
  assert.equal(l.done, 8, JSON.stringify(l.steps))
})

test('Do later puts a step off and back, only while it is not done; each change is in the Audit Log', async () => {
  let l = await list(OTHER)
  assert.equal(l.done, 0)
  await ok(req('PUT', '/api/setup-checklist/steps/opening', OTHER, { later: true }))
  assert.equal((await step(OTHER, 'opening')).later, true)
  await ok(req('PUT', '/api/setup-checklist/steps/opening', OTHER, { later: false }))
  assert.equal((await step(OTHER, 'opening')).later, false)
  await ok(req('PUT', '/api/setup-checklist/steps/users', OTHER, { later: true }))
  l = await list(OTHER)
  assert.deepEqual(l.steps!.filter(s => s.later).map(s => s.id), ['users'])
  assert.equal((await req('PUT', '/api/setup-checklist/steps/nope', OTHER, { later: true })).statusCode, 400)
  const log = (await owner.query(`SELECT action, entity_id FROM audit_log WHERE company_id='other-setup' AND entity='setup_checklist' ORDER BY at`)).rows
  assert.deepEqual(log.map(r => `${r.action}:${r.entity_id}`), ['later:opening', 'undo_later:opening', 'later:users'])
})

test('only the Owner sees and changes it: another role gets nothing to show and is refused', async () => {
  assert.deepEqual(await list(FIN), { show: false })
  assert.equal((await req('PUT', '/api/setup-checklist/steps/opening', FIN, { later: true })).statusCode, 403)
  assert.equal((await req('POST', '/api/setup-checklist/hide', FIN)).statusCode, 403)
})

test('each company keeps its own: putting a step off in one changes nothing in another', async () => {
  assert.equal((await step(FRESH, 'users')).later, false)
  const rows = (await owner.query(`SELECT company_id, later FROM setup_checklist WHERE company_id IN ('fresh-setup','other-setup') ORDER BY company_id`)).rows
  assert.deepEqual(rows.map(r => [r.company_id, r.later]), [['fresh-setup', []], ['other-setup', ['users']]])
})

test('the Owner hides it for good; it stays hidden and the hide is in the Audit Log', async () => {
  await ok(req('POST', '/api/setup-checklist/hide', OTHER))
  assert.deepEqual(await list(OTHER), { show: false })
  await ok(req('POST', '/api/setup-checklist/hide', OTHER)) // again: nothing more happens
  assert.equal((await req('PUT', '/api/setup-checklist/steps/opening', OTHER, { later: true })).statusCode, 200) // kept, though not shown
  assert.deepEqual(await list(OTHER), { show: false })
  const hides = (await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE company_id='other-setup' AND entity='setup_checklist' AND action='hide'`)).rows[0].n
  assert.equal(hides, 1)
  // the other new company still has its own
  assert.equal((await list(FRESH)).show, true)
})

test('a company an Owner adds from the screens starts with the checklist too', async () => {
  const made = await ok(req('POST', '/api/companies', MARWA, { name: 'Marwa Sister Setup', branch: { code: 'SIS', name: 'Al Quoz', city: 'Dubai' } }))
  const row = (await owner.query('SELECT state, later FROM setup_checklist WHERE company_id=$1', [made.id])).rows[0]
  assert.deepEqual(row, { state: 'open', later: [] })
  // the Owner is the same person; on switching to it, their Home shows its checklist with the branch already done
  const sw = await req('POST', '/api/auth/switch', MARWA, { companyId: made.id })
  assert.equal(sw.statusCode, 200, sw.body)
  const set = ([] as string[]).concat(sw.headers['set-cookie'] ?? []).map(c => c.split(';')[0]).join('; ')
  const l = await list(set || MARWA)
  assert.equal(l.show, true)
  assert.equal(l.steps!.find(s => s.id === 'branches')!.done, true)
})
