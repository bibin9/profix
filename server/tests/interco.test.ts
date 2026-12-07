import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* Inter-company charges and netting between two companies of one group, each in its own books. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
const OWNER = 'layla@marwacoast.example', FIN = 'arjun@marwacoast.example', SALES = 'aisha@marwacoast.example'
before(async () => ({ app, owner, teardown } = await setup()))
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const bal = async (company: string, code: string) => {
  const r = await owner.query(`SELECT coalesce(sum(debit - credit),0)::numeric(18,2)::text AS b FROM journal_line WHERE company_id=$1 AND account=$2`, [company, code])
  return r.rows[0].b as string
}
let SIS = ''

test('the Owner raises a charge on a sister company: income and a receivable here, an expense, VAT input and a payable there, in one go', async () => {
  const o = await login(app, OWNER)
  const c = await post('/api/companies', { name: 'Marwa Coast Logistics', branch: { code: 'jaf', name: 'Jebel Ali', city: 'Dubai' } }, o)
  assert.equal(c.statusCode, 200, c.body)
  SIS = c.json().id
  const om = await login(app, OWNER)
  assert.equal((await get('/api/auth/me', om)).json().company.id, 'marwa')
  const v0 = (await get('/api/interco', om)).json()
  const row0 = v0.companies.find((x: { companyId: string }) => x.companyId === SIS)
  assert.ok(row0, 'the sister company is listed')
  assert.deepEqual(row0.actions, ['charge'], 'nothing to net yet: only a charge can be raised')
  const r = await post('/api/interco/charges', { toCompanyId: SIS, memo: 'Shared warehouse rent, December', net: '10000', vat: true }, om)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().total, '10500.00'); assert.equal(r.json().vat, '500.00')
  assert.match(r.json().docNo, /^IC-MCT-\d{4}-00001$/)
  assert.equal(await bal('marwa', '1260'), '10500.00')
  assert.equal(await bal('marwa', '4060'), '-10000.00')
  assert.equal(await bal(SIS, '6850'), '10000.00')
  assert.equal(await bal(SIS, '1410'), '500.00')
  assert.equal(await bal(SIS, '2160'), '-10500.00')
  // the same document is in both companies
  const docs = await owner.query(`SELECT company_id, direction, doc_no FROM interco_charge ORDER BY company_id`)
  assert.equal(docs.rows.length, 2)
  assert.deepEqual(docs.rows.map(x => x.direction).sort(), ['in', 'out'])
  assert.equal(new Set(docs.rows.map(x => x.doc_no)).size, 1)
  // the VAT return of each company carries the charge, and agrees with its VAT accounts
  const d = (await owner.query(`SELECT doc_date::text AS d FROM interco_charge LIMIT 1`)).rows[0].d as string
  const vr = (await get(`/api/reports/vat-return?from=${d}&to=${d}`, om)).json()
  assert.equal(vr.ledger.agrees, true, JSON.stringify(vr.warnings))
  assert.equal(vr.box8.vat, '500.00')
})

test('the sister charges back; netting clears the smaller side in both books and only the difference stays owed', async () => {
  const o = await login(app, OWNER) // opens Marwa Coast, used last
  const sw = await post('/api/auth/switch', { companyId: SIS }, o)
  const os = `profix_session=${sw.cookies.find(x => x.name === 'profix_session')!.value}`
  const r = await post('/api/interco/charges', { toCompanyId: 'marwa', memo: 'Delivery runs, December', net: '4000' }, os)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().total, '4000.00')
  const v = (await get('/api/interco', os)).json()
  const m = v.companies.find((x: { companyId: string }) => x.companyId === 'marwa')
  assert.equal(m.dueFromThem, '4000.00'); assert.equal(m.dueToThem, '10500.00'); assert.equal(m.position, 'we_owe_them')
  assert.equal(m.canNet, '4000.00'); assert.deepEqual(m.actions, ['charge', 'net'])
  assert.equal((await post('/api/interco/net', { companyId: 'marwa', amount: '5000' }, os)).statusCode, 409, 'not more than the smaller side')
  const n = await post('/api/interco/net', { companyId: 'marwa' }, os)
  assert.equal(n.statusCode, 200, n.body)
  assert.equal(n.json().amount, '4000.00')
  // both books: Marwa Coast is owed 6,500 by the sister, the sister owes 6,500
  assert.equal(await bal('marwa', '1260'), '6500.00'); assert.equal(await bal('marwa', '2160'), '0.00')
  assert.equal(await bal(SIS, '2160'), '-6500.00'); assert.equal(await bal(SIS, '1260'), '0.00')
  const after = (await get('/api/interco', os)).json().companies.find((x: { companyId: string }) => x.companyId === 'marwa')
  assert.equal(after.net, '6500.00'); assert.equal(after.canNet, '0.00'); assert.deepEqual(after.actions, ['charge'], 'netting goes once there is nothing left to net')
  assert.equal((await post('/api/interco/net', { companyId: 'marwa' }, os)).statusCode, 409)
  const nets = await owner.query(`SELECT company_id, doc_no, amount FROM interco_netting`)
  assert.equal(nets.rows.length, 2)
  // the audit trail of each company has the entries
  const a = await owner.query(`SELECT company_id FROM audit_log WHERE action='interco_netting'`)
  assert.deepEqual(a.rows.map(x => x.company_id).sort(), ['marwa', SIS].sort())
})

test('finance without access to the sister, and sales, cannot post inter-company; the same document cannot go to this company itself', async () => {
  const f = await login(app, FIN)
  const v = (await get('/api/interco', f)).json()
  assert.equal(v.companies.find((x: { companyId: string }) => x.companyId === SIS)?.canPost ?? false, false)
  assert.equal((await post('/api/interco/charges', { toCompanyId: SIS, memo: 'Try', net: '10' }, f)).statusCode, 403)
  assert.equal((await post('/api/interco/charges', { toCompanyId: 'marwa', memo: 'Try', net: '10' }, f)).statusCode, 400)
  assert.equal((await post('/api/interco/net', { companyId: SIS }, f)).statusCode, 403)
  const s = await login(app, SALES)
  assert.equal((await get('/api/interco', s)).statusCode, 403)
  assert.equal((await post('/api/interco/charges', { toCompanyId: SIS, memo: 'Try', net: '10' }, s)).statusCode, 403)
  // nothing was posted by the refused attempts
  assert.equal(await bal('marwa', '1260'), '6500.00')
})

test('a company created after the change has the inter-company accounts', async () => {
  const r = await owner.query(`SELECT code FROM account WHERE company_id=$1 AND purpose LIKE 'interco%' ORDER BY code`, [SIS])
  assert.deepEqual(r.rows.map(x => x.code), ['1260', '2160', '4060', '6850'])
})
