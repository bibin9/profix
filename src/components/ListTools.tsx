/* Small tools for a list's toolbar (20 Dec, from the ServiceDesk screens the user shared): Refresh, which loads the list
   again from the server, and Sort by, for phones, where rows show as cards with no column headings to click. */
import { useEffect, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, RefreshCw } from 'lucide-react'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { cx } from '../lib/util'
import type { Col, Sort } from './DataTable'

const isNum = (c: Col) => c.type === 'qty' || c.type === 'aed' || c.type === 'rate' || c.type === 'pct' || c.type === 'num' || c.type === 'date'

/** Loads the books again from the server, so what others saved since shows here. The offline demo has nothing to load. */
export function RefreshButton({ testid = 'list-refresh' }: { testid?: string }) {
  const { server, refresh, refreshing: busy } = useApp()
  if (!server) return null
  return <button type="button" className="btn btn-ghost btn-sm list-refresh" onClick={() => void refresh()} disabled={busy} aria-busy={busy || undefined}
    title={t('Load the latest records from the server')} aria-label={t('Refresh the list')} data-testid={testid}>
    <RefreshCw size={15} aria-hidden className={cx(busy && 'spin')} /></button>
}

/** The round Refresh button on every screen, beside Help, and on every document, form and popup, beside Close (22 Dec
 *  request). It reads the records again, so what was added in another tab or by someone else is there to pick. The page is
 *  not reloaded: the screen, its filters and everything typed stay. A tick shows for a moment when it is done. */
export function RefreshRound({ testid }: { testid: string }) {
  const { server, refresh, refreshing } = useApp()
  const [done, setDone] = useState(false)
  useEffect(() => { if (!done) return; const h = setTimeout(() => setDone(false), 1800); return () => clearTimeout(h) }, [done])
  if (!server) return null
  const label = t('Refresh the data')
  return <button type="button" className={cx('refresh-round', done && 'done')} disabled={refreshing} aria-busy={refreshing || undefined} aria-label={label} data-testid={testid}
    title={`${label}: ${t('shows what was just added elsewhere. The page does not reload and what you typed stays.')}`}
    onClick={() => { setDone(false); void refresh().then(setDone) }}>
    {done && !refreshing ? <Check size={16} aria-hidden /> : <RefreshCw size={16} aria-hidden className={cx(refreshing && 'spin')} />}
    <span className="sr-only" role="status">{done && !refreshing ? t('Latest records loaded') : ''}</span></button>
}

/** A Sort by list and an up or down button, kept in step with the headings. */
export function SortPicker({ cols, sort, setSort, testid = 'list-sort' }: { cols: Col[]; sort: Sort; setSort: (s: Sort) => void; testid?: string }) {
  const opts = cols.filter(c => !c.noSort)
  if (!opts.length) return null
  const dir = sort?.dir ?? 'asc'
  return (
    <span className="list-sort" data-testid={testid}>
      <label className="sr-only" htmlFor={`${testid}-key`}>{t('Sort by')}</label>
      <select id={`${testid}-key`} value={sort?.key ?? ''} onChange={e => { const c = opts.find(x => x.key === e.target.value); setSort(c ? { key: c.key, dir: sort?.dir ?? (isNum(c) ? 'desc' : 'asc') } : null) }} data-testid={`${testid}-key`}>
        <option value="">{t('Sort by…')}</option>
        {opts.map(c => <option key={c.key} value={c.key}>{t(c.label)}</option>)}
      </select>
      <button type="button" className="btn btn-ghost btn-sm" disabled={!sort} onClick={() => sort && setSort({ key: sort.key, dir: dir === 'asc' ? 'desc' : 'asc' })}
        aria-label={t(dir === 'asc' ? 'Sorted low to high; sort high to low' : 'Sorted high to low; sort low to high')} title={t(dir === 'asc' ? 'Low to high' : 'High to low')} data-testid={`${testid}-dir`}>
        {dir === 'asc' ? <ArrowUpNarrowWide size={15} aria-hidden /> : <ArrowDownWideNarrow size={15} aria-hidden />}</button>
    </span>
  )
}
