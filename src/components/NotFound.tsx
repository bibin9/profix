/* "Page not found" with a clear way back (review 11 Dec, batch 6 item 2): a wrong or old link lit up Reports and said
 * only "Pick a page from the menu". Now the menu lights up nothing (MarkNotFound), the breadcrumb reads
 * Home › Page not found, and the screen offers Home, the screen the user came from and a search. */
import { ArrowLeft, Home } from 'lucide-react'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { MarkNotFound } from '../lib/notFound'
import { goBack, previousScreen } from '../lib/backTrail'
import { EmptyState } from './ui'
import { GlobalSearch } from '../Shell'

export function NotFoundPage() {
  const { navigate } = useApp()
  const prev = previousScreen()
  return (
    <div className="not-found" data-testid="not-found">
      <MarkNotFound />
      <EmptyState art="search" title="Page not found">
        <span>{t('This link does not open a screen. It may be old or mistyped.')}</span>
        <span className="not-found-acts">
          <button type="button" className="btn btn-primary" onClick={() => navigate({ module: 'reports' })} data-testid="not-found-home"><Home size={15} aria-hidden /> {t('Go to Home')}</button>
          {prev && <button type="button" className="btn" onClick={() => { if (!goBack()) navigate({ module: 'reports' }) }} data-testid="not-found-back"><ArrowLeft size={15} aria-hidden /> {t('Back to the last page')}</button>}
        </span>
        <span className="not-found-search"><span className="muted small">{t('Or search for the screen or record you wanted')}</span><GlobalSearch /></span>
      </EmptyState>
    </div>
  )
}
