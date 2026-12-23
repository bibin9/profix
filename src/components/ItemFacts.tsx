import { t } from '../lib/i18n'
import { useApp } from '../lib/store'
import { itemFactsOf } from '../lib/itemFacts'

/** Brand, part number and description of an item, under its code and name on every sales and purchase line. */
export function ItemFacts({ sku }: { sku: string }) {
  const { idx } = useApp()
  const { brand, part, description } = itemFactsOf(idx.items.get(sku))
  if (!brand && !part && !description) return null
  return <span className="item-facts small muted" data-testid={`item-facts-${sku}`}>
    {brand && <span>{t('Brand')}: <b>{brand}</b></span>}{part && <span>{t('Part no.')}: <b>{part}</b></span>}{description && <span className="item-facts-desc" title={description}>{description}</span>}
  </span>
}
