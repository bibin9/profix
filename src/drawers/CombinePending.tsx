/* Combine pending documents of one party (14 Dec). After a customer or supplier is chosen on a new document, everything
   still pending for them can go on one document: several sales orders on one invoice or one delivery note (SalesMulti),
   several purchase orders on one goods receipt (GRNMulti), several orders' received goods on one supplier bill
   (BillMulti), and several quotations into one sales order (QuoteMulti). The panel opens over the form, so nothing typed
   is lost when it is closed; once the combined document is posted the form closes and the new document opens.
   Documents go together only from one party, one branch (and store, where goods move) and one currency; the others are
   shown greyed with the reason. Server mode only. */
import { useEffect, useState } from 'react'
import { FileText, ClipboardList, Layers } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Drawer, Field, Section } from '../components/ui'
import { Btn, Actions } from './common'
import { t as tr, tf } from '../lib/i18n'
import { SelCheck } from '../components/Selection'
import { pageState, toggle as toggleSel } from '../lib/selection'
import { MasterSelect } from '../components/MasterSelect'
import { api, billOrdersOnServer, openPOLinesOnServer, openSOLinesOnServer, quotesToOrderOnServer } from '../lib/server'
import { unbilledReceipts } from '../lib/accounting'
import { fmtAED, fmtDate, fmtQty, round2, today } from '../lib/util'

type Kind = 'invoice' | 'deliver' | 'receive' | 'bill' | 'quotes'

/** A purchase order's lines received and not yet billed, as the bill panel lists them. */
interface BillRow { poId: string; docNo: string; date: string; branchId: string; whName: string; currency: string | null; fxRate: string | null
  lineNo: number; sku: string; name: string; toBill: number; unitPrice: number; netUnit: number }
interface SPOFull { id: string; docNo: string; date: string; branchId: string; whName?: string; currency?: string | null; fxRate?: string | null
  lines: { lineNo: number; sku: string; name: string; toBill: string; unitPrice: string; netUnit?: string }[] }

/** How many documents of this party are pending for the kind of document being made (null while it is worked out). */
function usePendingCount(kind: Kind, partyId: string): number | null {
  const { idx, server, can } = useApp()
  const [n, setN] = useState<{ key: string; n: number } | null>(null)
  const key = `${kind}:${partyId}`
  const local = kind === 'bill' ? idx.data.pos.filter(p => p.supplierId === partyId && unbilledReceipts(idx.data, p.id).length > 0).length
    : kind === 'quotes' ? idx.data.quotations.filter(q => q.customerId === partyId && q.status === 'Sent' && q.validUntil >= today() && (!q.actions || q.actions.includes('convert'))).length
      : null
  const remote = kind === 'invoice' || kind === 'deliver' || kind === 'receive'
  const withGoods = kind === 'invoice' && can('sales', 'post')
  useEffect(() => {
    if (!server || !remote || !partyId) return
    let on = true
    const p = kind === 'receive' ? openPOLinesOnServer({ supplierId: partyId }).then(r => new Set(r.map(x => x.poId)).size)
      : openSOLinesOnServer({ customerId: partyId, for: kind === 'deliver' ? 'deliver' : 'invoice', withUndelivered: withGoods }).then(r => new Set(r.map(x => x.soId)).size)
    p.then(c => { if (on) setN({ key, n: c }) }, () => { if (on) setN({ key, n: 0 }) })
    return () => { on = false }
  }, [server, remote, partyId, kind, key, withGoods])
  if (!server || !partyId) return 0
  return remote ? (n?.key === key ? n.n : null) : local
}

const WORDS: Record<Kind, { many: string; one: string; button: string; perm: () => boolean }> = {
  invoice: { many: '{name} has {n} orders waiting to be invoiced. Invoice some or all of them together on this one tax invoice.', one: '', button: 'Invoice pending orders together', perm: () => true },
  deliver: { many: '{name} has {n} orders with goods still to deliver. Send some or all of them on this one delivery note.', one: '', button: 'Deliver pending orders together', perm: () => true },
  receive: { many: '{name} has {n} open orders waiting for goods. Receive some or all of them on this one goods receipt.', one: '', button: 'Receive pending orders together', perm: () => true },
  bill: { many: '{name} has {n} orders with goods received and not yet billed. Bill some or all of them on this one bill.', one: '', button: 'Bill received orders together', perm: () => true },
  quotes: { many: '{name} has {n} open quotations. Make one sales order from some or all of them.', one: '', button: 'One order from quotations', perm: () => true },
}

const specOf = (kind: Kind, partyId: string): DrawerSpec => kind === 'invoice' || kind === 'deliver' ? { kind: 'so-multi', mode: kind, customerId: partyId, fromForm: true }
  : kind === 'receive' ? { kind: 'grn-multi', supplierId: partyId, fromForm: true }
    : kind === 'bill' ? { kind: 'bill-multi', supplierId: partyId, fromForm: true } : { kind: 'quote-multi', customerId: partyId, fromForm: true }

/** The role may make the combined document. */
function mayCombine(kind: Kind, can: (m: 'sales' | 'finance' | 'procurement', a: 'create' | 'post') => boolean) {
  return kind === 'invoice' ? can('sales', 'create') || can('finance', 'create') : kind === 'deliver' ? can('sales', 'post')
    : kind === 'receive' ? can('procurement', 'post') : kind === 'bill' ? can('finance', 'create') : can('sales', 'create')
}

/**
 * The note on a new document once its party is chosen: shows only when the party has two or more pending documents
 * that the role may combine, and opens the combine panel over the form. compact: just the button (the party's screen).
 */
export function PendingForParty({ kind, partyId, compact }: { kind: Kind; partyId: string; compact?: boolean }) {
  const { idx, openDrawer, can, server } = useApp()
  const n = usePendingCount(kind, partyId)
  if (!server || !partyId || !mayCombine(kind, can) || n === null || n < 2) return null
  const party = (kind === 'receive' || kind === 'bill' ? idx.data.suppliers : idx.data.customers).find(x => x.id === partyId)
  const w = WORDS[kind]
  const btn = <Btn icon={kind === 'quotes' ? <ClipboardList size={15} /> : kind === 'bill' || kind === 'invoice' ? <FileText size={15} /> : <Layers size={15} />}
    variant={compact ? undefined : 'primary'} size={compact ? undefined : 'sm'} onClick={() => openDrawer(specOf(kind, partyId))} data-testid={`pending-${kind}${compact ? '-party' : ''}`}>
    {tr(w.button)} ({n})</Btn>
  if (compact) return btn
  return <div className="info-note" data-testid={`pending-note-${kind}`} style={{ margin: '0 0 12px' }}>
    <p style={{ margin: '0 0 8px' }}>{tf(w.many, { name: party?.name ?? '', n })}</p>
    {btn}
  </div>
}

/** The party's own screen: one button per combined document that is pending for them. */
export function PendingStarts({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const kinds: Kind[] = type === 'customers' ? ['quotes', 'deliver', 'invoice'] : ['receive', 'bill']
  return <>{kinds.map(k => <PendingForParty key={k} kind={k} partyId={id} compact />)}</>
}

/**
 * Several orders of one supplier on one bill: the goods received on them and not yet billed. Tick the orders, change a
 * quantity (bill part) or the price (the supplier's own), and post one bill. The order's discounts come over once for
 * the quantity billed, as on a bill for one order. The orders go together only from one branch and in one currency.
 */
export function BillMulti({ supplierId, poIds, fromForm }: { supplierId?: string; poIds?: string[]; fromForm?: boolean }) {
  const { idx, serverAct, openDrawer, closeAllDrawers, busy } = useApp()
  const [sup, setSup] = useState(supplierId ?? '')
  const pos = idx.data.pos.filter(p => p.supplierId === sup && unbilledReceipts(idx.data, p.id).length > 0)
  const ids = pos.map(p => p.id).join(',')
  const [got, setGot] = useState<{ key: string; rows: BillRow[] } | null>(null)
  const key = `${sup}|${ids}`
  const rows = !sup ? [] : got?.key === key ? got.rows : null
  useEffect(() => {
    if (!sup) return
    let on = true
    Promise.all(ids.split(',').filter(Boolean).map(id => api<SPOFull>('GET', `/purchase-orders/${id}`).catch(() => null))).then(list => {
      if (!on) return
      const out: BillRow[] = []
      for (const o of list) if (o) for (const l of o.lines) if (Number(l.toBill) > 0)
        out.push({ poId: o.id, docNo: o.docNo, date: String(o.date).slice(0, 10), branchId: o.branchId, whName: o.whName ?? '', currency: o.currency ?? null, fxRate: o.fxRate ?? null,
          lineNo: l.lineNo, sku: l.sku, name: l.name, toBill: Number(l.toBill), unitPrice: Number(l.unitPrice), netUnit: Number(l.netUnit ?? l.unitPrice) })
      setGot({ key, rows: out })
    })
    return () => { on = false }
  }, [sup, ids, key])
  // round 6 (15 Dec): opened from a goods receipt over several orders, those orders come ticked
  const [picked, setPicked] = useState<string[]>(() => poIds ?? [])
  const [offLines, setOffLines] = useState<ReadonlySet<string>>(() => new Set())
  const [qty, setQty] = useState<Record<string, string>>({})
  const [price, setPrice] = useState<Record<string, string>>({})
  const [ref, setRef] = useState('')
  const [date, setDate] = useState(today())
  const pickSupplier = (v: string) => { setSup(v); setPicked([]); setQty({}); setPrice({}); setOffLines(new Set()) }
  const orders = [...new Map((rows ?? []).map(r => [r.poId, r])).values()].sort((a, b) => a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo))
  const first = orders.find(o => o.poId === picked[0])
  const clash = (o: BillRow, base: BillRow | undefined) => !base || o.poId === base.poId ? '' : o.branchId !== base.branchId ? tr('another branch')
    : (o.currency ?? '') !== (base.currency ?? '') || (o.currency && o.fxRate !== base.fxRate) ? `${tr('in')} ${o.currency ?? tr('the base currency')}` : ''
  const fits = orders.filter(o => !clash(o, first ?? orders[0]))
  const ordersState = pageState(new Set(picked), fits.map(o => o.poId))
  const pickAll = () => { if (ordersState === 'all') { setPicked([]); setOffLines(new Set()) } else setPicked(p => [...p, ...fits.map(o => o.poId).filter(id => !p.includes(id))]) }
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  const k = (r: BillRow) => `${r.poId}:${r.lineNo}`
  const q = (r: BillRow) => qty[k(r)] !== undefined ? Number(qty[k(r)]) || 0 : r.toBill
  const pr = (r: BillRow) => price[k(r)] !== undefined ? Number(price[k(r)]) || 0 : r.unitPrice
  const chosen = (rows ?? []).filter(r => picked.includes(r.poId))
  const lineOn = (r: BillRow) => !offLines.has(k(r))
  const sending = chosen.filter(r => lineOn(r) && q(r) > 0)
  const linesState = pageState(new Set(chosen.filter(lineOn).map(k)), chosen.map(k))
  // at the order's price the order's discounts come over (net unit); at another price the server spreads them likewise
  const net = round2(sending.reduce((t, r) => t + q(r) * (pr(r) === r.unitPrice ? r.netUnit : pr(r) * (r.unitPrice ? r.netUnit / r.unitPrice : 1)), 0))
  const over = chosen.filter(lineOn).find(r => q(r) > r.toBill + 1e-9 || q(r) < 0)
  const sendingOrders = [...new Set(sending.map(r => r.poId))]
  const ready = sendingOrders.length >= 1 && !over && !!ref.trim()
  const nos = () => sendingOrders.map(id => orders.find(o => o.poId === id)?.docNo).join(', ')
  const save = () => void serverAct(() => billOrdersOnServer({ supplierId: sup, supplierInvoiceNo: ref, date, lines: sending.map(r => ({ poId: r.poId, lineNo: r.lineNo, qty: q(r), price: pr(r) })) }),
    r => tf('Bill {bill} posted for orders {nos}: {total}.', { bill: r.docNo, nos: nos(), total: fmtAED(Number(r.total)) }))
    .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'bill', id: r.id }, !fromForm) } })
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0 || !!ref} title="Bill several orders together" subtitle="One supplier bill for goods received on several orders of one supplier: tick the orders, change any quantity or price, and post."
      footer={<Actions><Btn perm={['finance', 'create']} variant="primary" icon={<FileText size={16} />} disabled={busy || !ready} onClick={save} data-testid="bill-multi-save">Save bill</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Supplier" required><MasterSelect kind="supplier" value={sup} onChange={pickSupplier} testid="bill-multi-supplier"><option value="">Choose…</option>{idx.data.suppliers.filter(s => !s.inactive).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect></Field>
        <Field label="Supplier invoice no." required><input value={ref} onChange={e => setRef(e.target.value)} placeholder="As on the supplier's invoice" data-testid="bill-multi-ref" /></Field>
        <Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="bill-multi-date" /></Field>
      </div>
      {sup && rows === null && <p className="muted" aria-busy="true">{t('Loading open orders…')}</p>}
      {sup && rows && !orders.length && <p className="muted" data-testid="bill-multi-none">{t('No order of this supplier has goods received and not yet billed in your branches.')}</p>}
      {orders.length > 0 && <Section title="Orders with goods received and not yet billed">
        <p className="muted small">{t('Orders go on one bill only when they are for the same branch and in the same currency. The first order ticked decides.')}</p>
        <table className="dt" data-testid="bill-multi-orders"><thead><tr><th className="sel-cell"><SelCheck state={ordersState} onChange={pickAll} disabled={!fits.length} label={t('Select every order that can go on this bill')} testid="bill-multi-pick-all" /></th>
          <th>{t('Purchase order')}</th><th>{t('Date')}</th><th>{t('Store')}</th><th>{t('Received, not billed')}</th></tr></thead>
          <tbody>{orders.map(o => { const off = clash(o, first); return <tr key={o.poId} className={off ? 'muted' : undefined} data-testid={`bill-multi-po-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.poId)} disabled={!!off && !picked.includes(o.poId)} onChange={() => toggle(o.poId)} aria-label={`${t('Bill')} ${o.docNo}`} data-testid={`bill-multi-pick-${o.docNo}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId })}>{o.docNo}</button>{off && <div className="small" data-testid={`bill-multi-off-${o.docNo}`}>{t('Not with')} {first?.docNo}: {off}</div>}</td>
            <td>{fmtDate(o.date)}</td><td>{o.whName}{o.currency ? ` · ${o.currency}` : ''}</td>
            <td className="small">{(rows ?? []).filter(r => r.poId === o.poId).map(r => `${fmtQty(r.toBill)} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>
      </Section>}
      {chosen.length > 0 && <Section title="Quantities and prices to bill">
        <p className="small" data-testid="bill-multi-lines-count">{tf('{n} of {m} lines selected', { n: chosen.filter(lineOn).length, m: chosen.length })}</p>
        <table className="dt" data-testid="bill-multi-lines"><thead><tr><th className="sel-cell"><SelCheck state={linesState} onChange={() => setOffLines(linesState === 'all' ? new Set(chosen.map(k)) : new Set())} label={t('Select every line')} testid="bill-multi-lines-all" /></th>
          <th>{t('Purchase order')}</th><th>{t('Item')}</th><th className="num">{t('Received, not billed')}</th><th className="num">{t('Bill now')}</th><th className="num">{t('Unit price')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} className={lineOn(r) ? undefined : 'muted'} data-testid={`bill-multi-line-${r.docNo}-${r.lineNo}`}>
            <td className="sel-cell"><SelCheck state={lineOn(r)} onChange={() => setOffLines(s => toggleSel(s, k(r)))} label={`${r.docNo} ${t('line')} ${r.lineNo}`} testid={`bill-multi-line-on-${r.docNo}-${r.lineNo}`} /></td>
            <td>{r.docNo} · {r.lineNo}</td><td><b>{r.sku}</b> <span className="muted">{r.name}</span></td><td className="num">{fmtQty(r.toBill)}</td>
            <td className="num"><input type="number" className="amt" min={0} max={r.toBill} disabled={!lineOn(r)} value={qty[k(r)] ?? String(r.toBill)} onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${t('Bill now')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`bill-multi-qty-${r.docNo}-${r.lineNo}`} /></td>
            <td className="num"><input type="number" className="amt" min={0} step="0.01" disabled={!lineOn(r)} value={price[k(r)] ?? String(r.unitPrice)} onChange={e => setPrice(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${t('Unit price')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`bill-multi-price-${r.docNo}-${r.lineNo}`} /></td></tr>)}</tbody></table>
        <div className="totals"><b data-testid="bill-multi-net">{t('Net after order discounts')} {fmtAED(net)}</b><span className="muted small">{t('VAT is added by each line\'s tax code when the bill is saved.')}</span></div>
        {over && <p className="field-error" data-testid="bill-multi-over">{over.sku} on {over.docNo}: {tf('only {n} is received and not yet billed.', { n: fmtQty(over.toBill) })}</p>}
        {!ref.trim() && sending.length > 0 && <p className="muted small" data-testid="bill-multi-need-ref">{t("Enter the supplier's invoice number to save the bill.")}</p>}
        <p className="muted small">{t('Enter less to bill part of what came; the rest stays to bill later on its order. A price other than the order\'s is posted as a price difference.')}</p>
      </Section>}
    </Drawer>
  )
}

/**
 * Several open quotations of one customer into one sales order. Tick the quotations (same branch and currency), choose
 * the store the goods go out from, and make the order; each quotation is marked accepted and points to it.
 */
export function QuoteMulti({ customerId, fromForm }: { customerId?: string; fromForm?: boolean }) {
  const { idx, serverAct, openDrawer, closeAllDrawers, busy } = useApp()
  const [cust, setCust] = useState(customerId ?? '')
  const branchOf = (wh: string) => idx.data.warehouses.find(w => w.id === wh)?.branchId ?? ''
  const quotes = idx.data.quotations.filter(q => q.customerId === cust && q.status === 'Sent' && q.validUntil >= today() && (!q.actions || q.actions.includes('convert')))
    .sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  const [picked, setPicked] = useState<string[]>([])
  const [wh, setWh] = useState('')
  const [ref, setRef] = useState('')
  const pickCustomer = (v: string) => { setCust(v); setPicked([]); setWh('') }
  const first = quotes.find(q => q.id === picked[0])
  const clash = (q: typeof quotes[number], base: typeof quotes[number] | undefined) => !base || q.id === base.id ? '' : branchOf(q.wh) !== branchOf(base.wh) ? tr('another branch')
    : (q.fx?.currency ?? '') !== (base.fx?.currency ?? '') || (q.fx && q.fx.rate !== base.fx?.rate) ? `${tr('in')} ${q.fx?.currency ?? tr('the base currency')}` : ''
  const fits = quotes.filter(q => !clash(q, first ?? quotes[0]))
  const state = pageState(new Set(picked), fits.map(q => q.id))
  const pickAll = () => { if (state === 'all') setPicked([]); else setPicked(p => [...p, ...fits.map(q => q.id).filter(id => !p.includes(id))]) }
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  const branch = first ? branchOf(first.wh) : ''
  const stores = idx.data.warehouses.filter(w => w.branchId === branch)
  const store = wh && stores.some(w => w.id === wh) ? wh : first?.wh ?? ''
  // a sales line's price is its net unit price (after the line discount)
  const valueOf = (q: typeof quotes[number]) => round2(q.lines.reduce((t, l) => t + l.qty * l.price, 0))
  const ready = picked.length >= 2 && !!store
  const save = () => void serverAct(() => quotesToOrderOnServer({ ids: picked, wh: store, customerRef: ref }),
    r => {
      const made = tf('Sales order {so} made from quotations {nos}.', { so: r.docNo, nos: picked.map(id => quotes.find(q => q.id === id)?.no).join(', ') })
      // confirmed like an order from one quotation; only credit hold or an approval step stops it, and says so
      return r.waiting ? `${made} ${tr('Saved as draft.')} ${r.waiting}` : r.held ? `${made} ${tr('Saved on credit hold:')} ${r.held} ${tr('Finance or the Owner can release it from the order.')}` : `${made} ${tr('Confirmed.')}`
    })
    .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'so', id: r.id }, !fromForm) } })
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0} title="One sales order from several quotations" subtitle="Tick the customer's open quotations; their lines go on one sales order and each quotation is marked accepted."
      footer={<Actions><Btn perm={['sales', 'create']} variant="primary" icon={<ClipboardList size={16} />} disabled={busy || !ready} onClick={save} data-testid="quote-multi-save">Make sales order</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" value={cust} onChange={pickCustomer} testid="quote-multi-customer"><option value="">Choose…</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
        <Field label="Ship from" required><MasterSelect kind="warehouse" value={store} onChange={setWh} testid="quote-multi-wh"><option value="">{first ? 'Choose…' : 'Tick a quotation first'}</option>{stores.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Customer reference"><input value={ref} onChange={e => setRef(e.target.value)} placeholder="Optional, e.g. their PO number" data-testid="quote-multi-ref" /></Field>
      </div>
      {cust && !quotes.length && <p className="muted" data-testid="quote-multi-none">{t('This customer has no open quotation that can still be accepted.')}</p>}
      {quotes.length > 0 && <Section title="Open quotations of this customer">
        <p className="muted small">{t('Quotations go on one order only when they are for the same branch and in the same currency. The first one ticked decides. Tick at least two.')}</p>
        <table className="dt" data-testid="quote-multi-list"><thead><tr><th className="sel-cell"><SelCheck state={state} onChange={pickAll} disabled={!fits.length} label={t('Select every quotation that can go on this order')} testid="quote-multi-pick-all" /></th>
          <th>{t('Quotation')}</th><th>{t('Date')}</th><th>{t('Valid until')}</th><th>{t('Items')}</th><th className="num">{t('Net')}</th></tr></thead>
          <tbody>{quotes.map(q => { const off = clash(q, first); return <tr key={q.id} className={off ? 'muted' : undefined} data-testid={`quote-multi-q-${q.no}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(q.id)} disabled={!!off && !picked.includes(q.id)} onChange={() => toggle(q.id)} aria-label={`${t('Order')} ${q.no}`} data-testid={`quote-multi-pick-${q.no}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'quote', id: q.id })}>{q.no}</button>{off && <div className="small" data-testid={`quote-multi-off-${q.no}`}>{t('Not with')} {first?.no}: {off}</div>}</td>
            <td>{fmtDate(q.date)}</td><td>{fmtDate(q.validUntil)}</td><td className="small">{q.lines.map(l => `${fmtQty(l.qty)} × ${l.sku}`).join(', ')}</td><td className="num">{fmtAED(valueOf(q))}</td></tr> })}</tbody></table>
        {picked.length > 0 && <div className="totals"><b data-testid="quote-multi-value">{t('Order net')} {fmtAED(round2(picked.reduce((s, id) => s + valueOf(quotes.find(q => q.id === id)!), 0)))}</b></div>}
        {picked.length === 1 && <p className="muted small" data-testid="quote-multi-need-two">{t('Tick at least two quotations. One quotation is accepted from its own screen.')}</p>}
      </Section>}
    </Drawer>
  )
}
