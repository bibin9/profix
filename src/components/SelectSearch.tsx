import { searchRank } from '../lib/searchRank'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as RKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw } from 'lucide-react'
import { t, tf } from '../lib/i18n'
import { LAZY_MARK, lazyListOf } from '../lib/lazyList'
import { setRowPreview } from '../lib/ssPreview'
import { batchSlot, rowStores, stockReader, type RowStock } from '../lib/ssStock'
import { fmtQty } from '../lib/util'
import { allNear, compact, wordFound } from '../lib/searchWords'
import { choose, copyKey, isAction, isBlankLine, isShortcut, wayBack } from '../lib/selectKeys'
import { isRemoveKey, lineOf } from '../lib/gridKeys'
import { undoKey } from '../lib/lineUndo'

/**
 * Type-to-search for every dropdown in the app.
 *
 * Every screen keeps its own <select>, with its options, "+ New …" entries, Alt+C and keyboard behaviour. This layer only
 * changes how the list opens: a click or tap on a dropdown (or Space, Alt+Down or F4 on a focused one) opens a list with a
 * search box on top, beside the field on a desktop and as a sheet from the bottom on a phone. Picking a row sets the
 * select's value and fires the same change event the native list fires, so every form reacts exactly as before.
 * A select with the data-nosearch attribute, a multi-select or a list box (size > 1) keeps the browser's own list.
 */
type Row = { key: string; value: string; label: string; disabled: boolean; group?: string; pinned: boolean; selected: boolean; /** label and group, lower case, for search */ hay: string
  /** the same with spaces and marks taken out (18 Dec: "ballpen" finds "Ball Pen") */ flat: string
  /** the option's own search words (data-keys: an item's SKU and barcodes), lower case: one typed in full puts the row first */ keys: string[]
  /** found one typing slip away, as nothing matched as typed (21 Dec) */ close?: boolean }

const PHONE = '(max-width: 700px), (pointer: coarse)'
/* 21 Dec (client: "search once, select many, add all", from the dropdown itself and on a phone): a list marked data-multi
 * (Add item on a document's lines) gives each item a tick box and an (i) that opens the item's preview under its row.
 * Ticked items go in together with Add; a tap on a row still adds that one item at once while nothing is ticked.
 * The preview is drawn by the app into the box under the row (lib/ssPreview): this list sits outside the app. */
/** The event a data-multi list gets when ticked items are added: detail is their values (SKUs), in the order ticked. */
export const ADD_MANY_EVENT = 'ss-addmany'
/** 21 Dec (client: "search with category, it shows all the items under it"): a data-multi list may carry its categories
 *  (data-cats, JSON [{ id, label, n }]); words typed that match a category offer it above the items, and a tap on it sends
 *  this event (detail: the category's id) so the document opens every item of it as a table. */
export const CATEGORY_EVENT = 'ss-category'
/** 28 Dec (client: keyboard only): the list on a document's new line (data-new-line) is left without picking an item: 'back' to
 *  the line above (Backspace with nothing typed, Esc), or 'next' to what follows the lines (Tab, or Enter with nothing typed). */
export const LEAVE_EVENT = 'ss-leave'
/** Lists of records open as soon as a letter or ↓ is pressed; a short list (units, Yes / No) keeps the browser's own keys. */
const opensByTyping = (s: HTMLSelectElement) => !!lazyListOf(s) || s.hasAttribute('data-type-opens') || s.hasAttribute('data-ms') || (s.options.length > 8 && !!s.closest('.drawer-body, .modal-body, [data-grid-keys]'))
/** Typed faster than fingers can (a scanner): the cursor then stays where the next barcode goes. */
const SCAN_MS = 35
type CatRow = { id: string; label: string; n: number }
const searchable = (el: EventTarget | null): el is HTMLSelectElement =>
  el instanceof HTMLSelectElement && !el.disabled && !el.multiple && el.size <= 1 && !el.hasAttribute('data-nosearch')

/** What each dropdown stood on before it was first touched: the way back of a list that has no "All" or blank line (1 Jan). */
const startOf = new WeakMap<HTMLSelectElement, string>()
const noteStart = (s: HTMLSelectElement) => {
  const was = startOf.get(s), now = s.selectedOptions[0]
  if (now && isAction(now)) return // still loading: only "+ New …" is in the list yet, and that is not a start
  // a list that was still loading stood on nothing: what it shows once it is filled is the start
  if (was === undefined || (was !== s.value && !Array.from(s.options).some(o => o.value === was) && !lazyListOf(s)?.some(x => x.value === was))) startOf.set(s, s.value)
}

function readRows(el: HTMLSelectElement): Row[] {
  // a long list (LazyOptions) keeps only its chosen option in the page: its whole list goes where its marker is
  const long = lazyListOf(el)
  const out: (Omit<Row, 'hay' | 'flat' | 'keys'> & { k?: string; f?: string })[] = []
  Array.from(el.options).forEach((o, i) => {
    if (long && o.value === LAZY_MARK) { long.forEach((x, k) => out.push({ key: `L${k}`, value: x.value, label: x.label, k: x.keys, f: x.find, disabled: false, pinned: false, selected: x.value === el.value })); return }
    if (o.hidden || (long && o.hasAttribute('data-lazy-cur'))) return
    out.push({ key: `${i}`, value: o.value, label: o.label, k: o.dataset.keys, f: o.dataset.find, disabled: o.disabled,
      group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : undefined,
      pinned: isAction(o), selected: o.selected })
  })
  return out.map(({ k, f, ...r }) => { const hay = norm(`${r.label} ${r.group ?? ''} ${k ?? ''} ${f ?? ''}`); return { ...r, hay, flat: compact(hay), keys: k ? norm(k).split(/\s+/).filter(Boolean) : [] } })
}
/** The field's own name, for the phone sheet's heading and for screen readers. */
function nameOf(el: HTMLSelectElement) {
  const dt = el.closest('dd')?.previousElementSibling
  return (el.getAttribute('aria-label') || el.closest('label')?.querySelector('.field-label')?.textContent || (dt?.tagName === 'DT' ? dt.textContent : '') || '').replace(/\s*\*$/, '').trim()
}
const order = (rows: Row[], q: string) => {
  const words = norm(q).split(/\s+/).filter(Boolean)
  let hits: Row[] = rows.filter(r => !r.pinned && matches(r, words))
  // 21 Dec, smart search: nothing matches as typed, so the rows one typing slip away are offered, marked as close matches
  if (!hits.length && words.length) hits = rows.filter(r => !r.pinned && allNear({ text: r.hay, flat: r.flat }, words)).map(r => ({ ...r, close: true }))
  // a barcode or SKU typed in full (a scanner types it and presses Enter) puts its own row first, so Enter adds that one
  const whole = words.length === 1 ? words[0] : ''
  const exact = whole ? hits.filter(r => r.keys.includes(whole)) : []
  // 31 Dec: the name typed in full, then names that begin with what was typed, before names that only have it somewhere, so
  // Enter on "company c" picks Company C and not Best Company Consult; everything else keeps the list's own order
  if (words.length && !exact.length && !hits[0]?.close) {
    const fit = new Map(hits.map(r => [r, Math.min(2, searchRank(norm(q), norm(r.label), ...norm(r.label).split(/ · | \(|\)/)))]))
    hits = [...hits].sort((a, b) => fit.get(a)! - fit.get(b)!)
  }
  return [...rows.filter(r => r.pinned), ...exact, ...(exact.length ? hits.filter(r => !exact.includes(r)) : hits)]
}
const norm = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
/** Every word typed must appear somewhere in the row (or its group), in any order: "led 12" finds "LED-12 Panel 12W".
 *  18 Dec: also without spaces and marks, as a plural, or as a number with its unit (lib/searchWords). */
function matches(r: { hay: string; flat: string }, words: string[]) {
  return !words.length || words.every(w => wordFound({ text: r.hay, flat: r.flat }, w))
}
/** Stream J (BR-50, BR-69): a list of thousands (50,000 items) shows its first rows that match, with a line saying how many
 *  more there are; typing narrows it. Drawing every row took over a second to open and slowed each key typed. */
const SHOW_AT_MOST = 300

/** 26 Dec (client: "in the drop down itself"): an item's row says what is available and in which warehouses. The label's own
 *  "… available" (the document's store, from Add item) is left out here, as that store is named with its figure. */
function ItemRow({ label, value, stock, wh }: { label: string; value: string; stock: RowStock; wh?: string }) {
  const { shown, more } = rowStores(stock, wh)
  const tail = ` ${t('available')}`, at = label.endsWith(tail) ? label.lastIndexOf(' · ') : -1
  return <span className="ss-item">
    <span className="ss-item-top"><span className="ss-item-name">{at > 0 ? label.slice(0, at) : label}</span>
      <span className={stock.avail > 0 ? 'ss-avail' : 'ss-avail none'} data-testid={`ss-avail-${value}`}>{stock.stocked ? tf('Avail {n}', { n: fmtQty(stock.avail) }) : t('Not kept in stock')}</span></span>
    {shown.length > 0 && <span className="ss-stores" data-testid={`ss-stores-${value}`}>
      {shown.map(s => <span key={s.wh} className={s.wh === wh ? 'here' : undefined}>{s.name} <b>{fmtQty(s.avail)}</b></span>)}
      {more > 0 && <span>{tf('+{n} more', { n: more })}</span>}</span>}
  </span>
}

export function SelectSearch() {
  const [el, setEl] = useState<HTMLSelectElement | null>(null)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [ticks, tick] = useState(0)
  const [phone, setPhone] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [info, setInfo] = useState<string | null>(null)
  // the app's preview of a row goes when its (i) is closed or the list closes
  useEffect(() => { if (!info || !el) setRowPreview(null) }, [info, el])
  useEffect(() => { if (!el) batchSlot.set(null) }, [el])
  const readStock = useSyncExternalStore(stockReader.subscribe, stockReader.get, stockReader.get)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const cur = useRef<HTMLSelectElement | null>(null)
  /** when the first key of what is typed was pressed */
  const typing = useRef(0)
  useLayoutEffect(() => { cur.current = el }, [el])
  const open = useCallback((s: HTMLSelectElement, typed = '') => {
    if (cur.current === s) { setEl(null); return } // a second click on the same field closes its list, as before
    noteStart(s)
    cur.current = s // at once, so the next keys typed (a scanner's) go into this search, not a second one
    setPhone(window.matchMedia(PHONE).matches)
    setQ(typed)
    setPicked([]); setInfo(null)
    const rows = order(readRows(s), typed)
    // Add item opened by typing: the first row that matches is the one Enter picks
    typing.current = typed ? performance.now() : 0
    if (!typed && s.hasAttribute('data-new-line')) { setActive(-1); setEl(s); return } // nothing is picked by a second Enter
    // no item to pick yet (a new company): Enter makes the first one
    if (!typed && s.hasAttribute('data-multi') && !rows.some(r => !r.pinned && r.value)) { setActive(Math.max(0, rows.findIndex(r => r.pinned))); setEl(s); return }
    const sel = typed && opensByTyping(s) ? -1 : rows.findIndex(r => r.selected && !r.pinned)
    setActive(sel >= 0 ? sel : Math.max(0, rows.findIndex(r => !r.pinned && !r.disabled)))
    setEl(s)
  }, [])
  const close = useCallback((refocus = true) => {
    const s = cur.current
    setEl(null)
    if (s && refocus && s.isConnected) s.focus({ preventScroll: true })
  }, [])
  // its own layer at the end of the page, above drawers and popups
  const [host] = useState(() => { const d = document.createElement('div'); d.className = 'ss-host'; return d })
  useEffect(() => { document.body.appendChild(host); return () => { host.remove() } }, [host])

  // Open on a click (mouse) or a tap (touch, without a scroll in between) instead of the browser's own list.
  useEffect(() => {
    let touch: { x: number; y: number; t: EventTarget | null } | null = null
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !searchable(e.target)) return
      e.preventDefault()
      const s = e.target
      s.focus({ preventScroll: true })
      open(s)
    }
    const onTouchStart = (e: TouchEvent) => { const p = e.touches[0]; touch = searchable(e.target) && e.touches.length === 1 ? { x: p.clientX, y: p.clientY, t: e.target } : null }
    const onTouchEnd = (e: TouchEvent) => {
      const p = e.changedTouches[0]
      if (!touch || touch.t !== e.target || !searchable(e.target) || Math.hypot(p.clientX - touch.x, p.clientY - touch.y) > 10) { touch = null; return }
      touch = null
      e.preventDefault() // no click, so no native picker
      const s = e.target
      s.focus({ preventScroll: true })
      open(s)
    }
    const onKey = (e: KeyboardEvent) => {
      if (!searchable(e.target) || e.ctrlKey || e.metaKey) return
      const k = e.key
      // keys a scanner types before the search box has taken the focus still go into the search
      if (cur.current === e.target && k.length === 1 && !e.altKey) { e.preventDefault(); typing.current ||= performance.now(); setQ(v => v + k); return }
      if ((k === ' ' && !e.altKey) || k === 'F4' || (e.altKey && (k === 'ArrowDown' || k === 'ArrowUp'))) { e.preventDefault(); open(e.target) }
      // 28 Dec: Enter opens a form's list too (on a line, Enter is the next line), and ↓ a list of records: it changed the choice unseen
      else if (cur.current === e.target && (k === 'Enter' || k === 'ArrowDown')) e.preventDefault() // its list is opening: do not close it again
      else if (k === 'Enter' && !e.repeat && !e.altKey && !e.shiftKey && (e.target.hasAttribute('data-type-opens') || (!!e.target.closest('.drawer-body, .modal-body, [data-grid-keys]') && !lineOf(e.target)))) { e.preventDefault(); e.stopPropagation(); open(e.target) }
      else if (k === 'ArrowDown' && !e.altKey && !e.shiftKey && opensByTyping(e.target)) { e.preventDefault(); open(e.target) }
      // a long list (LazyOptions) is not all in the page, so a letter typed on it opens the search with that letter
      // so does a list marked data-type-opens (Add item on a document's lines: a barcode or SKU is typed or scanned into it)
      else if (k.length === 1 && !e.altKey && opensByTyping(e.target)) { e.preventDefault(); open(e.target, k) }
    }
    // the arrow keys change a closed list without opening it, so its start is noted as the cursor comes to it
    const onFocus = (e: FocusEvent) => { if (searchable(e.target)) noteStart(e.target) }
    document.addEventListener('focusin', onFocus, true)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('focusin', onFocus, true)
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('touchstart', onTouchStart, true)
      document.removeEventListener('touchend', onTouchEnd, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  // While open: a click elsewhere closes it, a scroll or resize moves it with its field, and it closes if the field goes.
  useEffect(() => {
    if (!el) return
    // 18 Dec: a press on the card of a row's record (its View details) is not "elsewhere": closing here took the row away,
    // the card with it, and View details never opened
    const onCard = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-testid="record-preview"]')
    // 23 Dec (phones): the shade behind the sheet closes the list itself, when the finger lifts. Closing here, as the finger
    // came down, took the shade away first, so the same tap also pressed what was under it (Back, and the form closed)
    const outside = (e: Event) => { if (host.contains(e.target as Node) || e.target === el || onCard(e.target)) return; close(false) }
    const move = (e: Event) => { if (e.target instanceof Node && box.current?.contains(e.target)) return; if (!el.isConnected) return close(false)
      if (e.type === 'resize') setPhone(window.matchMedia(PHONE).matches)
      tick(n => n + 1) }
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('touchstart', outside, true)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    const gone = new MutationObserver(recs => {
      if (recs.every(m => host.contains(m.target))) return
      if (!el.isConnected || el.disabled) close(false); else tick(n => n + 1) })
    gone.observe(document.body, { childList: true, subtree: true })
    return () => {
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('touchstart', outside, true)
      window.removeEventListener('scroll', move, true)
      window.removeEventListener('resize', move)
      gone.disconnect()
    }
  }, [el, close, host])

  // the search box takes the typing straight away; on a phone a short list opens without the keyboard covering it
  useEffect(() => { if (el && (!phone || el.options.length > 8)) input.current?.focus({ preventScroll: true }) }, [el, phone])

  // the list's rows are read once when it opens, and again when the page changes under it (ticks), not on every key
  const rows = useMemo(() => (el && ticks >= 0 ? readRows(el) : []), [el, ticks])
  // "+ New …" rows first, so they are never buried under a long list; then the rows that match
  const matched = useMemo(() => order(rows, q), [rows, q])
  const pinnedCount = matched.filter(r => r.pinned).length
  const shown = matched.length - pinnedCount > SHOW_AT_MOST ? matched.slice(0, pinnedCount + SHOW_AT_MOST) : matched
  const more = matched.length - shown.length
  const pickable = shown.map((r, i) => (r.disabled ? -1 : i)).filter(i => i >= 0)
  const act = Math.min(active, shown.length - 1)

  useLayoutEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [act, el, q])

  if (!el) return null

  const multi = el.hasAttribute('data-multi')
  const catHits: CatRow[] = (() => {
    const words = norm(q).split(/\s+/).filter(Boolean)
    if (!multi || !el.dataset.cats || !words.length || q.trim().length < 2) return []
    let cats: CatRow[] = []
    try { cats = JSON.parse(el.dataset.cats) as CatRow[] } catch { return [] }
    return cats.filter(c => { const hay = norm(c.label); return matches({ hay, flat: compact(hay) }, words) }).slice(0, 3)
  })()
  const openCat = (c: CatRow) => { const s = el; close(); s.dispatchEvent(new CustomEvent<string>(CATEGORY_EVENT, { detail: c.id, bubbles: true })) }
  // 26 Dec: a list of items also shows what is left of each purchase of the highlighted one: beside the list, or under its row on a phone
  const items = el.dataset.recKind === 'item' && !!readStock
  const itemOf = (r: Row | undefined) => (items && r && !r.pinned && r.value ? r.value : undefined)
  const wh = el.dataset.wh || undefined
  const batchAt = itemOf(shown[act]) ? act : shown.findIndex(r => itemOf(r))
  const batchSku = itemOf(shown[batchAt])
  const canTick = (r: Row | undefined): r is Row => !!r && multi && !r.pinned && !r.disabled && !!r.value
  const toggle = (v: string) => setPicked(p => (p.includes(v) ? p.filter(x => x !== v) : [...p, v]))
  const addPicked = (vals: string[]) => {
    if (!vals.length) return
    const s = el; close()
    s.dispatchEvent(new CustomEvent<string[]>(ADD_MANY_EVENT, { detail: vals, bubbles: true }))
  }
  const newLine = el.hasAttribute('data-new-line')
  // 1 Jan: one tap back to "All …", to the blank line or to what the list started on, however long the list is or what is typed
  const back = multi || newLine ? undefined : wayBack(rows, el.value, startOf.get(el), el.dataset.dflt)
  const leave = (way: 'back' | 'next') => { const s = el; close(); s.dispatchEvent(new CustomEvent<string>(LEAVE_EVENT, { detail: way, bubbles: true })) }
  const pick = (r: Row, scan = false) => {
    if (r.disabled) return
    // with items ticked, a tap on another row ticks it too (on a phone the tick box is small), instead of adding only that one
    if (picked.length && canTick(r)) { toggle(r.value); return }
    // what was typed goes with "+ New …", so the new record's form can start with that name
    if (scan) el.dataset.scanned = '1'; else delete el.dataset.scanned
    choose(el, r.value, r.pinned ? q.trim() : '', q.trim()); close()
  }
  const step = (dir: 1 | -1) => {
    if (!pickable.length) return
    const at = pickable.indexOf(act)
    const next = at < 0 ? (dir > 0 ? pickable[0] : pickable[pickable.length - 1]) : pickable[Math.min(pickable.length - 1, Math.max(0, at + dir))]
    setActive(next)
  }
  const onKeyDown = (e: RKeyboardEvent<HTMLInputElement>) => {
    // the drawer, popups and keyboard shortcuts underneath do not see keys typed into the search
    e.stopPropagation(); e.nativeEvent.stopImmediatePropagation()
    // 20 Dec: a Tally key (Alt+C, F5 to F9, Ctrl+A, Alt+P, F1 …) pressed with the list open did nothing, and F5 reloaded
    // the page. The list closes and the key goes to its dropdown, as if the list had not been open.
    if (isShortcut(e.nativeEvent)) { e.preventDefault(); const s = el; close(); s.dispatchEvent(copyKey(e.nativeEvent)); return }
    // data-multi: Ctrl+Space (or Insert) ticks the row, Ctrl+Enter adds every ticked item (or the row when none is), Ctrl+I opens its preview
    if (multi && ((e.ctrlKey && e.key === ' ') || e.key === 'Insert')) { e.preventDefault(); const r = shown[act]; if (canTick(r)) toggle(r.value); return }
    if (multi && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); const r = shown[act]; addPicked(picked.length ? picked : canTick(r) ? [r.value] : []); return }
    if (multi && e.ctrlKey && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); const r = shown[act]; if (canTick(r)) setInfo(i => (i === r.value ? null : r.value)); return }
    if (newLine && !picked.length && !q && ((e.key === 'Backspace' && !e.repeat) || e.key === 'Escape' || undoKey(e.nativeEvent) === 'undo' || isRemoveKey(e))) { e.preventDefault(); leave('back'); return }
    if (newLine && !picked.length && !q && !e.shiftKey && (e.key === 'Tab' || (e.key === 'Enter' && !e.repeat && act < 0))) { e.preventDefault(); leave('next'); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1) }
    else if (e.key === 'Home' && !q) { e.preventDefault(); if (pickable.length) setActive(pickable[0]) }
    else if (e.key === 'End' && !q) { e.preventDefault(); if (pickable.length) setActive(pickable[pickable.length - 1]) }
    else if (e.key === 'Enter') { e.preventDefault(); if (e.repeat) return; const r = shown[act]; if (r) pick(r, q.trim().length > 3 && typing.current > 0 && (performance.now() - typing.current) / q.trim().length < SCAN_MS) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    // Tab after typing takes the row it found, as Enter does, and goes on to the next box
    else if (e.key === 'Tab') { const r = shown[act]; if (q.trim() && !picked.length && !e.shiftKey && r && !r.pinned && !r.disabled) { if (multi) e.preventDefault(); pick(r) } else close() }
  }

  // place it under the field (or above when there is no room); on a phone it is a sheet from the bottom
  const r = el.getBoundingClientRect()
  const vw = window.innerWidth, vh = window.innerHeight
  const width = Math.min(Math.max(r.width, items ? 780 : 320), vw - 16)
  // on the new line of a document the search box lies on the line itself, so the cursor is seen where the item will be
  const over = newLine && !phone ? 9 : -4
  const below = vh - r.bottom - 8, above = r.top - 8
  const up = below < (newLine ? 260 : items ? 380 : 220) && above > below
  const maxH = Math.max(160, Math.min(items ? 480 : 380, (up ? above : below) - 4 + (over > 0 ? r.height + 9 : 0)))
  const rtl = document.documentElement.dir === 'rtl'
  const left = Math.min(Math.max(8, rtl ? r.right - width : r.left), vw - width - 8)
  // an item list keeps one height, so it does not jump as the purchases beside it change
  const style = phone ? undefined : { left, width, maxHeight: maxH, ...(items ? { height: maxH } : {}), ...(up ? { bottom: over > 0 ? vh - r.bottom - over : vh - r.top + 4 } : { top: over > 0 ? r.top - over : r.bottom + 4 }) }
  const id = 'ss-opt-'
  const label = nameOf(el)
  const heads = shown.map((row, i) => (row.group && row.group !== shown[i - 1]?.group ? row.group : null))

  return createPortal(
    <>
      {phone && <div className="ss-backdrop" onMouseDown={() => close(false)} onTouchEnd={e => { e.preventDefault(); close(false) }} />}
      <div ref={box} className={phone ? 'ss-pop ss-sheet' : up ? 'ss-pop ss-up' : 'ss-pop'} style={style} data-testid="select-search" data-rec-kind={el.dataset.recKind || undefined} data-insight={el.dataset.insight || undefined}>
        {phone && label && <div className="ss-title">{label}</div>}
        <input ref={input} className="ss-input" type="search" value={q} placeholder={t('Type to search…')} autoComplete="off" spellCheck={false} aria-label={label || t('Search the list')}
          role="combobox" aria-expanded="true" aria-controls="ss-list" aria-autocomplete="list" aria-activedescendant={shown[act] ? id + shown[act].key : undefined}
          data-testid="select-search-input" onKeyDown={onKeyDown}
          onChange={e => { if (!e.target.value) typing.current = 0; else typing.current ||= performance.now(); setQ(e.target.value); const first = order(rows, e.target.value).findIndex(x => !x.disabled && !x.pinned); setActive(Math.max(0, first)) }} />
        {back && <button type="button" className="ss-back" tabIndex={-1} onMouseDown={e => e.preventDefault()} onClick={() => { choose(el, back.value); close() }} data-testid="select-search-back">
          <RotateCcw size={14} aria-hidden /><span>{isBlankLine(back) ? t('Clear this choice') : tf('Back to {name}', { name: back.label.trim() })}</span></button>}
        {shown.some(x => x.close) && <div className="ss-close" role="status" data-testid="select-search-close">{t('No exact match for')} “{q}”. {t('Close matches')}:</div>}
        <div className="ss-cols">
        <div ref={list} id="ss-list" className="ss-list" role="listbox">
          {catHits.map(c => <button type="button" key={c.id} className="ss-cat" onMouseDown={e => e.preventDefault()} onClick={() => openCat(c)} data-testid={`ss-cat-${c.id}`}>
            <span className="ss-cat-k">{t('Category')}</span> <b>{c.label}</b> <span className="muted">· {tf(c.n === 1 ? '{n} item' : '{n} items', { n: c.n })}</span>
            <span className="ss-cat-go">{t('See all with prices and stock')} ›</span>
          </button>)}
          {shown.map((row, i) => {
            const head = heads[i]
            return <div key={row.key}>
              {head && <div className="ss-group" role="presentation">{head}</div>}
              {(() => {
                const opt = <div id={id + row.key} role="option" aria-selected={row.selected} aria-disabled={row.disabled || undefined} data-active={i === act} data-rec-value={row.pinned || !row.value ? undefined : row.value}
                  className={['ss-opt', row.selected && 'sel', row.disabled && 'off', row.pinned && 'act', i === act && 'hl', row.group && 'in'].filter(Boolean).join(' ')}
                  onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (!row.disabled && i !== act) setActive(i) }} onClick={() => pick(row)}>
                  {(() => { const sku = itemOf(row), stock = sku ? readStock?.(sku, wh) : null; return sku && stock ? <ItemRow label={row.label} value={sku} stock={stock} wh={wh} /> : row.label || ' ' })()}
                </div>
                if (!canTick(row)) return opt
                const on = picked.includes(row.value), open = info === row.value
                return <>
                  <div className={['ss-mrow', on && 'on'].filter(Boolean).join(' ')} data-testid={`ss-row-${row.value}`}>
                    <button type="button" role="checkbox" aria-checked={on} className="ss-tick" tabIndex={-1} aria-label={`${t('Select')} ${row.label}`}
                      onMouseDown={e => e.preventDefault()} onClick={() => { setActive(i); toggle(row.value) }} data-testid={`ss-tick-${row.value}`}>{on ? '✓' : ''}</button>
                    {opt}
                    <button type="button" className="ss-info" tabIndex={-1} aria-expanded={open} aria-label={`${t('Details of')} ${row.label}`} title={t('Details (Ctrl+I)')}
                      onMouseDown={e => e.preventDefault()} onClick={() => { setActive(i); setInfo(open ? null : row.value) }} data-testid={`ss-info-${row.value}`}>i</button>
                  </div>
                  {open && <div className="ss-preview" data-testid={`ss-preview-${row.value}`}>
                    <div ref={b => { if (b) setRowPreview({ el: b, sku: row.value, insight: el.dataset.insight || undefined }) }} />
                  </div>}
                </>
              })()}
              {phone && i === batchAt && batchSku && <div className="ss-under" data-testid="ss-batches" ref={b => { if (b) batchSlot.set({ el: b, sku: batchSku, wh }) }} />}
            </div>
          })}
          {!shown.some(x => !x.pinned) && <div className="ss-none" data-testid="select-search-none">{t('No match for')} “{q}”</div>}
          {more > 0 && <div className="ss-none" data-testid="select-search-more">{tf('{n} more. Type to narrow the list.', { n: more.toLocaleString('en-US') })}</div>}
        </div>
        {items && !phone && <div className="ss-side" data-testid="ss-side" onMouseDown={e => { if (!(e.target as Element).closest('a, button')) e.preventDefault() }}>
          {batchSku ? <div data-testid="ss-batches" ref={b => { if (b) batchSlot.set({ el: b, sku: batchSku, wh }) }} /> : null}
          <div className="ss-side-card" data-testid="ss-side-card" />
        </div>}
        </div>
        {multi && (() => {
          const tickable = shown.filter(canTick).map(r => r.value)
          const allOn = tickable.length > 0 && tickable.every(v => picked.includes(v))
          return <div className="ss-multi" data-testid="ss-multi-bar">
            {picked.length
              ? <span className="ss-multi-n" data-testid="ss-multi-count">{tf(picked.length === 1 ? '{n} item selected' : '{n} items selected', { n: picked.length })}</span>
              : <span className="ss-multi-hint" data-testid="ss-multi-hint">{t('Tick items to add several at once. i shows details.')}</span>}
            {tickable.length > 1 && tickable.length <= 50 && <button type="button" className="link small" onMouseDown={e => e.preventDefault()}
              onClick={() => setPicked(p => (allOn ? p.filter(v => !tickable.includes(v)) : [...p, ...tickable.filter(v => !p.includes(v))]))} data-testid="ss-select-all">{t(allOn ? 'Clear shown' : 'Select all shown')}</button>}
            {picked.length > 0 && <button type="button" className="ss-add-many" onMouseDown={e => e.preventDefault()} onClick={() => addPicked(picked)} data-testid="ss-add-many">
              {tf(picked.length === 1 ? 'Add {n} item' : 'Add {n} items', { n: picked.length })}</button>}
          </div>
        })()}
      </div>
    </>, host)
}
