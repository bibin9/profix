import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { strayFigures } from '../src/crmWrite.js'

/* CRM stage 4: suggestions with reasons, Claude's summaries and drafts, and the CRM questions of AI Ask. The AI
   service is a stand-in on this machine, so the real one is never called. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, mock: http.Server
let OWN = '', FIN = '', WH = '', SAL = '', HR = '', CO = '', AISHA = ''
const seen: any[] = []
let script: ((b: any) => any) | null = null
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const ago = (n: number) => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }
const get = (url: string, c: string) => app.inject({ method: 'GET', url: `/api${url}`, headers: { cookie: c } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, c: string) => app.inject({ method, url: `/api${url}`, payload, headers: { cookie: c } })
const ok = (r: { statusCode: number; body: string; json: () => any }) => { assert.equal(r.statusCode, 200, r.body); return r.json() }
const msg = (o: unknown, stop = 'end_turn') => ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: Array.isArray(o) ? o : [{ type: 'text', text: JSON.stringify(o) }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 300, output_tokens: 50 } })
const cust: Record<string, string> = {}
const customer = async (name: string) => { cust[name] = ok(await send('POST', '/customers', { name, phone: '0501234567', city: 'Dubai', creditDays: 30, creditLimit: '900000', vatTreatment: 'standard', trn: '100' + String(Math.floor(Math.random() * 1e12)).padStart(12, '0') }, OWN)).id; return cust[name]! }
/** Old invoices are written straight to the tables: what matters here is the history, not the posting. */
let n = 0
const bought = async (c: string, days: number, lines: [string, number, number, number?][], o: { branch?: string; salesman?: string | null } = {}) => {
  const id = `h${++n}`, net = lines.reduce((t, l) => t + l[1] * l[2], 0)
  await owner.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, wh, branch_id, subtotal, vat, total, paid, credited, posted_by, posted_at, salesman_id) VALUES ($1,$2,$3,$4::date,$4::date+30,$5,$6,$7,$8,0,$8,$8,0,(SELECT id FROM app_user WHERE company_id=$1 AND email LIKE 'layla@%'),now(),$9)`,
    [CO, id, `HIST-${n}`, ago(days), c, o.branch === 'BR-SHJ' ? 'WH-SHJ' : 'WH-DXB-MAIN', o.branch ?? 'BR-DXB', net, o.salesman ?? null])
  let i = 0
  for (const [sku, qty, price, cost] of lines) await owner.query(`INSERT INTO sales_invoice_line (company_id, invoice_id, line_no, sku, description, stock, qty, unit_price, discount, tax_code, vat_rate, net, vat, delivered_qty, credited_qty, delivered_value) VALUES ($1,$2,$3,$4,$4,true,$5::numeric,$6,0,'SR',5,$5::numeric*$6::numeric,0,$5::numeric,0,$7)`, [CO, id, ++i, sku, qty, price, qty * (cost ?? price * 0.7)])
}
const rows = async (c: string, q = '') => ok(await get(`/crm-suggestions${q}`, c)).rows as any[]
const of = async (name: string, who = OWN) => rows(who, `?customer=${cust[name]}`)

before(async () => {
  mock = http.createServer((req, res) => { let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => { const body = JSON.parse(raw || '{}'); seen.push(body); const out = script!(body), code = out.__status ?? 200
    res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(code === 200 ? out : { type: 'error', error: { type: 'api_error', message: 'x' } })) }) })
  await new Promise<void>(r => mock.listen(0, '127.0.0.1', () => r()))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`
  ;({ app, owner, teardown } = await setup())
  ;[OWN, FIN, WH, SAL, HR] = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string, string, string]
  const u = (await owner.query(`SELECT company_id, id FROM app_user WHERE email LIKE 'aisha@%'`)).rows[0]; CO = u.company_id; AISHA = u.id
  // 5 regular buyers of LED-12, 4 of them also of a second item; the history of each differs
  for (const [name] of [['Quiet Co'], ['Repeat Co'], ['Drop Co'], ['Margin Co'], ['Pair Co'], ['Sharjah Co']]) await customer(name!)
})
after(async () => { await teardown?.(); mock?.close(); delete process.env.ANTHROPIC_BASE_URL })

let SKU2 = ''
test('switched off: nothing is worked out; only a sales manager switches it on', async () => {
  SKU2 = (await owner.query(`SELECT sku FROM item WHERE company_id=$1 AND active AND kind='stock' AND sku <> 'LED-12' ORDER BY sku LIMIT 1`, [CO])).rows[0].sku
  assert.deepEqual(ok(await get('/crm-suggestions', OWN)), { on: false, rows: [], more: 0 })
  assert.equal(ok(await get('/crm-setup', OWN)).suggestions, false)
  assert.equal((await send('PUT', '/crm-setup/suggestions', { on: true }, SAL)).statusCode, 403)
  assert.equal(ok(await send('PUT', '/crm-setup/suggestions', { on: true }, OWN)).suggestions, true)
  assert.equal(ok(await get('/crm-setup', SAL)).suggestions, true)
})

test('each customer gets the suggestion its own history gives, with the figures', async () => {
  for (const d of [150, 140, 130, 120, 110]) await bought(cust['Quiet Co']!, d, [['LED-12', 10, 50]])
  for (const d of [118, 88, 58, 28]) await bought(cust['Repeat Co']!, d, [['LED-12', 20, 50], [SKU2, 5, 100]])
  for (const d of [170, 150, 130, 110, 20]) await bought(cust['Drop Co']!, d, [['LED-12', d === 20 ? 10 : 40, 50]], { salesman: AISHA })
  for (const d of [140, 120, 100]) await bought(cust['Margin Co']!, d, [['LED-12', 10, 100, 60], [SKU2, 1, 10]])
  for (const d of [40, 20, 5]) await bought(cust['Margin Co']!, d, [['LED-12', 10, 100, 85], [SKU2, 1, 10]])
  await bought(cust['Pair Co']!, 15, [['LED-12', 3, 50]])
  for (const d of [150, 140, 130, 120, 110]) await bought(cust['Sharjah Co']!, d, [['LED-12', 10, 50], [SKU2, 2, 100]], { branch: 'BR-SHJ' })

  const q = await of('Quiet Co'); assert.equal(q[0].kind, 'quiet'); assert.deepEqual([q[0].p.every, q[0].p.since, q[0].p.times], [10, 110, 5])
  const r = (await of('Repeat Co')).find(x => x.kind === 'repeat'); assert.equal(r.items.length, 2)
  assert.deepEqual((({ sku, qty, times, every, since }) => ({ sku, qty, times, every, since }))(r.items.find((i: any) => i.sku === 'LED-12')), { sku: 'LED-12', qty: 20, times: 4, every: 30, since: 28 }); assert.equal(r.on, today())
  const d = (await of('Drop Co')).find(x => x.kind === 'drop'); assert.equal(d.p.pct, '94'); assert.equal(d.p.now, '500.00'); assert.equal(d.p.before, '8000.00')
  const m = (await of('Margin Co')).find(x => x.kind === 'margin'); assert.ok(m.p.before - m.p.now >= 10)
  const t = (await of('Pair Co')).find(x => x.kind === 'together'); assert.deepEqual([t.items[0].sku, t.p.both], [SKU2, 3]); assert.ok(t.p.both / t.p.of >= 0.5)
  // a list gives each customer once
  const all = await rows(OWN); assert.equal(new Set(all.map(x => x.id)).size, all.length)
})

test('every role: margin only for Finance, only own branches, only own customers, none without CRM', async () => {
  assert.ok(!(await of('Margin Co', SAL)).some(x => x.kind === 'margin'))
  assert.deepEqual(await of('Sharjah Co', SAL), [], 'the salesperson does not work in Sharjah')
  assert.equal((await of('Sharjah Co'))[0].kind, 'quiet')
  // the owner's list holds the customers nobody looks after; Drop Co is Aisha's
  assert.ok(!(await rows(OWN)).some(x => x.id === cust['Drop Co'])); assert.ok((await rows(OWN, `?who=${AISHA}`)).some(x => x.id === cust['Drop Co'])); assert.ok((await rows(SAL)).some(x => x.id === cust['Drop Co']))
  assert.equal((await get('/crm-suggestions', HR)).statusCode, 403)
  for (const c of [WH, FIN]) assert.ok([200, 403].includes((await get('/crm-suggestions', c)).statusCode))
  const soon = ok(await get('/crm-suggestions', OWN)).soon; assert.ok(Number(soon.amount) >= 1500 && soon.customers >= 1, JSON.stringify(soon))
})

test('it goes once the next step is taken: a follow-up, an open quotation; and "Not now" hides it for that person only', async () => {
  ok(await send('POST', '/activities', { type: 'Call', subject: 'Call them', due: today(), related: { kind: 'customer', id: cust['Quiet Co'] } }, OWN))
  assert.ok(!(await of('Quiet Co')).some(x => x.kind === 'quiet'))
  ok(await send('POST', '/quotations', { customerId: cust['Repeat Co'], branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20, price: 50 }], draft: true, validDays: 30 }, OWN))
  assert.ok(!(await of('Repeat Co')).some(x => x.kind === 'repeat'))
  ok(await send('POST', '/crm-suggestions/hide', { kind: 'drop', id: cust['Drop Co'] }, SAL))
  assert.ok(!(await of('Drop Co', SAL)).some(x => x.kind === 'drop')); assert.ok((await of('Drop Co')).some(x => x.kind === 'drop'))
  assert.equal((await send('POST', '/crm-suggestions/hide', { kind: 'nothing', id: 'x' }, SAL)).statusCode, 400)
})

test('a deal left alone, against the company\'s own limit and then against the deals that were won', async () => {
  const deal = async (title: string, who = OWN) => ok(await send('POST', '/deals', { title, customerId: cust['Pair Co'], expectedClose: ago(-30), amount: 5000 }, who)).id as string
  const id = await deal('Office lights')
  assert.deepEqual(await rows(OWN, `?deal=${id}`), [])
  await owner.query('UPDATE deal SET created=$2 WHERE id=$1', [id, ago(20)])
  let r = await rows(OWN, `?deal=${id}`); assert.deepEqual(r[0].p, { since: 20 })
  for (let k = 0; k < 3; k++) { const w = await deal(`Won ${k}`); await owner.query(`UPDATE deal SET stage='Won' WHERE id=$1`, [w])
    for (const d of [30, 25, 20]) await owner.query(`INSERT INTO crm_activity (company_id, id, doc_no, type, subject, due, owner, priority, status, rel_kind, rel_id, done_on, created) VALUES ($1,$2,$2,'Call','x',$3::date,'x','Normal','Done','deal',$4,$3::date,$3::date)`, [CO, `a${k}-${d}`, ago(d), w]) }
  r = await rows(OWN, `?deal=${id}`); assert.deepEqual(r[0].p, { since: 20, every: 5, deals: 3 })
})

let leadId = ''
test('a role set screen by screen gets nothing from the screens it does not have', async () => {
  leadId = ok(await send('POST', '/leads', { name: 'Omar Test', company: 'Omar LLC', email: 'omar@example.com', phone: '0501112223', source: 'Website', rating: 'Hot', estValue: 900000, city: 'Dubai' }, OWN)).id
  await owner.query(`INSERT INTO role (company_id, id, name, perms) VALUES ($1,'crm_only','CRM only',$2)`, [CO, JSON.stringify({ 'crm:my-work': ['view', 'create'], 'crm:customers': ['view'] })])
  await owner.query(`UPDATE app_user SET role_id='crm_only' WHERE email LIKE 'mariam@%' AND company_id=$1`, [CO])
  const c = await login(app, 'mariam@marwacoast.example')
  assert.deepEqual(await of('Drop Co', c), [])
  ok(await send('PUT', '/settings/ai', { enabled: false, crmHelp: true, model: 'claude-opus-5-5', monthlyTokenCap: 100000, apiKey: 'sk-ant-test-key-0123456789' }, OWN))
  script = () => msg({ headline: 'Fine.', points: [], ask: [] }); seen.length = 0
  ok(await send('POST', '/ai/crm', { task: 'brief', about: { kind: 'customer', id: cust['Pair Co'] } }, c))
  const f = seen[0].messages[0].content; for (const k of ['totalsAED', 'deals', 'openQuotations', 'habits']) assert.ok(!f.includes(`"${k}"`), k)
  assert.equal((await send('POST', '/ai/crm', { task: 'brief', about: { kind: 'lead', id: leadId } }, c)).statusCode, 403)
})

test('the summary: facts of this person only, no phone or email, points with unknown figures left out, logged', async () => {
  script = () => msg({ headline: 'Drop Co buys less than before.', points: ['Sales in the last 90 days were 500.00 AED.', 'They owe 77,777 AED.'], ask: ['Why did the orders stop?'] }); seen.length = 0
  const r = ok(await send('POST', '/ai/crm', { task: 'brief', about: { kind: 'customer', id: cust['Drop Co'] } }, OWN))
  assert.deepEqual(r.points, ['Sales in the last 90 days were 500.00 AED.']); assert.equal(r.dropped, 1); assert.equal(r.used.invoices, 5)
  const f = seen[0].messages[0].content as string; assert.ok(!f.includes('0501234567') && !f.includes('@')); assert.ok(f.includes('HIST-'))
  const u = ok(await get('/ai/usage', OWN)); assert.equal(u.written, 2); assert.equal(u.questions, 0); assert.match(u.recent[0].question, /^Summary of Drop Co/)
})

test('a draft: nothing is saved or sent, the margin stays inside, figures not in the records are named', async () => {
  script = () => msg({ subject: 'Your order', body: 'Dear Sara, we can give 15% off. Regards, Layla' }); seen.length = 0
  const before = (await owner.query('SELECT count(*)::int AS n FROM crm_message')).rows[0].n
  const r = ok(await send('POST', '/ai/crm', { task: 'draft', about: { kind: 'customer', id: cust['Margin Co'] }, words: 'Ask for a repeat order', to: 'Sara', channel: 'Email' }, OWN))
  assert.deepEqual(r.check, ['15%']); assert.equal(r.subject, 'Your order'); assert.ok(!(seen[0].messages[0].content as string).includes('margin'))
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM crm_message')).rows[0].n, before)
  const w = ok(await send('POST', '/ai/crm', { task: 'draft', about: { kind: 'customer', id: cust['Margin Co'] }, words: 'Offer 15% off', to: 'Sara', channel: 'WhatsApp', lang: 'ar' }, OWN))
  assert.deepEqual(w.check, []); assert.equal(w.subject, ''); assert.match(seen.at(-1).system, /Arabic/)
  assert.equal((await send('POST', '/ai/crm', { task: 'draft', about: { kind: 'customer', id: cust['Margin Co'] } }, OWN)).statusCode, 400)
})

test('refused, cut off, service down, cap reached and switched off all say so', async () => {
  const about = { kind: 'customer', id: cust['Pair Co'] }
  script = () => msg([], 'refusal'); assert.equal((await send('POST', '/ai/crm', { task: 'brief', about }, OWN)).statusCode, 502)
  script = () => msg([{ type: 'text', text: '{"headline":"x' }], 'max_tokens'); assert.match((await send('POST', '/ai/crm', { task: 'brief', about }, OWN)).json().message, /could not write/)
  script = () => ({ __status: 500 }); assert.equal((await send('POST', '/ai/crm', { task: 'brief', about }, OWN)).statusCode, 502)
  ok(await send('PUT', '/settings/ai', { enabled: false, model: 'claude-opus-5-5', monthlyTokenCap: 1000 }, OWN))
  assert.equal(ok(await get('/settings/ai', OWN)).crmHelp, true, 'a form that does not know the switch leaves it')
  const n0 = seen.length, c = await send('POST', '/ai/crm', { task: 'brief', about }, OWN); assert.equal(c.statusCode, 409); assert.match(c.json().message, /used up/); assert.equal(seen.length, n0)
  ok(await send('PUT', '/settings/ai', { enabled: true, crmHelp: false, model: 'claude-opus-5-5', monthlyTokenCap: 1000000 }, OWN))
  assert.equal((await send('POST', '/ai/crm', { task: 'brief', about }, OWN)).statusCode, 409); assert.equal(ok(await get('/ai/status', SAL)).crmHelp, false)
})

test('AI Ask answers on leads, deals, complaints and customers to contact, within the role', async () => {
  const use = (name: string, input: object) => { let done = false; script = () => { if (done) return msg([{ type: 'tool_use', id: 'b', name: 'show_answer', input: { answer: 'Here.', data_ref: 't1', chart: 'bar' } }], 'tool_use'); done = true; return msg([{ type: 'tool_use', id: 'a', name, input }], 'tool_use') } }
  const askIt = async (c = OWN) => ok(await send('POST', '/ai/ask', { question: 'A question' }, c))
  const range = { from: ago(400), to: today(), top: 10 }
  for (const g of ['status', 'source', 'owner', 'month']) { use('leads_summary', { ...range, group_by: g }); assert.ok((await askIt()).data.rows.length, g) }
  for (const g of ['stage', 'owner', 'customer', 'lost_reason', 'month']) for (const which of ['open', 'won', 'lost']) { use('deals_summary', { ...range, which, group_by: g }); const r = await askIt(); assert.equal(r.status, 'ok'); assert.ok(r.data, `${which} ${g}`) }
  for (const g of ['status', 'category', 'priority', 'customer', 'owner']) { use('complaints_summary', { ...range, group_by: g }); assert.ok((await askIt()).data, g) }
  use('customer_suggestions', { top: 10 }); const r = await askIt(); assert.ok(r.data.rows.some((x: any) => x.name === 'Drop Co' && /LED|Due to buy again/.test(x.why)))
})

test('figures are looked up whatever their form', () => {
  assert.deepEqual(strayFigures('They owe 1,234.50 and 999 since 2026-01-15', '{"owed":"1234.50","d":"2026-01-15"}'), ['999'])
  assert.deepEqual(strayFigures('المبلغ ١٬٢٣٤ درهم', '{"owed":"1234.00"}'), []); assert.deepEqual(strayFigures('3 invoices', '{}'), [])
  const f = '{"date":"2026-11-15","owed":"900.00"}'
  // a day of a date is no price, and no percentage
  assert.deepEqual(strayFigures('On 15 November 2026 you ordered; since November 15 nothing. In November 2026.', f), []); assert.deepEqual(strayFigures('في 15 نوفمبر', f), [])
  assert.deepEqual(strayFigures('We offer 15% and 15 boxes on 16 November 2026', f), ['15%', '16 November 2026', '15']); assert.deepEqual(strayFigures('10% off', f), ['10%'])
})
