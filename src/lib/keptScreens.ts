/** Back returns to the exact screen the user came from (26 Dec request: "when we click back it should navigate to exact
 *  previous screen from where we came"). The screens before the current one stay open behind it, as they were left: the tab,
 *  the search and filters, the page of the list, how far it was scrolled, and the records that were open on it. Moving on by
 *  a menu or a link always opens the screen new, as before; only Back returns to a kept one.
 *  They are kept in this browser tab, the newest few; after a reload Back opens the screen new, with its saved filters. */
import { recordOf } from './panelLink'

/** How many screens stay open, the current one included. An older one is opened new when Back reaches it. */
export const KEPT_SCREENS = 10
export interface KeptScreen<P = unknown, R = unknown> {
  key: number
  /** Its address, and its place in Back's list (lib/backTrail). */
  hash: string; place: number
  /** The panels open on it, and the report filters in use, when the user moved on. */
  panels?: P[]; reports?: Record<string, R>
}
const norm = (h: string) => '#/' + h.replace(/^#\/?/, '')
let keys = 0
/** A screen opened new. */
export function openNext<P, R>(hash: string, place: number): KeptScreen<P, R> { return { key: ++keys, hash: norm(hash), place } }
const pageOf = (h: string) => h.split('/').slice(0, 3).join('/')
/** The current screen notes what is open on it before another one takes its place. A tab on it may have changed its address
 *  (#/finance/financial-statements/pnl) since it opened: it goes by the one in Back's list. */
export function leaving<P, R>(screens: KeptScreen<P, R>[], panels: P[], reports: Record<string, R>, at: (place: number) => string | undefined): KeptScreen<P, R>[] {
  return screens.map((s, i) => {
    if (i !== screens.length - 1) return s
    const now = at(s.place)
    return { ...s, hash: now && pageOf(now) === pageOf(s.hash) ? now : s.hash, panels, reports }
  })
}

/** The address changed: the kept screens once Back's list holds it. The screen at that place in the list is the one the user
 *  came from (back is set); anything else is a screen opened new. Screens no longer in the list are let go. */
export function arrive<P, R>(screens: KeptScreen<P, R>[], hash: string, place: number, at: (place: number) => string | undefined): { screens: KeptScreen<P, R>[]; back?: KeptScreen<P, R> } {
  const h = norm(hash), cur = screens.at(-1)
  if (cur && cur.place === place && cur.hash === h) return { screens }
  const before = screens.filter(s => s.place < place && at(s.place) === s.hash)
  const known = screens.find(s => s.place === place && s.hash === h)
  return { screens: [...before, known ?? openNext<P, R>(h, place)].slice(-KEPT_SCREENS), ...(known ? { back: known } : {}) }
}

/** The panels Back opens again: saved records only. A form is not (it may have been saved since), nor what stood on it. */
export function panelsToReopen<P extends { kind: string }>(panels: P[] | undefined): P[] {
  const all = panels ?? [], form = all.findIndex(p => !recordOf(p as P & Record<string, unknown>))
  return form < 0 ? all : all.slice(0, form)
}
