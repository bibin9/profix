import { tabStops, topLayer } from './dialogLayer'

/* 28 Dec (client: "they use the mouse very rarely"): one set of keys for the lines of every document.
   - Tab goes from box to box: a line's small buttons (open the item, − and +, price history, insert, remove) are passed over.
   - Enter goes to the same box of the next line; on the last line it starts a new one.
   - Backspace in an empty box goes back to the box before it, with what is in it selected, so Backspace again clears it.
   - Ctrl+D takes the line off (as in Tally).
   The item lines of a document (LineEditor) build on these; components/GridKeys gives them to every other line table. */

/** Phones and tablets keep their own way: their keyboard covers half the screen, so the cursor never moves by itself there. */
export const onTouch = () => typeof matchMedia === 'function' && matchMedia('(max-width: 700px), (pointer: coarse)').matches

let mouse = false
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { mouse = true }, true)
  window.addEventListener('keydown', () => { mouse = false }, true)
}
/** The last thing done was a click: the keys are an extra, so a screen used with the mouse never scrolls away from it. */
export const byMouse = () => mouse

/** A line's small buttons, which Tab passes over: each has a key of its own, or the box beside it does the same. */
export const PASSED = 'tbody .lc-item a, tbody .lc-item button, tbody .lc-remove button, tbody .qty-step, tbody .ph-btn'
const FIELD = 'input:not([type=hidden]):not([type=button]):not([type=submit]), select, textarea'
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

export const isField = (el: EventTarget | null): el is Field => el instanceof HTMLElement && el.matches(FIELD)
const usable = (el: Field) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0 && !(el instanceof HTMLInputElement && el.readOnly)
export const fieldsOf = (row: Element | null | undefined): Field[] => row ? Array.from(row.querySelectorAll<Field>(FIELD)).filter(usable) : []

/** The line a box is in: a row of a table on a form, or on a screen that says its table is typed into (data-grid-keys). */
export function lineOf(el: Element): HTMLTableRowElement | null {
  const row = el.closest('tr')
  return row?.closest('tbody') && row.closest('.drawer-body, .modal-body, [data-grid-keys]') ? row : null
}
export const linesOf = (row: HTMLTableRowElement) => Array.from(row.parentElement!.children).filter((r): r is HTMLTableRowElement => r instanceof HTMLTableRowElement && fieldsOf(r).length > 0)

/** Puts the cursor in a box with what it holds selected, so typing replaces it and Backspace clears it. */
export function goTo(el: HTMLElement | null | undefined, still = false): boolean {
  if (!el) return false
  el.focus({ preventScroll: still })
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !/^(checkbox|radio|date|file)$/.test(el.type))) el.select()
  if (!still) el.scrollIntoView?.({ block: 'nearest' })
  return document.activeElement === el
}

/** Moves the new line up far enough for its list to open under it, so the lines already entered stay in sight. */
export function roomBelow(el: HTMLElement, need = 400) {
  el.scrollIntoView?.({ block: 'nearest' })
  const short = need - (window.innerHeight - el.getBoundingClientRect().bottom)
  if (short <= 0) return
  let box = el.parentElement
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
  box?.scrollBy({ top: short, behavior: 'instant' })
}

/** Where Tab stops, without the small buttons of the lines (unless the cursor is on one: it was clicked). */
export const typingStops = (stops: HTMLElement[], from: Element | null) => stops.filter(s => s === from || !s.matches(PASSED))
const root = (el: Element): Element => topLayer() ?? el.closest('[data-grid-keys]')?.closest('main, #main') ?? document.body

/** The first stop after the lines, for when there is nothing more to enter in them. */
export function leaveLines(table: Element): boolean {
  const next = tabStops(root(table)).find(s => !table.contains(s) && !!(table.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !s.hasAttribute('data-grid-add') && !s.matches(PASSED))
  return goTo(next)
}
/** The box before this one, in the lines or above them. */
export function goBack(el: HTMLElement): boolean {
  const stops = tabStops(root(el)).filter(isField), i = stops.indexOf(el as Field)
  return i > 0 && goTo(stops[i - 1])
}

/** Backspace has nothing left to take out of this box: it goes back instead. A held key stops here, so clearing a long text
 *  never runs on into the boxes before it. */
export function backspaceLeaves(e: KeyboardEvent): boolean {
  if (e.key !== 'Backspace' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return false
  const el = e.target
  if (el instanceof HTMLSelectElement) return true
  if (el instanceof HTMLTextAreaElement) return el.value === ''
  if (!(el instanceof HTMLInputElement) || el.readOnly) return false
  if (el.type === 'checkbox' || el.type === 'radio') return true
  // a date is typed part by part, so an unfinished one is empty too: Backspace stays with it
  if (/^(date|time|month|week|datetime-local|file|range|color)$/.test(el.type)) return false
  return el.value === '' && !el.validity.badInput
}
/** A chosen record that may be left blank ("Choose customer…"). */
export const blankChoice = (s: HTMLSelectElement) => s.value !== '' && Array.from(s.options).some(o => o.value === '' && !o.disabled && !o.hidden)
export const isRemoveKey = (e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd'
/** Nothing typed on the line yet: Enter there means the lines are done. */
export const emptyLine = (row: Element) => fieldsOf(row).every(f => f instanceof HTMLSelectElement || (f instanceof HTMLInputElement && /^(checkbox|radio|date)$/.test(f.type)) || !f.value.trim() || f.value === '0')
/** What adds a line to a table: the button marked data-grid-add with the table's own data-grid name, or for a table without a
 *  name the one beside it. Opening stock adds a line from an item list instead of a button. */
export function lineAdder(table: Element): HTMLButtonElement | HTMLSelectElement | null {
  const name = table.getAttribute('data-grid')
  const box = name ? topLayer() ?? document : table.closest('.drawer-body, .modal-body')
  const all = Array.from(box?.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(`[data-grid-add="${name ?? ''}"]`) ?? [])
  return all.find(b => !b.disabled && b.getClientRects().length > 0) ?? null
}
