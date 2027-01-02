/* Combine pending documents of one party (14 Dec). After a customer or supplier is chosen on a new document, everything
   still pending for them can go on one document: several sales orders on one invoice or one delivery note (SalesMulti),
   several purchase orders on one goods receipt (GRNMulti), several orders' received goods on one supplier bill
   (BillMulti), and several quotations into one sales order (QuoteMulti). The panel opens over the form, so nothing typed
   is lost when it is closed; once the combined document is posted the form closes and the new document opens.
   Documents go together only from one party, one branch (and store, where goods move) and one currency; the others are
   shown greyed with the reason. Server mode only. */
import { Packs } from '../components/Packs'
import { tAttr } from '../lib/i18n'
import { AdjustTotals, RoundOff, adjustSum, typed, useAdjust, type AdjustForm } from '../components/Adjust'
import { creditRoundLeft, debitRoundLeft } from '../lib/docTotals'
import { VAT_RATE } from '../lib/engine'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { useFindPages } from '../components/PagedRows'
import { draftTitle, keptDate } from '../lib/draftTitle'
import { useEffect, useState } from 'react'
import { FileText, ClipboardList, Layers, Undo2 } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Drawer, Field, Section } from '../components/ui'
import { Btn, Actions } from './common'
import { t as tr, tf } from '../lib/i18n'
import { SelCheck } from '../components/Selection'
import { pageState, toggle as toggleSel } from '../lib/selection'
import { MasterSelect } from '../components/MasterSelect'
import { advancesTaken, useBillAdvances } from './Advance'
import { api, billOrdersOnServer, openPOLinesOnServer, openSOLinesOnServer, quotesToOrderOnServer, creditManyOnServer, purchaseReturnManyOnServer, poFullOnServer, isReturnRequest, asDraft, type DraftEdit } from '../lib/server'
import { WarrantyTick } from './ReturnRequest'
import { returnable } from '../lib/buying'
import { returnableOnInvoice } from '../lib/selling'
import { invoicesFirst } from '../lib/docOrder'
import { unbilledReceipts } from '../lib/accounting'
import { fmtAED, fmtDate, fmtQty, round2, today, round4 } from '../lib/util'
import { frozen } from '../lib/freeze'
import { FrozenBanner, PartyRating } from './PartyRating'

type Kind = 'invoice' | 'deliver' | 'receive' | 'bill' | 'quotes' | 'creturn' | 'preturn'

/** A purchase order's lines received and not yet billed, as the bill panel lists them. */
interface BillRow { poId: string; docNo: string; date: string; branchId: string; whName: string; currency: string | null; fxRate: string | null
  lineNo: number; sku: string; name: string; description?: string; taxCode?: string; toBill: number; unitPrice: number; netUnit: number; /** the line's share of the order's discount, where that has its own ledger (26 Dec) */ docShare: number; qty: number; /** left to bill of the order line */ ofOrder: number; openLines: number; roundOffLeft: number }
interface SPOFull { roundOffLeft?: string; id: string; docNo: string; date: string; branchId: string; whName?: string; currency?: string | null; fxRate?: string | null
  lines: { lineNo: number; sku: string; name: string; description?: string; taxCode?: string; toBill: string; unitPrice: string; netUnit?: string; qty: string; billed?: string; docDiscount?: string; discountApart?: boolean }[] }

/** How many documents of this party are pending for the kind of document being made (null while it is worked out). */
function usePendingCount(kind: Kind, partyId: string): number | null {
  const { idx, server, can, refreshTick } = useApp()
  const [n, setN] = useState<{ key: string; n: number } | null>(null)
  const key = `${kind}:${partyId}`
  const local = kind === 'bill' ? idx.data.pos.filter(p => p.supplierId === partyId && unbilledReceipts(idx.data, p.id).length > 0).length
    : kind === 'quotes' ? idx.data.quotations.filter(q => q.customerId === partyId && (q.status === 'Sent' || q.status === 'Ready to send') && q.validUntil >= today() && (!q.actions || q.actions.includes('convert'))).length
      // Phase 3: invoices or orders with goods that can still come back
      : kind === 'creturn' ? idx.data.invoices.filter(i => i.customerId === partyId && returnableOnInvoice(idx.data, i.id).some(r => r.left > 0)).length
        : kind === 'preturn' ? idx.data.pos.filter(o => o.supplierId === partyId && returnable(idx.data, o.id).some(r => r.left > 0)).length
          : null
  const remote = kind === 'invoice' || kind === 'deliver' || kind === 'receive'
  const withGoods = kind === 'invoice' && can('sales', 'post')
  const invoiceFirst = kind === 'invoice' && idx.data.salesOrders.some(s => s.customerId === partyId && invoicesFirst(s))
  useEffect(() => {
    if (!server || !remote || !partyId) return
    let on = true
    const p = kind === 'receive' ? openPOLinesOnServer({ supplierId: partyId }).then(r => new Set(r.map(x => x.poId)).size)
      : openSOLinesOnServer({ customerId: partyId, for: kind === 'deliver' ? 'deliver' : 'invoice', withUndelivered: withGoods }).then(async r => {
        const count = (x: { soId: string }[]) => new Set(x.map(y => y.soId)).size
        // Workflow Studio 2A: orders invoiced before their goods go out are listed without the goods, so they are counted that way too
        return withGoods && invoiceFirst ? Math.max(count(r), count(await openSOLinesOnServer({ customerId: partyId, for: 'invoice' }))) : count(r)
      })
    p.then(c => { if (on) setN({ key, n: c }) }, () => { if (on) setN({ key, n: 0 }) })
    return () => { on = false }
  }, [server, remote, partyId, kind, key, withGoods, invoiceFirst, refreshTick])
  if (!server || !partyId) return 0
  return remote ? (n?.key === key ? n.n : null) : local
}

const WORDS: Record<Kind, { many: string; one: string; button: string; perm: () => boolean }> = {
  invoice: { many: '{name} has {n} orders waiting to be invoiced. Invoice some or all of them together on this one tax invoice.', one: '', button: 'Invoice pending orders together', perm: () => true },
  deliver: { many: '{name} has {n} orders with goods still to deliver. Send some or all of them on this one delivery note.', one: '', button: 'Deliver pending orders together', perm: () => true },
  receive: { many: '{name} has {n} open orders waiting for goods. Receive some or all of them on this one goods receipt.', one: '', button: 'Receive pending orders together', perm: () => true },
  bill: { many: '{name} has {n} orders with goods received and not yet billed. Bill some or all of them on this one bill.', one: '', button: 'Bill received orders together', perm: () => true },
  quotes: { many: '{name} has {n} open quotations. Make one sales order from some or all of them.', one: '', button: 'One order from quotations', perm: () => true },
  creturn: { many: '{name} has {n} invoices with goods that can come back. Take goods back from several of them in one step: a credit note is issued for each invoice.', one: '', button: 'Return from several invoices', perm: () => true },
  preturn: { many: '{name} has {n} orders with goods that can go back. Send goods back from several of them in one step: a debit note is raised for each order.', one: '', button: 'Return on several orders', perm: () => true },
}

const specOf = (kind: Kind, partyId: string): DrawerSpec => kind === 'invoice' || kind === 'deliver' ? { kind: 'so-multi', mode: kind, customerId: partyId, fromForm: true }
  : kind === 'receive' ? { kind: 'grn-multi', supplierId: partyId, fromForm: true }
    : kind === 'bill' ? { kind: 'bill-multi', supplierId: partyId, fromForm: true }
      : kind === 'creturn' || kind === 'preturn' ? { kind: 'return-multi', side: kind === 'creturn' ? 'customer' : 'supplier', partyId, fromForm: true }
        : { kind: 'quote-multi', customerId: partyId, fromForm: true }

/** The role may make the combined document. */
function mayCombine(kind: Kind, can: (m: 'sales' | 'finance' | 'procurement', a: 'create' | 'post') => boolean) {
  return kind === 'invoice' ? can('sales', 'create') || can('finance', 'create') : kind === 'deliver' ? can('sales', 'post')
    : kind === 'receive' || kind === 'preturn' ? can('procurement', 'post') : kind === 'bill' || kind === 'creturn' ? can('finance', 'create') : can('sales', 'create')
}

/**
 * The note on a new document once its party is chosen: shows only when the party has two or more pending documents
 * that the role may combine, and opens the combine panel over the form. compact: just the button (the party's screen).
 */
export function PendingForParty({ kind, partyId, compact }: { kind: Kind; partyId: string; compact?: boolean }) {
  const { idx, openDrawer, can, server } = useApp()
  const n = usePendingCount(kind, partyId)
  if (!server || !partyId || !mayCombine(kind, can) || n === null || n < 2) return null
  const party = (kind === 'receive' || kind === 'bill' || kind === 'preturn' ? idx.data.suppliers : idx.data.customers).find(x => x.id === partyId)
  const w = WORDS[kind]
  const btn = <Btn icon={kind === 'creturn' || kind === 'preturn' ? <Undo2 size={15} /> : kind === 'quotes' ? <ClipboardList size={15} /> : kind === 'bill' || kind === 'invoice' ? <FileText size={15} /> : <Layers size={15} />}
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
  const kinds: Kind[] = type === 'customers' ? ['quotes', 'deliver', 'invoice', 'creturn'] : ['receive', 'bill', 'preturn']
  return <>{kinds.map(k => <PendingForParty key={k} kind={k} partyId={id} compact />)}</>
}

/**
 * Several orders of one supplier on one bill: the goods received on them and not yet billed. Tick the orders, change a
 * quantity (bill part) or the price (the supplier's own), and post one bill. The order's discounts come over once for
 * the quantity billed, as on a bill for one order. The orders go together only from one branch and in one currency.
 */
export function BillMulti({ supplierId, poIds, fromForm, draft }: { supplierId?: string; poIds?: string[]; fromForm?: boolean; draft?: DraftEdit }) {
  const df = (draft?.form ?? {}) as { sup?: string; picked?: string[]; offLines?: string[]; qty?: Record<string, string>; price?: Record<string, string>; ref?: string; date?: string; adj?: AdjustForm; adv?: Record<string, string> }
  const { idx, serverAct, openDrawer, closeAllDrawers, busy, refreshTick, amending } = useApp()
  const [sup, setSup] = useState(df.sup ?? supplierId ?? '')
  const rateFor = useItemRate('buy', sup)
  const pos = idx.data.pos.filter(p => p.supplierId === sup && unbilledReceipts(idx.data, p.id).length > 0)
  const ids = pos.map(p => p.id).join(',')
  const [got, setGot] = useState<{ key: string; rows: BillRow[] } | null>(null)
  const key = `${sup}|${ids}`
  const rows = !sup ? [] : got?.key === key ? got.rows : null
  useEffect(() => {
    if (!sup) return
    let on = true
    Promise.all(ids.split(',').filter(Boolean).map(id => poFullOnServer<SPOFull>(id, amending).catch(() => null))).then(list => {
      if (!on) return
      const out: BillRow[] = []
      for (const o of list) if (o) for (const l of o.lines) if (Number(l.toBill) > 0)
        out.push({ poId: o.id, docNo: o.docNo, date: String(o.date).slice(0, 10), branchId: o.branchId, whName: o.whName ?? '', currency: o.currency ?? null, fxRate: o.fxRate ?? null,
          lineNo: l.lineNo, sku: l.sku, name: l.name, description: l.description, taxCode: l.taxCode, toBill: Number(l.toBill), unitPrice: Number(l.unitPrice), netUnit: Number(l.netUnit ?? l.unitPrice), docShare: l.discountApart ? Number(l.docDiscount ?? 0) : 0, qty: Number(l.qty),
          ofOrder: Number(l.qty) - Number(l.billed ?? 0), openLines: o.lines.filter(x => Number(x.qty) > Number(x.billed ?? 0)).length, roundOffLeft: Number(o.roundOffLeft ?? 0) })
      setGot({ key, rows: out })
    })
    return () => { on = false }
  }, [sup, ids, key, refreshTick, amending])
  // round 6 (15 Dec): opened from a goods receipt over several orders, those orders come ticked
  const [picked, setPicked] = useState<string[]>(() => df.picked ?? poIds ?? [])
  const [offLines, setOffLines] = useState<ReadonlySet<string>>(() => new Set(df.offLines ?? []))
  const [qty, setQty] = useState<Record<string, string>>(df.qty ?? {})
  const [price, setPrice] = useState<Record<string, string>>(df.price ?? {})
  const [ref, setRef] = useState(df.ref ?? '')
  const [date, setDate] = useState(df.date ?? today())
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
  const lineNet = (r: BillRow) => round2(q(r) * (pr(r) === r.unitPrice ? r.netUnit : pr(r) * (r.unitPrice ? r.netUnit / r.unitPrice : 1)))
  // client 26 Dec: the orders' discounts for the quantity billed and the round-off left on each order this bill completes; both can be typed over
  const share = (r: BillRow) => r.qty ? round2(pr(r) === r.unitPrice ? r.docShare * q(r) / r.qty : round2(q(r) * pr(r)) * r.docShare / (r.qty * r.unitPrice || 1)) : 0
  const over = chosen.filter(lineOn).find(r => q(r) > r.toBill + 1e-9 || q(r) < 0)
  const sendingOrders = [...new Set(sending.map(r => r.poId))]
  const completed = sendingOrders.filter(id => { const ls = sending.filter(r => r.poId === id); return ls.length === ls[0]!.openLines && ls.every(r => Math.abs(q(r) - r.ofOrder) < 1e-9) })
  const adj = useAdjust(df.adj, { docDisc: round2(sending.reduce((t, r) => t + share(r), 0)), roundOff: round2(completed.reduce((t, id) => t + sending.find(r => r.poId === id)!.roundOffLeft, 0)) })
  const sum = adjustSum(sending.map(r => ({ net: lineNet(r), share: share(r), rate: rateFor(r.sku, r.taxCode) })), adj), net = sum.net
  // client, 26 Dec: the advances paid on these orders are set off by themselves; one on account is tagged here
  const adv = useBillAdvances({ supplierId: sup, poIds: [...new Set(sending.map(r => r.poId))], saved: df.adv, total: sum.total })
  const ready = sendingOrders.length >= 1 && !over && !!ref.trim() && !adv.problem
  const nos = () => sendingOrders.map(id => orders.find(o => o.poId === id)?.docNo).join(', ')
  // PROfixs save concept (BR-104 stage 3): Save keeps the bill as a draft; Submit posts it
  const save = () => void serverAct(() => asDraft({ docType: 'bill', form: { multi: true, sup, picked, offLines: [...offLines], qty, price, ref, date, adj: adj.form, adv: adv.typed },
    summary: { party: idx.data.suppliers.find(x => x.id === sup)?.name ?? '', amount: net, date, text: [ref.trim(), nos()].filter(Boolean).join(' · ') }, edit: draft, closeForm: fromForm }, () => billOrdersOnServer({ supplierId: sup, supplierInvoiceNo: ref, date, ...adj.sent, advances: adv.body, lines: sending.map(r => ({ poId: r.poId, lineNo: r.lineNo, qty: q(r), price: pr(r) })) })),
    r => tf('Bill {bill} posted for orders {nos}: {total}.', { bill: r.docNo, nos: nos(), total: fmtAED(Number(r.total)) }) + advancesTaken(r.advances))
    .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'bill', id: r.id }, !fromForm) } })
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0 || !!ref} title={draftTitle(draft, 'purchase bill', 'Bill several orders together')} subtitle="One supplier bill for goods received on several orders of one supplier: tick the orders, change any quantity or price, and save."
      footer={<Actions><Btn perm={['finance', 'create']} variant="primary" icon={<FileText size={16} />} disabled={busy || !ready} onClick={save} data-testid="bill-multi-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Supplier" required><MasterSelect kind="supplier" value={sup} onChange={pickSupplier} testid="bill-multi-supplier"><option value="">{tr('Choose…')}</option>{idx.data.suppliers.filter(s => !s.inactive).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{sup && <PartyRating type="suppliers" id={sup} />}</Field>
        <Field label="Supplier invoice no." required><input value={ref} onChange={e => setRef(e.target.value)} placeholder={tAttr("As on the supplier's invoice")} data-testid="bill-multi-ref" /></Field>
        <Field label="Date"><input type="date" value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} data-testid="bill-multi-date" /></Field>
      </div>
      {sup && rows === null && <p className="muted" aria-busy="true">{t('Loading open orders…')}</p>}
      {sup && rows && !orders.length && <p className="muted" data-testid="bill-multi-none">{t('No order of this supplier has goods received and not yet billed in your branches.')}</p>}
      {orders.length > 0 && <Section title="Orders with goods received and not yet billed">
        <p className="muted small">{t('Orders go on one bill only when they are for the same branch and in the same currency. The first order ticked decides.')}</p>
        <table className="dt dt-stack" data-testid="bill-multi-orders"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={ordersState} onChange={pickAll} disabled={!fits.length} label={t('Select every order that can go on this bill')} testid="bill-multi-pick-all" /></th>
          <th>{t('Purchase order')}</th><th>{t('Date')}</th><th>{t('Store')}</th><th>{t('Received, not billed')}</th></tr></thead>
          <tbody>{orders.map(o => { const off = clash(o, first); return <tr key={o.poId} className={off ? 'muted' : undefined} data-testid={`bill-multi-po-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.poId)} disabled={!!off && !picked.includes(o.poId)} onChange={() => toggle(o.poId)} aria-label={`${t('Bill')} ${o.docNo}`} data-testid={`bill-multi-pick-${o.docNo}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId })}>{o.docNo}</button>{off && <div className="small" data-testid={`bill-multi-off-${o.docNo}`}>{t('Not with')} {first?.docNo}: {off}</div>}</td>
            <td>{fmtDate(o.date)}</td><td>{o.whName}{o.currency ? ` · ${o.currency}` : ''}</td>
            <td className="small">{(rows ?? []).filter(r => r.poId === o.poId).map(r => `${fmtQty(r.toBill)} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>
      </Section>}
      {chosen.length > 0 && <Section title="Quantities and prices to bill">
        <p className="small" data-testid="bill-multi-lines-count">{tf('{n} of {m} lines selected', { n: chosen.filter(lineOn).length, m: chosen.length })}</p>
        <table className="dt dt-stack" data-testid="bill-multi-lines"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={linesState} onChange={() => setOffLines(linesState === 'all' ? new Set(chosen.map(k)) : new Set())} label={t('Select every line')} testid="bill-multi-lines-all" /></th>
          <th>{t('Purchase order')}</th><th>{t('Item')}</th><ItemHeads /><th className="num">{t('Received, not billed')}</th><th className="num">{t('Bill now')}</th><th className="num">{t('Unit price')}</th><th className="num">{t('With tax')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} className={lineOn(r) ? undefined : 'muted'} data-testid={`bill-multi-line-${r.docNo}-${r.lineNo}`}>
            <td className="sel-cell"><SelCheck state={lineOn(r)} onChange={() => setOffLines(s => toggleSel(s, k(r)))} label={`${r.docNo} ${t('line')} ${r.lineNo}`} testid={`bill-multi-line-on-${r.docNo}-${r.lineNo}`} /></td>
            <td>{r.docNo} · {r.lineNo}</td><td className="nm-cell"><b>{r.sku}</b> <span className="muted">{r.name}</span></td><ItemCols sku={r.sku} desc={r.description} /><td className="num"><span>{fmtQty(r.toBill)}<Packs sku={r.sku} qty={r.toBill} /></span></td>
            <td className="num"><input type="number" className="amt" min={0} max={r.toBill} disabled={!lineOn(r)} value={qty[k(r)] ?? String(r.toBill)} onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${t('Bill now')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`bill-multi-qty-${r.docNo}-${r.lineNo}`} /></td>
            <td className="num"><input type="number" className="amt" min={0} step="0.01" disabled={!lineOn(r)} value={price[k(r)] ?? String(round4(r.unitPrice))} onChange={e => setPrice(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${t('Unit price')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`bill-multi-price-${r.docNo}-${r.lineNo}`} /></td><td className="num lc-incl" data-label={t('With tax')}><WithTax bare sku={r.sku} excl={Number(price[k(r)] ?? r.unitPrice)} rate={rateFor(r.sku, r.taxCode)} disabled={!lineOn(r)} onExcl={v => setPrice(x => ({ ...x, [k(r)]: String(v) }))} testid={`bill-multi-price-tax-${r.docNo}-${r.lineNo}`} /></td></tr>)}</tbody></table>
        <AdjustTotals sum={sum} a={adj} id="bill-multi" testid="bill-multi-totals" fx={first?.currency ? { currency: first.currency, rate: Number(first.fxRate) } : undefined} />
        {over && <p className="field-error" data-testid="bill-multi-over">{over.sku} on {over.docNo}: {tf('only {n} is received and not yet billed.', { n: fmtQty(over.toBill) })}</p>}
        {!ref.trim() && sending.length > 0 && <p className="muted small" data-testid="bill-multi-need-ref">{t("Enter the supplier's invoice number to save the bill.")}</p>}
        <p className="muted small">{t('Enter less to bill part of what came; the rest stays to bill later on its order. A price other than the order\'s is posted as a price difference.')}</p>
      </Section>}
      {sending.length > 0 && adv.panel}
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
  const quotes = idx.data.quotations.filter(q => q.customerId === cust && (q.status === 'Sent' || q.status === 'Ready to send') && q.validUntil >= today() && (!q.actions || q.actions.includes('convert')))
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
  // client 26 Dec: the quotations' discounts and round-offs added up; either can be typed over for the order
  const chosen = picked.map(id => quotes.find(q => q.id === id)).filter((q): q is typeof quotes[number] => !!q)
  const adj = useAdjust(undefined, { docDisc: round2(chosen.reduce((t, q) => t + (q.discount ?? 0), 0)), roundOff: round2(chosen.reduce((t, q) => t + (q.roundOff ?? 0), 0)) })
  const sum = adjustSum(chosen.flatMap(q => q.lines.map(l => { const s = (l as { docShare?: number }).docShare ?? 0, net = round2(l.lineNet ?? l.qty * l.price); return { net: round2(net + s), share: s, rate: l.lineVat != null && net ? Math.round(l.lineVat / net * 1000) / 1000 : VAT_RATE } })), adj)
  const ready = picked.length >= 2 && !!store
  const save = () => void serverAct(() => quotesToOrderOnServer({ ids: picked, wh: store, customerRef: ref, ...adj.sent }),
    r => {
      const made = tf('Sales order {so} made from quotations {nos}.', { so: r.docNo, nos: picked.map(id => quotes.find(q => q.id === id)?.no).join(', ') })
      // confirmed like an order from one quotation; only credit hold or an approval step stops it, and says so
      return r.waiting ? `${made} ${tr('Saved as draft.')} ${r.waiting}` : r.held ? `${made} ${tr('Saved on credit hold:')} ${r.held} ${tr('Finance or the Owner can release it from the order.')}` : `${made} ${tr('Confirmed.')}`
    })
    .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'so', id: r.id }, !fromForm) } })
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0} title="One sales order from several quotations" subtitle="Tick the customer's open quotations; their lines go on one sales order and each quotation is marked accepted."
      footer={<Actions><Btn perm={['sales', 'create']} variant="primary" icon={<ClipboardList size={16} />} disabled={busy || !ready || (!!cust && frozen(idx.data, cust))} onClick={save} data-testid="quote-multi-save">Make sales order</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" value={cust} onChange={pickCustomer} testid="quote-multi-customer"><option value="">{tr('Choose…')}</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{cust && <PartyRating type="customers" id={cust} />}</Field>
        <Field label="Ship from" required><MasterSelect kind="warehouse" value={store} onChange={setWh} testid="quote-multi-wh"><option value="">{first ? 'Choose…' : 'Tick a quotation first'}</option>{stores.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Customer reference"><input value={ref} onChange={e => setRef(e.target.value)} placeholder={tAttr('Optional, e.g. their PO number')} data-testid="quote-multi-ref" /></Field>
      </div>
      <FrozenBanner id={cust} />
      {cust && !quotes.length && <p className="muted" data-testid="quote-multi-none">{t('This customer has no open quotation that can still be accepted.')}</p>}
      {quotes.length > 0 && <Section title="Open quotations of this customer">
        <p className="muted small">{t('Quotations go on one order only when they are for the same branch and in the same currency. The first one ticked decides. Tick at least two.')}</p>
        <table className="dt dt-stack" data-testid="quote-multi-list"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={state} onChange={pickAll} disabled={!fits.length} label={t('Select every quotation that can go on this order')} testid="quote-multi-pick-all" /></th>
          <th>{t('Quotation')}</th><th>{t('Date')}</th><th>{t('Valid until')}</th><th>{t('Items')}</th><th className="num">{t('Net')}</th></tr></thead>
          <tbody>{quotes.map(q => { const off = clash(q, first); return <tr key={q.id} className={off ? 'muted' : undefined} data-testid={`quote-multi-q-${q.no}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(q.id)} disabled={!!off && !picked.includes(q.id)} onChange={() => toggle(q.id)} aria-label={`${t('Order')} ${q.no}`} data-testid={`quote-multi-pick-${q.no}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'quote', id: q.id })}>{q.no}</button>{off && <div className="small" data-testid={`quote-multi-off-${q.no}`}>{t('Not with')} {first?.no}: {off}</div>}</td>
            <td>{fmtDate(q.date)}</td><td>{fmtDate(q.validUntil)}</td><td className="small">{q.lines.map(l => `${fmtQty(l.qty)} × ${l.sku}`).join(', ')}</td><td className="num">{fmtAED(valueOf(q))}</td></tr> })}</tbody></table>
        {picked.length > 0 && <AdjustTotals sum={sum} a={adj} id="quote-multi" testid="quote-multi-value" grand="Order total" fx={first?.fx} />}
        {picked.length === 1 && <p className="muted small" data-testid="quote-multi-need-two">{t('Tick at least two quotations. One quotation is accepted from its own screen.')}</p>}
      </Section>}
    </Drawer>
  )
}

/** One row of the return panel: a line of an invoice (customer) or a purchase order (supplier) that can still come back. */
interface RetRow { docId: string; docNo: string; date: string; branchId: string; currency: string | null; fxRate: string | null; place: string
  lineNo: number; sku: string; name: string; description?: string; stock: boolean; max: number; unit: number; rate: number; /** units that can still come back or be credited, all of them */ all: number; tax?: string }
interface SInvFull { id: string; docNo: string; date: string; branchId: string; whName?: string; currency?: string | null; fxRate?: string | null
  lines: { lineNo: number; sku: string; name: string; description?: string; stock: boolean; qty: string; net: string; vat?: string; toCredit: string; delivered: string; returned: string }[] }
interface SPORet { id: string; docNo: string; date: string; branchId: string; whName?: string; currency?: string | null; fxRate?: string | null
  lines: { lineNo: number; sku: string; name: string; description?: string; received: string; returned: string; unitPrice: string; netUnit?: string; taxCode?: string }[] }

/** Credit notes or returns posted together with this one (Phase 3): shown on each, so the set opens from any of them. */
export function ReturnedTogether({ side, id }: { side: 'customer' | 'supplier'; id: string }) {
  const { idx, openDrawer } = useApp()
  const list = side === 'customer' ? (idx.data.salesReturns ?? []).map(r => ({ id: r.id, no: r.creditNoteNo, group: r.group, docId: r.invoiceId }))
    : idx.data.purchaseReturns.map(r => ({ id: r.id, no: r.no, group: r.group, docId: r.poId }))
  const me = list.find(r => r.id === id)
  const others = me?.group ? list.filter(r => r.group === me.group && r.id !== id).sort((a, b) => a.no.localeCompare(b.no)) : []
  if (!others.length) return null
  return <p className="small" data-testid="returned-together">{tr(side === 'customer' ? 'Returned together with credit notes' : 'Returned together with')}{' '}
    {others.map((o, i) => <span key={o.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: side === 'customer' ? 'srn' : 'prn', id: o.id })}>{o.no}</button></span>)}</p>
}

/** Reads many documents 20 at a time, so a customer with hundreds of invoices gets every one of them without flooding the server. */
async function inTurn<T>(ids: string[], get: (id: string) => Promise<T>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += 20) out.push(...await Promise.all(ids.slice(i, i + 20).map(get)))
  return out
}

/**
 * One return over several invoices of a customer or several purchase orders of a supplier (Phase 3, 16 Dec). Tick the
 * documents (one branch and one currency), enter what comes back on each line, give the reason, and post: one credit
 * note per invoice (or one return with its debit note per order) is posted in one step, linked to each other.
 * Customer side: stock lines come back into the store they were delivered from; a service or non-stock line is credited
 * only. Supplier side: goods go back from the order's store; what was billed raises a debit note set off on its bills.
 */
export function ReturnMulti({ side, partyId, fromForm, draft }: { side: 'customer' | 'supplier'; partyId?: string; fromForm?: boolean; draft?: DraftEdit }) {
  const df = (draft?.form ?? {}) as { party?: string; picked?: string[]; qty?: Record<string, string>; warranty?: boolean; reason?: string; date?: string; ro?: Record<string, string> }
  const { idx, serverAct, openDrawer, closeAllDrawers, busy, refreshTick } = useApp()
  const cust = side === 'customer'
  const [party, setParty] = useState(df.party ?? partyId ?? '')
  const docs = !party ? [] : cust
    ? idx.data.invoices.filter(i => i.customerId === party && returnableOnInvoice(idx.data, i.id).some(r => r.left > 0)).map(i => i.id)
    : idx.data.pos.filter(o => o.supplierId === party && returnable(idx.data, o.id).some(r => r.left > 0)).map(o => o.id)
  const ids = docs.join(',')
  const key = `${side}|${party}|${ids}`
  const [got, setGot] = useState<{ key: string; rows: RetRow[] } | null>(null)
  const rows = !party ? [] : got?.key === key ? got.rows : null
  useEffect(() => {
    if (!party) return
    let on = true
    const list = ids.split(',').filter(Boolean)
    const load = cust
      ? inTurn(list, id => api<SInvFull>('GET', `/sales-invoices/${id}`).catch(() => null)).then(xs => xs.flatMap(v => !v ? [] : v.lines.map(l => {
        const back = Math.max(0, Number(l.delivered) - Number(l.returned))
        const max = l.stock ? Math.min(Number(l.toCredit), back) : Number(l.toCredit)
        return { docId: v.id, docNo: v.docNo, date: String(v.date).slice(0, 10), branchId: v.branchId, currency: v.currency ?? null, fxRate: v.fxRate ?? null, place: v.whName ?? '',
          lineNo: l.lineNo, sku: l.sku, name: l.name, description: l.description, stock: l.stock, max, all: Number(l.toCredit), unit: Number(l.qty) ? Number(l.net) / Number(l.qty) : 0, rate: Number(l.net) ? Math.round(Number(l.vat ?? 0) / Number(l.net) * 1000) / 1000 : 0 }
      })))
      : inTurn(list, id => api<SPORet>('GET', `/purchase-orders/${id}`).catch(() => null)).then(xs => xs.flatMap(o => !o ? [] : o.lines.map(l => ({
        docId: o.id, docNo: o.docNo, date: String(o.date).slice(0, 10), branchId: o.branchId, currency: o.currency ?? null, fxRate: o.fxRate ?? null, place: o.whName ?? '',
        lineNo: l.lineNo, sku: l.sku, name: l.name, description: l.description, stock: true, max: Math.max(0, Number(l.received) - Number(l.returned)), all: Math.max(0, Number(l.received) - Number(l.returned)), unit: Number(l.netUnit ?? l.unitPrice), rate: NaN, tax: l.taxCode }))))
    load.then(r => { if (on) setGot({ key, rows: r.filter(x => x.max > 0) }) })
    return () => { on = false }
  }, [party, ids, key, cust, refreshTick])
  const [picked, setPicked] = useState<string[]>(df.picked ?? [])
  const [qty, setQty] = useState<Record<string, string>>(df.qty ?? {})
  const [warranty, setWarranty] = useState(df.warranty ?? false)
  const [reason, setReason] = useState(df.reason ?? '')
  const [date, setDate] = useState(df.date ?? today())
  const pickParty = (v: string) => { setParty(v); setPicked([]); setQty({}) }
  const sources = [...new Map((rows ?? []).map(r => [r.docId, r])).values()].sort((a, b) => a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo))
  const first = sources.find(o => o.docId === picked[0])
  const clash = (o: RetRow, base: RetRow | undefined) => !base || o.docId === base.docId ? '' : o.branchId !== base.branchId ? tr('another branch')
    : (o.currency ?? '') !== (base.currency ?? '') || (o.currency && o.fxRate !== base.fxRate) ? `${tr('in')} ${o.currency ?? tr('the base currency')}` : ''
  const docList = useFindPages(sources, o => [o.docNo, o.date, fmtDate(o.date), o.place, o.currency ?? '', ...(rows ?? []).filter(r => r.docId === o.docId).map(r => `${r.sku} ${r.name}`)].join(' '), 'Documents', 'ret-multi', party)
  const fits = docList.found.filter(o => !clash(o, first ?? sources[0]))
  const docsState = pageState(new Set(picked), fits.map(o => o.docId))
  const pickAll = () => { if (docsState === 'all') setPicked([]); else setPicked(p => [...p, ...fits.map(o => o.docId).filter(id => !p.includes(id))]) }
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  const k = (r: RetRow) => `${r.docId}:${r.lineNo}`
  // nothing comes back until a quantity is entered: a return is never assumed
  const q = (r: RetRow) => Number(qty[k(r)] ?? 0) || 0
  const chosen = (rows ?? []).filter(r => picked.includes(r.docId)).sort((a, b) => a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo) || a.lineNo - b.lineNo)
  const sending = chosen.filter(r => q(r) > 0)
  const over = chosen.find(r => q(r) > r.max + 1e-9 || q(r) < 0)
  const value = round2(sending.reduce((t, r) => t + q(r) * r.unit, 0))
  const sendingDocs = [...new Set(sending.map(r => r.docId))]
  // client 26 Dec: each note's round-off, typed freely; until then the note that takes everything back gives back its document's own
  const [ro, setRo] = useState<Record<string, string>>(df.ro ?? {})
  const buyRate = useItemRate('buy', cust ? undefined : party)
  const noteOf = (id: string) => { const ls = sending.filter(r => r.docId === id), all = (rows ?? []).filter(r => r.docId === id).every(r => Math.abs(q(r) - r.all) < 1e-9)
    const auto = all ? (cust ? creditRoundLeft : debitRoundLeft)(idx.data, id) : 0
    const before = round2(ls.reduce((t, r) => t + round2(q(r) * r.unit) + round2(round2(q(r) * r.unit) * (cust ? r.rate : buyRate(r.sku, r.tax))), 0)), value = ro[id] ?? String(auto || '')
    return { before, value, total: round2(before + typed(value)) } }
  const ready = sendingDocs.length >= 2 && !over && reason.trim().length >= 3
  const t = (x: string) => tr(x)
  const save = () => {
    // PROfixs save concept (BR-104 stage 3): Save keeps the return as one draft; Submit posts a note for each document
    const keep = <T,>(fn: () => Promise<T>) => asDraft({ docType: cust ? 'credit_note' : 'purchase_return', form: { multi: true, party, picked, qty, warranty, reason, date, ro },
      summary: { party: (cust ? idx.data.customers : idx.data.suppliers).find(x => x.id === party)?.name ?? '', amount: value, date, text: [sendingDocs.map(id => sources.find(o => o.docId === id)?.docNo).join(', '), reason.trim()].filter(Boolean).join(' · ') }, edit: draft, closeForm: fromForm }, fn)
    const by = sendingDocs.map(id => ({ id, lines: sending.filter(r => r.docId === id) }))
    if (cust) void serverAct(() => keep(() => creditManyOnServer({ customerId: party, date, reason, warranty, invoices: by.map(x => ({ invoiceId: x.id, ...(ro[x.id] !== undefined ? { roundOff: typed(ro[x.id]) } : {}), lines: x.lines.map(r => ({ lineNo: r.lineNo, qty: q(r), back: r.stock ? q(r) : 0 })) })) })),
      r => tf('Goods received back on {n} invoices. Credit notes {nos} issued: {total}.', { n: r.creditNotes.length, nos: r.creditNotes.map(c => c.docNo).join(', '), total: fmtAED(Number(r.total)) })
        + (Number(r.refundDue) > 0 ? ' ' + tf("{amt} more than the invoices still owed is held as the customer's credit.", { amt: fmtAED(Number(r.refundDue)) }) : ''))
      .then(r => { if (r && isReturnRequest(r)) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, !fromForm); return } if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'srn', id: r.creditNotes[0]!.id }, !fromForm) } })
    else void serverAct(() => keep(() => purchaseReturnManyOnServer({ supplierId: party, date, reason, warranty, orders: by.map(x => ({ poId: x.id, ...(ro[x.id] !== undefined ? { roundOff: typed(ro[x.id]) } : {}), lines: x.lines.map(r => ({ lineNo: r.lineNo, qty: q(r) })) })) })),
      r => tf('Goods sent back on {n} orders. Returns {nos} posted with their debit notes: {total}.', { n: r.returns.length, nos: r.returns.map(c => c.docNo).join(', '), total: fmtAED(Number(r.total)) }))
      .then(r => { if (r && isReturnRequest(r)) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, !fromForm); return } if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'prn', id: r.returns[0]!.id }, !fromForm) } })
  }
  const docWord = cust ? t('Invoice') : t('Purchase order')
  return (
    <Drawer xwide dirty={picked.length > 0 || !!reason} title={draftTitle(draft, cust ? 'sales return' : 'purchase return', cust ? 'Return from several invoices' : 'Return on several orders')}
      subtitle={cust ? 'Goods back from several invoices of one customer in one step: a credit note is issued for each invoice, and the notes are linked.' : 'Goods back to one supplier from several orders in one step: each order gets its return and debit note, and they are linked.'}
      footer={<Actions><Btn perm={cust ? ['finance', 'create'] : ['procurement', 'post']} variant="primary" icon={<Undo2 size={16} />} disabled={busy || !ready} onClick={save} data-testid="ret-multi-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label={cust ? 'Customer' : 'Supplier'} required>{cust
          ? <MasterSelect kind="customer" value={party} onChange={pickParty} testid="ret-multi-party"><option value="">{tr('Choose…')}</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>
          : <MasterSelect kind="supplier" value={party} onChange={pickParty} testid="ret-multi-party"><option value="">{tr('Choose…')}</option>{idx.data.suppliers.filter(s => !s.inactive).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>}</Field>
        <Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="ret-multi-date" /></Field>
        <Field label="Reason" required wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('e.g. damaged, wrong item, surplus')} data-testid="ret-multi-reason" /></Field>
        <WarrantyTick value={warranty} set={setWarranty} />
      </div>
      {party && rows === null && <p className="muted" aria-busy="true">{t('Loading documents…')}</p>}
      {party && rows && !sources.length && <p className="muted" data-testid="ret-multi-none">{t(cust ? 'No invoice of this customer has goods that can come back in your branches.' : 'No order of this supplier has goods that can go back in your branches.')}</p>}
      {sources.length > 0 && <Section title={cust ? 'Invoices with goods that can come back' : 'Orders with goods that can go back'}>
        <p className="muted small">{t('Documents go on one return only when they are for the same branch and in the same currency. The first one ticked decides.')}</p>
        {docList.box}{docList.none}
        {!docList.none && <table className="dt dt-stack" data-testid="ret-multi-docs"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={docsState} onChange={pickAll} disabled={!fits.length} label={t('Select every document that can go on this return')} testid="ret-multi-pick-all" /></th>
          <th>{docWord}</th><th>{t('Date')}</th><th>{t('Store')}</th><th>{t('Can come back')}</th></tr></thead>
          <tbody>{docList.rows.map(o => { const off = clash(o, first); return <tr key={o.docId} className={off ? 'muted' : undefined} data-testid={`ret-multi-doc-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.docId)} disabled={!!off && !picked.includes(o.docId)} onChange={() => toggle(o.docId)} aria-label={`${t('Return on')} ${o.docNo}`} data-testid={`ret-multi-pick-${o.docNo}`} /></td>
            <td><button className="link" onClick={() => openDrawer(cust ? { kind: 'invoice', id: o.docId } : { kind: 'po', id: o.docId })}>{o.docNo}</button>{off && <div className="small" data-testid={`ret-multi-off-${o.docNo}`}>{t('Not with')} {first?.docNo}: {off}</div>}</td>
            <td>{fmtDate(o.date)}</td><td>{o.place}{o.currency ? ` · ${o.currency}` : ''}</td>
            <td className="small">{(rows ?? []).filter(r => r.docId === o.docId).map(r => `${fmtQty(r.max)} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>}
        {docList.pager}
      </Section>}
      {chosen.length > 0 && <Section title="What comes back">
        <table data-qcols="5 6" className="dt dt-stack" data-testid="ret-multi-lines"><thead><tr><th>{docWord}</th><th>{t('Item')}</th><ItemHeads /><th className="num">{t('Can come back')}</th><th className="num">{t('Return now')}</th><th className="num">{t('Unit price')}</th><th className="num">{t('Value')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} data-testid={`ret-multi-line-${r.docNo}-${r.lineNo}`}>
            <td>{r.docNo} · {r.lineNo}</td><td className="nm-cell"><b>{r.sku}</b> <span className="muted">{r.name}</span>{!r.stock && <div className="muted small" data-testid={`ret-multi-credit-only-${r.docNo}-${r.lineNo}`}>{t('Not kept in stock: credited only')}</div>}</td><ItemCols sku={r.sku} desc={r.description} />
            <td className="num">{fmtQty(r.max)}</td>
            <td className="num"><input type="number" className="amt" min={0} max={r.max} value={qty[k(r)] ?? ''} placeholder="0" onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${t('Return now')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`ret-multi-qty-${r.docNo}-${r.lineNo}`} /></td>
            <td className="num">{fmtAED(r.unit)}</td><td className="num">{fmtAED(round2(q(r) * r.unit))}</td></tr>)}</tbody></table>
        <div className="totals"><b data-testid="ret-multi-net">{t('Net')} {fmtAED(value)}</b><span className="muted small">{t('VAT is added by each line\'s tax code.')}</span></div>
        {sendingDocs.map(id => { const x = noteOf(id), no = sources.find(o => o.docId === id)?.docNo ?? ''; return <div key={id} className="paper-totals totals bill-totals" data-testid={`ret-multi-note-${no}`}>
          <div className="pt-row"><span>{no} · {t('with VAT')}</span><span>{fmtAED(x.before)}</span></div>
          <RoundOff value={x.value} onChange={v => setRo(s => ({ ...s, [id]: v }))} before={x.before} testid={`ret-multi-round-off-${no}`} />
          <div className="pt-row pt-grand"><span>{t(cust ? 'Credit note' : 'Debit note')}</span><b>{fmtAED(x.total)}</b></div></div> })}
        {over && <p className="field-error" data-testid="ret-multi-over">{over.sku} on {over.docNo}: {tf('only {n} can come back.', { n: fmtQty(over.max) })}</p>}
        {!over && sending.length > 0 && sendingDocs.length < 2 && <p className="muted small" data-testid="ret-multi-need-two">{t('Enter quantities on at least two documents. For one, use the return on that document.')}</p>}
        {sending.length > 0 && reason.trim().length < 3 && <p className="muted small" data-testid="ret-multi-need-reason">{t('Say why the goods are coming back to save.')}</p>}
      </Section>}
    </Drawer>
  )
}
