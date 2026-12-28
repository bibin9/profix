// Client, 28 Dec ("have you checked all the entry and popup screens are on wide screen?"): every document, record and entry form
// opens at the full window width, and a popup takes one of the sizes in styles.css. A new screen or popup that skips them fails here.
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

test('a popup is as wide as what it holds: 720px for three or more boxes, 980px for a table', () => {
  assert.match(css, /\.modal:where\(:has\(\.field ~ \.field ~ \.field\)\) \{ width: min\(720px,/)
  assert.match(css, /\.modal:where\(:has\(> \.modal-body table\)\) \{ width: min\(980px,/)
  assert.match(css, /\.drawer\.drawer-quick \{[^}]*width: min\(720px,/)
})

test('a popup with seven or more boxes is a large one', () => {
  const small = files.flatMap(({ f, s }) => [...s.matchAll(/<Modal\b/g)].flatMap(m => {
    const body = s.slice(m.index, s.indexOf('</Modal>', m.index))
    return (body.match(/<Field\b/g)?.length ?? 0) >= 7 && !/^<Modal[^>]*\bentry\b/.test(body) ? [`${f}: ${body.slice(0, 80)}`] : []
  }))
  assert.deepEqual(small, [])
})

test('the ledger accounts of an item, eight boxes, are a large popup', () => {
  assert.doesNotMatch(readFileSync('src/drawers/ItemLedgers.tsx', 'utf8'), /<Drawer quick (?!big)/)
})

test('no popup is drawn with a size of its own', () => {
  const own = files.flatMap(({ f, s }) => [...s.matchAll(/className="modal ([\w -]+)"/g)].map(m => `${f}: ${m[1]}`)).sort()
  assert.deepEqual(own, ['components/EditionCompare.tsx: ed-modal', 'components/EmailDoc.tsx: wa-modal', 'components/Tenancy.tsx: signup', 'components/WhatsApp.tsx: wa-modal', 'components/WhatsAppCompany.tsx: wa-modal'])
})

// 28 Dec: on a phone these tables squeezed or cut off a column; each line is now a card there (dt-stack)
test('the tables of a popup or a pick list are cards on a phone', () => {
  for (const [f, near] of [['pages/MyReviews.tsx', 'my-review-form'], ['drawers/PartyFinance.tsx', 'party-fin-advance-list'], ['pages/CustomerPrices.tsx', 'cp-preview'], ['drawers/Direct.tsx', 'pick-list']] as const) {
    const s = files.find(x => x.f === f)!.s, i = s.indexOf(near)
    assert.match(s.slice(Math.max(0, i - 60), i + 600), /dt dt-stack/, `${f}: ${near}`)
  }
})
