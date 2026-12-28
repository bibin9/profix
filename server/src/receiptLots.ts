import type { Tx } from './db.js'
import { Decimal } from 'decimal.js'

/** One batch a goods receipt line came in with. */
export interface ReceivedLot { batchNo: string; qty: string; mfgDate: string | null; expiryDate: string | null }

/** What moved the goods of a document: a receipt or a bill brings them in, a sales return back in, a purchase return out. */
export type LotKind = 'receipt' | 'return_in' | 'return_out'

/** The batches each document moved, oldest movement first: document, then item. A goods receipt's, or a bill's own, unless told otherwise. */
export async function receiptMoves(tx: Tx, companyId: string, docIds: string[], kind: LotKind = 'receipt'): Promise<Map<string, ReceivedLot[]>> {
  const out = new Map<string, ReceivedLot[]>()
  if (!docIds.length) return out
  const rows = (await tx.query<ReceivedLot & { doc: string; sku: string }>(
    `SELECT m.doc_id AS doc, m.sku, m.batch_no AS "batchNo", m.qty_in + m.qty_out AS qty, to_char(b.mfg_date,'YYYY-MM-DD') AS "mfgDate", to_char(b.expiry_date,'YYYY-MM-DD') AS "expiryDate"
       FROM stock_move m LEFT JOIN item_batch b ON b.company_id=m.company_id AND b.sku=m.sku AND b.batch_no=m.batch_no
      WHERE m.company_id=$1 AND m.doc_id = ANY($2) AND m.kind=$3 AND m.batch_no IS NOT NULL ORDER BY m.id`, [companyId, docIds, kind])).rows
  for (const { doc, sku, ...lot } of rows) { const k = `${doc}|${sku}`; out.set(k, [...(out.get(k) ?? []), lot]) }
  return out
}

/**
 * Which batches came on which line, for lines of one item. Each line was posted with its batches one after another, so a run
 * of movements that adds up to a line's quantity is that line's. Null when they do not fit the lines.
 */
export function lotsByLine(qtys: (string | number)[], moves: ReceivedLot[]): ReceivedLot[][] | null {
  const out: ReceivedLot[][] = qtys.map(() => [])
  if (qtys.length === 1) { out[0] = moves; return moves.reduce((s, m) => s.plus(m.qty), new Decimal(0)).eq(qtys[0]!) ? out : null }
  const open = new Set(qtys.map((_q, i) => i))
  let run: ReceivedLot[] = [], sum = new Decimal(0)
  for (const m of moves) {
    run.push(m); sum = sum.plus(m.qty)
    const i = [...open].find(k => sum.eq(qtys[k]!))
    if (i === undefined) continue
    out[i] = run; open.delete(i); run = []; sum = new Decimal(0)
  }
  return run.length || open.size ? null : out
}

/** Puts on each line of saved documents the batches its goods moved in (28 Dec); a line that moved none is left as it is. */
export async function putBatches<L extends { sku: string | null; qty: string | number }>(tx: Tx, companyId: string, docs: { id: string; lines: L[] }[], kind: LotKind = 'receipt'): Promise<void> {
  const moves = await receiptMoves(tx, companyId, docs.map(d => d.id), kind)
  if (!moves.size) return
  for (const d of docs) for (const sku of new Set(d.lines.map(l => l.sku))) {
    const got = moves.get(`${d.id}|${sku}`), mine = d.lines.filter(l => l.sku === sku && Number(l.qty) > 0)
    if (got) lotsByLine(mine.map(l => l.qty), got)?.forEach((b, i) => { if (b.length) (mine[i] as L & { batches?: ReceivedLot[] }).batches = b })
  }
}
