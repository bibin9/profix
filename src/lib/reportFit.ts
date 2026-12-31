/* A report made to fit its page (31 Dec, approved by the owner): short values stay on one line, a list of linked documents
   shows the first and "+N more", columns with nothing in them are left out, and a wide report lies on its side in smaller
   letters, so one document takes one row. The preview, the printed page and the PDF all come through here. */
import type { ShareReport, ShareTable } from './share'

export const blankCell = (c = '') => /^[-–—]?$/.test(c.trim())
/** Columns with nothing in any row. The first column always stays, and so does a small table as it is. */
export function emptyCols(t: ShareTable): Set<number> {
  const out = new Set<number>()
  if (t.header.length < 4 || !t.rows.length) return out
  t.header.forEach((h, i) => { if (i && t.rows.every(x => blankCell(x.cells[i])) && h.trim()) out.add(i) })
  return out
}
/** A person's own choice for one report: columns left out, and empty ones shown all the same. By heading. */
export interface ColumnChoice { off: string[]; on: string[] }
export const NO_CHOICE: ColumnChoice = { off: [], on: [] }
export interface PickCol { at: number; label: string; empty: boolean; shown: boolean; first: boolean }
/** The columns of the report's main table, for the Columns picker. */
export function pickColumns(r: ShareReport, c: ColumnChoice = NO_CHOICE): PickCol[] {
  const t = r.tables[0]
  if (!t || t.header.length < 4) return []
  const empty = emptyCols(t)
  return t.header.flatMap((label, at) => label.trim() ? [{ at, label, empty: empty.has(at), first: at === 0, shown: at === 0 || (empty.has(at) ? c.on.includes(label) : !c.off.includes(label)) }] : [])
}
export function toggleColumn(c: ColumnChoice, col: Pick<PickCol, 'label' | 'empty' | 'shown'>): ColumnChoice {
  const k = col.empty ? 'on' : 'off', has = c[k].includes(col.label)
  return { ...c, [k]: has ? c[k].filter(x => x !== col.label) : [...c[k], col.label] }
}
const moved = <T,>(m: Record<number, T> | undefined, keep: number[]) => { const out = Object.fromEntries(keep.flatMap((from, to) => m?.[from] !== undefined ? [[to, m[from]!]] : [])) as Record<number, T>; return Object.keys(out).length ? out : undefined }
export function dropCols(t: ShareTable, gone: Set<number>): ShareTable {
  if (!gone.size) return t
  const keep = t.header.map((_, i) => i).filter(i => !gone.has(i))
  return { ...t, header: keep.map(i => t.header[i]!), rows: t.rows.map(({ cells, packs, short, ...x }) => {
    const p = moved(packs, keep), s = moved(short, keep)
    return { ...x, cells: keep.map(i => cells[i] ?? ''), ...(p ? { packs: p } : {}), ...(s ? { short: s } : {}) }
  }) }
}
/** The report as its page shows it: empty columns and the ones this person left out are gone. */
export function forPage(r: ShareReport, c: ColumnChoice = NO_CHOICE): ShareReport {
  const main = new Set(pickColumns(r, c).filter(x => !x.shown).map(x => x.at))
  return { ...r, tables: r.tables.map((t, i) => dropCols(t, i ? emptyCols(t) : main)) }
}

/* ---- how wide it is ---- */
/** The room across an A4 page inside its 10 mm margins, in CSS pixels. */
export const ROOM = { upright: 718, side: 1046 }
const LONG = 24
/** Width of a text in units of its own letter size, on the generous side. */
export function emWidth(s: string): number {
  let w = 0
  for (const c of s) w += /[0-9]/.test(c) ? 0.6 : /[ .,:;'|!/()-]/.test(c) ? 0.34 : /[MW@%]/.test(c) ? 0.92 : /[A-Z&]/.test(c) ? 0.69 : /[iljtfr]/.test(c) ? 0.37 : 0.57
  return w
}
/** The words a cell shows on paper. */
export const onPaper = (x: ShareTable['rows'][number], i: number) => x.short?.[i] ?? x.cells[i] ?? ''
/** A line that only names the group under it (one filled cell at its start) runs across the table. */
export const isBand = (x: ShareTable['rows'][number]) => x.cells.length > 2 && !!x.cells[0]?.trim() && x.cells.slice(1).every(c => !c.trim())
/** How many columns the first cell of a total runs across: the empty ones after its words. */
export const leadOf = (x: ShareTable['rows'][number]) => { if (!x.bold || !x.cells[0]?.trim()) return 1; const k = x.cells.findIndex((c, i) => i > 0 && !!c.trim()); return k < 0 ? 1 : k }
export interface PageFit { side: boolean; /** letter size of the tables, in pixels */ size: number; /** by table: its columns of long names, which may take a second line */ wrap: boolean[][] }
export function fitPage(r: ShareReport): PageFit {
  const cols = r.tables.map(t => t.header.map((h, i) => {
    const own = t.rows.filter(x => !isBand(x)).map(x => i === 0 && leadOf(x) > 1 ? '' : onPaper(x, i))
    const head = Math.max(0, ...h.split(/\s+/).map(w => emWidth(w) * 1.07)), widest = Math.max(0, ...own.map((c, k) => emWidth(c) * (t.rows[k]?.bold ? 1.06 : 1)))
    const long = own.some(c => c.length > LONG && /\s/.test(c))
    return { long, full: Math.max(head, widest) + 1, least: long ? Math.max(head, ...own.flatMap(c => c.split(/\s+/)).map(emWidth), 9) + 1 : Math.max(head, widest) + 1 }
  }))
  const need = (k: 'full' | 'least') => Math.max(0, ...cols.map(t => t.reduce((s, c) => s + c[k], 0)))
  const many = Math.max(0, ...r.tables.map(t => t.header.length)) > 7
  const side = many || need('full') * 10 > ROOM.upright
  const room = side ? ROOM.side : ROOM.upright
  // smaller letters first, so a row stays one line; then long names take a second line; only then smaller still
  const one = room / (need('full') || 1), two = room / (need('least') || 1)
  const whole = one >= 7
  const size = Math.max(5.5, Math.min(11, whole ? one : Math.max(Math.min(8, two), one)))
  return { side, size: Math.floor(size * 10) / 10, wrap: cols.map(t => t.map(c => !whole && c.long)) }
}

const MONEY = /^([-(]?\s*)([A-Z]{3})\s+(-?[\d,.]+\)?)$/
/** A crowded page writes the currency once, over the column, where the whole column is in it: "Net (before VAT) AED". */
export function currencyOnce(r: ShareReport): ShareReport {
  return { ...r, tables: r.tables.map(t => {
    const code = t.header.map((h, i) => {
      const own = t.rows.filter(x => !isBand(x)).map(x => x.cells[i] ?? '').filter(c => !blankCell(c)), codes = new Set(own.map(c => MONEY.exec(c.trim())?.[2] ?? ''))
      return h.trim() && own.length && codes.size === 1 ? [...codes][0]! : ''
    })
    if (!code.some(Boolean)) return t
    return { ...t, header: t.header.map((h, i) => code[i] && !h.includes(code[i]!) ? `${h} ${code[i]}` : h),
      rows: t.rows.map(x => ({ ...x, cells: x.cells.map((c, i) => code[i] ? c.trim().replace(MONEY, '$1$3') : c) })) }
  }) }
}
/** The report and how it goes on its page. */
export function fitted(r: ShareReport): { r: ShareReport; fit: PageFit } {
  const fit = fitPage(r)
  if (fit.size >= 9) return { r, fit }
  const lean = currencyOnce(r)
  return { r: lean, fit: fitPage(lean) }
}
