import type { LeadStage, Party } from './types'

/**
 * Round 8: the one rule for a customer's stage, used by the Customers list and its stage counters, the customer
 * pickers on new documents, the customer's panel and its 360 profile, so they always say the same thing.
 *
 * - Inactive stays Inactive.
 * - A Lead or Qualified customer who has been sold to (a sales order or an invoice) is a Customer, as the server
 *   already records when such a document is posted.
 * - Otherwise the stage on the record; a record with none is a Customer (the server's own default).
 *
 * Only what is shown follows this rule; the stored stage is never rewritten.
 */
export function customerStage(p: Pick<Party, 'stage'> | undefined | null, soldTo = false): LeadStage {
  const s = p?.stage
  if (s === 'Inactive') return 'Inactive'
  if ((s === 'Lead' || s === 'Qualified') && soldTo) return 'Customer'
  return s ?? 'Customer'
}

/** Customers with a sales order or an invoice, worked out once for a list. */
export function soldToSet(d: { salesOrders?: { customerId: string }[]; invoices?: { customerId: string }[] }): Set<string> {
  const out = new Set<string>()
  for (const x of d.salesOrders ?? []) out.add(x.customerId)
  for (const x of d.invoices ?? []) out.add(x.customerId)
  return out
}

/** The stage of every customer in the data, by id, by the rule above. */
export function stagesOf(d: { customers: Pick<Party, 'id' | 'stage'>[]; salesOrders?: { customerId: string }[]; invoices?: { customerId: string }[] }): Map<string, LeadStage> {
  const sold = soldToSet(d)
  return new Map(d.customers.map(c => [c.id, customerStage(c, sold.has(c.id))]))
}

/** The stage a new customer starts at when made from the customer form: a Customer, as the server stores one sent
 *  without a stage. Leads come from CRM (or are moved back to Lead on purpose). */
export const NEW_CUSTOMER_STAGE: LeadStage = 'Customer'

/** What a customer picker shows after the name: nothing for a customer, the stage in brackets otherwise. */
export const stageNote = (stage: LeadStage, label: (s: string) => string = s => s) => stage === 'Customer' ? '' : ` (${label(stage)})`
