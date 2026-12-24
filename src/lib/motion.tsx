import { useCallback, useEffect, useRef, useState } from 'react'

/** True when the operating system asks for less motion. Read live so a change applies on the next render. */
export function reducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return true }
}
/** Recharts animation flag: on, unless the user prefers less motion. */
export const chartAnim = () => !reducedMotion()

/** How long the Bank & Cash and stock-by-branch charts take to draw in (round 4: recharts' own 1.5 s for a line read as slow). */
export const CHART_MS = 600
/** The longest a chart may stay part drawn: past this its animation is switched off and it shows whole (round 4). */
export const CHART_LIMIT_MS = 1000

/** Whether a chart's animation should still be running: on when it first shows and each time `data` changes, and off once
 *  the animation ends or `limit` has passed, whichever is first. The limit is counted from when the animation started and
 *  is not restarted by later changes, so a chart whose figures keep arriving while the page loads, or a browser that pauses
 *  animation frames, still ends up fully drawn (round 4: Bank & Cash and Items drew empty at desktop until a resize). */
export function chartLive(prevLive: boolean, dataChanged: boolean, motion: boolean): boolean {
  return motion && (prevLive || dataChanged)
}

/** Props for a recharts series: a short animation that always finishes (see chartLive). Pass the chart's data array. */
export function useChartMotion(data: unknown, limit = CHART_LIMIT_MS) {
  const motion = chartAnim()
  const [live, setLive] = useState(motion)
  const seen = useRef(data)
  if (seen.current !== data) {
    seen.current = data
    const next = chartLive(live, true, motion)
    if (next !== live) setLive(next)
  }
  useEffect(() => {
    if (!live) return
    const t = setTimeout(() => setLive(false), limit)
    return () => clearTimeout(t)
  }, [live, limit])
  const onAnimationEnd = useCallback(() => setLive(false), [])
  return { isAnimationActive: live, animationDuration: CHART_MS, onAnimationEnd }
}

// a number inside a formatted value: an optional sign (ASCII hyphen or the typographic minus U+2212), digits with commas, decimals
const NUM = /[-\u2212]?\d[\d,]*(\.\d+)?/

/** Splits a formatted value into prefix, signed number and suffix, or null when it holds no number. */
export function parseShown(value: string): { pre: string; n: number; dec: number; commas: boolean; minus: string; lead: boolean; post: string } | null {
  const m = value.match(NUM)
  if (!m) return null
  const raw = m[0]
  let pre = value.slice(0, m.index), neg = raw[0] === '-' || raw[0] === '\u2212', minus = raw[0] === '\u2212' ? '\u2212' : '-', lead = false
  // a sign written before the currency ("−AED 1,200.00") belongs to the number too
  if (!neg && /^[-\u2212]/.test(pre)) { neg = true; lead = true; minus = pre[0]; pre = pre.slice(1) }
  const digits = raw[0] === '-' || raw[0] === '\u2212' ? raw.slice(1) : raw
  return { pre, n: (neg ? -1 : 1) * parseFloat(digits.replace(/,/g, '')), dec: m[1] ? m[1].length - 1 : 0, commas: digits.includes(','), minus, lead, post: value.slice((m.index ?? 0) + raw.length) }
}

/** The text shown at step `n` of a count: the target's prefix, suffix, commas, decimals and minus sign, with `n` as the number. */
export function shownAt(target: NonNullable<ReturnType<typeof parseShown>>, n: number): string {
  const abs = Math.abs(n), s = abs.toFixed(target.dec)
  const body = target.commas ? Number(s).toLocaleString('en-US', { minimumFractionDigits: target.dec, maximumFractionDigits: target.dec }) : s
  const sign = n < 0 && Number(s) !== 0 ? target.minus : ''
  return target.lead ? sign + target.pre + body + target.post : target.pre + sign + body + target.post
}

/** Eased progress (0 to 1) of a count started at `t0`. A frame's timestamp can be earlier than the moment the count
 *  started (it is the start of the frame, and a busy or throttled page runs frames late), so progress is held at 0 until
 *  time has passed. Without that hold the cubic easing turned a slightly negative progress into about −600 times the
 *  value: "AED −139,025" on the way to AED 313 (UX review 11 Dec, problem 2). */
export function easeAt(now: number, t0: number, ms: number): number {
  const p = Math.min(1, Math.max(0, (now - t0) / ms))
  return 1 - Math.pow(1 - p, 3)
}

/** Where a count starts, or null to show the figure at once (UX review second pass, problem 24). A negative figure is
 *  never counted: it is shown as it is. A figure's first showing is never counted either: a card that reads AED 0 for
 *  a moment reads as no sales and no stock (UAT check 11 Dec), so the real figure shows straight away. After that a
 *  positive figure counts from the one shown before, when that was in the same unit and above zero, so no frame of the
 *  count can show a zero or a minus sign the figure does not have. */
export function countFrom(prev: { pre: string; post: string; n: number } | null, target: { pre: string; post: string; n: number }): number | null {
  if (target.n < 0) return null
  return prev && prev.pre === target.pre && prev.post === target.post && prev.n > 0 ? prev.n : null
}

/** True for an amount of money: a currency before or after the number, or decimals. An amount never counts up: for the
 *  0.7 seconds of the count the tile shows totals the books never had (UAT 24 Dec: an ageing total read 4,244 on its way
 *  to 5,250). Plain counts, such as 12 documents, still count. */
export const isAmount = (v: { pre: string; post: string; dec: number }) => v.dec > 0 || /\p{L}/u.test(v.pre) || /^\s*[KMB]\b/.test(v.post)

/** Counts the first number in a formatted value to its new value, keeping its prefix, suffix, commas, decimals and sign.
 *  The first figure shows at once; after that it counts from the value shown before, so a figure never runs in from
 *  zero or from a large or negative number it never had (UX review 11 Dec, problem 2). A change of unit (K to M) shows at once,
 *  and so does an amount of money (isAmount). */
export function CountUp({ value, ms = 700 }: { value: string; ms?: number }) {
  const [shown, setShown] = useState(value)
  const last = useRef<{ pre: string; post: string; n: number } | null>(null)
  useEffect(() => {
    const target = parseShown(value)
    if (!target || reducedMotion()) { setShown(value); last.current = target && { pre: target.pre, post: target.post, n: target.n }; return }
    const from = isAmount(target) ? null : countFrom(last.current, target)
    last.current = { pre: target.pre, post: target.post, n: target.n }
    if (from === null || from === target.n) { setShown(value); return }
    let raf = 0; const t0 = performance.now()
    const tick = (now: number) => {
      const e = easeAt(now, t0, ms)
      setShown(e < 1 ? shownAt(target, from + (target.n - from) * e) : value)
      if (e < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); setShown(value) }
  }, [value, ms])
  return <>{shown}</>
}
