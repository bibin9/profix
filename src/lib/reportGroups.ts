/* A list on its page in groups: each supplier's name, its rows, and a subtotal under them. */
import { fmtAED } from './util'
import { parseCell, type ShareTable } from './share'

/** The table grouped by one of its columns, by heading. The columns the total row adds up are added up for each group too.
 *  The grouped column goes, as its value heads the group. Without that column the table stays as it is. */
export function groupedBy(t: ShareTable, heading: string, subtotal: (name: string) => string): ShareTable {
  const at = t.header.indexOf(heading), rows = t.rows.filter(x => !x.bold), ends = t.rows.filter(x => x.bold)
  if (at < 1 || !rows.length) return t
  const without = <T,>(a: T[]) => a.filter((_, i) => i !== at)
  // what may be added up: the columns with a figure in the total row
  const adds = t.header.map((_, i) => i > 0 && ends.some(x => typeof parseCell(x.cells[i] ?? '') === 'number'))
  const by = new Map<string, ShareTable['rows']>()
  for (const x of rows) { const k = x.cells[at] || '—'; by.set(k, [...by.get(k) ?? [], x]) }
  const moved = <T,>(m?: Record<number, T>) => m && Object.fromEntries(Object.entries(m).filter(([i]) => +i !== at).map(([i, v]) => [+i > at ? +i - 1 : +i, v])) as Record<number, T>
  const cut = (x: ShareTable['rows'][number]) => ({ ...x, cells: without(x.cells), ...(x.packs ? { packs: moved(x.packs) } : {}), ...(x.short ? { short: moved(x.short) } : {}) })
  const sum = (own: ShareTable['rows'], i: number) => own.reduce((s, x) => { const v = parseCell(x.cells[i] ?? ''); return s + (typeof v === 'number' ? v : 0) }, 0)
  return { ...t, header: without(t.header), rows: [
    ...[...by].sort((a, b) => a[0].localeCompare(b[0])).flatMap(([name, own]) => [
      { cells: without(t.header.map((_, i) => i ? '' : name)), bold: true },
      ...own.map(cut),
      { cells: without(t.header.map((_, i) => i ? adds[i] ? fmtAED(sum(own, i)) : '' : subtotal(name))), bold: true },
    ]), ...ends.map(cut)] }
}
