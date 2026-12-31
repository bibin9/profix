/* Turn a report run (runSpec) into table columns and rows: plain records, one level of groups,
   several levels with subtotals (summary or detailed), or the month-wise view. Shared by the
   report builder and the Sales Reports screen, and used for the Excel export. */
import { cellValue, fmtCell, type Col, type Row } from '../components/DataTable'
import { isNumeric, monthLabel, type BuilderOut } from './reportBuilder'
import type { BuilderSpec } from '../lib/types'
import { rateOut, round2 } from '../lib/util'
import { writeSheet, type XRow } from '../lib/xlsx'
import { t, tCount, tf } from '../lib/i18n'

export type TableKind = 'records' | 'groups' | 'levels' | 'pivot' | 'matrix'
export interface OutTable { kind: TableKind; cols: Col[]; rows: Row[]; bold: (r: Row) => boolean; clickable: (r: Row) => boolean }

const AGG_LABEL: Record<string, string> = { avg: 'average', min: 'lowest', max: 'highest', count: 'count' }

/** "3 records in 1 group": what a report holds, worded once for the report screens. */
export const countLine = (records: string, groups?: number) => groups === undefined ? records : tf('{records} in {groups}', { records, groups: tCount(groups, 'group', 'groups') })

export function outTable(out: BuilderOut, spec: BuilderSpec): OutTable {
  const sumKeys = new Set(out.sumFields.map(f => f.key))
  /** The footer shows the report's totals, worked out the way each value asks (sum, average…), over the records only. */
  const sumRecords = (key: string) => () => (key === 'count' ? out.rows.length : out.totals[key] ?? 0)
  const lab = (f: { key: string; label: string }) => { const a = spec.aggs?.[f.key]; return a && a !== 'sum' ? `${f.label} (${AGG_LABEL[a]})` : f.label }
  const typ = (f: { key: string; type?: Col['type'] }) => (spec.aggs?.[f.key] === 'count' ? 'num' : f.type)
  // 20 Dec: a matrix of one field by another; each total is worked out over the records (an average stays an average)
  if (out.matrix) {
    const m = out.matrix
    const type: Col['type'] = m.agg === 'count' || !m.measure ? 'num' : m.measure.type ?? 'num'
    const what = m.measure ? `${m.measure.label}${m.agg !== 'sum' ? ` (${AGG_LABEL[m.agg]})` : ''}` : 'Count'
    const cols: Col[] = [
      { key: 'name', label: `${m.rows.label} by ${m.cols.label}` },
      ...m.colKeys.map(c => ({ key: c.key, label: c.label, type, total: true, totalFn: () => m.totals[c.key] ?? 0 }) as Col),
      { key: 'total', label: `Total ${what.toLowerCase()}`, type, total: true, totalFn: () => m.totals.total ?? 0 },
    ]
    return { kind: 'matrix', cols, rows: m.data as Row[], bold: () => false, clickable: () => false }
  }
  if (out.pivot) {
    const p = out.pivot
    const cols: Col[] = [
      { key: 'name', label: p.by?.label ?? 'Sales' },
      ...p.months.map(m => ({ key: m, label: monthLabel(m), type: p.measure.type, total: true }) as Col),
      { key: 'total', label: 'Total', type: p.measure.type, total: true },
    ]
    if (p.trend) cols.push(
      { key: 'avg', label: 'Monthly average', type: p.measure.type, total: true },
      { key: 'change', label: 'Change on last month', type: p.measure.type, total: true },
      { key: 'changePct', label: 'Change %', type: 'pct' },
      { key: 'trend', label: 'Trend' })
    return { kind: 'pivot', cols, rows: p.rows as Row[], bold: () => false, clickable: () => false }
  }
  if (out.flat) {
    const detail = !!spec.detail
    const num = out.fields.filter(f => isNumeric(f.type) && f.type !== 'pct')
    if (!detail) {
      const cols: Col[] = [
        ...out.levels.map((f, i) => ({ key: `_g${i}`, label: f.label }) as Col),
        { key: 'count', label: 'Lines', type: 'num', total: true, totalFn: sumRecords('count') },
        ...num.filter(f => sumKeys.has(f.key)).map(f => ({ key: f.key, label: lab(f), type: typ(f), total: true, totalFn: sumRecords(f.key) }) as Col),
      ]
      return { kind: 'levels', cols, rows: out.flat as Row[], bold: r => r._kind === 'sub', clickable: () => false }
    }
    const cols: Col[] = [
      { key: '_label', label: 'Group', value: r => (r._kind === 'row' ? '' : String(r._label ?? '')),
        render: r => r._kind === 'row' ? null : <span style={{ paddingLeft: (r._level ?? 0) * 14, fontWeight: 600 }}>{r._label}</span> },
      ...out.fields.filter(f => !out.levels.some(l => l.key === f.key)).map(f => {
        const s = isNumeric(f.type) && f.type !== 'pct' && sumKeys.has(f.key)
        const col: Col = { key: f.key, label: s ? lab(f) : f.label, type: f.type, total: s, totalFn: s ? sumRecords(f.key) : undefined,
          value: (r: Row) => (r._kind === 'head' || (r._kind === 'sub' && !s) ? '' : r[f.key]) }
        col.render = r => (r._kind === 'head' || (r._kind === 'sub' && !s) ? null : fmtCell(col, r[f.key]))
        return col
      }),
    ]
    return { kind: 'levels', cols, rows: out.flat as Row[], bold: r => r._kind === 'sub' || r._kind === 'head', clickable: r => r._kind === 'row' }
  }
  if (out.groups && out.levels[0]) {
    const g = out.levels[0]
    // 29 Dec: against last year or the period before: the earlier figure, the change and the change in percent, beside the value compared
    const c = out.compare, before = (x: { before?: number }) => x.before ?? 0
    const wasAll = round2(out.groups.reduce((t, x) => t + before(x), 0)), nowAll = c ? out.totals[c.measure.key] ?? 0 : 0
    const share = (now: number, was: number) => (was ? (now - was) / Math.abs(was) : now ? null : 0)
    const cmpCols: Col[] = c ? [
      { key: '_was', label: c.label, type: c.measure.type, total: true, totalFn: () => wasAll },
      { key: '_change', label: 'Change', type: c.measure.type, total: true, totalFn: () => round2(nowAll - wasAll), render: r => <span className={r._change < 0 ? 'neg' : undefined}>{fmtCell({ key: '_change', label: '', type: c.measure.type }, r._change)}</span> },
      { key: '_changePct', label: 'Change %', type: 'pct', total: true, totalFn: () => share(nowAll, wasAll) as number, render: r => (r._changePct == null ? <span className="muted">{t('New')}</span> : <span className={r._changePct < 0 ? 'neg' : undefined}>{fmtCell({ key: '_changePct', label: '', type: 'pct' }, r._changePct)}</span>), value: r => r._changePct ?? '' },
    ] : []
    const cols: Col[] = [{ key: 'group', label: g.label }, { key: 'count', label: 'Lines', type: 'num', total: true, totalFn: sumRecords('count') },
      ...out.fields.filter(f => f.key !== g.key && isNumeric(f.type) && f.type !== 'pct' && sumKeys.has(f.key)).flatMap(f => [{ key: f.key, label: lab(f), type: typ(f), total: true, totalFn: sumRecords(f.key) } as Col, ...(c?.measure.key === f.key ? cmpCols : [])])]
    return { kind: 'groups', cols, rows: out.groups.map(x => { const now = c ? x.sums[c.measure.key] ?? 0 : 0; return { _id: x.name, group: x.name, count: x.count, ...x.sums, ...(c ? { _was: before(x), _change: round2(now - before(x)), _changePct: share(now, before(x)) } : {}) } }), bold: () => false, clickable: () => true }
  }
  const cols: Col[] = out.fields.map(f => { const t = isNumeric(f.type) && f.type !== 'pct' && sumKeys.has(f.key); return { key: f.key, label: f.label, type: f.type, total: t, totalFn: t ? sumRecords(f.key) : undefined } })
  return { kind: 'records', cols, rows: out.rows.map(r => ({ ...r, _id: String(r._id) })), bold: () => false, clickable: () => true }
}

/** The table as an .xlsx workbook: title lines, header, rows (subtotals bold) and a totals row. */
export function tableXlsx(name: string, title: string[], t: OutTable): Uint8Array {
  const cols = t.cols.filter(c => !c.noCsv)
  const val = (c: Col, r: Row) => {
    const v = cellValue(c, r)
    if (v == null || v === '') return ''
    if (c.type === 'pct' && typeof v === 'number') return round2(v * 100)
    if (c.type === 'rate' && typeof v === 'number') return rateOut(v)
    if (c.type && c.type !== 'text' && c.type !== 'date' && typeof v === 'number') return round2(v)
    return String(v)
  }
  const rows: XRow[] = t.rows.map(r => ({ cells: cols.map(c => val(c, r)), bold: t.bold(r) }))
  const hasTotals = cols.some(c => c.total)
  const footer = hasTotals ? cols.map((c, i) => c.total ? (c.totalFn ? c.totalFn(t.rows) : round2(t.rows.reduce((s, r) => s + (Number(cellValue(c, r)) || 0), 0))) : i === 0 ? 'Total' : '') : undefined
  return writeSheet(name, title, cols.map(c => c.label + (c.type === 'aed' || c.type === 'rate' ? ' (AED)' : c.type === 'pct' ? ' %' : '')), rows, footer)
}
