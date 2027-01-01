/* Sales › Packages & Shipments: pack posted deliveries into boxes, hand them to a van or courier, record who received them. */
import { t as tr, tf, tAttr } from '../lib/i18n'
import { useState } from 'react'
import { Box, CheckCircle2, PackageCheck, Truck, Undo2, AlertTriangle, ExternalLink, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { CARRIERS, lateShipment, markDelivered, packDelivery, packages, shipPackage, toPack, trackingUrl, unpack, type Carrier, type Package } from '../lib/shipping'
import { packageSlipView, printView } from '../lib/printDoc'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, FormCtl } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtAED, fmtDate, today } from '../lib/util'

const stTone = (s: string, late: boolean) => (late ? 'red' : s === 'Delivered' ? 'green' : s === 'Shipped' ? 'blue' : 'amber') as 'red' | 'green' | 'blue' | 'amber'
type Tab = 'queue' | 'Packed' | 'Shipped' | 'Delivered' | 'all'

export function PackagesPage() {
  const { idx, can, openDrawer } = useApp()
  const d = idx.data
  const T = today()
  const queue = toPack(d)
  const all = [...packages(d)].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const late = all.filter(p => lateShipment(p, T))
  const [tab, setTab] = useState<Tab>(queue.length ? 'queue' : 'Shipped')
  const [packFor, setPackFor] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const canPost = can('sales', 'post')
  const cust = (id: string) => d.customers.find(c => c.id === id)?.name ?? id
  const pk = all.find(p => p.id === sel)
  const monthCharges = all.filter(p => p.shipment && p.shipment.date.slice(0, 7) === T.slice(0, 7)).reduce((s, p) => s + (p.shipment?.charge ?? 0), 0)
  const shown = tab === 'all' ? all : tab === 'queue' ? [] : all.filter(p => p.status === tab)

  return (
    <div>
      <PageHeader title="Packages & Shipments" subtitle={<span className="muted">{tr('After a delivery is posted, pack the goods into boxes, print a package slip, hand them to your own van or a courier with the tracking number, and record who signed for them. Stock and accounts are not touched here: the delivery already moved the stock.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Box size={18} />} label="Waiting to be packed" value={String(queue.length)} sub="deliveries posted, not packed yet" tone={queue.length ? 'amber' : 'green'} onClick={() => setTab('queue')} testid="pkg-kpi-queue" />
        <Kpi icon={<PackageCheck size={18} />} label="Packed, not shipped" value={String(all.filter(p => p.status === 'Packed').length)} sub="ready at the dispatch bay" onClick={() => setTab('Packed')} />
        <Kpi icon={<Truck size={18} />} label="On the way" value={String(all.filter(p => p.status === 'Shipped').length)} sub={late.length ? tf('{n} past the expected date', { n: late.length }) : 'all on time'} tone={late.length ? 'red' : 'teal'} onClick={() => setTab('Shipped')} testid="pkg-kpi-transit" />
        <Kpi icon={<CheckCircle2 size={18} />} label="Shipping charges this month" value={fmtAED(monthCharges)} sub={tf('{n} delivered in all', { n: all.filter(p => p.status === 'Delivered').length })} />
      </div>

      {late.length > 0 && <div className="callout warn" data-testid="pkg-late"><AlertTriangle size={16} aria-hidden /> <span><b>{tf(late.length > 1 ? '{n} shipments are late:' : '{n} shipment is late:', { n: late.length })}</b> {late.map(p => tf('{no} to {name} (expected {date})', { no: p.no, name: cust(p.customerId), date: fmtDate(p.shipment!.expected) })).join(', ')}. {tr('Call the carrier or the driver, then mark it delivered when the customer signs.')}</span></div>}

      <div className="toolbar slim">
        <div className="seg" role="tablist" aria-label={tAttr('Show')}>{([['queue', `${tr('To pack')} (${queue.length})`], ['Packed', 'Packed'], ['Shipped', 'Shipped'], ['Delivered', 'Delivered'], ['all', 'All packages']] as [Tab, string][]).map(([k, l]) =>
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`pkg-tab-${k}`}>{tr(l)}</button>)}</div>
      </div>

      {packFor && <PackForm deliveryId={packFor} onClose={() => setPackFor(null)} onSaved={id => { setPackFor(null); setSel(id); setTab('Packed') }} />}
      {pk && !packFor && <PackageDetail pk={pk} onClose={() => setSel(null)} />}

      {tab === 'queue' ? <Section title="Deliveries waiting to be packed">
        <div data-testid="pkg-queue"><DataTable tools cols={[
          { key: 'del', label: 'Delivery' }, { key: 'date', label: 'Delivered on', type: 'date' }, { key: 'so', label: 'Sales order', render: r => <button className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'so', id: String(r.soId) }) }}>{String(r.so)}</button> },
          { key: 'customer', label: 'Customer' }, { key: 'lines', label: 'Items', type: 'num' }, { key: 'qty', label: 'Units', type: 'num' },
          { key: 'act', label: '', noSort: true, render: r => canPost ? <Btn size="sm" variant="primary" icon={<Box size={14} />} onClick={e => { e.stopPropagation(); setPackFor(String(r._id)); setSel(null) }} data-testid={`pkg-pack-${r.del}`}>Pack</Btn> : null },
        ]} rows={queue.map(x => ({ _id: x.del.id, del: x.del.no, date: x.del.date, so: x.so.no, soId: x.so.id, customer: cust(x.so.customerId), lines: x.del.lines.length, qty: x.del.lines.reduce((s, l) => s + l.qty, 0) }))}
          empty="Nothing to pack. Every posted delivery has a package." rowName={r => String(r.del)} /></div>
      </Section>
        : <Section title={tab === 'all' ? 'All packages' : tr(`${tab} packages`)}>
          <div data-testid="pkg-list"><DataTable tools cols={[
            { key: 'no', label: 'Package' }, { key: 'date', label: 'Packed', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'boxes', label: 'Boxes', type: 'num' }, { key: 'kg', label: 'Weight (kg)', type: 'num' },
            { key: 'carrier', label: 'Carrier' }, { key: 'tracking', label: 'Tracking / driver' }, { key: 'expected', label: 'Expected', render: r => r.expected ? <span className={r.late ? 'neg' : ''}>{fmtDate(String(r.expected))}</span> : <span className="muted">—</span> },
            { key: 'charge', label: 'Charge', type: 'aed', total: true },
            { key: 'status', label: 'Status', render: r => <Badge tone={stTone(String(r.status), !!r.late)}>{tr(r.late ? 'Late' : String(r.status))}</Badge> },
          ]} rows={shown.map(p => ({ _id: p.id, no: p.no, date: p.date, customer: cust(p.customerId), boxes: p.boxes, kg: p.weightKg, carrier: p.shipment?.carrier ?? '', tracking: p.shipment ? (p.shipment.tracking || p.shipment.driver || '') : '', expected: p.shipment?.expected ?? '', charge: p.shipment?.charge ?? 0, status: p.status, late: lateShipment(p, T) }))}
            onRowClick={r => { setSel(String(r._id)); setPackFor(null) }} rowName={r => String(r.no)} empty="No packages here." /></div>
        </Section>}
    </div>
  )
}

function PackForm({ deliveryId, onClose, onSaved }: { deliveryId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const { idx, act, user, busy } = useApp()
  const d = idx.data
  const x = toPack(d).find(q => q.del.id === deliveryId)
  const pkBlank = () => ({ boxes: '1', weight: '', dims: '', notes: '', date: x?.del.date && x.del.date > today() ? x.del.date : today() })
  const [f, setF] = useState(pkBlank)
  if (!x) return null
  const save = () => { let id = ''; if (act(dd => { id = packDelivery(dd, { deliveryId, boxes: Number(f.boxes), weightKg: Number(f.weight), dims: f.dims, notes: f.notes, date: f.date }, user.id).id }, 'Packed. Print the package slip and stick it on the first box.')) onSaved(id) }
  return (
    <Section title={`Pack ${x.del.no} for ${d.customers.find(c => c.id === x.so.customerId)?.name}`} actions={<Btn onClick={onClose}>Cancel</Btn>}>
      <div data-testid="pkg-form">
        <DataTable compact cols={[{ key: 'sku', label: 'Item' }, { key: 'name', label: 'Description' }, { key: 'qty', label: 'Qty', type: 'num', total: true }]}
          rows={x.del.lines.map((l, i) => ({ _id: String(i), sku: l.sku, name: d.items.find(it => it.sku === l.sku)?.name ?? '', qty: l.qty }))} />
        <div className="form-grid">
          <Field label="Boxes or pallets"><input type="number" min={1} step={1} value={f.boxes} onChange={e => setF({ ...f, boxes: e.target.value })} data-testid="pkg-boxes" /></Field>
          <Field label="Total weight (kg)" hint="Couriers charge by weight"><input inputMode="decimal" value={f.weight} onChange={e => setF({ ...f, weight: e.target.value })} data-testid="pkg-weight" /></Field>
          <Field label="Size (optional)"><input value={f.dims} onChange={e => setF({ ...f, dims: e.target.value })} placeholder={tAttr('e.g. 60×40×40 cm, or 120×80 pallet')} data-testid="pkg-dims" /></Field>
          <Field label="Packed on"><input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Note for the driver (optional)" wide><input value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} placeholder={tAttr('e.g. Fragile, keep upright. Gate 3, call the store keeper on arrival.')} /></Field>
        </div>
        <div className="inline-form"><Btn variant="primary" disabled={busy} icon={<Box size={14} />} onClick={save} data-testid="pkg-save">Save package</Btn><FormCtl dirty={JSON.stringify(f) !== JSON.stringify(pkBlank())} onReset={() => setF(pkBlank())} onCancel={onClose} /></div>
      </div>
    </Section>
  )
}

function PackageDetail({ pk, onClose }: { pk: Package; onClose: () => void }) {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const canPost = can('sales', 'post')
  const [ship, setShip] = useState({ carrier: 'Own van' as Carrier, tracking: '', driver: '', charge: '', expected: today(), date: pk.date > today() ? pk.date : today() })
  const [recv, setRecv] = useState({ by: '', note: '' })
  const late = lateShipment(pk)
  const url = pk.shipment ? trackingUrl(pk.shipment.carrier, pk.shipment.tracking) : ''
  const courier = !['Own van', 'Customer collects'].includes(ship.carrier)
  const so = d.salesOrders.find(s => s.id === pk.soId)
  return (
    <Section title={<>{pk.no} · {d.customers.find(c => c.id === pk.customerId)?.name} <Badge tone={stTone(pk.status, late)}>{tr(late ? 'Late' : pk.status)}</Badge></>} actions={<>
      <Btn icon={<Eye size={14} />} onClick={() => printView(d, packageSlipView(pk))} data-testid="pkg-print">Package slip</Btn><Btn onClick={onClose}>Close</Btn></>}>
      <div data-testid="pkg-detail">
        <div className="stepper" role="group" aria-label={tAttr('Package progress')}>{(['Packed', 'Shipped', 'Delivered'] as const).map(s => <button key={s} disabled className={['Packed', 'Shipped', 'Delivered'].indexOf(s) <= ['Packed', 'Shipped', 'Delivered'].indexOf(pk.status) ? 'on' : ''}>{tr(s)}</button>)}</div>
        <div className="kv-grid">
          <div><span className="muted small">{tr('Sales order')}</span><b>{so ? <button className="link" onClick={() => openDrawer({ kind: 'so', id: so.id })}>{so.no}</button> : '—'}</b></div>
          <div><span className="muted small">{tr('Packed')}</span><b>{fmtDate(pk.date)} · {tf(pk.boxes > 1 ? '{n} boxes' : '{n} box', { n: pk.boxes })} · {tf('{n} kg', { n: pk.weightKg })}{pk.dims ? ` · ${pk.dims}` : ''}</b></div>
          {pk.shipment && <div><span className="muted small">{tr('Shipment')} {pk.shipment.no}</span><b>{pk.shipment.carrier} {pk.shipment.tracking || pk.shipment.driver || ''} {url && <a href={url} target="_blank" rel="noreferrer" aria-label={tAttr("Track on the carrier's site")}><ExternalLink size={13} /></a>}</b></div>}
          {pk.shipment && <div><span className="muted small">{tr('Shipped / expected')}</span><b className={late ? 'neg' : ''}>{fmtDate(pk.shipment.date)} → {fmtDate(pk.shipment.expected)}{pk.shipment.charge ? ` · ${fmtAED(pk.shipment.charge)}` : ''}</b></div>}
          {pk.delivered && <div><span className="muted small">{tr('Delivered')}</span><b>{fmtDate(pk.delivered.date)}, {tf('received by {name}', { name: pk.delivered.receivedBy })}</b></div>}
        </div>
        <DataTable compact cols={[{ key: 'sku', label: 'Item' }, { key: 'name', label: 'Description' }, { key: 'qty', label: 'Qty', type: 'num', total: true }]}
          rows={pk.lines.map((l, i) => ({ _id: String(i), sku: l.sku, name: d.items.find(it => it.sku === l.sku)?.name ?? '', qty: l.qty }))} />
        {pk.notes && <p className="small">{tr('Note')}: {pk.notes}</p>}

        {canPost && pk.status === 'Packed' && <>
          <h4>{tr('Ship it')}</h4>
          <div className="form-grid" data-testid="pkg-ship-form">
            <Field label="Carrier"><select value={ship.carrier} onChange={e => setShip({ ...ship, carrier: e.target.value as Carrier })} data-testid="pkg-carrier">{CARRIERS.map(c => <option key={c}>{c}</option>)}</select></Field>
            {courier && <Field label="Tracking (airway bill) number"><input value={ship.tracking} onChange={e => setShip({ ...ship, tracking: e.target.value })} data-testid="pkg-tracking" /></Field>}
            {ship.carrier === 'Own van' && <Field label="Driver or van"><input value={ship.driver} onChange={e => setShip({ ...ship, driver: e.target.value })} placeholder={tAttr('e.g. Van 3 · Suresh')} data-testid="pkg-driver" /></Field>}
            {ship.carrier !== 'Customer collects' && <Field label="Shipping charge (AED)" hint="What the courier bills you; leave 0 for your own van"><input inputMode="decimal" value={ship.charge} onChange={e => setShip({ ...ship, charge: e.target.value })} data-testid="pkg-charge" /></Field>}
            <Field label="Ship date"><input type="date" value={ship.date} onChange={e => setShip({ ...ship, date: e.target.value })} /></Field>
            <Field label="Expected delivery"><input type="date" value={ship.expected} onChange={e => setShip({ ...ship, expected: e.target.value })} data-testid="pkg-expected" /></Field>
          </div>
          <div className="inline-form">
            <Btn variant="primary" disabled={busy} icon={<Truck size={14} />} onClick={() => act(dd => { shipPackage(dd, pk.id, { carrier: ship.carrier, tracking: ship.tracking, driver: ship.driver, charge: Number(ship.charge || 0), expected: ship.expected, date: ship.date }, user.id) }, 'Shipped. It shows as late if it is not delivered by the expected date.')} data-testid="pkg-ship">Mark as shipped</Btn>
            <Btn variant="ghost" disabled={busy} icon={<Undo2 size={14} />} onClick={() => { if (act(dd => unpack(dd, pk.id, user.id), 'Packing cancelled. The delivery is back in the queue.')) onClose() }} data-testid="pkg-unpack">Cancel packing</Btn>
          </div>
        </>}
        {canPost && pk.status === 'Shipped' && <>
          <h4>{tr('Mark delivered')}</h4>
          <div className="inline-form" data-testid="pkg-deliver-form">
            <input value={recv.by} onChange={e => setRecv({ ...recv, by: e.target.value })} placeholder={tAttr('Received by, as on the signed note')} aria-label={tAttr('Received by')} data-testid="pkg-received-by" style={{ minWidth: 260 }} />
            <input value={recv.note} onChange={e => setRecv({ ...recv, note: e.target.value })} placeholder={tAttr('Note (optional)')} aria-label={tAttr('Note')} />
            <Btn variant="primary" disabled={busy} icon={<CheckCircle2 size={14} />} onClick={() => act(dd => markDelivered(dd, pk.id, { receivedBy: recv.by, note: recv.note }, user.id), 'Marked delivered.')} data-testid="pkg-delivered">Delivered</Btn>
          </div>
        </>}
      </div>
    </Section>
  )
}
