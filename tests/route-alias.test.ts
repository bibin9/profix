import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROUTE_ALIASES, routeAlias } from '../src/lib/routeAlias'
import { MODULES } from '../src/lib/store'

const screens = new Set(MODULES.flatMap(m => m.pages.map(p => `${m.id}/${p.id}`)))

test('the addresses that showed Page not found open the existing screens', () => {
  assert.deepEqual(routeAlias('sales', 'customers'), { module: 'crm', page: 'customers' })
  assert.deepEqual(routeAlias('procurement', 'bills'), { module: 'finance', page: 'bills' })
  assert.deepEqual(routeAlias('finance', 'bank-cash'), { module: 'finance', page: 'bank' })
})

test('every alias leads to a real screen, and no alias hides a screen of its own', () => {
  for (const [from, to] of Object.entries(ROUTE_ALIASES)) {
    assert.ok(screens.has(`${to.module}/${to.page}`), `${from} → ${to.module}/${to.page}`)
    assert.ok(!screens.has(from), `${from} is a screen's own address`)
  }
})

test('screens at their own address are left alone', () => {
  assert.equal(routeAlias('crm', 'customers'), undefined)
  assert.equal(routeAlias('finance', 'bank'), undefined)
  assert.equal(routeAlias('finance', 'bills'), undefined)
  assert.equal(routeAlias('sales'), undefined)
})
