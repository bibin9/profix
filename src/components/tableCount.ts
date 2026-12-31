/** How many records a table's total stands for: a grouped report's headings and subtotals are lines of the table, not records. */
export function countedRows(rows: Record<string, unknown>[]): number {
  for (const kind of ['row', 'leaf']) { const n = rows.filter(r => r._kind === kind).length; if (n) return n }
  return rows.length
}
