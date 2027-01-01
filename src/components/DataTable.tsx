import { t, tCount, tf, tTotalRows, isoLtr } from '../lib/i18n'
import { countedRows } from './tableCount'
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pager, usePrinting } from './Pager'
import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontal, Search } from 'lucide-react'
import { DATE_PRESETS, presetRange, type DatePreset } from './dateRange'
import { CustomDates } from './CustomDates'
import { cx, isLongName, csvEscape, fmtAED, fmtDate, fmtQty, fmtRate, rateOut, round2 } from '../lib/util'
import { useApp } from '../lib/store'
import { ProfileLink } from './ProfileLink'
import { SelCheck, type Selection } from './Selection'
import { useJustCreated } from './justCreated'
import { EmptyState, isEditButton } from './ui'
import { pinFirst } from '../lib/masterSave'
import { useOnChange } from '../lib/useOnChange'
import { rowMatcher } from '../lib/rowSearch'

export type Row = Record<string, any> & { _id: string }
export interface Col {
  /** rate: a unit rate (average cost, unit cost, price per unit): up to 4 decimals on screen, the full rate in exports (round 15) */
  key: string; label: string; type?: 'text' | 'qty' | 'aed' | 'rate' | 'date' | 'pct' | 'num'
  /** totalByUnit: a quantity whose totalFn is worked out for each unit on its own, so pieces and boxes are never added together */
  total?: boolean; totalFn?: (rows: Row[]) => number; totalByUnit?: boolean; defaultHidden?: boolean; locked?: boolean; sparse?: boolean
  render?: (r: Row) => ReactNode; value?: (r: Row) => string | number; noSort?: boolean; noCsv?: boolean; title?: string; sticky?: boolean
  /** A customer, supplier or SKU column links to the profile by default; true leaves it as plain text. */
  noProfile?: boolean
  /** On a phone, a list whose columns name these shows each row as a compact card (UX review 11 Dec, problem 12):
   *  number and status on top, the party and the amount below, the rest behind More. */
  card?: 'title' | 'status' | 'party' | 'amount'
  /** Long text (a name, a source) may take two lines instead of widening the table (UAT 11 Dec). */
  wrap?: boolean
  /** A class on the column's cells, such as pic-col (item pictures, left off a printout). */
  cls?: string
}
export type Sort = { key: string; dir: 'asc' | 'desc' } | null
const isNum = (c: Col) => c.type === 'qty' || c.type === 'aed' || c.type === 'rate' || c.type === 'pct' || c.type === 'num'
export const cellValue = (c: Col, r: Row): any => (c.value ? c.value(r) : r[c.key])

export function fmtCell(c: Col, v: any): ReactNode {
  if (v == null || v === '') return <span className="muted">—</span>
  switch (c.type) {
    case 'aed': return fmtAED(v)
    case 'rate': return fmtRate(v)
    case 'qty': case 'num': return fmtQty(v)
    case 'pct': return `${(v * 100).toFixed(1)}%`
    case 'date': return fmtDate(v)
    default: return String(v)
  }
}
function qtyTotal(rows: Row[], c: Col): ReactNode {
  const by = new Map<string, number>()
  if (c.totalFn) {
    const units = new Map<string, Row[]>()
    for (const r of rows) { const u = r._uom ?? ''; const g = units.get(u); if (g) g.push(r); else units.set(u, [r]) }
    for (const [u, rs] of units) by.set(u, c.totalFn(rs))
  } else for (const r of rows) { const u = r._uom ?? ''; by.set(u, (by.get(u) ?? 0) + (Number(cellValue(c, r)) || 0)) }
  const parts = [...by].filter(([, v]) => v !== 0 || by.size === 1)
  if (!parts.length) return '0'
  if (parts.length === 1) return parts.map(([u, v]) => isoLtr(`${fmtQty(v)}${u ? ' ' + u : ''}`)).join('')
  // items-list review 20 Dec: a total in several units ("4,324 PCS · 421 ROLL · 260 LEN …") on one line made the quantity
  // columns as wide as the whole sentence and pushed the other columns off the screen. Inside a table each unit now sits
  // on its own line (styles.css, .qty-parts), so the column is only as wide as its widest figure. Outside a table, and in
  // copied text, the same figures still read on one line with the dot between them.
  return <span className="qty-parts">{parts.map(([u, v], i) => <span key={u || i} className="qty-part">{i > 0 && <span className="qty-sep"> · </span>}{isoLtr(`${fmtQty(v)}${u ? ' ' + u : ''}`)}</span>)}</span>
}
function totalOf(c: Col, rows: Row[]): ReactNode {
  if (c.totalFn && !(c.type === 'qty' && c.totalByUnit)) return fmtCell(c, c.totalFn(rows))
  if (c.type === 'qty') return qtyTotal(rows, c)
  return fmtCell(c, rows.reduce((s, r) => s + (Number(cellValue(c, r)) || 0), 0))
}
export function sortRows(rows: Row[], cols: Col[], sort: Sort): Row[] {
  if (!sort) return rows
  const c = cols.find(x => x.key === sort.key)
  if (!c) return rows
  const m = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const va = cellValue(c, a), vb = cellValue(c, b)
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * m
    return String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true }) * m
  })
}
export function toCsv(cols: Col[], rows: Row[]): string {
  const use = cols.filter(c => !c.noCsv)
  const head = use.map(c => csvEscape(c.label + (c.type === 'aed' || c.type === 'rate' ? ' (AED)' : ''))).join(',')
  const body = rows.map(r => use.map(c => {
    const v = cellValue(c, r)
    if (c.type === 'aed' && typeof v === 'number') return round2(v).toFixed(2)
    if (c.type === 'rate' && typeof v === 'number') return String(rateOut(v))
    if (c.type === 'pct' && typeof v === 'number') return (v * 100).toFixed(1)
    return csvEscape(v)
  }).join(','))
  return [head, ...body].join('\r\n') + '\r\n'
}

export interface RowAction { label: string; icon: ReactNode; onClick: (r: Row) => void; show?: (r: Row) => boolean }
/** An empty message that brings its own picture (an EmptyState: a list's first-use or tab message), so the table's small
 *  picture steps aside without relying on :has() (round 8: two pictures showed where :has() is not supported). */
const hasArt = (empty: ReactNode) => isValidElement(empty) && empty.type === EmptyState
export function DataTable({ cols, rows, sort, onSort, groupBy, onRowClick, empty, highlight, caption, compact, rowActions, rowName, totalsOf, tools, select, selectable, onMatch, searchScope, headFilters, phoneStack }: {
  cols: Col[]; rows: Row[]; sort?: Sort; onSort?: (s: Sort) => void; groupBy?: string
  onRowClick?: (r: Row) => void; empty?: ReactNode; highlight?: (r: Row) => boolean; caption?: string; compact?: boolean
  rowActions?: RowAction[]; rowName?: (r: Row) => string
  /** When the rows are one page of a longer list: the footer totals count all of these instead. */
  totalsOf?: Row[]
  /** A search box (and a date range when a column is a date) above the table, for lists without their own. */
  tools?: boolean
  /** BR-62, BR-66: a tick box on each row and a header box for the rows shown (the page). Left out, the table is as before. */
  select?: Selection
  /** Rows that cannot be ticked (none: every row can). */
  selectable?: (r: Row) => boolean
  /** SME review P3: told the rows that match the table's own search and date range (all pages, in the table's order), or
      null when nothing narrows the table, so the page can say what its totals and export cover. */
  onMatch?: (m: { rows: Row[]; q: string } | null) => void
  /** Says beside the search box that it searches this table only, and counts the matching rows in words. */
  searchScope?: boolean
  /** 20 Dec: a row of filter boxes under the headings, one per column (lib/colFilter); left out, the table is as before. */
  headFilters?: (c: Col) => ReactNode
  /** 26 Dec: on a phone each row is a block with every figure under its own name (three across), as on the item page, instead of a
   *  table that scrolls sideways; groups and totals too. For tables whose figures must all be read together. */
  phoneStack?: boolean
}) {
  // every table sorts by its headers (8 Dec request): by the page's own sort when it keeps one, else here
  const [ownSort, setOwnSort] = useState<Sort>(null)
  const effSort = onSort ? sort ?? null : ownSort
  const setSort = onSort ?? setOwnSort
  const [q, setQ] = useState('')
  const [preset, setPreset] = useState<DatePreset>('All dates')
  // 31 Dec: Custom, with its own From and To; it opens on the dates of the choice before it
  const [own, setOwn] = useState(() => presetRange('This month')!)
  const pickPreset = (p: DatePreset) => { if (p === 'Custom') setOwn(presetRange(preset) ?? (preset === 'Custom' ? own : presetRange('This month')!)); setPreset(p) }
  const dateCol = tools ? cols.find(c => c.type === 'date')?.key : undefined
  const filtered = useMemo(() => {
    if (!tools) return rows
    const range = preset === 'Custom' ? own : presetRange(preset), matches = rowMatcher(cols, q)
    return rows.filter(r => {
      if (range && dateCol) { const v = String(r[dateCol] ?? '').slice(0, 10); if (!v || v < range.from || v > range.to) return false }
      return matches(r)
    })
  }, [rows, cols, tools, q, preset, own, dateCol])
  // round 7: a record just created from a master's New form comes first, on the first page, and flashes once
  const fresh = useJustCreated(rows)
  const sorted = useMemo(() => pinFirst(sortRows(filtered, cols, effSort), fresh), [filtered, cols, effSort, fresh])
  const narrowed = tools && (q.trim() !== '' || preset !== 'All dates')
  // tell the page what the search matched only when that changes (the page re-renders on it, and its columns are rebuilt
  // each render, so the sorted rows are a new array each time even when they hold the same rows)
  const matchKey = narrowed ? `${q.trim()}|${preset === 'Custom' ? `${own.from}~${own.to}` : preset}|${sorted.length}|${sorted.map(r => r._id).join(',')}` : ''
  const lastMatch = useRef<string | null>(null)
  useEffect(() => {
    if (!onMatch || lastMatch.current === matchKey) return
    lastMatch.current = matchKey
    onMatch(narrowed ? { rows: sorted, q: q.trim() } : null)
  })
  const wrapRef = useRef<HTMLDivElement>(null)
  // round 11 (UAT retest, tablet 768px): a wide table scrolls sideways and its money totals sat off screen; while the table
  // is wider than its box, a total line under it keeps them in view (a table that fits shows no extra line)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const check = () => setWide(el.scrollWidth > el.clientWidth + 1)
    const ro = new ResizeObserver(check)
    ro.observe(el)
    const tb = el.querySelector('table')
    if (tb) ro.observe(tb)
    check()
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!fresh) return
    const f = requestAnimationFrame(() => wrapRef.current?.querySelector('tr.row-new')?.scrollIntoView?.({ block: 'nearest' }))
    return () => cancelAnimationFrame(f)
  }, [fresh])
  // and a long table shows 50 rows a page, unless the page pages it itself (totalsOf) or it is grouped
  const [size, setSize] = useState(50)
  // compact phone cards: rows opened to show every column
  const rowCards = !!onRowClick && !groupBy && !phoneStack && cols.some(c => c.card)
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set())
  // the row whose other actions are pinned open by its ⋯ button (touch screens have no hover; review 11 Dec, batch 6)
  const [actsOpen, setActsOpen] = useState<string | null>(null)
  const toggleCard = (id: string) => setOpenCards(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const [page, setPage] = useState(0)
  useOnChange([rows.length, effSort, size, q, preset, fresh], () => setPage(0))
  const printing = usePrinting()
  const paged = !printing && !totalsOf && !groupBy && size > 0 && sorted.length > 50
  const shownRows = paged ? sorted.slice(page * size, page * size + size) : sorted
  // customer, supplier and item columns open the profile page (8 Dec request): by the row's id, or else by the name shown
  const { idx } = useApp()
  const byName = useMemo(() => ({ customers: new Map(idx.data.customers.map(c => [c.name, c.id])), suppliers: new Map(idx.data.suppliers.map(c => [c.name, c.id])) }), [idx])
  const profileOf = (c: Col, r: Row): { type: 'customers' | 'suppliers' | 'items'; id: string } | null => {
    if (c.render || c.noProfile) return null
    const v = cellValue(c, r)
    if (v == null || v === '') return null
    if (c.key === 'sku' && typeof v === 'string' && idx.items.has(v)) return { type: 'items', id: v }
    if (c.key === 'customer' || c.key === 'customerName') { const id = r.customerId ?? byName.customers.get(String(v)); return id && idx.customers.has(id) ? { type: 'customers', id } : null }
    if (c.key === 'supplier' || c.key === 'supplierName') { const id = r.supplierId ?? byName.suppliers.get(String(v)); return id && idx.suppliers.has(id) ? { type: 'suppliers', id } : null }
    if (c.key === 'party') {
      const id = r.partyId ?? byName.customers.get(String(v)) ?? byName.suppliers.get(String(v))
      return id ? (idx.customers.has(id) ? { type: 'customers', id } : idx.suppliers.has(id) ? { type: 'suppliers', id } : null) : null
    }
    return null
  }
  // a quantity shows its unit (UAT 8 Dec: UOM in reports), unless the table already has a unit column
  const unitCol = cols.some(c => c.key === 'uom')
  const cell = (c: Col, r: Row) => { if (c.render) return c.render(r); const pf = profileOf(c, r); const v = cellValue(c, r); const shown = c.type === 'qty' && r._uom && !unitCol && v != null && v !== '' ? isoLtr(`${fmtQty(v)} ${r._uom}`) : fmtCell(c, v); return pf ? <ProfileLink type={pf.type} id={pf.id} compact={!!onRowClick && pf.type !== 'items'}>{shown}</ProfileLink> : shown }
  // 30 Dec (client): a column holding a long name (customer, supplier, item) wraps it onto a second line instead of pushing the
  // columns after it off the screen; a column of short words keeps its one line
  const longCols = useMemo(() => {
    const out = new Map<string, string>()
    for (const c of cols) {
      if (isNum(c) || c.type === 'date') continue
      let most = 0
      for (const r of rows) { const v: unknown = c.value || !c.render ? cellValue(c, r) : r[c.key]; if (isLongName(v)) most = Math.max(most, (v as string).length) }
      if (most) out.set(c.key, most > 64 ? 'col-name col-name-long' : 'col-name')
    }
    return out
  }, [cols, rows])
  const groups = useMemo(() => {
    if (!groupBy) return null
    const gc = cols.find(c => c.key === groupBy)
    const map = new Map<string, Row[]>()
    for (const r of sorted) { const k = String((gc ? cellValue(gc, r) : r[groupBy]) ?? '—'); const a = map.get(k) ?? []; a.push(r); map.set(k, a) }
    return [...map].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  }, [sorted, groupBy, cols])
  // a grouped table is not paged; with more than 1,000 rows each group opens with its first 50 and adds more on request, so
  // a report over 50,000 leads opens at once. Group totals always count every row, and printing shows them all.
  const [groupShown, setGroupShown] = useState<Record<string, number>>({})
  useOnChange([groupBy, rows.length, q, preset], () => setGroupShown({}))
  const cutGroups = !printing && sorted.length > 1000
  const hasTotals = cols.some(c => c.total)
  const clickSort = (c: Col) => {
    if (c.noSort) return
    if (!effSort || effSort.key !== c.key) setSort({ key: c.key, dir: isNum(c) ? 'desc' : 'asc' })
    else if (effSort.dir === (isNum(c) ? 'desc' : 'asc')) setSort({ key: c.key, dir: isNum(c) ? 'asc' : 'desc' })
    else setSort(null)
  }
  // round 8: the row's actions are known on the row too, so the phone card can keep the More link and the open (eye) button
  // on one line without :has(), which some browsers still lack
  const actsOf = (r: Row) => rowActions?.filter(a => !a.show || a.show(r)) ?? []
  // stacked on a phone and grouped by item: the group's heading names the item once, so its rows start at the warehouse
  const inHead = (c: Col) => !!phoneStack && !!groupBy && (c.key === groupBy || (groupBy === 'sku' && c.key === 'name'))
  const groupName = (rs: Row[]) => phoneStack && groupBy === 'sku' && rs[0]?.name ? <span className="st-name">{rs[0].name}</span> : null
  const renderRow = (r: Row) => (
    <tr key={r._id} className={cx(onRowClick && 'clickable', highlight?.(r) && 'row-hl', fresh === r._id && 'row-new', rowCards && openCards.has(r._id) && 'card-open', select?.has(r._id) && 'row-sel', actsOf(r).length > 1 && 'row-acts-more')} onClick={onRowClick ? () => onRowClick(r) : undefined} data-new={fresh === r._id || undefined}
      tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(r) } : undefined}>
      {select && <td className="sel-cell" onClick={e => e.stopPropagation()}>{(!selectable || selectable(r)) && <SelCheck state={select.has(r._id)} onChange={() => select.toggle(r._id)} label={`${t('Select')} ${rowName ? rowName(r) : String(r.no ?? r.name ?? r._id)}`} testid={`sel-${r._id}`} />}</td>}
      {cols.map(c => <td key={c.key} data-label={t(c.label)} data-card={rowCards ? c.card ?? 'more' : undefined} className={cx(isNum(c) && 'num', c.sticky && 'sticky-r', c.wrap && 'wrap', longCols.get(c.key), phoneStack && !isNum(c) && 'st-text', inHead(c) && 'st-head', c.cls)}>{cell(c, r)}</td>)}
      {rowCards && <td className="card-more-cell"><button type="button" className="link small" aria-expanded={openCards.has(r._id)} data-testid="card-more"
        onClick={e => { e.stopPropagation(); toggleCard(r._id) }}>{openCards.has(r._id) ? t('Less') : t('More')}</button></td>}
      {rowActions && (() => {
        // the first action (usually Open) stays in view on every row; the others show on hover or focus (UX review 11 Dec, problem 13)
        const acts = actsOf(r)
        const btn = (a: RowAction, key?: boolean) => <button key={a.label} type="button" className={cx('row-act', key && 'row-key-act', isEditButton(a.icon, a.label) && 'row-act-edit')} title={t(a.label)} aria-label={`${t(a.label)} ${rowName ? rowName(r) : ''}`.trim()} onClick={e => { e.stopPropagation(); a.onClick(r) }}>{a.icon}</button>
        // the first action stays in view, and a ⋯ button beside it always shows that the row has more (review 11 Dec, batch 6)
        const open = actsOpen === r._id
        return <td className={cx('acts-cell', acts.length > 0 && 'has-key', acts.length > 1 && 'has-more', open && 'acts-open')} onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setActsOpen(null) } }}>{acts[0] && btn(acts[0], true)}
          {acts.length > 1 && <button type="button" className="row-act row-more" aria-expanded={open} title={t('More actions')} aria-label={`${t('More actions')} ${rowName ? rowName(r) : ''}`.trim()} data-testid="row-more"
            onClick={e => { e.stopPropagation(); setActsOpen(open ? null : r._id) }}><MoreHorizontal size={15} aria-hidden /></button>}
          {acts.length > 1 && <span className="row-acts">{acts.slice(1).map(a => btn(a))}</span>}</td>
      })()}
    </tr>
  )
  return (
    <>{tools && <div className="dt-tools" data-testid="dt-tools">
      <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Filter this list…')} aria-label={caption ? `${t('Filter')} ${t(caption)}` : t('Filter this list…')} title={searchScope ? t('Search table only') : undefined} data-testid="dt-search" /></label>
      {dateCol && <select value={preset} onChange={e => pickPreset(e.target.value as DatePreset)} aria-label={t('Date range')} data-testid="dt-date">{DATE_PRESETS.map(p => <option key={p} value={p}>{t(p)}</option>)}</select>}
      {dateCol && preset === 'Custom' && <CustomDates from={own.from} to={own.to} onChange={(from, to) => setOwn({ from, to })} testid="dt-custom" />}
      {searchScope ? <span className={cx('muted small', !narrowed && 'dt-scope-idle')} data-testid="dt-scope" aria-live="polite">{narrowed ? `${tCount(sorted.length, 'matching row', 'matching rows')} ${t('of')} ${rows.length} · ${t('Search table only')}` : t('Search table only')}</span>
        : (q || preset !== 'All dates') && <span className="muted small">{sorted.length} {t('of')} {rows.length}</span>}
    </div>}
    <div ref={wrapRef} className={cx('table-wrap', compact && 'compact', onRowClick && !groupBy && !phoneStack && 'dt-cardable', rowCards && 'dt-rowcards')}>
      <table className="dt" data-phone={phoneStack ? 'stack' : undefined}>
        {caption && <caption className="sr-only">{t(caption)}</caption>}
        <thead>
          <tr>
            {select && (() => { const ids = (groups ? sorted : shownRows).filter(r => !selectable || selectable(r)).map(r => r._id)
              return <th className="sel-cell"><SelCheck state={select.pageState(ids)} disabled={!ids.length} onChange={() => select.togglePage(ids)} label={t(paged ? 'Select every row on this page' : 'Select every row shown')} testid="sel-page" /></th> })()}
            {cols.map(c => {
              // PF8-005: a column with no heading (row buttons) is never a sort button: it would have no name
              const active = effSort?.key === c.key, sorts = !c.noSort && !!c.label
              return (
                <th key={c.key} className={cx(isNum(c) && 'num', sorts && 'sortable', c.sticky && 'sticky-r', c.cls)} title={c.title ? t(c.title) : undefined} data-label={c.label}
                  aria-sort={active ? (effSort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {sorts ? (
                    <button className="th-btn" onClick={() => clickSort(c)}>
                      {t(c.label)}{active ? (effSort!.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />) : <ChevronsUpDown size={13} className="th-idle" />}
                    </button>
                  ) : t(c.label)}
                </th>
              )
            })}
            {rowCards && <th className="card-more-cell" aria-hidden />}
            {rowActions && <th className="acts-cell" aria-label={t('Row actions')} />}
          </tr>
          {headFilters && <tr className="dt-filter-row" data-testid="dt-filter-row">
            {select && <td className="sel-cell" />}
            {cols.map(c => <td key={c.key} className={cx(isNum(c) && 'num', c.sticky && 'sticky-r', c.cls)}>{headFilters(c)}</td>)}
            {rowCards && <td className="card-more-cell" aria-hidden />}
            {rowActions && <td className="acts-cell" />}
          </tr>}
        </thead>
        <tbody>
          {!sorted.length && <tr><td colSpan={cols.length + (rowActions ? 1 : 0) + (rowCards ? 1 : 0) + (select ? 1 : 0)} className={cx('empty-cell', hasArt(empty) && 'has-art')}><div className={cx('empty-cell-in', empty === 'Loading…' && 'has-skel')}>{empty === 'Loading…' ? <span className="skel-rows" aria-busy="true"><span className="skel" /><span className="skel" /><span className="skel" /><span className="muted small">{t('Loading…')}</span></span> : typeof empty === 'string' ? t(empty) : empty ?? t('No records match these filters.')}</div></td></tr>}
          {groups ? groups.map(([g, rs]) => (
            <Fragment key={g}>
              <tr className="group-row">
                {select && <td className="sel-cell" />}
                {cols.map((c, i) => <td key={c.key} data-label={phoneStack && c.total ? t(c.label) : undefined} className={cx(isNum(c) && 'num', phoneStack && !isNum(c) && 'st-text')}>{i === 0 ? <><b>{g}</b> <span className="muted">({rs.length})</span>{groupName(rs)}</> : c.total ? <b>{totalOf(c, rs)}</b> : null}</td>)}
                {rowActions && <td className="acts-cell" />}
              </tr>
              {(cutGroups ? rs.slice(0, groupShown[g] ?? 50) : rs).map(renderRow)}
              {cutGroups && rs.length > (groupShown[g] ?? 50) && <tr className="group-more"><td colSpan={cols.length + (rowActions ? 1 : 0) + (rowCards ? 1 : 0) + (select ? 1 : 0)}>
                <button type="button" className="link small" onClick={() => setGroupShown(s => ({ ...s, [g]: (s[g] ?? 50) + 200 }))} data-testid="group-more">{tf('Show more of {group}: {shown} of {n} shown', { group: g, shown: groupShown[g] ?? 50, n: rs.length })}</button></td></tr>}
            </Fragment>
          )) : shownRows.map(renderRow)}
        </tbody>
        {hasTotals && sorted.length > 0 && (
          <tfoot>
            <tr>
              {select && <td className="sel-cell" />}
              {cols.map((c, i) => <td key={c.key} data-label={phoneStack && c.total ? t(c.label) : undefined} data-total={c.total ? t(c.label) : undefined} className={cx(isNum(c) && 'num', phoneStack && !isNum(c) && 'st-text')}>{c.total ? totalOf(c, totalsOf ?? sorted) : i === 0 ? tTotalRows(countedRows(totalsOf ?? sorted)) : null}</td>)}
              {rowCards && <td className="card-more-cell" />}
              {rowActions && <td className="acts-cell" />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
      {wide && !printing && hasTotals && sorted.length > 0 && !groups && (
        <p className="dt-total-bar" role="note" data-testid="dt-total-bar">
          <b>{tTotalRows(countedRows(totalsOf ?? sorted))}</b>
          {cols.filter(c => c.total).map(c => <span key={c.key}><span className="muted">{t(c.label)}</span> <b className="num">{totalOf(c, totalsOf ?? sorted)}</b></span>)}
        </p>
      )}
      {!printing && (paged || (!totalsOf && !groupBy && sorted.length > 50)) ? <Pager total={sorted.length} size={size} page={Math.min(page, Math.max(0, Math.ceil(sorted.length / (size || 1)) - 1))} setSize={setSize} setPage={setPage} label={caption ?? 'Table'} /> : null}
    </>
  )
}
