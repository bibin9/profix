import { lazyListOf } from './lazyList'

/* Shared by the dropdown search (components/SelectSearch) and the Tally keys (components/TallyKeys). */

/** "+ New customer…" and similar action rows stay in view whatever is typed, so adding a record is always one click away. */
export const isAction = (o: HTMLOptionElement) => o.value === '__new__' || /^\+\s/.test(o.text.trim())

/** Keys that belong to the app, not to the search box: F1 to F12, Alt+letter (Alt+C, Alt+P, Alt+Q), Ctrl+A and Ctrl+/. */
export const isShortcut = (e: KeyboardEvent) => /^F([1-9]|1[0-2])$/.test(e.key)
  || (e.altKey && !e.ctrlKey && !e.metaKey && /^Key[A-Z]$/.test(e.code))
  || ((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === 'KeyA' || e.key === '/'))
export const copyKey = (e: KeyboardEvent) => new KeyboardEvent('keydown', { key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true })

/** Alt+C on any dropdown that has a "+ New …" row: picks that row, exactly as a click on it does (20 Dec). Lists with
 *  their own Alt+C (MasterSelect, ListSelect, …) handle it first; this covers the rest (price list, group, employee …).
 *  False when the dropdown has no "+ New …" row (the role may not add to it). */
export function chooseNew(el: HTMLSelectElement) {
  const o = Array.from(el.options).find(x => !x.disabled && !x.hidden && isAction(x))
  if (!o || el.disabled) return false
  choose(el, o.value)
  return true
}

/** 1 Jan (the user: "can we return back to default values, like All"): what a dropdown goes back to, or undefined when it is there
 *  already or has nothing to go back to. In order: the default the screen names (data-dflt), the list's own first "All …" or
 *  blank line, and else the choice it had before anyone changed it (`start`). A list of one or two choices needs no way back. */
export function wayBack<R extends { value: string; disabled: boolean; pinned: boolean }>(rows: R[], now: string, start?: string, dflt?: string): R | undefined {
  const real = rows.filter(r => !r.pinned)
  if (real.length < 3) return undefined
  const first = real.find(r => !r.disabled)
  const at = (v: string | undefined) => v === undefined ? undefined : real.find(r => !r.disabled && r.value === v)
  const to = at(dflt) ?? (first && (first.value === '' || first.value.toLowerCase() === 'all') ? first : at(start))
  return to && to.value !== now ? to : undefined
}
/** A blank line ("Choose…", "-") is not a name to go back to: the choice is cleared. */
export const isBlankLine = (r: { value: string; label: string }) => !r.value && /^$|^[-–—]+$|(…|\.\.\.)$/.test(r.label.trim())

/** Sets the select's value the way a person picking from the list would, so React and any listener see a normal change. */
export function choose(el: HTMLSelectElement, value: string, typed = '', searched = '') {
  if (typed) el.dataset.typed = typed; else delete el.dataset.typed
  // what was typed in the search when a row was picked (the Add item list reads a carton's barcode from it)
  if (searched) el.dataset.searched = searched; else delete el.dataset.searched
  if (el.value === value) return
  // a long list's option that is not in the page: put it in for the change, React then draws the chosen one itself
  const temp = !Array.from(el.options).some(o => o.value === value) ? new Option(lazyListOf(el)?.find(x => x.value === value)?.label ?? value, value) : null
  if (temp) el.add(temp)
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
  if (setter) setter.call(el, value); else el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  if (temp) queueMicrotask(() => { if (temp.isConnected) temp.remove() })
}

