/**
 * UAT retest (button and status fixes): the small rules behind which button or line a document panel shows, kept here so
 * they can be tested without a screen. Each one answers "is this the valid next step now?" from the document's own facts.
 */
import type { Data, PurchaseOrder } from './types'
import { unbilledReceipts } from './accounting'
import type { SaleOrderId } from './docOrder'
import { poShownStatus, type PoShownStatus } from './postatus'
import { t as tx, tf } from './i18n'

/** The server's reason in the screen's language: "Posted to the books, so it is kept." and its undo step are two sentences. */
const POSTED = 'Posted to the books, so it is kept. '
/**
 * Why a record can't be deleted, in the screen's language. A reason with counts in it (round 2, 11 Dec: how many units of a
 * transfer are still on the move) comes as its English template and values, so the words translate and the figures stay.
 */
export function deleteReasonText(c: { reason: string | null; reasonKey?: string; reasonVars?: Record<string, string | number> }): string {
  if (c.reasonKey) return tf(c.reasonKey, c.reasonVars ?? {})
  const r = c.reason
  return !r ? '' : r.startsWith(POSTED) ? `${tx(POSTED.trim())} ${tx(r.slice(POSTED.length))}` : tx(r)
}

/** Each document once, by id (UAT retest 5b: the sales order's Amounts card listed the same invoice twice). */
export function uniqueById<T extends { id: string }>(xs: T[]): T[] {
  const seen = new Set<string>()
  return xs.filter(x => (seen.has(x.id) ? false : (seen.add(x.id), true)))
}

/**
 * A purchase order's units still to come in (ordered less received, never below zero) and received but not billed yet.
 * A cancelled or closed (fully received) order has nothing more to come.
 */
export function poUnitsLeft(d: Data, po: PurchaseOrder): { toCome: number; unbilled: number } {
  const toCome = po.cancelled || po.status === 'Received' ? 0 : po.lines.reduce((s, l) => s + Math.max(0, l.qty - l.received), 0)
  const unbilled = unbilledReceipts(d, po.id).reduce((s, r) => s + r.lines.reduce((t, l) => t + Math.max(0, l.qty), 0), 0)
  return { toCome, unbilled }
}

/** BR-95: the status words a purchase order shows, from its stored status and whether received goods are still to be billed. */
export function poStatusOf(d: Data, po: PurchaseOrder): PoShownStatus {
  return poShownStatus(po, unbilledReceipts(d, po.id).length > 0)
}

/** Nothing has come in on a live purchase order yet: its Receipt step reads "Not received yet", not "Partly received" (3c). */
export function poNothingReceived(po: Pick<PurchaseOrder, 'status' | 'cancelled' | 'lines'>): boolean {
  return !po.cancelled && po.status !== 'Received' && po.lines.every(l => !(l.received > 0))
}

type SoFlowLine = { kind: string; toDeliver: number; toInvoice: number; ahead?: number }
/**
 * The Proforma invoice is offered while something on the order is still to be invoiced (it asks for payment before the tax
 * invoice); once the order is fully invoiced the customer pays the invoice itself, so Proforma goes (UAT retest 3a).
 * Server: from the order's lines (left to invoice, or still to deliver and then invoice); demo: what is left to invoice.
 */
export function proformaOffered(o: { cancelled: boolean; undelivered: number; flow?: { lines: SoFlowLine[] }; leftToInvoice: number }): boolean {
  if (o.cancelled || o.undelivered <= 0) return false
  if (o.flow) return o.flow.lines.some(l => l.toInvoice > 0.0001 || l.toDeliver > 0.0001)
  return o.leftToInvoice > 0.0001
}

/** A sales order line that goes out on a delivery note: a stock item. Services and non-stock items have no delivered count (5a). */
export function deliversGoods(flowKind: string | undefined, itemKind: string | undefined): boolean {
  if (flowKind) return flowKind === 'stock'
  return itemKind !== 'service' && itemKind !== 'nonstock'
}

/**
 * The invoice panel's "Next: record what the customer signed for": only while goods delivered on the invoice are still to be
 * signed for (3b). It goes as soon as the delivery receipt covers them.
 */
export function receiptStillDue(detail: { actions: string[]; lines: { toReceive: string | number }[] } | null | undefined): boolean {
  return !!detail && detail.actions.includes('delivery_receipt') && detail.lines.some(l => Number(l.toReceive) > 0.0001)
}

/**
 * Round 2 (sales screens): the invoice panel's one next step, so the stepper's "Next:" line and the footer's primary button
 * always name the same step. Goods still in the warehouse go out first, then the money. The customer's delivery receipt is
 * an optional step, so it is the next step only when there is no payment for this user to take (paid, or not theirs to take).
 */
export type InvoiceStep = 'deliver' | 'pay' | 'receipt'
export function invoiceNextStep(f: { awaitingDelivery: boolean; canPay: boolean; receiptDue: boolean; /** Workflow Studio 2A: the goods wait for the payment */ payHold?: boolean }): InvoiceStep | undefined {
  if (f.awaitingDelivery && !f.payHold) return 'deliver'
  if (f.canPay) return 'pay'
  if (f.receiptDue) return 'receipt'
  return undefined
}

/**
 * Round 2: the lines of a new invoice that ask for more than the warehouse has free, where stock may not go negative (the
 * server refuses such an invoice). The same test as the "short for delivery" note under each line. Services and non-stock
 * items are never short, and nothing is short before a warehouse is chosen.
 */
export function shortStockLines<L extends { sku: string; qty: number }>(lines: L[], o: { wh: string; negativeStock: 'block' | 'allow'; isStock: (sku: string) => boolean; avail: (sku: string) => number }): L[] {
  if (!o.wh || o.negativeStock === 'allow') return []
  return lines.filter(l => !!l.sku && l.qty > 0 && o.isStock(l.sku) && l.qty > o.avail(l.sku))
}

/**
 * Round 3: the lines of a new sales invoice with a unit price of 0, numbered as the form shows them (1 is the first line). A
 * price of 0 may be meant (a free sample), so posting only asks once; it is never blocked. Blank lines are left out.
 */
export function zeroPriceLines<L extends { sku: string; qty: number; amount?: number; disc?: number }>(lines: L[]): { no: number; sku: string }[] {
  // round 8: a line whose discount takes its price to 0 (100% off) is a line at 0 too
  return lines.map((l, i) => ({ l, no: i + 1 })).filter(({ l }) => !!l.sku && l.qty > 0 && !((l.amount ?? 0) * (1 - (l.disc ?? 0) / 100) > 0)).map(({ l, no }) => ({ no, sku: l.sku }))
}
/** The warning beside Post for those lines, as its English template and values ("Line 2 (LED-24) has a price of 0. Post anyway?"). */
export function zeroPriceWarning(z: { no: number; sku: string }[]): { key: string; vars: { lines: string } } | null {
  if (!z.length) return null
  const lines = z.map(x => `${x.no} (${x.sku})`).join(', ')
  return { key: z.length === 1 ? 'Line {lines} has a price of 0. Post anyway?' : 'Lines {lines} have a price of 0. Post anyway?', vars: { lines } }
}

/**
 * A payment out of a bank or cash account (UAT retest 2): the account's balance now and after the payment, and whether the
 * payment takes it below zero. Overdrafts can be right, so this only warns; the user confirms in the same panel.
 */
export function bankAfterPayment(before: number, amount: number): { before: number; after: number; overdrawn: boolean } {
  const r2 = (n: number) => Math.round(n * 100) / 100
  const after = r2(before - (amount > 0 ? amount : 0))
  return { before: r2(before), after, overdrawn: amount > 0 && after < -0.004 }
}

/**
 * A panel footer on a phone (UAT retest 7): the valid next steps stay in view with at most one more action; the rest go under
 * More, so every button can be reached without scrolling sideways. On a computer `max` steps show in all.
 */
export function footRoom(phone: boolean, max: number, first: number, rest: number): number {
  return Math.min(rest, Math.max(0, (phone ? Math.min(max, 2) : max) - first))
}

/** The hint beside Attach files while nothing is chosen. A purchase order or supplier bill (round 2, 11 Dec) names the supplier's
 *  quotation or invoice, not the customer's LPO, which is a sales document. */
export function pendingHint(side: 'sell' | 'buy' | 'bill' | 'party' | 'stock' | 'books'): string {
  // round 8: a supplier bill names the supplier's own invoice, whose number goes in Supplier invoice no.
  if (side === 'bill') return "Optional: a scan of the supplier's invoice with the number above, or a signed delivery note. Uploaded when you save."
  // BRD v1.3, BR-79: the documents dropbox on new masters, stock documents and finance vouchers too
  if (side === 'party') return 'Optional: the trade licence, credit terms form or other papers. Uploaded when you save.'
  if (side === 'stock') return 'Optional: a signed note, delivery papers or photos. Uploaded when you save.'
  if (side === 'books') return 'Optional: the bank slip, cheque copy or supporting papers. Uploaded when you save.'
  return side === 'buy' ? "Optional: the supplier's quotation or invoice, or a signed note. Uploaded when you save."
    : "Optional: the customer's LPO, a supplier's invoice or a signed note. Uploaded when you save."
}

/**
 * Round 3 (UAT retest): the lines of a new stock transfer that ask for more than the From warehouse has free. A transfer
 * never takes stock below zero (dispatchTransfer and the server refuse it whatever the negative-stock setting), so this is
 * shortStockLines with stock blocked, and each short line carries what is available so the form can say it.
 */
export function transferShortLines<L extends { sku: string; qty: number }>(lines: L[], fromWh: string, o: { isStock: (sku: string) => boolean; avail: (sku: string) => number }): (L & { avail: number })[] {
  return shortStockLines(lines, { wh: fromWh, negativeStock: 'block', isStock: o.isStock, avail: o.avail }).map(l => ({ ...l, avail: o.avail(l.sku) }))
}

/**
 * Round 3 (UAT retest): the To warehouse a new transfer starts with. When only one warehouse other than From is open to the
 * user, in the company or in the branch they are working in, it is the only place the stock can go, so it is chosen; with
 * more than one it stays empty for the user to choose. Never the From warehouse.
 */
export function defaultTransferTo(whs: { id: string; branchId: string }[], fromWh: string, branch = 'all'): string {
  const others = whs.filter(w => w.id !== fromWh)
  if (others.length === 1) return others[0].id
  if (branch !== 'all') { const inBranch = others.filter(w => w.branchId === branch); if (inBranch.length === 1) return inBranch[0].id }
  return ''
}

/**
 * Round 9 (UAT retest): the sales order footer's primary step, the same step the stepper's "Next:" line names. An invoice
 * raised and waiting for its delivery note comes first; then goods that went out and are not invoiced yet (Invoice delivered
 * goods), so "Deliver the rest" is never primary while the stepper says Invoice; then the delivery note while goods are left
 * to go out; then the invoice. Each flag is true only while its button shows, so a step that is not offered is never primary.
 * Workflow Studio 2A: where the company chose its own order of documents, its standard step comes first while it is offered.
 */
export type SoPrimary = 'pending-dn' | 'deliver' | 'invoice' | 'together'
export function soPrimaryStep(f: { pendingDn: boolean; deliver: boolean; invoice: boolean; deliveredNotInvoiced: boolean; together?: boolean; standard?: SaleOrderId }): SoPrimary | undefined {
  if (f.pendingDn) return 'pending-dn'
  if (f.invoice && f.deliveredNotInvoiced) return 'invoice'
  if (f.standard === 'together' && f.together) return 'together'
  if ((f.standard === 'invoice_first' || f.standard === 'pay_first') && f.invoice) return 'invoice'
  if (f.deliver) return 'deliver'
  if (f.invoice) return 'invoice'
  if (f.standard && f.together) return 'together'
  return undefined
}

/**
 * Round 6: the sales order footer's "Create invoice" (server flow: order, then delivery note, then invoice). It shows only
 * when invoicing is the valid next step: goods went out and are not invoiced yet, or nothing on the order is left to go out
 * on a delivery note (a service or non-stock order, or the service lines once every good has gone). Before anything is
 * delivered on an order with goods, the next steps are Create delivery note and Deliver and invoice together; service lines
 * on such an order can still be invoiced by entering their quantities under This time.
 */
export function soInvoiceInFooter(flow: { actions: string[]; lines: SoFlowLine[] }): boolean {
  if (!flow.actions.includes('invoice')) return false
  const stock = flow.lines.filter(l => l.kind === 'stock')
  if (stock.some(l => l.toInvoice > 0.0001)) return true
  return !stock.some(l => l.toDeliver > 0.0001)
}

/**
 * Round 6: how many delivery notes the books hold, for the Delivery Note card on All Transactions (the other cards show
 * their count). Each note once: those listed on the sales orders and those that took an invoice's goods out (issueDocs
 * holds the note's id and number in turn).
 */
export function deliveryNoteCount(d: { salesOrders: { serverDeliveries?: { event: { id: string } }[] }[]; invoices: { issueDocs?: string[] }[] }): number {
  const ids = new Set<string>()
  for (const so of d.salesOrders) for (const x of so.serverDeliveries ?? []) ids.add(x.event.id)
  for (const inv of d.invoices) (inv.issueDocs ?? []).forEach((v, i) => { if (i % 2 === 0) ids.add(v) })
  return ids.size
}

/**
 * Round 6: a "Can't delete" note names its linked records itself only while there are at most this many; with more it gives
 * the reason and how many records are linked, and Show list opens the full list (nothing is left out, it is one click away).
 */
export const DELETE_NOTE_NAMES = 2
export const deleteNoteListed = (blockers: number) => blockers > DELETE_NOTE_NAMES

/** BR-109: what of a transfer line is still on the move: sent, less received, less returned to the sender, less written off. */
export const transferLeft = (l: { qty: number; received: number; returned?: number; writtenOff?: number }) => l.qty - l.received - (l.returned ?? 0) - (l.writtenOff ?? 0)
