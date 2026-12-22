import { isRtl, t as tAria, tf } from '../lib/i18n'
import { FieldLabel } from '../components/FieldHelp'
import { ss } from '../lib/tenants'
import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Calendar, CalendarRange, Columns3, Filter, GripVertical, Hash, Rows3, Sigma, Type, ChevronDown, ChevronUp, Grid3x3, Download, Search, Mail, Plus, Printer, Save, X, Wand2 } from 'lucide-react'
import { useApp } from '../lib/store'
import type { Agg, ModuleId, ReportFolder } from '../lib/types'
import { addReportFolderOnServer, saveCustomReportOnServer } from '../lib/server'
import { foldersFor, seen } from './savedReports'
import { SavedReports } from './SavedReports'
import { DataTable, toCsv, type Col, type Sort } from '../components/DataTable'
import { Btn, EmptyState, Modal, PageHeader, Section } from '../components/ui'
import { downloadText, fmtAED, fmtAEDShort, fmtQty, today, uid, cx } from '../lib/util'
import { useChartMotion } from '../lib/motion'
import { ReportViz } from './rx/ReportViz'
import { BUILDER_KEY as KEY, LIBRARY, MATRIX_MAX_COLS, MONTHS, reportsInGroup, SOURCES, builderLink, isNumeric, runSpec, sourceById, type BuilderSpec, type Cond, type LibEntry, type Op } from './builder'
import { outTable, tableXlsx } from './outTable'
import { downloadBytes } from '../lib/xlsx'
import { REPORT_GROUPS, reportGroupLabel } from '../lib/transactions'
import { PageExport } from '../components/ExportMenu'
import { useOnReportBar } from '../lib/exportActions'
import { LINE_H, mostLines, WrapTick } from './charts/WrapTick'

const PIE = ['#0f766e', '#2a9d8f', '#5eb8ad', '#1e3a5f', '#8aa1bd', '#e9a23b', '#c2410c', '#7c3aed', '#64748b', '#99e0d6']
const OPS: { op: Op; label: string }[] = [{ op: '=', label: 'is' }, { op: '!=', label: 'is not' }, { op: 'contains', label: 'contains' }, { op: '>', label: '>' }, { op: '>=', label: '≥' }, { op: '<', label: '<' }, { op: '<=', label: '≤' }]
const blank = (source = 'sales-invoices'): BuilderSpec => ({ id: '', name: '', source, columns: sourceById(source)!.defaults, conds: [], groupBy: '', chart: 'none', sort: null })

function initial(): BuilderSpec {
  try { const s = ss.get(KEY); if (s) { const p = JSON.parse(s) as BuilderSpec; if (sourceById(p.source)) return p } } catch { /* ignore */ }
  return blank()
}

type Zone = 'columns' | 'rows' | 'values' | 'filters' | 'sort'
const AGGS: { a: Agg; label: string }[] = [{ a: 'sum', label: 'Sum' }, { a: 'avg', label: 'Average' }, { a: 'min', label: 'Lowest' }, { a: 'max', label: 'Highest' }, { a: 'count', label: 'Count' }]
const typeIcon = (t?: string) => (t === 'date' ? <Calendar size={13} aria-hidden /> : isNumeric(t as never) ? <Hash size={13} aria-hidden /> : <Type size={13} aria-hidden />)

export function ReportBuilder() {
  const app = useApp()
  const { idx, can, available, openDrawer, toast, act, user, navigate, server, serverAct } = app
  const sources = SOURCES.filter(s => available(s.module) && can(s.module, 'view'))
  const [spec, setSpecRaw] = useState<BuilderSpec>(() => { const s = initial(); return sources.some(x => x.id === s.source) ? s : blank(sources[0]?.id) })
  const setSpec = (fn: (s: BuilderSpec) => BuilderSpec) => setSpecRaw(s => { const n = fn(s); try { ss.set(KEY, JSON.stringify(n)) } catch { /* ignore */ } return n })
  const [saving, setSaving] = useState(false)
  const [fq, setFq] = useState('')
  const [over, setOver] = useState<Zone | null>(null)
  const [drag, setDrag] = useState<{ key: string; from?: Zone; i?: number } | null>(null)
  useEffect(() => { const h = () => setSpecRaw(initial()); window.addEventListener('qanat-builder', h); return () => window.removeEventListener('qanat-builder', h) }, [])
  const src = sourceById(spec.source)
  const out = useMemo(() => (src ? runSpec(idx, spec) : null), [idx, spec, src])
  const onBar = useOnReportBar()
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useChartMotion(out)
  if (!src || !out) return <EmptyState art="lock" title="No data you can report on">Your role cannot view any of the report sources.</EmptyState>
  const fmap = new Map(src.fields.map(f => [f.key, f]))
  const mine = (r: BuilderSpec) => r.visibility !== 'private' || r.createdBy === user.id
  const saved = (idx.data.customReports ?? []).filter(mine)
  // on the server only a role that may share reports keeps one for everyone; the offline demo is as before
  const canShare = server ? !!idx.data.reportCanShare : true
  const gField = fmap.get(spec.groupBy)
  // the chart plots the column the report asks for (chartOf), else the first numeric column, as before
  const firstNum = spec.chartOf === 'count' ? undefined : out.sumFields.find(f => f.key === spec.chartOf) ?? out.sumFields[0]
  const measure = firstNum ? firstNum.label : 'Count'
  const chartData = out.groups ? out.groups.slice(0, spec.chart === 'line' ? 60 : 12).map(g => ({ name: g.name, value: firstNum ? g.sums[firstNum.key] : g.count })) : []
  if (spec.chart === 'line') chartData.sort((a, b) => a.name.localeCompare(b.name))
  const fmtV = (v: number) => firstNum?.type === 'aed' ? fmtAEDShort(v) : fmtQty(v)

  const table = outTable(out, spec)
  const tableCols: Col[] = table.cols
  const tableRows = table.rows
  const groupRows = out.groups ?? []
  const [sort, setSort] = [spec.sort as Sort, (s: Sort) => setSpec(x => ({ ...x, sort: s }))]
  const numeric = (k: string) => { const t = fmap.get(k)?.type; return isNumeric(t) && t !== 'pct' && !fmap.get(k)?.noSum }
  const numCols = src.fields.filter(f => numeric(f.key))
  const groupable = src.fields.filter(f => !isNumeric(f.type) || f.type === 'num')
  const years = [...new Set(out.rows.map(r => Number(String(r[src.dateField ?? ''] ?? '').slice(0, 4))).filter(Boolean))].sort()
  const levels = [spec.groupBy, ...(spec.thenBy ?? [])].filter(Boolean)
  const values = numCols.filter(f => spec.columns.includes(f.key) && (!spec.sumCols?.length || spec.sumCols.includes(f.key))).map(f => f.key)
  const sorts = [spec.sort, spec.sort2].filter(Boolean) as { key: string; dir: 'asc' | 'desc' }[]

  const setSource = (id: string) => setSpec(() => ({ ...blank(id), from: spec.from, to: spec.to }))
  const toggleCol = (k: string, on: boolean) => setSpec(s => ({ ...s, columns: on ? (s.columns.includes(k) ? s.columns : [...s.columns, k]) : s.columns.filter(c => c !== k) }))
  const setCond = (i: number, patch: Partial<Cond>) => setSpec(s => ({ ...s, conds: s.conds.map((c, k) => k === i ? { ...c, ...patch } : c) }))
  const setLevels = (ls: string[]) => setSpec(s => ({ ...s, groupBy: ls[0] ?? '', thenBy: ls.slice(1), chart: ls[0] ? (s.chart === 'none' && !s.groupBy ? (ls[0] === 'month' ? 'line' : 'bar') : s.chart) : 'none', detail: ls[0] ? s.detail : false }))
  const setValues = (vs: string[], aggs = spec.aggs) => setSpec(s => ({ ...s, columns: [...s.columns.filter(c => !numeric(c) || vs.includes(c)), ...vs.filter(v => !s.columns.includes(v))], sumCols: vs.length === numCols.filter(f => s.columns.includes(f.key) || vs.includes(f.key)).length ? [] : vs, aggs }))
  const setSorts = (ss2: { key: string; dir: 'asc' | 'desc' }[]) => setSpec(s => ({ ...s, sort: ss2[0] ?? null, sort2: ss2[1] ?? null }))
  /** Put a field in a zone (from the field list, or moved from another zone), at a position. */
  const place = (zone: Zone, key: string, at?: number) => {
    const f = fmap.get(key); if (!f) return
    const ins = <T,>(a: T[], v: T) => { const b = [...a]; b.splice(at ?? b.length, 0, v); return b }
    if (zone === 'columns') setSpec(s => ({ ...s, columns: ins(s.columns.filter(c => c !== key), key) }))
    if (zone === 'rows') { if (numeric(key) && f.type !== 'num') { toast('info', `${f.label} is an amount. Drop it on Values to add it up.`); return } setLevels(ins(levels.filter(c => c !== key), key)) }
    if (zone === 'values') { if (!numeric(key)) { toast('info', `${f.label} is not a number, so it can only be counted. Drop it on Rows to group by it.`); return } setValues(ins(values.filter(c => c !== key), key)) }
    if (zone === 'filters') setSpec(s => ({ ...s, conds: [...s.conds, { field: key, op: isNumeric(f.type) ? '>' : '=', value: '' }] }))
    if (zone === 'sort') setSorts(ins(sorts.filter(x => x.key !== key), { key, dir: (isNumeric(f.type) ? 'desc' : 'asc') as 'asc' | 'desc' }).slice(0, 2))
  }
  const drop = (zone: Zone, at?: number) => (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setOver(null)
    const key = drag?.key ?? e.dataTransfer.getData('text/plain'); if (!key) return
    // moving a chip out of Rows, Values or Sort into another zone takes it out of the old one
    if (drag?.from && drag.from !== zone) { if (drag.from === 'rows') setLevels(levels.filter(c => c !== key)); if (drag.from === 'sort') setSorts(sorts.filter(x => x.key !== key)) }
    place(zone, key, at); setDrag(null)
  }
  const zoneProps = (zone: Zone) => ({ onDragOver: (e: React.DragEvent) => { e.preventDefault(); if (over !== zone) setOver(zone) }, onDragLeave: () => setOver(o => (o === zone ? null : o)), onDrop: drop(zone) })
  const chipDrag = (key: string, from?: Zone, i?: number) => ({ draggable: true, onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', key); e.dataTransfer.effectAllowed = 'copyMove'; setDrag({ key, from, i }) }, onDragEnd: () => { setDrag(null); setOver(null) } })
  const chip = (zone: Zone, key: string, i: number, extra: React.ReactNode, remove: () => void) => (
    <span key={key} className={cx('rb-chip', drag?.key === key && drag.from === zone && 'dragging')} {...chipDrag(key, zone, i)} onDrop={drop(zone, i)} onDragOver={e => e.preventDefault()} data-testid={`rb-${zone}-chip-${key}`}>
      <GripVertical size={12} aria-hidden className="rb-grip" />{zone === 'rows' && i > 0 && <span className="rb-then small muted">then</span>}{typeIcon(fmap.get(key)?.type)}<span>{fmap.get(key)?.label}</span>{extra}
      <button className="rb-chip-x" aria-label={`${tAria('Remove')} ${fmap.get(key)?.label}`} onClick={remove} data-testid={`rb-${zone}-remove-${key}`}><X size={12} /></button>
    </span>)
  const addSelect = (zone: Zone, list: typeof src.fields, testid: string, label: string) => (
    <select className="rb-add" value="" onChange={e => { if (e.target.value) place(zone, e.target.value) }} aria-label={label} data-testid={testid}>
      <option value="">+ {label}</option>{list.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>)

  const title = spec.name || (spec.id ? 'Saved report' : `${src.label} report`)
  const fileName = (spec.name || src.label).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
  const exportCsv = () => { downloadText(`${fileName}-${today()}.csv`, toCsv(tableCols, tableRows)); toast('ok', `Exported ${tableRows.length} rows to CSV. It opens in Excel.`) }
  const subtitle = `${src.label}${spec.from || spec.to ? ` · ${spec.from ?? '…'} to ${spec.to ?? '…'}` : ''}${spec.conds.length ? ' · ' + spec.conds.map(c => `${fmap.get(c.field)?.label} ${OPS.find(o => o.op === c.op)?.label} ${c.value}`).join(', ') : ''}`
  const exportXlsx = () => { downloadBytes(`${fileName}-${today()}.xlsx`, tableXlsx(title, [`${idx.data.company.legalName} · ${title}`, subtitle, `Printed ${today()} · Values in AED`], table)); toast('ok', `Exported ${tableRows.length} rows to Excel.`) }
  // the formatted Excel and the CSV of this table go to the one Export button (9 Dec 2026)
  const files = tableRows.length ? { excel: exportXlsx, csv: exportCsv } : {}
  const setPivot = (patch: Partial<NonNullable<BuilderSpec['pivot']>> | null) => setSpec(s => ({ ...s, matrix: patch === null ? s.matrix : null, pivot: patch === null ? null : { by: '', measure: numCols[0]?.key ?? '', ...(s.pivot ?? {}), ...patch } }))
  // round 4 (20 Dec): a matrix, one field down and another across; month-wise and the matrix are one or the other
  const setMatrix = (patch: Partial<NonNullable<BuilderSpec['matrix']>> | null) => setSpec(s => {
    if (patch === null) return { ...s, matrix: null }
    // the first rows offered: who or what the records are about (customer, supplier, item…), not each record's own number
    const rows = patch.rows ?? s.matrix?.rows ?? (groupable.find(f => /^(customer|supplier|party|item|employee|branch)$/i.test(f.key)) ?? groupable.find(f => /customer|supplier|party|item|employee|branch/i.test(f.key)) ?? groupable[0])?.key ?? ''
    const across = groupable.filter(f => f.key !== rows)
    const want = patch.cols ?? s.matrix?.cols
    const cols = want && want !== rows ? want : (across.find(f => f.key === 'month') ?? across[0])?.key ?? ''
    return { ...s, pivot: null, matrix: { measure: 'count', ...(s.matrix ?? {}), ...patch, rows, cols } }
  })
  const email = () => {
    const lines = [`${title} (${src.label}), ${today()}`, `${out.rows.length} records.`, ...Object.entries(out.totals).map(([k, v]) => `${fmap.get(k)?.label}: ${fmap.get(k)?.type === 'aed' ? fmtAED(v) : fmtQty(v)}`), '', 'The Excel export is attached separately.']
    location.href = `mailto:?subject=${encodeURIComponent(`${title} · ${idx.data.company.name}`)}&body=${encodeURIComponent(lines.join('\n'))}`
  }
  const save = async (name: string, asNew: boolean, visibility: 'global' | 'private', folder: FolderPick) => {
    const said = visibility === 'private' ? `Saved “${name}” for you only. Open it from All reports.` : `Saved “${name}”. Everyone in the company can open it from All reports.`
    if (server) {
      // round 4 (20 Dec): saved reports and folders are kept on the server, so they follow the person to every device
      let folderId = folder.id || undefined
      if (folder.newName) { const f = await serverAct(() => addReportFolderOnServer(folder.newName!, visibility)); if (!f) return; folderId = f.id }
      const n: BuilderSpec = { ...spec, name, visibility, folderId }
      const r = await serverAct(() => saveCustomReportOnServer(n, asNew), said)
      if (r) { setSpec(() => ({ ...n, id: r.id, version: r.version, createdBy: !asNew && spec.createdBy ? spec.createdBy : user.id })); setSaving(false) }
      return
    }
    const id = !asNew && spec.id ? spec.id : uid('rep')
    let folderId = folder.id || undefined
    const nf = folder.newName ? { id: uid('fld'), name: folder.newName, visibility, createdBy: user.id } : null
    if (nf) folderId = nf.id
    const n: BuilderSpec = { ...spec, id, name, visibility, folderId, createdBy: !asNew && spec.createdBy ? spec.createdBy : user.id, createdAt: !asNew && spec.createdAt ? spec.createdAt : new Date().toISOString() }
    if (act(d => { if (nf) d.reportFolders = [...(d.reportFolders ?? []), nf]; d.customReports = [...(d.customReports ?? []).filter(r => r.id !== id), n] }, said)) setSpec(() => n)
    setSaving(false)
  }
  const drill = (g: string) => setSpec(s => ({ ...s, groupBy: '', thenBy: [], chart: 'none', conds: [...s.conds, { field: s.groupBy, op: '=', value: g === '(blank)' ? '' : g }] }))
  const fields = src.fields.filter(f => !fq || f.label.toLowerCase().includes(fq.toLowerCase()))

  return (
    <div className="report builder">
      <PageHeader title={title}
        crumbs={<><button className="link" onClick={() => navigate({ module: 'reports', page: 'report-hub' })}>Report library</button> <span aria-hidden>›</span> Report builder</>}
        subtitle={<span className="muted">Drag fields from the left into Columns, Rows (group by), Values (sum, average, count), Filters or Sort. Or use the + lists. Save it for yourself or for everyone.</span>}
        actions={<>
          <Btn icon={<Plus size={16} />} onClick={() => setSpec(() => blank(spec.source))} data-testid="rb-new">New</Btn>
          <Btn icon={<Save size={16} />} variant="primary" onClick={() => setSaving(true)} data-testid="rb-save">Save</Btn>
          <PageExport own={files} allow={can('reports', 'export')} onBar={onBar} testid="rb-export" />
          <Btn perm={['reports', 'export']} icon={<Printer size={16} />} onClick={() => window.print()}>Print</Btn>
          <Btn icon={<Mail size={16} />} onClick={email} data-testid="rb-email">Email</Btn>
        </>} />
      <div className="print-header">
        <div className="print-brand">{idx.data.company.legalName} · TRN {idx.data.company.trn} · prepared in PROfix</div>
        <h1>{title}</h1>
        <div>{subtitle}</div>
        <div>Printed {new Date().toLocaleString('en-GB')} · {tableRows.length} rows · Values in AED</div>
      </div>

      <div className="rb">
        <aside className="rb-side card" aria-label={tAria('Report settings')}>
          <label className="field"><FieldLabel text="Report on" />
            <select value={spec.source} onChange={e => setSource(e.target.value)} data-testid="rb-source">
              {sources.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select></label>
          {saved.length > 0 && <label className="field"><FieldLabel text="Open a saved report" />
            <select value={spec.id} onChange={e => { const r = saved.find(x => x.id === e.target.value); if (r) setSpec(() => r) }} data-testid="rb-open">
              <option value="">Choose…</option>{saved.filter(r => sources.some(s => s.id === r.source)).map(r => <option key={r.id} value={r.id}>{r.name}{r.visibility === 'private' ? ' (only me)' : ''}</option>)}
            </select></label>}
          {src.dateField && <div className="rb-dates">
            <label className="field"><FieldLabel text="From" /><input type="date" value={spec.from ?? ''} onChange={e => setSpec(s => ({ ...s, from: e.target.value || undefined }))} data-testid="rb-from" /></label>
            <label className="field"><FieldLabel text="To" /><input type="date" value={spec.to ?? ''} onChange={e => setSpec(s => ({ ...s, to: e.target.value || undefined }))} data-testid="rb-to" /></label>
          </div>}
          <div className="rb-block">
            <div className="rb-head"><b>Fields</b><span className="small muted">Drag, or tick for a column</span></div>
            <label className="list-search rb-fsearch"><Search size={14} aria-hidden /><input value={fq} onChange={e => setFq(e.target.value)} placeholder="Find a field…" aria-label={tAria('Find a field')} data-testid="rb-field-search" /></label>
            <ul className="rb-fields" data-testid="rb-fields">
              {fields.map(f => (
                <li key={f.key} className={cx('rb-field', spec.columns.includes(f.key) && 'on')} {...chipDrag(f.key)} title="Drag into Columns, Rows, Values, Filters or Sort">
                  <GripVertical size={12} aria-hidden className="rb-grip" />
                  <label className="check"><input type="checkbox" checked={spec.columns.includes(f.key)} onChange={e => toggleCol(f.key, e.target.checked)} data-testid={`rb-col-${f.key}`} /> {typeIcon(f.type)} {f.label}</label>
                </li>))}
            </ul>
          </div>
        </aside>

        <section className="rb-main">
          <div className="card rb-design" data-testid="rb-design">
            <div className={cx('rb-zone', over === 'columns' && 'over')} {...zoneProps('columns')} data-testid="rb-zone-columns">
              <div className="rb-zone-head"><Columns3 size={14} aria-hidden /><b>Columns</b><span className="small muted">in this order</span></div>
              <div className="rb-chips">{spec.columns.map((k, i) => chip('columns', k, i, null, () => toggleCol(k, false)))}
                {!spec.columns.length && <span className="rb-hint">Drop fields here</span>}
                {addSelect('columns', src.fields.filter(f => !spec.columns.includes(f.key)), 'rb-add-column', 'Column')}</div>
            </div>
            <div className={cx('rb-zone', over === 'rows' && 'over')} {...zoneProps('rows')} data-testid="rb-levels">
              <div className="rb-zone-head"><Rows3 size={14} aria-hidden /><b>Rows</b><span className="small muted">group by, with subtotals</span>
                {levels.length > 0 && <span className="rb-seg" role="radiogroup" aria-label={tAria('Layout')}>
                  <label className="check"><input type="radio" name="rb-layout" checked={!spec.detail} onChange={() => setSpec(s => ({ ...s, detail: false }))} data-testid="rb-summary" /> Summary</label>
                  <label className="check"><input type="radio" name="rb-layout" checked={!!spec.detail} onChange={() => setSpec(s => ({ ...s, detail: true }))} data-testid="rb-detailed" /> Detailed</label></span>}</div>
              <div className="rb-chips">{levels.map((k, i) => chip('rows', k, i, null, () => setLevels(levels.filter(c => c !== k))))}
                {!levels.length && <span className="rb-hint">Drop a field to group by it, such as Customer or Month</span>}
                {addSelect('rows', groupable.filter(f => !levels.includes(f.key)), 'rb-group', 'Group by')}
                {levels.length > 0 && <select className="rb-add" value={spec.chart} onChange={e => setSpec(s => ({ ...s, chart: e.target.value as BuilderSpec['chart'] }))} aria-label={tAria('Chart')} data-testid="rb-chart">
                  <option value="none">No chart</option><option value="bar">Bar chart</option><option value="line">Line chart</option><option value="pie">Pie chart</option></select>}
                {levels.length > 0 && spec.chart !== 'none' && <select className="rb-add" value={firstNum ? firstNum.key : 'count'} onChange={e => setSpec(s => ({ ...s, chartOf: e.target.value }))} aria-label={tAria('Chart shows')} data-testid="rb-chart-of">
                  {out.sumFields.map(f => <option key={f.key} value={f.key}>{tAria('Chart')}: {f.label}</option>)}<option value="count">{tAria('Chart')}: {tAria('Count')}</option></select>}</div>
            </div>
            <div className={cx('rb-zone', over === 'values' && 'over')} {...zoneProps('values')} data-testid="rb-footer">
              <div className="rb-zone-head"><Sigma size={14} aria-hidden /><b>Values</b><span className="small muted">totals in groups and the footer</span></div>
              <div className="rb-chips">{values.map((k, i) => chip('values', k, i,
                <select className="rb-agg" value={spec.aggs?.[k] ?? 'sum'} onChange={e => setSpec(s => ({ ...s, aggs: { ...s.aggs, [k]: e.target.value as Agg } }))} onClick={e => e.stopPropagation()} aria-label={`${tAria('How to total')} ${fmap.get(k)?.label}`} data-testid={`rb-agg-${k}`}>
                  {AGGS.map(a => <option key={a.a} value={a.a}>{a.label}</option>)}</select>,
                () => setValues(values.filter(c => c !== k))))}
                {!values.length && <span className="rb-hint">Drop an amount or quantity to add it up</span>}
                {addSelect('values', numCols.filter(f => !values.includes(f.key)), 'rb-add-value', 'Value')}</div>
            </div>
            <div className={cx('rb-zone', over === 'filters' && 'over')} {...zoneProps('filters')} data-testid="rb-zone-filters">
              <div className="rb-zone-head"><Filter size={14} aria-hidden /><b>Filters</b><span className="small muted">only records that match</span>
                <button className="link small" onClick={() => setSpec(s => ({ ...s, conds: [...s.conds, { field: src.fields[0].key, op: '=', value: '' }] }))} data-testid="rb-add-filter"><Plus size={13} /> Add</button></div>
              {!spec.conds.length && <span className="rb-hint">Drop a field here to filter on it. Every record is included now.</span>}
              {spec.conds.map((c, i) => (
                <div key={i} className="rb-cond">
                  <select value={c.field} onChange={e => setCond(i, { field: e.target.value })} aria-label={tAria('Field')} data-testid={`rb-cond-field-${i}`}>{src.fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>
                  <select value={c.op} onChange={e => setCond(i, { op: e.target.value as Op })} aria-label={tAria('Condition')} data-testid={`rb-cond-op-${i}`}>{OPS.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}</select>
                  <CondValue rows={out.rows} spec={spec} cond={c} type={fmap.get(c.field)?.type} onChange={v => setCond(i, { value: v })} testId={`rb-cond-value-${i}`} />
                  <button className="icon-btn" aria-label={tAria('Remove filter')} onClick={() => setSpec(s => ({ ...s, conds: s.conds.filter((_, k) => k !== i) }))}><X size={14} /></button>
                </div>
              ))}
            </div>
            <div className={cx('rb-zone', over === 'sort' && 'over')} {...zoneProps('sort')} data-testid="rb-zone-sort">
              <div className="rb-zone-head"><ArrowUpDown size={14} aria-hidden /><b>Sort</b><span className="small muted">up to two fields</span></div>
              <div className="rb-chips">{sorts.map((x, i) => chip('sort', x.key, i,
                <button className="rb-dir" onClick={() => setSorts(sorts.map(y => y.key === x.key ? { ...y, dir: y.dir === 'asc' ? 'desc' : 'asc' } : y))} aria-label={tAria(x.dir === 'asc' ? 'Sort high first' : 'Sort low first')} data-testid={`rb-dir-${x.key}`}>{x.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}</button>,
                () => setSorts(sorts.filter(y => y.key !== x.key))))}
                {!sorts.length && <span className="rb-hint">As entered. Drop a field to sort by it.</span>}
                {sorts.length < 2 && addSelect('sort', src.fields.filter(f => !sorts.some(x => x.key === f.key)), sorts.length ? 'rb-sort2' : 'rb-sort1', sorts.length ? 'Then by' : 'Sort by')}</div>
            </div>
            {src.dateField && numCols.length > 0 && <details className="rb-zone rb-mw" open={!!spec.pivot} data-testid="rb-monthwise">
              <summary className="rb-zone-head"><CalendarRange size={14} aria-hidden /><label className="check" onClick={e => e.stopPropagation()}><input type="checkbox" checked={!!spec.pivot} onChange={e => setPivot(e.target.checked ? {} : null)} data-testid="rb-pivot" /> <b>Month wise</b></label><span className="small muted">one column per month</span></summary>
              {spec.pivot && <div className="rb-mw-body">
                <label className="field"><FieldLabel text="Rows" />
                  <select value={spec.pivot.by} onChange={e => setPivot({ by: e.target.value })} data-testid="rb-pivot-by"><option value="">All records</option>{groupable.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                <label className="field"><FieldLabel text="Value" />
                  <select value={spec.pivot.measure} onChange={e => setPivot({ measure: e.target.value })} data-testid="rb-pivot-measure">{numCols.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                <label className="field"><FieldLabel text="From year" />
                  <select value={spec.pivot.fromYear ?? ''} onChange={e => setPivot({ fromYear: Number(e.target.value) || undefined })} data-testid="rb-pivot-from"><option value="">Any</option>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
                <label className="field"><FieldLabel text="To year" />
                  <select value={spec.pivot.toYear ?? ''} onChange={e => setPivot({ toYear: Number(e.target.value) || undefined })} data-testid="rb-pivot-to"><option value="">Any</option>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
                <div className="rb-months" aria-label={tAria('Months')}>{MONTHS.map((m, i) => {
                  const on = !spec.pivot!.months?.length || spec.pivot!.months.includes(i + 1)
                  return <label key={m} className="check"><input type="checkbox" checked={on} onChange={() => { const cur = spec.pivot!.months?.length ? spec.pivot!.months : MONTHS.map((_, j) => j + 1); const n = on ? cur.filter(x => x !== i + 1) : [...cur, i + 1].sort((a, b) => a - b); setPivot({ months: n.length === 12 ? [] : n }) }} data-testid={`rb-month-${i + 1}`} /> {m}</label>
                })}</div>
                <label className="check"><input type="checkbox" checked={!!spec.pivot.trend} onChange={e => setPivot({ trend: e.target.checked })} data-testid="rb-trend" /> Show trend (average, change on last month)</label>
              </div>}
            </details>}
            {groupable.length > 1 && <details className="rb-zone rb-mw" open={!!spec.matrix} data-testid="rb-matrix">
              <summary className="rb-zone-head"><Grid3x3 size={14} aria-hidden /><label className="check" onClick={e => e.stopPropagation()}><input type="checkbox" checked={!!spec.matrix} onChange={e => setMatrix(e.target.checked ? {} : null)} data-testid="rb-matrix-on" /> <b>{tAria('Matrix')}</b></label><span className="small muted">{tAria('one field down, another across, totals both ways')}</span></summary>
              {spec.matrix && <div className="rb-mw-body">
                <label className="field"><FieldLabel text="Rows" />
                  <select value={spec.matrix.rows} onChange={e => setMatrix({ rows: e.target.value })} data-testid="rb-matrix-rows">{groupable.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                <label className="field"><FieldLabel text="Columns" />
                  <select value={spec.matrix.cols} onChange={e => setMatrix({ cols: e.target.value })} data-testid="rb-matrix-cols">{groupable.filter(f => f.key !== spec.matrix!.rows).map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                <label className="field"><FieldLabel text="Value" />
                  <select value={spec.matrix.measure} onChange={e => setMatrix({ measure: e.target.value })} data-testid="rb-matrix-measure"><option value="count">{tAria('Count of records')}</option>{numCols.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>
                {spec.matrix.measure !== 'count' && <label className="field"><FieldLabel text="Worked out as" />
                  <select value={spec.matrix.agg ?? 'sum'} onChange={e => setMatrix({ agg: e.target.value as Agg })} data-testid="rb-matrix-agg">{AGGS.filter(a => a.a !== 'count').map(a => <option key={a.a} value={a.a}>{tAria(a.label)}</option>)}</select></label>}
                {out.matrix && out.matrix.colKeys.length >= MATRIX_MAX_COLS && <p className="small muted" data-testid="rb-matrix-other">{tf('Only the first {n} columns are shown; the rest are added together under Other.', { n: MATRIX_MAX_COLS - 1 })}</p>}
              </div>}
            </details>}
          </div>

          <div className="chips" aria-label={tAria('Applied filters')}>
            <span className="chip">{src.label}</span>
            {(spec.from || spec.to) && <span className="chip">{spec.from ?? '…'} – {spec.to ?? '…'}<button aria-label={tAria('Clear dates')} onClick={() => setSpec(s => ({ ...s, from: undefined, to: undefined }))}><X size={13} /></button></span>}
            {spec.conds.filter(c => c.value !== '' || c.op === '=' || c.op === '!=').map((c, i) => <span key={i} className="chip chip-teal">{fmap.get(c.field)?.label} {OPS.find(o => o.op === c.op)?.label} {c.value || '(blank)'}</span>)}
            {gField && <span className="chip">Grouped by {out.levels.map(l => l.label).join(' › ')}{spec.detail ? ', detailed' : ''}</span>}
            {out.matrix && <span className="chip" data-testid="rb-matrix-chip">{tf('Matrix: {rows} by {cols}', { rows: out.matrix.rows.label, cols: out.matrix.cols.label })}</span>}
            {out.pivot && !out.matrix && <span className="chip">Month wise{out.pivot.by ? ` by ${out.pivot.by.label}` : ''}, {out.pivot.measure.label}</span>}
            <span className="chips-count" data-testid="rb-count">{out.rows.length} {out.rows.length === 1 ? 'record' : 'records'}{gField ? ` in ${groupRows.length} groups` : ''}</span>
          </div>
          {!out.pivot && !out.matrix && <ReportViz rows={out.rows} fields={src.fields} dateField={src.dateField} groupKey={spec.groupBy || undefined} charts={false} testid="rb-viz" />}
          {gField && !out.pivot && !out.matrix && spec.chart !== 'none' && chartData.length > 0 && (
            <div className="card chart-card" data-testid="rb-chartcard">
              <div className="card-head"><h3>{measure} by {gField.label.toLowerCase()}</h3><span className="muted small">{spec.chart === 'line' ? '' : 'Click to drill into a group'}</span></div>
              <ResponsiveContainer width="100%" height={220}>
                {spec.chart === 'pie' ? (
                  <PieChart><Tooltip formatter={v => fmtV(Number(v))} />
                    <Pie data={chartData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={90} {...anim} onClick={(d: { name?: string }) => drill(String(d.name))} label={(p: { name?: string }) => String(p.name ?? '').slice(0, 18)}>
                      {chartData.map((d, i) => <Cell key={d.name} fill={PIE[i % PIE.length]} cursor="pointer" />)}
                    </Pie></PieChart>
                ) : spec.chart === 'line' ? (
                  <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: 4 }}><CartesianGrid vertical={false} stroke="#e6eaf0" />
                    <XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 12 }} /><YAxis orientation={isRtl() ? 'right' : 'left'} tickFormatter={fmtV} width={70} tick={{ fontSize: 12 }} /><Tooltip formatter={v => fmtV(Number(v))} />
                    <Line dataKey="value" stroke="#0f766e" strokeWidth={2.5} dot={{ r: 3 }} {...anim} /></LineChart>
                ) : (
                  <BarChart data={chartData} margin={{ top: 8, right: 16, bottom: 6, left: 4 }}><CartesianGrid vertical={false} stroke="#e6eaf0" />
                    <XAxis reversed={isRtl()} dataKey="name" tick={tk => <WrapTick {...tk} axis="x" fontSize={12} fill="#666" />} interval={0} height={8 + LINE_H * mostLines(chartData.map(x => String(x.name)), Math.max(56, 760 / Math.max(1, chartData.length)))} /><YAxis orientation={isRtl() ? 'right' : 'left'} tickFormatter={fmtV} width={70} tick={{ fontSize: 12 }} /><Tooltip formatter={v => fmtV(Number(v))} cursor={{ fill: '#f0f4f8' }} />
                    <Bar dataKey="value" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={56} cursor="pointer" {...anim} onClick={(d: { name?: string }) => drill(String(d.name))} /></BarChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
          <div className="card table-card" data-testid="rb-table">
            <DataTable cols={tableCols} rows={tableRows} sort={table.kind === 'levels' ? null : sort} onSort={table.kind === 'levels' ? undefined : setSort} caption={title}
              highlight={table.bold}
              onRowClick={table.kind === 'groups' ? r => drill(String(r.group)) : table.kind === 'pivot' || table.kind === 'matrix' ? undefined : r => { if (table.clickable(r) && r._open) openDrawer(r._open) }}
              empty={spec.columns.length ? 'No records match. Loosen a filter or widen the dates.' : 'Tick at least one column.'} />
          </div>
          {table.kind === 'groups' && <p className="small muted">Click a group to see its records.</p>}
        </section>
      </div>
      {saving && <SaveModal initial={spec.name} existing={!!spec.id} visibility={spec.visibility ?? (canShare ? 'global' : 'private')} canShare={canShare} folders={seen(idx.data.reportFolders, user.id)} folderId={spec.folderId} onClose={() => setSaving(false)} onSave={(n, a, v, f) => void save(n, a, v, f)} />}
    </div>
  )
}

function CondValue({ rows, spec, cond, type, onChange, testId }: { rows: Record<string, unknown>[]; spec: BuilderSpec; cond: Cond; type?: string; onChange: (v: string) => void; testId: string }) {
  void spec
  if (type === 'date') return <input type="date" value={cond.value} onChange={e => onChange(e.target.value)} aria-label={tAria('Value')} data-testid={testId} />
  if (type && type !== 'text') return <input type="number" value={cond.value} onChange={e => onChange(e.target.value)} aria-label={tAria('Value')} data-testid={testId} />
  const opts = [...new Set(rows.map(r => String(r[cond.field] ?? '')).filter(Boolean))].sort().slice(0, 200)
  const id = `dl-${testId}`
  return <><input list={id} value={cond.value} onChange={e => onChange(e.target.value)} aria-label={tAria('Value')} placeholder="Value" data-testid={testId} /><datalist id={id}>{opts.map(o => <option key={o} value={o} />)}</datalist></>
}

/** The folder a report is saved in: one that exists, or a new one made with it. */
export interface FolderPick { id?: string; newName?: string }

function SaveModal({ initial, existing, visibility, canShare, folders, folderId, onClose, onSave }: { initial: string; existing: boolean; visibility: 'global' | 'private'; canShare: boolean; folders: ReportFolder[]; folderId?: string; onClose: () => void; onSave: (n: string, asNew: boolean, v: 'global' | 'private', f: FolderPick) => void }) {
  const [name, setName] = useState(initial)
  const [vis, setVis] = useState<'global' | 'private'>(canShare ? visibility : 'private')
  const [fold, setFold] = useState(folderId && folders.some(f => f.id === folderId) ? folderId : '')
  const [newName, setNewName] = useState('')
  const choices = foldersFor(folders, vis)
  const picked = fold === NEW_FOLDER ? { newName: newName.trim() } : { id: choices.some(f => f.id === fold) ? fold : '' }
  const ready = !!name.trim() && (fold !== NEW_FOLDER || !!newName.trim())
  const go = (asNew: boolean) => { if (ready) onSave(name.trim(), asNew, vis, picked) }
  return (
    <Modal title="Save report" onClose={onClose} actions={<><Btn onClick={onClose}>Cancel</Btn>
      {existing && <Btn disabled={!ready} onClick={() => go(true)} data-testid="rb-save-new">Save as new</Btn>}
      <Btn variant="primary" disabled={!ready} onClick={() => go(false)} data-testid="rb-save-confirm">{existing ? 'Update' : 'Save'}</Btn></>}>
      <p className="muted">Saves the source, columns, rows, values and how they are totalled, filters, dates, sort, layout, month-wise or matrix settings, chart and folder.</p>
      <label className="field"><FieldLabel text="Report name" />
        <input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Overdue invoices by customer" data-testid="rb-name" onKeyDown={e => { if (e.key === 'Enter') go(false) }} /></label>
      <fieldset className="rb-vis"><FieldLabel text="Who can open it" as="legend" />
        <label className="check"><input type="radio" name="rb-vis" checked={vis === 'global'} disabled={!canShare} onChange={() => setVis('global')} data-testid="rb-vis-global" /> <span><b>Everyone in the company</b><span className="small muted"> · listed under All reports for every user</span></span></label>
        <label className="check"><input type="radio" name="rb-vis" checked={vis === 'private'} onChange={() => setVis('private')} data-testid="rb-vis-private" /> <span><b>Only me</b><span className="small muted"> · only in your login</span></span></label>
        {!canShare && <p className="small muted" data-testid="rb-vis-note">{tAria('Your role keeps reports for yourself. An administrator can let your role share them.')}</p>}
      </fieldset>
      <label className="field"><FieldLabel text="Folder" />
        <select value={fold} onChange={e => setFold(e.target.value)} data-testid="rb-folder">
          <option value="">{tAria('No folder')}</option>{choices.map(f => <option key={f.id} value={f.id}>{f.name}{f.visibility === 'private' ? ` (${tAria('only me')})` : ''}</option>)}
          <option value={NEW_FOLDER}>{tAria('New folder…')}</option></select></label>
      {fold === NEW_FOLDER && <label className="field"><FieldLabel text="New folder name" />
        <input value={newName} onChange={e => setNewName(e.target.value)} placeholder={tAria('e.g. Month-end')} data-testid="rb-folder-new" /></label>}
    </Modal>
  )
}
const NEW_FOLDER = '__new'

/** Every standard report, grouped like ERPNext's report list, plus the company's saved reports. */
export function ReportLibrary() {
  const { can, available, navigate, allPagesOf } = useApp()
  const [q, setQ] = useState('')
  const [more, setMore] = useState<string[]>([])
  const ok = (m: ModuleId) => available(m) && can(m, 'view')
  const pageOk = (m: ModuleId, p: string) => ok(m) || m === 'reports' ? allPagesOf(m).some(x => x.id === p) : false
  const openEntry = (e: LibEntry) => {
    const t = e.target
    if ('page' in t) navigate({ module: t.page[0], page: t.page[1] })
    else if ('preset' in t) builderLink({ ...t.preset, name: e.name })
  }
  const match = (e: LibEntry) => !q || `${e.name} ${e.erp ?? ''} ${e.what}`.toLowerCase().includes(q.toLowerCase())
  // counts come from the same areas and entries the page shows: an entry that is "later" or switched off is not ready (UAT-003)
  const isReady = (e: LibEntry) => !('later' in e.target) && !('page' in e.target && !pageOk(e.target.page[0], e.target.page[1]))
  const areas = LIBRARY.filter(a => ok(a.module))
  const shownAll = areas.flatMap(a => a.reports.filter(match))
  const total = shownAll.length
  const ready = shownAll.filter(isReady).length
  return (
    <div className="report library">
      <PageHeader title="All reports" subtitle={<span className="muted" data-testid="lib-count">{ready} of {total} {q ? 'matching ' : ''}standard reports ready{total > ready ? `, ${total - ready} off` : ''}, by area. Anything not here can be built in the report builder.</span>}
        actions={<><input className="lib-search" placeholder="Find a report…" value={q} onChange={e => setQ(e.target.value)} aria-label={tAria('Find a report')} data-testid="lib-search" />
          <Btn variant="primary" icon={<Wand2 size={16} />} onClick={() => builderLink({ source: 'sales-invoices', columns: sourceById('sales-invoices')!.defaults, conds: [], groupBy: '', chart: 'none' })} data-testid="lib-builder">Report builder</Btn></>} />
      <SavedReports q={q} ok={ok} />
      <div className="lib-grid">
        {areas.map(a => {
          const all = a.reports.filter(match)
          if (!all.length) return null
          const folded = !q && all.length > MAIN_REPORTS + 1 && !more.includes(a.area)
          const list = folded ? all.slice(0, MAIN_REPORTS) : all
          return (
            <section key={a.area} className="card lib-area" data-testid={`lib-area-${a.module}`}>
              <h3>{a.area} <span className="small muted" data-testid={`lib-area-count-${a.module}`}>{all.filter(isReady).length} ready{all.some(r => !isReady(r)) ? ` · ${all.filter(r => !isReady(r)).length} off` : ''}</span></h3>
              <ul className="lib-list">
                {list.map(e => {
                  const later = 'later' in e.target ? e.target.later : ''
                  const blocked = 'page' in e.target && !pageOk(e.target.page[0], e.target.page[1])
                  return (
                    <li key={e.name}>
                      <button className={cx('lib-item', (later || blocked) && 'off')} disabled={!!later || blocked} onClick={() => openEntry(e)} data-testid={`lib-${e.name}`}>
                        <b>{e.name}</b><span className="small muted">{e.what}{e.erp && e.erp !== e.name ? ` ERPNext: ${e.erp}.` : ''}</span>
                      </button>
                      {later ? <span className="tag">{later}</span> : blocked ? <span className="tag">Off</span> : 'preset' in e.target ? <span className="tag tag-teal">Builder</span> : <Download size={0} aria-hidden />}
                    </li>)
                })}
              </ul>
              {!q && all.length > MAIN_REPORTS + 1 && <button className="link small lib-more" onClick={() => setMore(m => m.includes(a.area) ? m.filter(x => x !== a.area) : [...m, a.area])} aria-expanded={!folded} data-testid={`lib-more-${a.module}`}>
                {folded ? <><ChevronDown size={14} /> More reports ({all.length - MAIN_REPORTS})</> : <><ChevronUp size={14} /> Fewer</>}</button>}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** How many reports each area or group shows before "More". */
const MAIN_REPORTS = 6

/** Reports › Sales reports (or Purchase, Inventory…): the group's main reports first, the rest under More, like the Transactions groups. */
export function ReportGroupPage({ group }: { group: string }) {
  const { can, available, navigate, allPagesOf } = useApp()
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const g = REPORT_GROUPS.find(x => x.id === group)
  const ok = (m: ModuleId) => available(m) && can(m, 'view')
  const pageOk = (m: ModuleId, p: string) => ok(m) || m === 'reports' ? allPagesOf(m).some(x => x.id === p) : false
  const s = q.trim().toLowerCase()
  const list = reportsInGroup(group).filter(e => ok(e.module) && !('later' in e.target) && !('page' in e.target && !pageOk(e.target.page[0], e.target.page[1])))
    .filter(e => !s || `${e.name} ${e.erp ?? ''} ${e.what} ${(e.also ?? []).join(' ')}`.toLowerCase().includes(s))
  const folded = !s && !all && list.length > MAIN_REPORTS + 1
  const shown = folded ? list.slice(0, MAIN_REPORTS) : list
  const open = (e: LibEntry) => { const t = e.target; if ('page' in t) navigate({ module: t.page[0], page: t.page[1] }); else if ('preset' in t) builderLink({ ...t.preset, name: e.name }) }
  const card = (e: LibEntry) => (
    <div key={e.name} className="ms-card card" data-testid={`rg-${e.name}`}>
      <button className="ms-open" onClick={() => open(e)} data-testid={`rg-open-${e.name}`}><b>{e.name}</b><ArrowRight size={14} aria-hidden /></button>
      <p className="small muted">{e.what}</p>
    </div>)
  const title = g ? reportGroupLabel(g.id) : 'Reports'
  return (
    <div className="ws-page" data-testid="report-group">
      <PageHeader title={title}
        subtitle={<span className="muted">The main reports first. Click More for the rest, or search. Anything not here can be built in the report builder.</span>}
        actions={<Btn icon={<Wand2 size={16} />} onClick={() => navigate({ module: 'reports', page: 'builder' })}>Report builder</Btn>} />
      <div className="toolbar slim"><label className="list-search tx-search"><Search size={15} aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a report…" aria-label={tAria('Find a report')} data-testid="rg-search" /></label>
        <span className="chips-count">{list.length} reports</span></div>
      {list.length === 0 ? <EmptyState title="No report matches">Try another word, or open All reports.</EmptyState> : <>
        <Section title={folded ? 'Main reports' : title}><div className="ms-grid tx-grid">{shown.map(card)}</div></Section>
        {list.length > MAIN_REPORTS + 1 && !s && <div className="rg-more"><Btn icon={all ? <ChevronUp size={16} /> : <ChevronDown size={16} />} onClick={() => setAll(x => !x)} data-testid="rg-more">{all ? 'Show only the main reports' : `More reports (${list.length - MAIN_REPORTS})`}</Btn></div>}
      </>}
    </div>
  )
}
