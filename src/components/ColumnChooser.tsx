import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Columns3 } from 'lucide-react'
import type { Col, Row } from './DataTable'
import { emptyColumns, moveColumn, orderShown, shownColumns, showColumn, sparseColumns } from '../lib/columns'
import { t, tf } from '../lib/i18n'
import { saveUserSetting, settingKey, useUserSettings } from '../lib/userSettings'

/** A Columns chooser for a list (UX review 11 Dec, problem 13). Empty columns start hidden; the user's choice is kept per list.
 *  20 Dec: the columns can be put in another order (Move up, Move down; the first column stays first), and on the server
 *  the choice is kept with the person's login, so it follows them to any computer or phone. The browser keeps its copy too. */
export function useListColumns(id: string, cols: Col[], rows: Row[]) {
  const store = `profix.listcols.${id}`
  const skey = settingKey('listcols', id)
  const mine = useUserSettings()
  const [local, setLocal] = useState<string[] | null>(() => { try { const v = localStorage.getItem(store); return v ? JSON.parse(v) as string[] : null } catch { return null } })
  // the person's own choice on the server wins over this browser's; with none there, the browser's (as before)
  const server = mine ? (mine[skey] as string[] | null | undefined) : undefined
  const chosen = Array.isArray(server) ? server : local
  const setChosen = (v: string[] | null) => {
    setLocal(v)
    try { if (v) localStorage.setItem(store, JSON.stringify(v)); else localStorage.removeItem(store) } catch { /* private mode */ }
    saveUserSetting(skey, v)
  }
  const empty = useMemo(() => emptyColumns(cols, rows), [cols, rows])
  // mostly blank columns marked sparse start hidden too (review 11 Dec, batch 6)
  const sparse = useMemo(() => sparseColumns(cols, rows), [cols, rows])
  const shown = orderShown(shownColumns(cols, new Set([...empty, ...sparse]), chosen), chosen)
  const shownSet = new Set(shown)
  const byKey = new Map(cols.map(c => [c.key, c]))
  const visibleCols = shown.map(k => byKey.get(k)).filter((c): c is Col => !!c)
  const hiddenCount = cols.length - visibleCols.length
  const toggle = (k: string) => setChosen(shownSet.has(k) ? shown.filter(x => x !== k) : showColumn(cols.map(c => c.key), shown, k))
  const move = (k: string, by: -1 | 1) => setChosen(moveColumn(shown, k, by))
  // in the list's own order, as before; once the person has moved columns, the shown ones in their order, then the rest
  const natural = cols.filter(c => shownSet.has(c.key)).map(c => c.key).join() === shown.join()
  const listed = natural ? cols : [...visibleCols, ...cols.filter(c => !shownSet.has(c.key))]
  const chooser = cols.length < 7 ? null : (
    <details className="col-chooser" data-testid="list-columns">
      <summary className="btn btn-ghost btn-sm" aria-label={t('Choose columns')}><Columns3 size={15} aria-hidden /> {t('Columns')}{hiddenCount > 0 && <span className="muted small"> · {hiddenCount} {t('hidden')}</span>}</summary>
      <div className="col-chooser-pop" role="group" aria-label={t('Columns shown')}>
        {listed.map(c => {
          const first = c.key === cols[0]?.key, on = shownSet.has(c.key), at = shown.indexOf(c.key)
          return <div key={c.key} className="col-row" data-testid={`col-row-${c.key}`}>
            <label><input type="checkbox" checked={on} disabled={first} onChange={() => toggle(c.key)} data-testid={`col-${c.key}`} /> {t(c.label)}{empty.has(c.key) ? <span className="muted">{t('empty')}</span> : sparse.has(c.key) && <span className="muted">{t('mostly empty')}</span>}</label>
            {on && !first && <span className="col-move">
              <button type="button" className="btn btn-ghost btn-sm" disabled={at <= 1} onClick={() => move(c.key, -1)} aria-label={tf('Move {col} up', { col: t(c.label) })} title={t('Move up')} data-testid={`col-up-${c.key}`}><ArrowUp size={14} aria-hidden /></button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={at >= shown.length - 1} onClick={() => move(c.key, 1)} aria-label={tf('Move {col} down', { col: t(c.label) })} title={t('Move down')} data-testid={`col-down-${c.key}`}><ArrowDown size={14} aria-hidden /></button>
            </span>}
          </div>
        })}
        {chosen && <button type="button" className="link small" onClick={() => setChosen(null)} data-testid="cols-reset">{t('Back to default')}</button>}
      </div>
    </details>
  )
  return { visibleCols, chooser, empty }
}
