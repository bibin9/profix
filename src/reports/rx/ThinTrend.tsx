/* A trend with fewer than three periods of figures has no shape to draw: a line across eleven empty months reads as
   "nothing happened" and a single bar reads as a broken chart. Show the figures and say why instead
   (UX review 11 Dec, problem 3). Shared by Home and the MIS screens. */
import { t } from '../../lib/i18n'

export const MIN_TREND_PERIODS = 3

/** The rows that carry a figure for any of the keys (null, missing and zero do not count). */
export function periodsWithData<R extends object>(rows: R[], keys: string[]): R[] {
  return rows.filter(r => keys.some(k => { const v = (r as Record<string, unknown>)[k]; return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) > 0.004 }))
}

/** True when a trend over these rows has too few periods with figures to be worth drawing. */
export const tooThinForTrend = (rows: object[], keys: string[]) => {
  const n = periodsWithData(rows, keys).length
  return n > 0 && n < MIN_TREND_PERIODS
}

export function ThinTrend({ rows, series, unit = 'month', of, testid }: {
  rows: ({ name: string } & object)[]; series: { key: string; label: string; fmt: (v: number) => string }[]; unit?: 'month' | 'period'; of: number; testid?: string
}) {
  const shown = periodsWithData(rows, series.map(s => s.key))
  const n = shown.length
  const what = unit === 'month' ? (n === 1 ? t('Only one month') : `${t('Only')} ${n} ${t('months')}`) : (n === 1 ? t('Only one period') : `${t('Only')} ${n} ${t('periods')}`)
  return (
    <div className="thin-trend" data-testid={testid}>
      <div className="thin-trend-figs">
        {shown.map(r => (
          <div key={r.name} className="thin-trend-col">
            <span className="thin-trend-when">{r.name}</span>
            {series.map(s => { const v = (r as Record<string, unknown>)[s.key]; return typeof v === 'number' ? <span key={s.key} className="thin-trend-fig"><span className="l">{t(s.label)}</span><b className="num">{s.fmt(v)}</b></span> : null })}
          </div>))}
      </div>
      <p className="thin-trend-note">{what} {t('of the last')} {of} {t('has figures, so there is no trend to draw yet. The chart appears once three periods have figures; the table view lists every period.')}</p>
    </div>
  )
}
