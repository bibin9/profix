/* "Page not found" with a clear way back (review 11 Dec, batch 6 item 2): a wrong or old link lit up Reports and said
 * only "Pick a page from the menu". Now the menu lights up nothing (MarkNotFound), the breadcrumb reads
 * Home › Page not found, and the screen offers Home, the screen the user came from and a search.
 * Round 8: it also lists the screens the address most likely meant (#/item → Items), with a box to find any other
 * screen by name, and Back is always there (the browser's back, or Home when the tab has nothing before).
 * Round 9: Home is a teal navigation button, not the violet main action (r9-look.css). */
import { useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, Home } from 'lucide-react'
import { useApp, MODULES } from '../lib/store'
import { t, getLang } from '../lib/i18n'
import { MarkNotFound, suggestScreens, type ScreenRef } from '../lib/notFound'
import { goBack, previousScreen } from '../lib/backTrail'
import { MASTERS } from '../lib/masters'
import type { ModuleId } from '../lib/types'
import { EmptyState } from './ui'
import { GlobalSearch } from '../Shell'

/** Every screen this user can open, in menu order, with the words it can be found by. */
function useScreens(): ScreenRef[] {
  const { shown, pagesOf } = useApp()
  const ar = getLang() === 'ar'
  return useMemo(() => {
    const out: ScreenRef[] = []
    for (const m of MODULES) {
      if (m.id !== 'reports' && !shown(m.id)) continue
      for (const p of pagesOf(m.id)) {
        // a master listed under Masters opens at its own module's address
        const mx = m.id === 'masters' ? MASTERS.find(x => x.id === p.id) : undefined
        const module = mx?.module ?? m.id, page = mx?.page ?? p.id
        const text = [p.label, p.id, m.label, module, ...(ar ? [t(p.label), t(m.label)] : [])].join(' ')
        out.push({ module, page, label: p.label, area: m.label, text })
      }
    }
    return out
  }, [shown, pagesOf, ar])
}

export function NotFoundPage() {
  const { navigate } = useApp()
  const prev = previousScreen()
  const screens = useScreens()
  const typed = typeof location === 'undefined' ? '' : safeDecode(location.hash)
  const [q, setQ] = useState('')
  const matches = useMemo(() => suggestScreens(q.trim() || typed, screens, 6), [q, typed, screens])
  // Back is always offered: the screen before, else the browser's own back, else Home
  const back = () => { if (goBack()) return; if (history.length > 1) history.back(); else navigate({ module: 'reports' }) }
  return (
    <div className="not-found" data-testid="not-found">
      <MarkNotFound />
      <EmptyState art="search" title="Page not found">
        <span>{t('This link does not open a screen. It may be old or mistyped.')}</span>
        <span className="not-found-acts">
          <button type="button" className="btn btn-nav" onClick={() => navigate({ module: 'reports' })} data-testid="not-found-home"><Home size={15} aria-hidden /> {t('Go to Home')}</button>
          <button type="button" className="btn" onClick={back} data-testid="not-found-back"><ArrowLeft size={15} aria-hidden className="rtl-flip" /> {t(prev ? 'Back to the last page' : 'Back')}</button>
        </span>
        <span className="not-found-pages" data-testid="not-found-pages">
          <label className="not-found-find"><span className="muted small">{t('Find a screen by its name')}</span>
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('e.g. items, invoices, VAT')} data-testid="not-found-filter" /></label>
          <span className="muted small not-found-pages-head">{t(q.trim() ? 'Screens that match' : matches.length ? 'Did you mean one of these?' : 'No screen is close to this address. Type a name above.')}</span>
          {matches.length > 0 && <ul className="not-found-list" aria-label={t('Screens that match')}>
            {matches.map(s => <li key={`${s.module}/${s.page}`}>
              <button type="button" className="not-found-match" onClick={() => navigate({ module: s.module as ModuleId, page: s.page })} data-testid="not-found-match" data-to={`${s.module}/${s.page}`}>
                <span className="not-found-match-name">{t(s.label)}</span><span className="muted small">{t(s.area)}</span><ChevronRight size={14} aria-hidden className="rtl-flip" /></button>
            </li>)}
          </ul>}
          {q.trim() && !matches.length && <span className="muted small" data-testid="not-found-none">{t('No screen matches')}</span>}
        </span>
        <span className="not-found-search"><span className="muted small">{t('Or search for the screen or record you wanted')}</span><GlobalSearch /></span>
      </EmptyState>
    </div>
  )
}
function safeDecode(s: string): string { try { return decodeURIComponent(s) } catch { return s } }
