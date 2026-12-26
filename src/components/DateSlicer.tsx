import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import './dateSlicer.css'
import { dayAt, ends, firstDay, monthStep, move, share, spanFor, type Part, type Picked } from '../lib/dateSlicer'
import { t } from '../lib/i18n'
import { useApp } from '../lib/store'
import { cx, daysBetween, fmtDate, today } from '../lib/util'

/**
 * The date slider beside every From and To (26 Dec, the user's ask: like the Power BI date slicer). Drag either end, or
 * drag the bar between them to move the whole period. The date boxes stay; both always show the same dates. The screen
 * reads its figures again when the handle is let go, not on every pixel. Leave `to` out for a single "As of" date.
 */
export function DateSlicer({ from, to, onChange, min, max, since, testid = 'date-slicer' }: {
  from: string; to?: string; onChange: (from: string, to: string) => void
  /** The days it spans; unset, from the year of the first document to today. */ min?: string; max?: string
  /** A single date that starts the period ("From" with no "To"): the bar runs on from it. */ since?: boolean; testid?: string
}) {
  const { idx } = useApp()
  const single = to === undefined
  const given: Picked = { from, to: single ? from : to }
  const span = spanFor(min || firstDay(idx.data, today()), max || today(), given)
  const [draft, setDraft] = useState<Picked | null>(null)
  const shown = draft ?? ends(given, span)
  const track = useRef<HTMLDivElement>(null), first = useRef<HTMLSpanElement>(null), last = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ part: Part | null; x: number; start: Picked; now: Picked } | null>(null)
  const typing = useRef<{ timer: number; now: Picked } | null>(null)

  const done = (p: Picked) => {
    setDraft(null)
    const was = ends(given, span)
    if (p.from === was.from && p.to === was.to) return
    // an end that was not moved goes back as it came, so one left open stays open
    const inOrder = !from || !to || from <= to
    onChange(inOrder && p.from === was.from ? from : p.from, single ? p.from : inOrder && p.to === was.to ? to : p.to)
  }
  const flush = useRef(() => {})
  useEffect(() => { flush.current = () => { const k = typing.current; if (k) { clearTimeout(k.timer); typing.current = null; done(k.now) } } })
  useEffect(() => () => { if (typing.current) clearTimeout(typing.current.timer) }, [])

  /** How far along the slider a pointer is, 0 to 1, from the right in Arabic. */
  const at = (x: number) => { const r = track.current!.getBoundingClientRect(), a = (x - r.left) / (r.width || 1); return getComputedStyle(track.current!).direction === 'rtl' ? 1 - a : a }
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current) return
    flush.current()
    e.preventDefault()
    track.current!.setPointerCapture(e.pointerId)
    const px = track.current!.getBoundingClientRect().width || 1, a = at(e.clientX), lo = share(shown.from, span), hi = share(shown.to, span)
    let part: Part | null, now = shown
    // on a phone the two handles stand outside the period, so the side touched says which is meant
    const outside = !single && matchMedia('(max-width: 760px)').matches
    if (single) { part = 'both'; const day = dayAt(a, span); if (Math.abs(a - lo) * px > 14) now = { from: day, to: day } }
    else if ((a - lo) * px > 7 && (hi - a) * px > 7) part = 'both'
    else if (outside) {
      part = a - lo < hi - a ? 'from' : 'to'
      if ((part === 'from' ? lo - a : a - hi) * px > 30) now = { ...shown, [part]: dayAt(a, span) }
    } else {
      // both handles on one day: the first move says which one is meant
      part = (hi - lo) * px < 1 && Math.abs(a - lo) * px <= 14 ? null : Math.abs(a - lo) <= Math.abs(a - hi) ? 'from' : 'to'
      if (part && Math.min(Math.abs(a - lo), Math.abs(a - hi)) * px > 14) now = { ...shown, [part]: dayAt(a, span) }
    }
    drag.current = { part, x: a, start: now, now }
    ;(part === 'to' ? last : first).current?.focus({ preventScroll: true })
    setDraft(now)
  }
  const slide = (e: PointerEvent) => {
    const d = drag.current; if (!d) return
    const by = Math.round((at(e.clientX) - d.x) * daysBetween(span.min, span.max))
    if (!d.part) { if (!by) return; d.part = by < 0 ? 'from' : 'to'; if (by > 0) last.current?.focus({ preventScroll: true }) }
    d.now = move(d.start, d.part, by, span)
    setDraft(d.now)
  }
  const up = () => { const d = drag.current; drag.current = null; if (d) done(d.now) }
  const cancel = () => { drag.current = null; setDraft(null) }

  const key = (part: Part) => (e: KeyboardEvent) => {
    if (e.key === 'Escape' && drag.current) { e.stopPropagation(); cancel(); return }
    const now = typing.current?.now ?? shown, day = part === 'to' ? now.to : now.from
    const fwd = getComputedStyle(track.current!).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight', back = fwd === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft'
    const by = e.key === fwd || e.key === 'ArrowUp' ? 1 : e.key === back || e.key === 'ArrowDown' ? -1
      : e.key === 'PageUp' ? monthStep(day, 1) : e.key === 'PageDown' ? monthStep(day, -1)
      : e.key === 'Home' ? daysBetween(day, span.min) : e.key === 'End' ? daysBetween(day, span.max) : null
    if (by === null) return
    e.preventDefault()
    const next = move(now, part, by, span)
    if (typing.current) clearTimeout(typing.current.timer)
    typing.current = { now: next, timer: window.setTimeout(() => flush.current(), 400) }
    setDraft(next)
  }
  const handle = (part: Part, label: string) => {
    const day = part === 'to' ? shown.to : shown.from
    return <span ref={part === 'to' ? last : first} role="slider" tabIndex={0} className={cx('ds-handle', part === 'from' && 'ds-start', part === 'to' && 'ds-end')} style={{ insetInlineStart: `${share(day, span) * 100}%` }}
      aria-label={t(label)} aria-valuemin={0} aria-valuemax={daysBetween(span.min, span.max)} aria-valuenow={daysBetween(span.min, day)} aria-valuetext={fmtDate(day)}
      onKeyDown={key(part)} onBlur={() => flush.current()} data-testid={`${testid}-${single ? 'day' : part}`} />
  }
  const lo = share(shown.from, span) * 100, hi = share(shown.to, span) * 100
  return <div className={cx('date-slicer', !single && 'ds-two', draft && 'ds-moving')} role="group" aria-label={t('Date slider')} data-testid={testid}>
    <span className="ds-days" aria-hidden><span>{fmtDate(shown.from)}</span>{!single && <span>{fmtDate(shown.to)}</span>}</span>
    <div className="ds-hit" onPointerDown={down} onPointerMove={slide} onPointerUp={up} onPointerCancel={cancel} title={t(single ? 'Drag to change the date' : 'Drag an end, or drag the bar to move the whole period')}>
      <div className="ds-track" ref={track}>
        <span className="ds-fill" style={single && !since ? { insetInlineStart: 0, width: `${lo}%` } : { insetInlineStart: `${lo}%`, width: `${(since ? 100 : hi) - lo}%` }} />
        {single ? handle('both', 'Drag the date') : <>{handle('from', 'Drag the start date')}{handle('to', 'Drag the end date')}</>}
      </div>
    </div>
  </div>
}
