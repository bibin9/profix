import type { PurchaseOrder, SalesOrder } from './types'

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
