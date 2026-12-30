import { toPlain } from './richText'
import type { CatNode, Item } from './types'

/*
 * The words an item is found by in the Add item list on document lines and in every other item dropdown (client question,
 * 18 Dec: "deli blue pen .7"). The list shows the code and name; it also finds an item by its brand, category (each level
 * of its path), colour, size, finish, type, attribute names and values, part number, old code and description, the same
 * things Find items (F2) searches. These words are searched but never shown.
 */
type Findable = Pick<Item, 'sku' | 'name'> & Partial<Pick<Item, 'brand' | 'category' | 'group' | 'catId' | 'color' | 'size' | 'finish' | 'itemType'
  | 'partNumber' | 'oldCode' | 'description' | 'spec' | 'attrs' | 'division' | 'department'>>

const DESC_MAX = 300
export function itemFindText(it: Findable, nodes?: readonly CatNode[]): string {
  const path = it.catId && nodes?.length ? nodes.find(n => n.id === it.catId)?.path : undefined
  const pairs = (o?: Record<string, string>) => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => [k, String(v ?? '')]) : [])
  return [it.brand, path, it.category, it.group, it.color, it.size, it.finish, it.itemType, it.division, it.department, it.partNumber, it.oldCode,
    ...pairs(it.spec), ...(!it.spec ? pairs(it.attrs) : []), it.description && toPlain(it.description).slice(0, DESC_MAX)]
    .filter((x): x is string => typeof x === 'string' && !!x.trim()).join(' ')
}
