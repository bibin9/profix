import { useReading } from '../lib/useReading'
import { tAttr, t as tr, tf, tfParts } from '../lib/i18n'
import { DocWhatsApp } from '../components/WhatsApp'
import { batchesInPacks, joinBatches } from '../lib/batchPick'
import { badQty, packText, qtyInPacks, qtyWithUnit } from '../lib/units'
import { PackQty } from '../components/QtyInput'
import { Packs } from '../components/Packs'
import { itemFactsOf } from '../lib/itemFacts'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { DraftsFrom, useDraftsFrom } from '../drawers/PostingDraft'
import { useEffect, useState } from 'react'
import { ClipboardList, PackageCheck, PackageSearch, Truck, Printer } from 'lucide-react'
import type { Item } from '../lib/types'
import { useApp } from '../lib/store'
import { awaitingApproval, cancelPickList, confirmPicked, createPickList, deliverPickList, readyToPick, type PickList } from '../lib/picking'
import { soOutstanding } from '../lib/engine'
import { printHtml } from '../lib/printDoc'
import { pickListPaper } from '../lib/officePaper'
import { templateFor } from '../lib/paperTemplate'
import { viewHtml } from '../lib/paperView'
import { docColour, headCss, letterfoot, letterhead } from '../lib/letterhead'
import { DataTable, type Col } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtDate } from '../lib/util'
import { pickListsOnServer, createPickListOnServer, pickedOnServer, deliverPickListOnServer, cancelPickListOnServer, type SPickList, type SPickReady } from '../lib/server'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
/** The brand and description under the item on the printed sheet, as on every other document. */
const factsOnSheet = (it: Parameters<typeof itemFactsOf>[0]) => { const f = itemFactsOf(it); return [f.brand, f.description].filter(Boolean).map(x => `<br><small>${esc(x)}</small>`).join('') }
/** A quantity beside an order's number: "1 CTN 1 BOX", or the number for an item without packs. */
const qtyShort = (it: Item | undefined, n: number) => it?.uoms?.length ? packText(it, n) : String(n)
const tone = (s: string) => (s === 'Delivered' ? 'green' : s === 'Picked' ? 'blue' : s === 'Cancelled' ? 'neutral' : 'amber') as 'green' | 'blue' | 'neutral' | 'amber'

/** Inventory › Pick Lists: one walk round the warehouse for several orders, in shelf order. */
export function PickListsPage() {
  const { server } = useApp()
  return server ? <ServerPickLists /> : <DemoPickLists />
}

function DemoPickLists() {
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

  const printSheet = (p: PickList) => templateFor(d.company, 'pick-list') ? printHtml(viewHtml(d, { file: p.no, make: x => pickListPaper(x, { no: p.no, date: p.date, wh: whName(p.wh), orders: p.soIds.map(id => `${soNo(id)} (${cust(id)})`),
    lines: p.lines.map(l => ({ sku: l.sku, name: item(l.sku)?.name ?? l.sku, bin: l.bin, batch: batchesInPacks(l.batch ?? '', item(l.sku)), qty: qtyWithUnit(item(l.sku), l.qty), orders: l.orders.filter(o => o.qty).map(o => `${soNo(o.soId)} × ${qtyShort(item(l.sku), o.qty)}`).join(', ') })) }) }), 'pick-list') : printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${p.no}</title><style>body{font:12px/1.4 system-ui,sans-serif;margin:28px;color:#0f1b2d}${headCss(docColour(d.company))}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #ccd3dd;padding:6px;text-align:left}td.n{text-align:right}.box{width:60px}</style></head><body>
${letterhead(d.company, [`Pick list ${p.no}`, 'قائمة الالتقاط'])}<p>${esc(whName(p.wh))} · ${fmtDate(p.date)} · Orders: ${p.soIds.map(id => `${esc(soNo(id))} (${esc(cust(id))})`).join(', ')}</p>
<table><thead><tr><th>Shelf</th><th>Item</th><th>Batch</th><th>To pick</th><th class="box">Picked</th><th>For orders</th></tr></thead><tbody>${p.lines.map(l => `<tr><td><b>${esc(l.bin)}</b></td><td>${esc(l.sku)} · ${esc(item(l.sku)?.name ?? '')}${factsOnSheet(item(l.sku))}</td><td>${esc(batchesInPacks(l.batch ?? '', item(l.sku)))}</td><td class="n">${esc(qtyWithUnit(item(l.sku), l.qty))}</td><td></td><td>${l.orders.filter(o => o.qty).map(o => `${esc(soNo(o.soId))} × ${esc(qtyShort(item(l.sku), o.qty))}`).join(', ')}</td></tr>`).join('')}</tbody></table>
<p>Picked by: ____________________ &nbsp; Checked by: ____________________</p>${letterfoot(d.company)}</body></html>`, 'pick-list')

  return (
    <div>
      <PageHeader title="Pick Lists" subtitle={<span className="muted">{tr('Collect the goods for several sales orders in one walk round the warehouse. Lines are merged by item and sorted by shelf, and the batch that expires first is suggested. Delivering the pick list delivers every order on it and invoices it, unless its delivery note comes before its invoice.')}</span>}
        actions={<select value={wh} onChange={e => { setWh(e.target.value); setTicked([]) }} aria-label={tAttr('Warehouse')} data-testid="pick-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageSearch size={18} />} label="Orders ready to pick" value={String(ready.length)} sub={whName(wh)} testid="pick-ready" />
        <Kpi icon={<ClipboardList size={18} />} label="Open pick lists" value={String(lists.filter(p => p.status === 'Open').length)} sub="being picked" />
        <Kpi icon={<PackageCheck size={18} />} label="Picked, to deliver" value={String(lists.filter(p => p.status === 'Picked').length)} sub="waiting for the van" />
        <Kpi icon={<Truck size={18} />} label="Delivered" value={String(lists.filter(p => p.status === 'Delivered').length)} sub="pick lists" />
      </div>

      <Section title="Orders ready to pick" actions={canPost ? <Btn variant="primary" disabled={busy || !ticked.length} onClick={() => { let id = ''; if (act(dd => { id = createPickList(dd, { wh, soIds: ticked }, user.id).id }, `Pick list created for ${ticked.length} order${ticked.length === 1 ? '' : 's'}.`)) { setTicked([]); setOpen(id); setPicked({}) } }} data-testid="pick-create">{tf('Create pick list ({n})', { n: ticked.length })}</Btn> : undefined}>
        <div data-testid="pick-ready-list"><DataTable compact cols={[
          { key: 'tick', label: '', noSort: true, noCsv: true, render: r => <input type="checkbox" aria-label={`Pick ${r.no}`} checked={ticked.includes(String(r._id))} onChange={e => setTicked(e.target.checked ? [...ticked, String(r._id)] : ticked.filter(x => x !== r._id))} data-testid={`pick-tick-${r.no}`} /> },
          { key: 'no', label: 'Sales order' }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'cust', label: 'Customer' },
          { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'value', label: 'Value', type: 'aed' },
        ]} rows={ready.map(s => ({ _id: s.id, no: s.no, date: s.date, cust: d.customers.find(c => c.id === s.customerId)?.name ?? '', items: soOutstanding(s).map(l => `${l.sku} × ${l.qty}`).join(', '), lineCount: soOutstanding(s).length, value: soOutstanding(s).reduce((t, l) => t + l.qty * l.price, 0) }))}
          onRowClick={r => openDrawer({ kind: 'so', id: String(r._id) })} empty="No orders waiting to be picked in this warehouse." /></div>
        {awaitingApproval(d, wh).length > 0 && <p className="small muted">{tf(awaitingApproval(d, wh).length === 1 ? '{join} is waiting for approval and can be picked once approved.' : '{join} are waiting for approval and can be picked once approved.', { join: awaitingApproval(d, wh).map(s => s.no).join(', ') })}</p>}
        {ready.length > 1 && canPost && <button className="link small" onClick={() => setTicked(ready.map(s => s.id))} data-testid="pick-all">{tf('Tick all {n}', { n: ready.length })}</button>}
      </Section>

      {sel && <Section title={<>{sel.no} · {whName(sel.wh)} <Badge tone={tone(sel.status)}>{sel.status}</Badge></>} actions={<><Btn icon={<Printer size={16} />} onClick={() => printSheet(sel)} data-testid="pick-print">Print pick sheet</Btn><DocWhatsApp testid="pick-wa" print={() => printSheet(sel)} doc={() => ({ label: 'Pick list', no: sel.no, docId: sel.id, date: fmtDate(sel.date) })} /><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <p className="small muted">{tf('Orders: {join}. Walk the shelves in this order.', { join: sel.soIds.map(id => `${soNo(id)} (${cust(id)})`).join(', ') })}</p>
        <div className="table-wrap"><table className="dt" data-phone="stack" data-testid="pick-lines">
          <thead><tr><th>{tr('Shelf')}</th><th>{tr('Item')}</th><ItemHeads /><th>{tr('Batch')}</th><th className="num">{tr('To pick')}</th>{sel.status === 'Open' ? <th className="num">{tr('Picked')}</th> : <th className="num">{tr('Picked')}</th>}<th>{tr('For orders')}</th></tr></thead>
          <tbody>{sel.lines.map(l => <tr key={l.sku}><td data-label="Shelf"><b>{l.bin || '—'}</b></td><td className="pl-two" data-label="Item">{l.sku} · {item(l.sku)?.name}</td><ItemCols sku={l.sku} /><td className="pl-row" data-label="Batch">{batchesInPacks(l.batch ?? '', item(l.sku))}</td>
            <td className="num" data-label="To pick"><span>{l.qty}<Packs sku={l.sku} qty={l.qty} />{l.short > 0 && <small className="bad-text">{tf('({short} short of stock)', { short: qtyInPacks(idx.items.get(l.sku), l.short) })}</small>}</span></td>
            <td className="num pl-two" data-label="Picked">{sel.status === 'Open' && canPost ? <span className="qty-inline"><PackQty it={idx.items.get(l.sku)} className="amt" value={picked[l.sku] ?? String(l.qty)} onChange={v => setPicked({ ...picked, [l.sku]: v })} label={`Picked ${l.sku}`} testid={`pick-qty-${l.sku}`} /></span> : l.picked == null ? '' : <span>{l.picked}<Packs sku={l.sku} qty={l.picked} /></span>}</td>
            <td className="small pl-row" data-label="For orders">{l.orders.filter(o => o.qty).map(o => `${soNo(o.soId)} × ${qtyShort(item(l.sku), o.qty)}`).join(', ')}</td></tr>)}</tbody>
        </table></div>
        {canPost && <div className="inline-form">
          {sel.status === 'Open' && <Btn variant="primary" disabled={busy || Object.values(picked).some(badQty)} onClick={() => act(dd => confirmPicked(dd, sel.id, Object.fromEntries(sel.lines.map(l => [l.sku, Number(picked[l.sku] ?? l.qty)])), user.id), 'Picking confirmed. Short items are taken off the latest orders.')} data-testid="pick-confirm">Confirm picked</Btn>}
          {sel.status === 'Picked' && <Btn variant="primary" disabled={busy} onClick={() => act(dd => deliverPickList(dd, sel.id, user.id), () => 'Delivered: a delivery note and tax invoice for each order.')} data-testid="pick-deliver">Deliver and invoice</Btn>}
          {(sel.status === 'Open' || sel.status === 'Picked') && <Btn onClick={() => act(dd => cancelPickList(dd, sel.id, user.id), 'Pick list cancelled. The orders are ready to pick again.')} data-testid="pick-cancel">Cancel pick list</Btn>}
          {sel.status === 'Delivered' && <span className="small">{tfParts('Invoices: {button}', { button: (sel.invoiceIds ?? []).map(id => <button key={id} className="link small" onClick={() => openDrawer({ kind: 'invoice', id })}>{d.invoices.find(i => i.id === id)?.no} </button>) })}</span>}
        </div>}
      </Section>}

      <Section title="Pick lists">
        <div data-testid="pick-list"><DataTable compact cols={[
          { key: 'no', label: 'Pick list' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'wh', label: 'Warehouse' }, { key: 'orders', label: 'Orders' }, { key: 'lines', label: 'Lines', type: 'num' }, { key: 'units', label: 'Units', type: 'qty' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={lists.map(p => ({ _id: p.id, no: p.no, date: p.date, wh: whName(p.wh), orders: p.soIds.map(soNo).join(', '), lines: p.lines.length, units: p.lines.reduce((s, l) => s + (l.picked ?? l.qty), 0), status: p.status }))}
          onRowClick={r => { setOpen(String(r._id)); setPicked({}) }} empty="No pick lists yet. Tick orders above and click Create pick list." /></div>
        <p className="small muted">{tr('Shelf codes read aisle, rack and level: C-02-1 is aisle C, rack 2, bottom level.')}</p>
      </Section>
    </div>
  )
}

/** The same screen on the server: the lists, the orders ready to pick and every step are the server's. The buttons shown
    are the steps the server says this user can take next. */
function ServerPickLists() {
  const { idx, busy, prefs, openDrawer, serverAct, branchesAllowed, can } = useApp()
  const d = idx.data
  const whs = d.warehouses.filter(w => (branchesAllowed === 'all' || branchesAllowed.includes(w.branchId)) && (prefs.branch === 'all' || w.branchId === prefs.branch))
  const [wh, setWh] = useState(prefs.warehouse !== 'all' && whs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : whs[0]?.id ?? '')
  const [data, setData] = useState<{ lists: SPickList[]; ready: SPickReady[] } | null>(null)
  useReading(data === null)
  const [ticked, setTicked] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  useEffect(() => { if (wh) pickListsOnServer(wh).then(setData, () => setData({ lists: [], ready: [] })) }, [wh, idx.data])
  const lists = data?.lists ?? [], ready = data?.ready ?? []
  // Workflow Studio 1B: its delivery kept as a draft that waits for approval takes the place of the buttons
  const waits = useDraftsFrom(open ?? '')
  const sel = lists.find(p => p.id === open)
  const whName = (id: string) => d.warehouses.find(w => w.id === id)?.name ?? id
  const n = (x: string | null) => Number(x ?? 0)
  // one row per item on the sheet, in shelf order, with the orders it is for
  const bySku = (p: SPickList) => {
    const m = new Map<string, { sku: string; name: string; uom: string; bin: string; batch: string; qty: number; short: number; picked: number | null; orders: string[] }>()
    // 27 Dec: the batches chosen on every order it is for
    const batches = new Map<string, string[]>()
    for (const l of p.lines) {
      const x = m.get(l.sku) ?? { sku: l.sku, name: l.name, uom: l.uom, bin: l.bin, batch: l.batchNo ?? '', qty: 0, short: 0, picked: l.picked === null ? null : 0, orders: [] }
      x.qty += n(l.qty); x.short += n(l.short); if (l.picked !== null) x.picked = (x.picked ?? 0) + n(l.picked)
      const q = l.picked !== null ? n(l.picked) : n(l.qty); if (q) x.orders.push(`${l.soNo} × ${qtyShort(idx.items.get(l.sku), q)}`)
      x.batch = joinBatches([...batches.get(l.sku) ?? [], l.batchNo ?? '']); batches.set(l.sku, [...batches.get(l.sku) ?? [], l.batchNo ?? ''])
      m.set(l.sku, x)
    }
    return [...m.values()].sort((a, b) => a.bin.localeCompare(b.bin) || a.sku.localeCompare(b.sku))
  }
  const orders = (p: SPickList) => [...new Map(p.lines.map(l => [l.soId, `${l.soNo} (${l.customer})`])).values()]
  const printSheet = (p: SPickList) => templateFor(d.company, 'pick-list') ? printHtml(viewHtml(d, { file: p.docNo, make: x => pickListPaper(x, { no: p.docNo, date: p.date, wh: p.whName, orders: orders(p),
    lines: bySku(p).map(l => ({ sku: l.sku, name: l.name, bin: l.bin, batch: batchesInPacks(l.batch, idx.items.get(l.sku)), qty: qtyWithUnit(idx.items.get(l.sku), l.qty, l.uom), orders: l.orders.join(', ') })) }) }), 'pick-list') : printHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${p.docNo}</title><style>body{font:12px/1.4 system-ui,sans-serif;margin:28px;color:#0f1b2d}${headCss(docColour(d.company))}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #ccd3dd;padding:6px;text-align:left}td.n{text-align:right}.box{width:60px}</style></head><body>
${letterhead(d.company, [`Pick list ${p.docNo}`, 'قائمة الالتقاط'])}<p>${esc(p.whName)} · ${fmtDate(p.date)} · Orders: ${orders(p).map(esc).join(', ')}</p>
<table><thead><tr><th>Shelf</th><th>Item</th><th>Batch</th><th>To pick</th><th class="box">Picked</th><th>For orders</th></tr></thead><tbody>${bySku(p).map(l => `<tr><td><b>${esc(l.bin)}</b></td><td>${esc(l.sku)} · ${esc(l.name)}${factsOnSheet(idx.items.get(l.sku))}</td><td>${esc(batchesInPacks(l.batch, idx.items.get(l.sku)))}</td><td class="n">${esc(qtyWithUnit(idx.items.get(l.sku), l.qty, l.uom))}</td><td></td><td>${esc(l.orders.join(', '))}</td></tr>`).join('')}</tbody></table>
<p>Picked by: ____________________ &nbsp; Checked by: ____________________</p>${letterfoot(d.company)}</body></html>`, 'pick-list')
  const create = () => void serverAct(() => createPickListOnServer(wh, ticked), r => `Pick list ${r.docNo} created for ${ticked.length} order${ticked.length === 1 ? '' : 's'}.`).then(r => { if (r) { setTicked([]); setOpen(r.id); setPicked({}) } })
  const confirm = (p: SPickList) => void serverAct(() => pickedOnServer(p.id, Object.fromEntries(bySku(p).map(l => [l.sku, Number(picked[l.sku] ?? l.qty)]))), 'Picking confirmed. Short items are taken off the latest orders.')
  const deliver = (p: SPickList) => void serverAct(() => deliverPickListOnServer(p.id), r => `Delivered: ${r.invoices.map(x => x.invoiceNo ? `${x.invoiceNo} with ${x.deliveryNo}` : x.deliveryNo).join(', ')}.`)
  const cancel = (p: SPickList) => void serverAct(() => cancelPickListOnServer(p.id), 'Pick list cancelled. The orders are ready to pick again.')
  // Workflow Studio 2A: an order whose invoice only follows its delivery note leaves on the note alone
  const noteOnly = (p: SPickList) => p.lines.some(l => { const o = idx.data.salesOrders.find(s => s.id === l.soId)?.saleOrder; return !!o && o.includes('delivery_first') && !o.includes('together') })
  const invoices = (p: SPickList) => [...new Map(p.lines.filter(l => l.invoiceId).map(l => [l.invoiceId!, l.invoiceNo ?? ''])).entries()]
  return (
    <div>
      <PageHeader title="Pick Lists" subtitle={<span className="muted">{tr('Collect the goods for several sales orders in one walk round the warehouse. Lines are merged by item and sorted by shelf, and the batch chosen on the order is named, or the one that expires first. Delivering the pick list delivers every order on it and invoices it, unless its delivery note comes before its invoice.')}</span>}
        actions={<select value={wh} onChange={e => { setWh(e.target.value); setTicked([]); setOpen(null) }} aria-label={tAttr('Warehouse')} data-testid="pick-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageSearch size={18} />} label="Orders ready to pick" value={String(ready.length)} sub={whName(wh)} testid="pick-ready" />
        <Kpi icon={<ClipboardList size={18} />} label="Open pick lists" value={String(lists.filter(p => p.status === 'Open').length)} sub="being picked" />
        <Kpi icon={<PackageCheck size={18} />} label="Picked, to deliver" value={String(lists.filter(p => p.status === 'Picked').length)} sub="waiting for the van" />
        <Kpi icon={<Truck size={18} />} label="Delivered" value={String(lists.filter(p => p.status === 'Delivered').length)} sub="pick lists" />
      </div>

      <Section title="Orders ready to pick" actions={can('inventory', 'post') ? <Btn variant="primary" disabled={busy || !ticked.length} onClick={create} data-testid="pick-create">{tf('Create pick list ({n})', { n: ticked.length })}</Btn> : undefined}>
        <div data-testid="pick-ready-list"><DataTable compact cols={([
          { key: 'tick', label: '', noSort: true, noCsv: true, render: r => <input type="checkbox" aria-label={`Pick ${r.no}`} onClick={e => e.stopPropagation()} checked={ticked.includes(String(r._id))} onChange={e => setTicked(e.target.checked ? [...ticked, String(r._id)] : ticked.filter(x => x !== r._id))} data-testid={`pick-tick-${r.no}`} /> },
          { key: 'no', label: 'Sales order' }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'cust', label: 'Customer' },
          { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'value', label: 'Value', type: 'aed' },
        ] as Col[]).filter(c => c.key !== 'tick' || can('inventory', 'post'))} rows={ready.map(s => ({ _id: s.id, no: s.docNo, date: s.date, cust: s.customer, items: s.lines.map(l => `${l.sku} × ${n(l.qty)}`).join(', '), lineCount: s.lines.length, value: s.lines.reduce((t, l) => t + n(l.value), 0) }))}
          onRowClick={r => openDrawer({ kind: 'so', id: String(r._id) })} empty="No orders waiting to be picked in this warehouse." /></div>
        {ready.length > 1 && can('inventory', 'post') && <button className="link small" onClick={() => setTicked(ready.map(s => s.id))} data-testid="pick-all">{tf('Tick all {n}', { n: ready.length })}</button>}
      </Section>

      {sel && <Section title={<>{sel.docNo} · {sel.whName} <Badge tone={tone(sel.status)}>{sel.status}</Badge></>} actions={<><Btn icon={<Printer size={16} />} onClick={() => printSheet(sel)} data-testid="pick-print">Print pick sheet</Btn><DocWhatsApp testid="pick-wa" print={() => printSheet(sel)} doc={() => ({ label: 'Pick list', no: sel.docNo, docId: sel.id, date: fmtDate(sel.date) })} /><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <p className="small muted">{tf('Orders: {join}. Walk the shelves in this order.', { join: orders(sel).join(', ') })}</p>
        <div className="table-wrap"><table className="dt" data-phone="stack" data-testid="pick-lines">
          <thead><tr><th>{tr('Shelf')}</th><th>{tr('Item')}</th><ItemHeads /><th>{tr('Batch')}</th><th className="num">{tr('To pick')}</th><th className="num">{tr('Picked')}</th><th>{tr('For orders')}</th></tr></thead>
          <tbody>{bySku(sel).map(l => <tr key={l.sku}><td data-label="Shelf"><b>{l.bin || '—'}</b></td><td className="pl-two" data-label="Item">{l.sku} · {l.name}</td><ItemCols sku={l.sku} /><td className="pl-row" data-label="Batch">{batchesInPacks(l.batch, idx.items.get(l.sku))}</td>
            <td className="num" data-label="To pick"><span>{l.qty}<Packs sku={l.sku} qty={l.qty} />{l.short > 0 && <small className="bad-text">{tf('({short} short of stock)', { short: qtyInPacks(idx.items.get(l.sku), l.short) })}</small>}</span></td>
            <td className="num pl-two" data-label="Picked">{sel.actions.includes('confirm') ? <span className="qty-inline"><PackQty it={idx.items.get(l.sku)} className="amt" value={picked[l.sku] ?? String(l.qty)} onChange={v => setPicked({ ...picked, [l.sku]: v })} label={`Picked ${l.sku}`} testid={`pick-qty-${l.sku}`} /></span> : l.picked == null ? '' : <span>{l.picked}<Packs sku={l.sku} qty={l.picked} /></span>}</td>
            <td className="small pl-row" data-label="For orders">{l.orders.join(', ')}</td></tr>)}</tbody>
        </table></div>
        <DraftsFrom rows={waits} />
        <div className="inline-form">
          {sel.actions.includes('confirm') && <Btn variant="primary" disabled={busy || Object.values(picked).some(badQty)} onClick={() => confirm(sel)} data-testid="pick-confirm">Confirm picked</Btn>}
          {sel.actions.includes('deliver') && !waits.length && <Btn variant="primary" disabled={busy} onClick={() => deliver(sel)} data-testid="pick-deliver">{noteOnly(sel) ? 'Deliver' : 'Deliver and invoice'}</Btn>}
          {sel.actions.includes('cancel') && !waits.length && <Btn disabled={busy} onClick={() => cancel(sel)} data-testid="pick-cancel">Cancel pick list</Btn>}
          {sel.status === 'Delivered' && invoices(sel).length > 0 && <span className="small" data-testid="pick-invoices">{tfParts('Invoices: {span}', { span: invoices(sel).map(([id, no], i) => <span key={id}>{i > 0 && ', '}<button className="link small" onClick={() => openDrawer({ kind: 'invoice', id })}>{no}</button></span>) })}</span>}
        </div>
      </Section>}

      <Section title="Pick lists">
        <div data-testid="pick-list"><DataTable compact cols={[
          { key: 'no', label: 'Pick list' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'wh', label: 'Warehouse' }, { key: 'orders', label: 'Orders' }, { key: 'lines', label: 'Lines', type: 'num' }, { key: 'units', label: 'Units', type: 'qty' },
          { key: 'status', label: 'Status', render: r => <Badge tone={tone(String(r.status))}>{String(r.status)}</Badge> },
        ]} rows={lists.map(p => ({ _id: p.id, no: p.docNo, date: p.date, wh: p.whName, orders: [...new Set(p.lines.map(l => l.soNo))].join(', '), lines: bySku(p).length, units: bySku(p).reduce((s, l) => s + (l.picked ?? l.qty), 0), status: p.status }))}
          onRowClick={r => { setOpen(String(r._id)); setPicked({}) }} empty="No pick lists yet. Tick orders above and click Create pick list." /></div>
        <p className="small muted">{tr('Shelf codes read aisle, rack and level: C-02-1 is aisle C, rack 2, bottom level.')}</p>
      </Section>
    </div>
  )
}
