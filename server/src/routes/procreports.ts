import type { FastifyInstance } from 'fastify'
import { plainOf } from '../../../src/lib/richText.js'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { requirePerm, canBranch, badRequest, forbidden, roleDocsSql, type Principal } from '../access.js'
import { registerTypes } from './registers.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { foreignOpenOf } from '../fx.js'

/*
 * Procurement and payables reports (BRD v1.2: BR-43 payables ageing, BR-44 open payables printout, BR-45 purchase
 * register, BR-46 goods receipt register). Read only. Every figure is in the company's base currency, as the books
 * keep it; a foreign-currency bill also shows its own currency and the amount in it, and is never added to other
 * currencies except in base currency. Only the branches the user works in.
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const f2 = (d: Decimal) => d.toFixed(2)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000)

/** The ageing buckets by days past the due date (proposed in the BRD: 1–30, 31–60, 61–90, over 90). */
export const AP_BUCKETS = [
  { id: 'not_due', label: 'Not due' }, { id: 'due_today', label: 'Due today' }, { id: 'd1_30', label: '1–30 days' },
  { id: 'd31_60', label: '31–60 days' }, { id: 'd61_90', label: '61–90 days' }, { id: 'over90', label: 'Over 90 days' },
] as const
export type ApBucket = typeof AP_BUCKETS[number]['id']
export const bucketOf = (days: number): ApBucket => days < 0 ? 'not_due' : days === 0 ? 'due_today' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'over90'

interface Settlement { billId: string; date: string; kind: string; docNo: string; amount: string; reversedOn?: string | null }

/**
 * Open supplier bills as they stood at the end of `asOf`: bills dated on or before it, less what settled them on or
 * before it (payments, advances applied, cheques issued and not bounced or cancelled, contras, debit notes). Anything
 * the bill shows as settled that none of those explains is counted as settled before the date.
 */
export async function openPayables(tx: Tx, p: Principal, f: { asOf: string; supplierId?: string; branchId?: string; currency?: string }) {
  const bills = (await tx.query<{ id: string; docNo: string; supplierInvoiceNo: string; date: string; dueDate: string; supplierId: string; supplierName: string; supplierCode: string
    branchId: string; branchName: string; currency: string | null; fxRate: string | null; fxTotal: string | null; total: string; paid: string; opening: boolean; poNo: string | null; landedFor: string | null }>(
    `SELECT b.id, b.doc_no AS "docNo", b.supplier_invoice_no AS "supplierInvoiceNo", to_char(b.doc_date,'YYYY-MM-DD') AS date, to_char(b.due_date,'YYYY-MM-DD') AS "dueDate",
            b.supplier_id AS "supplierId", s.name AS "supplierName", s.code AS "supplierCode", b.branch_id AS "branchId", br.name AS "branchName", b.currency, b.fx_rate AS "fxRate", b.fx_total AS "fxTotal",
            b.total, b.paid, b.opening, o.doc_no AS "poNo", b.landed_for AS "landedFor"
       FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id JOIN branch br ON br.company_id=b.company_id AND br.id=b.branch_id
       LEFT JOIN purchase_order o ON o.company_id=b.company_id AND o.id=b.po_id
      WHERE b.company_id=$1 AND b.doc_date <= $2 AND ($3::text IS NULL OR b.supplier_id=$3) AND ($4::text IS NULL OR b.branch_id=$4) AND ($5::text[] IS NULL OR b.branch_id = ANY($5))
      ORDER BY s.name, b.due_date, b.doc_no`, [p.companyId, f.asOf, f.supplierId ?? null, f.branchId ?? null, branchesOf(p)])).rows
    .filter(b => !f.currency || (b.currency ?? 'BASE') === f.currency)
  const ids = bills.map(b => b.id)
  const st = ids.length ? (await tx.query<Settlement>(
    `SELECT a.bill_id AS "billId", to_char(sp.doc_date,'YYYY-MM-DD') AS date, 'Payment' AS kind, sp.doc_no AS "docNo", a.amount
       FROM supplier_payment_allocation a JOIN supplier_payment sp ON sp.company_id=a.company_id AND sp.id=a.payment_id WHERE a.company_id=$1 AND a.bill_id = ANY($2)
     UNION ALL
     SELECT x.doc_id, to_char(x.doc_date,'YYYY-MM-DD'), 'Advance applied', x.doc_no, x.amount FROM advance_application x WHERE x.company_id=$1 AND x.kind='supplier' AND x.doc_id = ANY($2)
     UNION ALL
     SELECT pa.doc_id, to_char(c.received_on,'YYYY-MM-DD'), 'Cheque issued', c.doc_no || ' (' || c.cheque_no || ')', pa.amount
       FROM pdc_allocation pa JOIN pdc c ON c.company_id=pa.company_id AND c.id=pa.pdc_id WHERE pa.company_id=$1 AND c.direction='out' AND c.status NOT IN ('Bounced','Cancelled') AND pa.doc_id = ANY($2)
     UNION ALL
     SELECT cb.bill_id, to_char(c.doc_date,'YYYY-MM-DD'), 'Contra', c.doc_no, cb.amount FROM contra_bill cb JOIN contra c ON c.company_id=cb.company_id AND c.id=cb.contra_id WHERE cb.company_id=$1 AND cb.bill_id = ANY($2)
     UNION ALL
     SELECT r.bill_id, to_char(r.doc_date,'YYYY-MM-DD'), 'Debit note', r.debit_note_no, r.applied FROM purchase_return r WHERE r.company_id=$1 AND r.applied > 0 AND r.bill_id = ANY($2)
     ORDER BY 2, 4`, [p.companyId, ids])).rows : []
  // MC-06: payments reversed, and when (a payment reversed on or before the date never settled anything)
  const reversedOn = new Map((await tx.query<{ doc_no: string; d: string }>(
    `SELECT sp.doc_no, to_char(r.doc_date,'YYYY-MM-DD') AS d FROM settlement_reversal r JOIN supplier_payment sp ON sp.company_id=r.company_id AND sp.id=r.source_id
      WHERE r.company_id=$1 AND r.kind='supplier_payment'`, [p.companyId])).rows.map(r => [r.doc_no, r.d]))
  for (const x of st) if (x.kind === 'Payment' && reversedOn.has(x.docNo)) x.reversedOn = reversedOn.get(x.docNo)
  const docs = bills.map(b => {
    // MC-06: a payment reversed on or before the date never settled the bill; one reversed after it still did then
    const all = st.filter(s => s.billId === b.id)
    const mine = all.filter(s => !s.reversedOn || s.reversedOn > f.asOf)
    const reversedAfter = all.filter(s => s.reversedOn && s.reversedOn > f.asOf && s.date <= f.asOf).reduce((t, s) => t.plus(s.amount), D(0))
    const known = mine.filter(s => !s.reversedOn).reduce((t, s) => t.plus(s.amount), D(0))
    const other = Decimal.max(0, D(b.paid).minus(known))
    const after = mine.filter(s => s.date > f.asOf && !s.reversedOn).reduce((t, s) => t.plus(s.amount), D(0))
    const settled = Decimal.min(D(b.total), Decimal.max(0, D(b.paid).minus(after).plus(reversedAfter)))
    const outstanding = D(b.total).minus(settled)
    const days = daysBetween(b.dueDate, f.asOf)
    const fx = b.currency && b.fxRate && D(b.fxRate).gt(0) ? D(b.fxRate) : null
    return {
      ...b, original: f2(D(b.total)), settled: f2(settled), outstanding: f2(outstanding), days, bucket: bucketOf(days),
      status: days < 0 ? 'not_due' : days === 0 ? 'due_today' : 'overdue',
      // MC-03: the bill's own-currency amounts, from its own-currency total when kept
      ...(fx ? { originalFx: f2(b.fxTotal ? D(b.fxTotal) : D(b.total).div(fx)), outstandingFx: f2(foreignOpenOf(outstanding, fx, { total: D(b.total), fxTotal: b.fxTotal ? D(b.fxTotal) : null })) } : {}),
      settlements: [...mine.filter(s => s.date <= f.asOf).map(({ billId: _b, reversedOn: _r, ...s }) => ({ ...s, amount: f2(D(s.amount)) })),
        ...(other.gt(0) ? [{ date: '', kind: 'Other settlement', docNo: '', amount: f2(other) }] : [])],
    }
  }).filter(d => D(d.outstanding).gt(0.005))
  return docs
}

/** What the supplier ledgers say at the end of `asOf`: Accounts Payable (credit balance) and advances paid (debit). */
async function ledgerAsOf(tx: Tx, p: Principal, f: { asOf: string; supplierId?: string; branchId?: string }) {
  return (await tx.query<{ partyId: string; name: string; ap: string; advance: string }>(
    `SELECT l.party_id AS "partyId", s.name,
            COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.purpose='ap'), 0) AS ap,
            COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.purpose='supplier_advance'), 0) AS advance
       FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
       JOIN party s ON s.company_id=l.company_id AND s.id=l.party_id
      WHERE l.company_id=$1 AND a.purpose IN ('ap','supplier_advance') AND j.journal_date <= $2 AND s.kind='supplier'
        AND ($3::text IS NULL OR l.party_id=$3) AND ($4::text IS NULL OR l.branch_id=$4) AND ($5::text[] IS NULL OR l.branch_id = ANY($5))
      GROUP BY l.party_id, s.name`, [p.companyId, f.asOf, f.supplierId ?? null, f.branchId ?? null, branchesOf(p)])).rows
}

const groupSum = <T>(rows: T[], key: (r: T) => string, val: (r: T) => Decimal) => {
  const m = new Map<string, Decimal>()
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? D(0)).plus(val(r)))
  return m
}

export async function procReportRoutes(app: FastifyInstance) {
  const db = app.db

  /**
   * BR-43 and BR-44: open payables at a date. `docs` are the open bills with their bucket and due status (the
   * drill-down and the printout); `suppliers` the ageing by supplier; `advances` money paid ahead and not yet applied,
   * kept apart; `control` the documents against the Accounts Payable ledger at the same date.
   */
  app.get('/reports/payables', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ asOf: dateStr.optional(), supplierId: z.string().optional(), branchId: z.string().optional(), currency: z.string().trim().toUpperCase().max(8).optional(),
      bucket: z.enum(AP_BUCKETS.map(b => b.id) as [ApBucket, ...ApBucket[]]).optional() }).parse(req.query)
    const asOf = q.asOf ?? today()
    if (asOf > today()) throw badRequest('The as-of date cannot be in the future.')
    if (q.branchId && !canBranch(p, q.branchId)) throw badRequest('You do not work in that branch.')
    return withCompany(db, p.companyId, async tx => {
      const all = await openPayables(tx, p, { asOf, supplierId: q.supplierId, branchId: q.branchId, currency: q.currency })
      const docs = q.bucket ? all.filter(d => d.bucket === q.bucket) : all
      const by = new Map<string, { supplierId: string; name: string; code: string; currencies: Set<string>; buckets: Record<ApBucket, Decimal>; total: Decimal; docs: number; oldest: number }>()
      for (const d of docs) {
        const r = by.get(d.supplierId) ?? { supplierId: d.supplierId, name: d.supplierName, code: d.supplierCode, currencies: new Set<string>(), buckets: Object.fromEntries(AP_BUCKETS.map(b => [b.id, D(0)])) as Record<ApBucket, Decimal>, total: D(0), docs: 0, oldest: -Infinity }
        r.buckets[d.bucket] = r.buckets[d.bucket].plus(d.outstanding)
        r.total = r.total.plus(d.outstanding); r.docs++; r.oldest = Math.max(r.oldest, d.days)
        r.currencies.add(d.currency ?? '')
        by.set(d.supplierId, r)
      }
      const suppliers = [...by.values()].sort((a, b) => b.total.comparedTo(a.total) || a.name.localeCompare(b.name)).map(r => ({
        supplierId: r.supplierId, name: r.name, code: r.code, currencies: [...r.currencies].filter(Boolean), total: f2(r.total), docs: r.docs, oldestDays: r.oldest,
        ...Object.fromEntries(AP_BUCKETS.map(b => [b.id, f2(r.buckets[b.id])])),
      }))
      const totals = { total: f2(docs.reduce((t, d) => t.plus(d.outstanding), D(0))), ...Object.fromEntries(AP_BUCKETS.map(b => [b.id, f2(docs.filter(d => d.bucket === b.id).reduce((t, d) => t.plus(d.outstanding), D(0)))])) }
      // each foreign currency on its own: what is owed in it, never added to another currency
      const byCurrency = [...groupSum(docs.filter(d => d.currency), d => d.currency!, d => D(d.outstandingFx ?? 0)).entries()].map(([currency, amount]) => ({ currency, amount: f2(amount),
        base: f2(docs.filter(d => d.currency === currency).reduce((t, d) => t.plus(d.outstanding), D(0))) }))
      const ledger = await ledgerAsOf(tx, p, { asOf, supplierId: q.supplierId, branchId: q.branchId })
      const advances = ledger.filter(l => D(l.advance).gt(0.005)).map(l => ({ supplierId: l.partyId, name: l.name, amount: f2(D(l.advance)) })).sort((a, b) => Number(b.amount) - Number(a.amount))
      const apLedger = ledger.reduce((t, l) => t.plus(l.ap), D(0))
      const docTotal = all.reduce((t, d) => t.plus(d.outstanding), D(0))
      return {
        asOf, buckets: AP_BUCKETS, suppliers, docs, totals, byCurrency, advances, advanceTotal: f2(advances.reduce((t, a) => t.plus(a.amount), D(0))),
        // the ageing (all buckets, this currency filter aside) against the Accounts Payable ledger on the same date
        control: q.currency ? null : { documents: f2(docTotal), ledger: f2(apLedger), difference: f2(apLedger.minus(docTotal)) },
        notes: ['Purchase orders and goods received but not billed are commitments, not payables, and are not included.'],
      }
    })
  })

  /**
   * BR-45: the purchase register. Each supplier bill with its order and goods receipt references, gross value, line and
   * bill discounts, net, VAT, total and status; purchase returns (debit notes) shown negative. ?detail=1: one row per
   * bill line (item, unit, quantity, rate, discount, receipt). `control` sets the register against the Accounts Payable
   * postings of the same bills.
   */
  app.get('/reports/purchase-register', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ from: dateStr, to: dateStr, supplierId: z.string().optional(), branchId: z.string().optional(), currency: z.string().trim().toUpperCase().max(8).optional(),
      sku: z.string().trim().toUpperCase().optional(), category: z.string().trim().optional(), invoice: z.string().trim().max(60).optional(),
      status: z.enum(['unpaid', 'partly_paid', 'paid']).optional(), returns: z.enum(['include', 'exclude', 'only']).default('include'), detail: z.string().optional() }).parse(req.query)
    if (q.to < q.from) throw badRequest('The end date is before the start date.')
    if (q.branchId && !canBranch(p, q.branchId)) throw badRequest('You do not work in that branch.')
    return withCompany(db, p.companyId, async tx => {
      const args = [p.companyId, q.from, q.to, q.supplierId ?? null, q.branchId ?? null, branchesOf(p), q.sku ?? null, q.category ?? null, q.invoice ? `%${q.invoice.toLowerCase()}%` : null]
      const bills = q.returns === 'only' ? [] : (await tx.query<{ id: string; docNo: string; date: string; dueDate: string; supplierInvoiceNo: string; supplierId: string; supplierName: string; supplierTrn: string | null
        branchId: string; branchName: string; currency: string | null; fxRate: string | null; subtotal: string; vat: string; roundOff: string; total: string; paid: string; docDiscount: string; lineDiscount: string; billDiscount: string; gross: string
        poNo: string | null; receiptNos: string[] | null; opening: boolean; landedFor: string | null }>(
        `SELECT b.id, b.doc_no AS "docNo", to_char(b.doc_date,'YYYY-MM-DD') AS date, to_char(b.due_date,'YYYY-MM-DD') AS "dueDate", b.supplier_invoice_no AS "supplierInvoiceNo",
                b.supplier_id AS "supplierId", s.name AS "supplierName", s.trn AS "supplierTrn", b.branch_id AS "branchId", br.name AS "branchName", b.currency, b.fx_rate AS "fxRate",
                b.subtotal, b.vat, b.round_off AS "roundOff", b.total, b.paid, b.doc_discount AS "docDiscount", b.opening, b.landed_for AS "landedFor",
                COALESCE((SELECT sum(l.line_discount) FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id),0) AS "lineDiscount",
                COALESCE((SELECT sum(l.doc_discount) FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id),0) AS "billDiscount",
                COALESCE((SELECT sum(round(l.qty * l.unit_price, 2)) FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id),0) AS gross,
                -- 14 Dec: a bill for several orders names them all
                COALESCE((SELECT string_agg(o2.doc_no, ', ' ORDER BY o2.doc_no) FROM purchase_order o2 WHERE o2.company_id=b.company_id
                   AND o2.id IN (SELECT l.po_id FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id AND l.po_id IS NOT NULL)), o.doc_no) AS "poNo",
                -- its receipts: named on its lines, or of its order or orders. Gathered first, so that every receipt is not read for every bill (25 Dec: 13 s for a year)
                (SELECT array_agg(DISTINCT g.doc_no) FROM goods_receipt g WHERE g.company_id=b.company_id AND g.id = ANY(ARRAY(
                   SELECT l.receipt_id FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id
                   UNION SELECT gl.receipt_id FROM goods_receipt_line gl WHERE gl.company_id=b.company_id AND gl.po_id=b.po_id
                   UNION SELECT gl.receipt_id FROM goods_receipt_line gl JOIN purchase_bill_line l ON l.company_id=gl.company_id AND l.po_id=gl.po_id WHERE l.company_id=b.company_id AND l.bill_id=b.id))) AS "receiptNos"
           FROM purchase_bill b JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id JOIN branch br ON br.company_id=b.company_id AND br.id=b.branch_id
           LEFT JOIN purchase_order o ON o.company_id=b.company_id AND o.id=b.po_id
          WHERE b.company_id=$1 AND b.doc_date BETWEEN $2 AND $3 AND ($4::text IS NULL OR b.supplier_id=$4) AND ($5::text IS NULL OR b.branch_id=$5) AND ($6::text[] IS NULL OR b.branch_id = ANY($6))
            AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM purchase_bill_line l WHERE l.company_id=b.company_id AND l.bill_id=b.id AND l.sku=$7))
            AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM purchase_bill_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=b.company_id AND l.bill_id=b.id AND i.category=$8))
            AND ($9::text IS NULL OR lower(b.supplier_invoice_no) LIKE $9 OR lower(b.doc_no) LIKE $9)
          ORDER BY b.doc_date, b.doc_no`, args)).rows
      const returns = q.returns === 'exclude' ? [] : (await tx.query<{ id: string; docNo: string; debitNoteNo: string; date: string; supplierId: string; supplierName: string; supplierTrn: string | null; branchId: string; branchName: string
        net: string; vat: string; roundOff: string; total: string; poNo: string | null; reason: string }>(
        `SELECT r.id, r.doc_no AS "docNo", r.debit_note_no AS "debitNoteNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.supplier_id AS "supplierId", s.name AS "supplierName", s.trn AS "supplierTrn",
                r.branch_id AS "branchId", br.name AS "branchName", r.net, r.vat, r.round_off AS "roundOff", r.total, o.doc_no AS "poNo", r.reason
           FROM purchase_return r JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id JOIN branch br ON br.company_id=r.company_id AND br.id=r.branch_id
           LEFT JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id
          WHERE r.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 AND ($4::text IS NULL OR r.supplier_id=$4) AND ($5::text IS NULL OR r.branch_id=$5) AND ($6::text[] IS NULL OR r.branch_id = ANY($6))
            AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM purchase_return_line l WHERE l.company_id=r.company_id AND l.return_id=r.id AND l.sku=$7))
            AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM purchase_return_line l JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=r.company_id AND l.return_id=r.id AND i.category=$8))
            AND ($9::text IS NULL OR lower(r.debit_note_no) LIKE $9 OR lower(r.doc_no) LIKE $9)
          ORDER BY r.doc_date, r.doc_no`, args)).rows
      const statusOf = (b: { paid: string; total: string }) => D(b.paid).isZero() ? 'unpaid' : D(b.paid).lt(b.total) ? 'partly_paid' : 'paid'
      const rows = [
        ...bills.filter(b => !q.currency || (b.currency ?? 'BASE') === q.currency).map(b => ({
          kind: 'bill' as const, id: b.id, docNo: b.docNo, date: b.date, dueDate: b.dueDate, supplierRef: b.supplierInvoiceNo, supplierId: b.supplierId, supplierName: b.supplierName, supplierTrn: b.supplierTrn,
          branchId: b.branchId, branchName: b.branchName, currency: b.currency, poNo: b.poNo, receiptNos: (b.receiptNos ?? []).sort(),
          gross: f2(D(b.gross)), lineDiscount: f2(D(b.lineDiscount)), docDiscount: f2(D(b.billDiscount)), net: f2(D(b.subtotal)), vat: f2(D(b.vat)), roundOff: f2(D(b.roundOff)), total: f2(D(b.total)),
          outstanding: f2(D(b.total).minus(b.paid)), status: statusOf(b), posting: 'Posted', opening: b.opening, landedFor: b.landedFor,
        })).filter(r => !q.status || r.status === q.status),
        // a debit note is shown as negative so the register adds up to what was bought, net of what went back
        ...(q.status || q.currency ? [] : returns).map(r => ({
          kind: 'return' as const, id: r.id, docNo: r.docNo, date: r.date, dueDate: r.date, supplierRef: r.debitNoteNo, supplierId: r.supplierId, supplierName: r.supplierName, supplierTrn: r.supplierTrn,
          branchId: r.branchId, branchName: r.branchName, currency: null, poNo: r.poNo, receiptNos: [] as string[], gross: f2(D(r.net).neg()), lineDiscount: '0.00', docDiscount: '0.00',
          net: f2(D(r.net).neg()), vat: f2(D(r.vat).neg()), roundOff: f2(D(r.roundOff).neg()), total: f2(D(r.total).neg()), outstanding: '0.00', status: 'debit_note', posting: 'Posted', opening: false, landedFor: null, reason: r.reason,
        })),
      ].sort((a, b) => a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo))
      const sum = (k: 'gross' | 'lineDiscount' | 'docDiscount' | 'net' | 'vat' | 'roundOff' | 'total' | 'outstanding') => f2(rows.reduce((t, r) => t.plus(r[k]), D(0)))
      const totals = { gross: sum('gross'), lineDiscount: sum('lineDiscount'), docDiscount: sum('docDiscount'), net: sum('net'), vat: sum('vat'), roundOff: sum('roundOff'), total: sum('total'), outstanding: sum('outstanding') }
      // the bills' own Accounts Payable postings (credit), against the register's bill totals
      const billIds = rows.filter(r => r.kind === 'bill').map(r => r.id)
      // opening balances are not purchases: they are left out of both sides of the check, as they are of billTotal below
      const boughtIds = rows.filter(r => r.kind === 'bill' && !r.opening).map(r => r.id)
      const posted = boughtIds.length ? D((await tx.query<{ ap: string }>(
        `SELECT COALESCE(sum(l.credit - l.debit),0) AS ap FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE j.company_id=$1 AND j.source_type='purchase_bill' AND j.source_id = ANY($2) AND a.purpose='ap'`, [p.companyId, boughtIds])).rows[0]!.ap) : D(0)
      const billTotal = rows.filter(r => r.kind === 'bill' && !r.opening).reduce((t, r) => t.plus(r.total), D(0))
      let lines: object[] = []
      if (q.detail === '1' && billIds.length) {
        lines = (await tx.query(
          `SELECT l.bill_id AS "billId", b.doc_no AS "docNo", to_char(b.doc_date,'YYYY-MM-DD') AS date, s.name AS "supplierName", l.line_no AS "lineNo", l.sku, i.name AS "itemName", i.category,
                  l.account, a.name AS "accountName", l.charge_type AS "chargeType", l.description, l.qty, l.uom, l.uom_factor AS "uomFactor", i.uom AS "stockUom", l.unit_price AS "unitPrice",
                  round(l.qty * l.unit_price, 2) AS gross, l.discount_pct AS "discountPct", l.line_discount AS "lineDiscount", l.doc_discount AS "docDiscount", l.net, l.vat, l.tax_code AS "taxCode",
                  COALESCE(g.doc_no, (SELECT string_agg(DISTINCT g2.doc_no, ', ') FROM goods_receipt_line gl JOIN goods_receipt g2 ON g2.company_id=gl.company_id AND g2.id=gl.receipt_id
                                       WHERE gl.company_id=l.company_id AND gl.po_id=COALESCE(l.po_id, b.po_id) AND gl.po_line_no=l.po_line_no)) AS "receiptNo", o.doc_no AS "poNo"
             FROM purchase_bill_line l JOIN purchase_bill b ON b.company_id=l.company_id AND b.id=l.bill_id JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id
             LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN account a ON a.company_id=l.company_id AND a.code=l.account
             LEFT JOIN goods_receipt g ON g.company_id=l.company_id AND g.id=l.receipt_id LEFT JOIN purchase_order o ON o.company_id=b.company_id AND o.id=COALESCE(l.po_id, b.po_id)
            WHERE l.company_id=$1 AND l.bill_id = ANY($2) AND ($3::text IS NULL OR l.sku=$3) AND ($4::text IS NULL OR i.category=$4)
            ORDER BY b.doc_date, b.doc_no, l.line_no`, [p.companyId, billIds, q.sku ?? null, q.category ?? null])).rows.map(l => ({ ...l, description: plainOf(l.description as string | null) }))
      }
      return { from: q.from, to: q.to, rows, totals, lines,
        control: { bills: f2(billTotal), postedAp: f2(posted), difference: f2(posted.minus(billTotal)) } }
    })
  })

  /**
   * 1 Jan, Purchase Reports (by supplier, item, buyer): every line of the supplier bills of a period, and of the purchase
   * returns as negative ones. For the roles that see supplier bills, and only those bills and branches they see. Opening
   * balances are not purchases and are left out. The buyer is who made the order a line was bought on, else who entered the bill.
   */
  app.get('/reports/purchase-lines', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const may = registerTypes(p, 'purchase').map(t => t.id)
    if (!may.includes('purchase_bill')) throw forbidden('Your role does not see supplier bills.')
    const q = z.object({ from: dateStr.optional(), to: dateStr.optional() }).parse(req.query)
    if (q.from && q.to && q.to < q.from) throw badRequest('The end date is before the start date.')
    return withCompany(db, p.companyId, async tx => {
      const args = [p.companyId, q.from ?? null, q.to ?? null, branchesOf(p)]
      const party = `s.id AS "supplierId", s.name AS "supplierName", s.category AS "supplierCategory", s.country`
      const bills = (await tx.query(
        `SELECT 'bill' AS kind, b.id AS "docId", b.doc_no AS "docNo", to_char(b.doc_date,'YYYY-MM-DD') AS date, ${party}, b.branch_id AS "branchId", br.name AS "branchName",
                COALESCE(o.created_by, b.posted_by) AS "buyerId", u.name AS "buyerName", l.line_no AS "lineNo", l.sku, COALESCE(i.name, NULLIF(l.description,''), ct.name, a.name, l.charge_type, '') AS "itemName", i.category, i.brand, i.uom,
                l.qty, l.line_discount + l.doc_discount AS discount, l.net, l.vat
           FROM purchase_bill b JOIN purchase_bill_line l ON l.company_id=b.company_id AND l.bill_id=b.id JOIN party s ON s.company_id=b.company_id AND s.id=b.supplier_id JOIN branch br ON br.company_id=b.company_id AND br.id=b.branch_id
           LEFT JOIN purchase_order o ON o.company_id=b.company_id AND o.id=COALESCE(l.po_id, b.po_id) LEFT JOIN app_user u ON u.company_id=b.company_id AND u.id=COALESCE(o.created_by, b.posted_by)
           LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN account a ON a.company_id=l.company_id AND a.code=l.account LEFT JOIN list_value ct ON ct.company_id=l.company_id AND ct.list='landed_charge' AND ct.code=l.charge_type
          WHERE b.company_id=$1 AND NOT b.opening AND ($2::date IS NULL OR b.doc_date >= $2) AND ($3::date IS NULL OR b.doc_date <= $3) AND ($4::text[] IS NULL OR b.branch_id = ANY($4))${roleDocsSql(p, 'b')}
          ORDER BY b.doc_date, b.doc_no, l.line_no`, args)).rows
      const returns = may.includes('purchase_return') ? (await tx.query(
        `SELECT 'return' AS kind, r.id AS "docId", r.doc_no AS "docNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, ${party}, r.branch_id AS "branchId", br.name AS "branchName",
                COALESCE(o.created_by, r.posted_by) AS "buyerId", u.name AS "buyerName", COALESCE(l.line_no, l.po_line_no) AS "lineNo", l.sku, COALESCE(i.name, l.description) AS "itemName", i.category, i.brand, i.uom,
                -l.qty AS qty, -l.doc_discount AS discount, -l.net AS net, -l.vat AS vat
           FROM purchase_return r JOIN purchase_return_line l ON l.company_id=r.company_id AND l.return_id=r.id JOIN party s ON s.company_id=r.company_id AND s.id=r.supplier_id JOIN branch br ON br.company_id=r.company_id AND br.id=r.branch_id
           LEFT JOIN purchase_order o ON o.company_id=r.company_id AND o.id=r.po_id LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=COALESCE(o.created_by, r.posted_by)
           LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku
          WHERE r.company_id=$1 AND ($2::date IS NULL OR r.doc_date >= $2) AND ($3::date IS NULL OR r.doc_date <= $3) AND ($4::text[] IS NULL OR r.branch_id = ANY($4))
          ORDER BY r.doc_date, r.doc_no, 10`, args)).rows : []
      return { rows: [...bills, ...returns].map(l => ({ ...l, itemName: plainOf(l.itemName as string | null) })) }
    })
  })

  /**
   * BR-46: the goods receipt register. Each receipt with its supplier delivery note, the orders it received, where the
   * goods went, the quantities and value, and how much of it is billed (shown apart from payables). ?detail=1: one
   * row per receipt line (order line, item, unit, quantity in it and in stock units, batch and expiry, billed and
   * still to bill). `control` sets the receipts' quantities against the stock ledger.
   */
  app.get('/reports/grn-register', async req => {
    const p = me(req)
    requirePerm(p, 'procurement', 'view')
    const q = z.object({ from: dateStr, to: dateStr, supplierId: z.string().optional(), poId: z.string().optional(), grn: z.string().trim().max(40).optional(), sku: z.string().trim().toUpperCase().optional(),
      branchId: z.string().optional(), wh: z.string().optional(), batch: z.string().trim().max(60).optional(), billing: z.enum(['unbilled', 'partly_billed', 'billed']).optional(), detail: z.string().optional() }).parse(req.query)
    if (q.to < q.from) throw badRequest('The end date is before the start date.')
    if (q.branchId && !canBranch(p, q.branchId)) throw badRequest('You do not work in that branch.')
    return withCompany(db, p.companyId, async tx => {
      const heads = (await tx.query<{ id: string; docNo: string; date: string; supplierId: string; supplierName: string; deliveryNote: string; wh: string; whName: string; branchId: string; branchName: string; postedBy: string | null }>(
        `SELECT g.id, g.doc_no AS "docNo", to_char(g.doc_date,'YYYY-MM-DD') AS date, g.supplier_id AS "supplierId", s.name AS "supplierName", g.delivery_note AS "deliveryNote", g.wh, w.name AS "whName",
                COALESCE(g.branch_id, w.branch_id) AS "branchId", br.name AS "branchName", u.name AS "postedBy"
           FROM goods_receipt g JOIN party s ON s.company_id=g.company_id AND s.id=g.supplier_id JOIN warehouse w ON w.company_id=g.company_id AND w.id=g.wh
           JOIN branch br ON br.company_id=g.company_id AND br.id=COALESCE(g.branch_id, w.branch_id) LEFT JOIN app_user u ON u.company_id=g.company_id AND u.id=g.posted_by
          WHERE g.company_id=$1 AND g.doc_date BETWEEN $2 AND $3 AND ($4::text IS NULL OR g.supplier_id=$4) AND ($5::text IS NULL OR COALESCE(g.branch_id, w.branch_id)=$5)
            AND ($6::text[] IS NULL OR COALESCE(g.branch_id, w.branch_id) = ANY($6)) AND ($7::text IS NULL OR g.wh=$7) AND ($8::text IS NULL OR lower(g.doc_no) LIKE $8)
          ORDER BY g.doc_date, g.doc_no`, [p.companyId, q.from, q.to, q.supplierId ?? null, q.branchId ?? null, branchesOf(p), q.wh ?? null, q.grn ? `%${q.grn.toLowerCase()}%` : null])).rows
      const ids = heads.map(h => h.id)
      const lines = ids.length ? (await tx.query<{ receiptId: string; lineNo: number | null; poLineNo: number | null; poId: string | null; poNo: string | null; sku: string; name: string; stockUom: string; uom: string | null; uomFactor: string
        qty: string; unitCost: string; value: string; date: string; docNo: string; standaloneBilled: string }>(
        `SELECT gl.receipt_id AS "receiptId", gl.line_no AS "lineNo", gl.po_line_no AS "poLineNo", CASE WHEN gl.po_line_no IS NOT NULL THEN COALESCE(gl.po_id, g.po_id) END AS "poId", o.doc_no AS "poNo",
                gl.sku, i.name, i.uom AS "stockUom", gl.uom, gl.uom_factor AS "uomFactor", gl.qty, gl.unit_cost AS "unitCost", gl.value, to_char(g.doc_date,'YYYY-MM-DD') AS date, g.doc_no AS "docNo",
                COALESCE((SELECT sum(b.qty) FROM goods_receipt_billed b WHERE b.company_id=gl.company_id AND b.receipt_id=gl.receipt_id AND b.line_no=gl.line_no AND gl.po_line_no IS NULL),0) AS "standaloneBilled"
           FROM goods_receipt_line gl JOIN goods_receipt g ON g.company_id=gl.company_id AND g.id=gl.receipt_id JOIN item i ON i.company_id=gl.company_id AND i.sku=gl.sku
           LEFT JOIN purchase_order o ON o.company_id=gl.company_id AND o.id=CASE WHEN gl.po_line_no IS NOT NULL THEN COALESCE(gl.po_id, g.po_id) END
          WHERE gl.company_id=$1 AND gl.receipt_id = ANY($2) ORDER BY g.doc_date, g.doc_no, o.doc_no NULLS LAST, gl.po_line_no NULLS LAST, gl.line_no`, [p.companyId, ids])).rows : []
      // an order line is billed as a whole (billed_qty on the order line): its billed quantity goes to its receipts oldest first
      const poKeys = [...new Set(lines.filter(l => l.poId).map(l => l.poId!))]
      const pol = poKeys.length ? (await tx.query<{ poId: string; lineNo: number; billed: string }>(
        `SELECT po_id AS "poId", line_no AS "lineNo", billed_qty - transit_qty AS billed FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2)`, [p.companyId, poKeys])).rows : []
      const allRec = poKeys.length ? (await tx.query<{ poId: string; poLineNo: number; receiptId: string; qty: string }>(
        `SELECT COALESCE(gl.po_id, g.po_id) AS "poId", gl.po_line_no AS "poLineNo", gl.receipt_id AS "receiptId", gl.qty FROM goods_receipt_line gl JOIN goods_receipt g ON g.company_id=gl.company_id AND g.id=gl.receipt_id
          WHERE gl.company_id=$1 AND gl.po_line_no IS NOT NULL AND COALESCE(gl.po_id, g.po_id) = ANY($2) ORDER BY g.doc_date, g.doc_no`, [p.companyId, poKeys])).rows : []
      const recOf = new Map<string, typeof allRec>()
      for (const r of allRec) { const k = `${r.poId}:${r.poLineNo}`, had = recOf.get(k); if (had) had.push(r); else recOf.set(k, [r]) }
      const billedOf = new Map<string, Decimal>()
      for (const x of pol) {
        let left = D(x.billed)
        for (const r of recOf.get(`${x.poId}:${x.lineNo}`) ?? []) {
          const take = Decimal.min(left, D(r.qty)); left = left.minus(take)
          billedOf.set(`${r.receiptId}:${x.poId}:${x.lineNo}`, take)
        }
      }
      const moves = ids.length ? (await tx.query<{ docId: string; sku: string; batchNo: string | null; qty: string; expiry: string | null; mfg: string | null }>(
        `SELECT m.doc_id AS "docId", m.sku, m.batch_no AS "batchNo", sum(m.qty_in) AS qty, to_char(b.expiry_date,'YYYY-MM-DD') AS expiry, to_char(b.mfg_date,'YYYY-MM-DD') AS mfg
           FROM stock_move m LEFT JOIN item_batch b ON b.company_id=m.company_id AND b.sku=m.sku AND b.batch_no=m.batch_no
          WHERE m.company_id=$1 AND m.doc_type='GRN' AND m.doc_id = ANY($2) AND m.qty_in > 0
          GROUP BY m.doc_id, m.sku, m.batch_no, b.expiry_date, b.mfg_date`, [p.companyId, ids])).rows : []
      const batchesOf = new Map<string, typeof moves>()
      for (const m of moves) if (m.batchNo) { const k = `${m.docId}:${m.sku}`, had = batchesOf.get(k); if (had) had.push(m); else batchesOf.set(k, [m]) }
      const returned = poKeys.length ? new Map((await tx.query<{ poId: string; qty: string }>(
        `SELECT po_id AS "poId", sum(returned_qty) AS qty FROM purchase_order_line WHERE company_id=$1 AND po_id = ANY($2) GROUP BY po_id`, [p.companyId, poKeys])).rows.map(r => [r.poId, D(r.qty)])) : new Map<string, Decimal>()
      const detailAll = lines.map(l => {
        const billed = l.poId ? billedOf.get(`${l.receiptId}:${l.poId}:${l.poLineNo}`) ?? D(0) : D(l.standaloneBilled)
        const batches = (batchesOf.get(`${l.receiptId}:${l.sku}`) ?? []).map(m => ({ batchNo: m.batchNo!, qty: D(m.qty).toFixed(4), expiry: m.expiry, mfg: m.mfg }))
        const factor = D(l.uomFactor)
        return { receiptId: l.receiptId, docNo: l.docNo, date: l.date, poId: l.poId, poNo: l.poNo, poLineNo: l.poLineNo, lineNo: l.lineNo, sku: l.sku, name: l.name, stockUom: l.stockUom,
          uom: l.uom ?? l.stockUom, uomFactor: factor.toFixed(6), uomQty: D(l.qty).div(factor).toDecimalPlaces(4).toFixed(4), qty: D(l.qty).toFixed(4), unitCost: D(l.unitCost).toFixed(4), value: f2(D(l.value)),
          billed: billed.toFixed(4), unbilled: D(l.qty).minus(billed).toFixed(4), unbilledValue: f2(D(l.qty).minus(billed).mul(l.unitCost)), batches }
      })
      const detail = detailAll.filter(l => (!q.sku || l.sku === q.sku) && (!q.poId || l.poId === q.poId) && (!q.batch || l.batches.some(b => b.batchNo.toLowerCase().includes(q.batch!.toLowerCase()))))
      const linesOf = new Map<string, typeof detail>()
      for (const l of detail) { const had = linesOf.get(l.receiptId); if (had) had.push(l); else linesOf.set(l.receiptId, [l]) }
      const rows = heads.map(h => {
        const mine = linesOf.get(h.id) ?? []
        const qty = mine.reduce((t, l) => t.plus(l.qty), D(0)), billed = mine.reduce((t, l) => t.plus(l.billed), D(0))
        const orders = [...new Map(mine.filter(l => l.poId).map(l => [l.poId!, { id: l.poId!, docNo: l.poNo ?? '' }])).values()]
        return { ...h, orders, lines: mine.length, qty: qty.toFixed(4), value: f2(mine.reduce((t, l) => t.plus(l.value), D(0))), billedQty: billed.toFixed(4), unbilledQty: qty.minus(billed).toFixed(4),
          unbilledValue: f2(mine.reduce((t, l) => t.plus(l.unbilledValue), D(0))),
          billing: billed.isZero() ? 'unbilled' : billed.gte(qty) ? 'billed' : 'partly_billed', multiOrder: orders.length > 1,
          returnedOnOrders: f2(orders.reduce((t, o) => t.plus(returned.get(o.id) ?? 0), D(0))), posting: 'Posted' }
      }).filter(r => r.lines > 0 && (!q.billing || r.billing === q.billing))
      const keep = new Set(rows.map(r => r.id))
      const kept = detail.filter(l => keep.has(l.receiptId))
      const stockIn = keep.size ? D((await tx.query<{ q: string }>(`SELECT COALESCE(sum(qty_in),0) AS q FROM stock_move WHERE company_id=$1 AND doc_type='GRN' AND doc_id = ANY($2)`, [p.companyId, [...keep]])).rows[0]!.q) : D(0)
      // stock lines only reach the stock ledger; services and non-stock items received are costs straight away
      const stockSkus = new Set((await tx.query<{ sku: string }>(`SELECT sku FROM item WHERE company_id=$1 AND kind='stock' AND sku = ANY($2)`, [p.companyId, [...new Set(detailAll.map(l => l.sku))]])).rows.map(r => r.sku))
      // every line of the receipts kept (a line filter narrows the rows, not what the receipt put into stock)
      const regQty = detailAll.filter(l => keep.has(l.receiptId) && stockSkus.has(l.sku)).reduce((t, l) => t.plus(l.qty), D(0))
      return { from: q.from, to: q.to, rows, lines: q.detail === '1' ? kept : [],
        totals: { qty: rows.reduce((t, r) => t.plus(r.qty), D(0)).toFixed(4), value: f2(rows.reduce((t, r) => t.plus(r.value), D(0))), unbilledValue: f2(rows.reduce((t, r) => t.plus(r.unbilledValue), D(0))) },
        control: { registerQty: regQty.toFixed(4), stockLedgerQty: stockIn.toFixed(4), difference: stockIn.minus(regQty).toFixed(4) } }
    })
  })
}
