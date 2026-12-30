import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp } from 'lucide-react'
import { fieldHelp, helpKey } from '../lib/help/fields'
import { columnHelp } from '../lib/help/columns'
import { t } from '../lib/i18n'

/* BR-51 field help. One small ? beside a field's name opens a short description of the field: by pointing at it with
   the mouse, by tapping it on a phone, or with F1 (or Ctrl+/) from the keyboard while the cursor is in the field. The
   same words are read out by screen readers when the field gets focus (aria-describedby). Column headings of tables
   get the same help from the one registry (src/lib/help/fields.ts), without an icon of their own: point at the
   heading, long-press it on a phone, or press F1 in a box of that column. One bubble shows at a time. */

interface Tip { anchor: HTMLElement; title: string; text: string; pinned: boolean; key: string }
let tip: Tip | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
function showFieldHelp(anchor: HTMLElement, title: string, text: string, pinned: boolean, key = helpKey(title)) {
  tip = { anchor, title, text, pinned, key }; emit()
}
function hideFieldHelp(onlyIfUnpinned = false) {
  if (!tip || (onlyIfUnpinned && tip.pinned)) return
  tip = null; emit()
}

/** The ? beside a field name. Not a tab stop (a form would need twice the Tab presses): the keyboard reaches it with F1. */
export function FieldHelp({ label, text, hkey }: { label: string; text: string; hkey: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const id = useId()
  const timer = useRef<number>(0)
  const [open, setOpen] = useState(false)
  useEffect(() => subscribe(() => setOpen(tip?.anchor === ref.current)), [])
  // the field's own box is described by the help, so a screen reader reads it on focus
  useEffect(() => {
    const field = ref.current?.closest('.field, fieldset, .ctx-sel')
    const c = field?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, [role="combobox"], [contenteditable="true"]')
    if (!c) return
    const was = c.getAttribute('aria-describedby') ?? ''
    if (!was.split(' ').includes(id)) c.setAttribute('aria-describedby', `${was} ${id}`.trim())
    return () => { const now = (c.getAttribute('aria-describedby') ?? '').split(' ').filter(x => x && x !== id).join(' '); if (now) c.setAttribute('aria-describedby', now); else c.removeAttribute('aria-describedby') }
  }, [id])
  useEffect(() => () => { window.clearTimeout(timer.current); if (tip?.anchor === ref.current) hideFieldHelp() }, [])
  const show = (pinned: boolean) => { if (ref.current) showFieldHelp(ref.current, label, text, pinned, hkey) }
  return <>
    {/* hidden from screen readers, which get the same words through the box's description; inside the <label> a
        name or role here would become part of the box's own name */}
    <span ref={ref} className={open ? 'fh on' : 'fh'} aria-hidden="true" data-help={hkey} data-testid="field-help"
      onPointerEnter={e => { if (e.pointerType === 'mouse') { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (!tip?.pinned) show(false) }, 250) } }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') { window.clearTimeout(timer.current); hideFieldHelp(true) } }}
      // inside a <label> a click would also move the cursor into the box or tick the checkbox: the ? only shows help
      onMouseDown={e => e.preventDefault()}
      onClick={e => { e.preventDefault(); e.stopPropagation(); if (open && tip?.pinned) hideFieldHelp(); else show(true) }}
    ><CircleHelp size={13} aria-hidden /></span>
    {createPortal(<span id={id}>{t(text)}</span>, descBox())}
  </>
}

/* One hidden box holds every field's description: a screen reader still reads hidden text named by
   aria-describedby, and no description can show or be picked up as loose text on the page. */
function descBox() {
  let box = document.getElementById('field-help-descriptions')
  if (!box) { box = document.createElement('div'); box.id = 'field-help-descriptions'; box.hidden = true; document.body.appendChild(box) }
  return box
}

/** A field name written by hand (a <span className="field-label"> outside <Field>), with its help. */
export function FieldLabel({ text, help, id, as = 'span', required }: { text: string; help?: string; id?: string; as?: 'span' | 'legend'; required?: boolean }) {
  const h = help ? { key: id ?? helpKey(text), text: help } : fieldHelp(text, id)
  const Tag = as
  return <Tag className="field-label">{t(text)}{required && <span className="field-req" aria-hidden="true" title={t('Required')}> *</span>}{h && <FieldHelp label={t(text)} text={h.text} hkey={h.key} />}</Tag>
}

/** The bubble, mounted once for the whole app, and the keyboard, column-heading and touch handling around it. */
export function FieldHelpHost() {
  const cur = useSyncExternalStore(subscribe, () => tip)
  const pop = useRef<HTMLDivElement>(null)
  const [placed, setPos] = useState<{ anchor: HTMLElement; left: number; top: number; above: boolean } | null>(null)
  const pos = placed && placed.anchor === cur?.anchor ? placed : null

  useEffect(() => {
    if (!cur) return
    const place = () => {
      if (!cur.anchor.isConnected) { hideFieldHelp(); return }
      const r = cur.anchor.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 16)
      const h = pop.current?.offsetHeight ?? 80
      const above = r.bottom + 8 + h > window.innerHeight && r.top - 8 - h > 0
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))
      setPos({ anchor: cur.anchor, left, top: above ? r.top - 8 - h : r.bottom + 8, above })
    }
    const raf = requestAnimationFrame(place)
    const off = () => hideFieldHelp()
    window.addEventListener('resize', off)
    window.addEventListener('scroll', place, true)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', off); window.removeEventListener('scroll', place, true) }
  }, [cur])

  useEffect(() => {
    // a tap or click anywhere else closes a bubble opened by tap or F1
    const down = (e: PointerEvent) => { const el = e.target as HTMLElement; if (tip && !pop.current?.contains(el) && !tip.anchor.contains(el)) hideFieldHelp() }
    // F1 or Ctrl+/ in a field, or in a box of a table column, opens its help; Esc closes the bubble before anything else
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && tip) { e.preventDefault(); e.stopImmediatePropagation(); const back = tip.pinned ? tip.anchor.closest('.field, fieldset, .ctx-sel')?.querySelector<HTMLElement>('input, select, textarea, [contenteditable="true"]') : null; hideFieldHelp(); back?.focus(); return }
      if (!(e.key === 'F1' || (e.key === '/' && (e.ctrlKey || e.metaKey)))) return
      const el = document.activeElement as HTMLElement | null
      if (!el || el === document.body) return
      const icon = el.closest('.field, fieldset, .ctx-sel')?.querySelector<HTMLElement>('.fh')
      if (icon) { e.preventDefault(); e.stopImmediatePropagation(); if (tip?.anchor === icon) hideFieldHelp(); else icon.click(); return }
      const th = el.closest<HTMLElement>(MARKED) ?? headingOf(el) ?? termOf(el)
      if (th) { e.preventDefault(); e.stopImmediatePropagation(); showHeading(th, true) }
    }
    // column headings: point with the mouse, or press and hold on a touch screen (a tap still sorts)
    let hover = 0, hold = 0, heldT = 0, held = false
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const th = (e.target as HTMLElement).closest?.<HTMLElement>(MARKED)
      window.clearTimeout(hover)
      if (!th) { if (tip && !tip.pinned && tip.anchor.matches(MARKED)) hideFieldHelp(); return }
      if (tip?.anchor === th) return
      hover = window.setTimeout(() => { if (!tip?.pinned) showHeading(th, false) }, 600)
    }
    const press = (e: PointerEvent) => {
      // every new press starts clean, wherever it lands, so a hold that gave no click never takes the next tap (23 Dec)
      held = false; window.clearTimeout(heldT)
      if (e.pointerType === 'mouse') return
      const th = (e.target as HTMLElement).closest?.<HTMLElement>(MARKED)
      if (!th) return
      window.clearTimeout(hold)
      hold = window.setTimeout(() => { held = true; showHeading(th, true) }, 500)
    }
    const lift = (e: PointerEvent) => {
      window.clearTimeout(hold)
      if (e.type === 'pointercancel') held = false
      else if (held) { window.clearTimeout(heldT); heldT = window.setTimeout(() => { held = false }, 400) }
    }
    // after a long press the tap that follows must not sort the column
    const click = (e: MouseEvent) => {
      if (held) { held = false; e.preventDefault(); e.stopPropagation(); return }
      // a name in a document's paper header is not a button: a click or tap on it shows its help
      const term = (e.target as HTMLElement).closest?.<HTMLElement>('dt[data-fh], .paper-lbl[data-fh]')
      if (term) { if (tip?.anchor === term && tip.pinned) hideFieldHelp(); else showHeading(term, true) }
    }
    document.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', press)
    document.addEventListener('pointerup', lift); document.addEventListener('pointercancel', lift)
    document.addEventListener('click', click, true)
    // mark the headings that have help, so they show it is there (a dotted underline) and screen readers get it
    let queued = 0
    const mark = () => { queued = 0; for (const th of document.querySelectorAll<HTMLElement>(HEADINGS)) if (!th.dataset.fhSeen) markHeading(th) }
    const mo = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(mark) })
    mo.observe(document.body, { childList: true, subtree: true, characterData: true })
    mark()
    return () => {
      document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerover', over); document.removeEventListener('pointerdown', press)
      document.removeEventListener('pointerup', lift); document.removeEventListener('pointercancel', lift)
      document.removeEventListener('click', click, true); window.clearTimeout(hold); window.clearTimeout(heldT); mo.disconnect(); cancelAnimationFrame(queued)
    }
  }, [])

  if (!cur) return null
  return createPortal(
    <div ref={pop} className={`fh-pop${pos?.above ? ' above' : ''}`} role="tooltip" data-testid="field-help-pop" data-help={cur.key}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden', left: 0, top: 0 }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') hideFieldHelp(true) }}>
      <b className="fh-title">{t(cur.title)}</b>
      <span className="fh-text">{t(cur.text)}</span>
      {cur.pinned && <span className="fh-keys">{t('Esc to close')}</span>}
    </div>, document.body)
}

/** Names drawn without <Field> that get help from the registry by their words: table column headings, and the
 *  names in the header of a document drawn as paper (Bill to, Ship from, Salesman on the sales order). */
// round 12: the label of a figure card on a report gets the same help as its column (UAT 15 Dec)
const HEADINGS = 'thead th, .paper dt, .paper .paper-lbl, .rx-kpi-label'
const MARKED = 'th[data-fh], dt[data-fh], .paper-lbl[data-fh], .rx-kpi-label[data-fh]'
/** The name over a box in a document's paper header, for F1 from inside it. */
function termOf(el: HTMLElement): HTMLElement | null {
  const dd = el.closest('dd')
  const dt = dd?.previousElementSibling
  if (dt?.tagName === 'DT' && (dt as HTMLElement).dataset.fh) return dt as HTMLElement
  const lbl = el.closest('.paper-bill')?.querySelector<HTMLElement>('.paper-lbl[data-fh]')
  return lbl ?? null
}
/** The heading's words without a sort arrow or a filter count. */
const headingText = (th: HTMLElement) => (th.dataset.label ?? th.textContent ?? '').replace(/[▲▼↑↓⇅]/g, '').trim()
function markHeading(th: HTMLElement) {
  th.dataset.fhSeen = '1'
  const name = headingText(th)
  const h = name ? fieldHelp(name) ?? columnHelp(name) : null
  if (!h) return
  th.dataset.fh = h.key
  // a screen reader reads the description with the heading, or with the box under a name in a paper header
  if (!th.getAttribute('aria-description')) th.setAttribute('aria-description', t(h.text))
  const box = th.tagName === 'DT' ? th.nextElementSibling?.querySelector<HTMLElement>('input, select, textarea')
    : th.classList.contains('paper-lbl') ? th.parentElement?.querySelector<HTMLElement>('input, select, textarea') : null
  if (box && !box.getAttribute('aria-description')) box.setAttribute('aria-description', t(h.text))
}
function showHeading(th: HTMLElement, pinned: boolean) {
  const name = headingText(th), h = fieldHelp(name) ?? columnHelp(name)
  if (h) showFieldHelp(th, name, h.text, pinned, h.key)
}
/** The column heading over a box in a table body, for F1 from inside a grid. */
function headingOf(el: HTMLElement): HTMLElement | null {
  const td = el.closest('td'), table = td?.closest('table')
  if (!td || !table) return null
  const row = td.parentElement as HTMLTableRowElement
  let col = 0
  for (const c of Array.from(row.cells)) { if (c === td) break; col += c.colSpan || 1 }
  const head = table.tHead?.rows[table.tHead.rows.length - 1]
  if (!head) return null
  let at = 0
  for (const c of Array.from(head.cells)) { if (at === col) return c.dataset.fh ? c : null; at += c.colSpan || 1; if (at > col) return null }
  return null
}
