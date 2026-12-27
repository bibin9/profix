/* Workflow Studio, Phase 3 step 3: new and changed customers, suppliers and items under the approval rules. A new record can be
 * chosen on a draft at once, but no document goes on with it until it is approved; a change waits beside the record, whose values in
 * use stay, and is saved as the person who entered it once approved. Without a rule nothing is different.
 * Layla (Owner), Arjun (Finance), Aisha (Sales, Dubai and Abu Dhabi), Yousuf (Warehouse, Sharjah), Mariam (HR), Zayd (Sales, every branch),
 * Omar (Branch Manager, Dubai), Pia (Procurement). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { today } from '../src/stock.js'
import { setup, login, PW } from './helpers.js'

let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const C: Record<string, string> = {}, ids: Record<string, string> = {}
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const req = (method: Method, url: string, who: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie: C[who]! }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const no = async (r: ReturnType<typeof req>, status: number, re?: RegExp) => { const x = await r; assert.equal(x.statusCode, status, x.body); if (re) assert.match(x.body, re); return x.json() as R }
const one = async (sql: string, args: unknown[] = []) => (await owner.query<R>(sql, args)).rows[0] as R
const decide = (who: string, requestId: string, what = 'approve', body: object = {}) => req('POST', `/approvals/${requestId}/${what}`, who, body)
const box = async (who: string, b = 'mine') => ((await ok(req('GET', `/approvals/tasks?box=${b}`, who))).rows as R[]).filter(r => ['customer', 'supplier', 'item'].includes(r.docType))
const on = async (who: string, kind: string, key: string) => (await ok(req('GET', `/master-approvals/${kind}/${encodeURIComponent(key)}`, who))).change as R | null
const act = (who: string, kind: string, key: string, what: string) => req('POST', `/master-approvals/${kind}/${encodeURIComponent(key)}/${what}`, who)
const user = (u: string) => ({ name: '', need: 'any', users: [ids[u]] })
const rule = (kind: string, u: string, extra: object = {}) => ({ id: `r-${kind}`, name: `${kind} check`, gate: `${kind}.save`, conditions: {}, levels: [user(u)], ...extra })
const draft = (approvals: object[]) => req('PUT', '/process/templates/pt-masters/draft', 'layla', { definition: { approvals } })
const publish = async (approvals: object[]) => { await ok(draft(approvals)); await ok(req('POST', '/process/templates/pt-masters/publish', 'layla', { note: 'test' })) }
const open = (who: string, path: string, key: string) => ok(req('GET', `/${path}/${encodeURIComponent(key)}`, who))
const put = async (who: string, path: string, key: string, change: object) => { const { waiting: _w, ...r } = await open(who, path, key); return req('PUT', `/${path}/${encodeURIComponent(key)}`, who, { ...r, ...change }) }
const count = async () => (await one('SELECT count(*)::int AS n FROM approval_request')).n as number
let n = 0
const newCustomer = (who = 'aisha', extra: object = {}) => ok(req('POST', '/customers', who, { name: `Desert Rose Trading ${++n}`, creditDays: 30, ...extra }))
const newItem = (who = 'yousuf', extra: object = {}) => ok(req('POST', '/items', who, { name: `Steel shelf ${++n}`, uom: 'PCS', stdCost: '60', salePrice: '100', ...extra }))
const order = (who: string, customerId: string, sku = 'PNT-IN-18', wh = 'WH-DXB-MAIN') => req('POST', '/sales-orders', who, { customerId, wh, lines: [{ sku, qty: '1', unitPrice: '100' }] })
let sku = ''

before(async () => {
  ({ app, owner, teardown } = await setup())
  for (const u of ['layla', 'arjun', 'aisha', 'yousuf', 'mariam']) C[u] = await login(app, `${u}@marwacoast.example`)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['zayd', 'Zayd Khan', 'sales', 'all'], ['pia', 'Pia Cruz', 'purchaser', 'all']] as const) {
    const r = await ok(req('POST', '/users', 'layla', { email: `${u}@marwacoast.example`, name, roleId, branches, password: PW }))
    await owner.query('UPDATE app_user SET must_change_pw=false WHERE id=$1', [r.id]); C[u] = await login(app, `${u}@marwacoast.example`)
  }
  for (const u of (await req('GET', '/users', 'layla')).json() as R[]) ids[String(u.email).split('@')[0]!] = u.id
  sku = (await one(`SELECT sku FROM item WHERE active AND kind='stock' AND variant_of IS NULL ORDER BY sku LIMIT 1`)).sku
})
test('the setup is there', async () => {
  const s = await ok(req('GET', '/process/setup', 'layla'))
  assert.ok(s.catalog.flows.some((f: R) => f.id === 'masters')); assert.ok(s.templates.some((t: R) => t.id === 'pt-masters'), JSON.stringify(s.templates.map((t: R) => t.id)))
})
after(async () => teardown?.())

test('no rule: saved and used as before, no request, nothing marked', async () => {
  const c = await newCustomer(), i = await newItem()
  assert.deepEqual([c.waiting, c.unapproved, i.waiting, i.unapproved], [undefined, false, undefined, false])
  assert.equal((await ok(await put('aisha', 'customers', c.id, { creditLimit: '9000' }) as never)).waiting, undefined)
  const so = await ok(order('aisha', c.id, i.sku)); assert.equal(so.approval, undefined)
  await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}))
  assert.equal(await count(), 0); assert.equal(await on('aisha', 'customer', c.id), null)
})

test('what these rules may not hold: a branch, a branch manager, an amount; and no setup for one branch', async () => {
  await no(draft([rule('customer', 'arjun', { conditions: { branchIds: ['BR-DXB'] } })]), 400)
  await no(draft([rule('customer', 'arjun', { conditions: { amountFrom: 100 } })]), 400)
  await no(draft([rule('customer', 'arjun', { levels: [{ name: '', need: 'any', positions: ['branch_manager'] }] })]), 400, /no branch manager/)
  await no(draft([rule('customer', 'arjun', { when: { join: 'all', items: [{ field: 'masterWhat', op: 'in', values: ['nonsense'] }] } })]), 400)
  await no(req('POST', '/process/templates', 'layla', { flow: 'masters', scopeKind: 'branch', branchId: 'BR-DXB' }), 400, /whole company/)
  await no(req('PUT', '/process/templates/pt-masters/draft', 'aisha', { definition: { approvals: [] } }), 403)
})

let cust: R, so: R
test('a new customer: kept, chosen on a draft, but no document goes on with it until it is approved', async () => {
  await publish([rule('customer', 'arjun'), rule('supplier', 'arjun'), rule('item', 'arjun')])
  cust = await newCustomer()
  assert.equal(cust.unapproved, true); assert.match(cust.waiting.message, /waits for Arjun .* approval/)
  // it is in the list everybody chooses from
  assert.ok((await ok(req('GET', `/customers?q=${encodeURIComponent(cust.name)}`, 'aisha'))).rows.some((r: R) => r.id === cust.id && r.unapproved))
  so = await ok(order('aisha', cust.id, sku))
  assert.equal(so.status, 'draft'); assert.match(so.approval.message, /is not approved yet \(waiting for Arjun/); assert.ok(!so.actions.includes('confirm') && !so.actions.includes('submit_approval'), so.actions.join())
  await no(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}), 409, /not approved yet/)
  await no(req('POST', '/approvals', 'aisha', { docType: 'sales_order', docId: so.id }), 409, /not approved yet/)
  const q = await ok(req('POST', '/quotations', 'aisha', { customerId: cust.id, branchId: 'BR-DXB', validUntil: today(), lines: [{ sku, qty: '1', unitPrice: '100' }] }))
  await no(req('POST', `/quotations/${q.id}/submit`, 'aisha', {}), 409, /not approved yet/)
  // posted at once or from its draft: refused, and the draft says why
  const inv = { customerId: cust.id, wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku, qty: '1', unitPrice: '100' }] }
  await no(req('POST', '/sales-invoices', 'arjun', inv), 409, /not approved yet/)
  const d = (await ok(req('POST', '/posting-drafts', 'arjun', { docType: 'invoice', path: '/sales-invoices', payload: inv, form: {}, summary: {} }))).draft
  assert.match(d.approval.message, /not approved yet/); assert.ok(!d.actions.includes('submit'), d.actions.join())
  await no(req('POST', `/posting-drafts/${d.id}/submit`, 'arjun', {}), 409, /not approved yet/)
  await no(req('POST', `/customers/${cust.id}/opening-balance`, 'arjun', { amount: '100', date: today(), branchId: 'BR-DXB' }), 409, /not approved yet/)
})

test('who sees it: the approver in My Tasks with every field, its maker as sent; nobody else decides', async () => {
  const [t] = await box('arjun'); assert.equal((await box('arjun')).length, 1)
  assert.deepEqual([t!.docType, t!.docNo, t!.party, t!.actions, t!.requestedBy.split(' ')[0]], ['customer', cust.code, cust.name, ['approve', 'reject', 'send_back'], 'Aisha'])
  const d = await ok(req('GET', `/approvals/tasks/customer/${t!.docId}`, 'arjun'))
  assert.ok(d.lines.some((l: R) => l.label === 'Name' && l.to === cust.name)); assert.ok(d.lines.some((l: R) => l.label === 'Credit limit' && l.to === 'No limit')); assert.equal(d.cols.length, 2)
  assert.equal((await box('aisha', 'sent')).length, 1); assert.deepEqual((await on('aisha', 'customer', cust.id))!.actions, ['withdraw'])
  for (const w of ['aisha', 'yousuf', 'omar', 'zayd']) { assert.equal((await box(w)).length, 0, w); await no(decide(w, t!.id), 403) }
  await no(req('GET', `/approvals/tasks/customer/${t!.docId}`, 'yousuf'), 404); await no(req('GET', `/master-approvals/customer/${cust.id}`, 'mariam'), 403)
  assert.deepEqual((await on('arjun', 'customer', cust.id))!.actions, ['approve', 'reject', 'send_back'])
})

test('sent back: changed and sent again by its own save; approved: every document goes on', async () => {
  const [t] = await box('arjun')
  await no(decide('arjun', t!.id, 'send-back'), 400); await ok(decide('arjun', t!.id, 'send-back', { reason: 'Set a credit limit' }))
  assert.equal((await box('aisha', 'returned')).length, 1); assert.deepEqual((await on('aisha', 'customer', cust.id))!.actions, ['send'])
  await no(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}), 409, /not approved yet/)
  const r = await ok(await put('aisha', 'customers', cust.id, { creditLimit: '5000' }) as never)
  assert.equal(Number(r.creditLimit), 5000); assert.equal(r.unapproved, true); assert.match(r.waiting.message, /waits for/)
  assert.equal((await box('aisha', 'returned')).length, 0)
  const [t2] = await box('arjun'); assert.notEqual(t2!.id, t!.id); await no(decide('arjun', t!.id), 409)
  assert.match((await ok(decide('arjun', t2!.id))).next, /can now be used/)
  assert.equal((await open('aisha', 'customers', cust.id)).unapproved, false); assert.equal(await on('aisha', 'customer', cust.id), null)
  assert.equal((await ok(req('GET', `/sales-orders/${so.id}`, 'aisha'))).approval, undefined)
  assert.equal((await ok(req('POST', `/sales-orders/${so.id}/confirm`, 'aisha', {}))).status, 'confirmed')
  assert.ok((await ok(req('GET', '/notifications', 'aisha'))).rows.some((m: R) => m.event === 'approval.approved' && String(m.title).includes(cust.code)))
})

test('a change waits beside the record: old values stay in use, then it is saved as the person who made it', async () => {
  const before = await open('aisha', 'customers', cust.id)
  const w = await ok(await put('aisha', 'customers', cust.id, { creditLimit: '80000', phone: '501112233' }) as never)
  assert.match(w.waiting.message, /Until then the values in use stay/); assert.deepEqual([Number(w.creditLimit), w.phone, w.version, w.unapproved], [5000, before.phone, before.version, false])
  // it is used as it is, and not changed twice
  const s2 = await ok(order('aisha', cust.id, sku)); await ok(req('POST', `/sales-orders/${s2.id}/confirm`, 'aisha', {}))
  await no(put('aisha', 'customers', cust.id, { creditLimit: '90000' }), 409, /waits for Arjun .*taken back/)
  const [t] = await box('arjun'), d = await ok(req('GET', `/approvals/tasks/customer/${t!.docId}`, 'arjun'))
  assert.deepEqual(d.lines.filter((l: R) => l.label === 'Credit limit').map((l: R) => [l.from, l.to]), [['AED 5,000.00', 'AED 80,000.00']]); assert.equal(d.cols.length, 3); assert.ok(d.lines.some((l: R) => l.label === 'Phone'))
  // somebody else's change meanwhile, of a field this one does not touch, is kept
  await owner.query(`UPDATE party SET email='new@example.com', version=version+1 WHERE id=$1`, [cust.id])
  assert.match((await ok(decide('arjun', t!.id))).next, /is now in use/)
  const a = await open('aisha', 'customers', cust.id)
  assert.deepEqual([Number(a.creditLimit), a.phone, a.email], [80000, '501112233', 'new@example.com'])
  assert.equal((await one(`SELECT user_id FROM audit_log WHERE entity='customer' AND entity_id=$1 AND action='update' ORDER BY at DESC LIMIT 1`, [cust.id])).user_id, ids.aisha)
})

test('taken back, sent again, rejected, dropped: the record never moves', async () => {
  await ok(await put('aisha', 'customers', cust.id, { creditLimit: '1' }) as never)
  let c = (await on('aisha', 'customer', cust.id))!
  await no(req('POST', `/approvals/${c.requestId}/withdraw`, 'zayd'), 403); await ok(req('POST', `/approvals/${c.requestId}/withdraw`, 'aisha'))
  c = (await on('aisha', 'customer', cust.id))!; assert.deepEqual([c.status, c.actions, Number(c.proposed.creditLimit)], ['not_sent', ['send', 'drop'], 1])
  await no(act('yousuf', 'customer', cust.id, 'send'), 403); await ok(act('aisha', 'customer', cust.id, 'send')); await no(act('aisha', 'customer', cust.id, 'send'), 409)
  const [t] = await box('arjun'); await ok(decide('arjun', t!.id, 'reject', { reason: 'Too low' }))
  c = (await on('aisha', 'customer', cust.id))!; assert.equal(c.status, 'rejected'); assert.match(c.message, /Too low/)
  await ok(act('aisha', 'customer', cust.id, 'drop')); assert.equal(await on('aisha', 'customer', cust.id), null); await no(act('aisha', 'customer', cust.id, 'drop'), 409)
  assert.equal(Number((await open('aisha', 'customers', cust.id)).creditLimit), 80000)
  // a rejected change is simply replaced by the next save
  await ok(await put('aisha', 'customers', cust.id, { creditLimit: '2' }) as never); await ok(decide('arjun', (await box('arjun'))[0]!.id, 'reject', { reason: 'Not agreed' }))
  await ok(await put('aisha', 'customers', cust.id, { creditLimit: '3' }) as never); assert.equal((await one(`SELECT count(*)::int AS n FROM master_change WHERE record_id=$1 AND status='draft'`, [cust.id])).n, 1)
  await ok(decide('arjun', (await box('arjun'))[0]!.id)); assert.equal(Number((await open('aisha', 'customers', cust.id)).creditLimit), 3)
})

test('a phone or address alone never waits, unless the rule asks for it', async () => {
  const k = await count(), r = await ok(await put('aisha', 'customers', cust.id, { phone: '509998877', address: 'Street 4' }) as never)
  assert.deepEqual([r.waiting, r.phone], [undefined, '509998877']); assert.equal(await count(), k)
  await publish([rule('customer', 'arjun', { when: { join: 'any', items: [{ field: 'masterWhat', op: 'in', values: ['other'] }] } })])
  assert.ok((await ok(await put('aisha', 'customers', cust.id, { phone: '500000001' }) as never)).waiting)
  assert.equal((await newCustomer()).waiting, undefined)
  await ok(decide('arjun', (await box('arjun'))[0]!.id))
})

test('rules on amounts: a credit limit above a figure, a price moved by more than a share', async () => {
  await publish([rule('customer', 'arjun', { when: { join: 'all', items: [{ field: 'creditLimit', op: 'gt', value: 50000 }, { field: 'masterWhat', op: 'in', values: ['new', 'credit'] }] } }), rule('item', 'arjun', { when: { join: 'all', items: [{ field: 'priceChange', op: 'gt', value: 10 }] } })])
  assert.equal((await newCustomer('aisha', { creditLimit: '50000' })).waiting, undefined); assert.ok((await newCustomer('aisha', { creditLimit: '50001' })).waiting)
  const i = await newItem(); assert.equal(i.waiting, undefined)
  assert.equal((await ok(await put('yousuf', 'items', i.sku, { salePrice: '110' }) as never)).waiting, undefined)
  const w = await ok(await put('yousuf', 'items', i.sku, { salePrice: '122' }) as never); assert.ok(w.waiting); assert.equal(Number(w.salePrice), 110)
  // the maker who lost the right to change items: it is not lost, and says why
  await owner.query(`UPDATE app_user SET active=false WHERE id=$1`, [ids.yousuf])
  assert.match((await ok(decide('arjun', (await box('arjun')).find(t => t.docType === 'item')!.id))).next, /could not be put to use/)
  await owner.query(`UPDATE app_user SET active=true WHERE id=$1`, [ids.yousuf]); C.yousuf = await login(app, 'yousuf@marwacoast.example')
  const c = (await on('yousuf', 'item', i.sku))!; assert.deepEqual(c.actions, ['use', 'drop']); assert.match(c.message, /could not be put to use/)
  await ok(act('yousuf', 'item', i.sku, 'use')); assert.equal(Number((await open('yousuf', 'items', i.sku)).salePrice), 122)
})

test('supplier bank details: the approver sees them, others without finance do not; the terms from their own screen wait too', async () => {
  await publish([rule('supplier', 'arjun', { when: { join: 'any', items: [{ field: 'masterWhat', op: 'in', values: ['bank', 'credit'] }] } })])
  const s = await ok(req('POST', '/suppliers', 'pia', { name: 'Gulf Metal Works', creditDays: 30 })); assert.equal(s.waiting, undefined)
  const w = await ok(await put('pia', 'suppliers', s.id, { bankName: 'Emirates NBD', iban: 'AE070331234567890123456' }) as never); assert.ok(w.waiting)
  assert.equal((await one('SELECT iban FROM party WHERE id=$1', [s.id])).iban ?? '', '')
  const t = (await box('arjun')).at(-1); // the longest waiting comes first, so this one is last
  assert.ok((await ok(req('GET', `/approvals/tasks/supplier/${t!.docId}`, 'arjun'))).lines.some((l: R) => l.to === 'AE070331234567890123456'))
  assert.ok(!JSON.stringify(await on('pia', 'supplier', s.id)).includes('AE0703312345')); await ok(decide('arjun', t!.id))
  assert.equal((await one('SELECT iban FROM party WHERE id=$1', [s.id])).iban, 'AE070331234567890123456')
  const terms = (await ok(req('GET', '/payment-terms', 'arjun')) as unknown as R[])[0]?.id ?? (await ok(req('POST', '/payment-terms', 'arjun', { name: 'Net 45', lines: [{ pct: '100', days: 45 }] }))).id
  assert.ok((await ok(req('PUT', `/suppliers/${s.id}/payment-terms`, 'arjun', { termsId: terms }))).waiting); assert.equal((await open('pia', 'suppliers', s.id)).paymentTermsId, null)
  await no(decide('arjun', (await box('layla', 'all')).find(r => r.status === 'pending' && r.docType === 'supplier')!.id), 403)
})

test('a new item: a purchase order, a request and a stock entry wait for it; opening stock only after', async () => {
  await publish([rule('item', 'arjun'), rule('supplier', 'arjun')])
  const i = await newItem(); assert.equal(i.unapproved, true)
  await no(req('POST', '/items', 'yousuf', { name: 'With stock', uom: 'PCS', stdCost: '5', salePrice: '9', openingStock: { qty: '5', unitCost: '5' } }), 409, /without the opening stock/)
  assert.equal((await one(`SELECT count(*)::int AS n FROM item WHERE name='With stock'`)).n, 0)
  await no(req('POST', `/items/${i.sku}/opening-stock`, 'yousuf', { qty: '5', unitCost: '5', stores: [{ wh: 'WH-SHJ', qty: '5' }] }), 409, /not approved yet/)
  const sup = (await one(`SELECT id FROM party WHERE kind='supplier' AND active AND NOT unapproved ORDER BY code LIMIT 1`)).id
  const po = await ok(req('POST', '/purchase-orders', 'pia', { supplierId: sup, wh: 'WH-SHJ', lines: [{ sku: i.sku, qty: '2', unitPrice: '60' }] }))
  assert.match(po.approval.message, /Item .* is not approved yet/); await no(req('POST', `/purchase-orders/${po.id}/confirm`, 'pia', {}), 409, /not approved yet/)
  await ok(decide('arjun', (await box('arjun')).find(t => t.docType === 'item')!.id)); await ok(req('POST', `/purchase-orders/${po.id}/confirm`, 'pia', {}))
  await ok(req('POST', `/items/${i.sku}/opening-stock`, 'yousuf', { qty: '5', unitCost: '5', stores: [{ wh: 'WH-SHJ', qty: '5' }] }))
})

test('a product family is one approval, and its variants go with it; one added later waits on its own', async () => {
  const f = await ok(req('POST', '/item-templates', 'yousuf', { sku: 'TSHIRT', name: 'Work shirt', cost: '20', price: '40', attributes: [{ name: 'Size', values: [{ value: 'S' }, { value: 'M' }] }] }))
  assert.ok(f.waiting); assert.equal((await one(`SELECT count(*)::int AS n FROM item WHERE unapproved AND (sku='TSHIRT' OR variant_of='TSHIRT')`)).n, 3)
  const mine = (await box('arjun')).filter(t => t.docType === 'item'); assert.equal(mine.length, 1); assert.equal((await on('yousuf', 'item', f.made[0]))!.recordId, 'TSHIRT')
  await ok(decide('arjun', mine[0]!.id)); assert.equal((await one(`SELECT count(*)::int AS n FROM item WHERE unapproved AND variant_of='TSHIRT'`)).n, 0)
  await no(req('POST', '/item-templates/TSHIRT/reprice', 'yousuf', { price: '80' }), 409, /Make it on the item itself/); assert.equal(Number((await one(`SELECT sale_price FROM item WHERE sku='TSHIRT'`)).sale_price), 40)
  // 27 Dec: attributes and variants put on the approved family: the family and its old variants stay in use, only the new one waits
  const x = await ok(req('POST', '/item-templates/TSHIRT/extend', 'yousuf', { attributes: [{ name: 'Sleeve', values: ['Short', 'Long'] }], variants: [{ sku: 'TSHIRT-S-LONG', name: 'Work shirt S Long', values: { Size: 'S', Sleeve: 'Long' } }] }))
  assert.ok(x.waiting); assert.deepEqual((await one(`SELECT array_agg(sku) AS s FROM item WHERE unapproved AND (sku='TSHIRT' OR variant_of='TSHIRT')`)).s, ['TSHIRT-S-LONG'])
  await ok(decide('arjun', (await box('arjun')).find(t => t.docType === 'item')!.id)); assert.equal((await one(`SELECT unapproved AS u FROM item WHERE sku='TSHIRT-S-LONG'`)).u, false)
  // the value of an old variant is no change this rule asks about
  await ok(req('POST', '/item-templates/TSHIRT/extend', 'yousuf', { existing: [{ sku: f.made[0], values: { Sleeve: 'Short' } }] }))
})

test('the other ways to make or change one meet the rule too: linked supplier, lead, customer group', async () => {
  await publish([rule('customer', 'arjun'), rule('supplier', 'arjun')])
  const c = (await one(`SELECT id FROM party WHERE kind='customer' AND NOT unapproved AND counterpart_id IS NULL ORDER BY code LIMIT 1`)).id
  const l = await ok(req('POST', `/customers/${c}/link`, 'layla', {})); assert.ok(l.waiting); assert.equal(l.supplier.unapproved, true); assert.equal(l.customer.unapproved, false)
  const g = await req('POST', '/customer-groups', 'layla', { name: 'Hotels', discount: '5', customerIds: [c] }); assert.equal(g.statusCode, 409, g.body); assert.match(g.body, /Make it on the customer itself/)
  const lead = await req('POST', '/leads', 'layla', { name: 'Sami Haddad', company: 'Haddad Interiors', phone: '501234567', email: 'sami@haddad.example', city: 'Dubai', source: 'Website' }); assert.equal(lead.statusCode, 200, lead.body)
  const v = await ok(req('POST', `/leads/${lead.json().id}/convert`, 'layla', {})); assert.ok(v.waiting); assert.equal((await one('SELECT unapproved FROM party WHERE id=$1', [v.customerId])).unapproved, true)
})

test('at the counter: a new item or customer nobody has approved cannot be sold; others are sold as always', async () => {
  await publish([rule('customer', 'arjun'), rule('item', 'arjun')])
  const till = await ok(req('POST', '/pos/terminals', 'layla', { name: 'Counter one', wh: 'WH-DXB-MAIN' })), shift = await ok(req('POST', '/pos/shifts', 'aisha', { terminalId: till.id, float: '100' }))
  const sell = (code: string, customerId?: string) => req('POST', '/pos/sales', 'aisha', { shiftId: shift.id, lines: [{ sku: code, qty: 1, price: 50 }], cash: 100, card: 0, ...(customerId ? { customerId } : {}) })
  const it = await newItem('layla', { kind: 'nonstock' }), c = await newCustomer(), sold = async () => (await one('SELECT count(*)::int AS n FROM sales_invoice')).n as number, was = await sold()
  await no(sell(it.sku), 409, /not approved yet/); assert.equal(await sold(), was)
  const t = (await box('arjun')).find(r => r.docNo === it.sku)!; await ok(decide('arjun', t.id))
  await no(sell(it.sku, c.id), 409, /not approved yet/); await ok(sell(it.sku)); assert.equal(await sold(), was + 1)
})

test('many at once, the test panel and the waiting times know these', async () => {
  await publish([rule('customer', 'arjun', { bulk: true })])
  await newCustomer(); await newCustomer()
  const t = (await box('arjun')).filter(x => x.bulk); assert.equal(t.length, 2)
  assert.equal((await ok(req('POST', '/approvals/approve-many', 'arjun', { ids: t.map(x => x.id) }))).approved, 2)
  const s = await ok(req('POST', '/process/simulate', 'layla', { flow: 'masters', branchId: 'BR-DXB', masterWhat: 'new', creditLimit: 5000, makerId: ids.aisha }))
  assert.equal(s.gates.find((g: R) => g.step === 'customer').needsApproval, true); assert.equal(s.gates.find((g: R) => g.step === 'item').needsApproval, false)
  const w = await ok(req('GET', '/process/times?flow=masters', 'layla')); assert.ok(w.approvals.length >= 1)
})
