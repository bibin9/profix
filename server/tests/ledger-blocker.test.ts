// UAT retest 11 Dec: on a posted invoice, "Used by Ledger entry JV-2026-00020" was a link that opened "Journal not found".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../src/app.js' // first: it starts the whole app, whose parts need each other
import { ledgerBlocker } from '../src/routes/records.js'

test('a document\'s own posting is named, with no link to a journal screen that does not have it', () => {
  const b = ledgerBlocker('sales_invoice', { id: 'j-1', doc_no: 'JV-2026-00020', source_type: 'sales_invoice', source_id: 'inv-1' })
  assert.deepEqual(b, { label: 'Ledger entry', no: 'JV-2026-00020' })
})

test('a manual journal opens by its source id, the id the journal screen knows it by', () => {
  const b = ledgerBlocker('contra', { id: 'j-2', doc_no: 'JV-2026-00021', source_type: 'manual', source_id: 'mj-9' })
  assert.deepEqual(b, { label: 'Ledger entry', no: 'JV-2026-00021', id: 'mj-9', kind: 'journal' })
})

test('a manual journal\'s own delete check names itself without a link back to the same screen', () => {
  const b = ledgerBlocker('journal', { id: 'j-3', doc_no: 'JV-2026-00022', source_type: 'manual', source_id: 'mj-3' })
  assert.deepEqual(b, { label: 'Posted to the ledger', no: 'JV-2026-00022' })
})
