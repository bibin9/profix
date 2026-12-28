import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RECORD_PANELS, recordOf, panelHref, panelFromSearch, newWindowFeatures, PANEL_PARAM, isMissingTitle, isFromLink, markFromLink, NOT_AVAILABLE } from '../src/lib/panelLink'
import { WINDOW_AR } from '../src/lib/i18n-window'

const at = { href: 'https://profix-uat.up.railway.app/?org=acme#/sales/invoices', hash: '#/sales/invoices' }

test('a saved record gets its own address on the screen it was opened over, keeping the company', () => {
  const href = panelHref({ kind: 'invoice', id: 'inv_1', keep: true, typed: 'x' }, at)!
  const u = new URL(href)
  assert.equal(u.hash, '#/sales/invoices')
  assert.equal(u.searchParams.get('org'), 'acme')
  assert.deepEqual(JSON.parse(u.searchParams.get(PANEL_PARAM)!), { kind: 'invoice', id: 'inv_1' })
  assert.deepEqual(panelFromSearch(u.search), { kind: 'invoice', id: 'inv_1' })
})

test('every record panel round-trips through its address', () => {
  for (const [kind, keys] of Object.entries(RECORD_PANELS)) {
    const spec: Record<string, string> = { kind }
    for (const k of keys) spec[k] = k === 'type' ? 'suppliers' : `${k}-1`
    const u = new URL(panelHref(spec as { kind: string }, at)!)
    assert.deepEqual(panelFromSearch(u.search), spec, kind)
  }
})

test('forms, pickers and payment entry get no address, so no typing is lost', () => {
  for (const kind of ['invoice-new', 'po-new', 'item-new', 'item-edit', 'party-edit', 'party-new', 'receipt-new', 'supplier-pay', 'grn-multi', 'so-multi', 'doc-pick', 'rfq-ask', 'refund', 'group'])
    assert.equal(recordOf({ kind, id: 'x', sku: 'x', type: 'customers' }), null, kind)
})

test('a customer, supplier or item profile has its own address too', () => {
  for (const type of ['customers', 'suppliers', 'items']) {
    const u = new URL(panelHref({ kind: 'profile', of: { type, id: 'x1' }, keep: true }, at)!)
    assert.deepEqual(panelFromSearch(u.search), { kind: 'profile', of: { type, id: 'x1' } })
  }
  assert.equal(recordOf({ kind: 'profile', of: { type: 'users', id: 'x' } }), null)
  assert.equal(recordOf({ kind: 'profile', of: { type: 'items' } }), null)
  assert.equal(recordOf({ kind: 'profile' }), null)
})

test('a bad or tampered address opens nothing', () => {
  assert.equal(panelFromSearch(''), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=not-json`), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent('{"kind":"invoice"}')}`), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent('{"kind":"invoice","id":5}')}`), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent('{"kind":"constructor","id":"x"}')}`), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent('{"kind":"party","type":"users","id":"x"}')}`), null)
  assert.equal(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent(JSON.stringify({ kind: 'po', id: 'x'.repeat(300) }))}`), null)
  // extra fields are dropped: only the record's own name is passed on
  assert.deepEqual(panelFromSearch(`?${PANEL_PARAM}=${encodeURIComponent('{"kind":"po","id":"p1","preset":{"qty":9}}')}`), { kind: 'po', id: 'p1' })
})

test('a new window is the size of this one, a little offset, and never shares this window', () => {
  const f = newWindowFeatures({ outerWidth: 1440, outerHeight: 900, screenX: 10, screenY: 20 })
  assert.match(f, /^noopener,/)
  assert.match(f, /width=1440,height=900,left=50,top=60/)
  assert.match(newWindowFeatures({ outerWidth: 0, outerHeight: 0, screenX: 0, screenY: 0 }), /width=1280,height=860/)
})

test('the button is in every record panel header and in the preview panel, with Arabic', () => {
  const ui = readFileSync('src/components/ui.tsx', 'utf8')
  assert.match(ui, /\{top && !quick && !missing && <NewWindowLink place=\{!!\(edit \|\| del \|\| remove\)\} \/>\}/)
  assert.match(ui, /!\(SERVER && NOT_ON_SERVER\.includes\(spec\.kind\)\)/)
  assert.match(readFileSync('src/drawers/Drawers.tsx', 'utf8'), /<DrawerSpecOf\.Provider value=\{d\}>/)
  assert.match(readFileSync('src/components/RecordPreview.tsx', 'utf8'), /<OpenInNewWindow spec=\{rec\.open\} text \/>/)
  for (const k of [NOT_AVAILABLE.title, NOT_AVAILABLE.text, 'New window', 'Open in new window', 'Open this record in a new window. Ctrl+click opens a new tab.']) assert.ok(WINDOW_AR[k], k)
})

test('16 Dec: the button opens the record in a new browser tab, not a separate sized window, and says so', () => {
  const ui = readFileSync('src/components/ui.tsx', 'utf8')
  const link = ui.slice(ui.indexOf('export function OpenInNewWindow'), ui.indexOf('export const DrawerTxn'))
  // a plain link that opens in a new tab: no window.open with a window size, no click handler that turns it into a window
  assert.doesNotMatch(link, /window\.open\(/)
  assert.doesNotMatch(link, /newWindowFeatures/)
  assert.doesNotMatch(link, /onClick=/)
  assert.match(link, /target="_blank" rel="noopener"/)
  // labels name a tab; test ids and classes are kept so every screen and test that finds the button still does
  assert.match(link, /t\('Open in new tab'\)/)
  assert.match(link, /t\('New tab'\)/)
  assert.match(link, /t\('Open this record in a new tab\.'\)/)
  assert.match(link, /data-testid=\{text \? 'open-new-window' : 'drawer-new-window'\}/)
  assert.match(link, /'btn rp-new-window' : 'icon-btn drawer-new-window'/)
  for (const k of ['New tab', 'Open in new tab', 'Open this record in a new tab.']) assert.ok(WINDOW_AR[k], k)
})

test('a panel that found no record gets no button; opened from a link it says the record is not available', () => {
  for (const tt of ['Invoice not found', 'Not found', 'Purchase order not found']) assert.equal(isMissingTitle(tt), true, tt)
  for (const tt of ['INV-0001', 'Found items', undefined, 'Lost and found desk']) assert.equal(isMissingTitle(tt), false, String(tt))
  const a = { kind: 'invoice', id: '1' }, b = { kind: 'invoice', id: '1' }
  markFromLink(a)
  assert.equal(isFromLink(a), true); assert.equal(isFromLink(b), false); assert.equal(isFromLink(null), false)
})

test('phones leave the button out, so their panel header stays as it was', () => {
  assert.match(readFileSync('src/styles.css', 'utf8'), /@media \(max-width: 760px\) \{ \.drawer-new-window, \.rp-new-window \{ display: none !important; \} \}/)
})
