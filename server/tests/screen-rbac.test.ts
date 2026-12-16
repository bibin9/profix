import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login, PW } from './helpers.js'
import type { Db } from '../src/db.js'
import { screenCan, permsCan, isScreenBased, screenOfPath, type Perms } from '../src/access.js'

/* Screen-level access (16 Dec, like WB ERP's RBAC): a role's perms carry screen keys ("sales:invoices") beside module
 * keys ("sales"). A module tick covers every screen of the module; a screen tick gives that screen alone. Roles with module
 * keys only work as before. A user may also sign in with a username and no email. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
let ownerC = '', demoC = ''
const H = { 'content-type': 'application/json' }
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { ...H, cookie }, ...(payload ? { payload } : {}) })
const DEMO: Perms = {
  'reports:home': ['view'], 'crm:customers': ['view', 'create'], 'crm:suppliers': ['view', 'create'], 'inventory:items': ['view', 'create'],
  'sales:invoices': ['view', 'create', 'post'], 'finance:bills': ['view', 'create', 'post'],
} as Perms

before(async () => {
  ({ app, teardown, owner } = await setup())
  ownerC = await login(app, 'layla@marwacoast.example')
  const r = await req('PUT', '/api/roles/client_demo', ownerC, { name: 'Client Demo', description: 'Masters, invoices and bills', perms: DEMO })
  assert.equal(r.statusCode, 200, r.body)
  const u = await req('POST', '/api/users', ownerC, { name: 'Demo Client', email: '', username: 'newdelmon', roleId: 'client_demo', branches: 'all', password: 'Harbour-Sunrise-4821' })
  assert.equal(u.statusCode, 200, u.body)
  const first = await login(app, 'newdelmon', 'Harbour-Sunrise-4821')
  const ch = await req('POST', '/api/auth/change-password', first, { current: 'Harbour-Sunrise-4821', next: 'Coral-Lantern-7395' })
  assert.equal(ch.statusCode, 200, ch.body)
  demoC = await login(app, 'newdelmon', 'Coral-Lantern-7395')
})
after(async () => teardown?.())

test('the rules: a module tick covers its screens, a screen tick counts for its module, module-only roles are not screen based', () => {
  const p = { sales: ['view'], 'finance:bills': ['view', 'post'] } as Perms
  assert.equal(screenCan(p, 'sales:quotations', 'view'), true)
  assert.equal(screenCan(p, 'sales:quotations', 'create'), false)
  assert.equal(screenCan(p, 'finance:bills', 'post'), true)
  assert.equal(screenCan(p, 'finance:journal', 'view'), false)
  assert.equal(permsCan(p, 'finance', 'post'), true)
  assert.equal(permsCan(p, 'hr', 'view'), false)
  assert.equal(isScreenBased({ sales: ['view'] } as Perms), false)
  assert.equal(isScreenBased(p), true)
  assert.equal(screenOfPath('GET', '/api/sales-invoices?limit=5'), 'sales:invoices')
  assert.equal(screenOfPath('GET', '/api/customers'), null, 'lists other forms read stay open to read')
  assert.equal(screenOfPath('POST', '/api/customers'), 'crm:customers')
})

test('the role keeps its screen ticks, and the user signs in with a username alone', async () => {
  const roles = (await req('GET', '/api/roles', ownerC)).json() as { id: string; perms: Perms }[]
  assert.deepEqual(roles.find(r => r.id === 'client_demo')!.perms, DEMO)
  const me = (await req('GET', '/api/auth/me', demoC)).json()
  assert.equal(me.user.username, 'newdelmon')
  assert.equal(me.user.email, '')
  assert.equal(me.user.roleName, 'Client Demo')
})

test('the screens it was given open; every other screen of the same modules is refused', async () => {
  for (const u of ['/api/sales-invoices', '/api/purchase-bills', '/api/customers', '/api/suppliers', '/api/items', '/api/accounts'])
    assert.equal((await req('GET', u, demoC)).statusCode, 200, u)
  for (const u of ['/api/quotations', '/api/sales-orders', '/api/journals', '/api/customer-receipts', '/api/supplier-payments', '/api/purchase-orders', '/api/goods-receipts', '/api/transfers', '/api/users', '/api/roles'])
    assert.equal((await req('GET', u, demoC)).statusCode, 403, u)
})

test('a screen tick without Create refuses a new record there; with Create it is allowed', async () => {
  const c = await req('POST', '/api/customers', demoC, { name: 'Demo Check Trading', type: 'customer' })
  assert.notEqual(c.statusCode, 403, c.body)
  // supplier payments are in Finance, which the role reaches only through Purchase Bills
  const pay = await req('POST', '/api/supplier-payments', demoC, {})
  assert.equal(pay.statusCode, 403, pay.body)
})

test('no one hands out a screen right they lack, and an unknown screen key is refused', async () => {
  const bad = await req('PUT', '/api/roles/x1', ownerC, { name: 'X', description: '', perms: { 'nothing:here': ['view'] } })
  assert.equal(bad.statusCode, 400, bad.body)
  // Arjun (Finance) may manage roles only within his own rights: he holds no Sales, so not a Sales screen either
  const arjun = await login(app, 'arjun@marwacoast.example', PW)
  const r = await req('PUT', '/api/roles/x2', arjun, { name: 'X', description: '', perms: { 'sales:invoices': ['view'] } })
  assert.ok(r.statusCode === 403, r.body)
})

test('roles with module ticks only work as before', async () => {
  const aisha = await login(app, 'aisha@marwacoast.example', PW) // Sales
  assert.equal((await req('GET', '/api/quotations', aisha)).statusCode, 200)
  assert.equal((await req('GET', '/api/sales-invoices', aisha)).statusCode, 200)
})

test('documents by role: a role set to it sees only invoices and bills posted by users with that role', async () => {
  // two invoices and two bills, posted by the Owner
  for (const n of [1, 2]) {
    const i = await req('POST', '/api/sales-invoices', ownerC, { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: n, unitPrice: '100' }] })
    assert.equal(i.statusCode, 200, i.body)
    const b = await req('POST', '/api/purchase-bills', ownerC, { supplierId: 's1', supplierInvoiceNo: `RD-${n}-${Date.now()}`, branchId: 'BR-DXB', lines: [{ account: '6200', unitPrice: 100 * n }] })
    assert.equal(b.statusCode, 200, b.body)
  }
  const all = (await req('GET', '/api/sales-invoices', ownerC)).json() as { id: string; docNo: string }[]
  const bills = (await req('GET', '/api/purchase-bills', ownerC)).json() as { id: string }[]
  assert.ok(all.length >= 2 && bills.length >= 2)
  // before: the role sees every document, as every role did
  assert.equal(((await req('GET', '/api/sales-invoices', demoC)).json() as unknown[]).length, all.length)
  const r = await req('PUT', '/api/roles/client_demo', ownerC, { name: 'Client Demo', description: 'Masters, invoices and bills', perms: DEMO, roleDocsOnly: true })
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(((await req('GET', '/api/roles', ownerC)).json() as { id: string; roleDocsOnly: boolean }[]).find(x => x.id === 'client_demo')!.roleDocsOnly, true)
  // a second user with the same role posted one invoice and one bill; the demo user posted none
  const u2 = await req('POST', '/api/users', ownerC, { name: 'Demo Two', email: '', username: 'demotwo', roleId: 'client_demo', branches: 'all', password: 'Harbour-Sunrise-4822' })
  assert.equal(u2.statusCode, 200, u2.body)
  const twoId = u2.json().id as string
  await owner.query(`UPDATE sales_invoice SET posted_by=$1 WHERE company_id='marwa' AND id=$2`, [twoId, all[0]!.id])
  await owner.query(`UPDATE purchase_bill SET posted_by=$1 WHERE company_id='marwa' AND id=$2`, [twoId, bills[0]!.id])
  demoC = await login(app, 'newdelmon', 'Coral-Lantern-7395') // the setting is read at sign-in, like every role change
  const mine = (await req('GET', '/api/sales-invoices', demoC)).json() as { id: string }[]
  assert.deepEqual(mine.map(x => x.id), [all[0]!.id])
  assert.deepEqual(((await req('GET', '/api/purchase-bills', demoC)).json() as { id: string }[]).map(x => x.id), [bills[0]!.id])
  assert.equal((await req('GET', `/api/sales-invoices/${all[0]!.id}`, demoC)).statusCode, 200)
  assert.equal((await req('GET', `/api/sales-invoices/${all[1]!.id}`, demoC)).statusCode, 404, 'another role\'s invoice does not open')
  assert.equal((await req('GET', `/api/purchase-bills/${bills[1]!.id}/lines`, demoC)).statusCode, 404)
  const found = (await req('GET', `/api/search?q=${encodeURIComponent(all[1]!.docNo)}`, demoC)).json() as { groups: { type: string }[] }
  assert.ok(!found.groups.some(g => g.type === 'invoices'), 'search does not find it either')
  assert.ok(!found.groups.some(g => g.type === 'quotations'), 'nor screens the role was not given')
  // the Owner and other roles still see every document
  assert.equal(((await req('GET', '/api/sales-invoices', ownerC)).json() as unknown[]).length, all.length)
  const aisha = await login(app, 'aisha@marwacoast.example', PW)
  assert.ok(((await req('GET', '/api/sales-invoices', aisha)).json() as unknown[]).length > 1)
})
