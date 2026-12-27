import { Clock, Tag, Users } from 'lucide-react'
import { useApp } from '../lib/store'
import { customerPriceList, customerPriceOn } from '../lib/engine'
import { t, tf } from '../lib/i18n'
import { cx, fmtDate } from '../lib/util'
import type { LastPrice } from '../lib/lastPrices'
import './CustomerPrices.css'

/**
 * BR-103 item 4: a small tag under a sales line's price when the customer has their own price for the item on the
 * document's date, so the seller knows where the price came from: "Customer price until 31 Mar 2027". When the line's
 * price has been changed from it, the tag also says what the customer price is; discount limits and approvals then
 * apply to the change as for any price.
 */
export function CustomerPriceTag({ customerId, date, sku, uom, amount, money }: { customerId?: string; date?: string; sku: string; uom?: string; amount?: number; money: (aed: number) => string }) {
  const { idx } = useApp()
  const cp = customerPriceOn(idx.data, customerId, sku, date, uom)
  if (!cp) {
    // 22 Dec: the price comes from the customer's group: say which, so the seller knows
    const pl = customerPriceList(idx.data, customerId), p = pl?.group ? pl.list.prices[sku] : undefined
    if (!pl?.group || p == null || amount == null || Math.abs(amount - p) > 0.00005) return null
    return <small className="cp-tag" data-testid={`cg-tag-${sku}`} title={pl.list.name}><Users size={11} aria-hidden /> {tf('Group price: {group}', { group: pl.group.name })}</small>
  }
  const it = idx.items.get(sku)
  const f = uom && uom !== it?.uom ? it?.uoms?.find(u => u.uom === uom)?.factor ?? 1 : 1
  const changed = amount != null && Math.abs(amount - cp.perBase) > 0.00005
  const until = cp.group ? (cp.rec.validTo ? tf('Group price until {date}: {group}', { date: fmtDate(cp.rec.validTo), group: cp.group.name }) : tf('Group price: {group}', { group: cp.group.name }))
    : cp.rec.validTo ? tf('Customer price until {date}', { date: fmtDate(cp.rec.validTo) }) : t('Customer price, no end date')
  return <small className={cx('cp-tag', changed && 'cp-tag-changed')} data-testid={`cp-tag-${sku}`} data-changed={changed ? 'true' : undefined}
    title={cp.rec.note ? `${until}. ${cp.rec.note}` : until}>
    {cp.group ? <Users size={11} aria-hidden /> : <Tag size={11} aria-hidden />} {until}{changed && <> · {tf('set at {price}', { price: money(cp.perBase * f) })}</>}
  </small>
}

/** 27 Dec (client): the line is at the last price sold to this customer, or paid to this supplier: when, and on which document. */
export function LastPriceTag({ last, sku }: { last: LastPrice; sku: string }) {
  return <small className="cp-tag" data-testid={`lp-tag-${sku}`} title={last.doc}><Clock size={11} aria-hidden /> {tf('Last price, {date}', { date: fmtDate(last.date) })}</small>
}
