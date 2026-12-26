import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// BRD v1.3 stream A: the CT registration number (BR-80), the trade licence expiry (BR-81) and the TRN at most 15
// characters (BR-74) on customers and suppliers.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', SAL = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; SAL = c[1]!
})
after(async () => teardown?.())
type Res = { statusCode: number; body: string; json: () => any } // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<Res>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const no = async (r: Promise<Res>, code: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); assert.match(x.body, re) }
const REG = { contact: 'Huda Salem', email: 'accounts@test.example', phone: '04 555 0100', phoneCode: '+971', city: 'Dubai', country: 'AE', vatStatus: 'registered', address: 'Bay Sq 4', state: 'Dubai' }

test('a customer keeps its CT registration number and trade licence expiry; the date cannot be cleared (26 Dec)', async () => {
  const c = await ok(send('POST', '/api/customers', { name: 'CT Trading', ...REG, trn: '100123456790013', ctNo: '100987654300003', tradeLicenceNo: 'TL-901', tradeLicenceExpiry: '2027-01-10' }, SAL))
  assert.equal(c.ctNo, '100987654300003'); assert.equal(c.tradeLicenceExpiry, '2027-01-10'); assert.equal(c.tradeLicenceNo, 'TL-901')
  const res = await ok(get('/api/customers?q=CT%20Trading', SAL))
  const list = (res.rows ?? res) as { id: string; ctNo: string; tradeLicenceExpiry: string | null }[]
  const row = list.find(x => x.id === c.id)!
  assert.equal(row.ctNo, '100987654300003'); assert.equal(row.tradeLicenceExpiry, '2027-01-10')
  // a field left out keeps what is stored; since 26 Dec a UAE company cannot lose its date
  const kept = await ok(send('PUT', `/api/customers/${c.id}`, { name: 'CT Trading', ...REG, trn: '100123456790013', version: c.version }, SAL))
  assert.equal(kept.ctNo, '100987654300003'); assert.equal(kept.tradeLicenceExpiry, '2027-01-10')
  await no(send('PUT', `/api/customers/${c.id}`, { name: 'CT Trading', ...REG, trn: '100123456790013', tradeLicenceExpiry: '', version: kept.version }, SAL), 400, /Trade licence expiry/)
  assert.equal((await owner.query(`SELECT to_char(trade_licence_expiry,'YYYY-MM-DD') AS d FROM party WHERE company_id='marwa' AND id=$1`, [c.id])).rows[0].d, '2027-01-10')
})

test('the same fields on a supplier', async () => {
  const s = await ok(send('POST', '/api/suppliers', { name: 'CT Supplies', ...REG, trn: '100123456790024', ctNo: 'CT-77', tradeLicenceExpiry: '2026-12-01' }, OWN))
  assert.equal(s.ctNo, 'CT-77'); assert.equal(s.tradeLicenceExpiry, '2026-12-01')
})

test('a CT number over 15 characters, a date that is not a date and a TRN over 15 characters are refused', async () => {
  await no(send('POST', '/api/customers', { name: 'Too Long CT', ...REG, trn: '100123456790035', ctNo: '1234567890123456' }, SAL), 400, /at most 15 characters/)
  await no(send('POST', '/api/customers', { name: 'Bad Date', ...REG, trn: '100123456790035', tradeLicenceExpiry: '10/01/2027' }, SAL), 400, /trade licence expiry as a date/)
  await no(send('POST', '/api/customers', { name: 'Long TRN', ...REG, trn: '1001234567900351' }, SAL), 400, /15 digits/)
  // nothing was saved by the refused requests
  const n = (await owner.query<{ n: string }>(`SELECT count(*) AS n FROM party WHERE name IN ('Too Long CT', 'Bad Date', 'Long TRN')`)).rows[0]!.n
  assert.equal(Number(n), 0)
})
