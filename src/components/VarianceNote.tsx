import type { ReactNode } from 'react'
import { useApp } from '../lib/store'
import { t, tf } from '../lib/i18n'
import type { Variance } from '../lib/lineVariance'
import { fmtAED, fmtQty, round2 } from '../lib/util'

/** the currency stays with its amount when the line wraps */
const money = (n: number) => fmtAED(n).replaceAll(' ', '\u00a0')

/** Says where an order differs from the quotation (or supplier offer) it was made from. It informs; it never stops the save. */
export function VarianceNote({ title, list, was, now, testid }: { title: ReactNode; list: Variance[]; /** the two net totals, before VAT */ was?: number; now?: number; testid: string }) {
  const { idx } = useApp()
  if (!list.length) return null
  const say = (v: Variance) => v.kind === 'discount' ? tf('{a} to {b}', { a: money(v.from), b: money(v.to) }) : v.kind === 'price' ? tf('price {a} to {b}', { a: money(v.from), b: money(v.to) }) : v.kind === 'qty' ? tf('quantity {a} to {b}', { a: fmtQty(v.from), b: fmtQty(v.to) })
    : v.kind === 'added' ? tf('added, quantity {n}', { n: fmtQty(v.to) }) : tf('left out, quantity {n}', { n: fmtQty(v.from) })
  const diff = was != null && now != null ? round2(now - was) : 0
  return <div className="info-note variance-note" role="status" data-testid={testid}>
    <b>{title}</b>
    <ul className="plain small">{list.map(v => <li key={v.sku + v.kind} data-testid={v.sku ? `${testid}-${v.sku}-${v.kind}` : `${testid}-${v.kind}`}>{v.sku ? <bdi><b>{v.sku}</b> <span className="muted">{idx.items.get(v.sku)?.name}</span></bdi> : <b>{t('Discount on the whole document')}</b>}: {say(v)}</li>)}</ul>
    {was != null && now != null && Math.abs(diff) >= 0.005 && <span className="small" data-testid={`${testid}-total`}>{tf('Net (before VAT): {a} to {b}, {d}', { a: money(was), b: money(now), d: tf(diff > 0 ? '{n} more' : '{n} less', { n: money(Math.abs(diff)) }) })}</span>}
  </div>
}
