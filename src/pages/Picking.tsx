import { useState } from 'react'
import { ClipboardList, PackageCheck, PackageSearch, Truck, Printer } from 'lucide-react'
import { useApp } from '../lib/store'
import { awaitingApproval, cancelPickList, confirmPicked, createPickList, deliverPickList, readyToPick, type PickList } from '../lib/picking'
import { soOutstanding } from '../lib/engine'
import { printHtml } from '../lib/printDoc'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtDate } from '../lib/util'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const tone = (s: string) => (s === 'Delivered' ? 'green' : s === 'Picked' ? 'blue' : s === 'Cancelled' ? 'neutral' : 'amber') as 'green' | 'blue' | 'neutral' | 'amber'

/** Inventory › Pick Lists: one walk round the warehouse for several orders, in shelf order. */
export function PickListsPage() {
  const { idx, act, user, busy, can, prefs, openDrawer } = useApp()
  const d = idx.data
  const whs = d.warehouses.filter(w => prefs.branch === 'all' || w.branchId === prefs.branch)
  const [wh, setWh] = useState(prefs.warehouse !== 'all' ? prefs.warehouse : (whs.find(w => readyToPick(d, w.id).length) ?? whs[0])?.id ?? '')
  const [ticked, setTicked] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const ready = readyToPick(d, wh)
  const lists = [...(d.pickLists ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const sel = lists.find(p => p.id === open)
  const canPost = can('inventory', 'post')
  const item = (sku: string) => d.items.find(i => i.sku === sku)
  const cust = (soId: string) => { const so = d.salesOrders.find(s => s.id === soId); return d.customers.find(c => c.id === so?.customerId)?.name ?? '' }
  const soNo = (soId: string) => d.salesOrders.find(s => s.id === soId)?.no ?? ''
  const whName = (id: string) => d.warehouses.find(w => w.id === id)?.name ?? id

  const printSheet = (p: PickList) => printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${p.no}</title><style>body{font:12px/1.4 system-ui,sans-serif;margin:28px;color:#0f1b2d}h1{font-size:18px;margin:0}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #ccd3dd;padding:6px;text-align:left}td.n{text-align:right}.box{width:60px}</style></head><body>
<h1>Pick list ${esc(p.no)}</h1><p>${esc(whName(p.wh))} · ${fmtDate(p.date)} · Orders: ${p.soIds.map(id => `${esc(soNo(id))} (${esc(cust(id))})`).join(', ')}</p>
<table><thead><tr><th>Shelf</th><th>Item</th><th>Batch</th><th>To pick</th><th class="box">Picked</th><th>For orders</th></tr></thead><tbody>${p.lines.map(l => `<tr><td><b>${esc(l.bin)}</b></td><td>${esc(l.sku)} · ${esc(item(l.sku)?.name ?? '')}</td><td>${esc(l.batch ?? '')}</td><td class="n">${l.qty} ${esc(item(l.sku)?.uom ?? '')}</td><td></td><td>${l.orders.filter(o => o.qty).map(o => `${esc(soNo(o.soId))} × ${o.qty}`).join(', ')}</td></tr>`).join('')}</tbody></table>
<p>Picked by: ____________________ &nbsp; Checked by: ____________________</p></body></html>`, 'pick-list')

  return (
    <div>
      <PageHeader title="Pick Lists" subtitle={<span className="muted">Collect the goods for several sales orders in one walk round the warehouse. Lines are merged by item and sorted by shelf, and the batch that expires first is suggested. Delivering the pick list delivers and invoices every order on it.</span>}
        actions={<select value={wh} onChange={e => { setWh(e.target.value); setTicked([]) }} aria-label="Warehouse" data-testid="pick-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageSearch size={18} />} label="Orders ready to pick" value={String(ready.length)} sub={whName(wh)} testid="pick-ready" />
        <Kpi icon={<ClipboardList size={18} />} label="Open pick lists" value={String(lists.filter(p => p.status === 'Open').length)} sub="being picked" />
        <Kpi icon={<PackageCheck size={18} />} label="Picked, to deliver" value={String(lists.filter(p => p.status === 'Picked').length)} sub="waiting for the van" />
        <Kpi icon={<Truck size={18} />} label="Delivered" value={String(lists.filter(p => p.status === 'Delivered').length)} sub="pick lists" />
      </div>

      <Section title="Orders ready to pick" actions={canPost ? <Btn variant="primary" disabled={busy || !ticked.length} onClick={() => { let id = ''; if (act(dd => { id = createPickList(dd, { wh, soIds: ticked }, user.id).id }, `Pick list created for ${ticked.length} order${ticked.length === 1 ? '' : 's'}.`)) { setTicked([]); setOpen(id); setPicked({}) } }} data-testid="pick-create">Create pick list ({ticked.length})</Btn> : undefined}>
        <div data-testid="pick-ready-list"><DataTable compact cols={[
          { key: 'tick', label: '', noSort: true, noCsv: true, render: r => <input type="checkbox" aria-label={`Pick ${r.no}`} checked={ticked.includes(String(r._id))} onChange={e => setTicked(e.target.checked ? [...ticked, String(r._id)] : ticked.filter(x => x !== r._id))} data-testid={`pick-tick-${r.no}`} /> },
          { key: 'no', label: 'Sales order' }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'cust', label: 'Customer' },
          { key: 'items', label: 'To deliver' }, { key: 'value', label: 'Value', type: 'aed' },
        ]} rows={ready.map(s => ({ _id: s.id, no: s.no, date: s.date, cust: d.customers.find(c => c.id === s.customerId)?.name ?? '', items: soOutstanding(s).map(l => `${l.sku} × ${l.qty}`).join(', '), value: soOutstanding(s).reduce((t, l) => t + l.qty * l.price, 0) }))}
          onRowClick={r => openDrawer({ kind: 'so', id: String(r._id) })} empty="No orders waiting to be picked in this warehouse." /></div>
        {awaitingApproval(d, wh).length > 0 && <p className="small muted">{awaitingApproval(d, wh).map(s => s.no).join(', ')} {awaitingApproval(d, wh).length === 1 ? 'is' : 'are'} waiting for approval and can be picked once approved.</p>}
        {ready.length > 1 && canPost && <button className="link small" onClick={() => setTicked(ready.map(s => s.id))} data-testid="pick-all">Tick all {ready.length}</button>}
      </Section>

      {sel && <Section title={<>{sel.no} · {whName(sel.wh)} <Badge tone={tone(sel.status)}>{sel.status}</Badge></>} actions={<><Btn icon={<Printer size={16} />} onClick={() => printSheet(sel)} data-testid="pick-print">Print pick sheet</Btn><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <p className="small muted">Orders: {sel.soIds.map(id => `${soNo(id)} (${cust(id)})`).join(', ')}. Walk the shelves in this order.</p>
        <div className="table-wrap"><table className="dt" data-testid="pick-lines">
          <thead><tr><th>Shelf</th><th>Item</th><th>Batch</th><th className="num">To pick</th>{sel.status === 'Open' ? <th className="num">Picked</th> : <th className="num">Picked</th>}<th>For orders</th></tr></thead>
          <tbody>{sel.lines.map(l => <tr key={l.sku}><td><b>{l.bin}</b></td><td>{l.sku} · {item(l.sku)?.name}</td><td>{l.batch ?? ''}</td>
            <td className="num">{l.qty}{l.short > 0 && <small className="bad-text"> ({l.short} short of stock)</small>}</td>
            <td className="num">{sel.status === 'Open' && canPost ? <input className="amt" value={picked[l.sku] ?? String(l.qty)} onChange={e => setPicked({ ...picked, [l.sku]: e.target.value })} inputMode="numeric" aria-label={`Picked ${l.sku}`} data-testid={`pick-qty-${l.sku}`} /> : l.picked ?? ''}</td>
            <td className="small">{l.orders.filter(o => o.qty).map(o => `${soNo(o.soId)} × ${o.qty}`).join(', ')}</td></tr>)}</tbody>
        </table></div>
        {canPost && <div className="inline-form">
          {sel.status === 'Open' && <Btn variant="primary" disabled={busy} onClick={() => act(dd => confirmPicked(dd, sel.id, Object.fromEntries(sel.lines.map(l => [l.sku, Number(picked[l.sku] ?? l.qty)])), user.id), 'Picking confirmed. Short items are taken off the latest orders.')} data-testid="pick-confirm">Confirm picked</Btn>}
          {sel.status === 'Picked' && <Btn variant="primary" disabled={busy} onClick={() => act(dd => deliverPickList(dd, sel.id, user.id), () => 'Delivered: a delivery note and tax invoice for each order.')} data-testid="pick-deliver">Deliver and invoice</Btn>}
          {(sel.status === 'Open' || sel.status === 'Picked') && <Btn onClick={() => act(dd => cancelPickList(dd, sel.id, user.id), 'Pick list cancelled. The orders are ready to pick again.')} data-testid="pick-cancel">Cancel pick list</Btn>}
          {sel.status === 'Delivered' && <span className="small">Invoices: {(sel.invoiceIds ?? []).map(id => <button key={id} className="link small" onClick={() => openDrawer({ kind: 'invoice', id })}>{d.invoices.find(i => i.id === id)?.no} </button>)}</span>}
        </div>}
      </Section>}

      <Section title="Pick lists">
        <div data-testid="pick-list"><DataTable compact cols={[
          { key: 'no', label: 'Pick list' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'wh', label: 'Warehouse' }, { key: 'orders', label: 'Orders' }, { key: 'lines', label: 'Lines', type: 'num' }, { key: 'units', label: 'Units', type: 'qty' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={lists.map(p => ({ _id: p.id, no: p.no, date: p.date, wh: whName(p.wh), orders: p.soIds.map(soNo).join(', '), lines: p.lines.length, units: p.lines.reduce((s, l) => s + (l.picked ?? l.qty), 0), status: p.status }))}
          onRowClick={r => { setOpen(String(r._id)); setPicked({}) }} empty="No pick lists yet. Tick orders above and click Create pick list." /></div>
        <p className="small muted">Shelf codes read aisle, rack and level: C-02-1 is aisle C, rack 2, bottom level.</p>
      </Section>
    </div>
  )
}
