import { useMemo, useState } from 'react'
import { Columns3 } from 'lucide-react'
import type { Col, Row } from './DataTable'
import { emptyColumns, shownColumns, sparseColumns } from '../lib/columns'
import { t } from '../lib/i18n'

/** A Columns chooser for a list (UX review 11 Dec, problem 13). Empty columns start hidden; the user's choice is kept per list. */
export function useListColumns(id: string, cols: Col[], rows: Row[]) {
  const store = `profix.listcols.${id}`
  const [chosen, setChosenState] = useState<string[] | null>(() => { try { const v = localStorage.getItem(store); return v ? JSON.parse(v) as string[] : null } catch { return null } })
  const setChosen = (v: string[] | null) => { setChosenState(v); try { if (v) localStorage.setItem(store, JSON.stringify(v)); else localStorage.removeItem(store) } catch { /* private mode */ } }
  const empty = useMemo(() => emptyColumns(cols, rows), [cols, rows])
  // mostly blank columns marked sparse start hidden too (review 11 Dec, batch 6)
  const sparse = useMemo(() => sparseColumns(cols, rows), [cols, rows])
  const shown = shownColumns(cols, new Set([...empty, ...sparse]), chosen)
  const shownSet = new Set(shown)
  const visibleCols = cols.filter(c => shownSet.has(c.key))
  const hiddenCount = cols.length - visibleCols.length
  const toggle = (k: string) => setChosen(shownSet.has(k) ? shown.filter(x => x !== k) : cols.map(c => c.key).filter(x => shownSet.has(x) || x === k))
  const chooser = cols.length < 7 ? null : (
    <details className="col-chooser" data-testid="list-columns">
      <summary className="btn btn-ghost btn-sm" aria-label={t('Choose columns')}><Columns3 size={15} aria-hidden /> {t('Columns')}{hiddenCount > 0 && <span className="muted small"> · {hiddenCount} {t('hidden')}</span>}</summary>
      <div className="col-chooser-pop" role="group" aria-label={t('Columns shown')}>
        {cols.map((c, i) => <label key={c.key}><input type="checkbox" checked={shownSet.has(c.key)} disabled={i === 0} onChange={() => toggle(c.key)} data-testid={`col-${c.key}`} /> {t(c.label)}{empty.has(c.key) ? <span className="muted">{t('empty')}</span> : sparse.has(c.key) && <span className="muted">{t('mostly empty')}</span>}</label>)}
        {chosen && <button type="button" className="link small" onClick={() => setChosen(null)} data-testid="cols-reset">{t('Back to default')}</button>}
      </div>
    </details>
  )
  return { visibleCols, chooser, empty }
}
