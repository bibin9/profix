// UAT 17 Dec ("some of the popup shows squeezed"): in Safari a small "+ New …" popup (bank account, warehouse, salesman …)
// was sized from its body's zero flex basis, so the form showed ~30px tall behind a scrollbar. Chrome hid the fault.
// The small popup's body must take its own height (flex-basis auto) and may shrink only when the popup hits its max height.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, `no rule for ${sel}`); return css.slice(i, css.indexOf('}', i)) }

test('a small "+ New" popup sizes to its form, not to a zero-height body', () => {
  const body = rule('.drawer.drawer-quick:not(.drawer-quick-big) > .drawer-body')
  assert.match(body, /flex:\s*0 1 auto/)
  assert.match(body, /min-height:\s*0/)
  assert.match(rule('.drawer.drawer-quick'), /height:\s*fit-content;[^}]*max-height:\s*88vh/)
})

test('its title and buttons never shrink', () => {
  assert.match(rule('.drawer.drawer-quick > .drawer-head, .drawer.drawer-quick > .drawer-foot, .drawer.drawer-quick > .drawer-strip'), /flex-shrink:\s*0/)
})

// 27 Dec (client): a large entry form is a large popup floating over the page behind it
test('the big popup (More details, item, customer, supplier) takes nearly the whole window and its body scrolls', () => {
  assert.match(rule('.drawer.drawer-quick.drawer-quick-big'), /width:\s*calc\(100vw - 80px\);\s*height:\s*calc\(100% - 56px\);\s*max-height:\s*none/)
  assert.match(rule('.drawer-quick-big .drawer-body'), /flex:\s*1/)
})

// UAT 27 Dec ("still some popup screen got cropping the text boxes"): a sticky bar stops at the popup's bottom padding, so the
// button bar sat 20px too high, over the last text box. The popup gives its bottom padding to the bar, which has no negative margin.
test('the button bar of a small popup sits at its bottom edge, not over the last text box', () => {
  assert.match(rule('.modal:has(> .modal-actions)'), /padding-bottom:\s*0/)
  assert.match(rule('.modal > .modal-actions'), /bottom:\s*0;[^}]*margin:\s*0 -22px;[^}]*padding:\s*10px 22px 20px/)
})
