import { grnBilling } from '../lib/grnBilling'
import type { ReactNode } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { DocHead, stepBarOn, type Fact, type Step } from '../components/ui'
import { salesChain, purchaseChain, transferChain, type ChainStep, type SalesFacts } from '../lib/chain'
import { deliveriesOf, invoiceBalance, quoteExpired, soToInvoice, billsOrder } from '../lib/engine'
import { billsFirst, saleStandard } from '../lib/docOrder'
import { aheadOf } from '../lib/imports'
import { billBalance, unbilledReceipts, billPoIds, billCoversPo } from '../lib/accounting'
import { poUnitsLeft, uniqueById } from '../lib/docFacts'
import { invoiceStatus } from '../lib/selling'
import { cx, fmtAED, fmtDate, fmtQty } from '../lib/util'
import { t, tf, tStatus } from '../lib/i18n'
import { tGoods } from '../lib/goodsWords'
import type { Data, PurchaseOrder, SalesOrder, Transfer } from '../lib/types'
import { ProgressButton, type ProgressOf } from './ProgressPanel'
import { useOrderBuying, useOrdersFor } from '../lib/buyShort'
import { LinkedDocsButton, salesGroups, purchaseGroups, type LinkedGroup } from './LinkedDocs'

export type Facts = (Fact | false | null | undefined)[]
/**
 * The one stepper of a document's chain (UAT 11 Dec), in the panel's header strip: the same steps, names and order on every
 * document of the chain, the document on screen marked, each step with a document opening it. src/lib/chain.ts says which
 * step is done, which is next and what the line under each says.
 */
export function ChainBox({ facts = [], steps, testid, hint, hintTestid, linked, progress }: { /** Workflow Studio: the document whose progress can be viewed (server) */ progress?: ProgressOf
  /** the document's own details, shown in this strip (client, 26 Dec) */
  facts?: Facts; steps: Step[]; testid: string; hint?: ReactNode; hintTestid?: string
  /** BRD v1.2, BR-54: the chain's documents, opened in a side panel over this one */
  linked?: LinkedGroup[] }) {
  const { server } = useApp()
  const path = server ? progress : undefined
  return <div className="chain-steps" data-testid={testid}>
    <DocHead steps={steps} items={facts} />
    {(hint || linked || path) && <p className={cx('chain-hint small', !hint && 'chain-links')} data-testid={hintTestid}>{hint && <span>{hint}</span>}{linked && <LinkedDocsButton groups={linked} testid={`${testid}-linked`} />}{path && <ProgressButton key={path.id} of={path} testid={`${testid}-progress`} />}</p>}
  </div>
}

// the line under a step is made of parts joined by ' · ' (a document number, a state); each part is translated on its own,
// and a part with an amount, a date or a count in it keeps the value as it is and translates the words around it (UAT 11 Dec, Arabic)
const PART_TEMPLATES: [RegExp, string, string][] = [[/^(.+) open$/, '{amount} open', 'amount'], [/^(.+) to refund$/, '{amount} to refund', 'amount'],
  [/^due (.+)$/, 'due {date}', 'date'], [/^Expected (.+)$/, 'Expected {date}', 'date'], [/^(.+) units on the way$/, '{n} units on the way', 'n'], [/^(.+) unit on the way$/, '{n} unit on the way', 'n'],
  // UAT retest: what is paid and what is still to come in or to bill, the amount and count kept as they are
  [/^(.*\d.*) paid$/, '{amount} paid', 'amount'], [/^(.+) units to come$/, '{n} units to come', 'n'], [/^(.+) units to bill$/, '{n} units to bill', 'n']]
const tPart = (x: string) => {
  for (const [re, tpl, key] of PART_TEMPLATES) { const m = re.exec(x); if (m) return tf(tpl, { [key]: m[1] }) }
  // round 6: a transfer partly received says how much is in, "4 of 10 units", both counts kept as they are
  const of = /^(.+) of (.+) units?$/.exec(x); if (of) return tf('{done} of {all} units', { done: of[1], all: of[2] })
  return tStatus(x)
}
const tSub = (sub: string) => sub.split(' · ').map(tPart).join(' · ')
const toStep = (c: ChainStep, extra: Partial<Step> = {}): Step => ({ label: t(c.label), sub: c.sub ? tSub(c.sub) : undefined, state: c.state, skip: c.skip, ...extra })

/** The sale's documents, found from any one of them: an invoice finds its order, the order its quotation, the quotation its enquiry. */
function saleOf(d: Data, o: { enquiryId?: string; quoteId?: string; soId?: string; invoiceId?: string }) {
  const inv = o.invoiceId ? d.invoices.find(i => i.id === o.invoiceId) : undefined
  const so = d.salesOrders.find(x => x.id === (o.soId ?? inv?.soId)) ?? (o.quoteId ? d.salesOrders.find(x => x.quoteId === o.quoteId) : undefined)
  const enq0 = o.enquiryId ? d.enquiries.find(e => e.id === o.enquiryId) : undefined
  const q = d.quotations.find(x => x.id === (o.quoteId ?? so?.quoteId)) ?? (so ? d.quotations.find(x => x.soId === so.id) : undefined)
    ?? (enq0 ? d.quotations.find(x => x.id === enq0.quoteId || x.enquiryId === enq0.id) : undefined)
  const e = enq0 ?? (q?.enquiryId ? d.enquiries.find(x => x.id === q.enquiryId) : q ? d.enquiries.find(x => x.quoteId === q.id) : undefined)
  const so2 = so ?? (q?.soId ? d.salesOrders.find(x => x.id === q.soId) : undefined)
  return { inv, so: so2, q, e }
}

/** What the invoice panel knows of its own delivery (server: read with the invoice), so its steps are this invoice's. */
export interface InvoiceDelivery { deliveries: string[]; toDeliver: boolean; receipts: string[]; toReceive: boolean
  /** recording the delivery receipt is the panel's next step (the footer's primary button) */
  receiptNext: boolean
  /** something delivered still waits to be signed for, whether or not it is the next step (round 2) */
  receiptDue?: boolean }

export function SalesChain({ facts: own = [], here, enquiryId, quoteId, soId, invoiceId, testid, hint, hintTestid, invoiceDelivery }: {
  here: 'enquiry' | 'quote' | 'so' | 'invoice'; enquiryId?: string; quoteId?: string; soId?: string; invoiceId?: string
  testid: string; hint?: ReactNode; hintTestid?: string; invoiceDelivery?: InvoiceDelivery; facts?: Facts }) {
  const { idx, openDrawer, server, can } = useApp()
  const d = idx.data
  const { inv, so, q, e } = saleOf(d, { enquiryId, quoteId, soId, invoiceId })
  // 26 Dec: what was bought or moved for the order (its own panel, and the enquiry and quotation it came from)
  const bought = useOrderBuying(so && here !== 'invoice' ? so.id : undefined)?.sources
  const open = (spec: DrawerSpec) => () => openDrawer({ ...spec, keep: true } as DrawerSpec)
  // 15 Dec: an invoice over several orders shows them all, and each delivery note once (it may carry goods of more than one)
  const sos = so ? uniqueById([so, ...(!soId && inv?.soIds ? inv.soIds.map(id => d.salesOrders.find(x => x.id === id)).filter((x): x is SalesOrder => !!x) : [])]) : []
  const seenDel = new Set<string>()
  const dels = sos.length > 1 ? sos.flatMap(o => o.serverDeliveries ?? deliveriesOf(o)).filter(x => (seenDel.has(x.event.id) ? false : (seenDel.add(x.event.id), true))) : so ? so.serverDeliveries ?? deliveriesOf(so) : []
  const invs = uniqueById(sos.length ? d.invoices.filter(i => sos.some(o => billsOrder(i, o.id) || i.id === o.invoiceId) || dels.some(x => x.invoiceId === i.id)) : inv ? [inv] : [])
  const flow = !server ? undefined : sos.length > 1 ? (sos.every(o => o.serverFlow) ? { actions: [], lines: sos.flatMap(o => o.serverFlow!.lines) } : undefined) : so?.serverFlow
  const quoteStatus = q ? (quoteExpired(q) ? 'Expired' : q.status) : ''
  const orderFacts = so ? { no: sos.length > 1 ? sos.map(o => o.no).join(', ') : so.no, held: so.status === 'On credit hold', draft: so.status === 'Draft' || so.status === 'Awaiting approval' ? so.status : undefined, cancelled: so.status === 'Cancelled' } : undefined
  const toDeliver = flow ? flow.lines.some(l => l.kind === 'stock' && l.toDeliver + (l.onInvoice ?? 0) > 0) : so ? so.status !== 'Delivered' && so.status !== 'Cancelled' : !!inv && !!inv.deliverLater && !inv.deliveryNo
  const toInvoice = flow ? flow.lines.some(l => l.toInvoice > 0 || l.toDeliver > 0) : so ? soToInvoice(d, so).length > 0 : false
  // the invoice panel's payment is its own; the others add up every invoice of the sale
  const payDocs = here === 'invoice' && inv ? [inv] : invs
  const facts: SalesFacts = {
    quote: q ? { no: q.no, status: quoteStatus } : undefined, lost: e?.status === 'Lost',
    order: orderFacts, directInvoice: !so && !!inv,
    deliveries: invoiceDelivery ? invoiceDelivery.deliveries : dels.length ? dels.map(x => x.event.no) : inv?.deliveryNo ? [inv.deliveryNo] : !so && inv && !inv.deliverLater && !inv.serviceLines ? ['With the invoice'] : [],
    toDeliver: invoiceDelivery ? invoiceDelivery.toDeliver : toDeliver,
    noGoods: flow ? flow.lines.every(l => l.kind !== 'stock') : !!inv && !!inv.serviceLines && !so,
    invoiceFirst: !server,
    docOrder: server ? saleStandard(so) ?? (!so && inv?.payFirst ? 'pay_first' : undefined) : undefined,
    invoices: here === 'invoice' && inv && !so ? [inv.no] : invs.map(i => i.no), toInvoice,
    balance: payDocs.reduce((s, i) => s + invoiceBalance(i), 0), paid: payDocs.reduce((s, i) => s + i.paid, 0),
    noCharge: payDocs.length > 0 && payDocs.every(i => invoiceStatus(i) === 'No charge'),
    due: payDocs.length === 1 ? fmtDate(payDocs[0].dueDate) : undefined, ownPayment: here === 'invoice', ownInvoice: here === 'invoice', money: fmtAED,
  }
  const chain = salesChain(facts), by = (k: string) => chain.find(c => c.key === k)!
  const [cq, co, cd, ci, cp] = ['quote', 'order', 'delivery', 'invoice', 'payment'].map(by)
  const inv1 = inv ?? (invs.length === 1 ? invs[0] : undefined)
  const drawn: Step[] = [
    toStep(cq, { testid: 'journey-quote', here: here === 'quote', ...(q ? { onClick: open({ kind: 'quote', id: q.id }) } : {}),
      extra: e ? <span className={cx('ds-from', here === 'enquiry' && 'ds-here')} data-testid="journey-enquiry">{here === 'enquiry' ? <>{t('From this enquiry')} <b>{e.no}</b></> : <>{t('From enquiry')} <button type="button" className="link" onClick={open({ kind: 'enquiry', id: e.id })}>{e.no}</button></>}</span> : undefined }),
    toStep(co, { testid: 'journey-so', here: here === 'so', ...(so && sos.length < 2 ? { onClick: open({ kind: 'so', id: so.id }) } : {}) }),
    toStep(cd, { testid: 'journey-delivery',
      extra: invoiceDelivery && (invoiceDelivery.receipts.length || invoiceDelivery.receiptNext || invoiceDelivery.receiptDue) ? <span className="ds-from" data-testid="journey-receipt">{t('Delivery receipt')}: {invoiceDelivery.receipts.length ? invoiceDelivery.receipts.join(', ') + (invoiceDelivery.toReceive ? ` · ${t('more to sign for')}` : '') : t(invoiceDelivery.receiptNext ? 'next step' : 'waiting to be signed for')}</span> : undefined }),
    toStep(ci, { testid: 'journey-invoice', here: here === 'invoice', ...(inv1 && here !== 'invoice' ? { onClick: open({ kind: 'invoice', id: inv1.id }) } : {}) }),
    toStep(cp, { testid: 'journey-paid' }),
  ]
  // Workflow Studio 2A: the steps stand in the order this sale's documents come in (the usual one, unless the company chose another)
  const steps = chain.map(c => drawn[['quote', 'order', 'delivery', 'invoice', 'payment'].indexOf(c.key)])
  // what only the step bar said: the enquiry the sale came from and the state of the delivery receipt
  const receipt = invoiceDelivery && (invoiceDelivery.receipts.length || invoiceDelivery.receiptNext || invoiceDelivery.receiptDue) ? invoiceDelivery : undefined
  const all: Facts = [...own,
    here === 'invoice' && sos.length > 0 && [sos.length > 1 ? 'Sales orders' : 'Sales order', <span key="so" data-testid="fact-orders">{sos.map((o, i) => <span key={o.id}>{i ? ', ' : ''}<button type="button" className="link" onClick={open({ kind: 'so', id: o.id })}>{o.no}</button></span>)}</span>],
    here !== 'enquiry' && !!e && ['From enquiry', <button key="e" type="button" className="link" onClick={open({ kind: 'enquiry', id: e.id })} data-testid="fact-enquiry">{e.no}</button>],
    !!receipt && ['Delivery receipt', <span key="r" data-testid="fact-receipt">{receipt.receipts.length ? receipt.receipts.join(', ') + (receipt.toReceive ? ` · ${t('more to sign for')}` : '') : t(receipt.receiptNext ? 'Next step' : 'Waiting to be signed for')}</span>]]
  const hereId = here === 'enquiry' ? enquiryId : here === 'quote' ? quoteId : here === 'so' ? soId : invoiceId
  const linked = salesGroups(d, { e, q, so, sos, invs: invs.length ? invs : inv ? [inv] : [], here, hereId: here === 'invoice' ? inv?.id : undefined, bought }, can)
  return <ChainBox facts={all} steps={steps} testid={testid} hint={hint} hintTestid={hintTestid} linked={linked}
    progress={hereId ? { type: here === 'enquiry' ? 'enquiry' : here === 'quote' ? 'quotation' : here === 'so' ? 'sales_order' : 'sales_invoice', id: hereId } : undefined} />
}

/** Order → Receipt → Bill → Payment, from a purchase order, a goods receipt or a bill. */
export function PurchaseChain({ facts = [], here, poId, receiptId, billId, testid, billable, receiptExtra, next, hint }: { /** beside Linked documents: what the order was raised for */ hint?: ReactNode; here: 'po' | 'receipt' | 'bill'; poId?: string; receiptId?: string; billId?: string; testid: string; facts?: Facts
  /** a goods receipt's own lines still to bill (server) */
  billable?: boolean
  /** a line under the Receipt step: on the purchase order, how far its goods have come in (Partly received, Fully received) */
  receiptExtra?: ReactNode
  /** the purchase order panel's next step (round 3), the same one its primary button follows */
  next?: 'receive' | 'bill' }) {
  const { idx, openDrawer, can } = useApp()
  const d = idx.data
  const open = (spec: DrawerSpec) => () => openDrawer({ ...spec, keep: true } as DrawerSpec)
  const bill = billId ? d.bills.find(b => b.id === billId) : undefined
  const grn = receiptId ? d.grns?.find(g => g.id === receiptId) : undefined
  const po = d.pos.find(p => p.id === (poId ?? bill?.poId ?? grn?.poId))
  // 15 Dec: a bill over several orders shows them all (and each goods receipt once, though it sits on more than one order)
  const billPos = !poId && bill ? billPoIds(bill).map(id => d.pos.find(p => p.id === id)).filter((p): p is PurchaseOrder => !!p) : []
  // and a goods receipt over several orders (BR-40) shows them all too
  const grnPos = here === 'receipt' && grn?.orders && grn.orders.length > 1 ? grn.orders.map(o => d.pos.find(p => p.id === o.id)).filter((p): p is PurchaseOrder => !!p) : []
  const pos = billPos.length > 1 ? billPos : grnPos.length > 1 ? grnPos : po ? [po] : []
  const recs = pos.length ? uniqueById(pos.flatMap(p => (p.grns ?? p.receipts).map(r => ({ id: r.id, no: r.no })))) : grn ? [{ id: grn.id, no: grn.no }] : bill?.receiptNo ? [{ id: bill.receiptIds[0] ?? '', no: bill.receiptNo }] : []
  const bills = pos.length ? uniqueById(d.bills.filter(b => pos.some(p => billCoversPo(b, p.id)))) : grn ? d.bills.filter(b => b.receiptIds.includes(grn.id)) : bill ? [bill] : []
  // UAT retest (3d, 4): what is still to come and to bill is counted from the order's lines, so a step never says "more to come"
  // or "more to bill" when nothing is left, and says how many units when something is
  const u = po ? poUnitsLeft(d, po) : undefined
  const toReceive = !!po && !po.cancelled && po.status !== 'Received' && (u?.toCome ?? 0) > 0.0001
  // round 10 (UAT retest): on a receipt's own panel the Bill and Payment steps are about this receipt: once it is fully billed
  // they no longer read "more to bill" because other units of the order are still to come (those show on the order)
  const ownGrn = here === 'receipt' && !!grn
  // Workflow Studio 2A: where the bill comes before the goods, what is still to bill is what no bill has taken yet
  const billFirst = !!po && po.buyOrder?.[0] === 'bill_first', aheadLeft = billsFirst(po) ? [...aheadOf(d, po).values()].reduce((s, n) => s + n, 0) : 0
  // 26 Dec: the warehouse, which sees no bills, reads the same status as the receipt's badge (it said Billed on a receipt not billed)
  const toBill = ownGrn ? grn!.lines.some(l => l.toBill > 0.0001) || (!can('finance', 'view') && grnBilling(d.grns ?? [], d.pos).get(grn!.id) !== 'Billed') : po ? unbilledReceipts(d, po.id).length > 0 || (billsFirst(po) ? aheadLeft > 0.0001 : toReceive && po.status !== 'Awaiting approval') : !!billable
  const payDocs = here === 'bill' && bill ? [bill] : bills
  const balance = payDocs.reduce((s, b) => s + billBalance(b), 0), paid = payDocs.reduce((s, b) => s + b.paid, 0)
  const src = bill?.source
  const noOrder = po ? undefined : grn || src === 'receipt' ? 'receipt' as const : src === 'goods' || src === 'mixed' ? 'goods' as const : 'expense' as const
  const chain = purchaseChain({
    billFirst, billedUnits: po?.lines.reduce((s, l) => s + (l.billed ?? 0), 0),
    order: po ? { no: pos.length > 1 ? pos.map(p => p.no).join(', ') : po.no, date: fmtDate(po.date), expected: fmtDate(po.expected), awaitingApproval: po.status === 'Awaiting approval' && !!po.approvalId, draft: po.status === 'Awaiting approval' && !po.approvalId, cancelled: !!po.cancelled } : undefined,
    noOrder, receipts: here === 'bill' && bill?.receiptNo ? [bill.receiptNo] : recs.map(r => r.no), toReceive, bills: here === 'bill' && bill ? [bill.no] : bills.map(b => b.no), toBill,
    balance, paid, due: payDocs.length === 1 ? fmtDate(payDocs[0].dueDate) : undefined, money: fmtAED,
    unitsToCome: u?.toCome, unitsToBill: ownGrn ? undefined : u ? u.unbilled + (billsFirst(po) ? aheadLeft : toReceive && po!.status !== 'Awaiting approval' ? u.toCome : 0) : undefined, qty: fmtQty, ownBill: here === 'bill', ownReceipt: ownGrn,
    ...(here === 'po' ? { next, receiptLineShown: !!receiptExtra } : {}), billsHidden: !!po && !can('finance', 'view'),
  })
  const [co, cr, cb, cp] = ['order', 'receipt', 'bill', 'payment'].map(k => chain.find(c => c.key === k)!)
  const rec1 = recs.length === 1 && d.grns?.some(g => g.id === recs[0].id) ? recs[0] : undefined
  const bill1 = bills.length === 1 ? bills[0] : undefined
  const drawn: Step[] = [
    toStep(co, { testid: 'chain-order', here: here === 'po', ...(po && pos.length < 2 ? { onClick: open({ kind: 'po', id: po.id }) } : {}) }),
    // round 8 item 10: the goods receipt step reads إيصال استلام in Arabic, not سند قبض (a receipt for money)
    toStep(cr, { label: tGoods(cr.label), testid: 'chain-receipt', here: here === 'receipt', ...(receiptExtra ? { extra: receiptExtra } : {}), ...(rec1 && here !== 'receipt' ? { onClick: open({ kind: 'grn', id: rec1.id }) } : {}) }),
    toStep(cb, { testid: 'chain-bill', here: here === 'bill', ...(bill1 && here !== 'bill' ? { onClick: open({ kind: 'bill', id: bill1.id }) } : {}) }),
    toStep(cp, { testid: 'chain-payment' }),
  ]
  const steps = chain.map(c => drawn[['order', 'receipt', 'bill', 'payment'].indexOf(c.key)])
  const forOrders = useOrdersFor('po', po?.id)
  const recDates = new Map([...pos.flatMap(p => p.grns ?? p.receipts), ...(d.grns ?? [])].map(r => [r.id, r.date] as [string, string]))
  const linked = purchaseGroups(d, { po, pos, recs: recs.map(r => ({ ...r, date: recDates.get(r.id) })), bills, here, hereId: here === 'bill' ? bill?.id : here === 'receipt' ? grn?.id : undefined, forOrders }, can)
  const hereId = here === 'po' ? poId : here === 'receipt' ? receiptId : billId
  // the references only the step bar gave: a bill's orders, and on an order its bill (the warehouse reads only that one has come)
  const billed = here === 'po' && cb.sub && !['Next step', 'After receipt'].includes(cb.sub) ? tSub(cb.sub) : ''
  return <ChainBox facts={[...facts,
    here === 'bill' && pos.length > 0 && [pos.length > 1 ? 'Purchase orders' : 'Purchase order', <span key="po" data-testid="fact-orders">{pos.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<button type="button" className="link" onClick={open({ kind: 'po', id: p.id })}>{p.no}</button></span>)}</span>],
    !!billed && ['Supplier bill', <span key="b" data-testid="fact-bill">{bill1 && can('finance', 'view') ? <button type="button" className="link" onClick={open({ kind: 'bill', id: bill1.id })}>{billed}</button> : billed}</span>],
    !!receiptExtra && !stepBarOn() && ['Goods received', receiptExtra]]} steps={steps} testid={testid} hint={forOrders.length ? hint : undefined} linked={linked} progress={hereId ? { type: here === 'po' ? 'purchase_order' : here === 'receipt' ? 'goods_receipt' : 'purchase_bill', id: hereId } : undefined} />
}

/** Dispatched → In transit → Received. */
export function TransferChain({ t: tr, testid, facts, hint }: { t: Transfer; testid: string; facts?: Facts; hint?: ReactNode }) {
  const forOrders = useOrdersFor('transfer', tr.id)
  const units = tr.lines.reduce((a, l) => a + l.qty, 0), got = tr.lines.reduce((a, l) => a + l.received, 0)
  const sum = (k: 'returned' | 'writtenOff') => tr.lines.reduce((a, l) => a + (l[k] ?? 0), 0)
  const steps = transferChain({ dispatched: tr.dispatch ? { date: fmtDate(tr.dispatch.date) } : undefined, cancelled: (tr.status as string) === 'Cancelled', units, received: got, returned: sum('returned'), writtenOff: sum('writtenOff'), receivedOn: tr.receipts.length ? fmtDate(tr.receipts.at(-1)!.date) : undefined, qty: fmtQty })
  return <ChainBox facts={facts} steps={steps.map(c => toStep(c, { testid: `chain-${c.key}` }))} testid={testid} hint={forOrders.length ? hint : undefined} progress={{ type: 'transfer', id: tr.id }} />
}
