import { inBrackets, useReading } from '../lib/useReading'
import { Packs } from '../components/Packs'
import { NewestNote } from '../components/NewestNote'
import { t, tStatus, tf, t as say } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { Plus, Printer, ClipboardCheck, AlertTriangle, Search, PackageMinus, PackagePlus, ShieldCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { useDraftTab } from '../drawers/PostingDraft'
import { CountSheet, useCount } from '../drawers/StockCount'
import { postStockCount, tracking, expirySummary, landedReceipts } from '../lib/stock'
import { serialsOnServer, type BatchLedgerRow, type SSerial } from '../lib/server'
import { useBatchLedger } from '../components/BatchPick'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, StatusBadge, EmptyState, FormCtl } from '../components/ui'
import { PageWhatsApp } from '../components/ReportShare'
import { Kpi } from '../components/Kpi'
import { addDays, daysBetween, fmtAEDShort, fmtDate, fmtQty, round2, today } from '../lib/util'

/* ---------------- stock entries ---------------- */
export function StockEntries() {
  const { idx, openDrawer } = useApp()
  // BR-104 stage 3: stock entries saved as drafts, under a Draft tab
  const drafts = useDraftTab(['stock_entry', 'stock_count'])
  const [tab, setTab] = useState('All')
  const rows: Row[] = (idx.data.stockEntries ?? []).filter(e => tab === 'All' || e.purpose === tab).map(e => {
    const value = round2(idx.sorted.filter(m => m.docId === e.id).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    return { _id: e.id, no: e.no, date: e.date, purpose: e.purpose, wh: idx.whs.get(e.wh)?.name, reason: e.reason, lines: e.lines.filter(l => l.qty).length, value, by: idx.data.users.find(u => u.id === e.by)?.name }
  }).reverse()
  return (
    <div>
      <PageHeader title="Stock Entries" subtitle={<span className="muted">{say('Stock moved for reasons other than buying, selling or transfers: goods used on a job or for display, goods brought in without an order, and count differences.')}</span>}
        actions={<><Btn perm={['inventory', 'post']} variant="primary" icon={<PackageMinus size={16} />} onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Material Issue' })} data-testid="ste-new-issue">Material issue</Btn>
          <Btn perm={['inventory', 'post']} icon={<PackagePlus size={16} />} onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Material Receipt' })} data-testid="ste-new-receipt">Material receipt</Btn></>} />
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', 'Material Issue', 'Material Receipt', 'Stock Count'].map(o => <button key={o} role="tab" aria-selected={tab === o && !drafts.on} className={tab === o && !drafts.on ? 'on' : ''} onClick={() => { drafts.off(); setTab(o) }}>{tStatus(o)}</button>)}{drafts.tab}</div></div>
      <NewestNote list="stockEntries" held={(idx.data.stockEntries ?? []).length} />
      {drafts.on ? drafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'ste', id: r._id })} empty={<EmptyState title="No stock entries">Issue or receive goods with the buttons above.</EmptyState>}
        cols={[{ key: 'no', label: 'Entry' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'purpose', label: 'Purpose', render: r => <StatusBadge status={String(r.purpose)} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'reason', label: 'Reason' }, { key: 'lines', label: 'Lines', type: 'num' }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'by', label: 'By' }]} /></div>}
    </div>
  )
}

/* ---------------- physical count ---------------- */
export function StockCountPage() {
  const { idx, act, user, busy, openDrawer, server } = useApp()
  const c = useCount()
  const { wh, entered, diffs, counts, setCounts, read } = c
  // 22 Dec: counts saved as drafts wait under a Draft tab until they are submitted
  const drafts = useDraftTab(['stock_count'])
  const post = () => { let id = ''; if (act(d => { id = postStockCount(d, { wh, counts: Object.fromEntries(entered.map(s => [s.sku, read(s.sku)!])) }, user.id).id }, () => `Count posted. ${diffs.length} differences booked to Stock Adjustments.`)) { setCounts({}); openDrawer({ kind: 'ste', id }) } }
  const last = [...(idx.data.stockEntries ?? [])].reverse().find(e => e.purpose === 'Stock Count' && e.wh === wh)
  return (
    <div>
      <PageHeader title="Stock Count" subtitle={<span className="muted">{tf('Count what is on the shelves; the differences become gains or losses in one posting. {no}', { no: last ? tf('Last counted {date} ({no}).', { date: fmtDate(last.date), no: last.no }) : t('Not counted yet.') })}</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={() => window.print()}>Print count sheet</Btn><PageWhatsApp testid="count-wa" /><Btn perm={['inventory', 'post']} variant="primary" icon={<ClipboardCheck size={16} />} title={c.gap || undefined} disabled={busy || !entered.length || !!c.gap} onClick={server ? c.save : post} data-testid="count-post">{server ? tf('Save ({n} counted)', { n: entered.length }) : <>{tf('Post count ({n} counted)', { n: entered.length })}</>}</Btn>{Object.keys(counts).length > 0 && <FormCtl onReset={() => { setCounts({}); c.setLots({}) }} />}</>} />
      {drafts.bar}
      {drafts.on ? drafts.table : <CountSheet c={c} />}
    </div>
  )
}

/* ---------------- batches and expiry ---------------- */
/** A quantity of a batch, and under it what it is in cartons and boxes. */
const inPacks = (key: string) => (r: Row) => <span>{fmtQty(Number(r[key]))}<Packs sku={String(r.sku)} qty={Number(r[key])} /></span>
export function BatchesPage() {
  const { server } = useApp()
  return server ? <ServerBatches /> : <DemoBatches />
}
/** 27 Dec (client): "this many of the expiring one are gone, this many of the other are left". The batches as the server keeps
 *  them: what came in to each, what was sold, what went out another way and what is left, soonest to expire on top. */
function ServerBatches() {
  const { idx, openDrawer } = useApp()
  const all = useBatchLedger(undefined)
  useReading(!all)
  const [tab, setTab] = useState('All')
  const status = (b: BatchLedgerRow) => b.onHand <= 0 ? 'Finished' : !b.expiryDate ? 'No expiry' : b.expired ? 'Expired' : b.daysToExpiry! <= 60 ? 'Expiring soon' : 'Good'
  const on = (k: string) => (all ?? []).filter(b => status(b) === k), held = (all ?? []).filter(b => b.onHand > 0)
  const rows: Row[] = (tab === 'All' ? held : on(tab)).map(b => ({ _id: `${b.batchNo}|${b.sku}|${b.wh}`, batch: b.batchNo, sku: b.sku, name: b.name, wh: b.whName, cameIn: b.cameIn, sold: b.sold, other: b.otherOut, qty: b.onHand, received: b.firstIn, expiry: b.expiryDate, days: b.daysToExpiry, status: status(b), source: b.firstDoc }))
    .sort((a, b) => String(a.expiry ?? '9999').localeCompare(String(b.expiry ?? '9999')))
  const tracked = idx.data.items.filter(i => i.batchTracked)
  const count = (k: string) => all ? String(on(k).length) : '…'
  return (
    <div>
      <PageHeader title="Batches & Expiry" subtitle={<span className="muted">{t('Stock batch by batch in each warehouse: how much came in, how much was sold and how much is left. The seller can choose the batch on the sale; without a choice the batch that expires first goes, and never an expired one.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="lot-count" label="Lots in stock" value={all ? String(held.length) : '…'} sub={tf('{n} items tracked by batch', { n: tracked.length })} icon={<ShieldCheck size={18} />} onClick={() => setTab('All')} />
        <Kpi testid="lot-soon" label="Expiring within 60 days" value={count('Expiring soon')} sub={tf('{n} units to sell first', { n: fmtQty(on('Expiring soon').reduce((s, b) => s + b.onHand, 0)) })} tone="amber" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expiring soon')} />
        <Kpi testid="lot-expired" label="Expired" value={count('Expired')} sub="Return to supplier or write off" tone="red" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expired')} />
        <Kpi testid="lot-ok" label="Good" value={count('Good')} sub="More than 60 days left" tone="green" icon={<ShieldCheck size={18} />} onClick={() => setTab('Good')} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', 'Expiring soon', 'Expired', 'Good', 'No expiry', 'Finished'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)} data-testid={`lot-tab-${o.replace(' ', '-').toLowerCase()}`}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card" data-testid="lot-table"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'item', sku: String(r.sku) })} empty={<EmptyState title={all ? 'No lots here' : 'Loading…'} />}
        cols={[{ key: 'batch', label: 'Batch' }, { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item', wrap: true }, { key: 'wh', label: 'Warehouse', wrap: true }, { key: 'expiry', label: 'Expires', type: 'date' },
          { key: 'days', label: 'Days left', render: r => r.days === null ? '' : Number(r.days) <= 0 ? <b className="bad-text">{tf('{n} days ago', { n: -Number(r.days) })}</b> : `${r.days}` },
          { key: 'cameIn', label: 'Came in', type: 'qty', total: true, render: inPacks('cameIn') }, { key: 'sold', label: 'Sold to customers', type: 'qty', total: true, render: inPacks('sold') }, { key: 'other', label: 'Other out', type: 'qty', total: true, render: inPacks('other') }, { key: 'qty', label: 'Left', type: 'qty', total: true, render: inPacks('qty') },
          { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }, { key: 'received', label: 'Received', type: 'date' }, { key: 'source', label: 'From' }]} /></div>
    </div>
  )
}
function DemoBatches() {
  const { idx, openDrawer } = useApp()
  const t = today()
  const tr = useMemo(() => tracking(idx), [idx])
  const ex = expirySummary(tr, t)
  const [tab, setTab] = useState('All')
  const status = (e: string | null) => !e ? 'No expiry' : e < t ? 'Expired' : daysBetween(t, e) <= 60 ? 'Expiring soon' : 'Good'
  const rows: Row[] = tr.lots.map(l => ({ _id: l.batch + l.wh, sku: l.sku, name: idx.items.get(l.sku)?.name, batch: l.batch, wh: idx.whs.get(l.wh)?.name, qty: l.qty, received: l.received, expiry: l.expiry, days: l.expiry ? daysBetween(t, l.expiry) : null, status: status(l.expiry), source: l.source }))
    .filter(r => tab === 'All' || r.status === tab).sort((a, b) => String(a.expiry ?? '9999').localeCompare(String(b.expiry ?? '9999')))
  const tracked = idx.data.items.filter(i => i.batchTracked)
  return (
    <div>
      <PageHeader title="Batches & Expiry" subtitle={<span className="muted">{tf('Lots of batch-tracked items in each warehouse. Deliveries take the lot that expires first, and never an expired lot while a good one is left. Tracked: {join}.', { join: tracked.map(i => i.sku).join(', ') })}</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="lot-count" label="Lots in stock" value={String(tr.lots.length)} sub={`${tracked.length} items tracked by batch`} icon={<ShieldCheck size={18} />} onClick={() => setTab('All')} />
        <Kpi testid="lot-soon" label="Expiring within 60 days" value={String(ex.soon.length)} sub={`${ex.soon.reduce((s, l) => s + l.qty, 0)} units to sell first`} tone="amber" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expiring soon')} />
        <Kpi testid="lot-expired" label="Expired" value={String(ex.expired.length)} sub="Return to supplier or write off" tone="red" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expired')} />
        <Kpi testid="lot-ok" label="Good" value={String(ex.ok.length)} sub="More than 60 days left" tone="green" icon={<ShieldCheck size={18} />} onClick={() => setTab('Good')} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', 'Expiring soon', 'Expired', 'Good', 'No expiry'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'item', sku: String(r.sku) })} empty={<EmptyState title="No lots here" />}
        cols={[{ key: 'batch', label: 'Batch' }, { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item' }, { key: 'wh', label: 'Warehouse' }, { key: 'qty', label: 'Qty', type: 'qty', total: true, render: inPacks('qty') }, { key: 'received', label: 'Received', type: 'date' }, { key: 'expiry', label: 'Expires', type: 'date' },
          { key: 'days', label: 'Days left', render: r => r.days === null ? '' : Number(r.days) < 0 ? <b className="bad-text">{tf('{days} days ago', { days: -Number(r.days) })}</b> : `${r.days}` }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }, { key: 'source', label: 'From' }]} /></div>
    </div>
  )
}

/* ---------------- serial numbers ---------------- */
export function SerialsPage() {
  const { idx, openDrawer, server } = useApp()
  const tr = useMemo(() => tracking(idx), [idx])
  // on the server every unit keeps its number for good: read them from there, refreshed when the books change
  const [sv, setSv] = useState<SSerial[] | null>(null)
  useReading(server && sv === null)
  useEffect(() => { if (server) serialsOnServer().then(setSv, () => setSv([])) }, [server, idx.data])
  const [q, setQ] = useState('')
  const [tab, setTab] = useState('In stock')
  const t = today()
  type U = { serial: string; sku: string; wh: string | null; whName: string; received: string; source: string; out?: { date: string; doc: string; party: string; kind: string } }
  const units: U[] = server
    ? (sv ?? []).map(s => ({ serial: s.serial, sku: s.sku, wh: s.status === 'in_stock' ? s.wh : null, whName: s.whName ?? '', received: s.received, source: s.source,
        ...(s.status === 'in_transit' ? { out: { date: '', doc: '', party: '', kind: 'TRANSFER_OUT' } } : s.status === 'out' ? { out: { date: s.outDate ?? '', doc: s.outDoc ?? '', party: s.party ?? '', kind: s.outKind === 'issue' ? 'ISSUE' : 'OTHER' } } : {}) }))
    : tr.units.map(u => ({ ...u, whName: u.wh ? idx.whs.get(u.wh)?.name ?? '' : '', out: u.out ? { date: u.out.date, doc: u.out.doc, party: u.out.party ?? '', kind: u.out.kind } : undefined }))
  const rows: Row[] = units.filter(u => !q || u.serial.toLowerCase().includes(q.toLowerCase()) || (u.out?.party ?? '').toLowerCase().includes(q.toLowerCase()))
    .map(u => { const st = u.wh ? 'In stock' : u.out?.kind === 'ISSUE' ? 'Sold' : u.out?.kind === 'TRANSFER_OUT' ? 'In transit' : server ? 'Written off' : 'Returned'
      const warranty = u.out?.kind === 'ISSUE' ? addDays(u.out.date, 365) : null
      return { _id: u.serial, serial: u.serial, sku: u.sku, status: st, wh: u.whName, received: u.received, source: u.source, sold: u.out?.kind === 'ISSUE' ? u.out.date : null, doc: u.out?.doc ?? '', customer: u.out?.kind === 'ISSUE' ? u.out.party : '', warranty, inWarranty: warranty ? (warranty >= t ? 'Yes' : 'Expired') : '' } })
    .filter(r => q || tab === 'All' || r.status === tab)
  const found = q && rows.length === 1 ? rows[0] : null
  return (
    <div>
      <PageHeader title="Serial Numbers" subtitle={<span className="muted">{tf('Every unit of serial-tracked items ({join}): where it is, who bought it and whether it is still under the 12-month warranty.', { join: idx.data.items.filter(i => i.serialTracked).map(i => i.sku).join(', ') })}</span>} />
      <div className="toolbar slim">
        <label className="tf serial-search"><span><Search size={13} /> {say('Look up a serial or customer')}</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="DB12-2608-00001" data-testid="serial-q" /></label>
        {!q && <div className="seg" role="tablist">{['In stock', 'Sold', 'In transit', 'All'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{say(o)}{inBrackets(units.filter(u => o === 'All' || (o === 'In stock' ? u.wh : o === 'Sold' ? u.out?.kind === 'ISSUE' : u.out?.kind === 'TRANSFER_OUT')).length, !server || sv !== null)}</button>)}</div>}
      </div>
      {found && <Section title={`Serial ${found.serial}`} className="serial-card"><div className="soa-head" data-testid="serial-found">
        <div><small>{say('Item')}</small><b>{found.sku}</b></div><div><small>{say('Status')}</small><b>{String(found.status)}</b></div><div><small>{say('Received')}</small><b>{fmtDate(String(found.received))} · {found.source}</b></div>
        {found.sold ? <><div><small>{say('Sold to')}</small><b>{found.customer}</b></div><div><small>{say('Delivered')}</small><b>{fmtDate(String(found.sold))} · {found.doc}</b></div><div><small>{say('Warranty until')}</small><b className={found.inWarranty === 'Yes' ? 'ok-text' : 'bad-text'}>{fmtDate(String(found.warranty))}</b></div></> : <div><small>{say('Location')}</small><b>{found.wh}</b></div>}
      </div></Section>}
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'item', sku: String(r.sku) })}
        cols={[{ key: 'serial', label: 'Serial' }, { key: 'sku', label: 'SKU' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'received', label: 'Received', type: 'date' }, { key: 'sold', label: 'Delivered', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'doc', label: 'Delivery note' }, { key: 'warranty', label: 'Warranty until', type: 'date' }]} /></div>
    </div>
  )
}

/* ---------------- landed costs ---------------- */
export function LandedCostsPage() {
  // BR-104 stage 3: landed costs saved as drafts, under a Draft tab
  const lcvDrafts = useDraftTab(['landed_cost'])
  const { idx, openDrawer } = useApp()
  const rows: Row[] = (idx.data.landedCosts ?? []).map(l => { const po = idx.data.pos.find(p => p.id === l.poId)
    return { _id: l.id, no: l.no, date: l.date, receipt: l.receiptNo, po: l.poNo || po?.no || t('Without an order'), supplier: idx.suppliers.get(l.goodsSupplierId || (po?.supplierId ?? ''))?.name, by: l.payableAccount ? `${l.payableAccount} · ${idx.data.accounts.find(a => a.code === l.payableAccount)?.name ?? ''}` : idx.suppliers.get(l.supplierId)?.name, method: l.method === 'qty' ? 'Quantity' : 'Value', total: round2(l.charges.reduce((s, c) => s + c.amount, 0)), status: 'Posted' } }).reverse()
  const pending = landedReceipts(idx.data).filter(x => idx.suppliers.get(x.supplierId)?.vatTreatment === 'overseas')
  return (
    <div>
      <PageHeader title="Landed Costs" subtitle={<span className="muted">{say('Freight, customs duty and clearing added to the cost of the goods they brought in, so margins show the true cost.')}</span>}
        actions={<Btn perm={['procurement', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'lcv-new' })} data-testid="lcv-new">Add landed cost</Btn>} />
      {pending.length > 0 && <p className="banner warn small" data-testid="lcv-pending"><AlertTriangle size={15} aria-hidden /> {tf(pending.length === 1 ? '{n} import receipt from overseas suppliers without landed costs yet ({join}{n3}).' : '{n} import receipts from overseas suppliers without landed costs yet ({join}{n3}).', { n: pending.length, join: pending.slice(0, 3).map(x => x.r.no).join(', '), n3: pending.length > 3 ? '…' : '' })}</p>}
      <div className="kpis kpis-4">
        <Kpi testid="lcv-total" label="Landed costs this year" value={fmtAEDShort(rows.filter(r => String(r.date) >= `${today().slice(0, 4)}-01-01`).reduce((s, r) => s + Number(r.total), 0))} sub={`${rows.length} vouchers`} icon={<PackagePlus size={18} />} onClick={() => {}} />
      </div>
      {lcvDrafts.bar}
      {lcvDrafts.on ? lcvDrafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'lcv', id: r._id })} empty={<EmptyState title="No landed costs yet">Add freight and duty to an import receipt.</EmptyState>}
        cols={[{ key: 'no', label: 'Voucher' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'receipt', label: 'Goods receipt' }, { key: 'po', label: 'PO' }, { key: 'supplier', label: 'Goods supplier' }, { key: 'by', label: 'Charges billed by' }, { key: 'method', label: 'Spread by' }, { key: 'total', label: 'Charges', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>}
    </div>
  )
}
