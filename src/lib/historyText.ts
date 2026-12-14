/**
 * Round 8: the history of a document ("who did what") in words, not stored codes: "Dispatched → Partly received",
 * "To warehouse:", "draft → open" read as "Draft → Open". Shared by the history of transfers, orders, invoices and every
 * other document.
 */

/** Field names said in words; any other camelCase or snake_case name is split into words. */
export const HISTORY_KEY: Record<string, string> = {
  poNo: 'PO number', soNo: 'Sales order number', invoiceNo: 'Invoice number', sku: 'Item', wh: 'Warehouse',
  toWh: 'To warehouse', fromWh: 'From warehouse', returnWh: 'Return warehouse', status: 'Status',
}
export function historyKey(k: string): string {
  return HISTORY_KEY[k] ?? k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, c => c.toUpperCase())
}

/** Fields whose value is a stored status code. */
export const isStatusKey = (k: string) => /^(status|state|stage)$/i.test(k) || /Status$/.test(k)

/** A stored status code as a word: "partly_received" is "Partly received", "draft" is "Draft"; anything that is not a
 *  plain code (a name, a number, a sentence) is left as it is. */
export function statusWord(v: string): string {
  if (!/^[a-z]+(?:[_-][a-z]+)*$/.test(v)) return v
  const s = v.replace(/[_-]/g, ' ')
  return s[0].toUpperCase() + s.slice(1)
}
