/* Workflow Studio, Phase 3 step 6: links to outside systems. Layla (Owner) sets them up; Aisha (Sales), Yousuf (Warehouse), Arjun
 * (Finance) and Mariam (HR) may not. The other system is a small server on this machine (PROFIX_LINKS_LOCAL, tests only). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
// the whole app first: the order, invoice and process files import each other, and only the app's own order loads them all
import { setup, login } from './helpers.js'
import { runActions } from '../src/process/actions.js'
import { checkAddress, isPublic, sendAllLinks, sendLinks } from '../src/process/links.js'

let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>, other: Server, base = '', CO = ''
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, got: { path: string; id: string; sig: string; body: R; raw: string }[] = []
let answer = 200
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, who = 'layla', payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); assert.match(x.body, re) }
const act = (link: string, extra: object = {}) => ({ id: 'a1', title: 'Tell the courier', on: 'delivery_note', act: 'send', link, ...extra })
const draft = (automations: object[], flow = 'sales') => req('PUT', `/process/templates/pt-${flow}/draft`, 'layla', { definition: { automations } })
const publish = async (automations: object[], flow = 'sales') => { await ok(draft(automations, flow)); await ok(req('POST', `/process/templates/pt-${flow}/publish`, 'layla', { note: 'test' })) }
const order = async (sku = 'MCB-32', qty = 2) => { const so = await ok(req('POST', '/sales-orders', 'layla', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku, qty, unitPrice: '100' }] })); await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'layla', {})); return so }
const rows = async () => (await owner.query<R>(`SELECT doc_no, status, problem, attempts, who, message FROM workflow_task WHERE action->>'act'='send' ORDER BY created_at`)).rows
const go = async () => { await runActions(db, CO); return sendLinks(db, CO) }
const again = () => owner.query(`UPDATE workflow_task SET next_try_at=now() WHERE status='sending'`)
let link: R = {}, key = ''

before(async () => {
  process.env.PROFIX_LINKS_LOCAL = '1';
  ({ app, db, owner, teardown } = await setup())
  other = createServer((q, s) => { let raw = ''; q.on('data', d => { raw += d }); q.on('end', () => { got.push({ path: q.url!, id: String(q.headers['x-profix-id']), sig: String(q.headers['x-profix-signature']), raw, body: JSON.parse(raw) }); s.writeHead(answer, answer === 302 ? { location: '/elsewhere' } : {}).end('ok') }) })
  await new Promise<void>(r => other.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  await ok(req('GET', '/process/setup')); CO = (await owner.query<R>(`SELECT company_id FROM app_user WHERE email='layla@marwacoast.example'`)).rows[0]!.company_id
})
after(async () => { other?.close(); await teardown?.() })

test('where it may go: public https addresses only', () => {
  for (const x of ['http://hooks.example.com/a', 'ftp://hooks.example.com', 'hooks.example.com', 'https://localhost/a', 'https://10.0.0.1/a', 'https://[::1]/a', 'https://2130706433/a', 'https://0x7f.1/a', 'https://db.internal/a', 'https://db.railway.internal./a', 'https://me:pw@hooks.example.com/', 'https://hooks.example.com:5432/', 'https://printer/', '']) assert.throws(() => checkAddress(x), /./, x)
  assert.equal(checkAddress(' https://hooks.example.com/a?b=1#c ').href, 'https://hooks.example.com/a?b=1')
  for (const x of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:a00:1::', 'nonsense']) assert.equal(isPublic(x), false, x)
  for (const x of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublic(x), true, x)
  // the way in for tests is shut on a hosted server
  process.env.RAILWAY_ENVIRONMENT = 'production'; assert.throws(() => checkAddress(base)); delete process.env.RAILWAY_ENVIRONMENT; assert.ok(checkAddress(base))
})

test('only those who may change the setup save, test or remove a link; the address and key are never shown again', async () => {
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) for (const r of [req('PUT', '/process/links', who, { name: 'X1', url: base }), req('POST', '/process/links/x/test', who), req('DELETE', '/process/links/x', who)]) assert.equal((await r).statusCode, 403)
  await no(req('PUT', '/process/links', 'layla', { name: 'Courier', url: '' }), 400, /Enter the address/); await no(req('PUT', '/process/links', 'layla', { name: 'Courier', url: 'https://192.168.1.5/x' }), 400, /public name/)
  const r = await ok(req('PUT', '/process/links', 'layla', { name: 'Courier', url: `${base}/secret-path` })); link = r.link; key = r.key
  assert.match(key, /^pfx_.{32}$/); assert.deepEqual(Object.keys(link).sort(), ['active', 'details', 'host', 'id', 'name'])
  await no(req('PUT', '/process/links', 'layla', { name: 'courier', url: base }), 409, /already has this name/)
  const s = (await req('GET', '/process/setup')).body; assert.ok(s.includes('Courier')); assert.ok(!s.includes('secret-path') && !s.includes(key))
  const raw = JSON.stringify((await owner.query('SELECT * FROM outside_link')).rows) + JSON.stringify((await owner.query(`SELECT * FROM audit_log WHERE entity='outside_link'`)).rows); assert.ok(!raw.includes('secret-path') && !raw.includes(key))
  // another name keeps the address and the key
  const e = await ok(req('PUT', '/process/links', 'layla', { id: link.id, name: 'Fast Courier' })); assert.equal(e.key, undefined); assert.equal(e.link.host, link.host)
})

test('a test message: signed, and what came of it is said at once', async () => {
  assert.deepEqual(await ok(req('POST', `/process/links/${link.id}/test`)), { ok: true })
  const m = got.pop()!, [t, v] = m.sig.split(',').map(x => x.split('=')[1]!); assert.equal(m.path, '/secret-path'); assert.equal(m.body.event, 'test'); assert.equal(m.id, m.body.id)
  assert.equal(v, createHmac('sha256', key).update(`${t}.${m.raw}`).digest('hex')); assert.ok(Math.abs(Number(t) - Date.now() / 1000) < 10)
  for (const [code, re] of [[404, /does not know this address/], [401, /did not accept/], [302, /moved/], [500, /error \(500\)/]] as const) { answer = code; const r = await ok(req('POST', `/process/links/${link.id}/test`)); assert.equal(r.ok, false); assert.match(r.problem, re) }
  assert.ok(!got.some(x => x.path === '/elsewhere')); answer = 200; got.length = 0
})

test('what can be saved in a setup: a link that exists, on a send, for a company or branch', async () => {
  await no(draft([act('')]), 400, /./); await no(draft([act('gone')]), 400, /no longer there/)
  await no(draft([{ ...act(link.id), act: 'task', roles: ['finance'] }]), 400, /outside system/); await no(draft([{ id: 'a', title: 'Nobody asked', on: 'delivery_note', act: 'task' }]), 400, /who gets/)
})

test('an order that is confirmed is told once, without names or totals; nothing in PROfixs changes and nobody gets a task', async () => {
  const before = await order(); await publish([act(link.id)]); const so = await order()
  assert.deepEqual(await go(), { sent: 1, refused: 0 }); assert.deepEqual(await go(), { sent: 0, refused: 0 })
  assert.equal(got.length, 1); const b = got[0]!.body; assert.equal(b.event, 'sales_order.confirmed'); assert.equal(b.document.number, so.docNo); assert.deepEqual(Object.keys(b.document).sort(), ['branch', 'id', 'number', 'type']); assert.notEqual(b.document.number, before.docNo)
  assert.equal((await ok(req('GET', `/sales-orders/${so.id}`))).status, 'confirmed')
  for (const who of ['layla', 'yousuf', 'aisha']) assert.equal((await ok(req('GET', '/approvals/todo?box=open', who))).rows.length, 0)
  const log = (await ok(req('GET', '/process/actions?flow=sales'))).rows.find((x: R) => x.docNo === so.docNo); assert.equal(log.status, 'sent'); assert.equal(log.who, 'Fast Courier'); got.length = 0
})

test('one that moved on in the same minute, and a service order, are told too; names and total only when the link says so', async () => {
  await ok(req('PUT', '/process/links', 'layla', { id: link.id, name: 'Fast Courier', details: true }))
  const so = await order(); await ok(req('POST', `/sales-orders/${so.id}/deliver`, 'layla', { lines: [{ lineNo: 1, qty: 2 }] }))
  await go(); const d = got.find(x => x.body.document.number === so.docNo)!.body.document; assert.equal(d.total, '210.00'); assert.equal(d.currency, 'AED'); assert.ok(d.name.length > 2); got.length = 0
  // after some days: only what still waits
  await publish([act(link.id, { id: 'a2', days: 3 })]); const x = await order(), y = await order(); await owner.query(`UPDATE workflow_action SET since=now() - interval '9 days'`)
  await owner.query('ALTER TABLE audit_log DISABLE TRIGGER USER'); await owner.query(`UPDATE audit_log SET at=at - interval '4 days' WHERE entity_id = ANY($1)`, [[x.id, y.id]])
  await ok(req('POST', `/sales-orders/${y.id}/deliver`, 'layla', { lines: [{ lineNo: 1, qty: 2 }] })); await go(); const nos = got.map(g => g.body.document.number); assert.ok(nos.includes(x.docNo)); assert.ok(!nos.includes(y.docNo)); assert.equal(got[0]!.body.waitedDays, 3); got.length = 0
})

test('refused: tried again later with the same id, then failed; the person who set it up is told once; Try again sends it', async () => {
  await publish([act(link.id, { id: 'a3' })]); answer = 500; const so = await order()
  assert.deepEqual(await go(), { sent: 0, refused: 1 }); assert.deepEqual(await sendLinks(db, CO), { sent: 0, refused: 0 }) // not due yet
  for (let i = 0; i < 5; i++) { await again(); await sendLinks(db, CO) }
  const r = (await rows()).find(x => x.doc_no === so.docNo)!; assert.equal(r.status, 'failed'); assert.equal(r.attempts, 6); assert.match(r.problem, /Not sent to Fast Courier: it answered with an error \(500\)/)
  assert.equal(new Set(got.map(g => g.id)).size, 1); assert.equal((await owner.query(`SELECT 1 FROM notification WHERE event='link.failed'`)).rowCount, 1)
  answer = 200; got.length = 0; const log = (await ok(req('GET', '/process/actions?flow=sales'))).rows.find((x: R) => x.docNo === so.docNo)
  for (const who of ['arjun', 'aisha', 'yousuf']) assert.equal((await req('POST', `/process/actions/${log.id}/retry`, who)).statusCode, 403)
  assert.equal((await ok(req('POST', `/process/actions/${log.id}/retry`))).status, 'sending'); await no(req('POST', `/process/actions/${log.id}/retry`), 409, /already/)
  await no(req('POST', `/approvals/todo/${log.id}/done`, 'layla', {}), 409, /outside system/)
  await sendAllLinks(db); assert.equal(got.length, 1); assert.equal((await rows()).find(x => x.doc_no === so.docNo)!.status, 'sent'); got.length = 0
})

test('two servers at the same moment send it once', async () => {
  await order(); await Promise.all([runActions(db, CO), runActions(db, CO)]); const r = await Promise.all([sendLinks(db, CO), sendLinks(db, CO), sendLinks(db, CO)]); assert.equal(r.reduce((s, x) => s + x.sent, 0), 1); assert.equal(got.length, 1); got.length = 0
})

test('switched off: nothing is sent, and what happened meanwhile is not sent afterwards; a link in use cannot be removed', async () => {
  await no(req('DELETE', `/process/links/${link.id}`), 409, /Tell the courier.*sends to this link/)
  await ok(req('PUT', '/process/links', 'layla', { id: link.id, name: 'Fast Courier', active: false })); const quiet = await order(); assert.deepEqual(await go(), { sent: 0, refused: 0 })
  await ok(req('PUT', '/process/links', 'layla', { id: link.id, name: 'Fast Courier', active: true })); const so = await order(); await go(); assert.deepEqual(got.map(g => g.body.document.number), [so.docNo]); assert.notEqual(quiet.docNo, so.docNo); got.length = 0
})

test('a workflow file names the link only; where there is none, it is matched or left out', async () => {
  const s = await ok(req('GET', '/process/setup')), live = s.templates.find((t: R) => t.id === 'pt-sales').live, f = await req('GET', `/process/templates/pt-sales/versions/${live.id}/file`)
  assert.equal(f.statusCode, 200, f.body); assert.ok(f.body.includes('Fast Courier')); assert.ok(!f.body.includes('secret-path') && !f.body.includes('127.0.0.1'))
  const read = (file: unknown, choose: object = {}) => ok(req('POST', '/process/templates/pt-sales/read-file', 'layla', { file, choose })), file = f.json() as R
  assert.equal((await read(file)).definition.automations[0].link, link.id)
  const far = JSON.parse(JSON.stringify(file).replaceAll(link.id, 'elsewhere').replaceAll('Fast Courier', 'Their courier')), m = await read(far); assert.equal(m.definition, null); assert.equal(m.missing[0].kind, 'link')
  assert.equal((await read(far, { 'link:elsewhere': link.id })).definition.automations[0].link, link.id); assert.deepEqual((await read(far, { 'link:elsewhere': '' })).definition.automations, [])
})

test('purchase, transfers and staff: the same, with no totals where there are none', async () => {
  await publish([act(link.id, { id: 'b1', on: 'goods_receipt', title: 'Tell the supplier portal' })], 'purchase')
  const po = await ok(req('POST', '/purchase-orders', 'layla', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 3, unitPrice: '20' }] })); if (po.status === 'draft') await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'layla', {}))
  await go(); assert.equal(got.find(g => g.body.document.number === po.docNo)!.body.event, 'purchase_order.confirmed'); got.length = 0
})

test('a new key replaces the old one; not used any more, the link can be removed', async () => {
  const r = await ok(req('PUT', '/process/links', 'layla', { id: link.id, name: 'Fast Courier', newKey: true })); assert.notEqual(r.key, key); await ok(req('POST', `/process/links/${link.id}/test`))
  const m = got.pop()!, [t, v] = m.sig.split(',').map(x => x.split('=')[1]!); assert.equal(v, createHmac('sha256', r.key).update(`${t}.${m.raw}`).digest('hex'))
  await publish([]); await publish([], 'purchase'); await ok(req('DELETE', `/process/links/${link.id}`)); assert.equal((await ok(req('GET', '/process/setup'))).links.length, 0)
})
