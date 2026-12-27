import type { Tx } from './db.js'
import { D, r2, r4, Decimal, QTY_MAX, qtyTooLarge } from './money.js'
import { badRequest, conflict, notFound } from './access.js'
import { fillBackOrders } from './backorders.js'
import { postJournal } from './ledger.js'
import { itemPosting } from './itemLedger.js'

/** The stock engine: one ledger, company-wide moving average cost, no negative stock (unless a delivery is allowed to go
 *  out without it: client list 23 Dec, DN-04). */

/** Today's date in the UAE (YYYY-MM-DD). */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

export interface WhInfo { id: string; name: string; branchId: string }
export async function warehouse(tx: Tx, companyId: string, wh: string): Promise<WhInfo> {
  const r = await tx.query<{ id: string; name: string; branch_id: string; active: boolean }>('SELECT id, name, branch_id, active FROM warehouse WHERE company_id=$1 AND id=$2', [companyId, wh])
  const w = r.rows[0]
  if (!w) throw notFound(`Warehouse ${wh}`)
  if (!w.active) throw badRequest(`${w.name} is inactive.`)
  return { id: w.id, name: w.name, branchId: w.branch_id }
}

/** A stock item, with its unit's allowed decimals. Services and non-stock items cannot move stock. */
export async function stockItem(tx: Tx, companyId: string, sku: string) {
  const r = await tx.query<{ sku: string; name: string; kind: string; active: boolean; std_cost: string; reorder_level: string; decimals: number; has_variants: boolean }>(
    `SELECT i.sku, i.name, i.kind, i.active, i.std_cost, i.reorder_level, u.decimals, i.has_variants FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
      WHERE i.company_id=$1 AND i.sku=$2`, [companyId, sku])
  const it = r.rows[0]
  if (!it) throw notFound(`Item ${sku}`)
  if (it.has_variants) throw badRequest(`${sku} is a variant template. Choose one of its variants, such as ${sku}-…`)
  if (!it.active) throw badRequest(`${sku} is inactive.`)
  if (it.kind !== 'stock') throw badRequest(`${sku} is a ${it.kind === 'service' ? 'service' : 'non-stock item'} and does not move stock.`)
  return it
}

/** A quantity checked against the unit's decimals (PCS whole numbers, MTR 2, KG 3). */
export function checkQty(qty: Decimal, decimals: number, sku: string) {
  if (qty.abs().gt(QTY_MAX)) throw badRequest(`${sku}: ${qtyTooLarge('The quantity')}.`)
  if (qty.decimalPlaces() > decimals) throw badRequest(decimals === 0 ? `${sku} is counted in whole units.` : `${sku} allows at most ${decimals} decimals.`)
}

async function lockCost(tx: Tx, companyId: string, sku: string) {
  await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [companyId, sku])
  return (await tx.query<{ qty: string; avg_cost: string; book_value: string }>('SELECT qty, avg_cost, book_value FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [companyId, sku])).rows[0]!
}
/** Move an item's book value (what the Inventory account holds for it) by an amount posted to Inventory outside a stock move:
 *  a landed cost, a price difference, a purchase return gap. The caller has already locked the item's cost row. */
export async function addBookValue(tx: Tx, companyId: string, sku: string, delta: Decimal) {
  if (delta.isZero()) return
  await tx.query('UPDATE item_cost SET book_value = book_value + $3 WHERE company_id=$1 AND sku=$2', [companyId, sku, r2(delta).toFixed(2)])
}
/** Record a change of stock value that moved no goods (a bill price difference, a landed charge, a landed cost
 *  voucher) so the screens, which rebuild the average cost from the stock moves, apply it too (retest 11 Dec: Items
 *  showed 3,000 while the ledger held 3,024). It changes no posting; the caller has already posted and moved the cost. */
export async function recordCostAdjust(tx: Tx, companyId: string, f: { sku: string; date: string; amount: Decimal; sourceType: 'bill_price' | 'bill_landed' | 'landed_voucher' | 'transfer_write_off'; sourceId: string; docNo: string;
  /** goods that left with the value (a write-off on a transfer), below zero */
  qty?: Decimal }) {
  if (r2(f.amount).isZero() && !f.qty) return
  await tx.query(`INSERT INTO item_cost_adjust (company_id, sku, adj_date, amount, after_move_id, source_type, source_id, doc_no, qty)
                  VALUES ($1,$2,$3,$4,COALESCE((SELECT max(id) FROM stock_move WHERE company_id=$1), 0),$5,$6,$7,$8)`,
    [companyId, f.sku, f.date, r2(f.amount).toFixed(2), f.sourceType, f.sourceId, f.docNo, (f.qty ?? D(0)).toFixed(4)])
}
async function lockBalance(tx: Tx, companyId: string, sku: string, wh: string) {
  await tx.query('INSERT INTO stock_balance (company_id, sku, wh) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, sku, wh])
  return (await tx.query<{ on_hand: string; reserved: string }>('SELECT on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, sku, wh])).rows[0]!
}

/** The company's valuation method, and the date it took effect. */
export interface Valuation { method: 'average' | 'fifo'; from: string | null }
export async function valuationOf(tx: Tx, companyId: string): Promise<Valuation> {
  const r = await tx.query<{ valuation: 'average' | 'fifo'; valuation_from: string | null }>(
    `SELECT valuation, to_char(valuation_from, 'YYYY-MM-DD') AS valuation_from FROM company WHERE id=$1`, [companyId])
  return { method: r.rows[0]?.valuation ?? 'average', from: r.rows[0]?.valuation_from ?? null }
}
export const valuationName = (m: Valuation['method']) => (m === 'fifo' ? 'first in, first out (FIFO)' : 'weighted average')
/** Movements dated before the method changed are refused: costs worked out under the old method never move. */
function guardDate(v: Valuation, date: string) {
  if (v.from && date < v.from) throw conflict(`Stock movements dated before ${v.from} are closed: the valuation method changed to ${valuationName(v.method)} from that date.`)
}
/** FIFO: the item's cost is what its open layers are worth; the average kept for reports is that value over the quantity. */
export async function refreshFifoAverage(tx: Tx, companyId: string, sku: string) {
  await tx.query(`UPDATE item_cost c SET avg_cost = COALESCE((SELECT round(sum(l.qty_left * l.unit_cost) / NULLIF(sum(l.qty_left), 0), 4)
                    FROM cost_layer l WHERE l.company_id=c.company_id AND l.sku=c.sku AND l.qty_left > 0), c.avg_cost)
                  WHERE c.company_id=$1 AND c.sku=$2`, [companyId, sku])
}
/** FIFO: take qty from the oldest open layers; returns their cost. Stock with no layer left is costed at the current average. */
async function consumeLayers(tx: Tx, companyId: string, sku: string, qty: Decimal, fallback: Decimal): Promise<Decimal> {
  const rows = (await tx.query<{ id: string; qty_left: string; unit_cost: string }>(
    'SELECT id, qty_left, unit_cost FROM cost_layer WHERE company_id=$1 AND sku=$2 AND qty_left > 0 ORDER BY in_date, id FOR UPDATE', [companyId, sku])).rows
  let need = qty, total = D(0)
  for (const r of rows) {
    if (need.lte(0)) break
    const take = Decimal.min(need, D(r.qty_left))
    total = total.plus(take.mul(r.unit_cost))
    need = need.minus(take)
    await tx.query('UPDATE cost_layer SET qty_left = qty_left - $3 WHERE company_id=$1 AND id=$2', [companyId, r.id, take.toFixed(4)])
  }
  return need.gt(0) ? total.plus(need.mul(fallback)) : total
}

/** FIFO: a landed cost (freight, duty) raises the cost of the lots it belongs to: the newest open lots, up to the
 *  quantity still held. Returns the item's new average. */
export async function addCostToLayers(tx: Tx, companyId: string, sku: string, amount: Decimal, held: Decimal): Promise<Decimal> {
  const rows = (await tx.query<{ id: string; qty_left: string }>(
    'SELECT id, qty_left FROM cost_layer WHERE company_id=$1 AND sku=$2 AND qty_left > 0 ORDER BY in_date DESC, id DESC FOR UPDATE', [companyId, sku])).rows
  let need = held
  for (const r of rows) {
    if (need.lte(0)) break
    const take = Decimal.min(need, D(r.qty_left))
    // the layer's unit cost rises by its share of the charge, spread over what is left of it
    const share = amount.mul(take).div(held)
    await tx.query('UPDATE cost_layer SET unit_cost = unit_cost + $3 WHERE company_id=$1 AND id=$2', [companyId, r.id, share.div(r.qty_left).toFixed(6)])
    need = need.minus(take)
  }
  await refreshFifoAverage(tx, companyId, sku)
  return D((await tx.query<{ avg_cost: string }>('SELECT avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2', [companyId, sku])).rows[0]!.avg_cost)
}

/** Current average cost (the standard cost until the first receipt). */
export async function currentCost(tx: Tx, companyId: string, sku: string): Promise<Decimal> {
  const c = await lockCost(tx, companyId, sku)
  if (D(c.qty).gt(0) || D(c.avg_cost).gt(0)) return D(c.avg_cost)
  const s = await tx.query<{ std_cost: string }>('SELECT std_cost FROM item WHERE company_id=$1 AND sku=$2', [companyId, sku])
  return D(s.rows[0]?.std_cost ?? 0)
}

interface MoveDoc { companyId: string; userId: string | null; date: string; docType: string; docId: string; docNo: string; partyId?: string | null; /** The purchase order or transfer a receipt is for: back orders sourced by it are filled first. */ sourceId?: string }

async function writeMove(tx: Tx, d: MoveDoc, m: { sku: string; wh: string; kind: string; qtyIn?: Decimal; qtyOut?: Decimal; unitCost: Decimal; value: Decimal; balance: Decimal; batchNo?: string }) {
  await tx.query(
    `INSERT INTO stock_move (company_id, move_date, sku, wh, kind, qty_in, qty_out, unit_cost, value, balance_qty, doc_type, doc_id, doc_no, party_id, user_id, batch_no)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [d.companyId, d.date, m.sku, m.wh, m.kind, (m.qtyIn ?? D(0)).toFixed(4), (m.qtyOut ?? D(0)).toFixed(4), m.unitCost.toFixed(4), m.value.toFixed(2),
      m.balance.toFixed(4), d.docType, d.docId, d.docNo, d.partyId ?? null, d.userId, m.batchNo ?? null])
}

/** A batch on a stock-in line: dates are needed the first time a batch number is seen. */
export interface BatchIn { batchNo: string; qty: Decimal; mfgDate?: string | null; expiryDate?: string | null }
/** A batch chosen on a stock-out line. */
export interface BatchOut { batchNo: string; qty: Decimal }

export async function batchInfo(tx: Tx, companyId: string, sku: string) {
  const r = await tx.query<{ batch_tracked: boolean; has_expiry: boolean; on: boolean; serial_tracked: boolean; serial_prefix: string }>(
    `SELECT i.batch_tracked, i.has_expiry, c.batch_tracking AS on, i.serial_tracked, i.serial_prefix FROM item i JOIN company c ON c.id=i.company_id WHERE i.company_id=$1 AND i.sku=$2`, [companyId, sku])
  const x = r.rows[0]
  return { tracked: !!x && x.on && x.batch_tracked, hasExpiry: !!x?.has_expiry, serial: !!x?.serial_tracked, prefix: x?.serial_prefix ?? '' }
}

/* ---- Serial numbers ----------------------------------------------------------------------------------------
 * A serial-tracked item has one item_serial row per unit. New stock gets the next numbers
 * (PREFIX-YYMM-00001, numbered per item); stock going out takes the oldest units in that warehouse
 * first; a transfer holds its units in transit until received; a customer return brings back the
 * units that customer last had. Stock from before serials were kept has no rows, so a unit that
 * cannot be found is simply not numbered rather than refused. */
function wholeUnits(sku: string, qty: Decimal) {
  if (!qty.isInteger()) throw badRequest(`${sku} has serial numbers and is counted in whole units.`)
  return qty.toNumber()
}
async function newSerials(tx: Tx, d: MoveDoc, sku: string, prefix: string, wh: string, n: number) {
  if (n <= 0) return
  const top = (await tx.query<{ m: number }>('SELECT COALESCE(max(seq),0)::int AS m FROM item_serial WHERE company_id=$1 AND sku=$2', [d.companyId, sku])).rows[0]!.m
  const head = `${(prefix.trim() || sku).toUpperCase().replace(/[^A-Z0-9]/g, '')}-${d.date.slice(2, 4)}${d.date.slice(5, 7)}-`
  await tx.query(`INSERT INTO item_serial (company_id, serial_no, sku, seq, status, wh, received_on, in_doc_type, in_doc_no, last_wh)
                  SELECT $1, $2 || lpad((s)::text, 5, '0'), $3, s, 'in_stock', $4, $5, $6, $7, $4 FROM generate_series($8::int, $9::int) s`,
    [d.companyId, head, sku, wh, d.date, d.docType, d.docNo, top + 1, top + n])
}
/** Lock and return up to n units matching a condition, in the given order. */
async function pickUnits(tx: Tx, companyId: string, sku: string, where: string, order: string, args: unknown[], n: number) {
  if (n <= 0) return [] as string[]
  return (await tx.query<{ serial_no: string }>(`SELECT serial_no FROM item_serial WHERE company_id=$1 AND sku=$2 AND ${where} ORDER BY ${order} LIMIT ${n} FOR UPDATE`,
    [companyId, sku, ...args])).rows.map(r => r.serial_no)
}
async function serialsIn(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; kind: string }, prefix: string) {
  let n = wholeUnits(f.sku, f.qty)
  if (f.kind === 'transfer_in') {
    const u = await pickUnits(tx, d.companyId, f.sku, `status='in_transit' AND transit_doc=$3`, 'seq', [d.docId], n)
    await tx.query(`UPDATE item_serial SET status='in_stock', wh=$3, last_wh=$3, transit_doc=NULL WHERE company_id=$1 AND serial_no = ANY($2)`, [d.companyId, u, f.wh])
    return
  }
  if (f.kind === 'return_in') {
    const u = await pickUnits(tx, d.companyId, f.sku, `status='out' AND out_kind='issue' AND party_id IS NOT DISTINCT FROM $3`, 'out_date DESC, seq DESC', [d.partyId ?? null], n)
    await tx.query(`UPDATE item_serial SET status='in_stock', wh=$3, last_wh=$3, out_date=NULL, out_kind=NULL, out_doc_type=NULL, out_doc_id=NULL, out_doc_no=NULL, party_id=NULL
                     WHERE company_id=$1 AND serial_no = ANY($2)`, [d.companyId, u, f.wh])
    n -= u.length
  }
  await newSerials(tx, d, f.sku, prefix, f.wh, n)
}
async function serialsOut(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; kind: string }) {
  const u = await pickUnits(tx, d.companyId, f.sku, `wh=$3 AND status='in_stock'`, 'seq', [f.wh], wholeUnits(f.sku, f.qty))
  if (!u.length) return
  if (f.kind === 'transfer_out')
    await tx.query(`UPDATE item_serial SET status='in_transit', wh=NULL, last_wh=$3, transit_doc=$4 WHERE company_id=$1 AND serial_no = ANY($2)`, [d.companyId, u, f.wh, d.docId])
  else
    await tx.query(`UPDATE item_serial SET status='out', wh=NULL, last_wh=$3, out_date=$4, out_kind=$5, out_doc_type=$6, out_doc_id=$7, out_doc_no=$8, party_id=$9 WHERE company_id=$1 AND serial_no = ANY($2)`,
      [d.companyId, u, f.wh, d.date, f.kind, d.docType, d.docId, d.docNo, d.partyId ?? null])
}

/** Batches on a line must add up to the line, each batch once. */
function checkBatchSum(sku: string, qty: Decimal, batches: { batchNo: string; qty: Decimal }[]) {
  const seen = new Set<string>()
  let sum = D(0)
  for (const b of batches) {
    if (!b.batchNo.trim()) throw badRequest(`${sku}: enter the batch number.`)
    if (seen.has(b.batchNo)) throw badRequest(`${sku}: batch ${b.batchNo} is listed twice.`)
    seen.add(b.batchNo)
    if (b.qty.lte(0)) throw badRequest(`${sku}: each batch needs a quantity.`)
    sum = sum.plus(b.qty)
  }
  if (!sum.eq(qty)) throw badRequest(`${sku}: the batches add up to ${sum.toFixed()}, but the line is ${qty.toFixed()}.`)
}

function checkDates(sku: string, hasExpiry: boolean, b: BatchIn) {
  if (hasExpiry && !b.expiryDate) throw badRequest(`${sku}: enter the expiry date of batch ${b.batchNo}.`)
  if (b.mfgDate && b.expiryDate && b.expiryDate <= b.mfgDate) throw badRequest(`${sku}: batch ${b.batchNo} expires before it was made.`)
}
/** Register a batch number or check it against what is already known. */
async function ensureBatch(tx: Tx, companyId: string, sku: string, hasExpiry: boolean, b: BatchIn) {
  const known = (await tx.query<{ mfg_date: string | null; expiry_date: string | null }>('SELECT mfg_date, expiry_date FROM item_batch WHERE company_id=$1 AND sku=$2 AND batch_no=$3', [companyId, sku, b.batchNo])).rows[0]
  if (known) {
    // 27 Dec: every document that moved this batch was edited or deleted since, so this one says its dates
    const differs = (b.expiryDate ?? null) !== known.expiry_date || (b.mfgDate ?? null) !== known.mfg_date
    if (differs && !(await tx.query('SELECT 1 FROM stock_move WHERE company_id=$1 AND sku=$2 AND batch_no=$3 LIMIT 1', [companyId, sku, b.batchNo])).rowCount) {
      checkDates(sku, hasExpiry, b)
      await tx.query('UPDATE item_batch SET mfg_date=$4, expiry_date=$5 WHERE company_id=$1 AND sku=$2 AND batch_no=$3', [companyId, sku, b.batchNo, b.mfgDate ?? null, b.expiryDate ?? null])
      return
    }
    if (b.expiryDate && known.expiry_date && b.expiryDate !== known.expiry_date)
      throw badRequest(`${sku}: batch ${b.batchNo} is already recorded with expiry ${known.expiry_date}, not ${b.expiryDate}.`)
    if (b.mfgDate && known.mfg_date && b.mfgDate !== known.mfg_date)
      throw badRequest(`${sku}: batch ${b.batchNo} is already recorded as made on ${known.mfg_date}, not ${b.mfgDate}.`)
    // 26 Dec: a batch recorded before its expiry was required gets the date from the next receipt of it
    if (b.expiryDate && !known.expiry_date) {
      const made = b.mfgDate ?? known.mfg_date
      if (made && b.expiryDate <= made) throw badRequest(`${sku}: batch ${b.batchNo} expires before it was made.`)
      await tx.query('UPDATE item_batch SET expiry_date=$4 WHERE company_id=$1 AND sku=$2 AND batch_no=$3', [companyId, sku, b.batchNo, b.expiryDate])
    }
    return
  }
  checkDates(sku, hasExpiry, b)
  await tx.query('INSERT INTO item_batch (company_id, sku, batch_no, mfg_date, expiry_date) VALUES ($1,$2,$3,$4,$5)', [companyId, sku, b.batchNo, b.mfgDate ?? null, b.expiryDate ?? null])
}

/**
 * Stock in. New stock (receipts, opening, found) is averaged in: (qty × avg + in qty × cost) ÷ total.
 * A transfer receipt (newStock false) is already in the company's quantity, so the average does not change.
 * A batch item needs its batches (adding up to the quantity); each batch gets its own ledger line.
 */
export async function stockIn(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; unitCost: Decimal; kind: string; newStock: boolean; batches?: BatchIn[];
  /** A transfer receipt that closes its line takes exactly what is left in transit, so the fils of per-receipt rounding are not stranded there. */
  value?: Decimal }) {
  if (f.value && f.newStock) throw new Error('A value is given only for a transfer receipt')
  const bi = await batchInfo(tx, d.companyId, f.sku)
  if (bi.tracked && !f.batches?.length) throw badRequest(`${f.sku} is tracked by batch: enter the batch number${bi.hasExpiry ? ' and expiry date' : ''}.`)
  if (!bi.tracked && f.batches?.length) throw badRequest(`${f.sku} is not tracked by batch.`)
  if (f.batches?.length) checkBatchSum(f.sku, f.qty, f.batches)
  const v = await valuationOf(tx, d.companyId)
  guardDate(v, d.date)
  const cost = await lockCost(tx, d.companyId, f.sku)
  const value = f.value ?? r2(f.qty.mul(f.unitCost))
  // new stock is debited to Inventory at this value, so the item's book value rises with it (in the same update);
  // a transfer receipt only moves it from transit, which is still the company's
  // goods already delivered before they were received (DN-04): this receipt covers them first
  const owed = f.newStock && D(cost.qty).lt(0) ? D(cost.qty).neg() : D(0)
  if (f.newStock && v.method === 'fifo') {
    await tx.query('INSERT INTO cost_layer (company_id, sku, in_date, qty_in, qty_left, unit_cost, source) VALUES ($1,$2,$3,$4,$7,$5,$6)',
      [d.companyId, f.sku, d.date, f.qty.toFixed(4), f.unitCost.toFixed(6), `${d.docType} ${d.docNo}`, Decimal.max(f.qty.minus(owed), 0).toFixed(4)])
    await tx.query('UPDATE item_cost SET qty = qty + $3, book_value = book_value + $4 WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, f.qty.toFixed(4), value.toFixed(2)])
    await refreshFifoAverage(tx, d.companyId, f.sku)
  } else if (f.newStock) {
    const q0 = D(cost.qty), a0 = D(cost.avg_cost), q1 = q0.plus(f.qty)
    // while more is delivered than received, what is still owed stays at the last cost (as settleShortfall leaves it)
    const avg = q0.lt(0) && q1.lt(0) ? a0 : q0.lte(0) ? r4(f.unitCost) : r4(q0.mul(a0).plus(f.qty.mul(f.unitCost)).div(q1))
    await tx.query('UPDATE item_cost SET qty=$3, avg_cost=$4, book_value = book_value + $5 WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, q1.toFixed(4), avg.toFixed(4), value.toFixed(2)])
  }
  if (owed.gt(0)) await settleShortfall(tx, d, f, { owed, book: D(cost.book_value).plus(value), qty: D(cost.qty).plus(f.qty), lastCost: D(cost.avg_cost) })
  if (bi.serial) await serialsIn(tx, d, f, bi.prefix)
  const bal = await lockBalance(tx, d.companyId, f.sku, f.wh)
  const onHand = D(bal.on_hand).plus(f.qty)
  await tx.query('UPDATE stock_balance SET on_hand=$4, last_move_at=now() WHERE company_id=$1 AND sku=$2 AND wh=$3', [d.companyId, f.sku, f.wh, onHand.toFixed(4)])
  // stock coming in goes to orders waiting for it first (back orders): the line it was bought or moved for, then the oldest
  await fillBackOrders(tx, d.companyId, f.sku, f.wh, [d.docId, d.sourceId ?? ''])
  if (!f.batches?.length) {
    await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyIn: f.qty, unitCost: r4(f.unitCost), value, balance: onHand })
    return { value }
  }
  let running = D(bal.on_hand), left = value
  for (const [i, b] of [...f.batches].sort((x, y) => x.batchNo < y.batchNo ? -1 : 1).entries()) {
    await ensureBatch(tx, d.companyId, f.sku, bi.hasExpiry, b)
    await tx.query(`INSERT INTO stock_batch (company_id, sku, wh, batch_no, on_hand) VALUES ($1,$2,$3,$4,$5)
                    ON CONFLICT (company_id, sku, wh, batch_no) DO UPDATE SET on_hand = stock_batch.on_hand + EXCLUDED.on_hand`, [d.companyId, f.sku, f.wh, b.batchNo, b.qty.toFixed(4)])
    running = running.plus(b.qty)
    const v = i === f.batches.length - 1 ? left : r2(b.qty.mul(f.unitCost))
    left = left.minus(v)
    await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyIn: b.qty, unitCost: r4(f.unitCost), value: v, balance: running, batchNo: b.batchNo })
  }
  return { value }
}

/** Goods delivered before they were received left at the last cost. Once they come in, what they really cost is known: the
 *  difference moves between Inventory and cost of sales, and Inventory holds exactly what is left at its own cost. */
async function settleShortfall(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; unitCost: Decimal }, s: { owed: Decimal; book: Decimal; qty: Decimal; lastCost: Decimal }) {
  // still short after this receipt: what remains owed stays at the last cost until it comes in too
  const amount = s.book.minus(r2(s.qty.mul(s.qty.gt(0) ? f.unitCost : s.lastCost)))
  if (amount.isZero()) return
  const w = await warehouse(tx, d.companyId, f.wh)
  await tx.query('UPDATE item_cost SET book_value = book_value - $3 WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, amount.toFixed(2)])
  await tx.query('INSERT INTO stock_shortfall_cost (company_id, sku, doc_id, doc_no, qty, amount) VALUES ($1,$2,$3,$4,$5,$6)',
    [d.companyId, f.sku, d.docId, d.docNo, Decimal.min(s.owed, f.qty).toFixed(4), amount.toFixed(2)])
  const led = await itemPosting(tx, d.companyId, [f.sku]), cogs = led.to('cogs', f.sku), inv = led.to('inventory', f.sku)
  await postJournal(tx, { companyId: d.companyId, userId: d.userId, date: d.date, branchId: w.branchId, sourceType: 'stock_shortfall', sourceId: d.docId,
    narration: `${f.sku}: cost of goods delivered before ${d.docNo} received them`,
    lines: amount.gt(0) ? [{ ...cogs, debit: amount }, { ...inv, credit: amount }] : [{ ...inv, debit: amount.neg() }, { ...cogs, credit: amount.neg() }] })
}

/**
 * Stock out at the current average cost. Only available stock (on hand less reserved) can leave,
 * unless fromReserved (a delivery against its own reservation). Stock leaving the company
 * (issues, write-offs) reduces the costed quantity; a transfer dispatch (leavesCompany false) does not.
 * A batch item leaves from the batches given, or else earliest expiry first (FEFO). Expired batches
 * are skipped and refused unless allowExpired (write-off of expired goods).
 */
export async function stockOut(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; kind: string; leavesCompany: boolean; fromReserved?: boolean; whName?: string;
  batches?: BatchOut[]; allowExpired?: boolean; asOf?: string;
  /** DN-04: a delivery the company and the user's role allow to go out without stock; the balance goes below zero until the receipt. */
  mayMinus?: boolean }) {
  const bi = await batchInfo(tx, d.companyId, f.sku)
  if (!bi.tracked && f.batches?.length) throw badRequest(`${f.sku} is not tracked by batch.`)
  if (f.batches?.length) checkBatchSum(f.sku, f.qty, f.batches)
  const v = await valuationOf(tx, d.companyId)
  guardDate(v, d.date)
  const cost = await lockCost(tx, d.companyId, f.sku)
  let unit = D(cost.qty).gt(0) || D(cost.avg_cost).gt(0) ? D(cost.avg_cost) : await currentCost(tx, d.companyId, f.sku)
  const bal = await lockBalance(tx, d.companyId, f.sku, f.wh)
  const available = f.fromReserved ? D(bal.reserved) : D(bal.on_hand).minus(bal.reserved)
  // stock held for an order may have gone out with a delivery that needed none: it is short all the same
  const short = available.lt(f.qty) || (!!f.fromReserved && D(bal.on_hand).lt(f.qty))
  if (short && f.mayMinus && (bi.tracked || bi.serial))
    throw conflict(`Not enough stock of ${f.sku} in ${f.whName ?? f.wh}: ${Decimal.max(available, 0).toString()} available, ${f.qty.toString()} needed. An item with ${bi.tracked ? 'batches' : 'serial numbers'} cannot go out before it is received.`)
  if (short && !f.mayMinus)
    throw conflict(`Not enough stock of ${f.sku} in ${f.whName ?? f.wh}: ${Decimal.max(available, 0).toString()} available, ${f.qty.toString()} needed.`)
  // Pick batches before anything changes.
  let picked: { batchNo: string; qty: Decimal; expiryDate: string | null }[] = []
  if (bi.tracked) {
    const asOf = f.asOf ?? d.date
    const rows = (await tx.query<{ batch_no: string; on_hand: string; expiry_date: string | null }>(
      `SELECT s.batch_no, s.on_hand, b.expiry_date FROM stock_batch s JOIN item_batch b ON b.company_id=s.company_id AND b.sku=s.sku AND b.batch_no=s.batch_no
        WHERE s.company_id=$1 AND s.sku=$2 AND s.wh=$3 AND s.on_hand > 0 ORDER BY b.expiry_date NULLS LAST, s.batch_no FOR UPDATE OF s`, [d.companyId, f.sku, f.wh])).rows
    const expired = (e: string | null) => !!e && e <= asOf
    if (f.batches?.length) {
      for (const b of f.batches) {
        const r = rows.find(x => x.batch_no === b.batchNo)
        if (!r) throw conflict(`${f.sku}: batch ${b.batchNo} has no stock in ${f.whName ?? f.wh}.`)
        if (D(r.on_hand).lt(b.qty)) throw conflict(`${f.sku}: batch ${b.batchNo} has ${D(r.on_hand).toFixed()} in ${f.whName ?? f.wh}; ${b.qty.toFixed()} needed.`)
        if (expired(r.expiry_date) && !f.allowExpired) throw conflict(`${f.sku}: batch ${b.batchNo} expired on ${r.expiry_date} and cannot be ${f.kind === 'issue' ? 'sold' : 'moved'}.`)
        picked.push({ batchNo: b.batchNo, qty: b.qty, expiryDate: r.expiry_date })
      }
    } else {
      let need = f.qty
      for (const r of rows) {
        if (need.lte(0)) break
        if (expired(r.expiry_date) && !f.allowExpired) continue
        const take = Decimal.min(need, D(r.on_hand))
        picked.push({ batchNo: r.batch_no, qty: take, expiryDate: r.expiry_date })
        need = need.minus(take)
      }
      if (need.gt(0)) {
        const blocked = rows.filter(r => expired(r.expiry_date)).reduce((s, r) => s.plus(r.on_hand), D(0))
        throw conflict(`Not enough unexpired stock of ${f.sku} in ${f.whName ?? f.wh}: ${f.qty.minus(need).toFixed()} available, ${f.qty.toFixed()} needed${blocked.gt(0) ? ` (${blocked.toFixed()} expired)` : ''}.`)
      }
    }
  }
  // FIFO: stock leaving the company takes the cost of the oldest lots still held
  let fifoTotal: Decimal | null = null
  if (f.leavesCompany && v.method === 'fifo') {
    fifoTotal = await consumeLayers(tx, d.companyId, f.sku, f.qty, unit)
    unit = r4(fifoTotal.div(f.qty))
  }
  let value = fifoTotal ? r2(fifoTotal) : r2(f.qty.mul(unit))
  if (f.leavesCompany) {
    // The last unit out takes what is left in the books, so the fils of rounding from averaging and per-move rounding go to
    // cost of sales with it instead of staying in Inventory with no stock behind them. A gap larger than rounding can explain
    // (over 1.00 and over 1% of the value) is left alone, so it shows up in the reconciliation rather than being hidden.
    const book = D(cost.book_value)
    if (D(cost.qty).minus(f.qty).isZero() && book.gte(0) && book.minus(value).abs().lte(Decimal.max(D(1), r2(value.mul('0.01'))))) value = book
  }
  if (bi.serial) await serialsOut(tx, d, f)
  if (f.leavesCompany)
    await tx.query('UPDATE item_cost SET qty = qty - $3, book_value = book_value - $4, may_minus = $5 OR (may_minus AND qty < 0) WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, f.qty.toFixed(4), value.toFixed(2), short])
  if (fifoTotal) await refreshFifoAverage(tx, d.companyId, f.sku)
  const onHand = D(bal.on_hand).minus(f.qty)
  await tx.query('UPDATE stock_balance SET on_hand=$4, reserved = reserved - $5, last_move_at=now(), may_minus = $6 OR (may_minus AND on_hand < 0) WHERE company_id=$1 AND sku=$2 AND wh=$3',
    [d.companyId, f.sku, f.wh, onHand.toFixed(4), f.fromReserved ? f.qty.toFixed(4) : '0', short])
  if (!picked.length) {
    await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyOut: f.qty, unitCost: unit, value, balance: onHand })
    return { value, unitCost: unit, batches: [] as { batchNo: string; qty: Decimal; expiryDate: string | null }[] }
  }
  let running = D(bal.on_hand), left = value
  for (const [i, b] of picked.entries()) {
    await tx.query('UPDATE stock_batch SET on_hand = on_hand - $5 WHERE company_id=$1 AND sku=$2 AND wh=$3 AND batch_no=$4', [d.companyId, f.sku, f.wh, b.batchNo, b.qty.toFixed(4)])
    running = running.minus(b.qty)
    const v = i === picked.length - 1 ? left : r2(b.qty.mul(unit))
    left = left.minus(v)
    await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyOut: b.qty, unitCost: unit, value: v, balance: running, batchNo: b.batchNo })
  }
  return { value, unitCost: unit, batches: picked }
}

/**
 * Goods lost on a transfer and written off. They left their store at the dispatch (no store holds them, so no stock move), but the
 * company still counted them: here they leave its quantity and value too, at the value taken off Goods in transit. Any gap
 * between that and today's cost stays with the stock still held, so the item's value and the ledger go on agreeing.
 */
export async function writeOffInTransit(tx: Tx, d: MoveDoc, f: { sku: string; qty: Decimal; value: Decimal }) {
  const v = await valuationOf(tx, d.companyId)
  guardDate(v, d.date)
  const cost = await lockCost(tx, d.companyId, f.sku), left = D(cost.qty).minus(f.qty)
  if (v.method === 'fifo') {
    const took = await consumeLayers(tx, d.companyId, f.sku, f.qty, D(cost.avg_cost))
    if (left.gt(0)) await addCostToLayers(tx, d.companyId, f.sku, took.minus(f.value), left)
    await refreshFifoAverage(tx, d.companyId, f.sku)
  }
  const avg = v.method === 'fifo' || left.lte(0) ? null : Decimal.max(r4(D(cost.qty).mul(cost.avg_cost).minus(f.value).div(left)), 0).toFixed(4)
  await tx.query('UPDATE item_cost SET qty = qty - $3, book_value = book_value - $4, avg_cost = COALESCE($5::numeric, avg_cost) WHERE company_id=$1 AND sku=$2',
    [d.companyId, f.sku, f.qty.toFixed(4), f.value.toFixed(2), avg])
  await recordCostAdjust(tx, d.companyId, { sku: f.sku, date: d.date, amount: f.value.neg(), qty: f.qty.neg(), sourceType: 'transfer_write_off', sourceId: d.docId, docNo: d.docNo })
  // numbered units are gone, not on the way for good
  if ((await batchInfo(tx, d.companyId, f.sku)).serial)
    await tx.query(`UPDATE item_serial SET status='out', out_date=$4, out_kind='adjust_out', out_doc_type=$5, out_doc_id=$3, out_doc_no=$6, transit_doc=NULL
                     WHERE company_id=$1 AND serial_no IN (SELECT serial_no FROM item_serial WHERE company_id=$1 AND sku=$2 AND status='in_transit' AND transit_doc=$3 ORDER BY seq LIMIT $7)`,
      [d.companyId, f.sku, d.docId, d.date, d.docType, d.docNo, wholeUnits(f.sku, f.qty)])
}

/** Split chosen batches into the first `qty` and the rest (a delivery taken partly from its reservation). */
export function splitBatches(batches: BatchOut[] | undefined, qty: Decimal): [BatchOut[] | undefined, BatchOut[] | undefined] {
  if (!batches?.length) return [undefined, undefined]
  const a: BatchOut[] = [], b: BatchOut[] = []
  let need = qty
  for (const x of batches) {
    const take = Decimal.min(need, x.qty)
    if (take.gt(0)) a.push({ batchNo: x.batchNo, qty: take })
    if (x.qty.gt(take)) b.push({ batchNo: x.batchNo, qty: x.qty.minus(take) })
    need = need.minus(take)
  }
  return [a.length ? a : undefined, b.length ? b : undefined]
}
