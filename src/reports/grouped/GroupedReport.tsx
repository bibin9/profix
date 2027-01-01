/* 1 Jan: the grouped sales and purchase reports (groupRows.ts) on the screen. Three pieces a report page puts together:
   useGrouped holds the choices, GroupedFields and GroupedNarrow are its boxes in the row of filters, and GroupedTable
   is the report: groups with + and −, a total for each, the amounts side by side, and every figure opening to its documents. */
import { useMemo, useState, type ReactNode } from 'react'
import { ChevronsDownUp, ChevronsUpDown, Minus, Plus } from 'lucide-react'
import { FieldLabel } from '../../components/FieldHelp'
import { RxEmpty } from '../rx/RxEmpty'
import { Btn } from '../../components/ui'
import { getLang, t, tAttr, tCount, tf } from '../../lib/i18n'
import { csvEscape, cx, downloadText, fmtDate, fmtNum, fmtQty, currencyCode } from '../../lib/util'
import { downloadBytes, writeSheet, type XCell } from '../../lib/xlsx'
import { useApp } from '../../lib/store'
import type { Row, Source } from '../reportBuilder'
import { DrillPanel, soleDoc, type Drill } from '../DrillPanel'
import { SPLITS, choices, dimLabel, dimsOf, margin, measure, narrow, rowsOf, splitCols, splitNet, type Dim, type Fact, type Layout, type Narrow, type OutRow, type Show, type Side, type Sort, type SortKey, type Split, type Pick1 } from './groupRows'
import './grouped.css'

export type Grouped = ReturnType<typeof useGrouped>
/** The choices of one grouped report. `put` starts another report on its own layout. */
export function useGrouped(side: Side, start: Layout, startF: Narrow = {}) {
  const [layout, setLayout] = useState<Layout>(start), /** the layout the report on screen starts with */ [base, setBase] = useState<Layout>(start)
  const [f, setF] = useState<Narrow>(startF)
  const [sort, setSort] = useState<Sort | null>(null)
  const [opened, setOpened] = useState<Record<string, boolean>>({}), [all, setAll] = useState<boolean | null>(null)
  const fold = () => { setOpened({}); setAll(null) }
  return {
    side, layout, base, f, sort, opened, all,
    /** another way to group or split: the rows start folded as that layout starts */
    lay: (p: Partial<Layout>) => { setLayout(l => { const n = { ...l, ...p }; return n.then === n.by ? { ...n, then: '' } : n }); setSort(null); fold() },
    set: (p: Partial<Narrow>) => setF(x => ({ ...x, ...p })), /** `f`: what the report starts narrowed by */ clear: (f: Narrow = {}) => setF(f),
    put: (l: Layout) => { setLayout(l); setBase(l); setSort(null); fold() },
    sortBy: (key: SortKey) => setSort(s => s?.key === key ? (s.dir === 'desc' ? { key, dir: 'asc' } : null) : { key, dir: key === 'name' ? 'asc' : 'desc' }),
    toggle: (id: string, open: boolean) => setOpened(o => ({ ...o, [id]: open })), openAll: (v: boolean) => { setOpened({}); setAll(v) },
  }
}

const SPLIT_LABEL = (side: Side, s: Split) => s ? dimLabel(side, s) : 'Total only'
const SHOW_LABEL: Record<Show, string> = { sum: 'Summary', doc: 'Documents', line: 'Every line' }

function Box({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) { return <label className={cx('field gr-box', wide && 'gr-wide')}><FieldLabel text={label} />{children}</label> }
/** How the report is laid out. These stand beside the dates, so they are always in view. */
export function GroupedFields({ g }: { g: Grouped }) {
  const { side, layout: l } = g, dims = dimsOf(side)
  return <>
    <Box label="Group by"><select className="gr-main" value={l.by} data-dflt={g.base.by} onChange={e => g.lay({ by: e.target.value as Dim })} data-testid="gr-by">{dims.map(d => <option key={d} value={d}>{t(dimLabel(side, d))}</option>)}</select></Box>
    <Box label="Then by"><select value={l.then} data-dflt={g.base.then} onChange={e => g.lay({ then: e.target.value as Dim })} data-testid="gr-then"><option value="">{t('None')}</option>{dims.filter(d => d !== l.by).map(d => <option key={d} value={d}>{t(dimLabel(side, d))}</option>)}</select></Box>
    <Box label="Columns"><select className="gr-main" value={l.split} data-dflt={g.base.split} onChange={e => g.lay({ split: e.target.value as Split })} data-testid="gr-split">{SPLITS.map(s => <option key={s} value={s}>{t(SPLIT_LABEL(side, s))}</option>)}</select></Box>
    <Box label="Show"><select value={l.show} data-dflt={g.base.show} onChange={e => g.lay({ show: e.target.value as Show })} data-testid="gr-show">{(Object.keys(SHOW_LABEL) as Show[]).map(s => <option key={s} value={s}>{t(SHOW_LABEL[s])}</option>)}</select></Box>
  </>
}
/** What the report is narrowed by, behind the Filters button. `facts` are the lines before these choices. */
export function GroupedNarrow({ g, facts, dims, returns = '' }: { g: Grouped; /** what the report does with returns unless told otherwise */ returns?: '' | 'out'; facts: readonly Fact[]; dims: readonly Pick1[] }) {
  const lists = useMemo(() => dims.map(d => [d, choices(facts, d)] as const), [facts, dims, getLang()]) // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {lists.map(([d, list]) => <Box key={d} label={dimLabel(g.side, d)}>
      <select value={g.f[d] ?? ''} onChange={e => g.set({ [d]: e.target.value })} data-testid={`gr-f-${d}`}><option value="">{t('All')}</option>{list.map(([k, n]) => <option key={k} value={k}>{n}</option>)}{g.f[d] && !list.some(x => x[0] === g.f[d]) && <option value={g.f[d]}>{g.f[d]}</option>}</select></Box>)}
    <Box label="Returns"><select value={g.f.returns ?? ''} data-dflt={returns} onChange={e => g.set({ returns: e.target.value as Narrow['returns'] })} data-testid="gr-f-returns"><option value="">{t('Include')}</option><option value="out">{t('Leave out')}</option><option value="only">{t('Only returns')}</option></select></Box>
  </>
}

type Num = 'lines' | 'qty' | 'discount' | 'net' | 'gp' | 'margin' | 'vat' | 'total'
const HEAD: Record<Num, string> = { lines: 'Lines', qty: 'Quantity', discount: 'Discount', net: 'Net amount', gp: 'Gross profit', margin: 'Margin %', vat: 'VAT', total: 'Total with VAT' }
interface Out { texts: string[]; nums: { key: SortKey; label: string }[]; rows: { r: OutRow; texts: string[]; vals: (number | null)[] }[]; total: (number | null)[]; first: string; count: string }

/** The report as rows and figures: the same ones on the screen, in Excel and in CSV. */
function build(facts: readonly Fact[], g: Grouped, cost: boolean): Out {
  const { side, layout: l } = g, levels = [l.by, ...(l.then ? [l.then] : [])] as Dim[]
  const cols = splitCols(facts, l.split), lineShow = l.show === 'line'
  const keys: Num[] = ['lines', 'qty', 'discount', 'net', ...(cost ? ['gp', 'margin'] as Num[] : []), 'vat', 'total']
  const vals = (fs: readonly Fact[]): (number | null)[] => {
    const m = measure(fs)
    if (l.split) return [...splitNet(fs, l.split, cols), m.net]
    return keys.map(k => k === 'margin' ? margin(m) : k === 'gp' ? (m.uncosted === m.lines && m.lines ? null : m.gp) : m[k])
  }
  const attrs: Dim[] = l.show !== 'sum' || levels.length > 1 || l.by !== 'party' ? [] : side === 'sales' ? ['type', 'dept', 'country'] : ['type', 'country']
  const who: Dim = levels.includes('party') ? 'person' : 'party'
  const texts = attrs.length ? attrs.map(d => t(dimLabel(side, d))) : l.show === 'sum' ? [] : [t('Date'), t('Type'), t(dimLabel(side, who)), t('Branch'), ...(lineShow ? [t('Item'), t('Unit price')] : [])]
  const one = (f: Fact, d: Dim) => choices([f], d)[0]![1]
  const rows = rowsOf(facts, { ...l, sort: g.sort, opened: g.opened, all: g.all }).map(r => ({ r, vals: r.open ? [] : vals(r.facts),
    texts: r.at ? [fmtDate(r.at.date), t(r.at.kind), one(r.at, who), r.at.branch, ...(lineShow ? [one(r.at, 'item'), r.at.qty ? fmtNum(r.at.net / r.at.qty) : ''] : [])] : attrs.map(d => one(r.facts[0]!, d)) }))
  return { texts, rows, total: vals(facts), first: levels.map(d => t(dimLabel(side, d))).join(' / '),
    nums: l.split ? [...cols.map(c => ({ key: `col:${c.key}` as SortKey, label: c.label })), { key: 'net', label: t('Total') }] : keys.map(k => ({ key: k, label: t(HEAD[k]) })),
    count: `${tCount(facts.length, 'line', 'lines')} · ${tCount(new Set(facts.map(f => f.docId)).size, 'document', 'documents')}` }
}

/** The lines of a grouped report after every choice on the bar. */
export const shownFacts = (facts: readonly Fact[], g: Grouped, from?: string, to?: string) => narrow(facts, { ...g.f, from, to }, [g.layout.by, ...(g.layout.then ? [g.layout.then] : [])])

/** The report's own Excel and CSV: the rows as they stand, opened or folded, with numbers as numbers. */
export function groupedFiles(name: string, file: string, title: string[], facts: readonly Fact[], g: Grouped, cost: boolean) {
  const o = build(facts, g, cost), pct = new Set(o.nums.flatMap((c, i) => c.key === 'margin' ? [i] : []))
  const num = (v: number | null, i: number): XCell => v === null ? '' : pct.has(i) ? Math.round(v * 10000) / 100 : v
  const head = [o.first, ...o.texts, ...o.nums.map(c => c.label)]
  const line = (x: Out['rows'][number]): XCell[] => [`${'    '.repeat(x.r.level)}${x.r.label}`, ...o.texts.map((_, i) => x.texts[i] ?? ''), ...o.nums.map((_, i) => num(x.vals[i] ?? null, i))]
  const foot: XCell[] = [t('Total'), ...o.texts.map(() => ''), ...o.total.map(num)]
  return { excel: () => downloadBytes(`${file}.xlsx`, writeSheet(name, title, head, o.rows.map(x => ({ cells: line(x), bold: x.r.kind === 'total' || (x.r.kind === 'group' && x.r.kids) })), foot)),
    csv: () => downloadText(`${file}.csv`, [head, ...o.rows.map(line), foot].map(r => r.map(c => csvEscape(c as string)).join(',')).join('\n')) }
}

/** `drill` is how the lines are listed when a figure is opened: the fields of a document, and each line as a record of it. */
export function GroupedTable({ g, facts, cost, name, drill, loading, onClear }: { g: Grouped; facts: readonly Fact[]; cost: boolean; name: string; drill: { src: Source; row: (f: Fact) => Row; show: string[] }; loading?: boolean; onClear: () => void }) {
  const { openDrawer } = useApp()
  const o = useMemo(() => build(facts, g, cost), [facts, g, cost])
  const [behind, setBehind] = useState<Drill | null>(null)
  const { layout: l } = g, folds = l.show !== 'sum' || !!l.then
  const figure = (v: number | null, i: number) => {
    const k = o.nums[i]!.key
    if (v === null) return <span className="muted">{t('n/a')}</span>
    if (k === 'margin') return `${(v * 100).toFixed(1)}%`
    if (k === 'lines') return v
    const s = k === 'qty' ? fmtQty(v) : fmtNum(v)
    return Math.abs(v) < 0.005 ? <span className="muted">{l.split ? '–' : s}</span> : v < 0 ? <span className="neg">{s}</span> : s
  }
  const open = (title: string, fs: readonly Fact[], list = false) => { const d: Drill = { title, rows: fs.map(drill.row) }, one = soleDoc(d); if (one && !list) openDrawer(one); else setBehind(d) }
  const arrow = (k: SortKey) => g.sort?.key === k ? (g.sort.dir === 'asc' ? 'ascending' : 'descending') : undefined
  const th = (k: SortKey, label: string, c: string) => <th key={k} className={c} aria-sort={arrow(k)}><button type="button" className="gr-sort" onClick={() => g.sortBy(k)} title={tAttr('Sort')}>{label}{g.sort?.key === k && <span aria-hidden>{g.sort.dir === 'asc' ? ' ↑' : ' ↓'}</span>}</button></th>
  return <div className="card table-card gr-card" data-testid="gr-card">
    <div className="gr-tools">
      <input type="search" value={g.f.find ?? ''} onChange={e => g.set({ find: e.target.value })} placeholder={tAttr('Filter this list…')} aria-label={tAttr('Filter this list…')} data-testid="gr-find" />
      <span className="muted small" data-testid="gr-count">{o.count}</span><span className="muted small">{tf('Amounts in {currency}', { currency: currencyCode() })}{l.split ? `, ${t('before VAT')}` : ''}</span>
      {folds && <span className="gr-folds"><Btn size="sm" icon={<ChevronsUpDown size={15} />} onClick={() => g.openAll(true)} data-testid="gr-open-all">Open all</Btn><Btn size="sm" icon={<ChevronsDownUp size={15} />} onClick={() => g.openAll(false)} data-testid="gr-fold-all">Fold all</Btn></span>}
    </div>
    {!facts.length ? (loading ? <p className="muted gr-wait" role="status">{t('Loading…')}</p> : <RxEmpty title={g.side === 'sales' ? 'No sales match' : 'No purchases match'} testid="gr-empty" action={<Btn onClick={onClear} data-testid="gr-reset">Clear filters</Btn>}>{t('Widen the dates or clear a filter.')}</RxEmpty>)
      : <div className="table-wrap gr-wrap" tabIndex={0} role="region" aria-label={t(name)}><table className="gr-table" data-testid="gr-table">
        <thead><tr>{th('name', o.first, 'gr-first')}{o.texts.map(x => <th key={x} className="gr-text">{x}</th>)}{o.nums.map(c => th(c.key, c.label, 'num'))}</tr></thead>
        <tbody>{o.rows.map(({ r, texts, vals }) => <tr key={r.id} className={cx(`gr-${r.kind}`, `gr-l${r.level}`, r.open && 'gr-opened')} data-testid="gr-row" data-kind={r.kind} onClick={e => { if (!(e.target as HTMLElement).closest('button')) { if (r.open) g.toggle(r.id, false); else open(r.label, r.facts) } }}>
          <td className="gr-first" style={{ ['--gr-in' as string]: r.level }}>
            <span className="gr-name">{r.kids && <button type="button" className="gr-tg" aria-expanded={r.open} aria-label={tf(r.open ? 'Fold {name}' : 'Open {name}', { name: r.label })} onClick={() => g.toggle(r.id, !r.open)} data-testid="gr-toggle">{r.open ? <Minus size={14} aria-hidden /> : <Plus size={14} aria-hidden />}</button>}
              {r.at ? <button type="button" className="link" onClick={() => r.at!.open && openDrawer(r.at!.open)}>{r.label}</button> : <span>{r.label}</span>}</span>
            {texts.length > 0 && <span className="gr-sub" aria-hidden>{(r.at ? [texts[0], texts[2], texts[4]] : texts).filter(Boolean).join(', ')}</span>}</td>
          {o.texts.map((h, i) => <td key={h} className={cx('gr-text', h === t('Unit price') && 'num')}>{texts[i] ?? ''}</td>)}
          {o.nums.map((c, i) => <td key={c.key} className="num">{r.open ? null : figure(vals[i] ?? null, i)}</td>)}</tr>)}</tbody>
        <tfoot><tr onClick={() => open(t(name), facts, true)} title={tAttr('See the documents behind this total')} data-testid="gr-total"><td className="gr-first">{t('Total')}</td>{o.texts.map(h => <td key={h} className="gr-text" />)}{o.total.map((v, i) => <td key={o.nums[i]!.key} className="num">{figure(v, i)}</td>)}</tr></tfoot>
      </table></div>}
    {behind && <DrillPanel of={behind} src={drill.src} show={drill.show} onClose={() => setBehind(null)} />}
  </div>
}
