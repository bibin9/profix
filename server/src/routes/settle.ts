import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { putBatches } from '../receiptLots.js'
import { D, r2, parseDec, Decimal } from '../money.js'
import { postJournal, partyCostCentre, type PostLine } from '../ledger.js'
import { CostCentreIn, checkCostCentres } from '../docCostCentre.js'
import { itemPosting } from '../itemLedger.js'
import { stockOut, warehouse, checkQty, stockItem, today, valuationOf, addCostToLayers, addBookValue } from '../stock.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import * as proc from '../process/engine.js'
import { adjustLedgers, roundOffLine, RoundOffIn, spreadDiscount, withRoundOff } from '../adjust.js'
import { posters, returnOrRequest, type Posted } from './returns.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const decIn = (field: string, dp: number, positive: boolean) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp, max: '999999999999' })
    if (positive && d.isZero()) throw new Error(`${field} must be more than zero`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

/**
 * One use of an advance at a time per customer or supplier (financial review 9 Dec): two invoices of the same customer
 * applied together each locked only their own invoice, both read the whole advance and both used it, leaving the advance
 * below zero. Take this lock before reading what is held; it is kept until the posting commits, so the next one reads
 * what the first left.
 */
export async function lockAdvance(tx: Tx, companyId: string, partyId: string, kind: 'customer' | 'supplier') {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`advance|${companyId}|${kind}|${partyId}`])
}

/**
 * Money a party holds with us that did not come in as a deposit: a credit note above what its invoice still owed, a
 * receipt above the invoices it settled, a debit note above what the bill still owed. The ledger already holds it in the
 * advance account; this lists it on Customer (or Supplier) Advances too, so it can be applied or refunded from there
 * (sales and purchase flow check, 9 Dec). bankAccount is where the money came in, or '' when none did (a credit note).
 */
export async function recordHeldCredit(tx: Tx, p: Principal, x: { kind: 'customer' | 'supplier'; partyId: string; branchId: string; date: string; amount: Decimal; bankAccount: string; ref: string; note: string }) {
  if (!x.amount.gt(0)) return null
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, x.kind === 'supplier' ? 'SADV' : 'CADV', x.date)
  await tx.query(`INSERT INTO party_advance (company_id, id, doc_no, kind, doc_date, party_id, branch_id, amount, bank_account, recovery_pct, ref, note, posted_by)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [p.companyId, id, docNo, x.kind, x.date, x.partyId, x.branchId, x.amount.toFixed(2), x.bankAccount, x.kind === 'supplier' ? '100' : null, x.ref.slice(0, 60), x.note.slice(0, 300), p.userId])
  return { id, docNo }
}

/**
 * "Apply advance" on an invoice or bill takes from the party's advance account as a whole. Mark the same amount used on
 * their advances, oldest first, so the Advances screens show what is really left.
 */
export async function markAdvancesUsed(tx: Tx, p: Principal, x: { kind: 'customer' | 'supplier'; partyId: string; amount: Decimal; docId: string; applicationId: string; date: string }) {
  const open = (await tx.query<{ id: string; amount: string; vat: string; left: string; vatLeft: string }>(
    `SELECT a.id, a.amount, a.vat, a.amount - COALESCE((SELECT sum(u.amount) FROM party_advance_use u WHERE u.company_id=a.company_id AND u.advance_id=a.id), 0) AS left,
            a.vat - COALESCE((SELECT sum(u.vat) FROM party_advance_use u WHERE u.company_id=a.company_id AND u.advance_id=a.id), 0) AS "vatLeft"
       FROM party_advance a WHERE a.company_id=$1 AND a.kind=$2 AND a.party_id=$3 ORDER BY a.doc_date, a.doc_no`, [p.companyId, x.kind, x.partyId])).rows
  let need = x.amount, vatBack = D(0)
  for (const a of open) {
    if (!need.gt(0)) break
    const q = Decimal.min(need, D(a.left))
    if (!q.gt(0)) continue
    need = need.minus(q)
    const v = depositVatShare(a, q)
    vatBack = vatBack.plus(v)
    await tx.query(`INSERT INTO party_advance_use (company_id, id, advance_id, kind, doc_id, application_id, doc_date, amount, posted_by, vat) VALUES ($1,$2,$3,'apply',$4,$5,$6,$7,$8,$9)`,
      [p.companyId, randomUUID(), a.id, x.docId, x.applicationId, x.date, q.toFixed(2), p.userId, v.toFixed(2)])
  }
  // the VAT on deposits used here (client feedback 16 Dec): the caller takes it back in the same journal (vatOnDepositBack)
  return vatBack
}

/**
 * Client feedback 16 Dec (5a): the share of a deposit's VAT that goes with `q` of it: in proportion, and all that is left
 * when the rest of the deposit is used, so the deposit's VAT is taken back exactly once in total.
 */
export function depositVatShare(a: { amount: string; vat: string; left: string; vatLeft: string }, q: Decimal) {
  const vatLeft = D(a.vatLeft)
  if (!vatLeft.gt(0)) return D(0)
  if (q.gte(a.left)) return vatLeft
  return Decimal.min(vatLeft, r2(D(a.vat).times(q).div(a.amount)))
}

/** The journal lines that take back VAT on deposits once the deposit is set against an invoice or refunded. */
export const vatOnDepositBack = (v: Decimal): PostLine[] => v.gt(0) ? [{ purpose: 'vat_out', debit: v }, { purpose: 'vat_on_advance', credit: v }] : []

/** What a party holds in an advance account (customer_advance: credit balance; supplier_advance: debit balance), by branch. */
export async function advanceByBranch(tx: Tx, companyId: string, partyId: string, kind: 'customer' | 'supplier') {
  const purpose = kind === 'customer' ? 'customer_advance' : 'supplier_advance'
  const sign = kind === 'customer' ? 'l.credit - l.debit' : 'l.debit - l.credit'
  const r = await tx.query<{ branch_id: string; bal: string }>(
    `SELECT l.branch_id, sum(${sign}) AS bal FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account AND a.purpose=$3
      WHERE l.company_id=$1 AND l.party_id=$2 GROUP BY l.branch_id HAVING sum(${sign}) > 0 ORDER BY l.branch_id`, [companyId, partyId, purpose])
  return r.rows.map(x => ({ branchId: x.branch_id, amount: D(x.bal) }))
}

/**
 * Lines that take `amount` out of the party's advance, the document's branch first, then other branches; an advance
 * held on another branch moves over through inter-branch clearing so every branch still balances.
 */
export function takeAdvance(held: { branchId: string; amount: Decimal }[], docBranch: string, amount: Decimal, kind: 'customer' | 'supplier', partyId: string) {
  const purpose = kind === 'customer' ? 'customer_advance' : 'supplier_advance'
  const order = [...held].sort((a, b) => (a.branchId === docBranch ? -1 : b.branchId === docBranch ? 1 : a.branchId.localeCompare(b.branchId)))
  const lines: PostLine[] = []
  let need = amount
  for (const h of order) {
    if (need.lte(0)) break
    const q = Decimal.min(need, h.amount)
    need = need.minus(q)
    // customer advance is a credit balance: debit it; supplier advance is a debit balance: credit it
    lines.push(kind === 'customer' ? { purpose, debit: q, partyId, branchId: h.branchId } : { purpose, credit: q, partyId, branchId: h.branchId })
    if (h.branchId !== docBranch) {
      // the advance's branch hands the amount to the document's branch
      lines.push(kind === 'customer' ? { purpose: 'inter_branch', credit: q, branchId: h.branchId } : { purpose: 'inter_branch', debit: q, branchId: h.branchId })
      lines.push(kind === 'customer' ? { purpose: 'inter_branch', debit: q, branchId: docBranch } : { purpose: 'inter_branch', credit: q, branchId: docBranch })
    }
  }
  return lines
}

interface PRLine { lineNo: number; sku: string; name: string; qty: string; unitPrice: string; vatRate: string; taxCode: string; received: string; billed: string; returned: string; returnUnbilled: string; transit?: string }

/** Send received goods back to the supplier: used by the purchase return screen and by quality (return to supplier). */
export async function postPurchaseReturn(tx: Tx, p: Principal, b: { poId: string; date: string; reason: string; /** left out: the return that sends back all that was billed takes what is left of the bills' round-off */ roundOff?: Decimal; lines: { lineNo: number; qty: Decimal }[] }, ip?: string, group?: string) {
  const po = (await tx.query<{ doc_no: string; supplier_id: string; wh: string; branch_id: string; doc_date: string; cost_centre: string | null }>(
    'SELECT doc_no, supplier_id, wh, branch_id, doc_date::text, cost_centre FROM purchase_order WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, b.poId])).rows[0]
  if (!po) throw notFound('Purchase order')
  requireBranch(p, po.branch_id)
  const sup = (await tx.query<{ name: string; vat_treatment: string }>('SELECT name, vat_treatment FROM party WHERE company_id=$1 AND id=$2', [p.companyId, po.supplier_id])).rows[0]!
  const pl = (await tx.query<PRLine>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, l.qty, l.net_unit AS "unitPrice", l.vat_rate AS "vatRate", l.tax_code AS "taxCode", l.received_qty AS received, l.billed_qty AS billed,
            l.returned_qty AS returned, l.return_unbilled_qty AS "returnUnbilled", l.transit_qty AS transit
       FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.po_id=$2 ORDER BY l.line_no FOR UPDATE OF l`, [p.companyId, b.poId])).rows
  const want = b.lines.filter(l => l.qty.gt(0))
  if (!want.length) throw badRequest('Enter a return quantity above zero for at least one line.')
  const w = await warehouse(tx, p.companyId, po.wh)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'PRN', b.date)
  const dnNo = await nextDocNo(tx, p.companyId, 'DBN', b.date)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date < po.doc_date ? po.doc_date : b.date, docType: 'PRN', docId: id, docNo, partyId: po.supplier_id }
  const seen = new Set<number>()
  const rows: { l: PRLine; qty: Decimal; unbilled: Decimal; billedQty: Decimal; price: Decimal; value: Decimal; unitCost: Decimal; net: Decimal; vat: Decimal; /** what the bill's discount on the whole document took off this part: back out of its own ledger */ disc: Decimal; reverse: boolean }[] = []
  for (const x of [...want].sort((a, c) => a.lineNo - c.lineNo)) {
    if (seen.has(x.lineNo)) throw badRequest(`Line ${x.lineNo} is listed twice.`)
    seen.add(x.lineNo)
    const l = pl.find(y => y.lineNo === x.lineNo)
    if (!l) throw badRequest(`Line ${x.lineNo} is not on order ${po.doc_no}.`)
    const it = await stockItem(tx, p.companyId, l.sku)
    checkQty(x.qty, it.decimals, l.sku)
    const left = D(l.received).minus(l.returned)
    if (x.qty.gt(left)) throw conflict(`${l.sku}: only ${left.toFixed()} was received on ${po.doc_no} and not yet returned; you entered ${x.qty.toFixed()}.`)
    // not billed yet first (it simply comes off the bill), then what was billed (a debit note)
    // units billed ahead of arrival (an import in Goods in Transit, 15 Dec 3.1) are not billed for what was received
    const notBilled = D(l.received).minus(l.billed).plus(l.transit ?? 0).minus(l.returnUnbilled)
    const unbilled = Decimal.min(x.qty, Decimal.max(notBilled, 0))
    const billedQty = x.qty.minus(unbilled)
    // the billed part at the average price billed for this line (it may differ from the order price)
    let price = D(l.unitPrice), off = D(0)
    if (billedQty.gt(0)) {
      const bl = (await tx.query<{ net: string; qty: string; off: string }>(`SELECT COALESCE(sum(bl.net),0) AS net, COALESCE(sum(bl.discount_posted),0) AS off, COALESCE(sum(bl.qty),0) AS qty FROM purchase_bill_line bl JOIN purchase_bill pb ON pb.company_id=bl.company_id AND pb.id=bl.bill_id
          WHERE bl.company_id=$1 AND COALESCE(bl.po_id, pb.po_id)=$2 AND bl.po_line_no=$3`, [p.companyId, b.poId, l.lineNo])).rows[0]!
      if (D(bl.qty).gt(0)) { price = D(bl.net).div(bl.qty); off = D(bl.off).div(bl.qty) }
    }
    const out = await stockOut(tx, doc, { sku: l.sku, wh: po.wh, qty: x.qty, kind: 'return_out', leavesCompany: true, whName: w.name })
    const reverse = sup.vat_treatment === 'overseas' || l.taxCode === 'RC'
    const net = r2(billedQty.mul(price)), vat = r2(net.mul(l.vatRate))
    rows.push({ l, qty: x.qty, unbilled, billedQty, price, value: out.value, unitCost: out.unitCost, net, vat, disc: r2(billedQty.mul(off)), reverse })
  }
  const grniValue = rows.reduce((s, r) => s.plus(r2(r.unbilled.mul(r.l.unitPrice))), D(0))
  const net = rows.reduce((s, r) => s.plus(r.net), D(0))
  const vat = rows.reduce((s, r) => s.plus(r.vat), D(0))
  const rcVat = rows.reduce((s, r) => r.reverse ? s.plus(r.vat) : s, D(0))
  const disc = rows.reduce((s, r) => s.plus(r.disc), D(0))
  // the round-off: as typed, or (when this sends back all that was billed) what the bills of this order still have of theirs
  let roundOff = D(b.roundOff).toDecimalPlaces(2)
  if (b.roundOff === undefined && rows.some(r => r.billedQty.gt(0)) && pl.every(l => D(l.returned).minus(l.returnUnbilled).plus(rows.find(r => r.l.lineNo === l.lineNo)?.billedQty ?? 0).gte(l.billed)))
    roundOff = D((await tx.query<{ ro: string }>(`SELECT COALESCE((SELECT sum(pb.round_off) FROM purchase_bill pb WHERE pb.company_id=$1 AND pb.po_id=$2
        AND NOT EXISTS (SELECT 1 FROM purchase_bill_line bl WHERE bl.company_id=pb.company_id AND bl.bill_id=pb.id AND bl.po_id <> $2)), 0)
      - COALESCE((SELECT sum(r.round_off) FROM purchase_return r WHERE r.company_id=$1 AND r.po_id=$2), 0) AS ro`, [p.companyId, b.poId])).rows[0]!.ro)
  const debit = withRoundOff(net.plus(vat).minus(rcVat), roundOff) // what the supplier now owes back or takes off their bills
  // set the debit note off against the order's open bills, latest first; the rest is due back from the supplier
  let left = debit, billId: string | null = null
  const bills = (await tx.query<{ id: string; doc_no: string; total: string; paid: string }>(
    `SELECT id, doc_no, total, paid FROM purchase_bill pb WHERE company_id=$1 AND (po_id=$2 OR EXISTS (SELECT 1 FROM purchase_bill_line bl WHERE bl.company_id=pb.company_id AND bl.bill_id=pb.id AND bl.po_id=$2)) AND total > paid ORDER BY doc_date DESC, doc_no DESC FOR UPDATE`, [p.companyId, b.poId])).rows
  for (const x of bills) {
    if (left.lte(0)) break
    const a = Decimal.min(left, D(x.total).minus(x.paid))
    await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, x.id, a.toFixed(2)])
    billId ??= x.id
    left = left.minus(a)
  }
  const applied = debit.minus(left)
  await tx.query(`INSERT INTO purchase_return (company_id, id, doc_no, debit_note_no, doc_date, po_id, supplier_id, wh, branch_id, reason, net, vat, total, applied, unbilled, bill_id, posted_by, round_off, cost_centre)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [p.companyId, id, docNo, dnNo, doc.date, b.poId, po.supplier_id, po.wh, po.branch_id, b.reason, net.plus(grniValue).toFixed(2), vat.toFixed(2), debit.plus(grniValue).toFixed(2), applied.toFixed(2), grniValue.toFixed(2), billId, p.userId, roundOff.toFixed(2), po.cost_centre])
  for (const r of rows) {
    await tx.query(`INSERT INTO purchase_return_line (company_id, return_id, po_line_no, sku, qty, unbilled_qty, unit_price, unit_cost, value, net, vat, description, doc_discount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
        COALESCE((SELECT l.description FROM purchase_order_line l WHERE l.company_id=$1 AND l.po_id=$12 AND l.line_no=$3), ''), $13)`,
      [p.companyId, id, r.l.lineNo, r.l.sku, r.qty.toFixed(4), r.unbilled.toFixed(4), r.price.toFixed(4), r.unitCost.toFixed(4), r.value.toFixed(2), r2(r.unbilled.mul(r.l.unitPrice)).plus(r.net).toFixed(2), r.vat.toFixed(2), b.poId, r.disc.toFixed(2)])
    await tx.query('UPDATE purchase_order_line SET returned_qty = returned_qty + $4, return_unbilled_qty = return_unbilled_qty + $5 WHERE company_id=$1 AND po_id=$2 AND line_no=$3',
      [p.companyId, b.poId, r.l.lineNo, r.qty.toFixed(4), r.unbilled.toFixed(4)])
  }
  // IAS 2: a return reverses the purchase at its cost. The gap between that cost and the average the goods left at
  // belongs to the stock still held (it was averaged into it on receipt), never below nil; any rest is a price difference.
  const fifo = (await valuationOf(tx, p.companyId)).method === 'fifo'
  // what each line takes off the stock account: the cost it left at, and the part of the gap its remaining stock carries
  const off = rows.map(r => ({ sku: r.l.sku, value: r.value }))
  for (const [i, r] of rows.entries()) {
    const gap = r2(r.unbilled.mul(r.l.unitPrice)).plus(r.net).plus(r.disc).minus(r.value)
    if (gap.isZero()) continue
    const cost = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, r.l.sku])).rows[0]
    if (!cost || D(cost.qty).lte(0) || D(cost.avg_cost).mul(cost.qty).minus(gap).lt(0)) continue
    if (fifo) await addCostToLayers(tx, p.companyId, r.l.sku, gap.neg(), D(cost.qty))
    else await tx.query('UPDATE item_cost SET avg_cost=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, r.l.sku, D(cost.avg_cost).minus(gap.div(cost.qty)).toDecimalPlaces(4).toFixed(4)])
    await addBookValue(tx, p.companyId, r.l.sku, gap.neg())
    off[i]!.value = off[i]!.value.plus(gap)
  }
  // price difference: what the supplier credits (at the price) less the stock taken out (at cost)
  const diff = rows.map((r, i) => ({ sku: r.l.sku, value: r2(r.unbilled.mul(r.l.unitPrice)).plus(r.net).plus(r.disc).minus(off[i]!.value) }))
  const led = await itemPosting(tx, p.companyId, rows.map(r => r.l.sku))
  const adjLed = await adjustLedgers(tx, p.companyId)
  const jl: PostLine[] = [
    ...led.split('grni', 'debit', rows.map(r => ({ sku: r.l.sku, value: r2(r.unbilled.mul(r.l.unitPrice)) })), { partyId: po.supplier_id }),
    { purpose: 'ap', debit: applied, partyId: po.supplier_id },
    { purpose: 'supplier_advance', debit: left, partyId: po.supplier_id },
    ...led.split('inventory', 'credit', off),
    { purpose: 'vat_in', credit: vat },
    { purpose: 'vat_out', debit: rcVat },
    ...led.split('price_diff', 'credit', diff),
    { ...adjLed.purchaseDiscount, debit: disc, narration: 'Discount on the whole bill' }, roundOffLine(adjLed, roundOff),
  ]
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: doc.date, branchId: po.branch_id, sourceType: 'purchase_return', sourceId: id,
    narration: `Purchase return ${docNo} (debit note ${dnNo}) to ${sup.name} on ${po.doc_no}: ${b.reason}`, costCentre: po.cost_centre ?? await partyCostCentre(tx, p.companyId, po.supplier_id), lines: jl })
  await recordHeldCredit(tx, p, { kind: 'supplier', partyId: po.supplier_id, branchId: po.branch_id, date: doc.date, amount: left, bankAccount: '',
    ref: `Debit note ${dnNo}`, note: `Debit note ${dnNo} on ${po.doc_no} above what its bills still owed` })
  // Phase 3: returned together with other orders of the supplier in one step
  if (group) await tx.query('UPDATE purchase_return SET return_group=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, group])
  await audit(tx, p, 'post', 'purchase_return', id, null, { docNo, debitNote: dnNo, poId: b.poId, total: debit.plus(grniValue).toFixed(2), lines: rows.map(r => ({ sku: r.l.sku, qty: r.qty.toFixed() })) }, ip)
  return { id, docNo, debitNoteNo: dnNo, left, journal: j?.docNo ?? null }
}

/**
 * Goods sent back to a supplier without a purchase order (9 Dec: start at any stage): the supplier, the store, and
 * each item with the price the supplier credits. The goods leave stock at their cost; the debit note (net and VAT)
 * is held with the supplier as an advance, to set against their bills. Dr Advances to Suppliers, Cr Inventory,
 * Cr VAT input (reverse charge: Dr VAT output too), and the gap between price and cost to Purchase Price Differences.
 */
export async function postDirectPurchaseReturn(tx: Tx, p: Principal, b: { supplierId: string; wh: string; date: string; reason: string; costCentre?: string | null; docDiscount?: Decimal; roundOff?: Decimal; lines: { sku: string; qty: Decimal; unitPrice: Decimal; taxCode?: string; description?: string }[] }, ip?: string) {
  const sup = (await tx.query<{ name: string; vat_treatment: string; kind: string }>('SELECT name, vat_treatment, kind FROM party WHERE company_id=$1 AND id=$2', [p.companyId, b.supplierId])).rows[0]
  if (!sup || sup.kind !== 'supplier') throw notFound('Supplier')
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  const want = b.lines.filter(l => l.qty.gt(0))
  if (!want.length) throw badRequest('Enter a return quantity above zero for at least one line.')
  const cc = { costCentre: b.costCentre }
  await checkCostCentres(tx, p.companyId, cc)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'PRN', b.date)
  const dnNo = await nextDocNo(tx, p.companyId, 'DBN', b.date)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'PRN', docId: id, docNo, partyId: b.supplierId }
  const rows: { sku: string; qty: Decimal; price: Decimal; value: Decimal; unitCost: Decimal; net: Decimal; vat: Decimal; disc: Decimal; rate: Decimal; reverse: boolean; taxCode: string; description: string }[] = []
  for (const x of want) {
    const it = await stockItem(tx, p.companyId, x.sku)
    checkQty(x.qty, it.decimals, x.sku)
    const itemTax = (await tx.query<{ tax_code: string }>('SELECT tax_code FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, x.sku])).rows[0]?.tax_code || 'SR'
    // client answer 15 Dec (4.8): an import is reverse charge unless VAT 0% or UNREG is chosen; never the UAE standard rate
    const code = sup.vat_treatment === 'overseas' ? (x.taxCode ?? 'RC') : (x.taxCode ?? itemTax)
    if (code === 'RC' && sup.vat_treatment !== 'overseas') throw badRequest('Reverse charge applies only to overseas suppliers.')
    const t = (await tx.query<{ rate: string; kind: string; active: boolean }>('SELECT rate, kind, active FROM tax_code WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0]
    if (!t || !t.active) throw badRequest(`VAT code ${code} does not exist.`)
    if (sup.vat_treatment === 'overseas' && (t.kind === 'standard' || t.kind === 'exempt')) throw badRequest(`An overseas supplier does not charge UAE VAT: choose VAT-RCM IMPORT, VAT 0% or UNREG, not ${code}.`)
    const out = await stockOut(tx, doc, { sku: x.sku, wh: b.wh, qty: x.qty, kind: 'return_out', leavesCompany: true, whName: w.name })
    const net = r2(x.qty.mul(x.unitPrice)), vat = r2(net.mul(D(t.rate).div(100)))
    rows.push({ sku: x.sku, qty: x.qty, price: x.unitPrice, value: out.value, unitCost: out.unitCost, net, vat, disc: D(0), rate: D(t.rate).div(100), reverse: t.kind === 'reverse', taxCode: code, description: x.description ?? '' })
  }
  // a discount on the whole debit note: spread over the lines, with the VAT on what is left
  if (b.docDiscount?.gt(0)) spreadDiscount(rows.map(r => r.net), b.docDiscount).forEach((d, i) => { const r = rows[i]!; r.disc = d; r.net = r.net.minus(d); r.vat = r2(r.net.mul(r.rate)) })
  const disc = rows.reduce((s, r) => s.plus(r.disc), D(0)), roundOff = r2(b.roundOff ?? 0)
  const net = rows.reduce((s, r) => s.plus(r.net), D(0))
  const vat = rows.reduce((s, r) => s.plus(r.vat), D(0))
  const rcVat = rows.reduce((s, r) => r.reverse ? s.plus(r.vat) : s, D(0))
  const debit = withRoundOff(net.plus(vat).minus(rcVat), roundOff)
  await tx.query(`INSERT INTO purchase_return (company_id, id, doc_no, debit_note_no, doc_date, po_id, supplier_id, wh, branch_id, reason, net, vat, total, applied, unbilled, bill_id, posted_by, round_off, cost_centre)
                  VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,$10,$11,$12,0,0,NULL,$13,$14,$15)`,
    [p.companyId, id, docNo, dnNo, b.date, b.supplierId, b.wh, w.branchId, b.reason, net.toFixed(2), vat.toFixed(2), debit.toFixed(2), p.userId, roundOff.toFixed(2), cc.costCentre ?? null])
  for (const [i, r] of rows.entries())
    await tx.query(`INSERT INTO purchase_return_line (company_id, return_id, line_no, sku, qty, unbilled_qty, unit_price, unit_cost, value, net, vat, tax_code, description, doc_discount) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [p.companyId, id, i + 1, r.sku, r.qty.toFixed(4), r.price.toFixed(4), r.unitCost.toFixed(4), r.value.toFixed(2), r.net.toFixed(2), r.vat.toFixed(2), r.taxCode, r.description, r.disc.toFixed(2)])
  const led = await itemPosting(tx, p.companyId, rows.map(r => r.sku))
  const adjLed = await adjustLedgers(tx, p.companyId)
  const jl: PostLine[] = [
    { purpose: 'supplier_advance', debit, partyId: b.supplierId },
    ...led.split('inventory', 'credit', rows),
    { purpose: 'vat_in', credit: vat },
    { purpose: 'vat_out', debit: rcVat },
    ...led.split('price_diff', 'credit', rows.map(r => ({ sku: r.sku, value: r.net.plus(r.disc).minus(r.value) }))),
    { ...adjLed.purchaseDiscount, debit: disc, narration: 'Discount on the whole bill' }, roundOffLine(adjLed, roundOff),
  ]
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: w.branchId, sourceType: 'purchase_return', sourceId: id,
    narration: `Purchase return ${docNo} (debit note ${dnNo}) to ${sup.name}: ${b.reason}`, costCentre: cc.costCentre ?? await partyCostCentre(tx, p.companyId, b.supplierId), lines: jl })
  await recordHeldCredit(tx, p, { kind: 'supplier', partyId: b.supplierId, branchId: w.branchId, date: b.date, amount: debit, bankAccount: '',
    ref: `Debit note ${dnNo}`, note: `Debit note ${dnNo} for goods returned without an order` })
  await audit(tx, p, 'post', 'purchase_return', id, null, { docNo, debitNote: dnNo, poId: null, total: debit.toFixed(2), lines: rows.map(r => ({ sku: r.sku, qty: r.qty.toFixed() })) }, ip)
  return { id, docNo, debitNoteNo: dnNo, left: debit, journal: j?.docNo ?? null }
}

/** Advances applied to invoices and bills, and purchase returns with their debit notes. */
export async function settleRoutes(app: FastifyInstance) {
  const db = app.db

  /** What a customer or supplier has in advance with us (all branches). */
  app.get('/advances/:partyId', async req => {
    const p = me(req)
    const partyId = (req.params as { partyId: string }).partyId
    return withCompany(db, p.companyId, async tx => {
      const c = await advanceByBranch(tx, p.companyId, partyId, 'customer'), s = await advanceByBranch(tx, p.companyId, partyId, 'supplier')
      const sum = (x: { amount: Decimal }[]) => x.reduce((t, y) => t.plus(y.amount), D(0)).toFixed(2)
      return { customer: sum(c), supplier: sum(s) }
    })
  })

  app.get('/advance-applications', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId,
      `SELECT id, doc_no AS "docNo", kind, party_id AS "partyId", doc_id AS "docId", doc_date AS date, branch_id AS "branchId", amount FROM advance_application WHERE company_id=$1 ORDER BY doc_date DESC, doc_no DESC`, [p.companyId])).rows
  })

  /** Apply the customer's advance to an open invoice: Dr Advances from Customers, Cr Accounts Receivable. */
  app.post('/sales-invoices/:id/apply-advance', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ amount: decIn('Amount', 2, true).optional(), date: docDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const inv = (await tx.query<{ doc_no: string; customer_id: string; total: string; paid: string; credited: string; branch_id: string; doc_date: string }>(
        `SELECT doc_no, customer_id, total, paid, credited, branch_id, doc_date::text FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!inv) throw notFound('Invoice')
      requireBranch(p, inv.branch_id)
      const open = D(inv.total).minus(inv.paid).minus(inv.credited)
      if (!open.gt(0)) throw conflict(`${inv.doc_no} has nothing left to pay.`)
      await lockAdvance(tx, p.companyId, inv.customer_id, 'customer')
      const held = await advanceByBranch(tx, p.companyId, inv.customer_id, 'customer')
      const avail = held.reduce((s, h) => s.plus(h.amount), D(0))
      if (!avail.gt(0)) throw conflict('This customer has no advance to apply.')
      const amount = b.amount ?? Decimal.min(open, avail)
      if (amount.gt(open)) throw conflict(`${inv.doc_no} has ${open.toFixed(2)} outstanding; you applied ${amount.toFixed(2)}.`)
      if (amount.gt(avail)) throw conflict(`The customer has ${avail.toFixed(2)} in advance; you applied ${amount.toFixed(2)}.`)
      const date = b.date < inv.doc_date ? inv.doc_date : b.date
      const aid = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'ADV', date)
      await tx.query(`INSERT INTO advance_application (company_id, id, doc_no, kind, party_id, doc_id, doc_date, branch_id, amount, posted_by) VALUES ($1,$2,$3,'customer',$4,$5,$6,$7,$8,$9)`,
        [p.companyId, aid, docNo, inv.customer_id, id, date, inv.branch_id, amount.toFixed(2), p.userId])
      await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, id, amount.toFixed(2)])
      const vatBack = await markAdvancesUsed(tx, p, { kind: 'customer', partyId: inv.customer_id, amount, docId: id, applicationId: aid, date })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: inv.branch_id, sourceType: 'advance_application', sourceId: aid,
        narration: `Advance applied to invoice ${inv.doc_no} (${docNo})`,
        lines: [...takeAdvance(held, inv.branch_id, amount, 'customer', inv.customer_id), { purpose: 'ar', credit: amount, partyId: inv.customer_id }, ...vatOnDepositBack(vatBack)] })
      await audit(tx, p, 'apply_advance', 'sales_invoice', id, null, { docNo, amount: amount.toFixed(2) }, req.ip)
      return { id: aid, docNo, amount: amount.toFixed(2), outstanding: open.minus(amount).toFixed(2), advanceLeft: avail.minus(amount).toFixed(2), journal: j?.docNo ?? null }
    })
  })

  /** Apply our advance to a supplier against an open bill: Dr Accounts Payable, Cr Advances to Suppliers. */
  app.post('/purchase-bills/:id/apply-advance', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ amount: decIn('Amount', 2, true).optional(), date: docDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const bill = (await tx.query<{ doc_no: string; supplier_id: string; total: string; paid: string; branch_id: string; doc_date: string }>(
        `SELECT doc_no, supplier_id, total, paid, branch_id, doc_date::text FROM purchase_bill WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!bill) throw notFound('Bill')
      requireBranch(p, bill.branch_id)
      const open = D(bill.total).minus(bill.paid)
      if (!open.gt(0)) throw conflict(`${bill.doc_no} is already paid.`)
      await lockAdvance(tx, p.companyId, bill.supplier_id, 'supplier')
      const held = await advanceByBranch(tx, p.companyId, bill.supplier_id, 'supplier')
      const avail = held.reduce((s, h) => s.plus(h.amount), D(0))
      if (!avail.gt(0)) throw conflict('There is no advance with this supplier to apply.')
      const amount = b.amount ?? Decimal.min(open, avail)
      if (amount.gt(open)) throw conflict(`${bill.doc_no} has ${open.toFixed(2)} outstanding; you applied ${amount.toFixed(2)}.`)
      if (amount.gt(avail)) throw conflict(`The supplier holds ${avail.toFixed(2)} of our advance; you applied ${amount.toFixed(2)}.`)
      const date = b.date < bill.doc_date ? bill.doc_date : b.date
      const aid = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'ADV', date)
      await tx.query(`INSERT INTO advance_application (company_id, id, doc_no, kind, party_id, doc_id, doc_date, branch_id, amount, posted_by) VALUES ($1,$2,$3,'supplier',$4,$5,$6,$7,$8,$9)`,
        [p.companyId, aid, docNo, bill.supplier_id, id, date, bill.branch_id, amount.toFixed(2), p.userId])
      await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, id, amount.toFixed(2)])
      await markAdvancesUsed(tx, p, { kind: 'supplier', partyId: bill.supplier_id, amount, docId: id, applicationId: aid, date })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: bill.branch_id, sourceType: 'advance_application', sourceId: aid,
        narration: `Advance applied to bill ${bill.doc_no} (${docNo})`,
        lines: [{ purpose: 'ap', debit: amount, partyId: bill.supplier_id }, ...takeAdvance(held, bill.branch_id, amount, 'supplier', bill.supplier_id)] })
      await audit(tx, p, 'apply_advance', 'purchase_bill', id, null, { docNo, amount: amount.toFixed(2) }, req.ip)
      return { id: aid, docNo, amount: amount.toFixed(2), outstanding: open.minus(amount).toFixed(2), advanceLeft: avail.minus(amount).toFixed(2), journal: j?.docNo ?? null }
    })
  })

  // ---- Purchase returns and debit notes -------------------------------------
  const readPR = async (tx: Tx, companyId: string, id?: string) => {
    const r = await tx.query(
      `SELECT r.id, r.doc_no AS "docNo", r.debit_note_no AS "debitNoteNo", r.doc_date AS date, r.po_id AS "poId", o.doc_no AS "poNo", r.supplier_id AS "supplierId", s.name AS "supplierName",
              r.wh, r.branch_id AS "branchId", r.reason, r.net, r.vat, r.round_off AS "roundOff", r.total, r.applied, r.unbilled, r.bill_id AS "billId", b.doc_no AS "billNo", r.posted_by AS "postedBy", r.return_group AS "returnGroup", r.cost_centre AS "costCentre",
              COALESCE((SELECT json_agg(json_build_object('lineNo', l.po_line_no, 'ownLineNo', l.line_no, 'sku', l.sku, 'qty', l.qty, 'unbilledQty', l.unbilled_qty, 'unitPrice', l.unit_price, 'unitCost', l.unit_cost, 'value', l.value, 'net', l.net, 'vat', l.vat, 'docDiscount', l.doc_discount, 'description', l.description) ORDER BY l.po_line_no, l.line_no)
                          FROM purchase_return_line l WHERE l.company_id=r.company_id AND l.return_id=r.id), '[]') AS lines
         FROM purchase_return r LEFT JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id
         LEFT JOIN purchase_bill b ON b.company_id=r.company_id AND b.id=r.bill_id
        WHERE r.company_id=$1 AND ($2::text IS NULL OR r.id=$2) ORDER BY r.doc_date DESC, r.doc_no DESC`, [companyId, id ?? null])
    await putBatches(tx, companyId, r.rows, 'return_out')
    return r.rows
  }
  app.get('/purchase-returns', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, tx => readPR(tx, p.companyId))
  })
  app.get('/purchase-returns/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      const r = (await readPR(tx, p.companyId, (req.params as { id: string }).id))[0]
      if (!r) throw notFound('Purchase return')
      return r
    })
  })

  /**
   * Goods sent back to the supplier on a purchase order. Stock leaves at what the goods cost (the order price for the
   * part not billed, the billed price for the rest), as a reversal of the purchase: the gap to the current average
   * cost is taken out of the stock still held (average or FIFO layers), so no profit or loss arises on a plain return.
   * Only when no stock is left to absorb it does the gap go to purchase price differences. The part not billed yet
   * comes off the order's next bill (Dr Goods Received Not Invoiced at the order price). The part already billed raises
   * a debit note at the billed price with its VAT: Dr Accounts Payable (set off against the order's open bills, the
   * rest is due back from the supplier as an advance), Cr VAT input. Any gap between the price and the stock cost
   * is a purchase price difference.
   */
  const purchaseOne = async (tx: Tx, p: Principal, raw: unknown, ip: string): Promise<Posted> => {
    const reason = z.string().trim().min(3, 'Say why the goods are going back, for example damaged or wrong item.').max(300)
    // without an order (9 Dec): the supplier, the store and the items, each at the price the supplier credits
    const direct = !(raw as { poId?: unknown } | null)?.poId
      await proc.requireStep(tx, p, 'purchase', 'purchase_return', null)
      const r = direct
        ? await postDirectPurchaseReturn(tx, p, z.object({
            supplierId: z.string().min(1, 'Choose the supplier the goods go back to.'), wh: z.string().min(1, 'Choose the store the goods leave from.'), date: docDate, reason, costCentre: CostCentreIn, docDiscount: decIn('Document discount', 2, false).optional(), roundOff: RoundOffIn,
            lines: z.array(z.object({ sku: z.string().trim().min(1), qty: decIn('Quantity', 4, false), unitPrice: decIn('Price', 4, false), taxCode: z.string().trim().toUpperCase().optional(), description: LineDesc })).min(1).max(500),
          }).parse(raw), ip)
        : await postPurchaseReturn(tx, p, z.object({ poId: z.string().min(1), date: docDate, reason, roundOff: RoundOffIn,
            lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, false) })).min(1).max(500),
          }).parse(raw), ip)
      const out = (await readPR(tx, p.companyId, r.id))[0]
      return { result: { ...out, refundDue: r.left.toFixed(2), journal: r.journal }, branchId: out.branchId, partyId: out.supplierId, total: String(out.total),
        lines: (out.lines as { sku: string; qty: string }[]).map(l => ({ sku: l.sku, qty: String(l.qty), back: String(l.qty), ref: out.poNo ?? undefined })),
        refs: out.poNo ? [out.poNo] : [], docs: [{ type: 'purchase_return', id: r.id, docNo: out.docNo }] }
  }
  posters.order = purchaseOne
  posters.direct_purchase = purchaseOne
  app.post('/purchase-returns', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'post')
    const direct = !(req.body as { poId?: unknown } | null)?.poId
    return withCompany(db, p.companyId, tx => returnOrRequest(tx, p, direct ? 'direct_purchase' : 'order', req.body, req.ip))
  })

  /**
   * One return over several purchase orders of a supplier (Phase 3, 16 Dec): what goes back from each order is chosen
   * in one step, and one purchase return with its debit note is posted per order (each set off against that order's
   * own bills), all in one transaction and linked by one return_group. The orders must be the supplier's, in one branch.
   */
  const purchaseMany = async (tx: Tx, p: Principal, raw: unknown, ip: string): Promise<Posted> => {
    const b = z.object({ supplierId: z.string().min(1, 'Choose the supplier.'), date: docDate,
      reason: z.string().trim().min(3, 'Say why the goods are going back, for example damaged or wrong item.').max(300),
      orders: z.array(z.object({ poId: z.string().min(1), roundOff: RoundOffIn, lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, false) })).min(1).max(500) }))
        .min(2, 'Choose at least two orders; for one, use the return on that order.').max(30) }).parse(raw)
    if (new Set(b.orders.map(x => x.poId)).size !== b.orders.length) throw badRequest('An order is listed twice.')
      await proc.requireStep(tx, p, 'purchase', 'purchase_return', null)
      const sorted = [...b.orders].sort((a, c) => a.poId < c.poId ? -1 : 1)
      let first: { branch: string; currency: string; docNo: string } | null = null
      for (const x of sorted) {
        const po = (await tx.query<{ doc_no: string; supplier_id: string; branch_id: string; currency: string | null; fx_rate: string | null }>(
          'SELECT doc_no, supplier_id, branch_id, currency, fx_rate::text FROM purchase_order WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, x.poId])).rows[0]
        if (!po) throw notFound('Purchase order')
        requireBranch(p, po.branch_id)
        if (po.supplier_id !== b.supplierId) throw badRequest(`Order ${po.doc_no} is for another supplier.`)
        const cur = `${po.currency ?? ''}:${po.fx_rate ?? ''}`
        if (!first) first = { branch: po.branch_id, currency: cur, docNo: po.doc_no }
        else if (po.branch_id !== first.branch) throw badRequest(`Order ${po.doc_no} is for another branch than ${first.docNo}. Return it on its own.`)
        else if (cur !== first.currency) throw badRequest(`Order ${po.doc_no} is in another currency or rate than ${first.docNo}. Return it on its own.`)
      }
      const group = randomUUID()
      const made: { id: string; left: Decimal; journal: string | null }[] = []
      for (const x of sorted) made.push(await postPurchaseReturn(tx, p, { poId: x.poId, date: b.date, reason: b.reason, roundOff: x.roundOff, lines: x.lines }, ip, group))
      const returns = (await readPR(tx, p.companyId)).filter(r => made.some(m => m.id === r.id)).sort((a, c) => String(a.docNo).localeCompare(String(c.docNo)))
      await audit(tx, p, 'post', 'purchase_return_group', group, null, { supplierId: b.supplierId, returns: returns.map(r => r.docNo), debitNotes: returns.map(r => r.debitNoteNo), reason: b.reason }, ip)
      const total = returns.reduce((t, r) => t.plus(r.total), D(0)), refundDue = made.reduce((t, m) => t.plus(m.left), D(0))
      return { result: { group, returns, total: total.toFixed(2), refundDue: refundDue.toFixed(2) }, branchId: first!.branch, partyId: b.supplierId, total: total.toFixed(2),
        lines: returns.flatMap(r => (r.lines as { sku: string; qty: string }[]).map(l => ({ sku: l.sku, qty: String(l.qty), back: String(l.qty), ref: r.poNo ?? undefined }))),
        refs: returns.map(r => r.poNo).filter(Boolean), docs: returns.map(r => ({ type: 'purchase_return', id: r.id, docNo: r.docNo })) }
  }
  posters.orders = purchaseMany
  app.post('/purchase-returns/many', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'post')
    return withCompany(db, p.companyId, tx => returnOrRequest(tx, p, 'orders', req.body, req.ip))
  })
}

