import { t } from '../lib/i18n'
import { useApp } from '../lib/store'
import type { Item } from '../lib/types'

/** What a document line says about its item under the name (client list 23 Dec, QT-05 and CR-07). The code on the line is
 *  the SKU / Part Number; the maker's own part number shows when it is another one. */
export function itemFactsOf(it: Pick<Item, 'sku' | 'name' | 'brand' | 'partNumber' | 'description'> | undefined): { brand: string; part: string; description: string } {
  const brand = it?.brand?.trim() ?? '', part = it?.partNumber?.trim() ?? '', description = it?.description?.trim() ?? ''
  return { brand, part: part && part.toLowerCase() !== it!.sku.toLowerCase() ? part : '', description: description && description.toLowerCase() !== it!.name.trim().toLowerCase() ? description : '' }
}
/** Brand, part number and description of an item, under its code and name on every sales and purchase line. */
export function ItemFacts({ sku }: { sku: string }) {
  const { idx } = useApp()
  const { brand, part, description } = itemFactsOf(idx.items.get(sku))
  if (!brand && !part && !description) return null
  return <span className="item-facts small muted" data-testid={`item-facts-${sku}`}>
    {brand && <span>{t('Brand')}: <b>{brand}</b></span>}{part && <span>{t('Part no.')}: <b>{part}</b></span>}{description && <span className="item-facts-desc" title={description}>{description}</span>}
  </span>
}
