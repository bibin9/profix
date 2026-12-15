import { tf, t } from '../lib/i18n'
import { pctText } from './LineMargin'

/** A line's margin %: red when below zero, "No cost" when the item has no cost (never 100%). */
export function MarginShown({ m }: { m: { cost: number | null; pct: number | null } }) {
  if (m.cost == null) return <span className="muted" title={t('This item has no cost yet: no receipt and no standard cost. Its margin cannot be worked out.')}>{t('No cost')}</span>
  if (m.pct == null) return <span className="muted">-</span>
  return <span className={m.pct < 0 ? 'neg' : undefined}>{pctText(m.pct)}</span>
}

/** The order's margin, on its costed lines, beside the totals. */
export function OrderMarginShown({ m, testid }: { m: { pct: number | null; uncosted: number; costed: number }; testid?: string }) {
  return <span data-testid={testid} className={m.pct != null && m.pct < 0 ? 'neg' : undefined} title={t('After every discount, against current average cost. Seen by Owner, Finance and Branch Manager only.')}>
    {m.pct == null ? t('Margin: no cost on any line') : <>{tf('Margin {pct}', { pct: pctText(m.pct) })}{m.uncosted > 0 && <span className="muted small"> {tf('({n} without cost left out)', { n: String(m.uncosted) })}</span>}</>}
  </span>
}
