/* A colourful pie or donut for parts of a whole, shared by the report screens and My dashboards.
   - The total sits in the centre; choosing a slice (pointer, or the legend by keyboard) shows that slice's value and share there.
   - The legend lists every slice with its value and percentage.
   - Small slices (under 3% or past the sixth) are grouped as "Others", so the pie stays readable; Others lists what it holds.
   - Only positive values can be parts of a whole: negative values (returns, losses) are left out and the note says how many.
   - An optional onPick filters the screen by the slice (as a bar does). Nothing is drawn when there are fewer than minSlices parts (two by default). */
import { useId, useMemo, useState } from 'react'
import { Cell, Pie, PieChart, Sector, Tooltip } from 'recharts'
import { useChartMotion } from '../../lib/motion'
import { useStableData } from '../../lib/chartData'
import { t, getLang, isoLtr } from '../../lib/i18n'
import { cx } from '../../lib/util'
import { pieSlices, type PiePart } from './pieSlices'

// round 12: the share keeps its left-to-right order in Arabic, so "<1%" never shows reversed (UAT 15 Dec)
const pctTxt = (s: number) => isoLtr(`${s >= 0.995 ? 100 : s < 0.01 ? '<1' : Math.round(s * 100)}%`)

export function RxPie({ data, fmt, fmtFull = fmt, centre = 'Total', variant = 'donut', size = 168, max = 6, first, onPick, picked, testid, label, minSlices = 2, labelOf = t }: {
  data: PiePart[]; fmt: (v: number) => string; fmtFull?: (v: number) => string; centre?: string; variant?: 'donut' | 'pie'; size?: number; max?: number
  /** Colour of the largest slice (the measure's own colour); the rest follow the pie palette. */ first?: string
  onPick?: (name: string) => void; picked?: string | null; testid?: string; label: string
  /** Fewest slices worth drawing: report screens hide a one-slice pie; a dashboard widget the user chose still shows it. */ minSlices?: number
  /** How a slice name reads (round 12: report words such as stock movement kinds have their own Arabic). */ labelOf?: (name: string) => string
}) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '')
  // round 6: the parts keep the same array until a figure changes, and the slices always end drawn (UAT 14 Dec: the
  // report donuts were built afresh on every render and stayed empty)
  const parts = useStableData(data)
  // round 12: the language is part of the key, so "Others" follows a switch of language without a reload (UAT 15 Dec)
  const lang = getLang()
  const { slices, total, negatives } = useMemo(() => pieSlices(parts, max, 0.03, first), [parts, max, first, lang])
  const anim = useChartMotion(slices)
  // the centre adds up the positive parts only; the note gives the left-out amount and the true total, so the pie never
  // claims a total that disagrees with the card above it (UX review 11 Dec, problem 1)
  const negSum = useMemo(() => Math.round(data.reduce((s, d) => s + (d.value < 0 ? d.value : 0), 0) * 100) / 100, [data])
  const [active, setActive] = useState<number | null>(null)
  if (slices.length < Math.max(1, minSlices)) return null
  const cur = active != null ? slices[active] : null
  const r = size / 2, inner = variant === 'donut' ? Math.round(r * 0.58) : 0
  const pick = (i: number) => { const s = slices[i]; if (onPick && !s.parts) onPick(s.name) }
  return (
    <div className={cx('rx-pie', variant)} data-testid={testid}>
      <div className="rx-pie-fig" role="img" aria-label={`${label}. ${t('Total')} ${fmtFull(Math.round((total + negSum) * 100) / 100)}. ${slices.map(s => `${labelOf(s.name)} ${fmtFull(s.value)} (${pctTxt(s.share)})`).join(', ')}`}
        style={{ width: size, height: size }}>
        <PieChart width={size} height={size}>
          <defs>{slices.map((s, i) => <radialGradient key={i} id={`${gid}-${i}`} cx="50%" cy="50%" r="50%"><stop offset="55%" stopColor={s.color} stopOpacity={0.82} /><stop offset="100%" stopColor={s.color} stopOpacity={1} /></radialGradient>)}</defs>
          <Pie data={slices} dataKey="value" nameKey="name" innerRadius={inner} outerRadius={r - 6} paddingAngle={slices.length > 1 ? 1.5 : 0} stroke="var(--rx-pie-gap, #fff)" strokeWidth={2}
            {...anim} startAngle={90} endAngle={-270}
            onMouseEnter={(_, i) => setActive(i)} onMouseLeave={() => setActive(null)} onClick={(_, i) => pick(i)}
            activeShape={(p: object) => <Sector {...p} outerRadius={(p as { outerRadius: number }).outerRadius + 5} />}
            {...({ activeIndex: active ?? undefined } as object)}>
            {slices.map((s, i) => <Cell key={s.name} fill={`url(#${gid}-${i})`} cursor={onPick && !s.parts ? 'pointer' : 'default'} opacity={picked && picked !== s.name ? 0.35 : 1} />)}
          </Pie>
          {variant === 'pie' && <Tooltip formatter={(v, n) => [`${fmtFull(Number(v))} (${pctTxt(Number(v) / total)})`, labelOf(String(n))]} />}
        </PieChart>
        {variant === 'donut' && <div className="rx-pie-centre" aria-hidden>
          {/* the centre always gives the true total, the same figure as the card above it; a part below zero is not drawn
              and the note under the legend names it (UAT check 11 Dec: 140 on the card, 142.40 in the pie) */}
          <span className="v" data-testid={testid ? `${testid}-centre` : undefined}>{fmt(cur ? cur.value : Math.round((total + negSum) * 100) / 100)}</span>
          <span className="l">{cur ? `${labelOf(cur.name).length > 16 ? labelOf(cur.name).slice(0, 15) + '…' : labelOf(cur.name)} · ${pctTxt(cur.share)}` : t(centre)}</span>
        </div>}
      </div>
      <ul className="rx-pie-legend" aria-label={`${label}: ${t('legend')}`}>
        {slices.map((s, i) => (
          <li key={s.name} className={cx(active === i && 'on', picked === s.name && 'picked')}>
            <button type="button" onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
              onClick={() => pick(i)} aria-pressed={onPick && !s.parts ? picked === s.name : undefined} title={s.parts ? s.parts.join(', ') : fmtFull(s.value)}
              data-testid={testid ? `${testid}-slice-${i}` : undefined}>
              <span className="sw" style={{ background: s.color }} aria-hidden /><span className="nm">{labelOf(s.name)}</span>
              <span className="val">{fmt(s.value)}</span><b>{pctTxt(s.share)}</b>
            </button>
          </li>))}
        {negatives > 0 && <li className="rx-pie-note">{t(negatives === 1 ? 'Not drawn, because it is below zero' : 'Not drawn, because they are below zero')}: {data.filter(d => d.value < -0.004).map(d => `${d.name} ${fmtFull(d.value)}`).join(', ')}.
          {' '}<span data-testid={testid ? `${testid}-net-total` : undefined}>{t(negatives === 1 ? 'The total in the centre includes it.' : 'The total in the centre includes them.')}</span> {t('Shares are of the parts drawn.')}</li>}
      </ul>
    </div>
  )
}
