import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { t, tf } from '../lib/i18n'
import { LAZY_MARK, lazyListOf } from '../lib/lazyList'
import { compact, wordFound } from '../lib/searchWords'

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
  /** the option's own search words (data-keys: an item's SKU and barcodes), lower case: one typed in full puts the row first */ keys: string[] }

const PHONE = '(max-width: 700px), (pointer: coarse)'
const searchable = (el: EventTarget | null): el is HTMLSelectElement =>
  el instanceof HTMLSelectElement && !el.disabled && !el.multiple && el.size <= 1 && !el.hasAttribute('data-nosearch')

/** "+ New customer…" and similar action rows stay in view whatever is typed, so adding a record is always one click away. */
const isAction = (o: HTMLOptionElement) => o.value === '__new__' || /^\+\s/.test(o.text.trim())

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
  const hits = rows.filter(r => !r.pinned && matches(r, words))
  // a barcode or SKU typed in full (a scanner types it and presses Enter) puts its own row first, so Enter adds that one
  const whole = words.length === 1 ? words[0] : ''
  const exact = whole ? hits.filter(r => r.keys.includes(whole)) : []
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

/** Sets the select's value the way a person picking from the list would, so React and any listener see a normal change. */
function choose(el: HTMLSelectElement, value: string, typed = '', searched = '') {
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

export function SelectSearch() {
  const [el, setEl] = useState<HTMLSelectElement | null>(null)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [ticks, tick] = useState(0)
  const [phone, setPhone] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  const cur = useRef<HTMLSelectElement | null>(null)
  useLayoutEffect(() => { cur.current = el }, [el])
  const open = useCallback((s: HTMLSelectElement, typed = '') => {
    if (cur.current === s) { setEl(null); return } // a second click on the same field closes its list, as before
    cur.current = s // at once, so the next keys typed (a scanner's) go into this search, not a second one
    setPhone(window.matchMedia(PHONE).matches)
    setQ(typed)
    const rows = order(readRows(s), typed)
    // Add item opened by typing: the first row that matches is the one Enter picks
    const sel = typed && s.hasAttribute('data-type-opens') ? -1 : rows.findIndex(r => r.selected && !r.pinned)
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
      if (cur.current === e.target && k.length === 1 && !e.altKey) { e.preventDefault(); setQ(v => v + k); return }
      if ((k === ' ' && !e.altKey) || k === 'F4' || (e.altKey && (k === 'ArrowDown' || k === 'ArrowUp'))) { e.preventDefault(); open(e.target) }
      // a long list (LazyOptions) is not all in the page, so a letter typed on it opens the search with that letter
      // so does a list marked data-type-opens (Add item on a document's lines: a barcode or SKU is typed or scanned into it)
      else if (k.length === 1 && !e.altKey && (lazyListOf(e.target) || e.target.hasAttribute('data-type-opens'))) { e.preventDefault(); open(e.target, k) }
    }
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    document.addEventListener('keydown', onKey, true)
    return () => {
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
    const outside = (e: Event) => { if (box.current?.contains(e.target as Node) || e.target === el || onCard(e.target)) return; close(false) }
    const move = (e: Event) => { if (box.current?.contains(e.target as Node)) return; if (!el.isConnected) close(false); else tick(n => n + 1) }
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

  const pick = (r: Row) => {
    if (r.disabled) return
    // what was typed goes with "+ New …", so the new record's form can start with that name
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
    if (e.key === 'ArrowDown') { e.preventDefault(); step(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1) }
    else if (e.key === 'Home' && !q) { e.preventDefault(); if (pickable.length) setActive(pickable[0]) }
    else if (e.key === 'End' && !q) { e.preventDefault(); if (pickable.length) setActive(pickable[pickable.length - 1]) }
    else if (e.key === 'Enter') { e.preventDefault(); const r = shown[act]; if (r) pick(r) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Tab') { close() }
  }

  // place it under the field (or above when there is no room); on a phone it is a sheet from the bottom
  const r = el.getBoundingClientRect()
  const vw = window.innerWidth, vh = window.innerHeight
  const width = Math.min(Math.max(r.width, 320), vw - 16)
  const below = vh - r.bottom - 8, above = r.top - 8
  const up = below < 220 && above > below
  const maxH = Math.max(160, Math.min(380, (up ? above : below) - 4))
  const rtl = document.documentElement.dir === 'rtl'
  const left = Math.min(Math.max(8, rtl ? r.right - width : r.left), vw - width - 8)
  const style = phone ? undefined : { left, width, maxHeight: maxH, ...(up ? { bottom: vh - r.top + 4 } : { top: r.bottom + 4 }) }
  const id = 'ss-opt-'
  const label = nameOf(el)
  const heads = shown.map((row, i) => (row.group && row.group !== shown[i - 1]?.group ? row.group : null))

  return createPortal(
    <>
      {phone && <div className="ss-backdrop" onMouseDown={() => close(false)} onTouchEnd={e => { e.preventDefault(); close(false) }} />}
      <div ref={box} className={phone ? 'ss-pop ss-sheet' : 'ss-pop'} style={style} data-testid="select-search" data-rec-kind={el.dataset.recKind || undefined}>
        {phone && label && <div className="ss-title">{label}</div>}
        <input ref={input} className="ss-input" type="search" value={q} placeholder={t('Type to search…')} autoComplete="off" spellCheck={false} aria-label={label || t('Search the list')}
          role="combobox" aria-expanded="true" aria-controls="ss-list" aria-autocomplete="list" aria-activedescendant={shown[act] ? id + shown[act].key : undefined}
          data-testid="select-search-input" onKeyDown={onKeyDown}
          onChange={e => { setQ(e.target.value); const first = order(rows, e.target.value).findIndex(x => !x.disabled && !x.pinned); setActive(Math.max(0, first)) }} />
        <div ref={list} id="ss-list" className="ss-list" role="listbox">
          {shown.map((row, i) => {
            const head = heads[i]
            return <div key={row.key}>
              {head && <div className="ss-group" role="presentation">{head}</div>}
              <div id={id + row.key} role="option" aria-selected={row.selected} aria-disabled={row.disabled || undefined} data-active={i === act} data-rec-value={row.pinned || !row.value ? undefined : row.value}
                className={['ss-opt', row.selected && 'sel', row.disabled && 'off', row.pinned && 'act', i === act && 'hl', row.group && 'in'].filter(Boolean).join(' ')}
                onMouseDown={e => e.preventDefault()} onMouseMove={() => { if (!row.disabled && i !== act) setActive(i) }} onClick={() => pick(row)}>
                {row.label || ' '}
              </div>
            </div>
          })}
          {!shown.some(x => !x.pinned) && <div className="ss-none" data-testid="select-search-none">{t('No match for')} “{q}”</div>}
          {more > 0 && <div className="ss-none" data-testid="select-search-more">{tf('{n} more. Type to narrow the list.', { n: more.toLocaleString('en-US') })}</div>}
        </div>
      </div>
    </>, host)
}
