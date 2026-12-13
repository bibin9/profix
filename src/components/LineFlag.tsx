import './Flow.css'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Info } from 'lucide-react'
import { cx } from '../lib/util'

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

/** The flags of one line, side by side on one row. */
export function LineFlags({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  return <div className={cx('lflags', className)} data-testid={testid}>{children}</div>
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

