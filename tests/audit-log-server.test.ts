/* Report step 1 (20 Dec): on the server the Audit Log reads the server's own trail (GET /api/audit/log) instead of the
   offline demo's list, which the server never fills. The server side is tested in server/tests/audit-log-screen.test.ts;
   the browser flow, every role, phone sizes and Arabic in e2e-server/…audit-log.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t } from '../src/lib/i18n'
import { actionLabel, auditDetail, auditTarget, entityLabel } from '../src/lib/auditLog'

test('the Audit Log page uses the server trail in server mode and keeps the offline list', () => {
  const src = readFileSync('src/pages/Approvals.tsx', 'utf8')
  assert.match(src, /SERVER \? <ServerAuditLog \/> : <LocalAuditLog \/>/)
  assert.match(src, /function LocalAuditLog\(\)/, 'the offline list is kept as it was')
  assert.match(readFileSync('src/pages/AuditLogServer.tsx', 'utf8'), /\/audit\/log\?/)
})

test('actions and record types read as words', () => {
  assert.equal(actionLabel('post'), 'Posted'); assert.equal(actionLabel('logout'), 'Signed out'); assert.equal(actionLabel('release_hold'), 'Release hold')
  assert.equal(entityLabel('sales_invoice'), 'Sales invoice'); assert.equal(entityLabel('bank_rule'), 'Bank rule')
})

test('an entry opens its own document panel; others open nothing', () => {
  assert.deepEqual(auditTarget({ doc: 'sales_invoice', entity: 'sales_invoice', entityId: 'x1' }), { kind: 'invoice', id: 'x1' })
  assert.deepEqual(auditTarget({ doc: 'customer_receipt', entity: 'customer_receipt', entityId: 'r1' }), { kind: 'payment', id: 'r1' })
  assert.deepEqual(auditTarget({ doc: 'goods_receipt', entity: 'goods_receipt', entityId: 'g1' }), { kind: 'grn', id: 'g1' })
  assert.deepEqual(auditTarget({ doc: null, entity: 'item', entityId: 'LED-06' }), { kind: 'item', sku: 'LED-06' })
  assert.equal(auditTarget({ doc: null, entity: 'user', entityId: 'u1' }), null)
})

test('detail names the changed fields, or the main figures of a new record', () => {
  assert.equal(auditDetail({ action: 'update', before: { salePrice: '24', name: 'A', version: 1 }, after: { salePrice: '25', name: 'A', version: 2 } }), 'Changed: sale price')
  assert.equal(auditDetail({ action: 'post', before: null, after: { docNo: 'INV-1', total: '105.00' } }), 'Total 105.00')
  assert.equal(auditDetail({ action: 'login', before: null, after: null }), '')
  assert.equal(auditDetail({ action: 'deliver', before: null, after: ['x'] }), '')
})

test('the Audit Log reads in Arabic', () => {
  setLang('ar')
  try {
    for (const s of ['Record type', 'Signed out', 'Sales invoice', 'Changed: {fields}', 'Document number or name', 'No entries match these filters'])
      assert.notEqual(t(s), s, s)
  } finally { setLang('en') }
})
