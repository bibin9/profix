import { useReading } from '../lib/useReading'
import { DocNotes, NotesButton, useNoteCounts } from '../components/DocNotes'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { RelatedDocs } from '../drawers/Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ItemLink } from '../components/ProfileLink'
import { tStatus, t as tx, tf, tAttr } from '../lib/i18n'
import { CustomDates } from '../components/CustomDates'
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { printView } from '../lib/printDoc'
import { materialRequestView, rfqView } from '../lib/officePaper'
import { Eye, ArrowLeftRight, Award, Check, FileCheck2, FileSearch, Landmark, Plus, ShieldCheck, Ship, Tag, Trophy, Truck, Wallet, X, AlarmClock, Send, Pencil } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  materialRequestsOnServer, materialRequestOnServer, createMrOnServer, decideMrOnServer, mrTransferOnServer, mrRfqOnServer, rfqsOnServer, rfqOnServer, createRfqOnServer, rfqOfferOnServer, awardRfqOnServer, cancelRfqOnServer, updateMrOnServer, submitMrOnServer, updateRfqOnServer, submitRfqOnServer, draftSaved,
  scorecardsOnServer, lcsOnServer, ApiError, openLcOnServer, lcEditOnServer, lcDocsOnServer, settleLcOnServer, cancelLcOnServer, repayTrOnServer,
  type SMaterialRequest, type SRfq, type SScorecard, type SLc, type STrustReceipt, type SLcBill,
} from '../lib/server'
import { AddSupplierBtn } from '../drawers/Buying'
import { LineEditor, type EditLine, lineDesc, Actions, SaveNeeds } from '../drawers/common'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, StatusBadge, EmptyState, FormCtl, Drawer, DocFacts } from '../components/ui'
import { History } from '../components/Approvals'
import { allowedCurrencies, currencyChoices, rateOn, fmtFx } from '../lib/currency'
import { addDays, cx, daysBetween, showForm, round2, fmtAED, fmtAEDShort, fmtDate, today, currencyCode } from '../lib/util'
import { CurrencySelect } from '../components/CurrencySelect'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { takeFocusRfq } from '../lib/rfqAsk'
import { NewSupplierLink } from '../components/NewSupplierLink'
import { useStartTab } from '../lib/startTab'
import { RecordDetails } from '../components/RecordDetails'
import { CopyDoc } from '../components/CopyDoc'
import { ProgressButton } from '../drawers/ProgressPanel'
import { ProcessBox } from '../components/ProcessBox'
import { procOf } from '../lib/process'
import { GradeMark, PartyRating, useSupplierGrades } from '../drawers/PartyRating'

/* Functionality list item 5 on the server: material requests, supplier quotes, letters of credit and supplier
   scorecards. Each list opens its document in a panel on the same screen; each button shows only when the server
   says it is the next step for this user, and goes once the step is done. */

const n = (x: string | number | null | undefined) => Number(x ?? 0)
const q = (x: string | number) => { const v = Number(x); return Number.isInteger(v) ? String(v) : v.toFixed(2) }
/** The request as a page with the company's heading, on the list's panel and on its own panel alike. */
const MrPrint = ({ mr }: { mr: SMaterialRequest }) => { const { idx } = useApp(); return <Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, materialRequestView({ no: mr.docNo, date: mr.date, neededBy: mr.neededBy, whName: mr.whName, purpose: mr.purpose, by: mr.requestedByName ?? '', status: mr.status, lines: mr.lines.map(l => ({ sku: l.sku, qty: n(l.qty), desc: l.description })) }))} data-testid="mr-print">{tx('Preview / PDF')}</Btn> }
const useWhs = () => { const { idx, branchesAllowed } = useApp(); return idx.data.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId)) }
const SupplierChips = ({ value, onChange, testid }: { value: string[]; onChange: (v: string[]) => void; testid?: string }) => {
  const { idx } = useApp()
  const grades = useSupplierGrades()
  return <div className="chips" data-testid={testid}>{idx.data.suppliers.filter(s => !s.internal).map(s => <label key={s.id} className="check"><input type="checkbox" checked={value.includes(s.id)} onChange={e => onChange(e.target.checked ? [...value, s.id] : value.filter(x => x !== s.id))} data-testid={testid ? `${testid}-${s.id}` : undefined} /> {s.name}<GradeMark card={grades.get(s.id)} /></label>)}<NewSupplierLink onAdd={id => onChange(value.includes(id) ? value : [...value, id])} testid={testid ? `${testid}-new` : undefined} /></div>
}

/* ---------------- material requests ---------------- */
type MrForm = { wh: string; neededBy: string; purpose: string; lines: EditLine[]; editId?: string; editNo?: string; version?: number }
const formOf = (mr: SMaterialRequest): MrForm => ({ wh: mr.wh, neededBy: mr.neededBy < today() ? today() : mr.neededBy, purpose: mr.purpose, lines: mr.lines.map(l => ({ sku: l.sku, qty: n(l.qty), ...lineDesc({ desc: l.description }) })), editId: mr.id, editNo: mr.docNo, version: mr.version })
function useBlankMr() {
  const { prefs } = useApp(), whs = useWhs()
  return (): MrForm => ({ wh: prefs.warehouse !== 'all' && whs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : whs[0]?.id ?? '', neededBy: addDays(today(), 5), purpose: '', lines: [] })
}
/** The request being written or changed: on its list, and in its own panel. */
function MrFields({ form, setForm, onSaved, own }: { /** the title of a panel of its own, with Save, Reset and Cancel at its foot (28 Dec, Copy) */ own?: string; form: MrForm; setForm: Dispatch<SetStateAction<MrForm | null>>; onSaved: (r: SMaterialRequest) => void }) {
  const { busy, serverAct } = useApp()
  const whs = useWhs(), blank = useBlankMr()
  const save = () => void serverAct(() => { const b = { wh: form.wh, neededBy: form.neededBy, purpose: form.purpose, lines: form.lines.map(l => ({ sku: l.sku, qty: l.qty, ...lineDesc(l) })) }
    return form.editId ? updateMrOnServer(form.editId, { ...b, version: form.version ?? 1 }) : createMrOnServer({ ...b, draft: true }) }, r => form.editId ? `${r.docNo} changed. It is still a draft.` : draftSaved(r, r.docNo, `${r.docNo} saved as a draft. Submit it to send it for approval.`, `${r.docNo} saved and submitted for approval.`))
    .then(r => { if (r) onSaved(r) })
  const fields = <>
        <div className="form-grid">
          <Field label="Needed at"><MasterSelect kind="warehouse" value={form.wh} onChange={v => setForm(x => x && ({ ...x, wh: v }))} testid="mr-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <Field label="Needed by"><input type="date" value={form.neededBy} min={today()} onChange={e => setForm({ ...form, neededBy: e.target.value })} data-testid="mr-needed" /></Field>
          <Field label="What for?" wide><input value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} placeholder={tAttr('e.g. Site stock for Al Qasimia school fit-out')} data-testid="mr-purpose" /></Field>
        </div>
        <LineEditor wh={form.wh} side="stock" lines={form.lines} onChange={lines => setForm({ ...form, lines })} />
  </>, noLine = !form.lines.some(l => l.sku && l.qty > 0), saveBtn = <><SaveNeeds needs={[noLine && 'an item line']} /><Btn variant="primary" disabled={busy || noLine} onClick={save} data-testid="mr-save">Save</Btn></>
  if (own) return <Drawer wide title={own} footer={<Actions>{saveBtn}</Actions>}>{fields}</Drawer>
  return <>{fields}
        <div className="inline-form">{saveBtn}{form.editId ? <Btn onClick={() => setForm(null)} data-testid="mr-edit-cancel">Cancel</Btn> : <FormCtl dirty={JSON.stringify(form) !== JSON.stringify(blank())} onReset={() => setForm(blank())} onCancel={() => setForm(null)} />}</div>
  </>
}
function MrFacts({ mr }: { mr: SMaterialRequest }) {
  return <DocFacts items={[['What for?', mr.purpose], ['Needed at', mr.whName], ['Needed by', fmtDate(mr.neededBy)], ['Requested by', mr.requestedByName ?? ''], ['Requested on', fmtDate(mr.date)],
            !!mr.decidedByName && [mr.status === 'Rejected' ? 'Rejected by' : 'Approved by', `${mr.decidedByName}${mr.decideNote ? `: ${mr.decideNote}` : ''}`]]} />
}
/** What a request holds and its next steps: the same on its list and in the panel that opens it from anywhere else. */
const EditBtn = ({ onClick, testid }: { onClick: () => void; testid: string }) => { const { busy } = useApp(); return <Btn icon={<Pencil size={16} />} disabled={busy} onClick={onClick} data-testid={testid}>Edit</Btn> }
function MrBody({ mr, after, inPanel }: { /** the side panel shows the details in its own strip */ inPanel?: boolean; mr: SMaterialRequest; after: () => void }) {
  const { busy, serverAct } = useApp()
  const [note, setNote] = useState('')
  const [sups, setSups] = useState<string[]>([])
  const done = (r: SMaterialRequest | undefined) => { if (r) { after(); setNote('') } }
  // while it is a draft, Approve and Reject are those of the approval rule and stand in its box; afterwards they are the buyers'
  const draft = mr.status === 'Draft'
  return (
        <div data-testid="mr-panel">
          {!inPanel && <MrFacts mr={mr} />}
          {draft && <ProcessBox docType="material_request" id={mr.id} no={mr.docNo} {...procOf(mr)} />}
          <table className="dt line-cards"><thead><tr><th>Item</th><ItemHeads /><th className="num">Requested</th><th className="num">By transfer</th><th className="num">By purchase</th><th className="num">Still open</th>{mr.plan.length > 0 && <th>Suggestion</th>}</tr></thead>
            <tbody>{mr.lines.map(l => { const p = mr.plan.find(x => x.sku === l.sku); return <tr key={l.lineNo}><td className="lc-item"><ItemLink sku={l.sku} bold /> <span className="muted">{l.name}</span></td><ItemCols sku={l.sku} desc={l.description} /><td className="num" data-label={tx('Requested')}>{q(l.qty)}</td><td className="num" data-label={tx('By transfer')}>{n(l.viaTransfer) ? q(l.viaTransfer) : ''}</td><td className="num" data-label={tx('By purchase')}>{n(l.viaPurchase) ? q(l.viaPurchase) : ''}</td><td className="num" data-label={tx('Still open')}><b>{q(l.open)}</b></td>
              {mr.plan.length > 0 && <td className="small lc-info" data-label={tx('Suggestion')} data-testid={`mr-plan-${l.sku}`}>{p ? <>{n(p.transfer) > 0 && <span>Move <b>{q(p.transfer)}</b> from {p.fromName}. </span>}{n(p.buy) > 0 && <span>Buy <b>{q(p.buy)}</b>.</span>}{n(p.onOrder) > 0 && <div className="bad-text" data-testid={`mr-on-order-${l.sku}`}>Already on order for {mr.whName}: <b>{q(p.onOrder ?? '0')}</b> ({p.onOrderPOs?.join(', ')}).</div>}</> : <span className="muted">Covered</span>}</td>}</tr> })}</tbody></table>
          {(mr.transfers.length > 0 || mr.rfqs.length > 0) && <p className="small" data-testid="mr-links">{mr.transfers.map(t => <span key={t.id}>Transfer {t.docNo} ({t.status}) · </span>)}{mr.rfqs.map(r => <span key={r.id}>Quotes {r.docNo} ({r.status}) · </span>)}</p>}
          {mr.actions.includes('rfq') && <Field label="Suppliers to ask for quotes" wide><SupplierChips value={sups} onChange={setSups} testid="mr-sups" /></Field>}
          {(draft ? ['submit'] : mr.actions).some(a => mr.actions.includes(a)) && <div className="inline-form doc-acts">
            {mr.actions.includes('submit') && <Btn variant="primary" icon={<Send size={16} />} disabled={busy} onClick={() => void serverAct(() => submitMrOnServer(mr.id), r => r.approval?.status === 'pending' ? `${r.docNo} sent for approval. ${r.approval.message}.` : `${r.docNo} submitted and sent for approval.`).then(done)} data-testid="mr-submit">Submit</Btn>}
            {!draft && mr.actions.includes('approve') && <Btn variant="primary" icon={<Check size={16} />} disabled={busy} onClick={() => void serverAct(() => decideMrOnServer(mr.id, 'approve', note), `${mr.docNo} approved.`).then(done)} data-testid="mr-approve">Approve</Btn>}
            {!draft && mr.actions.includes('reject') && <><input className="inline-reason" value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Reason, needed to reject')} aria-label={tAttr('Reason')} data-testid="mr-note" />
              <Btn variant="ghost" icon={<X size={15} />} disabled={busy || note.trim().length < 3} onClick={() => void serverAct(() => decideMrOnServer(mr.id, 'reject', note), `${mr.docNo} rejected.`).then(done)} data-testid="mr-reject">Reject</Btn></>}
            {mr.actions.includes('transfer') && <Btn variant="primary" icon={<ArrowLeftRight size={16} />} disabled={busy} onClick={() => void serverAct(() => mrTransferOnServer(mr.id), r => `Draft transfer ${r.made.join(', ')} raised. Dispatch it from Transfers.`).then(done)} data-testid="mr-transfer">Transfer what's spare</Btn>}
            {mr.actions.includes('rfq') && <Btn variant={mr.actions.includes('transfer') ? 'default' : 'primary'} icon={<FileSearch size={16} />} disabled={busy || sups.length < 2} onClick={() => void serverAct(() => mrRfqOnServer(mr.id, sups), r => `Request for quotation ${r.rfq.docNo} sent to ${r.rfq.supplierIds.length} suppliers.`).then(r => { if (r) after() })} data-testid="mr-rfq">Request quotes for the rest</Btn>}
          </div>}
        </div>
  )
}
/** A request opened from My Tasks, search or another document, in place. */
export function ServerMRView({ id }: { id: string }) {
  const { idx } = useApp()
  const [mr, setMr] = useState<SMaterialRequest | null>(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState<MrForm | null>(null)
  const load = () => materialRequestOnServer(id).then(r => { setMr(r); setErr('') }, e => setErr((e as Error).message))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [id, idx.data])
  if (!mr) return <Drawer title="Material request"><p className={err ? 'ps-problems' : 'muted'}>{err || tx('Loading…')}</p></Drawer>
  return <Drawer wide del={{ type: 'material_request', id: mr.id }} edit={!form && mr.actions.includes('edit') && <EditBtn onClick={() => setForm(formOf(mr))} testid="mr-edit" />} title={<>{mr.docNo} <StatusBadge status={mr.status} /></>} top={<><MrPrint mr={mr} /><ProgressButton of={{ type: 'material_request', id: mr.id }} testid="mr-progress" /></>} head={<MrFacts mr={mr} />}>
    {form ? <Section gridKeys title={`Change ${mr.docNo}`} actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}><MrFields form={form} setForm={setForm} onSaved={r => { setForm(null); setMr(r) }} /></Section>
      : <MrBody inPanel mr={mr} after={() => void load()} />}
    <RelatedDocs type="mr" id={mr.id} />
    <DocNotes kind="material_request" id={mr.id} />
    <RecordDetails ledger={false}><History docId={mr.id} kind="material_request" /></RecordDetails>
  </Drawer>
}
/** 28 Dec: Copy on a request opens this: a new one with its lines, saved as a draft of its own. 31 Dec: so does New material
 *  request on the Create menu and the Purchase home, which opened a form that could not be saved. */
export function ServerMRCopy({ start = {} }: { start?: Record<string, unknown> }) {
  const { openDrawer, closeDrawer } = useApp()
  const blank = useBlankMr()
  const f = start as Partial<{ wh: string; purpose: string; lines: EditLine[] }>
  const [form, setForm] = useState<MrForm | null>(() => { const b = blank(); return { ...b, wh: f.wh ?? b.wh, purpose: f.purpose ?? '', lines: f.lines ?? [] } })
  return form && <MrFields form={form} setForm={x => { const to = typeof x === 'function' ? x(form) : x; if (to) setForm(to); else closeDrawer() }} own="New material request" onSaved={r => openDrawer({ kind: 'mr', id: r.id }, true)} />
}
const MR_TABS = ['Draft', 'Open', 'Awaiting approval', 'Fulfilled', 'Rejected', 'All']
const RFQ_TABS = ['Draft', 'Open', 'Awarded', 'Cancelled', 'All']
export function ServerMaterialRequestsPage() {
  const { idx } = useApp()
  const [data, setData] = useState<{ rows: SMaterialRequest[]; canCreate: boolean } | null>(null)
  useReading(data === null)
  const [open, setOpen] = useState<string | null>(null)
  // editId: the draft being changed (20 Dec, client: Save keeps a draft, Edit changes it, Submit sends it for approval)
  const [form, setForm] = useState<MrForm | null>(null)
  const blank = useBlankMr()
  const reload = () => materialRequestsOnServer().then(setData, () => setData({ rows: [], canCreate: false }))
  useEffect(() => { void reload() }, [idx.data])
  const rows = data?.rows ?? []
  const isOpen = (s: string) => ['Awaiting approval', 'Approved', 'Partly fulfilled'].includes(s)
  const inTab = (tb: string, s: string) => tb === 'All' || (tb === 'Open' ? isOpen(s) : s === tb)
  // opens on Open, or on the first tab with requests when Open is empty (UAT review 11 Dec)
  const [tab, setTab] = useStartTab('Open', MR_TABS, tb => rows.filter(m => inTab(tb, m.status)).length)
  const shown = rows.filter(m => inTab(tab, m.status))
  const mr = rows.find(m => m.id === open)
  return (
    <div>
      <PageHeader title="Material Requests" subtitle={<span className="muted">Branches and sites ask for items. Once approved, fill them from a warehouse with spare stock or request supplier quotes.</span>}
        actions={data?.canCreate && !form ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setForm(blank()); setOpen(null) }} data-testid="mr-new">New material request</Btn> : undefined} />
      {form && <Section gridKeys title={form.editNo ? `Change ${form.editNo}` : 'New material request'} actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}>
        <MrFields form={form} setForm={setForm} onSaved={r => { setForm(null); setOpen(r.id); void reload() }} />
      </Section>}
      {mr && <Section del={{ type: 'material_request', id: mr.id, onDeleted: () => { setOpen(null); void reload() } }} edit={mr.actions.includes('edit') && <EditBtn onClick={() => { setForm(formOf(mr)); setOpen(null) }} testid="mr-edit" />} title={<>{mr.docNo} <StatusBadge status={mr.status} /></>} actions={<><MrPrint mr={mr} /><ProgressButton key={mr.id} of={{ type: 'material_request', id: mr.id }} testid="mr-progress" /><CopyDoc of={{ kind: 'mr', id: mr.id }} /><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <MrBody key={mr.id} mr={mr} after={() => void reload()} />
        <RelatedDocs type="mr" id={mr.id} />
        <DocNotes kind="material_request" id={mr.id} />
        <RecordDetails ledger={false}><History docId={mr.id} kind="material_request" /></RecordDetails>
      </Section>}
      <div className="toolbar slim"><div className="seg" role="tablist">{MR_TABS.map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card" data-testid="mr-list"><DataTable tools rows={shown.map(m => ({ _id: m.id, no: m.docNo, date: m.date, needed: m.neededBy, wh: m.whName, purpose: m.purpose, lines: m.lines.map(l => `${q(l.qty)} × ${l.sku}`).join(', '), lineCount: m.lines.length, by: m.requestedByName ?? '', status: m.status }))}
        onRowClick={r => { setOpen(String(r._id)); setForm(null) }} empty="No material requests here."
        cols={[{ key: 'no', label: 'Request' }, { key: 'date', label: 'Raised', type: 'date' }, { key: 'needed', label: 'Needed by', type: 'date' }, { key: 'wh', label: 'For' }, { key: 'purpose', label: 'Purpose' }, { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'by', label: 'Requested by' },
          { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
    </div>
  )
}

/* ---------------- supplier quotes (RFQ) ---------------- */
function OfferInput({ rfq, supplierId, sku, onSaved }: { rfq: SRfq; supplierId: string; sku: string; onSaved: () => void }) {
  const { busy, serverAct } = useApp()
  const rateFor = useItemRate('buy', supplierId)
  const o = rfq.offers.find(x => x.supplierId === supplierId && x.sku === sku)
  const [price, setPrice] = useState(o ? String(n(o.price)) : '')
  const [lead, setLead] = useState(o ? String(o.leadDays) : '7')
  return <span className="offer-edit">
    <input type="number" min={0} step="0.01" value={price} onChange={e => setPrice(e.target.value)} aria-label={`Price for ${sku}`} placeholder={tAttr('Price')} data-testid={`offer-${supplierId}-${sku}`} />
      <WithTax row sku={sku} excl={price === '' ? undefined : Number(price)} rate={rateFor(sku)} onExcl={v => setPrice(String(v))} testid={`offer-tax-${supplierId}-${sku}`} />
    <input type="number" min={0} step={1} value={lead} onChange={e => setLead(e.target.value)} aria-label={`Lead days for ${sku}`} title={tAttr('Lead time in days')} data-testid={`offer-lead-${supplierId}-${sku}`} />
    <Btn size="sm" disabled={busy || !(Number(price) > 0)} onClick={() => void serverAct(() => rfqOfferOnServer(rfq.id, { supplierId, sku, price, leadDays: Math.floor(Number(lead) || 0) }), 'Quote recorded.').then(r => { if (r) onSaved() })} data-testid={`offer-save-${supplierId}-${sku}`}>Save</Btn>
  </span>
}
type RfqForm = { wh: string; due: string; sups: string[]; lines: EditLine[]; editId?: string; editNo?: string; version?: number }
const rfqFormOf = (rfq: SRfq): RfqForm => ({ wh: rfq.wh, due: rfq.dueDate < today() ? today() : rfq.dueDate, sups: rfq.supplierIds, lines: rfq.lines.map(l => ({ sku: l.sku, qty: n(l.qty), ...lineDesc({ desc: l.description }) })), editId: rfq.id, editNo: rfq.docNo, version: rfq.version })
const RfqPrint = ({ rfq }: { rfq: SRfq }) => { const { idx } = useApp(); return <Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, rfqView({ no: rfq.docNo, date: rfq.date, dueDate: rfq.dueDate, wh: rfq.wh, whName: rfq.whName, lines: rfq.lines.map(l => ({ sku: l.sku, qty: n(l.qty), desc: l.description })) }))} data-testid="rfq-print">{tx('Preview / PDF')}</Btn> }
const RfqFacts = ({ rfq }: { rfq: SRfq }) => <DocFacts items={[['Deliver to', rfq.whName], ['Quotes due', fmtDate(rfq.dueDate)], ['Suppliers', rfq.supplierIds.length], !!rfq.mrNo && ['Material request', rfq.mrNo], !!rfq.soNo && ['Sales order', rfq.soNo], n(rfq.saving) > 0 && ['Saving vs highest', fmtAED(n(rfq.saving))]]} />
/** The request being written or changed: on its list, and in its own panel. */
function RfqFields({ form, setForm, blank, onSaved }: { form: RfqForm; setForm: Dispatch<SetStateAction<RfqForm | null>>; blank: () => RfqForm; onSaved: (r: SRfq) => void }) {
  const { busy, serverAct } = useApp()
  const whs = useWhs()
  const save = () => void serverAct(() => { const b = { wh: form.wh, dueDate: form.due, supplierIds: form.sups, lines: form.lines.map(l => ({ sku: l.sku, qty: l.qty, ...lineDesc(l) })) }
    return form.editId ? updateRfqOnServer(form.editId, { ...b, version: form.version ?? 1 }) : createRfqOnServer({ ...b, draft: true }) }, r => form.editId ? `${r.docNo} changed. It is still a draft.` : draftSaved(r, r.docNo, `${r.docNo} saved as a draft. Submit it to send it to the suppliers.`, `${r.docNo} saved and sent to ${r.supplierIds.length} suppliers.`))
    .then(r => { if (r) { onSaved(r) } })
  return <>
        <div className="form-grid">
          <Field label="Deliver to"><MasterSelect kind="warehouse" value={form.wh} onChange={v => setForm(x => x && ({ ...x, wh: v }))} testid="rfq-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <Field label="Quotes due by"><input type="date" value={form.due} min={today()} onChange={e => setForm({ ...form, due: e.target.value })} /></Field>
          <Field label="Suppliers" wide><SupplierChips value={form.sups} onChange={sups => setForm({ ...form, sups })} testid="rfq-sups" />
            {form.sups.length < 2 && <p className="small bad-text" data-testid="rfq-sups-hint">{tx('Tick at least two suppliers so their prices can be compared.')}</p>}</Field>
        </div>
        <LineEditor wh={form.wh} side="buy" lines={form.lines} onChange={lines => setForm({ ...form, lines })} />
        <div className="inline-form"><Btn variant="primary" disabled={busy || form.sups.length < 2} onClick={save} data-testid="rfq-save">Save</Btn>{form.editId ? <Btn onClick={() => setForm(null)} data-testid="rfq-edit-cancel">Cancel</Btn> : <FormCtl dirty={JSON.stringify(form) !== JSON.stringify(blank())} onReset={() => setForm(blank())} onCancel={() => setForm(null)} />}</div>
  </>
}
/** What a request holds and its next steps: the same on its list and in the panel that opens it from anywhere else. */
function RfqBody({ rfq, after, inPanel }: { /** the side panel shows the details in its own strip */ inPanel?: boolean; rfq: SRfq; after: () => void }) {
  const { idx, busy, serverAct, navigate, openDrawer } = useApp()
  const [cards, setCards] = useState<SScorecard[]>([])
  useEffect(() => { scorecardsOnServer(365).then(r => setCards(r.rows), () => setCards([])) }, [idx.data])
  const [pick, setPick] = useState('')
  const [reason, setReason] = useState('')
  const full = rfq.suppliers.filter(s => s.complete)
  const chosen = full.some(s => s.supplierId === pick) ? pick : rfq.best ?? ''
  const notBest = !!chosen && !!rfq.best && chosen !== rfq.best
  const award = () => void serverAct(() => awardRfqOnServer(rfq.id, chosen, reason), r => `Awarded. Draft purchase order ${r.po.docNo} raised at the quoted prices; submit it from Purchase Orders.`).then(r => { if (r) { setReason(''); setPick(''); after() } })
  return (
        <div data-testid="rfq-panel">
          {!inPanel && <RfqFacts rfq={rfq} />}
          {rfq.status === 'Awarded' && <p className="banner ok small" data-testid="rfq-awarded">Awarded to {rfq.suppliers.find(s => s.supplierId === rfq.awardSupplier)?.name} on {fmtDate(rfq.awardedOn ?? '')}{rfq.awardReason ? ` · ${rfq.awardReason}` : ''}. Purchase order <button className="link" onClick={() => inPanel && rfq.poId ? openDrawer({ kind: 'po', id: rfq.poId, keep: true }) : navigate({ module: 'procurement', page: 'orders' } as never)}>{rfq.poNo}</button>.</p>}
          {rfq.actions.includes('offer') && <AddSupplierBtn id={rfq.id} no={rfq.docNo} invited={rfq.supplierIds} />}
          <div className="table-scroll"><table className="dt rfq-matrix" data-testid="rfq-matrix">
            <thead><tr><th>Item</th><ItemHeads /><th className="num">Qty</th>{rfq.suppliers.map(s => <th key={s.supplierId} className={cx(s.supplierId === rfq.best && 'best-col')}>{s.name}</th>)}</tr></thead>
            <tbody>{rfq.lines.map(l => <tr key={l.sku}><td className="nm-cell"><ItemLink sku={l.sku} bold /> <span className="muted">{l.name}</span><div className="small muted">Cost now {fmtAED(n(l.lastCost))}</div></td><ItemCols sku={l.sku} desc={l.description} /><td className="num">{q(l.qty)}</td>
              {rfq.suppliers.map(s => { const o = rfq.offers.find(x => x.supplierId === s.supplierId && x.sku === l.sku); const low = o && n(o.price) <= n(rfq.lowest[l.sku]) + 1e-9
                return <td key={s.supplierId} className={cx(s.supplierId === rfq.best && 'best-col')}>{rfq.actions.includes('offer') ? <OfferInput key={o ? `${o.price}-${o.leadDays}` : 'new'} rfq={rfq} supplierId={s.supplierId} sku={l.sku} onSaved={() => after()} /> : null}
                  {o ? <span className={cx('offer', low && 'best')}><b>{fmtAED(n(o.price))}</b> <span className="small muted">{o.leadDays} days</span>{low && <Badge tone="green">Lowest</Badge>}</span> : !rfq.actions.includes('offer') && <span className="muted">No quote</span>}</td> })}</tr>)}</tbody>
            <tfoot><tr><th>Total (net)</th><th /><th /><th />{rfq.suppliers.map(s => <th key={s.supplierId} className={cx('num', s.supplierId === rfq.best && 'best-col')} data-testid={`rfq-total-${s.supplierId}`}>{s.complete ? fmtAED(n(s.total)) : <span className="muted small">{s.priced} of {rfq.lines.length} priced</span>}</th>)}</tr>
              <tr><th>Scorecard</th><th /><th /><th />{rfq.suppliers.map(s => { const g = cards.find(x => x.supplierId === s.supplierId); return <th key={s.supplierId} className="num small" data-testid={`rfq-grade-${s.supplierId}`}>{g ? `${g.grade} · ${g.score}/100` : 'New supplier'}</th> })}</tr></tfoot>
          </table></div>
          {rfq.actions.includes('submit') && <div className="inline-form">
            <Btn variant="primary" icon={<Send size={16} />} disabled={busy} onClick={() => void serverAct(() => submitRfqOnServer(rfq.id), r => `${r.docNo} submitted and sent to ${r.supplierIds.length} suppliers.`).then(r => { if (r) after() })} data-testid="rfq-submit">Submit</Btn>
          </div>}
          {rfq.actions.includes('award') && <div className="inline-form">
            <WrapSelect value={chosen} onChange={e => setPick(e.target.value)} aria-label="Supplier to award" data-testid="rfq-pick" data-rec-kind="supplier">{!full.length && <option value="">{tx('No complete quote yet')}</option>}{full.map(s => <option key={s.supplierId} value={s.supplierId}>{s.name} · {fmtAED(n(s.total))}</option>)}</WrapSelect>
            {notBest && <input className="inline-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Why not the lowest? e.g. faster delivery')} aria-label={tAttr('Award reason')} data-testid="rfq-reason" />}
            <Btn variant="primary" icon={<Trophy size={16} />} disabled={busy || !chosen || (notBest && reason.trim().length < 3)} onClick={award} data-testid="rfq-award">Award and raise PO</Btn>
            {rfq.actions.includes('cancel') && <Btn variant="ghost" icon={<X size={15} />} disabled={busy} onClick={() => void serverAct(() => cancelRfqOnServer(rfq.id), `${rfq.docNo} cancelled.`).then(r => { if (r) after() })} data-testid="rfq-cancel">Cancel RFQ</Btn>}
          </div>}
        </div>
  )
}
/** A request opened from Related transactions, search, the history or a register, in place (26 Dec: it said "RFQ not found"). */
export function ServerRFQView({ id }: { id: string }) {
  const { idx } = useApp()
  const [rfq, setRfq] = useState<SRfq | null>(null)
  const [err, setErr] = useState('')
  const [form, setForm] = useState<RfqForm | null>(null)
  const load = () => rfqOnServer(id).then(r => { setRfq(r); setErr('') }, e => setErr((e as Error).message))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [id, idx.data])
  if (!rfq) return <Drawer title="Request for quotation"><p className={err ? 'ps-problems' : 'muted'}>{err || tx('Loading…')}</p></Drawer>
  return <Drawer wide del={{ type: 'rfq', id: rfq.id }} edit={!form && rfq.actions.includes('edit') && <EditBtn onClick={() => setForm(rfqFormOf(rfq))} testid="rfq-edit" />} title={<>{rfq.docNo} <StatusBadge status={rfq.status} /></>} top={<><RfqPrint rfq={rfq} /><ProgressButton of={{ type: 'rfq', id: rfq.id }} testid="rfq-progress" /></>} head={<RfqFacts rfq={rfq} />}>
    {form ? <Section gridKeys title={`Change ${rfq.docNo}`} actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}><RfqFields form={form} setForm={setForm} blank={() => rfqFormOf(rfq)} onSaved={r => { setForm(null); setRfq(r) }} /></Section>
      : <RfqBody inPanel rfq={rfq} after={() => void load()} />}
    <RelatedDocs type="rfq" id={rfq.id} />
    <DocNotes kind="rfq" id={rfq.id} />
    <RecordDetails ledger={false}><History docId={rfq.id} kind="rfq" /></RecordDetails>
  </Drawer>
}
export function ServerSupplierQuotesPage() {
  const { idx } = useApp()
  const whs = useWhs()
  const [data, setData] = useState<{ rows: SRfq[]; canCreate: boolean } | null>(null)
  useReading(data === null)
  const [focus] = useState(takeFocusRfq)
  const [open, setOpen] = useState<string | null>(focus)
  const [form, setForm] = useState<RfqForm | null>(null)
  const reload = () => rfqsOnServer().then(setData, () => setData({ rows: [], canCreate: false }))
  useEffect(() => { void reload() }, [idx.data])
  const rows = data?.rows ?? []
  // a request opened from elsewhere shows under All; otherwise Open, or the first tab with requests when Open is empty
  const [tab, setTab] = useStartTab(focus ? 'All' : 'Open', RFQ_TABS, tb => rows.filter(r => tb === 'All' || r.status === tb).length)
  const rfq = rows.find(r => r.id === open)
  const shown = rows.filter(r => tab === 'All' || r.status === tab)
  const rfqBlank = (): RfqForm => ({ wh: whs[0]?.id ?? '', due: addDays(today(), 3), sups: [] as string[], lines: [] as EditLine[] })
  return (
    <div>
      <PageHeader title="Supplier Quotes (RFQ)" subtitle={<span className="muted">Requests for quotation sent to several suppliers, with their prices compared side by side.</span>}
        actions={data?.canCreate && !form ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setForm(rfqBlank()); setOpen(null) }} data-testid="rfq-new">New request for quotation</Btn> : undefined} />
      {form && <Section gridKeys title={form.editNo ? `Change ${form.editNo}` : 'New request for quotation'} actions={<Btn onClick={() => setForm(null)}>Cancel</Btn>}>
        <RfqFields form={form} setForm={setForm} blank={rfqBlank} onSaved={r => { setForm(null); setOpen(r.id); void reload() }} />
      </Section>}
      {rfq && <Section del={{ type: 'rfq', id: rfq.id, onDeleted: () => { setOpen(null); void reload() } }} edit={rfq.actions.includes('edit') && <EditBtn onClick={() => { setForm(rfqFormOf(rfq)); setOpen(null) }} testid="rfq-edit" />} title={<>{rfq.docNo} <StatusBadge status={rfq.status} /></>} actions={<><RfqPrint rfq={rfq} /><ProgressButton key={rfq.id} of={{ type: 'rfq', id: rfq.id }} testid="rfq-progress" /><CopyDoc of={{ kind: 'rfq', id: rfq.id }} /><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <RfqBody key={rfq.id} rfq={rfq} after={() => void reload()} />
        <RelatedDocs type="rfq" id={rfq.id} />
        <DocNotes kind="rfq" id={rfq.id} />
        <RecordDetails ledger={false}><History docId={rfq.id} kind="rfq" /></RecordDetails>
      </Section>}
      <div className="toolbar slim"><div className="seg" role="tablist">{RFQ_TABS.map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card" data-testid="rfq-list"><DataTable tools rows={shown.map(r => { const b = r.suppliers.find(s => s.supplierId === r.best)
        return { _id: r.id, no: r.docNo, date: r.date, due: r.dueDate, wh: r.whName, items: r.lines.length, quoted: `${new Set(r.offers.map(o => o.supplierId)).size} of ${r.supplierIds.length}`, best: b?.name ?? '', bestTotal: n(b?.total), awarded: r.suppliers.find(s => s.supplierId === r.awardSupplier)?.name ?? '', status: r.status } })}
        onRowClick={r => { setOpen(String(r._id)); setForm(null) }} empty="No requests for quotation here."
        cols={[{ key: 'no', label: 'RFQ' }, { key: 'date', label: 'Sent', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'wh', label: 'Deliver to' }, { key: 'items', label: 'Items', type: 'num' }, { key: 'quoted', label: 'Quotes in' },
          { key: 'best', label: 'Lowest offer' }, { key: 'bestTotal', label: 'Lowest total', type: 'aed' }, { key: 'awarded', label: 'Awarded to' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
    </div>
  )
}

/* ---------------- supplier scorecards ---------------- */
export function ServerScorecardsPage() {
  const { idx } = useApp()
  const [days, setDays] = useState(365), [own, setOwn] = useState<{ from: string; to: string }>()
  const [r, setR] = useState<{ weights: Record<string, number>; rows: SScorecard[] } | null>(null)
  useReading(r === null)
  useEffect(() => { let live = true; scorecardsOnServer(days, own).then(x => { if (live) setR(x) }, () => { if (live) setR({ weights: {}, rows: [] }) }); return () => { live = false } }, [days, own, idx.data])
  const sc = r?.rows ?? [], W = r?.weights ?? { onTime: 40, quality: 30, fill: 20, price: 10 }
  const avg = (k: 'onTime' | 'fill') => sc.length ? sc.reduce((s, x) => s + x[k], 0) / sc.length : 0
  return (
    <div>
      <PageHeader title="Supplier Scorecards" subtitle={<span className="muted">{tf('Each supplier scored out of 100: on time {onTime}, quality {quality}, quantity filled {fill}, price against cost {price}. A supplier with no inspections yet is scored on the rest.', { onTime: W.onTime, quality: W.quality, fill: W.fill, price: W.price })}</span>}
        actions={<><select value={own ? 'custom' : days} onChange={e => { if (e.target.value === 'custom') setOwn({ from: addDays(today(), -days), to: today() }); else { setOwn(undefined); setDays(Number(e.target.value)) } }} aria-label={tAttr('Period')} data-testid="sc-period"><option value={90}>Last 90 days</option><option value={180}>Last 6 months</option><option value={365}>Last 12 months</option><option value="custom">{tx('Custom dates')}</option></select>{own && <CustomDates from={own.from} to={own.to} onChange={(from, to) => setOwn({ from, to })} testid="sc-custom" />}</>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Award size={18} />} label="Grade A suppliers" value={`${sc.filter(s => s.grade === 'A').length} of ${sc.length}`} sub="score 85 or more" />
        <Kpi icon={<Truck size={18} />} label="On time" value={`${(avg('onTime') * 100).toFixed(0)}%`} sub="receipts on or before the expected date" />
        <Kpi icon={<ShieldCheck size={18} />} label="Open supplier NCRs" value={String(sc.reduce((s, x) => s + x.openNcrs, 0))} sub="quality problems to resolve" />
        <Kpi icon={<Tag size={18} />} label="Spend scored" value={fmtAED(sc.reduce((s, x) => s + x.spend, 0))} sub={`${sc.reduce((s, x) => s + x.pos, 0)} purchase orders`} />
      </div>
      <Section title="Scorecard">
        <div data-testid="sc-table"><DataTable tools cols={[
          { key: 'name', label: 'Supplier' }, { key: 'pos', label: 'POs', type: 'num' }, { key: 'spend', label: 'Spend', type: 'aed' },
          { key: 'onTime', label: 'On time', type: 'pct' }, { key: 'quality', label: 'Quality', render: x => x.quality === null ? <span className="muted small">Not inspected</span> : `${(Number(x.quality) * 100).toFixed(1)}%`, value: x => x.quality === null ? -1 : Number(x.quality) },
          { key: 'fill', label: 'Filled', type: 'pct' }, { key: 'priceVar', label: 'Price vs cost', type: 'pct' }, { key: 'ncrs', label: 'NCRs', type: 'num' }, { key: 'returns', label: 'Returns', type: 'num' },
          { key: 'score', label: 'Score', type: 'num' },
          { key: 'grade', label: 'Grade', render: x => <Badge tone={x.grade === 'A' ? 'green' : x.grade === 'B' ? 'blue' : x.grade === 'C' ? 'amber' : 'red'}>{String(x.grade)}</Badge> },
        ]} rows={sc.map(s => ({ _id: s.supplierId, ...s }))} empty="No purchase orders in this period." /></div>
        <p className="small muted">{tx('Use it when awarding supplier quotes: a lower price from a grade C supplier often costs more once late deliveries and rejects are counted.')}</p>
      </Section>
    </div>
  )
}

/* ---------------- letters of credit and trust receipts ---------------- */
type LcForm = { supplierId: string; poId: string; bankAccount: string; bankRef: string; currency: string; amountFx: string; rate: string; marginPct: string; charges: string; terms: 'sight' | 'usance'; usanceDays: string; lastShipment: string; expiry: string; incoterm: string; port: string }
const lcTone = (s: SLc['status']) => (s === 'Open' ? 'blue' : s === 'Documents received' ? 'amber' : s === 'Settled' ? 'green' : 'neutral') as 'blue' | 'amber' | 'green' | 'neutral'
export function ServerLcPage() {
  const { idx, busy, serverAct } = useApp()
  const d = idx.data
  const t = today()
  const [data, setData] = useState<{ lcs: SLc[]; trs: STrustReceipt[]; bills: SLcBill[]; canOpen: boolean } | null>(null)
  useReading(data === null)
  // usability audit 9 Dec: a role the server refuses saw an empty "No letters of credit yet" page; it now says so
  const [denied, setDenied] = useState(false)
  const reload = () => lcsOnServer().then(r => { setDenied(false); setData(r) }, e => { setDenied(e instanceof ApiError && e.status === 403); setData({ lcs: [], trs: [], bills: [], canOpen: false }) })
  useEffect(() => { void reload() }, [idx.data])
  const banks = d.accounts.filter(a => a.bank && !/cheque|pdc/i.test(a.name))
  const blank = (): LcForm => ({ supplierId: '', poId: '', bankAccount: banks[0]?.code ?? '', bankRef: '', currency: 'USD', amountFx: '', rate: String(rateOn(d, 'USD', t) || '3.6725'), marginPct: '15', charges: '', terms: 'sight', usanceDays: '90', lastShipment: addDays(t, 30), expiry: addDays(t, 45), incoterm: 'CFR', port: 'Jebel Ali' })
  const [f, setF] = useState<LcForm | null>(null)
  // Edit: the LC the form was opened on. What is already posted (supplier, bank, amount, margin, charges) is shown, not changed
  const [ed, setEd] = useState<SLc | null>(null)
  const lcOf = (l: SLc): LcForm => ({ supplierId: l.supplierId, poId: l.poId ?? '', bankAccount: l.bankAccount, bankRef: l.bankRef, currency: l.currency, amountFx: String(n(l.amountFx)), rate: String(n(l.rate)), marginPct: String(n(l.marginPct)), charges: String(n(l.charges)),
    terms: l.terms, usanceDays: String(l.usanceDays ?? 90), lastShipment: l.lastShipment, expiry: l.expiry, incoterm: l.incoterm, port: l.port })
  const first = () => ed ? lcOf(ed) : fits(blank())
  const close = () => { setF(null); setEd(null) }
  const saveEdit = () => { if (f && ed) void serverAct(() => lcEditOnServer(ed.id, { rev: ed.rev, bankRef: f.bankRef, terms: f.terms, usanceDays: f.terms === 'usance' ? Number(f.usanceDays) : undefined, lastShipment: f.lastShipment, expiry: f.expiry, incoterm: f.incoterm, port: f.port }), r => tf('{name} saved.', { name: r.docNo })).then(r => { if (r) { close(); void reload() } }) }
  const [settle, setSettle] = useState<{ id: string; billId: string; mode: 'cash' | 'tr'; days: string; rate: string; /** the bank's rate on the day it pays */ fx: string } | null>(null)
  const [cancel, setCancel] = useState<{ id: string; reason: string } | null>(null)
  const lcs = data?.lcs ?? [], trs = data?.trs ?? []
  const lcNotes = useNoteCounts('letter_of_credit', lcs.map(l => l.id))
  // 26 Dec: the supplier's allowed currencies, and the order's own when the LC is for one
  const lcAllowed = (supplierId: string, poId: string) => { const a = allowedCurrencies(d.suppliers.find(s => s.id === supplierId)), po = poId ? d.pos.find(p => p.id === poId) : undefined
    return a && [...new Set([...a, ...(po ? [po.fx?.currency ?? currencyCode()] : [])])] }
  const inCur = (x: LcForm, currency: string): LcForm => ({ ...x, currency, rate: currency === currencyCode() ? '1' : String(rateOn(d, currency, t) || '') })
  const fits = (x: LcForm): LcForm => { const a = lcAllowed(x.supplierId, x.poId); return !a || a.includes(x.currency) ? x : inCur(x, a[0]) }
  const lcCurs = f ? lcAllowed(f.supplierId, f.poId) : undefined
  const set = (k: keyof LcForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => x && ({ ...x, [k]: e.target.value, ...(k === 'currency' ? { rate: e.target.value === currencyCode() ? '1' : String(rateOn(d, e.target.value, t) || '') } : {}) }))
  const amt = f ? Number(f.amountFx) * (f.currency === currencyCode() ? 1 : Number(f.rate)) : 0
  const open = lcs.filter(l => l.status === 'Open' || l.status === 'Documents received'), owed = trs.filter(x => !x.repaidOn)
  const soon = owed.filter(x => x.dueDate <= addDays(t, 14)).length + open.filter(l => l.expiry <= addDays(t, 14)).length
  const save = () => f && void serverAct(() => openLcOnServer({ supplierId: f.supplierId, poId: f.poId || undefined, bankAccount: f.bankAccount, bankRef: f.bankRef, currency: f.currency, amountFx: f.amountFx, rate: f.currency === currencyCode() ? '1' : f.rate,
    marginPct: f.marginPct || '0', charges: f.charges || '0', terms: f.terms, usanceDays: f.terms === 'usance' ? Number(f.usanceDays) : undefined, lastShipment: f.lastShipment, expiry: f.expiry, incoterm: f.incoterm, port: f.port }),
    r => `${r.docNo} opened: margin ${fmtAED(n(r.margin))} and charges booked from the bank.`).then(r => { if (r) { setF(null); void reload() } })
  const lc = settle ? lcs.find(l => l.id === settle.id) : undefined
  const bills = lc ? (data?.bills ?? []).filter(b => b.supplierId === lc.supplierId && (!lc.poId || !b.poId || b.poId === lc.poId || !!b.poIds?.includes(lc.poId))) : []
  const bill = bills.find(b => b.id === settle?.billId)
  // the same sum as the server's: the bank pays at its rate of the day, the bill clears at its own
  const lcForeign = !!lc && lc.currency !== currencyCode(), bankRate = lcForeign ? Number(settle?.fx) || 0 : 1
  const sameCur = !!lc && !!bill && lcForeign && bill.currency === lc.currency && !!bill.fxOpen
  const fxPay = sameCur ? Math.min(n(bill!.fxOpen), n(lc!.amountFx)) : 0
  const cleared = !lc || !bill ? 0 : sameCur ? (fxPay >= n(bill.fxOpen) - 0.01 ? n(bill.open) : round2(fxPay * n(bill.fxRate))) : Math.min(n(bill.open), lcForeign ? round2(n(lc.amountFx) * bankRate) : n(lc.amount))
  const pay = sameCur ? (bankRate === n(bill!.fxRate) ? cleared : round2(fxPay * bankRate)) : cleared, diff = round2(cleared - pay)
  const fromMargin = lc ? Math.min(n(lc.margin), pay) : 0, rest = Math.max(0, pay - fromMargin)
  const doSettle = () => settle && void serverAct(() => settleLcOnServer(settle.id, { billId: settle.billId, mode: settle.mode, trDays: Number(settle.days) || undefined, trRatePct: settle.mode === 'tr' ? settle.rate : undefined, rate: lcForeign ? settle.fx : undefined }),
    r => r.trNo ? `Bill paid by the bank; trust receipt ${r.trNo} opened.` : 'Bill paid under the LC.').then(r => { if (r) { setSettle(null); void reload() } })
  if (denied) return <EmptyState art="lock" title="No access">Letters of credit and trust receipts are kept by Finance and the Owner. Ask an Owner if you need to see them.</EmptyState>
  return (
    <div>
      <PageHeader title="Letters of Credit (LC) & Trust Receipts" subtitle={<span className="muted">Imports paid through the bank. Open a letter of credit for the mill: the bank holds a cash margin. When the shipping documents arrive the bank pays the supplier, from your account or as a trust receipt loan you repay with interest later.</span>}
        actions={data?.canOpen && !f ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setEd(null); setF(fits(blank())); setSettle(null) }} data-testid="lc-new">Open an LC</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Landmark size={18} />} label="Open LCs" value={fmtAEDShort(open.reduce((s, l) => s + n(l.amount), 0))} sub={`${open.length} letter${open.length === 1 ? '' : 's'} of credit`} testid="lc-open" />
        <Kpi icon={<Wallet size={18} />} label="Margin held by banks" value={fmtAEDShort(open.reduce((s, l) => s + n(l.margin), 0))} sub="cash blocked on open LCs" tone="navy" />
        <Kpi icon={<FileCheck2 size={18} />} label="Trust receipts owed" value={fmtAEDShort(owed.reduce((s, x) => s + n(x.amount), 0))} sub={`${owed.length} loan${owed.length === 1 ? '' : 's'} · interest so far ${fmtAED(owed.reduce((s, x) => s + n(x.accrued), 0))}`} tone="amber" testid="tr-owed" />
        <Kpi icon={<AlarmClock size={18} />} label="Due in 14 days" value={String(soon)} sub="TR repayments and LC expiries" tone={soon ? 'red' : 'teal'} />
      </div>

      {f && <Section title={ed ? tf('Edit {name}', { name: ed.docNo }) : 'Open a letter of credit'} actions={<Btn onClick={close}>Cancel</Btn>}>
        {ed && <p className="small muted" data-testid="lcf-held">{tx('The supplier, bank account, amount, margin and charges are already posted, so they stay. To change those, cancel this LC and open it again.')}</p>}
        <div className="form-grid" data-testid="lc-form">
          <Field label="Supplier (beneficiary)" required>{ed ? <input value={ed.supplierName} disabled data-testid="lcf-supplier" /> : <><MasterSelect kind="supplier" value={f.supplierId} onChange={v => setF(x => x && fits({ ...x, supplierId: v, poId: '' }))} testid="lcf-supplier"><option value="">{tx('Choose…')}</option>{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{f.supplierId && <PartyRating type="suppliers" id={f.supplierId} />}</>}</Field>
          <Field label="Purchase order" hint="Optional"><select value={f.poId} disabled={!!ed} onChange={e => { const poId = e.target.value; setF(x => x && fits({ ...x, poId })) }}><option value="">{tx('None')}</option>{d.pos.filter(p => p.supplierId === f.supplierId).map(p => <option key={p.id} value={p.id}>{p.no} · {fmtDate(p.date)}</option>)}</select></Field>
          <Field label="Issuing bank account">{ed ? <input value={`${f.bankAccount} · ${d.accounts.find(a => a.code === f.bankAccount)?.name ?? ''}`} disabled data-testid="lcf-bank" /> : <MasterSelect kind="bank" value={f.bankAccount} onChange={v => setF(x => x && ({ ...x, bankAccount: v }))} testid="lcf-bank">{banks.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect>}</Field>
          <Field label="Bank's LC number"><input value={f.bankRef} onChange={set('bankRef')} placeholder="e.g. ENBD/ILC/26/05120" data-testid="lcf-ref" /></Field>
          <Field label="Currency">{ed ? <input value={f.currency} disabled data-testid="lcf-cur" /> : <><CurrencySelect value={f.currency} onChange={c => setF(x => x && inCur(x, c))} base={!lcCurs || lcCurs.includes(currencyCode()) ? { value: currencyCode(), label: currencyCode() } : undefined} choices={lcCurs && currencyChoices(d, lcCurs)} noNew={!!lcCurs} label="code" testid="lcf-cur" />{lcCurs && <span className="field-hint" data-testid="lcf-allowed">{tf('Allowed for this supplier: {list}', { list: lcCurs.join(', ') })}</span>}</>}</Field>
          <Field label={`Amount (${f.currency})`} required><input type="number" min={0} step={0.01} value={f.amountFx} disabled={!!ed} onChange={set('amountFx')} data-testid="lcf-amount" /></Field>
          {f.currency !== currencyCode() && <Field label={`Rate (${currencyCode()} for 1)`}><input type="number" min={0} step={0.0001} value={f.rate} disabled={!!ed} onChange={set('rate')} data-testid="lcf-rate" /></Field>}
          <Field label="Cash margin %" hint={amt > 0 ? `${fmtAED(amt * Number(f.marginPct) / 100)} held from the account` : 'Share of the LC the bank blocks'}><input type="number" min={0} max={100} value={f.marginPct} disabled={!!ed} onChange={set('marginPct')} data-testid="lcf-margin" /></Field>
          <Field label="Bank charges (AED)" hint="Opening commission, SWIFT"><input type="number" min={0} step={0.01} value={f.charges} disabled={!!ed} onChange={set('charges')} data-testid="lcf-charges" /></Field>
          <Field label="Payment"><select value={f.terms} onChange={set('terms')} data-testid="lcf-terms"><option value="sight">At sight</option><option value="usance">Usance (deferred)</option></select></Field>
          {f.terms === 'usance' && <Field label="Usance days"><input type="number" min={1} value={f.usanceDays} onChange={set('usanceDays')} /></Field>}
          <Field label="Latest shipment"><input type="date" value={f.lastShipment} onChange={set('lastShipment')} data-testid="lcf-ship" /></Field>
          <Field label="Expiry" required><input type="date" value={f.expiry} onChange={set('expiry')} data-testid="lcf-expiry" /></Field>
          <Field label="Incoterm"><select value={f.incoterm} onChange={set('incoterm')}>{['FOB', 'CFR', 'CIF', 'EXW', 'FCA'].map(x => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Port of discharge"><input value={f.port} onChange={set('port')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy || !f.supplierId || !f.bankRef.trim() || !(Number(f.amountFx) > 0) || !f.expiry} onClick={ed ? saveEdit : save} data-testid="lcf-save">{ed ? 'Save changes' : 'Open LC'}</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(first())} onReset={() => setF(first())} onCancel={close} /></div>
      </Section>}

      {settle && lc && <Section title={`Settle ${lc.docNo}: the bank pays ${lc.supplierName}`} actions={<Btn onClick={() => setSettle(null)}>Cancel</Btn>}>
        <div className="form-grid" data-testid="lc-settle">
          <Field label="Supplier bill"><select value={settle.billId} onChange={e => setSettle({ ...settle, billId: e.target.value })} data-testid="lcs-bill"><option value="">{tx('Choose…')}</option>{bills.map(x => <option key={x.id} value={x.id}>{x.docNo} · {x.supplierRef} · {fmtAED(n(x.open))} open</option>)}</select></Field>
          {lcForeign && <Field label={tf("Bank's rate ({cur} for 1 {lc})", { cur: currencyCode(), lc: lc.currency })} required hint={tf('The LC was opened at {rate}', { rate: String(n(lc.rate)) })}><input type="number" min={0} step={0.0001} value={settle.fx} onChange={e => setSettle({ ...settle, fx: e.target.value })} data-testid="lcs-fx" /></Field>}
          <Field label="Balance after the margin"><select value={settle.mode} onChange={e => setSettle({ ...settle, mode: e.target.value as 'cash' | 'tr' })} data-testid="lcs-mode"><option value="tr">Trust receipt loan from the bank</option><option value="cash">Paid from our account now</option></select></Field>
          {settle.mode === 'tr' && <><Field label="Loan term (days)"><input type="number" min={1} max={360} value={settle.days} onChange={e => setSettle({ ...settle, days: e.target.value })} data-testid="lcs-days" /></Field>
            <Field label="Interest % a year"><input type="number" min={0} step={0.01} value={settle.rate} onChange={e => setSettle({ ...settle, rate: e.target.value })} data-testid="lcs-rate" /></Field></>}
        </div>
        {bill && <p className="small" data-testid="lcs-split">{fmtAED(pay)} paid to the supplier: {fmtAED(fromMargin)} from the margin, {fmtAED(rest)} {settle.mode === 'tr' ? `as a trust receipt due ${fmtDate(addDays(t, Number(settle.days) || 0))}, interest about ${fmtAED(Math.round(rest * Number(settle.rate) / 100 * (Number(settle.days) || 0) / 360 * 100) / 100)}` : 'from the bank account'}.{n(lc.margin) > pay ? ` ${fmtAED(n(lc.margin) - pay)} of the margin comes back to the account.` : ''}</p>}
        {bill && sameCur && diff !== 0 && bankRate > 0 && <p className="small" data-testid="lcs-diff">{tf(diff > 0 ? '{doc} was booked at {rate}, so {amt} is an exchange gain.' : '{doc} was booked at {rate}, so {amt} is an exchange loss.', { doc: bill.docNo, rate: String(n(bill.fxRate)), amt: fmtAED(Math.abs(diff)) })}</p>}
        {!bills.length && <p className="small muted">No open bill from this supplier yet. Record the mill's invoice as a bill first.</p>}
        <div className="inline-form"><Btn variant="primary" disabled={busy || !settle.billId || (lcForeign && !(bankRate > 0))} onClick={doSettle} data-testid="lcs-save">Settle</Btn></div>
      </Section>}

      {cancel && <Section title={`Cancel ${lcs.find(l => l.id === cancel.id)?.docNo}: the margin comes back`} actions={<Btn onClick={() => setCancel(null)}>Keep it</Btn>}>
        <div className="inline-form"><input className="inline-reason" value={cancel.reason} onChange={e => setCancel({ ...cancel, reason: e.target.value })} placeholder={tAttr('Why? e.g. Order cancelled, or expired unused')} data-testid="lc-cancel-reason" />
          <Btn variant="danger" disabled={busy || cancel.reason.trim().length < 3} onClick={() => void serverAct(() => cancelLcOnServer(cancel.id, cancel.reason), r => `${r.docNo} cancelled: margin returned to the account.`).then(r => { if (r) { setCancel(null); void reload() } })} data-testid="lc-cancel-save">Cancel the LC</Btn></div>
      </Section>}

      <Section title={<span><Ship size={16} aria-hidden /> {tx('Letters of credit')}</span>}>
        <div data-testid="lc-list"><DataTable compact cols={[{ key: 'no', label: 'LC' }, { key: 'ref', label: 'Bank ref' }, { key: 'sup', label: 'Supplier' }, { key: 'fx', label: 'Amount' }, { key: 'amount', label: 'AED', type: 'aed', total: true },
          { key: 'margin', label: 'Margin', type: 'aed' }, { key: 'terms', label: 'Terms' }, { key: 'expiry', label: 'Expiry', type: 'date' },
          { key: 'status', label: 'Status', render: r => <Badge tone={lcTone(r.status as SLc['status'])}>{String(r.status)}</Badge> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => { const l = lcs.find(x => x.id === r._id)!
            return <span className="inline-form" onClick={e => e.stopPropagation()}>
              {l.actions.includes('docs') && <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => lcDocsOnServer(l.id), 'Shipping documents recorded.').then(x => { if (x) void reload() })} data-testid={`lc-docs-${l.docNo}`}>Docs in</Btn>}
              {l.actions.includes('edit') && <Btn size="sm" icon={<Pencil size={13} />} onClick={() => { setEd(l); setF(lcOf(l)); setSettle(null); setCancel(null); showForm('lc-form') }} data-testid={`lc-edit-${l.docNo}`}>Edit</Btn>}
              {l.actions.includes('settle') && <Btn size="sm" variant="primary" onClick={() => { const b = (data?.bills ?? []).find(x => x.supplierId === l.supplierId); setSettle({ id: l.id, billId: b?.id ?? '', mode: 'tr', days: String(l.usanceDays ?? 90), rate: '6.5', fx: String(l.currency === currencyCode() ? 1 : rateOn(d, l.currency, t) || n(l.rate)) }); close(); setCancel(null) }} data-testid={`lc-settle-${l.docNo}`}>Settle</Btn>}
              {l.actions.includes('cancel') && <Btn size="sm" variant="ghost" onClick={() => { setCancel({ id: l.id, reason: l.expiry < t ? 'Expired unused' : '' }); setSettle(null); close() }} data-testid={`lc-cancel-${l.docNo}`}>Cancel</Btn>}
              <NotesButton kind="letter_of_credit" id={l.id} no={l.docNo} count={lcNotes[l.id]} />
            </span> } }]}
          rows={lcs.map(l => ({ _id: l.id, no: l.docNo, ref: l.bankRef, sup: l.supplierName, fx: fmtFx(n(l.amountFx), l.currency), amount: n(l.amount), margin: n(l.margin), terms: l.terms === 'sight' ? 'Sight' : `Usance ${l.usanceDays}d`, expiry: l.expiry, status: l.status }))}
          empty="No letters of credit yet." /></div>
      </Section>

      <Section title={<span><FileCheck2 size={16} aria-hidden /> {tx('Trust receipts')}</span>}>
        <div data-testid="tr-list"><DataTable compact cols={[{ key: 'no', label: 'TR' }, { key: 'lc', label: 'Under LC' }, { key: 'date', label: 'From', type: 'date' }, { key: 'sup', label: 'Supplier paid' }, { key: 'amount', label: 'Loan', type: 'aed', total: true },
          { key: 'rate', label: 'Rate' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'interest', label: 'Interest', type: 'aed', total: true }, { key: 'status', label: 'Status' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => { const x = trs.find(y => y.id === r._id)!; return x.actions.includes('repay') ? <span onClick={e => e.stopPropagation()}><Btn size="sm" variant="primary" disabled={busy} onClick={() => void serverAct(() => repayTrOnServer(x.id), y => `${y.docNo} repaid with ${fmtAED(n(y.interest))} interest for ${y.days} days.`).then(y => { if (y) void reload() })} data-testid={`tr-repay-${x.docNo}`}>Repay</Btn></span> : null } }]}
          rows={trs.map(x => { const left = daysBetween(t, x.dueDate)
            return { _id: x.id, no: x.docNo, lc: x.lcNo ?? '', date: x.date, sup: x.supplierName, amount: n(x.amount), rate: `${n(x.ratePct)}% · ${x.days} days`, due: x.dueDate, interest: n(x.accrued), status: x.repaidOn ? `Repaid ${fmtDate(x.repaidOn)}` : left < 0 ? `Overdue ${-left} days` : `${left} days left` } })}
          empty={tx('No trust receipts. Settle an LC with a trust receipt loan to see one here.')} /></div>
        <p className="small muted">{tx("Postings: opening an LC moves the margin to 1285 LC Margin Deposits and the charges to Bank Charges. Settling clears the supplier's bill; a trust receipt is a loan in 2180 Trust Receipt Loans until repaid, with interest to 6620.")}</p>
      </Section>
    </div>
  )
}
