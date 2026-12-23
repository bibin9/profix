import type { Data, PurchaseOrder, SalesOrder } from './types'

/**
 * Workflow Studio 2A: the order the documents of a sale or a purchase come in, chosen for the company or a branch in
 * Process Setup. An order that follows the usual one (delivery note, then invoice, or both together; goods receipt, then
 * bill) carries nothing, so its screens stay exactly as they were. The server decides; these only say what to show.
 */
export type SaleOrderId = 'delivery_first' | 'together' | 'invoice_first' | 'pay_first'
export type BuyOrderId = 'receipt_first' | 'bill_first'
export const SALE_USUAL: SaleOrderId[] = ['delivery_first', 'together']
export const BUY_USUAL: BuyOrderId[] = ['receipt_first']

/** May this sales order be invoiced before its goods go out? */
export const invoicesFirst = (so: Pick<SalesOrder, 'saleOrder'> | undefined) => !!so?.saleOrder?.some(x => x === 'invoice_first' || x === 'pay_first')
/** The standard order of this sale's documents, where the company chose one. */
export const saleStandard = (so: Pick<SalesOrder, 'saleOrder'> | undefined): SaleOrderId | undefined => so?.saleOrder?.[0]

/** May the supplier's bill come before this purchase order's goods? */
export const billsFirst = (po: Pick<PurchaseOrder, 'buyOrder'> | undefined) => !!po?.buyOrder?.includes('bill_first')
/** ... and only then: its goods wait for the bill. */
export const billsOnlyFirst = (po: Pick<PurchaseOrder, 'buyOrder'> | undefined) => billsFirst(po) && !po!.buyOrder!.includes('receipt_first')
/** What may come in now on a purchase order line: what is left, or only what is billed and on its way where the bill comes first. */
export const receivableNow = (po: Pick<PurchaseOrder, 'buyOrder'>, l: { qty: number; received: number; transitQty?: number }) => {
  const left = Math.max(0, l.qty - l.received)
  return billsOnlyFirst(po) ? Math.min(left, l.transitQty ?? 0) : left
}

/** The orders in force now at each branch that chose its own (the server sends them with the company). */
export interface BranchOrders { sale: Record<string, SaleOrderId[]>; buy: Record<string, BuyOrderId[]> }
/** May goods leave this branch on a delivery note alone, before any invoice? */
export const deliversAlone = (d: Pick<Data, 'company'>, branchId: string | undefined) => (d.company.docOrders?.sale[branchId ?? ''] ?? SALE_USUAL).includes('delivery_first')
/** May goods come into this branch before the supplier's bill? */
export const receivesAlone = (d: Pick<Data, 'company'>, branchId: string | undefined) => (d.company.docOrders?.buy[branchId ?? ''] ?? BUY_USUAL).includes('receipt_first')
/** The same for any of the branches a user has: is the button worth showing at all? */
export const anyBranch = (d: Pick<Data, 'company' | 'branches'>, mine: 'all' | readonly string[], may: (d: Pick<Data, 'company'>, branchId: string) => boolean) =>
  !d.branches.length || d.branches.some(b => (mine === 'all' || mine.includes(b.id)) && may(d, b.id))

/**
 * Process Setup: the standard order and the others allowed, as one list with the standard first. Payment before delivery
 * stands alone: mixed with another order the goods could go out unpaid.
 */
export function chooseStandard<T extends string>(list: readonly T[], std: T, keepOthers = true): T[] {
  if (std === 'pay_first') return [std]
  return [std, ...(keepOthers ? list.filter(x => x !== std && x !== 'pay_first') : [])]
}
export function toggleAlso<T extends string>(list: readonly T[], id: T, on: boolean): T[] {
  if (id === list[0] || id === 'pay_first') return [...list]
  const rest = list.filter(x => x !== id)
  return on ? [...rest, id] : rest
}
