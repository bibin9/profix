/* Bank & Cash: the book balance over time, for one bank or cash account or all of them together (four charts, 12 Dec).
 * The line is blue above zero and red below it, the zero line is drawn firmly, and the lowest point is marked, so an account
 * going into overdraft is plain at a glance. Loaded with the chart library only when the page shows it. */
import { useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { JournalEntry } from '../../lib/accounting'
import type { Account } from '../../lib/types'
import { t as tr, isRtl } from '../../lib/i18n'
import { useChartMotion } from '../../lib/motion'
import { addDays, currencyCode, fmtDate, today } from '../../lib/util'
import { balanceTint, bankBalanceSeries, plotLowest, plotPoints, stepFor, type BalancePoint } from './bankBalance'
import { ChartCard, FcEmpty, FcKey, FcTable, FcTip } from './ChartCard'
import { FC, fcAxisNum, fcMoney, fcShort, fcTick } from './fc'

const RANGES = [{ m: 3, label: 'Last 3 months' }, { m: 6, label: 'Last 6 months' }, { m: 12, label: 'Last 12 months' }] as const
const dayMonth = (d: string) => fmtDate(d).replace(/\s\d{4}$/, '')

export default function BankBalanceChart({ entries, banks }: { entries: JournalEntry[]; banks: Pick<Account, 'code' | 'name'>[] }) {
  const T = today()
  const [acc, setAcc] = useState<string>('all')
  const [months, setMonths] = useState<3 | 6 | 12>(3)
  const [table, setTable] = useState(false)
  const codeKey = acc === 'all' ? banks.map(b => b.code).join(',') : acc
  const from = addDays(T, -Math.round(months * 30.44) + 1)
  const step = stepFor(from, T)
  const s = useMemo(() => bankBalanceSeries(entries, codeKey ? codeKey.split(',') : [], from, T, step), [entries, codeKey, from, T, step])
  // a quiet start at zero is left off the plot, so a few days of activity read as days, not as a jump at the edge (UX review 11 Dec)
  const pts = useMemo(() => plotPoints(s), [s])
  const anim = useChartMotion(pts)
  const trimmed = pts.length < s.points.length
  const shownFrom = pts[0]?.from ?? from
  // with only a few days of activity each of them gets a dot, so a single day's movement is visible
  const moved = pts.filter(p => p.moneyIn || p.moneyOut).length
  const vals = s.points.map(p => p.balance)
  const max = Math.max(0, ...vals), min = Math.min(0, ...vals)
  const lineMax = Math.max(...vals), lineMin = Math.min(...vals)
  // where zero falls on the line's own height and on the area's (which always reaches zero), for the blue-to-red split; red
  // only below zero, never at exactly zero (round 3: a flat stretch at zero had a faint red edge under the zero line)
  const { below, lineOff, areaOff } = balanceTint(vals)
  const flat = lineMax === lineMin
  // the lowest balance named under the title is the lowest the chart draws (round 3)
  const lowest = plotLowest(pts)
  const lowPt = pts.reduce<BalancePoint | null>((a, p) => (!a || p.low < a.low ? p : a), null)
  const name = acc === 'all' ? tr('All bank and cash accounts') : `${acc} · ${banks.find(b => b.code === acc)?.name ?? ''}`
  const cc = currencyCode()
  const gid = `fcb-${acc}`
  const tip = ({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) => {
    const p = active ? (payload?.[0]?.payload as BalancePoint | undefined) : undefined
    if (!p) return null
    const title = step === 'week' && p.from !== p.date ? `${fmtDate(p.from)} – ${fmtDate(p.date)}` : fmtDate(p.date)
    return <FcTip title={title} rows={[
      { label: tr(step === 'week' ? 'Balance at the end of the week' : 'Balance at the end of the day'), value: fcMoney(p.balance), tone: p.balance < -0.004 ? FC.low : FC.blue },
      { label: tr('Money in'), value: fcMoney(p.moneyIn) }, { label: tr('Money out'), value: fcMoney(p.moneyOut) },
      ...(step === 'week' && p.low < p.balance - 0.004 ? [{ label: tr('Lowest in the week'), value: fcMoney(p.low), tone: p.low < -0.004 ? FC.low : undefined }] : []),
    ]} hint={p.low < -0.004 ? tr('Below zero: more went out than the books show coming in.') : undefined} />
  }
  const tools = <>
    <select value={acc} onChange={e => setAcc(e.target.value)} aria-label={tr('Account')} data-testid="bank-chart-account">
      <option value="all">{tr('All bank and cash accounts')}</option>
      {banks.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}
    </select>
    <select value={months} onChange={e => setMonths(Number(e.target.value) as 3 | 6 | 12)} aria-label={tr('Period')} data-testid="bank-chart-range">
      {RANGES.map(r => <option key={r.m} value={r.m}>{tr(r.label)}</option>)}
    </select>
  </>
  const sub = <>{name} · {fmtDate(shownFrom)} – {fmtDate(T)}{trimmed && <> ({tr('from the first money in or out')})</>} · {tr(step === 'week' ? 'balance at the end of each week' : 'balance at the end of each day')}, {cc}</>
  return (
    <ChartCard title={tr('Balance over time')} sub={sub} tools={tools} testid="bank-chart" table={table} setTable={banks.length ? setTable : undefined}
      legend={banks.length > 0 && <><FcKey color={FC.blue} label={tr('Balance at or above zero')} line /><FcKey color={FC.low} label={tr('Below zero')} line /><FcKey color={FC.axis} label={tr('Zero')} line /></>}>
      {!banks.length ? <FcEmpty>{tr('There is no bank or cash account yet.')}</FcEmpty> : !s.entries && Math.abs(s.opening) < 0.005
        ? <FcEmpty>{tr('No money in or out of this account in the period.')}</FcEmpty>
        : <>
          <p className="fc-stats" data-testid="bank-chart-stats">
            <span>{tr('Opening')} <b className="num">{fcShort(s.opening)}</b></span>
            <span>{tr('Now')} <b className="num">{fcShort(s.closing)}</b></span>
            {lowest && <span className={lowest.balance < -0.004 ? 'fc-bad' : undefined} data-testid="bank-chart-lowest">{tr('Lowest balance')} <b className="num">{fcShort(lowest.balance)}</b> ({dayMonth(lowest.date)})</span>}
            {s.belowZeroDays > 0 && <span className="fc-bad" data-testid="bank-chart-below"><AlertTriangle size={14} aria-hidden /><b className="num">{s.belowZeroDays}</b> {tr(s.belowZeroDays === 1 ? 'day below zero' : 'days below zero')}</span>}
          </p>
          {table
            ? <FcTable testid="bank-chart-tbl" caption={`${tr('Balance over time')}: ${name}`} cols={[tr(step === 'week' ? 'Week ending' : 'Date'), tr('Balance'), tr('Money in'), tr('Money out')]}
              rows={s.points.filter(p => step === 'week' || p.moneyIn || p.moneyOut || p === s.points[0] || p === s.points[s.points.length - 1]).map(p => ({ key: p.date, flag: p.low < -0.004, cells: [fmtDate(p.date), fcMoney(p.balance), p.moneyIn ? fcMoney(p.moneyIn) : '–', p.moneyOut ? fcMoney(p.moneyOut) : '–'] }))} />
            : <div className="fc-chart" style={{ height: 260 }} data-testid="bank-chart-plot">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={pts} margin={{ top: 22, right: 10, bottom: 0, left: 0 }} accessibilityLayer>
                  <defs>
                    <linearGradient id={`${gid}-l`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset={lineOff} style={{ stopColor: FC.blue }} /><stop offset={lineOff} style={{ stopColor: FC.low }} />
                    </linearGradient>
                    <linearGradient id={`${gid}-a`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset={areaOff} style={{ stopColor: FC.blue, stopOpacity: 0.14 }} /><stop offset={areaOff} style={{ stopColor: FC.low, stopOpacity: 0.18 }} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={FC.grid} />
                  <XAxis reversed={isRtl()} dataKey="date" tick={fcTick} tickLine={false} tickFormatter={dayMonth} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis orientation={isRtl() ? 'right' : 'left'} tick={fcTick} tickFormatter={fcAxisNum} width={48} axisLine={false} tickLine={false} domain={max > min ? [min, max] : ['auto', 'auto']} label={{ value: cc, position: 'top', offset: 10, fontSize: 11, fill: 'var(--fc-axis)' }} />
                  <Tooltip content={tip} cursor={{ stroke: 'var(--fc-axis)', strokeDasharray: '3 3' }} />
                  <Area dataKey="balance" type="linear" stroke="none" fill={flat ? (below ? FC.low : FC.blue) : below ? `url(#${gid}-a)` : FC.blue} fillOpacity={flat ? 0.15 : below ? 1 : 0.14} baseValue={0} {...anim} activeDot={false} />
                  {/* the value axis already prints 0 on this line; a label of its own drew a second 0 on top of it (UX review 11 Dec) */}
                  <ReferenceLine y={0} stroke="var(--fc-axis)" strokeWidth={1.5} ifOverflow="extendDomain" />
                  <Line dataKey="balance" name={tr('Balance')} type="linear" stroke={flat ? (below ? FC.low : FC.blue) : below ? `url(#${gid}-l)` : FC.blue} strokeWidth={2} {...anim}
                    dot={step === 'week' ? (d: { cx?: number; cy?: number; payload?: BalancePoint; index?: number }) => d.payload && d.payload.low < -0.004 ? <circle key={d.index} cx={d.cx} cy={d.cy} r={4} fill={FC.low} stroke="var(--card)" strokeWidth={2} /> : <g key={d.index} />
                      : moved <= 10 ? (d: { cx?: number; cy?: number; payload?: BalancePoint; index?: number }) => d.payload && (d.payload.moneyIn || d.payload.moneyOut) ? <circle key={d.index} cx={d.cx} cy={d.cy} r={4} fill={d.payload.balance < -0.004 ? FC.low : FC.blue} stroke="var(--card)" strokeWidth={2} data-testid="bank-chart-day-dot" /> : <g key={d.index} /> : false}
                    activeDot={{ r: 5 }} />
                  {step === 'day' && lowPt && lowPt.low < 0 && <ReferenceDot x={lowPt.date} y={lowPt.low} r={5} fill={FC.low} stroke="var(--card)" strokeWidth={2}
                    label={{ value: tr('Lowest'), position: 'top', offset: 10, fontSize: 11, fill: 'var(--fc-low)' }} />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>}
        </>}
    </ChartCard>
  )
}
