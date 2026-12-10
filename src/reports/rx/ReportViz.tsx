/* Coloured summary above a report table: KPI widgets with sparklines and up to three charts, all worked out from the
   rows the report shows (after its filters). Nothing is invented: a widget or chart that the rows cannot support is
   left out, and an empty report shows no strip at all. Used by Sales Reports and the report builder. */
import { useId, useMemo, useState } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, ChevronDown, ChevronUp, Hash, PieChart as PieIcon, TrendingUp } from 'lucide-react'
import { chartAnim } from '../../lib/motion'
import { ls } from '../../lib/tenants'
import { t } from '../../lib/i18n'
import { cx, fmtQty } from '../../lib/util'
import { money, moneyShort } from '../mis/fmt'
import type { Field, Row } from '../builder'
import { SLICES, TONE_COLOR, toneOf, type MetricTone } from './palette'

const KEY = 'qanat.rxViz'
const PREF = ['amount', 'net', 'totalWithVat', 'margin', 'achieved', 'value', 'invoiced', 'outstanding', 'total', 'vat', 'cost', 'target', 'paid', 'billed', 'ordered', 'discount']
const TOP_DIMS = ['customer', 'item', 'salesman', 'supplier', 'name', 'employee', 'project', 'category']
const SHARE_DIMS = ['transactionCode', 'transactionMode', 'branch', 'customerType', 'region', 'category', 'status', 'department', 'kind', 'brand']
const axisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a)}` }
const short = (s: string, n = 18) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const sum = (rows: Row[], k: string) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0)

/** Tiny line of a series, no axes. White on a rich widget, the metric colour elsewhere. */
export function RxSpark({ values, color = 'currentColor', w = 72, h = 26 }: { values: number[]; color?: string; w?: number; h?: number }) {
  if (values.length < 2) return null
  const max = Math.max(...values), min = Math.min(...values), span = max - min || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)])
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg className="rx-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden focusable="false">
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity=".16" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export interface RxKpi { id: string; label: string; value: string; exact?: string; note?: string; tone: MetricTone; rich: boolean; spark?: number[]; icon?: React.ReactNode }
/** A KPI widget: solid (rich) or a calm panel with a coloured edge. */
export function RxKpiCard({ k, testid }: { k: RxKpi; testid?: string }) {
  return (
    <div className={cx('rx-kpi', `rx-tone-${k.tone}`, k.rich && 'rich')} data-testid={testid} title={k.exact}>
      <div className="rx-kpi-top"><span className="rx-kpi-icon" aria-hidden>{k.icon ?? <Hash size={15} />}</span><span className="rx-kpi-label">{t(k.label)}</span>
        {k.spark && <RxSpark values={k.spark} color={k.rich ? '#ffffff' : TONE_COLOR[k.tone]} />}</div>
      <div className="rx-kpi-value">{k.value}</div>
      {k.note && <div className="rx-kpi-note">{k.note}</div>}
    </div>
  )
}

export function ReportViz({ rows, fields, dateField, groupKey, testid = 'rx-viz', charts: withCharts = true }: { rows: Row[]; fields: Field[]; dateField?: string; groupKey?: string; testid?: string
  /** false: the KPI widgets only (the screen draws its own chart). */ charts?: boolean }) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [open, setOpen] = useState(() => ls.get(KEY) !== 'off')
  const toggle = () => setOpen(o => { ls.set(KEY, o ? 'off' : 'on'); return !o })
  const v = useMemo(() => {
    if (!rows.length) return null
    const have = new Set(fields.map(f => f.key).filter(k => rows.some(r => r[k] != null && r[k] !== '')))
    const moneyF = fields.filter(f => f.type === 'aed' && !f.noSum && have.has(f.key))
      .sort((a, b) => (PREF.indexOf(a.key) + 1 || 99) - (PREF.indexOf(b.key) + 1 || 99)).slice(0, 3)
    const primary = moneyF[0]
    // months (or days when the rows sit in one month) for sparklines and the trend
    const dk = dateField && have.has(dateField) ? dateField : undefined
    let buckets: string[] = []
    let bucketOf: (r: Row) => string = () => ''
    if (dk) {
      const months = [...new Set(rows.map(r => String(r[dk]).slice(0, 7)))].filter(Boolean).sort()
      if (months.length >= 2) { buckets = months; bucketOf = r => String(r[dk]).slice(0, 7) }
      else { const days = [...new Set(rows.map(r => String(r[dk]).slice(0, 10)))].filter(Boolean).sort(); if (days.length >= 2) { buckets = days; bucketOf = r => String(r[dk]).slice(0, 10) } }
    }
    const series = (k: string) => { const m = new Map(buckets.map(b => [b, 0])); for (const r of rows) { const b = bucketOf(r); if (m.has(b)) m.set(b, m.get(b)! + (Number(r[k]) || 0)) } return buckets.map(b => Math.round(m.get(b)! * 100) / 100) }
    const kpis: RxKpi[] = moneyF.map((f, i) => {
      const total = sum(rows, f.key)
      return { id: f.key, label: f.label, value: moneyShort(total), exact: money(total), tone: toneOf(f.key), rich: i < 2, spark: buckets.length >= 2 ? series(f.key) : undefined,
        icon: toneOf(f.key) === 'teal' ? <TrendingUp size={15} /> : undefined }
    })
    const inv = have.has('invoice') ? new Set(rows.map(r => r.invoice)).size : 0
    const qtyF = fields.find(f => f.type === 'qty' && !f.noSum && have.has(f.key))
    kpis.push({ id: 'count', label: inv ? 'Invoices' : 'Records', value: (inv || rows.length).toLocaleString('en-GB'), tone: 'navy', rich: false,
      note: [inv ? `${rows.length.toLocaleString('en-GB')} ${t(rows.length === 1 ? 'line' : 'lines')}` : '', qtyF ? `${fmtQty(sum(rows, qtyF.key))} ${t(qtyF.label).toLowerCase()}` : '', inv && primary ? `${t('average')} ${moneyShort(sum(rows, primary.key) / inv)}` : ''].filter(Boolean).join(' · ') || undefined })
    // charts
    const trend = primary && buckets.length >= 2 ? buckets.map((b, i) => ({ name: b.length === 7 ? new Date(`${b}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) : b.slice(8, 10) + '/' + b.slice(5, 7), value: series(primary.key)[i] })) : null
    const dims = [groupKey, ...TOP_DIMS].filter((k): k is string => !!k && have.has(k) && fields.find(f => f.key === k)?.type !== 'date' && !fields.find(f => f.key === k && f.type && f.type !== 'text'))
    const topDim = dims[0]
    const by = (k: string) => { const m = new Map<string, number>(); for (const r of rows) { const n = String(r[k] ?? '') || t('(blank)'); m.set(n, (m.get(n) ?? 0) + (primary ? Number(r[primary.key]) || 0 : 1)) } return [...m].map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 })).sort((a, b) => b.value - a.value) }
    const top = primary && topDim ? by(topDim) : null
    let shareDim: string | undefined, share: { name: string; value: number }[] | null = null
    if (primary) for (const k of SHARE_DIMS) {
      if (k === topDim || !have.has(k) || new Set(rows.map(r => r[k])).size > 8) continue
      const s = by(k).filter(x => Math.abs(x.value) > 0.005)
      const tot = s.reduce((n, x) => n + x.value, 0)
      if (s.length >= 2 && s.every(x => x.value > 0) && s[0].value / tot <= 0.9) { shareDim = k; share = s; break }
    }
    return {
      kpis, primary, trend,
      top: top && top.length >= 2 ? { label: fields.find(f => f.key === topDim)!.label, data: top.slice(0, 8), more: Math.max(0, top.length - 8) } : null,
      share: share && shareDim ? { label: fields.find(f => f.key === shareDim)!.label, data: share } : null,
    }
  }, [rows, fields, dateField, groupKey])
  if (!v) return null
  const charts = withCharts ? [v.trend, v.top, v.share].filter(Boolean).length : 0
  const color = v.primary ? TONE_COLOR[toneOf(v.primary.key)] : TONE_COLOR.blue
  const pl = v.primary ? t(v.primary.label) : ''
  return (
    <div className="rx-viz" data-testid={testid}>
      <div className="rx-kpis" role="list" aria-label={t('Key figures')}>
        {v.kpis.map(k => <div role="listitem" key={k.id}><RxKpiCard k={k} testid={`${testid}-kpi-${k.id}`} /></div>)}
      </div>
      {charts > 0 && <div className="rx-viz-bar">
        <button type="button" className="rx-toggle" aria-expanded={open} onClick={toggle} data-testid={`${testid}-toggle`}>{open ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />} {t(open ? 'Hide charts' : 'Show charts')}</button>
        <span className="rx-viz-note">{t('Worked out from the rows below, after the filters.')}</span>
      </div>}
      {open && charts > 0 && <div className={cx('rx-charts', `n${charts}`)}>
        {v.trend && <figure className="rx-panel rx-panel-chart" data-testid={`${testid}-trend`}>
          <figcaption><TrendingUp size={15} aria-hidden /> {pl} {t('over time')}</figcaption>
          <div className="rx-plot" role="img" aria-label={`${pl} ${t('over time')}: ${v.trend.map(p => `${p.name} ${moneyShort(p.value)}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height={190}>
              <AreaChart data={v.trend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                <defs><linearGradient id={`tr${gid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity={0.45} /><stop offset="1" stopColor={color} stopOpacity={0.04} /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickFormatter={axisNum} width={44} tickLine={false} axisLine={false} />
                <Tooltip formatter={x => [money(Number(x)), pl]} />
                <Area type="monotone" dataKey="value" stroke={color} strokeWidth={2.5} fill={`url(#tr${gid})`} dot={v.trend.length <= 14 ? { r: 3, fill: color } : false} isAnimationActive={chartAnim()} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </figure>}
        {v.top && <figure className="rx-panel rx-panel-ana" data-testid={`${testid}-top`}>
          <figcaption><BarChart3 size={15} aria-hidden /> {t('Top')} {t(v.top.label).toLowerCase()} {t('by')} {pl.toLowerCase()}{v.top.more ? <span className="rx-more">({v.top.more} {t('more in the table')})</span> : null}</figcaption>
          <div className="rx-plot" role="img" aria-label={`${t('Top')} ${t(v.top.label)}: ${v.top.data.slice(0, 5).map(d => `${d.name} ${moneyShort(d.value)}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height={Math.max(150, v.top.data.length * 24 + 20)}>
              <BarChart data={v.top.data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
                <defs><linearGradient id={`tp${gid}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor={color} stopOpacity={0.65} /><stop offset="1" stopColor={color} stopOpacity={1} /></linearGradient></defs>
                <XAxis type="number" hide domain={[0, 'dataMax']} />
                <YAxis type="category" dataKey="name" width={118} tick={{ fontSize: 11, fill: 'currentColor' }} tickFormatter={s => short(String(s))} tickLine={false} axisLine={false} />
                <Tooltip formatter={x => [money(Number(x)), pl]} cursor={{ fillOpacity: 0.08 }} />
                <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={18} isAnimationActive={chartAnim()}>
                  {v.top.data.map(d => <Cell key={d.name} fill={d.value < 0 ? '#B42318' : `url(#tp${gid})`} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </figure>}
        {v.share && <figure className="rx-panel rx-panel-table" data-testid={`${testid}-share`}>
          <figcaption><PieIcon size={15} aria-hidden /> {t('Share by')} {t(v.share.label).toLowerCase()}</figcaption>
          <div className="rx-donut">
            <div className="rx-plot" role="img" aria-label={`${t('Share by')} ${t(v.share.label)}: ${v.share.data.map(d => `${d.name} ${moneyShort(d.value)}`).join(', ')}`}>
              <PieChart width={150} height={150}><Pie data={v.share.data} dataKey="value" nameKey="name" innerRadius={44} outerRadius={70} paddingAngle={2} stroke="none" isAnimationActive={chartAnim()}>
                  {v.share.data.map((d, i) => <Cell key={d.name} fill={SLICES[i % SLICES.length]} />)}
                </Pie><Tooltip formatter={x => [money(Number(x)), pl]} /></PieChart>
            </div>
            <ul className="rx-legend">{(() => { const tot = v.share.data.reduce((s, d) => s + d.value, 0) || 1; return v.share.data.map((d, i) => <li key={d.name}><span className="sw" style={{ background: SLICES[i % SLICES.length] }} aria-hidden /><span className="nm">{d.name}</span><b>{Math.round((d.value / tot) * 100)}%</b></li>) })()}</ul>
          </div>
        </figure>}
      </div>}
    </div>
  )
}
