import { useApp } from '../lib/store'
import { compoundHint } from '../lib/units'

/** 27 Dec: under a quantity counted in the stock unit, what it is in boxes and cartons ("2 CTN 1 BOX"), as the order says it.
 *  Nothing for an item without packs, or for less than one of them. */
export function Packs({ sku, qty }: { sku: string; qty: number }) {
  const { idx } = useApp()
  const said = compoundHint(idx.items.get(sku), qty)
  return said ? <div className="muted small packs-said" data-testid={`packs-${sku}`}>{said}</div> : null
}
