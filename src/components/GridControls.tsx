import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Filter, Search, X } from 'lucide-react'
import { Pager, usePrinting } from './Pager'
import { sortRows, cellValue, type Col, type Row, type Sort } from './DataTable'
import { DATE_PRESETS, presetRange, type DatePreset } from './dateRange'
export { DATE_PRESETS, presetRange, type DatePreset }
import { t, tf } from '../lib/i18n'
import { kindOf, matchCell, pickValues } from '../lib/colFilter'
import { fmtAED, fmtDate, fmtQty } from '../lib/util'
import { useJustCreated } from './justCreated'
import { pinFirst } from '../lib/masterSave'

/**
 * The tools every list shares (8 Dec request): a search box over every column, a date range (presets or from/to),
 * sortable columns and pages of 50. Existing filters (tabs, scope) stay where they are and run first; these narrow
 * what they leave. Totals in the table footer count every matching row, not only the page shown.
 */
/** A cell's value as the list shows it, for a column filter (a date as 12 Dec 2026, an amount with its commas). */
const plain = (c: Col, v: unknown): string => v == null || v === '' ? '' : c.type === 'date' ? `${fmtDate(String(v))} ${String(v)}` : c.type === 'aed' && typeof v === 'number' ? fmtAED(v) : (c.type === 'qty' || c.type === 'num') && typeof v === 'number' ? fmtQty(v) : String(v)
const text = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

export function useGridControls(rows: Row[], cols: Col[], o: { title: string; search?: boolean; dateKey?: string; initialSort?: Sort } ) {
  const dateCol = o.dateKey ?? cols.find(c => c.type === 'date')?.key
  const [q, setQ] = useState('')
  const [preset, setPreset] = useState<DatePreset>('All dates')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  // newest first: with pages, a list in entry order would put the record just saved on the last page
  // 20 Dec: a filter under each column heading (lib/colFilter), shown with the Filter button
  const [cf, setCf] = useState<Record<string, string>>({})
  const [cfOn, setCfOn] = useState(false)
  const picks = useMemo(() => {
    const m = new Map<string, string[]>()
    if (!cfOn) return m
    for (const c of cols) if (kindOf(c.type) === 'text') { const p = pickValues(rows.map(r => cellValue(c, r))); if (p) m.set(c.key, p) }
    return m
  }, [cfOn, cols, rows])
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
      if (cols.some(c => text(cellValue(c, r)).toLowerCase().includes(s))) return true
      // several words: each one found anywhere in the row, in any order ("majaz works" finds Al Majaz Electrical Works; UAT 8 Dec)
      const words = s.split(/\s+/).filter(Boolean)
      if (words.length < 2) return false
      const all = [...Object.values(r), ...cols.map(c => cellValue(c, r))].map(v => text(v).toLowerCase()).join(' \u0001 ')
      return words.every(w => all.includes(w))
    }).filter(r => {
      for (const [k, f] of Object.entries(cf)) {
        if (!f.trim()) continue
        const c = cols.find(x => x.key === k); if (!c) continue
        const v = cellValue(c, r)
        if (picks.has(k) ? String(v ?? '') !== f : !matchCell(kindOf(c.type), v, plain(c, v), f, c.type === 'pct')) return false
      }
      return true
    })
  }, [rows, cols, q, range?.from, range?.to, dateCol, cf, picks]) // eslint-disable-line react-hooks/exhaustive-deps
  const sorted0 = useMemo(() => {
    // by date, the same day is ordered by document number (or entry order) in the same direction
    if (sort && sort.key === dateCol && !cols.find(c => c.key === dateCol)?.value) {
      const m = sort.dir === 'asc' ? 1 : -1
      const pos = new Map(filtered.map((r, i) => [r._id, i]))
      return [...filtered].sort((a, b) => (String(a[dateCol] ?? '').slice(0, 10).localeCompare(String(b[dateCol] ?? '').slice(0, 10))
        || String(a.no ?? '').localeCompare(String(b.no ?? ''), undefined, { numeric: true }) || (pos.get(a._id)! - pos.get(b._id)!)) * m)
    }
    return sortRows(filtered, cols, sort)
  }, [filtered, cols, sort, dateCol])
  // round 7: a record just created from a master's New form is put first, so it is on page 1 whatever the sort
  const fresh = useJustCreated(rows)
  const sorted = useMemo(() => pinFirst(sorted0, fresh), [sorted0, fresh])
  const pages = size ? Math.max(1, Math.ceil(sorted.length / size)) : 1
  // a new search, range, sort or page size starts again at page 1
  useEffect(() => { setPage(0) }, [q, preset, from, to, size, sort, fresh, cf])
  const at = Math.min(page, pages - 1)
  const printing = usePrinting()
  const pageRows = size && !printing ? sorted.slice(at * size, at * size + size) : sorted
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
  const pager: ReactNode = sorted.length > 25 ? <Pager total={sorted.length} size={size} page={at} setSize={setSize} setPage={setPage} label={o.title} /> : null
  const cfCount = Object.values(cf).filter(v => v.trim()).length
  const setCol = (k: string, v: string) => setCf(o => ({ ...o, [k]: v }))
  const clearCols = () => setCf({})
  /** The Filter button: shows or hides the boxes under the headings; it names how many are in use. */
  const filterToggle: ReactNode = (
    <button type="button" className={`btn btn-ghost btn-sm colf-toggle${cfOn ? ' on' : ''}`} aria-pressed={cfOn} onClick={() => setCfOn(v => !v)}
      title={t('Filter each column on its own')} data-testid="col-filters-toggle"><Filter size={15} aria-hidden /> {t('Column filters')}{cfCount ? ` (${cfCount})` : ''}</button>
  )
  /** One column's box (or pick list), under its heading or in the phone's panel. */
  const colFilter = (c: Col, labelled = false): ReactNode => {
    if (c.noSort && !c.value && c.render) return null
    const v = cf[c.key] ?? '', name = tf('Filter {col}', { col: t(c.label) }), kind = kindOf(c.type), p = picks.get(c.key)
    const box = p
      ? <select value={v} onChange={e => setCol(c.key, e.target.value)} aria-label={name} data-testid={`colf-${c.key}`}><option value="">{t('Any')}</option>{p.map(o => <option key={o} value={o}>{t(o)}</option>)}</select>
      : <input type="search" value={v} onChange={e => setCol(c.key, e.target.value)} aria-label={name} data-testid={`colf-${c.key}`}
        inputMode={kind === 'number' ? 'decimal' : undefined} placeholder={kind === 'number' ? t('e.g. >100 or 10-50') : kind === 'date' ? t('e.g. 12/2026') : t('Contains…')} />
    return labelled ? <label className="colf-field" key={c.key}><span>{t(c.label)}</span>{box}</label> : box
  }
  return { id, q, setQ, preset, setPreset, sort, setSort, filtered: sorted, pageRows, searchBox, dateBox, pager, count: sorted.length,
    colFilters: { on: cfOn, setOn: setCfOn, count: cfCount, clear: clearCols, toggle: filterToggle, cell: colFilter, clearButton: cfCount ? <button type="button" className="link small" onClick={clearCols} data-testid="col-filters-clear"><X size={13} aria-hidden /> {t('Clear column filters')}</button> : null } }
}
