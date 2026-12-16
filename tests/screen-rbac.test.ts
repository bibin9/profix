import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SCREEN_PATHS as CLIENT, roleHidesPage, roleOpensDrawer, pathRefused, permsCan } from '../src/lib/screens'
import { SCREEN_PATHS as SERVER } from '../server/src/access'
import type { Perms } from '../src/lib/types'

/* Screen-level access (16 Dec, like WB ERP): the browser keeps refused screens out of menus and panels by the same rules
 * the server enforces. */
const demo = { perms: { 'reports:home': ['view'], 'crm:customers': ['view', 'create'], 'sales:invoices': ['view', 'create', 'post'], 'finance:bills': ['view', 'create'] } as Perms }
const sales = { perms: { sales: ['view', 'create'], reports: ['view'] } as Perms }

test('the browser and the server map API paths to the same screens', () => {
  assert.deepEqual(CLIENT, SERVER)
})

test('a role with screen ticks sees only those screens, plus Home and Help', () => {
  assert.equal(roleHidesPage(demo, 'sales', 'invoices'), false)
  assert.equal(roleHidesPage(demo, 'sales', 'quotations'), true)
  assert.equal(roleHidesPage(demo, 'finance', 'journal'), true)
  assert.equal(roleHidesPage(demo, 'reports', 'home'), false)
  assert.equal(roleHidesPage(demo, 'reports', 'help'), false)
  assert.equal(roleHidesPage(demo, 'inventory', 'home'), true, 'a module dashboard opens only when ticked')
  assert.equal(roleOpensDrawer(demo, { kind: 'invoice-new' }), true)
  assert.equal(roleOpensDrawer(demo, { kind: 'quote-new' }), false)
  assert.equal(roleOpensDrawer(demo, { kind: 'party-new', type: 'suppliers' }), false)
  assert.equal(pathRefused(demo.perms, 'GET', '/quotations'), true)
  assert.equal(pathRefused(demo.perms, 'GET', '/customers'), false)
  assert.equal(permsCan(demo.perms, 'finance', 'view'), true)
  assert.equal(permsCan(demo.perms, 'hr', 'view'), false)
})

test('a role with module ticks only keeps every screen of its modules', () => {
  assert.equal(roleHidesPage(sales, 'sales', 'quotations'), false)
  assert.equal(roleOpensDrawer(sales, { kind: 'quote-new' }), true)
  assert.equal(pathRefused(sales.perms, 'GET', '/journals'), false, 'module roles are left to the server, as before')
})
