/**
 * Customer and supplier ratings, worked out from the company's own history.
 *
 * Every score is explainable: it is the sum of a few parts, and each part comes with a sentence in plain
 * words, so a salesman or a buyer can see why a customer is rated C, not just that it is. Ratings look at
 * the last 12 months (`asOf` minus 365 days); bills still open count whatever their date.
 */
import type { Tx } from './db.js'

export type Grade = 'A' | 'B' | 'C' | 'D' | 'NEW'
const gradeOf = (score: number): Grade => score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : 'D'
const LABEL: Record<Grade, string> = { A: 'Excellent', B: 'Good', C: 'Watch', D: 'Poor', NEW: 'New, not enough history' }
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const n = (x: unknown) => x == null ? 0 : Number(x)
const money = (x: number) => 'AED ' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pct = (x: number) => `${Math.round(x * 100)}%`
const round1 = (x: number) => Math.round(x * 10) / 10

export interface Part { part: string; points: number; outOf: number; note: string }
export interface CustomerRating {
  customerId: string; customerName: string; grade: Grade; label: string; score: number | null; advice: string
  reasons: string[]; parts: Part[]
  stats: {
    invoices: number; sales: string; outstanding: string; overdue: string; maxDaysOverdue: number
    settledInvoices: number; onTimeRate: number | null; avgDaysLate: number | null; avgDaysToPay: number | null
    marginPct: number | null; companyMarginPct: number | null; returnRate: number; lastSale: string | null; creditLimit: string; creditDays: number
  }
}

/** One query for every customer (or one), so the list and the single rating always agree. */
export async function customerRatings(tx: Tx, companyId: string, asOf: string, customerId?: string): Promise<CustomerRating[]> {
  const rows = (await tx.query(
    `WITH inv AS (
       SELECT v.* FROM sales_invoice v
        WHERE v.company_id=$1 AND ($3::text IS NULL OR v.customer_id=$3)
          AND (v.doc_date >= $2::date - 365 OR v.total - v.paid - v.credited > 0)),
     -- Settled by a receipt or by a contra against our bills.
     settle AS (
       SELECT x.invoice_id, max(x.d) AS last_pay FROM (
         SELECT a.invoice_id, r.doc_date AS d FROM customer_receipt_allocation a
           JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id WHERE a.company_id=$1
         UNION ALL SELECT a.invoice_id, k.doc_date FROM contra_invoice a
           JOIN contra k ON k.company_id=a.company_id AND k.id=a.contra_id WHERE a.company_id=$1) x
        GROUP BY x.invoice_id),
     pay AS (
       SELECT i.customer_id, i.total, i.doc_date, i.due_date, s.last_pay
         FROM inv i JOIN settle s ON s.invoice_id=i.id
        -- Credit sales only: a cash sale paid at the counter says nothing about paying on credit.
        WHERE i.total - i.paid - i.credited = 0 AND i.paid > 0 AND i.sale_type = 'credit'),
     line AS (
       SELECT i.customer_id,
              sum(CASE WHEN l.stock THEN l.net * l.delivered_qty / l.qty ELSE l.net END) AS revenue,
              sum(l.delivered_value) AS cost
         FROM inv i JOIN sales_invoice_line l ON l.company_id=i.company_id AND l.invoice_id=i.id
        WHERE NOT i.opening GROUP BY i.customer_id),
     cred AS (
       SELECT i.customer_id, sum(cn.total) AS credited_total,
              sum((SELECT coalesce(sum(CASE WHEN il.stock THEN cl.net * cl.returned_qty / cl.qty ELSE cl.net END), 0)
                     FROM credit_note_line cl JOIN sales_invoice_line il ON il.company_id=cl.company_id AND il.invoice_id=cn.invoice_id AND il.line_no=cl.invoice_line_no
                    WHERE cl.company_id=cn.company_id AND cl.credit_id=cn.id)) AS credited_revenue
         FROM inv i JOIN credit_note cn ON cn.company_id=i.company_id AND cn.invoice_id=i.id GROUP BY i.customer_id),
     back AS (
       SELECT m.party_id AS customer_id, sum(m.value) AS returned_cost FROM stock_move m
        WHERE m.company_id=$1 AND m.doc_type='CN' AND m.move_date >= $2::date - 365 GROUP BY m.party_id)
     SELECT c.id, c.name, c.credit_limit, c.credit_days,
            (SELECT count(*) FROM inv i WHERE i.customer_id=c.id) AS invoices,
            (SELECT coalesce(sum(total), 0) FROM inv i WHERE i.customer_id=c.id) AS sales,
            (SELECT max(doc_date) FROM inv i WHERE i.customer_id=c.id) AS last_sale,
            (SELECT coalesce(sum(total - paid - credited), 0) FROM inv i WHERE i.customer_id=c.id) AS outstanding,
            (SELECT coalesce(sum(total - paid - credited), 0) FROM inv i WHERE i.customer_id=c.id AND total - paid - credited > 0 AND due_date < $2::date) AS overdue,
            (SELECT coalesce(max($2::date - due_date), 0) FROM inv i WHERE i.customer_id=c.id AND total - paid - credited > 0 AND due_date < $2::date) AS max_overdue,
            (SELECT count(*) FROM pay WHERE pay.customer_id=c.id) AS settled,
            (SELECT count(*) FROM pay WHERE pay.customer_id=c.id AND last_pay <= due_date) AS on_time,
            (SELECT sum(greatest(0, last_pay - due_date) * total) / nullif(sum(total), 0) FROM pay WHERE pay.customer_id=c.id) AS avg_late,
            (SELECT sum((last_pay - doc_date) * total) / nullif(sum(total), 0) FROM pay WHERE pay.customer_id=c.id) AS avg_to_pay,
            line.revenue, line.cost, cred.credited_total, cred.credited_revenue, back.returned_cost
       FROM party c
       LEFT JOIN line ON line.customer_id=c.id LEFT JOIN cred ON cred.customer_id=c.id LEFT JOIN back ON back.customer_id=c.id
      WHERE c.company_id=$1 AND c.kind='customer' AND ($3::text IS NULL OR c.id=$3)
      ORDER BY c.name`, [companyId, asOf, customerId ?? null])).rows
  // The company's own margin is the yardstick: a customer at the company average earns full marks.
  let rev = 0, cost = 0
  const margin = (r: Record<string, unknown>) => {
    const re = n(r.revenue) - n(r.credited_revenue), co = n(r.cost) - n(r.returned_cost)
    return re > 0 && n(r.cost) > 0 ? { re, co, m: (re - co) / re } : null
  }
  const all = customerId
    ? (await tx.query(`SELECT sum(CASE WHEN l.stock THEN l.net * l.delivered_qty / l.qty ELSE l.net END) AS revenue, sum(l.delivered_value) AS cost
                         FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id
                        WHERE v.company_id=$1 AND v.doc_date >= $2::date - 365 AND NOT v.opening AND l.delivered_value > 0`, [companyId, asOf])).rows[0]
    : null
  if (all) { rev = n(all.revenue); cost = n(all.cost) } else for (const r of rows) { const m = margin(r); if (m) { rev += m.re; cost += m.co } }
  const companyMargin = rev > 0 && cost > 0 ? (rev - cost) / rev : null
  return rows.map(r => rateCustomer(r, margin(r)?.m ?? null, companyMargin))
}

function rateCustomer(r: Record<string, unknown>, marginPct: number | null, companyMargin: number | null): CustomerRating {
  const invoices = n(r.invoices), sales = n(r.sales), overdue = n(r.overdue), maxOverdue = n(r.max_overdue)
  const settled = n(r.settled), onTimeRate = settled ? n(r.on_time) / settled : null
  const avgLate = r.avg_late == null ? null : round1(n(r.avg_late)), avgToPay = r.avg_to_pay == null ? null : round1(n(r.avg_to_pay))
  const returnRate = sales > 0 ? n(r.credited_total) / sales : 0
  const stats = {
    invoices, sales: sales.toFixed(2), outstanding: n(r.outstanding).toFixed(2), overdue: overdue.toFixed(2), maxDaysOverdue: maxOverdue,
    settledInvoices: settled, onTimeRate: onTimeRate == null ? null : round1(onTimeRate * 100) / 100, avgDaysLate: avgLate, avgDaysToPay: avgToPay,
    marginPct: marginPct == null ? null : round1(marginPct * 100), companyMarginPct: companyMargin == null ? null : round1(companyMargin * 100),
    returnRate: Math.round(returnRate * 1000) / 1000, lastSale: (r.last_sale as string) ?? null, creditLimit: String(r.credit_limit), creditDays: n(r.credit_days),
  }
  const base = { customerId: r.id as string, customerName: r.name as string, stats }
  if (invoices < 2 && overdue === 0)
    return { ...base, grade: 'NEW', label: LABEL.NEW, score: null, parts: [],
      reasons: [invoices ? 'Only one invoice so far, so there is not enough history to rate.' : 'No sales in the last 12 months.'],
      advice: 'Not enough history yet. Keep to the credit limit until a payment record builds up.' }

  const parts: Part[] = []
  // Paying on time: 40 points.
  if (settled) {
    const pts = 25 * onTimeRate! + 15 * clamp(1 - avgLate! / 60)
    parts.push({ part: 'Pays on time', points: pts, outOf: 40,
      note: avgLate! < 1 ? `Paid ${pct(onTimeRate!)} of invoices by the due date.`
                         : `Paid ${pct(onTimeRate!)} of invoices by the due date; on average ${avgLate} days late.` })
  } else parts.push({ part: 'Pays on time', points: 20, outOf: 40, note: 'No invoice fully paid yet in the last 12 months.' })
  // Owing past the due date now: 25 points.
  parts.push({ part: 'Nothing overdue now', points: 25 * clamp(1 - maxOverdue / 90), outOf: 25,
    note: overdue > 0 ? `${money(overdue)} is overdue now, the oldest by ${maxOverdue} days.` : 'Nothing overdue now.' })
  // Profit: 20 points, measured against the company's own average margin.
  if (marginPct != null && companyMargin != null && companyMargin > 0)
    parts.push({ part: 'Profitable', points: 20 * clamp(marginPct / companyMargin), outOf: 20,
      note: `Gross margin ${round1(marginPct * 100)}% against the company average of ${round1(companyMargin * 100)}%.` })
  else parts.push({ part: 'Profitable', points: 10, outOf: 20, note: marginPct != null ? `Gross margin ${round1(marginPct * 100)}%.` : 'No delivered goods yet to measure profit on.' })
  // Returns and credit notes: 10 points; 20% or more of sales credited scores nothing.
  parts.push({ part: 'Few returns', points: 10 * clamp(1 - returnRate / 0.2), outOf: 10,
    note: returnRate > 0 ? `${pct(returnRate)} of sales came back as credit notes.` : 'No credit notes.' })
  // Buys regularly: 5 points, full at one invoice a month.
  parts.push({ part: 'Buys regularly', points: 5 * clamp(invoices / 12), outOf: 5, note: `${invoices} ${invoices === 1 ? 'invoice' : 'invoices'} in the last 12 months, ${money(sales)} in all.` })
  for (const p of parts) p.points = round1(p.points)
  const score = Math.round(parts.reduce((s, p) => s + p.points, 0))
  const grade = gradeOf(score)
  // The reasons lead with what pulls the score down most.
  const reasons = [...parts].sort((a, b) => (a.points / a.outOf) - (b.points / b.outOf)).map(p => p.note)
  const advice = grade === 'A' ? 'Excellent customer: pays on time and is profitable. Safe to give credit.'
    : grade === 'B' ? 'Good customer. Credit is fine within the limit.'
    : grade === 'C' ? 'Watch this customer: keep credit tight and collect what is overdue before selling more on credit.'
    : 'Poor history with this customer. Sell for cash, or collect the overdue amount before giving more credit.'
  return { ...base, grade, label: LABEL[grade], score, parts, reasons, advice }
}

export interface SupplierRating {
  supplierId: string; supplierName: string; grade: Grade; label: string; score: number | null; advice: string
  reasons: string[]; parts: Part[]
  stats: { orders: number; received: number; avgLeadDays: number | null; onTimeRate: number | null; avgDaysLate: number | null; fillRate: number | null; priceIndex: number | null; lastOrder: string | null; purchases: string }
}

/** Supplier ratings from purchase orders and goods receipts in the last 12 months. */
export async function supplierRatings(tx: Tx, companyId: string, asOf: string, supplierId?: string): Promise<SupplierRating[]> {
  const rows = (await tx.query(
    `WITH po AS (
       SELECT o.* FROM purchase_order o
        WHERE o.company_id=$1 AND o.status NOT IN ('draft','cancelled') AND o.doc_date >= $2::date - 365),
     grn AS (
       SELECT g.po_id, min(g.doc_date) AS first_in, max(g.doc_date) AS last_in FROM goods_receipt_order g
        WHERE g.company_id=$1 GROUP BY g.po_id),
     -- When the order was complete (or still is not), against when it was promised.
     due AS (
       SELECT o.supplier_id, o.id, o.doc_date, o.expected_date, o.status, grn.first_in,
              CASE WHEN o.status IN ('received','closed') THEN grn.last_in END AS done_on
         FROM po o LEFT JOIN grn ON grn.po_id=o.id),
     late AS (
       SELECT supplier_id,
              count(*) FILTER (WHERE expected_date IS NOT NULL AND (done_on IS NOT NULL OR expected_date < $2::date)) AS judged,
              count(*) FILTER (WHERE expected_date IS NOT NULL AND done_on IS NOT NULL AND done_on <= expected_date) AS on_time,
              avg(greatest(0, coalesce(done_on, $2::date) - expected_date)) FILTER (WHERE expected_date IS NOT NULL AND (done_on IS NOT NULL OR expected_date < $2::date)) AS avg_late,
              avg(first_in - doc_date) FILTER (WHERE first_in IS NOT NULL) AS lead,
              count(*) AS orders, count(first_in) AS received, max(doc_date) AS last_order
         FROM due GROUP BY supplier_id),
     fill AS (
       SELECT o.supplier_id, sum(l.received_qty) AS got, sum(l.qty) AS asked
         FROM po o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id
        WHERE o.status IN ('received','closed') OR (o.expected_date IS NOT NULL AND o.expected_date < $2::date)
        GROUP BY o.supplier_id),
     price AS (
       SELECT o.supplier_id, l.sku, l.qty, l.unit_price, o.total FROM po o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id),
     avgp AS (SELECT sku, sum(unit_price * qty) / nullif(sum(qty), 0) AS avg_price, count(DISTINCT supplier_id) AS sources FROM price GROUP BY sku),
     idx AS (
       SELECT p.supplier_id, sum(p.unit_price * p.qty) / nullif(sum(a.avg_price * p.qty), 0) AS price_index
         FROM price p JOIN avgp a ON a.sku=p.sku WHERE a.sources > 1 AND a.avg_price > 0 GROUP BY p.supplier_id)
     SELECT s.id, s.name, late.*, fill.got, fill.asked, idx.price_index,
            (SELECT coalesce(sum(total), 0) FROM po WHERE po.supplier_id=s.id) AS purchases
       FROM party s LEFT JOIN late ON late.supplier_id=s.id LEFT JOIN fill ON fill.supplier_id=s.id LEFT JOIN idx ON idx.supplier_id=s.id
      WHERE s.company_id=$1 AND s.kind='supplier' AND ($3::text IS NULL OR s.id=$3)
      ORDER BY s.name`, [companyId, asOf, supplierId ?? null])).rows
  return rows.map(rateSupplier)
}

function rateSupplier(r: Record<string, unknown>): SupplierRating {
  const orders = n(r.orders), received = n(r.received), judged = n(r.judged)
  const onTimeRate = judged ? n(r.on_time) / judged : null
  const avgLate = r.avg_late == null ? null : round1(n(r.avg_late)), lead = r.lead == null ? null : round1(n(r.lead))
  const fillRate = n(r.asked) > 0 ? n(r.got) / n(r.asked) : null
  const priceIndex = r.price_index == null ? null : Math.round(n(r.price_index) * 1000) / 1000
  const stats = { orders, received, avgLeadDays: lead, onTimeRate: onTimeRate == null ? null : Math.round(onTimeRate * 100) / 100, avgDaysLate: avgLate,
    fillRate: fillRate == null ? null : Math.round(fillRate * 1000) / 1000, priceIndex, lastOrder: (r.last_order as string) ?? null, purchases: n(r.purchases).toFixed(2) }
  const base = { supplierId: r.id as string, supplierName: r.name as string, stats }
  if (received < 2 && judged < 2)
    return { ...base, grade: 'NEW', label: LABEL.NEW, score: null, parts: [],
      reasons: [orders ? 'Fewer than two deliveries so far, so there is not enough history to rate.' : 'No purchase orders in the last 12 months.'],
      advice: 'Not enough history yet. Set an expected date on each order so delivery can be rated.' }
  const parts: Part[] = []
  // Delivers by the promised date: 45 points.
  if (onTimeRate != null)
    parts.push({ part: 'Delivers on time', points: 35 * onTimeRate + 10 * clamp(1 - avgLate! / 30), outOf: 45,
      note: avgLate! < 1 ? `Delivered ${pct(onTimeRate)} of orders by the expected date.` : `Delivered ${pct(onTimeRate)} of orders by the expected date; on average ${avgLate} days late.` })
  else parts.push({ part: 'Delivers on time', points: 22.5, outOf: 45, note: 'No expected dates on orders, so lateness cannot be measured.' })
  // Delivers the full quantity: 25 points; 80% or less of what was ordered scores nothing.
  if (fillRate != null)
    parts.push({ part: 'Delivers in full', points: 25 * clamp((fillRate - 0.8) / 0.2), outOf: 25,
      note: fillRate >= 0.999 ? 'Delivered everything ordered.' : `Delivered ${pct(fillRate)} of the quantity ordered.` })
  else parts.push({ part: 'Delivers in full', points: 12.5, outOf: 25, note: 'No completed orders yet to check quantities.' })
  // Price against other suppliers of the same items: 25 points; 10% dearer than average scores half.
  if (priceIndex != null)
    parts.push({ part: 'Good prices', points: 25 * clamp(1 - (priceIndex - 1) * 5), outOf: 25,
      note: priceIndex > 1.005 ? `Prices ${pct(priceIndex - 1)} above the average paid for the same items.`
          : priceIndex < 0.995 ? `Prices ${pct(1 - priceIndex)} below the average paid for the same items.` : 'Prices in line with other suppliers.' })
  else parts.push({ part: 'Good prices', points: 12.5, outOf: 25, note: 'No other supplier of the same items to compare prices with.' })
  // Quick to deliver: 5 points, full within a week, nothing at 45 days.
  if (lead != null) parts.push({ part: 'Quick to deliver', points: 5 * clamp(1 - (lead - 7) / 38), outOf: 5, note: `Goods arrive on average ${lead} days after the order.` })
  else parts.push({ part: 'Quick to deliver', points: 2.5, outOf: 5, note: 'No deliveries yet.' })
  for (const p of parts) p.points = round1(p.points)
  const score = Math.round(parts.reduce((s, p) => s + p.points, 0))
  const grade = gradeOf(score)
  const reasons = [...parts].sort((a, b) => (a.points / a.outOf) - (b.points / b.outOf)).map(p => p.note)
  const advice = grade === 'A' ? 'Excellent supplier: reliable and well priced.'
    : grade === 'B' ? 'Good supplier.'
    : grade === 'C' ? 'Watch this supplier: order early and check quantities on arrival.'
    : 'Poor record. Prefer another supplier where one is available.'
  return { ...base, grade, label: LABEL[grade], score, parts, reasons, advice }
}

export interface SupplierOption {
  supplierId: string; supplierName: string; lastPrice: string; lastDate: string; avgPrice: string; orders: number
  leadDays: number | null; grade: Grade; score: number | null; value: number; recommended: boolean; why: string
}

/**
 * Who to buy an item from: each supplier who has supplied it in the last two years, with their last
 * price and their rating. The recommendation weighs price and reliability equally.
 */
export async function supplierOptions(tx: Tx, companyId: string, asOf: string, sku: string): Promise<SupplierOption[]> {
  const rows = (await tx.query(
    `SELECT o.supplier_id AS id, s.name,
            (array_agg(l.unit_price ORDER BY o.doc_date DESC, o.doc_no DESC))[1] AS last_price, max(o.doc_date) AS last_date,
            sum(l.unit_price * l.qty) / nullif(sum(l.qty), 0) AS avg_price, count(DISTINCT o.id) AS orders,
            avg(g.first_in - o.doc_date) AS lead
       FROM purchase_order o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id
       JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
       LEFT JOIN (SELECT po_id, min(doc_date) AS first_in FROM goods_receipt_order WHERE company_id=$1 GROUP BY po_id) g ON g.po_id=o.id
      WHERE o.company_id=$1 AND l.sku=$3 AND o.status NOT IN ('draft','cancelled') AND o.doc_date >= $2::date - 730
      GROUP BY o.supplier_id, s.name`, [companyId, asOf, sku])).rows
  if (!rows.length) return []
  const ratings = new Map((await supplierRatings(tx, companyId, asOf)).map(r => [r.supplierId, r]))
  const cheapest = Math.min(...rows.map(r => n(r.last_price)).filter(x => x > 0))
  const out = rows.map(r => {
    const rt = ratings.get(r.id as string)!
    const priceScore = n(r.last_price) > 0 ? cheapest / n(r.last_price) : 1
    const value = Math.round((0.5 * priceScore + 0.5 * ((rt.score ?? 60) / 100)) * 100)
    return { supplierId: r.id as string, supplierName: r.name as string, lastPrice: n(r.last_price).toFixed(4), lastDate: r.last_date as string,
      avgPrice: n(r.avg_price).toFixed(4), orders: n(r.orders), leadDays: r.lead == null ? null : round1(n(r.lead)),
      grade: rt.grade, score: rt.score, value, recommended: false, why: '' }
  }).sort((a, b) => b.value - a.value || Number(a.lastPrice) - Number(b.lastPrice))
  const best = out[0]!
  best.recommended = true
  const cheap = out.reduce((a, b) => Number(b.lastPrice) < Number(a.lastPrice) ? b : a)
  best.why = out.length === 1 ? 'The only supplier of this item so far.'
    : cheap === best ? `Lowest last price (AED ${Number(best.lastPrice).toFixed(2)})${best.score != null ? ` and rated ${best.grade}` : ''}.`
    : `Rated ${best.grade} against ${cheap.supplierName}'s ${cheap.grade}: AED ${(Number(best.lastPrice) - Number(cheap.lastPrice)).toFixed(2)} more a unit, but more reliable.`
  for (const o of out.slice(1)) o.why = o === cheap ? `Cheapest, but rated ${o.grade}.` : `Rated ${o.grade}; last price AED ${Number(o.lastPrice).toFixed(2)}.`
  return out
}
