import { t } from '../lib/i18n'
import { useApp } from '../lib/store'
import { itemFactsOf } from '../lib/itemFacts'

/** Brand and description of an item (and its maker's part number when it is another one), under its code and name wherever an
 *  item is shown. Client, 25 Dec: SKU, name, brand and description always show, so a blank one says so with a dash.
 *  `desc` is the description on the document's own line; without one the item master's is shown. `line` leaves the
 *  description out, where the line has its own box for it. */
export function ItemFacts({ sku, desc, line = false }: { sku: string; desc?: string | null; line?: boolean }) {
  const { idx } = useApp()
  const it = idx.items.get(sku)
  const { brand, part, description } = itemFactsOf(it, desc)
  if (!it && !description) return null
  return <span className="item-facts small muted" data-testid={`item-facts-${sku}`}>
    <span>{t('Brand')}: <b>{brand || '—'}</b></span>{part && <span>{t('Part no.')}: <b>{part}</b></span>}{!line && <span className="item-facts-desc" title={description || undefined}>{description || `${t('Description')}: —`}</span>}
  </span>
}
