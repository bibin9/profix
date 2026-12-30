import { firstStore } from '../components/CrmFields'
import { tGoods } from '../lib/goodsWords'
import { useState } from 'react'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Factory, PackageOpen, Receipt, Truck } from 'lucide-react'
import { useApp } from '../lib/store'
import { billSubcontract, cancelSubcontract, createSubcontractOrder, needsFor, receiveFinished, receivedQty, scos, sendMaterials, toSend } from '../lib/subcontract'
import { balance, notBelowZero } from '../lib/engine'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, FormCtl } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { PartyRating } from '../drawers/PartyRating'

const tone = (s: string) => (s === 'Received' ? 'green' : s === 'Cancelled' ? 'neutral' : s === 'To send' ? 'amber' : 'blue') as 'green' | 'neutral' | 'amber' | 'blue'

/** Manufacturing › Subcontracting: an outside workshop makes goods from our materials and bills only for the work. */
export function SubcontractingPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const list = [...scos(d)].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const boms = (d.boms ?? []).filter(b => b.active)
  const ourWhs = d.warehouses.filter(w => !w.subcontractor)
  const scoBlank = () => ({ supplierId: d.suppliers.find(s => s.id === 's-scw1')?.id ?? d.suppliers[0]?.id ?? '', bomId: boms[0]?.id ?? '', qty: '', rate: '', wh: firstStore(ourWhs, 'all'), expected: addDays(today(), 10) })
  const [f, setF] = useState(scoBlank)
  const [open, setOpen] = useState<string | null>(list[0]?.id ?? null)
  const [recv, setRecv] = useState('')
  const [ref, setRef] = useState('')
  const sel = list.find(o => o.id === open)
  const canPost = can('manufacturing', 'post') || can('procurement', 'post')
  const sup = (id: string) => d.suppliers.find(s => s.id === id)?.name ?? id
  const atSub = scos(d).filter(o => o.status === 'At subcontractor' || o.status === 'Partly received')
  const heldValue = d.warehouses.filter(w => w.subcontractor).reduce((s, w) => s + d.items.reduce((t, it) => t + balance(d, it.sku, w.id) * it.cost, 0), 0)
  const unbilled = scos(d).reduce((s, o) => s + o.receipts.filter(r => !r.billId).reduce((t, r) => t + r.service, 0), 0)

  return (
    <div>
      <PageHeader title="Subcontracting" subtitle={<span className="muted">An outside workshop makes or finishes goods from your materials. Send them the components (they stay your stock), receive the finished goods, and book their bill for the work only. Finished goods cost the materials used plus the subcontractor's charge.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageOpen size={18} />} label="Waiting to send" value={String(scos(d).filter(o => o.status === 'To send').length)} sub="orders, materials still here" testid="sco-tosend" />
        <Kpi icon={<Factory size={18} />} label="At subcontractors" value={String(atSub.length)} sub={`${fmtAED(heldValue)} of our stock with them`} />
        <Kpi icon={<Truck size={18} />} label="Due back" value={String(atSub.filter(o => o.expected < today()).length)} sub="past the expected date" tone={atSub.some(o => o.expected < today()) ? 'amber' : 'teal'} />
        <Kpi icon={<Receipt size={18} />} label="Work not billed" value={fmtAED(unbilled)} sub="received, bill not booked yet" />
      </div>

      {canPost && <Section title="New subcontract order">
        <div className="form-grid" data-testid="sco-form">
          <Field label="Subcontractor"><MasterSelect kind="supplier" value={f.supplierId} onChange={v => setF({ ...f, supplierId: v })} testid="sco-supplier">{d.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{f.supplierId && <PartyRating type="suppliers" id={f.supplierId} />}</Field>
          <Field label="Item to make (bill of materials)"><WrapSelect value={f.bomId} onChange={e => setF({ ...f, bomId: e.target.value })} data-testid="sco-bom" data-long-name="">{boms.map(b => <option key={b.id} value={b.id}>{b.sku} · {d.items.find(i => i.sku === b.sku)?.name} ({b.no})</option>)}</WrapSelect></Field>
          <Field label="Quantity"><input value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} inputMode="numeric" data-testid="sco-qty" /></Field>
          <Field label="Their charge per unit (AED)"><input value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} inputMode="decimal" data-testid="sco-rate" /></Field>
          <Field label="Our warehouse"><select value={f.wh} onChange={e => setF({ ...f, wh: e.target.value })}>{ourWhs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="Expected back"><input type="date" value={f.expected} onChange={e => setF({ ...f, expected: e.target.value })} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => { let id = ''; if (act(dd => { id = createSubcontractOrder(dd, { supplierId: f.supplierId, bomId: f.bomId, qty: Number(f.qty), rate: Number(f.rate), wh: f.wh, expected: f.expected }, user.id).id }, 'Subcontract order created. Send the materials next.')) { setOpen(id); setF({ ...f, qty: '', rate: '' }) } }} data-testid="sco-create">Create order</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(scoBlank())} onReset={() => setF(scoBlank())} onCancel={() => setF(scoBlank())} /></div>
      </Section>}

      {sel && <Section title={<>{sel.no} · {sel.qty} × {sel.sku} from {sup(sel.supplierId)} <Badge tone={tone(sel.status)}>{sel.status}</Badge></>}>
        <div data-testid="sco-detail">
          <p className="small muted">Ordered {fmtDate(sel.date)} · expected back {fmtDate(sel.expected)} · their charge {fmtAED(sel.rate)} per unit · received {receivedQty(sel)} of {sel.qty}</p>
          <DataTable compact cols={[
            { key: 'sku', label: 'Component' }, { key: 'need', label: 'Needed', type: 'qty' }, { key: 'sent', label: 'Sent', type: 'qty' }, { key: 'left', label: 'To send', type: 'qty' },
            { key: 'here', label: 'Free here', type: 'qty' }, { key: 'there', label: 'At subcontractor', type: 'qty' },
          ]} rows={needsFor(d, sel).map(n => ({ _id: n.sku, sku: `${n.sku} · ${d.items.find(i => i.sku === n.sku)?.name ?? ''}`, need: n.qty, sent: sel.sent.find(s => s.sku === n.sku)?.qty ?? 0, left: toSend(d, sel).find(s => s.sku === n.sku)?.qty ?? 0, here: notBelowZero(balance(d, n.sku, sel.wh)), there: sel.subWh ? notBelowZero(balance(d, n.sku, sel.subWh)) : 0 }))} />
          {canPost && <div className="inline-form">
            {toSend(d, sel).length > 0 && sel.status !== 'Cancelled' && <Btn variant="primary" disabled={busy} onClick={() => act(dd => sendMaterials(dd, sel.id, user.id), () => `Materials sent to ${sup(sel.supplierId)}. They are still your stock.`)} data-testid="sco-send">Send materials</Btn>}
            {(sel.status === 'At subcontractor' || sel.status === 'Partly received') && <>
              <label className="tf"><span>Finished units received</span><input value={recv} onChange={e => setRecv(e.target.value)} inputMode="numeric" placeholder={String(sel.qty - receivedQty(sel))} data-testid="sco-recv-qty" /></label>
              <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => receiveFinished(dd, sel.id, Number(recv || sel.qty - receivedQty(sel)), user.id), 'Finished goods received at material plus service cost.')) setRecv('') }} data-testid="sco-receive">Receive finished goods</Btn></>}
            {sel.receipts.some(r => !r.billId) && <>
              <label className="tf"><span>Their invoice no.</span><input value={ref} onChange={e => setRef(e.target.value)} data-testid="sco-bill-ref" /></label>
              <Btn disabled={busy} onClick={() => { if (act(dd => billSubcontract(dd, sel.id, ref, user.id), 'Subcontractor bill booked for the work.')) setRef('') }} data-testid="sco-bill">Book their bill</Btn></>}
            {sel.status === 'To send' && <Btn onClick={() => act(dd => cancelSubcontract(dd, sel.id, user.id), 'Subcontract order cancelled.')}>Cancel order</Btn>}
          </div>}
          {sel.receipts.length > 0 && <DataTable compact cols={[
            { key: 'no', label: tGoods('Receipt') }, { key: 'date', label: 'Date', type: 'date' }, { key: 'qty', label: 'Units', type: 'qty' }, { key: 'material', label: 'Materials used', type: 'aed', total: true },
            { key: 'service', label: 'Their charge', type: 'aed', total: true }, { key: 'unitCost', label: 'Cost per unit', type: 'aed' }, { key: 'bill', label: 'Bill' },
          ]} rows={sel.receipts.map(r => ({ _id: r.id, ...r, bill: r.billId ? d.bills.find(b => b.id === r.billId)?.no ?? '' : 'Not billed' }))} />}
        </div>
      </Section>}

      <Section title="Subcontract orders">
        <div data-testid="sco-list"><DataTable compact cols={[
          { key: 'no', label: 'Order' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'sup', label: 'Subcontractor' }, { key: 'item', label: 'Item' }, { key: 'qty', label: 'Qty', type: 'qty' }, { key: 'recv', label: 'Received', type: 'qty' },
          { key: 'expected', label: 'Expected', type: 'date' }, { key: 'value', label: 'Their charge', type: 'aed' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={list.map(o => ({ _id: o.id, no: o.no, date: o.date, sup: sup(o.supplierId), item: o.sku, qty: o.qty, recv: receivedQty(o), expected: o.expected, value: o.rate * o.qty, status: o.status }))} onRowClick={r => setOpen(String(r._id))} empty="No subcontract orders yet." /></div>
      </Section>
    </div>
  )
}
