/* Round 4 phone pass (UAT 12 Dec): iPhone and Android widths. Checked without a screen: the footer fold rule, and that the
   stylesheet and the customer and supplier panel carry the phone layout. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { footFold, footKeep } from '../src/lib/footFold'

const css = readFileSync('src/styles.css', 'utf8')
const profile = readFileSync('src/drawers/Profile.tsx', 'utf8')
const ui = readFileSync('src/components/ui.tsx', 'utf8')

test('a footer with three or more buttons folds to the main button and More', () => {
  assert.equal(footFold({ buttons: 3, note: false, capped: false }), true)
  assert.equal(footFold({ buttons: 5, note: false, capped: false }), true)
})

test('two buttons wrap instead, unless the "Can\'t delete" note sits beside them', () => {
  assert.equal(footFold({ buttons: 2, note: false, capped: false }), false)
  assert.equal(footFold({ buttons: 1, note: false, capped: false }), false)
  assert.equal(footFold({ buttons: 2, note: true, capped: false }), true)
  assert.equal(footFold({ buttons: 1, note: true, capped: false }), true)
})

test('a capped footer and an empty one never fold', () => {
  assert.equal(footFold({ buttons: 6, note: true, capped: true }), false)
  assert.equal(footFold({ buttons: 0, note: true, capped: false }), false)
})

test('the folded footer keeps the main button, else the first one', () => {
  assert.equal(footKeep([false, true, false]), 1)
  assert.equal(footKeep([false, false]), 0)
  assert.equal(footKeep([]), -1)
})

test('the Drawer uses the rule and marks the folded footer', () => {
  assert.match(ui, /footFold\(\{ buttons: btns\.length/)
  assert.match(ui, /'foot-fold'/)
  assert.doesNotMatch(ui, /setFootOver\([^)]*scrollWidth/, 'the fold must not depend on measured width (it would flip as it lays out)')
})

test('phone CSS: the footer never scrolls sideways and the folded footer hides all but the kept button and More', () => {
  const block = css.slice(css.indexOf('Phones, iPhone and Android (UAT 12 Dec, phone pass)'))
  assert.ok(block.length > 100, 'phone pass block is missing')
  assert.match(block, /\.drawer-foot \{ flex-wrap: wrap; overflow: visible;/)
  assert.match(block, /\.drawer-foot\.foot-fold \*:not\(\[data-foot-keep\]\)/)
  assert.match(block, /\.drawer-foot-more[^{]*\{ position: static; box-shadow: none;/)
  assert.match(block, /\.drawer-body \{ overflow-x: hidden; \}/)
})

test('phone CSS: list cards put the open button at the right with no divider, and the Total row is one card', () => {
  const block = css.slice(css.indexOf('Phones, iPhone and Android (UAT 12 Dec, phone pass)'))
  assert.match(block, /td\.acts-cell:has\(\.row-key-act\)[^{]*\{ width: auto;[^}]*justify-content: flex-end; background: transparent !important; box-shadow: none !important;/)
  assert.match(block, /\.dt-cardable \.dt tfoot td \{ position: static !important;/)
})

test('customer and supplier panel: Transactions stack as cards on a phone and keep the wide column on a desktop', () => {
  assert.match(readFileSync('src/drawers/ProfileParts.tsx', 'utf8'), /<div className="dt-scroll"><table className="dt dt-stack" id="profile-tx"/)
  // round 4: the heading is translated, so it may start with tx('Transactions')
  assert.match(profile, /<div className="profile-side"[\s\S]*Bank details[\s\S]*<\/div>\s*<div className="profile-main">\s*<div data-seg="tx"><Transactions /)
  assert.match(css, /\.profile-side \{ display: flex; flex-direction: column;/)
})

test('second look: the panel fits beside a scrollbar, cards have no first-column divider, Remove leaves the labels clear', () => {
  const block = css.slice(css.indexOf('Phone pass, second look on UAT (12 Dec)'))
  assert.ok(block.length > 100, 'second-look block is missing')
  assert.match(block, /\.drawer \{ max-width: 100%; \}/)
  assert.match(block, /\.drawer table\.dt\.dt-stack td:first-child, \.line-cards td:first-child \{ box-shadow: none !important; \}/)
  assert.match(block, /\.dt-cardable \.dt tbody td:first-child \{ box-shadow: none !important; \}/)
  assert.match(block, /\.line-cards td\.lc-item \{ min-height: 44px; \}/)
})

test('third look: the Remove button on an entry line card sits above the item name', () => {
  const block = css.slice(css.indexOf('Phone pass, third look on UAT (12 Dec)'))
  assert.ok(block.length > 100, 'third-look block is missing')
  assert.match(block, /\.line-cards td\.lc-item \{ position: static; \}/)
  assert.match(block, /\.line-cards td\.lc-remove \{ z-index: 2; \}/)
})
