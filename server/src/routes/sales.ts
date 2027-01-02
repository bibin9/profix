import { inPacks } from '../alerts.js'
import { toPlain } from '../../../src/lib/richText.js'
import type { FastifyInstance } from 'fastify'
import { afterDraftSave } from '../draftSwitch.js'
import { z } from 'zod'
import { DocIds } from '../docIds.js'
import { randomUUID } from 'node:crypto'
import { gatePosting, neverWaits } from '../process/posting.js'
import { orHold } from './postingDrafts.js'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requireBranch, canBranch, can, roleDocsSql, docVisible, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { putBatches, type ReceivedLot } from '../receiptLots.js'
import { D, r2, r4, parseDec, calcDocument, Decimal } from '../money.js'
import { postJournal, invoiceCostCentre, orderCostCentre, partyCostCentre, salesmanCostCentre, type PostLine } from '../ledger.js'
import { CostCentreIn, checkCostCentres } from '../docCostCentre.js'
import { itemPosting } from '../itemLedger.js'
import { stockIn, stockOut, stockItem, warehouse, checkQty, today, splitBatches } from '../stock.js'
import { fillBackOrders, clearBackOrder, reduceBackOrder, LIVE_SOURCE } from '../backorders.js'
import { buyShort, BuyShortIn, keepSources } from '../buyshort.js'
import { canRevise, versionMade, versionToRevise, VERSIONS_SQL } from './quoteversions.js'
import { dealQuoted, dealToQuote, dealsWonBy } from './dealtools.js'
import { me } from '../app.js'
import { LineDesc } from '../lineDesc.js'
import { partyTerms } from './pricing.js'
import { BatchInZ, BatchOutZ } from '../batchz.js'
import { checkedChoice, goneForInvoice, goneForOrder, keptBatches, namedThenNearest, orderChoice, plannedBatches, withInvoiceLeft, withOrderLeft, type KeptBatch } from '../batchChoice.js'
import { customerRatings } from '../insights.js'
import { checkCreditDays, ownControls, type OwnControls } from '../controls.js'
import { freezeSql, refuseFrozen, type FreezeFacts } from '../freeze.js'
import { HttpError } from '../access.js'
import { METHODS, type Method } from '../cashVat.js'
import { recordHeldCredit } from './settle.js'
import { autoDeposits, usableAdvances, AdvancesZ, type AdvancePicks } from './advances.js'
import { FxIn, fxCols, tagFx, pricingRate, foreignOpenOf, withPartyCurrency, requireAllowedCurrency, currencyDecimals, foreignSettle, ForeignSettleIn, checkBankCurrency, baseCurrency } from '../fx.js'
import { requireApproved } from '../process/hold.js'
import { anItsStatus, anOrder } from '../orderWords.js'
import * as proc from '../process/engine.js'
import { adjustLedgers, roundOffLine, RoundOffIn, spreadDiscount, withRoundOff } from '../adjust.js'
import { lineUnitOf } from './purchase.js'
import { posters, returnOrRequest, type RetLine } from './returns.js'
import { invoicesAhead, SALE_DEFAULT, type SaleOrder } from '../process/model.js'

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

const LineIn = z.object({
  sku: z.string().trim().toUpperCase().min(1), description: LineDesc,
  qty: decIn('Quantity', 4, true), unitPrice: decIn('Unit price', 4, false).optional(), discount: decIn('Discount', 2, false).default(D(0)),
  // a line discount given as a percentage: the server works out the amount (financial review 9 Dec), rounded half up to fils
  discountPct: z.union([z.string(), z.number()]).transform((v, ctx) => {
    try { return parseDec(v, 'Discount %', { min: 0, max: 100, dp: 4 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
  }).optional(),
  taxCode: z.string().trim().toUpperCase().optional(),
  // UAT 14 Dec: the unit the line was entered in (one of the item's packs, such as CTN), or mixed units (2 CTN 10 PKT).
  // The quantity and price stay in the stock unit either way; this only says how the line was entered, to show and print it so.
  uom: z.string().trim().toUpperCase().max(20).optional(), mix: z.boolean().optional(),
  // 27 Dec: the batches the seller chose for the line; what they do not cover goes out nearest expiry first
  batches: z.array(BatchOutZ).max(200).optional(),
  // 29 Dec: the line's own cost centre, where it is not the document's
  costCentre: CostCentreIn,
})
/** How a line's quantity was entered: one of the item's units (and how many stock units it holds), or mixed units. */
export interface SaleUnit { uom: string | null; factor: Decimal; mix: boolean }
export const STOCK_UNIT: SaleUnit = { uom: null, factor: D(1), mix: false }
/** The unit a sales line was entered in, checked against the item master on the server (a unit the item is not kept in is refused). */
export async function saleUnitOf(tx: Tx, companyId: string, sku: string, l: { uom?: string | null; mix?: boolean }): Promise<SaleUnit> {
  if (l.mix) return { uom: null, factor: D(1), mix: true }
  if (!l.uom) return STOCK_UNIT
  const u = await lineUnitOf(tx, companyId, sku, l.uom)
  return { uom: u.uom, factor: u.factor, mix: false }
}
/** A saved line's unit columns, as a SaleUnit. */
export const unitOfRow = (r: { uom?: string | null; uomFactor?: string | number | null; uomMix?: boolean | null }): SaleUnit =>
  ({ uom: r.uom ?? null, factor: D(r.uomFactor ?? 1), mix: !!r.uomMix })
/** A discount on the whole document, in AED: spread over the lines by their amount after line discounts (the last line takes the fils left). */
const DocDiscountIn = decIn('Document discount', 2, false).optional()
/** `docShare`: on a line copied from a saved document, its share of that document's whole-document discount (kept as it was). */
type LineInT = z.infer<typeof LineIn> & { docShare?: Decimal; /** agreed on a quotation before: the discount limit was checked there */ carried?: boolean }

/** Raising or invoicing sales: Sales (create) or Finance (create). Delivering: anyone with sales post (the warehouse). */
const canSell = (p: Principal) => can(p, 'sales', 'create') || can(p, 'finance', 'create')
function requireSell(p: Principal) { if (!canSell(p)) throw forbidden('Your role cannot raise sales documents.') }
function requireSalesView(p: Principal) { if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see sales.') }

/** A customer to sell to. `settle`: an inactive customer may still pay what they owe. `finish`: a document that exists already
 *  goes on, also where its customer was merged into another one since; only new documents go to the other one. */
export async function customer(tx: Tx, companyId: string, id: string, settle: boolean | 'finish' = false) {
  const r = await tx.query<{ id: string; name: string; active: boolean; merged: string | null; credit_days: number; credit_limit: string; vat_treatment: string; currency: string; stage: string | null; trn: string | null; on_stop: boolean; /** what makes them frozen for not paying, if anything */ freeze: FreezeFacts; base: string; /** has deposits with something left on them */ held: boolean }>(
    `SELECT id, name, active, (SELECT m.code || ' · ' || m.name FROM party m WHERE m.company_id=$1 AND m.id=party.merged_into) AS merged, credit_days, credit_limit, vat_treatment, currency, stage, trn, on_stop, ${freezeSql()} AS freeze, (SELECT base_currency FROM company WHERE id=$1) AS base,
            EXISTS (SELECT 1 FROM party_advance a WHERE a.company_id=$1 AND a.kind='customer' AND a.party_id=party.id AND a.amount > COALESCE((SELECT sum(u.amount) FROM party_advance_use u WHERE u.company_id=$1 AND u.advance_id=a.id), 0)) AS held FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [companyId, id])
  const c = r.rows[0]
  if (!c) throw notFound('Customer')
  if (!c.active && c.merged && !settle) throw badRequest(`${c.name} was merged into ${c.merged}. Choose that customer.`)
  if (!c.active && settle !== true && !c.merged) throw badRequest(`${c.name} is inactive.`)
  // MC-03: the party's currency is its preferred one, filled on new documents; any document may be in another
  return c
}

/** The currency of the document a new one is made from (null = the base currency); undefined when there is none. */
async function sourceCurrency(tx: Tx, companyId: string, from: ['quotation' | 'deal', string] | null): Promise<string | null | undefined> {
  if (!from) return undefined
  return (await tx.query<{ currency: string | null }>(`SELECT currency FROM ${from[0]} WHERE company_id=$1 AND id=$2`, [companyId, from[1]])).rows[0]?.currency
}

async function taxCode(tx: Tx, companyId: string, code: string) {
  const r = await tx.query<{ code: string; rate: string; kind: string; active: boolean }>('SELECT code, rate, kind, active FROM tax_code WHERE company_id=$1 AND code=$2', [companyId, code])
  const t = r.rows[0]
  if (!t || !t.active) throw badRequest(`VAT code ${t ? code + ' is inactive' : code + ' does not exist'}.`)
  if (t.kind === 'reverse') throw badRequest('Reverse charge is for purchases, not sales.')
  return { code: t.code, rate: D(t.rate).div(100), kind: t.kind }
}

interface Priced { unit: SaleUnit; sku: string; name: string; description: string; stock: boolean; qty: Decimal; unitPrice: Decimal; /** the line's whole discount, its share of the document's (docShare) included */ discount: Decimal; docShare: Decimal; tax: { code: string; rate: Decimal }; net: Decimal; vat: Decimal; /** the batches chosen for it, null for none */ batchChoice: KeptBatch[] | null; costCentre?: string | null }
/** roundOff is part of the total: base currency; fxRoundOff as typed in the document's own currency. */
interface PricedDoc { lines: Priced[]; subtotal: Decimal; vat: Decimal; roundOff: Decimal; total: Decimal; fxTotal?: Decimal; fxRoundOff?: Decimal; /** the company's selling rules it was priced under, so the credit check does not read them again */ controls?: OwnControls }

/**
 * Check and price sales lines: active items, whole units where required, the item's minimum price,
 * and VAT (an export customer is zero rated). VAT is rounded per line.
 */
export async function priceLines(tx: Tx, p: Principal, cust: { vat_treatment: string }, lines: LineInT[], docDiscount?: Decimal, fxRate?: Decimal, noMinPrice = false, dp = 2, roundOff?: Decimal): Promise<PricedDoc> {
  // MC-03: prices given in the document's foreign currency are worked out in that currency, then each line is converted
  if (fxRate) return priceLinesInCurrency(tx, p, cust, lines, fxRate, docDiscount, dp, roundOff)
  const seen = new Set<string>()
  const pre = []
  const ctl = await ownControls(tx, p.companyId)
  // the items of all lines at once, and each VAT code once (performance test, 24 Dec: three questions to the database for every line)
  const items = new Map((await tx.query<{ sku: string; name: string; kind: string; active: boolean; sale_price: string; min_price: string; tax_code: string; decimals: number; description: string; has_variants: boolean }>(
    `SELECT i.sku, i.name, i.kind, i.active, i.has_variants, i.sale_price, i.min_price, i.tax_code, u.decimals, i.description FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom WHERE i.company_id=$1 AND i.sku = ANY($2)`,
    [p.companyId, lines.map(l => l.sku)])).rows.map(i => [i.sku, i]))
  const taxes = new Map<string, Awaited<ReturnType<typeof taxCode>>>()
  for (const l of lines) {
    if (seen.has(l.sku)) throw badRequest(`${l.sku} is listed twice. Put the total on one line.`)
    seen.add(l.sku)
    const it = items.get(l.sku)
    if (!it) throw notFound(`Item ${l.sku}`)
    if (it.has_variants) throw badRequest(`${l.sku} is a variant template. Choose one of its variants, such as ${l.sku}-…`)
    if (!it.active) throw badRequest(`${l.sku} is inactive.`)
    if (it.kind === 'stock') checkQty(l.qty, it.decimals, l.sku)
    const unitPrice = l.unitPrice ?? D(it.sale_price)
    if (l.discountPct && l.discount.gt(0)) throw badRequest(`${l.sku}: give the discount as a percentage or as an amount, not both.`)
    // the server is the authority for the amount: a percentage is turned into fils here, never in the browser
    const rd = (v: Decimal) => v.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP)
    const docShare = l.docShare ?? D(0)
    const discount = (l.discountPct ? rd(rd(l.qty.mul(unitPrice)).mul(l.discountPct).div(100)) : l.discount).plus(docShare)
    const net = rd(l.qty.mul(unitPrice)).minus(discount)
    // Sales & Stock Controls: the most that may be given on one line; a line carried over from a quotation keeps what was agreed there
    if (!l.carried && ctl.maxLineDiscount < 100) {
      const gross = rd(l.qty.mul(unitPrice)), given = l.discountPct ?? (gross.gt(0) ? l.discount.div(gross).mul(100) : D(0))
      if (given.gt(ctl.maxLineDiscount + 0.01)) throw conflict(`${l.sku}: a line discount of ${D(given.toFixed(2)).toFixed()}% is above the highest allowed, ${ctl.maxLineDiscount}%.`)
    }
    if (net.isNeg()) throw badRequest(`${l.sku}: the discount is more than the line amount.`)
    let code = l.taxCode ?? it.tax_code
    if (cust.vat_treatment === 'zero' && code === 'SR') code = 'ZR'
    const unit = await saleUnitOf(tx, p.companyId, l.sku, l), tax = taxes.get(code) ?? await taxCode(tx, p.companyId, code)
    taxes.set(code, tax)
    const batchChoice = await checkedChoice(tx, p.companyId, l.sku, l.qty, l.batches)
    pre.push({ batchChoice, costCentre: l.costCentre ?? null, unit, sku: l.sku, name: it.name, description: l.description || it.description || it.name, stock: it.kind === 'stock', qty: l.qty, unitPrice, discount, docShare, minPrice: D(it.min_price), tax })
  }
  let calc
  try { calc = calcDocument(pre.map((l, i) => ({ key: String(i), qty: l.qty, unitPrice: l.unitPrice, lineDiscount: l.discount, vatRate: l.tax.rate })), docDiscount ?? 0, dp) }
  catch (e) { throw badRequest((e as Error).message) }
  // each line keeps its whole discount (its own and its share of the document's), so net = qty × price − discount
  const out = pre.map(({ minPrice, ...l }, i) => {
    const c = calc.lines[i]!
    if (!noMinPrice && ctl.bottomPrice === 'block' && minPrice.gt(0) && c.taxable.div(l.qty).lt(minPrice))
      throw conflict(`${l.sku} cannot be sold below AED ${minPrice.toFixed(2)} a unit after discount.`)
    return { ...l, discount: c.lineDiscount.plus(c.docDiscountShare), docShare: l.docShare.plus(c.docDiscountShare), net: c.taxable, vat: c.vat }
  })
  const ro = D(roundOff).toDecimalPlaces(dp, Decimal.ROUND_HALF_UP)
  return { lines: out, subtotal: calc.taxable, vat: calc.vat, roundOff: ro, total: withRoundOff(calc.total, ro), controls: ctl }
}

/**
 * MC-03: a sale priced in its own (foreign) currency. The document is calculated in that currency (discounts, VAT per line),
 * which gives its exact own-currency total; each line's taxable amount and VAT are then converted at the document's
 * rate and rounded to fils, and the unit price is kept in the base currency to four decimals. The base lines carry the
 * same checks as any sale (minimum price in base currency after discount).
 */
async function priceLinesInCurrency(tx: Tx, p: Principal, cust: { vat_treatment: string }, lines: LineInT[], rate: Decimal, docDiscount?: Decimal, dp = 2, roundOff?: Decimal): Promise<PricedDoc> {
  // the item's own price (base currency) when a line gives none, in the document's currency
  const fxLines: LineInT[] = []
  const own = new Map((await tx.query<{ sku: string; sale_price: string; min_price: string }>('SELECT sku, sale_price, min_price FROM item WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, lines.map(l => l.sku)])).rows.map(i => [i.sku, i]))
  for (const l of lines) {
    if (l.unitPrice) { fxLines.push(l); continue }
    const sp = own.get(l.sku)
    fxLines.push({ ...l, unitPrice: sp ? r4(D(sp.sale_price).div(rate)) : undefined } as LineInT)
  }
  // checked and calculated in the document's currency, with no minimum price there (it is checked in base below)
  const fx = await priceLines(tx, p, cust, fxLines, docDiscount, undefined, true, dp, roundOff)
  const out: Priced[] = [], floorOn = (await ownControls(tx, p.companyId)).bottomPrice === 'block'
  for (const l of fx.lines) {
    const unitPrice = r4(l.unitPrice.mul(rate)), net = r2(l.net.mul(rate)), vat = r2(l.vat.mul(rate))
    const min = own.get(l.sku)?.min_price
    if (floorOn && min && D(min).gt(0) && net.div(l.qty).lt(min)) throw conflict(`${l.sku} cannot be sold below ${D(min).toFixed(2)} a unit in the base currency after discount.`)
    const gross = r2(l.qty.mul(unitPrice))
    const discount = gross.gt(net) ? gross.minus(net) : D(0)
    out.push({ ...l, unitPrice, discount, docShare: Decimal.min(r2(l.docShare.mul(rate)), discount), net, vat })
  }
  const subtotal = out.reduce((t, l) => t.plus(l.net), D(0)), vat = out.reduce((t, l) => t.plus(l.vat), D(0))
  const ro = r2(fx.roundOff.mul(rate))
  return { lines: out, subtotal, vat, roundOff: ro, total: withRoundOff(subtotal.plus(vat), ro), fxTotal: fx.total, fxRoundOff: fx.roundOff }
}

/** What Process Setup's allowed skips can look at on a sale that is being raised: its total, discount, categories and whether it is services only. */
async function saleFacts(tx: Tx, companyId: string, priced: Awaited<ReturnType<typeof priceLines>>) {
  const cats = (await tx.query<{ category: string }>(`SELECT DISTINCT category FROM item WHERE company_id=$1 AND sku = ANY($2) AND category <> ''`, [companyId, priced.lines.map(l => l.sku)])).rows.map(r => r.category)
  const disc = Math.max(0, ...priced.lines.map(l => { const gross = l.qty.mul(l.unitPrice); return gross.gt(0) ? l.discount.div(gross).mul(100).toNumber() : 0 }))
  return { amount: priced.total.toNumber(), maxDiscountPct: disc, categories: cats, serviceOnly: priced.lines.every(l => !l.stock) }
}

async function writeLines(tx: Tx, companyId: string, kind: 'q' | 'so', id: string, priced: Awaited<ReturnType<typeof priceLines>>) {
  // all lines in one statement, numbered in the order given
  const col = (f: (l: Priced) => unknown) => priced.lines.map(f)
  await tx.query(`INSERT INTO sales_line (company_id, doc_kind, doc_id, line_no, sku, description, qty, unit_price, discount, tax_code, vat_rate, net, vat, uom, uom_factor, uom_mix, doc_discount, batch_choice, cost_centre)
                  SELECT $1, $2, $3, x.n, x.sku, x.description, x.qty, x.unit_price, x.discount, x.tax_code, x.vat_rate, x.net, x.vat, x.uom, x.uom_factor, x.uom_mix, x.doc_discount, x.batch_choice::jsonb, x.cost_centre
                    FROM unnest($4::text[], $5::text[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[], $10::numeric[], $11::numeric[], $12::numeric[], $13::text[], $14::numeric[], $15::boolean[], $16::numeric[], $17::text[], $18::text[])
                         WITH ORDINALITY AS x(sku, description, qty, unit_price, discount, tax_code, vat_rate, net, vat, uom, uom_factor, uom_mix, doc_discount, batch_choice, cost_centre, n) ORDER BY x.n`,
    [companyId, kind, id, col(l => l.sku), col(l => l.description), col(l => l.qty.toFixed(4)), col(l => l.unitPrice.toFixed(4)), col(l => l.discount.toFixed(2)), col(l => l.tax.code), col(l => l.tax.rate.toFixed(5)),
      col(l => l.net.toFixed(2)), col(l => l.vat.toFixed(2)), col(l => l.unit.uom), col(l => l.unit.factor.toFixed(6)), col(l => l.unit.mix), col(l => l.docShare.toFixed(2)),
      col(l => kind === 'so' && l.batchChoice ? JSON.stringify(l.batchChoice) : null), col(l => kind === 'so' ? l.costCentre ?? null : null)])
  await tx.query(`UPDATE ${kind === 'q' ? 'quotation' : 'sales_order'} SET subtotal=$3, vat=$4, total=$5, round_off=$6, fx_round_off=$7 WHERE company_id=$1 AND id=$2`,
    [companyId, id, priced.subtotal.toFixed(2), priced.vat.toFixed(2), priced.total.toFixed(2), priced.roundOff.toFixed(2), priced.fxRoundOff?.toFixed(4) ?? null])
}

/* Sales flow (9 Dec): order → delivery note → invoice. What an order line has sent on its own delivery notes (not from an
   invoice), and how much of that is already on an invoice. Older invoices that came before their goods keep their own
   delivery notes; what they invoiced is not sent again from the order. */
/** A delivery line (or what it billed) belongs to an order line: its own order (D14, several orders on one delivery note),
 *  else its delivery note's order, as before. Written so the order indexes still serve it. */
const ofLine = (from: string, x: string, l: string, more: string) => {
  const sum = (order: string) => `(SELECT COALESCE(sum(${x}.qty),0) FROM ${from} ${x} JOIN delivery_note d ON d.company_id=${x}.company_id AND d.id=${x}.delivery_id
   WHERE ${x}.company_id=${l}.company_id AND ${order} AND ${x}.so_line_no=${l}.line_no${more})`
  // two sums, not one with OR: each then finds its lines by an index instead of reading every delivery line of the company
  // for every order line (performance report 24 Dec: the order list took 11 s and more)
  return `(${sum(`${x}.so_id=${l}.doc_id`)} + ${sum(`${x}.so_id IS NULL AND d.so_id=${l}.doc_id`)})`
}
const DN_QTY = (l: string) => ofLine('delivery_note_line', 'dl', l, ' AND d.invoice_id IS NULL')
const DN_INVOICED = (l: string) => ofLine('delivery_invoice', 'di', l, '')
/** The invoice a delivery note belongs to: its own, or (sent from the order) the first invoice that billed it; null while not yet invoiced. */
const DN_INVOICE_ID = `COALESCE(d.invoice_id, (SELECT di.invoice_id FROM delivery_invoice di JOIN sales_invoice x ON x.company_id=di.company_id AND x.id=di.invoice_id
   WHERE di.company_id=d.company_id AND di.delivery_id=d.id ORDER BY x.doc_no LIMIT 1))`
/** The delivery notes that may hold goods of these orders, found by index: by line, by note, or by the invoice they were sent from. */
const DN_OF_ORDERS = (which: string) => `SELECT delivery_id FROM delivery_note_line WHERE company_id=$1 AND so_id ${which} UNION SELECT id FROM delivery_note WHERE company_id=$1 AND so_id ${which}
   UNION SELECT n.id FROM sales_invoice x JOIN delivery_note n ON n.company_id=x.company_id AND n.invoice_id=x.id WHERE x.company_id=$1 AND x.so_id ${which}`
/** What is still to go out on an order line (a stock line): ordered, less sent from the order, less invoiced the old way (its goods go out from that invoice). */
export const SO_LINE_LEFT = (l: string) => `(${l}.qty - ${DN_QTY(l)} - (${l}.invoiced_qty - ${DN_INVOICED(l)}))`

interface SLine { uom: string | null; uomFactor: string; uomMix: boolean; lineNo: number; sku: string; name: string; kind: string; description: string; qty: string; unitPrice: string; discount: string; /** its share of the whole document's discount, inside `discount` */ docDiscount?: string; taxCode: string; vatRate: string; net: string; vat: string; reserved: string; invoiced: string; toInvoice: string
  /** Workflow Studio 2A: goods still in the store that may be invoiced now, where the company invoices before it delivers. */
  toInvoiceAhead?: string
  /** Workflow Studio 2A: goods invoiced ahead and still to go out, on a delivery note from their invoice. */
  onInvoice?: string
  /** Delivered so far (every way), still to deliver from the order, and sent from the order but not yet invoiced. */
  delivered: string; toDeliver: string; dnQty?: string; dnInvoiced?: string
  /** Back orders: still waiting for stock, and how it is being sourced (purchase order or transfer) and when it is expected. */
  backOrdered: string; boSourceType: 'po' | 'transfer' | null; boSourceId: string | null; boSourceNo: string | null; boExpected: string | null
  /** The batches the seller chose for it (null: nearest expiry first). */
  /** The cost centre chosen for the line, where it is not the document's. */
  costCentre?: string | null
  batchChoice?: KeptBatch[] | null; /** what of the choice has not gone out yet */ batchLeft?: KeptBatch[] | null }
/** A saved line's discount in its two parts: its own, and (when it has one) its share of the whole document's discount. */
const ownDiscount = (l: { discount: string; docDiscount?: string }): { discount: Decimal; docShare?: Decimal } => {
  const share = D(l.docDiscount ?? 0)
  return share.isZero() ? { discount: D(l.discount) } : { discount: D(l.discount).minus(share), docShare: share }
}
/** UAT 21 Dec: one sales order from several quotations that quote the same item. An order keeps one line per item, so
 *  the same item at the same price, tax code and unit goes on one line with the quantities (and line discounts) added.
 *  The same item quoted differently cannot share a line: the user is told which quotations differ and how. */
export function mergeQuoteLines(qs: { docNo: string; lines: Pick<SLine, 'sku' | 'description' | 'qty' | 'unitPrice' | 'discount' | 'docDiscount' | 'taxCode' | 'uom' | 'uomMix'>[] }[]): LineInT[] {
  const out = new Map<string, LineInT & { from: string; key: string; shown: string }>()
  for (const q of qs) for (const l of q.lines) {
    const unit = l.uomMix ? 'mixed units' : l.uom ?? ''
    const key = [D(l.unitPrice).toFixed(4), l.taxCode, unit].join('|')
    const shown = `${D(l.unitPrice).toFixed(2)}${l.taxCode ? ` ${l.taxCode}` : ''}${unit ? ` per ${unit}` : ''}`
    const had = out.get(l.sku)
    if (!had) { out.set(l.sku, { sku: l.sku, description: l.description, qty: D(l.qty), unitPrice: D(l.unitPrice), ...ownDiscount(l), taxCode: l.taxCode, ...(l.uomMix ? { mix: true } : l.uom ? { uom: l.uom } : {}), from: q.docNo, key, shown }); continue }
    if (had.key !== key) throw badRequest(`${l.sku} is quoted at ${had.shown} on ${had.from} and at ${shown} on ${q.docNo}. One order has one line per item: make the order from these quotations separately, or edit one so they match.`)
    had.qty = had.qty.plus(D(l.qty)); { const o = ownDiscount(l); had.discount = had.discount.plus(o.discount); if (o.docShare) had.docShare = D(had.docShare).plus(o.docShare) }
  }
  return [...out.values()].map(({ from: _f, key: _k, shown: _s, ...l }) => l)
}

async function readLines(tx: Tx, companyId: string, kind: 'q' | 'so', id: string) {
  return (await tx.query<SLine>(
    `SELECT l.line_no AS "lineNo", l.sku, i.name, i.kind, l.description, l.qty, l.unit_price AS "unitPrice", l.discount, l.doc_discount AS "docDiscount", l.tax_code AS "taxCode", l.vat_rate AS "vatRate",
            l.net, l.vat, l.reserved_qty AS reserved, l.invoiced_qty AS invoiced, l.qty - l.invoiced_qty AS "toInvoice",
            l.delivered_qty AS delivered, CASE WHEN l.doc_kind='so' THEN ${DN_QTY('l')} ELSE 0 END AS "dnQty", CASE WHEN l.doc_kind='so' THEN ${DN_INVOICED('l')} ELSE 0 END AS "dnInvoiced",
            l.back_ordered_qty AS "backOrdered", to_char(l.bo_expected, 'YYYY-MM-DD') AS "boExpected",
            CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_type END AS "boSourceType", CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_id END AS "boSourceId",
            CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_no END AS "boSourceNo", l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.batch_choice AS "batchChoice", l.cost_centre AS "costCentre"
       FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.doc_kind=$2 AND l.doc_id=$3 ORDER BY l.line_no`, [companyId, kind, id])).rows.map(l => kind === 'so' ? flowLine(l) : plainLine(l))
}

const plainLine = <T extends SLine>({ dnQty: _a, dnInvoiced: _b, ...l }: T) => ({ ...l, toDeliver: '0.0000' }) as T
/** An order's stock line is invoiced from what was delivered (delivery note first); a service line straight from the order. */
function flowLine<T extends SLine>(l: T): T {
  const dn = D(l.dnQty ?? 0), dnInv = D(l.dnInvoiced ?? 0)
  if (l.kind !== 'stock') return plainLine(l)
  const toDeliver = Decimal.max(D(l.qty).minus(dn).minus(D(l.invoiced).minus(dnInv)), 0)
  const toInvoice = Decimal.max(dn.minus(dnInv), 0)
  return { ...plainLine(l), toDeliver: toDeliver.toFixed(4), toInvoice: toInvoice.toFixed(4) }
}

/** Goods of these orders already invoiced and still owed to the customer, by order and order line. */
async function owedOnInvoices(tx: Tx, companyId: string, soIds: string[]): Promise<Map<string, Map<number, Decimal>>> {
  const out = new Map<string, Map<number, Decimal>>()
  if (soIds.length) for (const r of (await tx.query<{ so: string; line: number; owed: string }>(
    `SELECT COALESCE(l.so_id, v.so_id) AS so, l.so_line_no AS line, sum(GREATEST(l.qty - l.delivered_qty - (l.credited_qty -
              COALESCE((SELECT sum(cl.returned_qty) FROM credit_note_line cl JOIN credit_note cn ON cn.company_id=cl.company_id AND cn.id=cl.credit_id
                         WHERE cl.company_id=l.company_id AND cn.invoice_id=l.invoice_id AND cl.invoice_line_no=l.line_no), 0)), 0)) AS owed
       FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
      WHERE l.company_id=$1 AND l.stock AND l.so_line_no IS NOT NULL AND (l.so_id = ANY($2) OR v.so_id = ANY($2)) GROUP BY 1, 2`, [companyId, soIds])).rows)
    if (D(r.owed).gt(0)) { const m = out.get(r.so) ?? new Map<number, Decimal>(); m.set(r.line, D(r.owed)); out.set(r.so, m) }
  return out
}
/** An order that does not follow the usual order of documents says so, with what may be invoiced ahead of its delivery and
 *  what is invoiced and still to go out. */
const inOrder = (saleOrder: SaleOrder[] | undefined, lines: SLine[], owed?: Map<number, Decimal>): { saleOrder?: SaleOrder[]; lines: SLine[] } => !saleOrder ? { lines }
  : { saleOrder, lines: invoicesAhead(saleOrder) ? lines.map(l => l.kind === 'stock' ? { ...l, toInvoiceAhead: l.toDeliver, ...(owed?.has(l.lineNo) ? { onInvoice: owed.get(l.lineNo)!.toFixed(4) } : {}) } : l) : lines }
export const follows = (o: Pick<SODoc, 'saleOrder'>): SaleOrder[] => o.saleOrder ?? SALE_DEFAULT
/** All that may be invoiced on an order line now: what went out, and goods still in the store where the invoice comes first. */
export const canInvoiceQty = (l: SLine) => D(l.toInvoice).plus(l.toInvoiceAhead ?? 0)

/** Workflow Studio 2A: refuse a delivery that is not this order's next document, and say which one is. */
function mayDeliver(o: Pick<SODoc, 'saleOrder' | 'docNo'>, how: 'alone' | 'together') {
  const f = follows(o)
  if (f.includes(how === 'alone' ? 'delivery_first' : 'together')) return
  if (f.includes('pay_first')) throw proc.outOfTurn(`${o.docNo} is paid before its goods go out. Raise the invoice, receive the payment, then send the delivery note from the invoice.`)
  if (f.includes('invoice_first')) throw proc.outOfTurn(`${o.docNo} is invoiced before its goods go out. Raise the invoice first, then send the delivery note from the invoice.`)
  if (how === 'alone') throw proc.outOfTurn(`The goods of ${o.docNo} go out with their invoice. Use Deliver and invoice together.`)
  throw proc.outOfTurn(`The delivery note of ${o.docNo} comes before its invoice. Send the delivery note first, then invoice what went out.`)
}

/** readLines for many documents at once (one query, the same rows and order per document). */
async function readLinesMany(tx: Tx, companyId: string, kind: 'q' | 'so', ids: string[]): Promise<Map<string, SLine[]>> {
  const out = new Map<string, SLine[]>(ids.map(id => [id, []]))
  if (!ids.length) return out
  const r = await tx.query<SLine & { docId: string }>(
    `SELECT l.doc_id AS "docId", l.line_no AS "lineNo", l.sku, i.name, i.kind, l.description, l.qty, l.unit_price AS "unitPrice", l.discount, l.doc_discount AS "docDiscount", l.tax_code AS "taxCode", l.vat_rate AS "vatRate",
            l.net, l.vat, l.reserved_qty AS reserved, l.invoiced_qty AS invoiced, l.qty - l.invoiced_qty AS "toInvoice",
            l.delivered_qty AS delivered, CASE WHEN l.doc_kind='so' THEN ${DN_QTY('l')} ELSE 0 END AS "dnQty", CASE WHEN l.doc_kind='so' THEN ${DN_INVOICED('l')} ELSE 0 END AS "dnInvoiced",
            l.back_ordered_qty AS "backOrdered", to_char(l.bo_expected, 'YYYY-MM-DD') AS "boExpected",
            CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_type END AS "boSourceType", CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_id END AS "boSourceId",
            CASE WHEN ${LIVE_SOURCE} THEN l.bo_source_no END AS "boSourceNo", l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.batch_choice AS "batchChoice", l.cost_centre AS "costCentre"
       FROM sales_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.doc_kind=$2 AND l.doc_id = ANY($3) ORDER BY l.doc_id, l.line_no`, [companyId, kind, ids])
  for (const { docId, ...l } of r.rows) out.get(docId)!.push(kind === 'so' ? flowLine(l as SLine) : plainLine(l as SLine))
  return out
}

/** A document's round-off in its own currency: as typed there, else at its rate. */
const FX_RO = (t: string) => `CASE WHEN ${t}.currency IS NULL THEN NULL ELSE COALESCE(${t}.fx_round_off, round(${t}.round_off / ${t}.fx_rate, 2)) END`
/** What is left of an order's round-off (o), after the invoices that billed this order alone: the invoice that completes the order takes it. */
const RO_LEFT = `(o.round_off - COALESCE((SELECT sum(v.round_off) FROM sales_invoice v WHERE v.company_id=o.company_id AND v.so_id=o.id
   AND NOT EXISTS (SELECT 1 FROM sales_invoice_line il WHERE il.company_id=v.company_id AND il.invoice_id=v.id AND il.so_id <> o.id)), 0))`
interface SODoc { costCentre?: string | null; salesmanId?: string | null; roundOff: string; fxRoundOff?: string | null; roundOffLeft: string; creditHeld?: boolean; id: string; docNo: string; date: string; customerId: string; customerName: string; wh: string; whName: string; branchId: string; status: string; subtotal: string; vat: string; total: string; customerRef: string; notes: string; quotationId: string | null; version: number; currency: string | null; fxRate: string | null; fxTotal?: string | null; /** Workflow Studio 2A: the orders of documents it follows, when they are not the usual ones */ saleOrder?: SaleOrder[]; lines: SLine[]; deliveries?: { id: string; docNo: string; date: string; invoiceId: string | null; lines: { sku: string; qty: string }[] }[] }
export async function readSO(tx: Tx, companyId: string, id: string): Promise<SODoc | null> {
  const r = await tx.query(
    `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, o.customer_id AS "customerId", c.name AS "customerName", o.wh, w.name AS "whName", o.branch_id AS "branchId",
            o.status, o.subtotal, o.vat, o.total, o.customer_ref AS "customerRef", o.notes, o.quotation_id AS "quotationId", o.version, o.currency, o.fx_rate AS "fxRate", o.fx_total AS "fxTotal", o.round_off AS "roundOff", ${FX_RO('o')} AS "fxRoundOff", ${RO_LEFT} AS "roundOffLeft",
            o.salesman_id AS "salesmanId", o.salesman_set AS "salesmanSet", o.cost_centre AS "costCentre", o.credit_held AS "creditHeld"
       FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
      WHERE o.company_id=$1 AND o.id=$2`, [companyId, id])
  if (!r.rows[0]) return null
  // every delivery note sent against the order's invoices, with what went out, so the order shows each one (UAT retest R01)
  const dn = await tx.query<{ id: string; docNo: string; date: string; invoiceId: string | null; sku: string; qty: string }>(
    `SELECT d.id, d.doc_no AS "docNo", d.doc_date AS date, ${DN_INVOICE_ID} AS "invoiceId", l.sku, l.qty
       FROM delivery_note d LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id
       JOIN delivery_note_line l ON l.company_id=d.company_id AND l.delivery_id=d.id
      WHERE d.company_id=$1 AND d.id IN (${DN_OF_ORDERS('= $2')}) AND COALESCE(l.so_id, d.so_id, v.so_id)=$2 ORDER BY d.doc_date, d.doc_no, COALESCE(l.invoice_line_no, l.so_line_no)`, [companyId, id])
  const deliveries: { id: string; docNo: string; date: string; invoiceId: string | null; lines: { sku: string; qty: string }[] }[] = []
  for (const x of dn.rows) {
    let d = deliveries.find(y => y.id === x.id)
    if (!d) deliveries.push(d = { id: x.id, docNo: x.docNo, date: x.date, invoiceId: x.invoiceId, lines: [] })
    d.lines.push({ sku: x.sku, qty: x.qty })
  }
  const chosen = (await proc.chosenOrders(tx, companyId, 'sales_order', [id])).get(id) as SaleOrder[] | undefined
  return { ...r.rows[0], ...inOrder(chosen, await withOrderLeft(tx, companyId, id, await readLines(tx, companyId, 'so', id)), chosen && invoicesAhead(chosen) ? (await owedOnInvoices(tx, companyId, [id])).get(id) : undefined), deliveries }
}

/** readSO for many orders at once: three queries in all instead of three per order (the order list with ?full=1).
 *  Each order comes out exactly as readSO gives it (server test perf-batch checks this). */
async function readSOMany(tx: Tx, companyId: string, ids: string[]): Promise<Map<string, SODoc>> {
  const out = new Map<string, SODoc>()
  if (!ids.length) return out
  const r = await tx.query(
    `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, o.customer_id AS "customerId", c.name AS "customerName", o.wh, w.name AS "whName", o.branch_id AS "branchId",
            o.status, o.subtotal, o.vat, o.total, o.customer_ref AS "customerRef", o.notes, o.quotation_id AS "quotationId", o.version, o.currency, o.fx_rate AS "fxRate", o.fx_total AS "fxTotal", o.round_off AS "roundOff", ${FX_RO('o')} AS "fxRoundOff", ${RO_LEFT} AS "roundOffLeft",
            o.salesman_id AS "salesmanId", o.salesman_set AS "salesmanSet", o.cost_centre AS "costCentre", o.credit_held AS "creditHeld"
       FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
      WHERE o.company_id=$1 AND o.id = ANY($2)`, [companyId, ids])
  const dn = await tx.query<{ soId: string; id: string; docNo: string; date: string; invoiceId: string | null; sku: string; qty: string }>(
    `SELECT COALESCE(l.so_id, d.so_id, v.so_id) AS "soId", d.id, d.doc_no AS "docNo", d.doc_date AS date, ${DN_INVOICE_ID} AS "invoiceId", l.sku, l.qty
       FROM delivery_note d LEFT JOIN sales_invoice v ON v.company_id=d.company_id AND v.id=d.invoice_id
       JOIN delivery_note_line l ON l.company_id=d.company_id AND l.delivery_id=d.id
      WHERE d.company_id=$1 AND d.id IN (${DN_OF_ORDERS('= ANY($2)')}) AND COALESCE(l.so_id, d.so_id, v.so_id) = ANY($2) ORDER BY COALESCE(l.so_id, d.so_id, v.so_id), d.doc_date, d.doc_no, COALESCE(l.invoice_line_no, l.so_line_no)`, [companyId, ids])
  const lines = await readLinesMany(tx, companyId, 'so', ids)
  for (const [id, ls] of lines) await withOrderLeft(tx, companyId, id, ls)
  const dels = new Map<string, NonNullable<SODoc['deliveries']>>()
  for (const { soId, ...x } of dn.rows) {
    const list = dels.get(soId) ?? []; dels.set(soId, list)
    let d = list.find(y => y.id === x.id)
    if (!d) list.push(d = { id: x.id, docNo: x.docNo, date: x.date, invoiceId: x.invoiceId, lines: [] })
    d.lines.push({ sku: x.sku, qty: x.qty })
  }
  const chosen = await proc.chosenOrders(tx, companyId, 'sales_order', ids)
  const owed = await owedOnInvoices(tx, companyId, ids.filter(x => invoicesAhead((chosen.get(x) ?? []) as SaleOrder[])))
  for (const row of r.rows) out.set(row.id, { ...row, ...inOrder(chosen.get(row.id) as SaleOrder[] | undefined, lines.get(row.id) ?? [], owed.get(row.id)), deliveries: dels.get(row.id) ?? [] })
  return out
}

export function soActions(p: Principal, o: SODoc) {
  const a: string[] = []
  if (!canBranch(p, o.branchId)) return a
  const sell = canSell(p)
  const invoiced = o.lines.some(l => D(l.invoiced).gt(0)), toInvoice = o.lines.some(l => D(l.toInvoice).gt(0)), f = follows(o)
  const delivered = o.lines.some(l => D(l.delivered).gt(0)), toDeliver = o.lines.some(l => D(l.toDeliver).gt(0))
  const live = o.status === 'confirmed' || o.status === 'partly_invoiced'
  if (o.status === 'draft' && can(p, 'sales', 'create')) a.push('edit', 'confirm', 'cancel')
  // the order of the sale: the delivery note first (the warehouse), then the invoice for what went out (sales or finance)
  if (live && toDeliver && can(p, 'sales', 'post') && f.includes('delivery_first')) a.push('deliver')
  // said only where the company chose its own order of documents: with the usual one, whoever may do both may do them together
  if (o.saleOrder && live && toDeliver && can(p, 'sales', 'post') && sell && f.includes('together')) a.push('deliver_invoice')
  if (live && sell && (toInvoice || o.lines.some(l => D(l.toInvoiceAhead ?? 0).gt(0)))) a.push('invoice')
  if (o.status === 'confirmed' && !invoiced && !delivered && can(p, 'sales', 'create')) a.push('cancel')
  // closing gives up what is not delivered; goods already out must be invoiced first
  if (o.status === 'partly_invoiced' && !toInvoice && can(p, 'sales', 'create')) a.push('close')
  return a
}

/** Release what is still reserved on an order's lines (cancel, close). */
async function releaseReservations(tx: Tx, companyId: string, o: SODoc) {
  // Workflow Studio 2A: an order closed after it was invoiced ahead still owes those goods, so they stay held for it
  const owed = o.lines.some(l => D(l.invoiced).gt(0)) ? (await owedOnInvoices(tx, companyId, [o.id])).get(o.id) ?? new Map<number, Decimal>() : new Map<number, Decimal>()
  if (owed.size) {
    for (const l of [...o.lines].sort(bySku)) {
      const keep = Decimal.min(l.reserved, owed.get(l.lineNo) ?? 0), free = D(l.reserved).minus(keep)
      if (free.gt(0)) {
        await tx.query('SELECT 1 FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, l.sku, o.wh])
        await tx.query('UPDATE stock_balance SET reserved = reserved - $4 WHERE company_id=$1 AND sku=$2 AND wh=$3', [companyId, l.sku, o.wh, free.toFixed(4)])
        await tx.query(`UPDATE sales_line SET reserved_qty = $5 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 AND sku=$4`, [companyId, o.id, l.lineNo, l.sku, keep.toFixed(4)])
      }
      const wait = Decimal.max(0, D(l.backOrdered ?? 0).minus((owed.get(l.lineNo) ?? D(0)).minus(keep)))
      await reduceBackOrder(tx, companyId, o.id, l.lineNo, wait)
    }
    for (const sku of [...new Set(o.lines.filter(l => D(l.reserved).gt(0)).map(l => l.sku))].sort()) await fillBackOrders(tx, companyId, sku, o.wh)
    return
  }
  for (const l of [...o.lines].sort(bySku)) {
    if (D(l.reserved).isZero()) continue
    await tx.query('SELECT 1 FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [companyId, l.sku, o.wh])
    await tx.query('UPDATE stock_balance SET reserved = reserved - $4 WHERE company_id=$1 AND sku=$2 AND wh=$3', [companyId, l.sku, o.wh, l.reserved])
    await tx.query(`UPDATE sales_line SET reserved_qty = 0 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [companyId, o.id, l.lineNo])
  }
  // nothing on the order waits for stock any more, and what it held goes to the next orders waiting for it
  await clearBackOrder(tx, companyId, o.id)
  for (const sku of [...new Set(o.lines.filter(l => D(l.reserved).gt(0)).map(l => l.sku))].sort()) await fillBackOrders(tx, companyId, sku, o.wh)
}

/** Open balance: unpaid invoices plus confirmed orders not yet invoiced. */
export async function exposure(tx: Tx, companyId: string, customerId: string, excludeSo?: string) {
  const inv = (await tx.query(`SELECT COALESCE(sum(total - paid - credited),0) AS v FROM sales_invoice WHERE company_id=$1 AND customer_id=$2`, [companyId, customerId])).rows[0].v
  const so = (await tx.query(
    `SELECT COALESCE(sum(round(l.net * (l.qty - l.invoiced_qty) / l.qty, 2) + round(l.vat * (l.qty - l.invoiced_qty) / l.qty, 2)),0) AS v
       FROM sales_line l JOIN sales_order o ON o.company_id=l.company_id AND o.id=l.doc_id
      WHERE l.company_id=$1 AND l.doc_kind='so' AND o.customer_id=$2 AND o.status IN ('confirmed','partly_invoiced') AND o.id <> COALESCE($3,'')`,
    [companyId, customerId, excludeSo ?? null])).rows[0].v
  return D(inv).plus(so)
}
/**
 * Before credit goes to a customer with a poor record (rated D), the salesman is told why and must give a
 * reason to go ahead; the override is logged and shown to management. Under the 'block' policy only a
 * finance manager or the owner can override. A customer rated C goes through with a warning.
 */
const RiskZ = z.string().trim().min(5, 'Give a reason of at least 5 characters.').max(300)
async function checkRisk(tx: Tx, p: Principal, cust: { id: string; name: string }, amount: Decimal, doc: string, reason: string | undefined, ip?: string) {
  const policy = (await tx.query<{ customer_risk_policy: string }>('SELECT customer_risk_policy FROM company WHERE id=$1', [p.companyId])).rows[0]!.customer_risk_policy
  if (policy === 'off') return null
  const r = (await customerRatings(tx, p.companyId, today(), cust.id))[0]
  if (!r || r.grade === 'NEW' || r.grade === 'A' || r.grade === 'B') return null
  const why = `${cust.name} is rated ${r.grade} (${r.label}, score ${r.score} of 100). ${r.reasons.slice(0, 2).join(' ')}`
  if (r.grade === 'C') return { grade: r.grade, score: r.score, message: `${why} ${r.advice}` }
  if (policy === 'block' && !can(p, 'finance', 'post'))
    throw new HttpError(409, `${why} Credit is stopped for customers rated D: take payment in full, or ask a finance manager to approve.`, 'customer_risk')
  if (!reason) throw new HttpError(409, `${why} ${r.advice} To sell on credit anyway, give a reason; management will see it.`, 'customer_risk')
  await audit(tx, p, 'risk_override', 'customer', cust.id, null, { grade: r.grade, score: r.score, reason, doc, amount: amount.toFixed(2) }, ip)
  return { grade: r.grade, score: r.score, message: `Sold on credit to a customer rated D. Reason given: ${reason}` }
}

export async function checkCredit(tx: Tx, companyId: string, cust: { id: string; name: string; credit_limit: string; on_stop?: boolean }, adding: Decimal, excludeSo?: string) {
  // a final notice put the account on stop: new credit waits for Finance (who can release an order, or lift the stop)
  if (cust.on_stop) throw new HttpError(409, `${cust.name} is on stop after a final notice. Finance can release this order, or lift the stop in Finance › Payment Reminders once they pay.`, 'on_stop')
  if (D(cust.credit_limit).isZero()) return
  // report step 10 (20 Dec): one credit check at a time per customer, so two orders confirmed at the same moment cannot
  // both pass on the same open balance (the second waits for the first and then counts it)
  await tx.query(`SELECT 1 FROM party WHERE company_id=$1 AND id=$2 FOR UPDATE`, [companyId, cust.id])
  const owed = await exposure(tx, companyId, cust.id, excludeSo)
  if (owed.plus(adding).gt(cust.credit_limit))
    throw new HttpError(409, `${cust.name} would be over their credit limit of AED ${D(cust.credit_limit).toFixed(2)}: AED ${owed.toFixed(2)} is already open and this adds AED ${adding.toFixed(2)}.`, 'credit_limit')
}

interface ILine { uom: string | null; uomFactor: string; uomMix: boolean; lineNo: number; soLineNo: number | null; soId: string | null; sku: string; name: string; description: string; stock: boolean; qty: string; unitPrice: string; discount: string; docDiscount: string; taxCode: string; net: string; vat: string; delivered: string; credited: string; returned: string; deliveredValue: string; toDeliver: string; toCredit: string
  /** The customer's delivery receipts: signed for so far, and delivered but not yet signed for. */
  received: string; toReceive: string
  /** The batches the seller chose for it, where its goods follow the invoice. */
  /** The cost centre chosen for the line, where it is not the document's. */
  costCentre?: string | null
  batchChoice?: KeptBatch[] | null; /** what of the choice has not gone out yet */ batchLeft?: KeptBatch[] | null }
interface IDoc { costCentre?: string | null; id: string; docNo: string; date: string; dueDate: string; customerId: string; customerName: string; customerTrn: string | null; soId: string | null; soNo: string | null; wh: string; whName: string; branchId: string; /** its goods go out only once it is paid */ payFirst: boolean; subtotal: string; roundOff: string; fxRoundOff?: string | null; vat: string; total: string; paid: string; credited: string; outstanding: string; customerRef: string; currency: string | null; fxRate: string | null; fxTotal?: string | null; lines: ILine[]
  deliveries: { id: string; docNo: string; date: string; fromOrder: boolean }[]; orders: { id: string; docNo: string }[]; receipts: { id: string; docNo: string; date: string; receivedBy: string; note: string; lines: { sku: string; qty: string }[] }[] }
export async function readInvoice(tx: Tx, companyId: string, id: string): Promise<IDoc | null> {
  const r = await tx.query(
    `SELECT v.id, v.doc_no AS "docNo", v.doc_date AS date, v.due_date AS "dueDate", v.customer_id AS "customerId", c.name AS "customerName", c.trn AS "customerTrn",
            json_build_object('address', c.address, 'address2', c.address2, 'area', c.area, 'city', c.city, 'state', c.state, 'country', c.country, 'poBox', c.po_box, 'postalCode', c.postal_code) AS "customerAddress",
            v.so_id AS "soId", o.doc_no AS "soNo", v.wh, w.name AS "whName", v.branch_id AS "branchId", v.subtotal, v.vat, v.round_off AS "roundOff", ${FX_RO('v')} AS "fxRoundOff", v.total, v.paid, v.credited,
            v.total - v.paid - v.credited AS outstanding, v.pay_first AS "payFirst", v.customer_ref AS "customerRef", v.sale_type AS "saleType", v.salesman_id AS "salesmanId", v.cost_centre AS "costCentre", v.currency, v.fx_rate AS "fxRate", v.fx_total AS "fxTotal", v.terms_id AS "termsId",
            (SELECT name FROM app_user u WHERE u.company_id=v.company_id AND u.id=v.salesman_id) AS "salesmanName",
            -- its delivery notes: sent from the invoice, or sent from the order before it and billed here (9 Dec)
            COALESCE((SELECT json_agg(json_build_object('id', d.id, 'docNo', d.doc_no, 'date', to_char(d.doc_date,'YYYY-MM-DD'), 'fromOrder', d.invoice_id IS NULL) ORDER BY d.doc_date, d.doc_no)
                        FROM delivery_note d WHERE d.company_id=v.company_id AND (d.invoice_id=v.id OR d.id IN (SELECT di.delivery_id FROM delivery_invoice di WHERE di.company_id=v.company_id AND di.invoice_id=v.id))), '[]') AS deliveries,
            -- D14: every order it bills (one, or several orders of the customer on one invoice), first the invoice's own
            COALESCE((SELECT json_agg(json_build_object('id', o2.id, 'docNo', o2.doc_no) ORDER BY o2.id <> v.so_id, o2.doc_no) FROM sales_order o2
                        WHERE o2.company_id=v.company_id AND (o2.id=v.so_id OR o2.id IN (SELECT il.so_id FROM sales_invoice_line il WHERE il.company_id=v.company_id AND il.invoice_id=v.id))), '[]') AS orders,
            -- the customer's delivery receipts, each with what was signed for
            COALESCE((SELECT json_agg(json_build_object('id', dr.id, 'docNo', dr.doc_no, 'date', to_char(dr.doc_date,'YYYY-MM-DD'), 'receivedBy', dr.received_by, 'note', dr.note,
                               'lines', (SELECT json_agg(json_build_object('sku', rl.sku, 'qty', rl.qty) ORDER BY rl.invoice_line_no) FROM delivery_receipt_line rl WHERE rl.company_id=dr.company_id AND rl.receipt_id=dr.id)) ORDER BY dr.doc_date, dr.doc_no)
                        FROM delivery_receipt dr WHERE dr.company_id=v.company_id AND dr.invoice_id=v.id), '[]') AS receipts
       FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id JOIN warehouse w ON w.company_id=v.company_id AND w.id=v.wh
       LEFT JOIN sales_order o ON o.company_id=v.company_id AND o.id=v.so_id
      WHERE v.company_id=$1 AND v.id=$2`, [companyId, id])
  if (!r.rows[0]) return null
  const l = await tx.query<ILine>(
    `SELECT l.line_no AS "lineNo", l.so_line_no AS "soLineNo", COALESCE(l.so_id, (SELECT so_id FROM sales_invoice x WHERE x.company_id=l.company_id AND x.id=l.invoice_id)) AS "soId", l.sku, i.name, l.description, l.stock, l.qty, l.unit_price AS "unitPrice", l.discount, l.doc_discount AS "docDiscount", l.tax_code AS "taxCode",
            l.net, l.vat, l.delivered_qty AS delivered, l.credited_qty AS credited, l.delivered_value AS "deliveredValue",
            COALESCE((SELECT sum(cl.returned_qty) FROM credit_note_line cl JOIN credit_note cn ON cn.company_id=cl.company_id AND cn.id=cl.credit_id
                       WHERE cl.company_id=l.company_id AND cn.invoice_id=l.invoice_id AND cl.invoice_line_no=l.line_no), 0) AS returned,
            COALESCE((SELECT sum(rl.qty) FROM delivery_receipt_line rl JOIN delivery_receipt dr ON dr.company_id=rl.company_id AND dr.id=rl.receipt_id
                       WHERE rl.company_id=l.company_id AND dr.invoice_id=l.invoice_id AND rl.invoice_line_no=l.line_no), 0) AS received,
            l.uom, l.uom_factor AS "uomFactor", l.uom_mix AS "uomMix", l.batch_choice AS "batchChoice", l.cost_centre AS "costCentre"
       FROM sales_invoice_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.invoice_id=$2 ORDER BY l.line_no`, [companyId, id])
  const lines = l.rows.map(x => {
    // Credited quantity that was never delivered no longer needs delivering.
    const creditedUndelivered = D(x.credited).minus(x.returned)
    const toDeliver = x.stock ? D(x.qty).minus(x.delivered).minus(creditedUndelivered) : D(0)
    // the customer signs for what reached them: delivered, less taken back, less already signed for
    const toReceive = x.stock ? Decimal.max(D(x.delivered).minus(x.returned).minus(x.received), 0) : D(0)
    return { ...x, toDeliver: Decimal.max(toDeliver, 0).toFixed(4), toCredit: D(x.qty).minus(x.credited).toFixed(4), toReceive: toReceive.toFixed(4) }
  })
  // client list 23 Dec (SI-05): the payments, deposits and credits set against it, each with its own document
  // (an invoice nothing was set against yet, as one just posted, needs no look)
  const settled = !D(r.rows[0].paid).gt(0) && !D(r.rows[0].credited).gt(0) ? [] : (await tx.query<{ kind: string; id: string; docNo: string; date: string; amount: string; useId: string | null; auto: boolean | null; method: Method | null }>(
    `SELECT * FROM (
       SELECT 'receipt' AS kind, x.id, x.doc_no AS "docNo", to_char(x.doc_date,'YYYY-MM-DD') AS date, a.amount, NULL::text AS "useId", NULL::boolean AS auto, x.pay_method AS method
         FROM customer_receipt_allocation a JOIN customer_receipt x ON x.company_id=a.company_id AND x.id=a.receipt_id
        WHERE a.company_id=$1 AND a.invoice_id=$2 AND NOT EXISTS (SELECT 1 FROM settlement_reversal r WHERE r.company_id=x.company_id AND r.source_id=x.id)
       UNION ALL
       SELECT 'deposit', x.id, x.doc_no, to_char(u.doc_date,'YYYY-MM-DD'), u.amount, u.id, u.auto, NULL
         FROM party_advance_use u JOIN party_advance x ON x.company_id=u.company_id AND x.id=u.advance_id
        WHERE u.company_id=$1 AND u.doc_id=$2 AND u.kind='apply' AND NOT EXISTS (SELECT 1 FROM party_advance_use r WHERE r.company_id=u.company_id AND r.reverses=u.id)
       UNION ALL
       SELECT 'credit', x.id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD'), x.applied, NULL, NULL, NULL FROM credit_note x WHERE x.company_id=$1 AND x.invoice_id=$2 AND x.applied > 0
       UNION ALL
       SELECT 'contra', x.id, x.doc_no, to_char(x.doc_date,'YYYY-MM-DD'), a.amount, NULL, NULL, NULL FROM contra_invoice a JOIN contra x ON x.company_id=a.company_id AND x.id=a.contra_id WHERE a.company_id=$1 AND a.invoice_id=$2
     ) s ORDER BY date, "docNo"`, [companyId, id])).rows
  return { ...r.rows[0], lines: await withInvoiceLeft(tx, companyId, id, lines), settled }
}

function invoiceActions(p: Principal, v: IDoc) {
  const a: string[] = ['print']
  if (v.lines.some(l => D(l.toDeliver).gt(0)) && can(p, 'sales', 'post') && canBranch(p, v.branchId) && !(v.payFirst && D(v.outstanding).gt(0))) a.push('deliver')
  // after the invoice: the customer's signed delivery receipt for goods delivered and not yet signed for
  // (invoices from a sales order; a counter sale is handed over at the counter)
  if (v.soId && v.lines.some(l => D(l.toReceive).gt(0)) && (can(p, 'sales', 'post') || can(p, 'sales', 'create')) && canBranch(p, v.branchId)) a.push('delivery_receipt')
  if (D(v.outstanding).gt(0) && can(p, 'finance', 'post')) a.push('receive_payment')
  if (v.lines.some(l => D(l.toCredit).gt(0)) && can(p, 'finance', 'create')) a.push('credit_note')
  return a
}

/** The invoice's next steps, less the ones this company's Process Setup has switched off (delivery receipts, credit notes). */
async function invActs(tx: Tx, p: Principal, v: IDoc) {
  const a = invoiceActions(p, v)
  const def = await proc.currentDef(tx, p, 'sales', v.branchId)
  if (!def) return a
  return a.filter(x => !(x === 'delivery_receipt' && def.steps.delivery_receipt === 'disabled') && !(x === 'credit_note' && def.steps.sales_return === 'disabled'))
}

/**
 * The credit limit as the company's Process Setup wants it: block (the default: stop over the limit), off (no limit
 * check; an account on stop is still stopped), or approval (a sales order over the limit is sent for approval; a
 * document with no draft to hold cannot wait for one, so it is still stopped and says so).
 */
export async function creditCheck(tx: Tx, p: Principal, branchId: string, cust: Parameters<typeof checkCredit>[2], adding: Decimal, excludeSo?: string, own?: OwnControls): Promise<string | null> {
  const mode = await proc.ruleOf(tx, p, 'sales', 'creditLimit', { branchId })
  const days = await askOrder(() => checkCreditDays(tx, p.companyId, cust, own))
  if (mode === 'off') { await checkCredit(tx, p.companyId, { ...cust, credit_limit: '0' }, adding, excludeSo); return days }
  try { await checkCredit(tx, p.companyId, cust, adding, excludeSo) } catch (e) {
    if (mode === 'warn' && e instanceof HttpError && e.code === 'credit_limit') return [days, e.message].filter(Boolean).join(' ')
    if (mode === 'approval' && e instanceof HttpError && (e.code === 'credit_limit' || e.code === 'on_stop')) throw new HttpError(409, `${e.message} Raise a sales order instead: it can be sent for approval.`, e.code)
    throw e
  }
  return days
}
/** A document with no draft to hold cannot wait for Finance: it is stopped, and says how to have it released. */
async function askOrder<T>(f: () => Promise<T>): Promise<T> {
  try { return await f() } catch (e) {
    if (e instanceof HttpError && e.code === 'credit_limit') throw new HttpError(409, `${e.message} Raise a sales order instead: Finance or the Owner can release it.`, e.code)
    throw e
  }
}

/** Post a tax invoice. Dr Accounts Receivable, Cr Sales and VAT output. Stock stays reserved until delivery. */
export async function postInvoice(tx: Tx, p: Principal, f: { date: string; cust: { id: string; name: string; credit_days: number }; wh: string; branchId: string; soId?: string; customerRef: string; saleType?: 'cash' | 'credit'; salesmanId?: string | null; /** the project billed: its cost centre */ costCentre?: string | null; /** the cost centre chosen on the document; a line's own wins */ docCostCentre?: string | null; fx?: [string | null, string | null]; fxTotal?: Decimal | null;
  /** a counter sale is paid at the counter, so its goods never wait for a payment */ counter?: boolean
  /** the round-off, part of the total: base currency, and as typed in the document's own currency when it has one */ roundOff?: Decimal; fxRoundOff?: Decimal | null
  lines: { soLineNo?: number; soId?: string; sku: string; description: string; stock: boolean; qty: Decimal; unitPrice: Decimal; discount: Decimal; docShare?: Decimal; taxCode: string; vatRate: Decimal; net: Decimal; vat: Decimal; unit?: SaleUnit; batchChoice?: KeptBatch[] | null; costCentre?: string | null }[] }) {
  const subtotal = f.lines.reduce((s, l) => s.plus(l.net), D(0)), vat = f.lines.reduce((s, l) => s.plus(l.vat), D(0)), roundOff = f.roundOff ?? D(0), total = withRoundOff(subtotal.plus(vat), roundOff)
  const id = randomUUID()
  const docNo = await proc.docNo(tx, p, 'sales', 'INV', f.date, f.branchId)
  // A cash sale is due the day it is made; a credit sale after the customer's credit days.
  const saleType = f.saleType ?? 'credit'
  // a credit sale to a customer with payment terms follows them: due on the last instalment
  const terms = saleType === 'cash' ? null : await partyTerms(tx, p.companyId, f.cust.id, f.date)
  const due = saleType === 'cash' ? f.date : terms ? terms.due : addDays(f.date, f.cust.credit_days)
  const soldBy = f.salesmanId === null ? null : (f.salesmanId ?? p.userId)
  await tx.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, so_id, wh, branch_id, customer_ref, subtotal, vat, total, posted_by, sale_type, salesman_id, terms_id, round_off, cost_centre)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [p.companyId, id, docNo, f.date, due, f.cust.id, f.soId ?? null, f.wh, f.branchId, f.customerRef, subtotal.toFixed(2), vat.toFixed(2), total.toFixed(2), p.userId, saleType, soldBy, terms?.termsId ?? null, roundOff.toFixed(2), f.docCostCentre ?? null])
  gatePosting(tx, p, 'invoice', id)
  // Workflow Studio 2A: where payment comes before the goods, the invoice says so and keeps it, whatever the setup becomes later
  if (!f.counter && f.lines.some(l => l.stock)) {
    const orders = [...new Set([...(f.soId ? [f.soId] : []), ...f.lines.flatMap(l => l.soId ? [l.soId] : [])])]
    const chosen = orders.length ? await Promise.all(orders.map(so => proc.saleOrder(tx, p, { so }))) : [await proc.saleOrder(tx, p, { branchId: f.branchId })]
    if (chosen.some(x => x.includes('pay_first'))) await tx.query('UPDATE sales_invoice SET pay_first=true WHERE company_id=$1 AND id=$2', [p.companyId, id])
  }
  if (f.fx) await tagFx(tx, 'sales_invoice', p.companyId, id, f.fx, f.fxTotal, f.fxRoundOff)
  let n = 0
  for (const l of f.lines)
    await tx.query(`INSERT INTO sales_invoice_line (company_id, invoice_id, line_no, so_line_no, sku, description, stock, qty, unit_price, discount, tax_code, vat_rate, net, vat, so_id, uom, uom_factor, uom_mix, doc_discount, batch_choice, cost_centre)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
      [p.companyId, id, ++n, l.soLineNo ?? null, l.sku, l.description, l.stock, l.qty.toFixed(4), l.unitPrice.toFixed(4), l.discount.toFixed(2), l.taxCode, l.vatRate.toFixed(5), l.net.toFixed(2), l.vat.toFixed(2), l.soId ?? null,
       (l.unit ?? STOCK_UNIT).uom, (l.unit ?? STOCK_UNIT).factor.toFixed(6), (l.unit ?? STOCK_UNIT).mix, (l.docShare ?? D(0)).toFixed(2), l.batchChoice?.length ? JSON.stringify(l.batchChoice) : null, l.costCentre ?? null])
  // sales are split by the cost centre of each item (else the customer's, else the branch's)
  const led = await itemPosting(tx, p.companyId, f.lines.map(l => l.sku)), iccs = led.costCentres
  // client, 26 Dec: a discount on the whole invoice and its round-off are entries of their own, not hidden in Sales
  const adjLed = await adjustLedgers(tx, p.companyId)
  // 29 Dec: the line's own cost centre, then the document's, come before all of them
  const ccOf = (l: { sku: string; costCentre?: string | null }) => l.costCentre ?? f.docCostCentre ?? iccs.get(l.sku) ?? null
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId: f.branchId, sourceType: 'sales_invoice', sourceId: id,
    narration: `Invoice ${docNo} to ${f.cust.name}`, costCentre: f.docCostCentre ?? f.costCentre ?? await partyCostCentre(tx, p.companyId, f.cust.id) ?? await salesmanCostCentre(tx, p.companyId, soldBy),
    lines: [{ purpose: 'ar', debit: total, partyId: f.cust.id }, ...f.lines.map((l): PostLine => ({ ...led.to('sales', l.sku), credit: l.net.plus(l.docShare ?? 0), ccDefault: ccOf(l) })), { purpose: 'vat_out', credit: vat },
      ...f.lines.map((l): PostLine => ({ ...adjLed.salesDiscount, debit: l.docShare ?? D(0), ccDefault: ccOf(l), narration: 'Discount on the whole invoice' })), roundOffLine(adjLed, roundOff)] })
  // A lead or qualified prospect becomes a customer with their first invoice.
  await tx.query(`UPDATE party SET stage='Customer' WHERE company_id=$1 AND id=$2 AND stage IN ('Lead','Qualified')`, [p.companyId, f.cust.id])
  return { id, docNo, total, journal: j?.docNo ?? null }
}

const QuoteIn = z.object({ customerId: z.string().min(1), branchId: z.string().min(1), wh: z.string().min(1).optional(), date: docDate, validDays: z.number().int().min(1).max(365).default(30), notes: z.string().max(1000).default(''), lines: z.array(LineIn).min(1).max(500), docDiscount: DocDiscountIn, roundOff: RoundOffIn, fx: FxIn,
  // BRD 20 Dec (BR-104): true saves it as a draft; left out, it is submitted (ready to send), as a saved quotation was before
  draft: z.boolean().default(false),
  // CRM stage 1: the deal it is made from; the deal keeps it, and is won when it is accepted
  dealId: z.string().min(1).optional(),
  // CRM stage 1: the quotation it is a new version of; that one is closed, and the deal and enquiry go on with this one
  revises: z.string().min(1).optional() })
/** Fields Process Setup may ask for on the purchase orders of a save that also buys (they come beside the order's own). */
const BuyFields = { expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), supplierRef: z.string().max(60).optional() }
type Buying = { buyShort?: z.infer<typeof BuyShortIn>; expectedDate?: string; supplierRef?: string }
/** The purchase orders saved with a sales order: both, or neither. */
async function buyWith(tx: Tx, p: Principal, soId: string, b: Buying, ip?: string) {
  if (!b.buyShort) return {}
  const more = { ...b.buyShort, ...(b.expectedDate && !b.buyShort.expectedDate ? { expectedDate: b.expectedDate } : {}), ...(b.supplierRef ? { supplierRef: b.supplierRef } : {}) }
  return { bought: await buyShort(tx, p, soId, more, ip) }
}
const SOIn = z.object({ customerId: z.string().min(1), wh: z.string().min(1), date: docDate, customerRef: z.string().max(60).default(''), notes: z.string().max(1000).default(''), lines: z.array(LineIn).min(1).max(500), docDiscount: DocDiscountIn, roundOff: RoundOffIn, fx: FxIn,
  // round 8: the salesman on the order (null: Not tagged); left out, the order keeps no choice and its invoice goes as before
  salesmanId: z.string().min(1).nullable().optional(),
  // 29 Dec: the cost centre of the whole order (a line's own wins)
  costCentre: CostCentreIn,
  // 21 Dec: the screen saves a draft (its Save); where Process Setup switches the draft off for orders, the order is submitted too
  draft: z.boolean().optional(),
  // 26 Dec: what the order is short of, bought in the same save: a draft purchase order for each supplier, linked to the order
  // read when an order is checked, not as this file loads: buyshort.ts reaches this file through the purchase routes and the
  // app, so when a test or module loads buyshort.ts first, it is not ready yet here (29 Dec)
  buyShort: z.lazy(() => BuyShortIn).optional(), ...BuyFields })

/**
 * Round 8: who an invoice raised from a sales order is credited to. A salesman (or none) chosen on the invoice wins; then
 * the salesman (or none) saved on the order; an order saved before the order kept one goes, as before, to whoever raised
 * it, else to the user posting the invoice.
 */
export function orderInvoiceSalesman(given: string | null | undefined, order: { salesmanSet?: boolean | null; salesmanId?: string | null; createdBy?: string | null } | undefined, userId: string): string | null {
  if (given !== undefined) return given
  if (order?.salesmanSet) return order.salesmanId ?? null
  return order?.createdBy ?? userId
}
async function soSalesman(tx: Tx, companyId: string, soId: string, given: string | null | undefined, userId: string) {
  const o = (await tx.query<{ createdBy: string | null; salesmanId: string | null; salesmanSet: boolean }>(
    'SELECT created_by AS "createdBy", salesman_id AS "salesmanId", salesman_set AS "salesmanSet" FROM sales_order WHERE company_id=$1 AND id=$2', [companyId, soId])).rows[0]
  const sm = orderInvoiceSalesman(given, o, userId)
  // one chosen on the invoice itself is checked as before; the order's own was checked when the order was saved, and stays
  // even when they have left since: the sale was theirs
  return given && given !== o?.salesmanId ? await salesman(tx, companyId, given) : (given || sm) ?? null
}

/** Client 31 Dec: the money of a cash sale taken with its invoice, and how it was paid. */
const PaymentZ = z.object({ bankAccount: z.string().min(1), amount: decIn('Amount received', 2, true), reference: z.string().max(60).default(''), method: z.enum(METHODS).optional() })
type PaymentIn = { bankAccount: string; amount: Decimal; reference: string; method?: Method }
const SaleIn = {
  // salesmanId null (round 2): the form said Not tagged, so the invoice stores no salesman; left out, it goes as before to the
  // order's maker or the user posting it
  saleType: z.enum(['cash', 'credit']).default('credit'), salesmanId: z.string().min(1).nullable().optional(),
  // Cash taken at the counter with the sale, into a cash or bank account.
  payment: PaymentZ.optional(),
  // Why the salesman goes ahead on credit with a customer rated D.
  riskReason: RiskZ.optional(),
  // client 26 Dec: advances named on the invoice (on account), or an order's own kept off it with 0
  advances: AdvancesZ,
}
async function salesman(tx: Tx, companyId: string, id: string) {
  const u = (await tx.query<{ id: string; active: boolean }>(`SELECT u.id, u.active AND COALESCE(s.active, true) AS active FROM app_user u
    LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id WHERE u.company_id=$1 AND u.id=$2`, [companyId, id])).rows[0]
  if (!u || !u.active) throw badRequest('Choose an active salesman.')
  return u.id
}
/** Money received with the invoice: a receipt allocated to it (Dr cash or bank, Cr Accounts Receivable). */
async function receiveWithInvoice(tx: Tx, p: Principal, f: { date: string; customer: { id: string; name: string }; invoiceId: string; invoiceNo: string; total: Decimal; branchId: string;
  payment: PaymentIn }) {
  const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, f.payment.bankAccount])).rows[0]
  if (!bank || !bank.active || !bank.bank) throw badRequest('Receive into a bank or cash account.')
  await checkBankCurrency(tx, p.companyId, f.payment.bankAccount, null)
  if (f.payment.amount.gt(f.total)) throw badRequest(`The amount received (${f.payment.amount.toFixed(2)}) is more than the invoice (${f.total.toFixed(2)}). Record any extra as a separate receipt.`)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'RCT', f.date)
  await tx.query(`INSERT INTO customer_receipt (company_id, id, doc_no, doc_date, customer_id, bank_account, amount, advance, reference, branch_id, posted_by, pay_method)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11)`,
    [p.companyId, id, docNo, f.date, f.customer.id, f.payment.bankAccount, f.payment.amount.toFixed(2), f.payment.reference, f.branchId, p.userId, f.payment.method ?? null])
  gatePosting(tx, p, 'receipt', id)
  await tx.query('INSERT INTO customer_receipt_allocation (company_id, receipt_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, f.invoiceId, f.payment.amount.toFixed(2)])
  await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, f.invoiceId, f.payment.amount.toFixed(2)])
  await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: f.date, branchId: f.branchId, sourceType: 'customer_receipt', sourceId: id,
    narration: `Receipt ${docNo} from ${f.customer.name} with invoice ${f.invoiceNo}`,
    lines: [{ account: f.payment.bankAccount, debit: f.payment.amount }, { purpose: 'ar', credit: f.payment.amount, partyId: f.customer.id }] })
  return { id, docNo }
}

/** Deliver an invoice's stock lines (all that is left, or the lines given): the delivery note, stock out (the order's reservation first), Dr COGS / Cr Inventory. */
export async function deliverInvoice(tx: Tx, p: Principal, id: string, b: { date: string; vehicle: string; lines?: { lineNo: number; qty: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean }[] }, ip?: string) {
  const v0 = await readInvoice(tx, p.companyId, id)
  if (!v0 || !canBranch(p, v0.branchId)) throw notFound('Invoice')
  requireBranch(p, v0.branchId)
  await tx.query('SELECT 1 FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
  const v = (await readInvoice(tx, p.companyId, id))!
  const want: { lineNo: number; qty: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean }[] = b.lines ?? v.lines.filter(l => D(l.toDeliver).gt(0)).map(l => ({ lineNo: l.lineNo, qty: D(l.toDeliver) }))
  if (!want.length) throw conflict('Everything on this invoice has been delivered.')
  if (v.payFirst && D(v.outstanding).gt(0)) throw proc.outOfTurn(`${v.docNo} is paid before its goods go out: AED ${D(v.outstanding).toFixed(2)} is still to pay. Receive the payment first.`)
  const seen = new Set<number>()
  const rows = want.map(w => {
    if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
    seen.add(w.lineNo)
    const l = v.lines.find(x => x.lineNo === w.lineNo)
    if (!l) throw badRequest(`Line ${w.lineNo} is not on this invoice.`)
    if (!l.stock) throw badRequest(`${l.sku} is not a stock item and needs no delivery.`)
    if (w.qty.gt(l.toDeliver)) throw conflict(`${l.sku}: only ${D(l.toDeliver).toFixed()} is left to deliver; you entered ${w.qty.toFixed()}.`)
    return { ...l, take: w.qty, batches: w.batches, restNearest: w.restNearest }
  }).sort(bySku)
  // Workflow Studio 2A: an order invoiced ahead of its goods keeps its own rule on part deliveries here too
  for (const so of new Set(v.lines.flatMap(l => l.soLineNo && (l.soId ?? v.soId) ? [(l.soId ?? v.soId)!] : [])))
    if (invoicesAhead(await proc.saleOrder(tx, p, { so }))) proc.requireWhole(await proc.ruleOf(tx, p, 'sales', 'partialDelivery', { docType: 'sales_order', id: so }), 'delivery',
      v.lines.filter(l => l.soLineNo && (l.soId ?? v.soId) === so).map(l => ({ sku: l.sku, left: l.toDeliver, qty: rows.find(x => x.lineNo === l.lineNo)?.take.toFixed(4) ?? null })))
  const did = randomUUID()
  const docNo = await proc.docNo(tx, p, 'sales', 'DN', b.date, v.branchId)
  await tx.query(`INSERT INTO delivery_note (company_id, id, doc_no, doc_date, invoice_id, customer_id, wh, vehicle, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [p.companyId, did, docNo, b.date, id, v.customerId, v.wh, b.vehicle, p.userId])
  gatePosting(tx, p, 'delivery', did)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'DN', docId: did, docNo, partyId: v.customerId }
  const w = await warehouse(tx, p.companyId, v.wh)
  const mayMinus = await proc.deliversNoStock(tx, p, v.branchId)
  let total = D(0)
  const cogsBySku: { sku: string; value: Decimal; cc: string | null }[] = []
  for (const l of rows) {
    // Use the order's reservation first, then free stock.
    let fromRes = D(0)
    const lso = l.soId ?? v.soId
    // the batches named with this delivery, else those chosen on the invoice, else on its order
    if (l.batches?.length && l.restNearest) l.batches = await namedThenNearest(tx, p.companyId, { sku: l.sku, wh: v.wh, whName: w.name, take: l.take, date: b.date }, l.batches)
    else if (!l.batches?.length) l.batches = l.batchChoice?.length ? await plannedBatches(tx, p.companyId, { sku: l.sku, wh: v.wh, whName: w.name, take: l.take, date: b.date, choice: l.batchChoice, gone: () => goneForInvoice(tx, p.companyId, id, l.lineNo) })
      : lso && l.soLineNo ? await plannedBatches(tx, p.companyId, { sku: l.sku, wh: v.wh, whName: w.name, take: l.take, date: b.date, choice: await orderChoice(tx, p.companyId, lso, l.soLineNo), gone: () => goneForOrder(tx, p.companyId, lso, l.soLineNo!) }) : undefined
    const went: Parameters<typeof keptBatches>[0] = []
    if (lso && l.soLineNo) {
      const res = (await tx.query(`SELECT reserved_qty FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 FOR UPDATE`, [p.companyId, lso, l.soLineNo])).rows[0]
      fromRes = Decimal.min(l.take, D(res?.reserved_qty ?? 0))
    }
    let value = D(0), qty = D(0), unitCost = D(0)
    if (l.batches?.length) {
      const sum = l.batches.reduce((s, x) => s.plus(x.qty), D(0))
      if (!sum.eq(l.take)) throw badRequest(`${l.sku}: the batches add up to ${sum.toFixed()}, but you are delivering ${l.take.toFixed()}.`)
    }
    const [resBatches, freeBatches] = splitBatches(l.batches, fromRes)
    if (fromRes.gt(0)) {
      const out = await stockOut(tx, doc, { sku: l.sku, wh: v.wh, qty: fromRes, kind: 'issue', leavesCompany: true, fromReserved: true, mayMinus, whName: w.name, batches: resBatches })
      await tx.query(`UPDATE sales_line SET reserved_qty = reserved_qty - $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, lso, l.soLineNo, fromRes.toFixed(4)])
      went.push(...out.batches); value = value.plus(out.value); qty = qty.plus(fromRes); unitCost = out.unitCost
    }
    const rest = l.take.minus(fromRes)
    if (rest.gt(0)) {
      const out = await stockOut(tx, doc, { sku: l.sku, wh: v.wh, qty: rest, kind: 'issue', leavesCompany: true, mayMinus, whName: w.name, batches: freeBatches })
      went.push(...out.batches); value = value.plus(out.value); qty = qty.plus(rest); unitCost = out.unitCost
      // delivered from free stock: that much of the order no longer waits
      if (lso && l.soLineNo) await reduceBackOrder(tx, p.companyId, lso, l.soLineNo, rest)
    }
    await tx.query('INSERT INTO delivery_note_line (company_id, delivery_id, invoice_line_no, sku, qty, unit_cost, value, description, batches) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [p.companyId, did, l.lineNo, l.sku, qty.toFixed(4), r4(value.div(qty)).toFixed(4), value.toFixed(2), l.description, keptBatches(went)])
    await tx.query('UPDATE sales_invoice_line SET delivered_qty = delivered_qty + $4, delivered_value = delivered_value + $5 WHERE company_id=$1 AND invoice_id=$2 AND line_no=$3',
      [p.companyId, id, l.lineNo, qty.toFixed(4), value.toFixed(2)])
    if (lso && l.soLineNo) await tx.query(`UPDATE sales_line SET delivered_qty = delivered_qty + $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, lso, l.soLineNo, qty.toFixed(4)])
    total = total.plus(value)
    cogsBySku.push({ sku: l.sku, value, cc: l.costCentre ?? v.costCentre ?? null })
    void unitCost
  }
  const led = await itemPosting(tx, p.companyId, cogsBySku.map(x => x.sku)), iccs = led.costCentres
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: v.branchId, sourceType: 'delivery_note', sourceId: did,
    narration: `Delivery ${docNo} for invoice ${v.docNo} to ${v.customerName}`, costCentre: await invoiceCostCentre(tx, p.companyId, id, v.customerId),
    lines: [...cogsBySku.map((x): PostLine => ({ ...led.to('cogs', x.sku), debit: x.value, ccDefault: x.cc ?? iccs.get(x.sku) ?? null })), ...led.split('inventory', 'credit', cogsBySku)] })
  await audit(tx, p, 'deliver', 'sales_invoice', id, null, { delivery: docNo, lines: rows.map(l => ({ sku: l.sku, qty: l.take.toFixed() })) }, ip)
  await proc.event(tx, p, 'sales', 'delivery.posted', { docId: did, docNo, branchId: v.branchId, title: `Delivery ${docNo} posted for ${v.customerName}` })
  const after = (await readInvoice(tx, p.companyId, id))!
  return { id: did, docNo, journal: j?.docNo ?? null }
}

/** Why a fully invoiced order takes no delivery note of its own: its goods go out from the invoice, which is named, or are all out. */
async function invoicedOrder(tx: Tx, companyId: string, o: { id: string; docNo: string }): Promise<string> {
  const due = (await tx.query<{ no: string }>(`SELECT DISTINCT v.doc_no AS no FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
    WHERE v.company_id=$1 AND COALESCE(l.so_id, v.so_id)=$2 AND l.stock AND l.delivered_qty + l.credited_qty < l.qty ORDER BY 1`, [companyId, o.id])).rows.map(r => r.no)
  return due.length ? `${o.docNo} is already invoiced. Send its delivery note from the invoice: open ${due.join(', ')} and choose Create delivery note.` : `${o.docNo} is already invoiced and delivered. Nothing is left to send.`
}

/**
 * Delivery note from a confirmed sales order (9 Dec: order → delivery note → invoice): all that is left, or the lines given,
 * in part if need be. Stock goes out (the order's reservation first), Dr COGS / Cr Inventory. The invoice follows for what
 * went out. Service lines need no delivery.
 */
export async function deliverOrder(tx: Tx, p: Principal, id: string, b: { date: string; vehicle: string; lines?: { lineNo: number; qty: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean }[] }, ip?: string, how: 'alone' | 'together' = 'alone') {
  const o0 = await readSO(tx, p.companyId, id)
  if (!o0 || !canBranch(p, o0.branchId)) throw notFound('Sales order')
  requireBranch(p, o0.branchId)
  const st = (await tx.query(`SELECT status FROM sales_order WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0].status as string
  if (st !== 'confirmed' && st !== 'partly_invoiced') throw conflict(st === 'draft' ? 'Confirm the order before delivering it.' : st === 'invoiced' ? await invoicedOrder(tx, p.companyId, o0) : `${anOrder(st)} cannot be delivered.`)
  const o = (await readSO(tx, p.companyId, id))!
  if (o.lines.some(l => D(l.toDeliver).gt(0))) mayDeliver(o, how)
  if (b.date < String(o.date).slice(0, 10)) throw badRequest(`The delivery note cannot be dated before order ${o.docNo}.`)
  const want: { lineNo: number; qty: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean }[] = b.lines ?? o.lines.filter(l => D(l.toDeliver).gt(0)).map(l => ({ lineNo: l.lineNo, qty: D(l.toDeliver) }))
  if (!want.length) throw conflict(o.lines.some(l => l.kind === 'stock') ? 'Everything on this order has been delivered.' : 'This order has only services: there is nothing to deliver. Invoice it directly.')
  const seen = new Set<number>()
  const rows = want.map(w => {
    if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
    seen.add(w.lineNo)
    const l = o.lines.find(x => x.lineNo === w.lineNo)
    if (!l) throw badRequest(`Line ${w.lineNo} is not on this order.`)
    if (l.kind !== 'stock') throw badRequest(`${l.sku} is not a stock item and needs no delivery.`)
    if (w.qty.gt(l.toDeliver)) throw conflict(`${l.sku}: only ${D(l.toDeliver).toFixed()} is left to deliver; you entered ${w.qty.toFixed()}.`)
    return { ...l, take: w.qty, batches: w.batches, restNearest: w.restNearest }
  }).sort(bySku)
  for (const l of rows) checkQty(l.take, (await stockItem(tx, p.companyId, l.sku)).decimals, l.sku)
  // Process Setup: where part deliveries are switched off, everything left on the order goes out in one delivery note
  proc.requireWhole(await proc.ruleOf(tx, p, 'sales', 'partialDelivery', { docType: 'sales_order', id }), 'delivery',
    o.lines.filter(l => l.kind === 'stock').map(l => ({ sku: l.sku, left: l.toDeliver, qty: rows.find(x => x.lineNo === l.lineNo)?.take.toFixed(4) ?? null })))
  const did = randomUUID()
  const docNo = await proc.docNo(tx, p, 'sales', 'DN', b.date, o.branchId)
  await tx.query(`INSERT INTO delivery_note (company_id, id, doc_no, doc_date, invoice_id, so_id, customer_id, wh, vehicle, posted_by) VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9)`,
    [p.companyId, did, docNo, b.date, id, o.customerId, o.wh, b.vehicle, p.userId])
  gatePosting(tx, p, 'delivery', did)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'DN', docId: did, docNo, partyId: o.customerId }
  const w = await warehouse(tx, p.companyId, o.wh)
  const mayMinus = await proc.deliversNoStock(tx, p, o.branchId)
  let total = D(0)
  const cogsBySku: { sku: string; value: Decimal; cc: string | null }[] = []
  for (const l of rows) {
    const res = (await tx.query(`SELECT reserved_qty FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 FOR UPDATE`, [p.companyId, id, l.lineNo])).rows[0]
    const fromRes = Decimal.min(l.take, D(res?.reserved_qty ?? 0))
    // the batches named with this delivery, else those chosen on the order
    if (l.batches?.length && l.restNearest) l.batches = await namedThenNearest(tx, p.companyId, { sku: l.sku, wh: o.wh, whName: w.name, take: l.take, date: b.date }, l.batches)
    else if (!l.batches?.length) l.batches = await plannedBatches(tx, p.companyId, { sku: l.sku, wh: o.wh, whName: w.name, take: l.take, date: b.date, choice: l.batchChoice, gone: () => goneForOrder(tx, p.companyId, id, l.lineNo) })
    const went: Parameters<typeof keptBatches>[0] = []
    if (l.batches?.length) {
      const sum = l.batches.reduce((s, x) => s.plus(x.qty), D(0))
      if (!sum.eq(l.take)) throw badRequest(`${l.sku}: the batches add up to ${sum.toFixed()}, but you are delivering ${l.take.toFixed()}.`)
    }
    const [resBatches, freeBatches] = splitBatches(l.batches, fromRes)
    let value = D(0)
    if (fromRes.gt(0)) {
      const out = await stockOut(tx, doc, { sku: l.sku, wh: o.wh, qty: fromRes, kind: 'issue', leavesCompany: true, fromReserved: true, mayMinus, whName: w.name, batches: resBatches })
      await tx.query(`UPDATE sales_line SET reserved_qty = reserved_qty - $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, id, l.lineNo, fromRes.toFixed(4)])
      went.push(...out.batches); value = value.plus(out.value)
    }
    const rest = l.take.minus(fromRes)
    if (rest.gt(0)) {
      const out = await stockOut(tx, doc, { sku: l.sku, wh: o.wh, qty: rest, kind: 'issue', leavesCompany: true, mayMinus, whName: w.name, batches: freeBatches })
      went.push(...out.batches); value = value.plus(out.value)
      await reduceBackOrder(tx, p.companyId, id, l.lineNo, rest)
    }
    await tx.query('INSERT INTO delivery_note_line (company_id, delivery_id, invoice_line_no, so_line_no, sku, qty, unit_cost, value, description, batches) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9)',
      [p.companyId, did, l.lineNo, l.sku, l.take.toFixed(4), r4(value.div(l.take)).toFixed(4), value.toFixed(2), l.description, keptBatches(went)])
    await tx.query(`UPDATE sales_line SET delivered_qty = delivered_qty + $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, id, l.lineNo, l.take.toFixed(4)])
    total = total.plus(value)
    cogsBySku.push({ sku: l.sku, value, cc: l.costCentre ?? o.costCentre ?? null })
  }
  const led = await itemPosting(tx, p.companyId, cogsBySku.map(x => x.sku)), iccs = led.costCentres
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: o.branchId, sourceType: 'delivery_note', sourceId: did,
    narration: `Delivery ${docNo} for order ${o.docNo} to ${o.customerName}`, costCentre: await orderCostCentre(tx, p.companyId, o.id, o.customerId),
    lines: [...cogsBySku.map((x): PostLine => ({ ...led.to('cogs', x.sku), debit: x.value, ccDefault: x.cc ?? iccs.get(x.sku) ?? null })), ...led.split('inventory', 'credit', cogsBySku)] })
  await audit(tx, p, 'deliver', 'sales_order', id, null, { delivery: docNo, lines: rows.map(l => ({ sku: l.sku, qty: l.take.toFixed() })) }, ip)
  await proc.event(tx, p, 'sales', 'delivery.posted', { docId: did, docNo, branchId: o.branchId, title: `Delivery ${docNo} posted for ${o.customerName}` })
  return { id: did, docNo, journal: j?.docNo ?? null }
}

/** Bill an invoice line from the order's delivery notes not yet invoiced, oldest first; returns the cost of what it bills.
 *  An invoice created from a delivery note (client list 23 Dec, SI-03) bills that note before the others. */
async function billDelivered(tx: Tx, companyId: string, soId: string, soLineNo: number, invoiceId: string, invoiceLineNo: number, qty: Decimal, firstDelivery?: string) {
  const open = (await tx.query<{ delivery_id: string; qty: string; value: string; billed: string; billed_value: string; line_so: string | null }>(
    `SELECT dl.delivery_id, dl.qty, dl.value,
            COALESCE((SELECT sum(di.qty) FROM delivery_invoice di WHERE di.company_id=dl.company_id AND di.delivery_id=dl.delivery_id AND di.so_line_no=dl.so_line_no AND di.so_id IS NOT DISTINCT FROM dl.so_id), 0) AS billed,
            COALESCE((SELECT sum(di.value) FROM delivery_invoice di WHERE di.company_id=dl.company_id AND di.delivery_id=dl.delivery_id AND di.so_line_no=dl.so_line_no AND di.so_id IS NOT DISTINCT FROM dl.so_id), 0) AS billed_value,
            dl.so_id AS line_so
       FROM delivery_note_line dl JOIN delivery_note d ON d.company_id=dl.company_id AND d.id=dl.delivery_id
      WHERE dl.company_id=$1 AND (dl.so_id=$2 OR (dl.so_id IS NULL AND d.so_id=$2)) AND d.invoice_id IS NULL AND dl.so_line_no=$3 ORDER BY (dl.delivery_id = $4) IS TRUE DESC, d.doc_date, d.doc_no`, [companyId, soId, soLineNo, firstDelivery ?? null])).rows
  let need = qty, value = D(0)
  for (const x of open) {
    if (need.lte(0)) break
    const left = D(x.qty).minus(x.billed)
    if (left.lte(0)) continue
    const take = Decimal.min(need, left)
    // the last part of a delivery line takes the cost left on it, so the invoices add up exactly to the delivery
    const v = take.eq(left) ? D(x.value).minus(x.billed_value) : r2(D(x.value).mul(take).div(x.qty))
    await tx.query('INSERT INTO delivery_invoice (company_id, delivery_id, so_line_no, invoice_id, invoice_line_no, qty, value, so_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [companyId, x.delivery_id, soLineNo, invoiceId, invoiceLineNo, take.toFixed(4), v.toFixed(2), x.line_so])
    need = need.minus(take); value = value.plus(v)
  }
  if (need.gt(0)) throw conflict('Only what has been delivered can be invoiced. Send the delivery note first.')
  await tx.query('UPDATE sales_invoice_line SET delivered_qty = delivered_qty + $4, delivered_value = delivered_value + $5 WHERE company_id=$1 AND invoice_id=$2 AND line_no=$3',
    [companyId, invoiceId, invoiceLineNo, qty.toFixed(4), value.toFixed(2)])
}

/** Put a discount on the whole invoice in place of the shares its lines brought from their orders: spread over the lines by their
 *  amount after line discounts, with the VAT of each worked out again and each item's minimum price checked again. */
async function setDocDiscount(tx: Tx, companyId: string, lines: Parameters<typeof postInvoice>[2]['lines'], docDiscount: Decimal | undefined) {
  if (docDiscount === undefined || docDiscount.eq(lines.reduce((t, l) => t.plus(l.docShare ?? 0), D(0)))) return
  const before = lines.map(l => l.net.plus(l.docShare ?? 0)), shares = spreadDiscount(before, docDiscount)
  const min = new Map((await tx.query<{ sku: string; min_price: string }>('SELECT sku, min_price FROM item WHERE company_id=$1 AND sku = ANY($2)', [companyId, lines.map(l => l.sku)])).rows.map(i => [i.sku, D(i.min_price)]))
  const floorOn = (await ownControls(tx, companyId)).bottomPrice === 'block'
  for (const [i, l] of lines.entries()) {
    const net = before[i]!.minus(shares[i]!), floor = min.get(l.sku) ?? D(0)
    if (floorOn && floor.gt(0) && net.lt(l.net) && net.div(l.qty).lt(floor)) throw conflict(`${l.sku} cannot be sold below AED ${floor.toFixed(2)} a unit after discount.`)
    l.discount = l.discount.minus(l.docShare ?? 0).plus(shares[i]!); l.docShare = shares[i]!; l.net = net; l.vat = r2(net.mul(l.vatRate))
  }
}

/** Invoice all or part of a confirmed order (the order's own amounts, in proportion). Used by the order screen and pick lists. */
export async function invoiceOrder(tx: Tx, p: Principal, id: string, b: { advances?: AdvancePicks; date: string; lines?: { lineNo: number; qty: Decimal; unitPrice?: Decimal; description?: string }[]; saleType?: 'cash' | 'credit'; salesmanId?: string | null;
  payment?: PaymentIn; extra?: LineInT[];
  /** a discount on the whole invoice, in place of the order's own share, and the round-off (base currency); left out, the order's */ docDiscount?: Decimal; roundOff?: Decimal
  /** the goods went out in this same step: only what is delivered is invoiced */ delivered?: boolean
  /** created from this delivery note: it is billed first */ deliveryId?: string }, ip?: string) {
  const o0 = await readSO(tx, p.companyId, id)
  if (!o0 || !canBranch(p, o0.branchId)) throw notFound('Sales order')
  const st = (await tx.query(`SELECT status FROM sales_order WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0].status as string
  if (st !== 'confirmed' && st !== 'partly_invoiced') throw conflict(st === 'draft' ? 'Confirm the order before invoicing it.' : `${anOrder(st)} cannot be invoiced${st === 'invoiced' ? ' again: everything on it has been invoiced' : ''}.`)
  const o = (await readSO(tx, p.companyId, id))!
  const c = await customer(tx, p.companyId, o.customerId, 'finish')
  // Workflow Studio 2A: where the invoice comes first, goods still in the store can be invoiced too
  const canQty = (l: SLine) => b.delivered ? D(l.toInvoice) : canInvoiceQty(l)
  const want: { lineNo: number; qty: Decimal; unitPrice?: Decimal; description?: string }[] = b.lines ?? o.lines.filter(l => canQty(l).gt(0)).map(l => ({ lineNo: l.lineNo, qty: canQty(l) }))
  if (!follows(o).includes('delivery_first') && !invoicesAhead(follows(o)) && (b.lines ?? [{ lineNo: 0, qty: D(1) }]).some(w => { const l = o.lines.find(x => x.lineNo === w.lineNo); return l ? l.kind === 'stock' && w.qty.gt(l.toInvoice) : !want.length && o.lines.some(x => D(x.toDeliver).gt(0)) }))
    throw proc.outOfTurn(`The goods of ${o.docNo} go out with their invoice. Use Deliver and invoice together.`)
  if (!want.length && !b.extra?.length) throw conflict(o.lines.some(l => D(l.toDeliver).gt(0)) ? 'Nothing on this order is delivered and not yet invoiced. Send the delivery note first, then invoice what went out.' : 'Everything on this order has been invoiced.')
  // Process Setup: where part invoices are switched off, everything ready to invoice goes on one invoice
  proc.requireWhole(await proc.ruleOf(tx, p, 'sales', 'partialInvoice', { docType: 'sales_order', id }), 'invoicing',
    o.lines.map(l => ({ sku: l.sku, left: canQty(l).toFixed(4), qty: want.find(x => x.lineNo === l.lineNo)?.qty.toFixed(4) ?? null })))
  const seen = new Set<number>()
  const lines = []
  for (const w of want) {
    if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
    seen.add(w.lineNo)
    const l = o.lines.find(x => x.lineNo === w.lineNo)
    if (!l) throw badRequest(`Line ${w.lineNo} is not on this order.`)
    if (w.qty.gt(canQty(l))) throw conflict(l.kind === 'stock' && !(l.toInvoiceAhead !== undefined && !b.delivered)
      ? (D(l.toInvoice).isZero() ? `${l.sku}: nothing is delivered and not yet invoiced. Send the delivery note first, then invoice what went out.`
        : `${l.sku}: only ${D(l.toInvoice).toFixed()} is delivered and not yet invoiced; you entered ${w.qty.toFixed()}. Send the delivery note for the rest first.`)
      : `${l.sku}: only ${canQty(l).toFixed()} is left to invoice; you entered ${w.qty.toFixed()}.`)
    const prior = (await tx.query(`SELECT COALESCE(sum(il.net),0) AS net, COALESCE(sum(il.vat),0) AS vat, COALESCE(sum(il.discount),0) AS disc, COALESCE(sum(il.doc_discount),0) AS doc FROM sales_invoice_line il JOIN sales_invoice v ON v.company_id=il.company_id AND v.id=il.invoice_id
                                     WHERE il.company_id=$1 AND (il.so_id=$2 OR (il.so_id IS NULL AND v.so_id=$2)) AND il.so_line_no=$3`, [p.companyId, id, l.lineNo])).rows[0]
    // the last invoice for the order line takes what is left of its amounts (not just the last of what is delivered),
    // unless an earlier invoice changed the rate: then each invoice is its own share
    const last = w.qty.eq(D(l.qty).minus(l.invoiced))
    const share = w.qty.div(l.qty)
    const atOrderRate = D(prior.net).minus(r2(D(l.net).mul(D(l.invoiced).div(l.qty)))).abs().lte(0.05)
    let net = last && atOrderRate ? D(l.net).minus(prior.net) : r2(D(l.net).mul(share))
    let vat = last && atOrderRate ? D(l.vat).minus(prior.vat) : r2(D(l.vat).mul(share))
    let discount = last && atOrderRate ? D(l.discount).minus(prior.disc) : r2(D(l.discount).mul(share))
    let docShare = Decimal.min(last && atOrderRate ? D(l.docDiscount).minus(prior.doc) : r2(D(l.docDiscount).mul(share)), discount)
    let unitPrice = D(l.unitPrice)
    // the rate changed on this invoice (9 Dec: edit items freely when converting): priced afresh, minimum price applies; the order keeps its own
    if (w.unitPrice && !w.unitPrice.eq(l.unitPrice)) {
      const re = (await priceLines(tx, p, c, [{ sku: l.sku, qty: w.qty, unitPrice: w.unitPrice, discount: D(0), taxCode: l.taxCode, description: w.description ?? l.description } as LineInT])).lines[0]!
      unitPrice = re.unitPrice; net = re.net; vat = re.vat; discount = re.discount; docShare = D(0)
    }
    if (l.kind === 'stock') checkQty(w.qty, (await stockItem(tx, p.companyId, l.sku)).decimals, l.sku)
    lines.push({ soLineNo: l.lineNo, sku: l.sku, description: w.description?.trim() || l.description, stock: l.kind === 'stock', qty: w.qty, unitPrice, discount, docShare, taxCode: l.taxCode, vatRate: D(l.vatRate), net, vat, unit: unitOfRow(l), batchChoice: null as KeptBatch[] | null, costCentre: l.costCentre ?? null })
    await tx.query(`UPDATE sales_line SET invoiced_qty = invoiced_qty + $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, id, l.lineNo, w.qty.toFixed(4)])
  }
  // items not on the order, added on this invoice: priced like a counter sale; stock ones go out on the invoice's own delivery note
  if (b.extra?.length) await checkCostCentres(tx, p.companyId, { lines: b.extra })
  const extraLines = b.extra?.length ? (await priceLines(tx, p, c, b.extra)).lines : []
  for (const x of extraLines) {
    if (lines.some(l => l.sku === x.sku)) throw badRequest(`${x.sku} is already on the order: change its quantity or rate on its own line.`)
    lines.push({ sku: x.sku, description: x.description, stock: x.stock, qty: x.qty, unitPrice: x.unitPrice, discount: x.discount, docShare: x.docShare, taxCode: x.tax.code, vatRate: x.tax.rate, net: x.net, vat: x.vat, unit: x.unit, batchChoice: x.batchChoice, costCentre: x.costCentre } as typeof lines[number])
  }
  await setDocDiscount(tx, p.companyId, lines, b.docDiscount)
  // the invoice that completes the order takes what is left of its round-off, unless one was typed
  const whole = o.lines.every(l => (want.find(w => w.lineNo === l.lineNo)?.qty ?? D(0)).eq(D(l.qty).minus(l.invoiced)))
  const roundOff = b.roundOff !== undefined ? r2(b.roundOff) : whole ? D(o.roundOffLeft) : D(0)
  const fxRoundOff = !o.currency ? null : roundOff.eq(o.roundOff) && o.fxRoundOff ? D(o.fxRoundOff) : r2(roundOff.div(D(o.fxRate)))
  const soBy = (await tx.query<{ created_by: string | null }>('SELECT created_by FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]?.created_by
  // round 8: the order's own salesman (or none) goes on its invoice
  const sm = await soSalesman(tx, p.companyId, id, b.salesmanId, p.userId)
  const inv = await postInvoice(tx, p, { date: b.date, cust: c, wh: o.wh, branchId: o.branchId, soId: id, customerRef: o.customerRef, docCostCentre: o.costCentre, lines, saleType: b.saleType, salesmanId: sm, fx: [o.currency ?? null, o.fxRate ?? null], roundOff, fxRoundOff,
    // MC-03: the invoice's own-currency amount is the order's, in proportion to the part invoiced (all of it: exactly the order's)
    // (the round-offs are not in proportion: the order's is left out of it and the invoice's own added)
    fxTotal: o.currency && o.fxTotal && D(o.total).gt(o.roundOff) && !extraLines.length ? r2(D(o.fxTotal).minus(o.fxRoundOff ?? 0).mul(lines.reduce((t, l) => t.plus(l.net).plus(l.vat), D(0))).div(D(o.total).minus(o.roundOff))).plus(fxRoundOff!) : null })
  // the goods on each stock line went out on the order's delivery notes: the invoice line is delivered, at their cost
  // (an invoice raised ahead of its goods bills what went out first; the rest goes out on the invoice's own delivery note)
  for (const [k, l] of lines.entries()) if (l.stock && l.soLineNo) {
    const out = Decimal.min(l.qty, o.lines.find(x => x.lineNo === l.soLineNo)!.toInvoice)
    if (out.gt(0)) await billDelivered(tx, p.companyId, id, l.soLineNo, inv.id, k + 1, out, b.deliveryId)
  }
  if (b.payment) await receiveWithInvoice(tx, p, { date: b.date, customer: c, invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total, branchId: o.branchId, payment: b.payment })
  // client list 23 Dec (DA-02): the customer's deposits go against it, by the rule of the branch
  const deposits = !c.held && !b.advances?.length ? [] : await autoDeposits(tx, p, { invoiceId: inv.id, ip, picks: b.advances })
  const left = (await tx.query(`SELECT COALESCE(sum(qty - invoiced_qty),0) AS left FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2`, [p.companyId, id])).rows[0].left
  await tx.query(`UPDATE sales_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, D(left).isZero() ? 'invoiced' : 'partly_invoiced'])
  await audit(tx, p, 'invoice', 'sales_order', id, { status: st }, { invoice: inv.docNo, total: inv.total.toFixed(2) }, ip)
  await proc.event(tx, p, 'sales', 'invoice.posted', { docType: 'sales_order', docId: id, docNo: inv.docNo, branchId: o.branchId, makerId: soBy, title: `Invoice ${inv.docNo} posted for order ${o.docNo}`, body: `${p.name} invoiced ${o.customerName}: AED ${inv.total.toFixed(2)}.` })
  const v = (await readInvoice(tx, p.companyId, inv.id))!
  return { ...v, actions: await invActs(tx, p, v), journal: inv.journal, ...(deposits.length ? { deposits } : {}) }
}

/**
 * D14 (answered yes, customer-wise): several open sales orders of one customer on one delivery note or one invoice, the
 * way several purchase orders of one supplier go on one goods receipt (BR-40). The orders go together only when they are
 * for the same customer, branch and store and in the same currency. Each order keeps its own delivered and invoiced
 * quantities, status, process rules (part delivery, part invoice) and audit trail; each line records its own order.
 */
type MultiPick = { soId: string; lines: { lineNo: number; qty: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean }[] }
async function multiOrders(tx: Tx, p: Principal, picks: MultiPick[], what: 'delivered' | 'invoiced') {
  if (picks.length < 2) throw badRequest(`Choose at least two orders. One order is ${what} from its own screen.`)
  const ids = picks.map(x => x.soId)
  if (new Set(ids).size !== ids.length) throw badRequest('An order is listed twice.')
  const out: { pick: MultiPick; o: SODoc; status: string }[] = []
  // lock in a fixed order (by id), so two people sending overlapping orders cannot deadlock
  for (const id of [...ids].sort()) {
    const o0 = await readSO(tx, p.companyId, id)
    if (!o0 || !canBranch(p, o0.branchId)) throw notFound('Sales order')
    requireBranch(p, o0.branchId)
    const st = (await tx.query(`SELECT status FROM sales_order WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0].status as string
    if (st !== 'confirmed' && st !== 'partly_invoiced') throw conflict(st === 'draft' ? `Confirm order ${o0.docNo} before it is ${what}.` : `Order ${o0.docNo} is ${st.replace('_', ' ')} and cannot be ${what}.`)
    out.push({ pick: picks.find(x => x.soId === id)!, o: (await readSO(tx, p.companyId, id))!, status: st })
  }
  // in the order the user listed them: the first one heads the document
  out.sort((a, b) => ids.indexOf(a.o.id) - ids.indexOf(b.o.id))
  const base = out[0]!.o
  for (const { o } of out.slice(1)) {
    if (o.customerId !== base.customerId) throw badRequest(`Order ${o.docNo} is for ${o.customerName}, not ${base.customerName}. Only one customer's orders go together.`)
    if (o.branchId !== base.branchId) throw badRequest(`Order ${o.docNo} is for another branch than ${base.docNo}.`)
    if (o.wh !== base.wh) throw badRequest(`Order ${o.docNo} goes out from ${o.whName}, not ${base.whName}.`)
    if ((o.currency ?? '') !== (base.currency ?? '') || (o.currency && String(o.fxRate) !== String(base.fxRate)))
      throw badRequest(`Order ${o.docNo} is in another currency or rate than ${base.docNo}.`)
  }
  return out
}

export async function deliverOrders(tx: Tx, p: Principal, b: { date: string; vehicle: string; orders: MultiPick[] }, ip?: string, how: 'alone' | 'together' = 'alone') {
  const all = await multiOrders(tx, p, b.orders, 'delivered')
  for (const { o } of all) if (o.lines.some(l => D(l.toDeliver).gt(0))) mayDeliver(o, how)
  const base = all[0]!.o
  const plan: { o: SODoc; rows: (SLine & { take: Decimal; batches?: { batchNo: string; qty: Decimal }[]; restNearest?: boolean })[] }[] = []
  for (const { pick, o } of all) {
    if (b.date < String(o.date).slice(0, 10)) throw badRequest(`The delivery note cannot be dated before order ${o.docNo}.`)
    if (!pick.lines.length) throw badRequest(`Choose what goes out from order ${o.docNo}, or leave the order off.`)
    const seen = new Set<number>()
    const rows = pick.lines.map(w => {
      if (seen.has(w.lineNo)) throw badRequest(`${o.docNo} line ${w.lineNo} is listed twice.`)
      seen.add(w.lineNo)
      const l = o.lines.find(x => x.lineNo === w.lineNo)
      if (!l) throw badRequest(`Line ${w.lineNo} is not on order ${o.docNo}.`)
      if (l.kind !== 'stock') throw badRequest(`${l.sku} is not a stock item and needs no delivery.`)
      if (w.qty.gt(l.toDeliver)) throw conflict(`${l.sku} on ${o.docNo}: only ${D(l.toDeliver).toFixed()} is left to deliver; you entered ${w.qty.toFixed()}.`)
      return { ...l, take: w.qty, batches: w.batches, restNearest: w.restNearest }
    }).sort(bySku)
    for (const l of rows) checkQty(l.take, (await stockItem(tx, p.companyId, l.sku)).decimals, l.sku)
    proc.requireWhole(await proc.ruleOf(tx, p, 'sales', 'partialDelivery', { docType: 'sales_order', id: o.id }), 'delivery',
      o.lines.filter(l => l.kind === 'stock').map(l => ({ sku: l.sku, left: l.toDeliver, qty: rows.find(x => x.lineNo === l.lineNo)?.take.toFixed(4) ?? null })))
    plan.push({ o, rows })
  }
  const did = randomUUID()
  const docNo = await proc.docNo(tx, p, 'sales', 'DN', b.date, base.branchId)
  await tx.query(`INSERT INTO delivery_note (company_id, id, doc_no, doc_date, invoice_id, so_id, customer_id, wh, vehicle, posted_by) VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9)`,
    [p.companyId, did, docNo, b.date, base.id, base.customerId, base.wh, b.vehicle, p.userId])
  gatePosting(tx, p, 'delivery', did)
  const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'DN', docId: did, docNo, partyId: base.customerId }
  const w = await warehouse(tx, p.companyId, base.wh)
  const mayMinus = await proc.deliversNoStock(tx, p, base.branchId)
  let total = D(0)
  const cogsBySku: { sku: string; value: Decimal; cc: string | null }[] = []
  for (const { o, rows } of plan) {
    for (const l of rows) {
      const res = (await tx.query(`SELECT reserved_qty FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 FOR UPDATE`, [p.companyId, o.id, l.lineNo])).rows[0]
      const fromRes = Decimal.min(l.take, D(res?.reserved_qty ?? 0))
      // the batches named with this delivery, else those chosen on the order
      if (l.batches?.length && l.restNearest) l.batches = await namedThenNearest(tx, p.companyId, { sku: l.sku, wh: o.wh, whName: w.name, take: l.take, date: b.date }, l.batches)
      else if (!l.batches?.length) l.batches = await plannedBatches(tx, p.companyId, { sku: l.sku, wh: o.wh, whName: w.name, take: l.take, date: b.date, choice: l.batchChoice, gone: () => goneForOrder(tx, p.companyId, o.id, l.lineNo) })
      const went: Parameters<typeof keptBatches>[0] = []
      if (l.batches?.length) {
        const sum = l.batches.reduce((s, x) => s.plus(x.qty), D(0))
        if (!sum.eq(l.take)) throw badRequest(`${l.sku}: the batches add up to ${sum.toFixed()}, but you are delivering ${l.take.toFixed()}.`)
      }
      const [resBatches, freeBatches] = splitBatches(l.batches, fromRes)
      let value = D(0)
      if (fromRes.gt(0)) {
        const out = await stockOut(tx, doc, { sku: l.sku, wh: o.wh, qty: fromRes, kind: 'issue', leavesCompany: true, fromReserved: true, mayMinus, whName: w.name, batches: resBatches })
        await tx.query(`UPDATE sales_line SET reserved_qty = reserved_qty - $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, o.id, l.lineNo, fromRes.toFixed(4)])
        went.push(...out.batches); value = value.plus(out.value)
      }
      const rest = l.take.minus(fromRes)
      if (rest.gt(0)) {
        const out = await stockOut(tx, doc, { sku: l.sku, wh: o.wh, qty: rest, kind: 'issue', leavesCompany: true, mayMinus, whName: w.name, batches: freeBatches })
        went.push(...out.batches); value = value.plus(out.value)
        await reduceBackOrder(tx, p.companyId, o.id, l.lineNo, rest)
      }
      await tx.query('INSERT INTO delivery_note_line (company_id, delivery_id, invoice_line_no, so_line_no, sku, qty, unit_cost, value, so_id, description, batches) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10)',
        [p.companyId, did, l.lineNo, l.sku, l.take.toFixed(4), r4(value.div(l.take)).toFixed(4), value.toFixed(2), o.id, l.description, keptBatches(went)])
      await tx.query(`UPDATE sales_line SET delivered_qty = delivered_qty + $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, o.id, l.lineNo, l.take.toFixed(4)])
      total = total.plus(value)
      cogsBySku.push({ sku: l.sku, value, cc: l.costCentre ?? o.costCentre ?? null })
    }
  }
  const nos = plan.map(x => x.o.docNo).join(', ')
  const led = await itemPosting(tx, p.companyId, cogsBySku.map(x => x.sku)), iccs = led.costCentres
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: base.branchId, sourceType: 'delivery_note', sourceId: did,
    narration: `Delivery ${docNo} for orders ${nos} to ${base.customerName}`, costCentre: await orderCostCentre(tx, p.companyId, base.id, base.customerId),
    lines: [...cogsBySku.map((x): PostLine => ({ ...led.to('cogs', x.sku), debit: x.value, ccDefault: x.cc ?? iccs.get(x.sku) ?? null })), ...led.split('inventory', 'credit', cogsBySku)] })
  for (const { o, rows } of plan) await audit(tx, p, 'deliver', 'sales_order', o.id, null, { delivery: docNo, withOrders: nos, lines: rows.map(l => ({ sku: l.sku, qty: l.take.toFixed() })) }, ip)
  await proc.event(tx, p, 'sales', 'delivery.posted', { docId: did, docNo, branchId: base.branchId, title: `Delivery ${docNo} posted for ${base.customerName} (orders ${nos})` })
  return { id: did, docNo, journal: j?.docNo ?? null, orders: plan.map(x => ({ id: x.o.id, docNo: x.o.docNo })) }
}

/** One invoice for what was delivered (and services) on several orders of one customer: each order's own amounts, in proportion. */
export async function invoiceOrders(tx: Tx, p: Principal, b: { advances?: AdvancePicks; date: string; saleType?: 'cash' | 'credit'; payment?: PaymentIn; salesmanId?: string | null; orders: MultiPick[]; delivered?: boolean; deliveryId?: string; docDiscount?: Decimal; roundOff?: Decimal }, ip?: string) {
  const all = await multiOrders(tx, p, b.orders, 'invoiced')
  const base = all[0]!.o
  const c = await customer(tx, p.companyId, base.customerId, 'finish')
  const lines: Parameters<typeof postInvoice>[2]['lines'] = []
  const canQty = (l: SLine) => b.delivered ? D(l.toInvoice) : canInvoiceQty(l)
  const sent = new Map<string, Decimal>()
  // 29 Dec: orders with the same cost centre give it to the invoice; otherwise each line keeps its own order's
  const oneCc = all.every(x => (x.o.costCentre ?? null) === (base.costCentre ?? null))
  for (const { pick, o } of all) {
    if (!pick.lines.length) throw badRequest(`Choose what to invoice from order ${o.docNo}, or leave the order off.`)
    proc.requireWhole(await proc.ruleOf(tx, p, 'sales', 'partialInvoice', { docType: 'sales_order', id: o.id }), 'invoicing',
      o.lines.map(l => ({ sku: l.sku, left: canQty(l).toFixed(4), qty: pick.lines.find(x => x.lineNo === l.lineNo)?.qty.toFixed(4) ?? null })))
    const seen = new Set<number>()
    for (const w of pick.lines) {
      if (seen.has(w.lineNo)) throw badRequest(`${o.docNo} line ${w.lineNo} is listed twice.`)
      seen.add(w.lineNo)
      const l = o.lines.find(x => x.lineNo === w.lineNo)
      if (!l) throw badRequest(`Line ${w.lineNo} is not on order ${o.docNo}.`)
      sent.set(`${o.id}:${l.lineNo}`, D(l.toInvoice))
      if (w.qty.gt(canQty(l))) throw conflict(l.kind === 'stock' && !(l.toInvoiceAhead !== undefined && !b.delivered)
        ? `${l.sku} on ${o.docNo}: only ${D(l.toInvoice).toFixed()} is delivered and not yet invoiced; you entered ${w.qty.toFixed()}. Send the delivery note for the rest first.`
        : `${l.sku} on ${o.docNo}: only ${canQty(l).toFixed()} is left to invoice; you entered ${w.qty.toFixed()}.`)
      const prior = (await tx.query(`SELECT COALESCE(sum(il.net),0) AS net, COALESCE(sum(il.vat),0) AS vat, COALESCE(sum(il.discount),0) AS disc, COALESCE(sum(il.doc_discount),0) AS doc FROM sales_invoice_line il JOIN sales_invoice v ON v.company_id=il.company_id AND v.id=il.invoice_id
                                       WHERE il.company_id=$1 AND (il.so_id=$2 OR (il.so_id IS NULL AND v.so_id=$2)) AND il.so_line_no=$3`, [p.companyId, o.id, l.lineNo])).rows[0]
      // as invoiceOrder: the last invoice for a line takes what is left of its amounts, so the invoices add up to the order
      const last = w.qty.eq(D(l.qty).minus(l.invoiced))
      const share = w.qty.div(l.qty)
      const atOrderRate = D(prior.net).minus(r2(D(l.net).mul(D(l.invoiced).div(l.qty)))).abs().lte(0.05)
      const net = last && atOrderRate ? D(l.net).minus(prior.net) : r2(D(l.net).mul(share))
      const vat = last && atOrderRate ? D(l.vat).minus(prior.vat) : r2(D(l.vat).mul(share))
      const discount = last && atOrderRate ? D(l.discount).minus(prior.disc) : r2(D(l.discount).mul(share))
      const docShare = Decimal.min(last && atOrderRate ? D(l.docDiscount).minus(prior.doc) : r2(D(l.docDiscount).mul(share)), discount)
      if (l.kind === 'stock') checkQty(w.qty, (await stockItem(tx, p.companyId, l.sku)).decimals, l.sku)
      lines.push({ soId: o.id, soLineNo: l.lineNo, sku: l.sku, description: l.description, stock: l.kind === 'stock', qty: w.qty, unitPrice: D(l.unitPrice), discount, docShare, taxCode: l.taxCode, vatRate: D(l.vatRate), net, vat, unit: unitOfRow(l), costCentre: l.costCentre ?? (oneCc ? null : o.costCentre ?? null) })
      await tx.query(`UPDATE sales_line SET invoiced_qty = invoiced_qty + $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, o.id, l.lineNo, w.qty.toFixed(4)])
    }
  }
  await setDocDiscount(tx, p.companyId, lines, b.docDiscount)
  // as invoiceOrder: each order this invoice completes brings what is left of its round-off, unless one was typed
  const roundOff = b.roundOff !== undefined ? r2(b.roundOff) : all.reduce((t, { pick, o }) =>
    o.lines.every(l => (pick.lines.find(w => w.lineNo === l.lineNo)?.qty ?? D(0)).eq(D(l.qty).minus(l.invoiced))) ? t.plus(o.roundOffLeft) : t, D(0))
  const soBy = (await tx.query<{ created_by: string | null }>('SELECT created_by FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, base.id])).rows[0]?.created_by
  const sm = await soSalesman(tx, p.companyId, base.id, b.salesmanId, p.userId)
  const refs = [...new Set(all.map(x => x.o.customerRef).filter(Boolean))].join(', ').slice(0, 60)
  const inv = await postInvoice(tx, p, { date: b.date, cust: c, wh: base.wh, branchId: base.branchId, soId: base.id, customerRef: refs, docCostCentre: oneCc ? base.costCentre : null, lines, saleType: b.saleType, salesmanId: sm, fx: [base.currency ?? null, base.fxRate ?? null], roundOff })
  for (const [k, l] of lines.entries()) if (l.stock && l.soLineNo && l.soId) {
    const out = Decimal.min(l.qty, sent.get(`${l.soId}:${l.soLineNo}`)!)
    if (out.gt(0)) await billDelivered(tx, p.companyId, l.soId, l.soLineNo, inv.id, k + 1, out, b.deliveryId)
  }
  if (b.payment) await receiveWithInvoice(tx, p, { date: b.date, customer: c, invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total, branchId: base.branchId, payment: b.payment })
  const deposits = !c.held && !b.advances?.length ? [] : await autoDeposits(tx, p, { invoiceId: inv.id, ip, picks: b.advances })
  const nos = all.map(x => x.o.docNo).join(', ')
  for (const { o, status } of all) {
    const left = (await tx.query(`SELECT COALESCE(sum(qty - invoiced_qty),0) AS left FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2`, [p.companyId, o.id])).rows[0].left
    await tx.query(`UPDATE sales_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, o.id, D(left).isZero() ? 'invoiced' : 'partly_invoiced'])
    await audit(tx, p, 'invoice', 'sales_order', o.id, { status }, { invoice: inv.docNo, withOrders: nos, total: inv.total.toFixed(2) }, ip)
  }
  await proc.event(tx, p, 'sales', 'invoice.posted', { docType: 'sales_order', docId: base.id, docNo: inv.docNo, branchId: base.branchId, makerId: soBy, title: `Invoice ${inv.docNo} posted for orders ${nos}`, body: `${p.name} invoiced ${base.customerName}: AED ${inv.total.toFixed(2)}.` })
  const v = (await readInvoice(tx, p.companyId, inv.id))!
  return { ...v, actions: await invActs(tx, p, v), journal: inv.journal, ...(deposits.length ? { deposits } : {}) }
}

export async function salesRoutes(app: FastifyInstance) {
  const db = app.db

  // ---- Quotations ----------------------------------------------------------
  const readQuote = async (tx: Tx, companyId: string, id: string) => {
    const r = await tx.query(
      `SELECT q.id, q.doc_no AS "docNo", q.doc_date AS date, q.valid_until AS "validUntil", q.customer_id AS "customerId", c.name AS "customerName", q.branch_id AS "branchId",
              q.status, q.lost_reason AS "lostReason", q.subtotal, q.vat, q.round_off AS "roundOff", ${FX_RO('q')} AS "fxRoundOff", q.total, q.notes, q.version, q.currency, q.fx_rate AS "fxRate", q.fx_total AS "fxTotal", q.wh,
              q.sent_on AS "sentOn", q.sent_via AS "sentVia", q.sent_to AS "sentTo", q.created_by AS "createdBy",
              q.accepted_by AS "acceptedBy", to_char(q.accepted_on,'YYYY-MM-DD') AS "acceptedOn", ${VERSIONS_SQL} AS versions,
              COALESCE(q.merged_into_so, (SELECT id FROM sales_order o WHERE o.company_id=q.company_id AND o.quotation_id=q.id LIMIT 1)) AS "salesOrderId"
         FROM quotation q JOIN party c ON c.company_id=q.company_id AND c.id=q.customer_id WHERE q.company_id=$1 AND q.id=$2`, [companyId, id])
    if (!r.rows[0]) return null
    return { ...r.rows[0], lines: await readLines(tx, companyId, 'q', id), declines: (await readDeclines(tx, companyId, [id])).get(id) ?? [] }
  }
  /** 21 Dec: what the customer declined on accepting, by quotation: line, quantity, value and reason. */
  const readDeclines = async (tx: Tx, companyId: string, ids: string[]) => {
    const out = new Map<string, { lineNo: number; sku: string; qty: string; value: string; reason: string; at: string }[]>()
    if (!ids.length) return out
    for (const r of (await tx.query<{ quotationId: string; lineNo: number; sku: string; qty: string; value: string; reason: string; at: string }>(
      `SELECT quotation_id AS "quotationId", line_no AS "lineNo", sku, qty, value, reason, declined_at AS at FROM quotation_decline WHERE company_id=$1 AND quotation_id = ANY($2) ORDER BY line_no`, [companyId, ids])).rows) {
      const { quotationId, ...d } = r
      out.set(quotationId, [...(out.get(quotationId) ?? []), d])
    }
    return out
  }
  /** readQuote for many quotations at once (the list with ?full=1): each one exactly as readQuote gives it. */
  const readQuoteMany = async (tx: Tx, companyId: string, ids: string[]) => {
    const out = new Map<string, Record<string, unknown> & { lines: SLine[] }>()
    if (!ids.length) return out
    const r = await tx.query(
      `SELECT q.id, q.doc_no AS "docNo", q.doc_date AS date, q.valid_until AS "validUntil", q.customer_id AS "customerId", c.name AS "customerName", q.branch_id AS "branchId",
              q.status, q.lost_reason AS "lostReason", q.subtotal, q.vat, q.round_off AS "roundOff", ${FX_RO('q')} AS "fxRoundOff", q.total, q.notes, q.version, q.currency, q.fx_rate AS "fxRate", q.fx_total AS "fxTotal", q.wh,
              q.sent_on AS "sentOn", q.sent_via AS "sentVia", q.sent_to AS "sentTo", q.created_by AS "createdBy",
              q.accepted_by AS "acceptedBy", to_char(q.accepted_on,'YYYY-MM-DD') AS "acceptedOn", ${VERSIONS_SQL} AS versions,
              COALESCE(q.merged_into_so, (SELECT id FROM sales_order o WHERE o.company_id=q.company_id AND o.quotation_id=q.id LIMIT 1)) AS "salesOrderId"
         FROM quotation q JOIN party c ON c.company_id=q.company_id AND c.id=q.customer_id WHERE q.company_id=$1 AND q.id = ANY($2)`, [companyId, ids])
    const lines = await readLinesMany(tx, companyId, 'q', ids)
    const decl = await readDeclines(tx, companyId, ids)
    for (const row of r.rows) out.set(row.id, { ...row, lines: lines.get(row.id) ?? [], declines: decl.get(row.id) ?? [] })
    return out
  }
  /** BRD 20 Dec (BR-104, BR-107): Draft → Submit → Ready to send → Sent (email, WhatsApp or marked as sent) → accepted or lost.
   *  A draft is edited or submitted (or deleted); a submitted quotation can be sent, edited, turned into a sales order while
   *  valid, or marked lost. Accepted and lost quotations have no next step. */
  const quoteActions = (p: Principal, q: { status: string; branchId: string; validUntil: string }) => {
    if (!can(p, 'sales', 'create') || !canBranch(p, q.branchId)) return []
    if (q.status === 'draft') return ['edit', 'submit']
    if (q.status === 'ready' || q.status === 'sent') return ['edit', 'send', ...(q.validUntil >= today() ? ['convert'] : []), 'lost', ...(canRevise(q) ? ['revise'] : [])]
    return []
  }

  /** 21 Dec: lost sales from quotations: lines the customer declined on accepting, by reason, with the detail. */
  app.get('/quotations/declined', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ from: dateStr.optional(), to: dateStr.optional() }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const rows = (await cq(db, p.companyId,
      `SELECT d.quotation_id AS "quotationId", x.doc_no AS "docNo", c.name AS "customerName", d.line_no AS "lineNo", d.sku, i.name AS "itemName", d.qty, d.value, d.reason,
              to_char(d.declined_at AT TIME ZONE 'Asia/Dubai', 'YYYY-MM-DD') AS date
         FROM quotation_decline d JOIN quotation x ON x.company_id=d.company_id AND x.id=d.quotation_id
         JOIN party c ON c.company_id=x.company_id AND c.id=x.customer_id LEFT JOIN item i ON i.company_id=d.company_id AND i.sku=d.sku
        WHERE d.company_id=$1 AND ($2::text[] IS NULL OR x.branch_id = ANY($2))
          AND ($3::date IS NULL OR (d.declined_at AT TIME ZONE 'Asia/Dubai')::date >= $3) AND ($4::date IS NULL OR (d.declined_at AT TIME ZONE 'Asia/Dubai')::date <= $4)
        ORDER BY d.declined_at DESC, x.doc_no, d.line_no LIMIT 1000`, [p.companyId, branches, q.from ?? null, q.to ?? null])).rows as { reason: string; value: string }[]
    const by = new Map<string, { reason: string; lines: number; value: Decimal }>()
    for (const r of rows) { const k = r.reason.trim().toLowerCase(); const e = by.get(k) ?? { reason: r.reason.trim(), lines: 0, value: D(0) }; e.lines++; e.value = e.value.plus(D(r.value)); by.set(k, e) }
    return { rows, byReason: [...by.values()].sort((a, b) => b.value.cmp(a.value)).map(e => ({ reason: e.reason, lines: e.lines, value: e.value.toFixed(2) })) }
  })
  app.get('/quotations', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ full: z.string().optional(), ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const rows = (await cq(db, p.companyId,
      `SELECT q.id, q.doc_no AS "docNo", q.doc_date AS date, q.valid_until AS "validUntil", c.name AS "customerName", q.status, q.total
         FROM quotation q JOIN party c ON c.company_id=q.company_id AND c.id=q.customer_id
        WHERE q.company_id=$1 AND ($2::text[] IS NULL OR q.branch_id = ANY($2)) AND ($3::text[] IS NULL OR q.id = ANY($3)) ORDER BY q.doc_date DESC, q.doc_no DESC LIMIT 500`, [p.companyId, branches, q.ids ?? null])).rows
    // ?full=1: every listed document with its lines and next steps in one answer, read in one transaction, so sign-in
    // makes one request instead of one per document (UAT 8 Dec: hundreds of calls at ~2 s each kept "Loading your books")
    if (q.full !== '1') return rows
    return withCompany(db, p.companyId, async tx => {
      const out: object[] = []
      const docs = await readQuoteMany(tx, p.companyId, rows.map(r => r.id))
      for (const r of rows) { const o = docs.get(r.id) as Awaited<ReturnType<typeof readQuote>>; if (o) out.push({ ...r, ...o, actions: quoteActions(p, o) }) }
      return [...await proc.decorate(tx, p, 'quotation', out as { id: string; actions: string[] }[])]
    })
  })
  app.get('/quotations/:id', async req => {
    const p = me(req)
    requireSalesView(p)
    return withCompany(db, p.companyId, async tx => {
      const q = await readQuote(tx, p.companyId, (req.params as { id: string }).id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
      return proc.decorateOne(tx, p, 'quotation', { ...q, actions: quoteActions(p, q) })
    })
  })
  app.post('/quotations', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot raise quotations.')
    const b = QuoteIn.parse(req.body)
    requireBranch(p, b.branchId)
    const saved = await withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ id: string; name: string; active: boolean; vat_treatment: string; currency: string }>(`SELECT id, name, active, vat_treatment, currency FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])
      const c = r.rows[0]
      if (!c || !c.active) throw notFound('Customer')
      const deal = b.dealId && !b.revises ? await dealToQuote(tx, p, b.dealId, c.id) : null
      const rev = b.revises ? await versionToRevise(tx, p, b.revises, c.id) : null
      // the ship-from warehouse, when given, must be one of the quotation's branch
      if (b.wh && (await warehouse(tx, p.companyId, b.wh)).branchId !== b.branchId) throw badRequest('The warehouse is not in the quotation\'s branch.')
      await proc.requireStep(tx, p, 'sales', 'quotation', b.branchId)
      await proc.requireFields(tx, p, 'sales', 'quotation', b.branchId, { notes: b.notes })
      b.fx = await withPartyCurrency(tx, p.companyId, b.fx, c.currency, b.date)
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0], await sourceCurrency(tx, p.companyId, b.revises ? ['quotation', b.revises] : b.dealId ? ['deal', b.dealId] : null))
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      const id = randomUUID()
      const docNo = rev?.docNo ?? await proc.docNo(tx, p, 'sales', 'QT', b.date, b.branchId)
      await tx.query(`INSERT INTO quotation (company_id, id, doc_no, doc_date, valid_until, customer_id, branch_id, notes, created_by, wh, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, docNo, b.date, addDays(b.date, b.validDays), c.id, b.branchId, b.notes, p.userId, b.wh ?? null, b.draft ? 'draft' : 'ready'])
      await writeLines(tx, p.companyId, 'q', id, priced)
      await tagFx(tx, 'quotation', p.companyId, id, fxc, priced.fxTotal, priced.fxRoundOff)
      await audit(tx, p, 'create', 'quotation', id, null, { docNo, customerId: c.id, total: priced.total.toFixed(2) }, req.ip)
      await proc.pin(tx, p, 'quotation', id, b.branchId)
      if (deal) await dealQuoted(tx, p, deal, { id, docNo }, req.ip)
      if (rev) {
        await proc.cancelPending(tx, p, 'quotation', rev.old.id, 'a new version was made', req.ip)
        await versionMade(tx, p, rev, { id, docNo }, req.ip)
      }
      const q = (await readQuote(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'quotation', { ...q, actions: quoteActions(p, q) })
    })
    return !b.draft ? saved : afterDraftSave(app, req, { flow: 'sales', step: 'quotation', branchId: b.branchId, saved, submit: `/api/quotations/${saved.id}/submit` })
  })
  /** BRD 20 Dec (BR-104): a draft quotation is submitted. It is then ready to send to the customer. */
  app.post('/quotations/:id/submit', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot raise quotations.')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const q = await readQuote(tx, p.companyId, id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
      await requireApproved(tx, p.companyId, 'quotation', [id])
      await proc.requireFields(tx, p, 'sales', 'quotation', q.branchId, { notes: q.notes })
      const r = await tx.query(`UPDATE quotation SET status='ready', version=version+1 WHERE company_id=$1 AND id=$2 AND status='draft'`, [p.companyId, id])
      if (!r.rowCount) throw conflict(`This quotation is already ${q.status === 'ready' ? 'submitted' : q.status}.`)
      await audit(tx, p, 'submit', 'quotation', id, { status: 'draft' }, { status: 'ready' }, req.ip)
      const o = (await readQuote(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'quotation', { ...o, actions: quoteActions(p, o) })
    })
  })

  /** BRD 20 Dec (BR-107): the quotation went to the customer: sent from PROfixs by email or WhatsApp, or marked as sent by
   *  hand (delivered, phoned, other). It is Sent from then on; sending again keeps it Sent and adds to its history. */
  app.post('/quotations/:id/sent', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot send quotations.')
    const id = (req.params as { id: string }).id
    const b = z.object({ via: z.enum(['email', 'whatsapp', 'hand', 'phone', 'other']), to: z.string().trim().max(200).default(''), date: docDate.optional(), note: z.string().trim().max(300).default('') }).parse(req.body)
    const on = b.date ?? today()
    if (on > today()) throw badRequest('The date sent cannot be in the future.')
    return withCompany(db, p.companyId, async tx => {
      const q = await readQuote(tx, p.companyId, id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
      if (q.status === 'draft') throw conflict('Submit the quotation before sending it.')
      await requireApproved(tx, p.companyId, 'quotation', [id])
      const r = await tx.query(`UPDATE quotation SET status='sent', sent_on=$3, sent_via=$4, sent_to=$5 WHERE company_id=$1 AND id=$2 AND status IN ('ready','sent')`,
        [p.companyId, id, on, b.via, b.to || null])
      if (!r.rowCount) throw conflict(`This quotation is already ${q.status}.`)
      await audit(tx, p, 'sent', 'quotation', id, { status: q.status }, { status: 'sent', via: b.via, ...(b.to ? { to: b.to } : {}), date: on, ...(b.note ? { note: b.note } : {}) }, req.ip)
      const o = (await readQuote(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'quotation', { ...o, actions: quoteActions(p, o) })
    })
  })

  /** BRD 20 Dec (BR-105): change a quotation that is not yet accepted or lost: lines, prices, ship-from store, dates and
   *  notes. The customer and branch stay. A Sent quotation that is changed is Ready to send again, so the customer gets
   *  the new one; a draft stays a draft. The change (before and after) is in its history. */
  app.put('/quotations/:id', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot change quotations.')
    const id = (req.params as { id: string }).id
    const b = QuoteIn.omit({ draft: true, dealId: true, revises: true }).extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await readQuote(tx, p.companyId, id)
      if (!before || !canBranch(p, before.branchId)) throw notFound('Quotation')
      if (!['draft', 'ready', 'sent'].includes(before.status)) throw conflict(`${anItsStatus(before.status === 'lost' ? 'declined' : before.status, 'quotation')} cannot be changed.`)
      if (b.customerId !== before.customerId) throw badRequest('The customer of a quotation cannot be changed. Make a new quotation for the other customer.')
      if (b.branchId !== before.branchId) throw badRequest('The branch of a quotation cannot be changed.')
      const r0 = await tx.query<{ id: string; name: string; active: boolean; vat_treatment: string; currency: string }>(`SELECT id, name, active, vat_treatment, currency FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])
      const c = r0.rows[0]
      if (!c) throw notFound('Customer')
      if (b.wh && (await warehouse(tx, p.companyId, b.wh)).branchId !== b.branchId) throw badRequest('The warehouse is not in the quotation\'s branch.')
      await proc.requireFields(tx, p, 'sales', 'quotation', b.branchId, { notes: b.notes })
      // a changed quotation is a different offer: an approval asked for or given on the old one no longer counts
      await proc.cancelPending(tx, p, 'quotation', id, 'the quotation was changed', req.ip)
      b.fx = await withPartyCurrency(tx, p.companyId, b.fx, c.currency, b.date)
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0], before.currency ?? null)
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      const status = before.status === 'draft' ? 'draft' : 'ready'
      const r = await tx.query(`UPDATE quotation SET doc_date=$3, valid_until=$4, notes=$5, wh=$6, status=$7, version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('draft','ready','sent') AND version=$8`,
        [p.companyId, id, b.date, addDays(b.date, b.validDays), b.notes, b.wh ?? null, status, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this quotation after you opened it. Reload and try again.')
      await tx.query(`DELETE FROM sales_line WHERE company_id=$1 AND doc_kind='q' AND doc_id=$2`, [p.companyId, id])
      await writeLines(tx, p.companyId, 'q', id, priced)
      await tx.query('UPDATE quotation SET currency=$3, fx_rate=$4, fx_total=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, fxc[0], fxc[1], fxc[0] && priced.fxTotal ? priced.fxTotal.toFixed(4) : null])
      await audit(tx, p, 'update', 'quotation', id, { status: before.status, validUntil: String(before.validUntil).slice(0, 10), total: before.total, lines: (before.lines as { sku: string; qty: string; unitPrice: string; discount: string }[]).map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount })) },
        { status, validUntil: addDays(b.date, b.validDays), total: priced.total.toFixed(2), lines: priced.lines.map(l => ({ sku: l.sku, qty: l.qty.toFixed(4), unitPrice: l.unitPrice.toFixed(4), discount: l.discount.toFixed(2) })) }, req.ip)
      const o = (await readQuote(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'quotation', { ...o, actions: quoteActions(p, o) })
    })
  })
  app.post('/quotations/:id/lost', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden()
    const id = (req.params as { id: string }).id
    const b = z.object({ reason: z.string().trim().min(1).max(300) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const q = await readQuote(tx, p.companyId, id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
      const r = await tx.query(`UPDATE quotation SET status='lost', lost_reason=$3, version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('ready','sent')`, [p.companyId, id, b.reason])
      if (!r.rowCount) throw conflict(`This quotation is already ${q.status}.`)
      await proc.cancelPending(tx, p, 'quotation', id, 'the quotation was marked lost', req.ip)
      await audit(tx, p, 'lost', 'quotation', id, { status: q.status }, { status: 'lost', reason: b.reason }, req.ip)
      return { ok: true }
    })
  })
  /** Turn an accepted quotation into a draft sales order with the same lines and prices. */
  app.post('/quotations/:id/convert', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden()
    const id = (req.params as { id: string }).id
    // lines: the order as edited on accepting (quantities, prices and descriptions changed, lines added or left out, 9 Dec);
    // without them the order copies the quotation. The quotation itself is never changed.
    const b = z.object({ wh: z.string().min(1).optional(), customerRef: z.string().max(60).default(''), lines: z.array(LineIn).min(1).max(500).optional(), docDiscount: DocDiscountIn, roundOff: RoundOffIn, notes: z.string().max(1000).default(''),
      salesmanId: z.string().min(1).nullable().optional(), costCentre: CostCentreIn, draft: z.boolean().optional(), buyShort: BuyShortIn.optional(), ...BuyFields,
      // CRM stage 1: who at the customer said yes and when, if the user noted it
      acceptedBy: z.string().trim().max(120).default(''), acceptedOn: docDate.optional(),
      // 21 Dec (client): lines the customer declined, in full or in part, with the reason; the order is made from the rest
      declines: z.array(z.object({ lineNo: z.number().int().positive(), qty: z.coerce.number().positive(), reason: z.string().trim().min(3, 'Say why the customer declined (at least 3 characters).').max(300) })).max(500).default([]) }).parse(req.body)
    if (b.acceptedOn && b.acceptedOn > today()) throw badRequest('The date the customer accepted cannot be in the future.')
    const saved = await withCompany(db, p.companyId, async tx => {
      const q = await readQuote(tx, p.companyId, id)
      if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
      if (q.status === 'revised') throw conflict('A newer version of this quotation was made. Accept that one instead.')
      if (q.validUntil < today()) throw conflict('This quotation has expired. Raise a new one with current prices.')
      // Process Setup: a quotation held for approval (discount, margin, amount…) is accepted only once approved
      if (q.status === 'draft') throw conflict('Submit the quotation first.')
      if (q.status === 'ready' || q.status === 'sent') await proc.assertGate(tx, p, 'quotation', id)
      const qSnap = await proc.snapshotOf(tx, p.companyId, 'quotation', id)
      const qDef = await proc.docDef(tx, p.companyId, 'quotation', id)
      await proc.requireFields(tx, p, 'sales', 'sales_order', q.branchId, { customerRef: b.customerRef, notes: b.notes || 'from quotation' }, qDef)
      const claim = await tx.query(`UPDATE quotation SET status='accepted', version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('ready','sent')`, [p.companyId, id])
      if (!claim.rowCount) throw conflict(`This quotation is already ${q.status}.`)
      if (b.acceptedBy || b.acceptedOn) await tx.query('UPDATE quotation SET accepted_by=$3, accepted_on=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.acceptedBy || null, b.acceptedOn ?? null])
      const c = await customer(tx, p.companyId, q.customerId, 'finish')
      refuseFrozen(c)
      // ships from the warehouse quoted (UAT review F03); another only when the user picks it on accepting
      const whId = b.wh ?? q.wh
      if (!whId) throw badRequest('Choose the warehouse to ship from.')
      const w = await warehouse(tx, p.companyId, whId)
      requireBranch(p, w.branchId)
      // declined lines: each a line of this quotation, at most its quantity; not every line in full (that is a lost quotation)
      const declined = new Map<number, { qty: Decimal; reason: string; line: SLine }>()
      for (const d of b.declines) {
        const line = (q.lines as SLine[]).find(l => l.lineNo === d.lineNo)
        if (!line) throw badRequest(`Line ${d.lineNo} is not on this quotation.`)
        if (declined.has(d.lineNo)) throw badRequest(`Line ${d.lineNo} is declined twice.`)
        const qty = D(d.qty)
        if (qty.gt(D(line.qty))) throw badRequest(`${line.sku}: the declined quantity (${qty.toFixed()}) is more than quoted (${D(line.qty).toFixed()}).`)
        declined.set(d.lineNo, { qty, reason: d.reason, line })
      }
      const left = (q.lines as SLine[]).map(l => ({ l, qty: D(l.qty).minus(declined.get(l.lineNo)?.qty ?? 0) })).filter(x => x.qty.gt(0))
      if (!left.length) throw badRequest('Every line is declined. Mark the quotation as lost instead.')
      // the order takes the quotation's round-off with it while nothing was changed or declined; else only the one typed
      const asQuoted = !b.lines && !declined.size && b.roundOff === undefined
      const part = (v: Decimal, { l, qty }: { l: SLine; qty: Decimal }) => v.mul(qty).div(D(l.qty)).toDecimalPlaces(2)
      await checkCostCentres(tx, p.companyId, b)
      const priced = b.lines ? await priceLines(tx, p, c, b.lines, b.docDiscount, undefined, false, 2, b.roundOff)
        : await priceLines(tx, p, c, left.map(x => { const { l, qty } = x, whole = part(D(l.discount), x), share = D(l.docDiscount ?? 0).isZero() ? null : Decimal.min(part(D(l.docDiscount), x), whole)
          return { sku: l.sku, description: l.description, qty, unitPrice: D(l.unitPrice), discount: share ? whole.minus(share) : whole, ...(share ? { docShare: share } : {}), carried: true, taxCode: l.taxCode, ...(l.uomMix ? { mix: true } : l.uom ? { uom: l.uom } : {}) } }),
        undefined, undefined, false, 2, asQuoted ? D(q.roundOff) : b.roundOff)
      for (const [lineNo, d] of declined) await tx.query(`INSERT INTO quotation_decline (company_id, quotation_id, line_no, sku, qty, value, reason, declined_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (company_id, quotation_id, line_no) DO UPDATE SET qty=$5, value=$6, reason=$7, declined_by=$8, declined_at=now()`,
        [p.companyId, id, lineNo, d.line.sku, d.qty.toFixed(4), D(d.line.net).mul(d.qty).div(D(d.line.qty)).toFixed(2), d.reason, p.userId])
      const soId = randomUUID()
      const docNo = await proc.docNo(tx, p, 'sales', 'SO', today(), w.branchId)
      // round 8: the salesman (or none) chosen on accepting stays with the order and goes on its invoice
      const sm = b.salesmanId ? await salesman(tx, p.companyId, b.salesmanId) : null
      await tx.query(`INSERT INTO sales_order (company_id, id, doc_no, doc_date, customer_id, wh, branch_id, quotation_id, customer_ref, created_by, notes, salesman_id, salesman_set, cost_centre) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, soId, docNo, today(), c.id, w.id, w.branchId, id, b.customerRef, p.userId, b.notes, sm, b.salesmanId !== undefined, b.costCentre])
      await writeLines(tx, p.companyId, 'so', soId, priced)
      await tagFx(tx, 'sales_order', p.companyId, soId, [q.currency ?? null, q.fxRate ?? null], !b.lines && q.fxTotal && priced.total.eq(q.total) ? D(q.fxTotal) : null, asQuoted && q.fxRoundOff ? D(q.fxRoundOff) : null)
      await audit(tx, p, 'convert', 'quotation', id, { status: q.status }, { status: 'accepted', salesOrder: docNo, ...(b.acceptedBy ? { acceptedBy: b.acceptedBy } : {}), ...(b.acceptedOn ? { acceptedOn: b.acceptedOn } : {}), ...(b.lines ? { edited: true } : {}), ...(declined.size ? { declined: [...declined.values()].map(d => ({ sku: d.line.sku, qty: d.qty.toFixed(), reason: d.reason })) } : {}) }, req.ip)
      // the order's own trail starts with its creation, at the time it happened (its history no longer falls back to the
      // order date, which after midnight in Dubai sorted after the later steps)
      await audit(tx, p, 'create', 'sales_order', soId, null, { docNo, customerId: c.id, total: priced.total.toFixed(2) }, req.ip)
      await dealsWonBy(tx, p, [id], { id: soId, docNo }, req.ip)
      // the order follows the setup its quotation started with
      await proc.pin(tx, p, 'sales_order', soId, w.branchId, { snapshotId: qSnap })
      await proc.event(tx, p, 'sales', 'quotation.accepted', { docType: 'quotation', docId: id, docNo: q.docNo, branchId: q.branchId, title: `Quotation ${q.docNo} accepted`, body: `${p.name} accepted ${q.docNo} for ${c.name}: sales order ${docNo}.` })
      const bought = await buyWith(tx, p, soId, b, req.ip)
      const o = (await readSO(tx, p.companyId, soId))!
      return proc.decorateOne(tx, p, 'sales_order', { ...o, ...bought, actions: soActions(p, o) })
    })
    // 21 Dec: the order made on accepting is a draft; where Process Setup switches the order's draft off, it is submitted too
    if (!b.draft) return saved
    const kept = await afterDraftSave(app, req, { flow: 'sales', step: 'sales_order', branchId: saved.branchId, saved, submit: `/api/sales-orders/${saved.id}/confirm`, read: `/api/sales-orders/${saved.id}`, gate: 'sales_order' })
    return { ...kept, ...('bought' in saved ? { bought: saved.bought } : {}) }
  })

  /**
   * Several quotations of one customer into one sales order (14 Dec, combine pending documents). The quotations go
   * together only when they are for the same customer and branch, in the same currency and rate, still open (draft) and
   * not expired. Each one is marked accepted and points to the order; the order names the first one as its quotation,
   * as an order from one quotation does. lines: the order as edited before saving; without them the order copies every
   * quotation's lines, in the order the quotations were listed.
   */
  app.post('/quotations/convert-many', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden()
    const b = z.object({ ids: z.array(z.string().min(1)).min(2).max(30), wh: z.string().min(1).optional(), customerRef: z.string().max(60).default(''),
      lines: z.array(LineIn).min(1).max(500).optional(), docDiscount: DocDiscountIn, roundOff: RoundOffIn, notes: z.string().max(1000).default(''), salesmanId: z.string().min(1).nullable().optional(), costCentre: CostCentreIn }).parse(req.body)
    if (new Set(b.ids).size !== b.ids.length) throw badRequest('A quotation is listed twice.')
    return withCompany(db, p.companyId, async tx => {
      type Q = NonNullable<Awaited<ReturnType<typeof readQuote>>>
      const qs: Q[] = []
      // locked in a fixed order (by id), so two people combining overlapping quotations wait for each other
      for (const id of [...b.ids].sort()) {
        await tx.query('SELECT 1 FROM quotation WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
        const q = await readQuote(tx, p.companyId, id)
        if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
        if (q.status === 'draft') throw conflict(`Submit quotation ${q.docNo} first.`)
        if (q.status !== 'ready' && q.status !== 'sent') throw conflict(`Quotation ${q.docNo} is already ${q.status}.`)
        if (q.validUntil < today()) throw conflict(`Quotation ${q.docNo} has expired. Raise a new one with current prices.`)
        await proc.assertGate(tx, p, 'quotation', id)
        qs.push(q)
      }
      qs.sort((x, y) => b.ids.indexOf(x.id) - b.ids.indexOf(y.id))
      const first = qs[0]!
      for (const q of qs.slice(1)) {
        if (q.customerId !== first.customerId) throw badRequest(`Quotation ${q.docNo} is for ${q.customerName}, not ${first.customerName}. Only one customer's quotations go together.`)
        if (q.branchId !== first.branchId) throw badRequest(`Quotation ${q.docNo} is for another branch than ${first.docNo}.`)
        if ((q.currency ?? '') !== (first.currency ?? '') || (q.currency && String(q.fxRate) !== String(first.fxRate))) throw badRequest(`Quotation ${q.docNo} is in another currency or rate than ${first.docNo}.`)
      }
      const qSnap = await proc.snapshotOf(tx, p.companyId, 'quotation', first.id)
      const qDef = await proc.docDef(tx, p.companyId, 'quotation', first.id)
      await proc.requireFields(tx, p, 'sales', 'sales_order', first.branchId, { customerRef: b.customerRef, notes: b.notes || 'from quotations' }, qDef)
      const c = await customer(tx, p.companyId, first.customerId, 'finish')
      refuseFrozen(c)
      const whId = b.wh ?? first.wh ?? qs.find(q => q.wh)?.wh
      if (!whId) throw badRequest('Choose the warehouse to ship from.')
      const w = await warehouse(tx, p.companyId, whId)
      if (w.branchId !== first.branchId) throw badRequest(`${w.name} is not in the quotations' branch.`)
      requireBranch(p, w.branchId)
      const asQuoted = !b.lines && b.roundOff === undefined && b.docDiscount === undefined
      // a discount typed on the order takes the place of the quotations' own
      const own = (l: LineInT): LineInT => b.docDiscount === undefined ? { ...l, carried: true } : { ...l, carried: true, discount: D(l.discount).minus(l.docShare ?? 0), docShare: undefined }
      await checkCostCentres(tx, p.companyId, b)
      const priced = b.lines ? await priceLines(tx, p, c, b.lines, b.docDiscount, undefined, false, 2, b.roundOff)
        : await priceLines(tx, p, c, mergeQuoteLines(qs).map(own), b.docDiscount, undefined, false, 2, b.roundOff ?? qs.reduce((t, q) => t.plus(D(q.roundOff)), D(0)))
      const soId = randomUUID()
      const docNo = await proc.docNo(tx, p, 'sales', 'SO', today(), w.branchId)
      const nos = qs.map(q => q.docNo).join(', ')
      const sm = b.salesmanId ? await salesman(tx, p.companyId, b.salesmanId) : null
      await tx.query(`INSERT INTO sales_order (company_id, id, doc_no, doc_date, customer_id, wh, branch_id, quotation_id, customer_ref, created_by, notes, salesman_id, salesman_set, cost_centre) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, soId, docNo, today(), c.id, w.id, w.branchId, first.id, b.customerRef, p.userId, b.notes || `From quotations ${nos}`.slice(0, 1000), sm, b.salesmanId !== undefined, b.costCentre])
      await writeLines(tx, p.companyId, 'so', soId, priced)
      const fxSum = !b.lines && first.currency && qs.every(q => q.fxTotal) ? qs.reduce((t, q) => t.plus(D(q.fxTotal)), D(0)) : null
      const sumTotal = qs.reduce((t, q) => t.plus(D(q.total)), D(0))
      await tagFx(tx, 'sales_order', p.companyId, soId, [first.currency ?? null, first.fxRate ?? null], fxSum && priced.total.eq(sumTotal) ? fxSum : null, asQuoted && first.currency ? qs.reduce((t, q) => t.plus(D(q.fxRoundOff)), D(0)) : null)
      for (const q of qs) {
        await tx.query(`UPDATE quotation SET status='accepted', merged_into_so=$3, version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('ready','sent')`, [p.companyId, q.id, soId])
        await audit(tx, p, 'convert', 'quotation', q.id, { status: q.status }, { status: 'accepted', salesOrder: docNo, withQuotations: nos, ...(b.lines ? { edited: true } : {}) }, req.ip)
      }
      await audit(tx, p, 'create', 'sales_order', soId, null, { docNo, customerId: c.id, total: priced.total.toFixed(2), fromQuotations: nos }, req.ip)
      await dealsWonBy(tx, p, qs.map(q => q.id), { id: soId, docNo }, req.ip)
      await proc.pin(tx, p, 'sales_order', soId, w.branchId, { snapshotId: qSnap })
      await proc.event(tx, p, 'sales', 'quotation.accepted', { docType: 'quotation', docId: first.id, docNo: first.docNo, branchId: first.branchId, title: `Quotations ${nos} accepted`, body: `${p.name} accepted ${nos} for ${c.name}: one sales order ${docNo}.` })
      const o = (await readSO(tx, p.companyId, soId))!
      return proc.decorateOne(tx, p, 'sales_order', { ...o, actions: soActions(p, o) })
    })
  })

  // ---- Sales orders --------------------------------------------------------
  app.get('/sales-orders', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ status: z.string().optional(), customerId: z.string().optional(), full: z.string().optional(), ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const rows = (await cq(db, p.companyId,
      `SELECT o.id, o.doc_no AS "docNo", o.doc_date AS date, c.name AS "customerName", o.customer_id AS "customerId", w.name AS "whName", o.status, o.credit_held AS "creditHeld", o.total
         FROM sales_order o JOIN party c ON c.company_id=o.company_id AND c.id=o.customer_id JOIN warehouse w ON w.company_id=o.company_id AND w.id=o.wh
        WHERE o.company_id=$1 AND ($2::text IS NULL OR o.status=$2) AND ($3::text IS NULL OR o.customer_id=$3) AND ($4::text[] IS NULL OR o.branch_id = ANY($4)) AND ($5::text[] IS NULL OR o.id = ANY($5))
        ORDER BY o.doc_date DESC, o.doc_no DESC LIMIT 500`, [p.companyId, q.status ?? null, q.customerId ?? null, branches, q.ids ?? null])).rows
    // ?full=1: every listed document with its lines and next steps in one answer, read in one transaction, so sign-in
    // makes one request instead of one per document (UAT 8 Dec: hundreds of calls at ~2 s each kept "Loading your books")
    if (q.full !== '1') return rows
    return withCompany(db, p.companyId, async tx => {
      const out: object[] = []
      const docs = await readSOMany(tx, p.companyId, rows.map(r => r.id))
      for (const r of rows) { const o = docs.get(r.id); if (o) out.push({ ...r, ...o, actions: soActions(p, o) }) }
      return [...await proc.decorate(tx, p, 'sales_order', out as { id: string; actions: string[] }[])]
    })
  })
  app.get('/sales-orders/:id', async req => {
    const p = me(req)
    requireSalesView(p)
    return withCompany(db, p.companyId, async tx => {
      const o = await readSO(tx, p.companyId, (req.params as { id: string }).id)
      if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
      const invoices = (await tx.query(`SELECT id, doc_no AS "docNo", doc_date AS date, total FROM sales_invoice v WHERE company_id=$1 AND (so_id=$2 OR EXISTS (SELECT 1 FROM sales_invoice_line il WHERE il.company_id=v.company_id AND il.invoice_id=v.id AND il.so_id=$2)) ORDER BY doc_no`, [p.companyId, o.id])).rows
      return proc.decorateOne(tx, p, 'sales_order', { ...o, invoices, actions: soActions(p, o) })
    })
  })
  app.post('/sales-orders', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot raise sales orders.')
    const b = SOIn.parse(req.body)
    const saved = await withCompany(db, p.companyId, async tx => {
      const c = await customer(tx, p.companyId, b.customerId)
      refuseFrozen(c)
      b.fx = await withPartyCurrency(tx, p.companyId, b.fx, c.currency, b.date, c.base)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0])
      await checkCostCentres(tx, p.companyId, b)
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      // Process Setup: where a quotation is mandatory, an order starts from an accepted quotation (unless a skip allows it)
      await proc.requirePrior(tx, p, 'sales', 'quotation', w.branchId, 'raise the quotation first and accept it to make the sales order', () => saleFacts(tx, p.companyId, priced))
      await proc.requireFields(tx, p, 'sales', 'sales_order', w.branchId, { customerRef: b.customerRef, notes: b.notes })
      const id = randomUUID()
      const docNo = await proc.docNo(tx, p, 'sales', 'SO', b.date, w.branchId)
      const sm = b.salesmanId ? await salesman(tx, p.companyId, b.salesmanId) : null
      await tx.query(`INSERT INTO sales_order (company_id, id, doc_no, doc_date, customer_id, wh, branch_id, customer_ref, notes, created_by, salesman_id, salesman_set, cost_centre) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [p.companyId, id, docNo, b.date, c.id, w.id, w.branchId, b.customerRef, b.notes, p.userId, sm, b.salesmanId !== undefined, b.costCentre])
      await writeLines(tx, p.companyId, 'so', id, priced)
      await tagFx(tx, 'sales_order', p.companyId, id, fxc, priced.fxTotal, priced.fxRoundOff)
      await audit(tx, p, 'create', 'sales_order', id, null, { docNo, customerId: c.id, total: priced.total.toFixed(2) }, req.ip)
      await proc.pin(tx, p, 'sales_order', id, w.branchId)
      const bought = await buyWith(tx, p, id, b, req.ip)
      const o = (await readSO(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'sales_order', { ...o, ...bought, actions: soActions(p, o) })
    })
    if (!b.draft) return saved
    const kept = await afterDraftSave(app, req, { flow: 'sales', step: 'sales_order', branchId: saved.branchId, saved, submit: `/api/sales-orders/${saved.id}/confirm`, read: `/api/sales-orders/${saved.id}`, gate: 'sales_order' })
    return { ...kept, ...('bought' in saved ? { bought: saved.bought } : {}) }
  })
  app.put('/sales-orders/:id', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden()
    const id = (req.params as { id: string }).id
    const b = SOIn.extend({ version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await readSO(tx, p.companyId, id)
      if (!before || !canBranch(p, before.branchId)) throw notFound('Sales order')
      if (before.status !== 'draft') throw conflict('Only a draft order can be edited.')
      const c = await customer(tx, p.companyId, b.customerId, b.customerId === before.customerId && 'finish')
      if (b.customerId !== before.customerId) refuseFrozen(c)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      await proc.requireFields(tx, p, 'sales', 'sales_order', w.branchId, { customerRef: b.customerRef, notes: b.notes }, await proc.docDef(tx, p.companyId, 'sales_order', id))
      // a changed order is a different order: an approval asked for or given on the old one no longer counts
      await proc.cancelPending(tx, p, 'sales_order', id, 'the order was changed', req.ip)
      // a change sent without a currency keeps the order's own currency and rate (25 Dec: it turned the order into AED);
      // one sent is checked, unless the order is already in it
      const fxc = !b.fx && c.id === before.customerId ? [before.currency ?? null, before.fxRate ?? null] as [string | null, string | null] : await fxCols(tx, p.companyId, b.fx)
      if (b.fx) await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0], c.id === before.customerId ? before.currency ?? null : undefined)
      await checkCostCentres(tx, p.companyId, b, before)
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      const keep = await keepSources(tx, p.companyId, id)
      const r = await tx.query(`UPDATE sales_order SET doc_date=$3, customer_id=$4, wh=$5, branch_id=$6, customer_ref=$7, notes=$8, cost_centre=$10, version=version+1 WHERE company_id=$1 AND id=$2 AND status='draft' AND version=$9`,
        [p.companyId, id, b.date, c.id, w.id, w.branchId, b.customerRef, b.notes, b.version, b.costCentre])
      if (!r.rowCount) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
      // round 8: a salesman (or none) sent with the change replaces the order's; left out, it stays as it was
      if (b.salesmanId !== undefined) await tx.query('UPDATE sales_order SET salesman_id=$3, salesman_set=true WHERE company_id=$1 AND id=$2', [p.companyId, id, b.salesmanId ? (b.salesmanId === before.salesmanId ? b.salesmanId : await salesman(tx, p.companyId, b.salesmanId)) : null])
      await tx.query(`DELETE FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2`, [p.companyId, id])
      await writeLines(tx, p.companyId, 'so', id, priced)
      await keep()
      await tx.query('UPDATE sales_order SET currency=$3, fx_rate=$4, fx_total=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, fxc[0], fxc[1], fxc[0] && priced.fxTotal ? priced.fxTotal.toFixed(4) : null])
      { const { deliveries: _d, ...was } = before; void _d; await audit(tx, p, 'update', 'sales_order', id, was, b, req.ip) }
      const o = (await readSO(tx, p.companyId, id))!
      return proc.decorateOne(tx, p, 'sales_order', { ...o, actions: soActions(p, o) })
    })
  })

  /**
   * Confirm: checks the credit limit, then reserves stock in the order's warehouse (as much as is
   * available; the rest waits). Reserved stock cannot be transferred or sold to someone else.
   */
  /** Confirm a draft order: the credit check, then stock reserved (as much as is free). Shared by Confirm and by Change order. */
  async function confirmOrder(tx: Tx, p: Principal, id: string, body: { riskReason?: string; release?: string; /** a confirmed order changed to the same amount or less is not a new sale */ notMore?: boolean }, ip?: string) {
      const o = await readSO(tx, p.companyId, id)
      if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
      // Process Setup: an order held for approval is confirmed only once approved (checked here, on the server, whatever the screen shows)
      const gate = o.status === 'draft' ? await proc.assertGate(tx, p, 'sales_order', id) : { approved: false, creditApproved: false }
      const creditMode = (await proc.docDef(tx, p.companyId, 'sales_order', id))?.rules.creditLimit ?? 'block'
      const claim = await tx.query(`UPDATE sales_order SET status='confirmed', credit_held=false, version=version+1 WHERE company_id=$1 AND id=$2 AND status='draft'`, [p.companyId, id])
      if (!claim.rowCount) throw conflict(`This order is already ${o.status.replace('_', ' ')}.`)
      const c = await customer(tx, p.companyId, o.customerId, 'finish'), warned: string[] = []
      if (!body.notMore) refuseFrozen(c)
      if (body.release) await audit(tx, p, 'credit_release', 'sales_order', id, { creditLimit: c.credit_limit }, { reason: body.release, total: D(o.total).toFixed(2) }, ip)
      else if (gate.creditApproved) await audit(tx, p, 'credit_release', 'sales_order', id, { creditLimit: c.credit_limit }, { reason: 'Approved through Workflow Studio', total: D(o.total).toFixed(2) }, ip)
      // released or approved: the holds are passed; a rule that refuses is not (Sales & Stock Controls)
      const passed = !!body.release || gate.creditApproved
      if (!passed || creditMode === 'refuse') {
        try { await checkCredit(tx, p.companyId, creditMode === 'off' ? { ...c, credit_limit: '0' } : c, D(o.total), id) } catch (e) {
          if (passed && e instanceof HttpError && e.code === 'on_stop') { /* the stop is what was released */ }
          else if (!(e instanceof HttpError) || e.code !== 'credit_limit') throw e
          else {
          if (creditMode === 'refuse') throw new HttpError(409, `${e.message} Collect a payment first, or ask Finance to raise the limit.`, 'credit_refused')
          if (creditMode !== 'warn') throw e
          warned.push(e.message)
          }
        }
      }
      const own = await ownControls(tx, p.companyId)
      if (!body.notMore && (!passed || own.creditDays === 'block')) {
        const days = await checkCreditDays(tx, p.companyId, c, own)
        if (days) warned.push(days)
      }
      const risk = await checkRisk(tx, p, c, D(o.total), `sales order ${o.docNo}`, body.riskReason, ip)
      const short: string[] = []
      // the stock of all lines is held in one go: locked in the order of the item codes, as every other posting does, so two never wait for each other
      const stock = o.lines.filter(l => l.kind === 'stock').sort(bySku), skus = [...new Set(stock.map(l => l.sku))]
      if (stock.length) {
        await tx.query('INSERT INTO stock_balance (company_id, sku, wh) SELECT $1, x.sku, $3 FROM unnest($2::text[]) WITH ORDINALITY AS x(sku, n) ORDER BY x.n ON CONFLICT DO NOTHING', [p.companyId, skus, o.wh])
        const free = new Map((await tx.query<{ sku: string; on_hand: string; reserved: string }>('SELECT sku, on_hand, reserved FROM stock_balance WHERE company_id=$1 AND sku = ANY($2) AND wh=$3 ORDER BY sku COLLATE "C" FOR UPDATE', [p.companyId, skus, o.wh])).rows
          .map(b => [b.sku, Decimal.max(D(b.on_hand).minus(b.reserved), 0)]))
        const held = new Map<string, Decimal>(), lines: { no: number; take: Decimal; back: Decimal }[] = []
        for (const l of stock) {
          const left = free.get(l.sku)!, take = Decimal.min(D(l.qty), left)
          if (take.lt(l.qty)) short.push(`${l.sku} (${D(l.qty).minus(take).toFixed()} short)`)
          free.set(l.sku, left.minus(take)); held.set(l.sku, (held.get(l.sku) ?? D(0)).plus(take))
          // what is free is held for the order; the rest of the line is back-ordered until stock comes in
          lines.push({ no: l.lineNo, take, back: D(l.qty).minus(take) })
        }
        const taken = [...held].filter(([, q]) => q.gt(0))
        if (taken.length) await tx.query('UPDATE stock_balance b SET reserved = b.reserved + x.qty FROM unnest($2::text[], $4::numeric[]) AS x(sku, qty) WHERE b.company_id=$1 AND b.sku=x.sku AND b.wh=$3', [p.companyId, taken.map(([k]) => k), o.wh, taken.map(([, q]) => q.toFixed(4))])
        await tx.query(`UPDATE sales_line l SET reserved_qty=x.take, back_ordered_qty=x.back,
                                 bo_source_type=CASE WHEN x.back > 0 THEN l.bo_source_type END, bo_source_id=CASE WHEN x.back > 0 THEN l.bo_source_id END, bo_source_no=CASE WHEN x.back > 0 THEN l.bo_source_no END, bo_expected=CASE WHEN x.back > 0 THEN l.bo_expected END
                            FROM unnest($3::int[], $4::numeric[], $5::numeric[]) AS x(no, take, back) WHERE l.company_id=$1 AND l.doc_kind='so' AND l.doc_id=$2 AND l.line_no=x.no`,
          [p.companyId, id, lines.map(l => l.no), lines.map(l => l.take.toFixed(4)), lines.map(l => l.back.toFixed(4))])
      }
      await audit(tx, p, 'confirm', 'sales_order', id, { status: 'draft' }, { status: 'confirmed', short }, ip)
      await proc.event(tx, p, 'sales', 'sales_order.confirmed', { docType: 'sales_order', docId: id, docNo: o.docNo, branchId: o.branchId, title: `Sales order ${o.docNo} confirmed`, body: `${p.name} confirmed ${o.docNo} for ${o.customerName}: AED ${D(o.total).toFixed(2)}.` })
      const after = (await readSO(tx, p.companyId, id))!
      return { ...after, actions: soActions(p, after), shortages: short, ...(warned.length ? { creditWarning: warned.join(' ') } : {}), ...(risk ? { riskWarning: risk } : {}) }
  }

  app.post('/sales-orders/:id/confirm', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    // release: Finance or the Owner lets an order on credit hold through the credit limit, with the reason kept in the audit trail
    const body = z.object({ riskReason: RiskZ.optional(), release: z.string().trim().min(5, 'Say why the credit hold is released (at least 5 characters).').max(300).optional() }).parse(req.body ?? {})
    if (body.release && !can(p, 'finance', 'post')) throw forbidden('Only Finance or the Owner can release a credit hold.')
    if (!body.release && !can(p, 'sales', 'create')) throw forbidden()
    try {
      return await withCompany(db, p.companyId, async tx => {
        return confirmOrder(tx, p, id, body, req.ip)
      })
    } catch (e) {
      // PROfixs concept (20 Dec): Submit refused for the credit limit keeps the draft, marked as on credit hold for Finance or the Owner
      if (e instanceof HttpError && (e.code === 'credit_limit' || e.code === 'on_stop'))
        await withCompany(db, p.companyId, tx => tx.query(`UPDATE sales_order SET credit_held=true WHERE company_id=$1 AND id=$2 AND status='draft'`, [p.companyId, id]))
      throw e
    }
  })

  /**
   * Change a confirmed order before anything has gone out or been invoiced (10 Dec): change quantities and prices, add
   * items, remove lines. What it held is let go, the lines are replaced, and it is confirmed again (credit check and
   * stock held afresh) in one transaction. The quotation it came from is not touched.
   */
  app.post('/sales-orders/:id/amend', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Your role cannot change sales orders.')
    const id = (req.params as { id: string }).id
    // client feedback 16 Dec (5b): the customer's LPO number can be corrected when the order is changed (left out: kept as it is)
    const b = z.object({ lines: z.array(LineIn).min(1).max(500), docDiscount: DocDiscountIn, roundOff: RoundOffIn, version: z.number().int().positive(), riskReason: RiskZ.optional(), customerRef: z.string().trim().max(60).optional(), costCentre: CostCentreIn }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const o = await readSO(tx, p.companyId, id)
      if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
      requireBranch(p, o.branchId)
      if (o.status !== 'confirmed') throw conflict(`${anOrder(o.status)} cannot be changed here.`)
      if (o.lines.some(l => D(l.delivered).gt(0) || D(l.invoiced).gt(0))) throw conflict('Goods on this order have been delivered or invoiced. Add items on its invoice instead (Invoice with changes).')
      await checkCostCentres(tx, p.companyId, b, o)
      const r = await tx.query(`UPDATE sales_order SET status='draft', version=version+1, customer_ref=COALESCE($4, customer_ref), cost_centre=$5 WHERE company_id=$1 AND id=$2 AND status='confirmed' AND version=$3`, [p.companyId, id, b.version, b.customerRef ?? null, b.costCentre])
      if (!r.rowCount) throw conflict('Someone else changed this order after you opened it. Reload and try again.')
      const keep = await keepSources(tx, p.companyId, id)
      await releaseReservations(tx, p.companyId, o)
      const c = await customer(tx, p.companyId, o.customerId, 'finish')
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, undefined, false, 2, b.roundOff)
      await tx.query(`DELETE FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2`, [p.companyId, id])
      await writeLines(tx, p.companyId, 'so', id, priced)
      await keep()
      await audit(tx, p, 'amend', 'sales_order', id, { lines: o.lines.map(l => ({ sku: l.sku, qty: l.qty, unitPrice: l.unitPrice })), total: o.total }, { lines: b.lines, total: priced.total.toFixed(2) }, req.ip)
      // Process Setup: if the changed order now needs approval it stays a draft (nothing held) until it is approved
      const g = await proc.gateState(tx, p, 'sales_order', id)
      if (g.needs) {
        const draft = (await readSO(tx, p.companyId, id))!
        return { ...await proc.decorateOne(tx, p, 'sales_order', { ...draft, actions: soActions(p, draft) }), shortages: [], approvalNeeded: g.needs.message }
      }
      return confirmOrder(tx, p, id, { riskReason: b.riskReason, notMore: priced.total.lte(o.total) }, req.ip)
    })
  })

  for (const [action, from, to] of [['cancel', ['draft', 'confirmed'], 'cancelled'], ['close', ['partly_invoiced'], 'closed']] as const) {
    app.post(`/sales-orders/:id/${action}`, async req => {
      const p = me(req)
      if (!can(p, 'sales', 'create')) throw forbidden()
      const id = (req.params as { id: string }).id
      return withCompany(db, p.companyId, async tx => {
        const o = await readSO(tx, p.companyId, id)
        if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
        if (action === 'cancel' && o.lines.some(l => D(l.invoiced).gt(0))) throw conflict('This order has been invoiced. Close it instead, or issue a credit note.')
        if (action === 'cancel' && o.lines.some(l => D(l.delivered).gt(0))) throw conflict('Goods on this order have been delivered. Invoice what went out, then close the order.')
        if (action === 'close' && o.lines.some(l => D(l.toInvoice).gt(0) && l.kind === 'stock')) throw conflict('Some delivered goods are not invoiced yet. Invoice them before closing the order.')
        const r = await tx.query(`UPDATE sales_order SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2 AND status = ANY($4)`, [p.companyId, id, to, from])
        if (!r.rowCount) throw conflict(`${anOrder(o.status)} cannot be ${action === 'cancel' ? 'cancelled' : 'closed'}.`)
        await releaseReservations(tx, p.companyId, o)
        if (action === 'cancel') await proc.cancelPending(tx, p, 'sales_order', id, 'the order was cancelled', req.ip)
        await audit(tx, p, action, 'sales_order', id, { status: o.status }, { status: to }, req.ip)
        const after = (await readSO(tx, p.companyId, id))!
        return { ...after, actions: soActions(p, after) }
      })
    })
  }

  /**
   * Invoice all or part of a confirmed order. Amounts are the order's own, in proportion; the last
   * invoice for a line takes what is left, so the invoices add up exactly to the order.
   */
  app.post('/sales-orders/:id/invoice', async req => {
    const p = me(req)
    requireSell(p)
    const id = (req.params as { id: string }).id
    // deliver: invoice and send the delivery note in one go (Deliver and invoice together). Both are in one transaction,
    // so short stock refuses the whole step and no invoice is left posted without its goods (UAT retest R01).
    const b = z.object({ date: docDate, lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), unitPrice: decIn('Unit price', 4, false).optional(), description: z.string().max(2000).optional(), /** what goes out with it, from these batches */ batches: z.array(BatchOutZ).max(200).optional(), restNearest: z.boolean().optional() })).optional(),
      extra: z.array(LineIn).max(200).optional(), deliver: z.boolean().default(false), /** 27 Dec: the quantities are what the invoice bills; only what has not gone out yet is sent */ sendRest: z.boolean().default(false), deliveryId: z.string().min(1).max(100).optional(), docDiscount: DocDiscountIn, roundOff: RoundOffIn, ...SaleIn }).parse(req.body ?? {})
    if (b.deliver && !can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    return withCompany(db, p.companyId, async tx => {
      if (!b.deliver) return invoiceOrder(tx, p, id, b, req.ip)
      // Deliver and invoice together: the delivery note first, then the invoice for what it sent, in one transaction
      const o = await readSO(tx, p.companyId, id)
      if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
      const stockNos = new Set(o.lines.filter(l => l.kind === 'stock').map(l => l.lineNo))
      const sent = new Map(o.lines.map(l => [l.lineNo, D(l.toInvoice)]))
      const toSend = b.lines && b.sendRest ? b.lines.filter(l => stockNos.has(l.lineNo)).map(l => ({ lineNo: l.lineNo, qty: l.qty.minus(sent.get(l.lineNo) ?? 0), batches: l.batches, restNearest: l.restNearest })).filter(l => l.qty.gt(0))
        : b.lines ? b.lines.filter(l => stockNos.has(l.lineNo)) : o.lines.filter(l => D(l.toDeliver).gt(0)).map(l => ({ lineNo: l.lineNo, qty: D(l.toDeliver) }))
      const dn = toSend.length ? await deliverOrder(tx, p, id, { date: b.date, vehicle: '', lines: toSend }, req.ip, 'together') : null
      const inv = await invoiceOrder(tx, p, id, { ...b, delivered: true }, req.ip)
      // stock items added on the invoice (not on the order) go out on its own delivery note
      if (b.extra?.length && inv.lines.some((l: { stock: boolean; soLineNo?: number | null; toDeliver?: string }) => l.stock && !l.soLineNo && Number(l.toDeliver ?? 0) > 0)) {
        const dn2 = await deliverInvoice(tx, p, inv.id, { date: b.date, vehicle: '' }, req.ip)
        const v = (await readInvoice(tx, p.companyId, inv.id))!
        return { ...v, actions: await invActs(tx, p, v), journal: inv.journal, delivery: { id: (dn ?? dn2).id, docNo: [dn?.docNo, dn2.docNo].filter(Boolean).join(', ') } }
      }
      return dn ? { ...inv, delivery: { id: dn.id, docNo: dn.docNo } } : inv
    })
  })

  /**
   * D14: what is open on a customer's confirmed orders, line by line, for one delivery note (for=deliver: stock still to
   * go out) or one invoice (for=invoice: delivered and not yet invoiced, and services). Only orders in the user's branches.
   */
  app.get('/sales-orders/open-lines', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ customerId: z.string().min(1), for: z.enum(['deliver', 'invoice']), withUndelivered: z.enum(['1', '0']).default('0') }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const ids = (await tx.query<{ id: string }>(`SELECT id FROM sales_order WHERE company_id=$1 AND customer_id=$2 AND status IN ('confirmed','partly_invoiced') ORDER BY doc_date, doc_no LIMIT 200`,
        [p.companyId, q.customerId])).rows.map(r => r.id)
      const docs = await readSOMany(tx, p.companyId, ids)
      // 14 Dec: the delivery notes whose goods are not yet invoiced, by order line, so the invoice can be chosen by delivery note
      const dnOpen = new Map<string, string[]>()
      if (q.for === 'invoice' && ids.length) for (const r of (await tx.query<{ so: string; line: number; docNo: string }>(
        `SELECT COALESCE(dl.so_id, d.so_id) AS so, dl.so_line_no AS line, d.doc_no AS "docNo"
           FROM delivery_note_line dl JOIN delivery_note d ON d.company_id=dl.company_id AND d.id=dl.delivery_id
          WHERE dl.company_id=$1 AND COALESCE(dl.so_id, d.so_id) = ANY($2) AND d.invoice_id IS NULL AND dl.so_line_no IS NOT NULL
            AND dl.qty > COALESCE((SELECT sum(di.qty) FROM delivery_invoice di WHERE di.company_id=dl.company_id AND di.delivery_id=dl.delivery_id AND di.so_line_no=dl.so_line_no AND di.so_id IS NOT DISTINCT FROM dl.so_id), 0)
          ORDER BY d.doc_date, d.doc_no`, [p.companyId, ids])).rows) {
        const k = `${r.so}:${r.line}`
        dnOpen.set(k, [...new Set([...(dnOpen.get(k) ?? []), r.docNo])])
      }
      const out: object[] = []
      for (const id of ids) {
        const o = docs.get(id)
        if (!o || !canBranch(p, o.branchId)) continue
        for (const l of o.lines) {
          // Workflow Studio 2A: only what this order's own order of documents allows now
          const f = follows(o), withGoods = q.for === 'invoice' && q.withUndelivered === '1'
          const left = q.for === 'deliver' ? (l.kind === 'stock' && f.includes('delivery_first') ? l.toDeliver : '0') : withGoods ? l.toInvoice : canInvoiceQty(l).toFixed(4)
          // 14 Dec: with withUndelivered=1, an invoice is also offered stock still to deliver (billed and delivered in one step)
          const undelivered = withGoods && l.kind === 'stock' && f.includes('together') ? D(l.toDeliver) : D(0)
          if (!D(left).gt(0) && !undelivered.gt(0)) continue
          out.push({ soId: o.id, docNo: o.docNo, date: o.date, customerId: o.customerId, customerName: o.customerName, branchId: o.branchId, wh: o.wh, whName: o.whName, currency: o.currency ?? null, fxRate: o.fxRate ?? null,
            customerRef: o.customerRef, status: o.status, lineNo: l.lineNo, sku: l.sku, name: l.name, description: l.description, kind: l.kind, qty: l.qty, delivered: l.delivered, invoiced: l.invoiced, left: D(left).toFixed(4), unitPrice: l.unitPrice,
            net: l.net, vat: l.vat, docDiscount: l.docDiscount ?? '0', ofOrder: D(l.qty).minus(l.invoiced).toFixed(4), openLines: o.lines.filter(x => D(x.qty).gt(x.invoiced)).length, roundOffLeft: o.roundOffLeft, undelivered: undelivered.toFixed(4), ...(!withGoods && q.for === 'invoice' && D(l.toInvoiceAhead ?? 0).gt(0) ? { ahead: l.toInvoiceAhead } : {}), batchLeft: l.batchLeft ?? null, deliveryNotes: q.for === 'invoice' ? dnOpen.get(`${o.id}:${l.lineNo}`) ?? [] : [] })
        }
      }
      return out
    })
  })

  const MultiZ = z.array(z.object({ soId: z.string().min(1), lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), batches: z.array(BatchOutZ).max(200).optional(), restNearest: z.boolean().optional() })).min(1).max(500) })).min(2).max(50)
  /** D14: one delivery note for several confirmed orders of one customer (same branch, store and currency). */
  app.post('/sales-orders/deliver-many', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    const b = z.object({ date: docDate, vehicle: z.string().max(40).default(''), orders: MultiZ }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => deliverOrders(tx, p, b, req.ip))
  })
  /** D14: one tax invoice for what was delivered (and services) on several confirmed orders of one customer. */
  app.post('/sales-orders/invoice-many', async req => {
    const p = me(req)
    requireSell(p)
    // deliver (14 Dec, combine pending documents): bill and deliver in one step. Stock not yet delivered on the orders
    // goes out on one delivery note first (one order: its own), then the invoice bills it with what was already
    // delivered, in one transaction, so short stock refuses the whole step (as Deliver and invoice together on one order).
    const b = z.object({ date: docDate, saleType: z.enum(['cash', 'credit']).default('credit'), payment: PaymentZ.optional(), salesmanId: z.string().min(1).nullable().optional(), orders: MultiZ,
      deliver: z.boolean().default(false), deliveryId: z.string().min(1).max(100).optional(), vehicle: z.string().max(40).default(''), docDiscount: DocDiscountIn, roundOff: RoundOffIn, advances: AdvancesZ }).parse(req.body ?? {})
    if (b.deliver && !can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    return withCompany(db, p.companyId, async tx => {
      if (!b.deliver) return invoiceOrders(tx, p, b, req.ip)
      const send: MultiPick[] = []
      for (const pick of b.orders) {
        const o = await readSO(tx, p.companyId, pick.soId)
        if (!o || !canBranch(p, o.branchId)) throw notFound('Sales order')
        const lines = pick.lines.flatMap(w => {
          const l = o.lines.find(x => x.lineNo === w.lineNo)
          if (!l || l.kind !== 'stock') return []
          const more = w.qty.minus(l.toInvoice)
          if (more.gt(l.toDeliver)) throw conflict(`${l.sku} on ${o.docNo}: only ${D(l.toInvoice).plus(l.toDeliver).toFixed()} is left to invoice; you entered ${w.qty.toFixed()}.`)
          return more.gt(0) ? [{ lineNo: l.lineNo, qty: more, batches: w.batches, restNearest: w.restNearest }] : []
        })
        if (lines.length) send.push({ soId: o.id, lines })
      }
      const dn = send.length === 1 ? await deliverOrder(tx, p, send[0]!.soId, { date: b.date, vehicle: b.vehicle, lines: send[0]!.lines }, req.ip, 'together')
        : send.length > 1 ? await deliverOrders(tx, p, { date: b.date, vehicle: b.vehicle, orders: send }, req.ip, 'together') : null
      const inv = await invoiceOrders(tx, p, { ...b, delivered: true }, req.ip)
      return dn ? { ...inv, delivery: { id: dn.id, docNo: dn.docNo } } : inv
    })
  })

  /** Delivery note from the order, before the invoice (9 Dec): all that is left, or the lines and quantities given. */
  app.post('/sales-orders/:id/deliver', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    const id = (req.params as { id: string }).id
    const b = z.object({ date: docDate, vehicle: z.string().max(40).default(''), lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), batches: z.array(BatchOutZ).max(200).optional(), restNearest: z.boolean().optional() })).min(1).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const dn = await deliverOrder(tx, p, id, b, req.ip)
      const after = (await readSO(tx, p.companyId, id))!
      return { ...after, actions: soActions(p, after), delivery: { id: dn.id, docNo: dn.docNo }, journal: dn.journal }
    })
  })

  /**
   * Delivery note without a sales order (start at any stage, 10 Dec): the customer, the store and the goods. The goods
   * go out at cost (Dr Cost of Goods Sold, Cr Inventory) exactly as an order's delivery note does. A confirmed order is
   * recorded behind it in the same transaction, so the delivery can be invoiced later, in part if need be, from that
   * order like any other. The credit limit applies to the value delivered, as it does when an order is confirmed.
   */
  app.post('/delivery-notes', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    // quotationId (21 Dec, stationery checklist 1.1): the goods go out straight from a submitted quotation, which is
    // accepted here; the order kept behind the note names it, as an order accepted from the quotation does
    const b = SOIn.extend({ vehicle: z.string().max(40).default(''), riskReason: RiskZ.optional(), quotationId: z.string().min(1).max(60).optional() }).parse(req.body)
    if (b.quotationId && !can(p, 'sales', 'create')) throw forbidden('Your role cannot accept quotations.')
    return withCompany(db, p.companyId, async tx => {
      const c = await customer(tx, p.companyId, b.customerId)
      refuseFrozen(c)
      b.fx = await withPartyCurrency(tx, p.companyId, b.fx, c.currency, b.date, c.base)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0], await sourceCurrency(tx, p.companyId, b.quotationId ? ['quotation', b.quotationId] : null))
      await checkCostCentres(tx, p.companyId, b)
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      if (!priced.lines.some(l => l.stock)) throw badRequest('A delivery note carries stock items. For services only, raise an invoice.')
      await proc.requirePrior(tx, p, 'sales', 'sales_order', w.branchId, 'raise the sales order first and deliver from it', () => saleFacts(tx, p.companyId, priced))
      const chosen = await proc.saleOrder(tx, p, { branchId: w.branchId })
      if (!chosen.includes('delivery_first')) throw proc.outOfTurn(chosen.includes('pay_first') ? 'Goods go out only after their invoice is paid. Raise the invoice, receive the payment, then send the delivery note from the invoice.'
        : chosen.includes('invoice_first') ? 'The invoice comes before the goods. Raise the invoice first, then send the delivery note from the invoice.' : 'The goods go out with their invoice. Raise the invoice and deliver with it.')
      const creditWarning = await creditCheck(tx, p, w.branchId, c, priced.total)
      const risk = await checkRisk(tx, p, c, priced.total, 'delivery note', b.riskReason, req.ip)
      const q = b.quotationId ? await readQuote(tx, p.companyId, b.quotationId) : null
      if (b.quotationId) {
        if (!q || !canBranch(p, q.branchId)) throw notFound('Quotation')
        if (q.customerId !== c.id) throw badRequest('The quotation is for another customer.')
        if (q.validUntil < today()) throw conflict('This quotation has expired. Raise a new one with current prices.')
        if (q.status === 'draft') throw conflict('Submit the quotation first.')
        if (q.status === 'ready' || q.status === 'sent') await proc.assertGate(tx, p, 'quotation', q.id)
        const claim = await tx.query(`UPDATE quotation SET status='accepted', version=version+1 WHERE company_id=$1 AND id=$2 AND status IN ('ready','sent')`, [p.companyId, q.id])
        if (!claim.rowCount) throw conflict(`This quotation is already ${q.status}.`)
      }
      const id = randomUUID()
      const soNo = await proc.docNo(tx, p, 'sales', 'SO', b.date, w.branchId)
      await tx.query(`INSERT INTO sales_order (company_id, id, doc_no, doc_date, customer_id, wh, branch_id, customer_ref, notes, created_by, status, quotation_id, cost_centre, salesman_id, salesman_set) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'confirmed',$11,$12,$13,$14)`,
        [p.companyId, id, soNo, b.date, c.id, w.id, w.branchId, b.customerRef, b.notes || (q ? `Recorded with a delivery note raised from quotation ${q.docNo}.` : 'Recorded with a delivery note raised without a sales order.'), p.userId, q?.id ?? null, b.costCentre, b.salesmanId ? await salesman(tx, p.companyId, b.salesmanId) : null, b.salesmanId !== undefined])
      if (q) {
        await audit(tx, p, 'convert', 'quotation', q.id, { status: q.status }, { status: 'accepted', salesOrder: soNo, deliveredNow: true }, req.ip)
        await proc.event(tx, p, 'sales', 'quotation.accepted', { docType: 'quotation', docId: q.id, docNo: q.docNo, branchId: q.branchId, title: `Quotation ${q.docNo} accepted`, body: `${p.name} delivered ${q.docNo} to ${c.name}: sales order ${soNo}.` })
      }
      // from a quotation, the order behind the note holds everything quoted (at the prices on the note where a line is on
      // it), so what is not delivered now stays on the order to deliver later; lines added on the note are kept too
      let ordered = priced
      if (q) {
        const onNote = new Map(b.lines.map(l => [l.sku, l]))
        const quoted = (q.lines as SLine[]).map(l => {
          const d = onNote.get(l.sku)
          // with a document discount on the note, it is spread over every line of the order: the quotation's own share is not kept twice
          const own = b.docDiscount !== undefined ? { discount: ownDiscount(l).discount } : ownDiscount(l)
          return d ? { ...d, qty: (d.qty.gt(l.qty) ? d.qty : D(l.qty)) } : { sku: l.sku, description: l.description, qty: D(l.qty), unitPrice: D(l.unitPrice), ...own, carried: true, taxCode: l.taxCode, ...(l.uomMix ? { mix: true } : l.uom ? { uom: l.uom } : {}) } as LineInT
        })
        ordered = await priceLines(tx, p, c, [...quoted, ...b.lines.filter(l => !(q.lines as SLine[]).some(x => x.sku === l.sku))], b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      }
      await writeLines(tx, p.companyId, 'so', id, ordered)
      await tagFx(tx, 'sales_order', p.companyId, id, fxc, ordered.fxTotal, ordered.fxRoundOff)
      await audit(tx, p, 'create', 'sales_order', id, null, { docNo: soNo, customerId: c.id, total: ordered.total.toFixed(2), withDeliveryNote: true }, req.ip)
      const o = (await readSO(tx, p.companyId, id))!
      // what goes out now: every stock line as entered on the note (from a quotation, the rest stays on the order)
      const now = new Map(priced.lines.filter(l => l.stock).map(l => [l.sku, l.qty]))
      const dn = await deliverOrder(tx, p, id, { date: b.date, vehicle: b.vehicle, lines: o.lines.filter(l => l.kind === 'stock' && now.get(l.sku)?.gt(0)).map(l => ({ lineNo: l.lineNo, qty: q && now.get(l.sku)!.lt(l.qty) ? now.get(l.sku)! : D(l.qty) })) }, req.ip)
      const after = (await readSO(tx, p.companyId, id))!
      return { id: dn.id, docNo: dn.docNo, journal: dn.journal, soId: id, soNo, order: { ...after, actions: soActions(p, after) }, ...(creditWarning ? { creditWarning } : {}), ...(risk ? { riskWarning: risk } : {}) }
    })
  })

  // ---- Invoices ------------------------------------------------------------
  /** Direct (counter) invoice without an order; stock is issued by the delivery note. The credit limit applies. */
  app.post('/sales-invoices', async req => {
    const p = me(req)
    requireSell(p)
    // deliver: bill and deliver in one go (the counter invoice screen). Short stock refuses the whole sale, so an
    // invoice is never left posted when its goods could not go out with it.
    const b = SOIn.extend(SaleIn).extend({ deliver: z.boolean().default(false) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await customer(tx, p.companyId, b.customerId)
      refuseFrozen(c)
      b.fx = await withPartyCurrency(tx, p.companyId, b.fx, c.currency, b.date, c.base)
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      const fxc = await fxCols(tx, p.companyId, b.fx)
      await requireAllowedCurrency(tx, p.companyId, c.id, fxc[0])
      await checkCostCentres(tx, p.companyId, b)
      const priced = await priceLines(tx, p, c, b.lines, b.docDiscount, pricingRate(b.fx, fxc), false, fxc[0] ? await currencyDecimals(tx, p.companyId, fxc[0]) : 2, b.roundOff)
      // A cash sale paid in full at the counter owes nothing; anything left unpaid counts against the credit limit.
      const unpaid = priced.total.minus(b.payment?.amount ?? 0)
      // Process Setup: where a sales order is mandatory, an invoice comes from an order (unless a skip allows it: cash sales, services…)
      await proc.requirePrior(tx, p, 'sales', 'sales_order', w.branchId, 'raise the sales order first and invoice from it', async () => ({ ...await saleFacts(tx, p.companyId, priced), cashSale: b.saleType === 'cash' }))
      const creditWarning = unpaid.gt(0) ? await creditCheck(tx, p, w.branchId, c, unpaid, undefined, priced.controls) : null
      const risk = unpaid.gt(0) ? await checkRisk(tx, p, c, unpaid, 'sales invoice', b.riskReason, req.ip) : null
      const sm = b.salesmanId ? await salesman(tx, p.companyId, b.salesmanId) : b.salesmanId === null ? null : p.userId
      const inv = await postInvoice(tx, p, { date: b.date, cust: c, wh: w.id, branchId: w.branchId, customerRef: b.customerRef, docCostCentre: b.costCentre, saleType: b.saleType, salesmanId: sm, fx: fxc, fxTotal: priced.fxTotal, roundOff: priced.roundOff, fxRoundOff: priced.fxRoundOff,
        lines: priced.lines.map(l => ({ sku: l.sku, description: l.description, stock: l.stock, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, docShare: l.docShare, taxCode: l.tax.code, vatRate: l.tax.rate, net: l.net, vat: l.vat, unit: l.unit, batchChoice: l.batchChoice, costCentre: l.costCentre })) })
      if (b.payment) await receiveWithInvoice(tx, p, { date: b.date, customer: c, invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total, branchId: w.branchId, payment: b.payment })
      const deposits = !c.held && !b.advances?.length ? [] : await autoDeposits(tx, p, { invoiceId: inv.id, ip: req.ip, picks: b.advances })
      await audit(tx, p, 'post', 'sales_invoice', inv.id, null, { docNo: inv.docNo, customerId: c.id, total: inv.total.toFixed(2) }, req.ip)
      await proc.event(tx, p, 'sales', 'invoice.posted', { docId: inv.id, docNo: inv.docNo, branchId: w.branchId, title: `Invoice ${inv.docNo} posted`, body: `${p.name} invoiced ${c.name}: AED ${inv.total.toFixed(2)}.` })
      let delivery: { id: string; docNo: string } | undefined
      if (b.deliver && can(p, 'sales', 'post') && priced.lines.some(l => l.stock)) {
        const dn = await deliverInvoice(tx, p, inv.id, { date: b.date, vehicle: '' }, req.ip)
        delivery = { id: dn.id, docNo: dn.docNo }
      }
      const v = (await readInvoice(tx, p.companyId, inv.id))!
      return { ...v, actions: await invActs(tx, p, v), journal: inv.journal, ...(deposits.length ? { deposits } : {}), ...(delivery ? { delivery } : {}), ...(creditWarning ? { creditWarning } : {}), ...(risk ? { riskWarning: risk } : {}) }
    })
  })

  /** The customer's advances a new invoice can use, for the forms that raise one (client, 26 Dec). */
  app.get('/sales-invoices/usable-advances', async req => {
    const p = me(req)
    requireSell(p)
    const q = z.object({ customerId: z.string().min(1), branchId: z.string().min(1), soIds: z.string().max(5000).default('') }).parse(req.query)
    requireBranch(p, q.branchId)
    return withCompany(db, p.companyId, async tx => ({ rows: await usableAdvances(tx, p, { customerId: q.customerId, branchId: q.branchId, soIds: q.soIds.split(',').filter(Boolean) }) }))
  })

  app.get('/sales-invoices', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ customerId: z.string().optional(), open: z.enum(['true', 'false']).optional() }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    return (await cq(db, p.companyId,
      `SELECT v.id, v.doc_no AS "docNo", v.doc_date AS date, v.due_date AS "dueDate", v.customer_id AS "customerId", c.name AS "customerName", v.total, v.paid, v.credited,
              v.total - v.paid - v.credited AS outstanding, v.pay_first AS "payFirst", v.customer_ref AS "customerRef", v.opening,
              CASE WHEN v.paid + v.credited = 0 THEN 'unpaid' WHEN v.paid + v.credited < v.total THEN 'partly_paid' ELSE 'paid' END AS status,
              COALESCE((SELECT bool_and(l.delivered_qty + l.credited_qty >= l.qty OR NOT l.stock) FROM sales_invoice_line l WHERE l.company_id=v.company_id AND l.invoice_id=v.id), true) AS delivered
         FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
        WHERE v.company_id=$1 AND ($2::text IS NULL OR v.customer_id=$2) AND ($3::boolean IS NULL OR (v.paid + v.credited < v.total) = $3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4))${roleDocsSql(p, 'v')}
        ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT 500`, [p.companyId, q.customerId ?? null, q.open == null ? null : q.open === 'true', branches])).rows
  })

  app.get('/sales-invoices/:id', async req => {
    const p = me(req)
    requireSalesView(p)
    return withCompany(db, p.companyId, async tx => {
      const v = await readInvoice(tx, p.companyId, (req.params as { id: string }).id)
      if (!v || !canBranch(p, v.branchId) || !(await docVisible(tx, p, 'sales_invoice', v.id))) throw notFound('Invoice')
      return { ...v, actions: await invActs(tx, p, v) }
    })
  })

  /**
   * Delivery note: issues the invoiced stock from the warehouse at average cost (order reservations are used first).
   * Dr Cost of Goods Sold, Cr Inventory. Each line can deliver at most what is invoiced and not yet delivered or credited.
   */
  app.post('/sales-invoices/:id/deliver', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'post')) throw forbidden('Your role cannot deliver goods.')
    const id = (req.params as { id: string }).id
    const b = z.object({ date: docDate, vehicle: z.string().max(40).default(''), lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), batches: z.array(BatchOutZ).max(200).optional(), restNearest: z.boolean().optional() })).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const dn = await deliverInvoice(tx, p, id, b, req.ip)
      const after = (await readInvoice(tx, p.companyId, id))!
      return { ...after, actions: await invActs(tx, p, after), delivery: { id: dn.id, docNo: dn.docNo }, journal: dn.journal }
    })
  })

  /**
   * Delivery receipt (9 Dec): after the invoice, what the customer signed for, per line, in part if need be. Goods not yet
   * signed for stay open on the invoice until a later receipt or a credit note. Nothing is posted: the delivery note moved
   * the stock and the cost.
   */
  app.post('/sales-invoices/:id/delivery-receipt', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'post') && !can(p, 'sales', 'create')) throw forbidden('Your role cannot record delivery receipts.')
    const id = (req.params as { id: string }).id
    const b = z.object({ date: docDate, receivedBy: z.string().trim().min(2, 'Say who signed for the goods.').max(80), note: z.string().trim().max(300).default(''),
      lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity received', 4, true) })).min(1).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const v0 = await readInvoice(tx, p.companyId, id)
      if (!v0 || !canBranch(p, v0.branchId)) throw notFound('Invoice')
      await proc.requireStep(tx, p, 'sales', 'delivery_receipt', v0.branchId)
      await tx.query('SELECT 1 FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const v = (await readInvoice(tx, p.companyId, id))!
      if (!v.soId) throw conflict(`${v.docNo} is a counter sale, handed over at the counter: there is no delivery receipt to record.`)
      if (b.date < String(v.date).slice(0, 10)) throw badRequest(`The delivery receipt cannot be dated before invoice ${v.docNo} (${String(v.date).slice(0, 10)}).`)
      const want = b.lines ?? v.lines.filter(l => D(l.toReceive).gt(0)).map(l => ({ lineNo: l.lineNo, qty: D(l.toReceive) }))
      if (!want.length) throw conflict(v.lines.some(l => D(l.toDeliver).gt(0)) ? 'Nothing on this invoice has been delivered yet. Send the delivery note first.' : 'Everything delivered on this invoice has been signed for.')
      const seen = new Set<number>()
      const rows = want.map(w => {
        if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
        seen.add(w.lineNo)
        const l = v.lines.find(x => x.lineNo === w.lineNo)
        if (!l) throw badRequest(`Line ${w.lineNo} is not on this invoice.`)
        if (!l.stock) throw badRequest(`${l.sku} is a service: there are no goods to sign for.`)
        if (w.qty.gt(l.toReceive)) throw conflict(`${l.sku}: only ${D(l.toReceive).toFixed()} is delivered and not yet signed for; you entered ${w.qty.toFixed()}.`)
        return { ...l, take: w.qty }
      })
      const rid = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'DRC', b.date)
      await tx.query(`INSERT INTO delivery_receipt (company_id, id, doc_no, doc_date, invoice_id, customer_id, received_by, note, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, rid, docNo, b.date, id, v.customerId, b.receivedBy, b.note, p.userId])
      for (const r of rows)
        await tx.query('INSERT INTO delivery_receipt_line (company_id, receipt_id, invoice_line_no, sku, qty) VALUES ($1,$2,$3,$4,$5)', [p.companyId, rid, r.lineNo, r.sku, r.take.toFixed(4)])
      const short = rows.filter(r => r.take.lt(r.toReceive)).map(r => `${r.sku} (${D(r.toReceive).minus(r.take).toFixed()} not signed for)`)
      await audit(tx, p, 'delivery_receipt', 'sales_invoice', id, null, { receipt: docNo, receivedBy: b.receivedBy, note: b.note, lines: rows.map(r => ({ sku: r.sku, qty: r.take.toFixed() })), short }, req.ip)
      const after = (await readInvoice(tx, p.companyId, id))!
      return { ...after, actions: await invActs(tx, p, after), receipt: { id: rid, docNo }, short }
    })
  })

  /**
   * Credit note against an invoice: by line and quantity, optionally taking goods back into stock
   * at the cost they left at. Dr Sales and VAT output; Cr Accounts Receivable for what is still owed on
   * the invoice, and Advances from Customers for any part already paid. Returned goods: Dr Inventory, Cr COGS.
   */
  /** Credit notes (sales returns) with their lines, newest first, for the branches the user has. */
  app.get('/credit-notes', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ ids: DocIds }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    return withCompany(db, p.companyId, async tx => {
      const h = (await tx.query(`SELECT n.id, n.doc_no AS "docNo", n.doc_date AS date, n.invoice_id AS "invoiceId", v.doc_no AS "invoiceNo", n.customer_id AS "customerId",
              n.reason, n.return_wh AS "returnWh", COALESCE(v.wh, n.return_wh) AS wh, COALESCE(v.branch_id, n.branch_id) AS "branchId", n.subtotal, n.vat, n.round_off AS "roundOff", n.total, n.applied, n.posted_by AS "postedBy", n.return_group AS "returnGroup", n.cost_centre AS "costCentre"
          FROM credit_note n LEFT JOIN sales_invoice v ON v.company_id=n.company_id AND v.id=n.invoice_id
         WHERE n.company_id=$1 AND ($2::text[] IS NULL OR COALESCE(v.branch_id, n.branch_id) = ANY($2)) AND ($3::text[] IS NULL OR n.id = ANY($3)) ORDER BY n.doc_date DESC, n.doc_no DESC LIMIT 500`, [p.companyId, branches, q.ids ?? null])).rows
      const ids = h.map(x => x.id)
      const l = ids.length ? (await tx.query(`SELECT credit_id AS "creditId", invoice_line_no AS "lineNo", line_no AS "ownLineNo", sku, description, qty, returned_qty AS "returnedQty", net, vat, unit_price AS "unitPrice", doc_discount AS "docDiscount", tax_code AS "taxCode" FROM credit_note_line
          WHERE company_id=$1 AND credit_id = ANY($2) ORDER BY invoice_line_no, line_no`, [p.companyId, ids])).rows : []
      const out = h.map(x => ({ ...x, id: x.id as string, lines: (l as Record<string, unknown>[]).filter(y => y.creditId === x.id).map(({ creditId: _c, ...y }) => y) }))
      // the batches the goods came back in: of what was returned, which can be less than what was credited
      const back = out.map(x => ({ id: x.id, lines: (x.lines as Record<string, unknown>[]).map(y => ({ sku: y.sku as string, qty: y.returnedQty as string, line: y })) }))
      await putBatches(tx, p.companyId, back, 'return_in')
      for (const x of back) for (const y of x.lines as (typeof x.lines[number] & { batches?: ReceivedLot[] })[]) if (y.batches) y.line.batches = y.batches
      return out
    })
  })

  /** A credit note on one invoice (lines credited, goods taken back). One return over several invoices (Phase 3) posts
   *  one of these per invoice in the same transaction, linked by return_group. */
  type CreditIn = { date: string; reason: string; /** typed on the credit note; left out, the credit that completes the invoice gives back what is left of the invoice's */ roundOff?: Decimal; lines: { lineNo: number; qty: Decimal; returnQty: Decimal; returnBatches?: z.infer<typeof BatchInZ>[] }[] }
  async function creditInvoice(tx: Tx, p: Principal, id: string, b: CreditIn, ip: string, group?: string) {
    const v0 = await readInvoice(tx, p.companyId, id)
    if (!v0 || !canBranch(p, v0.branchId)) throw notFound('Invoice')
    await proc.requireStep(tx, p, 'sales', 'sales_return', v0.branchId)
    await tx.query('SELECT 1 FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
    const v = (await readInvoice(tx, p.companyId, id))!
    // a credit note cannot come before the invoice it reduces (financial review 9 Dec): the customer's balance would dip below what they owed
    if (b.date < v.date) throw badRequest(`The credit note cannot be dated before invoice ${v.docNo} (${v.date}).`)
    const seen = new Set<number>()
    const rows: (IDoc['lines'][number] & { take: Decimal; ret: Decimal; retBatches?: z.infer<typeof BatchInZ>[]; cancelQty: Decimal; netC: Decimal; vatC: Decimal; docC: Decimal })[] = []
    for (const w of b.lines) {
      if (seen.has(w.lineNo)) throw badRequest(`Line ${w.lineNo} is listed twice.`)
      seen.add(w.lineNo)
      const l = v.lines.find(x => x.lineNo === w.lineNo)
      if (!l) throw badRequest(`Line ${w.lineNo} is not on this invoice.`)
      if (w.qty.gt(l.toCredit)) throw conflict(`${l.sku}: only ${D(l.toCredit).toFixed()} can still be credited; you entered ${w.qty.toFixed()}.`)
      const returnable = D(l.delivered).minus(l.returned)
      if (w.returnQty.gt(w.qty)) throw badRequest(`${l.sku}: you cannot take back more than you credit.`)
      if (w.returnQty.gt(returnable)) throw conflict(`${l.sku}: only ${returnable.toFixed()} was delivered and not yet returned.`)
      // Credited without a return: first it cancels what is still undelivered; any rest is a price allowance on goods the customer keeps.
      const cancelQty = Decimal.min(w.qty.minus(w.returnQty), D(l.toDeliver))
      const last = w.qty.eq(l.toCredit)
      const share = w.qty.div(l.qty)
      const prior = (await tx.query(`SELECT COALESCE(sum(cl.net),0) AS net, COALESCE(sum(cl.vat),0) AS vat, COALESCE(sum(cl.doc_discount),0) AS doc FROM credit_note_line cl JOIN credit_note cn ON cn.company_id=cl.company_id AND cn.id=cl.credit_id
                                       WHERE cl.company_id=$1 AND cn.invoice_id=$2 AND cl.invoice_line_no=$3`, [p.companyId, id, l.lineNo])).rows[0]
      const net = last ? D(l.net).minus(prior.net) : r2(D(l.net).mul(share))
      const vat = last ? D(l.vat).minus(prior.vat) : r2(D(l.vat).mul(share))
      rows.push({ ...l, take: w.qty, ret: w.returnQty, retBatches: w.returnBatches, cancelQty, netC: net, vatC: vat, docC: last ? D(l.docDiscount).minus(prior.doc) : r2(D(l.docDiscount).mul(share)) })
    }
    const subtotal = rows.reduce((s, r) => s.plus(r.netC), D(0)), vat = rows.reduce((s, r) => s.plus(r.vatC), D(0))
    const before = (await tx.query<{ ro: string; total: string }>('SELECT COALESCE(sum(round_off),0) AS ro, COALESCE(sum(total),0) AS total FROM credit_note WHERE company_id=$1 AND invoice_id=$2', [p.companyId, id])).rows[0]!
    const whole = v.lines.every(l => (rows.find(r => r.lineNo === l.lineNo)?.take ?? D(0)).eq(l.toCredit))
    const roundOff = b.roundOff !== undefined ? r2(b.roundOff) : whole ? D(v.roundOff).minus(before.ro) : D(0)
    const total = withRoundOff(subtotal.plus(vat), roundOff)
    if (b.roundOff !== undefined && roundOff.gt(0) && D(before.total).plus(total).gt(v.total)) throw badRequest(`The round-off would credit more than invoice ${v.docNo} came to (${D(v.total).toFixed(2)}).`)
    const applied = Decimal.min(total, D(v.outstanding))
    const cid = randomUUID()
    const docNo = await nextDocNo(tx, p.companyId, 'CN', b.date)
    const anyReturn = rows.some(r => r.ret.gt(0))
    await tx.query(`INSERT INTO credit_note (company_id, id, doc_no, doc_date, invoice_id, customer_id, reason, return_wh, subtotal, vat, total, applied, posted_by, return_group, round_off, cost_centre)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [p.companyId, cid, docNo, b.date, id, v.customerId, b.reason, anyReturn ? v.wh : null, subtotal.toFixed(2), vat.toFixed(2), total.toFixed(2), applied.toFixed(2), p.userId, group ?? null, roundOff.toFixed(2), v.costCentre ?? null])
    const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'CN', docId: cid, docNo, partyId: v.customerId }
    let returnedValue = D(0)
    const retBySku: { sku: string; value: Decimal; cc: string | null }[] = []
    for (const r of rows.sort(bySku)) {
      await tx.query('INSERT INTO credit_note_line (company_id, credit_id, invoice_line_no, sku, qty, returned_qty, net, vat, description, doc_discount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [p.companyId, cid, r.lineNo, r.sku, r.take.toFixed(4), r.ret.toFixed(4), r.netC.toFixed(2), r.vatC.toFixed(2), r.description, r.docC.toFixed(2)])
      await tx.query('UPDATE sales_invoice_line SET credited_qty = credited_qty + $4 WHERE company_id=$1 AND invoice_id=$2 AND line_no=$3', [p.companyId, id, r.lineNo, r.take.toFixed(4)])
      if (r.ret.gt(0)) {
        const unit = r4(D(r.deliveredValue).div(r.delivered))
        // A batch item comes back into the batches named, or by default the batches this invoice delivered, latest first.
        let batches = r.retBatches?.length ? r.retBatches : undefined
        if (!batches) {
          const out = (await tx.query<{ batch_no: string; qty: string }>(
            `SELECT m.batch_no, sum(m.qty_out) - COALESCE((SELECT sum(r.qty_in) FROM stock_move r JOIN credit_note c ON c.company_id=r.company_id AND c.id=r.doc_id
                                                            WHERE r.company_id=m.company_id AND c.invoice_id=$2 AND r.sku=m.sku AND r.batch_no=m.batch_no), 0) AS qty
               FROM stock_move m JOIN delivery_note d ON d.company_id=m.company_id AND d.id=m.doc_id
              WHERE m.company_id=$1 AND (d.invoice_id=$2 OR d.id IN (SELECT delivery_id FROM delivery_invoice WHERE company_id=$1 AND invoice_id=$2)) AND m.sku=$3 AND m.batch_no IS NOT NULL GROUP BY m.company_id, m.sku, m.batch_no
              ORDER BY max(m.id) DESC`,
            [p.companyId, id, r.sku])).rows
          if (out.length) {
            batches = []
            let need = r.ret
            for (const x of out) {
              if (need.lte(0)) break
              const q = Decimal.min(need, D(x.qty))
              if (q.gt(0)) { batches.push({ batchNo: x.batch_no, qty: q }); need = need.minus(q) }
            }
          }
        }
        const res = await stockIn(tx, doc, { sku: r.sku, wh: v.wh, qty: r.ret, unitCost: unit, kind: 'return_in', newStock: true, batches })
        returnedValue = returnedValue.plus(res.value)
        retBySku.push({ sku: r.sku, value: res.value, cc: r.costCentre ?? v.costCentre ?? null })
      }
      // Credited and no longer to be delivered: release what the order still holds for it.
      const undelivered = r.cancelQty
      const rso = r.soId ?? v.soId // D14: the line's own order on an invoice of several orders
      if (undelivered.gt(0) && rso && r.soLineNo) {
        const res = (await tx.query(`SELECT reserved_qty FROM sales_line WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3 FOR UPDATE`, [p.companyId, rso, r.soLineNo])).rows[0]
        const rel = Decimal.min(undelivered, D(res?.reserved_qty ?? 0))
        if (rel.gt(0)) {
          await tx.query('SELECT 1 FROM stock_balance WHERE company_id=$1 AND sku=$2 AND wh=$3 FOR UPDATE', [p.companyId, r.sku, v.wh])
          await tx.query('UPDATE stock_balance SET reserved = reserved - $4 WHERE company_id=$1 AND sku=$2 AND wh=$3', [p.companyId, r.sku, v.wh, rel.toFixed(4)])
          await tx.query(`UPDATE sales_line SET reserved_qty = reserved_qty - $4 WHERE company_id=$1 AND doc_kind='so' AND doc_id=$2 AND line_no=$3`, [p.companyId, rso, r.soLineNo, rel.toFixed(4)])
        }
        // the rest of what was credited no longer waits for stock, and released stock goes to the next waiting orders
        await reduceBackOrder(tx, p.companyId, rso, r.soLineNo, undelivered.minus(rel))
        if (rel.gt(0)) await fillBackOrders(tx, p.companyId, r.sku, v.wh)
      }
    }
    await tx.query('UPDATE sales_invoice SET credited = credited + $3 WHERE company_id=$1 AND id=$2', [p.companyId, id, applied.toFixed(2)])
    // sales and cost of sales are reversed on the cost centre of each item (else the customer's, else the branch's)
    const led = await itemPosting(tx, p.companyId, rows.map(r => r.sku)), iccs = led.costCentres
    // the discount on the whole invoice and its round-off come back out of their own ledgers
    const adjLed = await adjustLedgers(tx, p.companyId)
    const jl: PostLine[] = [
      ...rows.map((r): PostLine => ({ ...led.to('sales', r.sku), debit: r.netC.plus(r.docC), ccDefault: r.costCentre ?? v.costCentre ?? iccs.get(r.sku) ?? null })), { purpose: 'vat_out', debit: vat },
      ...rows.map((r): PostLine => ({ ...adjLed.salesDiscount, credit: r.docC, ccDefault: r.costCentre ?? v.costCentre ?? iccs.get(r.sku) ?? null, narration: 'Discount on the whole invoice' })), roundOffLine(adjLed, roundOff.neg()),
      { purpose: 'ar', credit: applied, partyId: v.customerId }, { purpose: 'customer_advance', credit: total.minus(applied), partyId: v.customerId },
      ...led.split('inventory', 'debit', retBySku), ...retBySku.map((x): PostLine => ({ ...led.to('cogs', x.sku), credit: x.value, ccDefault: x.cc ?? iccs.get(x.sku) ?? null })),
    ]
    const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: v.branchId, sourceType: 'credit_note', sourceId: cid,
      narration: `Credit note ${docNo} on invoice ${v.docNo}: ${b.reason}`, costCentre: await invoiceCostCentre(tx, p.companyId, v.id, v.customerId), lines: jl })
    await recordHeldCredit(tx, p, { kind: 'customer', partyId: v.customerId, branchId: v.branchId, date: b.date, amount: total.minus(applied), bankAccount: '',
      ref: `Credit note ${docNo}`, note: `Credit note ${docNo} on invoice ${v.docNo} above what the invoice still owed` })
    await audit(tx, p, 'credit', 'sales_invoice', id, null, { creditNote: docNo, total: total.toFixed(2), reason: b.reason }, ip)
    const after = (await readInvoice(tx, p.companyId, id))!
    return { ...after, actions: await invActs(tx, p, after), creditNote: { id: cid, docNo, subtotal: subtotal.toFixed(2), vat: vat.toFixed(2), roundOff: roundOff.toFixed(2), total: total.toFixed(2), refundDue: total.minus(applied).toFixed(2) }, journal: j?.docNo ?? null }
  }

  const CreditOneZ = z.object({ invoiceId: z.string().min(1), date: docDate, roundOff: RoundOffIn, reason: z.string().trim().min(3).max(300),
    lines: z.array(z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), returnQty: decIn('Returned quantity', 4, false).default(D(0)), returnBatches: z.array(BatchInZ).max(200).optional() })).min(1) })
  /* 16 Dec 8.2: the sales returns, callable from a return request once approved (routes/returns.ts) */
  posters.invoice = async (tx, p, raw, ip) => {
    const { invoiceId, ...b } = CreditOneZ.parse(raw)
    const r = await creditInvoice(tx, p, invoiceId, b, ip)
    const lines = b.lines.map(l => ({ sku: r.lines.find(x => x.lineNo === l.lineNo)?.sku ?? '', qty: l.qty.toFixed(), back: l.returnQty.toFixed(), ref: r.docNo }))
    return { result: r, branchId: r.branchId, partyId: r.customerId, total: r.creditNote.total, lines, refs: [r.docNo], docs: [{ type: 'credit_note', id: r.creditNote.id, docNo: r.creditNote.docNo }] }
  }
  app.post('/sales-invoices/:id/credit-note', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'create')) throw forbidden('Your role cannot issue credit notes.')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, tx => returnOrRequest(tx, p, 'invoice', { ...(req.body as object), invoiceId: id }, req.ip))
  })

  /**
   * One return over several invoices of a customer (Phase 3, 16 Dec): the user picks what comes back from each invoice
   * in one step, and one credit note is posted per invoice (each stays tied to its own tax invoice for VAT), all in one
   * transaction and linked by one return_group. The invoices must be the customer's, in one branch and one currency.
   */
  const creditMany = async (tx: Tx, p: Principal, raw: unknown, ip: string) => {
    const LineZ = z.object({ lineNo: z.number().int().positive(), qty: decIn('Quantity', 4, true), returnQty: decIn('Returned quantity', 4, false).default(D(0)), returnBatches: z.array(BatchInZ).max(200).optional() })
    const b = z.object({ customerId: z.string().min(1, 'Choose the customer.'), date: docDate, reason: z.string().trim().min(3).max(300),
      invoices: z.array(z.object({ invoiceId: z.string().min(1), roundOff: RoundOffIn, lines: z.array(LineZ).min(1).max(500) })).min(2, 'Choose at least two invoices; for one, use the credit note on that invoice.').max(30) }).parse(raw)
    if (new Set(b.invoices.map(x => x.invoiceId)).size !== b.invoices.length) throw badRequest('An invoice is listed twice.')
      // lock in a fixed order so two users returning on the same invoices cannot deadlock
      const ids = b.invoices.map(x => x.invoiceId).sort()
      let first: { branchId: string; currency: string | null; fxRate: string | null; docNo: string } | null = null
      for (const id of ids) {
        const v = await readInvoice(tx, p.companyId, id)
        if (!v || !canBranch(p, v.branchId)) throw notFound('Invoice')
        if (v.customerId !== b.customerId) throw badRequest(`Invoice ${v.docNo} is for another customer.`)
        if (!first) first = { branchId: v.branchId, currency: v.currency, fxRate: v.fxRate, docNo: v.docNo }
        else if (v.branchId !== first.branchId) throw badRequest(`Invoice ${v.docNo} is in another branch than ${first.docNo}. Return it on its own.`)
        else if ((v.currency ?? '') !== (first.currency ?? '') || (v.fxRate ?? '') !== (first.fxRate ?? '')) throw badRequest(`Invoice ${v.docNo} is in another currency or rate than ${first.docNo}. Return it on its own.`)
      }
      const group = randomUUID()
      const notes: { id: string; docNo: string; invoiceId: string; invoiceNo: string; total: string; refundDue: string }[] = []
      const lines: RetLine[] = []
      for (const x of [...b.invoices].sort((a, c) => a.invoiceId < c.invoiceId ? -1 : 1)) {
        const r = await creditInvoice(tx, p, x.invoiceId, { date: b.date, reason: b.reason, roundOff: x.roundOff, lines: x.lines }, ip, group)
        notes.push({ id: r.creditNote.id, docNo: r.creditNote.docNo, invoiceId: x.invoiceId, invoiceNo: r.docNo, total: r.creditNote.total, refundDue: r.creditNote.refundDue })
        for (const l of x.lines) lines.push({ sku: r.lines.find(y => y.lineNo === l.lineNo)?.sku ?? '', qty: l.qty.toFixed(), back: l.returnQty.toFixed(), ref: r.docNo })
      }
      notes.sort((a, c) => a.docNo.localeCompare(c.docNo))
      await audit(tx, p, 'post', 'credit_note_group', group, null, { customerId: b.customerId, creditNotes: notes.map(n => n.docNo), invoices: notes.map(n => n.invoiceNo), reason: b.reason }, ip)
      const total = notes.reduce((t, n) => t.plus(n.total), D(0)), refundDue = notes.reduce((t, n) => t.plus(n.refundDue), D(0))
      return { result: { group, creditNotes: notes, total: total.toFixed(2), refundDue: refundDue.toFixed(2) }, branchId: first!.branchId, partyId: b.customerId, total: total.toFixed(2),
        lines, refs: notes.map(n => n.invoiceNo), docs: notes.map(n => ({ type: 'credit_note', id: n.id, docNo: n.docNo })) }
  }
  posters.invoices = creditMany
  app.post('/credit-notes/many', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'create')) throw forbidden('Your role cannot issue credit notes.')
    return withCompany(db, p.companyId, tx => returnOrRequest(tx, p, 'invoices', req.body, req.ip))
  })

  /**
   * A sales return or credit note without an invoice (9 Dec: start at any stage): the customer, each item with the
   * price credited, and what comes back into the store chosen. Dr Sales and VAT output; Cr Advances from Customers
   * (held for the customer, to set against their invoices or refund). Goods taken back come in at the item's current
   * cost: Dr Inventory, Cr Cost of sales. No minimum price applies: it is a credit, not a sale.
   */
  const creditDirect = async (tx: Tx, p: Principal, raw: unknown, ip: string) => {
    const b = z.object({ customerId: z.string().min(1, 'Choose the customer.'), date: docDate, reason: z.string().trim().min(3).max(300), wh: z.string().optional(), branchId: z.string().optional(), costCentre: CostCentreIn, docDiscount: DocDiscountIn, roundOff: RoundOffIn,
      lines: z.array(z.object({ sku: z.string().trim().min(1), description: LineDesc, qty: decIn('Quantity', 4, true), unitPrice: decIn('Price', 4, false),
        taxCode: z.string().trim().toUpperCase().optional(), returnQty: decIn('Returned quantity', 4, false).optional(), returnBatches: z.array(BatchInZ).max(200).optional() })).min(1).max(500) }).parse(raw)
      const c = await customer(tx, p.companyId, b.customerId, true)
      const w = b.wh ? await warehouse(tx, p.companyId, b.wh) : null
      const branchId = w?.branchId ?? b.branchId
      if (!branchId) throw badRequest('Choose the store the goods come back to, or the branch the credit belongs to.')
      if (w && b.branchId && b.branchId !== w.branchId) throw badRequest(`${w.name} is not in the branch chosen.`)
      requireBranch(p, branchId)
      await proc.requireStep(tx, p, 'sales', 'sales_return', branchId)
      await checkCostCentres(tx, p.companyId, b)
      const rows: { sku: string; qty: Decimal; ret: Decimal; batches?: z.infer<typeof BatchInZ>[]; unitPrice: Decimal; tax: { code: string; rate: Decimal }; stock: boolean; name: string; description: string }[] = []
      for (const l of b.lines) {
        const it = (await tx.query<{ name: string; kind: string; tax_code: string; decimals: number; has_variants: boolean }>(
          'SELECT i.name, i.kind, i.tax_code, i.has_variants, u.decimals FROM item i JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom WHERE i.company_id=$1 AND i.sku=$2', [p.companyId, l.sku])).rows[0]
        if (!it) throw notFound(`Item ${l.sku}`)
        if (it.has_variants) throw badRequest(`${l.sku} is a variant template. Choose one of its variants, such as ${l.sku}-…`)
        checkQty(l.qty, it.decimals, l.sku)
        const stock = it.kind === 'stock'
        const ret = stock ? (l.returnQty ?? l.qty) : D(0)
        if (ret.gt(l.qty)) throw badRequest(`${l.sku}: you cannot take back more than you credit.`)
        if (ret.gt(0) && !w) throw badRequest('Choose the store the goods come back to.')
        let code = l.taxCode ?? it.tax_code
        if (c.vat_treatment === 'zero' && code === 'SR') code = 'ZR'
        rows.push({ sku: l.sku, qty: l.qty, ret, batches: l.returnBatches, unitPrice: l.unitPrice, tax: await taxCode(tx, p.companyId, code), stock, name: toPlain(l.description ?? '') || it.name, description: l.description })
      }
      let calc: ReturnType<typeof calcDocument>
      try { calc = calcDocument(rows.map((r, i) => ({ key: String(i), qty: r.qty, unitPrice: r.unitPrice, vatRate: r.tax.rate })), b.docDiscount ?? 0) } catch (e) { throw badRequest((e as Error).message) }
      const roundOff = r2(b.roundOff ?? 0), subtotal = calc.taxable, vat = calc.vat, total = withRoundOff(subtotal.plus(vat), roundOff)
      const cid = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'CN', b.date)
      const anyReturn = rows.some(r => r.ret.gt(0))
      await tx.query(`INSERT INTO credit_note (company_id, id, doc_no, doc_date, invoice_id, customer_id, reason, return_wh, subtotal, vat, total, applied, posted_by, branch_id, round_off, cost_centre)
                      VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8,$9,$10,0,$11,$12,$13,$14)`,
        [p.companyId, cid, docNo, b.date, c.id, b.reason, anyReturn ? w!.id : null, subtotal.toFixed(2), vat.toFixed(2), total.toFixed(2), p.userId, branchId, roundOff.toFixed(2), b.costCentre ?? null])
      const doc = { companyId: p.companyId, userId: p.userId, date: b.date, docType: 'CN', docId: cid, docNo, partyId: c.id }
      let returnedValue = D(0)
      const retBySku: { sku: string; value: Decimal }[] = []
      for (const [i, r] of rows.entries()) {
        const cl = calc.lines[i]!
        await tx.query('INSERT INTO credit_note_line (company_id, credit_id, line_no, sku, qty, returned_qty, net, vat, tax_code, unit_price, description, doc_discount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
          [p.companyId, cid, i + 1, r.sku, r.qty.toFixed(4), r.ret.toFixed(4), cl.taxable.toFixed(2), cl.vat.toFixed(2), r.tax.code, r.unitPrice.toFixed(4), r.description, cl.docDiscountShare.toFixed(2)])
        if (r.ret.gt(0)) {
          const cost = (await tx.query<{ avg_cost: string }>('SELECT avg_cost FROM item_cost WHERE company_id=$1 AND sku=$2', [p.companyId, r.sku])).rows[0]
          const std = (await tx.query<{ std_cost: string }>('SELECT std_cost FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, r.sku])).rows[0]!
          const unit = cost && D(cost.avg_cost).gt(0) ? D(cost.avg_cost) : D(std.std_cost)
          const res = await stockIn(tx, doc, { sku: r.sku, wh: w!.id, qty: r.ret, unitCost: r4(unit), kind: 'return_in', newStock: true, batches: r.batches })
          returnedValue = returnedValue.plus(res.value)
          retBySku.push({ sku: r.sku, value: res.value })
        }
      }
      const led = await itemPosting(tx, p.companyId, rows.map(r => r.sku)), iccs = led.costCentres
      const adjLed = await adjustLedgers(tx, p.companyId)
      const jl: PostLine[] = [
        ...rows.map((r, i): PostLine => ({ ...led.to('sales', r.sku), debit: calc.lines[i]!.taxable.plus(calc.lines[i]!.docDiscountShare), ccDefault: b.costCentre ?? iccs.get(r.sku) ?? null })), { purpose: 'vat_out', debit: vat },
        ...rows.map((r, i): PostLine => ({ ...adjLed.salesDiscount, credit: calc.lines[i]!.docDiscountShare, ccDefault: b.costCentre ?? iccs.get(r.sku) ?? null, narration: 'Discount on the whole credit note' })), roundOffLine(adjLed, roundOff.neg()),
        { purpose: 'customer_advance', credit: total, partyId: c.id },
        ...led.split('inventory', 'debit', retBySku), ...retBySku.map((x): PostLine => ({ ...led.to('cogs', x.sku), credit: x.value, ccDefault: b.costCentre ?? iccs.get(x.sku) ?? null })),
      ]
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'credit_note', sourceId: cid,
        narration: `Credit note ${docNo} for ${c.name} (no invoice): ${b.reason}`, costCentre: b.costCentre ?? await partyCostCentre(tx, p.companyId, c.id), lines: jl })
      await recordHeldCredit(tx, p, { kind: 'customer', partyId: c.id, branchId, date: b.date, amount: total, bankAccount: '',
        ref: `Credit note ${docNo}`, note: `Credit note ${docNo} without an invoice` })
      await audit(tx, p, 'post', 'credit_note', cid, null, { docNo, invoiceId: null, total: total.toFixed(2), reason: b.reason, lines: rows.map(r => ({ sku: r.sku, qty: r.qty.toFixed(), returned: r.ret.toFixed() })) }, ip)
      return { result: { id: cid, docNo, subtotal: subtotal.toFixed(2), vat: vat.toFixed(2), roundOff: roundOff.toFixed(2), total: total.toFixed(2), refundDue: total.toFixed(2), journal: j?.docNo ?? null },
        branchId, partyId: c.id, total: total.toFixed(2), lines: rows.map(r => ({ sku: r.sku, qty: r.qty.toFixed(), back: r.ret.toFixed() })), refs: [], docs: [{ type: 'credit_note', id: cid, docNo }] }
  }
  posters.direct = creditDirect
  app.post('/credit-notes', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'create')) throw forbidden('Your role cannot issue credit notes.')
    return withCompany(db, p.companyId, tx => returnOrRequest(tx, p, 'direct', req.body, req.ip))
  })

  // ---- Customer receipts ---------------------------------------------------
  /** Money received from a customer into a bank or cash account, settling invoices; any remainder is an advance. */
  app.post('/customer-receipts', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'post')) throw forbidden('Your role cannot record receipts.')
    const b = z.object({
      customerId: z.string().min(1), date: docDate, bankAccount: z.string().min(1), amount: decIn('Amount', 2, true), reference: z.string().max(60).default(''), branchId: z.string().optional(),
      allocations: z.array(z.object({ invoiceId: z.string().min(1), amount: decIn('Allocated amount', 2, true) })).max(200).default([]),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await customer(tx, p.companyId, b.customerId, true)
      const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.bankAccount])).rows[0]
      if (!bank || !bank.active || !bank.bank) throw badRequest('Receive into a bank or cash account.')
      await checkBankCurrency(tx, p.companyId, b.bankAccount, null)
      let allocated = D(0)
      let branchId = b.branchId
      const seen = new Set<string>()
      const allocs: { id: string; amount: Decimal }[] = []
      for (const a of [...b.allocations].sort((x, y) => x.invoiceId < y.invoiceId ? -1 : 1)) {
        if (seen.has(a.invoiceId)) throw badRequest('An invoice is listed twice.')
        seen.add(a.invoiceId)
        const inv = (await tx.query<{ doc_no: string; customer_id: string; total: string; paid: string; credited: string; branch_id: string; date: string }>(
          `SELECT doc_no, customer_id, total, paid, credited, branch_id, to_char(doc_date,'YYYY-MM-DD') AS date FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, a.invoiceId])).rows[0]
        if (!inv || inv.customer_id !== c.id) throw badRequest('An invoice does not belong to this customer.')
        // money received before the invoice existed settles it only once it exists: keep it as an advance and apply it then (financial review 9 Dec)
        if (b.date < inv.date) throw badRequest(`Invoice ${inv.doc_no} is dated ${inv.date}, after this receipt. Leave it unallocated (it is kept as an advance) and apply it to the invoice from there.`)
        // each invoice settled must be in a branch the user works in, not only the receipt (security review B17)
        requireBranch(p, inv.branch_id)
        const open = D(inv.total).minus(inv.paid).minus(inv.credited)
        if (a.amount.gt(open)) throw conflict(`Invoice ${inv.doc_no} has ${open.toFixed(2)} outstanding; you allocated ${a.amount.toFixed(2)}.`)
        branchId ??= inv.branch_id
        allocated = allocated.plus(a.amount)
        allocs.push({ id: a.invoiceId, amount: a.amount })
      }
      if (allocated.gt(b.amount)) throw badRequest(`Allocations (${allocated.toFixed(2)}) are more than the amount received (${b.amount.toFixed(2)}).`)
      if (!branchId) throw badRequest('Choose the branch for this receipt.')
      requireBranch(p, branchId)
      const advance = b.amount.minus(allocated)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'RCT', b.date)
      await tx.query(`INSERT INTO customer_receipt (company_id, id, doc_no, doc_date, customer_id, bank_account, amount, advance, reference, branch_id, posted_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, docNo, b.date, c.id, b.bankAccount, b.amount.toFixed(2), advance.toFixed(2), b.reference, branchId, p.userId])
      gatePosting(tx, p, 'receipt', id)
      for (const a of allocs) {
        await tx.query('INSERT INTO customer_receipt_allocation (company_id, receipt_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, a.id, a.amount.toFixed(2)])
        await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, a.id, a.amount.toFixed(2)])
      }
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'customer_receipt', sourceId: id,
        narration: `Receipt ${docNo} from ${c.name}${b.reference ? ` (${b.reference})` : ''}`,
        lines: [{ account: b.bankAccount, debit: b.amount }, { purpose: 'ar', credit: allocated, partyId: c.id }, { purpose: 'customer_advance', credit: advance, partyId: c.id }] })
      await recordHeldCredit(tx, p, { kind: 'customer', partyId: c.id, branchId, date: b.date, amount: advance, bankAccount: b.bankAccount,
        ref: `Receipt ${docNo}`, note: allocated.gt(0) ? `Receipt ${docNo} above the invoices it settled` : `Receipt ${docNo} on account` })
      await audit(tx, p, 'post', 'customer_receipt', id, null, { docNo, customerId: c.id, amount: b.amount.toFixed(2) }, req.ip)
      return { id, docNo, allocated: allocated.toFixed(2), advance: advance.toFixed(2), journal: j?.docNo ?? null }
    })
  })

  /**
   * Money received in the currency of a foreign-currency invoice. The invoice clears at its own rate; the bank takes
   * the money at the day's rate; the difference is a realised exchange gain or loss.
   */
  app.post('/customer-receipts/foreign', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'post')) throw forbidden('Your role cannot record receipts.')
    const b = z.object({ invoiceId: z.string().min(1), ...ForeignSettleIn, date: docDate }).parse(req.body)
    return orHold(app, req, { docType: 'receipt', path: '/customer-receipts/foreign', payload: req.body, text: `Foreign receipt ${b.reference}`.trim() }, () => withCompany(db, p.companyId, async tx => {
      const inv = (await tx.query<{ doc_no: string; customer_id: string; total: string; paid: string; credited: string; branch_id: string; currency: string | null; fx_rate: string | null; fx_total: string | null }>(
        'SELECT doc_no, customer_id, total, paid, credited, branch_id, currency, fx_rate, fx_total FROM sales_invoice WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, b.invoiceId])).rows[0]
      if (!inv) throw notFound('Invoice')
      if (!inv.currency || !inv.fx_rate) throw badRequest(`${inv.doc_no} is in ${await baseCurrency(tx, p.companyId)}. Use the normal receipt.`)
      requireBranch(p, inv.branch_id)
      const c = await customer(tx, p.companyId, inv.customer_id, true)
      const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.bankAccount])).rows[0]
      if (!bank || !bank.active || !bank.bank) throw badRequest('Receive into a bank or cash account.')
      await checkBankCurrency(tx, p.companyId, b.bankAccount, inv.currency)
      const open = D(inv.total).minus(inv.paid).minus(inv.credited)
      if (!open.gt(0)) throw conflict(`${inv.doc_no} is already settled.`)
      const s = foreignSettle(open, D(inv.fx_rate), b.amount, b.rate, inv.currency, inv.doc_no, { total: D(inv.total), fxTotal: inv.fx_total ? D(inv.fx_total) : null })
      if ('error' in s) throw conflict(s.error!)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'RCT', b.date)
      await tx.query(`INSERT INTO customer_receipt (company_id, id, doc_no, doc_date, customer_id, bank_account, amount, advance, reference, branch_id, posted_by, currency, fx_rate, fx_amount, fx_diff)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, b.date, c.id, b.bankAccount, s.cash.toFixed(2), b.reference, inv.branch_id, p.userId, inv.currency, b.rate.toFixed(6), b.amount.toFixed(2), s.diff.toFixed(2)])
      gatePosting(tx, p, 'receipt', id)
      await tx.query('INSERT INTO customer_receipt_allocation (company_id, receipt_id, invoice_id, amount, fx_amount, doc_rate, fx_diff) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, b.invoiceId, s.settle.toFixed(2), b.amount.toFixed(4), D(inv.fx_rate).toFixed(6), s.diff.toFixed(2)])
      await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, b.invoiceId, s.settle.toFixed(2)])
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: inv.branch_id, sourceType: 'customer_receipt', sourceId: id, bankCurrency: inv.currency,
        narration: `Receipt ${docNo} from ${c.name}: ${inv.currency} ${b.amount.toFixed(2)} at ${b.rate.toFixed()} for ${inv.doc_no}${b.reference ? ` (${b.reference})` : ''}`,
        lines: [{ account: b.bankAccount, debit: s.cash }, { purpose: 'ar', credit: s.settle, partyId: c.id },
          s.diff.gt(0) ? { purpose: 'fx', credit: s.diff } : { purpose: 'fx', debit: s.diff.neg() }] })
      await audit(tx, p, 'post', 'customer_receipt', id, null, { docNo, invoice: inv.doc_no, currency: inv.currency, amount: b.amount.toFixed(2), rate: b.rate.toFixed(), aed: s.cash.toFixed(2), diff: s.diff.toFixed(2) }, req.ip)
      return { id, docNo, allocated: s.settle.toFixed(2), received: s.cash.toFixed(2), diff: s.diff.toFixed(2), journal: j?.docNo ?? null }
    }))
  })

  /**
   * The prices this customer was last invoiced for an item, newest first, for the popup on a sales line.
   * Net unit price is after the line discount. Only invoices in branches this user can see.
   */
  app.get('/sales/last-prices', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ customerId: z.string().min(1), sku: z.string().trim().toUpperCase().min(1), limit: z.coerce.number().int().min(1).max(20).default(5) }).parse(req.query)
    const branches = p.branches === 'all' ? null : p.branches
    const r = await cq(db, p.companyId,
      `SELECT v.id AS "invoiceId", v.doc_no AS "docNo", v.doc_date AS date, w.branch_id AS "branchId", l.qty, l.unit_price AS "unitPrice", l.discount,
              round(l.net / l.qty, 4) AS "netUnitPrice", l.tax_code AS "taxCode", l.credited_qty AS credited
         FROM sales_invoice_line l JOIN sales_invoice v ON v.company_id=l.company_id AND v.id=l.invoice_id
         JOIN warehouse w ON w.company_id=v.company_id AND w.id=v.wh
        WHERE l.company_id=$1 AND v.customer_id=$2 AND l.sku=$3 AND ($4::text[] IS NULL OR v.branch_id = ANY($4))${roleDocsSql(p, 'v')}
        ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT $5`, [p.companyId, q.customerId, q.sku, branches, q.limit])
    return { customerId: q.customerId, sku: q.sku, last: r.rows[0] ?? null, history: r.rows }
  })

  // ---- Cash sale collection ------------------------------------------------
  /**
   * When each cash sale's money actually came in. A cash sale is settled on the date of the receipt or credit
   * note that cleared it; days to collect = settled date − invoice date. Late = more than the company's
   * allowed days. Management (finance view) sees every salesman; a salesperson sees their own sales.
   */
  const cashRows = async (p: Principal, f: { from?: string; to?: string; salesmanId?: string; asOf: string }) => {
    const mineOnly = !can(p, 'finance', 'view')
    const branches = p.branches === 'all' ? null : p.branches
    const r = await cq(db, p.companyId,
      `WITH settle AS (
         SELECT x.invoice_id, max(x.d) AS last_date FROM (
           SELECT a.invoice_id, r.doc_date AS d FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id WHERE a.company_id=$1
           UNION ALL SELECT n.invoice_id, n.doc_date FROM credit_note n WHERE n.company_id=$1
           UNION ALL SELECT a.invoice_id, k.doc_date FROM contra_invoice a JOIN contra k ON k.company_id=a.company_id AND k.id=a.contra_id WHERE a.company_id=$1) x GROUP BY x.invoice_id)
       SELECT v.id AS "invoiceId", v.doc_no AS "docNo", v.doc_date AS date, v.customer_id AS "customerId", c.name AS "customerName",
              v.salesman_id AS "salesmanId", u.name AS "salesmanName", v.branch_id AS "branchId", v.total, v.total - v.paid - v.credited AS outstanding,
              CASE WHEN v.paid + v.credited >= v.total THEN s.last_date END AS "settledOn",
              CASE WHEN v.paid + v.credited >= v.total THEN s.last_date - v.doc_date END AS "daysToCollect",
              CASE WHEN v.paid + v.credited < v.total THEN $2::date - v.doc_date END AS "daysOpen",
              co.cash_collect_days AS "allowedDays"
         FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
         JOIN company co ON co.id=v.company_id
         LEFT JOIN app_user u ON u.company_id=v.company_id AND u.id=v.salesman_id
         LEFT JOIN settle s ON s.invoice_id=v.id
        WHERE v.company_id=$1 AND v.sale_type='cash' AND v.doc_date <= $2
          AND ($3::date IS NULL OR v.doc_date >= $3) AND ($4::date IS NULL OR v.doc_date <= $4)
          AND ($5::text IS NULL OR v.salesman_id = $5) AND ($6::text[] IS NULL OR v.branch_id = ANY($6))
        ORDER BY v.doc_date DESC, v.doc_no DESC`,
      [p.companyId, f.asOf, f.from ?? null, f.to ?? null, mineOnly ? p.userId : (f.salesmanId ?? null), branches])
    return r.rows.map(x => {
      const allowed = Number(x.allowedDays)
      const status = x.settledOn ? (Number(x.daysToCollect) <= allowed ? 'collected' : 'collected_late') : (Number(x.daysOpen) > allowed ? 'overdue' : 'open')
      return { ...x, status }
    })
  }

  app.get('/sales/cash-collection', async req => {
    const p = me(req)
    requireSalesView(p)
    const q = z.object({ from: dateStr.optional(), to: dateStr.optional(), salesmanId: z.string().optional(), asOf: dateStr.optional() }).parse(req.query)
    const rows = await cashRows(p, { ...q, asOf: q.asOf ?? today() })
    const by = new Map<string, { salesmanId: string; salesmanName: string; cashSales: number; amount: Decimal; collected: number; collectedLate: number; overdue: number; overdueAmount: Decimal; days: number; settled: number }>()
    for (const r of rows) {
      const k = r.salesmanId ?? ''
      const g = by.get(k) ?? { salesmanId: k, salesmanName: r.salesmanName ?? '', cashSales: 0, amount: D(0), collected: 0, collectedLate: 0, overdue: 0, overdueAmount: D(0), days: 0, settled: 0 }
      g.cashSales++; g.amount = g.amount.plus(r.total)
      if (r.status === 'collected') g.collected++
      if (r.status === 'collected_late') g.collectedLate++
      if (r.status === 'overdue') { g.overdue++; g.overdueAmount = g.overdueAmount.plus(r.outstanding) }
      if (r.settledOn) { g.days += Number(r.daysToCollect); g.settled++ }
      by.set(k, g)
    }
    const salesmen = [...by.values()].map(g => ({ salesmanId: g.salesmanId, salesmanName: g.salesmanName, cashSales: g.cashSales, amount: g.amount.toFixed(2),
      collectedOnTime: g.collected, collectedLate: g.collectedLate, overdue: g.overdue, overdueAmount: g.overdueAmount.toFixed(2),
      avgDaysToCollect: g.settled ? (g.days / g.settled).toFixed(1) : null })).sort((a, b) => b.overdue - a.overdue || b.collectedLate - a.collectedLate)
    return { allowedDays: rows[0]?.allowedDays ?? (await cq(db, p.companyId, 'SELECT cash_collect_days FROM company WHERE id=$1', [p.companyId])).rows[0].cash_collect_days, salesmen, rows }
  })

  /**
   * Alerts for the signed-in user: cash sales not collected within the allowed days (all for management,
   * own for a salesperson), and batches expired or expiring soon in the user's branches (inventory users).
   */
  app.get('/alerts', async req => {
    const p = me(req)
    const out: Record<string, unknown>[] = []
    if (can(p, 'sales', 'view') || can(p, 'finance', 'view')) {
      const rows = (await cashRows(p, { asOf: today() })).filter(r => r.status === 'overdue')
      out.push(...rows.map(r => ({
        type: 'cash_sale_uncollected', severity: Number(r.daysOpen) > Number(r.allowedDays) + 7 ? 'high' : 'medium',
        invoiceId: r.invoiceId, docNo: r.docNo, customerName: r.customerName, salesmanName: r.salesmanName, amount: r.outstanding, daysOpen: Number(r.daysOpen),
        message: `Cash sale ${r.docNo} to ${r.customerName} by ${r.salesmanName ?? 'unknown'}: AED ${D(r.outstanding).toFixed(2)} not collected after ${r.daysOpen} days.`,
      })))
    }
    // Credit given to a poorly rated customer against the system's advice, for management, for 14 days.
    if (can(p, 'finance', 'view')) {
      const rows = (await cq(db, p.companyId,
        `SELECT a.at, a.entity_id AS "customerId", c.name AS "customerName", u.name AS "userName", a.after
           FROM audit_log a JOIN party c ON c.company_id=a.company_id AND c.id=a.entity_id LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
          WHERE a.company_id=$1 AND a.action='risk_override' AND a.at > now() - interval '14 days' ORDER BY a.at DESC`, [p.companyId])).rows
      out.push(...rows.map(r => ({
        type: 'risky_credit_sale', severity: 'high', customerId: r.customerId, customerName: r.customerName, userName: r.userName, at: r.at,
        grade: r.after.grade, amount: r.after.amount, reason: r.after.reason,
        message: `${r.userName ?? 'Someone'} gave AED ${D(r.after.amount).toFixed(2)} credit to ${r.customerName} (rated ${r.after.grade}) on ${r.after.doc}. Reason: ${r.after.reason}`,
      })))
    }
    if (can(p, 'inventory', 'view')) {
      const branches = p.branches === 'all' ? null : p.branches
      const rows = (await cq(db, p.companyId,
        `SELECT s.sku, i.name, s.wh, w.name AS "whName", s.batch_no AS "batchNo", b.expiry_date AS "expiryDate", s.on_hand AS "onHand", b.expiry_date - $2::date AS days, i.uom,
                COALESCE((SELECT json_agg(json_build_object('uom', u.uom, 'factor', u.factor::text)) FROM item_unit u WHERE u.company_id=s.company_id AND u.sku=s.sku), '[]') AS units
           FROM stock_batch s JOIN item_batch b ON b.company_id=s.company_id AND b.sku=s.sku AND b.batch_no=s.batch_no
           JOIN item i ON i.company_id=s.company_id AND i.sku=s.sku JOIN warehouse w ON w.company_id=s.company_id AND w.id=s.wh JOIN company c ON c.id=s.company_id
          WHERE s.company_id=$1 AND s.on_hand > 0 AND b.expiry_date IS NOT NULL AND b.expiry_date <= $2::date + c.expiry_alert_days
            AND ($3::text[] IS NULL OR w.branch_id = ANY($3))
          ORDER BY b.expiry_date, s.sku`, [p.companyId, today(), branches])).rows
      out.push(...rows.map(r => {
        const days = Number(r.days)
        return { type: days <= 0 ? 'batch_expired' : 'batch_expiring', severity: days <= 0 ? 'high' : days <= 7 ? 'medium' : 'low',
          sku: r.sku, wh: r.wh, batchNo: r.batchNo, expiryDate: r.expiryDate, onHand: r.onHand, daysToExpiry: days,
          message: days <= 0 ? `${r.name} batch ${r.batchNo} in ${r.whName} expired on ${r.expiryDate}: ${inPacks(r.onHand, r.uom, r.units)} still in stock.`
                             : `${r.name} batch ${r.batchNo} in ${r.whName} expires in ${days} days (${r.expiryDate}): ${inPacks(r.onHand, r.uom, r.units)} in stock.` }
      }))
    }
    return out
  })

  /** The ledgers the discount on a whole bill and the round-off are posted to (client, 26 Dec), with the standard ones used while none is chosen. */
  app.get('/settings/bill-adjustments', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, `SELECT c.sales_discount_account AS "salesDiscountAccount", c.purchase_discount_account AS "purchaseDiscountAccount", c.round_off_account AS "roundOffAccount",
        (SELECT code FROM account a WHERE a.company_id=c.id AND a.purpose='discount_allowed') AS "salesDiscountStandard", (SELECT code FROM account a WHERE a.company_id=c.id AND a.purpose='discount_received') AS "purchaseDiscountStandard",
        (SELECT code FROM account a WHERE a.company_id=c.id AND a.purpose='rounding') AS "roundOffStandard" FROM company c WHERE c.id=$1`, [p.companyId])).rows[0]
  })
  app.put('/settings/bill-adjustments', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can change this setting.')
    const acc = z.string().trim().min(1).max(20).nullable()
    const b = z.object({ salesDiscountAccount: acc, purchaseDiscountAccount: acc, roundOffAccount: acc }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      for (const [code, purpose, what] of [[b.salesDiscountAccount, 'discount_allowed', 'the sales discount'], [b.purchaseDiscountAccount, 'discount_received', 'the purchase discount'], [b.roundOffAccount, 'rounding', 'the round-off']] as const) {
        if (!code) continue
        const a = (await tx.query<{ type: string; bank: boolean; active: boolean; purpose: string | null }>('SELECT type, bank, active, purpose FROM account WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0]
        if (!a || !a.active) throw badRequest(`Account ${code} does not exist or is inactive.`)
        // an account other postings use for something else (sales, cost of sales, VAT…) would mix the two
        if (a.bank || !['Income', 'Expense'].includes(a.type) || (a.purpose && a.purpose !== purpose)) throw badRequest(`Account ${code} cannot take ${what}. Choose an income or expense account that is not used for something else.`)
      }
      const before = (await tx.query('SELECT sales_discount_account AS "salesDiscountAccount", purchase_discount_account AS "purchaseDiscountAccount", round_off_account AS "roundOffAccount" FROM company WHERE id=$1', [p.companyId])).rows[0]
      await tx.query('UPDATE company SET sales_discount_account=$2, purchase_discount_account=$3, round_off_account=$4 WHERE id=$1', [p.companyId, b.salesDiscountAccount, b.purchaseDiscountAccount, b.roundOffAccount])
      await audit(tx, p, 'update', 'company_setting', 'bill_adjustments', before, b, req.ip)
      return b
    })
  })

  app.get('/settings/cash-collection', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, 'SELECT cash_collect_days AS "cashCollectDays" FROM company WHERE id=$1', [p.companyId])).rows[0]
  })
  app.put('/settings/cash-collection', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can change this setting.')
    const b = z.object({ cashCollectDays: z.number().int().min(0).max(30) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT cash_collect_days FROM company WHERE id=$1', [p.companyId])).rows[0]
      await tx.query('UPDATE company SET cash_collect_days=$2 WHERE id=$1', [p.companyId, b.cashCollectDays])
      await audit(tx, p, 'update', 'company_setting', 'cash_collect_days', before, b, req.ip)
      return b
    })
  })

  /** Receivables by customer, aged by days past due (invoice date plus the customer's credit days). */
  app.get('/receivables', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'view') && !can(p, 'sales', 'view')) throw forbidden()
    const q = z.object({ asOf: dateStr.optional() }).parse(req.query)
    const asOf = q.asOf ?? today()
    const branches = p.branches === 'all' ? null : p.branches
    const r = await cq(db, p.companyId,
      `SELECT v.customer_id AS "customerId", c.name AS "customerName", c.credit_limit AS "creditLimit",
              sum(v.total - v.paid - v.credited)::numeric(14,2) AS outstanding,
              sum(CASE WHEN $2::date - v.due_date <= 0 THEN v.total - v.paid - v.credited ELSE 0 END)::numeric(14,2) AS current,
              sum(CASE WHEN $2::date - v.due_date BETWEEN 1 AND 30 THEN v.total - v.paid - v.credited ELSE 0 END)::numeric(14,2) AS "d1_30",
              sum(CASE WHEN $2::date - v.due_date BETWEEN 31 AND 60 THEN v.total - v.paid - v.credited ELSE 0 END)::numeric(14,2) AS "d31_60",
              sum(CASE WHEN $2::date - v.due_date BETWEEN 61 AND 90 THEN v.total - v.paid - v.credited ELSE 0 END)::numeric(14,2) AS "d61_90",
              sum(CASE WHEN $2::date - v.due_date > 90 THEN v.total - v.paid - v.credited ELSE 0 END)::numeric(14,2) AS "over90"
         FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
        WHERE v.company_id=$1 AND v.paid + v.credited < v.total AND v.doc_date <= $2 AND ($3::text[] IS NULL OR v.branch_id = ANY($3))
        GROUP BY v.customer_id, c.name, c.credit_limit ORDER BY outstanding DESC`, [p.companyId, asOf, branches])
    return { asOf, rows: r.rows }
  })
  // ---- Point of sale ---------------------------------------------------------
  // A till sells from one store. Each sale is a cash tax invoice to the walk-in customer (or a chosen one),
  // delivered at once; card goes to the bank, cash stays in the till until the shift is counted and banked.
  const PosLineIn = z.object({ sku: z.string().trim().toUpperCase().min(1), qty: decIn('Quantity', 4, true), batches: z.array(BatchOutZ).max(200).optional(), price: decIn('Price', 4, false), discPct: z.union([z.string(), z.number()]).default(0).transform((v, ctx) => {
    const n = Number(v); if (!(n >= 0 && n <= 100)) { ctx.addIssue({ code: 'custom', message: 'Discount must be between 0 and 100%.' }); return z.NEVER } return D(n) }) })
  const money = (field: string) => z.union([z.string(), z.number()]).default(0).transform((v, ctx) => {
    try { return parseDec(v === '' ? 0 : v, field, { min: 0, dp: 2, max: '999999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER } })
  const POS_MAX_DISC = 15
  async function acct(tx: Tx, companyId: string, purpose: string) {
    const r = await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1 AND purpose=$2 AND active ORDER BY code LIMIT 1', [companyId, purpose])
    if (!r.rows[0]) throw badRequest(`No active account is set up for "${purpose}". Ask Finance to check the chart of accounts.`)
    return r.rows[0].code
  }
  async function walkIn(tx: Tx, companyId: string) {
    const r = await tx.query<{ id: string }>(`SELECT id FROM party WHERE company_id=$1 AND id='c-walkin'`, [companyId])
    if (!r.rows[0]) await tx.query(`INSERT INTO party (company_id, id, kind, code, name, city, credit_days, currency) VALUES ($1,'c-walkin','customer','C-WALK','Walk-in customer','',0,(SELECT base_currency FROM company WHERE id=$1)) ON CONFLICT DO NOTHING`, [companyId])
    return 'c-walkin'
  }
  async function shiftRow(tx: Tx, companyId: string, id: string, lock = false) {
    const r = await tx.query<{ id: string; doc_no: string; terminal_id: string; float: string; status: string; wh: string; branch_id: string; name: string }>(
      `SELECT s.id, s.doc_no, s.terminal_id, s.float, s.status, t.wh, w.branch_id, t.name FROM pos_shift s JOIN pos_terminal t ON t.company_id=s.company_id AND t.id=s.terminal_id
         JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.wh WHERE s.company_id=$1 AND s.id=$2${lock ? ' FOR UPDATE OF s' : ''}`, [companyId, id])
    if (!r.rows[0]) throw notFound('Shift')
    return r.rows[0]
  }
  async function shiftCash(tx: Tx, companyId: string, shiftId: string) {
    return D((await tx.query<{ c: string }>('SELECT COALESCE(sum(cash),0) AS c FROM pos_sale WHERE company_id=$1 AND shift_id=$2', [companyId, shiftId])).rows[0]!.c)
  }

  app.get('/pos', async req => {
    const p = me(req)
    requireSalesView(p)
    const branches = p.branches === 'all' ? null : p.branches
    return withCompany(db, p.companyId, async tx => {
      const terminals = (await tx.query(`SELECT t.id, t.name, t.wh FROM pos_terminal t JOIN warehouse w ON w.company_id=t.company_id AND w.id=t.wh
                                          WHERE t.company_id=$1 AND t.active AND ($2::text[] IS NULL OR w.branch_id = ANY($2)) ORDER BY t.name`, [p.companyId, branches])).rows
      const ids = terminals.map(t => t.id)
      const shifts = (await tx.query(`SELECT id, doc_no AS no, terminal_id AS "terminalId", opened_by AS "openedBy", opened_on AS "openedOn", float::float8 AS float, status,
                                             closed_on AS "closedOn", closed_by AS "closedBy", counted::float8 AS counted, expected::float8 AS expected, variance::float8 AS variance, journal_no AS "journalNo"
                                        FROM pos_shift WHERE company_id=$1 AND terminal_id = ANY($2) ORDER BY doc_no`, [p.companyId, ids])).rows
      const shiftIds = shifts.map(s => s.id)
      const sales = (await tx.query(`SELECT id, doc_no AS no, shift_id AS "shiftId", sale_date AS date, invoice_id AS "invoiceId", customer_id AS "customerId", net::float8 AS net, vat::float8 AS vat,
                                            total::float8 AS total, cash::float8 AS cash, card::float8 AS card, change::float8 AS change, card_ref AS "cardRef", sold_by AS by, doc_discount::float8 AS "docDiscount", round_off::float8 AS "roundOff",
                                            COALESCE((SELECT json_agg(json_build_object('sku', l.sku, 'qty', l.qty::float8, 'price', l.price::float8, 'discPct', l.disc_pct::float8, 'net', l.net::float8) ORDER BY l.line_no)
                                                        FROM pos_sale_line l WHERE l.company_id=s.company_id AND l.sale_id=s.id), '[]') AS lines
                                       FROM pos_sale s WHERE company_id=$1 AND shift_id = ANY($2) ORDER BY doc_no`, [p.companyId, shiftIds])).rows
      return { terminals, shifts, sales }
    })
  })

  app.post('/pos/terminals', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create') && !can(p, 'finance', 'post')) throw forbidden('Only the owner or Finance can set up a till.')
    const b = z.object({ name: z.string().trim().min(1, 'Name the till.').max(80), wh: z.string().min(1, 'Choose the store the till sells from.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const w = await warehouse(tx, p.companyId, b.wh)
      requireBranch(p, w.branchId)
      if ((await tx.query('SELECT 1 FROM pos_terminal WHERE company_id=$1 AND lower(name)=lower($2) AND active', [p.companyId, b.name])).rows[0]) throw conflict(`A till called ${b.name} already exists.`)
      const id = randomUUID()
      await tx.query('INSERT INTO pos_terminal (company_id, id, name, wh) VALUES ($1,$2,$3,$4)', [p.companyId, id, b.name, w.id])
      await audit(tx, p, 'create', 'pos_terminal', id, null, { name: b.name, wh: w.id }, req.ip)
      return { id, name: b.name, wh: w.id }
    })
  })

  /** Rename a till, or sell from another store, between shifts. A till that has sold stays in its branch, because its shifts are listed there. */
  app.put('/pos/terminals/:id', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create') && !can(p, 'finance', 'post')) throw forbidden('Only the owner or Finance can set up a till.')
    const { id } = req.params as { id: string }
    const b = z.object({ name: z.string().trim().min(1, 'Name the till.').max(80), wh: z.string().min(1, 'Choose the store the till sells from.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tx.query<{ name: string; wh: string; active: boolean }>('SELECT name, wh, active FROM pos_terminal WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!t || !t.active) throw notFound('Till')
      const old = (await tx.query<{ branch_id: string }>('SELECT branch_id FROM warehouse WHERE company_id=$1 AND id=$2', [p.companyId, t.wh])).rows[0]!.branch_id
      requireBranch(p, old)
      if ((await tx.query(`SELECT 1 FROM pos_shift WHERE company_id=$1 AND terminal_id=$2 AND status='Open'`, [p.companyId, id])).rowCount) throw conflict(`${t.name} has an open shift. Close it first.`)
      if (b.wh !== t.wh) {
        const w = await warehouse(tx, p.companyId, b.wh)
        requireBranch(p, w.branchId)
        if (w.branchId !== old && (await tx.query('SELECT 1 FROM pos_shift WHERE company_id=$1 AND terminal_id=$2 LIMIT 1', [p.companyId, id])).rowCount) throw conflict(`${t.name} has already sold in its branch. Choose a store there, or add another till for the other branch.`)
      }
      if ((await tx.query('SELECT 1 FROM pos_terminal WHERE company_id=$1 AND lower(name)=lower($2) AND active AND id <> $3', [p.companyId, b.name, id])).rowCount) throw conflict(`A till called ${b.name} already exists.`)
      await tx.query('UPDATE pos_terminal SET name=$3, wh=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, b.wh])
      await audit(tx, p, 'update', 'pos_terminal', id, { name: t.name, wh: t.wh }, { name: b.name, wh: b.wh }, req.ip)
      return { id, name: b.name, wh: b.wh }
    })
  })

  app.post('/pos/shifts', async req => {
    const p = me(req)
    requireSell(p)
    const b = z.object({ terminalId: z.string().min(1, 'Choose a till.'), float: money('Opening float'), date: docDate }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tx.query<{ id: string; name: string; wh: string; active: boolean }>('SELECT id, name, wh, active FROM pos_terminal WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, b.terminalId])).rows[0]
      if (!t || !t.active) throw notFound('Till')
      const w = await warehouse(tx, p.companyId, t.wh)
      requireBranch(p, w.branchId)
      if ((await tx.query(`SELECT 1 FROM pos_shift WHERE company_id=$1 AND terminal_id=$2 AND status='Open'`, [p.companyId, t.id])).rows[0]) throw conflict(`${t.name} already has an open shift. Close it first.`)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'SHIFT', b.date)
      await tx.query('INSERT INTO pos_shift (company_id, id, doc_no, terminal_id, opened_by, opened_on, float) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, docNo, t.id, p.userId, b.date, b.float.toFixed(2)])
      // the float leaves petty cash for the till drawer (Dr Till Cash, Cr Petty Cash); it goes back when the shift closes
      const fj = b.float.gt(0) ? await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: w.branchId, sourceType: 'pos_float', sourceId: id,
        narration: `${docNo} opening float for ${t.name}`, lines: [{ purpose: 'till', debit: b.float }, { purpose: 'cash', credit: b.float }] }) : null
      await audit(tx, p, 'open', 'pos_shift', id, null, { docNo, till: t.name, float: b.float.toFixed(2), journal: fj?.docNo ?? null }, req.ip)
      return { id, no: docNo, journal: fj?.docNo ?? null }
    })
  })

  app.post('/pos/sales', async req => {
    const p = me(req)
    requireSell(p)
    const b = z.object({ shiftId: z.string().min(1, 'Open a shift first.'), lines: z.array(PosLineIn).min(1, 'Scan or add at least one item.').max(200), cash: money('Cash'), card: money('Card'),
      cardRef: z.string().trim().max(10).optional(), customerId: z.string().min(1).optional(), docDiscount: DocDiscountIn, roundOff: RoundOffIn }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const sh = await shiftRow(tx, p.companyId, b.shiftId, true)
      requireBranch(p, sh.branch_id)
      if (sh.status !== 'Open') throw conflict(`${sh.doc_no} is closed. Open a new shift.`)
      for (const l of b.lines) if (l.discPct.gt(POS_MAX_DISC)) throw conflict(`Discount on ${l.sku} is above ${POS_MAX_DISC}%. A manager must give it from Sales Orders.`)
      const date = today()
      const c = await customer(tx, p.companyId, b.customerId ?? await walkIn(tx, p.companyId))
      if (b.customerId) refuseFrozen(c)
      // The till prices each line at its discounted unit price, as the receipt shows.
      // A pack's price per piece (600 for a carton of 144) keeps its 4 decimals: to the fils, that carton was charged 600.48.
      const units = b.lines.map(l => ({ ...l, unit: l.price.mul(D(100).minus(l.discPct)).div(100).toDecimalPlaces(l.price.decimalPlaces() > 2 ? 4 : 2, Decimal.ROUND_HALF_UP) }))
      const priced = await priceLines(tx, p, c, units.map(l => ({ sku: l.sku, description: '', qty: l.qty, unitPrice: l.unit, discount: D(0), batches: l.batches })), b.docDiscount, undefined, false, 2, b.roundOff)
      // the till's discount limit holds for the whole bill too; a round-off down counts with it, up to one dirham aside
      const off = b.lines.reduce((t, l) => t.plus(r2(l.price.mul(l.qty))), D(0)).minus(priced.subtotal), cut = Decimal.max(0, priced.roundOff.neg().minus(1))
      if (((b.docDiscount?.gt(0)) || cut.gt(0)) && off.plus(cut).gt(r2(priced.subtotal.plus(off).mul(POS_MAX_DISC).div(100)))) throw conflict(`The discount on this bill is above ${POS_MAX_DISC}%. A manager must give it from Sales Orders.`)
      // VAT on the whole bill (as the till shows it) when every line has the same rate; the rounding goes on the last line.
      const rates = new Set(priced.lines.map(l => l.tax.rate.toString()))
      if (rates.size === 1 && priced.lines.length > 1) {
        const want = r2(priced.subtotal.mul(priced.lines[0]!.tax.rate)), diff = want.minus(priced.vat)
        if (!diff.isZero()) { const last = priced.lines[priced.lines.length - 1]!; last.vat = last.vat.plus(diff); priced.vat = want; priced.total = withRoundOff(priced.subtotal.plus(want), priced.roundOff) }
      }
      const total = priced.total
      if (b.card.gt(total)) throw badRequest('The card amount is more than the bill. Put the rest in cash.')
      if (b.cash.plus(b.card).lt(total)) throw badRequest(`Short by ${total.minus(b.cash).minus(b.card).toFixed(2)}. Take more cash or card.`)
      if (b.card.gt(0) && !/^\d{4,6}$/.test(b.cardRef ?? '')) throw badRequest('Enter the card approval code from the terminal slip (4 to 6 digits).')
      const change = b.cash.plus(b.card).minus(total), cashKept = b.cash.minus(change)
      const inv = await postInvoice(tx, p, { date, cust: c, wh: sh.wh, branchId: sh.branch_id, customerRef: sh.doc_no, saleType: 'cash', salesmanId: p.userId, counter: true, roundOff: priced.roundOff,
        lines: priced.lines.map(l => ({ sku: l.sku, description: l.description, stock: l.stock, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, docShare: l.docShare, taxCode: l.tax.code, vatRate: l.tax.rate, net: l.net, vat: l.vat, batchChoice: l.batchChoice })) })
      // a counter sale waits for no rule, but it cannot use a customer or an item that nobody has approved yet
      await requireApproved(tx, p.companyId, 'invoice', [inv.id])
      if (priced.lines.some(l => l.stock)) await deliverInvoice(tx, p, inv.id, { date, vehicle: 'Counter' }, req.ip)
      if (b.card.gt(0)) await receiveWithInvoice(tx, p, { date, customer: c, invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total, branchId: sh.branch_id,
        payment: { bankAccount: await acct(tx, p.companyId, 'bank'), amount: b.card, reference: `Card ${b.cardRef}`, method: 'card' } })
      if (cashKept.gt(0)) await receiveWithInvoice(tx, p, { date, customer: c, invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total.minus(b.card), branchId: sh.branch_id,
        payment: { bankAccount: await acct(tx, p.companyId, 'till'), amount: cashKept, reference: sh.doc_no, method: 'cash' } })
      // Workflow Studio 1B: the customer is at the counter, so a sale here never waits for approval
      neverWaits(tx, p)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'POS', date)
      await tx.query(`INSERT INTO pos_sale (company_id, id, doc_no, shift_id, sale_date, invoice_id, customer_id, net, vat, total, cash, card, change, card_ref, sold_by, doc_discount, round_off)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [p.companyId, id, docNo, sh.id, date, inv.id, c.id, priced.subtotal.toFixed(2), priced.vat.toFixed(2), total.toFixed(2), cashKept.toFixed(2), b.card.toFixed(2), change.toFixed(2), b.card.gt(0) ? b.cardRef : null, p.userId, (b.docDiscount ?? D(0)).toFixed(2), priced.roundOff.toFixed(2)])
      let n = 0
      for (const l of units) await tx.query('INSERT INTO pos_sale_line (company_id, sale_id, line_no, sku, qty, price, disc_pct, net) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [p.companyId, id, ++n, l.sku, l.qty.toFixed(4), l.price.toFixed(4), l.discPct.toFixed(2), priced.lines[n - 1]!.net.toFixed(2)])
      await audit(tx, p, 'sell', 'pos_sale', id, null, { docNo, invoice: inv.docNo, total: total.toFixed(2), cash: cashKept.toFixed(2), card: b.card.toFixed(2) }, req.ip)
      return { id, no: docNo, invoiceId: inv.id, invoiceNo: inv.docNo, total: total.toFixed(2), change: change.toFixed(2) }
    })
  })

  app.post('/pos/shifts/:id/close', async req => {
    const p = me(req)
    requireSell(p)
    const { id } = req.params as { id: string }
    const b = z.object({ counted: z.union([z.string(), z.number()]).transform((v, ctx) => {
      if (v === '' || v == null) { ctx.addIssue({ code: 'custom', message: 'Enter the cash counted in the drawer.' }); return z.NEVER }
      try { return parseDec(v, 'Cash counted', { min: 0, dp: 2, max: '999999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER } }),
      note: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const sh = await shiftRow(tx, p.companyId, id, true)
      requireBranch(p, sh.branch_id)
      if (sh.status !== 'Open') throw conflict(`${sh.doc_no} is already closed.`)
      const date = today()
      const cash = await shiftCash(tx, p.companyId, sh.id)
      const float = D(sh.float), expected = float.plus(cash), variance = b.counted.minus(expected)
      if (variance.abs().gt(50) && !b.note) throw badRequest(`The drawer is ${variance.gt(0) ? 'over' : 'short'} by ${variance.abs().toFixed(2)}. Add a note before closing.`)
      const banked = b.counted.minus(float)
      // a float booked into the till when the shift opened goes back to petty cash (shifts opened before floats were booked keep the old posting)
      const floatBooked = float.gt(0) && !!(await tx.query(`SELECT 1 FROM journal WHERE company_id=$1 AND source_type='pos_float' AND source_id=$2`, [p.companyId, sh.id])).rowCount
      let journalNo: string | null = null
      if (!cash.isZero() || !variance.isZero() || floatBooked) {
        const lines: PostLine[] = []
        if (banked.gt(0)) lines.push({ purpose: 'bank', debit: banked }); else if (banked.lt(0)) lines.push({ purpose: 'bank', credit: banked.neg() })
        if (cash.gt(0)) lines.push({ purpose: 'till', credit: cash })
        if (floatBooked) lines.push({ purpose: 'cash', debit: float }, { purpose: 'till', credit: float })
        if (variance.lt(0)) lines.push({ purpose: 'cash_over_short', debit: variance.neg() }); else if (variance.gt(0)) lines.push({ purpose: 'cash_over_short', credit: variance })
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: sh.branch_id, sourceType: 'pos_shift', sourceId: sh.id,
          narration: `${sh.doc_no} till takings banked${variance.isZero() ? '' : `, cash ${variance.gt(0) ? 'over' : 'short'} ${variance.abs().toFixed(2)}`}`, lines })
        journalNo = j?.docNo ?? null
      }
      await tx.query(`UPDATE pos_shift SET status='Closed', closed_on=$3, closed_by=$4, counted=$5, expected=$6, variance=$7, note=$8, journal_no=$9 WHERE company_id=$1 AND id=$2`,
        [p.companyId, sh.id, date, p.userId, b.counted.toFixed(2), expected.toFixed(2), variance.toFixed(2), b.note || null, journalNo])
      await audit(tx, p, 'close', 'pos_shift', sh.id, null, { docNo: sh.doc_no, counted: b.counted.toFixed(2), expected: expected.toFixed(2), variance: variance.toFixed(2), note: b.note }, req.ip)
      return { id: sh.id, no: sh.doc_no, expected: expected.toFixed(2), variance: variance.toFixed(2), journal: journalNo }
    })
  })
}
