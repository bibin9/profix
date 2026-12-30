import { isRtl, t } from '../../lib/i18n'
/* Chart wrappers for the MIS screens (Recharts, two-dimensional, zero-based value axes). Loaded with the lazy screens. */
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { AGE_BAR, AgeBarLabel, slant } from '../charts/AgeBar'
import { chartZoom, lineH, mostLines, WrapTick as NameTick } from '../charts/WrapTick'
import { useSteadyChart } from '../../lib/chartData'
import { currencyCode } from '../../lib/util'
import { MEASURE, money, pct } from './fmt'
import { ThinTrend, tooThinForTrend } from '../rx/ThinTrend'

const axis = { fontSize: 12, fill: MEASURE.axis }
/** Axis numbers without the currency, which is named once at the top of the axis (no wrapped tick labels). */
const axisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a)}` }
const unitTop = () => ({ value: currencyCode(), position: 'top' as const, offset: 10, fontSize: 11, fill: MEASURE.axis })

/** An axis label that wraps onto up to two lines instead of running into its neighbour ("31–60 days61–90 days"). */
export function wrapLabel(s: string, width = 12): string[] {
  if (s.length <= width) return [s]
  const words = s.split(' '), lines: string[] = ['']
  for (const w of words) {
    const cur = lines[lines.length - 1]
    if (!cur) lines[lines.length - 1] = w
    else if ((cur + ' ' + w).length <= width || lines.length === 2) lines[lines.length - 1] = cur + ' ' + w
    else lines.push(w)
  }
  return lines.slice(0, 2).map((l, i) => (i === 1 && l.length > width + 2 ? l.slice(0, width + 1) + '…' : l))
}
function WrapTick({ x = 0, y = 0, payload, width = 12 }: { x?: number; y?: number; payload?: { value?: string }; width?: number }) {
  const lines = wrapLabel(String(payload?.value ?? ''), width)
  return <text x={x} y={y + 12} textAnchor="middle" fontSize={axis.fontSize} fill={axis.fill}>{lines.map((l, i) => <tspan key={i} x={x} dy={i ? 14 * chartZoom() : 0}>{l}</tspan>)}</text>
}

type Fmt = 'aed' | 'pct' | 'num'
const fmt = (v: number, f: Fmt) => (f === 'aed' ? money(v) : f === 'pct' ? pct(v) : v.toLocaleString('en-GB'))
function Tip({ active, payload, label, f, labels }: { active?: boolean; payload?: { name?: string; value?: number; color?: string; dataKey?: string; payload?: Record<string, unknown> }[]; label?: string; f: Record<string, Fmt>; labels: Record<string, string> }) {
  if (!active || !payload?.length) return null
  const name = label ?? String(payload[0]?.payload?.name ?? '')
  return (
    <div className="mis-tooltip"><b>{name}</b>
      {payload.filter(p => p.value != null).map(p => <div key={String(p.dataKey)}><span>{t(labels[String(p.dataKey)] ?? p.name ?? '')}</span><span>{fmt(Number(p.value), f[String(p.dataKey)] ?? 'aed')}</span></div>)}
    </div>
  )
}

/** Time trend: one line per measure; comparison series dashed. */
export function TrendChart({ data, series, height = 260, thin = 'month' }: { data: Record<string, string | number | null>[]; series: { key: string; label: string; color: string; dashed?: boolean; fmt?: Fmt; right?: boolean }[]; height?: number; thin?: 'month' | 'period' | false }) {
  const f = Object.fromEntries(series.map(s => [s.key, s.fmt ?? 'aed'])) as Record<string, Fmt>
  const labels = Object.fromEntries(series.map(s => [s.key, s.label]))
  const hasRight = series.some(s => s.right)
  // round 6: the same figures keep the same array, and the draw-in always ends with the lines drawn
  const { data: plot, anim } = useSteadyChart(data)
  // fewer than three periods with figures: the figures and a sentence, not a near-empty chart (UX review 11 Dec, problem 3)
  if (thin && tooThinForTrend(data, series.filter(s => !s.right).map(s => s.key)))
    return <ThinTrend rows={data.map(d => ({ ...d, name: String(d.name) }))} unit={thin} of={data.length} testid="trend-thin"
      series={series.map(s => ({ key: s.key, label: s.label, fmt: (v: number) => fmt(v, f[s.key]) }))} />
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={plot} margin={{ top: 22, right: hasRight ? 8 : 16, bottom: 4, left: 4 }}>
        <CartesianGrid vertical={false} stroke={MEASURE.grid} />
        <XAxis reversed={isRtl()} dataKey="name" tick={axis} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} yAxisId="l" tick={axis} tickFormatter={axisNum} width={52} label={unitTop()} />
        {hasRight && <YAxis yAxisId="r" orientation={isRtl() ? 'left' : 'right'} tick={axis} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} width={48} />}
        <Tooltip content={<Tip f={f} labels={labels} />} />
        <ReferenceLine yAxisId="l" y={0} stroke={MEASURE.axis} />
        {series.map(s => <Line key={s.key} yAxisId={s.right ? 'r' : 'l'} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={s.dashed ? 2 : 2.5} strokeDasharray={s.dashed ? '6 4' : undefined}
          dot={{ r: 3 }} activeDot={{ r: 5 }} connectNulls={false} {...anim} />)}
      </LineChart>
    </ResponsiveContainer>
  )
}

/** Sorted horizontal bars for comparing branches, items, customers or salespeople. Click a bar to select it. */
export function SortedBars({ data, measure = 'aed', color = MEASURE.gp, onPick, selected, label = 'Value', height }: {
  data: { name: string; value: number; id?: string }[]; measure?: Fmt; color?: string; onPick?: (d: { name: string; id?: string }) => void; selected?: string; label?: string; height?: number
}) {
  const row = Math.max(34, 8 + lineH() * mostLines(data.map(d => d.name), 150 - 6))
  const h = Math.max(height ?? 0, row > 34 ? row * data.length + 40 : height ?? Math.max(160, Math.min(520, 34 * data.length + 40)))
  const { data: plot, anim } = useSteadyChart(data)
  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={plot} layout="vertical" margin={{ top: 4, right: 24, bottom: 4, left: 4 }}>
        <CartesianGrid horizontal={false} stroke={MEASURE.grid} />
        <XAxis reversed={isRtl()} type="number" tick={axis} tickFormatter={measure === 'pct' ? (v: number) => `${Math.round(v * 100)}%` : axisNum} label={measure === 'aed' ? { value: currencyCode(), position: 'insideBottomRight', offset: -2, fontSize: 11, fill: MEASURE.axis } : undefined} height={measure === 'aed' ? 36 : 30} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" tick={tk => <NameTick {...tk} axis="y" px={150} fontSize={12} fill={MEASURE.axis} />} width={150} interval={0} />
        <Tooltip content={<Tip f={{ value: measure }} labels={{ value: label }} />} cursor={{ fill: 'rgba(97,70,217,.06)' }} />
        <ReferenceLine x={0} stroke={MEASURE.axis} />
        <Bar dataKey="value" name={label} radius={[0, 5, 5, 0]} maxBarSize={22} cursor={onPick ? 'pointer' : undefined} {...anim}
          onClick={onPick ? (d: { name?: string; id?: string; payload?: { id?: string; name?: string } }) => onPick({ name: String(d.payload?.name ?? d.name), id: d.payload?.id ?? d.id }) : undefined}>
          {plot.map(d => <Cell key={d.id ?? d.name} fill={d.value < 0 ? MEASURE.neg : color} fillOpacity={!selected || selected === (d.id ?? d.name) ? 1 : 0.35} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Grouped vertical bars (actual against target or budget, this period against the comparison). */
export function GroupedBars({ data, series, height = 260 }: { data: Record<string, string | number>[]; series: { key: string; label: string; color: string; fmt?: Fmt }[]; height?: number }) {
  const f = Object.fromEntries(series.map(s => [s.key, s.fmt ?? 'aed'])) as Record<string, Fmt>
  const { data: plot, anim } = useSteadyChart(data)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={plot} margin={{ top: 22, right: 12, bottom: 4, left: 4 }}>
        <CartesianGrid vertical={false} stroke={MEASURE.grid} />
        <XAxis reversed={isRtl()} dataKey="name" tick={tk => <NameTick {...tk} axis="x" fontSize={11} fill={MEASURE.axis} />} interval={0} height={8 + lineH() * mostLines(plot.map(d => String(d.name)), Math.max(48, 640 / Math.max(1, plot.length)), 11)} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axis} tickFormatter={axisNum} width={52} label={unitTop()} />
        <Tooltip content={<Tip f={f} labels={Object.fromEntries(series.map(s => [s.key, s.label]))} />} cursor={{ fill: 'rgba(97,70,217,.06)' }} />
        <ReferenceLine y={0} stroke={MEASURE.axis} />
        {series.map((s, i) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={34} fillOpacity={i ? 0.85 : 1} {...anim} />)}
      </BarChart>
    </ResponsiveContainer>
  )
}

/** Waterfall: each step floats from the running total; totals start at zero. */
export function Waterfall({ steps, height = 280 }: { steps: { name: string; value: number; total?: boolean }[]; height?: number }) {
  const { data, anim } = useSteadyChart(waterfallBars(steps))
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 22, right: 12, bottom: 4, left: 4 }}>
        <CartesianGrid vertical={false} stroke={MEASURE.grid} />
        <XAxis reversed={isRtl()} dataKey="name" tick={<WrapTick width={12} />} interval={0} height={40} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axis} tickFormatter={axisNum} width={52} label={unitTop()} domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]} />
        <Tooltip content={({ active, payload }) => active && payload?.length ? <div className="mis-tooltip"><b>{String(payload[0].payload.name)}</b><div><span>{payload[0].payload.kind === 'total' ? 'Total' : payload[0].payload.value >= 0 ? 'Adds' : 'Takes away'}</span><span>{money(Number(payload[0].payload.value))}</span></div></div> : null} cursor={{ fill: 'rgba(97,70,217,.06)' }} />
        <ReferenceLine y={0} stroke={MEASURE.axis} />
        {/* each step floats from where the running total stood to where it ends; totals stand on zero */}
        <Bar dataKey="range" radius={[4, 4, 4, 4]} maxBarSize={48} {...anim}>
          {data.map(d => <Cell key={d.name} fill={d.kind === 'total' ? MEASURE.net : d.kind === 'up' ? MEASURE.gp : MEASURE.cost} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

/** The bars of a profit waterfall: each step floats from the running total before it to the one after; a total stands on zero. */
export function waterfallBars(steps: { name: string; value: number; total?: boolean }[]) {
  const data: { name: string; range: [number, number]; value: number; kind: 'total' | 'up' | 'down' }[] = []
  let run = 0
  for (const s of steps) {
    if (s.total) { run = s.value; data.push({ name: s.name, range: [Math.min(0, s.value), Math.max(0, s.value)], value: s.value, kind: 'total' }); continue }
    const start = run; run += s.value
    data.push({ name: s.name, range: [Math.min(start, run), Math.max(start, run)], value: s.value, kind: s.value >= 0 ? 'up' : 'down' })
  }
  return data
}

/** Net sales against gross margin, one dot per item or customer; dot size is gross profit. */
export function MarginScatter({ data, onPick, height = 300 }: { data: { name: string; id: string; net: number; margin: number; gp: number }[]; onPick?: (id: string, name: string) => void; height?: number }) {
  const { data: plot, anim } = useSteadyChart(data)
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ScatterChart margin={{ top: 8, right: 16, bottom: 8, left: 4 }}>
        <CartesianGrid stroke={MEASURE.grid} />
        <XAxis reversed={isRtl()} type="number" dataKey="net" name="Net sales" tick={axis} tickFormatter={axisNum} label={{ value: `${t('Net sales')} (${currencyCode()})`, position: 'insideBottom', offset: -2, fontSize: 12, fill: MEASURE.axis }} height={38} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} type="number" dataKey="margin" name="Gross margin" tick={axis} tickFormatter={(v: number) => `${Math.round(v * 100)}%`} width={52} />
        <ZAxis type="number" dataKey="gp" range={[40, 360]} />
        <ReferenceLine y={0} stroke={MEASURE.neg} strokeDasharray="4 3" />
        <Tooltip content={({ active, payload }) => active && payload?.length ? <div className="mis-tooltip"><b>{String(payload[0].payload.name)}</b>
          <div><span>{t('Net sales')}</span><span>{money(payload[0].payload.net)}</span></div><div><span>{t('Gross profit')}</span><span>{money(payload[0].payload.gp)}</span></div><div><span>{t('Gross margin')}</span><span>{pct(payload[0].payload.margin)}</span></div></div> : null} />
        <Scatter data={plot} fill={MEASURE.gp} fillOpacity={0.7} stroke={MEASURE.gp} cursor={onPick ? 'pointer' : undefined}
          onClick={onPick ? (d: { payload?: { id: string; name: string } }) => d.payload && onPick(d.payload.id, d.payload.name) : undefined} {...anim} />
      </ScatterChart>
    </ResponsiveContainer>
  )
}

/** Ordered buckets (receivables and payables ageing). */
export function BucketBars({ data, height = 220, color = MEASURE.net }: { data: { name: string; /** the name on the axis when there are many bars */ short?: string; value: number }[]; height?: number; color?: string }) {
  const { data: plot, anim } = useSteadyChart(data), many = plot.length > 5
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={plot} margin={{ top: 22, right: 12, bottom: 4, left: 4 }}>
        <CartesianGrid vertical={false} stroke={MEASURE.grid} />
        {many ? <XAxis reversed={isRtl()} dataKey="name" tick={axis} tickFormatter={(v: string) => plot.find(d => d.name === v)?.short ?? v} interval={0} {...slant(plot.length)} />
          : <XAxis reversed={isRtl()} dataKey="name" tick={<WrapTick width={9} />} interval={0} height={40} />}
        <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axis} tickFormatter={axisNum} width={52} label={unitTop()} />
        <Tooltip content={<Tip f={{ value: 'aed' }} labels={{ value: 'Outstanding' }} />} cursor={{ fill: 'rgba(97,70,217,.06)' }} />
        <Bar dataKey="value" name="Outstanding" radius={[4, 4, 0, 0]} maxBarSize={56} {...anim} {...AGE_BAR}>
          {plot.map((d, i) => <Cell key={d.name} fill={color} fillOpacity={0.45 + (0.55 * i) / Math.max(1, plot.length - 1)} />)}
          <LabelList dataKey="value" content={<AgeBarLabel short={plot.length > 2} fmt={many ? axisNum : undefined} />} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}
