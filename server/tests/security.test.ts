import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { resetThrottles } from '../src/throttle.js'

/* Findings of the 8 Dec security review (VAPT first pass), kept as regression tests. Ids follow the review. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())
type Row = Record<string, any>
const get = (url: string, cookie: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers: { cookie, ...headers } })
const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: object, cookie = '', headers: Record<string, string> = {}) => app.inject({ method, url, payload, headers: { cookie, ...headers } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const status = async (r: Promise<{ statusCode: number }>) => (await r).statusCode
const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).match(/profix_session=[^;]+/)![0]

/** A user added by the Owner, signed in and past the starting password change. */
async function newUser(email: string, roleId: string, branches: 'all' | string[]) {
  const r = await ok(send('POST', '/api/users', { email, name: email.split('@')[0], roleId, branches, password: 'Temp-pass-2026' }, OWN))
  const s = await send('POST', '/api/auth/login', { email, password: 'Temp-pass-2026' })
  const c = cookieOf(s)
  await ok(send('POST', '/api/auth/change-password', { current: 'Temp-pass-2026', next: 'Own-pass-2026x' }, c))
  return { id: r.id as string, cookie: c }
}

test('B20 to B22: someone who can only manage users cannot make themselves Owner, hand out rights they lack, rewrite built-in roles, or touch an Owner', async () => {
  await ok(send('PUT', '/api/roles/useradmin', { name: 'User admin', description: 'Adds users only', perms: { settings: ['view', 'create'] } }, OWN))
  const ua = await newUser('ua@marwacoast.example', 'useradmin', 'all')
  const owner2 = await newUser('owner2@marwacoast.example', 'owner', 'all')
  // B20: not Owner, not by changing their own role, not by adding an Owner
  const self = await send('PATCH', `/api/users/${ua.id}`, { roleId: 'owner' }, ua.cookie)
  assert.equal(self.statusCode, 403, self.body)
  assert.equal(await status(send('PATCH', `/api/users/${ua.id}`, { roleId: 'finance' }, ua.cookie)), 403)
  assert.equal(await status(send('POST', '/api/users', { email: 'sock@marwacoast.example', name: 'Sock', roleId: 'owner', branches: 'all', password: 'Temp-pass-2026' }, ua.cookie)), 403)
  // nor a role with rights they do not have themselves
  const fin = await send('POST', '/api/users', { email: 'sock@marwacoast.example', name: 'Sock', roleId: 'finance', branches: 'all', password: 'Temp-pass-2026' }, ua.cookie)
  assert.equal(fin.statusCode, 403); assert.match(fin.json().message, /rights you do not have/)
  // B21: built-in roles and their own role stay as they are
  assert.equal(await status(send('PUT', '/api/roles/finance', { name: 'Finance', perms: { finance: ['view', 'create', 'post', 'export'], settings: ['view', 'create'] } }, ua.cookie)), 403)
  assert.equal(await status(send('PUT', '/api/roles/finance', { name: 'Finance', perms: {} }, ua.cookie)), 403)
  assert.equal(await status(send('PUT', '/api/roles/useradmin', { name: 'User admin', perms: { settings: ['view', 'create'], finance: ['view'] } }, ua.cookie)), 403)
  // B22: an Owner cannot be switched off or changed by them
  assert.equal(await status(send('PATCH', `/api/users/${owner2.id}`, { active: false }, ua.cookie)), 403)
  const layla = (await ok(get('/api/users', OWN)) as Row[]).find(u => u.email === 'layla@marwacoast.example')!.id
  assert.equal(await status(send('PATCH', `/api/users/${layla}`, { roleId: 'sales' }, ua.cookie)), 403)
  // what they may still do: add someone with no more rights than their own, and change that person
  const ok1 = await ok(send('POST', '/api/users', { email: 'helper@marwacoast.example', name: 'Helper', roleId: 'useradmin', branches: ['BR-DXB'], password: 'Temp-pass-2026' }, ua.cookie))
  await ok(send('PATCH', `/api/users/${ok1.id}`, { branches: ['BR-DXB', 'BR-SHJ'] }, ua.cookie))
  await ok(send('PATCH', `/api/users/${ok1.id}`, { active: false }, ua.cookie))
  // nothing changed for the Owner
  await ok(send('PUT', '/api/roles/useradmin', { name: 'User admin', description: 'Adds users, reads finance', perms: { settings: ['view', 'create'], finance: ['view'] } }, OWN))
  await ok(send('PATCH', `/api/users/${ua.id}`, { roleId: 'sales', branches: ['BR-DXB'] }, OWN))
  await ok(send('PATCH', `/api/users/${owner2.id}`, { active: false }, OWN))
  const users = await ok(get('/api/users', OWN)) as Row[]
  assert.equal(users.find(u => u.id === ua.id)!.roleId, 'sales')
})

test('B17: finance limited to Dubai cannot settle a Sharjah invoice or pay a Sharjah bill by allocating it', async () => {
  const fd = await newUser('findxb@marwacoast.example', 'finance', ['BR-DXB'])
  const shj = await ok(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const dxb = await ok(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, OWN))
  const r = await send('POST', '/api/customer-receipts', { customerId: 'c1', branchId: 'BR-DXB', bankAccount: '1110', amount: '5', allocations: [{ invoiceId: shj.id, amount: '5' }] }, fd.cookie)
  assert.equal(r.statusCode, 403, r.body)
  assert.equal((await ok(get(`/api/sales-invoices/${shj.id}`, OWN))).paid, '0.00')
  // their own branch still works
  await ok(send('POST', '/api/customer-receipts', { customerId: 'c1', branchId: 'BR-DXB', bankAccount: '1110', amount: '5', allocations: [{ invoiceId: dxb.id, amount: '5' }] }, fd.cookie))
  const bill = await ok(send('POST', '/api/purchase-bills', { supplierId: 's4', supplierInvoiceNo: 'SHJ-RENT-1', branchId: 'BR-SHJ', lines: [{ account: '6100', unitPrice: '100' }] }, FIN))
  const p = await send('POST', '/api/supplier-payments', { supplierId: 's4', branchId: 'BR-DXB', bankAccount: '1110', amount: '50', allocations: [{ billId: bill.id, amount: '50' }] }, fd.cookie)
  assert.equal(p.statusCode, 403, p.body)
})

test('B18, B19: sales sees stock quantities but no cost in the movement ledger or stock adjustments; finance still sees it', async () => {
  const s = await ok(get('/api/stock-moves?sku=LED-12', SAL))
  assert.ok(s.rows.length > 0)
  assert.ok(s.rows.every((r: Row) => r.unitCost === null && r.value === null))
  const f = await ok(get('/api/stock-moves?sku=LED-12', FIN))
  assert.ok(f.rows.some((r: Row) => Number(r.unitCost) > 0))
  const a = await ok(get('/api/adjustments', SAL)) as Row[]
  assert.ok(a.length > 0)
  assert.ok(a.every(x => (x.lines as Row[]).every(l => l.unitCost === null)))
  assert.ok((await ok(get('/api/adjustments', FIN)) as Row[]).some(x => (x.lines as Row[]).some(l => Number(l.unitCost) > 0)))
})

test('A5: a starting password must be changed before the session can be used; only who-am-I, change password and sign out answer', async () => {
  await ok(send('POST', '/api/users', { email: 'fresh@marwacoast.example', name: 'Fresh', roleId: 'sales', branches: ['BR-DXB'], password: 'Temp-pass-2026' }, OWN))
  const s = await send('POST', '/api/auth/login', { email: 'fresh@marwacoast.example', password: 'Temp-pass-2026' })
  assert.equal(s.json().mustChangePassword, true)
  const c = cookieOf(s)
  for (const url of ['/api/users', '/api/customers', '/api/sales-invoices', '/api/branches']) {
    const r = await get(url, c)
    assert.equal(r.statusCode, 403, url); assert.equal(r.json().error, 'must_change_password')
  }
  assert.equal(await status(send('POST', '/api/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }, c)), 403)
  const me = await ok(get('/api/auth/me', c))
  assert.equal(me.mustChangePassword, true)
  await ok(send('POST', '/api/auth/change-password', { current: 'Temp-pass-2026', next: 'Fresh-pass-2026x' }, c))
  assert.equal((await ok(get('/api/auth/me', c))).mustChangePassword, false)
  await ok(get('/api/customers', c))
})

test('F4: the content security policy is enforced, not report-only', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/health' })
  assert.match(String(r.headers['content-security-policy']), /default-src 'self'/)
  assert.equal(r.headers['content-security-policy-report-only'], undefined)
})

test('E5 kept: an attachment keeps its own sandboxed policy under the enforced one', async () => {
  const up = await ok(send('POST', '/api/attachments', { docType: 'item', docId: 'LED-12', fileName: 'notes.txt', content: Buffer.from('<script>alert(1)</script>').toString('base64') }, OWN))
  const r = await get(`/api/attachments/${up.id}/file`, OWN)
  assert.equal(r.statusCode, 200)
  assert.match(String(r.headers['content-security-policy']), /default-src 'none'.*sandbox/)
})

test('A14: a forged X-Forwarded-For is not believed: the audit trail keeps the real address', async () => {
  resetThrottles()
  await send('POST', '/api/auth/login', { email: 'aisha@marwacoast.example', password: 'wrong-one' }, '', { 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '7.7.7.7' })
  const log = await ok(get('/api/audit?entity=user', OWN))
  const row = (Array.isArray(log) ? log : log.rows).find((e: Row) => e.action === 'login_failed')
  assert.ok(row); assert.notEqual(row.ip, '6.6.6.6'); assert.notEqual(row.ip, '7.7.7.7')
})

test('G1: one session sending hundreds of requests at once is held back with 429, then carries on', async () => {
  resetThrottles()
  const c = await login(app, 'arjun@marwacoast.example')
  const codes = await Promise.all(Array.from({ length: 300 }, () => get('/api/health', c).then(() => get('/api/branches', c)).then(r => r.statusCode)))
  const n429 = codes.filter(x => x === 429).length
  // at most 64 are let through at once; the rest are told to wait
  assert.ok(n429 > 0, 'some were held back'); assert.ok(codes.filter(x => x === 200).length >= 64, 'the first 64 went through')
  // another session is not affected
  assert.equal(await status(get('/api/branches', OWN)), 200)
  await new Promise(r => setTimeout(r, 1200))
  assert.equal(await status(get('/api/branches', c)), 200)
  resetThrottles()
})

test('A1, A4: wrong passwords slow the address down and then refuse it, but never lock the account', async () => {
  resetThrottles()
  // the account is not locked: after six wrong passwords the right one works
  for (let i = 0; i < 6; i++) assert.equal(await status(send('POST', '/api/auth/login', { email: 'aisha@marwacoast.example', password: `wrong-${i}` })), 401)
  const t0 = performance.now()
  assert.equal(await status(send('POST', '/api/auth/login', { email: 'aisha@marwacoast.example', password: 'Profix-test-2026' })), 200)
  assert.ok(performance.now() - t0 > 200, 'an account that kept failing waits a little first')
  resetThrottles()
  // spraying from one address: a parallel burst is cut off with 429 and a wait
  const codes = await Promise.all(Array.from({ length: 60 }, (_, i) => send('POST', '/api/auth/login', { email: `spray${i}@marwacoast.example`, password: 'Summer2026!' })))
  const st = codes.map(r => r.statusCode)
  assert.ok(st.filter(x => x === 429).length >= 25, JSON.stringify(st))
  const refused = codes.find(r => r.statusCode === 429)!
  assert.ok(Number(refused.headers['retry-after']) > 0)
  // while refused, even the right password waits (the address, not the account, is held)
  assert.equal(await status(send('POST', '/api/auth/login', { email: 'aisha@marwacoast.example', password: 'Profix-test-2026' })), 429)
  resetThrottles()
  assert.equal(await status(send('POST', '/api/auth/login', { email: 'aisha@marwacoast.example', password: 'Profix-test-2026' })), 200)
})
