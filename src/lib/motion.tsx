import { useEffect, useState } from 'react'

/** True when the operating system asks for less motion. Read live so a change applies on the next render. */
export function reducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return true }
}
/** Recharts animation flag: on, unless the user prefers less motion. */
export const chartAnim = () => !reducedMotion()

const NUM = /-?\d[\d,]*(\.\d+)?/

/** Counts the first number in a formatted value up from zero whenever the value changes, keeping its prefix, suffix, commas and decimals. */
export function CountUp({ value, ms = 700 }: { value: string; ms?: number }) {
  const [shown, setShown] = useState(value)
  useEffect(() => {
    const m = value.match(NUM)
    if (!m || reducedMotion()) { setShown(value); return }
    const raw = m[0], target = parseFloat(raw.replace(/,/g, '')), dec = m[1] ? m[1].length - 1 : 0, commas = raw.includes(',')
    const pre = value.slice(0, m.index), post = value.slice((m.index ?? 0) + raw.length)
    const fmt = (n: number) => { const s = n.toFixed(dec); return commas ? Number(s).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : s }
    let raf = 0; const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 3)
      setShown(p < 1 ? pre + fmt(target * e) + post : value)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); setShown(value) }
  }, [value, ms])
  return <>{shown}</>
}
