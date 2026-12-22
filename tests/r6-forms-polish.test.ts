/* Round 6 (forms polish): save messages that never cover a form's buttons, Cancel on the edit customer form, the sales
   order's Create invoice only when it is the next step, a short "Can't delete" note with the full list one click away, the
   Delivery Note count, a compact thin sales trend, sentence-case status chips, the partly received transfer and the
   Stock group filter without a blank option. Each check also keeps what was there before. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { soInvoiceInFooter, deliveryNoteCount, deleteNoteListed, DELETE_NOTE_NAMES } from '../src/lib/docFacts'
import { statusCase, stockGroupOptions } from '../src/lib/itemChecks'
import { transferChain } from '../src/lib/chain'
import { setLang, t, tf } from '../src/lib/i18n'

const line = (kind: string, toDeliver: number, toInvoice: number) => ({ kind, toDeliver, toInvoice })

test('4: Create invoice shows in the sales order footer only when invoicing is the next step', () => {
  // goods ordered, nothing delivered, a service line on the order: the server offers invoice (for the service), the footer does not
  assert.equal(soInvoiceInFooter({ actions: ['deliver', 'invoice'], lines: [line('stock', 5, 0), line('service', 0, 1)] }), false)
  // something delivered and not invoiced: Create invoice is the next step
  assert.equal(soInvoiceInFooter({ actions: ['deliver', 'invoice'], lines: [line('stock', 3, 2), line('service', 0, 1)] }), true)
  // a service-only order keeps invoicing from the footer
  assert.equal(soInvoiceInFooter({ actions: ['invoice'], lines: [line('service', 0, 2)] }), true)
  // every good delivered and invoiced, only the service left: invoicing the service is the next step
  assert.equal(soInvoiceInFooter({ actions: ['invoice'], lines: [line('stock', 0, 0), line('service', 0, 1)] }), true)
  // the server does not offer invoice: never shown
  assert.equal(soInvoiceInFooter({ actions: ['deliver'], lines: [line('stock', 5, 0)] }), false)
  const docs = readFileSync('src/drawers/Docs.tsx', 'utf8')
  assert.match(docs, /canInvoice && invInFoot && !partOn/)
  // the Delivered cell may say "Not applicable": it wraps so the line table stays inside its card
  assert.match(docs, /className="num so-delivered"/)
  assert.match(readFileSync('src/styles.css', 'utf8'), /\.doc-lines \.dt td\.so-delivered \{ white-space: normal; \}/)
})

test('7: the Delivery Note card counts each delivery note once', () => {
  const d = {
    salesOrders: [{ serverDeliveries: [{ event: { id: 'dn1' } }, { event: { id: 'dn2' } }] }, {}, { serverDeliveries: [{ event: { id: 'dn3' } }] }],
    invoices: [{ issueDocs: ['dn1', 'DN-0001'] }, { issueDocs: ['dn4', 'DN-0004', 'dn3', 'DN-0003'] }, {}],
  }
  assert.equal(deliveryNoteCount(d), 4)
  assert.equal(deliveryNoteCount({ salesOrders: [], invoices: [] }), 0)
  assert.match(readFileSync('src/lib/transactions.ts', 'utf8'), /id: 'delivery-note'[^\n]*count: deliveryNoteCount/)
})

test('6: a record with many linked records gives the reason and the count; Show list keeps every record one click away', () => {
  assert.equal(DELETE_NOTE_NAMES, 2)
  assert.equal(deleteNoteListed(1), false)
  assert.equal(deleteNoteListed(2), false)
  assert.equal(deleteNoteListed(3), true)
  assert.equal(deleteNoteListed(35), true)
  const src = readFileSync('src/components/DeleteRecord.tsx', 'utf8')
  assert.match(src, /It has \{n\} linked records\./)
  assert.match(src, /data-testid="rec-delete-list"/)
  // the full list (no cut at 8) in the Show list window, and the old short note for one or two records is kept
  assert.match(src, /all \? x\.blockers : x\.blockers\.slice\(0, 8\)/)
  assert.match(src, /and \{n\} more/)
})

test('9a: status chips read in sentence case; stored values and Arabic are unchanged', () => {
  assert.equal(statusCase('In Transit'), 'In transit')
  assert.equal(statusCase('Partially Received'), 'Partially received')
  assert.equal(statusCase('Stock Count'), 'Stock count')
  assert.equal(statusCase('Material Issue'), 'Material issue')
  // already sentence case, one word, or with a code or short form in it: left as it is
  assert.equal(statusCase('Partly delivered'), 'Partly delivered')
  assert.equal(statusCase('Draft'), 'Draft')
  assert.equal(statusCase('VAT Paid'), 'VAT Paid')
  assert.equal(statusCase('On credit hold'), 'On credit hold')
  assert.match(readFileSync('src/components/ui.tsx', 'utf8'), /shown === status \? statusCase\(status\) : shown/)
})

test('9b: a partly received transfer shows receiving in progress, not done and not the current step', () => {
  const qty = (n: number) => String(n)
  const part = transferChain({ dispatched: { date: '1 Dec' }, units: 10, received: 4, qty })
  assert.deepEqual(part.map(s => s.state), ['done', 'current', 'todo'])
  assert.equal(part[2].sub, 'In progress · 4 of 10 units')
  assert.equal(part[1].sub, '6 units on the way')
  const all = transferChain({ dispatched: { date: '1 Dec' }, units: 10, received: 10, receivedOn: '3 Dec', qty })
  assert.deepEqual(all.map(s => s.state), ['done', 'done', 'done'])
  assert.match(readFileSync('src/drawers/Chain.tsx', 'utf8'), /'\{done\} of \{all\} units'/)
})

test('9c: the Stock group filter lists real groups only, with no blank option', () => {
  const items = [{ category: 'A', group: 'Pumps' }, { category: 'A', group: '' }, { category: 'B', group: 'Valves' }, { category: 'A' }, { category: 'A', group: '  ' }, { category: 'A', group: 'Pumps' }, { category: 'B', group: 'Big pipes' }]
  assert.deepEqual(stockGroupOptions(items), ['Pumps', 'Valves', 'Big pipes'])
  assert.deepEqual(stockGroupOptions(items, 'A'), ['Pumps'])
  assert.match(readFileSync('src/reports/ReportView.tsx', 'utf8'), /stockGroupOptions\(idx\.data\.items, f\.category\)/)
})

test('1, 2: on a full-screen form the save messages sit above its footer, never over Save or Cancel', () => {
  const ui = readFileSync('src/components/ui.tsx', 'utf8')
  assert.match(ui, /setProperty\('--drawer-foot-h'/)
  const css = readFileSync('src/styles.css', 'utf8')
  assert.match(css, /body:has\(\.drawer-full \.drawer-foot\) \.toasts \{ bottom: calc\(var\(--drawer-foot-h, 64px\) \+ 12px\); \}/)
  // 22 Dec: documents at the full window width too, whose footer holds a draft's Submit
  assert.match(css, /body:has\(\.drawer-txn \.drawer-foot\) \.toasts \{ bottom: calc\(var\(--drawer-foot-h, 64px\) \+ 12px\); \}/)
  assert.match(ui, /useFootHeight\(footRef, !!top && \(!!full \|\| !!txn\)/)
  // the bottom-left place for messages over a form (UX-017) is kept
  assert.match(css, /body:has\(\.drawer-wrap\) \.toasts \{ top: auto; bottom: 20px; left: 20px;/)
  // the transfer's over-stock reason sits on its own line, so the footer buttons stay on one row
  assert.match(readFileSync('src/drawers/Docs.tsx', 'utf8'), /className="small neg save-missing foot-reason"/)
})

test('3: the customer and supplier forms have Cancel when editing as well as when new; "+ New" popups still have none', () => {
  const src = readFileSync('src/drawers/Masters.tsx', 'utf8')
  const party = src.split('\n').filter(l => l.includes("title={existing ? `Edit ${existing.name}` : `New ${label}`}"))
  assert.equal(party.length, 3)
  for (const l of party) assert.match(l, /cancel=\{!pick\} /)
})

test('8: the sales trend with too few months to draw is a compact card', () => {
  const home = readFileSync('src/reports/home/HomeDash.tsx', 'utf8')
  assert.match(home, /const thin = any && !table && tooThinForTrend\(data, \['net'\]\)/)
  assert.match(home, /<Frame compact=\{thin\}/)
  const css = readFileSync('src/reports/home/home.css', 'utf8')
  assert.match(css, /\.hd-grid > \.hw\.hw-compact \{ align-self: start; \}/)
  // the round 4 rule for cards with one or two bars is kept
  assert.match(css, /\.hd-grid > \.hw\.hw-few \{ align-self: stretch; \}/)
})

test('Arabic: the new words have their translation', () => {
  setLang('ar')
  try {
    for (const k of ['It has {n} linked records.', 'Show list', 'Linked records ({n}):', "{name} can't be deleted", '{done} of {all} units', 'In progress']) assert.notEqual(t(k), k, k)
    assert.ok(tf('It has {n} linked records.', { n: 34 }).includes('34'))
  } finally { setLang('en') }
})
