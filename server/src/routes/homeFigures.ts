import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { requireBranch, requirePerm, type Principal } from '../access.js'
import { IS_STOCK_ACCOUNT } from '../itemLedgerKinds.js'
import { onTheWay } from '../itemLedger.js'
import { D } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { USUAL_HOURS, type Hours } from '../process/calendar.js'

/* Two reads for the Home dashboard tabs (dashboard ideas, 23 Dec). Neither changes anything.
   - Working days: which weekdays the company works and its holidays, from Workflow Studio's working hours, so a month's
     sales target can be spread over the days people are at work. Dates and names only, so everyone signed in may read it.
   - Data checks: customers, suppliers and stock against their ledger accounts; receipts that look entered twice; lines
     with no VAT; cheques past their date; bank lines not matched. Finance only, and only the user's branches. */

const ROWS = 100
export interface CheckRow { kind: 'invoice' | 'bill' | 'payment' | 'pdc' | 'customer' | 'supplier' | 'bank'; id: string; no: string; name: string; date: string | null; amount: string; note: string }
export interface DataCheck { id: string; ok: boolean; count: number; amount: string; books?: string; ledger?: string; rows: CheckRow[] }

/** Ledger balance of a control account against the open documents, with the customers or suppliers that differ. */
async function control(tx: Tx, p: Principal, side: 'ar' | 'ap'): Promise<DataCheck> {
  const sign = side === 'ar' ? 'l.debit - l.credit' : 'l.credit - l.debit'
  const docs = side === 'ar' ? 'SELECT customer_id AS party, sum(total - paid - credited) AS bal FROM sales_invoice WHERE company_id=$1 GROUP BY 1'
    : 'SELECT supplier_id AS party, sum(total - paid) AS bal FROM purchase_bill WHERE company_id=$1 GROUP BY 1'
  // the month-end exchange revaluation sits on the ledger only and is reversed the next day: it is not a difference
  const rows = (await tx.query<{ party: string | null; name: string | null; books: string; ledger: string }>(
    `WITH d AS (${docs}), g AS (
       SELECT l.party_id AS party, sum(${sign}) AS bal FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
         JOIN account a ON a.company_id=l.company_id AND a.code=l.account
        WHERE l.company_id=$1 AND a.purpose=$2 AND j.source_type NOT LIKE 'fx\\_revaluation%' GROUP BY 1)
     SELECT COALESCE(d.party, g.party) AS party, t.name, COALESCE(d.bal,0) AS books, COALESCE(g.bal,0) AS ledger
       FROM d FULL JOIN g ON g.party = d.party LEFT JOIN party t ON t.company_id=$1 AND t.id=COALESCE(d.party, g.party)`, [p.companyId, side])).rows
  const books = rows.reduce((s, r) => s.plus(r.books), D(0)), ledger = rows.reduce((s, r) => s.plus(r.ledger), D(0))
  const off = rows.map(r => ({ ...r, diff: D(r.ledger).minus(r.books) })).filter(r => r.diff.abs().gt('0.005')).sort((a, b) => b.diff.abs().cmp(a.diff.abs()))
  return { id: side, ok: !off.length, count: off.length, amount: ledger.minus(books).toFixed(2), books: books.toFixed(2), ledger: ledger.toFixed(2),
    rows: off.slice(0, ROWS).map(r => ({ kind: side === 'ar' ? 'customer' as const : 'supplier' as const, id: r.party ?? '', no: '', name: r.name ?? '', date: null, amount: r.diff.toFixed(2), note: r.party ? 'party' : 'no-party' })) }
}

async function stock(tx: Tx, p: Principal): Promise<DataCheck> {
  const r = (await tx.query<{ books: string; ledger: string }>(
    `SELECT (SELECT COALESCE(sum(book_value),0) FROM item_cost WHERE company_id=$1) AS books,
            (SELECT COALESCE(sum(l.debit - l.credit),0) FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account WHERE l.company_id=$1 AND ${IS_STOCK_ACCOUNT}) AS ledger`, [p.companyId])).rows[0]!
  // goods on the way between stores are on Goods in Transit, not on the stock accounts
  const books = D(r.books).minus(await onTheWay(tx, p.companyId))
  const diff = D(r.ledger).minus(books), ok = diff.abs().lte('0.005')
  return { id: 'stock', ok, count: ok ? 0 : 1, amount: diff.toFixed(2), books: books.toFixed(2), ledger: D(r.ledger).toFixed(2), rows: [] }
}

const listed = (id: string, rows: (CheckRow & { n: string; sum: string })[]): DataCheck => ({ id, ok: !rows.length, count: Number(rows[0]?.n ?? 0), amount: D(rows[0]?.sum ?? 0).toFixed(2),
  rows: rows.map(({ kind, id: rid, no, name, date, amount, note }) => ({ kind, id: rid, no, name, date, amount, note })) })
type Raw = CheckRow & { n: string; sum: string }

export async function homeFigureRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/home/working-days', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const cal = (await tx.query<{ branch_id: string; hours: Hours }>('SELECT branch_id, hours FROM work_calendar WHERE company_id=$1', [p.companyId])).rows
      const own = cal.find(r => !r.branch_id)
      const holidays = (await tx.query<{ name: string; from: string; to: string; branchId: string | null }>(
        `SELECT name, from_date::text AS "from", to_date::text AS "to", branch_id AS "branchId" FROM work_holiday WHERE company_id=$1 ORDER BY from_date, name`, [p.companyId])).rows
      const days = (h: Hours) => h.map(x => !!x)
      const mine = (b: string | null) => !b || p.branches === 'all' || p.branches.includes(b)
      return { set: !!own, days: days(own?.hours ?? USUAL_HOURS), branches: cal.filter(r => r.branch_id && mine(r.branch_id)).map(r => ({ branchId: r.branch_id, days: days(r.hours) })), holidays: holidays.filter(h => mine(h.branchId)) }
    })
  })

  app.get('/home/data-checks', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const { branch } = z.object({ branch: z.string().max(60).default('all') }).parse(req.query)
    if (branch !== 'all') requireBranch(p, branch)
    const br = branch !== 'all' ? [branch] : p.branches === 'all' ? null : p.branches
    const T = today(), c = p.companyId
    return withCompany(db, c, async tx => {
      const checks: DataCheck[] = []
      // the control accounts hold every branch, and money taken in one branch may settle another's invoice: compared as a whole only
      const whole = br === null
      if (whole) checks.push(await control(tx, p, 'ar'), await control(tx, p, 'ap'), await stock(tx, p))
      // same customer and amount within three days, unless the two carry different references; a reversed receipt is not one
      checks.push(listed('double-receipts', (await tx.query<Raw>(
        `WITH r AS (SELECT * FROM customer_receipt x WHERE x.company_id=$1 AND x.doc_date > $3::date - 366 AND ($2::text[] IS NULL OR x.branch_id = ANY($2))
                      AND NOT EXISTS (SELECT 1 FROM settlement_reversal v WHERE v.company_id=$1 AND v.kind='customer_receipt' AND v.source_id=x.id))
         SELECT 'payment' AS kind, r.id, r.doc_no AS no, t.name, r.doc_date::text AS date, r.amount::text AS amount, r.reference AS note, count(*) OVER () AS n, sum(r.amount) OVER () AS sum
           FROM r JOIN party t ON t.company_id=$1 AND t.id=r.customer_id
          WHERE EXISTS (SELECT 1 FROM r o WHERE o.id<>r.id AND o.customer_id=r.customer_id AND o.amount=r.amount AND abs(o.doc_date - r.doc_date) <= 3
                          AND (btrim(o.reference)='' OR btrim(r.reference)='' OR lower(btrim(o.reference))=lower(btrim(r.reference))))
          ORDER BY t.name, r.amount, r.doc_date, r.doc_no LIMIT ${ROWS}`, [c, br, T])).rows))
      // a UAE customer or a registered UAE supplier charged on a line that is neither zero-rated, exempt nor reverse charge
      const noVat = (kind: 'invoice' | 'bill') => {
        const inv = kind === 'invoice'
        return `SELECT '${kind}' AS kind, v.id, v.doc_no AS no, t.name, v.doc_date::text AS date, sum(l.net)::text AS amount, '' AS note, count(*) OVER () AS n, sum(sum(l.net)) OVER () AS sum
           FROM ${inv ? 'sales_invoice' : 'purchase_bill'} v JOIN ${inv ? 'sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id' : 'purchase_bill_line l ON l.company_id=v.company_id AND l.bill_id=v.id'}
           JOIN party t ON t.company_id=v.company_id AND t.id=${inv ? 'v.customer_id' : 'v.supplier_id'} LEFT JOIN tax_code x ON x.company_id=v.company_id AND x.code=l.tax_code
          WHERE v.company_id=$1 AND NOT v.opening AND v.doc_date > $3::date - 366 AND ($2::text[] IS NULL OR v.branch_id = ANY($2)) AND l.net > 0.1 AND l.vat = 0 AND COALESCE(x.kind,'out') IN ('standard','out')
            AND COALESCE(t.country,'AE') = 'AE' AND ${inv ? "t.vat_treatment = 'standard'" : "COALESCE(btrim(t.trn),'') <> ''"}
          GROUP BY v.id, v.doc_no, t.name, v.doc_date ORDER BY v.doc_date DESC, v.doc_no DESC LIMIT ${ROWS}`
      }
      checks.push(listed('sales-no-vat', (await tx.query<Raw>(noVat('invoice'), [c, br, T])).rows), listed('bills-no-vat', (await tx.query<Raw>(noVat('bill'), [c, br, T])).rows))
      // a cheque should be banked on its date and clear within a few days; one we issued should have been presented
      checks.push(listed('cheques', (await tx.query<Raw>(
        `SELECT 'pdc' AS kind, q.id, q.doc_no AS no, t.name, q.cheque_date::text AS date, q.amount::text AS amount, q.status AS note, count(*) OVER () AS n, sum(q.amount) OVER () AS sum
           FROM pdc q JOIN party t ON t.company_id=q.company_id AND t.id=q.party_id
          WHERE q.company_id=$1 AND ($2::text[] IS NULL OR q.branch_id = ANY($2))
            AND ((q.status='In hand' AND q.cheque_date < $3) OR (q.status='Deposited' AND q.deposited_on < $3::date - 5) OR (q.status='Issued' AND q.cheque_date < $3::date - 5))
          ORDER BY q.cheque_date, q.doc_no LIMIT ${ROWS}`, [c, br, T])).rows))
      // a bank account belongs to the whole company, so its unmatched lines are for people who see every branch
      if (whole) checks.push(listed('bank-lines', (await tx.query<Raw>(
        `SELECT 'bank' AS kind, b.account AS id, a.name AS no, b.narrative AS name, b.line_date::text AS date, b.amount::text AS amount, '' AS note, count(*) OVER () AS n, sum(abs(b.amount)) OVER () AS sum
           FROM bank_feed_line b JOIN account a ON a.company_id=b.company_id AND a.code=b.account WHERE b.company_id=$1 AND b.matched_kind IS NULL ORDER BY b.line_date, b.id LIMIT ${ROWS}`, [c])).rows))
      return { asOf: T, whole, checks }
    })
  })
}
