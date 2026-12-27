import { ArrowRight, TrendingDown, TrendingUp } from 'lucide-react'
import { CountUp, parseShown } from '../lib/motion'
import { t } from '../lib/i18n'
import { multipleText, riseMultiple } from '../lib/bigChange'

export type Tone = 'teal' | 'blue' | 'amber' | 'red' | 'green' | 'navy'

/** Tiny inline sparkline, no axes. */
export function Spark({ values, tone = 'teal' }: { values: number[]; tone?: Tone }) {
  if (values.length < 2) return null
  const w = 60, h = 26, max = Math.max(...values), min = Math.min(...values), span = max - min || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)])
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg className={`spark spark-${tone}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <path d={`${d} L${w},${h} L0,${h} Z`} className="spark-area" />
      <path d={d} className="spark-line" />
    </svg>
  )
}

/** Change chip. `good` says whether an increase is good news (false for overdue, low stock...). */
export function Delta({ value, good = true, points, label = 'vs previous' }: { value: number; good?: boolean; points?: boolean; label?: string }) {
  if (!isFinite(value)) return null
  const up = value > 0.0005, down = value < -0.0005
  const cls = !up && !down ? 'flat' : (up === good ? 'good' : 'bad')
  const exact = points ? `${value > 0 ? '+' : ''}${(value * 100).toFixed(1)} pts` : `${value > 0 ? '+' : ''}${(value * 100).toFixed(value !== 0 && Math.abs(value) < 0.1 ? 1 : 0)}%`
  // a rise of ten times or more reads as a multiple ("42×"); the exact percentage stays in the tooltip (27 Dec)
  const times = points ? null : riseMultiple(value)
  const txt = times == null ? exact : multipleText(times)
  return (
    <span className={`delta delta-${cls}`} title={times == null ? label : [exact, label].filter(Boolean).join(' ')} data-exact={times == null ? undefined : exact}>
      {up ? <TrendingUp size={13} aria-hidden /> : down ? <TrendingDown size={13} aria-hidden /> : null}{txt}
      <span className="delta-label">{label}</span>
    </span>
  )
}

export function Kpi({ label, value, sub, icon, onClick, tone = 'teal', testid, delta, spark, rich }: {
  label: string; value: string; sub: string; icon: React.ReactNode; onClick?: () => void; tone?: Tone; testid?: string
  delta?: React.ReactNode; spark?: number[]
  /** A selected headline figure: a solid teal, violet, blue or navy widget with white text (report screens). */
  rich?: 'teal' | 'violet' | 'blue' | 'navy'
}) {
  // colour by meaning on every page (UX review 11 Dec, D1/D2): a negative figure is red, a zero grey
  const n = parseShown(value)?.n
  const meaning = n == null ? '' : n < 0 ? ' kpi-is-loss' : Math.abs(n) < 0.005 ? ' kpi-is-zero' : ''
  return (
    <button className={`kpi kpi-${tone}${onClick ? '' : ' kpi-static'}${rich ? ` kpi-rich kpi-rich-${rich}` : ''}${meaning}`} onClick={onClick} data-testid={testid} tabIndex={onClick ? undefined : -1}>
      <span className="kpi-top"><span className="kpi-icon" aria-hidden>{icon}</span><span className="kpi-label">{t(label)}</span>{spark && <Spark values={spark} tone={tone} />}</span>
      <span className="kpi-value"><CountUp value={value} /></span>
      {delta && <span className="kpi-delta">{delta}</span>}
      <span className="kpi-sub">{t(sub)} {onClick && <ArrowRight size={14} aria-hidden />}</span>
    </button>
  )
}
