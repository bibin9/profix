/* The one record preview card and the one details panel open at a time, shared by the (i) icons and the host. */
import type { RecKind } from './records'

type Anchor = HTMLElement
export interface Card { anchor: Anchor; kind: RecKind; id: string; pinned: boolean; /** opened from the keyboard: focus goes into the card */ focus?: boolean }
export interface Panel { kind: RecKind; id: string; back: HTMLElement | null }
let card: Card | null = null
let panel: Panel | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
export const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const getCard = () => card
export const getPanel = () => panel
export function showPreview(anchor: Anchor, kind: RecKind, id: string, pinned: boolean, focus = false) { card = { anchor, kind, id, pinned, focus }; emit() }
export function hidePreview(onlyIfUnpinned = false) { if (!card || (onlyIfUnpinned && card.pinned)) return; card = null; emit() }
export function openDetails(kind: RecKind, id: string, back: HTMLElement | null) { card = null; panel = { kind, id, back }; emit() }
/** Close the panel; the cursor goes back to where it was opened from. */
export function closeDetails(refocus = true) {
  const back = panel?.back; panel = null; emit()
  if (refocus && back?.isConnected) back.focus({ preventScroll: true })
}
export function resetPreviews() { card = null; panel = null }
