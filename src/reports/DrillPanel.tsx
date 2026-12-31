/* 29 Dec (Delmon's required reports): from a total to what makes it up. Click a group, a month-wise row, a subtotal or the
   report's total and the documents behind it open over the report, one line per document, with their total; click one to
   open it. The report underneath keeps its filters. Shared by Sales Reports and the report builder. */
import { noName } from '../lib/noName'
import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useApp, type DrawerSpec } from '../lib/store'
import { t, tCount } from '../lib/i18n'
import { DataTable, type Col, type Row as TRow } from '../components/DataTable'
import { Btn, Modal } from '../components/ui'
import { round2 } from '../lib/util'
import { summable, type BuilderOut, type Field, type Row, type Source } from './reportBuilder'

export interface Drill { title: string; rows: Row[] }

/** The field that numbers the document a record belongs to (an invoice line belongs to its invoice). */
const docField = (src: Source): Field | undefined => src.fields.find(f => /^(no|invoice|so|po|mr|docNo)$/.test(f.key))
const WHO = /^(customer|supplier|party|employee)$/

/** The records of a group. One with nothing in this period, there only for the period it is compared with, gives that period's. */
export function behindGroup(out: BuilderOut, name: string, title: string): Drill {
  const g = out.groups?.find(x => x.name === name)
  if (g && !g.rows.length && g.beforeRows?.length && out.compare) return { title: `${title} · ${t(out.compare.label)}`, rows: g.beforeRows }
  return { title, rows: g?.rows ?? [] }
}

/** What was clicked in a table made by outTable, as the records behind it. */
export function drillOf(out: BuilderOut, r: Row | null, title: string, dateField = 'date'): Drill | null {
  // a month-wise report shows only its months
  if (out.pivot) { const ms = new Set(out.pivot.months); out = { ...out, rows: out.rows.filter(x => ms.has(String(x[dateField]).slice(0, 7))) } }
  if (!r) return { title, rows: out.rows }
  // the total of a customer in a report by customer, then item, names the customer only: match as far down as the line goes
  const at = (by: Field[], names: string[]) => out.rows.filter(x => names.every((n, i) => (String(x[by[i]!.key] ?? '') || noName(by[i]!.label)) === n))
  if (r._path) return { title: (r._path as string[]).join(' · '), rows: at(out.levels, r._path) }
  if (out.pivot) return { title: String(r.name), rows: out.pivot.by ? at([out.pivot.by], [String(r.name)]) : out.rows }
  if (out.matrix) return { title: String(r.name), rows: at([out.matrix.rows], [String(r.name)]) }
  if (out.groups && out.levels[0]) return behindGroup(out, String(r.group), String(r.group))
  return null
}

/** One document only (one invoice of that day): it opens straight away, without a list of one. */
export function soleDoc(d: Drill | null): DrawerSpec | null {
  const o = d?.rows[0]?._open as DrawerSpec | undefined, id = (x: DrawerSpec | undefined) => (x ? JSON.stringify(x) : '')
  return o && d!.rows.every(r => id(r._open) === id(o)) ? o : null
}

export function DrillPanel({ of, src, show, onClose }: { of: Drill; src: Source; /** the amounts the report shows, so the panel shows the same ones */ show: string[]; onClose: () => void }) {
  const { openDrawer } = useApp()
  const doc = docField(src), who = src.fields.find(f => WHO.test(f.key)), date = src.fields.find(f => f.key === src.dateField)
  const rows = useMemo<TRow[]>(() => {
    const nums = src.fields.filter(f => summable(f) && f.type !== 'num' && show.includes(f.key))
    const m = new Map<string, TRow>()
    for (const r of of.rows) {
      const k = r._open && doc ? `${r._open.kind}|${r._open.id ?? r._open.sku}|${r[doc.key]}` : String(r._id)
      const x = m.get(k)
      if (!x) m.set(k, { ...r, _id: k, _n: 1 }); else { x._n++; for (const f of nums) x[f.key] = round2((Number(x[f.key]) || 0) + (Number(r[f.key]) || 0)) }
    }
    return [...m.values()].sort((a, b) => String(b[date?.key ?? ''] ?? '').localeCompare(String(a[date?.key ?? ''] ?? '')))
  }, [of, src, show, doc, date])
  const cols: Col[] = [
    ...(doc ? [{ key: doc.key, label: doc.label, sticky: true } as Col] : []), ...(date ? [{ key: date.key, label: date.label, type: 'date' } as Col] : []), ...(who ? [{ key: who.key, label: who.label } as Col] : []),
    ...src.fields.filter(f => summable(f) && f.type !== 'num' && show.includes(f.key)).map(f => ({ key: f.key, label: f.label, type: f.type, total: true }) as Col),
  ]
  return createPortal(<Modal wide back="Back to report" testid="drill-panel" title={of.title} onClose={onClose} actions={<Btn variant="primary" onClick={onClose} data-testid="drill-close">Close</Btn>}>
    <p className="small muted" data-testid="drill-count">{tCount(rows.length, 'document', 'documents')} · {t('Click a line to open the document.')}</p>
    <div className="card table-card" data-testid="drill-table"><DataTable tools cols={cols} rows={rows} caption={of.title} rowName={r => String(r[doc?.key ?? '_id'] ?? '')}
      onRowClick={r => { if (r._open) openDrawer(r._open) }} empty="Nothing here." /></div>
  </Modal>, document.body)
}
