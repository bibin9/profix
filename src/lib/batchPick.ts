/* 27 Dec (client): the seller chooses the batch a line is sold from. What a form keeps of that choice, and how it follows the
 * line when its quantity or its store changes. The screens and what is sent to the server use the same rules. */

import { qtyInPacks } from './units'
import type { Item } from './types'

/** A batch a line is sold from. */
export interface OutBatch { batchNo: string; qty: number; expiryDate?: string | null
  /** what the store held of it when it was chosen, so a larger quantity takes no more than that */ has?: number
  /** the store it was chosen in: the choice does not follow the line to another store */ wh?: string }
/** A batch in a store, soonest to expire first (GET /stock/batches). */
export interface StockBatch { sku: string; wh: string; whName: string; batchNo: string; expiryDate: string | null; onHand: number; daysToExpiry: number | null; expired: boolean }

const r4 = (x: number) => Math.round(x * 10000) / 10000
export const sumOf = (p: readonly { qty: number }[]) => r4(p.reduce((t, b) => t + b.qty, 0))

/** The choice as it stands for the line now. A smaller quantity is taken off the last batch chosen; a larger one is added to the
 *  last batch as far as the store has it. What is not covered goes out nearest expiry first. */
export function fitPick(pick: readonly OutBatch[] | undefined, qty: number, wh?: string): OutBatch[] {
  let need = qty
  const out: OutBatch[] = []
  for (const b of pick ?? []) {
    if (b.wh && wh && b.wh !== wh) continue
    const q = Math.min(b.qty, need)
    if (q > 0) { out.push({ ...b, qty: r4(q) }); need = r4(need - q) }
  }
  const last = out[out.length - 1]
  if (last && need > 0) last.qty = r4(Math.min(last.qty + need, Math.max(last.has ?? 0, last.qty)))
  return out
}

/** Nearest expiry first, never an expired batch: what goes out for a quantity no batch was chosen for. */
export function nearestFirst(stock: readonly StockBatch[], qty: number, taken: readonly OutBatch[] = []): OutBatch[] {
  let need = qty
  const out: OutBatch[] = []
  for (const s of stock) {
    if (need <= 0) break
    if (s.expired) continue
    const q = Math.min(need, s.onHand - (taken.find(t => t.batchNo === s.batchNo)?.qty ?? 0))
    if (q > 0) { out.push({ batchNo: s.batchNo, qty: r4(q), expiryDate: s.expiryDate, has: s.onHand, wh: s.wh }); need = r4(need - q) }
  }
  return out
}

/** All of the line from one batch, as far as the store has it; what it lacks comes from the batches nearest their expiry. */
export function allFrom(stock: readonly StockBatch[], batchNo: string, qty: number): OutBatch[] {
  const s = stock.find(x => x.batchNo === batchNo)
  if (!s) return []
  const first: OutBatch = { batchNo, qty: r4(Math.min(qty, s.onHand)), expiryDate: s.expiryDate, has: s.onHand, wh: s.wh }
  return [first, ...nearestFirst(stock, r4(qty - first.qty), [first])]
}

/** The batches of a line as they are sent: the expiry goes with each so the draft shows it. */
const sent = (p: readonly OutBatch[]) => p.map(b => ({ batchNo: b.batchNo, qty: String(b.qty), ...(b.expiryDate ? { expiryDate: b.expiryDate } : {}) }))
/** On an order, an invoice or a delivery note typed line by line: kept with the line until its goods go out. */
export const pickBody = (l: { qty: number; batches?: readonly OutBatch[] }, wh?: string) => { const p = fitPick(l.batches, l.qty, wh); return p.length ? { batches: sent(p) } : {} }
/** With goods going out now: the batches named, and nearest expiry first for any quantity they do not cover. */
export const deliverBody = (l: { qty: number; batches?: readonly OutBatch[] }, wh?: string) => { const b = pickBody(l, wh); return 'batches' in b ? { ...b, restNearest: true } : {} }
/** The batches of several orders in one line of a pick list: "LATE × 5" and "LATE × 3, MID × 1" make "LATE × 8, MID × 1". */
export function joinBatches(said: string[]): string {
  const m = new Map<string, number>()
  for (const one of said.flatMap(s => s.split(', ')).filter(Boolean)) {
    const x = /^(.*) × ([\d.]+)$/.exec(one)
    m.set(x ? x[1]! : one, r4((m.get(x ? x[1]! : one) ?? 0) + (x ? Number(x[2]) : 0)))
  }
  return [...m].map(([no, qty]) => qty ? `${no} × ${qty}` : no).join(', ')
}
/** The same words in the item's packs: "LATE × 1 CTN 1 BOX (156 PCS), MID × 5 PCS". As they are for an item without packs. */
export const batchesInPacks = (said: string, it: Item | undefined): string => !it?.uoms?.length ? said
  : said.split(', ').map(s => { const x = /^(.*) × ([\d.]+)$/.exec(s); return x ? `${x[1]!} × ${qtyInPacks(it, Number(x[2]))}` : s }).join(', ')
/** Read back from the server. */
export const pickOf = (b: readonly { batchNo: string; qty: string | number; expiryDate?: string | null }[] | null | undefined): OutBatch[] | undefined =>
  b?.length ? b.map(x => ({ batchNo: x.batchNo, qty: Number(x.qty), ...(x.expiryDate ? { expiryDate: x.expiryDate } : {}) })) : undefined
