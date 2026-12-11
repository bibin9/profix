import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeUserPatch, serverUserPatch, toggleBranch } from '../src/lib/userEdit'
import type { AppUser } from '../src/lib/types'

const aisha: AppUser = { id: 'u2', name: 'Aisha Karim', email: 'aisha@x.ae', roleId: 'sales', branches: ['BR-DXB'], active: true }

test('the edit popup holds only real changes: a field put back is no change', () => {
  let p = mergeUserPatch(aisha, {}, { roleId: 'finance' })
  assert.deepEqual(p, { roleId: 'finance' })
  p = mergeUserPatch(aisha, p, { active: false })
  assert.deepEqual(p, { roleId: 'finance', active: false })
  p = mergeUserPatch(aisha, p, { roleId: 'sales' })
  assert.deepEqual(p, { active: false })
  p = mergeUserPatch(aisha, p, { branches: ['BR-DXB'] })
  assert.deepEqual(p, { active: false })
})

test('the server gets role, active and branches only', () => {
  assert.deepEqual(serverUserPatch({ name: 'X', email: 'y@z', roleId: 'hr', active: false, branches: 'all' }), { roleId: 'hr', active: false, branches: 'all' })
  assert.deepEqual(serverUserPatch({ name: 'X' }), {})
  assert.deepEqual(serverUserPatch({ active: true }), { active: true })
})

test('branch ticks keep at least one branch', () => {
  assert.deepEqual(toggleBranch(['A'], 'B', true), ['A', 'B'])
  assert.deepEqual(toggleBranch(['A', 'B'], 'A', false), ['B'])
  assert.deepEqual(toggleBranch(['A'], 'A', false), ['A'])
  assert.deepEqual(toggleBranch(['A'], 'A', true), ['A'])
  assert.equal(toggleBranch('all', 'A', false), 'all')
})
