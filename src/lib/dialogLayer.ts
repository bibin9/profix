/* Round 15 (accessibility brief UX-20261215-01): one shared rule for every popup that says it is modal
   (aria-modal="true"): the side panels and full-screen forms (Drawer), the small questions (Modal), Find items,
   Find a process, Quick Actions, the phone menu and the rest.

   - Tab and Shift+Tab stay inside the popup on top and wrap round. The list of stops is worked out at each key
     press, so a tab that was switched, a field that appeared, a message or a button that was turned off counts.
   - Everything behind the popup on top is made inert (it can't be clicked, focused or read out), not only marked
     aria-modal. Only the popup on top takes part: a panel under another panel, or under a "Discard?" question, waits.
   - When a popup closes and the cursor would be lost, it goes back to the button or field that opened it, or, if
     that has gone, to the popup now on top, or to the page's main content.
   - Esc still reaches the popup on top when the cursor is nowhere (the button just pressed has gone from the screen).

   Left alone: the searchable list (SelectSearch), field help and other small helpers that sit on the page's body
   next to the app, and the messages (toasts), so an error's Dismiss still works while a form is open. */

import { typingStops } from './gridKeys'

const TABBABLE = 'a[href], area[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable="true"]'
const LAYER = '[aria-modal="true"]'
/** Never made inert: page-level helpers and messages. */
const KEEP = '.toasts, .ss-pop, .ss-backdrop, .fh-pop, [role="tooltip"], .popover, .rp-tip, script, style, template'

const visible = (el: Element) => {
  const h = el as HTMLElement
  if (h.closest('[hidden], [inert]')) return false
  if (!h.getClientRects().length) return false
  const s = getComputedStyle(h)
  return s.visibility !== 'hidden' && s.display !== 'none'
}

/** The stops Tab visits inside a popup, in page order. A radio group is one stop (its checked button). */
export function tabStops(root: Element): HTMLElement[] {
  const out: HTMLElement[] = []
  const radios = new Set<string>()
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(TABBABLE))) {
    if ((el as HTMLButtonElement).disabled) continue
    if (el.tabIndex < 0) continue
    if (el instanceof HTMLInputElement && el.type === 'hidden') continue
    if (!visible(el)) continue
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      const group = Array.from(root.querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(el.name)}"]`))
      const pick = group.find(r => r.checked) ?? group[0]
      if (pick !== el || radios.has(el.name)) continue
      radios.add(el.name)
    }
    out.push(el)
  }
  return out
}

/** A popup kept inside a folded section (a closed <details>) is not on screen for anyone: it must not take the keyboard. */
function inClosedDetails(el: Element): boolean {
  for (let d = el.closest('details'); d; d = d.parentElement ? d.parentElement.closest('details') : null) {
    const summary = Array.from(d.children).find(c => c.tagName === 'SUMMARY')
    if (!(d as HTMLDetailsElement).open && !(summary && summary.contains(el))) return true
  }
  return false
}

/** The popups that are open and showing, lowest first; the last one is on top. */
export function openLayers(doc: Document = document): HTMLElement[] {
  return Array.from(doc.querySelectorAll<HTMLElement>(LAYER)).filter(el => el.isConnected && el.getClientRects().length > 0 && !el.closest('[hidden]') && !inClosedDetails(el))
}

/** The popup that takes the keyboard: the last one shown (a later popup is drawn over an earlier one). */
export function topLayer(doc: Document = document): HTMLElement | null {
  const all = openLayers(doc)
  // a popup marked data-behind has a + New panel drawn over it, though that panel comes earlier in the page (Drawer in ui.tsx)
  return all.findLast(el => !el.closest('[data-behind]')) ?? all[all.length - 1] ?? null
}

/** Where Tab (or Shift+Tab) goes from here inside the popup: the next stop in page order, wrapping round. */
export function nextStop(stops: HTMLElement[], from: Element | null, back: boolean): HTMLElement | null {
  if (!stops.length) return null
  const i = from ? stops.indexOf(from as HTMLElement) : -1
  if (i >= 0) return stops[(i + (back ? -1 : 1) + stops.length) % stops.length]!
  if (from) {
    // the cursor is on something that is not a stop (the popup itself, a panel with tabindex -1): go to the stop after it
    const after = stops.findIndex(s => !!(from.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !from.contains(s))
    const inside = stops.findIndex(s => from.contains(s))
    if (!back) return stops[inside >= 0 ? inside : after >= 0 ? after : 0]!
    const before = [...stops].reverse().find(s => !!(from.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_PRECEDING) && !s.contains(from))
    return before ?? stops[stops.length - 1]!
  }
  return back ? stops[stops.length - 1]! : stops[0]!
}

let installed = false
const ours = new Set<HTMLElement>()
const openers = new WeakMap<HTMLElement, HTMLElement>()
const openerIds = new WeakMap<HTMLElement, string>()
let known: HTMLElement[] = []
const recent: HTMLElement[] = []

/** Client feedback 16 Dec: a full-width panel opens under the app's top bar, which stays in view; its menus stay usable
 *  (top menu layout: the menu bar; side menu layout: the top bar). Phones and tablets keep their own bars over the panel. */
const BAR = '.app.top-layout .topnav, .app:not(.top-layout):not(.mobile-layout):not(.tablet-nav) .topbar'

/** Make a block wait, except the messages inside it (and the top bar beside a full-width panel): then only its other parts wait. */
function wait(s: HTMLElement, want: Set<HTMLElement>, bar = false) {
  if (s.matches(KEEP)) return
  if (bar && s.matches(BAR)) return
  if (!s.querySelector('.toasts') && !(bar && s.querySelector(BAR))) { want.add(s); return }
  for (const c of Array.from(s.children) as HTMLElement[]) wait(c, want, bar)
}

function setInert(top: HTMLElement | null) {
  const want = new Set<HTMLElement>()
  if (top) {
    const bar = !!top.closest('.drawer-wrap-page')
    let n: HTMLElement | null = top
    while (n && n.parentElement && n !== document.body) {
      const parent: HTMLElement = n.parentElement
      for (const s of Array.from(parent.children) as HTMLElement[]) {
        if (s === n) continue
        // on the page's body only the app itself waits; the helpers beside it (lists, help, tips) stay live
        if (parent === document.body && s.id !== 'root' && !s.matches('[data-behind]')) continue
        wait(s, want, bar)
      }
      n = parent
    }
  }
  for (const el of ours) if (!want.has(el)) { el.removeAttribute('inert'); ours.delete(el) }
  for (const el of want) if (!el.hasAttribute('inert')) { el.setAttribute('inert', ''); ours.add(el) }
}

/** What the user is on, or has just pressed: a panel opened from it hands the cursor back to it (Safari: see onClick). */
export function pressedNow(): HTMLElement | null {
  const a = document.activeElement
  if (a instanceof HTMLElement && a !== document.body) return a
  const el = recent.at(-1)
  return el?.isConnected && !el.closest('[inert]') ? el : null
}

function lastFocusedOutside(layer: HTMLElement): HTMLElement | null {
  for (let i = recent.length - 1; i >= 0; i--) {
    const el = recent[i]!
    if (el.isConnected && !layer.contains(el) && el !== document.body) return el
  }
  return null
}

function focusable(el: HTMLElement | null | undefined): el is HTMLElement {
  return !!el && el.isConnected && !el.closest('[inert], [hidden]') && el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled
}

/** The pressed button itself is taken off the page by some forms while they are open (New employee): its name, to find it
 *  again when the form closes. */
function pressedGone(layer: HTMLElement): string | undefined {
  const el = recent.findLast(r => !layer.contains(r))
  return el && !el.isConnected ? el.dataset.testid : undefined
}

/** Where the cursor goes when this popup closes: the button that opened it, drawn again or not. */
function openerOf(layer: HTMLElement): HTMLElement | undefined {
  const id = openerIds.get(layer)
  const again = id ? document.querySelectorAll<HTMLElement>(`[data-testid="${CSS.escape(id)}"]`) : null
  return again?.length === 1 && focusable(again[0]) ? again[0] : openers.get(layer)
}

function refresh() {
  const layers = openLayers()
  const top = topLayer()
  for (const l of layers) if (!known.includes(l)) {
    const o = lastFocusedOutside(l), id = pressedGone(l)
    if (o) openers.set(l, o)
    if (id) openerIds.set(l, id)
  }
  const gone = known.filter(l => !layers.includes(l))
  const fresh = !!top && !known.includes(top)
  known = layers
  setInert(top)
  // the panel opened itself while the popup under it still held the keyboard: the cursor goes to its first field now
  if (fresh && top.closest('.drawer-over') && !top.contains(document.activeElement)) (top.querySelector<HTMLElement>('.drawer-body input:not([disabled])') ?? tabStops(top)[0] ?? top).focus({ preventScroll: true })
  if (gone.length) {
    const closed = gone[gone.length - 1]!
    // after the closing popup's own clean-up: put the cursor back only if it was lost
    setTimeout(() => {
      const back = openerOf(closed), nowTop = topLayer()
      if (!lost(document.activeElement, nowTop)) return
      if (focusable(back) && (!nowTop || nowTop.contains(back))) { back.focus({ preventScroll: true }); return }
      if (nowTop) { (tabStops(nowTop)[0] ?? nowTop).focus({ preventScroll: true }); return }
      document.getElementById('main')?.focus({ preventScroll: true })
    }, 40)
  }
}

/** The cursor is nowhere useful: on the page itself, on something that has gone, behind the popup on top, or on the block
 *  the popup is drawn in (a click beside a panel of a page puts it on the page's main content). */
const lost = (a: Element | null, top: Element | null) => !a || a === document.body || !a.isConnected || !!a.closest('[inert]') || (!!top && a !== top && a.contains(top))

/** Esc pressed with the cursor lost goes to the popup on top, as if it were in it; the popup decides what Esc does. */
function passEsc(e: KeyboardEvent) {
  if (!e.isTrusted || e.isComposing) return
  const top = topLayer()
  if (!top || !lost(document.activeElement, top)) return
  e.stopImmediatePropagation()
  top.focus({ preventScroll: true })
  top.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
}

/** Safari does not give a button the cursor when it is clicked: the click itself says which button opened the popup.
 *  A button that keeps the cursor in its field on purpose (it stops the mouse press) is left out. */
let pressKept = false
const onPressStart = () => { pressKept = false }
const onPress = (e: MouseEvent) => { pressKept = e.defaultPrevented }
function onClick(e: MouseEvent) {
  if (pressKept || !(e.target instanceof Element)) return
  const el = e.target.closest<HTMLElement>('button, a[href], [role="button"], [tabindex]')
  if (!el || el.contains(document.activeElement)) return
  recent.push(el); if (recent.length > 20) recent.shift()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { passEsc(e); return }
  if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
  const top = topLayer()
  if (!top) return
  const a = document.activeElement as HTMLElement | null
  // a list or help that sits next to the popup on the page's body keeps its own Tab (it closes itself)
  if (!top.contains(a) && !lost(a, top)) return
  e.preventDefault()
  const to = nextStop(typingStops(tabStops(top), a), a && top.contains(a) ? a : null, e.shiftKey)
  ;(to ?? top).focus()
}

function onFocusIn(e: FocusEvent) {
  const el = e.target as HTMLElement
  if (!(el instanceof HTMLElement)) return
  recent.push(el); if (recent.length > 20) recent.shift()
  // focus that lands behind the popup on top (a script, a click that slipped through) goes back into it
  const top = topLayer()
  if (top && !top.contains(el) && el.closest('[inert]')) (tabStops(top)[0] ?? top).focus()
}

export function installDialogLayer() {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
  installed = true
  let queued = false
  const mo = new MutationObserver(() => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; refresh() }) })
  mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'hidden', 'open', 'data-behind'] })
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('focusin', onFocusIn, true)
  window.addEventListener('mousedown', onPressStart, true)
  window.addEventListener('mousedown', onPress)
  document.addEventListener('click', onClick, true)
  refresh()
}
