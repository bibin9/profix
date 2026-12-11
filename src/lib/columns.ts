/** Columns with nothing in them: every row blank (and, for money, every row 0). Shown on request, hidden by default
 *  A money column with a total (a measure such as Paid) is never empty for being 0.
 *  (UX review 11 Dec, problem 13: Items had an HS code, Origin and Bottom price column with no value in any row). */
export interface ColLike { key: string; type?: string; locked?: boolean; total?: boolean; render?: unknown; value?: (r: Record<string, unknown> & { _id: string }) => unknown }
export function emptyColumns(cols: ColLike[], rows: (Record<string, unknown> & { _id: string })[]): Set<string> {
  const out = new Set<string>()
  if (!rows.length) return out
  for (const c of cols) {
    // a drawn column (status chips, flags) may hold nothing in the row itself, so it is never judged empty
    if (c.locked || (c.render && !c.value)) continue
    const blank = rows.every(r => {
      const v = c.value ? c.value(r) : r[c.key]
      return v == null || v === '' || (c.type === 'aed' && !c.total && v === 0)
    })
    if (blank) out.add(c.key)
  }
  return out
}
/** Which columns a list shows: the user's own choice for this list if they made one, else every column but the
 *  ones marked hidden by default and the empty ones. The first column always shows. */
export function shownColumns(cols: (ColLike & { defaultHidden?: boolean })[], empty: Set<string>, chosen: string[] | null): string[] {
  const keys = cols.map(c => c.key)
  if (chosen) { const set = new Set(chosen); return keys.filter((k, i) => i === 0 || set.has(k)) }
  return cols.filter((c, i) => i === 0 || (!c.defaultHidden && !empty.has(c.key))).map(c => c.key)
}
