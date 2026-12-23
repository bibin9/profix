import { t, tf } from '../lib/i18n'
import { fmtQty } from '../lib/util'
import type { ShortLine } from '../lib/noStock'

/** Client list 23 Dec (DN-03): what the store does not hold, said while the delivery is entered and before it is saved. It says too
 *  whether the delivery may still go: with the right to deliver without stock it goes out and stock runs below zero. */
export function ShortStockNote({ short, wh }: { short: ShortLine[]; wh: string }) {
  if (!short.length) return null
  const stops = short.filter(x => x.stops), what = (xs: ShortLine[]) => xs.map(x => tf('{sku} ({avail} in stock, {need} going out)', { sku: x.sku, avail: fmtQty(x.avail), need: fmtQty(x.need) })).join(', ')
  return stops.length
    ? <div className="banner warn" role="status" data-testid="dn-short" data-stops="yes"><b>{t('Not enough stock')}</b> {tf('in {wh} for {items}. Lower the quantity, choose another store, or receive the goods first. Nothing is saved until then.', { wh, items: what(stops) })}</div>
    : <div className="banner warn" role="status" data-testid="dn-short" data-stops="no"><b>{t('Delivery without stock')}</b> {tf('{items}: {wh} does not hold enough. You may still deliver: its stock goes below zero until the goods are received.', { wh, items: what(short) })}</div>
}
