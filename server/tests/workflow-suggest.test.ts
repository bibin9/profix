import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import type { Db } from '../src/db.js'

/* Workflow Studio, Phase 4: changes prepared from plain words. The AI service is a stand-in on this machine, so no real tokens are
   used: each test says what Claude would propose, and checks what PROfixs makes of it, refuses, and never does. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, mock: http.Server
let OWN = '', FIN = '', SAL = ''
const seen: any[] = []
let replies: any[] = []
const H = (cookie: string) => ({ cookie })
const get = async (url: string, c = OWN) => (await app.inject({ method: 'GET', url: `/api${url}`, headers: H(c) })).json()
const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, payload: object, c = OWN) => app.inject({ method, url: `/api${url}`, payload, headers: H(c) })
const msg = (content: any[], stop = 'tool_use') => ({ id: 'msg_t', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 100 } })
const plan = (p: object) => msg([{ type: 'tool_use', id: `tu_${seen.length}`, name: 'propose', input: { understood: 'Prepared.', question: '', cannot: [], approvals: [], tasks: [], steps: [], ...p } }])
const level = (kind: string, name: string, more = {}) => ({ approvers: [{ kind, name }], need: 'any', same_time: false, ...more })
const rule = (p: object) => ({ change: '', before: '', name: 'Above AED 20,000', document: 'sales_order', join: 'all', tests: [{ field: 'amount', op: 'gt', value: 20000 }], groups: [], levels: [level('role', 'Owner')], ...p })
const ask = async (tpl: string, text: string, definition: object = {}, c = OWN) => { const r = await send('POST', `/process/templates/${tpl}/suggest`, { text, definition }, c); return { code: r.statusCode, b: r.json() } }
const problems = () => JSON.stringify(seen.at(-1).messages.at(-1).content)
let roles: { id: string; name: string }[] = [], S: any

before(async () => {
  mock = http.createServer((req, res) => { let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => { seen.push(JSON.parse(raw)); const out = replies.length > 1 ? replies.shift() : replies[0]; res.writeHead(out.__status ?? 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out.__status ? { type: 'error', error: { type: 'api_error', message: 'x' } } : out)) }) })
  await new Promise<void>(r => mock.listen(0, '127.0.0.1', () => r()))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`
  ;({ app, owner, teardown } = await setup())
  ;[OWN, FIN, SAL] = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string, string]
  S = await get('/process/setup'); roles = S.roles
})
after(async () => { await teardown?.(); mock?.close(); delete process.env.ANTHROPIC_BASE_URL })
beforeEach(() => { seen.length = 0; replies = [] })
const roleId = (n: string) => roles.find(r => r.name === n)!.id
const tplId = (flow: string) => S.templates.find((t: any) => t.flow === flow && t.scopeKind === 'company').id as string

test('AI off: refused with where to turn it on, and nothing is sent out', async () => {
  const r = await ask(tplId('sales'), 'Orders above 20,000 need the Owner')
  assert.equal(r.code, 409); assert.match(r.b.message, /turn it on in Settings/); assert.equal(seen.length, 0)
  const on = await send('PUT', '/settings/ai', { enabled: true, model: 'claude-opus-5-5', monthlyTokenCap: 100000, apiKey: 'sk-ant-test-000000000000000000001' })
  assert.equal(on.statusCode, 200, on.body)
})

test('only an administrator may ask: Finance can look at the setup and Sales cannot, and neither can ask', async () => {
  for (const c of [FIN, SAL]) assert.equal((await ask(tplId('sales'), 'Orders above 20,000 need the Owner', {}, c)).code, 403)
  assert.equal(seen.length, 0)
})

test('a sentence becomes an ordinary rule, and nothing is saved, published or audited as a change', async () => {
  const count = async () => (await owner.query('SELECT (SELECT count(*) FROM process_version)::int AS v, (SELECT count(*) FROM audit_log)::int AS a')).rows[0]
  const was = await count()
  replies = [plan({ approvals: [rule({ levels: [level('position', 'Branch manager'), level('role', 'Owner')] })] })]
  const r = await ask(tplId('sales'), 'Orders above 20,000 need the branch manager, then the owner')
  assert.equal(r.code, 200); assert.equal(r.b.status, 'ok')
  const [a] = r.b.next.approvals
  assert.equal(a.gate, 'sales_order.confirm'); assert.deepEqual(a.conditions, { amountFrom: 20000 }, 'a plain amount goes in the box the form has for it'); assert.equal(a.when, undefined)
  assert.deepEqual(a.levels[0].positions, ['branch_manager']); assert.deepEqual(a.levels[1].roles, [roleId('Owner')])
  assert.deepEqual(r.b.changes, [{ kind: 'approval', id: a.id, how: 'new' }])
  assert.deepEqual(await count(), was, 'no version and no audit entry')
  // what comes back can be saved by the person, like any other draft
  const d = await send('PUT', `/process/templates/${tplId('sales')}/draft`, { definition: r.b.next }); assert.equal(d.statusCode, 200, d.body)
  assert.equal((await send('DELETE', `/process/templates/${tplId('sales')}/draft`, {})).statusCode, 200)
})

test('what is sent: names of roles, people and branches; no e-mail address, customer or key in the words; one tool only', async () => {
  replies = [plan({ approvals: [rule({})] })]
  await ask(tplId('sales'), 'Orders above 20,000 need the Owner')
  const b = seen[0], all = JSON.stringify(b)
  assert.deepEqual(b.tools.map((t: any) => t.name), ['propose']); assert.equal(b.tools[0].strict, true); assert.equal(b.tool_choice.type, 'auto')
  assert.ok(all.includes('Owner') && all.includes('Layla'))
  const cust = (await owner.query<{ name: string }>(`SELECT name FROM party LIMIT 200`)).rows.filter(x => x.name.length > 5)
  assert.ok(cust.length && cust.every(c => !all.includes(c.name)), 'no customer or supplier'); assert.ok(!/@marwacoast/.test(all)); assert.ok(!all.includes('sk-ant'))
})

test('a name that is not in the company is sent back to be put right, and never left out in silence', async () => {
  replies = [plan({ approvals: [rule({ levels: [level('role', 'Chief Pirate')] })] }), plan({ approvals: [rule({ levels: [level('role', 'Owner')] })] })]
  const r = await ask(tplId('sales'), 'Orders above 20,000 need the chief')
  assert.equal(r.b.status, 'ok'); assert.equal(seen.length, 2); assert.match(problems(), /There is no role called .{1,3}Chief Pirate/)
  assert.deepEqual(r.b.next.approvals[0].levels[0].roles, [roleId('Owner')])
  replies = [plan({ approvals: [rule({ levels: [level('role', 'Chief Pirate')] })] })]; seen.length = 0
  const f = await ask(tplId('sales'), 'Orders above 20,000 need the chief')
  assert.equal(f.b.status, 'failed'); assert.equal(seen.length, 3, 'three tries, then it stops'); assert.deepEqual(f.b.changes, []); assert.deepEqual(f.b.next, {})
})

test('a customer named in a condition is matched only by the whole name', async () => {
  const c = (await owner.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE id='c1'`)).rows[0]!
  const t = (names: string[]) => plan({ approvals: [rule({ name: 'One customer', tests: [{ field: 'party', op: 'in', names }] })] })
  replies = [t([c.name.slice(0, 4)]), t([c.name])]
  const r = await ask(tplId('sales'), 'Orders of this customer need the Owner')
  assert.equal(r.b.status, 'ok'); assert.match(problems(), /No customer or supplier is called exactly/)
  assert.deepEqual(r.b.next.approvals[0].when.items[0].values, ['c1'])
})

test('changing a rule keeps its place, id and switches; a new one can stand above it; the other rules stay as they are', async () => {
  const base = { approvals: [
    { id: 'r1', name: 'Above 5,000', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 5000 }, separate: true, levels: [{ name: 'Boss', need: 'any', roles: [roleId('Owner')], users: [] }] },
    { id: 'r2', name: 'Quotes', gate: 'quotation.convert', active: false, conditions: {}, levels: [{ name: '', need: 'any', roles: [roleId('Owner')], users: [] }] }] }
  replies = [plan({ approvals: [rule({ change: 'Above 5,000', name: 'Above 8,000', tests: [{ field: 'amount', op: 'gt', value: 8000 }] }), rule({ before: 'Above 8,000' })] })]
  const r = await ask(tplId('sales'), 'Make it 8,000, and add one above 20,000', base)
  assert.equal(r.b.status, 'ok', JSON.stringify(r.b))
  const l = r.b.next.approvals
  assert.deepEqual(l.map((x: any) => x.name), ['Above AED 20,000', 'Above 8,000', 'Quotes'])
  assert.equal(l[1].id, 'r1'); assert.equal(l[1].separate, true); assert.equal(l[1].levels[0].name, 'Boss'); assert.deepEqual(l[2], base.approvals[1])
  assert.deepEqual(r.b.changes.map((c: any) => c.how), ['changed', 'new'])
  assert.match(JSON.stringify(seen[0]), /Above 5,000/, 'it sees the changes on the screen')
})

test('grouped conditions, a number of approvers, reminders and escalation, and an order over the credit limit', async () => {
  replies = [plan({ approvals: [rule({ name: 'Risky', join: 'any', tests: [{ field: 'overCreditLimit', op: 'yes' }], groups: [{ join: 'all', tests: [{ field: 'discountPct', op: 'gt', value: 10 }, { field: 'branch', op: 'in', names: [S.branches[0].name] }] }],
    levels: [level('role', 'Owner', { remind_after_hours: 4, escalate_after_hours: 24, escalate_to: { kind: 'role', name: 'Owner' } }), level('person', S.users[0].name, { same_time: true })] })] })]
  const r = await ask(tplId('sales'), 'Risky orders')
  assert.equal(r.b.status, 'ok', JSON.stringify(r.b) + problems())
  const a = r.b.next.approvals[0]
  assert.equal(a.when.join, 'any'); assert.deepEqual(a.when.items[1].items[1].values, [S.branches[0].id]); assert.equal(a.levels[1].with, true); assert.equal(a.levels[0].escalateToRole, roleId('Owner'))
  assert.deepEqual(r.b.next.rules, { creditLimit: 'approval' }, 'otherwise the order would stop on credit hold and never be asked about')
})

test('automatic tasks: a new one, one changed; a department has none; a message to an outside system is left to the person', async () => {
  const task = (p: object) => ({ change: '', title: 'Call the customer', when: 'payment', after_days: 30, prepare_draft: false, who: [{ kind: 'maker', name: '' }], ...p })
  replies = [plan({ tasks: [task({})] })]
  const r = await ask(tplId('sales'), 'Call when unpaid for 30 days')
  assert.equal(r.b.status, 'ok'); assert.equal(r.b.next.automations[0].days, 30); assert.equal(r.b.next.automations[0].maker, true); assert.equal(r.b.next.approvals, undefined)
  replies = [plan({ tasks: [task({ change: 'Call the customer', after_days: 45, amount_from: 1000 })] })]
  const c = await ask(tplId('sales'), 'Make it 45 days, from 1,000', { automations: r.b.next.automations })
  assert.equal(c.b.next.automations.length, 1); assert.equal(c.b.next.automations[0].id, r.b.next.automations[0].id); assert.equal(c.b.next.automations[0].days, 45); assert.equal(c.b.next.automations[0].amountFrom, 1000)
  replies = [plan({ tasks: [task({ prepare_draft: true })] })]
  assert.equal((await ask(tplId('sales'), 'Prepare the payment')).b.status, 'failed'); assert.match(problems(), /cannot prepare a document at this step/)
  const dep = await send('POST', '/process/templates', { flow: 'sales', scopeKind: 'department', department: 'Sales' }); assert.equal(dep.statusCode, 200, dep.body)
  replies = [plan({ tasks: [task({})] })]
  assert.equal((await ask(dep.json().id, 'Call when unpaid')).b.status, 'failed'); assert.match(problems(), /not for a department/)
})

test('steps: one that may change, and one that is built in', async () => {
  replies = [plan({ steps: [{ step: 'quotation', mode: 'mandatory' }] })]
  const r = await ask(tplId('sales'), 'Every order must start with a quotation')
  assert.deepEqual(r.b.next, { steps: { quotation: 'mandatory' } })
  replies = [plan({ steps: [{ step: 'invoice', mode: 'disabled' }] })]
  assert.equal((await ask(tplId('sales'), 'No more invoices')).b.status, 'failed'); assert.match(problems(), /Built in/)
})

test('the same checks as a draft made by hand: no branch manager on payroll, no total on leave, no own approval', async () => {
  const books = tplId('books')
  for (const [r, re] of [[rule({ document: 'payroll', tests: [], levels: [level('position', 'Branch manager')] }), /no branch manager/i], [rule({ document: 'leave', tests: [{ field: 'amount', op: 'gt', value: 5 }] }), /no amount|cannot be used/i], [rule({ document: 'journal', levels: [level('maker', '')] }), /cannot be its approver/]] as const) {
    replies = [plan({ approvals: [r] })]; seen.length = 0
    assert.equal((await ask(books, 'Something that cannot be')).b.status, 'failed'); assert.match(problems(), re)
  }
})

test('every flow offers its own documents, and the tool holds only what fits it', async () => {
  for (const t of S.templates.filter((x: any) => x.scopeKind === 'company')) {
    replies = [plan({ question: 'Which document?' })]; seen.length = 0
    const r = await ask(t.id, 'Something needs approval')
    assert.equal(r.b.status, 'question', t.flow); assert.equal(r.b.question, 'Which document?')
    const docs = seen[0].tools[0].input_schema.properties.approvals.items.properties.document.enum, steps = S.catalog.flows.find((f: any) => f.id === t.flow).steps.filter((s: any) => s.gate).map((s: any) => s.id)
    assert.deepEqual(docs, steps.length ? steps : ['none'])
    assert.ok(!JSON.stringify(seen[0].tools).includes('"enum":[]'), 'an empty list is not a valid schema')
  }
})

test('refused, cut off, plain words, service down: always a clear answer, never half a change', async () => {
  const t = tplId('sales')
  replies = [msg([], 'refusal')]; assert.equal((await ask(t, 'Something odd')).b.status, 'refused')
  replies = [{ ...plan({ approvals: [rule({})] }), stop_reason: 'max_tokens' }]; const cut = await ask(t, 'Something long'); assert.equal(cut.b.status, 'failed'); assert.deepEqual(cut.b.changes, [])
  replies = [msg([{ type: 'text', text: 'Which orders do you mean?' }], 'end_turn')]; const w = await ask(t, 'Orders please'); assert.equal(w.b.status, 'question'); assert.equal(w.b.question, 'Which orders do you mean?')
  replies = [{ __status: 500 }]; const down = await ask(t, 'Orders please'); assert.equal(down.code, 502); assert.match(down.b.message, /AI service/)
})

test('every request is in the AI log with its tokens, and the monthly allowance holds', async () => {
  const u = await get('/ai/usage')
  assert.ok(u.recent.some((x: any) => x.question.startsWith('Workflow Studio: ') && x.tokens > 0 && x.tools[0] === 'workflow_draft'))
  const set = await send('PUT', '/settings/ai', { enabled: true, model: 'claude-opus-5-5', monthlyTokenCap: 1000 }); assert.equal(set.statusCode, 200, set.body)
  const r = await ask(tplId('sales'), 'Orders above 20,000 need the Owner')
  assert.equal(r.b.status, 'capped'); assert.equal(seen.length, 0)
})
