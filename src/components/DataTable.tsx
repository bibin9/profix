import { t } from '../lib/i18n'
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Fragment, useMemo, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { cx, csvEscape, fmtAED, fmtDate, fmtQty, round2 } from '../lib/util'
import { useApp } from '../lib/store'
import { ProfileLink } from './ProfileLink'

export type Row = Record<string, any> & { _id: string }
export interface Col {
  key: string; label: string; type?: 'text' | 'qty' | 'aed' | 'date' | 'pct' | 'num'
  total?: boolean; totalFn?: (rows: Row[]) => number; defaultHidden?: boolean; locked?: boolean
  render?: (r: Row) => ReactNode; value?: (r: Row) => string | number; noSort?: boolean; noCsv?: boolean; title?: string; sticky?: boolean
  /** A customer, supplier or SKU column links to the profile by default; true leaves it as plain text. */
  noProfile?: boolean
}
export type Sort = { key: string; dir: 'asc' | 'desc' } | null
const isNum = (c: Col) => c.type === 'qty' || c.type === 'aed' || c.type === 'pct' || c.type === 'num'
export const cellValue = (c: Col, r: Row): any => (c.value ? c.value(r) : r[c.key])

export function fmtCell(c: Col, v: any): ReactNode {
  if (v == null || v === '') return <span className="muted">—</span>
  switch (c.type) {
    case 'aed': return fmtAED(v)
    case 'qty': case 'num': return fmtQty(v)
    case 'pct': return `${(v * 100).toFixed(1)}%`
    case 'date': return fmtDate(v)
    default: return String(v)
  }
}
function qtyTotal(rows: Row[], c: Col): ReactNode {
  const by = new Map<string, number>()
  for (const r of rows) { const u = r._uom ?? ''; by.set(u, (by.get(u) ?? 0) + (Number(cellValue(c, r)) || 0)) }
  const parts = [...by].filter(([, v]) => v !== 0 || by.size === 1)
  if (!parts.length) return '0'
  return parts.map(([u, v]) => `${fmtQty(v)}${u ? ' ' + u : ''}`).join(' · ')
}
function totalOf(c: Col, rows: Row[]): ReactNode {
  if (c.totalFn) return fmtCell(c, c.totalFn(rows))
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
  const head = use.map(c => csvEscape(c.label + (c.type === 'aed' ? ' (AED)' : ''))).join(',')
  const body = rows.map(r => use.map(c => {
    const v = cellValue(c, r)
    if (c.type === 'aed' && typeof v === 'number') return round2(v).toFixed(2)
    if (c.type === 'pct' && typeof v === 'number') return (v * 100).toFixed(1)
    return csvEscape(v)
  }).join(','))
  return [head, ...body].join('\r\n') + '\r\n'
}

export interface RowAction { label: string; icon: ReactNode; onClick: (r: Row) => void; show?: (r: Row) => boolean }
export function DataTable({ cols, rows, sort, onSort, groupBy, onRowClick, empty, highlight, caption, compact, rowActions, rowName, totalsOf }: {
  cols: Col[]; rows: Row[]; sort?: Sort; onSort?: (s: Sort) => void; groupBy?: string
  onRowClick?: (r: Row) => void; empty?: ReactNode; highlight?: (r: Row) => boolean; caption?: string; compact?: boolean
  rowActions?: RowAction[]; rowName?: (r: Row) => string
  /** When the rows are one page of a longer list: the footer totals count all of these instead. */
  totalsOf?: Row[]
}) {
  const sorted = useMemo(() => sortRows(rows, cols, sort ?? null), [rows, cols, sort])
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
  const cell = (c: Col, r: Row) => { if (c.render) return c.render(r); const pf = profileOf(c, r); const shown = fmtCell(c, cellValue(c, r)); return pf ? <ProfileLink type={pf.type} id={pf.id}>{shown}</ProfileLink> : shown }
  const groups = useMemo(() => {
    if (!groupBy) return null
    const gc = cols.find(c => c.key === groupBy)
    const map = new Map<string, Row[]>()
    for (const r of sorted) { const k = String((gc ? cellValue(gc, r) : r[groupBy]) ?? '—'); const a = map.get(k) ?? []; a.push(r); map.set(k, a) }
    return [...map].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  }, [sorted, groupBy, cols])
  const hasTotals = cols.some(c => c.total)
  const clickSort = (c: Col) => {
    if (!onSort || c.noSort) return
    if (!sort || sort.key !== c.key) onSort({ key: c.key, dir: isNum(c) ? 'desc' : 'asc' })
    else if (sort.dir === (isNum(c) ? 'desc' : 'asc')) onSort({ key: c.key, dir: isNum(c) ? 'asc' : 'desc' })
    else onSort(null)
  }
  const renderRow = (r: Row) => (
    <tr key={r._id} className={cx(onRowClick && 'clickable', highlight?.(r) && 'row-hl')} onClick={onRowClick ? () => onRowClick(r) : undefined}
      tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? e => { if (e.key === 'Enter') onRowClick(r) } : undefined}>
      {cols.map(c => <td key={c.key} className={cx(isNum(c) && 'num', c.sticky && 'sticky-r')}>{cell(c, r)}</td>)}
      {rowActions && <td className="acts-cell"><span className="row-acts">{rowActions.filter(a => !a.show || a.show(r)).map(a => (
        <button key={a.label} type="button" className="row-act" title={t(a.label)} aria-label={`${t(a.label)} ${rowName ? rowName(r) : ''}`.trim()} onClick={e => { e.stopPropagation(); a.onClick(r) }}>{a.icon}</button>
      ))}</span></td>}
    </tr>
  )
  return (
    <div className={cx('table-wrap', compact && 'compact')}>
      <table className="dt">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {cols.map(c => {
              const active = sort?.key === c.key
              return (
                <th key={c.key} className={cx(isNum(c) && 'num', onSort && !c.noSort && 'sortable', c.sticky && 'sticky-r')} title={c.title}
                  aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {onSort && !c.noSort ? (
                    <button className="th-btn" onClick={() => clickSort(c)}>
                      {t(c.label)}{active ? (sort!.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />) : <ChevronsUpDown size={13} className="th-idle" />}
                    </button>
                  ) : t(c.label)}
                </th>
              )
            })}
            {rowActions && <th className="acts-cell" aria-label="Row actions" />}
          </tr>
        </thead>
        <tbody>
          {!sorted.length && <tr><td colSpan={cols.length + (rowActions ? 1 : 0)} className="empty-cell">{typeof empty === 'string' ? t(empty) : empty ?? t('No records match these filters.')}</td></tr>}
          {groups ? groups.map(([g, rs]) => (
            <Fragment key={g}>
              <tr className="group-row">
                {cols.map((c, i) => <td key={c.key} className={cx(isNum(c) && 'num')}>{i === 0 ? <><b>{g}</b> <span className="muted">({rs.length})</span></> : c.total ? <b>{totalOf(c, rs)}</b> : null}</td>)}
                {rowActions && <td className="acts-cell" />}
              </tr>
              {rs.map(renderRow)}
            </Fragment>
          )) : sorted.map(renderRow)}
        </tbody>
        {hasTotals && sorted.length > 0 && (
          <tfoot>
            <tr>
              {cols.map((c, i) => <td key={c.key} className={cx(isNum(c) && 'num')}>{c.total ? totalOf(c, totalsOf ?? sorted) : i === 0 ? `Total (${(totalsOf ?? sorted).length} rows)` : null}</td>)}
              {rowActions && <td className="acts-cell" />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
