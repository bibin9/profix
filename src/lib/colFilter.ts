/* A filter under each column heading (20 Dec, from the ServiceDesk screens the user shared). Each column narrows the list
   by what is typed in its own box, after the search and the tabs:
   - words: every word found in that column, in any order ("majaz works");
   - numbers and amounts: ">1000", "<=50", "=0", "100-500" (from and to), or digits found in the figure ("12");
   - dates: part of the date as shown or as typed ("12/2026", "2026-12", "Dec");
   - a column with few values (Status, Branch): one of them, picked from a list. */
export type ColKind = 'text' | 'number' | 'date'
const NUM = /^-?\d[\d,]*(\.\d+)?$|^-?\.\d+$/
const toNum = (s: string) => Number(s.replace(/,/g, ''))

export function kindOf(type?: string): ColKind {
  return type === 'qty' || type === 'aed' || type === 'rate' || type === 'pct' || type === 'num' ? 'number' : type === 'date' ? 'date' : 'text'
}

/** Does this cell pass the column's filter? value: the cell's own value; shown: the text the cell shows. */
export function matchCell(kind: ColKind, value: unknown, shown: string, filter: string, pct = false): boolean {
  const f = filter.trim()
  if (!f) return true
  const text = `${value == null ? '' : String(value)} ${shown}`.toLowerCase()
  if (kind === 'number') {
    const raw = typeof value === 'number' ? value : typeof value === 'string' && NUM.test(value.trim()) ? toNum(value.trim()) : NaN
    // a percentage is kept as a share (0.25) and shown as 25%: what is typed is read as shown
    const v = Number.isFinite(raw) && pct ? raw * 100 : raw
    const cmp = /^(>=|<=|>|<|=)\s*(-?[\d,.]+)$/.exec(f)
    const range = /^(-?[\d,.]+)\s*(?:-|–|to|\.\.)\s*(-?[\d,.]+)$/i.exec(f)
    if (cmp && NUM.test(cmp[2]!)) {
      if (!Number.isFinite(v)) return false
      const n = toNum(cmp[2]!)
      switch (cmp[1]) { case '>': return v > n; case '<': return v < n; case '>=': return v >= n; case '<=': return v <= n; default: return Math.abs(v - n) < 0.005 }
    }
    if (range && NUM.test(range[1]!) && NUM.test(range[2]!)) {
      if (!Number.isFinite(v)) return false
      const a = toNum(range[1]!), b = toNum(range[2]!)
      return v >= Math.min(a, b) - 0.005 && v <= Math.max(a, b) + 0.005
    }
    // plain digits: found in the figure, with or without its thousands commas
    const digits = f.replace(/,/g, '')
    return text.replace(/,/g, '').includes(digits.toLowerCase())
  }
  const words = f.toLowerCase().split(/\s+/).filter(Boolean)
  return words.every(w => text.includes(w))
}

/** A column with few values gets a pick list instead of a box: its values, or null when there are too many. */
export function pickValues(values: unknown[], max = 8): string[] | null {
  const set = new Set<string>()
  for (const v of values) {
    if (v == null || v === '') continue
    if (typeof v !== 'string') return null
    set.add(v)
    if (set.size > max) return null
  }
  return set.size >= 2 ? [...set].sort((a, b) => a.localeCompare(b)) : null
}
