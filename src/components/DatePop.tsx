/* 1 Jan (client): "cant see calender". The browser opens its own calendar under a date box, and nothing on a page can move it: in the bar at the
   bottom of a report it fell off the screen. On a computer every date box now opens this calendar: under the box when there is room, above it when
   there is not, and always whole inside the window. The box itself stays the browser's, so a date is still typed as before. Phones and tablets
   keep their own calendar, which the device places itself. One host stands in App; no date box has to ask for it. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as Key } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { addMonths, monthDays, popPlace, weekday } from '../lib/calendar'
import { getLang, t, tAttr } from '../lib/i18n'
import { addDays, cx, fmtDate, monthName, today } from '../lib/util'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const mouse = () => matchMedia('(hover: hover) and (pointer: fine)').matches
const dateBox = (e: Event) => { const x = e.target; return x instanceof HTMLInputElement && x.type === 'date' && !x.disabled && !x.readOnly ? x : null }
/** Puts a date in the box as typing it would, so the screen that owns the box hears of it. */
function put(box: HTMLInputElement, v: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, v)
  for (const k of ['input', 'change']) box.dispatchEvent(new Event(k, { bubbles: true }))
}

export function DatePopHost() {
  const [open, setOpen] = useState<{ box: HTMLInputElement; keys: boolean } | null>(null)
  const now = useRef(open)
  useLayoutEffect(() => { now.current = open })
  const close = useCallback(() => setOpen(null), [])
  useEffect(() => {
    // the click that would open the browser's own calendar opens this one
    const click = (e: MouseEvent) => {
      const box = dateBox(e); if (!box || !mouse()) return
      const r = box.getBoundingClientRect(), on = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
      e.preventDefault()
      // a click on the words beside the box only puts the cursor in it
      if (on) setOpen(was => (was?.box === box ? was : { box, keys: false })); else box.focus()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && now.current) { e.preventDefault(); e.stopImmediatePropagation(); now.current.box.focus(); close(); return }
      const box = dateBox(e); if (!box) return
      if (mouse() && (e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowDown'))) { e.preventDefault(); setOpen({ box, keys: true }) }
      else if (e.key === 'Tab' || e.key === 'Enter') close()
    }
    addEventListener('click', click, true); addEventListener('keydown', key, true)
    return () => { removeEventListener('click', click, true); removeEventListener('keydown', key, true) }
  }, [close])
  return open && <DatePop key={open.keys ? 'keys' : 'mouse'} box={open.box} keys={open.keys} onClose={close} />
}

function DatePop({ box, keys, onClose }: { box: HTMLInputElement; keys: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [value, setValue] = useState(box.value)
  const [at, setAt] = useState(box.value || (box.max && box.max < today() ? box.max : box.min > today() ? box.min : today()))
  const [move, setMove] = useState(keys)
  // inside the popup the box stands in, so that popup does not take a click here for a click outside it
  const [home] = useState(() => box.closest<HTMLElement>('.popover, .modal, .drawer') ?? document.body)
  const ok = (d: string) => (!box.min || d >= box.min) && (!box.max || d <= box.max)

  useLayoutEffect(() => {
    const pop = ref.current!
    // over everything, whatever the box stands in
    if (pop.showPopover) { pop.popover = 'manual'; pop.showPopover() }
    const place = () => {
      const r = box.getBoundingClientRect()
      if (!box.isConnected || !r.width) { onClose(); return }
      const p = popPlace(r, { width: pop.offsetWidth, height: pop.offsetHeight }, { width: document.documentElement.clientWidth, height: innerHeight }, getComputedStyle(box).direction === 'rtl')
      pop.style.left = `${p.left}px`; pop.style.top = `${p.top}px`
    }
    place()
    const size = new ResizeObserver(place); size.observe(pop); size.observe(box)
    const out = (e: Event) => { const n = e.target as Node; if (n !== box && !pop.contains(n)) onClose() }
    const typed = () => { setValue(box.value); if (box.value) setAt(box.value) }
    addEventListener('scroll', place, true); addEventListener('resize', place); addEventListener('hashchange', onClose); addEventListener('pointerdown', out, true); addEventListener('focusin', out, true); box.addEventListener('input', typed)
    return () => { size.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place); removeEventListener('hashchange', onClose); removeEventListener('pointerdown', out, true); removeEventListener('focusin', out, true); box.removeEventListener('input', typed) }
  }, [box, onClose])
  useEffect(() => { if (move) ref.current?.querySelector<HTMLElement>('[tabindex="0"][data-day]')?.focus() }, [move, at])

  const pick = (v: string) => { box.focus(); if (v !== box.value) put(box, v); onClose() }
  const steps: Record<string, () => string> = {
    ArrowLeft: () => addDays(at, getLang() === 'ar' ? 1 : -1), ArrowRight: () => addDays(at, getLang() === 'ar' ? -1 : 1), ArrowUp: () => addDays(at, -7), ArrowDown: () => addDays(at, 7),
    PageUp: () => addMonths(at, -1), PageDown: () => addMonths(at, 1), Home: () => addDays(at, -weekday(at)), End: () => addDays(at, 6 - weekday(at)),
  }
  const onKey = (e: Key) => { const go = steps[e.key]; if (go && (e.target as HTMLElement).dataset.day) { e.preventDefault(); setMove(true); setAt(go()) } }
  const ar = getLang() === 'ar', [Back, On, Back12, On12] = ar ? [ChevronRight, ChevronLeft, ChevronsRight, ChevronsLeft] : [ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight]
  const turn = (n: number, label: string, Icon: typeof Back, id: string) => <button type="button" className="dp-turn" aria-label={tAttr(label)} title={tAttr(label)} onClick={() => { setMove(false); setAt(addMonths(at, n)) }} data-testid={`dp-${id}`}><Icon size={16} aria-hidden /></button>
  return createPortal(
    // the cursor stays in the box while the mouse is used here
    <div ref={ref} className="date-pop" role="dialog" aria-label={t('Calendar')} dir={ar ? 'rtl' : 'ltr'} onMouseDown={e => e.preventDefault()} onClick={e => { e.preventDefault(); e.stopPropagation() }} onKeyDown={onKey} data-testid="date-pop">
      <div className="dp-head">{turn(-12, 'Previous year', Back12, 'year-back')}{turn(-1, 'Previous month', Back, 'back')}
        <b aria-live="polite" data-testid="dp-title">{monthName(Number(at.slice(5, 7)) - 1)} {at.slice(0, 4)}</b>
        {turn(1, 'Next month', On, 'on')}{turn(12, 'Next year', On12, 'year-on')}</div>
      <div className="dp-grid">
        {DAYS.map(d => <span key={d} className="dp-dow" title={t(d)}>{ar ? t(d).replace(/^ال/, '').slice(0, 1) : d.slice(0, 2)}</span>)}
        {monthDays(at).map(d => <button key={d} type="button" disabled={!ok(d)} tabIndex={d === at ? 0 : -1} data-day={d} className={cx('dp-day', d.slice(0, 7) !== at.slice(0, 7) && 'dp-out', d === today() && 'dp-today', d === value && 'dp-on')}
          aria-label={fmtDate(d)} aria-pressed={d === value} onClick={() => pick(d)}>{Number(d.slice(8))}</button>)}
      </div>
      <div className="dp-foot">{!box.required && !box.closest('label, .field')?.querySelector('.field-req') && value ? <button type="button" className="link small" onClick={() => pick('')} data-testid="dp-clear">{t('Clear')}</button> : <span />}
        <button type="button" className="link small" disabled={!ok(today())} onClick={() => pick(today())} data-testid="dp-today">{t('Today')}</button></div>
    </div>, home)
}
