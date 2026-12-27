import type { Tx } from './db.js'
import { badRequest } from './access.js'
import { D } from './money.js'

/* Pack prices (client, 27 Dec): the smaller the unit, the more each piece costs. Per piece, a carton never costs more than a
   box, nor a box more than a single piece; the same is fine. A whole pack always costs more than one of a smaller unit.
   The screens say the same while the price is typed (src/lib/units.ts, packPriceProblem). */
export interface PackPrice { uom: string; factor: string | number; /** blank: its stock-unit price times what it holds */ price?: string | number | null }

/** What is wrong with an item's unit prices, or null. A price of 0 is not set yet, so nothing is compared with it. */
export function packPriceProblem(units: PackPrice[], currency = 'AED'): string | null {
  const sorted = [...units].sort((a, b) => D(a.factor).cmp(b.factor))
  const base = sorted[0]?.price ?? 0
  const all = sorted.map(u => ({ uom: u.uom, factor: D(u.factor), blank: u.price == null, price: u.price == null ? D(base).mul(u.factor) : D(u.price) })).filter(u => u.price.gt(0))
  for (let i = 1; i < all.length; i++) {
    const big = all[i]!, small = all[i - 1]!, holds = big.factor.div(small.factor)
    const top = small.price.mul(holds)
    // half a fils on the smaller price: 55 for a box of 12 is the same price as 4.58 a piece
    if (big.price.gt(small.price.plus('0.005').mul(holds)))
      return `${big.uom} price ${currency} ${big.price.toFixed(2)}${big.blank ? ` (left blank, so ${big.factor.toFixed()} times the piece price)` : ''} is dearer per piece than ${small.uom}. ${holds.toDecimalPlaces(4).toFixed()} ${small.uom} cost ${currency} ${top.toFixed(2)}, so one ${big.uom} can cost ${currency} ${top.toFixed(2)} at most.`
    if (big.price.lte(small.price))
      return `${big.uom} price ${currency} ${big.price.toFixed(2)} must be more than the ${small.uom} price of ${currency} ${small.price.toFixed(2)}, as one ${big.uom} holds ${holds.toDecimalPlaces(4).toFixed()} ${small.uom}.`
  }
  return null
}

/** The item as it now stands in this save: refused when its unit prices break the rule. */
export async function checkPackPrices(tx: Tx, companyId: string, sku: string) {
  const i = (await tx.query<{ uom: string; price: string }>('SELECT uom, sale_price::text AS price FROM item WHERE company_id=$1 AND sku=$2', [companyId, sku])).rows[0]
  const us = (await tx.query<PackPrice>('SELECT uom, factor::text AS factor, price::text AS price FROM item_unit WHERE company_id=$1 AND sku=$2', [companyId, sku])).rows
  if (!i || !us.length) return
  const bad = packPriceProblem([{ uom: i.uom, factor: 1, price: i.price }, ...us])
  if (bad) throw badRequest(`${sku}: ${bad}`)
}
