/* Shared pieces of the MIS report screens: header, period and filters, metric cards, chart panels with a table
   alternative, observations, definitions and data-requirement notes. Every number shown comes from the caller. */
import { WrapSelect } from '../../components/MasterSelect'
import { useState, type ReactNode } from 'react'
import { DateSlicer } from '../../components/DateSlicer'
import { BarChart3, ChevronDown, ChevronUp, CircleHelp, Info, RotateCcw, Table2, X, AlertTriangle, Lightbulb, Database } from 'lucide-react'
import { cx, fmtDate, fmtRange, fmtQty } from '../../lib/util'
import { t } from '../../lib/i18n'
import { AboutBtn } from '../../components/AboutNotes'
import { HeadEnd, HeadSlot, TipNote } from '../../components/HeadEnd'
import { presets, type CompareMode } from './profit'
import { marginMeaningful, meaningOf, money, moneyShort, pct, pp } from './fmt'
import { grossProfitBridge, GP_LABEL } from '../../lib/moneyfigures'
import type { Slide } from '../../components/Slide'
import { FiltersBtn, ReportFilters } from '../../components/ReportFilters'
import './mis.css'

/* ---------- page frame ---------- */
export function MisPage({ children, className, testid }: { children: ReactNode; className?: string; testid?: string }) {
  return <div className={cx('mis', className)} data-testid={testid}>{children}</div>
}
export function ReportHead({ title, what, scope, actions, eyebrow, tone = 'teal' }: { title: string; what: ReactNode; /** what the report covers (its branch and warehouse), always in view */ scope?: ReactNode; crumbs?: ReactNode; actions?: ReactNode; eyebrow?: string; tone?: 'teal' | 'violet' | 'blue' | 'amber' }) {
  return (
    <header className={cx('mis-head', `tone-${tone}`, 'about-shut')}>
      {/* crumbs: the page's breadcrumb above already shows the trail, so it is not repeated here (UX review 11 Dec, problem 9) */}
      <div className="mis-head-row">
        <div className="mis-head-text">
          {eyebrow && <div className="mis-eyebrow">{t(eyebrow)}</div>}
          <div className="mis-title-row"><h1>{t(title)}</h1>
            <AboutBtn /></div>
          <p className="mis-what">{typeof what === 'string' ? t(what) : what}</p>{scope}<HeadSlot />
        </div>
        {actions && <div className="mis-head-actions">{actions}</div>}
      </div>
    </header>
  )
}

/* ---------- period, comparison and filters ---------- */
export interface PeriodState { from: string; to: string; preset: string; compare: CompareMode }
export function PeriodBar({ p, set, today, children, more, moreCount = 0, asOf, side, onClear, narrowed, start = 'ytd' }: {
  /** narrowed by what has no box here: the branch at the top of the page, or a row that was opened */ narrowed: boolean
  /** what else the page narrows by, put back by Clear */ onClear: () => void; /** the period the page opens with */ start?: string
  /** the list of reports beside this one, brought back from here */ side?: Slide
  p: PeriodState; set: (p: Partial<PeriodState>) => void; today: string; children?: ReactNode
  /** Advanced filters, behind "More filters". */ more?: ReactNode; moreCount?: number
  /** Balances: the date they are shown at. */ asOf?: string
}) {
  const [open, setOpen] = useState(true)
  const ps = presets(today), first = ps.find(x => x.id === start)!
  return (
    <ReportFilters testid="mis-bar" clear={{ to: [first.from, first.to], on: narrowed, go: () => { onClear(); set({ preset: first.id, from: first.from, to: first.to, compare: 'previous' }) } }} side={side} sideTestid="mis-views"><section className="mis-filters" role="search" aria-label={t('Report period and filters')}>
      <div className="mis-filter-row">
        <label className="mis-f"><span>{t('From')}</span><input type="date" value={p.from} max={p.to} onChange={e => e.target.value && set({ from: e.target.value, preset: 'custom' })} data-testid="mis-from" /></label>
        <label className="mis-f"><span>{t('To')}</span><input type="date" value={p.to} min={p.from} onChange={e => e.target.value && set({ to: e.target.value, preset: 'custom' })} data-testid="mis-to" /></label>
        <DateSlicer from={p.from} to={p.to} onChange={(a, b) => set({ from: a, to: b, preset: 'custom' })} /><FiltersBtn />
        <label className="mis-f"><span>{t('Period')}</span>
          <select data-rf="0" value={p.preset} onChange={e => { const x = ps.find(q => q.id === e.target.value); set(x ? { preset: x.id, from: x.from, to: x.to } : { preset: 'custom' }) }} data-testid="mis-preset">
            {ps.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}<option value="custom">{t('Custom dates')}</option>
          </select></label>
        <label className="mis-f"><span>{t('Compare with')}</span>
          <select value={p.compare} onChange={e => set({ compare: e.target.value as CompareMode })} data-testid="mis-compare">
            <option value="previous">{t('Previous period')}</option><option value="last-year">{t('Same period last year')}</option><option value="none">{t('No comparison')}</option>
          </select></label>
        {children}
        {more && <button type="button" className="mis-more-btn" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="mis-more-filters">
          {open ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />} {t(open ? 'Fewer filters' : 'More filters')}{moreCount ? ` (${moreCount})` : ''}</button>}
      </div>
      {more && open && <div className="mis-filter-row mis-filter-more">{more}</div>}
      {asOf && <div className="mis-basis rep-about"><Info size={13} aria-hidden /> {t('Period figures cover')} {fmtRange(p.from, p.to)}. {t('Balances are as of')} {fmtDate(asOf)}.</div>}
    </section></ReportFilters>
  )
}
export function Select({ label, value, onChange, options, all = 'All', testid }: { label: string; value: string; onChange: (v: string) => void; options: { id: string; name: string }[]; all?: string; testid?: string }) {
  return (
    <label className="mis-f"><span>{t(label)}</span>
      <WrapSelect value={value} onChange={e => onChange(e.target.value)} data-testid={testid}><option value="">{t(all)}</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</WrapSelect></label>
  )
}
export function ActiveFilters({ chips, onRemove, count }: { chips: { k: string; label: string; fixed?: boolean }[]; onRemove: (k: string) => void; count?: ReactNode }) {
  return (
    <HeadEnd><div className="mis-chips" role="group" aria-label={t('Applied filters')}>
      {chips.map(c => <span key={c.k} className={cx('mis-chip', c.fixed && 'fixed', c.fixed && ['p', 'period', 'branch'].includes(c.k) && 'chip-when')}>{c.label}{!c.fixed && <button type="button" aria-label={`${t('Remove filter')} ${c.label}`} onClick={() => onRemove(c.k)}><X size={12} aria-hidden /></button>}</span>)}
      {count && <span className="mis-count">{count}</span>}
    </div></HeadEnd>
  )
}

/* ---------- metric cards ---------- */
export type Fav = 'up' | 'down' | 'none'
export function Metric({ label, value, kind = 'aed', prev, fav = 'up', basis = 'period', note, missing, tip, icon, tone = 'teal', onClick, testid, rich }: {
  label: string; value: number | null; kind?: 'aed' | 'pct' | 'num' | 'qty'; prev?: number | null
  /** Which direction is good: higher sales are good, higher expenses are not. */ fav?: Fav
  basis?: 'period' | 'asof'; note?: ReactNode; missing?: string; tip?: string; icon?: ReactNode; tone?: 'teal' | 'violet' | 'blue' | 'amber' | 'navy'; onClick?: () => void; testid?: string
  /** A headline figure: the card is filled with its tone and the text is white. */ rich?: boolean
}) {
  const show = (v: number | null) => v == null ? t('Not available') : kind === 'aed' ? moneyShort(v) : kind === 'pct' ? (marginMeaningful(v) ? pct(v) : t('Not meaningful')) : kind === 'qty' ? fmtQty(v) : v.toLocaleString('en-GB')
  // colour by meaning (UX review 11 Dec, problem 4): a loss is red and a zero grey, whatever the card's tone; a margin too large to mean anything is not shown as a figure
  const capped = kind === 'pct' && value != null && !marginMeaningful(value)
  const meaning = capped ? 'warn' : meaningOf(value, fav)
  const exact = value == null ? '' : kind === 'aed' ? money(value) : kind === 'pct' ? pct(value, 2) : String(value)
  let delta: ReactNode = null
  if (value != null && prev != null && !capped && (kind !== 'pct' || marginMeaningful(prev))) {
    const d = kind === 'pct' ? (value - prev) * 100 : Math.abs(prev) > 0.005 ? (value - prev) / Math.abs(prev) : null
    const dir = value > prev + 1e-9 ? 'up' : value < prev - 1e-9 ? 'down' : 'flat'
    const good = fav === 'none' || dir === 'flat' ? 'neutral' : dir === fav ? 'good' : 'bad'
    const txt = d == null ? t('new') : kind === 'pct' ? pp(d) : `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d * 100).toFixed(1)}%`
    delta = <span className={cx('mis-delta', good)} title={`${t('Comparison')}: ${show(prev)}`}><span aria-hidden>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'}</span> {txt} <span className="mis-delta-was">{t('vs')} {show(prev)}</span>
      <span className="sr-only">{good === 'good' ? t('favourable') : good === 'bad' ? t('unfavourable') : ''}</span></span>
  }
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className={cx('mis-metric', `tone-${tone}`, onClick && 'clickable', value == null && 'is-missing', rich && 'rich', meaning && `is-${meaning}`)} data-meaning={meaning ?? undefined} onClick={onClick} data-testid={testid} {...(onClick ? { type: 'button' as const } : {})}>
      <div className="mis-metric-top">
        {icon && <span className="mis-metric-icon" aria-hidden>{icon}</span>}
        <span className="mis-metric-label">{t(label)}</span>
        {basis === 'asof' ? <span className="mis-basis-tag asof">{t('Balance')}</span> : <span className="sr-only">{t('Period')}</span>}
        {tip && <span className="mis-tip" tabIndex={0} role="note" aria-label={t(tip)} data-tip={t(tip)}><CircleHelp size={13} aria-hidden /></span>}
      </div>
      <div className="mis-metric-value" title={exact}>{show(value)}</div>
      {value == null && missing && <div className="mis-metric-note">{t(missing)}</div>}
      {capped && <div className="mis-metric-note" data-testid={testid ? `${testid}-capped` : undefined}>{t('Sales are very small this period')}</div>}
      {delta}
      {note && <div className="mis-metric-note">{note}</div>}
    </Tag>
  )
}

/* ---------- chart panel with a table alternative ---------- */
export interface MiniTable { head: string[]; rows: (string | number)[][]; numeric?: boolean[] }
export function ChartPanel({ title, question, children, tools, table, selection, onReset, legend, wide, testid, height = 260 }: {
  title: string; question?: string; children: ReactNode; /** a choice for this chart alone, above it */ tools?: ReactNode; table: MiniTable; selection?: string; onReset?: () => void; legend?: { color: string; label: string; dashed?: boolean }[]; wide?: boolean; testid?: string; height?: number
}) {
  const [asTable, setAsTable] = useState(false)
  return (
    <section className={cx('mis-panel mis-chart', wide && 'wide')} data-testid={testid}>
      <div className="mis-panel-head">
        <div><h2>{t(title)}{question && <span className="mis-tip mis-tip-q" tabIndex={0} role="note" aria-label={t(question)} data-tip={t(question)}><CircleHelp size={14} aria-hidden /></span>}</h2>{question && <p className="mis-question">{t(question)}</p>}</div>
        <div className="mis-seg" role="group" aria-label={t('Show as')}>
          <button type="button" aria-pressed={!asTable} onClick={() => setAsTable(false)}><BarChart3 size={14} aria-hidden /> {t('Chart')}</button>
          <button type="button" aria-pressed={asTable} onClick={() => setAsTable(true)} data-testid={testid ? `${testid}-table` : undefined}><Table2 size={14} aria-hidden /> {t('Table')}</button>
        </div>
      </div>
      {tools}
      {selection && <div className="mis-selection"><span>{t('Selected')}: <b>{selection}</b></span>{onReset && <button type="button" className="mis-reset" onClick={onReset}><RotateCcw size={13} aria-hidden /> {t('Clear selection')}</button>}</div>}
      {legend && !asTable && <ul className="mis-legend">{legend.map(l => <li key={l.label}><span className={cx('sw', l.dashed && 'dashed')} style={{ background: l.dashed ? 'transparent' : l.color, borderColor: l.color }} aria-hidden />{t(l.label)}</li>)}</ul>}
      {asTable || !table.rows.length ? <MiniTableView t={table} /> : <div className="mis-plot" style={{ minHeight: height }} role="img" aria-label={`${t(title)}. ${t('Switch to Table for the exact values.')}`}>{children}</div>}
    </section>
  )
}
export function MiniTableView({ t: tb }: { t: MiniTable }) {
  if (!tb.rows.length) return <p className="mis-empty-line">{t('Nothing to show for this selection.')}</p>
  return (
    <div className="mis-mini-wrap"><table className="mis-mini">
      <thead><tr>{tb.head.map((h, i) => <th key={i} className={tb.numeric?.[i] ? 'num' : undefined} scope="col">{t(h)}</th>)}</tr></thead>
      <tbody>{tb.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={tb.numeric?.[j] ? 'num' : undefined}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

/* ---------- observations, definitions, data notes ---------- */
export interface Obs { id: string; tone: 'info' | 'good' | 'warn'; text: ReactNode; go?: () => void; goLabel?: string }
export function Observations({ items, title = 'Observations' }: { items: Obs[]; title?: string }) {
  if (!items.length) return null
  return (
    <section className="mis-panel mis-obs" aria-label={t(title)} data-testid="mis-observations">
      <div className="mis-panel-head"><div><h2>{t(title)}</h2><p className="mis-question">{t('Calculated from the filtered figures above. They state what the numbers show, not why.')}</p></div></div>
      <ul>{items.map(o => (
        <li key={o.id} className={cx('mis-ob', o.tone)}>
          <span className="mis-ob-icon" aria-hidden>{o.tone === 'warn' ? <AlertTriangle size={15} /> : <Lightbulb size={15} />}</span>
          <span className="mis-ob-text">{o.text}</span>
          {o.go && <button type="button" className="mis-link" onClick={o.go}>{t(o.goLabel ?? 'Show')}</button>}
        </li>))}</ul>
    </section>
  )
}
export function Definitions({ items }: { items: [string, string][] }) {
  return (
    <details className="mis-defs" data-testid="mis-definitions">
      <summary><Info size={14} aria-hidden /> {t('Definitions and method')}</summary>
      <dl>{items.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{t(v)}</dd></div>)}</dl>
    </details>
  )
}
export function DataNeeded({ title, needs, children }: { title: string; needs: string; children?: ReactNode }) {
  return (
    <section className="mis-panel mis-needs" data-testid="mis-data-needed">
      <div className="mis-needs-icon" aria-hidden><Database size={22} /></div>
      <div>
        <h2>{t(title)}</h2>
        <p><b>{t('Not shown: the books do not hold the data this needs.')}</b> {t(needs)}</p>
        {children}
      </div>
    </section>
  )
}
/** What is good to know about the figures: an icon beside the report's name, read on mouse over. `short` is said beside it, for what must be seen
 *  without asking; `stay` is for a page that has nothing else to show, and keeps its line. */
export function Notice({ tone = 'info', children, testid, short, stay }: { tone?: 'info' | 'warn'; children: ReactNode; testid?: string; short?: string; stay?: boolean }) {
  if (!stay) return <HeadEnd><TipNote tone={tone} short={short && t(short)} testid={testid}>{children}</TipNote></HeadEnd>
  return <div className={cx('mis-notice', tone)} role={tone === 'warn' ? 'status' : undefined} data-testid={testid}>{tone === 'warn' ? <AlertTriangle size={15} aria-hidden /> : <Info size={15} aria-hidden />}<div>{children}</div></div>
}


/* ---------- why the ledger's gross profit and gross profit on costed sales differ ---------- */
/**
 * One line under a gross-profit card when the ledger shows a different figure, opening to the steps between the two
 * (UAT review 11 Dec): ledger gross profit, less sales not costed yet, less other ledger items, equals gross profit on
 * costed sales. Nothing is shown when the two agree.
 */
export function GpWhyDiffer({ ledger, costed, testid = 'gp-why-differ' }: { ledger: { revenue: number; cost: number }; costed: { gp: number; uncostedNet: number }; testid?: string }) {
  const b = grossProfitBridge(ledger, costed)
  if (Math.abs(b.ledgerGp - b.costedGp) < 0.005) return null
  const row = (label: string, v: number, strong = false, id?: string) => <tr className={cx(strong && 'total')} data-testid={id ? `${testid}-${id}` : undefined}><td>{t(label)}</td><td className="num">{strong ? <b>{money(v)}</b> : money(v)}</td></tr>
  return (
    <details className="mis-defs mis-why" data-testid={testid}>
      <summary><Info size={14} aria-hidden /> {t('Why do these differ?')} <span className="muted">{t('Gross profit (ledger)')} {money(b.ledgerGp)} · {t(GP_LABEL)} {money(b.costedGp)}</span></summary>
      <table className="mis-why-table"><tbody>
        {row('Net sales in the ledger', b.ledgerSales)}
        {row('Less cost of goods sold in the ledger', -b.ledgerCost)}
        {row('Gross profit (ledger)', b.ledgerGp, true, 'ledger')}
        {b.notCosted > 0.005 || b.notCosted < -0.005 ? row('Less sales not costed yet (goods not issued from stock)', -b.notCosted, false, 'not-costed') : null}
        {Math.abs(b.other) >= 0.005 ? row('Less other ledger items that are not invoice lines (stock adjustments, price differences, returns)', -b.other, false, 'other') : null}
        {row(GP_LABEL, b.costedGp, true, 'costed')}
      </tbody></table>
    </details>
  )
}
