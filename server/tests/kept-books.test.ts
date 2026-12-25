import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { withCompany } from '../src/db.js'
import { setup, login, PW } from './helpers.js'

/* Performance test 24 Dec: after a save the screens read again only the lists made from a table that changed. What they
   then hold must be exactly what reading everything again would give, after every step of the main flows. */
// the screens' own reading code (loaded by name: the server's type check does not take in the screens)
interface Data { items: { sku: string }[]; customers: { id: string }[]; suppliers: { id: string }[]; warehouses: { id: string }[]; branches: { id: string }[]
  invoices: { id: string; customerId: string; total: number; paid: number }[]; accounts: { code: string; type: string; bank?: boolean; system?: boolean }[] }
interface Screens { forgetBooks: () => void; booksChanged: () => Promise<unknown>; loadServerData: (me: unknown, changes: unknown) => Promise<Data> }
const { forgetBooks, booksChanged, loadServerData } = await import(new URL('../../src/lib/server.ts', import.meta.url).href) as Screens
let app: FastifyInstance, db: Db, owner: Db, teardown: () => Promise<void>
let cookie = ''
let asked: string[] = []
const realFetch = globalThis.fetch
before(async () => {
  ({ app, db, owner, teardown } = await setup())
  // the screens' own reading code, on this server
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    asked.push(`${init.method ?? 'GET'} ${url.replace(/^\/api/, '')}`)
    const r = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, headers: { ...(init.headers as Record<string, string>), cookie }, ...(init.body ? { payload: init.body as string } : {}) })
    return new Response(r.statusCode === 204 ? null : r.body, { status: r.statusCode, headers: Object.fromEntries(Object.entries(r.headers).filter(([k]) => k !== 'content-length').map(([k, v]) => [k, String(v)])) })
  }) as typeof fetch
})
after(async () => { globalThis.fetch = realFetch; await teardown() })

const call = async <T = { id: string }>(method: 'POST' | 'PUT' | 'DELETE', url: string, payload?: object): Promise<T> => {
  const r = await app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) })
  assert.ok(r.statusCode < 300, `${method} ${url}: ${r.statusCode} ${r.body}`)
  return r.json() as T
}
const get = async <T>(url: string): Promise<T> => (await app.inject({ url: `/api${url}`, headers: { cookie } })).json() as T
const read = async (): Promise<{ data: Data; asked: string[] }> => {
  asked = []
  const me = await get<unknown>('/auth/me'), changes = await booksChanged()
  const data = await loadServerData(me, changes)
  return { data, asked: asked.filter(a => !a.includes('/books/changes')) }
}
/** Read what changed, then everything afresh, and compare the two. Gives the number of requests the first took. */
const same = async (what: string) => {
  const quick = await read()
  forgetBooks()
  const whole = await read()
  assert.deepEqual(quick.data, whole.data, `after ${what}: what the screens hold differs from a full read`)
  return { quick: quick.asked, whole: whole.asked }
}

test('nothing changed: the lists are not asked for again', async () => {
  cookie = await login(app, 'layla@marwacoast.example')
  forgetBooks()
  const first = await read()
  assert.ok(first.asked.length > 50, `a first read asks for every list (${first.asked.length})`)
  // the first read of a new company fills in its item categories, a change of its own
  const settled = await read()
  assert.deepEqual(settled.data, first.data)
  let second = await read()
  // a transaction still open in another database of the same server (a test file beside this one) keeps the last changes in
  // doubt, and lists in doubt are rightly read again; once it is over they must not be asked for any more
  for (let i = 0; i < 40 && second.asked.length > 3; i++) { await new Promise(r => setTimeout(r, 500)); second = await read() }
  assert.deepEqual(second.data, first.data)
  assert.ok(second.asked.length <= 3, `only lists that cannot be kept are read again: ${second.asked.join(', ')}`)
})

test('through the sales and purchase flows the kept books equal a full read after every step, with far fewer requests', async () => {
  forgetBooks()
  const { data: d } = await read()
  const item = d.items[0]!, cust = d.customers[0]!, sup = d.suppliers[0]!, wh = d.warehouses[0]!
  let most = 0
  const step = async (what: string) => { const n = await same(what); most = Math.max(most, n.quick.length); assert.ok(n.quick.length < n.whole.length / 2, `${what}: ${n.quick.length} of ${n.whole.length} lists read: ${n.quick.join(', ')}`) }
  await call('POST', '/customers', { name: 'Kept Books Trading LLC' }); await step('a new customer')
  const so = await call('POST', '/sales-orders', { customerId: cust.id, wh: wh.id, lines: [{ sku: item.sku, qty: '2', unitPrice: '100.00' }] }); await step('a draft sales order')
  await call('POST', `/sales-orders/${so.id}/confirm`, {}); await step('confirming it')
  const dn = await app.inject({ method: 'POST', url: `/api/sales-orders/${so.id}/deliver`, headers: { cookie }, payload: { lines: [{ lineNo: 1, qty: '1' }] } })
  assert.ok(dn.statusCode < 500, dn.body); await step('a part delivery')
  const inv = await app.inject({ method: 'POST', url: `/api/sales-orders/${so.id}/invoice`, headers: { cookie }, payload: {} })
  assert.ok(inv.statusCode < 500, inv.body); await step('an invoice')
  const po = await call('POST', '/purchase-orders', { supplierId: sup.id, wh: wh.id, lines: [{ sku: item.sku, qty: '3', unitPrice: '40.00' }] }); await step('a draft purchase order')
  await app.inject({ method: 'POST', url: `/api/purchase-orders/${po.id}/submit`, headers: { cookie }, payload: {} }); await step('submitting it')
  const due = d.invoices.find(i => i.total - i.paid > 1)
  if (due) { await call('POST', '/customer-receipts', { customerId: due.customerId, bankAccount: d.accounts.find(a => a.bank)!.code, amount: '1.00', allocations: [{ invoiceId: due.id, amount: '1.00' }] }); await step('a receipt') }
  const line = (account: string, debit: string, credit: string) => ({ account, debit, credit })
  const exp = d.accounts.find(a => a.type === 'Expense' && !a.system)!.code
  await call('POST', '/journals', { branchId: d.branches[0]!.id, date: new Date().toISOString().slice(0, 10), narration: 'kept books', lines: [line(exp, '5.00', '0'), line(d.accounts.find(a => a.bank)!.code, '0', '5.00')] }); await step('a journal')
  assert.ok(most > 0)
})

test('leads and activities: after each CRM step only what was written is read, and the kept lists equal a full read', async () => {
  cookie = await login(app, 'layla@marwacoast.example')
  await same('starting')
  const step = async (what: string, path?: string) => {
    const n = await same(what)
    if (path) { const q = n.quick.filter(a => a.startsWith(`GET ${path}`)); assert.equal(q.length, 1, `${what}: ${path} read once, and not whole again: ${q.join(', ')}`); assert.match(q[0]!, /changedSince=/) }
  }
  const lead = (more: object) => call<{ id: string; version: number }>('POST', '/leads', { name: 'Kept Lead', company: 'Kept Co', source: 'Website', ...more })
  const a = await lead({ email: 'kept-a@kept.example' }); await step('a new lead', '/leads')
  const b = await lead({ email: 'kept-b@kept.example', name: 'Kept Second', items: [{ sku: 'LED-12', qty: 2 }] }); await step('a second lead with an item', '/leads')
  await call('POST', `/leads/${a.id}/status`, { status: 'Contacted' }); await step('a new status', '/leads')
  const act = await call('POST', '/activities', { type: 'Call', subject: 'Kept call', due: '2027-02-01', related: { kind: 'lead', id: a.id } }); await step('a call booked', '/activities')
  await call('POST', `/activities/${act.id}/complete`, { outcome: 'Wants a price', next: { type: 'Task', subject: 'Send it', due: '2027-01-15' } }); await step('the call held, and the next step', '/activities')
  await call('POST', `/leads/${a.id}/merge`, { from: b.id, fields: [] }); await step('two leads merged')
  await call('POST', `/leads/${a.id}/convert`, { deal: { title: 'Kept deal', stage: 'Qualified', amount: 900, expectedClose: '2027-03-01' } }); await step('the lead converted')
})

test('a team leader: people joining and leaving the team change what is seen, though no lead was written', async () => {
  cookie = await login(app, 'layla@marwacoast.example')
  const me = async (who: string) => ((await app.inject({ url: '/api/auth/me', headers: { cookie: await login(app, `${who}@marwacoast.example`) } })).json() as { user: { id: string } }).user.id
  const [aisha, arjun, yousuf] = [await me('aisha'), await me('arjun'), await me('yousuf')]
  await call('PUT', '/roles/kept-leader', { name: 'Kept leader', perms: { sales: ['view', 'create'], crm: ['view', 'create'] }, crmScope: 'team' })
  await call('POST', '/users', { email: 'kept-leader@marwacoast.example', name: 'Kept Leader', roleId: 'kept-leader', branches: 'all', password: PW })
  await owner.query(`UPDATE app_user SET must_change_pw=false WHERE email='kept-leader@marwacoast.example'`)
  const boss = await login(app, 'kept-leader@marwacoast.example'), layla = cookie
  const leader = await me('kept-leader')
  // one lead each, equal in every way that is counted: only who owns it differs
  await owner.query(`UPDATE crm_lead SET owner_id=NULL, owner=''  WHERE company_id='marwa' AND owner_id IN ($1,$2)`, [arjun, yousuf])
  for (const [u, n] of [[arjun, 'Of Arjun'], [yousuf, 'Of Yousuf']] as const) { const l = await call('POST', '/leads', { name: n, company: n, email: `${u}@kept.example`, source: 'Website', ownerId: u }); await call('POST', '/activities', { type: 'Task', subject: n, due: '2027-02-02', ownerId: u, related: { kind: 'lead', id: l.id } }) }
  let team = await call<{ id: string; version: number }>('POST', '/crm-setup/teams', { name: 'Kept team', managerId: leader, members: [arjun] })
  const names = async () => (await get<{ name: string }[]>('/leads')).map(l => l.name).filter(n => n.startsWith('Of ')).sort()
  const asLeader = async (what: string) => { cookie = boss; try { await same(what); return await names() } finally { cookie = layla } }
  cookie = boss; forgetBooks(); await read(); assert.deepEqual(await names(), ['Of Arjun']); cookie = layla
  team = await call('PUT', `/crm-setup/teams/${team.id}`, { name: 'Kept team', managerId: leader, members: [yousuf], version: team.version })
  assert.deepEqual(await asLeader('one person out, another in'), ['Of Yousuf'])
  await call('PUT', `/crm-setup/teams/${team.id}`, { name: 'Kept team', managerId: leader, members: [aisha], version: team.version })
  assert.deepEqual(await asLeader('the team changed again'), [])
})

test('a change by anyone else, and one made straight in the database, are seen too', async () => {
  await read()
  await withCompany(db, 'marwa', tx => tx.query(`UPDATE party SET phone='+971 4 000 1111' WHERE company_id='marwa' AND id=(SELECT id FROM party WHERE company_id='marwa' ORDER BY id LIMIT 1)`))
  await same('a change in the database')
})

test('another role gets its own lists, and hiding a document reads everything again', async () => {
  const mine = await read()
  await owner.query(`INSERT INTO change_log (xid, company, tbl) VALUES (pg_current_xact_id(), 'marwa', 'hidden_doc')`)
  const all = await read()
  assert.ok(all.asked.length > 50); assert.deepEqual(all.data, mine.data)
})

test('every table notes its changes once per transaction, for its own company only', async () => {
  const missing = await owner.query(`SELECT c.relname FROM pg_class c WHERE relkind='r' AND relnamespace='public'::regnamespace AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid=c.oid AND g.tgname='note_change') ORDER BY 1`)
  assert.deepEqual(missing.rows.map(r => r.relname), ['audit_log', 'change_log', 'mail_log', 'notification_outbox', 'save_once', 'schema_migration', 'session'])
  const xid = await withCompany(db, 'marwa', async tx => {
    for (let i = 0; i < 3; i++) await tx.query(`UPDATE party SET phone=phone WHERE company_id='marwa'`)
    return (await tx.query('SELECT pg_current_xact_id()::text AS x')).rows[0].x as string
  })
  assert.deepEqual((await owner.query('SELECT company, tbl FROM change_log WHERE xid=$1::xid8', [xid])).rows, [{ company: 'marwa', tbl: 'party' }])
  await withCompany(db, 'other', async tx => assert.equal((await tx.query(`SELECT 1 FROM change_log WHERE company='marwa'`)).rowCount, 0))
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query(`INSERT INTO change_log (xid, company, tbl) VALUES ('1','marwa','x')`)), /denied|row-level/)
})

test('a crowd reading its books leaves room for a save', async () => {
  const urls = ['/report-data/sales', '/gl', '/stock-moves', '/sales-orders?full=1', '/purchase-orders?full=1', '/customer-receipts']
  const crowd = Array.from({ length: 120 }, (_, i) => app.inject({ url: `/api${urls[i % urls.length]}`, headers: { cookie } }))
  const save = await app.inject({ method: 'POST', url: '/api/customers', headers: { cookie }, payload: { name: 'Saved In A Crowd LLC' } })
  assert.ok(save.statusCode < 300, save.body)
  const all = await Promise.all(crowd)
  assert.deepEqual([...new Set(all.map(r => r.statusCode))].filter(s => s !== 429), [200])
})
