import { docPictures } from '../components/ItemPicture'
import { CostCentreShown } from '../components/CostCentreField'
import { DocNotes } from '../components/DocNotes'
import { LotLines } from '../components/BatchBoxes'
import { ProgressStrip } from './ProgressPanel'
import { AdjustTotals, adjustSum, roundShown, useAdjust, type AdjustForm } from '../components/Adjust'
import { debitRoundLeft } from '../lib/docTotals'
import { billPoIds } from '../lib/accounting'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { firstStore } from '../components/CrmFields'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ReturnedTogether } from './CombinePending'
import { draftTitle } from '../lib/draftTitle'
import { tf, t as tx, tAttr } from '../lib/i18n'
import { ServerPostings } from './AnyStage'
import { FxLine } from './Fx'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { scorecards } from '../lib/quality'
import { VAT_LABEL, SERVER, purchaseReturnOnServer, createRfqOnServer, addRfqSuppliersOnServer, isReturnRequest, draftSaved, asDraft, type DraftEdit } from '../lib/server'
import { WarrantyTick } from './ReturnRequest'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { useState, type ReactElement } from 'react'
import { ShoppingCart, ArrowLeftRight, FileSearch, Trophy, X, Undo2, Eye, Mail, UserPlus } from 'lucide-react'
import { ExportButton } from '../components/ExportMenu'
import { rowsReport } from '../lib/share'
import { printView } from '../lib/printDoc'
import { debitNoteView, materialRequestView, rfqView } from '../lib/officePaper'
import { useApp, type RfqPreset } from '../lib/store'
import { Drawer, Field, Section, StatusBadge, AsideBlock, AsideRow, Badge, DocHead } from '../components/ui'
import { Btn, LineEditor, Actions, SaveNeeds, Postings, FootActions, type EditLine, lineDesc } from './common'
import { PartyBlock } from './Docs'
import { ApprovalBox, History } from '../components/Approvals'
import { createMR, mrPlan, mrTransfer, mrToRFQ, mrOutstanding, createRFQ, recordOffer, addRfqSuppliers, compareRFQ, awardRFQ, cancelRFQ, returnable, createPurchaseReturn } from '../lib/buying'
import { userName } from '../lib/approvals'
import { addDays, fmtAED, fmtDate, today, round2, cx, csvEscape } from '../lib/util'
import { VAT_RATE } from '../lib/engine'
import type { RFQ, SalesOrder } from '../lib/types'
import { liveSource, orderAllocation } from '../lib/backorders'
import { useLinkedRfqs, useOpenRfq, useRfqOk } from '../lib/rfqAsk'
import { NewSupplierLink } from '../components/NewSupplierLink'
import { poStatusOf } from '../lib/docFacts'
import { RecordDetails } from '../components/RecordDetails'
import { GradeMark, useSupplierGrades } from './PartyRating'
import { useBuyShortage } from './BuyShort'

const csv = (name: string, rows: (string | number)[][]) => {
  const body = rows.map(r => r.map(c => { const e = csvEscape(c); return e.startsWith('"') ? e : `"${e}"` }).join(',')).join('\n')
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = name; a.click()
}

/* =================== MATERIAL REQUEST =================== */
/** Opens the mail app with a prepared message. */
const openMail = (href: string) => { window.location.href = href }

export function MRNew({ start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const cf = (start ?? {}) as Partial<{ wh: string; purpose: string; lines: EditLine[] }>
  const { idx, act, openDrawer, prefs, user } = useApp()
  const [wh, setWh] = useState(cf.wh ? cf.wh : prefs.warehouse === 'all' && idx.data.warehouses.some(w => w.id === 'WH-SHJ') ? 'WH-SHJ' : firstStore(idx.data.warehouses, prefs.warehouse))
  const [neededBy, setNeeded] = useState(addDays(today(), 5))
  const [purpose, setPurpose] = useState(cf.purpose ?? '')
  const [lines, setLines] = useState<EditLine[]>(cf.lines ?? [])
  const save = () => { let id = ''; if (act(d => { id = createMR(d, { wh, neededBy, purpose, lines }, user.id).id }, 'Material request sent for approval.')) openDrawer({ kind: 'mr', id }, true) }
  return (
    <Drawer wide title="New material request" subtitle="Ask for items a branch or site needs. A manager approves, then it is filled from another warehouse or bought."
      footer={<Actions><SaveNeeds needs={[!lines.some(l => l.sku && l.qty > 0) && 'an item line']} /><Btn perm={['procurement', 'create']} variant="primary" disabled={!lines.some(l => l.sku && l.qty > 0)} onClick={save} data-testid="mr-save">Send for approval</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Needed at"><MasterSelect kind="warehouse" value={wh} onChange={v => setWh(v)} testid="mr-wh">{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Needed by"><input type="date" value={neededBy} min={today()} onChange={e => setNeeded(e.target.value)} /></Field>
        <Field label="What for?" wide><input value={purpose} onChange={e => setPurpose(e.target.value)} placeholder={tAttr('e.g. Site stock for Al Qasimia school fit-out')} data-testid="mr-purpose" /></Field>
      </div>
      <LineEditor wh={wh} side="buy" lines={lines} onChange={setLines} />
    </Drawer>
  )
}

export function MRView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user } = useApp()
  const grades = useSupplierGrades()
  const mr = idx.data.materialRequests.find(x => x.id === id)
  const [sups, setSups] = useState<string[]>(idx.data.suppliers.slice(0, 3).map(s => s.id))
  if (!mr) return <Drawer title="Material request not found"><p>This request no longer exists.</p></Drawer>
  const plan = mrPlan(idx.data, mr)
  const actionable = ['Approved', 'Partly fulfilled'].includes(mr.status)
  const canMove = plan.some(p => p.transfer > 0)
  const toBuy = plan.reduce((s, p) => s + p.buy, 0)
  const trfs = idx.data.transfers.filter(t => mr.transferIds.includes(t.id))
  const rfqs = idx.data.rfqs.filter(r => mr.rfqIds.includes(r.id))
  return (
    <Drawer wide top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, materialRequestView({ ...mr, whName: idx.whs.get(mr.wh)?.name ?? '', by: userName(idx.data, mr.requestedBy) }))} data-testid="mr-print">{tx('Preview / PDF')}</Btn>} del={{ type: 'material_request', id: mr.id }} title={<>{mr.no} <StatusBadge status={mr.status} /></>} subtitle={<>{mr.purpose}</>}
      head={<DocHead items={[['Needed at', idx.whs.get(mr.wh)?.name], ['Needed by', fmtDate(mr.neededBy)], ['Requested by', userName(idx.data, mr.requestedBy)], ['Requested on', fmtDate(mr.date)]]} steps={[
        { label: 'Requested', sub: `${userName(idx.data, mr.requestedBy)} · ${fmtDate(mr.date)}`, state: 'done' },
        { label: 'Approved', sub: mr.status === 'Awaiting approval' ? 'Waiting' : mr.status === 'Rejected' ? 'Rejected' : 'Done', state: mr.status === 'Awaiting approval' ? 'current' : mr.status === 'Rejected' ? 'todo' : 'done' },
        { label: 'Transfer or buy', sub: trfs.length || rfqs.length ? [...trfs.map(t => t.no), ...rfqs.map(r => r.no)].join(', ') : 'Next', state: mr.status === 'Fulfilled' ? 'done' : actionable ? 'current' : 'todo' },
        { label: 'Fulfilled', sub: mr.status === 'Fulfilled' ? 'All lines covered' : '', state: mr.status === 'Fulfilled' ? 'done' : 'todo' },
      ]} />}
      aside={(trfs.length + rfqs.length > 0 || docPictures(idx, mr.lines)) && <>{trfs.length + rfqs.length > 0 && <AsideBlock title="Request">{trfs.map(t => <AsideRow key={t.id} label="Transfer"><button className="link" onClick={() => openDrawer({ kind: 'transfer', id: t.id })}>{t.no}</button> <StatusBadge status={t.status} /></AsideRow>)}
        {rfqs.map(r => <AsideRow key={r.id} label="Quotes"><button className="link" onClick={() => openDrawer({ kind: 'rfq', id: r.id })}>{r.no}</button> <StatusBadge status={r.status} /></AsideRow>)}</AsideBlock>}{docPictures(idx, mr.lines)}</>}
      footer={actionable ? <Actions>
        <Btn perm={['inventory', 'create']} variant={canMove ? 'primary' : 'default'} icon={<ArrowLeftRight size={16} />} disabled={busy || !canMove} onClick={() => act(d => { mrTransfer(d, mr.id, user.id) }, 'Draft transfer raised from the warehouse with spare stock. Dispatch it from Transfers.')} data-testid="mr-transfer">Transfer what's spare</Btn>
        <Btn perm={['procurement', 'create']} variant={!canMove ? 'primary' : 'default'} icon={<FileSearch size={16} />} disabled={busy || (canMove && toBuy === 0)} onClick={() => { let rid = ''; if (act(d => { rid = mrToRFQ(d, mr.id, sups, user.id).id }, 'Request for quotation sent to the chosen suppliers.')) openDrawer({ kind: 'rfq', id: rid }) }} data-testid="mr-rfq">Request quotes for the rest</Btn>
      </Actions> : undefined}>
      {mr.approvalId && <ApprovalBox approvalId={mr.approvalId} />}
      <Section title="Requested items">
        <table className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Requested')}</th><th className="num">{tx('By transfer')}</th><th className="num">{tx('By purchase')}</th><th className="num">{tx('Still open')}</th>{actionable && <th>{tx('Suggestion')}</th>}</tr></thead>
          <tbody>{mr.lines.map(l => { const p = plan.find(x => x.sku === l.sku); return <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td data-stack-label={tx('Requested')} className="num">{l.qty}</td><td data-stack-label={tx('By transfer')} className="num">{l.viaTransfer || ''}</td><td data-stack-label={tx('By purchase')} className="num">{l.viaPurchase || ''}</td><td data-stack-label={tx('Still open')} className="num"><b>{mrOutstanding(l)}</b></td>
            {actionable && <td data-stack-label={tx('Suggestion')} className="small">{p ? <span>{p.transfer > 0 && <span>Move <b>{p.transfer}</b> from {p.fromName}. </span>}{p.buy > 0 && <span>Buy <b>{p.buy}</b>.</span>}{p.onOrder > 0 && <div className="bad-text" data-testid={`mr-on-order-${l.sku}`}>Already on order for {idx.whs.get(mr.wh)?.name}: <b>{p.onOrder}</b> ({p.onOrderPOs.join(', ')}).</div>}</span> : <span className="muted">Covered</span>}</td>}</tr> })}</tbody></table>
        {actionable && <p className="muted small">Spare stock is what another warehouse holds above its reorder level after open sales orders. Anything it cannot cover goes to suppliers for quotes.</p>}
      </Section>
      {actionable && toBuy > 0 && <Section title="Suppliers to ask for quotes">
        <div className="chips">{idx.data.suppliers.map(s => <label key={s.id} className="check"><input type="checkbox" checked={sups.includes(s.id)} onChange={e => setSups(e.target.checked ? [...sups, s.id] : sups.filter(x => x !== s.id))} /> {s.name}<GradeMark card={grades.get(s.id)} /></label>)}<NewSupplierLink onAdd={id => setSups(x => x.includes(id) ? x : [...x, id])} testid="mr-new-supplier" /></div>
      </Section>}
      <RelatedDocs type="mr" id={mr.id} />
      <DocNotes kind="material_request" id={mr.id} />
      <RecordDetails ledger={false}><History docId={mr.id} kind="material_request" /></RecordDetails>
    </Drawer>
  )
}

/* =================== RFQ AND SUPPLIER QUOTE COMPARISON =================== */
export function RFQNew({ preset, start }: { preset?: RfqPreset; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const cf = (start ?? {}) as Partial<{ wh: string; sups: string[]; lines: EditLine[] }>
  const { idx, act, openDrawer, closeDrawer, prefs, user, server, serverAct, busy, branchesAllowed } = useApp()
  // on the server, only warehouses of the user's branches, and no internal (inter-branch) suppliers
  const whs = idx.data.warehouses.filter(w => !server || branchesAllowed === 'all' || branchesAllowed.includes(w.branchId))
  const supList = idx.data.suppliers.filter(s => !s.internal)
  const grades = useSupplierGrades()
  const [wh, setWh] = useState(preset?.wh ?? cf.wh ?? (prefs.warehouse !== 'all' && whs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : whs.some(w => w.id === 'WH-DXB-MAIN') ? 'WH-DXB-MAIN' : whs[0]?.id ?? ''))
  const [sups, setSups] = useState<string[]>(cf.sups ?? [])
  const [due, setDue] = useState(addDays(today(), 3))
  const [lines, setLines] = useState<EditLine[]>(preset?.lines.map(l => ({ sku: l.sku, qty: l.qty })) ?? cf.lines ?? [])
  const fromWhere = preset?.from === 'so' ? `the order ${preset.soNo ?? ''}`.trim() : preset?.from === 'low-stock' ? 'the Low Stock list' : ''
  const save = () => {
    const ls = lines.filter(l => l.sku && l.qty > 0).map(l => ({ sku: l.sku, qty: l.qty, ...lineDesc(l) }))
    if (server) {
      // saved on the server; the side panel closes and the user is back on the order or list they came from
      void serverAct(() => createRfqOnServer({ wh, dueDate: due, supplierIds: sups, lines: ls, draft: true, ...(preset?.soId ? { soId: preset.soId } : {}) }),
        r => draftSaved(r, r.docNo, `${r.docNo} saved as a draft for ${r.supplierIds.length} suppliers. Open it under Purchase › RFQ and click Submit to send it.`, `${r.docNo} saved and sent to ${r.supplierIds.length} suppliers.`)).then(r => { if (r) { if (start) openDrawer({ kind: 'rfq', id: r.id }, true); else closeDrawer() } })
      return
    }
    let id = ''
    if (act(d => { id = createRFQ(d, { wh, supplierIds: sups, dueDate: due, lines: ls, ...(preset?.soId ? { soId: preset.soId } : {}) }, user.id).id }, 'Request for quotation sent.')) openDrawer({ kind: 'rfq', id }, true)
  }
  return (
    <Drawer wide title={preset ? 'Request supplier quotes' : 'New request for quotation'} subtitle={preset ? `Filled in from ${fromWhere}. Change the items, quantities or suppliers, then send. You stay on this screen.` : 'Ask two or more suppliers to price the same items, then compare them side by side.'}
      footer={<Actions><Btn perm={['procurement', 'create']} variant="primary" disabled={busy || sups.length < 2 || !lines.some(l => l.sku && l.qty > 0)} onClick={save} data-testid="rfq-save">{server ? 'Save' : 'Send to suppliers'}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Deliver to"><MasterSelect kind="warehouse" value={wh} onChange={v => setWh(v)} testid="rfq-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Quotes due by"><input type="date" value={due} min={today()} onChange={e => setDue(e.target.value)} data-testid="rfq-due" /></Field>
        <Field label="Suppliers" wide><div className="chips" data-testid="rfq-sups">{supList.map(s => <label key={s.id} className="check"><input type="checkbox" checked={sups.includes(s.id)} onChange={e => setSups(e.target.checked ? [...sups, s.id] : sups.filter(x => x !== s.id))} data-testid={`rfq-sups-${s.id}`} /> {s.name}<GradeMark card={grades.get(s.id)} /></label>)}<NewSupplierLink onAdd={id => setSups(x => x.includes(id) ? x : [...x, id])} testid="rfq-new-supplier" /></div>
          {sups.length < 2 && <p className="small bad-text" data-testid="rfq-sups-hint">Tick at least two suppliers so their prices can be compared.</p>}</Field>
      </div>
      <LineEditor wh={wh} side="buy" lines={lines} onChange={setLines} />
    </Drawer>
  )
}

/** "Add supplier" on a submitted request (26 Dec, client): a popup with the suppliers not asked yet. The comparison stays
 *  underneath with the prices typed on it, and the suppliers already asked keep their columns. */
export function AddSupplierBtn({ id, no, invited }: { id: string; no: string; invited: string[] }) {
  const { openDrawer } = useApp()
  return <div className="inline-form rfq-add"><Btn perm={['procurement', 'create']} icon={<UserPlus size={16} />} onClick={() => openDrawer({ kind: 'rfq-suppliers', id, no, invited, keep: true })} data-testid="rfq-add-supplier">{tx('Add supplier')}</Btn></div>
}
export function RFQAddSuppliers({ id, no, invited }: { id: string; no: string; invited: string[] }) {
  const { idx, act, user, server, serverAct, busy, closeDrawer } = useApp()
  const grades = useSupplierGrades()
  const [sups, setSups] = useState<string[]>([])
  const [find, setFind] = useState('')
  const left = idx.data.suppliers.filter(s => !s.internal && !invited.includes(s.id))
  const words = find.trim().toLowerCase()
  // a ticked supplier stays in view whatever is searched
  const shown = left.filter(s => sups.includes(s.id) || s.name.toLowerCase().includes(words))
  const said = () => tf('{names} added to {no}.', { names: sups.map(x => idx.suppliers.get(x)?.name ?? '').filter(Boolean).join(', '), no })
  const save = () => {
    if (server) { void serverAct(() => addRfqSuppliersOnServer(id, sups), said).then(r => { if (r) closeDrawer() }); return }
    if (act(d => addRfqSuppliers(d, id, sups, user.id), said())) closeDrawer()
  }
  return (
    <Drawer quick dirty={sups.length > 0} title={tf('Add suppliers to {no}', { no })} subtitle={tx('Each supplier you add gets a column for their prices. Prices already entered stay.')}
      footer={<Actions><Btn perm={['procurement', 'create']} variant="primary" disabled={busy || !sups.length} onClick={save} data-testid="rfq-add-save">{tx('Add')}</Btn></Actions>}>
      {left.length > 8 && <input type="search" className="rfq-add-find" value={find} onChange={e => setFind(e.target.value)} placeholder={tAttr('Search suppliers')} aria-label={tAttr('Search suppliers')} data-testid="rfq-add-find" />}
      <div className="chips" data-testid="rfq-add-sups">{shown.map(s => <label key={s.id} className="check"><input type="checkbox" checked={sups.includes(s.id)} onChange={e => setSups(e.target.checked ? [...sups, s.id] : sups.filter(x => x !== s.id))} data-testid={`rfq-add-${s.id}`} /> {s.name}<GradeMark card={grades.get(s.id)} /></label>)}
        <NewSupplierLink onAdd={x => setSups(v => v.includes(x) ? v : [...v, x])} testid="rfq-add-new" /></div>
      {!shown.length && <p className="muted small">{tx(left.length ? 'No supplier matches.' : 'Every supplier is already on this request.')}</p>}
    </Drawer>
  )
}

function OfferCell({ rfq, supplierId, sku, low }: { rfq: RFQ; supplierId: string; sku: string; low?: number }) {
  const { act, user } = useApp()
  const rateFor = useItemRate('buy', supplierId)
  const o = rfq.offers.find(x => x.supplierId === supplierId && x.sku === sku)
  const [price, setPrice] = useState(o ? String(o.price) : '')
  const [lead, setLead] = useState(o ? String(o.leadDays) : '7')
  const [edit, setEdit] = useState(false)
  if (rfq.status === 'Open' && (edit || !o)) return (
    <span className="offer-edit">
      <input type="number" min={0} step="0.01" value={price} onChange={e => setPrice(e.target.value)} aria-label={`Price from supplier for ${sku}`} placeholder={tAttr('Price')} data-testid={`offer-${supplierId}-${sku}`} />
      <WithTax row sku={sku} excl={price === '' ? undefined : Number(price)} rate={rateFor(sku)} onExcl={v => setPrice(String(v))} testid={`offer-tax-${supplierId}-${sku}`} />
      <input type="number" min={0} step={1} value={lead} onChange={e => setLead(e.target.value)} aria-label={`Lead days for ${sku}`} title={tAttr('Lead time in days')} />
      <Btn size="sm" onClick={() => { if (act(d => recordOffer(d, rfq.id, { supplierId, sku, price: Number(price), leadDays: Number(lead) }, user.id), 'Quote recorded.')) setEdit(false) }} data-testid={`offer-save-${supplierId}-${sku}`}>Save</Btn>
    </span>)
  if (!o) return <span className="muted">No quote</span>
  const best = low !== undefined && o.price <= low + 1e-9
  return <button className={cx('offer', best && 'best')} disabled={rfq.status !== 'Open'} onClick={() => setEdit(true)} title={rfq.status === 'Open' ? 'Change this quote' : undefined}>
    <b>{fmtAED(o.price)}</b><span className="small muted">{o.leadDays} days</span>{best && <Badge tone="green">Lowest</Badge>}</button>
}

export function RFQView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user } = useApp()
  const rfq = idx.data.rfqs.find(x => x.id === id)
  const [pick, setPick] = useState('')
  const [reason, setReason] = useState('')
  if (!rfq) return <Drawer title="RFQ not found"><p>This request no longer exists.</p></Drawer>
  const c = compareRFQ(idx.data, rfq)
  const cards = scorecards(idx.data)
  const chosen = pick || c.best || ''
  const notBest = !!chosen && !!c.best && chosen !== c.best
  const po = idx.data.pos.find(p => p.id === rfq.poId)
  const mr = idx.data.materialRequests.find(m => m.id === rfq.mrId)
  const comparison = (): (string | number)[][] => [
    ['Item', 'Qty', ...c.suppliers.map(s => s.name)],
    ...rfq.lines.map(l => [l.sku, l.qty, ...c.suppliers.map(s => c.offer(s.supplierId, l.sku)?.price ?? '')]),
    ['Total', '', ...c.suppliers.map(s => (s.complete ? s.total : 'incomplete'))],
    ['Lead days', '', ...c.suppliers.map(s => s.lead)],
  ]
  const exportCsv = () => csv(`${rfq.no}-comparison.csv`, comparison())
  const comparisonReport = () => rowsReport(`${rfq.no} comparison`, `Deliver to ${idx.whs.get(rfq.wh)?.name ?? ''} · quotes due ${fmtDate(rfq.dueDate)}`, idx.data.company.legalName, comparison())
  const mail = () => { openMail(`mailto:?subject=${encodeURIComponent(`Request for quotation ${rfq.no}`)}&body=${encodeURIComponent(`Please quote your best price and lead time for delivery to ${idx.whs.get(rfq.wh)?.name} by ${fmtDate(rfq.dueDate)}:\n\n${rfq.lines.map(l => `${l.qty} x ${l.sku} ${idx.items.get(l.sku)?.name}`).join('\n')}\n\nThank you,\n${idx.data.company.name}`)}`) }
  return (
    <Drawer wide del={{ type: 'rfq', id: rfq.id }} top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, rfqView(rfq))} data-testid="rfq-print">{tx('Preview / PDF')}</Btn>} title={<>{rfq.no} <StatusBadge status={rfq.status} /></>} subtitle={tf('{n} suppliers', { n: rfq.supplierIds.length })}
      head={<DocHead items={[['Requested on', fmtDate(rfq.date)], ['Quotes due', fmtDate(rfq.dueDate)], ['Deliver to', idx.whs.get(rfq.wh)?.name], ['Quotes in', tf('{done} of {all}', { done: new Set(rfq.offers.map(o => o.supplierId)).size, all: rfq.supplierIds.length })], !!rfq.award && ['Awarded to', idx.suppliers.get(rfq.award.supplierId)?.name]]} steps={[
        ...(mr ? [{ label: 'Material request', sub: mr.no, state: 'done' as const }] : []),
        { label: 'Quotes requested', sub: fmtDate(rfq.date), state: 'done' },
        { label: 'Quotes in', sub: `${new Set(rfq.offers.map(o => o.supplierId)).size} of ${rfq.supplierIds.length}`, state: rfq.status === 'Open' ? 'current' : 'done' },
        { label: 'Awarded', sub: rfq.award ? idx.suppliers.get(rfq.award.supplierId)?.name ?? '' : '', state: rfq.status === 'Awarded' ? 'done' : 'todo' },
        { label: 'Purchase order', sub: po ? po.no : '', state: po ? 'done' : 'todo' },
      ]} />}
      aside={<><AsideBlock title="Comparison">
        {c.best && <AsideRow label="Lowest complete"><ProfileLink type="suppliers" id={c.best} /></AsideRow>}
        {c.saving > 0 && <AsideRow label="Saving vs highest">{fmtAED(c.saving)}</AsideRow>}
        {mr && <AsideRow label="From"><button className="link" onClick={() => openDrawer({ kind: 'mr', id: mr.id })}>{mr.no}</button></AsideRow>}
        {po && <AsideRow label="Purchase order"><button className="link" onClick={() => openDrawer({ kind: 'po', id: po.id })}>{po.no}</button> <StatusBadge status={poStatusOf(idx.data, po)} /></AsideRow>}
        {rfq.award?.reason && <AsideRow label="Award reason">{rfq.award.reason}</AsideRow>}
      </AsideBlock>{docPictures(idx, rfq.lines)}</>}
      footer={<Actions>
        {rfq.status === 'Open' && <>
          <WrapSelect value={chosen} onChange={e => setPick(e.target.value)} aria-label="Supplier to award" data-testid="rfq-pick" data-rec-kind="supplier">{c.suppliers.filter(s => s.complete).length === 0 && <option value="">{tx('No complete quote yet')}</option>}
            {c.suppliers.filter(s => s.complete).map(s => <option key={s.supplierId} value={s.supplierId}>{s.name} · {fmtAED(s.total)}</option>)}</WrapSelect>
          {notBest && <input className="inline-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Why not the lowest? e.g. faster delivery')} aria-label={tAttr('Award reason')} data-testid="rfq-reason" />}
          <Btn perm={['procurement', 'create']} variant="primary" icon={<Trophy size={16} />} disabled={busy || !chosen} onClick={() => { let pid = ''; if (act(d => { pid = awardRFQ(d, rfq.id, chosen, reason, user.id).id }, 'Awarded. Purchase order raised at the quoted prices.')) openDrawer({ kind: 'po', id: pid }) }} data-testid="rfq-award">Award and raise PO</Btn>
          <Btn variant="ghost" icon={<X size={15} />} onClick={() => act(d => cancelRFQ(d, rfq.id, user.id), `${rfq.no} cancelled.`)}>Cancel RFQ</Btn>
        </>}
        <ExportButton own={{ csv: exportCsv }} read={comparisonReport} testid="rfq-export" />
        <Btn variant="ghost" icon={<Mail size={15} />} onClick={mail}>Email to suppliers</Btn>
      </Actions>}>
      <Section title="Supplier quotes side by side">
        {rfq.status === 'Open' && <AddSupplierBtn id={rfq.id} no={rfq.no} invited={rfq.supplierIds} />}
        <div className="table-scroll"><table data-qcols="4" className="dt rfq-matrix" data-testid="rfq-matrix">
          <thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th>{c.suppliers.map(s => <th key={s.supplierId} className={cx(s.supplierId === c.best && 'best-col')}>{s.name}</th>)}</tr></thead>
          <tbody>{rfq.lines.map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span><div className="small muted">Last cost {fmtAED(idx.items.get(l.sku)?.cost ?? 0)}</div></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num">{l.qty}</td>
            {c.suppliers.map(s => <td key={s.supplierId} className={cx(s.supplierId === c.best && 'best-col')}><OfferCell rfq={rfq} supplierId={s.supplierId} sku={l.sku} low={c.lowest.get(l.sku)} /></td>)}</tr>)}</tbody>
          <tfoot><tr><th>{tx('Total (net)')}</th><th /><th /><th />{c.suppliers.map(s => <th key={s.supplierId} className={cx('num', s.supplierId === c.best && 'best-col')}>{s.complete ? fmtAED(s.total) : <span className="muted small">{s.priced} of {rfq.lines.length} priced</span>}</th>)}</tr>
            <tr><th>{tx('Delivery')}</th><th /><th /><th />{c.suppliers.map(s => <th key={s.supplierId} className={cx('num small', s.supplierId === c.best && 'best-col')}>{s.priced ? `${s.lead} days` : ''}</th>)}</tr>
            <tr><th>{tx('Scorecard')}</th><th /><th /><th />{c.suppliers.map(s => { const g = cards.find(x => x.supplierId === s.supplierId); return <th key={s.supplierId} className={cx('num small', s.supplierId === c.best && 'best-col')} data-testid={`rfq-grade-${s.supplierId}`}>{g ? `${g.grade} · ${g.score}/100` : 'New supplier'}</th> })}</tr></tfoot>
        </table></div>
        {rfq.status === 'Open' && <p className="muted small">Type each supplier's price and lead time as their quote comes in. The lowest price per item is marked; the highlighted column is the lowest complete offer.</p>}
      </Section>
      <RelatedDocs type="rfq" id={rfq.id} />
      <DocNotes kind="rfq" id={rfq.id} />
      <RecordDetails ledger={false}><History docId={rfq.id} kind="rfq" /></RecordDetails>
    </Drawer>
  )
}

/* =================== PURCHASE RETURN / DEBIT NOTE =================== */
export function PRNNew({ poId, draft }: { poId: string; draft?: DraftEdit }) {
  const { idx, act, openDrawer, user, server, serverAct, busy } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? {}) as Partial<{ poId: string; qty: Record<string, number>; warranty: boolean; reason: string; adj: AdjustForm }>
  const po = idx.data.pos.find(p => p.id === (df.poId ?? poId))
  const [qty, setQty] = useState<Record<string, number>>(df.qty ?? {})
  const [warranty, setWarranty] = useState(df.warranty ?? false)
  const [reason, setReason] = useState(df.reason ?? '')
  // BRD v1.3, BR-79: the supplier's return authorisation or photos, attached while returning
  const att = usePendingFiles('buy')
  // client 26 Dec: the round-off of the debit note, typed freely; until then the return of everything billed gives back what is left of the bills'
  const rateFor = useItemRate('buy', po?.supplierId)
  const rows = po ? returnable(idx.data, po.id) : []
  const billed = !!po && idx.data.bills.some(b => billPoIds(b).includes(po.id))
  const adj = useAdjust(df.adj, { roundOff: po && billed && rows.every(r => (qty[r.sku] ?? 0) === r.left) ? debitRoundLeft(idx.data, po.id) : 0 })
  const sum = adjustSum(rows.map(r => { const l = po?.lines.find(x => x.sku === r.sku), n = qty[r.sku] ?? 0
    return { net: n * (l?.netUnit ?? r.cost), share: billed && l?.qty ? round2((l.docShare ?? 0) * n / l.qty) : 0, rate: rateFor(r.sku, l?.tax) } }), adj)
  if (!po) return <Drawer title="Purchase order not found"><p>This order no longer exists.</p></Drawer>
  const net = round2(rows.reduce((s, r) => s + (qty[r.sku] ?? 0) * r.cost, 0))
  // PROfixs save concept (BR-104 stage 3): Save keeps the return as a draft; Submit sends the goods back and raises the debit note
  const saveOnServer = () => void serverAct(() => asDraft({ docType: 'purchase_return', form: { poId: po.id, qty, warranty, reason, adj: adj.form }, summary: { party: idx.suppliers.get(po.supplierId)?.name ?? '', amount: net, date: today(), text: [po.no, reason.trim(), rows.filter(r => (qty[r.sku] ?? 0) > 0).map(r => `${qty[r.sku]} × ${r.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
    () => purchaseReturnOnServer({ poId: po.id, reason, warranty, roundOff: adj.sent.roundOff, lines: rows.map((r, i) => ({ lineNo: i + 1, qty: qty[r.sku] ?? 0 })) })),
    r => `Return ${r.docNo} posted with debit note ${r.debitNoteNo}.${Number(r.unbilled) > 0 ? ` ${fmtAED(Number(r.unbilled))} comes off the bill still to come.` : ''}${Number(r.applied) > 0 ? ` ${fmtAED(Number(r.applied))} is set off against ${r.billNo}.` : ''}${Number(r.refundDue) > 0 ? ` ${fmtAED(Number(r.refundDue))} is due back from the supplier.` : ''}`)
    .then(async r => { if (r && isReturnRequest(r)) { await att.uploadTo('return_request', r.returnRequest.id); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, true); return } if (r) { await att.uploadTo('purchase_return', r.id); openDrawer({ kind: 'prn', id: r.id }, true) } })
  const save = () => { if (server) return saveOnServer(); let id = ''; if (act(d => { id = createPurchaseReturn(d, { poId: po.id, reason, lines: rows.map(r => ({ sku: r.sku, qty: qty[r.sku] ?? 0 })) }, user.id).id }, 'Goods returned and debit note raised.')) openDrawer({ kind: 'prn', id }, true) }
  return (
    <Drawer wide title={draftTitle(draft, 'purchase return', `Return goods on ${po.no}`)} subtitle={<><ProfileLink type="suppliers" id={po.supplierId} /> · from {idx.whs.get(po.wh)?.name}</>}
      footer={<Actions><SaveNeeds needs={[!rows.some(r => (qty[r.sku] ?? 0) > 0) && 'a quantity to return']} /><Btn perm={['procurement', 'post']} variant="primary" icon={<Undo2 size={16} />} disabled={busy || !rows.some(r => (qty[r.sku] ?? 0) > 0)} onClick={save} data-testid="prn-save">{server ? 'Save' : 'Return and raise debit note'}</Btn></Actions>}>
      <table data-qcols="4 5 7" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Received')}</th><th className="num">{tx('Already returned')}</th><th className="num">{tx('Unit cost')}</th><th className="num">{tx('Return now')}</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.sku}><td className="nm-cell"><b><ItemLink sku={r.sku} /></b> <span className="muted">{idx.items.get(r.sku)?.name}</span></td><ItemCols sku={r.sku} desc={r.desc} /><td className="num">{r.received}</td><td className="num">{r.returned || ''}</td><td className="num">{fmtAED(r.cost)}</td>
          <td className="num">{r.left > 0 ? <input type="number" className="amt" min={0} max={r.left} value={qty[r.sku] ?? ''} placeholder="0" onChange={e => setQty({ ...qty, [r.sku]: Math.max(0, Math.floor(Number(e.target.value))) })} aria-label={`Return quantity for ${r.sku}`} data-testid={`prn-qty-${r.sku}`} /> : <span className="muted">—</span>}</td></tr>)}</tbody></table>
      {server ? <AdjustTotals sum={sum} a={adj} id="prn" testid="prn-totals" grand="Debit note" noDiscount fx={po.fx} />
        : <div className="totals"><span>{tx('Net')} {fmtAED(net)}</span><span>{VAT_LABEL} {fmtAED(net * VAT_RATE)}</span><b>Debit note {fmtAED(net * (1 + VAT_RATE))}</b></div>}
      <div className="form-grid"><Field label="Reason" wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('e.g. Damaged in transit, wrong specification')} data-testid="prn-reason" /></Field></div>
      <WarrantyTick value={warranty} set={setWarranty} />
      {att.picker}
      <p className="muted small">{server ? "Stock leaves at what it cost on this order, so a plain return makes no profit or loss. Goods not billed yet come off the supplier's next bill; goods already billed raise a debit note at the billed price with VAT, set off against the order's open bill (any rest is due back from the supplier)."
        : "Stock leaves at the purchase price. If the goods are already billed, the debit note is set off against the supplier's bill; if not, it comes off the next bill."}</p>
    </Drawer>
  )
}

export function PRNView({ id }: { id: string }) {
  const { idx, openDrawer, can } = useApp()
  const r = idx.data.purchaseReturns.find(x => x.id === id)
  if (!r) return <Drawer title="Return not found"><p>This return no longer exists.</p></Drawer>
  const po = idx.data.pos.find(p => p.id === r.poId)
  const bill = idx.data.bills.find(b => b.id === r.billId)
  const sup = idx.suppliers.get(r.supplierId)
  const mail = () => { openMail(`mailto:${sup?.email ?? ''}?subject=${encodeURIComponent(`Debit note ${r.debitNoteNo} against ${po?.no}`)}&body=${encodeURIComponent(`Dear ${sup?.contact ?? 'team'},\n\nWe have returned the following goods (${r.reason}):\n${r.lines.map(l => `${l.qty} x ${l.sku} @ ${l.cost.toFixed(2)}`).join('\n')}\n\nDebit note ${r.debitNoteNo}: AED ${r.total.toFixed(2)} incl. VAT.\n\nRegards,\n${idx.data.company.name}`)}`) }
  return (
    <Drawer wide del={{ type: 'purchase_return', id: r.id }} top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, debitNoteView(r))} data-testid="prn-print">{tx('Preview / PDF')}</Btn>} title={<>{r.no} <StatusBadge status="Returned" /> <Badge tone="amber">Debit note {r.debitNoteNo}</Badge></>} subtitle={<ProfileLink type="suppliers" id={r.supplierId} />}
      head={<ProgressStrip items={[['Date', fmtDate(r.date)], ['Reason', r.reason], !!r.costCentre && ['Cost centre', <CostCentreShown key="cc" cc={r.costCentre} testid="prn-cc-view" />], ['Total', fmtAED(r.total)], ['Treatment', r.mode === 'debit-note' ? `Set off against ${bill?.no ?? 'supplier account'}` : bill ? `Taken off ${bill.no}` : 'Comes off the next bill'], !!po && ['Purchase order', <button key="po" className="link" onClick={() => openDrawer({ kind: 'po', id: po.id })}>{po.no}</button>], !!bill && ['Bill', <button key="b" className="link" onClick={() => openDrawer({ kind: 'bill', id: bill.id })}>{bill.no}</button>]]} of={(!!r.poId || !!r.billId) && { type: 'purchase_return', id: r.id }} testid="prn-progress" />}
      aside={<><PartyBlock title="Supplier" id={r.supplierId} type="suppliers" />
        <AsideBlock title="Debit note"><AsideRow label="Net">{fmtAED(r.net)}</AsideRow><AsideRow label="VAT 5%">{fmtAED(r.vat)}</AsideRow>{r.docDiscount ? <AsideRow label="Discount given back"><span data-testid="prn-view-discount">{fmtAED(r.docDiscount)}</span></AsideRow> : null}{r.roundOff ? <AsideRow label="Round off"><span data-testid="prn-view-round-off">{roundShown(r.roundOff)}</span></AsideRow> : null}<AsideRow label="Total">{fmtAED(r.total)}</AsideRow>
</AsideBlock>{docPictures(idx, r.lines)}</>}
      footer={<Actions><Btn variant="ghost" icon={<Mail size={15} />} onClick={mail}>Email debit note</Btn></Actions>}>
      <FxLine fx={bill?.fx ?? po?.fx} total={r.total} what="debit note" />
      <ReturnedTogether side="supplier" id={r.id} />
      <Section title="Returned items">
        <div className="dt-scroll lines-scroll"><table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit cost')}</th><th className="num">{tx('Value')}</th></tr></thead>
          <tbody>{r.lines.map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td data-stack-label={tx('Qty')} className="num"><span>{l.qty}</span><LotLines sku={l.sku} batches={l.batches} testid={`prn-lot-${l.sku}`} /></td><td data-stack-label={tx('Unit cost')} className="num">{fmtAED(l.cost)}</td><td data-stack-label={tx('Value')} className="num">{fmtAED(l.qty * l.cost)}</td></tr>)}</tbody></table></div>
      </Section>
      {/* BRD v1.3, BR-79: the documents dropbox on the purchase return */}
      <Attachments docType="purchase_return" docId={r.id} canAdd={can('procurement', 'create') || can('procurement', 'post') || can('finance', 'create')} />
      <RelatedDocs type="return" id={r.id} />
      <DocNotes kind="purchase_return" id={r.id} />
      <RecordDetails><Section title="Finance posting">{SERVER ? <ServerPostings sourceId={r.id} /> : <Postings sourceId={r.poId} />}</Section>
      <History docId={r.id} kind="purchase_return" /></RecordDetails>
    </Drawer>
  )
}

/* =================== SUPPLIER QUOTES FROM A SALES ORDER (10 Dec) =================== */
/** On a confirmed sales order that the warehouse cannot cover and nothing is sourcing yet: ask suppliers for quotes for
 *  the short quantities, from the order itself. Once quotes are asked for, the button goes and the RFQ shows instead;
 *  if that RFQ is cancelled, the button comes back. */
function useSoRfq(so: SalesOrder) {
  const { idx, openDrawer } = useApp()
  const rfqOk = useRfqOk()
  const linked = useLinkedRfqs(so.id)
  const d = idx.data
  const live = so.status === 'Confirmed' || so.status === 'Partly delivered'
  const src = (sku: string) => { const l = so.lines.find(x => x.sku === sku); return l?.boSource ? l.boSource : liveSource(d, so.boSources?.[sku]) }
  const short = live ? orderAllocation(d, so).filter(a => a.backOrdered > 0 && !src(a.sku)?.id) : []
  const active = (linked ?? []).filter(r => r.status !== 'Cancelled')
  const canAsk = rfqOk && linked !== null && short.length > 0 && !active.length
  const ask = () => openDrawer({ kind: 'rfq-ask', keep: true, preset: { wh: so.wh, soId: so.id, soNo: so.no, from: 'so', lines: short.map(a => ({ sku: a.sku, qty: a.backOrdered })) } })
  return { canAsk, short, linked: linked ?? [], ask }
}
/** The step in the order's action bar, beside the delivery and invoice steps. */
export function SORfqButton({ so }: { so: SalesOrder }) {
  const { busy } = useApp()
  const r = useSoRfq(so)
  return r.canAsk ? <Btn icon={<FileSearch size={16} />} disabled={busy} onClick={r.ask} data-testid="so-rfq">Request supplier quotes</Btn> : null
}
/** The sales order's footer: the delivery and invoice steps, then the other steps (change, request supplier quotes, print), at most
 *  three in view and the rest under More (UAT 11 Dec). */
export function SOFootActions({ so, first, rest, after }: { so: SalesOrder; first: (ReactElement | false | undefined | null)[]; rest: (ReactElement | false | undefined | null)[]; after: (ReactElement | false | undefined | null)[] }) {
  const { busy } = useApp()
  const rfq = useSoRfq(so)
  // 26 Dec: buy what the order is short of, in one popup; it goes once everything short is being bought or quoted
  const buy = useBuyShortage(so)
  const keep = (xs: (ReactElement | false | undefined | null)[]) => xs.filter((x): x is ReactElement => !!x)
  return <>{buy.popup}<FootActions first={keep(first)} rest={[...(buy.can ? [<Btn key="buy-short" icon={<ShoppingCart size={16} />} disabled={busy} onClick={buy.open} data-testid="so-buy-short">Buy the shortage</Btn>] : []), ...keep(rest), ...(rfq.canAsk ? [<Btn key="rfq" icon={<FileSearch size={16} />} disabled={busy} onClick={rfq.ask} data-testid="so-rfq">Request supplier quotes</Btn>] : []), ...keep(after)]} /></>
}
/** What is short and the quotes asked for from this order. */
export function SOSupplierQuotes({ so }: { so: SalesOrder }) {
  const { idx } = useApp()
  const r = useSoRfq(so)
  const openRfq = useOpenRfq()
  if (!r.canAsk && !r.linked.length) return null
  return (
    <Section title="Supplier quotes">
      {r.canAsk && <p className="small muted" data-testid="so-rfq-hint">{idx.whs.get(so.wh)?.name} is short of {r.short.map(a => `${a.backOrdered} × ${a.sku}`).join(', ')} for this order, and nothing is on order for it yet. Use <b>Request supplier quotes</b> at the top of this order to ask two or more suppliers to price it, then award the best offer.</p>}
      {r.linked.length > 0 && <table className="dt dt-stack" data-testid="so-rfqs"><thead><tr><th>{tx('Request')}</th><th>{tx('Status')}</th><th>{tx('Quotes in')}</th><th>{tx('Purchase order')}</th></tr></thead>
        <tbody>{r.linked.map(q => <tr key={q.id}><td><button className="link" onClick={() => openRfq(q.id)} data-testid={`so-rfq-${q.no}`}>{q.no}</button></td><td data-stack-label={tx('Status')}><StatusBadge status={q.status} /></td><td data-stack-label={tx('Quotes in')}>{q.quoted} of {q.suppliers}</td><td data-stack-label={tx('Purchase order')}>{q.poNo ?? <span className="muted">Not awarded yet</span>}</td></tr>)}</tbody></table>}
    </Section>
  )
}
