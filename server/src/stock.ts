import type { Tx } from './db.js'
import { D, r2, r4, Decimal } from './money.js'
import { badRequest, conflict, notFound } from './access.js'

/** The stock engine: one ledger, company-wide moving average cost, no negative stock. */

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
  const r = await tx.query<{ sku: string; name: string; kind: string; active: boolean; std_cost: string; reorder_level: string; decimals: number }>(
    `SELECT i.sku, i.name, i.kind, i.active, i.std_cost, i.reorder_level, u.decimals FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
      WHERE i.company_id=$1 AND i.sku=$2`, [companyId, sku])
  const it = r.rows[0]
  if (!it) throw notFound(`Item ${sku}`)
  if (!it.active) throw badRequest(`${sku} is inactive.`)
  if (it.kind !== 'stock') throw badRequest(`${sku} is a ${it.kind === 'service' ? 'service' : 'non-stock item'} and does not move stock.`)
  return it
}

/** A quantity checked against the unit's decimals (PCS whole numbers, MTR 2, KG 3). */
export function checkQty(qty: Decimal, decimals: number, sku: string) {
  if (qty.decimalPlaces() > decimals) throw badRequest(decimals === 0 ? `${sku} is counted in whole units.` : `${sku} allows at most ${decimals} decimals.`)
}

async function lockCost(tx: Tx, companyId: string, sku: string) {
  await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [companyId, sku])
  return (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [companyId, sku])).rows[0]!
}
async function lockBalance(tx: Tx, companyId: string, sku: string, wh: string) {
  await tx.query('INSERT INTO stock_balance (company_id, sku, wh) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, sku, wh])
  return (await tx.query<{ on_hand: string; reserved: string }>('SELECT on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, sku, wh])).rows[0]!
}

/** Current average cost (the standard cost until the first receipt). */
export async function currentCost(tx: Tx, companyId: string, sku: string): Promise<Decimal> {
  const c = await lockCost(tx, companyId, sku)
  if (D(c.qty).gt(0) || D(c.avg_cost).gt(0)) return D(c.avg_cost)
  const s = await tx.query<{ std_cost: string }>('SELECT std_cost FROM item WHERE company_id=$1 AND sku=$2', [companyId, sku])
  return D(s.rows[0]?.std_cost ?? 0)
}

interface MoveDoc { companyId: string; userId: string | null; date: string; docType: string; docId: string; docNo: string; partyId?: string | null }

async function writeMove(tx: Tx, d: MoveDoc, m: { sku: string; wh: string; kind: string; qtyIn?: Decimal; qtyOut?: Decimal; unitCost: Decimal; value: Decimal; balance: Decimal }) {
  await tx.query(
    `INSERT INTO stock_move (company_id, move_date, sku, wh, kind, qty_in, qty_out, unit_cost, value, balance_qty, doc_type, doc_id, doc_no, party_id, user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [d.companyId, d.date, m.sku, m.wh, m.kind, (m.qtyIn ?? D(0)).toFixed(4), (m.qtyOut ?? D(0)).toFixed(4), m.unitCost.toFixed(4), m.value.toFixed(2),
      m.balance.toFixed(4), d.docType, d.docId, d.docNo, d.partyId ?? null, d.userId])
}

/**
 * Stock in. New stock (receipts, opening, found) is averaged in: (qty × avg + in qty × cost) ÷ total.
 * A transfer receipt (newStock false) is already in the company's quantity, so the average does not change.
 */
export async function stockIn(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; unitCost: Decimal; kind: string; newStock: boolean }) {
  const cost = await lockCost(tx, d.companyId, f.sku)
  if (f.newStock) {
    const q0 = D(cost.qty), a0 = D(cost.avg_cost), q1 = q0.plus(f.qty)
    const avg = q0.lte(0) ? r4(f.unitCost) : r4(q0.mul(a0).plus(f.qty.mul(f.unitCost)).div(q1))
    await tx.query('UPDATE item_cost SET qty=$3, avg_cost=$4 WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, q1.toFixed(4), avg.toFixed(4)])
  }
  const bal = await lockBalance(tx, d.companyId, f.sku, f.wh)
  const onHand = D(bal.on_hand).plus(f.qty)
  await tx.query('UPDATE stock_balance SET on_hand=$4, last_move_at=now() WHERE company_id=$1 AND sku=$2 AND wh=$3', [d.companyId, f.sku, f.wh, onHand.toFixed(4)])
  const value = r2(f.qty.mul(f.unitCost))
  await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyIn: f.qty, unitCost: r4(f.unitCost), value, balance: onHand })
  return { value }
}

/**
 * Stock out at the current average cost. Only available stock (on hand less reserved) can leave,
 * unless fromReserved (a delivery against its own reservation). Stock leaving the company
 * (issues, write-offs) reduces the costed quantity; a transfer dispatch (leavesCompany false) does not.
 */
export async function stockOut(tx: Tx, d: MoveDoc, f: { sku: string; wh: string; qty: Decimal; kind: string; leavesCompany: boolean; fromReserved?: boolean; whName?: string }) {
  const cost = await lockCost(tx, d.companyId, f.sku)
  const unit = D(cost.qty).gt(0) || D(cost.avg_cost).gt(0) ? D(cost.avg_cost) : await currentCost(tx, d.companyId, f.sku)
  const bal = await lockBalance(tx, d.companyId, f.sku, f.wh)
  const available = f.fromReserved ? D(bal.reserved) : D(bal.on_hand).minus(bal.reserved)
  if (available.lt(f.qty))
    throw conflict(`Not enough stock of ${f.sku} in ${f.whName ?? f.wh}: ${Decimal.max(available, 0).toString()} available, ${f.qty.toString()} needed.`)
  if (f.leavesCompany)
    await tx.query('UPDATE item_cost SET qty = qty - $3 WHERE company_id=$1 AND sku=$2', [d.companyId, f.sku, f.qty.toFixed(4)])
  const onHand = D(bal.on_hand).minus(f.qty)
  await tx.query('UPDATE stock_balance SET on_hand=$4, reserved = reserved - $5, last_move_at=now() WHERE company_id=$1 AND sku=$2 AND wh=$3',
    [d.companyId, f.sku, f.wh, onHand.toFixed(4), f.fromReserved ? f.qty.toFixed(4) : '0'])
  const value = r2(f.qty.mul(unit))
  await writeMove(tx, d, { sku: f.sku, wh: f.wh, kind: f.kind, qtyOut: f.qty, unitCost: unit, value, balance: onHand })
  return { value, unitCost: unit }
}
