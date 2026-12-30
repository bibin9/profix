import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { plainAttr, t, tf } from '../lib/i18n'

export const PAGE_SIZES = [25, 50, 100, 0] as const
/** Pages of a long table: where you are, rows per page (or all), previous and next. */
export function Pager({ total, size, page, setSize, setPage, label }: { total: number; size: number; page: number; setSize: (n: number) => void; setPage: (n: number) => void; label: string }) {
  const pages = size ? Math.max(1, Math.ceil(total / size)) : 1
  const at = Math.min(page, pages - 1)
  return (
    <div className="grid-pager" data-testid="grid-pager" role="group" aria-label={plainAttr(tf('{label} pages', { label: t(label) }))}>
      <span className="muted small">{size ? `${at * size + 1}–${Math.min(total, at * size + size)}` : `1–${total}`} {t('of')} {total}</span>
      <select value={size} onChange={e => setSize(Number(e.target.value))} aria-label={t('Rows per page')} data-testid="grid-size">
        {PAGE_SIZES.map(n => <option key={n} value={n}>{n ? `${n} ${t('per page')}` : t('All rows')}</option>)}
      </select>
      <button type="button" className="btn btn-ghost btn-sm" disabled={at === 0} onClick={() => setPage(at - 1)} aria-label={t('Previous page')} data-testid="grid-prev"><ChevronLeft size={16} /></button>
      <span className="small" data-testid="grid-page">{at + 1} / {pages}</span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} aria-label={t('Next page')} data-testid="grid-next"><ChevronRight size={16} /></button>
    </div>
  )
}

/** True while the browser prints (Print or PDF): a paged table then prints every row, not only the page on screen. */
export function usePrinting() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const b = () => flushSync(() => setOn(true)), a = () => setOn(false)
    window.addEventListener('beforeprint', b); window.addEventListener('afterprint', a)
    return () => { window.removeEventListener('beforeprint', b); window.removeEventListener('afterprint', a) }
  }, [])
  return on
}
