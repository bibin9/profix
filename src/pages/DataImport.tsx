import { WrapSelect } from '../components/MasterSelect'
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, FileSpreadsheet, FileUp, Upload } from 'lucide-react'
import { useApp, type Route } from '../lib/store'
import { Badge, Btn, PageHeader, Section } from '../components/ui'
import { applyRows, checkRows, defaultOptions, exportRows, importDef, IMPORT_DEFS, missingValues, mapColumns, parseDelimited, previewBundle, runBundle, sampleRows, templateHeader, toRecords,
  type CheckedRow, type ColumnMap, type ImportKind, type ImportOptions, type ImportRecord, type ImportResult } from '../lib/dataimport'
import { readTally, sampleTallyXml, tallyParts, guessWarehouse, type TallyFile } from '../lib/tally'
import { xlsxRows } from '../lib/bankformats'
import { employeesForImport, importOnServer } from '../lib/importServer'
import { api, listValueOnServer, SERVER } from '../lib/server'
import type { Employee } from '../lib/types'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { TallySalesImport } from '../components/TallySalesImport'
import { downloadBytes, writeSheet } from '../lib/xlsx'
import { csvEscape, cx, downloadText, fmtAED, fmtDate, today } from '../lib/util'

/** Opened from another screen (Items, Customers, Employees…) on one kind of import. */
let pendingKind: ImportKind | 'tally' | undefined
export function openImport(navigate: (r: Route) => void, kind: ImportKind | 'tally') { pendingKind = kind; navigate({ module: 'settings', page: 'import' }) }

const COUNT: Partial<Record<ImportKind, (d: import('../lib/types').Data) => number>> = {
  items: d => d.items.length, 'opening-stock': d => d.openings.length, customers: d => d.customers.filter(c => !c.internal).length, suppliers: d => d.suppliers.filter(s => !s.internal).length,
  employees: d => d.employees.filter(e => e.status !== 'Left').length, accounts: d => d.accounts.length, 'ledger-balances': d => (d.openingBatches ?? []).length,
  units: d => (d.units ?? []).filter(u => !u.compound).length,
}
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const TONE = { new: 'green', update: 'blue', skip: 'neutral', error: 'red' } as const
const WORD = { new: 'New', update: 'Update', skip: 'Skip', error: 'Error' } as const

/** Settings › Data Import: move from another system or from spreadsheets. */
export function DataImportPage() {
  const [source, setSource] = useState<'file' | 'tally'>(() => (pendingKind === 'tally' ? 'tally' : 'file'))
  const [kind, setKind] = useState<ImportKind>(() => { const k = pendingKind && pendingKind !== 'tally' ? pendingKind : 'items'; pendingKind = undefined; return k })
  return (
    <div data-testid="import-page">
      <PageHeader title="Data Import" subtitle={<span className="muted">Moving from Tally, another system or spreadsheets? Bring in your items, opening stock, customers, suppliers, employees, ledgers and opening balances in bulk. Every row is checked first: you see what will be added, what will be updated and what needs fixing, and nothing is saved until you click Import.</span>} />
      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Import from')}>
          <button role="tab" aria-selected={source === 'file'} className={source === 'file' ? 'on' : ''} onClick={() => setSource('file')} data-testid="imp-src-file">From Excel or CSV</button>
          <button role="tab" aria-selected={source === 'tally'} className={source === 'tally' ? 'on' : ''} onClick={() => setSource('tally')} data-testid="imp-src-tally">From Tally</button>
        </div>
      </div>
      {source === 'file' ? <FileImport kind={kind} setKind={setKind} /> : <><TallyImport />{SERVER && <TallySalesImport />}</>}
    </div>
  )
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
  const [o, setO] = useState<ImportOptions>(() => ({ ...defaultOptions(data), ...(server ? { catalogue: true } : {}) }))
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
  const checked: CheckedRow[] = useMemo(() => (recs.length ? checkRows(data, kind, recs, o) : []), [data, kind, recs, o])
  const n = { new: 0, update: 0, skip: 0, error: 0 }; for (const r of checked) n[r.status]++
  const ready = n.new + n.update
  // categories, groups and cities in the file that are not on the company's lists: added together from here
  const missing = useMemo(() => (server && recs.length ? missingValues(data, kind, recs) : []), [server, data, kind, recs])
  const mayAdd = missing.every(m => data.lists?.defs.find(l => l.list === m.list)?.canCreate)
  const addMissing = async () => {
    if (saving) return
    setSaving(true)
    let left = ''
    // categories first: a group is added under its category
    for (const m of [...missing].sort((a, b) => a.list.localeCompare(b.list))) {
      try { await listValueOnServer(m.list, m.parent ? { name: m.name, parent: m.parent } : { name: m.name }) } catch (e) { left ||= `${m.name}: ${(e as Error).message}` }
    }
    await reload()
    setSaving(false)
    if (left) toast('err', left); else toast('ok', tf('Added: {names}.', { names: missing.map(m => m.name).join(', ') }))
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
    if (csv) downloadText(`profix-import-${kind}.csv`, head.map(csvEscape).join(',') + '\n')
    else downloadBytes(`profix-import-${kind}.xlsx`, writeSheet(def.label, [`PROfix import template: ${def.label}`, 'Keep the header row. Columns marked * are needed for a new record; any other column may be left out. Lines above the header are ignored.'], head, []))
  }
  const current = exportRows(data, kind)
  const errCsv = () => downloadText(`profix-import-${kind}-errors.csv`, [[...templateHeader(kind), 'Error'], ...checked.filter(r => r.status === 'error').map(r => [...def.cols.map(c => r.values[c.key] ?? ''), r.errors.join(' ')])].map(r => r.map(csvEscape).join(',')).join('\n') + '\n')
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
        {current.length > 0 && <Btn icon={<Download size={15} />} onClick={() => downloadBytes(`profix-${kind}-current.xlsx`, writeSheet(def.label, [], templateHeader(kind), current.map(c => ({ cells: c }))))} title="Correct them in Excel and import the file back" data-testid="imp-current">Download current {def.label.toLowerCase()} ({current.length})</Btn>}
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
        {def.matchBy && <label className="tf"><span>Records already here</span><select value={o.mode} onChange={e => setO({ ...o, mode: e.target.value as ImportOptions['mode'] })} data-testid="imp-mode"><option value="upsert">Update them from the file</option><option value="new-only">Leave them as they are</option></select></label>}
        {def.posts && <label className="tf"><span>Go-live date</span><input type="date" value={o.date} onChange={e => setO({ ...o, date: e.target.value })} data-testid="imp-date" /></label>}
        {(kind === 'items' || kind === 'opening-stock') && <label className="tf"><span>Default location</span><select value={o.wh} onChange={e => setO({ ...o, wh: e.target.value })} data-testid="imp-wh">{data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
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
          <p className="small">{missing.map(m => `${m.list === 'item_category' ? tx('Category') : m.list === 'item_group' ? tx('Stock group') : tx('City')}: ${m.name}`).join(' · ')}</p>
          {mayAdd ? <Btn size="sm" disabled={saving} onClick={() => void addMissing()} data-testid="imp-add-missing">{tx('Add them to the lists')}</Btn> : <p className="small muted">{tx('Your role cannot add to these lists. Correct the file, or ask an administrator.')}</p>}</div>}
        <RowsTable rows={checked.filter(r => show === 'all' || (show === 'error' ? r.status === 'error' : r.status === 'new' || r.status === 'update'))} testid="imp-rows" />
        <div className="imp-actions">
          <Btn perm={def.perm} variant="primary" disabled={!ready || saving} onClick={run} data-testid="imp-run">Import {ready} {ready === 1 ? 'row' : 'rows'}{n.error ? `, leave out ${n.error} with errors` : ''}</Btn>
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

function RowsTable({ rows, testid, max = 300 }: { rows: CheckedRow[]; testid: string; max?: number }) {
  if (!rows.length) return <p className="small muted">No rows to show.</p>
  return <div className="card table-card imp-table"><table className="dt compact-table" data-testid={testid}><thead><tr><th className="num">Row</th><th>Record</th><th>Status</th><th>Checks</th></tr></thead>
    <tbody>{rows.slice(0, max).map(r => <tr key={r.line + r.label} className={cx(r.status === 'error' && 'imp-row-err')} data-status={r.status}>
      <td className="num muted">{r.line}</td><td>{r.label}</td><td><Badge tone={TONE[r.status]}>{WORD[r.status]}</Badge></td>
      <td className="small">{r.errors.map((e, i) => <div key={i} className="imp-err">{e}</div>)}{r.notes.map((e, i) => <div key={'n' + i} className="muted">{e}</div>)}</td></tr>)}
      {rows.length > max && <tr><td colSpan={4} className="muted small">…and {rows.length - max} more rows.</td></tr>}</tbody></table></div>
}

/* ---------------- a whole Tally company ---------------- */
const PART_LABEL: Record<ImportKind, string> = { accounts: 'Ledgers → chart of accounts', customers: 'Sundry Debtors → customers', suppliers: 'Sundry Creditors → suppliers', items: 'Stock items → items', 'opening-stock': 'Opening stock by godown and batch', 'ledger-balances': 'Ledger opening balances', employees: 'Employees', units: 'Units → units of measure' }
/** What the server says a Tally file would bring in (server/src/routes/imports.ts). */
interface TallyPlan {
  tallyCompany: string; errors: string[]; warnings: string[]; branchId: string | null
  newAccounts: { name: string; type: string; group: string }[]; balances: { name: string; debit: string; credit: string }[]
  customers: { name: string; existing: string | null; bills: { ref: string; date: string; amount: string }[]; advance: string }[]; suppliers: TallyPlan['customers']
  items: { name: string; existing: string | null; uom: string; category: string; cost: string; price: string; lots: { godown: string; batch: string; qty: number; value: number }[] }[]
  units: { tally: string; uom: string; create: boolean }[]
  totals: { stockValue: string; receivables: string; payables: string; customerAdvances: string; supplierAdvances: string; ledgerDebits: string; ledgerCredits: string; difference: string }
}
const tallyBody = (xml: string, date: string, godownMap: Record<string, string>, defaultWh: string, branchId: string) => ({ xml, date, godownMap, ...(defaultWh ? { defaultWh } : {}), ...(branchId ? { branchId } : {}) })
/** The server's plan as the rows of each part: new ones are added, ones already here are kept as they are. */
function planParts(p: TallyPlan): { kind: ImportKind; rows: CheckedRow[] }[] {
  const row = (line: number, label: string, isNew: boolean, notes: string[]): CheckedRow => ({ line, values: {}, status: isNew ? 'new' : 'skip', label, errors: [], notes: isNew ? notes : [tx('Already here: kept as it is.'), ...notes] })
  const party = (list: TallyPlan['customers']) => list.map((c, i) => row(i + 1, c.name, !c.existing, [...c.bills.map(b => `${b.ref} · ${fmtDate(b.date)} · ${fmtAED(Number(b.amount))}`), ...(Number(c.advance) ? [`${tx('Advance')} ${fmtAED(Number(c.advance))}`] : [])]))
  const lots = p.items.flatMap(it => it.lots.map(l => ({ it, l })))
  return ([
    { kind: 'accounts', rows: p.newAccounts.map((a, i) => row(i + 1, a.name, true, [`${a.type} · ${a.group}`])) },
    { kind: 'customers', rows: party(p.customers) }, { kind: 'suppliers', rows: party(p.suppliers) },
    { kind: 'units', rows: p.units.map((u, i) => row(i + 1, u.tally === u.uom ? u.uom : `${u.tally} → ${u.uom}`, u.create, [])) },
    { kind: 'items', rows: p.items.map((x, i) => row(i + 1, x.name, !x.existing, [[x.category, x.uom, `${tx('Cost')} ${x.cost}`, `${tx('Price')} ${x.price}`].filter(Boolean).join(' · ')])) },
    { kind: 'opening-stock', rows: lots.map(({ it, l }, i) => row(i + 1, it.name, true, [`${l.qty} ${it.uom} · ${l.godown}${l.batch ? ` · ${l.batch}` : ''} · ${fmtAED(l.value)}`])) },
    { kind: 'ledger-balances', rows: p.balances.map((b, i) => row(i + 1, b.name, true, [Number(b.debit) ? `${tx('Debit')} ${fmtAED(Number(b.debit))}` : `${tx('Credit')} ${fmtAED(Number(b.credit))}`])) },
  ] as { kind: ImportKind; rows: CheckedRow[] }[]).filter(x => x.rows.length)
}

function TallyImport() {
  const { data, act, user, toast, can, server, serverAct, busy, prefs, branchesAllowed } = useApp()
  const [xml, setXml] = useState('')
  const [plan, setPlan] = useState<TallyPlan | null>(null)
  const branches = data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branch, setBranch] = useState(prefs.branch !== 'all' ? prefs.branch : branches[0]?.id ?? '')
  const [t, setT] = useState<TallyFile | null>(null)
  const [fileName, setFileName] = useState('')
  const [map, setMap] = useState<Record<string, string>>({})
  const [o, setO] = useState<ImportOptions>(() => ({ ...defaultOptions(data), date: today() }))
  const [open, setOpen] = useState<string>('')
  const [done, setDone] = useState<ImportResult[] | null>(null)
  const read = (xml: string, name: string) => {
    try {
      const f = readTally(xml, data)
      setT(f); setFileName(name); setDone(null); setXml(xml); setPlan(null)
      setMap(Object.fromEntries(f.godowns.map(g => [g, guessWarehouse(data, g, o.wh)])))
    } catch (e) { toast('err', (e as Error).message) }
  }
  // Tally writes its XML in UTF-16 (Unicode) by default, sometimes in UTF-8
  const onFile = async (f?: File) => {
    if (!f) return
    const b = new Uint8Array(await f.arrayBuffer())
    const enc = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : (b[0] === 0xff && b[1] === 0xfe) || b[1] === 0 ? 'utf-16le' : 'utf-8'
    read(new TextDecoder(enc).decode(b), f.name)
  }
  const built = useMemo(() => (t ? tallyParts(t, data, map) : null), [t, data, map])
  const demoPre = useMemo(() => (!server && built ? previewBundle(data, built.parts, o, user.id) : null), [server, built, data, o, user.id])
  // server: the file is planned there, and what the plan says is what the import does
  useEffect(() => {
    if (!server || !t || !xml) return
    let live = true
    api<TallyPlan>('POST', '/import/tally/preview', tallyBody(xml, o.date, map, o.wh, branch)).then(x => { if (live) setPlan(x) }, e => { if (live) toast('err', (e as Error).message) })
    return () => { live = false }
  }, [server, t, xml, map, o.date, o.wh, branch, data]) // eslint-disable-line react-hooks/exhaustive-deps
  const pre = server ? (plan ? { checks: planParts(plan), error: plan.errors.join(' ') } : null) : demoPre
  const errors = pre?.checks.reduce((s, c) => s + c.rows.filter(r => r.status === 'error').length, 0) ?? 0
  const ready = pre?.checks.reduce((s, c) => s + c.rows.filter(r => r.status === 'new' || r.status === 'update').length, 0) ?? 0
  const allowed = server ? can('settings', 'create') : can('finance', 'post') && can('inventory', 'post') && can('crm', 'create')
  const runOnServer = async () => {
    const parts = pre!.checks
    const r = await serverAct(() => api<{ importId: string }>('POST', '/import/tally', tallyBody(xml, o.date, map, o.wh, branch)), () => tx('Tally data imported. Check Finance › Trial Balance against Tally’s opening trial balance.'))
    if (r) { setDone(parts.map(c => ({ kind: c.kind, created: c.rows.filter(x => x.status === 'new').length, updated: 0, skipped: 0, failed: 0, posted: [], refs: [] }))); setT(null); setXml(''); setPlan(null) }
  }
  const run = () => {
    if (server) { void runOnServer(); return }
    let res: ImportResult[] = []
    if (built && act(dd => { res = runBundle(dd, built.parts, o, user.id).results }, () => `Tally data imported: ${res.reduce((s, r) => s + r.created, 0)} records added, ${res.reduce((s, r) => s + r.updated, 0)} updated.`)) { setDone(res); setT(null) }
  }
  return <>
    <Section title="1. Export from Tally">
      <ol className="imp-steps small">
        <li><b>TallyPrime:</b> open the company, press <kbd>Alt</kbd>+<kbd>E</kbd> (Export) › <b>Masters</b>. Set <b>Type of masters</b> to <i>All Masters</i>, <b>File format</b> to <i>XML (Data Interchange)</i>, and export.</li>
        <li><b>Tally.ERP 9:</b> Gateway of Tally › Display › List of Accounts, press <kbd>Alt</kbd>+<kbd>E</kbd>, choose <i>XML</i> and <i>All Masters</i>, then export.</li>
        <li>Ledgers come with their opening balances (bill-wise for parties), and stock items with their opening stock by godown and batch. Vouchers are not brought in: post new transactions here from your go-live date.</li>
      </ol>
      <div className="imp-actions">
        <label className="btn btn-primary"><FileUp size={15} aria-hidden /> Choose the Tally XML file<input type="file" accept=".xml,.txt" hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="tally-file" /></label>
        <Btn variant="ghost" onClick={() => read(sampleTallyXml(), 'Sample Tally export (Desert Rose Electricals LLC)')} data-testid="tally-sample">Try the sample Tally file</Btn>
        <Btn variant="ghost" icon={<Download size={15} />} onClick={() => downloadText('sample-tally-masters.xml', sampleTallyXml(), 'application/xml')}>Download the sample</Btn>
      </div>
    </Section>
    {done && <div className="card pad imp-done" data-testid="tally-done"><CheckCircle2 size={18} aria-hidden /> <b>Tally data imported.</b> {done.map(r => `${importDef(r.kind).label}: ${r.created} added${r.updated ? `, ${r.updated} updated` : ''}${r.posted.length ? ` (${r.posted.join(', ')})` : ''}`).join(' · ')}. Check Finance › Trial Balance against Tally’s opening trial balance.</div>}
    {t && built && pre && <>
      <Section title={`2. What is in ${fileName}`}>
        <p className="small" data-testid="tally-summary">{t.company && <><b>{t.company}</b>: </>}{pl(t.ledgers.length, 'ledger')} ({pl(built.summary.customers, 'customer')}, {pl(built.summary.suppliers, 'supplier')}, {pl(built.summary.accounts, 'other ledger')}, {built.summary.balances} with an opening balance), {pl(t.items.length, 'stock item')} with {pl(built.summary.lots, 'opening stock line')}, {pl(t.godowns.length, 'godown')} and {pl(t.units.length, 'unit')}.{t.vouchers ? ` ${pl(t.vouchers, 'voucher')} in the file are not brought in.` : ''}</p>
        {built.summary.skipped.length > 0 && <p className="small muted">Left out: {built.summary.skipped.join('; ')}.</p>}
        {t.godowns.length > 0 && <table className="dt compact-table imp-godowns" data-testid="tally-godowns"><thead><tr><th>Tally godown</th><th>Stock goes to</th></tr></thead>
          <tbody>{t.godowns.map(g => <tr key={g}><td>{g}</td><td><WrapSelect value={map[g] ?? o.wh} onChange={e => setMap(m => ({ ...m, [g]: e.target.value }))} aria-label={`Warehouse for ${g}`}>{data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</WrapSelect></td></tr>)}</tbody></table>}
        <div className="toolbar slim imp-opts">
          <label className="tf"><span>Go-live date</span><input type="date" value={o.date} onChange={e => setO({ ...o, date: e.target.value })} data-testid="tally-date" /></label>
          {server && branches.length > 1 && <label className="tf"><span>Branch for the opening balances</span><select value={branch} onChange={e => setBranch(e.target.value)} data-testid="tally-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
          {!server && <label className="tf"><span>Records already here</span><select value={o.mode} onChange={e => setO({ ...o, mode: e.target.value as ImportOptions['mode'] })}><option value="upsert">Update them from Tally</option><option value="new-only">Leave them as they are</option></select></label>}
        </div>
      </Section>
      <Section title="3. Check and import">
        {pre.error && <p className="imp-err" data-testid="tally-error">{pre.error}</p>}
        {server && plan && <>{plan.warnings.map(w => <p key={w} className="small" data-testid="tally-warning">{w}</p>)}
          <p className="small muted" data-testid="tally-totals">{tf('Opening stock {stock} · owed by customers {ar} · owed to suppliers {ap}', { stock: fmtAED(Number(plan.totals.stockValue)), ar: fmtAED(Number(plan.totals.receivables)), ap: fmtAED(Number(plan.totals.payables)) })}</p></>}
        <div className="imp-parts" data-testid="tally-parts">{pre.checks.map(c => {
          const k = { new: 0, update: 0, skip: 0, error: 0 }; for (const r of c.rows) k[r.status]++
          const id = c.kind
          return <div key={id} className="imp-part card">
            <button className="imp-part-head" onClick={() => setOpen(x => (x === id ? '' : id))} aria-expanded={open === id} data-testid={`tally-part-${id}`}>
              <b>{PART_LABEL[c.kind]}</b><span><Badge tone="green">{k.new} new</Badge> {k.update > 0 && <Badge tone="blue">{k.update} to update</Badge>} {k.skip > 0 && <Badge>{k.skip} skipped</Badge>} {k.error > 0 && <Badge tone="red">{k.error} with errors</Badge>}</span>
            </button>
            {(open === id || k.error > 0) && <RowsTable rows={open === id ? c.rows : c.rows.filter(r => r.status === 'error')} testid={`tally-rows-${id}`} />}
          </div>
        })}</div>
        <div className="imp-actions">
          <Btn variant="primary" disabled={!ready || !allowed || !!pre.error || busy} title={allowed ? undefined : server ? 'Only an administrator can import' : 'Needs a role that can post in Finance and Inventory and add customers'} onClick={run} data-testid="tally-run">Import from Tally: {ready} rows{errors ? `, leave out ${errors} with errors` : ''}</Btn>
          <Btn variant="ghost" onClick={() => setT(null)}>Clear</Btn>
        </div>
      </Section>
    </>}
  </>
}
