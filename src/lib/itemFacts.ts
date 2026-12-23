import type { Item } from './types'

/** What a document line says about its item under the name (client list 23 Dec, QT-05 and CR-07). The code on the line is
 *  the SKU / Part Number; the maker's own part number shows when it is another one. */
export function itemFactsOf(it: Pick<Item, 'sku' | 'name' | 'brand' | 'partNumber' | 'description'> | undefined): { brand: string; part: string; description: string } {
  const brand = it?.brand?.trim() ?? '', part = it?.partNumber?.trim() ?? '', description = it?.description?.trim() ?? ''
  return { brand, part: part && part.toLowerCase() !== it!.sku.toLowerCase() ? part : '', description: description && description.toLowerCase() !== it!.name.trim().toLowerCase() ? description : '' }
}
