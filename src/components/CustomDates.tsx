import { t } from '../lib/i18n'
import { cx } from '../lib/util'

/** The From and To of a period picked as Custom dates, beside its Period list. An emptied box keeps the date it had. */
export function CustomDates({ from, to, onChange, testid, className }: { from: string; to: string; onChange: (from: string, to: string) => void; testid: string; className?: string }) {
  return <span className={cx('custom-dates', className)}>
    <input type="date" value={from} max={to || undefined} onChange={e => e.target.value && onChange(e.target.value, to < e.target.value ? e.target.value : to)} aria-label={t('From')} data-testid={`${testid}-from`} />
    <span aria-hidden>–</span>
    <input type="date" value={to} min={from || undefined} onChange={e => e.target.value && onChange(from > e.target.value ? e.target.value : from, e.target.value)} aria-label={t('To')} data-testid={`${testid}-to`} />
  </span>
}
