import { t as tr, tf, tAttr, getLang } from '../lib/i18n'
import { useMemo, useRef, useState } from 'react'
import { SERVER } from '../lib/server'
import type { Data } from '../lib/types'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { FileScan, Upload, CheckCircle2, AlertTriangle, Ruler, Landmark, LineChart } from 'lucide-react'
import { useApp } from '../lib/store'
import { classify, readBill, readDelivery, readEid, samples, postBillDraft, postDeliveryDraft, addEmployeeFromEid, eidValid, type BillDraft, type DeliveryDraft, type EidDraft } from '../lib/docread'
import { parseDxf, takeoff, addTakeoffToEstimate, sampleDxf, RULES, type DxfModel } from '../lib/takeoff'
import { suggestMatches, acceptMatch, acceptSure, importLines, sampleStatementLines, cashForecast } from '../lib/cashai'
import { ACCEPT, STATEMENT_FORMATS, readStatement, writeCamt, writeCsv, writeMt94x, writePdf, writeXlsx, type ParsedStatement, type StatementLine } from '../lib/bankformats'
import { buildIndex, PostingError } from '../lib/engine'
import { asDraft, billFromPOOnServer, createEmployeeOnServer, employeesOnServer, expenseBillOnServer, importFeedOnServer, matchFeedOnServer, receivePOOnServer } from '../lib/server'
import { receivableNow } from '../lib/docOrder'
import { currencyCode, today } from '../lib/util'
import { useRun } from '../lib/useRun'
import { industriesOf, INDUSTRIES } from '../lib/industry'
import { DataTable } from '../components/DataTable'
import { Btn, Section, Field, Badge } from '../components/ui'
import { fmtAED, fmtAEDShort, fmtDate, cx } from '../lib/util'
import { AiBadge, focusNext } from '../components/AiBadge'

const sureCls = (sure: boolean) => cx(!sure && 'ai-unsure')

/* ---------------- read a document ---------------- */
export function DocReader({ bills }: { /** Phase 5: supplier bills are read on the New purchase bill form */ bills?: boolean }) {
  const { idx, act, user, busy, navigate, markDemo, openDrawer, server, serverAct, toast, prefs, branchesAllowed, can } = useApp()
  const d = idx.data
  const stock = industriesOf(d.company).some(i => i !== 'services')
  const branches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const myBranch = branches.some(b => b.id === prefs.branch) ? prefs.branch : branches[0]?.id ?? ''
  // on the server each kind of document is for those who may save it, as on its own screen
  const may = { bill: !server || can('finance', 'create'), delivery: !server || can('procurement', 'post'), eid: !server || can('hr', 'create') }
  const list = samples(d).filter(s => (stock || s.kind !== 'delivery') && may[s.kind])
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [draft, setDraft] = useState<BillDraft | DeliveryDraft | EidDraft | null>(null)
  const [emp, setEmp] = useState({ designation: '', department: 'Operations', branchId: myBranch, basic: '' })
  const read = (t: string) => {
    const k = classify(t)
    setNote(k ? '' : 'Could not tell what this document is. It needs words such as Tax Invoice, Delivery Note or Emirates ID.')
    if (k && !may[k]) { setNote(k === 'eid' ? 'Employees are added by HR.' : k === 'delivery' ? 'Goods are received by those who may receive purchase orders.' : 'Supplier bills are recorded by Finance.'); setDraft(null); return }
    setDraft(k === 'bill' ? readBill(d, t) : k === 'delivery' ? readDelivery(d, t) : k === 'eid' ? readEid(d, t) : null)
  }
  const onFile = async (f: File | undefined) => {
    if (!f) return
    setDraft(null)
    if (/^image\/|pdf$/.test(f.type)) {
      setPreview(f.type.startsWith('image/') ? URL.createObjectURL(f) : null)
      setNote(server ? tf('{name} is a scan, and only text is read here. Paste the text below, or press Read a supplier bill for a bill where that is switched on.', { name: f.name }) : `${f.name} is a scan. In production Claude reads scans and photos; this offline demo reads text, so paste the text below or pick a sample.`)
      return
    }
    const t = await f.text(); setText(t); setPreview(null); read(t)
  }
  const set = <T extends BillDraft | DeliveryDraft | EidDraft>(patch: Partial<T>) => setDraft(x => (x ? { ...x, ...patch } as T : x))
  const done = (msg: string, module: string, page: string) => { markDemo('ai:doc'); setDraft(null); setText(''); setNote(msg); navigate({ module: module as never, page }) }

  /* On the server the same buttons save what the document's own screen saves: a draft purchase bill or goods receipt (Submit posts
     it), or the employee. The draft opens over this page, so it can be checked, changed or submitted there. */
  const bookBill = async (b: BillDraft) => {
    const po = d.pos.find(p => p.id === b.poId.value), sup = po?.supplierId ?? b.supplierId.value
    if (!sup) return toast('err', 'Choose the supplier.')
    if (!b.supplierRef.value.trim()) return toast('err', 'Enter the supplier invoice number.')
    if (!po && !(b.net.value > 0)) return toast('err', 'Enter the net amount.')
    const ref = b.supplierRef.value.trim(), date = b.date.value, memo = b.memo || `Supplier invoice ${ref}`, name = d.suppliers.find(s => s.id === sup)?.name ?? ''
    let kept = false
    const r = await serverAct(async () => {
      const x = await asDraft<{ docNo: string }>({ docType: 'bill', over: true, form: po ? { mode: 'po', po: po.id, ref, date, supTotal: b.total.value ? String(b.total.value) : '' } : { mode: 'expense', sup, ref, date, account: b.account.value, net: String(b.net.value), memo, branchId: myBranch, fxp: { currency: currencyCode(), rate: '1' } },
        summary: { party: name, amount: b.total.value || null, date, text: [ref, po?.no ?? memo].filter(Boolean).join(' · ') } }, () => po ? billFromPOOnServer(po.id, { supplierRef: ref, date }) : expenseBillOnServer({ supplierId: sup, supplierRef: ref, account: b.account.value, net: b.net.value, date, memo, branchId: myBranch }))
      kept = true; return x
    }, x => `Bill ${x.docNo} recorded.`)
    if (kept) finish(r ? tf('Booked as {no}.', { no: r.docNo }) : 'Saved as a draft purchase bill. Submit it to post it.')
  }
  const receiveGoods = async (x: DeliveryDraft) => {
    const po = d.pos.find(p => p.id === x.poId.value)
    if (!po) return toast('err', 'Choose the purchase order.')
    const qtys = po.lines.map(l => Math.min(x.lines.find(n => n.sku === l.sku)?.qty ?? 0, receivableNow(po, l)))
    if (!qtys.some(q => q > 0)) return toast('err', 'Nothing on the note is left to receive on this order.')
    const net = po.lines.reduce((s, l, i) => s + qtys[i]! * (l.netUnit ?? l.cost), 0)
    let kept = false
    const r = await serverAct(async () => {
      const g = await asDraft<{ docNo: string; receipt?: { docNo: string } }>({ docType: 'grn', over: true, form: { from: 'po', fromId: po.id, review: { qty: Object.fromEntries(qtys.map((q, i) => [String(i + 1), q])), cost: {}, note: x.dnNo }, lots: {}, extra: [] },
        summary: { party: d.suppliers.find(s => s.id === po.supplierId)?.name ?? '', amount: net, date: today(), text: [po.no, x.dnNo, po.lines.map((l, i) => qtys[i]! > 0 ? `${qtys[i]} × ${l.sku}` : '').filter(Boolean).join(', ')].filter(Boolean).join(' · ') } }, () => receivePOOnServer(po.id, today(), qtys, undefined, { deliveryNote: x.dnNo }))
      kept = true; return g
    }, g => `Goods received (${g.receipt?.docNo ?? g.docNo}).`)
    if (kept) finish(r ? tf('Received as {no}.', { no: r.receipt?.docNo ?? r.docNo }) : 'Saved as a draft goods receipt. Submit it to receive the goods.')
  }
  const addEmployee = async (x: EidDraft) => {
    if (!x.name.value.trim()) return toast('err', 'Enter the name as on the card.')
    if (!eidValid(x.idNo.value)) return toast('err', 'Enter a valid Emirates ID number (784-YYYY-NNNNNNN-C).')
    if (!emp.designation.trim()) return toast('err', 'Enter the job title.')
    if (!(Number(emp.basic) > 0)) return toast('err', 'Enter the basic salary.')
    const r = await serverAct(async () => {
      if ((await employeesOnServer('all')).rows.some(e => e.eidNo.replace(/\D/g, '') === x.idNo.value.replace(/\D/g, ''))) throw new PostingError('An employee with this Emirates ID is already on file.')
      return createEmployeeOnServer({ name: x.name.value.trim(), nationality: x.nationality.value, department: emp.department, designation: emp.designation.trim(), branchId: emp.branchId, joinDate: today(), email: '', phone: '', basic: String(Number(emp.basic)), housing: '0', transport: '0', other: '0',
        visaType: 'Employment', visaExpiry: null, eidNo: x.idNo.value, eidExpiry: x.expiry.value || null, passportNo: '', passportExpiry: null, laborCardNo: '', payMethod: 'cash', bankName: '', iban: '', routingCode: '', leaveBalance: 0, userId: null, docsLater: true })
    }, r => tf('Employee {no} added from the Emirates ID.', { no: r.empNo }))
    if (r) { finish(tf('Added as {no}, joining today and paid in cash. Add the bank, labour card, and visa and passport expiry on the employee.', { no: r.empNo })); navigate({ module: 'hr', page: 'employees' }); openDrawer({ kind: 'employee', id: r.id }) }
  }
  const finish = (msg: string) => { setDraft(null); setText(''); setNote(msg) }

  return (
    <div id="ai-doc"><Section title={<span><FileScan size={16} aria-hidden /> {tr('Read a document')} <AiBadge /></span>}>
      <p className="small muted">{tr('Upload or snap a supplier tax invoice, a delivery note or an Emirates ID. The fields are filled in for you to check; amber fields need a look. Nothing posts until you press the button.')}</p>
      {bills && <p><Btn variant="primary" icon={<FileScan size={16} />} onClick={() => openDrawer({ kind: 'bill-new' })} data-testid="doc-supplier-bill">Read a supplier bill</Btn></p>}
      <div className="inline-form">
        {list.map(s => <Btn key={s.id} onClick={() => { setText(s.text); setPreview(null); read(s.text) }} data-testid={`doc-sample-${s.id}`}>{s.label}</Btn>)}
        <label className="btn"><Upload size={15} aria-hidden /> {tr('Upload or take a photo')}<input type="file" accept="image/*,.pdf,.txt" capture="environment" hidden onChange={e => onFile(e.target.files?.[0])} data-testid="doc-file" /></label>
      </div>
      {preview && <img src={preview} alt={tAttr('Uploaded document')} className="doc-preview" />}
      <div className="doc-read">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={8} placeholder={tAttr('…or paste the document text here')} aria-label={tAttr('Document text')} data-testid="doc-text" />
        <div>
          {text && !draft && <Btn variant="primary" onClick={() => read(text)} data-testid="doc-read">Read</Btn>}
          {note && <p className="small muted" data-testid="doc-note">{note}</p>}
          {draft?.kind === 'bill' && <div className="form-grid" data-testid="doc-draft-bill">
            <Field label="Supplier"><MasterSelect kind="supplier" newOnServer className={sureCls(draft.supplierId.sure)} value={draft.supplierId.value} onChange={v => set<BillDraft>({ supplierId: { value: v, sure: true } })} testid="docb-supplier"><option value="">{tr('Choose…')}</option>{d.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect></Field>
            <Field label="Supplier invoice no."><input className={sureCls(draft.supplierRef.sure)} value={draft.supplierRef.value} onChange={e => set<BillDraft>({ supplierRef: { value: e.target.value, sure: true } })} data-testid="docb-ref" /></Field>
            <Field label="Invoice date"><input type="date" className={sureCls(draft.date.sure)} value={draft.date.value} onChange={e => set<BillDraft>({ date: { value: e.target.value, sure: true } })} /></Field>
            <Field label="Net"><input className={sureCls(draft.net.sure)} value={String(draft.net.value)} onChange={e => set<BillDraft>({ net: { value: Number(e.target.value) || 0, sure: true } })} inputMode="decimal" data-testid="docb-net" /></Field>
            <Field label="VAT"><input className={sureCls(draft.vat.sure)} value={String(draft.vat.value)} readOnly /></Field>
            <Field label="Total"><input className={sureCls(draft.total.sure)} value={String(draft.total.value)} readOnly data-testid="docb-total" /></Field>
            {draft.poId.value ? <Field label="Purchase order"><input value={d.pos.find(p => p.id === draft.poId.value)?.no ?? ''} readOnly /></Field>
              : <Field label="Expense account"><MasterSelect kind="account" newOnServer className={sureCls(draft.account.sure)} value={draft.account.value} onChange={v => set<BillDraft>({ account: { value: v, sure: true } })} testid="docb-account">{d.accounts.filter(a => a.type === 'Expense' && !a.system).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>}
            <Field label="Description" wide><input value={draft.memo} onChange={e => set<BillDraft>({ memo: e.target.value })} /></Field>
          </div>}
          {draft?.kind === 'delivery' && <div data-testid="doc-draft-delivery">
            <div className="form-grid">
              <Field label="Supplier"><input className={sureCls(draft.supplierId.sure)} value={d.suppliers.find(s => s.id === draft.supplierId.value)?.name ?? ''} readOnly /></Field>
              <Field label="Purchase order"><WrapSelect className={sureCls(draft.poId.sure)} value={draft.poId.value} onChange={e => setDraft(readDelivery(d, text, e.target.value || undefined))} data-long-name=""><option value="">{tr('Choose…')}</option>{d.pos.filter(p => p.status !== 'Received' && !p.cancelled && (!server || p.status !== 'Awaiting approval')).map(p => <option key={p.id} value={p.id}>{p.no} · {d.suppliers.find(s => s.id === p.supplierId)?.name}</option>)}</WrapSelect></Field>
              <Field label="Supplier note no."><input value={draft.dnNo} readOnly /></Field>
            </div>
            <DataTable compact cols={[{ key: 'sku', label: 'Item' }, { key: 'text', label: 'Line on the note' }, { key: 'qty', label: 'Delivered', type: 'qty' }, { key: 'left', label: 'Left on PO', type: 'qty' }, { key: 'ok', label: '', noSort: true, render: r => r.ok ? <Badge tone="green">Matches</Badge> : <Badge tone="amber">Check</Badge> }]}
              rows={draft.lines.map(l => ({ _id: l.sku, sku: l.sku, text: l.text, qty: l.qty, left: l.left, ok: l.sure }))} />
          </div>}
          {draft?.kind === 'eid' && <div className="form-grid" data-testid="doc-draft-eid">
            <Field label="Name"><input className={sureCls(draft.name.sure)} value={draft.name.value} onChange={e => set<EidDraft>({ name: { value: e.target.value, sure: true } })} data-testid="doce-name" /></Field>
            <Field label="Emirates ID"><input className={sureCls(draft.idNo.sure)} value={draft.idNo.value} onChange={e => set<EidDraft>({ idNo: { value: e.target.value, sure: true } })} data-testid="doce-id" /></Field>
            <Field label="Nationality"><input className={sureCls(draft.nationality.sure)} value={draft.nationality.value} onChange={e => set<EidDraft>({ nationality: { value: e.target.value, sure: true } })} /></Field>
            <Field label="Date of birth"><input value={draft.dob.value ? fmtDate(draft.dob.value) : ''} readOnly /></Field>
            <Field label="ID expiry"><input className={sureCls(draft.expiry.sure)} value={draft.expiry.value ? fmtDate(draft.expiry.value) : ''} readOnly /></Field>
            <Field label="Job title"><input value={emp.designation} onChange={e => setEmp({ ...emp, designation: e.target.value })} placeholder={tAttr('Not on the card')} data-testid="doce-title" /></Field>
            <Field label="Department"><input value={emp.department} onChange={e => setEmp({ ...emp, department: e.target.value })} /></Field>
            <Field label="Branch"><select value={emp.branchId} onChange={e => setEmp({ ...emp, branchId: e.target.value })}>{(server ? branches : d.branches).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Basic salary"><input value={emp.basic} onChange={e => setEmp({ ...emp, basic: e.target.value })} inputMode="decimal" data-testid="doce-basic" /></Field>
          </div>}
          {draft && draft.checks.length > 0 && <ul className="doc-checks" data-testid="doc-checks">{draft.checks.map((c, i) => <li key={i}><AlertTriangle size={14} aria-hidden /> {c}</li>)}</ul>}
          {draft && <div className="inline-form">
            {draft.kind === 'bill' && <Btn variant="primary" disabled={busy} onClick={() => { if (server) { void bookBill(draft); return } let no = ''; if (act(dd => { no = postBillDraft(dd, draft, user.id).no }, 'Bill booked from the document.')) done(`Booked as ${no}.`, 'finance', 'bills') }} data-testid="doc-post">Book the bill</Btn>}
            {draft.kind === 'delivery' && <Btn variant="primary" disabled={busy} onClick={() => { if (server) { void receiveGoods(draft); return } let no = ''; if (act(dd => { no = postDeliveryDraft(dd, draft, user.id).no }, 'Goods received from the delivery note.')) done(`Received as ${no}.`, 'procurement', 'receipts') }} data-testid="doc-post">Receive the goods</Btn>}
            {draft.kind === 'eid' && <Btn variant="primary" disabled={busy} onClick={() => { if (server) { void addEmployee(draft); return } let no = ''; if (act(dd => { no = addEmployeeFromEid(dd, draft, { designation: emp.designation, department: emp.department, branchId: emp.branchId, basic: Number(emp.basic) }, user.id).no }, 'Employee added from the Emirates ID.')) done(`Added as ${no}.`, 'hr', 'employees') }} data-testid="doc-post">Add the employee</Btn>}
            <Btn onClick={() => setDraft(null)}>Discard</Btn>
          </div>}
        </div>
      </div>
    </Section></div>
  )
}

/* ---------------- drawing take-off (estimates) ---------------- */
export function DrawingTakeoff({ estimateId, save }: { estimateId: string; save?: (fn: (dd: Data) => unknown, ok?: string) => Promise<boolean> }) {
  const { act, user, busy, markDemo } = useApp()
  const [name, setName] = useState('')
  const [model, setModel] = useState<DxfModel | null>(null)
  const [err, setErr] = useState('')
  const load = (t: string, n: string) => { try { setModel(parseDxf(t)); setName(n); setErr('') } catch (e) { setModel(null); setErr((e as Error).message) } }
  const rows = useMemo(() => (model ? takeoff(model) : []), [model])
  const svg = useMemo(() => {
    if (!model) return null
    const [x0, y0, x1, y1] = model.bounds, w = x1 - x0 || 1, h = y1 - y0 || 1, s = 520 / Math.max(w, h)
    const X = (x: number) => (x - x0) * s + 10, Y = (y: number) => (y1 - y) * s + 10
    const colour = (layer: string, block?: string) => (block ? RULES.find(r => r.by === 'block' && r.match.test(block)) : RULES.find(r => r.by === 'layer' && r.match.test(layer)))?.colour ?? '#94a3b8'
    return <svg viewBox={`0 0 ${w * s + 20} ${h * s + 20}`} className="takeoff-svg" role="img" aria-label={`Drawing ${name}`}>
      {model.runs.map((r, i) => <polyline key={i} points={r.pts.map(p => `${X(p[0])},${Y(p[1])}`).join(' ')} fill="none" stroke={colour(r.layer)} strokeWidth={/WALL/i.test(r.layer) ? 2.5 : 1} strokeDasharray={/CONDUIT/i.test(r.layer) ? '4 3' : undefined} />)}
      {model.inserts.map((p, i) => <circle key={i} cx={X(p.x)} cy={Y(p.y)} r={4} fill={colour(p.layer, p.block)}><title>{p.block}</title></circle>)}
    </svg>
  }, [model, name])
  return (
    <div className="takeoff" data-testid="takeoff">
      <h4 id="ai-takeoff"><Ruler size={15} aria-hidden /> {tr('Take-off from a drawing')} <AiBadge /></h4>
      <p className="small muted">{tr('Load the plan as DXF (exported from AutoCAD, Revit or any MEP tool). Symbols are counted by block name and cable and conduit runs measured by layer, then added as BOQ lines with material and labour.')}</p>
      <div className="inline-form">
        <Btn onClick={() => load(sampleDxf(), 'Villa ground floor, electrical layout E-101')} data-testid="takeoff-sample">Use the sample villa drawing</Btn>
        <label className="btn"><Upload size={15} aria-hidden /> {tr('Load a DXF')}<input type="file" accept=".dxf,.txt" hidden onChange={async e => { const f = e.target.files?.[0]; if (f) load(await f.text(), f.name) }} /></label>
      </div>
      {err && <p className="small" style={{ color: 'var(--red, #c0392b)' }}>{err}</p>}
      {model && <div className="takeoff-body">
        {svg}
        <div>
          <DataTable compact cols={[{ key: 'source', label: 'In the drawing' }, { key: 'qty', label: 'Qty', type: 'num' }, { key: 'unit', label: 'Unit' }, { key: 'line', label: 'BOQ line', render: r => r.line ? String(r.line) : <Badge tone="amber">Not mapped</Badge> }]}
            rows={rows.map(r => ({ _id: r.key, source: r.source, qty: r.qty, unit: r.rule?.unit ?? (r.by === 'layer' ? 'm' : 'No'), line: r.rule?.description ?? '' }))} />
          <Btn variant="primary" disabled={busy} onClick={() => { const fn = (dd: Data) => addTakeoffToEstimate(dd, estimateId, rows, name, user.id), ok = `${rows.filter(r => r.rule).length} BOQ lines added from the drawing.`
            const done = () => { setModel(null); markDemo('ai:takeoff') }
            if (save) void save(fn, ok).then(x => { if (x) done() }); else if (act(fn, ok)) done() }} data-testid="takeoff-add">{tf('Add {n} lines to the BOQ', { n: rows.filter(r => r.rule).length })}</Btn>
        </div>
      </div>}
    </div>
  )
}

/* ---------------- bank matching (shown on Finance › Bank & Cash) ---------------- */
export function BankMatch({ account = '1110' }: { account?: string }) {
  const { idx, act, user, busy, markDemo, can, server, serverAct } = useApp()
  const run = useRun()
  const list = useMemo(() => suggestMatches(idx, account), [idx, account])
  const done = (idx.data.bankFeed ?? []).filter(f => f.matched && (f.account ?? '1110') === account)
  const sure = list.filter(x => (x.best?.kind === 'ledger' || x.best?.kind === 'rule') && x.best.score >= 0.9).length
  const editable = can('finance', 'post')
  const { toast } = useApp()
  const [sample, setSample] = useState<{ name: string; url: string } | null>(null)
  // one set of sample lines per visit, so every format carries the same statement
  const sampleLines = useRef<StatementLine[] | null>(null)
  const bring = async (name: string, bytes: Uint8Array) => {
    let st: ParsedStatement
    try { st = await readStatement(name, bytes) } catch (e) { toast('err', (e as Error).message); return }
    let r = { added: 0, skipped: 0 }
    if (server) {
      await serverAct(() => importFeedOnServer(account, st.lines, st.format, st.skipped), x => `${st.format} statement read${st.account ? ` for ${st.account}` : ''}: ${x.added} new line${x.added === 1 ? '' : 's'}${x.skipped ? `, ${x.skipped} skipped` : ''}. Suggestions are ready.`)
      return
    }
    act(dd => { r = importLines(dd, account, st.lines, st.format, user.id, st.skipped); if (!r.added) throw new PostingError(`${st.format} statement read, but nothing new: ${r.skipped} line${r.skipped === 1 ? ' was' : 's were'} blank or already imported.`) },
      () => `${st.format} statement read${st.account ? ` for ${st.account}` : ''}: ${r.added} new line${r.added === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} skipped` : ''}. Suggestions are ready.`)
  }
  const onFile = async (f?: File) => { if (f) await bring(f.name, new Uint8Array(await f.arrayBuffer())) }
  const trySample = async (fmt: string) => {
    const fm = STATEMENT_FORMATS.find(x => x.id === fmt); if (!fm) return
    const lines = (sampleLines.current ??= sampleStatementLines(idx, account)), iban = 'AE070331234567890123456', opening = idx.data.bankRecs[account]?.statementBalance ?? 0
    const bytes = fm.id === 'MT940' || fm.id === 'MT950' ? new TextEncoder().encode(writeMt94x(fm.id, lines, iban, opening))
      : fm.id.startsWith('camt') ? new TextEncoder().encode(writeCamt(fm.id as 'camt.053', lines, iban, opening))
      : fm.id === 'Excel' ? writeXlsx(lines, iban, opening) : fm.id === 'PDF' ? writePdf(lines, iban, opening) : new TextEncoder().encode(writeCsv(lines, opening))
    const name = `sample-statement-${fm.id.replace(".", "")}.${fm.ext}`
    if (sample) URL.revokeObjectURL(sample.url)
    setSample({ name, url: URL.createObjectURL(new Blob([bytes as BlobPart])) })
    await bring(name, bytes)
  }
  return (
    <Section className="bank-ai" title={<span id="ai-bank"><Landmark size={16} aria-hidden /> {tr('Statement lines and suggested matches')} <AiBadge /></span>}
      actions={editable && <>
        <label className="btn btn-sm"><Upload size={14} aria-hidden /> {tr('Import bank statement')}<input type="file" accept={ACCEPT} hidden onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} data-testid="bank-import" /></label>
        <select className="btn btn-sm" value="" onChange={e => void trySample(e.target.value)} aria-label={tAttr('Try a sample statement')} data-testid="bm-sample"><option value="">{tr('Try a sample file…')}</option>{STATEMENT_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
        {sure > 0 && <Btn size="sm" variant="primary" disabled={busy} onClick={() => { const items = list.filter(x => (x.best?.kind === 'ledger' || x.best?.kind === 'rule') && x.best.score >= 0.9).map(x => ({ lineId: x.line.id, s: x.best! }))
          void run(dd => acceptSure(dd, buildIndex(dd), account, user.id), () => matchFeedOnServer(items), `${sure} sure matches accepted and ticked.`).then(ok => { if (ok) markDemo('ai:bank') }) }} data-testid="bm-accept-sure">{tf('Accept {n} sure matches', { n: sure })}</Btn>}
      </>}>
      {/* one line, with the full explanation folded under "How this works" (UAT 11 Dec: the page was dense with text) */}
      <p className="small muted" data-testid="bm-summary">{tr('Import the statement your bank gives you (CSV, Excel or PDF): each line is paired with a book entry, and accepting ticks it as cleared above.')}{sample && <> {tr('Sample used')}: <a href={sample.url} download={sample.name} data-testid="bm-sample-download">{sample.name}</a>.</>}</p>
      <details className="how-toggle" data-testid="bm-how"><summary>{tr('How this works')}</summary>
        <p className="small muted">{tr("Each line from the bank is paired with a book entry by amount, date and the words in the narrative. A line with nothing in the books gets a proposed entry: record the customer's transfer against the invoice it quotes, or book the bank charge. Accepting ticks the entry as cleared in the reconciliation above.")}</p>
        <p className="small muted" data-testid="bm-formats">{tr('Import the statement file your bank gives you: CSV, Excel or PDF. The files banks send between systems are read too (SWIFT MT940 and MT950, ISO 20022 camt).')} {tr(SERVER ? 'PDFs that hold real text are read here; a scanned or photographed PDF cannot be read, so ask the bank for the CSV or Excel version.' : 'PDFs that hold real text are read here; a scanned or photographed PDF needs the AI document reader, which runs in production, not in this demo.')}</p>
      </details>
      <div data-testid="bank-match"><DataTable compact cols={[
        { key: 'narrative', label: 'Bank narrative' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'amount', label: 'Amount', type: 'aed' },
        { key: 'sug', label: 'Suggestion', render: r => r.kind ? <span><Badge tone={r.kind === 'ledger' ? 'green' : 'blue'}>{tr(r.kind === 'ledger' ? 'Match' : r.kind === 'receipt' ? 'Record receipt' : r.kind === 'rule' ? 'Book by rule' : 'Book charge')}</Badge> <b>{String(r.doc)}</b> <span className="small muted bm-why">{String(r.why)}</span></span> : <span className="muted small">{tr('No suggestion; tick the book entry below by hand')}</span> },
        { key: 'score', label: 'How sure', render: r => r.kind ? `${Math.round(Number(r.score) * 100)}%` : '' },
        { key: 'go', label: '', noSort: true, render: r => r.kind && editable ? <button className="link small" disabled={busy} onClick={() => { const x = list.find(l => l.line.id === r._id)!; void run(dd => acceptMatch(dd, x.line.id, x.best!, user.id), () => matchFeedOnServer([{ lineId: x.line.id, s: x.best! }]), x.best!.kind === 'ledger' ? 'Matched and ticked as cleared.' : x.best!.kind === 'receipt' ? 'Receipt recorded and ticked as cleared.' : x.best!.kind === 'rule' ? 'Booked by the rule and ticked as cleared.' : 'Bank charge booked and ticked as cleared.').then(ok => { if (ok) markDemo('ai:bank') }) }} data-testid={`bm-accept-${r.i}`}>{r.kind === 'ledger' ? 'Accept' : 'Record and match'}</button> : null },
      ]} rows={list.map((x, i) => ({ _id: x.line.id, i, date: x.line.date, narrative: x.line.narrative, amount: x.line.amount, kind: x.best?.kind ?? '', doc: x.best?.docNo ?? '', why: x.best?.why ?? '', score: x.best?.score ?? 0 }))} empty={(idx.data.bankFeed ?? []).some(f => (f.account ?? '1110') === account) ? 'Every statement line is matched.' : 'No statement lines yet for this account. Import the bank statement file.'} /></div>
      {done.length > 0 && <p className="small muted"><CheckCircle2 size={13} aria-hidden /> {tf('{n} matched', { n: done.length })}: {done.map(f => f.matched!.docNo).join(', ')}</p>}
    </Section>
  )
}

/** Short pointer on PROfixs Assist: the matching itself lives on the bank screen. */
export function BankMatchLink() {
  const { idx, navigate } = useApp()
  const n = useMemo(() => suggestMatches(idx).filter(x => x.best).length, [idx])
  return (
    <Section title={<span id="ai-bank"><Landmark size={16} aria-hidden /> {tr('Bank matching')} <AiBadge /></span>}>
      <p className="small">{n ? tf(n > 1 ? '{n} bank statement lines have a suggested match or entry waiting.' : '{n} bank statement line has a suggested match or entry waiting.', { n }) : tr('Every statement line is matched.')} {tr('Matching sits with the reconciliation on Finance › Bank & Cash.')}</p>
      <Btn onClick={() => { focusNext('ai-bank'); navigate({ module: 'finance', page: 'bank' }) }} data-testid="assist-bank-link">Open bank reconciliation</Btn>
    </Section>
  )
}

/* ---------------- 13-week cash flow ---------------- */
export function CashForecast() {
  const { idx } = useApp()
  const f = useMemo(() => cashForecast(idx), [idx])
  const [open, setOpen] = useState<number | null>(null)
  const max = Math.max(...f.weeks.map(w => Math.max(w.inflow, w.outflow)), 1)
  const top = Math.max(...f.weeks.map(w => w.closing), f.opening, 1), bot = Math.min(0, ...f.weeks.map(w => w.closing))
  const H = 160, bw = 34, gap = 14, W = f.weeks.length * (bw + gap)
  const yb = (v: number) => H - (v / max) * (H - 20)
  const yl = (v: number) => H - ((v - bot) / (top - bot || 1)) * (H - 20)
  return (
    <Section title={<span id="ai-cash"><LineChart size={16} aria-hidden /> {tr('Cash flow, next 13 weeks')} <AiBadge /></span>}>
      <p className="small muted">{tf('From {amount} in bank and cash today: customer invoices on the day each customer usually pays, cheques on their dates, supplier bills when due, salaries on the 28th and the VAT return.', { amount: fmtAED(f.opening) })}</p>
      <div className="kpis kpis-4">
        <div className="cf-k"><span>{tr('Money in')}</span><b>{fmtAEDShort(f.totalIn)}</b></div>
        <div className="cf-k"><span>{tr('Money out')}</span><b>{fmtAEDShort(f.totalOut)}</b></div>
        <div className="cf-k"><span>{tr('Lowest point')}</span><b data-testid="cf-low" className={cx(f.low.closing < 0 && 'neg')}>{fmtAEDShort(f.low.closing)}</b><span className="small muted">{tf('week of {date}', { date: fmtDate(f.low.start) })}</span></div>
        <div className="cf-k"><span>{tr('In 13 weeks')}</span><b data-testid="cf-end">{fmtAEDShort(f.end)}</b></div>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="cf-chart" data-testid="cf-chart" role="img" aria-label={tAttr('Weekly money in and out with the running balance')}>
        {f.weeks.map((w, i) => { const x = i * (bw + gap); return <g key={i} onClick={() => setOpen(open === i ? null : i)} style={{ cursor: 'pointer' }}>
          <rect x={x} y={yb(w.inflow)} width={bw / 2 - 1} height={H - yb(w.inflow)} fill="#0d9488" rx={2}><title>{tr('In')} {fmtAED(w.inflow)}</title></rect>
          <rect x={x + bw / 2} y={yb(w.outflow)} width={bw / 2 - 1} height={H - yb(w.outflow)} fill="#f59e0b" rx={2}><title>{tr('Out')} {fmtAED(w.outflow)}</title></rect>
          <text x={x + bw / 2} y={H + 13} fontSize="9" textAnchor="middle" fill="currentColor">{fmtDate(w.start).slice(0, 6)}</text></g> })}
        <polyline points={f.weeks.map((w, i) => `${i * (bw + gap) + bw / 2},${yl(w.closing)}`).join(' ')} fill="none" stroke="var(--navy, #1e3a8a)" strokeWidth={2} />
        {f.weeks.map((w, i) => <circle key={i} cx={i * (bw + gap) + bw / 2} cy={yl(w.closing)} r={3} fill="var(--navy, #1e3a8a)"><title>{tr('Balance')} {fmtAED(w.closing)}</title></circle>)}
      </svg>
      <p className="small muted">{tr('Bars: money in (green) and out (amber) each week. Line: the balance. Click a week for what is in it.')}</p>
      {open !== null && <div data-testid="cf-week"><DataTable compact cols={[{ key: 'label', label: tf('Week of {date}', { date: fmtDate(f.weeks[open].start) }) }, { key: 'in', label: 'In', type: 'aed', total: true }, { key: 'out', label: 'Out', type: 'aed', total: true }]}
        rows={f.weeks[open].items.sort((a, b) => b.amount - a.amount).map((x, i) => ({ _id: String(i), label: x.label, in: x.kind === 'in' ? x.amount : 0, out: x.kind === 'out' ? x.amount : 0 }))} /></div>}
    </Section>
  )
}

/* ---------------- AI highlights on the home dashboard ---------------- */
export function AiHighlights() {
  const { idx, navigate, can } = useApp()
  const inds = industriesOf(idx.data.company)
  const has = (...x: string[]) => x.some(i => (inds as string[]).includes(i))
  const all = [
    { id: 'ai-doc', title: 'Read a document', sub: 'Supplier bill, delivery note or Emirates ID into a draft', page: 'assist', show: true },
    { id: 'ai-ask', title: 'Tell it what to do', sub: '"Create a quote for Corniche with last month\'s prices"', page: 'assist', show: true },
    { id: 'ai-takeoff', title: 'Drawing take-off', sub: 'MEP plan to BOQ: points counted, cable measured', page: 'estimates', show: has('contracting') },
    { id: 'ai-bank', title: 'Bank matching', sub: 'Each bank line matched or a fix suggested', page: 'bank', show: true },
    { id: 'ai-cash', title: 'Cash in 13 weeks', sub: 'Receivables, cheques, bills, salaries, VAT', page: 'assist', show: true },
    { id: 'ai-forecast', title: 'Demand forecast', sub: 'What to reorder before it runs out', page: 'assist', show: has('trading', 'retail', 'manufacturing', 'contracting') },
    { id: 'ai-projects', title: 'Project cost at completion', sub: 'Earned value flags jobs going over', page: 'assist', show: has('services', 'contracting') },
    { id: 'ai-checks', title: 'Checks on the books', sub: 'Duplicate bills and unusual entries', page: 'assist', show: true },
  ].filter(x => x.show && (x.page !== 'estimates' || can('projects', 'view')) && (x.page !== 'bank' || can('finance', 'view')))
  return (
    <section className="ai-highlights" data-testid="ai-highlights" aria-label={tAttr('AI highlights')}>
      <div className="aih-head"><AiBadge label={tr('AI highlights')} /><span className="small muted">{tf('Built in and chosen for {what}. Click one to see it.', { what: inds.length ? INDUSTRIES.filter(i => inds.includes(i.id)).map(i => getLang() === 'ar' ? tr(i.name) : i.name.toLowerCase()).join(getLang() === 'ar' ? '، ' : ' and ') : tr('your business') })}</span></div>
      <div className="aih-list">{all.map(x => <button key={x.id} className="aih-item" onClick={() => { focusNext(x.id); navigate(x.page === 'estimates' ? { module: 'projects', page: 'estimates' } : x.page === 'bank' ? { module: 'finance', page: 'bank' } : { module: 'reports', page: 'assist' }) }} data-testid={`aih-${x.id}`}>
        <b>{tr(x.title)}</b><span className="small muted">{tr(x.sub)}</span></button>)}</div>
    </section>
  )
}
