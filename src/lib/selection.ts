/*
 * Multi-select and bulk actions (BRD v1.2: BR-62, BR-65, BR-66). The rules every list and line grid share, kept free
 * of React so they can be tested on their own.
 *
 * Selection scope (decision D13, proposed default):
 * - A selection is a set of explicit record ids. It is never "everything that matches" by itself.
 * - The header checkbox ticks or clears the rows on the page shown. Selecting every matching row on all pages is a
 *   separate, deliberate step that names the count ("Select all 230 matching").
 * - A ticked row stays ticked when the page, the search or the tab changes. A bulk action acts only on the ticked rows
 *   that the current filters still show; ticked rows the filters hide are counted on the bar and left alone.
 * - A row that no longer exists (deleted elsewhere, reloaded) drops out of the selection.
 */

export type PageState = 'none' | 'some' | 'all'

/** How much of the page shown is ticked: drives the header checkbox (and its indeterminate state). */
export function pageState(selected: ReadonlySet<string>, shown: readonly string[]): PageState {
  if (!shown.length) return 'none'
  let n = 0
  for (const id of shown) if (selected.has(id)) n++
  return n === 0 ? 'none' : n === shown.length ? 'all' : 'some'
}

/** Tick (on) or clear the given rows, leaving every other ticked row as it was. */
export function setMany(selected: ReadonlySet<string>, ids: readonly string[], on: boolean): Set<string> {
  const next = new Set(selected)
  for (const id of ids) { if (on) next.add(id); else next.delete(id) }
  return next
}

/** One row ticked or cleared. */
export function toggle(selected: ReadonlySet<string>, id: string): Set<string> {
  return setMany(selected, [id], !selected.has(id))
}

/** The header checkbox: a page that is not wholly ticked becomes ticked; a wholly ticked page is cleared. */
export function togglePage(selected: ReadonlySet<string>, shown: readonly string[]): Set<string> {
  return setMany(selected, shown, pageState(selected, shown) !== 'all')
}

/** Ids that no longer exist drop out; the same set comes back when nothing changed (no needless re-render). */
export function prune(selected: ReadonlySet<string>, exists: (id: string) => boolean): ReadonlySet<string> {
  let gone = false
  for (const id of selected) if (!exists(id)) { gone = true; break }
  if (!gone) return selected
  return new Set([...selected].filter(exists))
}

/** What a bulk action would act on: the ticked rows the filters show, in the order shown, and how many ticked rows are hidden. */
export function actingOn<T extends { _id: string }>(selected: ReadonlySet<string>, matching: readonly T[]): { rows: T[]; hidden: number } {
  const rows = matching.filter(r => selected.has(r._id))
  return { rows, hidden: selected.size - rows.length }
}

/** BR-65: remove the ticked lines of a draft, keeping the others in their order. The removed lines remember where they
 *  stood, so Undo puts each back in its place. */
export function removeLines<L>(lines: readonly L[], isTicked: (l: L) => boolean): { kept: L[]; removed: { at: number; line: L }[] } {
  const kept: L[] = [], removed: { at: number; line: L }[] = []
  lines.forEach((l, at) => { if (isTicked(l)) removed.push({ at, line: l }); else kept.push(l) })
  return { kept, removed }
}

/** Undo: the removed lines go back where they were. A line whose key is on the document again (added back meanwhile) is
 *  not doubled: the one on the document stays. */
export function restoreLines<L>(now: readonly L[], removed: readonly { at: number; line: L }[], keyOf: (l: L) => string): L[] {
  const out = [...now]
  const have = new Set(now.map(keyOf))
  for (const r of [...removed].sort((a, b) => a.at - b.at)) {
    if (have.has(keyOf(r.line))) continue
    out.splice(Math.min(r.at, out.length), 0, r.line)
    have.add(keyOf(r.line))
  }
  return out
}

/** The per-record outcome of a bulk action on the server (BR-66: no silent partial effects). */
export interface BulkOutcome { id: string; ok: boolean; name?: string; error?: string }
/** One line for the toast after a bulk action: how many worked and how many did not. */
export function outcomeLine(rs: readonly BulkOutcome[], did: string): string {
  const ok = rs.filter(r => r.ok).length, bad = rs.length - ok
  if (!bad) return `${ok} ${ok === 1 ? 'record' : 'records'} ${did}.`
  if (!ok) return `Nothing was ${did}: ${bad} ${bad === 1 ? 'record was' : 'records were'} refused.`
  return `${ok} ${ok === 1 ? 'record' : 'records'} ${did}; ${bad} refused.`
}
