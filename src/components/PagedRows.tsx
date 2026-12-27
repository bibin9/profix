import { useState, type ReactNode } from 'react'
import { Search } from 'lucide-react'
import { Pager, usePrinting } from './Pager'
import { useOnChange } from '../lib/useOnChange'
import { t } from '../lib/i18n'
import { hasWords, searchWords } from '../lib/rowSearch'

/** Pages of 50 for a list that draws its own rows (My Tasks, drafts, users), with the same pager as every other list.
 *  Taking a row off the list (approving it) stays on the page; a new search or filter (resetOn) starts at page 1. */
export function usePages<T>(rows: T[], label: string, resetOn = ''): { rows: T[]; pager: ReactNode } {
  const [size, setSize] = useState(50)
  const [page, setPage] = useState(0)
  useOnChange([resetOn, size], () => setPage(0))
  const printing = usePrinting()
  const at = Math.min(page, size ? Math.max(0, Math.ceil(rows.length / size) - 1) : 0)
  return {
    rows: size && !printing ? rows.slice(at * size, at * size + size) : rows,
    pager: rows.length > 50 && !printing ? <Pager total={rows.length} size={size} page={at} setSize={setSize} setPage={setPage} label={label} /> : null,
  }
}

/** The search box and the pages together, for a list that has neither: every word typed, in any order, in the row's text. */
export function useFindPages<T>(rows: T[], text: (r: T) => string, label: string, testid: string, resetOn = '') {
  const [q, setQ] = useState('')
  const words = searchWords(q)
  const found = words.length ? rows.filter(r => hasWords(text(r), words)) : rows
  const { rows: page, pager } = usePages(found, label, `${q.trim()}|${resetOn}`)
  const box: ReactNode = rows.length > 0 ? <div className="dt-tools" data-testid={`${testid}-tools`}>
    <label className="list-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Filter this list…')} aria-label={`${t('Filter')} ${t(label)}`} data-testid={`${testid}-search`} /></label>
    {words.length > 0 && <span className="muted small" aria-live="polite">{found.length} {t('of')} {rows.length}</span>}
  </div> : null
  return { rows: page, found, box, pager, none: words.length > 0 && !found.length ? <p className="small muted" style={{ padding: 14 }} data-testid={`${testid}-none`}>{t('No records match these filters.')}</p> : null }
}

/** Tick boxes for people, categories or roles. A long list (over 12) gets a search; what is ticked always stays in sight. */
export function FindTicks<T>({ items, text, ticked, row, label, testid }: { items: T[]; text: (x: T) => string; ticked: (x: T) => boolean; row: (x: T) => ReactNode; label: string; testid: string }) {
  const [q, setQ] = useState('')
  const words = searchWords(q)
  const shown = words.length ? items.filter(x => ticked(x) || hasWords(text(x), words)) : items
  return <>
    {items.length > 12 && <span className="ps-tick-find"><input type="search" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} placeholder={t('Search')} aria-label={`${t('Search')}: ${t(label)}`} data-testid={`${testid}-find`} />
      {words.length > 0 && <span className="muted small" aria-live="polite">{shown.length} {t('of')} {items.length}</span>}</span>}
    {shown.map(row)}
    {words.length > 0 && !shown.length && <span className="small muted">{t('No records match these filters.')}</span>}
  </>
}
