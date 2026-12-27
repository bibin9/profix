import type { Data } from './types'
import type { BooksWithout } from './server'
import { round2 } from './util'

/**
 * Amending a posted document reverses it and posts the changed one in one step. Its form must therefore see the books as
 * they stand once the old posting is out of the way: the invoice a receipt settled is due again, the order lines a bill
 * covered are still to bill, and the goods an invoice or delivery note sent are back in stock. Without this, amending a
 * document that used up what it was made from (the usual case) opened a form with nothing left to pick.
 */
export function asReversed(d: Data, a: { type: string; id: string }, payload: Record<string, unknown>, /** what it was made from, as the server gives it once the posting is reversed (27 Dec) */ without?: BooksWithout | null): Data {
  const as = <T extends { id: string }>(rows: T[], now: T[] | undefined): T[] => now?.length ? [...rows.map(x => now.find(y => y.id === x.id) ?? x), ...now.filter(y => !rows.some(x => x.id === y.id))] : rows
  const n = (v: unknown) => Number(v ?? 0) || 0
  const rows = (k: string) => (Array.isArray(payload[k]) ? payload[k] : []) as Record<string, unknown>[]
  if (a.type === 'customer_receipt' || a.type === 'supplier_payment') {
    const key = a.type === 'customer_receipt' ? 'invoiceId' : 'billId'
    const back = new Map<string, number>()
    for (const x of rows('allocations')) back.set(String(x[key]), (back.get(String(x[key])) ?? 0) + n(x.amount))
    const free = <T extends { id: string; paid: number }>(x: T): T => back.has(x.id) ? { ...x, paid: Math.max(0, round2(x.paid - back.get(x.id)!)) } : x
    return a.type === 'customer_receipt' ? { ...d, invoices: d.invoices.map(free) } : { ...d, bills: d.bills.map(free) }
  }
  if (a.type === 'purchase_bill') {
    const poId = typeof payload.poId === 'string' ? payload.poId : ''
    const billed = billedLines(payload)
    // one bill over several orders: each order as the server gives it without the bill
    if (!poId) d = { ...d, pos: as(d.pos, without?.pos) }
    return { ...d, bills: d.bills.filter(b => b.id !== a.id), ...(d.grns ? { grns: as(d.grns, without?.grns) } : {}), pos: d.pos.map(p => {
      if (p.id !== poId) return p
      const free: { sku: string; qty: number }[] = []
      const lines = p.lines.map((l, i) => {
        const q = billed.get(i + 1) ?? 0
        if (!q) return l
        // what was billed before it arrived goes back to "can still be billed ahead"; the rest is received and to bill again
        const ahead = Math.min(q, l.transitQty ?? 0)
        if (q > ahead) free.push({ sku: l.sku, qty: q - ahead })
        return { ...l, ...(l.billed !== undefined ? { billed: Math.max(0, l.billed - q) } : {}), ...(ahead ? { transitQty: (l.transitQty ?? 0) - ahead } : {}) }
      })
      return { ...p, lines, receipts: free.length ? [...p.receipts, { id: `${p.id}-amend`, no: `${p.no} received`, date: p.date, lines: free, wh: p.wh } as (typeof p.receipts)[number]] : p.receipts }
    }) }
  }
  if (a.type === 'sales_invoice' || a.type === 'delivery_note') {
    // the goods left on the document itself, or on the delivery note posted with the invoice
    const inv = a.type === 'sales_invoice' ? d.invoices.find(i => i.id === a.id) : undefined
    const out = new Set([a.id, ...(inv?.issueDocs ?? [])])
    const sent = payload.deliver === true || a.type === 'delivery_note'
    return { ...d, salesOrders: as(d.salesOrders, without?.salesOrders), invoices: d.invoices.filter(i => i.id !== a.id), movements: sent ? d.movements.filter(m => !out.has(m.docId)) : d.movements }
  }
  if (a.type === 'goods_receipt') return { ...d, pos: as(d.pos, without?.pos), ...(d.grns ? { grns: d.grns.filter(g => g.id !== a.id) } : {}) }
  return d
}

/** Quantity per order line (by its number) that a bill made from a purchase order covered. */
export function billedLines(payload: Record<string, unknown>): Map<number, number> {
  const out = new Map<number, number>()
  for (const l of (Array.isArray(payload.lines) ? payload.lines : []) as Record<string, unknown>[]) {
    if (l.poLineNo != null) out.set(Number(l.poLineNo), (out.get(Number(l.poLineNo)) ?? 0) + (Number(l.qty) || 0))
  }
  return out
}
