/**
 * Round 8: the salesman on the quotation form is said in words, "Not tagged" when there is none, so an empty choice is never
 * mistaken for one that was missed. (The sales order and invoice forms already offer Not tagged as the Salesman choice.)
 */
export interface Said { key: string; vars?: Record<string, string> }
/** The quotation form has no salesman of its own: it shows the customer's salesman, or Not tagged. */
export function quoteSalesman(customersOwn: string | undefined, hasCustomer: boolean): Said {
  if (!hasCustomer) return { key: 'Not tagged until you pick the customer.' }
  return customersOwn ? { key: "{name}, the customer's salesman", vars: { name: customersOwn } } : { key: 'Not tagged: the customer has no salesman.' }
}
