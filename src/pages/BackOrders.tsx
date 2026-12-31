import { useReading } from '../lib/useReading'
import { useItemRate } from '../lib/priceTax'
import { WithTax } from '../components/LinePrice'
import { ItemCols, ItemFacts, ItemHeads } from '../components/ItemFacts'
import { t as tx, tAttr, tfParts, tf } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, PackageX, ShoppingCart, Truck, ClipboardList } from 'lucide-react'
import { useApp } from '../lib/store'
import { backOrderRows, liveSource, orderAllocation, raiseBackOrderPO, requestBackOrderTransfer, setBackOrderExpected } from '../lib/backorders'
import type { SalesOrder } from '../lib/types'
import { backOrdersOnServer, backOrderPoOnServer, backOrderTransferOnServer, backOrderExpectedOnServer, type SBackOrder } from '../lib/server'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Modal, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtDate, today } from '../lib/util'
import { MasterSelect } from '../components/MasterSelect'
import { SupplierAdvice } from '../drawers/BuyShort'
import { supplierAdvice } from '../lib/buyShort'

const short = (wh: string) => wh.replace(/ (Branch )?Warehouse$/, '')
/** One back-ordered order line, the same on the server and in the demo. */
interface BORow {
  key: string; soId: string; soNo: string; date: string; customer: string; wh: string; whName: string; sku: string; name: string; uom: string; lineNo: number
  ordered: number; allocated: number; backOrdered: number
  source: { type?: 'po' | 'transfer'; id?: string; no?: string } | null; expected: string | null
  elsewhere: { wh: string; name: string; free: number }[]; lastSupplier: { id: string; cost: number } | null
  /** The next steps this user can take on the line: po, transfer, expected. */
  actions: string[]
}
type Pop = { kind: 'po' | 'transfer' | 'expected'; row: BORow } | null

/** Inventory › Back Orders: every open sales order line still waiting for stock, and one-step sourcing for it. */
export function BackOrdersPage() {
  const { server, idx, prefs, can, act, serverAct, openDrawer, busy, branchesAllowed } = useApp()
  const d = idx.data
  const inScope = (whId: string) => {
    const b = d.warehouses.find(w => w.id === whId)?.branchId ?? ''
    return (branchesAllowed === 'all' || branchesAllowed.includes(b)) && (prefs.branch === 'all' || b === prefs.branch)
  }
  const whs = d.warehouses.filter(w => !w.subcontractor && inScope(w.id))
  const [wh, setWh] = useState(prefs.warehouse !== 'all' && whs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : 'all')
  const [srv, setSrv] = useState<SBackOrder[] | null>(null)
  useReading(server && srv === null)
  const [pop, setPop] = useState<Pop>(null)
  useEffect(() => { if (server) backOrdersOnServer().then(setSrv, () => setSrv([])) }, [server, idx.data])
  const whName = (id: string) => d.warehouses.find(w => w.id === id)?.name ?? id
  const item = (sku: string) => d.items.find(i => i.sku === sku)

  const rows: BORow[] = useMemo(() => {
    if (server) return (srv ?? []).map(r => ({
      key: `${r.soId}:${r.lineNo}`, soId: r.soId, soNo: r.soNo, date: String(r.date).slice(0, 10), customer: r.customerName, wh: r.wh, whName: r.whName, sku: r.sku, name: r.name, uom: r.uom, lineNo: r.lineNo,
      ordered: Number(r.ordered), allocated: Number(r.reserved), backOrdered: Number(r.backOrdered),
      source: r.sourceNo ? { type: r.sourceType ?? undefined, id: r.sourceId ?? undefined, no: r.sourceNo } : null, expected: r.expected,
      elsewhere: r.elsewhere.map(e => ({ wh: e.wh, name: e.name, free: Number(e.free) })), lastSupplier: r.lastSupplier ? { id: r.lastSupplier.id, cost: Number(r.lastSupplier.unitPrice) } : null,
      actions: r.actions,
    }))
    return backOrderRows(d).filter(r => inScope(r.wh)).map(r => {
      const sourced = !!r.source?.id
      const actions: string[] = []
      if (!sourced && can('procurement', 'create')) actions.push('po')
      if (!sourced && r.elsewhere.length && can('inventory', 'create')) actions.push('transfer')
      if (can('procurement', 'create') || can('inventory', 'create')) actions.push('expected')
      return { key: `${r.soId}:${r.sku}`, soId: r.soId, soNo: r.soNo, date: r.date, customer: d.customers.find(c => c.id === r.customerId)?.name ?? '', wh: r.wh, whName: whName(r.wh),
        sku: r.sku, name: item(r.sku)?.name ?? '', uom: item(r.sku)?.uom ?? '', lineNo: r.lineNo ?? 0, ordered: r.ordered, allocated: r.allocated, backOrdered: r.backOrdered,
        source: sourced ? r.source : null, expected: r.source?.expected ?? null, elsewhere: r.elsewhere.map(e => ({ ...e, name: whName(e.wh) })), lastSupplier: r.lastSupplier, actions }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, srv, d, prefs.branch, branchesAllowed])
  const shown = rows.filter(r => wh === 'all' || r.wh === wh)
  const units = shown.reduce((s, r) => s + r.backOrdered, 0)
  const sourcedN = shown.filter(r => r.source).length
  const late = shown.filter(r => r.expected && r.expected < today()).length

  const openSource = (r: BORow) => r.source?.id && openDrawer(r.source.type === 'po' ? { kind: 'po', id: r.source.id } : { kind: 'transfer', id: r.source.id })

  return (
    <div>
      <PageHeader title="Back Orders" subtitle={<span className="muted">{tx('Sales order lines still waiting for stock. A confirmed order holds what is free in its warehouse and the rest waits here. Stock that comes in goes to the line it was bought or moved for first, then to the oldest order. Raise a purchase order or ask another warehouse in one step, and record when the goods are expected so Sales can tell the customer.')}</span>}
        actions={<select value={wh} onChange={e => setWh(e.target.value)} aria-label={tAttr('Warehouse')} data-testid="bo-wh"><option value="all">{tx('All warehouses')}</option>{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageX size={18} />} label="Lines waiting" value={String(shown.length)} sub={(n => `${n} ${n === 1 ? 'order' : 'orders'}`)(new Set(shown.map(r => r.soId)).size)} tone={shown.length ? 'amber' : 'teal'} testid="bo-lines" />
        <Kpi icon={<ClipboardList size={18} />} label="Units back-ordered" value={String(units)} sub="still to come in" />
        <Kpi icon={<ShoppingCart size={18} />} label="Being sourced" value={String(sourcedN)} sub={`${shown.length - sourcedN} not sourced yet`} testid="bo-sourced" />
        <Kpi icon={<CalendarClock size={18} />} label="Past expected date" value={String(late)} sub="chase the supplier" tone={late ? 'amber' : 'teal'} />
      </div>
      <Section title="Waiting for stock">
        <div data-testid="bo-table"><DataTable compact tools cols={[
          { key: 'soNo', label: 'Sales order', cls: 'col-name', render: r => <><button className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'so', id: String(r.soId) }) }} data-testid={`bo-so-${r.soNo}`}>{String(r.soNo)}</button> <span className="muted small">{fmtDate(String(r.date))}</span><div className="small">{String(r.customer)}</div></> },
          { key: 'whName', label: 'Warehouse', render: r => <span title={String(r.whName)}>{short(String(r.whName))}</span> },
          { key: 'sku', label: 'Item', cls: 'col-name', render: r => <><b>{String(r.sku)}</b><div className="muted small">{String(r.name)}</div></> },
          { key: 'ordered', label: 'Ordered', type: 'qty' }, { key: 'allocated', label: 'Held', type: 'qty', title: tAttr('Stock held for this line in its warehouse') },
          { key: 'backOrdered', label: 'Back-ordered', type: 'qty', total: true, render: r => <b className="neg" data-testid={`bo-qty-${r.soNo}-${r.sku}`}>{Number(r.backOrdered)}</b> },
          { key: 'free', label: 'Free elsewhere', noSort: true, render: r => { const e = (r._row as BORow).elsewhere; return e.length ? <span className="small" title={e.map(x => `${x.name}: ${x.free}`).join('\n')}>{short(e[0].name)} <b>{e[0].free}</b>{e.length > 1 ? <span className="muted"> +{e.length - 1}</span> : ''}</span> : <span className="muted small">{tx('None')}</span> } },
          { key: 'sourceNo', label: 'Sourcing', render: r => { const x = r._row as BORow; return x.source ? <button className="link" onClick={e => { e.stopPropagation(); openSource(x) }} data-testid={`bo-source-${r.soNo}-${r.sku}`}>{x.source.no}</button> : <Badge tone="amber">Not sourced</Badge> } },
          { key: 'expected', label: 'Expected', type: 'date', render: r => r.expected ? <span className={String(r.expected) < today() ? 'neg' : ''}>{fmtDate(String(r.expected))}</span> : <span className="muted">—</span> },
          { key: 'acts', label: '', noSort: true, noCsv: true, sticky: true, render: r => { const x = r._row as BORow; return <span className="row-btns" onClick={e => e.stopPropagation()}>
            {x.actions.includes('po') && <Btn size="sm" icon={<ShoppingCart size={14} />} onClick={() => setPop({ kind: 'po', row: x })} data-testid={`bo-po-${x.soNo}-${x.sku}`}>Raise PO</Btn>}
            {x.actions.includes('transfer') && <Btn size="sm" icon={<Truck size={14} />} onClick={() => setPop({ kind: 'transfer', row: x })} data-testid={`bo-transfer-${x.soNo}-${x.sku}`} title="Ask another warehouse for it">Transfer</Btn>}
            {x.actions.includes('expected') && <Btn size="sm" icon={<CalendarClock size={14} />} onClick={() => setPop({ kind: 'expected', row: x })} data-testid={`bo-date-${x.soNo}-${x.sku}`} title="When the goods are expected">Date</Btn>}
          </span> } },
        ]} rows={shown.map(r => ({ _id: r.key, _row: r, soId: r.soId, soNo: r.soNo, date: r.date, customer: r.customer, whName: r.whName, sku: r.sku, name: r.name, ordered: r.ordered, allocated: r.allocated, backOrdered: r.backOrdered, sourceNo: r.source?.no ?? '', expected: r.expected ?? '' }))}
          onRowClick={r => openDrawer({ kind: 'so', id: String(r.soId) })}
          empty={server && srv === null ? 'Loading…' : 'Nothing is waiting for stock. Every open order has what it needs.'} /></div>
        {shown.length > 0 && !rows.some(r => r.actions.length) && <p className="small muted" data-testid="bo-readonly">{tx('You can see these lines but not source them. Purchasing raises purchase orders and the warehouse requests transfers.')}</p>}
      </Section>
      {pop && <SourcePopup pop={pop} busy={busy} onClose={() => setPop(null)} onDone={() => setPop(null)}
        save={async (kind, v) => {
          const r = pop.row
          if (server) {
            if (kind === 'po') return !!(await serverAct(() => backOrderPoOnServer({ soId: r.soId, lineNo: r.lineNo, supplierId: v.supplierId!, unitPrice: v.cost, ...(v.expected ? { expectedDate: v.expected } : {}) }), x => `${x.po.docNo} raised for ${r.backOrdered} × ${r.sku} on ${r.soNo}. Confirm it from the purchase order.`))
            if (kind === 'transfer') return !!(await serverAct(() => backOrderTransferOnServer({ soId: r.soId, lineNo: r.lineNo, fromWh: v.fromWh!, ...(v.expected ? { expectedDate: v.expected } : {}) }), x => `${x.transfer.docNo} raised from ${r.elsewhere.find(e => e.wh === v.fromWh)?.name ?? whName(v.fromWh!)} for ${r.soNo}. Dispatch it from the transfer.`))
            return !!(await serverAct(() => backOrderExpectedOnServer({ soId: r.soId, lineNo: r.lineNo, date: v.expected! }), `Expected on ${fmtDate(v.expected!)} for ${r.soNo}.`))
          }
          if (kind === 'po') { let no = ''; return act(dd => { no = raiseBackOrderPO(dd, r.soId, r.sku, { supplierId: v.supplierId!, cost: v.cost ?? 0, expected: v.expected }).no }, () => `${no} raised for ${r.backOrdered} × ${r.sku} on ${r.soNo}.`) }
          if (kind === 'transfer') { let no = ''; return act(dd => { no = requestBackOrderTransfer(dd, r.soId, r.sku, { fromWh: v.fromWh!, expected: v.expected }).no }, () => `${no} raised from ${whName(v.fromWh!)} for ${r.soNo}. Dispatch it from the transfer.`) }
          return act(dd => setBackOrderExpected(dd, r.soId, r.sku, v.expected!, today()), `Expected on ${fmtDate(v.expected!)} for ${r.soNo}.`)
        }} />}
    </div>
  )
}

/** The popup for one step: raise a PO, request a transfer, or set the expected date. Everything is filled in from the line. */
function SourcePopup({ pop, busy, onClose, onDone, save }: { pop: NonNullable<Pop>; busy: boolean; onClose: () => void; onDone: () => void
  save: (kind: 'po' | 'transfer' | 'expected', v: { supplierId?: string; cost?: number; fromWh?: string; expected?: string }) => Promise<boolean> | boolean }) {
  const { idx } = useApp()
  const d = idx.data
  const r = pop.row
  const it = d.items.find(i => i.sku === r.sku)
  // 26 Dec: starts with the best supplier for the item (price and rating), not only the last one
  const [advice] = useState(() => supplierAdvice(d, r.sku))
  const [supplierId, setSupplierId] = useState(advice.best?.supplierId ?? r.lastSupplier?.id ?? '')
  const [cost, setCost] = useState(String(advice.best?.lastPrice ?? r.lastSupplier?.cost ?? it?.cost ?? ''))
  const costOf = (id: string) => advice.all.find(o => o.supplierId === id)?.lastPrice
  const pickSupplier = (id: string) => { setSupplierId(id); const c = costOf(id); if (c) setCost(String(c)) }
  const [fromWh, setFromWh] = useState(r.elsewhere[0]?.wh ?? '')
  const [expected, setExpected] = useState(r.expected ?? '')
  const rateFor = useItemRate('buy', supplierId)
  const from = r.elsewhere.find(e => e.wh === fromWh)
  const title = pop.kind === 'po' ? `Raise a purchase order for ${r.sku}` : pop.kind === 'transfer' ? `Ask another warehouse for ${r.sku}` : `When is ${r.sku} expected?`
  const ok = pop.kind === 'po' ? !!supplierId && Number(cost) > 0 : pop.kind === 'transfer' ? !!fromWh : !!expected
  const go = async () => { if (await save(pop.kind, { supplierId, cost: Number(cost), fromWh, expected: expected || undefined })) onDone() }
  return (
    <Modal title={title} onClose={onClose} actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !ok} onClick={() => void go()} data-testid="bo-save">{pop.kind === 'po' ? 'Raise PO' : pop.kind === 'transfer' ? 'Request transfer' : 'Save date'}</Btn></>}>
      <p className="small muted" data-testid="bo-pop-line">{tfParts('{soNo} · {customer} · {whName}: {backOrdered} of {sku} {name} waiting{allocated}.', { soNo: r.soNo, customer: r.customer, whName: r.whName, backOrdered: <b key="backOrdered">{r.backOrdered} {r.uom}</b>, sku: r.sku, name: r.name, allocated: r.allocated ? ` (${r.allocated} already held)` : '' })}</p>
      <p><ItemFacts sku={r.sku} /></p>
      <div className="form-grid">
        {pop.kind === 'po' && <>
          <Field label="Supplier" required hint={r.lastSupplier && r.lastSupplier.id === supplierId ? 'Last bought from this supplier.' : undefined}><MasterSelect kind="supplier" noOpen value={supplierId} onChange={pickSupplier} testid="bo-supplier"><option value="">{tx('Choose a supplier')}</option>{d.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect><SupplierAdvice sku={r.sku} current={supplierId} onUse={o => pickSupplier(o.supplierId)} /></Field>
          <Field label="Unit cost (AED)" required><input value={cost} onChange={e => setCost(e.target.value)} inputMode="decimal" data-testid="bo-cost" /><WithTax sku={r.sku} excl={cost.trim() === '' ? undefined : Number(cost)} rate={rateFor(r.sku)} onExcl={v => setCost(String(v))} testid="bo-cost-tax" /></Field>
          <Field label="Quantity"><input value={`${r.backOrdered} ${r.uom}`} readOnly /></Field>
        </>}
        {pop.kind === 'transfer' && <>
          <Field label="From warehouse" required><select value={fromWh} onChange={e => setFromWh(e.target.value)} data-testid="bo-from">{r.elsewhere.map(e => <option key={e.wh} value={e.wh}>{tf('{name}: {free} free', { name: e.name, free: e.free })}</option>)}</select></Field>
          <Field label="Quantity" hint={from && from.free < r.backOrdered ? `Only ${from.free} free there; the rest stays back-ordered.` : undefined}><input value={`${Math.min(r.backOrdered, from?.free ?? 0)} ${r.uom}`} readOnly data-testid="bo-transfer-qty" /></Field>
        </>}
        <Field label={pop.kind === 'expected' ? 'Expected on' : 'Expected on (optional)'} required={pop.kind === 'expected'}><input type="date" min={today()} value={expected} onChange={e => setExpected(e.target.value)} data-testid="bo-expected" /></Field>
      </div>
      {pop.kind !== 'expected' && <p className="small muted">{tf('The {kind} is linked to this line: when the goods arrive they go to {soNo} first.', { kind: tx(pop.kind === 'po' ? 'purchase order' : 'transfer'), soNo: r.soNo })}</p>}
    </Modal>
  )
}

/** On a sales order: the lines still waiting for stock, what is held for them and how they are being sourced. Shown only
    while the order is open and something is back-ordered. */
export function SOBackOrderPanel({ so }: { so: SalesOrder }) {
  const { idx, openDrawer, navigate, pagesOf, shown } = useApp()
  const d = idx.data
  if (so.status !== 'Confirmed' && so.status !== 'Partly delivered') return null
  const waitingLines = orderAllocation(d, so).filter(a => a.backOrdered > 0)
  if (!waitingLines.length) return null
  const src = (sku: string) => { const l = so.lines.find(x => x.sku === sku); return l?.boSource ? l.boSource : liveSource(d, so.boSources?.[sku]) }
  return (
    <Section title="Waiting for stock" actions={shown('inventory') && pagesOf('inventory').some(p => p.id === 'back-orders') ? <Btn size="sm" onClick={() => navigate({ module: 'inventory', page: 'back-orders' })} data-testid="so-open-back-orders">Open Back Orders</Btn> : undefined}>
      <div className="banner warn" data-testid="so-back-ordered">{tfParts('{n} {name} does not have all of this order yet. What it has is held for the order; the rest comes to it first when stock arrives. You can deliver what is held now.', { n: <b key="n">{tx('Back-ordered.')}</b>, name: idx.whs.get(so.wh)?.name })}</div>
      <table className="dt"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Held')}</th><th className="num">{tx('Back-ordered')}</th><th>{tx('Sourcing')}</th><th>{tx('Expected')}</th></tr></thead>
        <tbody>{waitingLines.map(a => { const s = src(a.sku); return <tr key={a.sku}><td className="nm-cell"><b>{a.sku}</b> <span className="muted">{idx.items.get(a.sku)?.name}</span></td><ItemCols sku={a.sku} desc={so.lines.find(l => l.sku === a.sku)?.desc} /><td className="num">{a.allocated}</td><td className="num"><b className="neg" data-testid={`so-bo-${a.sku}`}>{a.backOrdered}</b></td>
          <td>{s?.id && s.no ? <button className="link" onClick={() => openDrawer(s.type === 'po' ? { kind: 'po', id: s.id! } : { kind: 'transfer', id: s.id! })}>{s.no}</button> : <span className="muted">{tx('Not sourced yet')}</span>}</td>
          <td>{s?.expected ? fmtDate(s.expected) : <span className="muted">—</span>}</td></tr> })}</tbody></table>
    </Section>
  )
}
