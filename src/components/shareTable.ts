import { cellValue, type Col, type Row } from './DataTable'
import { rateOut, round2 } from '../lib/util'
import type { ShareTable } from '../lib/share'

/** SME review P3: the rows as one export table (every row given, not the page on screen), with a totals row for the
 *  columns that total, so Excel and HTML exports hold all matching rows the way CSV does. */
export function toShareTable(caption: string, cols: Col[], rows: Row[]): ShareTable {
  const use = cols.filter(c => !c.noCsv)
  const cell = (c: Col, v: any): string => {
    if (v == null) return ''
    if (c.type === 'aed' && typeof v === 'number') return round2(v).toFixed(2)
    if (c.type === 'rate' && typeof v === 'number') return String(rateOut(v))
    if (c.type === 'pct' && typeof v === 'number') return `${(v * 100).toFixed(1)}%`
    return String(v)
  }
  const body = rows.map(r => ({ cells: use.map(c => cell(c, cellValue(c, r))) }))
  const totals = use.some(c => c.total) ? [{ cells: use.map((c, i) => i === 0 ? 'Total' : c.total ? cell(c, c.totalFn ? c.totalFn(rows) : rows.reduce((a, r) => a + (Number(cellValue(c, r)) || 0), 0)) : ''), bold: true }] : []
  return { caption, header: use.map(c => c.label + (c.type === 'aed' || c.type === 'rate' ? ' (AED)' : '')), rows: [...body, ...totals] }
}
