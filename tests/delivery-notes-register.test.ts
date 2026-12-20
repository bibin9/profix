/* Report step 2 (20 Dec): Sales › Delivery Notes on the server, its side panel, and the Quick Action "Delivery Note"
   opening it (it opened Sales Orders, so on that page nothing seemed to happen). The server side is tested in
   server/tests/delivery-notes-register.test.ts; the browser flow in e2e-server/…delivery-notes.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MODULES } from '../src/lib/store'
import { screenKey, DRAWER_SCREEN } from '../src/lib/screens'
import { setLang, t } from '../src/lib/i18n'

test('the page sits under Sales after Sales Orders and shares its screen tick', () => {
  const pages = MODULES.find(m => m.id === 'sales')!.pages.map(p => p.id)
  assert.equal(pages.indexOf('delivery-notes'), pages.indexOf('orders') + 1)
  assert.equal(screenKey('sales', 'delivery-notes'), 'sales:orders')
  assert.equal(screenKey('sales', 'orders'), 'sales:orders')
  assert.equal(DRAWER_SCREEN['dn'], 'sales:orders')
})

test('the Delivery Note transaction (Quick Actions, All Transactions) opens the list; New still opens the same form', () => {
  const src = readFileSync('src/lib/transactions.ts', 'utf8')
  assert.match(src, /id: 'delivery-note', label: 'Delivery Note', group: 'sales', module: 'sales', page: 'delivery-notes',/)
  assert.match(src, /create: \{ spec: \{ kind: 'dn-new' \}, perm: \['sales', 'post'\], label: 'New delivery note' \}/)
  assert.match(readFileSync('src/drawers/Drawers.tsx', 'utf8'), /case 'dn': return <DNView/)
  assert.match(readFileSync('src/lib/store.tsx', 'utf8'), /p\.id === 'delivery-notes' && !SERVER/, 'the offline demo has no server delivery notes, so it hides the page')
})

test('the list and panel read in Arabic', () => {
  setLang('ar')
  try { for (const s of ['Delivery Notes', 'Left to deliver', 'Delivered so far', 'On this note', 'To invoice', 'Not invoiced yet']) assert.notEqual(t(s), s, s) }
  finally { setLang('en') }
})
