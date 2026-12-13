import './Flow.css'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import { cx } from '../lib/util'
import { tf } from '../lib/i18n'

/**
 * Compact line information (BRD v1.2, BR-49). A document line keeps one row: what is only worth knowing (stock on hand,
 * the last rate, stock already on order, a better supplier) shows as a small flag, and its detail opens over the line on
 * hover, on keyboard focus or on a tap, without making the row taller. Nothing is dropped: the detail holds everything the
 * line used to show, with the same links and buttons. A blocking problem is never a flag: LineBlock shows it as text.
 */
export type FlagTone = 'info' | 'warn' | 'good'

export function LineFlag({ tone = 'info', icon, label, testid, children, detailTestid }: {
  tone?: FlagTone; icon?: ReactNode
  /** the short text on the flag itself: a number or two words */
  label: ReactNode
  testid?: string; detailTestid?: string
  /** the detail, shown over the line while the flag is hovered, focused or tapped open */
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null)
  const wrap = useRef<HTMLSpanElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const id = useId()
  const place = () => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    const up = r.bottom + 220 > window.innerHeight && r.top > 240
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 360)), top: up ? r.top - 4 : r.bottom + 4, up })
  }
  const show = () => { window.clearTimeout(timer.current); place(); setOpen(true) }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (!pinned) setOpen(false) }, 160) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // a tapped-open flag closes on a tap elsewhere or Esc (Esc then leaves the document itself open)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) { setPinned(false); setOpen(false) } }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setPinned(false); setOpen(false); btn.current?.focus() } }
    const away = () => { if (!pinned) setOpen(false); else place() }
    document.addEventListener('pointerdown', down); window.addEventListener('keydown', key, true); window.addEventListener('scroll', away, true)
    return () => { document.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key, true); window.removeEventListener('scroll', away, true) }
  }, [open, pinned])
  const tip = children != null && children !== false
  return (
    <span className={cx('lflag-wrap', open && 'lflag-open')} ref={wrap} onMouseEnter={tip ? show : undefined} onMouseLeave={tip ? hide : undefined}>
      <button type="button" ref={btn} className={cx('lflag', `lflag-${tone}`)} data-testid={testid} aria-expanded={tip ? open : undefined} aria-describedby={tip ? id : undefined}
        onFocus={tip ? show : undefined} onBlur={tip ? (e => { if (!wrap.current?.contains(e.relatedTarget as Node)) hide() }) : undefined}
        onClick={tip ? () => { if (pinned) { setPinned(false); setOpen(false) } else { setPinned(true); show() } } : undefined}>
        {icon ?? (tone === 'warn' ? <AlertTriangle size={12} aria-hidden /> : tone === 'info' ? <Info size={12} aria-hidden /> : null)}
        <span className="lflag-label">{label}</span>
      </button>
      {tip && <span id={id} role="tooltip" className={cx('lflag-pop', pos?.up && 'lflag-up')} hidden={!open} data-testid={detailTestid}
        style={pos ? { left: pos.left, top: pos.top } : undefined} onFocus={show} onBlur={e => { if (!wrap.current?.contains(e.relatedTarget as Node)) hide() }}>{children}</span>}
    </span>
  )
}

/** A blocking problem on a line: shown as text on the line itself, never only in a tooltip. */
export function LineBlock({ children, testid }: { children: ReactNode; testid?: string }) {
  return <span className="lblock neg" role="alert" data-testid={testid}><AlertTriangle size={12} aria-hidden /> {children}</span>
}

/**
 * The flags of one line, side by side on ONE row, so every document line keeps the same height (BR-48/49). Warnings and
 * blocking text come first. Flags that do not fit the cell are not dropped: a "+N" flag shows how many more there are, and
 * hovering, focusing or tapping it lays the whole set out over the line, every flag still openable as before.
 */
export function LineFlags({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState<{ n: number; warn: boolean }>({ n: 0, warn: false })
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const measure = useCallback(() => {
    const t = track.current
    if (!t || t.classList.contains('lflags-track-open')) return
    const edge = t.getBoundingClientRect().right + 0.5
    let n = 0, warn = false
    const all = [...t.querySelectorAll<HTMLElement>('.lflag-wrap, .lblock')]
    // the most important flag (blocking text first, then a warning: the same order the row shows them in) always stays on
    // the row, shortened with "…" if the cell is narrow. A lone "+1" hid a "short for delivery" line (BR-49, 13 Dec).
    const rank = (el: HTMLElement) => (el.classList.contains('lblock') ? 0 : el.querySelector('.lflag-warn') ? 1 : 2)
    const lead = all.reduce<HTMLElement | undefined>((b, el) => (!b || rank(el) < rank(b) ? el : b), undefined)
    all.forEach(el => {
      el.classList.remove('lflag-clipped')
      el.classList.toggle('lflag-lead', el === lead)
      if (el === lead) return
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.right > edge) { n++; el.classList.add('lflag-clipped'); if (el.querySelector('.lflag-warn') || el.classList.contains('lblock')) warn = true }
    })
    // a shortened lead keeps its whole text on hover
    if (lead) { const txt = lead.querySelector<HTMLElement>('.lflag-label') ?? lead; if (txt.scrollWidth > txt.clientWidth + 1) lead.title = (lead.innerText || '').trim(); else lead.removeAttribute('title') }
    setMore(m => (m.n === n && m.warn === warn ? m : { n, warn }))
  }, [])
  useLayoutEffect(() => {
    measure()
    const t = track.current
    if (!t) return
    const ro = new ResizeObserver(() => measure()); ro.observe(t)
    const mo = new MutationObserver(() => measure()); mo.observe(t, { childList: true, subtree: true, characterData: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [measure])
  useEffect(() => { if (!open) measure() }, [open, measure])
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { const el = e.target as Element; if (!box.current?.contains(el) && !el.closest?.('.lflag-pop')) { setPinned(false); setOpen(false) } }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.lflag-open')) { e.stopImmediatePropagation(); setPinned(false); setOpen(false) } }
    document.addEventListener('pointerdown', down); window.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down); window.removeEventListener('keydown', key, true); window.clearTimeout(timer.current) }
  }, [open])
  const show = () => { window.clearTimeout(timer.current); if (more.n > 0) setOpen(true) }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { if (!pinned) setOpen(false) }, 200) }
  return <div ref={box} className={cx('lflags', open && 'lflags-open', className)} data-testid={testid} onMouseEnter={open ? show : undefined} onMouseLeave={open ? hide : undefined}
    onBlur={e => { if (open && !pinned && !box.current?.contains(e.relatedTarget as Node)) hide() }}>
    {more.n > 0 && <button type="button" className={cx('lflag', 'lflags-more', more.warn ? 'lflag-warn' : 'lflag-info')} data-testid={testid ? `${testid}-more` : undefined}
      aria-expanded={open} aria-label={tf('{n} more on this line', { n: more.n })} title={tf('{n} more on this line', { n: more.n })}
      onMouseEnter={show} onFocus={show} onClick={() => { if (pinned) { setPinned(false); setOpen(false) } else { setPinned(true); setOpen(true) } }}>+{more.n}</button>}
    <div ref={track} className={cx('lflags-track', open && 'lflags-track-open')}>{children}</div>
  </div>
}

/** Put the cursor on a line's quantity (BR-49: a blocking problem can be jumped to from the summary beside Save). */
// oxlint-disable-next-line react/only-export-components -- a helper the document screens call with their own line
export function jumpToLine(sku: string) {
  const el = document.querySelector<HTMLElement>(`[data-testid="qty-${CSS.escape(sku)}"], [data-testid="qty-mix-${CSS.escape(sku)}"]`)
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.focus()
  el.closest('tr')?.classList.add('line-jumped')
  window.setTimeout(() => el.closest('tr')?.classList.remove('line-jumped'), 1600)
}

