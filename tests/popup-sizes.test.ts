// Client, 28 Dec ("have you checked all the entry and popup screens are on wide screen?"): every document, record and entry form
// opens at the full window width; since 29 Dec a popup does too. A new screen or popup that skips this fails here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const files = (readdirSync('src', { recursive: true }) as string[]).filter(f => f.endsWith('.tsx')).map(f => ({ f, s: readFileSync(`src/${f}`, 'utf8') }))

test('every screen opened by Drawers is full width, except the three that are popups', () => {
  const s = readFileSync('src/drawers/Drawers.tsx', 'utf8')
  const kinds = new Set([...s.matchAll(/case '([\w-]+)':/g)].map(m => m[1]!))
  const from = s.indexOf('const TXN'), list = s.slice(from, s.indexOf('])', from))
  const full = new Set([...list.matchAll(/'([\w-]+)'/g)].map(m => m[1]!))
  assert.ok(kinds.size > 80)
  // ledger accounts of an item, an advance on an order, more suppliers on a quote request: popups over the record they belong to
  assert.deepEqual([...kinds].filter(k => !full.has(k)).sort(), ['item-ledgers', 'order-advance', 'rfq-suppliers'])
})

const look = readFileSync('src/edit-delete.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
/** Every <Modal …>…</Modal> of the app, with the file it is in. */
const modals = files.flatMap(({ f, s }) => [...s.matchAll(/<Modal\b/g)].map(m => ({ f, body: s.slice(m.index, s.indexOf('</Modal>', m.index)) })))

// 29 Dec (client: "popups should all be full screen, nothing half")
test('a popup and a "+ New" popup take the whole window', () => {
  assert.match(look, /\.modal\.modal-full \{ position: absolute; inset: 0; margin: 0;[^}]*max-width: none; height: auto; max-height: none;/)
  assert.match(css, /\.drawer\.drawer-quick \{[^}]*width: 100%; height: 100%; max-height: none;/)
  assert.match(readFileSync('src/components/ui.tsx', 'utf8'), /full = !ask && !side/)
})

test('only a plain question stays small: nothing to fill in, no table', () => {
  const asks = modals.filter(m => /^<Modal ask\b/.test(m.body))
  assert.ok(modals.length > 120 && asks.length > 20)
  assert.deepEqual(asks.filter(m => /<(Field|input|select|textarea|table|DataTable|\w+(Select|Input|Table))\b/.test(m.body)).map(m => `${m.f}: ${m.body.slice(0, 80)}`), [])
})

test('the list behind a figure of a report says Back to report', () => {
  for (const f of ['reports/DrillPanel.tsx', 'pages/commission/Reports.tsx']) assert.ok(modals.some(m => m.f === f && /back="Back to report"/.test(m.body)), f)
})

test('no popup is drawn with a size of its own', () => {
  const own = files.flatMap(({ f, s }) => [...s.matchAll(/className="modal ([\w -]+)"/g)].map(m => `${f}: ${m[1]}`)).sort()
  assert.deepEqual(own, ['components/EditionCompare.tsx: ed-modal modal-full', 'components/EmailDoc.tsx: wa-modal modal-full', 'components/Tenancy.tsx: signup modal-full', 'components/WhatsApp.tsx: wa-modal modal-full', 'components/WhatsAppCompany.tsx: wa-modal modal-full'])
})

// 28 Dec: on a phone these tables squeezed or cut off a column; each line is now a card there (dt-stack)
test('the tables of a popup or a pick list are cards on a phone', () => {
  for (const [f, near] of [['pages/MyReviews.tsx', 'my-review-form'], ['drawers/PartyFinance.tsx', 'party-fin-advance-list'], ['pages/CustomerPrices.tsx', 'cp-preview'], ['drawers/Direct.tsx', 'pick-list']] as const) {
    const s = files.find(x => x.f === f)!.s, i = s.indexOf(near)
    assert.match(s.slice(Math.max(0, i - 60), i + 600), /dt dt-stack/, `${f}: ${near}`)
  }
})
