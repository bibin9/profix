/* AI Ask on the server (15 Dec, phase 2): the answer to one question, with the figures as a chart and a table taken
   straight from the report the server ran (never from the AI's text), and a link to that report. */
import './smart-alerts.css'
import { ArrowRight } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { t, tf } from '../lib/i18n'
import { useApp, type Route } from '../lib/store'
import { DataTable } from './DataTable'
import { chart as palette } from '../lib/theme'
import { fmtAxis } from '../lib/util'
import { lineH, mostLines, WrapTick } from '../reports/charts/WrapTick'
import type { AskAnswer as Answer, AiStatus } from '../lib/assistServer'

const COLORS = [palette.accent, palette.dark, palette.light, palette.muted, palette.mid, '#d97706', '#7c3aed', '#be123c']
const pct = (used: number, cap: number) => Math.min(100, Math.round(used / Math.max(1, cap) * 100))

/** Tokens used this month against the company's cap. */
export function AskUsage({ used, cap, month }: { used: number; cap: number; month: string }) {
  const p = pct(used, cap)
  return <p className="ask-usage" data-testid="ask-usage"><span>{tf('AI allowance for {month}:', { month })}</span><span className={`ask-meter${p >= 100 ? ' full' : ''}`} aria-hidden><span style={{ width: `${p}%` }} /></span>
    <span>{tf('{used} of {cap} tokens used ({pct}%)', { used: used.toLocaleString('en-US'), cap: cap.toLocaleString('en-US'), pct: p })}</span></p>
}

export function AskResult({ q, a }: { q: string; a: Answer }) {
  const { navigate, allPagesOf, shown } = useApp()
  const d = a.data
  const label = d?.columns.find(c => c.type === 'text')?.key, value = d?.columns.find(c => c.type === 'money')?.key ?? d?.columns.find(c => c.type === 'number')?.key
  const series = d && label && value ? d.rows.filter(r => r[value] != null).map(r => ({ name: String(r[label] ?? ''), value: Number(r[value]) })) : []
  const draw = a.chart !== 'none' && series.length > 1
  const rep = d?.report
  const canOpen = !!rep && shown(rep.module as Route['module']) && allPagesOf(rep.module as Route['module']).some(p => p.id === rep.page)
  return (
    <div className="ask-result" data-testid="ask-result" aria-live="polite">
      <p className="ask-q">{q}</p>
      <p className={`ask-a${a.status !== 'ok' ? ' neg' : ''}`} data-testid="ask-answer-text">{a.answer}</p>
      {draw && <div className="ask-chart" data-testid={`ask-chart-${a.chart}`}><ResponsiveContainer width="100%" height="100%">
        {a.chart === 'line' ? <LineChart data={series} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11 }} width={60} /><Tooltip formatter={(v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} /><Line type="monotone" dataKey="value" stroke={palette.accent} strokeWidth={2} dot isAnimationActive={false} /></LineChart>
          : a.chart === 'pie' ? <PieChart><Pie data={series.slice(0, 8)} dataKey="value" nameKey="name" outerRadius="80%" isAnimationActive={false} label={x => <WrapTick x={x.x} y={x.y} textAnchor={x.textAnchor} payload={{ value: x.name }} axis="y" px={140} fontSize={11} fill="#666" />}>{series.slice(0, 8).map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} /></PieChart>
          : <BarChart data={series.slice(0, 15)} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={tk => <WrapTick {...tk} axis="x" fontSize={11} fill="#666" />} interval={0} height={8 + lineH() * mostLines(series.slice(0, 15).map(x => String(x.name)), Math.max(56, 600 / Math.max(1, Math.min(15, series.length))), 11)} /><YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11 }} width={60} /><Tooltip formatter={(v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} /><Bar dataKey="value" fill={palette.accent} radius={[4, 4, 0, 0]} isAnimationActive={false} /></BarChart>}
      </ResponsiveContainer></div>}
      {d && <div data-testid="ask-table"><p className="small"><b>{d.title}</b></p>
        <DataTable compact cols={d.columns.map(c => ({ key: c.key, label: c.label, noProfile: true, type: c.type === 'money' ? 'aed' as const : c.type === 'number' ? 'num' as const : undefined,
          render: c.type === 'pct' ? (r: Record<string, unknown>) => r[c.key] == null ? '–' : `${r[c.key]}%` : undefined }))}
          rows={d.rows.map((r, i) => ({ _id: String(i), ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, d.columns.find(c => c.key === k)?.type === 'money' && v != null ? Number(v) : v])) }))} />
        {d.notes?.length ? <p className="small muted">{d.notes.join(' ')}</p> : null}</div>}
      <div className="ask-foot"><span className="small muted">{a.status === 'ok' ? `Answered by Claude from your reports, with your role's access · ${(a.tokens.input + a.tokens.output).toLocaleString('en-US')} tokens` : ''}</span>
        {canOpen && <button className="link small" onClick={() => navigate(rep as Route)} data-testid="ask-open-report">Open the report <ArrowRight size={13} /></button>}</div>
    </div>
  )
}

/** One line under the Ask box when AI Ask is off: who can turn it on. */
export function AskOffNote({ st }: { st: AiStatus | null }) {
  const { navigate } = useApp()
  if (!st || st.enabled) return null
  return <p className="small muted ask-off" data-testid="ask-off">{t('Answers here come from fixed questions. For any question in your own words, answered by Claude from your reports,')} {st.canManage
    ? <><button className="link small" onClick={() => navigate({ module: 'settings', page: 'assist' })} data-testid="ask-turn-on">{t('turn on AI Ask')}</button> {t('(a paid add-on, off by default).')}</>
    : <>{t('ask your administrator to turn on AI Ask (a paid add-on).')}</>}</p>
}
