import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { xml } from './fixtures/tallyRealCompany.js'
import { tallyLive } from './fixtures/tallyLive.js'

/* 2 Jan 2027 (the owner: "yes pls"): at the first connect the open bills, balances and stock come in too, without a file. They must be
   what the file import would have brought, be seen before they are posted, and be posted once. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, OWN = '', FIN = '', WH = '', KEY = ''
before(async () => { ({ app, owner, teardown } = await setup()); [OWN, FIN, WH] = await Promise.all(['layla', 'arjun', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string] })
after(async () => teardown?.())
type Row = Record<string, any>
const CO = 'Real World LLC', FILE = xml(CO, '<TALLYMESSAGE><GODOWN NAME="Sharjah Store"/></TALLYMESSAGE><TALLYMESSAGE><STOCKITEM NAME="Grout"><PARENT>Primary</PARENT><BASEUNITS>Nos</BASEUNITS><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE> 60 Nos</OPENINGBALANCE><OPENINGVALUE>-600.00</OPENINGVALUE></BATCHALLOCATIONS.LIST><BATCHALLOCATIONS.LIST><GODOWNNAME>Sharjah Store</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><OPENINGBALANCE> 15 Nos</OPENINGBALANCE><OPENINGVALUE>-150.00</OPENINGVALUE></BATCHALLOCATIONS.LIST></STOCKITEM></TALLYMESSAGE>')
const day = (n: number) => new Date(Date.now() + 4 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)
const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, cookie = OWN) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie } })
const agent = (url: string, body: string) => app.inject({ method: 'POST', url: `/api/tally-link/agent${url}`, payload: body, headers: { 'content-type': 'application/octet-stream', ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) } })
const open = `<ENVELOPE><COLLECTION>${[CO, 'Second LLC'].map(c => `<COMPANY NAME="${c}"><ALTMSTID> 1</ALTMSTID><ALTVCHID> 1</ALTVCHID><STARTINGFROM>20260101</STARTINGFROM></COMPANY>`).join('')}</COLLECTION></ENVELOPE>`
const jobs = async () => (await agent('/hello?state=open', open)).json().jobs as { id: string; xml: string }[]
const state = async () => (await call('GET', '/tally-link')).json()
const tb = async () => Object.fromEntries(((await call('GET', '/trial-balance', undefined, FIN)).json().rows as Row[]).map(r => [r.name, Math.round((Number(r.debit) - Number(r.credit)) * 100) / 100]).filter(r => r[1])) as Record<string, number>
/** Tally on the PC: every question is answered until nothing is asked. */
const answer = async (live: ReturnType<typeof tallyLive>) => {
  const seen: string[] = []
  for (let i = 0; i < 12; i++) {
    const js = await jobs(); if (!js.length) break
    for (const j of js) {
      const part = j.id.split(':')[1]!, item = /<STOCKITEMNAME>([^<]+)</.exec(j.xml)?.[1]
      const r = await agent(`/result?job=${encodeURIComponent(j.id)}`, j.id === 'masters' ? live.masters : item ? live.query(item.replace(/&amp;/g, '&')) : live.answers[part as 'ledgers'])
      assert.equal(r.statusCode, 200, r.body); seen.push(`${j.id}${r.json().ok ? '' : ' no'}`)
    }
  }
  return seen
}
const connect = async () => {
  const f = (await call('POST', '/tally-link/connector', {})).json().text; KEY = ''
  KEY = (await agent('/pair?pc=B', /-Code '([^']+)'/.exec(f)![1]!)).json().key; await jobs()
}
const opts = { branchId: 'BR-DXB', defaultWh: 'WH-DXB-MAIN', godownMap: { 'Sharjah Store': 'WH-SHJ' } }
let whs: Row[] = []

test('with balances, the first read asks for the day before the start date; nothing is posted yet', async () => {
  const wl = (await call('GET', '/warehouses')).json(); whs = Array.isArray(wl) ? wl : wl.rows ?? (await owner.query(`SELECT id, name FROM warehouse WHERE company_id='marwa'`)).rows; const shj = whs.find(w => /sharjah/i.test(w.name))!; opts.godownMap['Sharjah Store'] = shj.id
  await connect()
  const was = await tb()
  const s = (await call('PUT', '/tally-link', { tallyCompany: CO, bringSales: false })).json()
  assert.deepEqual([s.bring, s.startDate, s.balancesIn, s.openingReady], ['all', day(0), null, false], 'balances are offered first')
  assert.deepEqual((await jobs()).map(j => j.id), ['masters'])
  assert.equal((await call('POST', '/tally-link/opening', opts)).statusCode, 400, 'not read yet'); assert.equal((await call('POST', '/tally-link/start', opts)).statusCode, 400)
  const seen = await answer(tallyLive(FILE, day(-1)))
  assert.deepEqual(seen, ['masters', ...['ledgers', 'bills', 'items', 'batches'].map(p => `open:${p}:${day(-1)}`)])
  assert.equal((await state()).openingReady, true); assert.deepEqual(await tb(), was)
  for (const c of [FIN, WH]) assert.equal((await call('POST', '/tally-link/opening', opts, c)).statusCode, 403)
})

test('what it would post is what the file import of the same day would post', async () => {
  const a = (await call('POST', '/tally-link/opening', opts)).json(), b = (await call('POST', '/import/tally/preview', { xml: FILE, ...opts })).json()
  assert.deepEqual(a.errors, []); assert.deepEqual(a.totals, b.totals); assert.deepEqual(a.counts, b.counts)
  for (const k of ['balances', 'customers', 'suppliers', 'items', 'newAccounts'] as const) assert.deepEqual(a[k], b[k], k)
  assert.deepEqual(a.stores.sort(), ['Main Location', 'Sharjah Store'])
  // the checks of the file import hold here too
  assert.match((await call('POST', '/tally-link/opening', { ...opts, defaultWh: undefined, godownMap: {} })).json().errors.join(' '), /choose the warehouse/)
  assert.equal((await call('POST', '/tally-link/start', { ...opts, defaultWh: 'NOPE' })).statusCode, 400)
  assert.equal((await state()).step, 'check')
})

test('another start date is read again; masters only needs no more; Educational mode is caught', async () => {
  assert.equal((await call('PUT', '/tally-link', { startDate: day(1) })).statusCode, 400, 'not in the future')
  assert.equal((await call('PUT', '/tally-link', { startDate: day(-9) })).json().openingReady, false)
  const js = await jobs(); assert.deepEqual(js.map(j => j.id.slice(-10)), Array(4).fill(day(-10)), 'the masters are not read again')
  const live = tallyLive(FILE, day(-10))
  assert.equal((await agent(`/result?job=open:bills:${day(-1)}`, live.answers.bills)).json().ok, true); assert.equal((await state()).openingLeft, 4, 'an answer for the day chosen before is dropped')
  const wrong = await agent(`/result?job=open:ledgers:${day(-10)}`, tallyLive(FILE, '2026-12-01').answers.ledgers)
  assert.equal(wrong.json().ok, false); assert.match(wrong.json().message, /Educational mode/); assert.match((await state()).log[0].summary.message, /Educational mode/)
  let s = (await call('PUT', '/tally-link', { bring: 'masters' })).json(); assert.deepEqual([s.bring, s.openingLeft, s.openingReady], ['masters', 0, false]); assert.deepEqual(await jobs(), [])
  s = (await call('PUT', '/tally-link', { bring: 'all', startDate: day(0) })).json(); assert.equal(s.openingLeft, 4)
  // this time Tally names no godowns in one go: each item is asked for
  const seen = await answer(tallyLive(FILE, day(-1), { batches: false })); assert.ok(seen.includes(`open:item0:${day(-1)}`)); assert.equal((await state()).openingReady, true)
})

test('Start posts them once, and the next reads add nothing', async () => {
  const was = await tb(), pl = (await call('POST', '/tally-link/opening', opts)).json()
  const r = await call('POST', '/tally-link/start', opts); assert.equal(r.statusCode, 200, r.body)
  const s = r.json(); assert.equal(s.step, 'live'); assert.equal(s.balancesIn, day(0)); assert.equal(s.log[0].kind, 'opening'); assert.equal(s.log[0].summary.bills, pl.counts.openingInvoices + pl.counts.openingBills)
  const is = await tb(), by = (n: string) => Math.round(((is[n] ?? 0) - (was[n] ?? 0)) * 100) / 100
  assert.equal(by('Emirates NBD') || is['Emirates NBD'], -(-50000)); assert.equal(is['Owner Capital'], -40000); assert.equal(is['Site Wages'], 3000)
  const inv = (await owner.query(`SELECT customer_ref AS ref, total::float AS total, p.name FROM sales_invoice s JOIN party p ON p.company_id=s.company_id AND p.id=s.customer_id WHERE s.company_id='marwa' AND s.opening AND p.name IN ('Nairobi Traders','Lump Sum Trading','Partly On Account LLC') ORDER BY p.name, ref`)).rows
  assert.deepEqual(inv, [{ ref: 'INV-7', total: 4200, name: 'Lump Sum Trading' }, { ref: 'On account', total: 800, name: 'Lump Sum Trading' }, { ref: 'EXP-1', total: 3672.5, name: 'Nairobi Traders' }, { ref: 'INV-9', total: 10000, name: 'Partly On Account LLC' }])
  const grout = (await owner.query(`SELECT l.wh, sum(l.qty)::float AS qty FROM stock_adjustment a JOIN stock_adjustment_line x ON x.company_id=a.company_id AND x.adjustment_id=a.id JOIN item i ON i.company_id=x.company_id AND i.sku=x.sku CROSS JOIN LATERAL (SELECT a.wh, x.qty) l WHERE i.name='Grout' GROUP BY l.wh`)).rows
  assert.deepEqual(new Map(grout.map(g => [g.wh, g.qty])), new Map([['WH-DXB-MAIN', 60], [opts.godownMap['Sharjah Store'], 15]]))
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM tally_link_opening')).rows[0].n, 0, 'the answers are not kept')
  await call('POST', '/tally-link/start', opts); assert.deepEqual(await tb(), is, 'a second click changes nothing')
  assert.deepEqual(await answer(tallyLive(FILE, day(-1))), ['masters']); assert.deepEqual(await tb(), is)
})

test('once in, they are not offered again: here, after connecting again, or as a file', async () => {
  assert.equal((await call('PUT', '/tally-link', { bring: 'all' })).statusCode, 409)
  assert.match((await call('POST', '/import/tally/preview', { xml: FILE, ...opts })).json().errors[0], /already brought in/)
  await call('DELETE', '/tally-link'); await connect()
  const s = (await call('PUT', '/tally-link', { tallyCompany: CO })).json(); assert.equal(s.bring, 'masters'); assert.equal(s.balancesIn, day(0))
})

test('connected with masters only, the balances can come on the start date from the live screen', async () => {
  const file = FILE.replaceAll(CO, 'Second LLC')
  await call('PUT', '/tally-link', { tallyCompany: 'Second LLC', bring: 'masters' }); await answer(tallyLive(file, day(-1))); assert.equal((await call('POST', '/tally-link/start', {})).json().step, 'live')
  const s = (await call('PUT', '/tally-link', { bring: 'all', startDate: day(0) })).json(); assert.deepEqual([s.step, s.preview, s.openingReady], ['check', null, false])
  assert.equal((await answer(tallyLive(file, day(-1)))).length, 5)
  assert.equal((await state()).openingReady, true)
  // books closed: refused like a file
  await owner.query(`UPDATE company SET books_closed_through=$1 WHERE id='marwa'`, [day(0)])
  assert.match((await call('POST', '/tally-link/start', opts)).json().message ?? '', /books are closed/)
  await owner.query(`UPDATE company SET books_closed_through=NULL WHERE id='marwa'`)
})
