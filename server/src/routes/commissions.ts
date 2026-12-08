import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, forbidden, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Functionality list item 6: sales commissions. A salesman earns a rate on what their customers actually pay in a
   month (VAT taken out), with a higher rate on the part above a monthly target. A month is approved once: the
   commission is booked as an expense owed to the salesmen (Dr Sales Commission / Cr Commissions Payable) and is paid
   with payroll. Till sales and group companies earn none. Ideas follow ERPNext's Sales Person commission; the code is our own. */

const month = z.string().regex(/^\d{4}-\d{2}$/, 'Month as YYYY-MM')
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
const view = (p: Principal) => { if (!can(p, 'finance', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see commissions.') }
const rate = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min: 0, dp: 3, max: '20' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const money = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min: 0, dp: 2, max: '999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

interface Plan { userId: string; name: string; rate: string; target: string; bonusRate: string }
export const commissionOn = (pl: { rate: string; target: string; bonusRate: string }, collected: Decimal) => {
  const target = D(pl.target)
  const base = target.gt(0) ? Decimal.min(collected, target) : collected, extra = target.gt(0) ? Decimal.max(0, collected.minus(target)) : D(0)
  return base.mul(pl.rate).div(100).plus(extra.mul(pl.bonusRate).div(100)).toDecimalPlaces(2)
}
async function plans(tx: Tx, companyId: string) {
  return (await tx.query<Plan>(`SELECT c.user_id AS "userId", u.name, c.rate, c.target, c.bonus_rate AS "bonusRate" FROM commission_plan c JOIN app_user u ON u.company_id=c.company_id AND u.id=c.user_id
    WHERE c.company_id=$1 ORDER BY u.name`, [companyId])).rows
}
/** Each salesman's collections in a month: money received against their invoices, VAT taken out pro rata. */
async function compute(tx: Tx, companyId: string, m: string) {
  const ps = await plans(tx, companyId)
  const rows = (await tx.query<{ salesman_id: string; receipt_no: string; date: string; invoice_id: string; invoice_no: string; customer: string; net: string }>(
    `SELECT v.salesman_id, r.doc_no AS receipt_no, to_char(r.doc_date,'YYYY-MM-DD') AS date, v.id AS invoice_id, v.doc_no AS invoice_no, c.name AS customer,
            round(a.amount * v.subtotal / nullif(v.total,0), 2) AS net
       FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id
       JOIN sales_invoice v ON v.company_id=a.company_id AND v.id=a.invoice_id JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
      WHERE a.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 AND v.total > 0 AND NOT v.opening AND c.counterpart_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=v.company_id AND s.invoice_id=v.id)
      ORDER BY r.doc_date, r.doc_no`, [companyId, `${m}-01`, monthEnd(m)])).rows
  return ps.map(pl => {
    const mine = rows.filter(r => r.salesman_id === pl.userId)
    const collected = mine.reduce((s, r) => s.plus(r.net), D(0))
    return { userId: pl.userId, name: pl.name, plan: pl, collected: collected.toFixed(2), commission: commissionOn(pl, collected).toFixed(2),
      invoices: mine.map(r => ({ receiptNo: r.receipt_no, date: r.date, invoiceId: r.invoice_id, invoiceNo: r.invoice_no, customer: r.customer, net: D(r.net).toFixed(2) })) }
  })
}

export async function commissionRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/commissions', async req => {
    const p = me(req)
    view(p)
    const q = z.object({ month: month.optional() }).parse(req.query)
    const m = q.month ?? today().slice(0, 7)
    return withCompany(db, p.companyId, async tx => {
      const run = (await tx.query<{ id: string; docNo: string; date: string; total: string; by: string | null }>(
        `SELECT r.id, r.doc_no AS "docNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.total, u.name AS by FROM commission_run r LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.approved_by
          WHERE r.company_id=$1 AND r.month=$2`, [p.companyId, m])).rows[0] ?? null
      const lines = run
        ? (await tx.query(`SELECT l.user_id AS "userId", u.name, l.collected, l.commission, l.detail AS invoices FROM commission_run_line l JOIN app_user u ON u.company_id=l.company_id AND u.id=l.user_id
              WHERE l.company_id=$1 AND l.run_id=$2 ORDER BY u.name`, [p.companyId, run.id])).rows
        : await compute(tx, p.companyId, m)
      // a salesperson without Finance sees only their own commission and plan
      const all = can(p, 'finance', 'view')
      const mine = <T extends { userId: string }>(xs: T[]) => all ? xs : xs.filter(x => x.userId === p.userId)
      const shown = mine(lines as { userId: string; commission: string }[])
      const ps = mine(await plans(tx, p.companyId))
      const users = all ? (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM app_user WHERE company_id=$1 AND active ORDER BY name`, [p.companyId])).rows : []
      const post = can(p, 'finance', 'post')
      const total = shown.reduce((s: Decimal, l) => s.plus(l.commission), D(0))
      return { month: m, run: all ? run : run && { ...run, total: total.toFixed(2) }, lines: shown, plans: ps, users, total: total.toFixed(2),
        actions: [...(!run && post && m <= today().slice(0, 7) && total.gt(0) ? ['approve'] : []), ...(post ? ['plans'] : [])] }
    })
  })

  app.put('/commission-plans/:userId', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const userId = (req.params as { userId: string }).userId
    const b = z.object({ rate: rate('Commission rate'), target: money('Monthly target').optional(), bonusRate: rate('Rate above target').optional() }).parse(req.body)
    const bonus = b.bonusRate && b.bonusRate.gt(0) ? b.bonusRate : b.rate
    if (bonus.lt(b.rate)) throw badRequest('The rate above target should be at least the normal rate.')
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, userId])).rowCount) throw badRequest('Choose a salesman.')
      const before = (await tx.query('SELECT rate, target, bonus_rate FROM commission_plan WHERE company_id=$1 AND user_id=$2', [p.companyId, userId])).rows[0] ?? null
      await tx.query(`INSERT INTO commission_plan (company_id, user_id, rate, target, bonus_rate, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
                      ON CONFLICT (company_id, user_id) DO UPDATE SET rate=EXCLUDED.rate, target=EXCLUDED.target, bonus_rate=EXCLUDED.bonus_rate, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [p.companyId, userId, b.rate.toFixed(3), (b.target ?? D(0)).toFixed(2), bonus.toFixed(3), p.userId])
      await audit(tx, p, 'update', 'commission_plan', userId, before, { rate: b.rate.toFixed(3), target: (b.target ?? D(0)).toFixed(2), bonusRate: bonus.toFixed(3) }, req.ip)
      return { ok: true }
    })
  })

  /** Approve a month once: the commission is booked as owed to the salesmen, to be paid with payroll. */
  app.post('/commissions/approve', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ month }).parse(req.body)
    const t = today()
    if (b.month > t.slice(0, 7)) throw badRequest('That month has not started yet.')
    return withCompany(db, p.companyId, async tx => {
      if ((await tx.query('SELECT 1 FROM commission_run WHERE company_id=$1 AND month=$2', [p.companyId, b.month])).rowCount) throw conflict(`Commissions for ${b.month} are already approved.`)
      const lines = (await compute(tx, p.companyId, b.month)).filter(l => D(l.commission).gt(0))
      if (!lines.length) throw conflict(`No commission was earned in ${b.month}: nothing was collected on salesmen's invoices.`)
      const total = lines.reduce((s, l) => s.plus(l.commission), D(0))
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'COM', t)
      // booked at the month's end, or today for the month still running
      const date = monthEnd(b.month) < t ? monthEnd(b.month) : t
      await tx.query('INSERT INTO commission_run (company_id, id, doc_no, month, doc_date, total, approved_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, docNo, b.month, date, total.toFixed(2), p.userId])
      for (const l of lines) await tx.query('INSERT INTO commission_run_line (company_id, run_id, user_id, collected, commission, detail) VALUES ($1,$2,$3,$4,$5,$6)',
        [p.companyId, id, l.userId, l.collected, l.commission, JSON.stringify(l.invoices)])
      const branchId = p.branches === 'all' ? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY id LIMIT 1', [p.companyId])).rows[0]!.id : p.branches[0]!
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId, sourceType: 'commission_run', sourceId: id, narration: `Sales commission ${b.month} (${docNo}): ${lines.length} salesmen, paid with payroll`,
        lines: [{ purpose: 'commission_expense', debit: total }, { purpose: 'commission_payable', credit: total }] })
      await audit(tx, p, 'approve', 'commission_run', id, null, { docNo, month: b.month, total: total.toFixed(2), lines: lines.map(l => ({ userId: l.userId, commission: l.commission })) }, req.ip)
      return { id, docNo, month: b.month, total: total.toFixed(2), journal: j?.docNo ?? null }
    })
  })
}
