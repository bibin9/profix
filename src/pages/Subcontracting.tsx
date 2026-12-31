import { firstStore } from '../components/CrmFields'
import { tGoods } from '../lib/goodsWords'
import { useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { Factory, PackageOpen, Pencil, Receipt, Truck } from 'lucide-react'
import { useApp } from '../lib/store'
import { billSubcontract, cancelSubcontract, changeSubcontract, closeSubcontract, createSubcontractOrder, receiveFinished, receivedQty, scoActions, scoNeeds, scos, sendMaterials, submitSubcontract } from '../lib/subcontract'
import { scoBill, scoReceive, scoSave, scoStep } from '../lib/mfgServer'
import { lotBody } from '../lib/server'
import { lotGap, type Lot } from '../lib/lots'
import { useRun } from '../lib/useRun'
import { tf, t as tx } from '../lib/i18n'
import { balance } from '../lib/engine'
import type { Data } from '../lib/types'
import type { SubcontractOrder } from '../lib/subcontract'
import { BatchBoxes, LotGapNote } from '../components/BatchBoxes'
import { History } from '../components/Approvals'
import { DocNotes, useNotesWaiting } from '../components/DocNotes'
import { RecordDetails } from '../components/RecordDetails'
import { Postings } from '../drawers/common'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, FormCtl } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { PartyRating } from '../drawers/PartyRating'

const tone = (s: string) => (s === 'Received' ? 'green' : s === 'Cancelled' ? 'neutral' : s === 'To send' ? 'amber' : 'blue') as 'green' | 'neutral' | 'amber' | 'blue'

/** Manufacturing › Subcontracting: an outside workshop makes goods from our materials and bills only for the work. */
export function SubcontractingPage() {
  const { idx, user, busy, can, openDrawer, server } = useApp()
  const run = useRun()
  const d = idx.data
  const list = [...scos(d)].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const boms = (d.boms ?? []).filter(b => b.active)
  const ourWhs = d.warehouses.filter(w => !w.subcontractor)
  const scoBlank = () => ({ supplierId: '', bomId: '', qty: '', rate: '', wh: firstStore(ourWhs, 'all'), expected: addDays(today(), 10) })
  const [f, setF] = useState(scoBlank)
  const [open, setOpen] = useState<string | null>(list[0]?.id ?? null)
  const [recv, setRecv] = useState('')
  const [ref, setRef] = useState('')
  const [lot, setLot] = useState<Lot>()
  /** the draft whose figures are in the form, while it is being changed */
  const [edit, setEdit] = useState<string | null>(null)
  const sel = list.find(o => o.id === open)
  const canSave = server ? can('manufacturing', 'create') : can('manufacturing', 'post') || can('procurement', 'post')
  const canPost = server ? can('manufacturing', 'post') : canSave
  const canBill = server ? can('finance', 'create') : canPost
  const sup = (o: SubcontractOrder) => o.srv?.supplier ?? d.suppliers.find(s => s.id === o.supplierId)?.name ?? o.supplierId
  const acts = sel ? scoActions(d, sel) : []
  const left = sel ? sel.qty - receivedQty(sel) : 0, got = Number(recv || left)
  const gap = sel ? lotGap(d, idx.items, [{ sku: sel.sku, qty: got, lot }]) : ''
  const pickOrder = (id: string) => { setOpen(id); setRecv(''); setRef(''); setLot(undefined) }
  useNotesWaiting('subcontract_order', pickOrder)
  const blank = () => { setEdit(null); setF(scoBlank()) }
  const save = async () => {
    let id = edit ?? ''
    const body = { supplierId: f.supplierId, bomId: f.bomId, qty: Number(f.qty), rate: Number(f.rate), wh: f.wh, expected: f.expected }, was = edit ? list.find(o => o.id === edit) : undefined
    if (await run(dd => { if (edit) changeSubcontract(dd, edit, body, user.id); else id = createSubcontractOrder(dd, { ...body, draft: true }, user.id).id },
      async () => { id = (await scoSave(body, was?.srv && { id: was.id, version: was.srv.version })).id }, 'Subcontract order saved as a draft. Submit it, then send the materials.')) { pickOrder(id); blank() }
  }
  const step = (o: SubcontractOrder, s: 'submit' | 'cancel' | 'close' | 'send', local: (dd: Data) => unknown, ok: string) => void run(local, () => scoStep(o.id, s), ok)
  const atSub = scos(d).filter(o => o.status === 'At subcontractor' || o.status === 'Partly received')
  const heldValue = d.warehouses.filter(w => w.subcontractor).reduce((s, w) => s + d.items.reduce((t, it) => t + balance(d, it.sku, w.id) * it.cost, 0), 0)
  const noCost = (d.boms ?? []).some(b => b.noCost)
  const unbilled = scos(d).reduce((s, o) => s + o.receipts.filter(r => !r.billId).reduce((t, r) => t + r.service, 0), 0)

  return (
    <div>
      <PageHeader title="Subcontracting" subtitle={<span className="muted">An outside workshop makes or finishes goods from your materials. Send them the components (they stay your stock), receive the finished goods, and book their bill for the work only. Finished goods cost the materials used plus the subcontractor's charge.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageOpen size={18} />} label="Waiting to send" value={String(scos(d).filter(o => o.status === 'To send').length)} sub="orders, materials still here" testid="sco-tosend" />
        <Kpi icon={<Factory size={18} />} label="At subcontractors" value={String(atSub.length)} sub={noCost ? 'orders with them now' : tf('{amount} of our stock with them', { amount: fmtAED(heldValue) })} />
        <Kpi icon={<Truck size={18} />} label="Due back" value={String(atSub.filter(o => o.expected < today()).length)} sub="past the expected date" tone={atSub.some(o => o.expected < today()) ? 'amber' : 'teal'} />
        <Kpi icon={<Receipt size={18} />} label="Work not billed" value={fmtAED(unbilled)} sub="received, bill not booked yet" />
      </div>

      {canSave && <Section gridKeys title={edit ? tf('Change {name}', { name: list.find(o => o.id === edit)?.no ?? '' }) : 'New subcontract order'}>
        <div className="form-grid" data-testid="sco-form">
          <Field label="Subcontractor" required><MasterSelect kind="supplier" value={f.supplierId} onChange={v => setF(x => ({ ...x, supplierId: v }))} testid="sco-supplier"><option value="">{tx('Choose…')}</option>{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{f.supplierId && <PartyRating type="suppliers" id={f.supplierId} />}</Field>
          <Field label="Item to make (bill of materials)" required><MasterSelect kind="bom" value={f.bomId} onChange={v => setF(x => ({ ...x, bomId: v }))} testid="sco-bom" data-long-name=""><option value="">{tx('Choose…')}</option>{boms.map(b => <option key={b.id} value={b.id}>{b.sku} · {d.items.find(i => i.sku === b.sku)?.name} ({b.no})</option>)}</MasterSelect></Field>
          <Field label="Quantity" required><input value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} inputMode="numeric" data-testid="sco-qty" /></Field>
          <Field label="Their charge per unit (AED)" required><input value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} inputMode="decimal" data-testid="sco-rate" /></Field>
          <Field label="Our warehouse" required><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF(x => ({ ...x, wh: v }))} testid="sco-wh">{ourWhs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <Field label="Expected back"><input type="date" value={f.expected} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => void save()} data-testid="sco-create">Save</Btn><FormCtl dirty={!!edit || JSON.stringify(f) !== JSON.stringify(scoBlank())} onReset={blank} onCancel={blank} /></div>
      </Section>}

      {sel && <Section del={{ type: 'subcontract_order', id: sel.id, onDeleted: () => setOpen(null) }} edit={acts.includes('edit') && canSave && <Btn icon={<Pencil size={16} />} onClick={() => { setEdit(sel.id); setF({ supplierId: sel.supplierId, bomId: sel.bomId, qty: String(sel.qty), rate: String(sel.rate), wh: sel.wh, expected: sel.expected }); document.querySelector('[data-testid="sco-form"]')?.scrollIntoView({ block: 'center' }) }} data-testid="sco-edit">Edit</Btn>} title={<>{tf('{no} · {q} × {sku} from {name}', { no: sel.no, q: sel.qty, sku: sel.sku, name: sup(sel) })} <Badge tone={tone(sel.status)}>{sel.status}</Badge></>}>
        <div data-testid="sco-detail">
          <p className="small muted">{tf('Ordered {date} · expected back {back} · their charge {rate} per unit · received {got} of {q}', { date: fmtDate(sel.date), back: fmtDate(sel.expected), rate: fmtAED(sel.rate), got: receivedQty(sel), q: sel.qty })}</p>
          <DataTable compact cols={[
            { key: 'sku', label: 'Component' }, { key: 'need', label: 'Needed', type: 'qty' }, { key: 'sent', label: 'Sent', type: 'qty' }, { key: 'left', label: 'To send', type: 'qty' },
            { key: 'here', label: 'Free here', type: 'qty' }, { key: 'there', label: 'At subcontractor', type: 'qty' },
          ]} rows={scoNeeds(d, sel).map(n => ({ _id: n.sku, sku: `${n.sku} · ${d.items.find(i => i.sku === n.sku)?.name ?? ''}`, need: n.need, sent: n.sent, left: n.left, here: n.here, there: n.there }))} />
          {sel.status === 'To send' && !acts.includes('send') && canPost && <p className="small warn-text" data-testid="sco-short">{tf('Not enough in stock to send: {list}. Buy or transfer them first.', { list: scoNeeds(d, sel).filter(n => n.here < n.left).map(n => `${n.left - n.here} × ${n.sku}`).join(', ') })}</p>}
          <div className="inline-form">
            {canSave && acts.includes('submit') && <Btn variant="primary" disabled={busy} onClick={() => step(sel, 'submit', dd => submitSubcontract(dd, sel.id, user.id), tf('{no} submitted. Send the materials next.', { no: sel.no }))} data-testid="sco-submit">Submit</Btn>}
            {canPost && acts.includes('send') && <Btn variant="primary" disabled={busy} onClick={() => step(sel, 'send', dd => sendMaterials(dd, sel.id, user.id), tf('Materials sent to {name}. They are still your stock.', { name: sup(sel) }))} data-testid="sco-send">Send materials</Btn>}
            {canPost && acts.includes('receive') && <>
              <label className="tf"><span>Finished units received</span><input value={recv} onChange={e => setRecv(e.target.value)} inputMode="numeric" placeholder={String(left)} data-testid="sco-recv-qty" /></label>
              <BatchBoxes sku={sel.sku} qty={got} lot={lot} onChange={setLot} testid="sco" />
              <Btn variant="primary" disabled={busy || !(got > 0) || !!gap} onClick={() => void run(dd => receiveFinished(dd, sel.id, got, user.id), () => scoReceive(sel.id, { qty: got, ...lotBody({ qty: got, lot }) }), 'Finished goods received at material plus service cost.').then(ok => { if (ok) { setRecv(''); setLot(undefined) } })} data-testid="sco-receive">Receive finished goods</Btn></>}
            {canBill && acts.includes('bill') && <>
              <label className="tf"><span>Their invoice no.</span><input value={ref} onChange={e => setRef(e.target.value)} data-testid="sco-bill-ref" /></label>
              <Btn disabled={busy} onClick={() => void run(dd => billSubcontract(dd, sel.id, ref, user.id), () => scoBill(sel.id, ref), 'Subcontractor bill booked for the work.').then(ok => { if (ok) setRef('') })} data-testid="sco-bill">Book their bill</Btn></>}
            {canPost && acts.includes('close') && <Btn disabled={busy} onClick={() => step(sel, 'close', dd => closeSubcontract(dd, sel.id, user.id), tf('{no} closed. Materials not used came back to your warehouse.', { no: sel.no }))} data-testid="sco-close">Close and take the rest back</Btn>}
            {canPost && acts.includes('cancel') && <Btn disabled={busy} onClick={() => step(sel, 'cancel', dd => cancelSubcontract(dd, sel.id, user.id), 'Subcontract order cancelled.')} data-testid="sco-cancel">Cancel order</Btn>}
          </div>
          <LotGapNote gap={acts.includes('receive') && canPost ? gap : ''} testid="sco-lot-gap" />
          {sel.receipts.length > 0 && <DataTable compact cols={[
            { key: 'no', label: tGoods('Receipt') }, { key: 'date', label: 'Date', type: 'date' }, { key: 'qty', label: 'Units', type: 'qty' }, ...(noCost ? [] : [{ key: 'material', label: 'Materials used', type: 'aed' as const, total: true }]),
            { key: 'service', label: 'Their charge', type: 'aed', total: true }, ...(noCost ? [] : [{ key: 'unitCost', label: 'Cost per unit', type: 'aed' as const }]), { key: 'bill', label: 'Bill', render: r => r._bill && can('finance', 'view') ? <button className="link" onClick={() => openDrawer({ kind: 'bill', id: String(r._bill) })}>{String(r.bill)}</button> : String(r.bill) },
          ]} rows={sel.receipts.map(r => ({ _id: r.id, no: r.no, date: r.date, qty: r.qty, material: r.material, service: r.service, unitCost: r.unitCost, _bill: r.billId, bill: r.billId ? r.billNo ?? d.bills.find(b => b.id === r.billId)?.no ?? '' : tx('Not billed') }))} />}
          {sel.srv && <DocNotes kind="subcontract_order" id={sel.id} />}
          {sel.srv && <RecordDetails><Section title="Finance posting"><Postings sourceId={sel.id} /></Section><History docId={sel.id} kind="subcontract_order" /></RecordDetails>}
        </div>
      </Section>}

      <Section title="Subcontract orders">
        <div data-testid="sco-list"><DataTable compact cols={[
          { key: 'no', label: 'Order' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'sup', label: 'Subcontractor' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', type: 'qty' }, { key: 'recv', label: 'Received', type: 'qty' },
          { key: 'expected', label: 'Expected', type: 'date' }, { key: 'value', label: 'Their charge', type: 'aed' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={list.map(o => ({ _id: o.id, no: o.no, date: o.date, sup: sup(o), item: o.sku, qty: o.qty, recv: receivedQty(o), expected: o.expected, value: o.rate * o.qty, status: o.status }))} onRowClick={r => pickOrder(String(r._id))} empty="No subcontract orders yet." /></div>
      </Section>
    </div>
  )
}
