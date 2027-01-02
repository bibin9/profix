import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { months, readCompanies, tallyText } from '../src/tallyLink.js'

/* The live link from Tally (2 Jan 2027): the connector signs in with a one-time code, reads only, nothing is added before the
   administrator starts it, and what comes in twice, renamed or deleted here is not added again. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', WH = '', KEY = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; WH = c[3]!
})
after(async () => teardown?.())
const CO = 'Sand & Sea LLC'
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const agent = (url: string, body: string | Buffer, key = KEY) => app.inject({ method: 'POST', url: `/api/tally-link/agent${url}`, payload: body, headers: { 'content-type': 'application/octet-stream', ...(key ? { authorization: `Bearer ${key}` } : {}) } })
let mst = 1, vch = 1
const companies = (...n: string[]) => `<ENVELOPE><BODY><DATA><COLLECTION>${n.map(x => `<COMPANY NAME="${x.replace('&', '&amp;')}"><ALTMSTID TYPE="Number"> ${mst}</ALTMSTID><ALTVCHID TYPE="Number"> ${vch}</ALTVCHID></COMPANY>`).join('')}</COLLECTION></DATA></BODY></ENVELOPE>`
const hello = async (body = companies(CO, 'Other Co'), state = 'open') => { const r = await agent(`/hello?state=${state}`, body); assert.equal(r.statusCode, 200, r.body); return r.json() as { jobs: { id: string; xml: string }[]; wait: number; ask: string } }
const ledger = (guid: string, name: string, parent: string) => `<TALLYMESSAGE><LEDGER NAME="${name}"><GUID>${guid}</GUID><PARENT>${parent}</PARENT><OPENINGBALANCE>-500.00</OPENINGBALANCE></LEDGER></TALLYMESSAGE>`
const item = (guid: string, name: string) => `<TALLYMESSAGE><STOCKITEM NAME="${name}"><GUID>${guid}</GUID><PARENT>Primary</PARENT><BASEUNITS>Nos</BASEUNITS></STOCKITEM></TALLYMESSAGE>`
const masters = (...x: string[]) => `<ENVELOPE><HEADER/><BODY><IMPORTDATA><REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>${CO.replace('&', '&amp;')}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA><TALLYMESSAGE><UNIT NAME="Nos"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE>${x.join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
const sale = (no: string, date: string, party: string, it: string, qty: number, rate: number, type = 'Sales') => `<TALLYMESSAGE><VOUCHER VCHTYPE="${type}"><DATE>${date.replace(/-/g, '')}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${no}</VOUCHERNUMBER><PARTYLEDGERNAME>${party}</PARTYLEDGERNAME><ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${it}</STOCKITEMNAME><RATE>${rate}.00/Nos</RATE><AMOUNT>${qty * rate}.00</AMOUNT><ACTUALQTY> ${qty} Nos</ACTUALQTY><BILLEDQTY> ${qty} Nos</BILLEDQTY></ALLINVENTORYENTRIES.LIST></VOUCHER></TALLYMESSAGE>`
const BASE = [ledger('g1', 'Coral Traders', 'Sundry Debtors'), ledger('g2', 'Pearl Supplies', 'Sundry Creditors'), ledger('g3', 'Van Running', 'Indirect Expenses'), item('i1', 'Brass Tap')]
const day = (n: number) => new Date(Date.now() + 4 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)
const finds = async (kind: string, q: string) => (await call('GET', `/${kind}?q=${encodeURIComponent(q)}`, OWN)).json().total as number
const state = async () => (await call('GET', '/tally-link', OWN)).json()
const history = async () => (await owner.query(`SELECT voucher_no AS no, qty::float AS qty, source FROM sales_history WHERE company_id='marwa' ORDER BY voucher_no, id`)).rows
const rest = () => owner.query(`UPDATE tally_link SET masters_at=masters_at - interval '20 min', sales_at=sales_at - interval '20 min', hold_until=NULL`)

test('only an administrator sees, connects, changes, starts or disconnects it', async () => {
  for (const c of [FIN, SAL, WH]) for (const [m, u] of [['GET', ''], ['POST', '/connector'], ['PUT', ''], ['POST', '/start'], ['POST', '/opening'], ['POST', '/sync'], ['DELETE', '']] as const)
    assert.equal((await call(m, `/tally-link${u}`, c, m === 'GET' || m === 'DELETE' ? undefined : {})).statusCode, 403, `${m} ${u}`)
  assert.equal((await app.inject({ method: 'GET', url: '/api/tally-link' })).statusCode, 401)
  assert.equal((await state()).step, 'install')
})

test('the connector file carries a code that works once; without a key nothing is taken', async () => {
  const f = (await call('POST', '/tally-link/connector', OWN, {})).json()
  assert.match(f.fileName, /\.cmd$/); assert.ok(f.text.startsWith('@echo off\r\n')); assert.ok(!/[^\r]\n/.test(f.text), 'CRLF line ends')
  assert.equal(f.text.split('#PS1#').length, 3, 'the marker is in the command and once at the end of it')
  const code = /-Code '([^']+)'/.exec(f.text)![1]!
  assert.equal((await agent('/hello?state=open', '', '')).statusCode, 401)
  assert.equal((await agent('/pair?pc=X', 'wrong-code', '')).statusCode, 400)
  const p = await agent('/pair?pc=ACCOUNTS-PC', code, '')
  assert.equal(p.statusCode, 200, p.body); KEY = p.json().key
  assert.equal((await agent('/pair?pc=OTHER', code, '')).statusCode, 400, 'used up')
  const row = (await owner.query('SELECT token_hash, code_hash FROM tally_link')).rows[0]
  assert.notEqual(row.token_hash, KEY); assert.equal(row.code_hash, null)
  const late = (await call('POST', '/tally-link/connector', OWN, {})).json().text
  await owner.query(`UPDATE tally_link SET code_expires_at=now() - interval '1 minute'`)
  assert.equal((await agent('/pair', /-Code '([^']+)'/.exec(late)![1]!, '')).statusCode, 400, 'too old')
  const s = await state()
  assert.equal(s.step, 'choose'); assert.equal(s.pc, 'ACCOUNTS-PC'); assert.ok(!JSON.stringify(s).includes(KEY))
})

test('the company is chosen from the ones open in Tally, and every question only reads', async () => {
  const h = await hello()
  assert.deepEqual(h.jobs, []); assert.match(h.ask, /<TALLYREQUEST>Export</)
  assert.deepEqual((await state()).companies, [CO, 'Other Co'])
  assert.equal((await call('PUT', '/tally-link', OWN, { tallyCompany: 'Not Open' })).statusCode, 400)
  assert.equal((await call('POST', '/tally-link/start', OWN, {})).statusCode, 400, 'nothing to check yet')
  assert.equal((await call('PUT', '/tally-link', OWN, { tallyCompany: CO, salesFrom: day(-40), bring: 'masters' })).statusCode, 200)
  const j = (await hello()).jobs
  assert.deepEqual(j.map(x => x.id), ['masters']); assert.match(j[0]!.xml, /<SVCURRENTCOMPANY>Sand &amp; Sea LLC</); assert.match(j[0]!.xml, /^<ENVELOPE><HEADER><TALLYREQUEST>Export Data</)
})

test('the first read is only counted; nothing is added before Start', async () => {
  const r = await agent('/result?job=masters', Buffer.from('\ufeff' + masters(...BASE), 'utf16le'))
  assert.deepEqual(r.json(), { ok: true })
  const s = await state()
  assert.equal(s.step, 'check'); assert.deepEqual([s.preview.counts.customers, s.preview.counts.suppliers, s.preview.counts.accounts, s.preview.counts.items], [1, 1, 1, 1])
  assert.equal(await finds('customers', 'Coral'), 0)
  assert.deepEqual((await hello()).jobs, [], 'waits for the administrator')
  assert.equal((await agent(`/result?job=sales:${day(-5)}:${day(0)}`, masters(sale('1', day(0), 'Coral Traders', 'Brass Tap', 1, 1)))).json().ok, false)
})

test('once started the masters come in with no balance, then the sales month by month, left as history', async () => {
  const books = async () => (await owner.query('SELECT count(*)::int AS n FROM journal')).rows[0].n
  const before = await books()
  assert.equal((await call('POST', '/tally-link/start', OWN, {})).json().step, 'live')
  assert.deepEqual((await hello()).jobs.map(j => j.id), ['masters'])
  assert.equal((await agent('/result?job=masters', masters(...BASE))).json().ok, true)
  assert.equal(await finds('customers', 'Coral'), 1); assert.equal(await finds('suppliers', 'Pearl'), 1); assert.equal(await finds('items', 'Brass Tap'), 1)
  const jobs = (await hello()).jobs
  assert.deepEqual(jobs.map(j => j.id), months(day(-40), day(0)).slice(0, 3).map(m => `sales:${m.from}:${m.to}`))
  // one answer holds more days than asked, a return and a customer PROfixs does not have
  const all = masters(sale('S-1', day(-40), 'Coral Traders', 'Brass Tap', 3, 20), sale('S-2', day(0), 'Coral Traders', 'Brass Tap', 5, 21), sale('S-3', day(0), 'Walk-in', 'Brass Tap', 1, 30), sale('CN-1', day(0), 'Coral Traders', 'Brass Tap', 1, 20, 'Credit Note'))
  for (const j of jobs) assert.equal((await agent(`/result?job=${j.id}`, all)).json().ok, true)
  assert.deepEqual((await history()).map(r => [r.no, r.qty, r.source]), [['S-1', 3, 'tally-live'], ['S-2', 5, 'tally-live']])
  assert.equal(await books(), before, 'nothing is posted')
  assert.deepEqual((await hello()).jobs, [], 'all read')
  const s = await state(); assert.ok(s.salesAt && s.mastersAt); assert.ok(s.log.some((x: { kind: string }) => x.kind === 'sales'))
})

test('nothing is read again until something changes in Tally; then only what is new is added', async () => {
  await rest(); assert.deepEqual((await hello()).jobs, [])
  mst++
  assert.deepEqual((await hello()).jobs.map(j => j.id), ['masters'])
  // renamed in Tally, one new, and one whose item was renamed here
  const sku = (await call('GET', '/items?q=Brass Tap', OWN)).json().rows[0].sku
  await owner.query(`UPDATE item SET name='Brass Tap 1/2 inch' WHERE company_id='marwa' AND sku=$1`, [sku])
  await agent('/result?job=masters', masters(ledger('g1', 'Coral Trading LLC', 'Sundry Debtors'), ...BASE.slice(1), ledger('g4', 'Dune Fitout', 'Sundry Debtors')))
  assert.equal(await finds('customers', 'Coral'), 1); assert.equal(await finds('customers', 'Dune'), 1); assert.equal(await finds('items', 'Brass Tap'), 1)
  const top = (await state()).log[0]
  assert.equal(top.summary.counts.customers, 1); assert.match(top.summary.notes[0], /Coral Traders is now called Coral Trading LLC in Tally/)
  await owner.query(`UPDATE item SET name='Brass Tap' WHERE company_id='marwa' AND sku=$1`, [sku])
  // an invoice corrected and one deleted in Tally
  await rest(); vch++
  const jobs = (await hello()).jobs
  assert.ok(jobs.length && jobs.every(j => j.id.startsWith('sales:')))
  for (const j of jobs) await agent(`/result?job=${j.id}`, masters(sale('S-2', day(0), 'Coral Traders', 'Brass Tap', 9, 21)))
  assert.deepEqual((await history()).map(r => [r.no, r.qty]), [['S-2', 9]])
  assert.deepEqual((await hello()).jobs, [])
})

test('Sync now reads at once; pause stops it; a fault is shown once and tried again later', async () => {
  await call('POST', '/tally-link/sync', OWN, {}); assert.deepEqual((await hello()).jobs.map(j => j.id), ['masters'])
  for (let i = 0; i < 2; i++) { await owner.query('UPDATE tally_link SET hold_until=NULL'); assert.equal((await agent('/result?job=masters', `<RESPONSE><LINEERROR>Could not set 'SVCurrentCompany'</LINEERROR></RESPONSE>`)).json().ok, false) }
  let s = await state(); assert.match(s.log[0].summary.message, /Could not set/); assert.equal(s.log.filter((x: { ok: boolean }) => !x.ok).length, 1)
  assert.deepEqual((await hello()).jobs, [], 'waits before the next try')
  await call('PUT', '/tally-link', OWN, { paused: true }); assert.deepEqual((await hello()).jobs, [])
  await call('POST', '/tally-link/sync', OWN, {}); s = await state(); assert.equal(s.paused, false); assert.equal(s.asked, true)
  assert.deepEqual((await hello(companies('Other Co'))).jobs, [], 'the company is not open'); assert.equal((await state()).companyOpen, false)
  await hello('', 'closed'); assert.equal((await state()).tallyOpen, false)
})

test('it stops when the administrator who started it may no longer import', async () => {
  await owner.query(`UPDATE app_user SET active=false WHERE company_id='marwa' AND id=(SELECT started_by FROM tally_link)`)
  await hello(); const r = await agent('/result?job=masters', masters(...BASE, item('i9', 'Secret Item')))
  assert.match(r.json().message, /can no longer import/)
  await owner.query(`UPDATE app_user SET active=true WHERE company_id='marwa'`)
  OWN = await login(app, 'layla@marwacoast.example')
  assert.equal(await finds('items', 'Secret Item'), 0)
})

test('disconnected: the key stops, the records stay, and connecting again adds nothing twice', async () => {
  const other = (await owner.query(`SELECT count(*)::int AS n FROM tally_link`)).rows[0].n; assert.equal(other, 1)
  assert.equal((await call('DELETE', '/tally-link', OWN)).json().step, 'install')
  const r = await agent('/hello?state=open', companies(CO)); assert.equal(r.statusCode, 401); assert.equal(r.json().error, 'tally_link_gone')
  assert.equal(await finds('customers', 'Coral'), 1)
  const f = (await call('POST', '/tally-link/connector', OWN, {})).json().text
  KEY = (await agent('/pair?pc=B', /-Code '([^']+)'/.exec(f)![1]!, '')).json().key
  await hello(); await call('PUT', '/tally-link', OWN, { tallyCompany: CO }); await hello()
  await agent('/result?job=masters', masters(ledger('g1', 'Coral Trading LLC', 'Sundry Debtors'), ...BASE.slice(1)))
  assert.deepEqual(Object.values((await state()).preview.counts), [0, 0, 0, 0, 0])
})

test('reading: encodings, company names, months', () => {
  assert.equal(tallyText(Buffer.from('<A/>', 'utf16le')), '<A/>'); assert.equal(tallyText(Buffer.from('\ufeff<A>م</A>', 'utf8')), '<A>م</A>')
  assert.deepEqual(readCompanies('<X><COMPANY><NAME TYPE="String">A &amp; B</NAME><ALTMSTID> 7</ALTMSTID></COMPANY></X>'), [{ name: 'A & B', masters: '7', vouchers: '', year: '', books: '' }])
  assert.equal(readCompanies('<X><COMPANY NAME="A"><STARTINGFROM TYPE="Date">20240401</STARTINGFROM></COMPANY></X>')[0]!.year, '2024-04-01')
  assert.deepEqual(months('2026-01-30', '2026-03-02'), [{ from: '2026-01-30', to: '2026-01-31' }, { from: '2026-02-01', to: '2026-02-28' }, { from: '2026-03-01', to: '2026-03-02' }])
})
