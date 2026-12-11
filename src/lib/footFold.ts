/** Phones (UAT 12 Dec, phone pass): whether a panel's footer folds to its main button and More. It goes by what the
 *  footer holds, never by its measured width, so the footer cannot flip between folded and open as it lays out:
 *  three or more buttons fold, and so does any button beside the "Can't delete" note. A footer whose steps are already
 *  capped (FootActions) keeps its own layout. */
export function footFold(f: { buttons: number; note: boolean; capped: boolean }): boolean {
  if (f.capped || f.buttons < 1) return false
  return f.buttons >= 3 || f.note
}

/** The button a folded footer keeps in view: the first main (primary) one, else the first button. -1 when there is none. */
export function footKeep(primary: boolean[]): number {
  const i = primary.indexOf(true)
  return i >= 0 ? i : primary.length ? 0 : -1
}
