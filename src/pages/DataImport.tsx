import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useApp, type Route } from '../lib/store'
import { Badge, Btn, PageHeader, Section } from '../components/ui'
import { applyRows, checkRows, defaultOptions, exportRows, importDef, IMPORT_DEFS, missingValues, mapColumns, parseDelimited, sampleRows, templateHeader, toRecords,
  type CheckedRow, type ColumnMap, type ImportKind, type ImportOptions, type ImportRecord, type ImportResult, type MissingValue } from '../lib/dataimport'
import { xlsxRows } from '../lib/bankformats'
import { addMissingOnServer, employeesForImport, familiesForImport, importOnServer } from '../lib/importServer'
import type { FamilyHere } from '../lib/itemImport'
import { useTaxCodes } from '../lib/taxCodes'
import type { Employee } from '../lib/types'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { TallyImport } from '../components/TallyImport'
import { TallyLive } from '../components/TallyLive'
import { SERVER } from '../lib/server'
import { RowsTable } from '../components/ImportRows'
import { downloadBytes, writeSheet } from '../lib/xlsx'
import { csvEscape, cx, downloadText, fmtDate } from '../lib/util'

/** Opened from another screen (Items, Customers, Employees…) on one kind of import. */
let pendingKind: ImportKind | 'tally' | 'live' | undefined
/** The download address of the Tally connector (#/settings/tally-connector) opens on Live from Tally. */
export const showTallyLive = () => { pendingKind = 'live' }
export function openImport(navigate: (r: Route) => void, kind: ImportKind | 'tally') { pendingKind = kind; navigate({ module: 'settings', page: 'import' }) }

const COUNT: Partial<Record<ImportKind, (d: import('../lib/types').Data) => number>> = {
  items: d => d.items.length, 'opening-stock': d => d.openings.length, customers: d => d.customers.filter(c => !c.internal).length, suppliers: d => d.suppliers.filter(s => !s.internal).length,
  employees: d => d.employees.filter(e => e.status !== 'Left').length, accounts: d => d.accounts.length, 'ledger-balances': d => (d.openingBatches ?? []).length,
  units: d => (d.units ?? []).filter(u => !u.compound).length,
}
/** Settings › Data Import: move from another system or from spreadsheets. */
export function DataImportPage() {
  const [source, setSource] = useState<'file' | 'tally' | 'live'>(() => (pendingKind === 'tally' || pendingKind === 'live' ? pendingKind : 'file'))
  const [kind, setKind] = useState<ImportKind>(() => { const k = pendingKind && pendingKind !== 'tally' && pendingKind !== 'live' ? pendingKind : 'items'; pendingKind = undefined; return k })
  return (
    <div data-testid="import-page">
      <PageHeader title="Data Import" subtitle={<span className="muted">Moving from Tally, another system or spreadsheets? Bring in your items, opening stock, customers, suppliers, employees, ledgers and opening balances in bulk. Every row is checked first: you see what will be added, what will be updated and what needs fixing, and nothing is saved until you click Import.</span>} />
      <div className="toolbar slim">
        <div className="seg imp-src" role="tablist" aria-label={tAttr('Import from')}>
          <button role="tab" aria-selected={source === 'file'} className={source === 'file' ? 'on' : ''} onClick={() => setSource('file')} data-testid="imp-src-file">{tx('From Excel or CSV')}</button>
          <button role="tab" aria-selected={source === 'tally'} className={source === 'tally' ? 'on' : ''} onClick={() => setSource('tally')} data-testid="imp-src-tally">{tx('From Tally')}</button>
          {SERVER && <button role="tab" aria-selected={source === 'live'} className={source === 'live' ? 'on' : ''} onClick={() => setSource('live')} data-testid="imp-src-live">{tx('Live from Tally')}</button>}
        </div>
      </div>
      {source === 'file' ? <FileImport kind={kind} setKind={setKind} /> : source === 'tally' ? <TallyImport /> : <TallyLive />}
    </div>
  )
}

/** What is missing, one line for each kind, and one for the attributes of each category. */
const missingLines = (all: MissingValue[]): [string, string][] => {
  const out = new Map<string, string[]>()
  for (const m of all) {
    const head = m.list === 'node' ? (m.path.length > 1 ? tx('Sub category') : tx('Category')) : m.list === 'attribute' ? `${tx('Attribute')} · ${m.path.join(' › ')}` : m.list === 'item_category' ? tx('Category') : m.list === 'item_group' ? tx('Stock group') : tx('City')
    out.set(head, [...(out.get(head) ?? []), m.list === 'node' ? m.path.join(' › ') : m.list === 'attribute' && m.unit ? `${m.name} (${m.unit})` : m.name])
  }
  return [...out].map(([k, v]) => [k, v.join(', ')])
}

/* ---------------- one list from Excel or CSV ---------------- */
function FileImport({ kind, setKind }: { kind: ImportKind; setKind: (k: ImportKind) => void }) {
  const { data: books, act, user, can, toast, server, reload } = useApp()
  // server: the screens' copy of the books has no employees, so the file is checked against the list read here
  const [staff, setStaff] = useState<Employee[] | null>(null)
  useEffect(() => { if (server && kind === 'employees') employeesForImport().then(setStaff, () => setStaff([])) }, [server, kind, books])
  const data = useMemo(() => (server && staff ? { ...books, employees: staff } : books), [server, books, staff])
  const def = importDef(kind)
  const [saving, setSaving] = useState(false)
  const [rows, setRows] = useState<string[][] | null>(null)
  const [fileName, setFileName] = useState('')
  const [paste, setPaste] = useState('')
  // BRD v1.3 BR-84: on the server a blank Category stays blank, as on the item form (Brand is optional too, 22 Dec)
  const [opts, setO] = useState<ImportOptions>(() => ({ ...defaultOptions(data), ...(server ? { catalogue: true } : {}) }))
  const [show, setShow] = useState<'all' | 'error' | 'ok'>('all')
  const [done, setDone] = useState<ImportResult | null>(null)
  const [cols, setCols] = useState(false)
  const pick = (k: ImportKind) => { setKind(k); setRows(null); setFileName(''); setDone(null); setPaste('') }
  const load = (r: string[][], name: string) => { setRows(r); setFileName(name); setDone(null); setShow('all') }
  const onFile = async (f?: File) => {
    if (!f) return
    try {
      if (/\.xls$/i.test(f.name)) throw new Error('Old .xls files cannot be read. In Excel use Save As › Excel Workbook (.xlsx) or CSV.')
      const bytes = new Uint8Array(await f.arrayBuffer())
      load(bytes[0] === 0x50 && bytes[1] === 0x4b ? xlsxRows(bytes) : parseDelimited(new TextDecoder().decode(bytes)), f.name)
    } catch (e) { toast('err', (e as Error).message) }
  }
  const cm: ColumnMap | null = useMemo(() => (rows ? mapColumns(def, rows) : null), [rows, def])
  const recs: ImportRecord[] = useMemo(() => (rows && cm ? toRecords(rows, cm) : []), [rows, cm])
  // server: the company's tax codes for the VAT column, and the product families the file names
  const taxCodes = useTaxCodes()
  const [fam, setFam] = useState<{ families: FamilyHere[]; familySkus: string[] } | null>(null)
  const needsFam = server && kind === 'items' && recs.some(r => r.values.family || [1, 2, 3, 4].some(n => r.values[`attr${n}Value`]))
  useEffect(() => {
    setFam(null)
    if (!needsFam) return
    let on = true
    familiesForImport(books, recs).then(f => { if (on) setFam(f) }, e => { if (on) toast('err', (e as Error).message) })
    return () => { on = false }
  }, [needsFam, books, recs]) // eslint-disable-line react-hooks/exhaustive-deps
  const reading = needsFam && !fam
  const o = useMemo<ImportOptions>(() => ({ ...opts, ...(taxCodes ? { taxCodes: taxCodes.filter(t => t.active) } : {}), ...(fam ?? {}) }), [opts, taxCodes, fam])
  const checked: CheckedRow[] = useMemo(() => (recs.length ? checkRows(data, kind, recs, o) : []), [data, kind, recs, o])
  const n = { new: 0, update: 0, skip: 0, error: 0 }; for (const r of checked) n[r.status]++
  const ready = n.new + n.update
  // categories, groups and cities in the file that are not on the company's lists: added together from here
  const missing = useMemo(() => (server && recs.length ? missingValues(data, kind, recs) : []), [server, data, kind, recs])
  const mayAdd = missing.every(m => m.list === 'node' || m.list === 'attribute' ? data.catalogue?.canEdit : data.lists?.defs.find(l => l.list === m.list)?.canCreate)
  const addMissing = async () => {
    if (saving) return
    setSaving(true)
    const { added, problem } = await addMissingOnServer(data, missing)
    await reload()
    setSaving(false)
    if (problem) toast('err', problem); else toast('ok', tf('Added: {names}.', { names: added.join(', ') }))
  }
  const run = () => {
    // the server build saves each record through the server (BRD v1.2 evaluation: import was refused there)
    if (server) { void runOnServer(); return }
    let res: ImportResult | null = null
    if (act(dd => { res = applyRows(dd, kind, checkRows(dd, kind, recs, o), o, user.id) }, () => `${def.label}: ${res!.created} added${res!.updated ? `, ${res!.updated} updated` : ''}${res!.posted.length ? ` · posted ${res!.posted.join(', ')}` : ''}.`)) { setDone(res); setRows(null); setPaste('') }
  }
  const runOnServer = async () => {
    if (saving) return
    setSaving(true)
    try {
      const r = await importOnServer(data, kind, checkRows(data, kind, recs, o), o, user.id)
      await reload()
      const head = `${def.label}: ${r.created} added${r.updated ? `, ${r.updated} updated` : ''}${r.posted.length ? ` · posted ${r.posted.join(', ')}` : ''}.`
      if (r.failed.length) {
        toast('err', `${head} ${r.failed.length} not saved: ${r.failed.slice(0, 3).map(f => `${f.line ? `row ${f.line} ` : ''}${f.label}: ${f.message}`).join(' · ')}${r.failed.length > 3 ? ' …' : ''}`)
        setFailed(r.failed)
      } else { toast('ok', head); setFailed([]) }
      if (r.created || r.updated || r.posted.length) setDone({ kind, created: r.created, updated: r.updated, skipped: r.skipped, failed: r.failed.length, posted: r.posted, refs: [] })
      if (!r.failed.length) { setRows(null); setPaste('') }
    } catch (e) { toast('err', (e as Error).message) } finally { setSaving(false) }
  }
  const [failed, setFailed] = useState<{ line: number; label: string; message: string }[]>([])
  const tpl = (csv: boolean) => {
    const head = templateHeader(kind)
    if (csv) downloadText(`profixs-import-${kind}.csv`, head.map(csvEscape).join(',') + '\n')
    else downloadBytes(`profixs-import-${kind}.xlsx`, writeSheet(def.label, [`PROfixs import template: ${def.label}`, 'Keep the header row. Columns marked * are needed for a new record; any other column may be left out. Lines above the header are ignored.'], head, []))
  }
  const current = exportRows(data, kind)
  const errCsv = () => downloadText(`profixs-import-${kind}-errors.csv`, [[...templateHeader(kind), 'Error'], ...checked.filter(r => r.status === 'error').map(r => [...def.cols.map(c => r.values[c.key] ?? ''), r.errors.join(' ')])].map(r => r.map(csvEscape).join(',')).join('\n') + '\n')
  return <>
    <Section title="1. What are you bringing in?">
      <div className="imp-kinds" data-testid="imp-kinds">
        {IMPORT_DEFS.map(x => (
          <button key={x.id} className={cx('imp-kind card', x.id === kind && 'on')} onClick={() => pick(x.id)} aria-pressed={x.id === kind} data-testid={`imp-kind-${x.id}`}>
            <b>{x.label}</b>{COUNT[x.id] && <span className="ws-count">{COUNT[x.id]!(data)}</span>}
            <span className="small muted">{x.blurb}</span>
            {!can(x.perm[0], x.perm[1]) && <span className="small muted">Your role cannot import this.</span>}
          </button>))}
      </div>
    </Section>
    <Section title={`2. Get the ${def.label.toLowerCase()} template`} actions={<button className="link small" onClick={() => setCols(c => !c)} data-testid="imp-cols-toggle">{cols ? 'Hide the columns' : 'What goes in each column'}</button>}>
      <p className="small muted">Fill one row per {kind === 'opening-stock' ? 'item and location (and batch)' : kind === 'ledger-balances' ? 'account' : 'record'}.{def.matchBy ? ` A row that matches one already here by ${def.matchBy} updates it.` : ''} You can also use your own sheet: columns are matched by their heading, such as Item Code, Qty or Warehouse.</p>
      <div className="imp-actions">
        <Btn icon={<FileSpreadsheet size={15} />} onClick={() => tpl(false)} data-testid="imp-template">Download template (.xlsx)</Btn>
        <Btn icon={<Download size={15} />} onClick={() => tpl(true)}>Template as CSV</Btn>
        {current.length > 0 && <Btn icon={<Download size={15} />} onClick={() => downloadBytes(`profixs-${kind}-current.xlsx`, writeSheet(def.label, [], templateHeader(kind), current.map(c => ({ cells: c }))))} title="Correct them in Excel and import the file back" data-testid="imp-current">Download current {def.label.toLowerCase()} ({current.length})</Btn>}
        <Btn variant="ghost" onClick={() => load([templateHeader(kind), ...sampleRows(data, kind)], 'Sample rows')} data-testid="imp-sample">Try with sample rows</Btn>
      </div>
      {cols && <table className="dt compact-table imp-cols" data-testid="imp-cols"><thead><tr><th>Column</th><th>Needed</th><th>What to enter</th><th>Example</th></tr></thead>
        <tbody>{def.cols.map(c => <tr key={c.key}><td><b>{c.label}</b>{c.aliases?.length ? <div className="muted small">also read: {c.aliases.slice(0, 4).join(', ')}</div> : null}</td><td>{c.required ? 'Yes' : ''}</td><td className="small">{c.hint}</td><td className="small muted">{c.example}</td></tr>)}</tbody></table>}
    </Section>
    <Section title="3. Load your file">
      <div className="imp-actions">
        <label className="btn btn-primary"><Upload size={15} aria-hidden /> Choose Excel or CSV file<input type="file" accept=".xlsx,.csv,.txt,.tsv,.xls" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="imp-file" /></label>
        {fileName && <span className="small muted">Loaded: <b>{fileName}</b></span>}
      </div>
      <details className="imp-paste"><summary className="small">Or paste rows copied from Excel, with the header row</summary>
        <textarea rows={5} value={paste} onChange={e => setPaste(e.target.value)} placeholder={templateHeader(kind).slice(0, 5).join('\t') + '\t…'} aria-label={tAttr('Pasted rows')} data-testid="imp-paste" />
        <Btn size="sm" disabled={!paste.trim()} onClick={() => load(parseDelimited(paste), 'Pasted rows')} data-testid="imp-paste-read">Read pasted rows</Btn>
      </details>
      <div className="toolbar slim imp-opts">
        {def.matchBy && <label className="tf"><span>Records already here</span><select value={o.mode} onChange={e => setO({ ...opts, mode: e.target.value as ImportOptions['mode'] })} data-testid="imp-mode"><option value="upsert">Update them from the file</option><option value="new-only">Leave them as they are</option></select></label>}
        {def.posts && <label className="tf"><span>Go-live date</span><input type="date" value={o.date} onChange={e => setO({ ...opts, date: e.target.value })} data-testid="imp-date" /></label>}
        {(kind === 'items' || kind === 'opening-stock') && <label className="tf"><span>Default location</span><select value={o.wh} onChange={e => setO({ ...opts, wh: e.target.value })} data-testid="imp-wh">{data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
      </div>
    </Section>
    {done && <div className="card pad imp-done" data-testid="imp-done"><CheckCircle2 size={18} aria-hidden /> <b>{def.label} imported.</b> {done.created} added, {done.updated} updated{done.skipped ? `, ${done.skipped} skipped` : ''}{done.failed ? `, ${done.failed} rows with errors left out` : ''}.{done.posted.length ? ` Posted ${done.posted.join(', ')} on ${fmtDate(o.date)}.` : ''} It is in Settings › Audit Log.</div>}
    {rows && cm && <Section title={`4. Check and import${fileName ? `: ${fileName}` : ''}`}>
      {cm.headerRow < 0 ? <p className="imp-err" data-testid="imp-noheader">No header row found. The first row of the table should hold column headings such as {def.cols.slice(0, 3).map(c => c.label).join(', ')}.</p> : <>
        <p className="small" data-testid="imp-map">Read {recs.length} rows. Matched {Object.keys(cm.map).length} columns: {def.cols.filter(c => c.key in cm.map).map(c => c.label).join(', ')}.
          {cm.unknown.length > 0 && <span className="muted"> Not used: {cm.unknown.join(', ')}.</span>}
          {cm.missing.length > 0 && <span className="imp-err"> Missing: {cm.missing.join(', ')}.</span>}</p>
        <div className="imp-counts" data-testid="imp-counts">
          <Badge tone="green">{n.new} new</Badge> <Badge tone="blue">{n.update} to update</Badge> {n.skip > 0 && <Badge>{n.skip} skipped</Badge>} <Badge tone={n.error ? 'red' : 'neutral'}>{n.error} with errors</Badge>
          <div className="seg" role="tablist" aria-label={tAttr('Show rows')}>{(['all', 'error', 'ok'] as const).map(s => <button key={s} className={show === s ? 'on' : ''} onClick={() => setShow(s)}>{s === 'all' ? 'All rows' : s === 'error' ? 'Errors' : 'Ready'}</button>)}</div>
        </div>
        {missing.length > 0 && <div className="approval-box pending" data-testid="imp-missing"><div className="ab-head"><b>{tx('Not on your lists yet')}</b></div>
          <ul className="small plain imp-missing">{missingLines(missing).map(([k, v]) => <li key={k}><b>{k}:</b> {v}</li>)}</ul>
          {mayAdd ? <Btn size="sm" disabled={saving} onClick={() => void addMissing()} data-testid="imp-add-missing">{tx('Add them to the lists')}</Btn> : <p className="small muted">{tx('Your role cannot add to these lists. Correct the file, or ask an administrator.')}</p>}</div>}
        <RowsTable rows={checked.filter(r => show === 'all' || (show === 'error' ? r.status === 'error' : r.status === 'new' || r.status === 'update'))} testid="imp-rows" />
        <div className="imp-actions">
          <Btn perm={def.perm} variant="primary" disabled={!ready || saving || reading} onClick={run} data-testid="imp-run">Import {ready} {ready === 1 ? 'row' : 'rows'}{n.error ? `, leave out ${n.error} with errors` : ''}</Btn>
          {n.error > 0 && <Btn icon={<Download size={15} />} onClick={errCsv} data-testid="imp-errors">Download rows with errors</Btn>}
          <Btn variant="ghost" onClick={() => { setRows(null); setFileName(''); setFailed([]) }}>Clear</Btn>
        </div>
        {failed.length > 0 && <div className="approval-box pending" data-testid="imp-server-failed"><div className="ab-head"><b>{failed.length} not saved by the server</b></div>
          <p className="small">The other rows are saved. Correct these in your file and import it again: rows already saved are matched and updated, not added twice.</p>
          <ul className="small plain">{failed.map((f, i) => <li key={i}>{f.line ? `Row ${f.line} · ` : ''}<b>{f.label}</b>: {f.message}</li>)}</ul></div>}
      </>}
    </Section>}
  </>
}
