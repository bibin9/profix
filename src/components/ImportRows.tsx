/* The checked rows of an import: what each one is, whether it is added, updated or skipped, and why (Data Import, all sources). */
import { Badge } from './ui'
import type { CheckedRow } from '../lib/dataimport'
import { cx } from '../lib/util'

const TONE = { new: 'green', update: 'blue', skip: 'neutral', error: 'red' } as const
const WORD = { new: 'New', update: 'Update', skip: 'Skip', error: 'Error' } as const

export function RowsTable({ rows, testid, max = 300 }: { rows: CheckedRow[]; testid: string; max?: number }) {
  if (!rows.length) return <p className="small muted">No rows to show.</p>
  return <div className="card table-card imp-table"><table className="dt compact-table" data-testid={testid}><thead><tr><th className="num">Row</th><th>Record</th><th>Status</th><th>Checks</th></tr></thead>
    <tbody>{rows.slice(0, max).map(r => <tr key={r.line + r.label} className={cx(r.status === 'error' && 'imp-row-err')} data-status={r.status}>
      <td className="num muted">{r.line}</td><td>{r.label}</td><td><Badge tone={TONE[r.status]}>{WORD[r.status]}</Badge></td>
      <td className="small">{r.errors.map((e, i) => <div key={i} className="imp-err">{e}</div>)}{r.notes.map((e, i) => <div key={'n' + i} className="muted">{e}</div>)}</td></tr>)}
      {rows.length > max && <tr><td colSpan={4} className="muted small">…and {rows.length - max} more rows.</td></tr>}</tbody></table></div>
}
