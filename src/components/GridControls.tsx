import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Search, ChevronLeft, ChevronRight } from 'lucide-react'
import { sortRows, cellValue, type Col, type Row, type Sort } from './DataTable'
import { today } from '../lib/util'
import { t } from '../lib/i18n'

/**
 * The tools every list shares (8 Dec request): a search box over every column, a date range (presets or from/to),
 * sortable columns and pages of 50. Existing filters (tabs, scope) stay where they are and run first; these narrow
 * what they leave. Totals in the table footer count every matching row, not only the page shown.
 */
export const DATE_PRESETS = ['All dates', 'Today', 'This week', 'This month', 'Last month', 'This quarter', 'This year', 'Custom'] as const
export type DatePreset = typeof DATE_PRESETS[number]
const PAGE_SIZES = [25, 50, 100, 0] as const

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** The first and last day a preset covers, as YYYY-MM-DD; null for all dates. */
export function presetRange(p: DatePreset, on = today()): { from: string; to: string } | null {
  const [y, m, d] = on.split('-').map(Number) as [number, number, number]
  const day = new Date(y, m - 1, d)
  switch (p) {
    case 'Today': return { from: on, to: on }
    case 'This week': { const dow = (day.getDay() + 6) % 7; const s = new Date(y, m - 1, d - dow); return { from: iso(s), to: iso(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6)) } }
    case 'This month': return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) }
    case 'Last month': return { from: iso(new Date(y, m - 2, 1)), to: iso(new Date(y, m - 1, 0)) }
    case 'This quarter': { const q0 = Math.floor((m - 1) / 3) * 3; return { from: iso(new Date(y, q0, 1)), to: iso(new Date(y, q0 + 3, 0)) } }
    case 'This year': return { from: `${y}-01-01`, to: `${y}-12-31` }
    default: return null
  }
}
const text = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export function useGridControls(rows: Row[], cols: Col[], o: { title: string; search?: boolean; dateKey?: string; initialSort?: Sort } ) {
  const dateCol = o.dateKey ?? cols.find(c => c.type === 'date')?.key
  const [q, setQ] = useState('')
  const [preset, setPreset] = useState<DatePreset>('All dates')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  // newest first: with pages, a list in entry order would put the record just saved on the last page
  const [sort, setSort] = useState<Sort>(o.initialSort !== undefined ? o.initialSort : dateCol ? { key: dateCol, dir: 'desc' } : null)
  const [size, setSize] = useState<number>(50)
  const [page, setPage] = useState(0)
  const range = preset === 'Custom' ? (from || to ? { from: from || '0000-01-01', to: to || '9999-12-31' } : null) : presetRange(preset)
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return rows.filter(r => {
      if (range && dateCol) { const v = String(r[dateCol] ?? '').slice(0, 10); if (!v || v < range.from || v > range.to) return false }
      if (!s) return true
      // the row's own text, and each column as shown (a supplier's name, a formatted number)
      if (Object.values(r).some(v => text(v).toLowerCase().includes(s))) return true
      return cols.some(c => text(cellValue(c, r)).toLowerCase().includes(s))
    })
  }, [rows, cols, q, range?.from, range?.to, dateCol]) // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => {
    // by date, the same day is ordered by document number (or entry order) in the same direction
    if (sort && sort.key === dateCol && !cols.find(c => c.key === dateCol)?.value) {
      const m = sort.dir === 'asc' ? 1 : -1
      const pos = new Map(filtered.map((r, i) => [r._id, i]))
      return [...filtered].sort((a, b) => (String(a[dateCol] ?? '').slice(0, 10).localeCompare(String(b[dateCol] ?? '').slice(0, 10))
        || String(a.no ?? '').localeCompare(String(b.no ?? ''), undefined, { numeric: true }) || (pos.get(a._id)! - pos.get(b._id)!)) * m)
    }
    return sortRows(filtered, cols, sort)
  }, [filtered, cols, sort, dateCol])
  const pages = size ? Math.max(1, Math.ceil(sorted.length / size)) : 1
  // a new search, range, sort or page size starts again at page 1
  useEffect(() => { setPage(0) }, [q, preset, from, to, size, sort])
  const at = Math.min(page, pages - 1)
  const pageRows = size ? sorted.slice(at * size, at * size + size) : sorted
  const id = o.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')

  const searchBox: ReactNode = o.search === false ? null : (
    <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Filter this list…')} aria-label={`Filter ${o.title}`} data-testid="grid-search" /></label>
  )
  const dateBox: ReactNode = dateCol ? (
    <span className="grid-dates">
      <select value={preset} onChange={e => setPreset(e.target.value as DatePreset)} aria-label={t('Date range')} data-testid="grid-date">
        {DATE_PRESETS.map(p => <option key={p} value={p}>{t(p)}</option>)}
      </select>
      {preset === 'Custom' && <>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label={t('From')} data-testid="grid-from" />
        <span className="muted">–</span>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label={t('To')} data-testid="grid-to" />
      </>}
    </span>
  ) : null
  const pager: ReactNode = sorted.length > Math.min(...PAGE_SIZES.filter(Boolean)) ? (
    <div className="grid-pager" data-testid="grid-pager" aria-label={`${o.title} pages`}>
      <span className="muted small">{size ? `${at * size + 1}–${Math.min(sorted.length, at * size + size)}` : `1–${sorted.length}`} {t('of')} {sorted.length}</span>
      <select value={size} onChange={e => setSize(Number(e.target.value))} aria-label={t('Rows per page')} data-testid="grid-size">
        {PAGE_SIZES.map(n => <option key={n} value={n}>{n ? `${n} ${t('per page')}` : t('All rows')}</option>)}
      </select>
      <button type="button" className="btn btn-ghost btn-sm" disabled={at === 0} onClick={() => setPage(at - 1)} aria-label={t('Previous page')} data-testid="grid-prev"><ChevronLeft size={16} /></button>
      <span className="small" data-testid="grid-page">{at + 1} / {pages}</span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} aria-label={t('Next page')} data-testid="grid-next"><ChevronRight size={16} /></button>
    </div>
  ) : null
  return { id, q, setQ, preset, setPreset, sort, setSort, filtered: sorted, pageRows, searchBox, dateBox, pager, count: sorted.length }
}
