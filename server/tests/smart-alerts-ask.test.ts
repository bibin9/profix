import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { sealKey, openKey } from '../src/ask.js'

/* Smart alerts (phase 1) and AI Ask (phase 2), 15 Dec. The AI service is a stand-in on this machine
   (ANTHROPIC_BASE_URL), so the tests never call the real API: it answers with the tool calls Claude would make. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
type Req = { headers: http.IncomingHttpHeaders; body: any }
const seen: Req[] = []
let script: ((body: any) => any) | null = null
let mock: http.Server

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const daysAgo = (n: number) => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
const msg = (content: any[], stop = 'tool_use') => ({ id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 400, output_tokens: 60 } })
const toolUse = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input })
const lastUser = (body: any) => body.messages[body.messages.length - 1]

before(async () => {
  mock = http.createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c }); req.on('end', () => {
      const body = JSON.parse(raw || '{}'); seen.push({ headers: req.headers, body })
      const out = script ? script(body) : msg([{ type: 'text', text: 'ok' }], 'end_turn')
      const code = out?.__status ?? 200
      res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(code === 200 ? out : { type: 'error', error: { type: 'api_error', message: 'Internal server error' } }))
    })
  })
  await new Promise<void>(r => mock.listen(0, '127.0.0.1', () => r()))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`
  ;({ app, owner, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => { await teardown?.(); mock?.close(); delete process.env.ANTHROPIC_BASE_URL })

type Alert = { id: string; severity: string; title: string; detail: string; count: number; amount?: string; rows: { key: string; label: string; amount?: string; open?: any }[] }
const alerts = async (who: string) => { const r = await get('/api/smart-alerts', who); assert.equal(r.statusCode, 200, r.body); return r.json() as { alerts: Alert[]; rules: { id: string; on: boolean }[] } }

let oldInv = '', oldInvNo = ''
test('setup: an invoice 100 days old and unpaid (Dubai), one sold below cost (Dubai), a supplier bill due in 3 days (Sharjah), a big one-off expense', async () => {
  // the same customer buys again below, which the 60-day freeze would stop
  assert.equal((await send('PUT', '/api/settings/customer-freeze', { freezeAfterDays: 0 }, OWN)).statusCode, 200)
  const i = await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', date: daysAgo(100), lines: [{ sku: 'LED-12', qty: 2, unitPrice: '60' }], deliver: true }, OWN)
  assert.equal(i.statusCode, 200, i.body); oldInv = i.json().id; oldInvNo = i.json().docNo
  // sold at 1 AED each: far below cost
  const l = await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, unitPrice: '1' }], deliver: true }, OWN)
  assert.equal(l.statusCode, 200, l.body)
  const b = await send('POST', '/api/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `SA-${Date.now()}`, date: today(), dueDate: daysAgo(-3), branchId: 'BR-SHJ',
    lines: [{ account: '6200', description: 'Freight', unitPrice: '500' }] }, FIN)
  assert.equal(b.statusCode, 200, b.body)
  const j = await send('POST', '/api/journals', { narration: 'One-off repairs', branchId: 'BR-DXB', lines: [{ account: '6700', debit: '9000' }, { account: '1110', credit: '9000' }] }, FIN)
  assert.equal(j.statusCode, 200, j.body)
})

test('alerts: the owner sees overdue invoices, late payers, low margin and short stock, worst first, each with what is behind it', async () => {
  const a = await alerts(OWN)
  const ids = a.alerts.map(x => x.id)
  for (const id of ['overdueInvoices', 'lowMargin', 'shortStock']) assert.ok(ids.includes(id), `${id} in ${ids}`)
  const od = a.alerts.find(x => x.id === 'overdueInvoices')!
  assert.equal(od.severity, 'high', 'over 60 days late is high')
  assert.ok(od.rows.some(r => r.label.includes(oldInvNo) && r.open?.kind === 'invoice' && r.open.id === oldInv))
  // the late payer rule: one invoice over 30 days late is enough
  assert.ok(a.alerts.find(x => x.id === 'latePayers')!.rows.some(r => r.open?.kind === 'party' && r.open.id === 'c1'))
  const bd = a.alerts.find(x => x.id === 'billsDue')!
  assert.ok(bd && bd.rows.some(r => r.open?.kind === 'bill'), 'the bill due in 3 days')
  const ue = a.alerts.find(x => x.id === 'unusualExpenses')!
  assert.ok(ue && ue.rows.some(r => r.label.startsWith('6700')), 'the 9,000 office expense with nothing in the three months before')
  const lm = a.alerts.find(x => x.id === 'lowMargin')!
  assert.match(lm.detail, /below cost/)
  // worst first
  const rank = { high: 0, medium: 1, info: 2 } as Record<string, number>
  for (let k = 1; k < a.alerts.length; k++) assert.ok(rank[a.alerts[k - 1]!.severity]! <= rank[a.alerts[k]!.severity]!)
  // 8 rules, BR-103's customer prices ending (9) and BR-104's drafts not submitted (10), and six for expiry dates (26 Dec)
  assert.ok(a.rules.length === 16 && a.rules.every(r => r.on))
})

test('alerts by role and branch: Sales (Dubai) sees money owed but no margin, bills, expenses or cash; the Sharjah warehouse sees only stock there; HR sees only staff documents', async () => {
  const s = await alerts(SAL)
  assert.ok(s.alerts.some(x => x.id === 'overdueInvoices'))
  for (const id of ['lowMargin', 'billsDue', 'unusualExpenses', 'cashFlow']) assert.ok(!s.alerts.some(x => x.id === id), `sales must not see ${id}`)
  // BR-103: sales staff also see customer prices ending
  assert.deepEqual(s.rules.map(r => r.id).sort(), ['batchExpiry', 'customerPrices', 'latePayers', 'licenceExpiry', 'missingExpiry', 'oldDrafts', 'overdueInvoices', 'quoteExpiry', 'shortStock', 'slowStock'])
  const w = await alerts(WH)
  assert.ok(!w.alerts.some(x => x.id === 'overdueInvoices' || x.id === 'lowMargin'), 'the warehouse sees no money alerts')
  const short = w.alerts.find(x => x.id === 'shortStock')
  if (short) assert.ok(short.rows.every(r => r.label.includes('Sharjah')), 'only Sharjah stock: ' + short.rows.map(r => r.label).join('; '))
  // slow stock: the warehouse may export inventory, so it sees the value at cost too; sales sees quantities only
  const ss = s.alerts.find(x => x.id === 'slowStock'); if (ss) assert.equal(ss.amount, undefined)
  const h = await alerts(HR)
  assert.ok(h.alerts.every(x => ['staffDocs', 'missingExpiry'].includes(x.id)), h.alerts.map(x => x.id).join()); assert.deepEqual(h.rules.map(r => r.id).sort(), ['missingExpiry', 'staffDocs'])
})

test('alerts follow the branch chosen at the top: Dubai shows the overdue Dubai invoice, Sharjah does not; a branch outside the user\'s own is refused', async () => {
  const dxb = await get('/api/smart-alerts?branch=BR-DXB', OWN); assert.equal(dxb.statusCode, 200, dxb.body)
  assert.ok(dxb.json().alerts.find((x: Alert) => x.id === 'overdueInvoices')?.rows.some((r: any) => r.label.includes(oldInvNo)))
  const shj = (await get('/api/smart-alerts?branch=BR-SHJ', OWN)).json()
  assert.ok(!shj.alerts.find((x: Alert) => x.id === 'overdueInvoices')?.rows.some((r: any) => r.label.includes(oldInvNo)), 'the Dubai invoice is not a Sharjah alert')
  assert.ok(shj.alerts.some((x: Alert) => x.id === 'billsDue'), 'the Sharjah bill is')
  assert.equal((await get('/api/smart-alerts?branch=all', OWN)).statusCode, 200)
  assert.equal((await get('/api/smart-alerts?branch=BR-SHJ', SAL)).statusCode, 403)
})

test('alert settings: only an administrator changes them; a rule switched off is gone for everyone; a limit changes what counts', async () => {
  assert.equal((await get('/api/settings/alerts', SAL)).statusCode, 403)
  const cur = (await get('/api/settings/alerts', OWN)).json().settings
  assert.equal((await send('PUT', '/api/settings/alerts', cur, FIN)).statusCode, 403, 'finance is not an administrator')
  const off = await send('PUT', '/api/settings/alerts', { ...cur, overdueInvoices: { on: false }, latePayers: { ...cur.latePayers, days: 365, count: 50 } }, OWN)
  assert.equal(off.statusCode, 200, off.body)
  const a = await alerts(OWN)
  assert.ok(!a.alerts.some(x => x.id === 'overdueInvoices' || x.id === 'latePayers'))
  assert.equal(a.rules.find(r => r.id === 'overdueInvoices')!.on, false)
  assert.equal((await send('PUT', '/api/settings/alerts', { ...cur, bogus: 1 }, OWN)).statusCode, 400, 'unknown fields refused')
  assert.equal((await send('PUT', '/api/settings/alerts', cur, OWN)).statusCode, 200)
  assert.ok((await alerts(OWN)).alerts.some(x => x.id === 'overdueInvoices'))
})

test('AI Ask is off by default: asking is refused, nothing is called and nothing is logged', async () => {
  const st = (await get('/api/ai/status', SAL)).json()
  assert.equal(st.enabled, false); assert.equal(st.configured, false); assert.equal(st.canManage, false)
  const r = await send('POST', '/api/ai/ask', { question: 'sales last month by customer' }, OWN)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /not turned on/)
  assert.equal(seen.length, 0)
})

test('AI settings: only an administrator; turning on needs a key; the key is kept encrypted and never sent back', async () => {
  assert.equal((await get('/api/settings/ai', FIN)).statusCode, 403)
  assert.equal((await send('PUT', '/api/settings/ai', { enabled: true, model: 'claude-opus-5-5', monthlyTokenCap: 5000 }, FIN)).statusCode, 403)
  const no = await send('PUT', '/api/settings/ai', { enabled: true, model: 'claude-opus-5-5', monthlyTokenCap: 5000 }, OWN)
  assert.equal(no.statusCode, 400); assert.match(no.json().message, /API key/)
  const key = 'sk-ant-api03-TESTKEY_abcdefghijklmnop-WXYZ'
  const ok = await send('PUT', '/api/settings/ai', { enabled: true, model: 'claude-opus-5-5', monthlyTokenCap: 5000, apiKey: key }, OWN)
  assert.equal(ok.statusCode, 200, ok.body)
  const s = (await get('/api/settings/ai', OWN)).json()
  assert.equal(s.hasKey, true); assert.equal(s.keyHint, 'WXYZ'); assert.ok(!JSON.stringify(s).includes(key))
  const row = (await owner.query<{ api_key_enc: string }>('SELECT api_key_enc FROM ai_settings')).rows[0]!
  assert.ok(!row.api_key_enc.includes('TESTKEY')); assert.equal(openKey(row.api_key_enc), key)
  assert.notEqual(sealKey(key), sealKey(key), 'a fresh nonce each time')
  const aud = (await owner.query<{ after: unknown }>("SELECT after FROM audit_log WHERE entity='ai_settings' ORDER BY id DESC LIMIT 1")).rows[0]!
  assert.ok(!JSON.stringify(aud.after).includes('TESTKEY'), 'the audit trail never holds the key')
})

test('Ask: "sales last month by customer" runs the sales tool with the user\'s own rights and returns the figures, a chart and the report', async () => {
  seen.length = 0
  const from = daysAgo(120), to = today()
  script = body => lastUser(body).content && typeof lastUser(body).content === 'string'
    ? msg([toolUse('tu1', 'sales_summary', { from, to, group_by: 'customer', top: 5 })])
    : msg([toolUse('tu2', 'show_answer', { answer: 'Corniche bought the most.', data_ref: 't1', chart: 'bar' })])
  const r = await send('POST', '/api/ai/ask', { question: 'sales last month by customer' }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  const a = r.json()
  assert.equal(a.status, 'ok'); assert.equal(a.chart, 'bar'); assert.equal(a.answer, 'Corniche bought the most.')
  assert.ok(a.data.rows.length >= 1); assert.ok(a.data.columns.some((c: any) => c.key === 'margin'), 'the owner sees margin')
  assert.deepEqual(a.data.report, { module: 'reports', page: 'sales-reports' })
  assert.deepEqual(a.tools, ['sales_summary'])
  assert.equal(a.tokens.input, 800); assert.equal(a.usage.used, 920)
  // what went to the AI service: the admin's key, the model, low effort, only read-only tools
  const first = seen[0]!
  assert.equal(first.headers['x-api-key'] ?? first.headers.authorization?.replace(/^Bearer /, ''), 'sk-ant-api03-TESTKEY_abcdefghijklmnop-WXYZ')
  assert.equal(first.body.model, 'claude-opus-5-5'); assert.equal(first.body.output_config.effort, 'low')
  assert.deepEqual(first.body.tools.map((t: any) => t.name).sort(), ['complaints_summary', 'customer_suggestions', 'deals_summary', 'expenses', 'leads_summary', 'payables', 'profit_and_loss', 'purchases_summary', 'receivables', 'sales_summary', 'show_answer', 'smart_alerts', 'stock_on_hand'])
  assert.match(first.body.system, /Layla|Owner/)
})

test('Ask as Sales: a question about profit gets "not allowed" from the tool, and the answer says so; sales figures show no margin', async () => {
  seen.length = 0
  script = body => typeof lastUser(body).content === 'string'
    ? msg([toolUse('a1', 'profit_and_loss', { from: daysAgo(30), to: today() }), toolUse('a2', 'sales_summary', { from: daysAgo(120), to: today(), group_by: 'branch', top: 5 })])
    : msg([toolUse('a3', 'show_answer', { answer: 'Your role cannot see profit and loss. Sales by branch are shown.', data_ref: 't2', chart: 'bar' })])
  const r = await send('POST', '/api/ai/ask', { question: 'what was our profit last month' }, SAL)
  assert.equal(r.statusCode, 200, r.body)
  const results = seen[1]!.body.messages.at(-1).content as { tool_use_id: string; content: string; is_error?: boolean }[]
  const pl = results.find(x => x.tool_use_id === 'a1')!
  assert.equal(pl.is_error, true); assert.match(pl.content, /Not allowed/)
  const a = r.json()
  assert.ok(!a.data.columns.some((c: any) => c.key === 'margin'), 'no margin for sales')
  // Sales works in Dubai and Abu Dhabi: no Sharjah row
  assert.ok(!a.data.rows.some((x: any) => /Sharjah/.test(x.name)))
})

test('Ask: the monthly cap stops questions once used up, and usage shows per user for the administrator only', async () => {
  // used so far: 920 + 920 = 1,840 of 5,000. Lower the cap below that.
  const s = (await get('/api/settings/ai', OWN)).json()
  assert.equal((await send('PUT', '/api/settings/ai', { enabled: true, model: s.model, monthlyTokenCap: 1000 }, OWN)).statusCode, 200)
  seen.length = 0
  const r = await send('POST', '/api/ai/ask', { question: 'sales this year' }, OWN)
  assert.equal(r.statusCode, 409); assert.equal(r.json().status, 'capped'); assert.match(r.json().message, /allowance/); assert.equal(seen.length, 0, 'nothing sent once capped')
  const u = (await get('/api/ai/usage', OWN)).json()
  assert.equal(u.used, 1840); assert.equal(u.cap, 1000)
  assert.ok(u.byUser.some((x: any) => x.user === 'Aisha Karim'))
  assert.equal(u.recent[0].status, 'capped')
  const mine = (await get('/api/ai/usage', SAL)).json()
  assert.deepEqual(mine.byUser, []); assert.ok(mine.recent.every((x: any) => x.user === 'Aisha Karim'))
  // the log is append-only for the application
  await assert.rejects(app.db.query('DELETE FROM ai_usage'))
})

test('Ask: a failure at the AI service is a plain message, logged, never the key', async () => {
  assert.equal((await send('PUT', '/api/settings/ai', { enabled: true, model: 'claude-sonnet-5-5', monthlyTokenCap: 100000 }, OWN)).statusCode, 200)
  script = () => ({ __status: 500 })
  const r = await send('POST', '/api/ai/ask', { question: 'who owes us the most' }, FIN)
  assert.equal(r.statusCode, 502); assert.equal(r.json().status, 'error'); assert.ok(!r.body.includes('TESTKEY'))
  script = null
  // turning it off stops questions again; clearing the key turns it off for good
  assert.equal((await send('PUT', '/api/settings/ai', { enabled: false, model: 'claude-sonnet-5-5', monthlyTokenCap: 100000, clearKey: true }, OWN)).statusCode, 200)
  assert.equal((await get('/api/settings/ai', OWN)).json().hasKey, false)
  assert.equal((await send('POST', '/api/ai/ask', { question: 'who owes us the most' }, FIN)).statusCode, 409)
  // with Ask off, nobody can ask, whatever their role
  assert.equal((await send('POST', '/api/ai/ask', { question: 'anything' }, HR)).statusCode, 409)
})

test('Ask: the margin counts only the sales whose goods went out, less the returns and the cost they put back', async () => {
  const sku = 'ASK-MARGIN'
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku, name: 'Ask margin bracket', uom: 'PCS', salePrice: '100' }, OWN)).statusCode, 200)
  const adj = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 50, unitCost: '60' }] }, OWN); assert.equal(adj.statusCode, 200, adj.body)
  const sell = async (qty: number, deliver: boolean) => { const r = await send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku, qty, unitPrice: '100' }], deliver }, OWN); assert.equal(r.statusCode, 200, r.body); return r.json() }
  const out = await sell(10, true); await sell(5, false)
  const cn = await send('POST', `/api/sales-invoices/${out.id}/credit-note`, { reason: 'Surplus', lines: [{ lineNo: 1, qty: 2, returnQty: 2 }] }, OWN); assert.equal(cn.statusCode, 200, cn.body)
  // one more comes back with no invoice behind it: 100 off the sales and its cost back in stock
  const own = await send('POST', '/api/credit-notes', { customerId: 'c1', wh: 'WH-DXB-MAIN', reason: 'No invoice at hand', lines: [{ sku, qty: 1, unitPrice: '100', returnQty: 1 }] }, OWN); assert.equal(own.statusCode, 200, own.body)
  script = body => typeof lastUser(body).content === 'string'
    ? msg([toolUse('m1', 'sales_summary', { from: today(), to: today(), group_by: 'item', top: 20 })])
    : msg([toolUse('m2', 'show_answer', { answer: 'By item.', data_ref: 't1', chart: 'none' })])
  const s = (await get('/api/settings/ai', OWN)).json()
  assert.equal((await send('PUT', '/api/settings/ai', { enabled: true, model: s.model, monthlyTokenCap: 100000, apiKey: 'sk-ant-api03-TESTKEY_abcdefghijklmnop-WXYZ' }, OWN)).statusCode, 200)
  const r = await send('POST', '/api/ai/ask', { question: 'margin by item today' }, OWN); assert.equal(r.statusCode, 200, r.body)
  const row = r.json().data.rows.find((x: any) => x.name.includes(sku))
  // sold 15 at 100 less 3 back = 1,200; margin on the 7 that stayed out: 700 less 420 = 40%
  assert.equal(row.net, '1200.00'); assert.equal(Number(row.margin), 40)
  // the category reports count the same returns, in the total and in the item's documents
  const rep = await get(`/api/reports/catalogue?report=profit&from=${today()}&to=${today()}`, OWN); assert.equal(rep.statusCode, 200, rep.body)
  const it = rep.json().items.find((x: any) => x.sku === sku); assert.equal(it.net, '1200.00'); assert.equal(it.cost, '420.00'); assert.equal(it.marginPct, 0.4)
})
