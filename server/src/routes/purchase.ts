import { lotsByLine, putBatches, receiptMoves, type ReceivedLot } from '../receiptLots.js'
import { toPlain } from '../../../src/lib/richText.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { DocIds } from '../docIds.js'
import { randomUUID } from 'node:crypto'
import { gatePosting } from '../process/posting.js'
import { orHold } from './postingDrafts.js'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, roleDocsSql, docVisible, notFound, badRequest, conflict, forbidden, isFullAdmin, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDec, calcDocument, Decimal, r4 } from '../money.js'
import { postJournal, itemCostCentres, partyCostCentre, type PostLine } from '../ledger.js'
import { CostCentreIn, checkCostCentres } from '../docCostCentre.js'
import { itemPosting, type ItemPosting } from '../itemLedger.js'
import { stockIn, stockItem, warehouse, checkQty, today, valuationOf, addCostToLayers, addBookValue, recordCostAdjust } from '../stock.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import { afterDraftSave } from '../draftSwitch.js'
import type { BuyOrder } from '../process/model.js'
import { adjustLedgers, roundOffLine, RoundOffIn, withRoundOff } from '../adjust.js'
import * as proc from '../process/engine.js'
import { anOrder } from '../orderWords.js'
import { partyTerms } from './pricing.js'
import { recordBillIntent, recordPaymentMethod, CASH_VAT_METHODS } from './cashVat.js'
import { FxIn, fxCols, tagFx, pricingRate, withPartyCurrency, requireAllowedCurrency, currencyDecimals, foreignOpenOf, foreignSettle, ForeignSettleIn, checkBankCurrency, baseCurrency } from '../fx.js'
import { checkListValue } from '../lists.js'
import { BatchInZ } from '../batchz.js'
import { billAdvances } from './advances.js'
import { recordHeldCredit } from './settle.js'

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
const bySku = <T extends { sku: string }>(a: T, b: T) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0
const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** A discount percentage on a purchase line: 0 to 100, up to 4 decimals (BR-42). */
const pctIn = z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, 'Discount %', { min: 0, max: 100, dp: 4 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

/**
 * The unit a purchase line was entered in and how many stock units one of it holds (BR-38). The factor always comes
 * from the item master on the server, never from the screen; a unit the item is not kept in is refused.
 * No unit, or the stock unit itself: factor 1.
 */
export async function lineUnitOf(tx: Tx, companyId: string, sku: string, uom: string | null | undefined): Promise<{ uom: string | null; factor: Decimal }> {
  const u = uom?.trim().toUpperCase()
  if (!u) return { uom: null, factor: D(1) }
  const it = (await tx.query<{ uom: string }>('SELECT uom FROM item WHERE company_id=$1 AND sku=$2', [companyId, sku])).rows[0]
  if (!it) throw notFound(`Item ${sku}`)
  if (u === it.uom) return { uom: u, factor: D(1) }
  const all = (await tx.query<{ uom: string; factor: string }>('SELECT uom, factor FROM item_unit WHERE company_id=$1 AND sku=$2 ORDER BY factor', [companyId, sku])).rows
  const f = all.find(x => x.uom === u)
  if (!f || !D(f.factor).gt(0)) throw badRequest(`${sku} has no conversion for ${u}. Use ${[it.uom, ...all.map(x => x.uom)].join(', ')}, or add ${u} to the item's units first.`)
  return { uom: u, factor: D(f.factor) }
}
/** A line discount as an amount: the percentage of the line's gross (rounded half up to fils), or the amount given. Not both. */
function lineDiscountOf(sku: string, qty: Decimal, unitPrice: Decimal, pct: Decimal | undefined, amount: Decimal | undefined) {
  if (pct && amount && pct.gt(0) && amount.gt(0)) throw badRequest(`${sku}: give the discount as a percentage or as an amount, not both.`)
  const gross = r2(qty.mul(unitPrice))
  const d = pct && pct.gt(0) ? r2(gross.mul(pct).div(100)) : amount ?? D(0)
  if (d.gt(gross)) throw badRequest(`${sku}: the discount is more than the line amount.`)
  return d
}
/** calcDocument with the user's own words when a discount is too large (400, not a server fault). */
function calcPurchase(lines: Parameters<typeof calcDocument>[0], docDiscount: Decimal, dp = 2) {
  try { return calcDocument(lines, docDiscount, dp) } catch (e) {
    throw badRequest((e as Error).message === 'Document discount cannot exceed the total' ? 'The discount on the whole document is more than the lines add up to.' : `${(e as Error).message}.`)
  }
}

/** A supplier to buy from. `settle`: an inactive supplier may still be paid what we owe. */
async function supplier(tx: Tx, companyId: string, id: string, settle = false) {
  const r = await tx.query<{ id: string; name: string; active: boolean; credit_days: number; vat_treatment: string; currency: string; base: string }>(
    `SELECT id, name, active, credit_days, vat_treatment, currency, (SELECT base_currency FROM company WHERE id=$1) AS base FROM party WHERE company_id=$1 AND id=$2 AND kind='supplier'`, [companyId, id])
  const s = r.rows[0]
  if (!s) throw notFound('Supplier')
  if (!s.active && !settle) throw badRequest(`${s.name} is inactive.`)
  // MC-03: the party's currency is its preferred one, filled on new documents; any document may be in another
  return s
}

async function taxCode(tx: Tx, companyId: string, code: string) {
  const r = await tx.query<{ code: string; rate: string; kind: string; active: boolean }>('SELECT code, rate, kind, active FROM tax_code WHERE company_id=$1 AND code=$2', [companyId, code])
  const t = r.rows[0]
  if (!t || !t.active) throw badRequest(`VAT code ${code} does not exist.`)
  return { code: t.code, rate: D(t.rate).div(100), kind: t.kind }
}

/** VAT for a purchase line: the line's code or the item's. An overseas supplier is reverse charge unless the line says
 *  otherwise: client answer 15 Dec (4.8, 16 Dec 3.3), an import may also be VAT 0% or UNREG (VAT paid at customs by the
 *  forwarder, say), never the UAE standard rate, which only a UAE-registered supplier charges. */
async function purchaseTax(tx: Tx, companyId: string, vatTreatment: string, given: string | undefined, itemCode: string) {
  if (vatTreatment === 'overseas') {
    const t = await taxCode(tx, companyId, given ?? 'RC')
    if (t.kind === 'standard' || t.kind === 'exempt') throw badRequest(`An overseas supplier does not charge UAE VAT: choose VAT-RCM IMPORT, VAT 0% or UNREG, not ${t.code}.`)
    return t
  }
  const code = given ?? itemCode
  if (code === 'RC') throw badRequest('Reverse charge applies only to overseas suppliers.')
  return taxCode(tx, companyId, code)
}

/** A supplier's bill for work already in the cost of goods received (a subcontractor's charge, manufacturing.ts): Dr Goods
 *  Received Not Invoiced and VAT, Cr the supplier. It is due, taxed and numbered like every bill. */
export async function postWorkBill(tx: Tx, p: Principal, b: { supplierId: string; supplierInvoiceNo: string; date: string; branchId: string; notes: string; lines: { description: string; qty: Decimal; unitPrice: Decimal; net: Decimal }[] }, ip?: string) {
  const s = await supplier(tx, p.companyId, b.supplierId)
  requireBranch(p, b.branchId)
  await requireAllowedCurrency(tx, p.companyId, s.id, null)
  const tax = await purchaseTax(tx, p.companyId, s.vat_treatment, undefined, 'SR')
  const lines = b.lines.map(l => ({ ...l, vat: r2(l.net.mul(tax.rate)) }))
  const net = lines.reduce((t, l) => t.plus(l.net), D(0)), vat = lines.reduce((t, l) => t.plus(l.vat), D(0)), reverse = tax.kind === 'reverse'
  const total = reverse ? net : net.plus(vat)
  const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'BILL', b.date), terms = await partyTerms(tx, p.companyId, s.id, b.date)
  const grni = (await tx.query<{ code: string }>(`SELECT code FROM account WHERE company_id=$1 AND purpose='grni'`, [p.companyId])).rows[0]!.code
  try {
    await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by, terms_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [p.companyId, id, docNo, b.date, terms?.due ?? addDays(b.date, s.credit_days), s.id, b.supplierInvoiceNo, b.branchId, net.toFixed(2), vat.toFixed(2), total.toFixed(2), b.notes, p.userId, terms?.termsId ?? null])
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict(`Invoice ${b.supplierInvoiceNo} from ${s.name} has already been entered.`)
    throw e
  }
  gatePosting(tx, p, 'bill', id)
  for (const [i, l] of lines.entries()) await tx.query('INSERT INTO purchase_bill_line (company_id, bill_id, line_no, account, description, qty, unit_price, tax_code, net, vat) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [p.companyId, id, i + 1, grni, l.description, l.qty.toFixed(4), l.unitPrice.toFixed(4), tax.code, l.net.toFixed(2), l.vat.toFixed(2)])
  await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: b.branchId, sourceType: 'purchase_bill', sourceId: id, narration: `Bill ${docNo} (${b.supplierInvoiceNo}) from ${s.name}`,
    lines: [{ purpose: 'grni', debit: net, partyId: s.id }, { purpose: 'vat_in', debit: vat }, ...(reverse ? [{ purpose: 'vat_out', credit: vat }] : []), { purpose: 'ap', credit: total, partyId: s.id }] })
  await audit(tx, p, 'post', 'purchase_bill', id, null, { docNo, supplierInvoiceNo: b.supplierInvoiceNo, supplierId: s.id, total: total.toFixed(2) }, ip)
  return { id, docNo, total: total.toFixed(2) }
}

/**
 * The cost an order line's received units come in at (client answers of 15 Dec). Units billed before they arrived (an
 * import, in Goods in Transit: 3.1) come in at what was billed for them and leave transit; the rest come in at the order's
 * net cost, or at the cost an Admin entered on the receipt (2.3), against GRNI. The order line keeps what is left in
 * transit and how far the cost of its received, unbilled units is from its net cost, so its bill clears GRNI exactly.
 */
async function receiveCost(tx: Tx, companyId: string, poId: string, pl: POLine, take: Decimal, given?: Decimal) {
  const tq = D(pl.transitQty ?? 0), tv = D(pl.transitValue ?? 0)
  const fromTransit = Decimal.min(take, tq)
  const transitVal = fromTransit.isZero() ? D(0) : fromTransit.eq(tq) ? tv : r2(tv.mul(fromTransit).div(tq))
  const rest = take.minus(fromTransit)
  const restVal = r2(rest.mul(given ?? D(pl.netUnit)))
  const adj = given ? restVal.minus(r2(rest.mul(pl.netUnit))) : D(0)
  // nothing from transit: the unit cost is the order's (or the Admin's) own, exactly as before; a mix is averaged
  const unitCost = fromTransit.isZero() ? (given ?? D(pl.netUnit)) : transitVal.plus(restVal).div(take).toDecimalPlaces(4)
  if (!fromTransit.isZero() || !adj.isZero())
    await tx.query('UPDATE purchase_order_line SET transit_qty = transit_qty - $4, transit_value = transit_value - $5, recv_cost_adj = recv_cost_adj + $6 WHERE company_id=$1 AND po_id=$2 AND line_no=$3',
      [companyId, poId, pl.lineNo, fromTransit.toFixed(4), transitVal.toFixed(2), adj.toFixed(2)])
  return { unitCost, transitVal, rest }
}
/** The journal lines of one received order line: Dr Inventory at the value it came in at; Cr Goods in Transit for the part
 *  billed ahead and Cr GRNI for the rest. When all of it came from transit, a fils of rounding goes to price difference. */
function receiveLines(led: ItemPosting, sku: string, value: Decimal, c: { transitVal: Decimal; rest: Decimal }, supplierId: string): PostLine[] {
  const out: PostLine[] = []
  if (c.transitVal.gt(0)) out.push({ ...led.to('transit', sku), credit: c.transitVal })
  const left = value.minus(c.transitVal)
  if (c.rest.gt(0)) { if (left.gt(0)) out.push({ ...led.to('grni', sku), credit: left, partyId: supplierId }); if (left.lt(0)) out.push({ ...led.to('grni', sku), debit: left.neg(), partyId: supplierId }) }
  else if (left.gt(0)) out.push({ ...led.to('price_diff', sku), credit: left })
  else if (left.lt(0)) out.push({ ...led.to('price_diff', sku), debit: left.neg() })
  return out
}
/** 2.3: a cost typed on the goods receipt that is not the order's own is for an Admin only. */
function checkReceiptCost(p: Principal, pl: POLine, given: Decimal | undefined) {
  if (given !== undefined && !given.eq(D(pl.netUnit)) && !isFullAdmin(p)) throw forbidden(`${pl.sku}: only an Admin can change the cost goods come in at. Leave the order's cost, or ask an Admin.`)
}

interface POLine { /** its own cost centre, where it is not the order's */ costCentre?: string | null; lineNo: number; sku: string; name: string; description: string; qty: string; unitPrice: string; taxCode: string; vatRate: string; net: string; vat: string; received: string; billed: string; toReceive: string; toBill: string; returned: string
  /** BR-42: the line's own discount, its share of the document discount, the percentage typed (if any) and the cost one stock unit comes in at */
  discountPct: string | null; lineDiscount: string; docDiscount: string; /** the order's discount goes to its own ledger, so netUnit is the cost before it */ discountApart?: boolean; netUnit: string
  /** BR-38: the unit the buyer chose and how many stock units one of it holds */
  uom: string | null; uomFactor: string
  /** UAT 14 Dec: the quantity was entered in mixed units (2 CTN 10 PKT); it is kept in the stock unit as always */
  uomMix: boolean
  /** client answer 15 Dec (3.1): units of an import line billed before they arrived, and their value, in Goods in Transit */
  transitQty: string; transitValue: string
  /** 2.3: what the goods received and not yet billed were costed at on their receipts, above (or below) the order's net cost */
  recvCostAdj: string }
/** What is left of an order's round-off (o), after the bills for this order alone: the bill that completes the order takes it. */
const PO_RO_LEFT = `(o.round_off - COALESCE((SELECT sum(b.round_off) FROM purchase_bill b WHERE b.company_id=o.company_id AND b.po_id=o.id
   AND NOT EXISTS (SELECT 1 FROM purchase_bill_line bl WHERE bl.company_id=b.company_id AND bl.bill_id=b.id AND bl.po_id <> o.id)), 0))`
interface PODoc { costCentre?: string | null; roundOff: string; fxRoundOff?: string | null; roundOffLeft: string; id: string; docNo: string; date: string; supplierId: string; supplierName: string; wh: string; whName: string; branchId: string; status: string; subtotal: string; vat: string; total: string; expectedDate: string | null; supplierRef: string; notes: string; version: number; currency: string | null; fxRate: string | null; fxTotal?: string | null; createdBy?: string | null; docDiscount?: string; /** Workflow Studio 2A: the orders of documents it follows, when they are not the usual one */ buyOrder?: BuyOrder[]; lines: POLine[]; grns?: { id: string; docNo: string; date: string; wh: string; deliveryNote: string; lines: { sku: string; qty: string }[] }[] }

export async function readPO(tx: Tx, companyId: string, id: string): Promise<PODoc | null> {
  const r = await tx.query(
    `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, o.supplier_id AS "supplierId", s.name AS "supplierName", o.wh, w.name AS "whName",
            o.branch_id AS "branchId", o.status, o.subtotal, o.vat, o.total, o.expected_date AS "expectedDate", o.supplier_ref AS "supplierRef", o.notes, o.version, o.currency, o.fx_rate AS "fxRate", o.fx_total AS "fxTotal", o.created_by AS "createdBy", o.doc_discount AS "docDiscount", o.round_off AS "roundOff", o.cost_centre AS "costCentre",
            CASE WHEN o.currency IS NULL THEN NULL ELSE COALESCE(o.fx_round_off, round(o.round_off / o.fx_rate, 2)) END AS "fxRoundOff", ${PO_RO_LEFT} AS "roundOffLeft"
       FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
      WHERE o.company_id=$1 AND o.id=$2`, [companyId, id])
  if (!r.rows[0]) return null
  const l = await tx.query<POLine>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.unit_price AS "unitPrice", l.tax_code AS "taxCode", l.vat_rate AS "vatRate",
            l.net, l.vat, l.received_qty AS received, l.billed_qty AS billed, l.qty - l.received_qty AS "toReceive", l.received_qty - l.billed_qty + l.transit_qty - l.return_unbilled_qty AS "toBill", l.returned_qty AS returned, l.transit_qty AS "transitQty", l.transit_value AS "transitValue", l.recv_cost_adj AS "recvCostAdj",
            l.discount_pct AS "discountPct", l.line_discount AS "lineDiscount", l.doc_discount AS "docDiscount", l.discount_apart AS "discountApart", l.net_unit AS "netUnit", l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.cost_centre AS "costCentre"
       FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.po_id=$2 ORDER BY l.line_no`, [companyId, id])
  // each goods receipt as it was posted (its own number, date, store and quantities), not one cumulative line (UAT retest R02)
  const g = await tx.query<{ id: string; docNo: string; date: string; wh: string; deliveryNote: string; sku: string; qty: string }>(
    `SELECT g.id, g.doc_no AS "docNo", g.doc_date AS date, g.wh, g.delivery_note AS "deliveryNote", gl.sku, gl.qty
       FROM goods_receipt g JOIN goods_receipt_line gl ON gl.company_id=g.company_id AND gl.receipt_id=g.id
      WHERE g.company_id=$1 AND COALESCE(gl.po_id, g.po_id)=$2 ORDER BY g.doc_date, g.doc_no, gl.po_line_no NULLS LAST, gl.line_no`, [companyId, id])
  const grns: { id: string; docNo: string; date: string; wh: string; deliveryNote: string; lines: { sku: string; qty: string }[] }[] = []
  for (const x of g.rows) {
    let d = grns.find(y => y.id === x.id)
    if (!d) grns.push(d = { id: x.id, docNo: x.docNo, date: x.date, wh: x.wh, deliveryNote: x.deliveryNote, lines: [] })
    d.lines.push({ sku: x.sku, qty: x.qty })
  }
  const buyOrder = (await proc.chosenOrders(tx, companyId, 'purchase_order', [id])).get(id)
  return { ...r.rows[0], ...(buyOrder ? { buyOrder } : {}), lines: l.rows, grns }
}

/** readPO for many orders at once: three queries in all instead of three per order (the order list with ?full=1).
 *  Each order comes out exactly as readPO gives it (server test perf-batch checks this). */
async function readPOMany(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, PODoc>> {
  const out = new Map<string, PODoc>()
  if (!ids.length) return out
  const r = await tx.query(
    `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, o.supplier_id AS "supplierId", s.name AS "supplierName", o.wh, w.name AS "whName",
            o.branch_id AS "branchId", o.status, o.subtotal, o.vat, o.total, o.expected_date AS "expectedDate", o.supplier_ref AS "supplierRef", o.notes, o.version, o.currency, o.fx_rate AS "fxRate", o.fx_total AS "fxTotal", o.created_by AS "createdBy", o.doc_discount AS "docDiscount", o.round_off AS "roundOff", o.cost_centre AS "costCentre",
            CASE WHEN o.currency IS NULL THEN NULL ELSE COALESCE(o.fx_round_off, round(o.round_off / o.fx_rate, 2)) END AS "fxRoundOff", ${PO_RO_LEFT} AS "roundOffLeft"
       FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
      WHERE o.company_id=$1 AND o.id = ANY($2)`, [companyId, ids])
  const l = await tx.query<POLine & { poId: string }>(
    `SELECT l.po_id AS "poId", l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.unit_price AS "unitPrice", l.tax_code AS "taxCode", l.vat_rate AS "vatRate",
            l.net, l.vat, l.received_qty AS received, l.billed_qty AS billed, l.qty - l.received_qty AS "toReceive", l.received_qty - l.billed_qty + l.transit_qty - l.return_unbilled_qty AS "toBill", l.returned_qty AS returned, l.transit_qty AS "transitQty", l.transit_value AS "transitValue", l.recv_cost_adj AS "recvCostAdj",
            l.discount_pct AS "discountPct", l.line_discount AS "lineDiscount", l.doc_discount AS "docDiscount", l.discount_apart AS "discountApart", l.net_unit AS "netUnit", l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.cost_centre AS "costCentre"
       FROM purchase_order_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.po_id = ANY($2) ORDER BY l.po_id, l.line_no`, [companyId, ids])
  const g = await tx.query<{ poId: string; id: string; docNo: string; date: string; wh: string; deliveryNote: string; sku: string; qty: string }>(
    `SELECT COALESCE(gl.po_id, g.po_id) AS "poId", g.id, g.doc_no AS "docNo", g.doc_date AS date, g.wh, g.delivery_note AS "deliveryNote", gl.sku, gl.qty
       FROM goods_receipt g JOIN goods_receipt_line gl ON gl.company_id=g.company_id AND gl.receipt_id=g.id
      WHERE g.company_id=$1 AND COALESCE(gl.po_id, g.po_id) = ANY($2) ORDER BY 1, g.doc_date, g.doc_no, gl.po_line_no NULLS LAST, gl.line_no`, [companyId, ids])
  const lines = new Map<string, POLine[]>()
  for (const { poId, ...x } of l.rows) { const a = lines.get(poId) ?? []; a.push(x as POLine); lines.set(poId, a) }
  const grns = new Map<string, { id: string; docNo: string; date: string; wh: string; deliveryNote: string; lines: { sku: string; qty: string }[] }[]>()
  for (const { poId, ...x } of g.rows) {
    const list = grns.get(poId) ?? []; grns.set(poId, list)
    let d = list.find(y => y.id === x.id)
    if (!d) list.push(d = { id: x.id, docNo: x.docNo, date: x.date, wh: x.wh, deliveryNote: x.deliveryNote, lines: [] })
    d.lines.push({ sku: x.sku, qty: x.qty })
  }
  const chosen = await proc.chosenOrders(tx, companyId, 'purchase_order', ids)
  for (const row of r.rows) out.set(row.id, { ...row, ...(chosen.has(row.id) ? { buyOrder: chosen.get(row.id) } : {}), lines: lines.get(row.id) ?? [], grns: grns.get(row.id) ?? [] })
  return out
}

export interface GRNLine { lineNo: number | null; poLineNo: number | null; sku: string; name: string; description: string; qty: string; unitCost: string; value: string; taxCode: string | null; billed: string; toBill: string
  /** the order this line was received on (BR-40: a receipt can combine orders) and the unit it was counted in (BR-38) */
  poId: string | null; poNo: string | null; uom: string | null; uomFactor: string; uomMix?: boolean
  /** an item tracked by batch: the batches it came in with, each with its quantity and dates */
  batches?: ReceivedLot[] }
export interface GRNDoc { id: string; docNo: string; date: string; poId: string | null; poNo: string | null; supplierId: string; supplierName: string; wh: string; whName: string; branchId: string; deliveryNote: string; lines: GRNLine[]
  /** every order the receipt brought goods in for, first the one it was raised on */
  orders: { id: string; docNo: string }[] }

/** Goods receipts as posted, with what is still to bill on each line that is not on an order. */
export async function readGRNs(tx: Tx, companyId: string, ids: string[]): Promise<GRNDoc[]> {
  if (!ids.length) return []
  const h = (await tx.query<Omit<GRNDoc, 'lines' | 'orders'>>(
    `SELECT g.id, g.doc_no AS "docNo", g.doc_date AS date, g.po_id AS "poId", o.doc_no AS "poNo", g.supplier_id AS "supplierId", s.name AS "supplierName", g.wh, w.name AS "whName",
            COALESCE(g.branch_id, o.branch_id, w.branch_id) AS "branchId", g.delivery_note AS "deliveryNote"
       FROM goods_receipt g JOIN party s ON s.company_id=g.company_id AND s.id=g.supplier_id JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
       LEFT JOIN purchase_order o ON o.company_id=g.company_id AND o.id=g.po_id
      WHERE g.company_id=$1 AND g.id = ANY($2) ORDER BY g.doc_date DESC, g.doc_no DESC`, [companyId, ids])).rows
  const l = (await tx.query<GRNLine & { receiptId: string }>(
    `SELECT gl.receipt_id AS "receiptId", gl.line_no AS "lineNo", gl.po_line_no AS "poLineNo", gl.sku, i.name, gl.description, gl.qty, gl.unit_cost AS "unitCost", gl.value,
            COALESCE(gl.tax_code, ol.tax_code) AS "taxCode",
            COALESCE(CASE WHEN gl.po_line_no IS NULL THEN (SELECT sum(b.qty) FROM goods_receipt_billed b WHERE b.company_id=gl.company_id AND b.receipt_id=gl.receipt_id AND b.line_no=gl.line_no) END, 0) AS billed,
            CASE WHEN gl.po_line_no IS NOT NULL THEN COALESCE(gl.po_id, g.po_id) END AS "poId", lo.doc_no AS "poNo", gl.uom, gl.uom_factor AS "uomFactor", gl.uom_mix AS "uomMix"
       FROM goods_receipt_line gl JOIN goods_receipt g ON g.company_id=gl.company_id AND g.id=gl.receipt_id JOIN item i ON i.company_id=gl.company_id AND i.sku=gl.sku
       LEFT JOIN purchase_order_line ol ON ol.company_id=gl.company_id AND ol.po_id=COALESCE(gl.po_id, g.po_id) AND ol.line_no=gl.po_line_no
       LEFT JOIN purchase_order lo ON lo.company_id=gl.company_id AND lo.id=ol.po_id
      WHERE gl.company_id=$1 AND gl.receipt_id = ANY($2) ORDER BY gl.receipt_id, lo.doc_no NULLS LAST, gl.po_line_no NULLS LAST, gl.line_no`, [companyId, ids])).rows
  const moves = await receiptMoves(tx, companyId, ids)
  if (moves.size) for (const [key, got] of moves) {
    const mine = l.filter(x => `${x.receiptId}|${x.sku}` === key)
    lotsByLine(mine.map(x => x.qty), got)?.forEach((b, i) => { mine[i]!.batches = b })
  }
  return h.map(g => {
    const lines = l.filter(x => x.receiptId === g.id).map(({ receiptId: _r, ...x }) => ({ ...x, toBill: x.poLineNo === null ? D(x.qty).minus(x.billed).toFixed(4) : '0' }))
    const orders: { id: string; docNo: string }[] = g.poId ? [{ id: g.poId, docNo: g.poNo ?? '' }] : []
    for (const x of lines) if (x.poId && !orders.some(o => o.id === x.poId)) orders.push({ id: x.poId, docNo: x.poNo ?? '' })
    return { ...g, lines, orders }
  })
}
export const readGRN = async (tx: Tx, companyId: string, id: string) => (await readGRNs(tx, companyId, [id]))[0] ?? null

/** An order as the screens get it: its next steps, as this company's Process Setup allows them (approval, returns switched off). */
async function poOut<T extends PODoc>(tx: Tx, p: Principal, o: T) {
  const d = await proc.decorateOne(tx, p, 'purchase_order', { ...o, actions: poActions(p, o) })
  const def = await proc.currentDef(tx, p, 'purchase', o.branchId)
  return def?.steps.purchase_return === 'disabled' ? { ...d, actions: d.actions.filter(a => a !== 'return') } : d
}

/** Workflow Studio 2A: are this order's goods billed before they come in, and only then? */
export const billFirst = (o: PODoc) => !!o.buyOrder?.includes('bill_first')
const billOnlyFirst = (o: PODoc) => billFirst(o) && !o.buyOrder!.includes('receipt_first')
/** What may come in on an order line now: all that is due, or only what is already billed where the bill comes first. */
export const receivable = (o: PODoc, l: POLine) => billOnlyFirst(o) ? Decimal.min(l.toReceive, Decimal.max(0, l.transitQty ?? 0)) : D(l.toReceive)
/** Units of an order line that can be billed before they arrive: an import (15 Dec 3.1), or where the company bills first. */
export const billableAhead = (o: PODoc, l: POLine, overseas: boolean) => overseas || (billFirst(o) && (o.status === 'open' || o.status === 'partly_received'))
  ? Decimal.max(0, D(l.qty).minus(l.received).minus(l.transitQty ?? 0)) : D(0)
const billComesFirst = (o: PODoc) => proc.outOfTurn(`The supplier bill of ${o.docNo} comes before its goods. Enter the bill first, then receive what it billed.`)

/** The next valid steps on an order for this user, so screens show only buttons that will work. */
function poActions(p: Principal, o: PODoc) {
  const a: string[] = []
  const create = can(p, 'procurement', 'create'), post = can(p, 'procurement', 'post'), inBranch = canBranch(p, o.branchId)
  const received = o.lines.some(l => D(l.received).gt(0))
  const toReceive = o.lines.some(l => receivable(o, l).gt(0)), toBill = o.lines.some(l => D(l.toBill).gt(0))
  if (o.status === 'draft' && create && inBranch) a.push('edit', 'confirm', 'cancel')
  if ((o.status === 'open' || o.status === 'partly_received') && toReceive && post && inBranch) a.push('receive')
  // goods billed and still to come keep the order open: their value waits in Goods in Transit until they arrive
  const awaited = o.lines.some(l => D(l.transitQty ?? 0).gt(0))
  if (o.status === 'open' && !received && !awaited && create && inBranch) a.push('cancel')
  if (o.status === 'partly_received' && !awaited && create && inBranch) a.push('close')
  if ((toBill || (billFirst(o) && o.lines.some(l => billableAhead(o, l, false).gt(0)))) && can(p, 'finance', 'create')) a.push('bill')
  // goods received and not yet sent back can be returned to the supplier
  if (o.lines.some(l => D(l.received).gt(l.returned ?? 0)) && post && inBranch) a.push('return')
  return a
}

const POIn = z.object({
  supplierId: z.string().min(1), wh: z.string().min(1), date: docDate, expectedDate: dateStr.nullish(), supplierRef: z.string().max(60).default(''), notes: z.string().max(1000).default(''),
  lines: z.array(z.object({ sku: z.string().trim().toUpperCase().min(1), description: LineDesc, qty: decIn('Quantity', 4, true), unitPrice: decIn('Unit price', 4, false), taxCode: z.string().trim().toUpperCase().optional(),
    // BR-42: a discount on the line, as a percentage or an amount (not both); BR-38: the unit the quantity was entered in
    discountPct: pctIn.optional(), discount: decIn('Discount', 2, false).optional(), uom: z.string().trim().max(20).nullish(), mix: z.boolean().optional(),
    // 29 Dec: the line's own cost centre, where it is not the order's
    costCentre: CostCentreIn })).min(1).max(500),
  costCentre: CostCentreIn,
  // BR-42: a discount on the whole order, in the order's money, spread over the lines by their net
  docDiscount: decIn('Order discount', 2, false).optional(), roundOff: RoundOffIn,
  fx: FxIn,
})

/** An order line as it is stored: what writePOLines inserts, and what a change after receipt (BR-98) compares and updates. */
interface POLineRow { sku: string; description: string; qty: Decimal; unitPrice: Decimal; taxCode: string; vatRate: Decimal; net: Decimal; vat: Decimal
  discountPct: Decimal | null; lineDiscount: Decimal; docDiscount: Decimal; uom: string | null; uomFactor: Decimal; mix: boolean; apart: boolean; costCentre: string | null }
/** The cost one stock unit comes in at, as the net_unit column works it out (migrations 082 and 310). */
const netUnitOf = (r: Pick<POLineRow, 'qty' | 'unitPrice' | 'net' | 'lineDiscount' | 'docDiscount' | 'apart'>) => r.lineDiscount.plus(r.apart ? 0 : r.docDiscount).isZero() ? r.unitPrice : r.net.plus(r.apart ? r.docDiscount : 0).div(r.qty).toDecimalPlaces(4)

/** An order's lines worked out (units, tax, discounts, base-currency amounts) without writing anything, with the order's totals. */
async function preparePOLines(tx: Tx, p: Principal, b: z.infer<typeof POIn>, vatTreatment: string, rate?: Decimal) {
  const prepared = []
  const seen = new Set<string>()
  for (const l of b.lines) {
    if (seen.has(l.sku)) throw badRequest(`${l.sku} is listed twice. Put the total on one line.`)
    seen.add(l.sku)
    const it = await stockItem(tx, p.companyId, l.sku)
    checkQty(l.qty, it.decimals, l.sku)
    const itemTax = (await tx.query<{ tax_code: string }>('SELECT tax_code FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, l.sku])).rows[0]!.tax_code
    // UAT 14 Dec: mixed units (2 CTN 10 PKT) are kept in the stock unit, and the line says it was entered so
    const unit = l.mix ? { uom: null, factor: D(1) } : await lineUnitOf(tx, p.companyId, l.sku, l.uom)
    const discount = lineDiscountOf(l.sku, l.qty, l.unitPrice, l.discountPct, l.discount)
    prepared.push({ ...l, unit, discount, tax: await purchaseTax(tx, p.companyId, vatTreatment, l.taxCode, itemTax) })
  }
  // D9: line discount first, then the order discount spread by the net of each line; VAT on what is left
  const docDiscount = b.docDiscount ?? D(0)
  const calc = calcPurchase(prepared.map((l, i) => ({ key: String(i), qty: l.qty, unitPrice: l.unitPrice, lineDiscount: l.discount, vatRate: l.tax.rate })), docDiscount, rate && b.fx ? await currencyDecimals(tx, p.companyId, b.fx.currency) : 2)
  let payableVat = D(0), fxPayable = D(0), baseNet = D(0)
  const cv = (x: Decimal) => rate ? r2(x.mul(rate)) : x
  const rows: POLineRow[] = []
  for (const [i, l] of prepared.entries()) {
    const c0 = calc.lines[i]!
    if (c0.taxable.isNeg()) throw badRequest(`${l.sku}: the discounts are more than the line amount.`)
    if (rate && c0 && l.tax.kind !== 'reverse') fxPayable = fxPayable.plus(c0.vat)
    const c = { taxable: cv(c0.taxable), vat: cv(c0.vat), lineDiscount: cv(c0.lineDiscount), docDiscountShare: cv(c0.docDiscountShare) }
    if (rate) l.unitPrice = r4(l.unitPrice.mul(rate))
    baseNet = baseNet.plus(c.taxable)
    rows.push({ sku: l.sku, description: l.description, qty: D(l.qty.toFixed(4)), unitPrice: D(l.unitPrice.toFixed(4)), taxCode: l.tax.code, vatRate: D(l.tax.rate.toFixed(5)), net: D(c.taxable.toFixed(2)), vat: D(c.vat.toFixed(2)),
      discountPct: l.discountPct && l.discountPct.gt(0) ? D(l.discountPct.toFixed(4)) : null, lineDiscount: D(c.lineDiscount.toFixed(2)), docDiscount: D(c.docDiscountShare.toFixed(2)), uom: l.unit.uom, uomFactor: D(l.unit.factor.toFixed(6)), mix: !!l.mix, apart: true, costCentre: l.costCentre ?? null })
    if (l.tax.kind !== 'reverse') payableVat = payableVat.plus(c.vat)
  }
  // Reverse-charge VAT is accounted for by us, not paid to the supplier, so it is not in the order total.
  // the round-off is part of the total and never of the VAT
  const fxRoundOff = rate ? r2(b.roundOff ?? 0) : null, roundOff = cv(r2(b.roundOff ?? 0))
  return { rows, subtotal: baseNet, vat: payableVat, roundOff, fxRoundOff, total: withRoundOff(baseNet.plus(payableVat), roundOff), docDiscount: cv(docDiscount), fxTotal: rate ? withRoundOff(calc.taxable.plus(fxPayable), fxRoundOff!) : null }
}

async function insertPOLine(tx: Tx, companyId: string, id: string, lineNo: number, l: POLineRow) {
  await tx.query(
    `INSERT INTO purchase_order_line (company_id, po_id, line_no, sku, description, qty, unit_price, tax_code, vat_rate, net, vat, discount_pct, line_discount, doc_discount, uom, uom_factor, uom_mix, discount_apart, cost_centre)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [companyId, id, lineNo, l.sku, l.description, l.qty.toFixed(4), l.unitPrice.toFixed(4), l.taxCode, l.vatRate.toFixed(5), l.net.toFixed(2), l.vat.toFixed(2),
      l.discountPct ? l.discountPct.toFixed(4) : null, l.lineDiscount.toFixed(2), l.docDiscount.toFixed(2), l.uom, l.uomFactor.toFixed(6), l.mix, l.apart, l.costCentre])
}

/** Write an order's lines. `rate` (MC-03): the prices and discounts given are in the order's foreign currency; the order
 *  is calculated in it and each line converted to the base currency at the rate. Returns the own-currency total then. */
async function writePOLines(tx: Tx, p: Principal, id: string, b: z.infer<typeof POIn>, vatTreatment: string, rate?: Decimal): Promise<{ fxTotal: Decimal | null; fxRoundOff: Decimal | null }> {
  const x = await preparePOLines(tx, p, b, vatTreatment, rate)
  let n = 0
  for (const l of x.rows) await insertPOLine(tx, p.companyId, id, ++n, l)
  await tx.query('UPDATE purchase_order SET subtotal=$3, vat=$4, total=$5, doc_discount=$6, round_off=$7, fx_round_off=$8, cost_centre=$9 WHERE company_id=$1 AND id=$2',
    [p.companyId, id, x.subtotal.toFixed(2), x.vat.toFixed(2), x.total.toFixed(2), x.docDiscount.toFixed(2), x.roundOff.toFixed(2), x.fxRoundOff?.toFixed(4) ?? null, b.costCentre ?? null])
  return { fxTotal: x.fxTotal, fxRoundOff: x.fxRoundOff }
}

interface ChargeIn { supplierId: string; supplierInvoiceNo: string; chargeType: string; description: string; amount: Decimal; taxCode?: string; dueDate?: string }

/**
 * Landed cost. Each charge becomes a bill of its own, owed to its supplier (forwarder, transporter, customs),
 * linked to the main bill. Its amount (net of VAT) is spread over the main bill's item lines by value or by
 * quantity, the last line taking the rounding. For each line, the share for stock the company still holds
 * raises the item's average cost (Dr Inventory); the share for goods already sold goes to cost of goods sold.
 */
async function postLandedCharges(tx: Tx, p: Principal, f: { billId: string; billNo: string; date: string; branchId: string; allocateBy: 'value' | 'qty'; charges: ChargeIn[];
  items: { lineNo: number; sku: string; qty: Decimal; net: Decimal }[] }) {
  if (!f.items.length) throw badRequest('Landed charges need item lines from a purchase order on the bill to spread over.')
  const basis = f.items.map(i => f.allocateBy === 'qty' ? i.qty : i.net)
  const base = basis.reduce((a, b) => a.plus(b), D(0))
  if (base.isZero()) throw badRequest('The item lines have no value to spread the charges over. Spread by quantity instead.')
  const charges = []
  const perLine = new Map<number, { sku: string; qty: Decimal; net: Decimal; charges: Decimal }>(f.items.map(i => [i.lineNo, { sku: i.sku, qty: i.qty, net: i.net, charges: D(0) }]))
  for (const c of f.charges) {
    const s = await supplier(tx, p.companyId, c.supplierId)
    const type = (await checkListValue(tx, p.companyId, 'landed_charge', c.chargeType)).code
    const tax = await purchaseTax(tx, p.companyId, s.vat_treatment, c.taxCode, 'SR')
    const net = c.amount, vat = r2(net.mul(tax.rate))
    const payable = tax.kind === 'reverse' ? net : net.plus(vat)
    const id = randomUUID()
    const docNo = await nextDocNo(tx, p.companyId, 'BILL', f.date)
    const due = c.dueDate ?? addDays(f.date, s.credit_days)
    try {
      await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by, landed_for)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, f.date, due, s.id, c.supplierInvoiceNo, f.branchId, net.toFixed(2), vat.toFixed(2), payable.toFixed(2), `${type} for bill ${f.billNo}`, p.userId, f.billId])
      gatePosting(tx, p, 'bill', id)
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw conflict(`Invoice ${c.supplierInvoiceNo} from ${s.name} has already been entered.`)
      throw e
    }
    await tx.query(`INSERT INTO purchase_bill_line (company_id, bill_id, line_no, charge_type, description, qty, unit_price, tax_code, net, vat) VALUES ($1,$2,1,$3,$4,1,$5,$6,$7,$8)`,
      [p.companyId, id, type, c.description || `${type} for bill ${f.billNo}`, net.toFixed(4), tax.code, net.toFixed(2), vat.toFixed(2)])
    const jl: PostLine[] = []
    const fifo = (await valuationOf(tx, p.companyId)).method === 'fifo'
    let left = net
    const led = await itemPosting(tx, p.companyId, f.items.map(x => x.sku))
    for (const [k, it] of f.items.entries()) {
      const share = k === f.items.length - 1 ? left : r2(net.mul(basis[k]!).div(base))
      left = left.minus(share)
      // Only the part of the billed quantity the company still holds can carry the cost.
      await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.companyId, it.sku])
      const cost = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, it.sku])).rows[0]!
      const held = Decimal.min(D(cost.qty), it.qty)
      const toStock = held.gt(0) ? r2(share.mul(held).div(it.qty)) : D(0)
      const toCogs = share.minus(toStock)
      let avgAfter = D(cost.qty).gt(0) ? D(cost.avg_cost).plus(toStock.div(cost.qty)).toDecimalPlaces(4) : D(cost.avg_cost)
      if (toStock.gt(0) && fifo) avgAfter = await addCostToLayers(tx, p.companyId, it.sku, toStock, held)
      else if (toStock.gt(0)) await tx.query('UPDATE item_cost SET avg_cost=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, it.sku, avgAfter.toFixed(4)])
      await addBookValue(tx, p.companyId, it.sku, toStock)
      await recordCostAdjust(tx, p.companyId, { sku: it.sku, date: f.date, amount: toStock, sourceType: 'bill_landed', sourceId: id, docNo })
      await tx.query(`INSERT INTO landed_cost_alloc (company_id, bill_id, charge_bill_id, bill_line_no, sku, qty, amount, to_stock, to_cogs, avg_before, avg_after)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, f.billId, id, it.lineNo, it.sku, it.qty.toFixed(4), share.toFixed(2), toStock.toFixed(2), toCogs.toFixed(2), D(cost.avg_cost).toFixed(4), avgAfter.toFixed(4)])
      jl.push({ ...led.to('inventory', it.sku), debit: toStock }, { ...led.to('cogs', it.sku), debit: toCogs })
      perLine.get(it.lineNo)!.charges = perLine.get(it.lineNo)!.charges.plus(share)
    }
    if (vat.gt(0)) {
      jl.push({ purpose: 'vat_in', debit: vat })
      if (tax.kind === 'reverse') jl.push({ purpose: 'vat_out', credit: vat })
    }
    jl.push({ purpose: 'ap', credit: payable, partyId: s.id })
    const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId: f.branchId, sourceType: 'purchase_bill', sourceId: id,
      narration: `${type} bill ${docNo} (${c.supplierInvoiceNo}) from ${s.name}, landed cost of ${f.billNo}`, lines: jl })
    await audit(tx, p, 'post', 'purchase_bill', id, null, { docNo, landedFor: f.billNo, chargeType: type, supplierId: s.id, total: payable.toFixed(2) }, undefined)
    charges.push({ id, docNo, supplierId: s.id, supplierName: s.name, chargeType: type, subtotal: net.toFixed(2), vat: vat.toFixed(2), total: payable.toFixed(2), journal: j?.docNo ?? null })
  }
  const lines = [...perLine.entries()].map(([lineNo, l]) => ({
    lineNo, sku: l.sku, qty: l.qty.toFixed(4), goods: l.net.toFixed(2), charges: l.charges.toFixed(2), landed: l.net.plus(l.charges).toFixed(2),
    landedUnitCost: l.net.plus(l.charges).div(l.qty).toDecimalPlaces(4).toFixed(4),
  }))
  return { charges, lines }
}

/** A draft purchase order. Used by the order screen and by awarding a request for quotation. */
export const PurchaseOrderIn = POIn
export async function createPO(tx: Tx, p: Principal, b: z.infer<typeof POIn>, ip?: string, opts: { fromRfq?: boolean } = {}) {
  const s = await supplier(tx, p.companyId, b.supplierId)
  await checkCostCentres(tx, p.companyId, b)
  b.fx = await withPartyCurrency(tx, p.companyId, b.fx, s.currency, b.date, s.base)
  const fxc = await fxCols(tx, p.companyId, b.fx)
  await requireAllowedCurrency(tx, p.companyId, s.id, fxc[0])
  const w = await warehouse(tx, p.companyId, b.wh)
  requireBranch(p, w.branchId)
  // Process Setup: where supplier quotes or a purchase request are mandatory, an order comes from an awarded RFQ
  if (!opts.fromRfq) {
    const amount = () => ({ amount: b.lines.reduce((t, l) => t + l.qty.mul(l.unitPrice).toNumber(), 0) })
    await proc.requirePrior(tx, p, 'purchase', 'rfq', w.branchId, 'award a request for quotation to make the purchase order', amount)
    await proc.requirePrior(tx, p, 'purchase', 'material_request', w.branchId, 'raise a purchase request, have it approved and ask suppliers for quotes; the order comes from the quote awarded', amount)
  }
  await proc.requireFields(tx, p, 'purchase', 'purchase_order', w.branchId, { supplierRef: b.supplierRef, expectedDate: b.expectedDate, notes: b.notes })
  const id = randomUUID()
  const docNo = await proc.docNo(tx, p, 'purchase', 'PO', b.date, w.branchId)
  await tx.query(`INSERT INTO purchase_order (company_id, id, doc_no, doc_date, supplier_id, wh, branch_id, expected_date, supplier_ref, notes, created_by)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [p.companyId, id, docNo, b.date, s.id, w.id, w.branchId, b.expectedDate ?? null, b.supplierRef, b.notes, p.userId])
  const w0 = await writePOLines(tx, p, id, b, s.vat_treatment, pricingRate(b.fx, fxc))
  await tagFx(tx, 'purchase_order', p.companyId, id, fxc, w0.fxTotal, w0.fxRoundOff)
  await audit(tx, p, 'create', 'purchase_order', id, null, { docNo, supplierId: s.id, wh: w.id, lines: b.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed(), unitPrice: l.unitPrice.toFixed() })) }, ip)
  await proc.pin(tx, p, 'purchase_order', id, w.branchId)
  const o = (await readPO(tx, p.companyId, id))!
  return poOut(tx, p, o)
}

/** Open purchase order lines for an item (awaiting approval, open or partly received; never cancelled, closed or
 *  fully received) with what is still to come, oldest first. In one warehouse when given. Every branch: the caller
 *  decides what a branch-limited user may open. */
export async function openPOLines(tx: Tx, companyId: string, sku: string, wh?: string) {
  return (await tx.query<{ poId: string; docNo: string; date: string; expected: string | null; status: string; supplierId: string; supplierName: string; wh: string; whName: string; branchId: string; branchName: string; raisedBy: string | null; qty: string; toCome: string }>(
    `SELECT o.id AS "poId", o.doc_no AS "docNo", to_char(o.doc_date,'YYYY-MM-DD') AS date, to_char(o.expected_date,'YYYY-MM-DD') AS expected, o.status, o.supplier_id AS "supplierId", s.name AS "supplierName",
            o.wh, w.name AS "whName", o.branch_id AS "branchId", b.name AS "branchName", u.name AS "raisedBy", sum(l.qty) AS qty, sum(greatest(l.qty - l.received_qty, 0)) AS "toCome"
       FROM purchase_order o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id
       JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
       JOIN branch b ON b.company_id=o.company_id AND b.id=o.branch_id LEFT JOIN app_user u ON u.company_id=o.company_id AND u.id=o.created_by
      WHERE o.company_id=$1 AND l.sku=$2 AND o.status IN ('draft','open','partly_received') AND ($3::text IS NULL OR o.wh=$3)
      GROUP BY o.company_id, o.id, s.name, w.name, b.name, u.name HAVING sum(greatest(l.qty - l.received_qty, 0)) > 0
      ORDER BY o.doc_date, o.doc_no`, [companyId, sku, wh ?? null])).rows
}

/**
 * BRD v1.3, BR-98: change a purchase order after goods have come in on it. The order is changed in place, never sent back to
 * draft, and every line keeps its number (goods receipts, bills, returns and landed costs point to it):
 *  - lines can be added, and dates, the supplier's reference and notes changed;
 *  - a line with nothing received can change in quantity, price, discount, unit and tax code;
 *  - a line with goods received can only have its quantity raised or lowered, never below what was received: the goods came
 *    in at its cost (stock and goods received not invoiced were posted at it, and the bill clears them at it), so its price,
 *    discounts, unit and tax code stay. A different price from the supplier goes on the supplier's bill, as today;
 *  - a line already on a supplier bill does not change at all;
 *  - no line is removed (the database refuses it once the order is issued), and the supplier, warehouse and currency stay.
 * The status follows: something still to come in makes it partly received, otherwise received. Logged as a change.
 */
async function amendReceived(tx: Tx, p: Principal, before: PODoc, b: z.infer<typeof POIn> & { version: number }, ip?: string) {
  // client answer 15 Dec (4.9): only "Admin with full power" changes an order once goods have come in on it
  if (!isFullAdmin(p)) throw forbidden('Goods have been received on this order: only an Admin can change it now.')
  if (b.supplierId !== before.supplierId) throw badRequest('Goods have been received on this order, so its supplier cannot change.')
  if (b.wh !== before.wh) throw badRequest('Goods have been received on this order, so the warehouse they go to cannot change.')
  const base = await baseCurrency(tx, p.companyId)
  const curNow = b.fx && b.fx.currency !== base ? b.fx.currency : null
  if (curNow !== (before.currency && before.currency !== base ? before.currency : null)) throw badRequest('Goods have been received on this order, so its currency cannot change.')
  const given = new Map(b.lines.map(l => [l.sku, l]))
  const missing = before.lines.filter(l => !given.has(l.sku))
  if (missing.length) throw badRequest(`${missing.map(l => l.sku).join(', ')} cannot be removed: goods have been received on this order, so its lines stay. Lower a quantity instead, never below what was received.`)
  // the order keeps the exchange rate it was issued and received at: the received goods were valued at it
  const fx = b.fx && curNow && before.fxRate ? { ...b.fx, rate: D(before.fxRate) } : b.fx
  // the lines it had, in their order (each keeps its own description when none is given), then the new ones: so each line keeps its number
  const ordered = { ...b, fx, lines: [...before.lines.map(l => { const g = given.get(l.sku)!; return { ...g, description: g.description || l.description } }), ...b.lines.filter(l => !before.lines.some(x => x.sku === l.sku))] }
  const s = await supplier(tx, p.companyId, b.supplierId)
  const fxc = await fxCols(tx, p.companyId, fx)
  const x = await preparePOLines(tx, p, ordered, s.vat_treatment, pricingRate(fx, fxc))
  const changed: string[] = []
  for (const [i, was] of before.lines.entries()) {
    const now = x.rows[i]!
    now.apart = !!was.discountApart // a line keeps the way its goods were costed
    const same = { qty: D(was.qty).eq(now.qty), price: D(was.unitPrice).eq(now.unitPrice) && D(was.lineDiscount).eq(now.lineDiscount) && D(was.docDiscount).eq(now.docDiscount) && D(was.discountPct ?? 0).eq(now.discountPct ?? 0),
      tax: was.taxCode === now.taxCode, unit: (was.uom ?? null) === (now.uom ?? null) && D(was.uomFactor).eq(now.uomFactor) && !!was.uomMix === now.mix, net: D(was.net).eq(now.net) && D(was.vat).eq(now.vat) }
    const all = same.qty && same.price && same.tax && same.unit && same.net && was.description === now.description
    if (!all) changed.push(was.sku)
    if (D(was.billed).gt(0) && !all) throw badRequest(`${was.sku} is already on a supplier bill, so it cannot change.${!same.net && same.qty && same.price ? ' The order discount is spread over every line: leave it as it is.' : ''}`)
    if (D(was.received).gt(0)) {
      if (now.qty.lt(D(was.received))) throw badRequest(`${was.sku}: ${D(was.received).toFixed()} already received, so the quantity cannot go below that.`)
      if (!same.unit) throw badRequest(`${was.sku}: goods have been received on this line, so its unit cannot change.`)
      if (!same.tax) throw badRequest(`${was.sku}: goods have been received on this line, so its tax code cannot change. Choose the tax code on the supplier's bill.`)
      if (!D(was.unitPrice).eq(now.unitPrice) || !D(was.discountPct ?? 0).eq(now.discountPct ?? 0)) throw badRequest(`${was.sku}: goods came in at this line's cost, so its price and discount cannot change. Put the supplier's price on their bill instead.`)
      if (!D(was.netUnit).eq(netUnitOf(now))) throw badRequest(`${was.sku}: this change would alter the cost the received goods came in at (the order discount is spread over every line). Leave the order discount and this line's quantity as they are.`)
    }
  }
  const added = x.rows.slice(before.lines.length)
  // 29 Dec: a cost centre moves no goods and changes no price, so it can still be put right
  const ccChanged = (before.costCentre ?? null) !== (b.costCentre ?? null) || before.lines.some((l, i) => (l.costCentre ?? null) !== x.rows[i]!.costCentre)
  if (!changed.length && !added.length && !ccChanged && String(before.expectedDate ?? '').slice(0, 10) === String(b.expectedDate ?? '').slice(0, 10) && before.supplierRef === b.supplierRef && before.notes === b.notes && D(before.docDiscount ?? 0).eq(x.docDiscount) && D(before.roundOff).eq(x.roundOff)) throw badRequest('Nothing was changed on the order.')
  const left = x.rows.some((r, i) => r.qty.gt(D(before.lines[i]?.received ?? 0)))
  const status = left ? 'partly_received' : 'received'
  const r = await tx.query(`UPDATE purchase_order SET expected_date=$3, supplier_ref=$4, notes=$5, status=$6, subtotal=$7, vat=$8, total=$9, doc_discount=$10, fx_total=$11, round_off=$13, fx_round_off=$14, version=version+1
                             WHERE company_id=$1 AND id=$2 AND status IN ('partly_received','received') AND version=$12`,
    [p.companyId, before.id, b.expectedDate ?? null, b.supplierRef, b.notes, status, x.subtotal.toFixed(2), x.vat.toFixed(2), x.total.toFixed(2), x.docDiscount.toFixed(2), fxc[0] && x.fxTotal ? x.fxTotal.toFixed(4) : null, b.version, x.roundOff.toFixed(2), x.fxRoundOff?.toFixed(4) ?? null])
  if (!r.rowCount) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
  for (const [i, was] of before.lines.entries()) {
    if (!changed.includes(was.sku)) continue
    const l = x.rows[i]!
    await tx.query(`UPDATE purchase_order_line SET description=$4, qty=$5, unit_price=$6, tax_code=$7, vat_rate=$8, net=$9, vat=$10, discount_pct=$11, line_discount=$12, doc_discount=$13, uom=$14, uom_factor=$15, uom_mix=$16
                     WHERE company_id=$1 AND po_id=$2 AND line_no=$3`,
      [p.companyId, before.id, was.lineNo, l.description, l.qty.toFixed(4), l.unitPrice.toFixed(4), l.taxCode, l.vatRate.toFixed(5), l.net.toFixed(2), l.vat.toFixed(2),
        l.discountPct ? l.discountPct.toFixed(4) : null, l.lineDiscount.toFixed(2), l.docDiscount.toFixed(2), l.uom, l.uomFactor.toFixed(6), l.mix])
  }
  if (ccChanged) {
    await tx.query('UPDATE purchase_order SET cost_centre=$3 WHERE company_id=$1 AND id=$2', [p.companyId, before.id, b.costCentre ?? null])
    for (const [i, was] of before.lines.entries()) await tx.query('UPDATE purchase_order_line SET cost_centre=$4 WHERE company_id=$1 AND po_id=$2 AND line_no=$3', [p.companyId, before.id, was.lineNo, x.rows[i]!.costCentre])
  }
  let n = before.lines.reduce((m, l) => Math.max(m, l.lineNo), 0)
  for (const l of added) await insertPOLine(tx, p.companyId, before.id, ++n, l)
  const { grns: _g, ...was } = before; void _g
  await audit(tx, p, 'amend', 'purchase_order', before.id, was, { ...b, afterReceipt: true, status, changedLines: changed, addedLines: added.map(l => l.sku) }, ip)
  const o = (await readPO(tx, p.companyId, before.id))!
  return poOut(tx, p, o)
}

/**
 * One landed cost voucher on a goods receipt: the charges from one supplier become one bill owed to them, spread over the
 * receipt's order lines by value or quantity (the last line takes the rounding). Shared by the Landed Costs screen and by
 * the goods receipt form, where each charge line names its own supplier (20 Dec): one voucher and bill per supplier invoice.
 */
type LandedReceipt = { id: string; docNo: string; /** the receipt's own (first) order; none when it was received without one */ poId: string | null; /** every order on it, comma separated */ poNo: string; wh: string; branchId: string }
interface LandedLine { poId: string | null; poLineNo: number | null; lineNo: number | null; sku: string; qty: string; unitCost: string; value: string }
const forOrders = (g: LandedReceipt) => g.poNo ? ` (${g.poNo})` : ''
/** Every order a receipt took goods for, oldest first, as text (a query on goods_receipt g). */
const RECEIPT_ORDERS = `COALESCE((SELECT string_agg(o2.doc_no, ', ' ORDER BY o2.doc_date, o2.doc_no) FROM goods_receipt_order go JOIN purchase_order o2 ON o2.company_id=go.company_id AND o2.id=go.po_id WHERE go.company_id=g.company_id AND go.receipt_id=g.id), '')`
type LandedCharge = { label: string; vat: boolean; amount: Decimal; chargeType?: string | null }
/** The receipt's stock lines and what the charges are spread on: their value or their quantity. Services and non-stock items on
 *  it (possible without an order) went straight to cost and carry none. */
async function landedBasis(tx: Tx, companyId: string, receiptId: string, allocateBy: 'value' | 'qty') {
  const lines = (await tx.query<LandedLine>(
    `SELECT CASE WHEN gl.po_line_no IS NOT NULL THEN gl.po_id END AS "poId", gl.po_line_no AS "poLineNo", gl.line_no AS "lineNo", gl.sku, gl.qty, gl.unit_cost AS "unitCost", gl.value
       FROM goods_receipt_line gl JOIN item i ON i.company_id=gl.company_id AND i.sku=gl.sku
       LEFT JOIN purchase_order o ON o.company_id=gl.company_id AND o.id=gl.po_id
      WHERE gl.company_id=$1 AND gl.receipt_id=$2 AND i.kind='stock' ORDER BY o.doc_date NULLS LAST, o.doc_no, gl.po_line_no, gl.line_no`, [companyId, receiptId])).rows
  if (!lines.length) throw badRequest('Landed costs go into the cost of stock items, and this receipt has none.')
  const basis = lines.map(l => allocateBy === 'qty' ? D(l.qty) : D(l.value))
  const base = basis.reduce((a, x) => a.plus(x), D(0))
  if (!base.gt(0)) throw badRequest('Nothing to spread the charges over. Spread by quantity instead.')
  return { lines, basis, base }
}
/** Spreads a landed cost's net amount over the receipt's lines, the last line taking the rounding: the part for stock
 *  still held raises the item's cost, the part for goods already sold goes to cost of goods sold. Returns the journal's
 *  debit lines and what each line took. */
async function spreadLanded(tx: Tx, p: Principal, lines: LandedLine[], basis: Decimal[], base: Decimal,
  net: Decimal, date: string, id: string, docNo: string) {
      const jl: PostLine[] = []
      const fifo = (await valuationOf(tx, p.companyId)).method === 'fifo'
      let left = net
      const alloc = []
      // what is still held of an item is counted once, also when it is on two lines (the same item on two orders)
      const counted = new Map<string, Decimal>()
      const led = await itemPosting(tx, p.companyId, lines.map(l => l.sku))
      for (const [k, l] of [...lines].sort(bySku).entries()) {
        const at = lines.indexOf(l)
        const share = k === lines.length - 1 ? left : r2(net.mul(basis[at]!).div(base))
        left = left.minus(share)
        await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.companyId, l.sku])
        const cost = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, l.sku])).rows[0]!
        const qty = D(l.qty)
        const held = Decimal.max(0, Decimal.min(D(cost.qty).minus(counted.get(l.sku) ?? 0), qty))
        counted.set(l.sku, held.plus(counted.get(l.sku) ?? 0))
        const toStock = held.gt(0) ? r2(share.mul(held).div(qty)) : D(0)
        const toCogs = share.minus(toStock)
        let avgAfter = D(cost.qty).gt(0) ? D(cost.avg_cost).plus(toStock.div(cost.qty)).toDecimalPlaces(4) : D(cost.avg_cost)
        if (toStock.gt(0) && fifo) avgAfter = await addCostToLayers(tx, p.companyId, l.sku, toStock, held)
        else if (toStock.gt(0)) await tx.query('UPDATE item_cost SET avg_cost=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, l.sku, avgAfter.toFixed(4)])
        await addBookValue(tx, p.companyId, l.sku, toStock)
        await recordCostAdjust(tx, p.companyId, { sku: l.sku, date, amount: toStock, sourceType: 'landed_voucher', sourceId: id, docNo })
        await tx.query(`INSERT INTO landed_voucher_alloc (company_id, voucher_id, po_line_no, sku, qty, unit_cost, amount, to_stock, to_cogs, avg_before, avg_after, po_id, line_no) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [p.companyId, id, l.poLineNo, l.sku, qty.toFixed(4), D(l.unitCost).toFixed(4), share.toFixed(2), toStock.toFixed(2), toCogs.toFixed(2), D(cost.avg_cost).toFixed(4), avgAfter.toFixed(4), l.poId, l.lineNo])
        if (toStock.gt(0)) jl.push({ ...led.to('inventory', l.sku), debit: toStock })
        if (toCogs.gt(0)) jl.push({ ...led.to('cogs', l.sku), debit: toCogs })
        alloc.push({ poId: l.poId, poLineNo: l.poLineNo, lineNo: l.lineNo, sku: l.sku, qty: qty.toFixed(4), unitCost: D(l.unitCost).toFixed(4), amount: share.toFixed(2), toStock: toStock.toFixed(2), toCogs: toCogs.toFixed(2), avgBefore: D(cost.avg_cost).toFixed(4), avgAfter: avgAfter.toFixed(4) })
      }
      return { jl, alloc }
}

async function postLandedVoucher(tx: Tx, p: Principal, g: LandedReceipt,
  b: { supplierId: string; supplierInvoiceNo: string; allocateBy: 'value' | 'qty'; date: string; charges: LandedCharge[] }, ip?: string) {
      const charges = b.charges
      const s = await supplier(tx, p.companyId, b.supplierId)
      const { lines, basis, base } = await landedBasis(tx, p.companyId, g.id, b.allocateBy)
      // the charges bill: one line per charge, VAT where ticked (reverse charge for an overseas supplier)
      const taxed = []
      for (const c of charges) taxed.push({ ...c, tax: c.vat ? await purchaseTax(tx, p.companyId, s.vat_treatment, undefined, 'SR') : await taxCode(tx, p.companyId, 'EX') })
      const calc = calcDocument(taxed.map((c, i) => ({ key: String(i), qty: D(1), unitPrice: c.amount, vatRate: c.tax.rate })))
      const rcVat = taxed.reduce((sum, c, i) => c.tax.kind === 'reverse' ? sum.plus(calc.lines[i]!.vat) : sum, D(0))
      const net = calc.taxable, payable = calc.taxable.plus(calc.vat).minus(rcVat)
      const billId = randomUUID()
      const billNo = await nextDocNo(tx, p.companyId, 'BILL', b.date)
      const due = addDays(b.date, s.credit_days)
      try {
        await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [p.companyId, billId, billNo, b.date, due, s.id, b.supplierInvoiceNo, g.branchId, net.toFixed(2), calc.vat.toFixed(2), payable.toFixed(2),
            `Landed cost on ${g.docNo}${forOrders(g)}: ${charges.map(c => c.label).join(', ')}`, p.userId])
        gatePosting(tx, p, 'bill', billId)
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict(`Invoice ${b.supplierInvoiceNo} from ${s.name} has already been entered.`)
        throw e
      }
      for (const [i, c] of taxed.entries())
        await tx.query(`INSERT INTO purchase_bill_line (company_id, bill_id, line_no, charge_type, description, qty, unit_price, tax_code, net, vat) VALUES ($1,$2,$3,$4,$5,1,$6,$7,$8,$9)`,
          [p.companyId, billId, i + 1, c.label, `${c.label} on ${g.docNo}`, c.amount.toFixed(4), c.tax.code, calc.lines[i]!.taxable.toFixed(2), calc.lines[i]!.vat.toFixed(2)])
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'LCV', b.date)
      try {
        // one voucher per receipt: two people adding one at once, the second is refused here
        await tx.query(`INSERT INTO landed_voucher (company_id, id, doc_no, doc_date, receipt_id, po_id, supplier_id, supplier_invoice_no, charge_bill_id, allocate_by, total, created_by)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [p.companyId, id, docNo, b.date, g.id, g.poId, s.id, b.supplierInvoiceNo, billId, b.allocateBy, net.toFixed(2), p.userId])
        gatePosting(tx, p, 'landed_cost', id)
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict(`${g.docNo} already has landed costs.`)
        throw e
      }
      for (const [i, c] of charges.entries())
        await tx.query('INSERT INTO landed_voucher_charge (company_id, voucher_id, line_no, label, amount, vat, charge_type) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, i + 1, c.label, c.amount.toFixed(2), c.vat, c.chargeType ?? null])
      const { jl, alloc } = await spreadLanded(tx, p, lines, basis, base, net, b.date, id, docNo)
      if (calc.vat.gt(0)) jl.push({ purpose: 'vat_in', debit: calc.vat })
      if (rcVat.gt(0)) jl.push({ purpose: 'vat_out', credit: rcVat })
      jl.push({ purpose: 'ap', credit: payable, partyId: s.id })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: g.branchId, sourceType: 'purchase_bill', sourceId: billId,
        narration: `Landed cost ${docNo} on ${g.docNo}: bill ${billNo} (${b.supplierInvoiceNo}) from ${s.name}`, costCentre: await partyCostCentre(tx, p.companyId, s.id), lines: jl })
      await audit(tx, p, 'post', 'purchase_bill', billId, null, { docNo: billNo, landedVoucher: docNo, supplierInvoiceNo: b.supplierInvoiceNo, supplierId: s.id, total: payable.toFixed(2) }, ip)
      await audit(tx, p, 'create', 'landed_voucher', id, null, { docNo, receipt: g.docNo, supplierId: s.id, total: net.toFixed(2), allocateBy: b.allocateBy }, ip)
      return { id, docNo, date: b.date, receiptId: g.id, receiptNo: g.docNo, poId: g.poId, poNo: g.poNo, supplierId: s.id as string | null, supplierInvoiceNo: b.supplierInvoiceNo, chargeBillId: billId as string | null, chargeBillNo: billNo as string | null,
        payableAccount: null as string | null, allocateBy: b.allocateBy, total: net.toFixed(2), vat: calc.vat.toFixed(2), payable: payable.toFixed(2), journal: j?.docNo ?? null, charges: charges.map(c => ({ label: c.label, amount: c.amount.toFixed(2), vat: c.vat })), alloc }
}

/** 20 Dec (client): landed costs typed with the goods receipt, if any; each charge line has its own supplier and invoice.
 *  21 Dec: a charge may name its charge type; a type owed on its own account (the charge types master) needs no supplier. */
const LandedOnReceiptZ = z.object({
  allocateBy: z.enum(['value', 'qty']).default('value'),
  charges: z.array(z.object({ supplierId: z.string().trim().max(60).default(''), supplierInvoiceNo: z.string().trim().max(60).default(''), chargeType: z.string().trim().max(80).nullish(),
    label: z.string().trim().min(1, 'Name each charge (freight, customs duty…).').max(80), amount: z.union([z.string(), z.number()]), vat: z.boolean().default(false) })).max(20),
}).optional()

/** The settings of the landed cost charge types: the account each is owed on (none: its supplier's bill) and its VAT default. */
export async function chargeSettings(tx: Tx, companyId: string) {
  const rows = (await tx.query<{ code: string; payableAccount: string | null; vatDefault: boolean }>(
    `SELECT code, payable_account AS "payableAccount", vat_default AS "vatDefault" FROM landed_charge_setting WHERE company_id=$1`, [companyId])).rows
  return new Map(rows.map(r => [r.code, r]))
}
/** An account a landed cost may be owed on: an active liability account of the company's own, not a control account
 *  with its own ledger (payables, VAT, salaries…), which are kept by their own documents. */
export async function payableAccountOk(tx: Tx, companyId: string, code: string) {
  const a = (await tx.query<{ code: string; name: string; type: string; purpose: string | null; active: boolean }>(
    'SELECT code, name, type, purpose, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!a) throw badRequest(`Account ${code} is not in the chart of accounts.`)
  if (a.type !== 'Liability') throw badRequest(`${a.code} ${a.name} is not a liability account: a landed cost is owed on a liability account, such as Customs duty payable.`)
  if (a.purpose) throw badRequest(`${a.code} ${a.name} is kept by its own documents. Choose an account of your own, such as Customs duty payable, or leave it empty to bill the supplier.`)
  if (!a.active) throw badRequest(`${a.code} ${a.name} is switched off.`)
  return a
}

/** A landed cost owed on its own account (its charge type says which): no supplier bill. The stock or cost of goods sold
 *  is debited as for any landed cost, VAT where ticked to input VAT, and the account is credited with the whole amount. */
async function postLandedOnAccount(tx: Tx, p: Principal, g: LandedReceipt,
  b: { account: string; reference: string; allocateBy: 'value' | 'qty'; date: string; charges: LandedCharge[] }, ip?: string) {
  const acc = await payableAccountOk(tx, p.companyId, b.account)
  const { lines, basis, base } = await landedBasis(tx, p.companyId, g.id, b.allocateBy)
  const taxed = []
  for (const c of b.charges) taxed.push({ ...c, tax: await taxCode(tx, p.companyId, c.vat ? 'SR' : 'EX') })
  const calc = calcDocument(taxed.map((c, i) => ({ key: String(i), qty: D(1), unitPrice: c.amount, vatRate: c.tax.rate })))
  const net = calc.taxable, owed = calc.taxable.plus(calc.vat)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'LCV', b.date)
  try {
    await tx.query(`INSERT INTO landed_voucher (company_id, id, doc_no, doc_date, receipt_id, po_id, supplier_id, supplier_invoice_no, charge_bill_id, allocate_by, total, created_by, payable_account)
                    VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,NULL,$8,$9,$10,$11)`,
      [p.companyId, id, docNo, b.date, g.id, g.poId, b.reference, b.allocateBy, net.toFixed(2), p.userId, acc.code])
    gatePosting(tx, p, 'landed_cost', id)
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw conflict(`${g.docNo} already has landed costs owed on ${acc.code} ${acc.name}.`)
    throw e
  }
  for (const [i, c] of b.charges.entries())
    await tx.query('INSERT INTO landed_voucher_charge (company_id, voucher_id, line_no, label, amount, vat, charge_type) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, i + 1, c.label, c.amount.toFixed(2), c.vat, c.chargeType ?? null])
  const { jl, alloc } = await spreadLanded(tx, p, lines, basis, base, net, b.date, id, docNo)
  if (calc.vat.gt(0)) jl.push({ purpose: 'vat_in', debit: calc.vat })
  jl.push({ account: acc.code, credit: owed })
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: g.branchId, sourceType: 'landed_voucher', sourceId: id,
    narration: `Landed cost ${docNo} on ${g.docNo}: ${b.charges.map(c => c.label).join(', ')} owed on ${acc.code} ${acc.name}${b.reference ? ` (${b.reference})` : ''}`, lines: jl })
  await audit(tx, p, 'create', 'landed_voucher', id, null, { docNo, receipt: g.docNo, payableAccount: acc.code, total: net.toFixed(2), vat: calc.vat.toFixed(2), allocateBy: b.allocateBy }, ip)
  return { id, docNo, date: b.date, receiptId: g.id, receiptNo: g.docNo, poId: g.poId, poNo: g.poNo, supplierId: null as string | null, supplierInvoiceNo: b.reference, chargeBillId: null as string | null, chargeBillNo: null as string | null,
    payableAccount: acc.code as string | null, allocateBy: b.allocateBy, total: net.toFixed(2), vat: calc.vat.toFixed(2), payable: owed.toFixed(2), journal: j?.docNo ?? null,
    charges: b.charges.map(c => ({ label: c.label, amount: c.amount.toFixed(2), vat: c.vat })), alloc }
}

/** The landed costs typed with a receipt, in the receipt's own transaction: one voucher and bill per supplier invoice,
 *  and one voucher per account for the charges whose type is owed on its own account. */
async function landedOnReceipt(tx: Tx, p: Principal, g: LandedReceipt, landed: z.infer<typeof LandedOnReceiptZ>, date: string, ip?: string) {
  const types = await chargeSettings(tx, p.companyId)
  const cs = []
  for (const c of (landed?.charges ?? []).filter(c => Number(c.amount) > 0)) {
    const chargeType = c.chargeType ? (await checkListValue(tx, p.companyId, 'landed_charge', c.chargeType)).code : null
    const account = chargeType ? types.get(chargeType)?.payableAccount ?? null : null
    if (!account && !c.supplierId) throw badRequest('Choose the supplier of each charge.')
    if (!account && !c.supplierInvoiceNo) throw badRequest("Enter the invoice number of each charge (the forwarder's or customs invoice).")
    cs.push({ ...c, chargeType, account, amount: parseDec(c.amount, `${c.label} amount`, { min: 0, dp: 2, max: '999999999999' }) })
  }
  const out: Awaited<ReturnType<typeof postLandedVoucher>>[] = []
  const groups = new Map<string, typeof cs>()
  for (const c of cs) { const k = c.account ? `acct\u0000${c.account}` : `${c.supplierId}\u0000${c.supplierInvoiceNo.toLowerCase()}`; groups.set(k, [...(groups.get(k) ?? []), c]) }
  for (const gr of groups.values()) {
    const charges = gr.map(c => ({ label: c.label, vat: c.vat, amount: c.amount, chargeType: c.chargeType }))
    if (gr[0]!.account) {
      const reference = [...new Set(gr.map(c => c.supplierInvoiceNo).filter(Boolean))].join(', ').slice(0, 60)
      out.push(await postLandedOnAccount(tx, p, g, { account: gr[0]!.account, reference, allocateBy: landed!.allocateBy, date, charges }, ip))
    } else out.push(await postLandedVoucher(tx, p, g, { supplierId: gr[0]!.supplierId, supplierInvoiceNo: gr[0]!.supplierInvoiceNo, allocateBy: landed!.allocateBy, date, charges }, ip))
  }
  return out
}

export async function purchaseRoutes(app: FastifyInstance) {
  const db = app.db

  // ---- Purchase orders -----------------------------------------------------
  app.get('/purchase-orders', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    const q = z.object({ status: z.string().optional(), supplierId: z.string().optional(), full: z.string().optional(), ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const rows = (await cq(db, p.companyId,
      `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, s.name AS "supplierName", o.supplier_id AS "supplierId", w.name AS "whName", o.status, o.total,
              (SELECT sum(qty - received_qty) FROM purchase_order_line l WHERE l.company_id=o.company_id AND l.po_id=o.id) AS "qtyToReceive"
         FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
        WHERE o.company_id=$1 AND ($2::text IS NULL OR o.status=$2) AND ($3::text IS NULL OR o.supplier_id=$3) AND ($4::text[] IS NULL OR o.branch_id = ANY($4)) AND ($5::text[] IS NULL OR o.id = ANY($5))
        ORDER BY o.doc_date DESC, o.doc_no DESC LIMIT 500`, [p.companyId, q.status ?? null, q.supplierId ?? null, branches, q.ids ?? null])).rows
    // ?full=1: every listed document with its lines and next steps in one answer, read in one transaction, so sign-in
    // makes one request instead of one per document (UAT 8 Dec: hundreds of calls at ~2 s each kept "Loading your books")
    if (q.full !== '1') return rows
    return withCompany(db, p.companyId, async tx => {
      const out: object[] = []
      const docs = await readPOMany(tx, p.companyId, rows.map(r => r.id))
      for (const r of rows) { const o = docs.get(r.id); if (o) out.push({ ...r, ...o, actions: poActions(p, o) }) }
      const returnsOff = new Map<string, boolean>()
      const dec = await proc.decorate(tx, p, 'purchase_order', out as (PODoc & { actions: string[] })[])
      for (const d of dec) {
        if (!d.actions.includes('return')) continue
        if (!returnsOff.has(d.branchId)) returnsOff.set(d.branchId, (await proc.currentDef(tx, p, 'purchase', d.branchId))?.steps.purchase_return === 'disabled')
        if (returnsOff.get(d.branchId)) d.actions = d.actions.filter(a => a !== 'return')
      }
      return dec
    })
  })

  /**
   * Before a purchase order is issued: for each item, the open orders that already bring it (any user, any branch) and
   * the stock other warehouses hold, so the buyer can transfer instead or decide to buy anyway. A warning only; the
   * order is not refused. Quantities only, no values. An order in a branch the user cannot open is named but not linked.
   */
  app.get('/purchase-orders/buy-check', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const q = z.object({ wh: z.string().min(1), skus: z.string().min(1) }).parse(req.query)
    const skus = [...new Set(q.skus.split(',').map(x => x.trim().toUpperCase()).filter(Boolean))].slice(0, 100)
    return withCompany(db, p.companyId, async tx => {
      const w = await warehouse(tx, p.companyId, q.wh)
      requireBranch(p, w.branchId)
      const out = []
      for (const sku of skus) {
        const it = (await tx.query<{ reorder: string }>('SELECT reorder_level AS reorder FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, sku])).rows[0]
        if (!it) continue
        const openPOs = (await openPOLines(tx, p.companyId, sku)).map(o => ({ ...o, canOpen: canBranch(p, o.branchId) }))
        // free stock as the material request plan counts it: on hand less reserved for sales orders, less draft transfers out
        const elsewhere = (await tx.query<{ wh: string; whName: string; branchName: string; available: string }>(
          `SELECT x.id AS wh, x.name AS "whName", b.name AS "branchName", coalesce(sb.on_hand,0) - coalesce(sb.reserved,0)
                  - coalesce((SELECT sum(tl.qty) FROM transfer t JOIN transfer_line tl ON tl.company_id=t.company_id AND tl.transfer_id=t.id
                               WHERE t.company_id=x.company_id AND t.from_wh=x.id AND t.status IN ('draft','approved','part_approved') AND tl.sku=$3),0) AS available
             FROM warehouse x JOIN branch b ON b.company_id=x.company_id AND b.id=x.branch_id
             LEFT JOIN stock_balance sb ON sb.company_id=x.company_id AND sb.wh=x.id AND sb.sku=$3
            WHERE x.company_id=$1 AND x.id <> $2 AND x.active`, [p.companyId, w.id, sku])).rows
          .map(e => ({ wh: e.wh, whName: e.whName, branchName: e.branchName, available: D(e.available).toFixed(4), spare: Decimal.max(0, D(e.available).minus(it.reorder)).floor().toFixed(0) }))
          .filter(e => D(e.available).gt(0)).sort((a, b) => D(b.spare).comparedTo(a.spare) || D(b.available).comparedTo(a.available))
        out.push({ sku, openPOs, elsewhere })
      }
      return out
    })
  })

  app.get('/purchase-orders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      const o = await readPO(tx, p.companyId, (req.params as { id: string }).id)
      if (!o || !canBranch(p, o.branchId)) throw notFound('Purchase order')
      return poOut(tx, p, o)
    })
  })

  app.post('/purchase-orders', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    // draft (22 Dec, PROfixs save concept): the screen's one Save keeps a draft and Submit issues the order; where Process
    // Setup switches the draft off for purchase orders, it is submitted as soon as it is saved
    const { draft, ...b } = POIn.extend({ draft: z.boolean().optional() }).parse(req.body)
    const saved = await withCompany(db, p.companyId, tx => createPO(tx, p, b, req.ip))
    return !draft ? saved : afterDraftSave(app, req, { flow: 'purchase', step: 'purchase_order', branchId: saved.branchId, saved, submit: `/api/purchase-orders/${saved.id}/confirm`, gate: 'purchase_order' })
  })

  app.put('/purchase-orders/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = POIn.extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await readPO(tx, p.companyId, id)
      if (!before || !canBranch(p, before.branchId)) throw notFound('Purchase order')
      if (before.status !== 'draft') throw conflict('Only a draft order can be edited.')
      await checkCostCentres(tx, p.companyId, b, before)
      const s = await supplier(tx, p.companyId, b.supplierId)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      await proc.requireFields(tx, p, 'purchase', 'purchase_order', w.branchId, { supplierRef: b.supplierRef, expectedDate: b.expectedDate, notes: b.notes }, await proc.docDef(tx, p.companyId, 'purchase_order', id))
      // a changed order is a different order: an approval asked for or given on the old one no longer counts
      await proc.cancelPending(tx, p, 'purchase_order', id, 'the order was changed', req.ip)
      const r = await tx.query(`UPDATE purchase_order SET doc_date=$3, supplier_id=$4, wh=$5, branch_id=$6, expected_date=$7, supplier_ref=$8, notes=$9, version=version+1
                                 WHERE company_id=$1 AND id=$2 AND status='draft' AND version=$10`,
        [p.companyId, id, b.date, s.id, w.id, w.branchId, b.expectedDate ?? null, b.supplierRef, b.notes, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
      await tx.query('DELETE FROM purchase_order_line WHERE company_id=$1 AND po_id=$2', [p.companyId, id])
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, s.id, fxc[0], s.id === before.supplierId ? before.currency ?? null : undefined)
      const { fxTotal } = await writePOLines(tx, p, id, b, s.vat_treatment, pricingRate(b.fx, fxc))
      await tx.query('UPDATE purchase_order SET currency=$3, fx_rate=$4, fx_total=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, fxc[0], fxc[1], fxc[0] && fxTotal ? fxTotal.toFixed(4) : null])
      { const { grns: _g, ...was } = before; void _g; await audit(tx, p, 'update', 'purchase_order', id, was, b, req.ip) }
      const o = (await readPO(tx, p.companyId, id))!
      return poOut(tx, p, o)
    })
  })

  /**
   * Change a confirmed order before any goods are received (10 Dec): quantities and prices changed, items added, lines
   * removed. It goes back to draft for the change and is issued again, in one transaction.
   */
  app.post('/purchase-orders/:id/amend', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'create')
    const id = (req.params as { id: string }).id
    const b = POIn.extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await readPO(tx, p.companyId, id)
      if (!before || !canBranch(p, before.branchId)) throw notFound('Purchase order')
      await checkCostCentres(tx, p.companyId, b, before)
      // BRD v1.3, BR-98: an order with goods received on it is changed in place, within the rules of amendReceived
      if (before.status === 'partly_received' || before.status === 'received') return amendReceived(tx, p, before, b, req.ip)
      if (before.status !== 'open') throw conflict(before.status === 'draft' ? 'This order is still a draft: edit it.' : `${anOrder(before.status)} cannot be changed.`)
      if (before.lines.some(l => D(l.received).gt(0) || D(l.billed).gt(0)) || before.grns?.length) throw conflict('Goods have been received on this order. Add items on the goods receipt instead.')
      const s = await supplier(tx, p.companyId, b.supplierId)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const r = await tx.query(`UPDATE purchase_order SET status='draft', doc_date=$3, supplier_id=$4, wh=$5, branch_id=$6, expected_date=$7, supplier_ref=$8, notes=$9, version=version+1
                                 WHERE company_id=$1 AND id=$2 AND status='open' AND version=$10`,
        [p.companyId, id, b.date, s.id, w.id, w.branchId, b.expectedDate ?? null, b.supplierRef, b.notes, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
      await tx.query('DELETE FROM purchase_order_line WHERE company_id=$1 AND po_id=$2', [p.companyId, id])
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, s.id, fxc[0], s.id === before.supplierId ? before.currency ?? null : undefined)
      const { fxTotal } = await writePOLines(tx, p, id, b, s.vat_treatment, pricingRate(b.fx, fxc))
      await tx.query(`UPDATE purchase_order SET currency=$3, fx_rate=$4, fx_total=$5, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, fxc[0], fxc[1], fxc[0] && fxTotal ? fxTotal.toFixed(4) : null])
      // Process Setup: if the changed order now needs approval it stays a draft until it is approved; otherwise it is issued again
      const g = await proc.gateState(tx, p, 'purchase_order', id)
      if (!g.needs) await tx.query(`UPDATE purchase_order SET status='open' WHERE company_id=$1 AND id=$2`, [p.companyId, id])
      { const { grns: _g, ...was } = before; void _g; await audit(tx, p, 'amend', 'purchase_order', id, was, { ...b, ...(g.needs ? { status: 'draft', approvalNeeded: g.needs.message } : {}) }, req.ip) }
      const o = (await readPO(tx, p.companyId, id))!
      return { ...await poOut(tx, p, o), ...(g.needs ? { approvalNeeded: g.needs.message } : {}) }
    })
  })

  /** Status changes that move no stock: confirm (draft to open), cancel (nothing received), close (stop waiting for the rest). */
  for (const [action, from, to] of [['confirm', ['draft'], 'open'], ['cancel', ['draft', 'open'], 'cancelled'], ['close', ['partly_received'], 'closed']] as const) {
    app.post(`/purchase-orders/:id/${action}`, async req => {
      const p = me(req)
      requirePerm(p, 'procurement', 'create')
      const id = (req.params as { id: string }).id
      return withCompany(db, p.companyId, async tx => {
        const o = await readPO(tx, p.companyId, id)
        if (!o || !canBranch(p, o.branchId)) throw notFound('Purchase order')
        if (action === 'cancel' && o.lines.some(l => D(l.received).gt(0))) throw conflict('Goods have been received on this order. Close it instead of cancelling.')
        if (action !== 'confirm' && o.lines.some(l => D(l.transitQty ?? 0).gt(0))) throw conflict(`Goods on ${o.docNo} are already billed and still to come. Receive them first, or delete the bill together with the order.`)
        // Process Setup: an order held for approval is confirmed only once approved (checked here, on the server)
        if (action === 'confirm' && o.status === 'draft') await proc.assertGate(tx, p, 'purchase_order', id)
        if (action === 'cancel') await proc.cancelPending(tx, p, 'purchase_order', id, 'the order was cancelled', req.ip)
        const r = await tx.query(`UPDATE purchase_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2 AND status = ANY($4)`, [p.companyId, id, to, from])
        if (!r.rowCount) throw conflict(`${anOrder(o.status)} cannot be ${action === 'confirm' ? 'confirmed' : action === 'cancel' ? 'cancelled' : 'closed'}.`)
        await audit(tx, p, action, 'purchase_order', id, { status: o.status }, { status: to }, req.ip)
        if (action === 'confirm') await proc.event(tx, p, 'purchase', 'purchase_order.confirmed', { docType: 'purchase_order', docId: id, docNo: o.docNo, branchId: o.branchId, makerId: o.createdBy, title: `Purchase order ${o.docNo} confirmed`, body: `${p.name} confirmed ${o.docNo} to ${o.supplierName}: AED ${D(o.total).toFixed(2)}.` })
        const after = (await readPO(tx, p.companyId, id))!
        return poOut(tx, p, after)
      })
    })
  }

  /**
   * Goods receipt: all or part of what is still due. Stock comes in at the order price (net of VAT),
   * averaged into the item's cost. Dr Inventory, Cr Goods Received Not Invoiced.
   */
  app.post('/purchase-orders/:id/receive', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'post')
    const id = (req.params as { id: string }).id
    // 16 Dec 2.3: unitCost, the cost the goods come in at when an Admin changes it on the receipt review
    const b = z.object({ landed: LandedOnReceiptZ, date: docDate, deliveryNote: z.string().max(60).default(''), lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), unitCost: decIn('Cost', 4, false).optional(), batches: z.array(BatchInZ).max(200).optional() })).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const o0 = await readPO(tx, p.companyId, id)
      if (!o0 || !canBranch(p, o0.branchId)) throw notFound('Purchase order')
      const st = (await tx.query(`SELECT status FROM purchase_order WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0].status as string
      if (st !== 'open' && st !== 'partly_received') throw conflict(st === 'draft' ? 'Confirm the order before receiving goods.' : `${anOrder(st)} cannot receive goods.`)
      const o = (await readPO(tx, p.companyId, id))!
      const want: { lineNo: number; qty: Decimal; unitCost?: Decimal; batches?: z.infer<typeof BatchInZ>[] }[] = b.lines ?? o.lines.filter(l => receivable(o, l).gt(0)).map(l => ({ lineNo: l.lineNo, qty: receivable(o, l) }))
      if (!want.length) throw o.lines.some(l => D(l.toReceive).gt(0)) ? billComesFirst(o) : conflict('Everything on this order has been received.')
      // Process Setup: where part receipts are switched off, everything still due on the order is received in one go
      proc.requireWhole(await proc.ruleOf(tx, p, 'purchase', 'partialReceipt', { docType: 'purchase_order', id }), 'receipt',
        o.lines.map(l => ({ sku: l.sku, left: receivable(o, l).toFixed(4), qty: want.find(x => x.lineNo === l.lineNo)?.qty.toFixed(4) ?? null })))
      const seen = new Set<number>()
      const rows = want.map(w => {
        if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
        seen.add(w.lineNo)
        const l = o.lines.find(x => x.lineNo === w.lineNo)
        if (!l) throw badRequest(`Line ${w.lineNo} is not on this order.`)
        if (w.qty.gt(l.toReceive)) throw conflict(`${l.sku}: only ${D(l.toReceive).toFixed()} is still due on this order; you entered ${w.qty.toFixed()}.`)
        if (w.qty.gt(receivable(o, l))) throw receivable(o, l).isZero() ? billComesFirst(o) : proc.outOfTurn(`${l.sku}: only ${receivable(o, l).toFixed()} is billed and still to come; you entered ${w.qty.toFixed()}. Enter the bill for the rest first.`)
        checkReceiptCost(p, l, w.unitCost)
        return { ...l, take: w.qty, given: w.unitCost, batches: w.batches }
      }).sort(bySku)
      const rid = randomUUID()
      const docNo = await proc.docNo(tx, p, 'purchase', 'GRN', b.date, o.branchId)
      await tx.query(`INSERT INTO goods_receipt (company_id, id, doc_no, doc_date, po_id, supplier_id, wh, delivery_note, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, rid, docNo, b.date, id, o.supplierId, o.wh, b.deliveryNote, p.userId])
      gatePosting(tx, p, 'grn', rid)
      const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'GRN', docId: rid, docNo, partyId: o.supplierId, sourceId: id }
      const led = await itemPosting(tx, p.companyId, rows.map(l => l.sku))
      const debits: { sku: string; value: Decimal }[] = []
      const credits: PostLine[] = []
      for (const l of rows) {
        const it = await stockItem(tx, p.companyId, l.sku)
        checkQty(l.take, it.decimals, l.sku)
        // the goods come in at the order's net cost: after its line and order discounts (BR-42; the order price when none);
        // units billed before they arrived at what was billed (15 Dec 3.1), or at the cost an Admin entered (2.3)
        const c = await receiveCost(tx, p.companyId, id, l, l.take, l.given)
        const r = await stockIn(tx, doc, { sku: l.sku, wh: o.wh, qty: l.take, unitCost: c.unitCost, kind: 'receipt', newStock: true, batches: l.batches })
        await tx.query('INSERT INTO goods_receipt_line (company_id, receipt_id, po_line_no, sku, qty, unit_cost, value, po_id, uom, uom_factor, uom_mix, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
          [p.companyId, rid, l.lineNo, l.sku, l.take.toFixed(4), c.unitCost.toFixed(4), r.value.toFixed(2), id, l.uom, D(l.uomFactor).toFixed(6), !!l.uomMix, l.description])
        await tx.query('UPDATE purchase_order_line SET received_qty = received_qty + $4 WHERE company_id=$1 AND po_id=$2 AND line_no=$3', [p.companyId, id, l.lineNo, l.take.toFixed(4)])
        debits.push({ sku: l.sku, value: r.value })
        credits.push(...receiveLines(led, l.sku, r.value, c, o.supplierId))
      }
      const left = (await tx.query(`SELECT COALESCE(sum(qty - received_qty),0) AS left FROM purchase_order_line WHERE company_id=$1 AND po_id=$2`, [p.companyId, id])).rows[0].left
      await tx.query(`UPDATE purchase_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, D(left).isZero() ? 'received' : 'partly_received'])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: o.branchId, sourceType: 'goods_receipt', sourceId: rid,
        narration: `Goods received ${docNo} against ${o.docNo} from ${o.supplierName}`,
        lines: [...led.split('inventory', 'debit', debits), ...credits] })
      await audit(tx, p, 'receive', 'purchase_order', id, { status: st }, { receipt: docNo, lines: rows.map(l => ({ sku: l.sku, qty: l.take.toFixed() })) }, req.ip)
      await proc.event(tx, p, 'purchase', 'goods_receipt.posted', { docType: 'purchase_order', docId: id, docNo, branchId: o.branchId, makerId: o.createdBy, title: `Goods received on ${o.docNo}`, body: `${p.name} received goods from ${o.supplierName} on ${docNo}.` })
      const landed = await landedOnReceipt(tx, p, { id: rid, docNo, poId: id, poNo: o.docNo, wh: o.wh, branchId: o.branchId }, b.landed, b.date, req.ip)
      const after = (await readPO(tx, p.companyId, id))!
      return { ...await poOut(tx, p, after), receipt: { id: rid, docNo }, journal: j?.docNo ?? null, landed }
    })
  })

  // ---- Goods receipts at any stage -------------------------------------------
  /**
   * A goods receipt with or without a purchase order (9 Dec: start at any stage). With an order: any of the order's
   * lines still due (as on the order's receive form) and items the order did not have. Without one: the supplier,
   * the store and the items. Lines not on an order come in at the cost entered. Stock items: Dr Inventory; non-stock
   * items and services: Dr Cost of sales; Cr Goods Received Not Invoiced either way. The order itself is unchanged
   * apart from what it has received.
   */
  app.post('/goods-receipts', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'post')
    const b = z.object({
      poId: z.string().optional(), supplierId: z.string().optional(), wh: z.string().optional(), date: docDate, deliveryNote: z.string().max(60).default(''),
      // BR-40: several open orders of one supplier received together; each order line names its order with poId
      poIds: z.array(z.string().min(1)).max(50).optional(),
      lines: z.array(z.object({
        poId: z.string().optional(), lineNo: z.number().int().positive().optional(), sku: z.string().trim().optional(), qty: decIn('Quantity', 4, true),
        unitCost: decIn('Cost', 4, false).optional(), taxCode: z.string().trim().toUpperCase().optional(), description: LineDesc,
        batches: z.array(BatchInZ).max(200).optional(), uom: z.string().trim().max(20).nullish(),
      })).min(1).max(500),
      landed: LandedOnReceiptZ,
    }).parse(req.body)
    const landedIn = (b.landed?.charges ?? []).filter(c => Number(c.amount) > 0)
    return withCompany(db, p.companyId, async tx => {
      // every order named, on the body or on a line; the first one named is the receipt's own order
      const named = [...new Set([...(b.poId ? [b.poId] : []), ...(b.poIds ?? []), ...b.lines.flatMap(l => l.poId ? [l.poId] : [])])]
      const orders = new Map<string, PODoc>()
      // locked in a fixed order, so two receipts taking the same orders at once wait for each other instead of deadlocking
      for (const id of [...named].sort()) {
        const o0 = await readPO(tx, p.companyId, id)
        if (!o0 || !canBranch(p, o0.branchId)) throw notFound('Purchase order')
        const st = (await tx.query(`SELECT status FROM purchase_order WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0].status as string
        if (st !== 'open' && st !== 'partly_received') throw conflict(st === 'draft' ? `Confirm ${o0.docNo} before receiving goods.` : `${o0.docNo} is ${st.replace('_', ' ')} and cannot receive goods.`)
        orders.set(id, (await readPO(tx, p.companyId, id))!)
      }
      const o: PODoc | null = named.length ? orders.get(named[0]!)! : null
      // D8: orders go on one receipt only from the same supplier, into the same branch and warehouse, in the same currency
      for (const x of orders.values()) {
        if (!o || x.id === o.id) continue
        if (x.supplierId !== o.supplierId) throw badRequest(`${x.docNo} is from ${x.supplierName}, not ${o.supplierName}. One receipt takes orders of one supplier.`)
        if (x.branchId !== o.branchId) throw badRequest(`${x.docNo} is for another branch than ${o.docNo}. Receive it on its own receipt.`)
        if (x.wh !== o.wh) throw badRequest(`${x.docNo} is to be delivered to ${x.whName}, ${o.docNo} to ${o.whName}. Receive them on separate receipts.`)
        if ((x.currency ?? null) !== (o.currency ?? null)) throw badRequest(`${x.docNo} is in ${x.currency ?? 'the base currency'} and ${o.docNo} in ${o.currency ?? 'the base currency'}. Receive them on separate receipts.`)
      }
      const supplierId = o?.supplierId ?? b.supplierId
      if (!supplierId) throw badRequest('Choose the supplier the goods came from.')
      if (o && b.supplierId && b.supplierId !== o.supplierId) throw badRequest(`${o.docNo} is from ${o.supplierName}.`)
      const s = await supplier(tx, p.companyId, supplierId)
      const whId = o?.wh ?? b.wh
      if (!whId) throw badRequest('Choose the store the goods arrive in.')
      const w = await warehouse(tx, p.companyId, whId)
      const branchId = o?.branchId ?? w.branchId
      requireBranch(p, branchId)
      // Process Setup: where a purchase order is mandatory, goods are received against an order
      if (!o) await proc.requirePrior(tx, p, 'purchase', 'purchase_order', branchId, 'raise the purchase order first and receive against it', () => ({ amount: b.lines.reduce((t, l) => t + l.qty.mul(l.unitCost ?? 0).toNumber(), 0) }))
      else for (const x of orders.values()) proc.requireWhole(await proc.ruleOf(tx, p, 'purchase', 'partialReceipt', { docType: 'purchase_order', id: x.id }), 'receipt',
        x.lines.map(l => ({ sku: l.sku, left: receivable(x, l).toFixed(4), qty: b.lines.find(y => y.lineNo === l.lineNo && (y.poId ?? o.id) === x.id)?.qty.toFixed(4) ?? null })))
      // Workflow Studio 2A: where the bill always comes first, goods without an order come in on the bill itself
      if (!(await proc.buyOrder(tx, p, o ? { po: o.id } : { branchId })).includes('receipt_first') && (!o || b.lines.some(l => !l.lineNo))) throw proc.outOfTurn('The supplier bill comes before the goods. Enter the bill with these items: it brings them into the store.')
      const seen = new Set<string>()
      type Row = { po?: PODoc; poLine?: POLine; given?: Decimal; sku: string; qty: Decimal; cost: Decimal; stock: boolean; taxCode: string | null; description: string; batches?: z.infer<typeof BatchInZ>[]; unit: { uom: string | null; factor: Decimal; mix?: boolean } }
      const rows: Row[] = []
      for (const l of b.lines) {
        if (l.lineNo) {
          if (!o) throw badRequest('Order lines need the order.')
          const x = orders.get(l.poId ?? o.id)!
          const key = `${x.id}:${l.lineNo}`
          if (seen.has(key)) throw badRequest(`${x.docNo} line ${l.lineNo} is listed twice.`)
          seen.add(key)
          const pl = x.lines.find(y => y.lineNo === l.lineNo)
          if (!pl) throw badRequest(`Line ${l.lineNo} is not on ${x.docNo}.`)
          if (l.qty.gt(pl.toReceive)) throw conflict(`${pl.sku}: only ${D(pl.toReceive).toFixed()} is still due on ${x.docNo}; you entered ${l.qty.toFixed()}.`)
          if (l.qty.gt(receivable(x, pl))) throw receivable(x, pl).isZero() ? billComesFirst(x) : proc.outOfTurn(`${pl.sku}: only ${receivable(x, pl).toFixed()} on ${x.docNo} is billed and still to come; you entered ${l.qty.toFixed()}. Enter the bill for the rest first.`)
          const it = await stockItem(tx, p.companyId, pl.sku)
          checkQty(l.qty, it.decimals, pl.sku)
          // the unit counted in: the one given, else the order's own (BR-38)
          const unit = l.uom ? await lineUnitOf(tx, p.companyId, pl.sku, l.uom) : { uom: pl.uom, factor: D(pl.uomFactor), mix: pl.uomMix }
          // 16 Dec 2.3: a cost other than the order's is for an Admin only
          checkReceiptCost(p, pl, l.unitCost)
          rows.push({ po: x, poLine: pl, given: l.unitCost, sku: pl.sku, qty: l.qty, cost: D(pl.netUnit), stock: true, taxCode: pl.taxCode, description: l.description || pl.description, batches: l.batches, unit })
        } else {
          if (!l.sku) throw badRequest('Each line needs an order line or an item.')
          const it = (await tx.query<{ name: string; tax_code: string; kind: string; active: boolean; decimals: number; has_variants: boolean; std_cost: string }>(
            'SELECT i.name, i.tax_code, i.kind, i.active, i.has_variants, i.std_cost, u.decimals FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom WHERE i.company_id=$1 AND i.sku=$2', [p.companyId, l.sku])).rows[0]
          if (!it) throw notFound(`Item ${l.sku}`)
          if (it.has_variants) throw badRequest(`${l.sku} is a variant template. Choose one of its variants, such as ${l.sku}-…`)
          if (!it.active) throw badRequest(`${l.sku} is inactive.`)
          checkQty(l.qty, it.decimals, l.sku)
          if (l.unitCost === undefined) throw badRequest(`${l.sku}: enter the cost.`)
          const tax = await purchaseTax(tx, p.companyId, s.vat_treatment, l.taxCode, it.tax_code || 'SR')
          rows.push({ sku: l.sku, qty: l.qty, cost: l.unitCost, stock: it.kind === 'stock', taxCode: tax.code, description: l.description || it.name, batches: l.batches, unit: await lineUnitOf(tx, p.companyId, l.sku, l.uom) })
        }
      }
      const rid = randomUUID()
      const docNo = await proc.docNo(tx, p, 'purchase', 'GRN', b.date, branchId)
      await tx.query(`INSERT INTO goods_receipt (company_id, id, doc_no, doc_date, po_id, supplier_id, wh, delivery_note, posted_by, branch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [p.companyId, rid, docNo, b.date, o?.id ?? null, s.id, whId, b.deliveryNote, p.userId, branchId])
      gatePosting(tx, p, 'grn', rid)
      const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'GRN', docId: rid, docNo, partyId: s.id, ...(o ? { sourceId: o.id } : {}) }
      const led = await itemPosting(tx, p.companyId, rows.map(l => l.sku))
      const stockIns: { sku: string; value: Decimal }[] = [], direct: { sku: string; value: Decimal }[] = []
      let own = 0
      // order lines: Goods in Transit for units billed before they arrived (15 Dec 3.1), GRNI for the rest
      const orderCredits: PostLine[] = []
      for (const l of rows) {
        let value: Decimal
        if (l.poLine) {
          const c = await receiveCost(tx, p.companyId, l.po!.id, l.poLine, l.qty, l.given)
          l.cost = c.unitCost
          const r = await stockIn(tx, { ...doc, sourceId: l.po!.id }, { sku: l.sku, wh: whId, qty: l.qty, unitCost: l.cost, kind: 'receipt', newStock: true, batches: l.batches })
          value = r.value
          stockIns.push({ sku: l.sku, value })
          orderCredits.push(...receiveLines(led, l.sku, value, c, s.id))
        } else if (l.stock) {
          const r = await stockIn(tx, { ...doc, ...(l.po ? { sourceId: l.po.id } : {}) }, { sku: l.sku, wh: whId, qty: l.qty, unitCost: l.cost, kind: 'receipt', newStock: true, batches: l.batches })
          value = r.value
          stockIns.push({ sku: l.sku, value })
          direct.push({ sku: l.sku, value })
        } else {
          value = r2(l.qty.mul(l.cost))
          direct.push({ sku: l.sku, value })
        }
        if (l.poLine) {
          await tx.query('INSERT INTO goods_receipt_line (company_id, receipt_id, po_line_no, sku, qty, unit_cost, value, po_id, uom, uom_factor, uom_mix, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
            [p.companyId, rid, l.poLine.lineNo, l.sku, l.qty.toFixed(4), l.cost.toFixed(4), value.toFixed(2), l.po!.id, l.unit.uom, l.unit.factor.toFixed(6), !!l.unit.mix, l.description])
          await tx.query('UPDATE purchase_order_line SET received_qty = received_qty + $4 WHERE company_id=$1 AND po_id=$2 AND line_no=$3', [p.companyId, l.po!.id, l.poLine.lineNo, l.qty.toFixed(4)])
        } else {
          own += 1
          await tx.query('INSERT INTO goods_receipt_line (company_id, receipt_id, line_no, sku, qty, unit_cost, value, tax_code, description, uom, uom_factor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
            [p.companyId, rid, own, l.sku, l.qty.toFixed(4), l.cost.toFixed(4), value.toFixed(2), l.taxCode, l.description, l.unit.uom, l.unit.factor.toFixed(6)])
        }
      }
      // each order's own status, from what it has now received
      for (const x of orders.values()) {
        if (!rows.some(l => l.po?.id === x.id)) continue
        const left = (await tx.query(`SELECT COALESCE(sum(qty - received_qty),0) AS left FROM purchase_order_line WHERE company_id=$1 AND po_id=$2`, [p.companyId, x.id])).rows[0].left
        await tx.query(`UPDATE purchase_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, x.id, D(left).isZero() ? 'received' : 'partly_received'])
      }
      const iccs = await itemCostCentres(tx, p.companyId, rows.filter(l => !l.stock).map(l => l.sku))
      const onOrders = [...orders.values()].filter(x => rows.some(l => l.po?.id === x.id)).map(x => x.docNo)
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'goods_receipt', sourceId: rid,
        narration: `Goods received ${docNo}${onOrders.length ? ` against ${onOrders.join(', ')}` : o ? ` against ${o.docNo}` : ''} from ${s.name}`,
        lines: [...led.split('inventory', 'debit', stockIns),
          ...rows.filter(l => !l.stock).map((l): PostLine => ({ ...led.to('cogs', l.sku), debit: r2(l.qty.mul(l.cost)), narration: toPlain(l.description), ccDefault: l.po?.costCentre ?? o?.costCentre ?? iccs.get(l.sku) ?? null })),
          ...orderCredits, ...led.split('grni', 'credit', direct, { partyId: s.id })] })
      await audit(tx, p, 'post', 'goods_receipt', rid, null, { docNo, poId: o?.id ?? null, ...(orders.size > 1 ? { orders: onOrders } : {}), lines: rows.map(l => ({ sku: l.sku, qty: l.qty.toFixed(), onOrder: !!l.poLine, ...(l.po && orders.size > 1 ? { po: l.po.docNo } : {}) })) }, req.ip)
      // the landed costs typed with the receipt: one voucher and bill per supplier invoice, in the same transaction, so the
      // receipt and its costs are saved together or not at all
      const landed: Awaited<ReturnType<typeof postLandedVoucher>>[] = []
      if (landedIn.length) {
        // client 26 Dec: also on a receipt of several orders, and on one without an order
        landed.push(...await landedOnReceipt(tx, p, { id: rid, docNo, poId: o?.id ?? null, poNo: onOrders.join(', '), wh: whId, branchId }, b.landed, b.date, req.ip))
      }
      return { ...(await readGRN(tx, p.companyId, rid))!, journal: j?.docNo ?? null, landed }
    })
  })

  /**
   * BR-40 / BR-63: the open order lines of one supplier that can go on one receipt together, oldest order first, with
   * ordered, received and remaining quantities. Only orders the user's branches can receive; cancelled, closed, fully
   * received and draft orders are left out. With ?poId= the orders that can be combined with that one (D8: the same
   * supplier, branch, warehouse and currency).
   */
  app.get('/goods-receipts/open-lines', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    const q = z.object({ supplierId: z.string().optional(), poId: z.string().optional(), wh: z.string().optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      let base: { supplier_id: string; wh: string; branch_id: string; currency: string | null } | undefined
      if (q.poId) {
        base = (await tx.query('SELECT supplier_id, wh, branch_id, currency FROM purchase_order WHERE company_id=$1 AND id=$2', [p.companyId, q.poId])).rows[0]
        if (!base || !canBranch(p, base.branch_id)) throw notFound('Purchase order')
      }
      const sid = base?.supplier_id ?? q.supplierId
      if (!sid) throw badRequest('Choose the supplier.')
      const rows = (await tx.query<{ poId: string; docNo: string; date: string; expected: string | null; status: string; wh: string; whName: string; branchId: string; currency: string | null
        lineNo: number; sku: string; name: string; description: string; qty: string; received: string; toReceive: string; uom: string | null; uomFactor: string; netUnit: string; batchTracked: boolean; hasExpiry: boolean; transit: string }>(
        `SELECT o.id AS "poId", o.doc_no AS "docNo", to_char(o.doc_date,'YYYY-MM-DD') AS date, to_char(o.expected_date,'YYYY-MM-DD') AS expected, o.status, o.wh, w.name AS "whName",
                o.branch_id AS "branchId", o.currency, l.line_no AS "lineNo", l.sku, i.name, l.description, l.qty, l.received_qty AS received, l.qty - l.received_qty AS "toReceive",
                l.uom, l.uom_factor AS "uomFactor", l.net_unit AS "netUnit", COALESCE(i.batch_tracked, false) AS "batchTracked", COALESCE(i.has_expiry, false) AS "hasExpiry", l.transit_qty AS transit
           FROM purchase_order o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id
           JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
          WHERE o.company_id=$1 AND o.supplier_id=$2 AND o.status IN ('open','partly_received') AND l.qty > l.received_qty
            AND ($3::text IS NULL OR o.wh=$3) AND ($4::text IS NULL OR o.branch_id=$4) AND ($5::boolean IS FALSE OR o.currency IS NOT DISTINCT FROM $6)
          ORDER BY o.doc_date, o.doc_no, l.line_no`,
        [p.companyId, sid, base?.wh ?? q.wh ?? null, base?.branch_id ?? null, !!base, base?.currency ?? null])).rows
      const mine = rows.filter(r => canBranch(p, r.branchId))
      // Workflow Studio 2A: where the bill comes first, only what is billed and still to come can be received
      const chosen = await proc.chosenOrders(tx, p.companyId, 'purchase_order', [...new Set(mine.map(r => r.poId))])
      return mine.flatMap(({ transit, ...r }) => {
        const o = chosen.get(r.poId)
        if (!o?.includes('bill_first') || o.includes('receipt_first')) return [r]
        const now = Decimal.min(r.toReceive, Decimal.max(0, transit))
        return now.gt(0) ? [{ ...r, toReceive: now.toFixed(4) }] : []
      })
    })
  })

  /** Goods receipts with their lines, newest first, for the branches the user has. ?standalone=1: only those without an order. */
  app.get('/goods-receipts', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    const q = z.object({ standalone: z.string().optional(), ids: DocIds }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const ids = (await tx.query<{ id: string }>(
        `SELECT g.id FROM goods_receipt g JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
          WHERE g.company_id=$1 AND ($2::boolean IS FALSE OR g.po_id IS NULL) AND ($3::text[] IS NULL OR COALESCE(g.branch_id, w.branch_id) = ANY($3)) AND ($4::text[] IS NULL OR g.id = ANY($4))
          ORDER BY g.doc_date DESC, g.doc_no DESC LIMIT 500`, [p.companyId, q.standalone === '1', p.branches === 'all' ? null : p.branches, q.ids ?? null])).rows.map(r => r.id)
      return readGRNs(tx, p.companyId, ids)
    })
  })
  app.get('/goods-receipts/:id', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      const g = await readGRN(tx, p.companyId, (req.params as { id: string }).id)
      if (!g || !canBranch(p, g.branchId)) throw notFound('Goods receipt')
      return g
    })
  })

  // ---- Supplier bills ------------------------------------------------------
  /**
   * Post a supplier bill. Order lines can be billed up to what has been received and not yet billed
   * (no paying for goods that have not arrived). Lines without an order go to an expense or asset account.
   * Dr GRNI at the receipt value, any price difference to Purchase Price Differences, Dr VAT input; Cr Accounts Payable.
   * Reverse charge: Dr VAT input and Cr VAT output, and the supplier is owed the net amount only.
   */
  app.post('/purchase-bills', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const b = z.object({
      supplierId: z.string().min(1), supplierInvoiceNo: z.string().trim().min(1).max(60), date: docDate, dueDate: dateStr.optional(),
      poId: z.string().optional(), branchId: z.string().optional(), notes: z.string().max(1000).default(''),
      // 14 Dec (combine pending documents): goods received on several orders of this supplier billed on one bill; each
      // order line names its order with poId. The first order named heads the bill.
      poIds: z.array(z.string().min(1)).max(50).optional(),
      // goods bought without a PO: the store they arrive in (the bill receives them; no goods receipt first)
      wh: z.string().optional(),
      fx: FxIn,
      lines: z.array(z.object({
        poLineNo: z.number().int().positive().optional(), poId: z.string().optional(), sku: z.string().trim().optional(),
        // a goods receipt line that is not on an order (a receipt without one, or an item the order did not have)
        receiptId: z.string().optional(), receiptLineNo: z.number().int().positive().optional(), batches: z.array(BatchInZ).max(200).optional(), account: z.string().optional(), description: LineDesc,
        qty: decIn('Quantity', 4, true).default(D(1)), unitPrice: decIn('Unit price', 4, false).optional(), taxCode: z.string().trim().toUpperCase().optional(),
        costCentre: z.string().trim().max(40).nullish(),
        // BR-42: the supplier's actual discount on the line (a percentage or an amount). Left out on an order line: the
        // order's own discount is carried over for the quantity billed, once. BR-38: the unit billed in.
        discountPct: pctIn.optional(), discount: decIn('Discount', 2, false).optional(), uom: z.string().trim().max(20).nullish(),
      })).min(1).max(500),
      // BR-42: a discount on the whole bill, as the supplier's invoice gives it, spread over the lines by their net
      docDiscount: decIn('Bill discount', 2, false).optional(),
      // client, 26 Dec: the supplier's round-off, up or down; left out, the bill that completes an order takes the order's
      roundOff: RoundOffIn,
      // the cost centre for the whole bill (a line's own wins; else the item's, the supplier's, then the branch's)
      costCentre: z.string().trim().max(40).nullish(),
      // 26 Dec: supplier advances set off on this bill. The order's own advance is set off by itself unless named here
      // (another amount, or 0 for none); an advance on account only when named
      advances: z.array(z.object({ id: z.string().min(1), amount: decIn('Advance', 2, false) })).max(50).default([]),
      // Landed cost: other suppliers' charges for these goods, each owed to its own supplier and added to item cost.
      allocateBy: z.enum(['value', 'qty']).default('value'),
      charges: z.array(z.object({
        supplierId: z.string().min(1), supplierInvoiceNo: z.string().trim().min(1).max(60), chargeType: z.string().trim().min(1).max(80),
        description: z.string().max(300).default(''), amount: decIn('Charge amount', 2, true), taxCode: z.string().trim().toUpperCase().optional(), dueDate: dateStr.optional(),
      })).max(20).default([]),
      // how the bill will be paid, and its date of supply if not the bill date (cash-payment VAT limit, report step 11)
      payIntent: z.enum(CASH_VAT_METHODS).nullish(), supplyDate: dateStr.nullish(),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await supplier(tx, p.companyId, b.supplierId)
      let po: PODoc | null = null
      // every order named (on the bill or on a line); the first heads the bill. Locked in a fixed order (by id), so two
      // bills taking the same orders at once wait for each other instead of deadlocking.
      const named = [...new Set([...(b.poId ? [b.poId] : []), ...(b.poIds ?? []), ...b.lines.flatMap(l => l.poLineNo && l.poId ? [l.poId] : [])])]
      const orders = new Map<string, PODoc>()
      for (const pid of [...named].sort()) {
        const o0 = await readPO(tx, p.companyId, pid)
        if (!o0 || o0.supplierId !== s.id) throw badRequest(named.length > 1 ? `Order ${o0?.docNo ?? pid} is not from this supplier.` : 'That order is not from this supplier.')
        await tx.query('SELECT 1 FROM purchase_order WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, pid])
        orders.set(pid, (await readPO(tx, p.companyId, pid))!)
      }
      if (named.length) po = orders.get(named[0]!)!
      // orders go on one bill only from the same branch, in the same currency and rate
      for (const x of orders.values()) {
        if (!po || x.id === po.id) continue
        if (x.branchId !== po.branchId) throw badRequest(`${x.docNo} is for another branch than ${po.docNo}. Bill it on its own bill.`)
        if ((x.currency ?? null) !== (po.currency ?? null) || (x.currency && String(x.fxRate) !== String(po.fxRate)))
          throw badRequest(`${x.docNo} is in ${x.currency ?? 'the base currency'} and ${po.docNo} in ${po.currency ?? 'the base currency'}. Bill them on separate bills.`)
      }
      const multi = orders.size > 1
      // receipts whose lines this bill pays for: they bring their own branch when there is no order
      const grns = new Map<string, GRNDoc>()
      for (const rid of new Set(b.lines.flatMap(l => l.receiptId ? [l.receiptId] : []))) {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`grn-bill:${p.companyId}:${rid}`])
        const g = await readGRN(tx, p.companyId, rid)
        if (!g || g.supplierId !== s.id) throw badRequest('That goods receipt is not from this supplier.')
        grns.set(rid, g)
      }
      const grnBranch = [...grns.values()][0]?.branchId
      if ([...grns.values()].some(g => g.branchId !== grnBranch)) throw badRequest('Bill receipts from one branch at a time.')
      const direct = (l: typeof b.lines[number]) => !!l.sku && !l.poLineNo && !l.receiptId
      const goodsWh = b.lines.some(direct) ? b.wh : undefined
      if (b.lines.some(direct) && !b.wh) throw badRequest('Choose the store the goods arrive in.')
      const whInfo = goodsWh ? await warehouse(tx, p.companyId, goodsWh) : null
      if (whInfo && b.branchId && whInfo.branchId !== b.branchId) throw badRequest(`${whInfo.name} is not in the branch chosen.`)
      const branchId = po?.branchId ?? grnBranch ?? whInfo?.branchId ?? b.branchId
      if (!branchId) throw badRequest('Choose the branch this bill belongs to.')
      if (grnBranch && branchId !== grnBranch) throw badRequest('The goods receipts and the order on this bill are in different branches.')
      requireBranch(p, branchId)
      const prepared: { poLine?: POLine; poDoc?: PODoc; receipt?: { id: string; line: GRNLine; stock: boolean }; item?: { sku: string; stock: boolean; batches?: z.infer<typeof BatchInZ>[] }; account?: string; description: string; qty: Decimal; unitPrice: Decimal; tax: { code: string; rate: Decimal; kind: string }
        discount: Decimal; discountPct: Decimal | null; /** the order's own discount carried over for the quantity billed (kept apart from the line's) */ carried?: Decimal; unit: { uom: string | null; factor: Decimal; mix?: boolean } }[] = []
      /** the discount the bill line gives: the one typed, or nothing */
      const given = (l: typeof b.lines[number], sku: string, unitPrice: Decimal) => lineDiscountOf(sku, l.qty, unitPrice, l.discountPct, l.discount)
      const pctOf = (l: typeof b.lines[number]) => l.discountPct && l.discountPct.gt(0) ? l.discountPct : null
      const seen = new Set<string>()
      const seenRec = new Set<string>()
      for (const l of b.lines) {
        if (l.receiptId) {
          const g = grns.get(l.receiptId)!
          const key = `${g.id}:${l.receiptLineNo}`
          if (seenRec.has(key)) throw badRequest(`${g.docNo} line ${l.receiptLineNo} is listed twice.`)
          seenRec.add(key)
          const gl = g.lines.find(x => x.poLineNo === null && x.lineNo === l.receiptLineNo)
          if (!gl) throw badRequest(`Line ${l.receiptLineNo ?? '?'} of ${g.docNo} is not a line to bill on its own. Bill order lines with the order.`)
          if (l.qty.gt(gl.toBill)) throw conflict(`${gl.sku}: only ${D(gl.toBill).toFixed()} on ${g.docNo} is still to bill; the bill says ${l.qty.toFixed()}.`)
          const kind = (await tx.query<{ kind: string }>('SELECT kind FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, gl.sku])).rows[0]!.kind
          const up = l.unitPrice ?? D(gl.unitCost)
          prepared.push({ receipt: { id: g.id, line: gl, stock: kind === 'stock' }, description: l.description || gl.description || gl.name, qty: l.qty, unitPrice: up,
            tax: await purchaseTax(tx, p.companyId, s.vat_treatment, l.taxCode ?? gl.taxCode ?? undefined, gl.taxCode ?? 'SR'),
            discount: given(l, gl.sku, up), discountPct: pctOf(l), unit: l.uom ? await lineUnitOf(tx, p.companyId, gl.sku, l.uom) : { uom: gl.uom, factor: D(gl.uomFactor), mix: !!gl.uomMix } })
        } else if (l.poLineNo) {
          if (!po) throw badRequest('Order lines need the order.')
          const x = orders.get(l.poId ?? po.id)!
          if (seen.has(`${x.id}:${l.poLineNo}`)) throw badRequest(multi ? `${x.docNo} line ${l.poLineNo} is listed twice.` : `Order line ${l.poLineNo} is listed twice.`)
          seen.add(`${x.id}:${l.poLineNo}`)
          const pl = x.lines.find(y => y.lineNo === l.poLineNo)
          if (!pl) throw badRequest(`Line ${l.poLineNo} is not on order ${x.docNo}.`)
          // client answer 15 Dec (3.1): an import (overseas supplier) may be billed before its goods arrive; the part billed
          // ahead goes to Goods in Transit until the goods receipt brings it in
          // (Workflow Studio 2A: and any order of a company that bills before the goods)
          const ahead = billableAhead(x, pl, s.vat_treatment === 'overseas')
          if (l.qty.gt(D(pl.toBill).plus(ahead))) throw conflict(ahead.gt(0)
            ? `${pl.sku}: only ${D(pl.toBill).plus(ahead).toFixed()} is still to bill on this order; the bill says ${l.qty.toFixed()}.`
            : `${pl.sku}: only ${D(pl.toBill).toFixed()} has been received and not yet billed; the bill says ${l.qty.toFixed()}.`)
          const up = l.unitPrice ?? D(pl.unitPrice)
          // BR-42, no double discount: unless the bill gives its own, the order's discounts (its line discount and its
          // share of the order discount) come over for the quantity billed. At the order price that is exactly the
          // gap between the gross and the net the goods were received at, so the bill clears GRNI with no difference.
          // A discount typed on the whole bill replaces the order's own: then only the order's line discounts come over.
          const ownDoc = b.docDiscount !== undefined
          const ordered = D(pl.lineDiscount).plus(ownDoc || pl.discountApart ? 0 : pl.docDiscount)
          let discount: Decimal
          if (l.discountPct !== undefined || l.discount !== undefined) discount = given(l, pl.sku, up)
          else if (ordered.isZero()) discount = D(0)
          else if (up.eq(pl.unitPrice) && !ownDoc) discount = Decimal.max(0, r2(l.qty.mul(up)).minus(r2(l.qty.mul(pl.netUnit))))
          else discount = r2(r2(l.qty.mul(up)).mul(ordered).div(r2(D(pl.qty).mul(pl.unitPrice))))
          // the order's discount on the whole order (from 26 Dec on) comes over as that, not inside the line's: its share for
          // the quantity billed, the last bill of the line taking what is left
          let carried = D(0)
          if (pl.discountApart && !ownDoc && D(pl.docDiscount).gt(0) && l.discountPct === undefined && l.discount === undefined) {
            const had = (await tx.query<{ s: string }>(`SELECT COALESCE(sum(bl.discount_posted),0) AS s FROM purchase_bill_line bl JOIN purchase_bill pb ON pb.company_id=bl.company_id AND pb.id=bl.bill_id
               WHERE bl.company_id=$1 AND COALESCE(bl.po_id, pb.po_id)=$2 AND bl.po_line_no=$3`, [p.companyId, x.id, pl.lineNo])).rows[0]!.s
            const last = l.qty.eq(D(pl.qty).minus(pl.billed)), prior = r2(D(pl.docDiscount).mul(pl.billed).div(pl.qty))
            carried = up.eq(pl.unitPrice) ? (last && D(had).minus(prior).abs().lte('0.05') ? D(pl.docDiscount).minus(had) : r2(D(pl.docDiscount).mul(l.qty).div(pl.qty)))
              : r2(r2(l.qty.mul(up)).mul(pl.docDiscount).div(r2(D(pl.qty).mul(pl.unitPrice))))
            carried = Decimal.min(carried, r2(l.qty.mul(up)).minus(discount))
          }
          prepared.push({ poLine: pl, poDoc: x, carried, description: l.description || pl.description || pl.name, qty: l.qty, unitPrice: up, tax: await purchaseTax(tx, p.companyId, s.vat_treatment, l.taxCode ?? pl.taxCode, pl.taxCode),
            discount, discountPct: l.discountPct !== undefined || l.discount !== undefined ? pctOf(l) : pl.discountPct && D(pl.discountPct).gt(0) && D(pl.docDiscount).isZero() ? D(pl.discountPct) : null,
            unit: l.uom ? await lineUnitOf(tx, p.companyId, pl.sku, l.uom) : { uom: pl.uom, factor: D(pl.uomFactor), mix: pl.uomMix } })
        } else if (l.sku) {
          // an item bought straight on the bill, with no PO
          const tc = (await tx.query<{ name: string; tax_code: string; kind: string; active: boolean; decimals: number; has_variants: boolean }>(
            'SELECT i.name, i.tax_code, i.kind, i.active, i.has_variants, u.decimals FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom WHERE i.company_id=$1 AND i.sku=$2', [p.companyId, l.sku])).rows[0]
          if (!tc) throw notFound(`Item ${l.sku}`)
          if (tc.has_variants) throw badRequest(`${l.sku} is a variant template. Choose one of its variants, such as ${l.sku}-…`)
          if (!tc.active) throw badRequest(`${l.sku} is inactive.`)
          const it = { name: tc.name, decimals: tc.decimals }
          if (tc.kind === 'stock') checkQty(l.qty, it.decimals, l.sku)
          if (l.unitPrice === undefined) throw badRequest(`${l.sku}: enter the price.`)
          prepared.push({ item: { sku: l.sku, stock: tc.kind === 'stock', batches: l.batches }, description: l.description || it.name, qty: l.qty, unitPrice: l.unitPrice, tax: await purchaseTax(tx, p.companyId, s.vat_treatment, l.taxCode, tc.tax_code || 'SR'),
            discount: given(l, l.sku, l.unitPrice), discountPct: pctOf(l), unit: await lineUnitOf(tx, p.companyId, l.sku, l.uom) })
        } else {
          if (!l.account) throw badRequest('Each line needs an order line, an item or an account.')
          const a = (await tx.query<{ type: string; active: boolean; purpose: string | null; bank: boolean }>('SELECT type, active, purpose, bank FROM account WHERE company_id=$1 AND code=$2', [p.companyId, l.account])).rows[0]
          if (!a || !a.active) throw badRequest(`Account ${l.account} does not exist.`)
          if (a.purpose || a.bank || !['Expense', 'Asset'].includes(a.type)) throw badRequest(`Account ${l.account} cannot be used on a bill. Choose an expense or asset account.`)
          if (!l.unitPrice) throw badRequest('Each expense line needs an amount.')
          prepared.push({ account: l.account, description: l.description, qty: l.qty, unitPrice: l.unitPrice, tax: await purchaseTax(tx, p.companyId, s.vat_treatment, l.taxCode, 'SR'),
            discount: given(l, l.account, l.unitPrice), discountPct: pctOf(l), unit: { uom: null, factor: D(1) } })
        }
      }
      let billDiscount = b.docDiscount ?? D(0)
      if (!po) b.fx = await withPartyCurrency(tx, p.companyId, b.fx, s.currency, b.date, s.base)
      const billFx = po ? [po.currency ?? null, po.fxRate ?? null] as [string | null, string | null] : await fxCols(tx, p.companyId, b.fx)
      // a bill for an order takes the order's currency
      if (!po) await requireAllowedCurrency(tx, p.companyId, s.id, billFx[0])
      const fxRate = !po && prepared.every(l => !l.poLine && !l.receipt) ? pricingRate(b.fx, billFx) : undefined
      const calc = calcPurchase(prepared.map((l, i) => ({ key: String(i), qty: l.qty, unitPrice: l.unitPrice, lineDiscount: l.discount.plus(l.carried ?? 0), vatRate: l.tax.rate })), billDiscount, fxRate && billFx[0] ? await currencyDecimals(tx, p.companyId, billFx[0]) : 2)
      for (const [i, l] of prepared.entries()) if (l.carried?.gt(0)) { const c = calc.lines[i]!; c.lineDiscount = c.lineDiscount.minus(l.carried); c.docDiscountShare = c.docDiscountShare.plus(l.carried); billDiscount = billDiscount.plus(l.carried) }
      // MC-03: a bill without an order, priced in its foreign currency: worked out in that currency (its exact total),
      // then each line converted to the base currency at the bill's rate
      let fxTotal: Decimal | null = null
      if (fxRate) {
        const rcFx = prepared.reduce((sum, l, i) => l.tax.kind === 'reverse' ? sum.plus(calc.lines[i]!.vat) : sum, D(0))
        fxTotal = calc.taxable.plus(calc.vat).minus(rcFx)
        const cv = (x: Decimal) => r2(x.mul(fxRate))
        for (const c of calc.lines) { c.taxable = cv(c.taxable); c.vat = cv(c.vat); c.lineDiscount = cv(c.lineDiscount); c.docDiscountShare = cv(c.docDiscountShare); c.gross = cv(c.gross); c.total = c.taxable.plus(c.vat) }
        for (const l of prepared) { l.unitPrice = r4(l.unitPrice.mul(fxRate)); l.discount = cv(l.discount) }
        calc.taxable = calc.lines.reduce((t, c) => t.plus(c.taxable), D(0)); calc.vat = calc.lines.reduce((t, c) => t.plus(c.vat), D(0)); calc.total = calc.taxable.plus(calc.vat)
        billDiscount = cv(billDiscount)
      }
      const rcVat = prepared.reduce((sum, l, i) => l.tax.kind === 'reverse' ? sum.plus(calc.lines[i]!.vat) : sum, D(0))
      const lineTotal = calc.taxable.plus(calc.vat).minus(rcVat)
      // the round-off, after VAT: typed (in the money the bill's prices are in), or left of the orders this bill completes
      const completes = (o: PODoc) => o.lines.every(pl => D(pl.billed).plus(prepared.reduce((t, l) => l.poDoc?.id === o.id && l.poLine?.lineNo === pl.lineNo ? t.plus(l.qty) : t, D(0))).gte(pl.qty))
      const roundOff = b.roundOff !== undefined ? r2(fxRate ? r2(b.roundOff).mul(fxRate) : b.roundOff) : [...orders.values()].reduce((t, o) => completes(o) ? t.plus(o.roundOffLeft) : t, D(0))
      const payable = withRoundOff(lineTotal, roundOff)
      const fxRoundOff: Decimal | null = !billFx[0] ? null : fxRate ? r2(b.roundOff ?? 0) : po && roundOff.eq(po.roundOff) && po.fxRoundOff && !multi ? D(po.fxRoundOff) : r2(roundOff.div(D(billFx[1])))
      if (fxRate && fxTotal) fxTotal = fxTotal.plus(fxRoundOff ?? 0)
      // a bill for an order takes the order's own-currency amount in proportion to what it bills
      if (po?.currency && po.fxTotal && D(po.total).gt(po.roundOff)) fxTotal = r2(D(po.fxTotal).minus(po.fxRoundOff ?? 0).mul(lineTotal).div(D(po.total).minus(po.roundOff))).plus(fxRoundOff ?? 0)
      // several orders: their own-currency amounts together, in proportion to what the bill pays
      if (multi && po?.currency) {
        const fxAll = [...orders.values()].reduce((t, o) => t.plus(D(o.fxTotal ?? 0)).minus(o.fxRoundOff ?? 0), D(0)), all = [...orders.values()].reduce((t, o) => t.plus(D(o.total)).minus(o.roundOff), D(0))
        fxTotal = fxAll.gt(0) && all.gt(0) ? r2(fxAll.mul(lineTotal).div(all)).plus(fxRoundOff ?? 0) : null
      }
      const id = randomUUID()
      await checkCostCentres(tx, p.companyId, b)
      // 29 Dec: the bill keeps the cost centre chosen on it, else the one its order (every one of them) has
      const billCc = b.costCentre || (po && [...orders.values()].every(x => (x.costCentre ?? null) === (po.costCentre ?? null)) ? po.costCentre ?? null : null)
      const docNo = await nextDocNo(tx, p.companyId, 'BILL', b.date)
      // a supplier with payment terms: the bill follows them unless a due date was typed on it
      const terms = b.dueDate ? null : await partyTerms(tx, p.companyId, s.id, b.date)
      const due = b.dueDate ?? terms?.due ?? addDays(b.date, s.credit_days)
      try {
        await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, po_id, branch_id, subtotal, vat, total, notes, posted_by, terms_id, doc_discount, round_off, cost_centre)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
          [p.companyId, id, docNo, b.date, due, s.id, b.supplierInvoiceNo, po?.id ?? null, branchId, calc.taxable.toFixed(2), calc.vat.toFixed(2), payable.toFixed(2), b.notes, p.userId, terms?.termsId ?? null, billDiscount.toFixed(2), roundOff.toFixed(2), billCc])
        gatePosting(tx, p, 'bill', id)
        // a bill for a purchase order is in the order's currency; a bill without one in the currency chosen on it
        await tagFx(tx, 'purchase_bill', p.companyId, id, billFx, fxTotal, fxRoundOff)
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict(`Invoice ${b.supplierInvoiceNo} from ${s.name} has already been entered.`)
        throw e
      }
      const jl: PostLine[] = []
      const led = await itemPosting(tx, p.companyId, prepared.flatMap(l => l.poLine?.sku ?? l.receipt?.line.sku ?? l.item?.sku ?? [])), iccs = led.costCentres
      const fifo = (await valuationOf(tx, p.companyId)).method === 'fifo'
      // client, 26 Dec: the discount on the whole bill is income of its own (Discount Received), so each line's goods or
      // expense are booked at their amount before it (`cost`); the round-off goes to its own ledger too
      const adjLed = await adjustLedgers(tx, p.companyId)
      const cost = calc.lines.map(c => c.taxable.plus(c.docDiscountShare))
      for (const [i, l] of prepared.entries()) {
        const c = calc.lines[i]!, goods = cost[i]!
        const own = b.lines[i]!.costCentre || b.costCentre
        // 29 Dec: nothing chosen on the bill: what its order chose, for the line or for the whole order
        const ordered = l.poLine?.costCentre ?? l.poDoc?.costCentre ?? (l.receipt ? po?.costCentre : null) ?? null
        const sku = l.poLine?.sku ?? l.receipt?.line.sku ?? l.item?.sku
        const cc: Pick<PostLine, 'costCentre' | 'ccDefault'> = own ? { costCentre: own } : { ccDefault: ordered ?? (sku ? iccs.get(sku) ?? null : null) }
        if (c.taxable.isNeg()) throw badRequest(`${sku ?? l.account}: the discounts are more than the line amount.`)
        await tx.query(`INSERT INTO purchase_bill_line (company_id, bill_id, line_no, po_line_no, sku, account, description, qty, unit_price, tax_code, net, vat, receipt_id, receipt_line_no,
                          discount_pct, line_discount, doc_discount, uom, uom_factor, po_id, uom_mix, discount_posted, cost_centre) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
          [p.companyId, id, i + 1, l.poLine?.lineNo ?? null, sku ?? null, l.account ?? null, l.description, l.qty.toFixed(4), l.unitPrice.toFixed(4), l.tax.code, c.taxable.toFixed(2), c.vat.toFixed(2),
            l.receipt?.id ?? null, l.receipt?.line.lineNo ?? null, l.discountPct?.toFixed(4) ?? null, c.lineDiscount.toFixed(2), c.docDiscountShare.toFixed(2), l.unit.uom, l.unit.factor.toFixed(6),
            multi && l.poDoc ? l.poDoc.id : null, !!l.unit.mix, c.docDiscountShare.toFixed(2), b.lines[i]!.costCentre || (b.costCentre || ordered === billCc ? null : ordered)])
        jl.push({ ...adjLed.purchaseDiscount, credit: c.docDiscountShare, narration: 'Discount on the whole bill', ...cc })
        if (l.receipt) await tx.query('INSERT INTO goods_receipt_billed (company_id, receipt_id, line_no, bill_id, bill_line_no, qty) VALUES ($1,$2,$3,$4,$5,$6)',
          [p.companyId, l.receipt.id, l.receipt.line.lineNo, id, i + 1, l.qty.toFixed(4)])
        if (l.item?.stock) {
          // the goods come into stock at their net cost on this bill
          const r = await stockIn(tx, { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'BILL', docId: id, docNo, partyId: s.id },
            { sku: l.item.sku, wh: goodsWh!, qty: l.qty, unitCost: goods.div(l.qty), kind: 'receipt', newStock: true, batches: l.item.batches })
          jl.push({ ...led.to('inventory', l.item.sku), debit: r.value })
          const diff = goods.minus(r.value)
          if (diff.gt(0)) jl.push({ ...led.to('price_diff', l.item.sku), debit: diff, ...cc })
          if (diff.lt(0)) jl.push({ ...led.to('price_diff', l.item.sku), credit: diff.neg(), ...cc })
        } else if (l.item) {
          // a service or non-stock item is a cost straight away
          jl.push({ ...led.to('cogs', l.item.sku), debit: goods, narration: toPlain(l.description), ...cc })
        } else if (l.receipt && !l.receipt.stock) {
          // a service or non-stock item received on a goods receipt: its cost was booked then; clear GRNI, the rest is a price difference
          const received = r2(l.qty.mul(l.receipt.line.unitCost))
          jl.push({ ...led.to('grni', l.receipt.line.sku), debit: received, partyId: s.id })
          const diff = goods.minus(received)
          if (diff.gt(0)) jl.push({ ...led.to('cogs', l.receipt.line.sku), debit: diff, narration: toPlain(l.description), ...cc })
          if (diff.lt(0)) jl.push({ ...led.to('cogs', l.receipt.line.sku), credit: diff.neg(), narration: toPlain(l.description), ...cc })
        } else if (l.poLine || l.receipt) {
          // Clear GRNI at the value the goods were received at; the rest is a price difference.
          // the order line's goods were received at its net cost (after discounts: BR-42), so GRNI clears at that
          const rl = l.poLine ? { sku: l.poLine.sku, unitCost: l.poLine.netUnit } : { sku: l.receipt!.line.sku, unitCost: l.receipt!.line.unitCost }
          // 15 Dec 3.1: the part of an import line billed before it arrived is Goods in Transit, at its share of the bill
          const fromRecv = l.poLine ? Decimal.min(l.qty, Decimal.max(D(l.poLine.toBill), 0)) : l.qty
          const ahead = l.qty.minus(fromRecv)
          const aheadVal = ahead.isZero() ? D(0) : fromRecv.isZero() ? goods : r2(goods.mul(ahead).div(l.qty))
          if (aheadVal.gt(0)) jl.push({ ...led.to('transit', rl.sku), debit: aheadVal })
          // 16 Dec 2.3: units an Admin costed differently on the receipt clear GRNI at that cost, their share of the difference
          const adj = D(l.poLine?.recvCostAdj ?? 0)
          const adjShare = adj.isZero() || fromRecv.isZero() ? D(0) : fromRecv.eq(D(l.poLine!.toBill)) ? adj : r2(adj.mul(fromRecv).div(l.poLine!.toBill))
          const received = r2(fromRecv.mul(rl.unitCost)).plus(adjShare)
          if (received.gt(0)) jl.push({ ...led.to('grni', rl.sku), debit: received, partyId: s.id })
          if (received.lt(0)) jl.push({ ...led.to('grni', rl.sku), credit: received.neg(), partyId: s.id })
          const diff = fromRecv.isZero() ? D(0) : goods.minus(aheadVal).minus(received)
          // IAS 2: the price actually paid is the cost of the goods. The part of a price difference on goods still
          // in stock goes into their cost (average or FIFO layers); only the part on goods already sold or used is
          // a purchase price difference in the P&L.
          let toStock = D(0)
          if (!diff.isZero()) {
            await tx.query('INSERT INTO item_cost (company_id, sku) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.companyId, rl.sku])
            const cost = (await tx.query<{ qty: string; avg_cost: string }>('SELECT qty, avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, rl.sku])).rows[0]!
            const held = Decimal.min(D(cost.qty), fromRecv)
            const part = held.gt(0) ? r2(diff.mul(held).div(fromRecv)) : D(0)
            // never take the average cost below nil (a very large credit is left in the P&L)
            if (!part.isZero() && D(cost.avg_cost).mul(cost.qty).plus(part).gte(0)) {
              toStock = part
              if (fifo) await addCostToLayers(tx, p.companyId, rl.sku, toStock, held)
              else await tx.query('UPDATE item_cost SET avg_cost=$3 WHERE company_id=$1 AND sku=$2', [p.companyId, rl.sku, D(cost.avg_cost).plus(toStock.div(cost.qty)).toDecimalPlaces(4).toFixed(4)])
              await addBookValue(tx, p.companyId, rl.sku, toStock)
              await recordCostAdjust(tx, p.companyId, { sku: rl.sku, date: b.date, amount: toStock, sourceType: 'bill_price', sourceId: id, docNo })
            }
          }
          if (toStock.gt(0)) jl.push({ ...led.to('inventory', rl.sku), debit: toStock })
          if (toStock.lt(0)) jl.push({ ...led.to('inventory', rl.sku), credit: toStock.neg() })
          const pd = diff.minus(toStock)
          if (pd.gt(0)) jl.push({ ...led.to('price_diff', rl.sku), debit: pd, ...cc })
          if (pd.lt(0)) jl.push({ ...led.to('price_diff', rl.sku), credit: pd.neg(), ...cc })
          if (l.poLine) await tx.query('UPDATE purchase_order_line SET billed_qty = billed_qty + $4, transit_qty = transit_qty + $5, transit_value = transit_value + $6, recv_cost_adj = recv_cost_adj - $7 WHERE company_id=$1 AND po_id=$2 AND line_no=$3',
            [p.companyId, (l.poDoc ?? po)!.id, l.poLine.lineNo, l.qty.toFixed(4), ahead.toFixed(4), aheadVal.toFixed(2), adjShare.toFixed(2)])
        } else {
          jl.push({ account: l.account, debit: goods, narration: toPlain(l.description), ...cc })
        }
        if (c.vat.gt(0)) {
          jl.push({ purpose: 'vat_in', debit: c.vat })
          if (l.tax.kind === 'reverse') jl.push({ purpose: 'vat_out', credit: c.vat })
        }
      }
      jl.push({ purpose: 'ap', credit: payable, partyId: s.id }, roundOffLine(adjLed, roundOff.neg()))
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'purchase_bill', sourceId: id,
        narration: `Bill ${docNo} (${b.supplierInvoiceNo}) from ${s.name}`, costCentre: billCc ?? await partyCostCentre(tx, p.companyId, s.id), lines: jl })
      await audit(tx, p, 'post', 'purchase_bill', id, null, { docNo, supplierInvoiceNo: b.supplierInvoiceNo, supplierId: s.id, total: payable.toFixed(2), ...(multi ? { orders: [...orders.values()].map(o => o.docNo).join(', ') } : {}) }, req.ip)
      const landed = b.charges.length
        ? await postLandedCharges(tx, p, { billId: id, billNo: docNo, date: b.date, branchId, allocateBy: b.allocateBy, charges: b.charges,
            items: prepared.flatMap((l, i) => l.poLine ? [{ lineNo: i + 1, sku: l.poLine.sku, qty: l.qty, net: cost[i]! }] : []) })
        : null
      if (landed) await tx.query('UPDATE purchase_bill SET allocate_by=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.allocateBy])
      await recordBillIntent(tx, p, id, b.payIntent, b.supplyDate, req.ip)
      const advances = await billAdvances(tx, p, { billId: id, named: b.advances, ip: req.ip })
      return { id, docNo, ...(advances.length ? { advances } : {}), dueDate: due, gross: calc.gross.toFixed(2), discount: calc.discount.toFixed(2), subtotal: calc.taxable.toFixed(2), vat: calc.vat.toFixed(2), roundOff: roundOff.toFixed(2), reverseChargeVat: rcVat.toFixed(2), total: payable.toFixed(2), journal: j?.docNo ?? null,
        ...(landed ? { charges: landed.charges, landedCost: landed.lines } : {}) }
    })
  })

  app.get('/purchase-bills', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ supplierId: z.string().optional(), open: z.enum(['true', 'false']).optional() }).parse(req.query)
    return (await cq(db, p.companyId,
      `SELECT b.id, b.doc_no AS "docNo", b.doc_date AS date, b.due_date AS "dueDate", b.supplier_invoice_no AS "supplierInvoiceNo", b.supplier_id AS "supplierId", s.name AS "supplierName",
              b.subtotal, b.vat, b.doc_discount AS "docDiscount", b.round_off AS "roundOff", b.total, b.paid, b.total - b.paid AS outstanding, b.landed_for AS "landedFor", b.currency, b.fx_rate AS "fxRate", b.fx_total AS "fxTotal", b.branch_id AS "branchId", b.opening, b.po_id AS "poId", b.terms_id AS "termsId", b.cost_centre AS "costCentre",
              CASE WHEN b.paid = 0 THEN 'unpaid' WHEN b.paid < b.total THEN 'partly_paid' ELSE 'paid' END AS status,
              -- what the bill pays for, from its lines (review 11 Dec, problem 15): a bill without an order is not always
              -- an expense; goods bought straight on it come into stock and post to Inventory
              (SELECT CASE WHEN bool_or(l.po_line_no IS NOT NULL) THEN 'order'
                           WHEN bool_or(l.receipt_id IS NOT NULL) THEN 'receipt'
                           WHEN bool_or(l.sku IS NOT NULL) AND bool_or(l.account IS NOT NULL AND l.sku IS NULL) THEN 'mixed'
                           WHEN bool_or(l.sku IS NOT NULL) THEN 'goods'
                           WHEN bool_or(l.account IS NOT NULL) THEN 'expense' END
                 FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id) AS source,
              (SELECT min(g.doc_no) FROM purchase_bill_line l JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
                WHERE l.company_id=b.company_id AND l.bill_id=b.id) AS "receiptNo",
              -- 14 Dec: every order the bill pays for (more than one when several orders were billed together)
              ARRAY(SELECT DISTINCT COALESCE(l.po_id, b.po_id) FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id AND l.po_line_no IS NOT NULL) AS "poIds",
              -- 29 Dec (Delmon's required reports): the items on it, so a report finds a bill by item or brand
              ARRAY(SELECT DISTINCT l.sku FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id AND l.sku IS NOT NULL) AS skus
         FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
        WHERE b.company_id=$1 AND ($2::text IS NULL OR b.supplier_id=$2) AND ($3::boolean IS NULL OR (b.paid < b.total) = $3)${roleDocsSql(p, 'b')}
        ORDER BY b.due_date, b.doc_no`, [p.companyId, q.supplierId ?? null, q.open == null ? null : q.open === 'true'])).rows
  })

  /** A bill's own lines (UAT 11 Dec: the bill panel shows them as the invoice panel does): the item or account, the
   *  quantity, unit price, net and VAT of each, the goods receipt it bills, and the batches of goods the bill itself
   *  brought in (28 Dec). Read only; only in the user's branches. */
  app.get('/purchase-bills/:id/lines', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const id = z.string().min(1).max(100).parse((req.params as { id: string }).id)
    return withCompany(db, p.companyId, async tx => {
      const bill = (await tx.query<{ branchId: string }>('SELECT branch_id AS "branchId" FROM purchase_bill WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!bill || !canBranch(p, bill.branchId) || !(await docVisible(tx, p, 'purchase_bill', id))) throw notFound('Bill')
      const lines = (await tx.query<{ sku: string | null; qty: string }>(
        `SELECT l.line_no AS "lineNo", l.sku, i.name AS "itemName", l.account, a.name AS "accountName", l.charge_type AS "chargeType", l.description,
                l.qty, l.unit_price AS "unitPrice", l.tax_code AS "taxCode", l.net, l.vat, g.doc_no AS "receiptNo",
                l.discount_pct AS "discountPct", l.line_discount AS "lineDiscount", l.doc_discount AS "docDiscount", l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.cost_centre AS "costCentre",
                -- the store the goods came into: of their receipt, or of the bill that brought them in itself (28 Dec, Copy)
                COALESCE(g.wh, (SELECT m.wh FROM stock_move m WHERE m.company_id=l.company_id AND m.doc_id=l.bill_id AND m.sku=l.sku ORDER BY m.id LIMIT 1)) AS wh
           FROM purchase_bill_line l
           LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
           LEFT JOIN account a ON a.company_id=l.company_id AND a.code=l.account
           LEFT JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id
          WHERE l.company_id=$1 AND l.bill_id=$2 ORDER BY l.line_no`, [p.companyId, id])).rows
      await putBatches(tx, p.companyId, [{ id, lines }])
      return lines
    })
  })

  /** Landed cost of a bill: each charge and how it was spread over the item lines. */
  app.get('/purchase-bills/:id/landed-cost', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const bill = (await tx.query('SELECT id, doc_no AS "docNo", branch_id AS "branchId", allocate_by AS "allocateBy" FROM purchase_bill WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!bill || !canBranch(p, bill.branchId) || !(await docVisible(tx, p, 'purchase_bill', id))) throw notFound('Bill')
      const charges = (await tx.query(
        `SELECT c.id, c.doc_no AS "docNo", c.supplier_id AS "supplierId", s.name AS "supplierName", c.supplier_invoice_no AS "supplierInvoiceNo", l.charge_type AS "chargeType",
                c.subtotal, c.vat, c.total, c.paid
           FROM purchase_bill c JOIN party s ON s.company_id=c.company_id AND s.id=c.supplier_id JOIN purchase_bill_line l ON l.company_id=c.company_id AND l.bill_id=c.id
          WHERE c.company_id=$1 AND c.landed_for=$2 ORDER BY c.doc_no`, [p.companyId, id])).rows
      const lines = (await tx.query(
        `SELECT l.line_no AS "lineNo", l.sku, i.name, l.qty, l.net AS goods, COALESCE(sum(a.amount),0)::numeric(18,2) AS charges, (l.net + COALESCE(sum(a.amount),0))::numeric(18,2) AS landed,
                round((l.net + COALESCE(sum(a.amount),0)) / l.qty, 4) AS "landedUnitCost", COALESCE(sum(a.to_cogs),0)::numeric(18,2) AS "toCogs"
           FROM purchase_bill_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
           LEFT JOIN landed_cost_alloc a ON a.company_id=l.company_id AND a.bill_id=l.bill_id AND a.bill_line_no=l.line_no
          WHERE l.company_id=$1 AND l.bill_id=$2 AND l.sku IS NOT NULL GROUP BY l.line_no, l.sku, i.name, l.qty, l.net ORDER BY l.line_no`, [p.companyId, id])).rows
      return { ...bill, charges, lines }
    })
  })

  // ---- Landed cost vouchers (the "Add landed cost" screen) ------------------
  /** Landed cost vouchers, newest last, with their charges and how each was spread. Only the user's branches. */
  app.get('/landed-costs', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return withCompany(db, p.companyId, async tx => {
      const vs = (await tx.query<{ id: string; docNo: string; date: string; receiptId: string; receiptNo: string; poId: string | null; poNo: string; goodsSupplierId: string | null; supplierId: string | null; supplierInvoiceNo: string; chargeBillId: string | null; chargeBillNo: string | null; allocateBy: string; total: string; branchId: string; createdBy: string | null; payableAccount: string | null }>(
        `SELECT v.id, v.doc_no AS "docNo", to_char(v.doc_date,'YYYY-MM-DD') AS date, v.receipt_id AS "receiptId", g.doc_no AS "receiptNo", v.po_id AS "poId", ${RECEIPT_ORDERS} AS "poNo", g.supplier_id AS "goodsSupplierId",
                v.supplier_id AS "supplierId", v.supplier_invoice_no AS "supplierInvoiceNo", v.charge_bill_id AS "chargeBillId", b.doc_no AS "chargeBillNo", v.allocate_by AS "allocateBy",
                v.total, COALESCE(g.branch_id, o.branch_id, w.branch_id) AS "branchId", v.created_by AS "createdBy", v.payable_account AS "payableAccount"
           FROM landed_voucher v JOIN goods_receipt g ON g.company_id=v.company_id AND g.id=v.receipt_id LEFT JOIN purchase_order o ON o.company_id=v.company_id AND o.id=v.po_id
           LEFT JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
           LEFT JOIN purchase_bill b ON b.company_id=v.company_id AND b.id=v.charge_bill_id
          WHERE v.company_id=$1 ORDER BY v.doc_date, v.doc_no`, [p.companyId])).rows.filter(v => canBranch(p, v.branchId))
      if (!vs.length) return []
      const ids = vs.map(v => v.id)
      const ch = (await tx.query<{ voucherId: string; label: string; amount: string; vat: boolean }>(
        `SELECT voucher_id AS "voucherId", label, amount, vat FROM landed_voucher_charge WHERE company_id=$1 AND voucher_id = ANY($2) ORDER BY voucher_id, line_no`, [p.companyId, ids])).rows
      const al = (await tx.query<{ voucherId: string; poId: string | null; poLineNo: number | null; lineNo: number | null; sku: string; qty: string; unitCost: string; amount: string; toStock: string; toCogs: string; avgBefore: string; avgAfter: string }>(
        `SELECT voucher_id AS "voucherId", po_id AS "poId", po_line_no AS "poLineNo", line_no AS "lineNo", sku, qty, unit_cost AS "unitCost", amount, to_stock AS "toStock", to_cogs AS "toCogs", avg_before AS "avgBefore", avg_after AS "avgAfter"
           FROM landed_voucher_alloc WHERE company_id=$1 AND voucher_id = ANY($2) ORDER BY voucher_id, po_id, po_line_no, line_no`, [p.companyId, ids])).rows
      return vs.map(v => ({ ...v, charges: ch.filter(c => c.voucherId === v.id).map(c => ({ label: c.label, amount: c.amount, vat: c.vat })),
        alloc: al.filter(a => a.voucherId === v.id).map(a => ({ poId: a.poId, poLineNo: a.poLineNo, lineNo: a.lineNo, sku: a.sku, qty: a.qty, unitCost: a.unitCost, amount: a.amount, toStock: a.toStock, toCogs: a.toCogs, avgBefore: a.avgBefore, avgAfter: a.avgAfter })) }))
    })
  })

  /** Goods receipts that can still take a landed cost: in the user's branches and without one yet, newest first. */
  app.get('/landed-costs/receipts', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    return (await cq(db, p.companyId,
      `SELECT g.id, g.doc_no AS "docNo", to_char(g.doc_date,'YYYY-MM-DD') AS date, g.po_id AS "poId", ${RECEIPT_ORDERS} AS "poNo", g.supplier_id AS "supplierId", g.wh, COALESCE(g.branch_id, o.branch_id, w.branch_id) AS "branchId"
         FROM goods_receipt g LEFT JOIN purchase_order o ON o.company_id=g.company_id AND o.id=g.po_id LEFT JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
        WHERE g.company_id=$1 AND NOT EXISTS (SELECT 1 FROM landed_voucher v WHERE v.company_id=g.company_id AND v.receipt_id=g.id)
          -- client 26 Dec: of one order, several, or none, as long as stock came in on it to carry the cost
          AND EXISTS (SELECT 1 FROM goods_receipt_line gl JOIN item i ON i.company_id=gl.company_id AND i.sku=gl.sku WHERE gl.company_id=g.company_id AND gl.receipt_id=g.id AND i.kind='stock')
        ORDER BY g.doc_date DESC, g.doc_no DESC`, [p.companyId])).rows.filter((r: { branchId: string }) => canBranch(p, r.branchId))
  })

  /**
   * Add landed costs to a goods receipt: the charges of each supplier invoice become one bill owed to that supplier (27 Dec:
   * each charge may name its own supplier and invoice, else the ones given for them all; a charge type owed on its own
   * account needs neither), all in one step. The first voucher is answered, with every one of them in `vouchers`. The net
   * amount is spread over the receipt's lines by value or quantity (the last line takes the rounding). For each line
   * the part for stock still held raises the item's cost (Dr Inventory); the part for goods already sold goes to cost
   * of goods sold. VAT on the charges is input VAT (reverse charge for an overseas supplier). Cr Accounts Payable.
   */
  app.post('/landed-costs', async req => {
    const p = me(req)
    // the receiving side (procurement post: the Landed Costs screen) or purchasing (procurement create: the Transactions hub)
    if (!can(p, 'procurement', 'post')) requirePerm(p, 'procurement', 'create')
    const b = z.object({
      receiptId: z.string().min(1), supplierId: z.string().trim().max(60).default(''), supplierInvoiceNo: z.string().trim().max(60).default(''),
      allocateBy: z.enum(['value', 'qty']).default('value'), date: docDate,
      charges: z.array(z.object({ label: z.string().trim().max(80), amount: z.union([z.string(), z.number()]), vat: z.boolean().default(false),
        supplierId: z.string().trim().max(60).default(''), supplierInvoiceNo: z.string().trim().max(60).default(''), chargeType: z.string().trim().max(80).nullish() })).max(20),
    }).parse(req.body)
    // the invoice given for them all is that supplier's own: it is never put on a charge from another supplier
    const charges = b.charges.filter(c => c.label && Number(c.amount) > 0).map(c => { const supplierId = c.supplierId || b.supplierId
      return { ...c, supplierId, supplierInvoiceNo: c.supplierInvoiceNo || (supplierId === b.supplierId ? b.supplierInvoiceNo : '') } })
    if (!charges.length) throw badRequest('Enter at least one charge.')
    return withCompany(db, p.companyId, async tx => {
      const g = (await tx.query<LandedReceipt>(
        `SELECT g.id, g.doc_no AS "docNo", g.po_id AS "poId", ${RECEIPT_ORDERS} AS "poNo", g.wh, COALESCE(g.branch_id, o.branch_id, w.branch_id) AS "branchId"
           FROM goods_receipt g LEFT JOIN purchase_order o ON o.company_id=g.company_id AND o.id=g.po_id LEFT JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh WHERE g.company_id=$1 AND g.id=$2`, [p.companyId, b.receiptId])).rows[0]
      if (!g || !canBranch(p, g.branchId)) throw notFound('Goods receipt')
      // two people adding them at once: the second waits here, then is refused
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`landed|${p.companyId}|${g.id}`])
      if ((await tx.query('SELECT 1 FROM landed_voucher WHERE company_id=$1 AND receipt_id=$2', [p.companyId, g.id])).rowCount) throw conflict(`${g.docNo} already has landed costs.`)
      const vouchers = await landedOnReceipt(tx, p, g, { allocateBy: b.allocateBy, charges }, b.date, req.ip)
      return { ...vouchers[0]!, vouchers }
    })
  })

  // ---- Supplier payments ---------------------------------------------------
  /**
   * Pay a supplier from a bank or cash account, settling one or more bills. Anything not allocated
   * to a bill is an advance to the supplier. Dr Accounts Payable (and Advances to Suppliers), Cr bank.
   */
  app.post('/supplier-payments', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({
      supplierId: z.string().min(1), date: docDate, bankAccount: z.string().min(1), amount: decIn('Amount', 2, true), reference: z.string().max(60).default(''), branchId: z.string().optional(),
      allocations: z.array(z.object({ billId: z.string().min(1), amount: decIn('Allocated amount', 2, true) })).max(200).default([]),
      payMethod: z.enum(CASH_VAT_METHODS).nullish(),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = await supplier(tx, p.companyId, b.supplierId, true)
      const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.bankAccount])).rows[0]
      if (!bank || !bank.active || !bank.bank) throw badRequest('Pay from a bank or cash account.')
      await checkBankCurrency(tx, p.companyId, b.bankAccount, null)
      let allocated = D(0)
      const seen = new Set<string>()
      let branchId = b.branchId
      const bills: { id: string; amount: Decimal }[] = []
      for (const a of [...b.allocations].sort((x, y) => x.billId < y.billId ? -1 : 1)) {
        if (seen.has(a.billId)) throw badRequest('A bill is listed twice.')
        seen.add(a.billId)
        const bill = (await tx.query<{ doc_no: string; supplier_id: string; total: string; paid: string; branch_id: string; date: string }>(
          `SELECT doc_no, supplier_id, total, paid, branch_id, to_char(doc_date,'YYYY-MM-DD') AS date FROM purchase_bill WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, a.billId])).rows[0]
        if (!bill || bill.supplier_id !== s.id) throw badRequest('A bill does not belong to this supplier.')
        // paid before the bill was dated: that money is an advance until the bill exists (financial review 9 Dec)
        if (b.date < bill.date) throw badRequest(`Bill ${bill.doc_no} is dated ${bill.date}, after this payment. Leave it unallocated (it is kept as an advance) and apply it to the bill from there.`)
        // each bill paid must be in a branch the user works in, not only the payment (security review B17)
        requireBranch(p, bill.branch_id)
        const open = D(bill.total).minus(bill.paid)
        if (a.amount.gt(open)) throw conflict(`Bill ${bill.doc_no} has ${open.toFixed(2)} outstanding; you allocated ${a.amount.toFixed(2)}.`)
        branchId ??= bill.branch_id
        allocated = allocated.plus(a.amount)
        bills.push({ id: a.billId, amount: a.amount })
      }
      if (allocated.gt(b.amount)) throw badRequest(`Allocations (${allocated.toFixed(2)}) are more than the payment (${b.amount.toFixed(2)}).`)
      if (!branchId) throw badRequest('Choose the branch for this payment.')
      requireBranch(p, branchId)
      const advance = b.amount.minus(allocated)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'PAY', b.date)
      await tx.query(`INSERT INTO supplier_payment (company_id, id, doc_no, doc_date, supplier_id, bank_account, amount, advance, reference, branch_id, posted_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, docNo, b.date, s.id, b.bankAccount, b.amount.toFixed(2), advance.toFixed(2), b.reference, branchId, p.userId])
      gatePosting(tx, p, 'supplier_payment', id)
      for (const a of bills) {
        await tx.query('INSERT INTO supplier_payment_allocation (company_id, payment_id, bill_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, a.id, a.amount.toFixed(2)])
        await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, a.id, a.amount.toFixed(2)])
      }
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'supplier_payment', sourceId: id,
        narration: `Payment ${docNo} to ${s.name}${b.reference ? ` (${b.reference})` : ''}`,
        lines: [{ purpose: 'ap', debit: allocated, partyId: s.id }, { purpose: 'supplier_advance', debit: advance, partyId: s.id }, { account: b.bankAccount, credit: b.amount }] })
      // paid on account, or above the bills: listed on Supplier Advances like a receipt's on Customer Advances, so it can be set against bills later
      await recordHeldCredit(tx, p, { kind: 'supplier', partyId: s.id, branchId, date: b.date, amount: advance, bankAccount: b.bankAccount,
        ref: `Payment ${docNo}`, note: allocated.gt(0) ? `Payment ${docNo} above the bills it settled` : `Payment ${docNo} on account` })
      await audit(tx, p, 'post', 'supplier_payment', id, null, { docNo, supplierId: s.id, amount: b.amount.toFixed(2), allocations: bills.map(a => ({ billId: a.id, amount: a.amount.toFixed(2) })) }, req.ip)
      await recordPaymentMethod(tx, p, id, b.payMethod)
      return { id, docNo, allocated: allocated.toFixed(2), advance: advance.toFixed(2), journal: j?.docNo ?? null }
    })
  })

  /** Payment in the currency of a foreign-currency bill: the bill clears at its own rate; the bank pays at the day's rate; the difference is a realised exchange gain or loss. */
  app.post('/supplier-payments/foreign', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ billId: z.string().min(1), ...ForeignSettleIn, date: docDate, payMethod: z.enum(CASH_VAT_METHODS).nullish() }).parse(req.body)
    return orHold(app, req, { docType: 'supplier_payment', path: '/supplier-payments/foreign', payload: req.body, text: `Foreign payment ${b.reference}`.trim() }, () => withCompany(db, p.companyId, async tx => {
      const bill = (await tx.query<{ doc_no: string; supplier_id: string; total: string; paid: string; branch_id: string; currency: string | null; fx_rate: string | null; fx_total: string | null }>(
        'SELECT doc_no, supplier_id, total, paid, branch_id, currency, fx_rate, fx_total FROM purchase_bill WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, b.billId])).rows[0]
      if (!bill) throw notFound('Bill')
      if (!bill.currency || !bill.fx_rate) throw badRequest(`${bill.doc_no} is in ${await baseCurrency(tx, p.companyId)}. Use the normal payment.`)
      requireBranch(p, bill.branch_id)
      const s = await supplier(tx, p.companyId, bill.supplier_id, true)
      const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.bankAccount])).rows[0]
      if (!bank || !bank.active || !bank.bank) throw badRequest('Pay from a bank or cash account.')
      await checkBankCurrency(tx, p.companyId, b.bankAccount, bill.currency)
      const open = D(bill.total).minus(bill.paid)
      if (!open.gt(0)) throw conflict(`${bill.doc_no} is already paid.`)
      const st = foreignSettle(open, D(bill.fx_rate), b.amount, b.rate, bill.currency, bill.doc_no, { total: D(bill.total), fxTotal: bill.fx_total ? D(bill.fx_total) : null })
      if ('error' in st) throw conflict(st.error!)
      // paying: a lower AED cost than the bill booked is a gain
      const gain = st.settle.minus(st.cash)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'PAY', b.date)
      await tx.query(`INSERT INTO supplier_payment (company_id, id, doc_no, doc_date, supplier_id, bank_account, amount, advance, reference, branch_id, posted_by, currency, fx_rate, fx_amount, fx_diff)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, b.date, s.id, b.bankAccount, st.cash.toFixed(2), b.reference, bill.branch_id, p.userId, bill.currency, b.rate.toFixed(6), b.amount.toFixed(2), gain.toFixed(2)])
      gatePosting(tx, p, 'supplier_payment', id)
      await tx.query('INSERT INTO supplier_payment_allocation (company_id, payment_id, bill_id, amount, fx_amount, doc_rate, fx_diff) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, b.billId, st.settle.toFixed(2), b.amount.toFixed(4), D(bill.fx_rate).toFixed(6), gain.toFixed(2)])
      await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, b.billId, st.settle.toFixed(2)])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: bill.branch_id, sourceType: 'supplier_payment', sourceId: id, bankCurrency: bill.currency,
        narration: `Payment ${docNo} to ${s.name}: ${bill.currency} ${b.amount.toFixed(2)} at ${b.rate.toFixed()} for ${bill.doc_no}${b.reference ? ` (${b.reference})` : ''}`,
        lines: [{ purpose: 'ap', debit: st.settle, partyId: s.id }, { account: b.bankAccount, credit: st.cash },
          gain.gt(0) ? { purpose: 'fx', credit: gain } : { purpose: 'fx', debit: gain.neg() }] })
      await audit(tx, p, 'post', 'supplier_payment', id, null, { docNo, bill: bill.doc_no, currency: bill.currency, amount: b.amount.toFixed(2), rate: b.rate.toFixed(), aed: st.cash.toFixed(2), diff: gain.toFixed(2) }, req.ip)
      await recordPaymentMethod(tx, p, id, b.payMethod)
      return { id, docNo, allocated: st.settle.toFixed(2), paid: st.cash.toFixed(2), diff: gain.toFixed(2), journal: j?.docNo ?? null }
    }))
  })

  /** Payables by supplier, aged by days past the bill's due date. */
  app.get('/payables', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ asOf: dateStr.optional() }).parse(req.query)
    const asOf = q.asOf ?? today()
    const r = await cq(db, p.companyId,
      `SELECT b.supplier_id AS "supplierId", s.name AS "supplierName",
              sum(b.total - b.paid) AS outstanding,
              sum(CASE WHEN $2::date - b.due_date <= 0 THEN b.total - b.paid ELSE 0 END) AS current,
              sum(CASE WHEN $2::date - b.due_date BETWEEN 1 AND 30 THEN b.total - b.paid ELSE 0 END) AS "d1_30",
              sum(CASE WHEN $2::date - b.due_date BETWEEN 31 AND 60 THEN b.total - b.paid ELSE 0 END) AS "d31_60",
              sum(CASE WHEN $2::date - b.due_date BETWEEN 61 AND 90 THEN b.total - b.paid ELSE 0 END) AS "d61_90",
              sum(CASE WHEN $2::date - b.due_date > 90 THEN b.total - b.paid ELSE 0 END) AS "over90"
         FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
        WHERE b.company_id=$1 AND b.paid < b.total AND b.doc_date <= $2
        GROUP BY b.supplier_id, s.name ORDER BY outstanding DESC`, [p.companyId, asOf])
    return { asOf, rows: r.rows }
  })
}
