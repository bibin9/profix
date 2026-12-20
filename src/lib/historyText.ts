/**
 * Round 8: the history of a document ("who did what") in words, not stored codes: "Dispatched → Partly received",
 * "To warehouse:", "draft → open" read as "Draft → Open". Shared by the history of transfers, orders, invoices and every
 * other document.
 */
import { tStatus } from './i18n'
import { statusCase } from './itemChecks'
import { fmtAED } from './util'

/** Field names said in words; any other camelCase or snake_case name is split into words. */
export const HISTORY_KEY: Record<string, string> = {
  poNo: 'PO number', soNo: 'Sales order number', invoiceNo: 'Invoice number', sku: 'Item', wh: 'Warehouse',
  toWh: 'To warehouse', fromWh: 'From warehouse', returnWh: 'Return warehouse', status: 'Status',
  // round 10 (UAT retest): the purchase order's history read "Supplier invoice no" in English on Arabic screens
  supplierInvoiceNo: 'Supplier invoice no.', supplierRef: 'Supplier invoice no.',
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

/* Round 9 (UAT retest): a transfer's history uses the status words of its badge ("Partially received", not "Partly
 * received"), and its value is shown as money ("AED 24.35", not "24.35"). Display only: what is stored is unchanged. */

/** A transfer's stored status code and the status its badge shows (lib/server's TR_STATUS). */
const TRANSFER_STATUS: Record<string, string> = { draft: 'Draft', dispatched: 'In Transit', partly_received: 'Partially Received', received: 'Received', cancelled: 'Cancelled' }
/** A stored status code in a history row of a `kind` document, in the reader's language. A transfer's reads as its badge
 *  does (StatusBadge: the Arabic status, else the English in sentence case); any other document as before. */
export function historyStatus(kind: string | undefined, v: string): string {
  // BRD 20 Dec: a submitted quotation reads as its badge does, Ready to send
  const badge = kind === 'transfer' ? TRANSFER_STATUS[v] : kind === 'quotation' && v === 'ready' ? 'Ready to send' : undefined
  if (!badge) return tStatus(statusWord(v))
  const shown = tStatus(badge)
  return shown === badge ? statusCase(badge) : shown
}
/** Fields of a history row that hold an amount in the company's currency. */
const MONEY: Record<string, string[]> = { transfer: ['value'] }
/** A history value as shown: an amount field of the document as money, anything else as it is. */
export function historyMoney(kind: string | undefined, k: string, v: unknown): unknown {
  if (!kind || !MONEY[kind]?.includes(k) || v == null || v === '' || typeof v === 'object') return v
  const n = Number(v)
  return Number.isFinite(n) ? fmtAED(n) : v
}
