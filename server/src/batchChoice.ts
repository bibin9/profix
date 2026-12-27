import { D, Decimal } from './money.js'
import type { Tx } from './db.js'
import { badRequest, conflict } from './access.js'
import { batchInfo, today, type BatchOut } from './stock.js'

/*
 * 27 Dec (client): the batch a sale is made from is chosen by the seller. The choice stays with the order line (or with the
 * line of an invoice whose goods follow) and exactly those batches go out with its delivery notes. What the choice does not
 * cover goes out nearest expiry first, as a line without a choice always did. A chosen batch that no longer has the stock is
 * said by name; it is never quietly replaced by another.
 */

/** A batch of a line as it is kept: its number, how much, and the day it expires (to show it). */
export interface KeptBatch { batchNo: string; qty: string; expiryDate?: string | null }

/** The choice typed on a sale, checked against the item and its batches; null when none was made. */
export async function checkedChoice(tx: Tx, companyId: string, sku: string, qty: Decimal, batches: BatchOut[] | undefined): Promise<KeptBatch[] | null> {
  if (!batches?.length) return null
  if (!(await batchInfo(tx, companyId, sku)).tracked) throw badRequest(`${sku} is not tracked by batch.`)
  const known = new Map((await tx.query<{ no: string; expiry: string | null }>(`SELECT batch_no AS no, to_char(expiry_date,'YYYY-MM-DD') AS expiry FROM item_batch WHERE company_id=$1 AND sku=$2 AND batch_no = ANY($3)`,
    [companyId, sku, batches.map(b => b.batchNo)])).rows.map(r => [r.no, r.expiry]))
  const seen = new Set<string>()
  let sum = D(0)
  const out = batches.map(b => {
    if (seen.has(b.batchNo)) throw badRequest(`${sku}: batch ${b.batchNo} is listed twice.`)
    seen.add(b.batchNo)
    const expiry = known.get(b.batchNo)
    if (expiry === undefined) throw badRequest(`${sku} has no batch ${b.batchNo}.`)
    if (expiry && expiry <= today()) throw conflict(`${sku}: batch ${b.batchNo} expired on ${expiry} and cannot be sold. Choose another batch.`)
    sum = sum.plus(b.qty)
    return { batchNo: b.batchNo, qty: b.qty.toFixed(4), expiryDate: expiry }
  })
  if (sum.gt(qty)) throw badRequest(`${sku}: the batches add up to ${sum.toFixed()}, but the line is ${qty.toFixed()}.`)
  return out
}

/** The batches that went out, as the delivery note keeps them: one entry a batch, also where it was taken in two parts. */
export function keptBatches(out: { batchNo: string; qty: Decimal; expiryDate: string | null }[]): string | null {
  const m = new Map<string, { batchNo: string; qty: Decimal; expiryDate: string | null }>()
  for (const b of out) { const had = m.get(b.batchNo); if (had) had.qty = had.qty.plus(b.qty); else m.set(b.batchNo, { ...b }) }
  return m.size ? JSON.stringify([...m.values()].map(b => ({ ...b, qty: b.qty.toFixed(4) }))) : null
}

const gone = async (tx: Tx, sql: string, args: unknown[]) => new Map((await tx.query<{ no: string; qty: string }>(
  `SELECT b->>'batchNo' AS no, sum((b->>'qty')::numeric) AS qty FROM (${sql}) x, jsonb_array_elements(x.batches) b GROUP BY 1`, args)).rows.map(r => [r.no, D(r.qty)]))
/** Already gone out for an order line: on the order's own delivery notes, and on those of the invoices raised from it. */
export const goneForOrder = (tx: Tx, companyId: string, soId: string, lineNo: number) => gone(tx,
  `SELECT dl.batches FROM delivery_note_line dl JOIN delivery_note d ON d.company_id=dl.company_id AND d.id=dl.delivery_id
    WHERE dl.company_id=$1 AND (dl.so_id=$2 OR (dl.so_id IS NULL AND d.so_id=$2)) AND dl.so_line_no=$3 AND dl.batches IS NOT NULL
   UNION ALL
   SELECT dl.batches FROM sales_invoice_line il JOIN sales_invoice v ON v.company_id=il.company_id AND v.id=il.invoice_id
     JOIN delivery_note d ON d.company_id=v.company_id AND d.invoice_id=v.id JOIN delivery_note_line dl ON dl.company_id=d.company_id AND dl.delivery_id=d.id AND dl.invoice_line_no=il.line_no
    WHERE il.company_id=$1 AND (il.so_id=$2 OR (il.so_id IS NULL AND v.so_id=$2)) AND il.so_line_no=$3 AND dl.batches IS NOT NULL`, [companyId, soId, lineNo])
/** Already gone out for an invoice line, on the invoice's own delivery notes. */
export const goneForInvoice = (tx: Tx, companyId: string, invoiceId: string, lineNo: number) => gone(tx,
  `SELECT dl.batches FROM delivery_note d JOIN delivery_note_line dl ON dl.company_id=d.company_id AND dl.delivery_id=d.id
    WHERE d.company_id=$1 AND d.invoice_id=$2 AND dl.invoice_line_no=$3 AND dl.batches IS NOT NULL`, [companyId, invoiceId, lineNo])

/**
 * The batches a delivery takes when none were named with it: what is left of the choice made on the sale, then, for the
 * quantity the choice does not cover, the batches nearest their expiry. Undefined where there is no choice: the stock
 * engine then takes the nearest expiry by itself.
 */
export async function plannedBatches(tx: Tx, companyId: string, l: { sku: string; wh: string; whName: string; take: Decimal; date: string; choice: KeptBatch[] | null | undefined; gone: () => Promise<Map<string, Decimal>> }): Promise<BatchOut[] | undefined> {
  if (!l.choice?.length || !(await batchInfo(tx, companyId, l.sku)).tracked) return undefined
  const out = await l.gone()
  const stock = (await tx.query<{ no: string; qty: string; expiry: string | null }>(
    `SELECT s.batch_no AS no, s.on_hand AS qty, to_char(b.expiry_date,'YYYY-MM-DD') AS expiry FROM stock_batch s JOIN item_batch b ON b.company_id=s.company_id AND b.sku=s.sku AND b.batch_no=s.batch_no
      WHERE s.company_id=$1 AND s.sku=$2 AND s.wh=$3 AND s.on_hand > 0 ORDER BY b.expiry_date NULLS LAST, s.batch_no`, [companyId, l.sku, l.wh])).rows
  const plan = new Map<string, Decimal>()
  let need = l.take
  for (const c of l.choice) {
    const q = Decimal.min(need, Decimal.max(D(c.qty).minus(out.get(c.batchNo) ?? 0), 0))
    if (q.lte(0)) continue
    const s = stock.find(x => x.no === c.batchNo)
    if (D(s?.qty).lt(q)) throw conflict(`${l.sku}: batch ${c.batchNo} was chosen for this sale and has ${s ? `only ${D(s.qty).toFixed()}` : 'nothing'} left in ${l.whName}; ${q.toFixed()} needed. Choose another batch for it.`)
    if (s!.expiry && s!.expiry <= l.date) throw conflict(`${l.sku}: batch ${c.batchNo} was chosen for this sale and expired on ${s!.expiry}. Choose another batch for it.`)
    plan.set(c.batchNo, q); need = need.minus(q)
  }
  if (!plan.size) return undefined
  for (const s of stock) {
    if (need.lte(0)) break
    if (s.expiry && s.expiry <= l.date) continue
    const q = Decimal.min(need, D(s.qty).minus(plan.get(s.no) ?? 0))
    if (q.gt(0)) { plan.set(s.no, (plan.get(s.no) ?? D(0)).plus(q)); need = need.minus(q) }
  }
  // not enough in all the batches together: the stock engine says so in its own words
  return need.gt(0) ? undefined : [...plan].map(([batchNo, qty]) => ({ batchNo, qty }))
}

/** What is left of a choice after the delivery notes that already took from it (null: no choice, or all of it is out). */
async function restOf(choice: KeptBatch[], gone: Promise<Map<string, Decimal>>): Promise<KeptBatch[] | null> {
  const out = await gone
  const left = choice.map(c => ({ ...c, qty: Decimal.max(D(c.qty).minus(out.get(c.batchNo) ?? 0), 0) })).filter(c => c.qty.gt(0))
  return left.length ? left.map(c => ({ ...c, qty: c.qty.toFixed(4) })) : null
}
/** The order lines with a choice say what of it is still to go out (batchLeft), for the delivery's own form. */
export async function withOrderLeft<T extends { lineNo: number; toDeliver: string; delivered: string; batchChoice?: KeptBatch[] | null; batchLeft?: KeptBatch[] | null }>(tx: Tx, companyId: string, soId: string, lines: T[]): Promise<T[]> {
  // nothing to ask where all of the line is out, or none of it
  for (const l of lines) if (l.batchChoice?.length && D(l.toDeliver).gt(0)) l.batchLeft = D(l.delivered).gt(0) ? await restOf(l.batchChoice, goneForOrder(tx, companyId, soId, l.lineNo)) : l.batchChoice
  return lines
}
/** The same for an invoice whose goods follow: the choice made on it, or on the order it bills. */
export async function withInvoiceLeft<T extends { lineNo: number; toDeliver: string; soId?: string | null; soLineNo?: number | null; batchChoice?: KeptBatch[] | null; batchLeft?: KeptBatch[] | null }>(tx: Tx, companyId: string, invoiceId: string, lines: T[]): Promise<T[]> {
  for (const l of lines) {
    if (!D(l.toDeliver).gt(0)) continue
    if (l.batchChoice?.length) { l.batchLeft = await restOf(l.batchChoice, goneForInvoice(tx, companyId, invoiceId, l.lineNo)); continue }
    if (!l.soId || !l.soLineNo) continue
    const c = await orderChoice(tx, companyId, l.soId, l.soLineNo)
    if (c?.length) l.batchLeft = await restOf(c, goneForOrder(tx, companyId, l.soId, l.soLineNo))
  }
  return lines
}
/** The batches chosen on an order line. */
export const orderChoice = async (tx: Tx, companyId: string, soId: string, lineNo: number) =>
  (await tx.query<{ c: KeptBatch[] | null }>(`SELECT batch_choice AS c FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [companyId, soId, lineNo])).rows[0]?.c
/** Batches named with a delivery for part of its quantity (restNearest): the rest goes out nearest expiry first. */
export const namedThenNearest = (tx: Tx, companyId: string, l: { sku: string; wh: string; whName: string; take: Decimal; date: string }, batches: BatchOut[]) =>
  plannedBatches(tx, companyId, { ...l, choice: batches.map(b => ({ batchNo: b.batchNo, qty: b.qty.toFixed(4) })), gone: async () => new Map() })
