/* Receivables and payables ageing side by side (four charts, 12 Dec): what customers owe us (blue) and what we owe
 * suppliers (amber), each in the same five bands of days past due, so the two can be compared band by band. The bars are
 * shared by the Monthly Ageing page (the card below) and the Home widget. Loaded with the chart library only when shown. */
import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../../lib/store'
import { t as tr, isRtl } from '../../lib/i18n'
import { useSteadyChart } from '../../lib/chartData'
import { currencyCode, fmtDate, today } from '../../lib/util'
import { ageingBoth, lopsided, minBarPx, type AgeRow, type Ageing } from './ageing'
import { ChartCard, FcEmpty, FcKey, FcTable, FcTip } from './ChartCard'
import { AGE_BAR, slant } from './AgeBar'
import { AgeBucketPicker } from '../../components/AgeBucketPicker'
import { bandName, shortBand, useAgeBounds } from '../../lib/ageBuckets'
import { FC, fcAxisNum, fcMoney, fcShort, fcTick } from './fc'
import './charts.css'


function AgeTip({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) {
  const r = active ? (payload?.[0]?.payload as AgeRow | undefined) : undefined
  if (!r) return null
  return <FcTip title={bandName(r.band)} rows={[
    { label: `${tr('Customers owe us')} (${r.invoices} ${tr(r.invoices === 1 ? 'invoice' : 'invoices')})`, value: fcMoney(r.receivable), tone: FC.blue },
    { label: `${tr('We owe suppliers')} (${r.bills} ${tr(r.bills === 1 ? 'bill' : 'bills')})`, value: fcMoney(r.payable), tone: FC.amber },
  ]} />
}

/** The grouped columns: per band, receivables then payables. showSmall (Home, round 3): when one side is under 5% of the
 *  other, each bar is labelled with its value and a bar above zero is at least 3px high, on the same axis. */
type AgePick = (band: number, side: 'receivable' | 'payable') => void
export function AgeingBars({ a, height = 240, showSmall, onPick }: { a: Ageing; height?: number; showSmall?: boolean; /** Home: a bar lists the invoices or bills in it */ onPick?: AgePick }) {
  const act = (side: 'receivable' | 'payable') => onPick ? { cursor: 'pointer', onClick: (_: unknown, i: number) => onPick(i, side) } : {}
  const data = a.rows.map(r => ({ ...r, short: tr(shortBand(r.band)) }))
  const small = !!showSmall && lopsided(a.receivable, a.payable)
  const floor = (v: number | undefined | null) => minBarPx(Number(v ?? 0), small)
  const label = small ? <LabelList position="top" formatter={(v: unknown) => (Math.abs(Number(v)) > 0.004 ? fcAxisNum(Number(v)) : '')} className="fc-barlabel" /> : null
  // the steady hook keeps the figures still; the bars themselves are drawn at once (AGE_BAR), never blank first
  const anim = useSteadyChart(data).anim
  return (
    <div className="fc-chart fc-vars" style={{ height }} data-testid="ageing-bars" data-small={small || undefined}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 22, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%" accessibilityLayer>
          <CartesianGrid vertical={false} stroke={FC.grid} />
          <XAxis reversed={isRtl()} dataKey="short" tick={fcTick} tickLine={false} interval={0} {...slant(data.length)} />
          <YAxis orientation={isRtl() ? 'right' : 'left'} tick={fcTick} tickFormatter={fcAxisNum} width={46} axisLine={false} tickLine={false} label={{ value: currencyCode(), position: 'top', offset: 10, fontSize: 11, fill: 'var(--fc-axis)' }} />
          <Tooltip content={AgeTip} cursor={{ fill: 'rgba(50,117,204,.08)' }} />
          <ReferenceLine y={0} stroke="var(--fc-axis)" />
          <Bar dataKey="receivable" name={tr('Customers owe us')} fill={FC.blue} radius={[4, 4, 0, 0]} maxBarSize={30} minPointSize={small ? floor : undefined} {...anim} {...AGE_BAR} {...act('receivable')}>{label}</Bar>
          <Bar dataKey="payable" name={tr('We owe suppliers')} fill={FC.amber} radius={[4, 4, 0, 0]} maxBarSize={30} minPointSize={small ? floor : undefined} {...anim} {...AGE_BAR} {...act('payable')}>{label}</Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
export function AgeingLegend() {
  return <><FcKey color={FC.blue} label={tr('Customers owe us (receivables)')} /><FcKey color={FC.amber} label={tr('We owe suppliers (payables)')} /></>
}
export function AgeingStats({ a }: { a: Ageing }) {
  return (
    <p className="fc-stats" data-testid="ageing-stats">
      <span>{tr('Customers owe us')} <b className="num">{fcShort(a.receivable)}</b> · {tr('overdue')} <b className="num">{fcShort(a.recOverdue)}</b></span>
      <span>{tr('We owe suppliers')} <b className="num">{fcShort(a.payable)}</b> · {tr('overdue')} <b className="num">{fcShort(a.payOverdue)}</b></span>
    </p>
  )
}
export function AgeingTable({ a, testid, onPick }: { a: Ageing; testid: string; onPick?: AgePick }) {
  // the same drill-down for keyboard and table users: the count opens the list
  const n = (count: number, band: number, side: 'receivable' | 'payable') => onPick && count ? <button type="button" className="link" onClick={() => onPick(band, side)} aria-label={`${tr(side === 'receivable' ? 'Customers owe us' : 'We owe suppliers')}, ${bandName(a.rows[band].band)}: ${count}`}>{count}</button> : String(count)
  return <FcTable testid={testid} caption={tr('Receivables and payables by days past due')} cols={[tr('Days past due'), tr('Customers owe us'), tr('Invoices'), tr('We owe suppliers'), tr('Bills')]}
    rows={[...a.rows.map((r, i) => ({ key: r.band, cells: [bandName(r.band), fcMoney(r.receivable), n(r.invoices, i, 'receivable'), fcMoney(r.payable), n(r.bills, i, 'payable')] })),
      { key: 'total', cells: [tr('Total'), fcMoney(a.receivable), String(a.rows.reduce((s, r) => s + r.invoices, 0)), fcMoney(a.payable), String(a.rows.reduce((s, r) => s + r.bills, 0))] }]} />
}

/** The card on the Monthly Ageing page: balances today for the branch in the top bar (and only the branches the user may see). */
export default function AgeingCard() {
  const { idx, prefs, branchesAllowed } = useApp()
  const T = today(), ages = useAgeBounds('ar')
  const [table, setTable] = useState(false)
  const branchKey = branchesAllowed === 'all' ? 'all' : branchesAllowed.join(',')
  const a = useMemo(() => ageingBoth(idx, T, { branch: prefs.branch, branches: branchKey === 'all' ? 'all' : branchKey.split(',') }, ages.bounds), [idx, T, prefs.branch, branchKey, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const scope = prefs.branch === 'all' ? tr('All branches') : idx.branches.get(prefs.branch)?.name ?? prefs.branch
  const empty = a.receivable < 0.005 && a.payable < 0.005
  return (
    <ChartCard title={tr('Receivables and payables by age')} testid="ageing-chart" table={table} setTable={empty ? undefined : setTable}
      sub={<>{tr('Balances today')}, {fmtDate(T)} · {scope} · {tr('days past the due date')}, {currencyCode()} {tr('incl. VAT')}</>}
      legend={!empty && <AgeingLegend />}>
      {empty ? <FcEmpty>{tr('Nothing is owed either way: every invoice and bill is settled.')}</FcEmpty> : <>
        <AgeingStats a={a} />
        <div className="age-pick"><AgeBucketPicker key={ages.key} value={ages.key} onChange={ages.set} testid="ageing-chart-buckets" /></div>
        {table ? <AgeingTable a={a} testid="ageing-chart-tbl" /> : <AgeingBars a={a} />}
      </>}
    </ChartCard>
  )
}
