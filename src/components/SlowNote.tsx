// Report step 7 (21 Dec): a loading box never waits in silence. After a while it says, in plain words, that it is
// still loading and offers to reload, so a slow connection does not read as a broken screen.
import { useEffect, useState } from 'react'
import { t } from '../lib/i18n'

/** How long a loading box stays quiet before it explains itself. A test can shorten it with window.__profixSlowAfterMs. */
export function slowAfterMs(): number {
  const w = typeof window !== 'undefined' ? (window as unknown as { __profixSlowAfterMs?: number }).__profixSlowAfterMs : undefined
  return typeof w === 'number' && w >= 0 ? w : 10000
}

/** True once `ms` have passed since the caller first showed. */
export function useSlow(ms = slowAfterMs()): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const id = setTimeout(() => setSlow(true), ms); return () => clearTimeout(id) }, [ms])
  return slow
}

/** The note itself: a line and a Reload button, shown only once the wait is long. */
export function SlowNote({ what, testid = 'slow-note' }: { what: string; testid?: string }) {
  const slow = useSlow()
  if (!slow) return null
  return <span className="slow-note" role="status" data-testid={testid}>
    <span>{t(what)} {t('This is taking longer than usual. It keeps trying; you can also reload.')}</span>
    <button type="button" className="btn btn-sm" onClick={() => window.location.reload()} data-testid={`${testid}-reload`}>{t('Reload')}</button>
  </span>
}

/** A chart's loading box, as UAT's (it says Loading… in words, UAT 24 Dec), that explains itself after a long wait. */
export function ChartLoading({ what = 'Loading the chart.', testid = 'chart-slow' }: { what?: string; testid?: string }) {
  return <div className="chart-loading" role="status" aria-busy="true"><span className="chart-loading-text">{t('Loading…')}</span><SlowNote what={what} testid={testid} /></div>
}
