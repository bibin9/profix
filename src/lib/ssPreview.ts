/* The (i) preview in the Add item list (21 Dec). The list (components/SelectSearch) is drawn outside the app, so it cannot read
 * the signed-in user, items or permissions; it only marks the box under the row. The app's own SelectSearchPreviewHost (drawn
 * inside the app) fills that box with the item's preview. */
export interface RowPreviewSlot { el: HTMLElement; sku: string; insight?: string }
let slot: RowPreviewSlot | null = null
const subs = new Set<() => void>()
export const getRowPreview = () => slot
export function setRowPreview(next: RowPreviewSlot | null) {
  if (slot === next || (slot && next && slot.el === next.el && slot.sku === next.sku && slot.insight === next.insight)) return
  slot = next
  subs.forEach(f => f())
}
export function subscribeRowPreview(f: () => void) { subs.add(f); return () => { subs.delete(f) } }
