import type { Data } from './types'

/** Client list 23 Dec (DN-04): may this user send goods out of a branch's store before it holds them? The server works it out
 *  from the company's setup and the user's role, and checks it again as the delivery is posted. */
export const mayDeliverShort = (d: Pick<Data, 'company'>, branchId: string | undefined) => !!branchId && !!d.company.noStockAt?.includes(branchId)

/** Items kept by batch or serial number are never sent before they are received: their numbers are not known yet. */
export const numbered = (it: { batchTracked?: boolean; serialTracked?: boolean } | undefined) => !!it && (!!it.batchTracked || !!it.serialTracked)

export interface ShortLine { sku: string; need: number; avail: number; /** the delivery is refused for it */ stops: boolean }
/** The items asked for beyond what may go out, each once with everything asked for it. */
export function shortForDelivery(lines: { sku: string; qty: number; avail: number }[], allowed: boolean, isNumbered: (sku: string) => boolean): ShortLine[] {
  const by = new Map<string, ShortLine>()
  for (const l of lines) {
    if (!l.sku || !(l.qty > 0)) continue
    const x = by.get(l.sku)
    if (x) x.need += l.qty
    else by.set(l.sku, { sku: l.sku, need: l.qty, avail: Math.max(0, l.avail), stops: !allowed || isNumbered(l.sku) })
  }
  return [...by.values()].filter(x => x.need > x.avail + 1e-9)
}
