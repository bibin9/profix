import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* PFQA-001: the bell's list is newest first by the number of the notification, not by its digits as text ("97" came before
   "107", so a new reminder fell off the list). Finance is Arjun, Sales is Aisha; the second company's owner is Zed.
   The ids are compared as text or BigInt: a bigint does not fit a JavaScript number. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', ZED = ''
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
interface List { unread: number; rows: { id: string; read: boolean; title: string; event: string; docId: string | null; docNo: string | null; docType: string | null }[] }
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string, method: 'POST' | 'PUT' = 'POST') => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as Row }
const list = async (cookie: string) => (await ok(get('/api/notifications', cookie))) as List
const ids = (l: List) => l.rows.map(r => r.id)
const who: Record<string, { company: string; id: string }> = {}
const put = (u: string, nos: (string | number | bigint)[], title = 'Note') => owner.query(
  `INSERT INTO notification (company_id, id, user_id, event, title) SELECT $1, x, $2, 'approval.requested', $4 || ' ' || x FROM unnest($3::bigint[]) x`, [who[u]!.company, who[u]!.id, nos.map(String), title])
const clear = () => owner.query('DELETE FROM notification')
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const newestFirst = (xs: string[]) => [...xs].sort((a, b) => (BigInt(a) < BigInt(b) ? 1 : BigInt(a) > BigInt(b) ? -1 : 0))

before(async () => {
  ({ app, owner, teardown } = await setup())
  ;[OWN, FIN, SAL] = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  await ok(send('/api/companies', { name: 'Marwa Coast Electricals', trn: '100000000000099', owner: { name: 'Zed Haddad', email: 'zed@marwaelectric.example', password: PW }, branch: { code: 'ajm', name: 'Ajman', city: 'Ajman' } }, OWN))
  ZED = await login(app, 'zed@marwaelectric.example')
  for (const r of (await owner.query('SELECT id, company_id, email FROM app_user')).rows as Row[]) who[String(r.email).split('@')[0]!] = { company: r.company_id, id: r.id }
  await ok(get('/api/process/setup', OWN)) // makes the company's default templates
})
after(async () => teardown?.())

test('9/10, 99/100, 999/1000 and numbers too large for JavaScript: newest first by number, each id sent as text', async () => {
  await clear()
  await put('arjun', [100, 9, 1000, 99, 10, 999, '9007199254740993', '9007199254740992', '10000000000000000'])
  const l = await list(FIN)
  assert.deepEqual(ids(l), ['10000000000000000', '9007199254740993', '9007199254740992', '1000', '999', '100', '99', '10', '9'])
  assert.ok(l.rows.every(r => typeof r.id === 'string'))
})

test('the limit keeps the newest 50, over each change in the number of digits; the unread count still counts all of them', async () => {
  for (const [from, to] of [[1, 60], [60, 130], [960, 1040]] as const) {
    await clear(); await put('arjun', span(from, to))
    const l = await list(FIN)
    assert.deepEqual(ids(l), span(to - 49, to).reverse().map(String), `${from} to ${to}`)
    assert.equal(l.unread, to - from + 1)
  }
})

test('a reminder that comes due with 60 older notifications is the first of the list, with its order; others are not told', async () => {
  await clear(); await put('arjun', span(40, 99))
  await owner.query(`SELECT setval(pg_get_serial_sequence('notification', 'id'), 99)`)
  await ok(send('/api/process/templates/pt-sales/draft', { definition: { approvals: [{ id: 'r', name: 'Every order', gate: 'sales_order.confirm', conditions: {}, levels: [{ roles: ['finance'], remindAfterHours: 4 }] }] } }, OWN, 'PUT'))
  await ok(send('/api/process/templates/pt-sales/publish', { note: 'test' }, OWN))
  const o = await ok(send('/api/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20 }] }, SAL))
  await ok(send('/api/approvals', { docType: 'sales_order', docId: o.id }, SAL))
  await owner.query(`UPDATE approval_request SET level_started_at = now() - interval '5 hours' WHERE doc_id=$1`, [o.id])
  await ok(get('/api/approvals/tasks?box=sent', SAL)) // any list of approvals runs the same check as the server's timer
  const l = await list(FIN), first = l.rows[0]!
  assert.equal(first.event, 'approval.reminder'); assert.equal(first.docType, 'sales_order'); assert.equal(first.docId, o.id); assert.equal(first.docNo, o.docNo)
  assert.equal(first.title, `Reminder: Sales order ${o.docNo} still needs approval`)
  assert.ok(first.id.length > 2, 'its number has more digits than the older ones')
  assert.deepEqual(ids(l), newestFirst(ids(l)))
  for (const c of [SAL, OWN, ZED]) assert.ok(!(await list(c)).rows.some(r => r.docId === o.id && r.event === 'approval.reminder'))
})

test('each person reads only their own, in their own company, also where two companies use the same numbers', async () => {
  await clear()
  await put('arjun', [98, 99, 100], 'Finance'); await put('aisha', [101, 1001], 'Sales'); await put('zed', [99, 100, 5000], 'Other company')
  assert.deepEqual((await list(FIN)).rows.map(r => r.title), ['Finance 100', 'Finance 99', 'Finance 98'])
  assert.deepEqual((await list(SAL)).rows.map(r => r.title), ['Sales 1001', 'Sales 101'])
  assert.deepEqual((await list(ZED)).rows.map(r => r.title), ['Other company 5000', 'Other company 100', 'Other company 99'])
  // marking someone else's as read changes nothing for them
  await ok(send('/api/notifications/read', { ids: ['100', '101', '5000'] }, ZED))
  assert.deepEqual([(await list(FIN)).unread, (await list(SAL)).unread, (await list(ZED)).unread], [3, 2, 1])
  assert.equal((await app.inject({ method: 'GET', url: '/api/notifications' })).statusCode, 401)
})

test('read and unread: one is read by its id, the order stays, then all are read, the ones past the limit too', async () => {
  await clear(); await put('arjun', [...span(60, 119), '9007199254740993'])
  const was = ids(await list(FIN))
  await ok(send('/api/notifications/read', { ids: ['9007199254740993', '100'] }, FIN))
  const l = await list(FIN)
  assert.deepEqual(ids(l), was); assert.equal(l.unread, 59)
  assert.deepEqual(l.rows.filter(r => r.read).map(r => r.id), ['9007199254740993', '100'])
  await ok(send('/api/notifications/read', {}, FIN))
  assert.equal((await list(FIN)).unread, 0); assert.ok((await list(FIN)).rows.every(r => r.read))
})

test('the administrators\' email list: newest first by number, the newest 100 kept, own company only; others may not open it', async () => {
  const mail = (company: string, nos: (string | number)[]) => owner.query(`INSERT INTO notification_outbox (company_id, id, channel, to_address, subject, body) SELECT $1, x, 'email', 'test@marwacoast.example', 'Mail ' || x, 'Test' FROM unnest($2::bigint[]) x`, [company, nos.map(String)])
  const outbox = async (cookie: string) => ((await ok(get('/api/notifications/outbox', cookie))).rows as { id: string; subject: string }[])
  await owner.query('DELETE FROM notification_outbox')
  await mail(who.layla!.company, [...span(940, 1049), '9007199254740993', '9007199254740992']); await mail(who.zed!.company, [2000, 99, 100])
  const rows = await outbox(OWN)
  assert.deepEqual(rows.map(r => r.id), ['9007199254740993', '9007199254740992', ...span(952, 1049).reverse().map(String)])
  assert.ok(rows.every(r => typeof r.id === 'string'))
  assert.deepEqual((await outbox(ZED)).map(r => r.id), ['2000', '100', '99'])
  assert.equal((await get('/api/notifications/outbox', SAL)).statusCode, 403)
  await owner.query('DELETE FROM notification_outbox')
})
