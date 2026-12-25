/* A customer, a supplier and an item each have one page (client, 25 Dec: "keep only one"). Links written as a "profile" (names
 * in lists and reports, addresses people saved, Recent) open that same page, so it is one record everywhere: one entry in
 * Recent, one address for a new window. */
import type { DrawerSpec } from './store'

export function onePage(d: DrawerSpec): DrawerSpec {
  if (d.kind !== 'profile') return d
  const keep = (d as { keep?: boolean }).keep
  const spec: DrawerSpec = d.of.type === 'items' ? { kind: 'item', sku: d.of.id } : { kind: 'party', type: d.of.type, id: d.of.id }
  return keep ? { ...spec, keep } as DrawerSpec : spec
}
