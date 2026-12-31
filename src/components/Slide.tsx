import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { t } from '../lib/i18n'
import { reducedMotion } from '../lib/motion'
import { cx } from '../lib/util'

/*
 * The slide arrows of the report screens (24 Dec). A side panel or a filter bar has one round arrow on its edge: it slides
 * the panel away so the report takes the whole width, and a small tab left at the edge slides it back. One piece for
 * every report screen, so they all look and work the same. Arabic mirrors it.
 */
export interface Slide { off: boolean; moving: 'out' | 'in' | null; slide: (away: boolean) => void; /** no animation: another layout was chosen */ put: (away: boolean) => void }

/** `key`: remembered on this device under this name. Without one, each visit starts as `start` says. */
export function useSlide(key?: string, start = false): Slide {
  const [off, setOff] = useState(() => { try { const v = key && localStorage.getItem(key); return v ? v === '1' : start } catch { return start } })
  const [moving, setMoving] = useState<'out' | 'in' | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const put = (away: boolean) => { window.clearTimeout(timer.current); setMoving(null); setOff(away) }
  const slide = (away: boolean) => {
    if (key) try { localStorage.setItem(key, away ? '1' : '0') } catch { /* ignore */ }
    if (reducedMotion()) { put(away); return }
    window.clearTimeout(timer.current)
    if (away) { setMoving('out'); timer.current = window.setTimeout(() => put(true), 200) }
    else { setOff(false); setMoving('in'); timer.current = window.setTimeout(() => setMoving(null), 240) }
  }
  return { off, moving, slide, put }
}

/** Is the window this narrow? Then the panel lies above or below the page: its arrow takes a corner and its tab lies flat. */
function useStacked(at = 0) {
  const q = `(max-width: ${at}px)`
  const [m, setM] = useState(() => { try { return window.matchMedia(q).matches } catch { return false } })
  useEffect(() => { const mq = window.matchMedia(q); const h = () => setM(mq.matches); h(); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h) }, [q])
  return m
}

/** The tab left at the edge while something is slid away. */
export function SlideTab({ s, label, back, testid, end, flat, stack, onOpen }: { s?: Slide; label: string; back: string; testid: string; end?: boolean; flat?: boolean; stack?: number; onOpen?: () => void }) {
  const Ic = end ? ChevronLeft : ChevronRight
  const stacked = useStacked(stack)
  return <button type="button" className={cx('slide-tab', end && 'slide-tab-end', (flat || stacked) && 'slide-tab-flat')} aria-expanded={false} aria-label={t(back)} title={t(back)} onClick={() => { s?.slide(false); onOpen?.() }} data-testid={testid}>
    <Ic size={16} aria-hidden className="slide-ic" /><span>{t(label)}</span></button>
}

/** A side panel with its arrow. `end`: the panel is on the far side of the page. `row`: the panel is a row across the page.
 *  `stack`: at this window width and below, the panel lies above or below the page instead of beside it. */
export function SlideSide({ s, label, away, back, testid, end, row, stack, className, bare, children }: { s: Slide; /** no tab while it is away: another button brings it back */ bare?: boolean; label: string; away: string; back: string; testid: string; end?: boolean; row?: boolean; stack?: number; className?: string; children: ReactNode }) {
  const stacked = useStacked(stack)
  if (s.off && bare) return null
  if (s.off) return <SlideTab s={s} label={label} back={back} testid={`${testid}-open`} end={end} flat={row} stack={stack} />
  const Ic = end ? ChevronRight : ChevronLeft
  return <div className={cx('slide-side', end && 'slide-side-end', row && 'slide-row', stacked && 'slide-stacked', s.moving && `slide-${s.moving}`, className)}>{children}
    <button type="button" className="slide-arrow" aria-expanded aria-label={t(away)} title={t(away)} onClick={() => s.slide(true)} data-testid={`${testid}-slide`}><Ic size={16} aria-hidden className="slide-ic" /></button></div>
}

/** A filter bar across the page with its arrow. What was typed in it is kept while it is away. */
export function SlideBar({ testid, away = false, children }: { testid: string; /** starts slid away */ away?: boolean; children: ReactNode }) {
  const s = useSlide(undefined, away)
  return <>
    {s.off && <SlideTab s={s} label="Filters" back="Slide the filters back" testid={`${testid}-open`} flat />}
    <div className={cx('slide-bar', s.moving && `slide-${s.moving}`)} hidden={s.off}>{children}
      <button type="button" className="slide-arrow" aria-expanded aria-label={t('Slide the filters away')} title={t('Slide the filters away')} onClick={() => s.slide(true)} data-testid={`${testid}-slide`}><ChevronLeft size={16} aria-hidden className="slide-ic" /></button></div>
  </>
}
