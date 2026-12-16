/* Round 15 (accessibility brief UX-20261215-03): one shared keyboard pattern for every row of tabs
   (role="tablist"): the customer, supplier and item form tabs, report and list tab rows, Find items modes.

   - Roving tab stop: only the chosen tab is a Tab stop; the others are reached with the arrow keys, so Tab moves on
     to the form instead of stopping on every tab.
   - Left and Right (Up and Down on a vertical list) move to the next tab and wrap round; Home and End go to the
     first and last. In Arabic (right to left) Left and Right follow the reading direction.
   - Automatic activation: moving to a tab opens it, as clicking it does. Enter and Space open it too. A turned-off
     tab is skipped. Switching tabs only shows another part of the same form, so nothing typed is lost.
   - Each tab is joined to its part of the page (data-tab-for and data-tab-pane): the part is a tabpanel named by its
     tab, and the tab says which part it controls.
   - A tab row whose buttons were drawn without the tab role gets it, with the chosen one marked selected. */

let seq = 0
const own = (tl: Element, sel: string) => Array.from(tl.querySelectorAll<HTMLElement>(sel)).filter(b => b.closest('[role="tablist"]') === tl)
/** The tablist's tabs: those marked as tabs, or, where none is, its buttons (a row drawn without the tab role). */
const ownTabs = (tl: Element) => { const marked = own(tl, '[role="tab"]'); return marked.length ? marked : own(tl, 'button') }
const isOn = (b: HTMLElement) => b.getAttribute('aria-selected') === 'true' || b.classList.contains('on') || b.getAttribute('aria-pressed') === 'true'
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true'

/** The tab that is the Tab stop: the chosen one, or the first that can be used. */
export function stopOf(tabs: HTMLElement[]): HTMLElement | undefined {
  return tabs.find(b => isOn(b) && !off(b)) ?? tabs.find(b => !off(b))
}

/** Where an arrow key goes from tab i: the next usable tab in that direction, wrapping round. */
export function stepTo(n: number, i: number, dir: 1 | -1, skip: (k: number) => boolean): number {
  for (let k = 1; k <= n; k++) { const j = (i + dir * k + n * k) % n; if (!skip(j)) return j }
  return i
}

function panelFor(tl: Element, key: string): HTMLElement | null {
  let scope: Element | null = tl.parentElement
  for (let up = 0; scope && up < 4; up++, scope = scope.parentElement) {
    const p = scope.querySelector<HTMLElement>(`[data-tab-pane="${CSS.escape(key)}"]`)
    if (p) return p
  }
  return null
}

export function syncTablist(tl: HTMLElement) {
  const tabs = ownTabs(tl)
  if (!tabs.length) return
  for (const b of tabs) {
    if (b.getAttribute('role') !== 'tab') b.setAttribute('role', 'tab')
    // a selected state that the app does not set itself follows the button's look (class "on")
    if (!b.hasAttribute('aria-selected') && b.dataset.a11ySel === undefined) b.dataset.a11ySel = ''
    if (b.dataset.a11ySel !== undefined) { const v = String(b.classList.contains('on') || b.getAttribute('aria-pressed') === 'true'); if (b.getAttribute('aria-selected') !== v) b.setAttribute('aria-selected', v) }
  }
  // a tablist whose own code already keeps a roving tab stop (a tab with tabindex -1 that this file did not set, as on
  // Report Hub) keeps it; this file only manages the ones that have none
  if (tl.dataset.a11yRoving === undefined) tl.dataset.a11yRoving = tabs.some(b => b.getAttribute('tabindex') === '-1') ? 'app' : 'ours'
  if (tl.dataset.a11yRoving === 'ours') {
    const stop = stopOf(tabs)
    for (const b of tabs) { const want = b === stop ? 0 : -1; if (b.tabIndex !== want) b.tabIndex = want }
  }
  for (const b of tabs) {
    const key = b.dataset.tabFor
    if (!key) continue
    const p = panelFor(tl, key)
    if (!p) continue
    if (!b.id) b.id = `tab-${++seq}-${key}`
    if (!p.id) p.id = `${b.id}-panel`
    if (b.getAttribute('aria-controls') !== p.id) b.setAttribute('aria-controls', p.id)
    if (p.getAttribute('role') !== 'tabpanel') p.setAttribute('role', 'tabpanel')
    if (p.getAttribute('aria-labelledby') !== b.id) p.setAttribute('aria-labelledby', b.id)
  }
}

function syncAll() { document.querySelectorAll<HTMLElement>('[role="tablist"]').forEach(syncTablist) }

function onKey(e: KeyboardEvent) {
  // a tablist that answers its own keys (it called preventDefault) is left to them, so a key never moves twice
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
  const b = e.target as HTMLElement | null
  if (!b || b.getAttribute?.('role') !== 'tab') return
  const tl = b.closest<HTMLElement>('[role="tablist"]')
  if (!tl) return
  const tabs = ownTabs(tl)
  const i = tabs.indexOf(b)
  if (i < 0) return
  const vertical = tl.getAttribute('aria-orientation') === 'vertical'
  const rtl = getComputedStyle(tl).direction === 'rtl'
  const fwd = vertical ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight'
  const bwd = vertical ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft'
  let j: number
  if (e.key === fwd) j = stepTo(tabs.length, i, 1, k => off(tabs[k]!))
  else if (e.key === bwd) j = stepTo(tabs.length, i, -1, k => off(tabs[k]!))
  else if (e.key === 'Home') j = tabs.findIndex(x => !off(x))
  else if (e.key === 'End') j = tabs.length - 1 - [...tabs].reverse().findIndex(x => !off(x))
  else return
  e.preventDefault()
  const to = tabs[j]
  if (!to || to === b) return
  to.focus()
  if (!isOn(to)) to.click()
}

let installed = false
export function installTabsA11y() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true
  let queued = false
  const run = () => { queued = false; syncAll() }
  const mo = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(run) })
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'disabled'] })
  document.addEventListener('keydown', onKey)
  syncAll()
}
