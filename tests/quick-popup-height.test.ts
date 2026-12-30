// UAT 17 Dec ("some of the popup shows squeezed"): in Safari a small "+ New …" popup (bank account, warehouse, salesman …)
// was sized from its body's zero flex basis, so the form showed ~30px tall behind a scrollbar. Chrome hid the fault.
// Since 29 Dec (client: "popups should all be full screen") the popup is the whole window, so its height is never guessed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, `no rule for ${sel}`); return css.slice(i, css.indexOf('}', i)) }

test('a "+ New" popup takes the whole window, never the height of its form', () => {
  const body = rule('.drawer.drawer-quick > .drawer-body')
  assert.match(body, /flex:\s*1/)
  assert.match(body, /min-height:\s*0/)
  // 29 Dec: full screen, so its height is set and no longer worked out from the form
  assert.match(rule('.drawer.drawer-quick'), /width:\s*100%;\s*height:\s*100%;\s*max-height:\s*none/)
})

test('its title and buttons never shrink', () => {
  assert.match(rule('.drawer.drawer-quick > .drawer-head, .drawer.drawer-quick > .drawer-foot, .drawer.drawer-quick > .drawer-strip'), /flex-shrink:\s*0/)
})

// 29 Dec (client): it replaces the large popup floating over the page of 27 Dec
test('no "+ New" popup has a smaller size of its own', () => assert.doesNotMatch(css, /\.drawer-quick-big[^{]*\{[^}]*(width|height):/))

// UAT 27 Dec ("still some popup screen got cropping the text boxes"): a sticky bar stops at the popup's bottom padding, so the
// button bar sat 20px too high, over the last text box. The popup gives its bottom padding to the bar, which has no negative margin.
test('the button bar of a small popup sits at its bottom edge, not over the last text box', () => {
  assert.match(rule('.modal:has(> .modal-actions)'), /padding-bottom:\s*0/)
  assert.match(rule('.modal > .modal-actions'), /bottom:\s*0;[^}]*margin:\s*0 -22px;[^}]*padding:\s*10px 22px 20px/)
})
