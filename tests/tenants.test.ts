import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { bookMakers } from '../src/lib/store'
import {
  accessBlock, checkSlug, createTenant, DEFAULT_TENANT_ID, deleteTenant, ensureBooks, keyFor, listTenants, pack, readTenantData, setCurrentTenant, tenantKeys,
  tk, unpack, updateTenant, setStorageForTests, writeTenantData, type NewTenant,
} from '../src/lib/tenants'

const mem = new Map<string, string>()
const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) }, removeItem: (k: string) => { mem.delete(k) }, key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size } }
setStorageForTests(store)
beforeEach(() => { mem.clear(); setCurrentTenant(DEFAULT_TENANT_ID) })
const base: NewTenant = { name: 'Blue Dune Trading', slug: 'blue-dune', plan: 'business', trial: true, industries: ['trading'], country: 'ae', owner: { name: 'Sara Ali', email: 'sara@bluedune.example' }, start: 'sample' }

test('the original company keeps its old keys; others are prefixed', () => {
  assert.equal(keyFor(DEFAULT_TENANT_ID, 'qanat.data'), 'qanat.data')
  assert.equal(keyFor('gulfbuild', 'qanat.data'), 't.gulfbuild.qanat.data')
  setCurrentTenant('gulfbuild'); assert.equal(tk('qanat.prefs'), 't.gulfbuild.qanat.prefs')
})

test('books pack and unpack, and plain JSON from older versions still reads', () => {
  const v = { a: 1, s: 'مرحبا', list: Array.from({ length: 500 }, (_, i) => ({ i })) }
  const p = pack(v); assert.ok(p.startsWith('z:')); assert.ok(p.length < JSON.stringify(v).length)
  assert.deepEqual(unpack(p), v); assert.deepEqual(unpack(JSON.stringify(v)), v)
})

test('starter registry has four companies, one suspended', () => {
  const l = listTenants(); assert.equal(l.length, 4); assert.equal(l[0].id, DEFAULT_TENANT_ID)
  assert.ok(accessBlock(l.find(t => t.status === 'suspended')))
  assert.equal(accessBlock(l[0]), null)
})

test('workspace address is checked', () => {
  assert.ok(checkSlug('ab')); assert.ok(checkSlug('Bad Slug')); assert.ok(checkSlug('admin')); assert.ok(checkSlug('-x-y'))
  assert.equal(checkSlug('blue-dune'), null)
  assert.match(checkSlug('marwa-coast')!, /already/)
})

test('sign-up makes a separate set of books with the new owner and plan', () => {
  const t = createTenant(base, bookMakers())
  assert.equal(t.status, 'trial'); assert.ok(t.trialEnds)
  const d = readTenantData(t.id)!
  assert.equal(d.company.name, 'Blue Dune Trading'); assert.equal(d.company.edition, 'business')
  assert.equal(d.users.find(u => u.roleId === 'owner')!.email, 'sara@bluedune.example')
  assert.ok(d.items.length > 0 && d.invoices.length > 0)
  assert.throws(() => createTenant(base, bookMakers()), /already uses/)
  assert.throws(() => createTenant({ ...base, slug: 'other-one', owner: { name: 'X', email: 'nope' } }, bookMakers()), /email/)
})

test('empty books: chart of accounts and owner only, nothing else', () => {
  const t = createTenant({ ...base, slug: 'empty-co', start: 'blank', country: 'sa' }, bookMakers())
  const d = readTenantData(t.id)!
  assert.equal(d.items.length, 0); assert.equal(d.customers.length, 0); assert.equal(d.suppliers.length, 0); assert.equal(d.invoices.length, 0)
  assert.equal(d.users.length, 1); assert.equal(d.branches.length, 1); assert.ok(d.accounts.length > 10)
  assert.equal(d.company.currency, 'SAR')
})

test('companies never share records: changing one leaves the other untouched', () => {
  const a = createTenant(base, bookMakers()), b = createTenant({ ...base, name: 'Red Sand', slug: 'red-sand' }, bookMakers())
  const da = readTenantData(a.id)!; da.customers = []; da.company.vatRate = 0; writeTenantData(a.id, da)
  const db = readTenantData(b.id)!
  assert.ok(db.customers.length > 0); assert.equal(db.company.vatRate, 0.05); assert.equal(db.company.name, 'Red Sand')
  assert.ok(tenantKeys(a.id).every(k => k.startsWith(`t.${a.id}.`)))
  assert.ok(!tenantKeys(a.id).some(k => tenantKeys(b.id).includes(k)))
})

test('starter companies get their books on first open; delete removes them', () => {
  assert.equal(readTenantData('gulfbuild'), null)
  ensureBooks('gulfbuild', bookMakers())
  const d = readTenantData('gulfbuild')!
  assert.equal(d.company.name, 'Gulf Build Contracting'); assert.equal(d.company.edition, 'enterprise')
  deleteTenant('gulfbuild')
  assert.equal(readTenantData('gulfbuild'), null); assert.ok(!listTenants().some(t => t.id === 'gulfbuild'))
  assert.throws(() => deleteTenant(DEFAULT_TENANT_ID))
})

test('trial that has ended blocks sign-in', () => {
  updateTenant('alnoor', { trialEnds: '2000-01-01' })
  assert.match(accessBlock(listTenants().find(t => t.id === 'alnoor'))!, /trial has ended/)
})
