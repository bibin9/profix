import { tStatus } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { compoundHint, growChars, growOnFocus, parseQty, qtyTip } from '../lib/units'
import { Plus, Printer, ClipboardCheck, AlertTriangle, Search, PackageMinus, PackagePlus, ShieldCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { useDraftTab } from '../drawers/PostingDraft'
import { countSheet, postStockCount, tracking, expirySummary, landedReceipts } from '../lib/stock'
import { stockCountOnServer, serialsOnServer, type SSerial } from '../lib/server'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, StatusBadge, EmptyState, FormCtl } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, cx, daysBetween, fmtAED, fmtAEDShort, fmtDate, round2, today } from '../lib/util'

/* ---------------- stock entries ---------------- */
export function StockEntries() {
  const { idx, openDrawer } = useApp()
  // BR-104 stage 3: stock entries saved as drafts, under a Draft tab
  const drafts = useDraftTab(['stock_entry'])
  const [tab, setTab] = useState('All')
  const rows: Row[] = (idx.data.stockEntries ?? []).filter(e => tab === 'All' || e.purpose === tab).map(e => {
    const value = round2(idx.sorted.filter(m => m.docId === e.id).reduce((s, m) => s + m.qty * (idx.movCost.get(m.id) ?? 0), 0))
    return { _id: e.id, no: e.no, date: e.date, purpose: e.purpose, wh: idx.whs.get(e.wh)?.name, reason: e.reason, lines: e.lines.filter(l => l.qty).length, value, by: idx.data.users.find(u => u.id === e.by)?.name }
  }).reverse()
  return (
    <div>
      <PageHeader title="Stock Entries" subtitle={<span className="muted">Stock moved for reasons other than buying, selling or transfers: goods used on a job or for display, goods brought in without an order, and count differences.</span>}
        actions={<><Btn perm={['inventory', 'post']} variant="primary" icon={<PackageMinus size={16} />} onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Material Issue' })} data-testid="ste-new-issue">Material issue</Btn>
          <Btn perm={['inventory', 'post']} icon={<PackagePlus size={16} />} onClick={() => openDrawer({ kind: 'ste-new', purpose: 'Material Receipt' })} data-testid="ste-new-receipt">Material receipt</Btn></>} />
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', 'Material Issue', 'Material Receipt', 'Stock Count'].map(o => <button key={o} role="tab" aria-selected={tab === o && !drafts.on} className={tab === o && !drafts.on ? 'on' : ''} onClick={() => { drafts.off(); setTab(o) }}>{tStatus(o)}</button>)}{drafts.tab}</div></div>
      {drafts.on ? drafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'ste', id: r._id })} empty={<EmptyState title="No stock entries">Issue or receive goods with the buttons above.</EmptyState>}
        cols={[{ key: 'no', label: 'Entry' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'purpose', label: 'Purpose', render: r => <StatusBadge status={String(r.purpose)} /> }, { key: 'wh', label: 'Warehouse' }, { key: 'reason', label: 'Reason' }, { key: 'lines', label: 'Lines', type: 'num' }, { key: 'value', label: 'Value', type: 'aed', total: true }, { key: 'by', label: 'By' }]} /></div>}
    </div>
  )
}

/* ---------------- physical count ---------------- */
export function StockCountPage() {
  const { idx, act, user, busy, openDrawer, server, serverAct, branchesAllowed } = useApp()
  // on the server a store can be counted only in the user's own branches
  const whs = server ? idx.data.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId)) : idx.data.warehouses
  const [wh, setWh] = useState(whs[0]?.id ?? '')
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [blind, setBlind] = useState(false)
  const [q, setQ] = useState('')
  const sheet = useMemo(() => countSheet(idx.data, wh), [idx, wh])
  // a count can be typed in mixed units for packed items: "3 CTN 2 BOX 7"
  const read = (sku: string): number | null => { const c = counts[sku]; if (c === undefined || c === '') return null; const it = idx.items.get(sku); try { return it?.uoms?.length ? parseQty(it, c) : Number.isFinite(Number(c)) ? Number(c) : null } catch { return null } }
  const entered = sheet.filter(s => read(s.sku) !== null)
  const diffs = entered.map(s => ({ ...s, counted: read(s.sku)!, diff: read(s.sku)! - s.book })).filter(s => s.diff !== 0)
  const value = round2(diffs.reduce((s, x) => s + x.diff * x.cost, 0))
  const shown = sheet.filter(s => !q || s.sku.toLowerCase().includes(q.toLowerCase()) || s.name.toLowerCase().includes(q.toLowerCase()) || idx.items.get(s.sku)?.barcode === q)
  // on the server the differences are worked out there, against the book quantity at the moment of posting
  const postOnServer = () => void serverAct(() => stockCountOnServer(wh, entered.map(s => ({ sku: s.sku, qty: read(s.sku)! }))),
    r => r.differences ? `Count posted as ${r.docNo}. ${r.differences} difference${r.differences === 1 ? '' : 's'} booked to Stock Adjustments.` : `Count recorded: all ${r.counted} items match the books, nothing to post.`)
    .then(r => { if (r) { setCounts({}); if (r.id) openDrawer({ kind: 'ste', id: r.id }) } })
  const post = () => { let id = ''; if (act(d => { id = postStockCount(d, { wh, counts: Object.fromEntries(entered.map(s => [s.sku, read(s.sku)!])) }, user.id).id }, () => `Count posted. ${diffs.length} differences booked to Stock Adjustments.`)) { setCounts({}); openDrawer({ kind: 'ste', id }) } }
  const last = [...(idx.data.stockEntries ?? [])].reverse().find(e => e.purpose === 'Stock Count' && e.wh === wh)
  return (
    <div>
      <PageHeader title="Stock Count" subtitle={<span className="muted">Count what is on the shelves; the differences become gains or losses in one posting. {last ? `Last counted ${fmtDate(last.date)} (${last.no}).` : 'Not counted yet.'}</span>}
        actions={<><Btn icon={<Printer size={16} />} onClick={() => window.print()}>Print count sheet</Btn><Btn perm={['inventory', 'post']} variant="primary" icon={<ClipboardCheck size={16} />} disabled={busy || !entered.length} onClick={server ? postOnServer : post} data-testid="count-post">Post count ({entered.length} counted)</Btn>{Object.keys(counts).length > 0 && <FormCtl onReset={() => setCounts({})} />}</>} />
      <div className="toolbar slim">
        <label className="tf"><span>Warehouse</span><MasterSelect kind="warehouse" newOnServer value={wh} onChange={v => { setWh(v); setCounts({}) }} testid="count-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></label>
        <label className="tf"><span>Find or scan</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="SKU, name or barcode" /></label>
        <label className="check-row" style={{ margin: 0 }}><input type="checkbox" checked={blind} onChange={e => setBlind(e.target.checked)} data-testid="count-blind" /> Blind count (hide system quantities)</label>
        <Btn size="sm" onClick={() => setCounts(Object.fromEntries(sheet.map(s => [s.sku, String(s.book)])))} data-testid="count-fill">Fill with system quantities</Btn>
        <div className={cx('ob-check', diffs.length ? 'warn' : 'ok')} data-testid="count-summary"><span>{diffs.length} differences</span><b>{fmtAED(value)}</b></div>
      </div>
      <div className="card table-card"><table className="dt line-table"><thead><tr><th>SKU</th><th>Item</th><th>Unit</th>{!blind && <th className="num">System</th>}<th className="num">Counted</th>{!blind && <th className="num">Difference</th>}{!blind && <th className="num">Value</th>}</tr></thead><tbody>
        {shown.map(s => { const c = counts[s.sku]; const it = idx.items.get(s.sku); const packed = !!it?.uoms?.length; const n = read(s.sku); const diff = n === null ? null : n - s.book; const bad = c !== undefined && c !== '' && n === null
          return <tr key={s.sku} className={diff ? 'row-warn' : undefined}><td><b>{s.sku}</b></td><td>{s.name}</td><td>{s.uom}{packed && <div className="muted small">{it!.uoms!.map(u => `${u.uom} ${u.factor}`).join(' · ')}</div>}</td>{!blind && <td className="num">{s.book}{packed && compoundHint(it, s.book) && <div className="muted small">{compoundHint(it, s.book)}</div>}</td>}
            <td className="num">{packed
              ? <><span className="qty-mix-wrap"><input className={cx('amt qty-mix', bad && 'input-bad')} value={c ?? ''} placeholder={`e.g. 2 ${it!.uoms![it!.uoms!.length - 1].uom} 3 ${it!.uom}`} onChange={e => setCounts({ ...counts, [s.sku]: e.target.value })} aria-label={`Counted ${s.sku}`} data-testid={`count-${s.sku}`} title={qtyTip(it, n ?? 0, { mix: true })} style={growChars(c ?? '', `e.g. 2 ${it!.uoms![it!.uoms!.length - 1].uom} 3 ${it!.uom}`)} onFocus={growOnFocus} /></span>{n !== null && /[a-z]/i.test(c ?? '') && <div className="muted small" data-testid={`count-eq-${s.sku}`}>= {n} {it!.uom}</div>}</>
              : <input type="number" min={0} className="amt" value={c ?? ''} onChange={e => setCounts({ ...counts, [s.sku]: e.target.value })} aria-label={`Counted ${s.sku}`} data-testid={`count-${s.sku}`} />}</td>
            {!blind && <td className={cx('num', !!diff && diff < 0 && 'bad-text')}>{diff === null ? '' : diff > 0 ? `+${diff}` : diff}</td>}{!blind && <td className="num">{diff ? fmtAED(diff * s.cost) : ''}</td>}</tr> })}
      </tbody></table></div>
    </div>
  )
}

/* ---------------- batches and expiry ---------------- */
export function BatchesPage() {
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
      <PageHeader title="Batches & Expiry" subtitle={<span className="muted">Lots of batch-tracked items in each warehouse. Deliveries take the lot that expires first, and never an expired lot while a good one is left. Tracked: {tracked.map(i => i.sku).join(', ')}.</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="lot-count" label="Lots in stock" value={String(tr.lots.length)} sub={`${tracked.length} items tracked by batch`} icon={<ShieldCheck size={18} />} onClick={() => setTab('All')} />
        <Kpi testid="lot-soon" label="Expiring within 60 days" value={String(ex.soon.length)} sub={`${ex.soon.reduce((s, l) => s + l.qty, 0)} units to sell first`} tone="amber" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expiring soon')} />
        <Kpi testid="lot-expired" label="Expired" value={String(ex.expired.length)} sub="Return to supplier or write off" tone="red" icon={<AlertTriangle size={18} />} onClick={() => setTab('Expired')} />
        <Kpi testid="lot-ok" label="Good" value={String(ex.ok.length)} sub="More than 60 days left" tone="green" icon={<ShieldCheck size={18} />} onClick={() => setTab('Good')} />
      </div>
      <div className="toolbar slim"><div className="seg" role="tablist">{['All', 'Expiring soon', 'Expired', 'Good', 'No expiry'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{tStatus(o)}</button>)}</div></div>
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'item', sku: String(r.sku) })} empty={<EmptyState title="No lots here" />}
        cols={[{ key: 'batch', label: 'Batch' }, { key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item' }, { key: 'wh', label: 'Warehouse' }, { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'received', label: 'Received', type: 'date' }, { key: 'expiry', label: 'Expires', type: 'date' },
          { key: 'days', label: 'Days left', render: r => r.days === null ? '' : Number(r.days) < 0 ? <b className="bad-text">{-Number(r.days)} days ago</b> : `${r.days}` }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }, { key: 'source', label: 'From' }]} /></div>
    </div>
  )
}

/* ---------------- serial numbers ---------------- */
export function SerialsPage() {
  const { idx, openDrawer, server } = useApp()
  const tr = useMemo(() => tracking(idx), [idx])
  // on the server every unit keeps its number for good: read them from there, refreshed when the books change
  const [sv, setSv] = useState<SSerial[] | null>(null)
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
      <PageHeader title="Serial Numbers" subtitle={<span className="muted">Every unit of serial-tracked items ({idx.data.items.filter(i => i.serialTracked).map(i => i.sku).join(', ')}): where it is, who bought it and whether it is still under the 12-month warranty.</span>} />
      <div className="toolbar slim">
        <label className="tf serial-search"><span><Search size={13} /> Look up a serial or customer</span><input value={q} onChange={e => setQ(e.target.value)} placeholder="DB12-2608-00001" data-testid="serial-q" /></label>
        {!q && <div className="seg" role="tablist">{['In stock', 'Sold', 'In transit', 'All'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{o} ({units.filter(u => o === 'All' || (o === 'In stock' ? u.wh : o === 'Sold' ? u.out?.kind === 'ISSUE' : u.out?.kind === 'TRANSFER_OUT')).length})</button>)}</div>}
      </div>
      {found && <Section title={`Serial ${found.serial}`} className="serial-card"><div className="soa-head" data-testid="serial-found">
        <div><small>Item</small><b>{found.sku}</b></div><div><small>Status</small><b>{String(found.status)}</b></div><div><small>Received</small><b>{fmtDate(String(found.received))} · {found.source}</b></div>
        {found.sold ? <><div><small>Sold to</small><b>{found.customer}</b></div><div><small>Delivered</small><b>{fmtDate(String(found.sold))} · {found.doc}</b></div><div><small>Warranty until</small><b className={found.inWarranty === 'Yes' ? 'ok-text' : 'bad-text'}>{fmtDate(String(found.warranty))}</b></div></> : <div><small>Location</small><b>{found.wh}</b></div>}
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
    return { _id: l.id, no: l.no, date: l.date, receipt: l.receiptNo, po: po?.no, supplier: idx.suppliers.get(po?.supplierId ?? '')?.name, by: l.payableAccount ? `${l.payableAccount} · ${idx.data.accounts.find(a => a.code === l.payableAccount)?.name ?? ''}` : idx.suppliers.get(l.supplierId)?.name, method: l.method === 'qty' ? 'Quantity' : 'Value', total: round2(l.charges.reduce((s, c) => s + c.amount, 0)) } }).reverse()
  const pending = landedReceipts(idx.data).filter(x => idx.suppliers.get(x.po.supplierId)?.vatTreatment === 'overseas')
  return (
    <div>
      <PageHeader title="Landed Costs" subtitle={<span className="muted">Freight, customs duty and clearing added to the cost of the goods they brought in, so margins show the true cost.</span>}
        actions={<Btn perm={['procurement', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'lcv-new' })} data-testid="lcv-new">Add landed cost</Btn>} />
      {pending.length > 0 && <p className="banner warn small" data-testid="lcv-pending"><AlertTriangle size={15} aria-hidden /> {pending.length} import receipt{pending.length === 1 ? '' : 's'} from overseas suppliers without landed costs yet ({pending.slice(0, 3).map(x => x.r.no).join(', ')}{pending.length > 3 ? '…' : ''}).</p>}
      <div className="kpis kpis-4">
        <Kpi testid="lcv-total" label="Landed costs this year" value={fmtAEDShort(rows.filter(r => String(r.date) >= `${today().slice(0, 4)}-01-01`).reduce((s, r) => s + Number(r.total), 0))} sub={`${rows.length} vouchers`} icon={<PackagePlus size={18} />} onClick={() => {}} />
      </div>
      {lcvDrafts.bar}
      {lcvDrafts.on ? lcvDrafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'lcv', id: r._id })} empty={<EmptyState title="No landed costs yet">Add freight and duty to an import receipt.</EmptyState>}
        cols={[{ key: 'no', label: 'Voucher' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'receipt', label: 'Goods receipt' }, { key: 'po', label: 'PO' }, { key: 'supplier', label: 'Goods supplier' }, { key: 'by', label: 'Charges billed by' }, { key: 'method', label: 'Spread by' }, { key: 'total', label: 'Charges', type: 'aed', total: true }]} /></div>}
    </div>
  )
}
