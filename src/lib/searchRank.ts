/* UAT review, 31 Dec: "company c" listed and highlighted Best Company Consult before Company C, as results came in A to Z order.
   The better a name fits what was typed, the higher it stands. The server ranks the same way (server/src/routes/search.ts). */
const clean = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
/** 0 the same name or code, 1 begins with it, 2 a word in it begins with it, 3 has it somewhere, 4 only its words. */
export function searchRank(q: string, ...names: (string | undefined)[]): number {
  const s = clean(q)
  if (!s) return 4
  return Math.min(4, ...names.map(n => { const x = clean(n ?? ''); return x === s ? 0 : x.startsWith(s) ? 1 : ` ${x}`.includes(` ${s}`) ? 2 : x.includes(s) ? 3 : 4 }))
}
/** Best fit first; the same fit keeps the order it came in. */
export const byRank = <T>(q: string, rows: T[], names: (x: T) => (string | undefined)[]): T[] =>
  rows.map((x, i) => ({ x, i, k: searchRank(q, ...names(x)) })).sort((a, b) => a.k - b.k || a.i - b.i).map(r => r.x)
/** The row to highlight first: the one that is exactly what was typed, wherever its group stands, else the first. */
export const bestHit = (q: string, rows: { label: string; code?: string }[]): number => {
  // "LED-12 · LED Panel": the code before the dot and the name after it each count
  const i = rows.findIndex(r => searchRank(q, r.label, r.code, ...r.label.split(' · ')) === 0)
  return i < 0 ? 0 : i
}
