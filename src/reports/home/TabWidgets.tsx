/* The widgets of the Home tabs (dashboard ideas, 23 Dec): daily sales against working-day targets, quotations won and
 * lost, collected against due, post-dated cheques, data checks, slow stock and suppliers' delivery dates. They sit in the
 * same frame as the other Home charts, follow the same selection, and each bar opens the list of documents behind it in a
 * panel beside the chart, so the user never leaves Home to see what a figure is made of. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { SidePanel } from '../../components/SidePanel'
import { t as tr, tf, tCount, isRtl, getLang, listComma } from '../../lib/i18n'
import { useChartMotion } from '../../lib/motion'
import { isScreenBased } from '../../lib/screens'
import { addMonths } from '../../lib/salesperf'
import { SERVER, api } from '../../lib/server'
import { useApp, type Route } from '../../lib/store'
import { currencyCode, cx, fmtDate, fmtQty, monthLabel } from '../../lib/util'
import { FcTable } from '../charts/ChartCard'
import { LINE_H, WrapTick, mostLines } from '../charts/WrapTick'
import { useGoReport } from '../dashBits'
import type { OpenInvoice, Slice } from './data'
import { C, DataTable, Empty, Frame, OpenLink, RankBars, TipBox, ViewToggle, axisNum, axisTick, compact, dimmed, isSel, money, pct, short, toggleSel, type TipProps, type WP } from './HomeDash'
import { SLOW_DAYS, USUAL_DAYS, chequesBy, collectedDue, dailyGrid, quotesBy, slowStock, supplierTimes, type DayCell, type DayRow, type OpenBill, type WorkingDays } from './tabFigures'

type Open = ReturnType<typeof useApp>['openDrawer']

/* ---------- the list behind a figure ---------- */
export interface ListSpec { title: string; sub?: string; cols: string[]; rows: { key: string; label: string; cells: ReactNode[]; open?: () => void }[]; total?: ReactNode[]; note?: string }
/** The panel and the function that opens it. A document opened from the list comes over it, and the list stays. */
export function useList(): [ReactNode, (s: ListSpec) => void] {
  const { role } = useApp()
  const [at, setAt] = useState<{ spec: ListSpec; anchor: HTMLElement | null } | null>(null)
  const show = useCallback((spec: ListSpec) => setAt({ spec, anchor: document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null }), [])
  if (!at) return [null, show]
  const { spec } = at, plain = isScreenBased(role.perms) // a role given screens one by one reads the list; it opens nothing from Home
  const rows = spec.rows.map(r => ({ key: r.key, cells: [r.open && !plain ? <button key="o" type="button" className="link" onClick={r.open}>{r.label}</button> : r.label, ...r.cells] }))
  return [<SidePanel key="list" below title={spec.title} sub={spec.sub} anchor={at.anchor} onClose={() => setAt(null)} testid="home-list">
    {spec.note && <p className="small muted">{spec.note}</p>}
    {!rows.length ? <p className="muted">{tr('Nothing here for this selection.')}</p>
      : <div className="hd-list"><FcTable testid="home-list-tbl" caption={spec.title} cols={spec.cols} rows={spec.total ? [...rows, { key: '__total', cells: spec.total }] : rows} /></div>}
  </SidePanel>, show]
}
const add = (xs: number[]) => Math.round(xs.reduce((a, x) => a + x, 0) * 100) / 100
const lateText = (n: number) => (n > 0 ? tCount(n, 'day', 'days') : tr('Not due'))
export function invoiceList(xs: OpenInvoice[], title: string, open: Open): ListSpec {
  return { title, sub: `${tCount(xs.length, 'invoice', 'invoices')} · ${currencyCode()} ${tr('incl. VAT')}`, cols: [tr('Invoice'), tr('Customer'), tr('Due date'), tr('Days late'), tr('Balance')],
    rows: xs.map(i => ({ key: i.id, label: i.no, open: () => open({ kind: 'invoice', id: i.id }), cells: [i.customer, fmtDate(i.dueDate), lateText(i.late), money(i.balance)] })), total: [tr('Total'), '', '', '', money(add(xs.map(i => i.balance)))] }
}
export function billList(xs: OpenBill[], title: string, open: Open): ListSpec {
  return { title, sub: `${tCount(xs.length, 'bill', 'bills')} · ${currencyCode()} ${tr('incl. VAT')}`, cols: [tr('Bill'), tr('Supplier'), tr('Due date'), tr('Days late'), tr('Balance')],
    rows: xs.map(i => ({ key: i.id, label: i.no, open: () => open({ kind: 'bill', id: i.id }), cells: [i.supplier, fmtDate(i.dueDate), lateText(i.late), money(i.balance)] })), total: [tr('Total'), '', '', '', money(add(xs.map(i => i.balance)))] }
}

/* ---------- daily sales against target ---------- */
/** The company's working days, read again when the books are; the usual week until they arrive or when there is no server. */
function useWorkingDays(key: unknown): WorkingDays | null {
  const [w, setW] = useState<WorkingDays | null>(SERVER ? null : USUAL_DAYS)
  useEffect(() => { let live = true; if (SERVER) api<WorkingDays>('GET', '/home/working-days').then(r => { if (live) setW(r) }, () => { if (live) setW(v => v ?? USUAL_DAYS) }); return () => { live = false } }, [key])
  return w
}
const DAY_WORDS: Record<DayCell['state'], string> = { met: 'Target met', near: 'Within 10%', below: 'Below target', open: 'Today, still open', none: 'No target set', off: 'Day off', holiday: 'Public holiday', future: 'Still to come' }
/** A sign beside the colour, so a day reads without seeing the colour. */
const DAY_SIGN: Partial<Record<DayCell['state'], string>> = { met: '✓', near: '≈', below: '▾', holiday: '★' }
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(getLang() === 'ar' ? 'ar-AE' : 'en-GB', { weekday: 'short', timeZone: 'UTC' })
export function DailyW(p: WP) {
  const { openDrawer, navigate, pagesOf } = useApp()
  const cal = useWorkingDays(p.scope.idx), now = p.scope.today.slice(0, 7)
  const [month, setMonth] = useState(now)
  const [panel, show] = useList()
  const box = useRef<HTMLDivElement>(null)
  const g = useMemo(() => dailyGrid(p.scope, cal ?? USUAL_DAYS, month, p.sel), [p.scope, cal, month, p.sel])
  // the current month opens at today, so a phone does not start on the 1st
  useEffect(() => {
    const b = box.current, td = b?.querySelector<HTMLElement>('[data-today]')
    if (!b || !td) return
    const t = td.getBoundingClientRect(), v = b.getBoundingClientRect()
    b.scrollLeft += isRtl() ? Math.min(0, t.left - v.left - 90) : Math.max(0, t.right - v.right + 90)
  }, [month, cal, g.rows.length])
  const say = (r: DayRow, c: DayCell) => `${r.name}, ${fmtDate(c.date)}: ${money(c.net)}. ${tr(DAY_WORDS[c.state])}${c.holiday ? `: ${c.holiday}` : ''}${c.target ? `. ${tr('Target')} ${money(c.target)}` : ''}`
  const day = (r: DayRow, c: DayCell) => show({ title: `${r.name} · ${fmtDate(c.date)}`, sub: `${tr(DAY_WORDS[c.state])}${c.holiday ? `: ${c.holiday}` : ''}`,
    note: c.target ? tf('Sold {net} against a target of {target}: the month’s target of {month} shared over {n} working days.', { net: money(c.net), target: money(c.target), month: money(r.target), n: r.workDays })
      : c.state === 'none' ? tr('No sales target is set for this salesperson this month.') : tr('A holiday or day off has no target. What is sold still counts towards the month.'),
    cols: [tr('Invoice'), tr('Customer'), tr('Net sales')], rows: c.invoices.map(i => ({ key: i.id, label: i.no, open: () => openDrawer({ kind: 'invoice', id: i.id }), cells: [i.customer, money(i.net)] })), total: [tr('Total'), '', money(c.net)] })
  const canOpen = pagesOf('reports').some(x => x.id === 'sales-performance')
  const noTarget = g.rows.length > 0 && !g.rows.some(r => r.target > 0)
  return (
    <Frame cfg={p.cfg} title="Daily sales against target" basis="period" applied={g.applied} sel={p.sel} edit={p.edit} testid="hw-daily-sales"
      meta={`${tr('Net sales by invoice date, before returns')}${listComma()}${currencyCode()} ${tr('excl. VAT')} · ${tr('month target shared over working days')}`}
      tools={<><span className="hd-month" role="group" aria-label={tr('Month')}>
        <button type="button" className="hw-icon" onClick={() => setMonth(m => addMonths(m, -1))} aria-label={tr('Previous month')} data-testid="hw-daily-prev">{isRtl() ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}</button>
        <b data-testid="hw-daily-month">{monthLabel(month)}</b>
        {month < now && <button type="button" className="hw-icon" onClick={() => setMonth(m => addMonths(m, 1))} aria-label={tr('Next month')} data-testid="hw-daily-next">{isRtl() ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}</button>}
      </span>{canOpen && <OpenLink label="Open Sales Performance" go={() => navigate({ module: 'reports', page: 'sales-performance' } as Route)} testid="hw-daily-sales" />}</>}
      foot={<span className="hw-legend">{(['met', 'near', 'below', 'holiday', 'off', 'future'] as const).map(k => <span key={k}><i className={`dg-key dg-${k}`} aria-hidden>{DAY_SIGN[k]}</i>{tr(DAY_WORDS[k])}</span>)}
        <span className="muted" data-testid="hw-daily-days">{tr(cal?.set ? 'Working days and holidays come from Working hours and holidays in Workflow Studio.' : 'Monday to Friday, until working hours and holidays are set in Workflow Studio.')}</span></span>}>
      {!cal ? <div className="chart-loading" aria-busy="true" /> : !g.rows.length ? <Empty>{tr('No salespeople yet, and no sales in this month.')}</Empty> : <>
        {noTarget && <p className="hd-hint" data-testid="hw-daily-notarget">{tr('No sales targets are set for this month. Set them in Sales Performance to see each day against its target.')}</p>}
        <div className="hw-table-wrap dg-wrap" ref={box} tabIndex={0} role="region" aria-label={tr('Daily sales against target')}><table className="hw-table dg" data-testid="hw-daily-tbl">
          <caption className="sr-only">{tr('Daily sales against target')}, {monthLabel(month)}</caption>
          <thead><tr><th scope="col">{tr('Salesperson')}</th><th scope="col" className="num">{tr('Target to date')}</th><th scope="col" className="num">{tr('Sold')}</th><th scope="col" className="num">%</th>
            {g.days.map(x => <th key={x} scope="col" className={cx('dg-day', x === p.scope.today && 'dg-today')} data-today={x === p.scope.today || undefined}><span>{weekday(x)}</span>{Number(x.slice(8))}</th>)}</tr></thead>
          <tbody>{g.rows.map(r => <tr key={r.id} data-testid={`hw-daily-row-${r.id}`}><th scope="row">{r.name === 'Not tagged' || r.name === 'Counter (POS)' ? tr(r.name) : r.name}</th>
            <td className="num" title={`${tr('Month target')} ${money(r.target)} · ${tf('{done} of {n} working days', { done: r.doneDays, n: r.workDays })}`}>{r.target ? compact(r.toDate) : '–'}</td><td className="num">{compact(r.sold)}</td>
            <td className={cx('num', r.pct != null && (r.pct >= 1 ? 'dg-ok' : r.pct < 0.9 && 'dg-low'))}>{pct(r.pct, 0)}</td>
            {r.cells.map(c => <td key={c.date} className={cx('dg-cell', `dg-${c.state}`)}><button type="button" onClick={() => day(r, c)} aria-label={say(r, c)} title={say(r, c)} disabled={c.state === 'future' && !c.net} data-testid={`hw-daily-${r.id}-${c.date}`}>
              {Math.abs(c.net) > 0.004 ? compact(c.net) : c.state === 'future' || c.state === 'off' ? '' : c.state === 'holiday' ? '' : '0'}<i aria-hidden>{DAY_SIGN[c.state] ?? ''}</i></button></td>)}
          </tr>)}
          <tr className="dg-total"><th scope="row">{tr('Total')}</th><td className="num">{g.total.target ? compact(g.total.toDate) : '–'}</td><td className="num" data-testid="hw-daily-sold" title={money(g.total.sold)}>{compact(g.total.sold)}</td><td className="num" title={g.total.target ? tr('Sales by people with a target, against their target to date.') : undefined}>{pct(g.total.pct, 0)}</td>
            {g.total.byDay.map((v, i) => <td key={g.days[i]} className="num">{v ? compact(v) : ''}</td>)}</tr></tbody>
        </table></div>
      </>}
      {panel}
    </Frame>
  )
}

/* ---------- shared: a bar chart of two sides ---------- */
interface Two { key: string; name: string; a: number; b: number }
function TwoBars({ rows, a, b, tip, pick, selected, testid, height = 240 }: { rows: Two[]; a: { label: string; color: string }; b: { label: string; color: string }; tip: (x: TipProps) => ReactNode; pick: (r: Two, side: 'a' | 'b') => void; selected?: string | null; testid: string; height?: number }) {
  const anim = useChartMotion(rows)
  const bar = (side: 'a' | 'b', s: { label: string; color: string }) => <Bar dataKey={side} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={30} cursor="pointer" onClick={(_: unknown, i: number) => rows[i] && pick(rows[i], side)} {...anim}>
    {rows.map(r => <Cell key={r.key} fill={s.color} fillOpacity={selected && selected !== r.key ? 0.3 : 1} />)}
    <LabelList dataKey={side} position="top" formatter={(v: unknown) => (Number(v) ? compact(Number(v)) : '')} className="hw-barlabel" />
  </Bar>
  return <div className="hw-chart" style={{ height }} data-testid={`${testid}-bars`}>
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 22, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="20%" accessibilityLayer>
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis reversed={isRtl()} dataKey="name" tick={tk => <WrapTick {...tk} axis="x" px={Math.max(54, Number(tk.width ?? 0) / Math.max(1, Number(tk.visibleTicksCount ?? 1)))} {...axisTick} fontSize={11} />} height={8 + LINE_H * mostLines(rows.map(r => r.name), 48, 11)} tickLine={false} interval={0} />
        <YAxis orientation={isRtl() ? 'right' : 'left'} tick={axisTick} tickFormatter={axisNum} width={46} axisLine={false} tickLine={false} label={{ value: currencyCode(), position: 'top', offset: 8, fontSize: 11, fill: 'var(--hd-axis)' }} />
        <Tooltip content={tip} cursor={{ fill: 'rgba(50,117,204,.08)' }} />
        <ReferenceLine y={0} stroke="var(--hd-axis)" />
        {bar('a', a)}{bar('b', b)}
      </BarChart>
    </ResponsiveContainer>
    <ul className="hw-srlist" aria-label={tr('Select a bar')}>{rows.flatMap(r => (['a', 'b'] as const).filter(k => r[k]).map(k => <li key={r.key + k}><button type="button" onClick={() => pick(r, k)} data-testid={`${testid}-pick-${r.key}-${k}`}>{r.name}, {(k === 'a' ? a : b).label}: {money(r[k])}</button></li>))}</ul>
  </div>
}
const Keys = ({ keys }: { keys: { label: string; color: string }[] }) => <>{keys.map(k => <span key={k.label}><i style={{ background: k.color }} aria-hidden />{k.label}</span>)}</>

/* ---------- collected against due ---------- */
export function CollectW(p: WP) {
  const { openDrawer } = useApp(), goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const [panel, show] = useList()
  const lang = getLang()
  const r = useMemo(() => collectedDue(p.scope, 6, p.sel), [p.scope, p.sel, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => r.data.map((d): Two => ({ key: d.month, name: d.name, a: d.due, b: d.collected })), [r])
  const any = r.data.some(d => d.due || d.collected), rate = (d: { due: number; collected: number }) => (d.due > 0.004 ? d.collected / d.due : null)
  const month = p.sel?.dim === 'month' ? p.sel.value : null
  const A = { label: tr('Fell due'), color: C.net }, B = { label: tr('Collected'), color: C.gp }
  const unpaid = (m: string) => { const d = r.data.find(x => x.month === m); if (d) show(invoiceList(d.invoices, tf('Due in {month} and still unpaid', { month: d.name }), openDrawer)) }
  const tip = ({ active, payload }: TipProps) => { const t = active ? payload?.[0]?.payload as Two | undefined : undefined, d = t && r.data.find(x => x.month === t.key)
    return d ? <TipBox title={d.name} rows={[{ label: A.label, value: money(d.due), tone: A.color }, { label: B.label, value: money(d.collected), tone: B.color }, { label: tr('Cheques cleared, inside collected'), value: money(d.cheques) }, { label: tr('Collected of due'), value: pct(rate(d), 0) }, { label: tr('Still unpaid'), value: money(d.unpaid) }]} hint={tr('Click to filter the other widgets to this month')} /> : null }
  return (
    <Frame cfg={p.cfg} title="Collected against due" basis="period" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-collected" meta={`${tr('last 6 months')}${listComma()}${currencyCode()} ${tr('incl. VAT')}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-collected" /><OpenLink label="Open Receivables Ageing" go={() => goReport('receivables-aging', { branch: p.scope.branch })} testid="hw-collected" /></>}
      foot={<span className="hw-legend"><Keys keys={[A, B]} /><span className="muted">{tr('A post-dated cheque counts as collected on the day it clears.')}</span></span>}>
      {!any ? <Empty>{tr('Nothing fell due and nothing was collected in the last six months.')}</Empty> : table
        ? <DataTable testid="hw-collected-tbl" caption={tr('Collected against due')} cols={[tr('Month'), A.label, B.label, tr('Collected of due'), tr('Still unpaid')]}
          rows={r.data.map(d => ({ key: d.month, cells: [d.name, money(d.due), money(d.collected), pct(rate(d), 0), money(d.unpaid)], on: () => toggleSel(p, 'month', d.month, d.name), sel: month === d.month, open: d.invoices.length ? () => unpaid(d.month) : undefined }))} />
        : <TwoBars rows={rows} a={A} b={B} tip={tip} selected={month} pick={d => toggleSel(p, 'month', d.key, d.name)} testid="hw-collected" />}
      {panel}
    </Frame>
  )
}

/* ---------- post-dated cheques ---------- */
export function ChequeW(p: WP) {
  const { openDrawer, navigate, pagesOf, idx } = useApp()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const [panel, show] = useList()
  const lang = getLang()
  const r = useMemo(() => chequesBy(p.scope, p.range, p.sel), [p.scope, p.range, p.sel])
  const rows = useMemo(() => r.rows.map((d): Two => ({ key: d.name, name: tr(d.name), a: d.received, b: d.issued })), [r, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const A = { label: tr('From customers'), color: C.net }, B = { label: tr('To suppliers'), color: C.prior }
  const list = (key: string, side: 'a' | 'b') => { const d = r.rows.find(x => x.name === key)!, xs = side === 'a' ? d.receivedList : d.issuedList
    show({ title: `${side === 'a' ? A.label : B.label}: ${tr(d.name)}`, sub: tCount(xs.length, 'cheque', 'cheques'), cols: [tr('Number'), tr(side === 'a' ? 'Customer' : 'Supplier'), tr('Cheque no.'), tr('Cheque date'), tr('Status'), tr('Amount')],
      rows: xs.map(c => ({ key: c.id, label: c.no, open: () => openDrawer({ kind: 'pdc', id: c.id }), cells: [(side === 'a' ? idx.customers : idx.suppliers).get(c.partyId)?.name ?? c.partyId, c.chequeNo, fmtDate(c.chequeDate), tr(c.status), money(c.amount)] })), total: [tr('Total'), '', '', '', '', money(add(xs.map(c => c.amount)))] }) }
  const tip = ({ active, payload }: TipProps) => { const t = active ? payload?.[0]?.payload as Two | undefined : undefined, d = t && r.rows.find(x => x.name === t.key)
    return d ? <TipBox title={tr(d.name)} rows={[{ label: `${A.label} (${d.receivedList.length})`, value: money(d.received), tone: A.color }, { label: `${B.label} (${d.issuedList.length})`, value: money(d.issued), tone: B.color }]} hint={tr('Click a bar to list the cheques')} /> : null }
  const n = (c: number, v: number) => `${money(v)}${c ? ` (${c})` : ''}`
  return (
    <Frame cfg={p.cfg} title="Post-dated cheques" basis="balance" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-cheques" meta={`${tr('by cheque date')} · ${tr('bounced')}: ${tr(p.range.label)}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-cheques" />{pagesOf('finance').some(x => x.id === 'cheques') && <OpenLink label="Open Post-Dated Cheques" go={() => navigate({ module: 'finance', page: 'cheques' } as Route)} testid="hw-cheques" />}</>}
      foot={<span className="hw-legend"><Keys keys={[A, B]} /></span>}>
      {!r.rows.some(d => d.received || d.issued) ? <Empty kind="zero">{tr('No cheques are waiting, and none bounced in this period.')}</Empty> : table
        ? <DataTable testid="hw-cheques-tbl" caption={tr('Post-dated cheques')} cols={[tr('When'), A.label, B.label]} rows={r.rows.map(d => ({ key: d.name, cells: [tr(d.name), n(d.receivedList.length, d.received), n(d.issuedList.length, d.issued)],
          on: d.receivedList.length ? () => list(d.name, 'a') : undefined, open: d.issuedList.length ? () => list(d.name, 'b') : undefined }))} />
        : <TwoBars rows={rows} a={A} b={B} tip={tip} pick={(d, side) => list(d.key, side)} testid="hw-cheques" />}
      {panel}
    </Frame>
  )
}

/* ---------- quotations ---------- */
export function QuoteW(p: WP) {
  const { openDrawer, navigate, shown, pagesOf } = useApp()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const [panel, show] = useList()
  const lang = getLang()
  const r = useMemo(() => quotesBy(p.scope, p.range, p.sel), [p.scope, p.range, p.sel])
  const total = add(r.rows.map(x => x.value))
  const rows = useMemo(() => r.rows.filter(x => x.count).map((x): Slice => ({ key: x.name, name: tr(x.name), value: x.value, net: 0, gp: 0, margin: null, share: total ? x.value / total : null, prev: null, count: x.count })), [r, total, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = (k: string) => { const x = r.rows.find(q => q.name === k)!
    show({ title: `${tr('Quotations')}: ${tr(x.name)}`, sub: `${tCount(x.count, 'quotation', 'quotations')} · ${tr(p.range.label)}`, cols: [tr('Quotation'), tr('Customer'), tr('Date'), tr('Value')], rows: x.list.map(q => ({ key: q.id, label: q.no, open: () => openDrawer({ kind: 'quote', id: q.id }), cells: [q.customer, fmtDate(q.date), money(q.value)] })), total: [tr('Total'), '', '', money(x.value)] }) }
  const tip = ({ active, payload }: TipProps) => { const s = active ? payload?.[0]?.payload as Slice | undefined : undefined
    return s ? <TipBox title={s.name} rows={[{ label: tr('Quotations'), value: String(s.count) }, { label: tr('Value'), value: money(s.value), tone: C.cost }]} hint={tr('Click to list the quotations')} /> : null }
  return (
    <Frame cfg={p.cfg} title="Quotations won and lost" basis="period" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-quotes" meta={`${tr(p.range.label)}${listComma()}${currencyCode()} ${tr('excl. VAT')}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-quotes" />{shown('sales') && pagesOf('sales').some(x => x.id === 'quotations') && <OpenLink label="Open Quotations" go={() => navigate({ module: 'sales', page: 'quotations' } as Route)} testid="hw-quotes" />}</>}>
      {!r.count ? <Empty>{tr('No quotations were sent in this period.')}</Empty> : <>
        <p className="hw-m6-sum" data-testid="hw-quotes-rate"><b className="num">{pct(r.rate, 0)}</b> {tf('became an order: {won} of {n}', { won: r.won, n: r.count })}</p>
        {table ? <DataTable testid="hw-quotes-tbl" caption={tr('Quotations won and lost')} cols={[tr('Outcome'), tr('Quotations'), tr('Value')]} rows={r.rows.map(x => ({ key: x.name, cells: [tr(x.name), String(x.count), money(x.value)], on: x.count ? () => list(x.name) : undefined }))} />
          : <RankBars rows={rows} color={C.cost} tip={tip} pick={s => list(s.key)} isSel={() => false} dim={() => false} testid="hw-quotes" small />}
      </>}
      {panel}
    </Frame>
  )
}

/* ---------- slow stock ---------- */
export function SlowW(p: WP) {
  const { openDrawer } = useApp(), goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const r = useMemo(() => slowStock(p.scope, p.sel), [p.scope, p.sel])
  const top = r.rows.slice(0, 8), idle = (n: number | null) => (n == null ? tr('Never issued') : tCount(n, 'day', 'days'))
  const rows = useMemo(() => r.rows.slice(0, 8).map((x): Slice => ({ key: x.sku, name: `${x.sku} ${x.name}`, value: x.value, net: 0, gp: 0, margin: null, share: r.total ? x.value / r.total : null, prev: null, count: 1 })), [r])
  const tip = ({ active, payload }: TipProps) => { const s = active ? payload?.[0]?.payload as Slice | undefined : undefined, x = s && r.rows.find(y => y.sku === s.key)
    return x ? <TipBox title={`${x.sku} ${x.name}`} rows={[{ label: tr('Value at average cost'), value: money(x.value), tone: C.cost }, { label: tr('Quantity'), value: fmtQty(x.qty) }, { label: tr('Since last issue'), value: idle(x.idle) }]} hint={tr('Click to filter the other widgets')} /> : null }
  return (
    <Frame cfg={p.cfg} title="Slow-moving stock" basis="balance" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-slow-stock" meta={`${tf('no sale or issue in {n} days', { n: SLOW_DAYS })} · ${money(r.total)} ${tr('of')} ${money(r.value)}`}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-slow-stock" /><OpenLink label="Open Stock Ageing" go={() => goReport('stock-aging', { branch: p.scope.branch, warehouse: p.scope.warehouse })} testid="hw-slow-stock" /></>}
      foot={r.rows.length > top.length ? <span className="muted">{tr('Top')} {top.length} {tr('of')} {r.rows.length}. {tr('The table lists more.')}</span> : undefined}>
      {!r.rows.length ? <Empty kind="zero">{tr('Everything in stock has moved in the last 90 days.')}</Empty> : table
        ? <DataTable testid="hw-slow-stock-tbl" caption={tr('Slow-moving stock')} cols={[tr('Item'), tr('Quantity'), tr('Value'), tr('Since last issue')]} rows={r.rows.slice(0, 50).map(x => ({ key: x.sku, cells: [`${x.sku} ${x.name}`, fmtQty(x.qty), money(x.value), idle(x.idle)], on: () => toggleSel(p, 'item', x.sku, x.name), sel: isSel(p, 'item', x.sku), open: () => openDrawer({ kind: 'item', sku: x.sku }) }))} />
        : <RankBars rows={rows} color={C.cost} tip={tip} pick={s => toggleSel(p, 'item', s.key, s.name)} isSel={s => isSel(p, 'item', s.key)} dim={s => dimmed(p, 'item', s.key)} open={s => openDrawer({ kind: 'item', sku: s.key })} testid="hw-slow-stock" />}
    </Frame>
  )
}

/* ---------- suppliers' delivery dates ---------- */
export function SupplierW(p: WP) {
  const { openDrawer } = useApp(), goReport = useGoReport()
  const [table, setTable] = useState(p.cfg.viz === 'table')
  const [panel, show] = useList()
  const r = useMemo(() => supplierTimes(p.scope, p.sel), [p.scope, p.sel])
  const list = (id: string) => { const s = r.rows.find(x => x.id === id)!
    show({ title: `${s.name}: ${tr('late orders')}`, sub: tf('{ok} of {n} orders on time', { ok: s.onTime, n: s.orders }), cols: [tr('Order'), tr('Expected'), tr('Days late'), tr('Status')], rows: s.late.map(o => ({ key: o.id, label: o.no, open: () => openDrawer({ kind: 'po', id: o.id }), cells: [fmtDate(o.expected), String(o.days), tr(o.open ? 'Still to arrive' : 'Received late')] })) }) }
  return (
    <Frame cfg={p.cfg} title="Suppliers delivering on time" basis="period" applied={r.applied} sel={p.sel} edit={p.edit} testid="hw-supplier-time" meta={tr('orders expected in the last 90 days, received in full by that date')}
      tools={<><ViewToggle table={table} set={setTable} testid="hw-supplier-time" /><OpenLink label="Open Purchase Status" go={() => goReport('procurement-status', { branch: p.scope.branch })} testid="hw-supplier-time" /></>}>
      {!r.orders ? <Empty>{tr('No purchase orders were expected in the last 90 days.')}</Empty> : <>
        <p className="hw-m6-sum" data-testid="hw-supplier-rate"><b className="num">{pct(r.pct, 0)}</b> {tf('on time: {ok} of {n} orders', { ok: r.onTime, n: r.orders })}</p>
        {table ? <DataTable testid="hw-supplier-time-tbl" caption={tr('Suppliers delivering on time')} cols={[tr('Supplier'), tr('Orders'), tr('On time'), '%']} rows={r.rows.map(s => ({ key: s.id, cells: [s.name, String(s.orders), String(s.onTime), pct(s.pct, 0)], on: s.late.length ? () => list(s.id) : undefined }))} />
          : <ul className="hd-meters">{r.rows.slice(0, 8).map(s => <li key={s.id}><button type="button" onClick={() => list(s.id)} disabled={!s.late.length} data-testid={`hw-supplier-${s.id}`}>
            <span className="hd-meter-name">{s.name}</span><span className="hd-meter" aria-hidden><i style={{ width: `${Math.round(s.pct * 100)}%` }} /></span><span className="num">{pct(s.pct, 0)}</span><span className="muted small">{tf('{ok} of {n} orders on time', { ok: s.onTime, n: s.orders })}</span></button></li>)}</ul>}
      </>}
      {panel}
    </Frame>
  )
}

/* ---------- data checks ---------- */
interface CheckRow { kind: 'invoice' | 'bill' | 'payment' | 'pdc' | 'customer' | 'supplier' | 'bank'; id: string; no: string; name: string; date: string | null; amount: string; note: string }
interface Check { id: string; ok: boolean; count: number; amount: string; books?: string; ledger?: string; rows: CheckRow[] }
const CHECKS: Record<string, { title: string; good: string; bad: string }> = {
  ar: { title: 'Receivables agree with the ledger', good: 'Open invoices and the receivables account are the same.', bad: 'Open invoices and the receivables account differ. A journal posted straight to the account is the usual reason.' },
  ap: { title: 'Payables agree with the ledger', good: 'Open bills and the payables account are the same.', bad: 'Open bills and the payables account differ. A journal posted straight to the account is the usual reason.' },
  stock: { title: 'Stock value agrees with the ledger', good: 'Stock at cost and the inventory account are the same.', bad: 'Stock at cost and the inventory account differ. A journal posted straight to the account is the usual reason.' },
  'double-receipts': { title: 'Receipts entered twice', good: 'No two receipts look like the same payment.', bad: 'Same customer and amount within three days. Check each pair before reversing one.' },
  'sales-no-vat': { title: 'Sales invoices without VAT', good: 'Every sale to a UAE customer has VAT or a zero-rated or exempt code.', bad: 'Lines sold to a UAE customer with no VAT, and not marked zero-rated or exempt.' },
  'bills-no-vat': { title: 'Supplier bills without VAT', good: 'Every bill from a VAT-registered supplier has VAT or a zero-rated or exempt code.', bad: 'Lines from a VAT-registered supplier with no VAT, and not marked zero-rated or exempt.' },
  cheques: { title: 'Cheques past their date', good: 'Every cheque is banked and cleared in time.', bad: 'Not banked on their date, or not cleared five days later.' },
  'bank-lines': { title: 'Bank statement lines not matched', good: 'Every imported statement line is matched to an entry.', bad: 'Imported from the bank and not yet matched to an entry.' },
}
export function CheckW(p: WP) {
  const { openDrawer, navigate, pagesOf } = useApp()
  const [panel, show] = useList()
  const [state, setState] = useState<{ data: { whole: boolean; checks: Check[] } | null; error: boolean }>({ data: null, error: false })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    api<{ whole: boolean; checks: Check[] }>('GET', `/home/data-checks?branch=${encodeURIComponent(p.scope.branch)}`).then(data => { if (live) setState({ data, error: false }) }, () => { if (live) setState({ data: null, error: true }) })
    return () => { live = false }
  }, [p.scope, again])
  const open = (r: CheckRow) => r.kind === 'bank' ? (pagesOf('finance').some(x => x.id === 'bank') ? () => navigate({ module: 'finance', page: 'bank' } as Route) : undefined)
    : r.kind === 'customer' || r.kind === 'supplier' ? (r.id ? () => openDrawer({ kind: 'party', type: r.kind === 'customer' ? 'customers' : 'suppliers', id: r.id }) : undefined)
    : () => openDrawer({ kind: r.kind as 'invoice' | 'bill' | 'payment' | 'pdc', id: r.id })
  const list = (c: Check) => { const w = CHECKS[c.id], party = c.id === 'ar' || c.id === 'ap'
    show({ title: w.title, note: tr(w.bad), sub: c.rows.length < c.count ? tf('The first {n} of {all}', { n: c.rows.length, all: c.count }) : undefined,
      cols: party ? [tr(c.id === 'ar' ? 'Customer' : 'Supplier'), tr('Ledger less documents')] : [tr(c.id === 'bank-lines' ? 'Account' : 'Number'), tr(c.id === 'bank-lines' ? 'Narrative' : 'Name'), tr('Date'), tr(c.id === 'cheques' ? 'Status' : 'Reference'), tr('Amount')],
      rows: c.rows.map((r, i) => party ? { key: `${i}`, label: r.name || tr('No customer or supplier on the entry'), open: open(r), cells: [money(Number(r.amount))] }
        : { key: `${r.id}${i}`, label: r.no, open: open(r), cells: [r.name, fmtDate(r.date ?? undefined), c.id === 'cheques' ? tr(r.note) : r.note || '–', money(Number(r.amount))] }) }) }
  const bad = state.data?.checks.filter(c => !c.ok).length ?? 0
  return (
    <Frame cfg={p.cfg} title="Data checks" basis="list" sel={null} edit={p.edit} testid="hw-data-checks" meta={state.data ? (bad ? tf('{n} to look at', { n: bad }) : tr('Everything agrees')) : tr('Reading the books')}
      tools={<button type="button" className="hw-tool" onClick={() => setAgain(n => n + 1)} data-testid="hw-data-checks-again"><RefreshCw size={15} aria-hidden /><span>{tr('Check again')}</span></button>}
      foot={state.data && !state.data.whole ? <span className="muted" data-testid="hw-data-checks-part">{tr('The ledger and bank statement checks cover the whole company, so they show with All branches chosen and access to every branch.')}</span> : undefined}>
      {state.error ? <Empty>{tr('The checks could not be read. Choose Check again.')}</Empty> : !state.data ? <div className="chart-loading" aria-busy="true" /> : <ul className="hd-checks">
        {state.data.checks.map(c => { const w = CHECKS[c.id]; if (!w) return null
          return <li key={c.id} className={c.ok ? 'ok' : 'bad'} data-testid={`hw-check-${c.id}`}>
            {c.ok ? <CheckCircle2 size={18} aria-label={tr('In order')} /> : <AlertTriangle size={18} aria-label={tr('To look at')} />}
            <div><b>{tr(w.title)}</b><span>{tr(c.ok ? w.good : w.bad)}</span>
              {c.ledger != null && <span className="num">{tr('Ledger')} {money(Number(c.ledger))} · {tr(c.id === 'stock' ? 'Stock' : 'Documents')} {money(Number(c.books))}{c.ok ? '' : ` · ${tr('difference')} ${money(Number(c.amount))}`}</span>}
              {c.ledger == null && !c.ok && <span className="num">{tCount(c.count, 'entry', 'entries')} · {short(Number(c.amount))}</span>}</div>
            {!c.ok && c.rows.length > 0 && <button type="button" className="hw-tool" onClick={() => list(c)} data-testid={`hw-check-${c.id}-show`}>{tr('Show list')}</button>}
          </li> })}
      </ul>}
      {panel}
    </Frame>
  )
}
