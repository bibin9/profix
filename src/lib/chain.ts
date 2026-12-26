import type { SaleOrderId } from './docOrder'
/**
 * One set of steps for every document of a chain (UAT 11 Dec: the quotation, order, invoice, purchase order and transfer
 * panels each drew their own tracker, with different names, counts and order). The steps are fixed per chain; only their
 * state and the line under each name change with the document's facts:
 *   sales:    Quotation → Order → Delivery → Invoice → Payment
 *   purchase: Order → Receipt → Bill → Payment
 *   transfer: Dispatched → In transit → Received
 * A step that does not apply (a direct sale with no quotation, a service with nothing to deliver) is shown as passed, with a
 * line that says why, so the chain always reads the same five, four or three steps.
 */
export type StepState = 'done' | 'current' | 'todo'
export interface ChainStep { key: string; label: string; sub: string; state: StepState; skip?: boolean }

export const SALES_STEPS = ['Quotation', 'Order', 'Delivery', 'Invoice', 'Payment'] as const
export const PURCHASE_STEPS = ['Order', 'Receipt', 'Bill', 'Payment'] as const
export const TRANSFER_STEPS = ['Dispatched', 'In transit', 'Received'] as const

const list = (xs: string[]) => xs.join(', ')

/**
 * The payment step, from what is still open on the invoices (or bills) raised so far. UAT retest (3d): while more is still to
 * invoice or bill, the step does not read as settled ("Settled so far" showed with 8 units still unbilled); it says what was paid
 * and what is left (left, e.g. "8 units to bill"). Settled (or Paid) shows only once everything is invoiced or billed and paid.
 */
function payment(docs: number, f: { balance: number; paid?: number; noCharge?: boolean; due?: string; more?: boolean; left?: string; money: (n: number) => string }): Pick<ChainStep, 'sub' | 'state'> {
  if (!docs) return { sub: '', state: 'todo' }
  if (f.noCharge) return { sub: 'No charge', state: 'done' }
  if (f.balance < -0.004) return { sub: `${f.money(-f.balance)} to refund`, state: 'current' }
  if (f.balance <= 0.004) return f.more ? { sub: [(f.paid ?? 0) > 0.004 ? `${f.money(f.paid!)} paid` : '', f.left ?? 'more to come'].filter(Boolean).join(' · '), state: 'current' } : { sub: 'Settled', state: 'done' }
  const part = (f.paid ?? 0) > 0.004 ? 'Partly paid · ' : ''
  return { sub: `${part}${f.money(f.balance)} open${f.due ? ` · due ${f.due}` : ''}`, state: 'current' }
}

export interface SalesFacts {
  /** the quotation the sale came from */
  quote?: { no: string; status: string }
  /** the enquiry was closed as lost */
  lost?: boolean
  order?: { no: string; held?: boolean; draft?: string; cancelled?: boolean }
  /** an invoice raised without a sales order */
  directInvoice?: boolean
  /** delivery notes so far, and whether goods are still to go out */
  deliveries: string[]; toDeliver: boolean
  /** the sale has no goods to deliver (services only) */
  noGoods?: boolean
  /** demo build: the tax invoice is raised first and the delivery note follows from it */
  invoiceFirst?: boolean
  /** Workflow Studio 2A (server): the company's own order of documents for this sale; absent: delivery note, then invoice */
  docOrder?: SaleOrderId
  invoices: string[]; toInvoice: boolean
  balance: number; paid?: number; noCharge?: boolean; due?: string
  /** the payment step is this document's own (the invoice panel), not the whole sale's */
  ownPayment?: boolean
  /** the invoice step is this document's own (the invoice panel): once raised it is done, whatever is left on the order (UAT retest 5c) */
  ownInvoice?: boolean
  money: (n: number) => string
}

export function salesChain(f: SalesFacts): ChainStep[] {
  const closed = !!f.order?.held || !!f.order?.draft || !!f.order?.cancelled
  const live = !!f.order && !closed
  const sold = !!f.order || !!f.directInvoice
  const accepted = f.quote?.status === 'Accepted'
  const quote: ChainStep = f.quote
    ? { key: 'quote', label: 'Quotation', sub: accepted ? f.quote.no : `${f.quote.no} · ${f.quote.status}`, state: accepted || sold ? 'done' : f.lost || ['Declined', 'Expired', 'Lost', 'Revised'].includes(f.quote.status) ? 'todo' : 'current' }
    : sold ? { key: 'quote', label: 'Quotation', sub: 'Direct sale, no quotation', state: 'done', skip: true }
      : { key: 'quote', label: 'Quotation', sub: f.lost ? 'Lost' : 'To prepare', state: f.lost ? 'todo' : 'current' }
  const order: ChainStep = f.order
    ? { key: 'order', label: 'Order', sub: f.order.cancelled ? `${f.order.no} · Cancelled` : f.order.held ? `${f.order.no} · On credit hold` : f.order.draft ? `${f.order.no} · ${f.order.draft}` : f.order.no, state: closed ? (f.order.cancelled ? 'todo' : 'current') : 'done' }
    : f.directInvoice ? { key: 'order', label: 'Order', sub: 'Direct invoice, no order', state: 'done', skip: true }
      : { key: 'order', label: 'Order', sub: f.lost ? '—' : 'On acceptance', state: accepted ? 'current' : 'todo' }
  const invoiceWaits = f.invoiceFirst && f.invoices.length > 0
  const delivery: ChainStep = f.noGoods && sold ? { key: 'delivery', label: 'Delivery', sub: 'Nothing to deliver', state: 'done', skip: true }
    : f.deliveries.length && !f.toDeliver ? { key: 'delivery', label: 'Delivery', sub: list(f.deliveries), state: 'done' }
      : f.deliveries.length ? { key: 'delivery', label: 'Delivery', sub: `${list(f.deliveries)} · more to go`, state: 'current' }
        : f.directInvoice ? { key: 'delivery', label: 'Delivery', sub: 'Goods to follow', state: 'current' }
          : live && (!f.invoiceFirst || invoiceWaits) ? { key: 'delivery', label: 'Delivery', sub: invoiceWaits ? 'To send' : 'Next step', state: 'current' }
            : { key: 'delivery', label: 'Delivery', sub: f.order?.held ? 'Waiting for release' : f.order?.draft ? 'After the order is confirmed' : sold && !f.order?.cancelled ? 'After the invoice' : '', state: 'todo' }
  const invoice: ChainStep = f.invoices.length && (!f.toInvoice || f.ownInvoice) ? { key: 'invoice', label: 'Invoice', sub: list(f.invoices), state: 'done' }
    : f.invoices.length ? { key: 'invoice', label: 'Invoice', sub: `${list(f.invoices)} · more to invoice`, state: 'current' }
      : live && (f.invoiceFirst || f.deliveries.length > 0 || f.noGoods) ? { key: 'invoice', label: 'Invoice', sub: 'Next step', state: 'current' }
        : { key: 'invoice', label: 'Invoice', sub: live ? 'After delivery' : '', state: 'todo' }
  const ahead = f.docOrder === 'invoice_first' || f.docOrder === 'pay_first'
  const pay = payment(f.invoices.length, { balance: f.balance, paid: f.paid, noCharge: f.noCharge, due: f.due, more: !f.ownPayment && (f.toInvoice || (f.toDeliver && !ahead)), left: 'more to invoice', money: f.money })
  const payStep: ChainStep = { key: 'payment', label: 'Payment', ...pay }
  // Workflow Studio 2A: the steps stand in the order this sale's documents come in
  if (f.docOrder === 'together' && delivery.sub === 'Next step') return [quote, order, { ...delivery, sub: 'Next step, with the invoice' }, invoice.state === 'todo' && live ? { ...invoice, sub: 'With the delivery' } : invoice, payStep]
  if (!ahead) return [quote, order, delivery, invoice, payStep]
  const inv: ChainStep = invoice.state === 'todo' && live ? { ...invoice, sub: 'Next step', state: 'current' } : invoice
  const waits = f.docOrder === 'pay_first' && f.invoices.length > 0 && f.balance > 0.004
  const dn: ChainStep = delivery.skip || delivery.state === 'done' || !live && !f.directInvoice ? delivery
    : !f.invoices.length ? { ...delivery, sub: 'After the invoice', state: 'todo' }
      : waits && !f.deliveries.length ? { ...delivery, sub: 'After the payment', state: 'todo' }
        : f.deliveries.length ? delivery : { ...delivery, sub: 'To send', state: 'current' }
  return f.docOrder === 'pay_first' ? [quote, order, inv, payStep, dn] : [quote, order, inv, dn, payStep]
}

export interface PurchaseFacts {
  order?: { no: string; date?: string; expected?: string; awaitingApproval?: boolean; draft?: boolean; cancelled?: boolean }
  /** a bill or receipt with no purchase order behind it: an expense, goods received without an order, or goods bought on the bill */
  noOrder?: 'expense' | 'receipt' | 'goods'
  receipts: string[]; toReceive: boolean
  bills: string[]; toBill: boolean
  balance: number; paid?: number; due?: string
  money: (n: number) => string
  /** units still to come in on the order, and still to bill (received and not billed, plus those still to come), when known */
  unitsToCome?: number; unitsToBill?: number
  /** how a quantity is written, e.g. 1,250 */
  qty?: (n: number) => string
  /** the bill panel (UAT retest 4): the chain of this bill. Its receipts are in and it is billed, so neither step reads
   *  "more to come" or "more to bill"; what is still open on the order shows on the order */
  ownBill?: boolean
  /** round 10: the receipt panel's chain. Its Bill and Payment steps follow this receipt's own billing (toBill), not the units
   *  of the order still to come, so a fully billed receipt never reads "more to bill" */
  ownReceipt?: boolean
  /** the purchase order panel's one next step (round 3, poNextStep), which its primary button also follows: while units are
   *  still to receive the Bill step does not read "Next step"; once all is in and not billed, it does */
  next?: 'receive' | 'bill'
  /** the panel shows its own line under the Receipt step with the units still to come, so the step's own line leaves the
   *  count out (round 3: "6 units to come" showed twice) */
  receiptLineShown?: boolean
  /** 15 Dec: the user may not see bills (the warehouse), so an order whose goods are all billed reads Billed, not Next step */
  billsHidden?: boolean
  /** Workflow Studio 2A (server): the supplier's bill comes before the goods */
  billFirst?: boolean
  /** ... and how much is billed, for a user who may not see the bills */
  billedUnits?: number
}

export function purchaseChain(f: PurchaseFacts): ChainStep[] {
  const o = f.order
  const units = (n: number | undefined, what: string, plain: string) => n != null && n > 0.0001 ? `${(f.qty ?? String)(n)} units ${what}` : plain
  if (f.ownBill) f = { ...f, toReceive: false, toBill: false }
  const live = !!o && !o.awaitingApproval && !o.draft && !o.cancelled
  const order: ChainStep = o
    ? { key: 'order', label: 'Order', sub: o.cancelled ? `${o.no} · Cancelled` : o.awaitingApproval ? `${o.no} · Waiting for approval` : o.draft ? `${o.no} · Draft` : o.no, state: o.cancelled ? 'todo' : live ? 'done' : 'current' }
    : { key: 'order', label: 'Order', sub: f.noOrder === 'receipt' ? 'Received without an order' : f.noOrder === 'goods' ? 'Bought on the bill, no order' : 'Expense, no order', state: 'done', skip: true }
  const receipt: ChainStep = f.noOrder === 'expense' ? { key: 'receipt', label: 'Receipt', sub: 'No goods to receive', state: 'done', skip: true }
    : f.noOrder === 'goods' && !f.receipts.length ? { key: 'receipt', label: 'Receipt', sub: 'Taken in on the bill', state: 'done', skip: true }
    : f.receipts.length && !f.toReceive ? { key: 'receipt', label: 'Receipt', sub: list(f.receipts), state: 'done' }
      : f.receipts.length ? { key: 'receipt', label: 'Receipt', sub: f.receiptLineShown ? list(f.receipts) : `${list(f.receipts)} · ${units(f.unitsToCome, 'to come', 'more to come')}`, state: 'current' }
        : live ? { key: 'receipt', label: 'Receipt', sub: o?.expected ? `Expected ${o.expected}` : 'Next step', state: 'current' }
          : { key: 'receipt', label: 'Receipt', sub: o?.cancelled ? '' : 'After the order is issued', state: 'todo' }
  const bill: ChainStep = f.bills.length && !f.toBill ? { key: 'bill', label: 'Bill', sub: list(f.bills), state: 'done' }
    : f.bills.length ? { key: 'bill', label: 'Bill', sub: `${list(f.bills)} · more to bill`, state: 'current' }
      : f.billsHidden && f.receipts.length && !f.toBill && !f.toReceive ? { key: 'bill', label: 'Bill', sub: 'Billed', state: 'done' }
      : (f.receipts.length || f.noOrder) && f.next !== 'receive' ? { key: 'bill', label: 'Bill', sub: 'Next step', state: 'current' }
        : { key: 'bill', label: 'Bill', sub: o?.cancelled ? '' : 'After receipt', state: 'todo' }
  const pay = payment(f.bills.length, { balance: f.balance, paid: f.paid, due: f.due, more: f.ownReceipt || f.billFirst ? f.toBill : f.toBill || f.toReceive, left: units(f.unitsToBill, 'to bill', 'more to bill'), money: f.money })
  // the warehouse does not see bills, but is told when one has come: the goods may then be received
  const heard = !!f.billFirst && !!f.billsHidden && (f.billedUnits ?? 0) > 0.0001
  const billNow: ChainStep = heard && live ? { key: 'bill', label: 'Bill', sub: f.toBill ? 'Partly billed' : 'Billed', state: f.toBill ? 'current' : 'done' } : f.billFirst && live && bill.state === 'todo' ? { ...bill, sub: 'Next step', state: 'current' } : bill
  const goods: ChainStep = f.billFirst && live && !f.receipts.length && receipt.state === 'current' ? (f.bills.length || heard ? receipt : { ...receipt, sub: 'After the bill', state: 'todo' }) : receipt
  const steps: ChainStep[] = [order, ...(f.billFirst ? [billNow, goods] : [receipt, bill]), { key: 'payment', label: 'Payment', ...(pay.sub === 'Settled' ? { ...pay, sub: 'Paid' } : pay) }]
  return f.next ? oneNextStep(steps, f.next === 'receive' ? 'receipt' : 'bill') : steps
}

/** Round 8 item 11: on the purchase order the stepper's one current step is the step its primary button does (Receive goods
 *  or Create bill). Any other step that would also read as current waits (todo) and keeps its words; a step already done
 *  stays done. */
export function oneNextStep(steps: ChainStep[], key: string): ChainStep[] {
  return steps.map(s => s.key === key ? (s.state === 'current' ? s : { ...s, state: 'current' as const })
    : s.state === 'current' ? { ...s, state: 'todo' as const } : s)
}

export interface TransferFacts {
  dispatched?: { date: string }
  cancelled?: boolean
  units: number; received: number
  /** short units that went back to the sender, or were written off: they are not on the way any more */
  returned?: number; writtenOff?: number
  receivedOn?: string
  /** how a quantity is written, e.g. 1,250 */
  qty: (n: number) => string
}

export function transferChain(f: TransferFacts): ChainStep[] {
  const settled = (f.returned ?? 0) + (f.writtenOff ?? 0)
  const out = Math.max(0, f.units - f.received - settled)
  const all = f.units > 0 && out < 0.00001 && (f.received > 0 || !settled)
  const none = f.units > 0 && out < 0.00001 && !all
  const dispatched: ChainStep = f.dispatched ? { key: 'dispatched', label: 'Dispatched', sub: f.dispatched.date, state: 'done' }
    : { key: 'dispatched', label: 'Dispatched', sub: f.cancelled ? 'Cancelled' : 'Waiting', state: f.cancelled ? 'todo' : 'current' }
  const transit: ChainStep = !f.dispatched ? { key: 'transit', label: 'In transit', sub: '', state: 'todo' }
    : all ? { key: 'transit', label: 'In transit', sub: 'Arrived', state: 'done' }
    // nothing came in: all of it went back or was written off
    : none ? { key: 'transit', label: 'In transit', sub: f.returned ? 'Returned' : 'Written off', state: 'done' }
      // round 3: one unit reads "1 unit on the way", not "1 units"
      : { key: 'transit', label: 'In transit', sub: `${f.qty(out)} ${Math.abs(out - 1) < 0.00001 ? 'unit' : 'units'} on the way`, state: 'current' }
  const received: ChainStep = all ? { key: 'received', label: 'Received', sub: [f.receivedOn, settled ? `${f.qty(f.received)} of ${f.qty(f.units)} units` : ''].filter(Boolean).join(' · '), state: 'done' }
    // round 6: part received and the rest still on the way: In transit is the one current step, and Received says it is in
    // progress with how much is in, so it reads neither as done nor as the step the transfer is on
    : f.received > 0 ? { key: 'received', label: 'Received', sub: `In progress · ${f.qty(f.received)} of ${f.qty(f.units)} ${Math.abs(f.units - 1) < 0.00001 ? 'unit' : 'units'}`, state: 'todo' }
      : { key: 'received', label: 'Received', sub: f.dispatched && !none ? 'On arrival' : '', state: 'todo' }
  return [dispatched, transit, received]
}

/**
 * The sales order panel's status (UAT 11 Dec, 5a): what actually went out, read from the order's own lines, so a part-delivered
 * order never reads "Delivered". Only an order still live counts what is left; a closed order (no step left at all) keeps
 * the status the server gave it, as the list does.
 */
export function soPanelStatus(status: string, flow?: { actions: string[]; lines: { kind: string; delivered: number; toDeliver: number; toInvoice: number; ahead?: number; onInvoice?: number }[] }): { status: string; invoiceDue: boolean } {
  const stock = flow ? flow.lines.filter(l => l.kind === 'stock') : []
  const invoiceDue = stock.some(l => l.toInvoice - (l.ahead ?? 0) > 0.0001)
  if (!flow || !stock.length || !['Confirmed', 'Partly delivered', 'Delivered'].includes(status)) return { status, invoiceDue }
  const out = stock.some(l => l.delivered > 0.0001), left = stock.some(l => l.toDeliver + (l.onInvoice ?? 0) > 0.0001)
  if (!out) return { status, invoiceDue }
  if (left) return { status: status === 'Delivered' && !flow.actions.length ? status : 'Partly delivered', invoiceDue }
  return { status: 'Delivered', invoiceDue }
}

/** A document further down the chain whose postings belong to an order (UAT 11 Dec, 5c). */
export interface ChainDoc { id: string; no: string; kind: 'delivery' | 'invoice' | 'grn' | 'bill' | 'payment' }
/**
 * The documents that post for an order: its delivery notes and invoices (sales), or goods receipts and bills (purchase), and the
 * payments allocated to those invoices or bills, each once, in that order.
 */
export function chainPostingDocs(x: {
  deliveries?: { id: string; no: string }[]; invoices?: { id: string; no: string }[]
  grns?: { id: string; no: string }[]; bills?: { id: string; no: string }[]
  payments?: { id: string; no: string; allocations?: { docId: string }[] }[]
}): ChainDoc[] {
  const out: ChainDoc[] = [], seen = new Set<string>()
  const add = (kind: ChainDoc['kind'], ds?: { id: string; no: string }[]) => ds?.forEach(d => { if (d.id && !seen.has(d.id)) { seen.add(d.id); out.push({ id: d.id, no: d.no, kind }) } })
  add('delivery', x.deliveries); add('invoice', x.invoices); add('grn', x.grns); add('bill', x.bills)
  const owed = new Set([...(x.invoices ?? []), ...(x.bills ?? [])].map(d => d.id))
  add('payment', (x.payments ?? []).filter(p => (p.allocations ?? []).some(a => owed.has(a.docId))))
  return out
}

/** What an invoice raised from a sales order did (UAT 11 Dec, 5d). */
export interface InvoicedFacts {
  invNo: string; soNo: string
  /** the invoice total, when known */
  total?: number
  money: (n: number) => string
  /** stock units on the invoice that are still to go out on a delivery note */
  goodsToGo: number
  /** the invoice carries stock items */
  hasGoods: boolean
  /** goods on the order, not on this invoice, still to go out */
  deliverLeft: boolean
  /** delivered goods or services on the order still to invoice after this invoice */
  invoiceLeft: boolean
}
/**
 * The message after an invoice is raised from a sales order: its number and total, whether its goods went out already or still
 * have to, and what is left on the order. (It said "Stock stays reserved; send the delivery note" even when the invoice billed
 * goods that had already been delivered.) tr translates each sentence; {…} are filled in after.
 */
export function invoicedMessage(f: InvoicedFacts, tr: (s: string) => string = s => s): string {
  const fill = (s: string, v: Record<string, string>) => Object.entries(v).reduce((a, [k, x]) => a.split(`{${k}}`).join(x), tr(s))
  const out = [fill(f.total != null ? 'Tax invoice {inv} raised from {so} for {amount}.' : 'Tax invoice {inv} raised from {so}.', { inv: f.invNo, so: f.soNo, amount: f.total != null ? f.money(f.total) : '' })]
  if (f.goodsToGo > 0) out.push(tr('Its goods are still in the store: send the delivery note when they go out.'))
  else if (f.hasGoods) out.push(tr('It bills goods that were already delivered.'))
  else out.push(tr('It bills the service lines; nothing goes out on a delivery note.'))
  if (f.deliverLeft && f.invoiceLeft) out.push(tr('The rest of the order is still to deliver and invoice.'))
  else if (f.deliverLeft) out.push(tr('The rest of the order is still to deliver.'))
  else if (f.invoiceLeft) out.push(tr('The rest of the order is still to invoice.'))
  else out.push(tr('Nothing is left to invoice on the order.'))
  return out.join(' ')
}
