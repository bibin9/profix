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

/** What the rate is taken on: money collected (as before), what is invoiced, or the gross profit on it (CRM stage 2b). */
type Basis = 'collections' | 'revenue' | 'profit'
interface Plan { userId: string; name: string; rate: string; target: string; bonusRate: string; basis: Basis; newCustomer: string }
/** A sales manager: sets targets, and agrees a month's commissions before Finance approves them when the company asks for that. */
const manages = (p: Principal) => can(p, 'sales', 'create') && can(p, 'sales', 'post')
const agreeFirst = async (tx: Tx, companyId: string) => !!(await tx.query<{ on: boolean }>('SELECT commission_agree AS on FROM crm_setting WHERE company_id=$1', [companyId])).rows[0]?.on
export const commissionOn = (pl: { rate: string; target: string; bonusRate: string }, collected: Decimal) => {
  const target = D(pl.target)
  const base = target.gt(0) ? Decimal.min(collected, target) : collected, extra = target.gt(0) ? Decimal.max(0, collected.minus(target)) : D(0)
  return base.mul(pl.rate).div(100).plus(extra.mul(pl.bonusRate).div(100)).toDecimalPlaces(2)
}
async function plans(tx: Tx, companyId: string) {
  return (await tx.query<Plan>(`SELECT c.user_id AS "userId", u.name, c.rate, c.target, c.bonus_rate AS "bonusRate", c.basis, c.new_customer_amount AS "newCustomer" FROM commission_plan c JOIN app_user u ON u.company_id=c.company_id AND u.id=c.user_id
    WHERE c.company_id=$1 ORDER BY u.name`, [companyId])).rows
}
/** 28 Dec: a sale whose commission is approved under a commission policy (Commission Management) is not paid here a second time. */
const NOT_TWICE = `NOT EXISTS (SELECT 1 FROM commission_earning z WHERE z.company_id=v.company_id AND z.ref_id=v.id AND z.seller_id=v.salesman_id AND z.approved <> 0)`
/** Each salesman's month: money received against their invoices, VAT taken out pro rata; or for a plan on sales or on profit, the invoices
 *  of the month. An amount for each new customer is added: one whose first invoice ever is theirs, in this month. */
async function compute(tx: Tx, companyId: string, m: string): Promise<Computed[]> {
  const ps = await plans(tx, companyId), back = await takenBack(tx, companyId, m, ps)
  const rows = (await tx.query<{ salesman_id: string; receipt_no: string; date: string; invoice_id: string; invoice_no: string; customer: string; net: string }>(
    `SELECT v.salesman_id, r.doc_no AS receipt_no, to_char(r.doc_date,'YYYY-MM-DD') AS date, v.id AS invoice_id, v.doc_no AS invoice_no, c.name AS customer,
            round(a.amount * v.subtotal / nullif(v.total,0), 2) AS net
       FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id
       JOIN sales_invoice v ON v.company_id=a.company_id AND v.id=a.invoice_id JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
      WHERE a.company_id=$1 AND r.doc_date BETWEEN $2 AND $3 AND v.total > 0 AND NOT v.opening AND c.counterpart_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=v.company_id AND s.invoice_id=v.id)
        AND ${NOT_TWICE}
      ORDER BY r.doc_date, r.doc_no`, [companyId, `${m}-01`, monthEnd(m)])).rows
  const NOT_THEIRS = 'NOT v.opening AND c.counterpart_id IS NULL AND NOT EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=v.company_id AND s.invoice_id=v.id)'
  const sold = !ps.some(x => x.basis !== 'collections') ? [] : (await tx.query<{ salesman_id: string; date: string; invoice_id: string; invoice_no: string; customer: string; net: string; profit: string }>(
    // profit is on what was delivered, against what it cost, as in the profit reports; a service has no cost
    `SELECT v.salesman_id, to_char(v.doc_date,'YYYY-MM-DD') AS date, v.id AS invoice_id, v.doc_no AS invoice_no, c.name AS customer, v.subtotal AS net,
            (SELECT COALESCE(sum(CASE WHEN l.stock THEN round(l.net * l.delivered_qty / l.qty, 2) ELSE l.net END) - sum(l.delivered_value), 0) FROM sales_invoice_line l WHERE l.company_id=v.company_id AND l.invoice_id=v.id) AS profit
       FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
      WHERE v.company_id=$1 AND v.doc_date BETWEEN $2 AND $3 AND ${NOT_THEIRS} AND ${NOT_TWICE} ORDER BY v.doc_date, v.doc_no`, [companyId, `${m}-01`, monthEnd(m)])).rows
  const won = !ps.some(x => D(x.newCustomer).gt(0)) ? [] : (await tx.query<{ salesman_id: string; name: string }>(
    `SELECT f.salesman_id, f.name FROM (SELECT DISTINCT ON (v.customer_id) v.customer_id, v.salesman_id, v.doc_date, c.name FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
        WHERE v.company_id=$1 AND ${NOT_THEIRS} ORDER BY v.customer_id, v.doc_date, v.doc_no) f WHERE f.doc_date BETWEEN $2 AND $3 ORDER BY f.name`, [companyId, `${m}-01`, monthEnd(m)])).rows
  return ps.map(pl => {
    const mine = pl.basis === 'collections' ? rows.filter(r => r.salesman_id === pl.userId) : sold.filter(r => r.salesman_id === pl.userId).map(r => ({ ...r, receipt_no: '', net: pl.basis === 'profit' ? r.profit : r.net }))
    const fresh = D(pl.newCustomer).gt(0) ? won.filter(r => r.salesman_id === pl.userId).length : 0, incentive = D(pl.newCustomer).mul(fresh)
    const collected = mine.reduce((s, r) => s.plus(r.net), D(0)), b = back.get(pl.userId), returned = b?.returned ?? D(0), net = collected.minus(returned)
    return { userId: pl.userId, name: pl.name, plan: pl, collected: collected.toFixed(2), commission: Decimal.max(0, commissionOn(pl, net)).plus(incentive).toFixed(2), basis: pl.basis, newCustomers: fresh, incentive: incentive.toFixed(2),
      // what the month did not earn enough for is taken back from the next one
      returned: returned.toFixed(2), carriedIn: (b?.carriedIn ?? D(0)).toFixed(2), carried: (returned.gt(0) ? Decimal.min(returned, Decimal.max(0, net.neg())) : D(0)).toFixed(2), returns: b?.returns ?? [],
      invoices: mine.map(r => ({ receiptNo: r.receipt_no, date: r.date, invoiceId: r.invoice_id, invoiceNo: r.invoice_no, customer: r.customer, net: D(r.net).toFixed(2) })) }
  })
}

interface TakenBack { id: string; no: string; date: string; invoiceId: string; invoiceNo: string; customer: string; net: string }
interface Computed { userId: string; name: string; plan: Plan; collected: string; commission: string; basis: Basis; newCustomers: number; incentive: string; returned: string; carriedIn: string; carried: string; returns: TakenBack[];
  invoices: { receiptNo: string; date: string; invoiceId: string; invoiceNo: string; customer: string; net: string }[] }
const returnsFrom = async (tx: Tx, companyId: string) => (await tx.query<{ m: string | null }>('SELECT commission_returns_from AS m FROM crm_setting WHERE company_id=$1', [companyId])).rows[0]?.m ?? null
const nextMonth = (m: string, by = 1) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7)
/** What is taken back in a month (CRM stage 3d), before VAT. For commission on sales or profit it is the credit note, in the month of its date. For
 *  commission on money collected it is the money given back to the customer: a credit on an unpaid invoice earned nothing yet, and one kept for the
 *  customer's next purchase is still collected. Only what earned commission counts, once. A document dated in a month that is approved already goes to the
 *  first open month after it, and what a month could not cover comes in from the month before. */
async function takenBack(tx: Tx, companyId: string, m: string, ps: Plan[]) {
  const out = new Map<string, { returned: Decimal; carriedIn: Decimal; returns: TakenBack[] }>(), from = await returnsFrom(tx, companyId)
  if (!from || m < from || !ps.length) return out
  const runs = (await tx.query<{ month: string; user_id: string; basis: Basis; carried: string; earned: string[]; taken: string[] }>(
    `SELECT r.month, l.user_id, l.basis, l.carried, ARRAY(SELECT DISTINCT e->>'invoiceId' FROM jsonb_array_elements(l.detail) e) AS earned, ARRAY(SELECT e->>'id' FROM jsonb_array_elements(l.returns) e) AS taken
       FROM commission_run r LEFT JOIN commission_run_line l ON l.company_id=r.company_id AND l.run_id=r.id WHERE r.company_id=$1`, [companyId])).rows
  const approved = new Set(runs.map(r => r.month)), taken = new Set(runs.flatMap(r => r.taken ?? [])), paidOn = new Map<string, Basis>()
  for (const r of runs) for (const i of r.earned ?? []) paidOn.set(`${r.user_id}:${i}`, r.basis)
  const open = (x: string) => { while (approved.has(x)) x = nextMonth(x); return x }
  const rows = (await tx.query<{ kind: 'credit' | 'refund'; id: string; no: string; date: string; salesman_id: string; invoice_id: string; invoice_no: string; customer: string; sold: string; paid: string[]; net: string; profit: string; most: string }>(
    `WITH n AS (
       SELECT 'credit' AS kind, 'cn:'||n.id AS id, n.doc_no AS no, n.doc_date AS d, n.invoice_id, n.subtotal AS net,
              -- what was cancelled before it was delivered had no profit yet; the rest is what was credited less the cost that came back into stock
              (SELECT COALESCE(sum(CASE WHEN NOT i.stock THEN c.net ELSE round(c.net * (1 - (c.qty - c.returned_qty) / c.qty * LEAST(1, GREATEST(0, i.qty - i.delivered_qty) / NULLIF(k.kept, 0))), 2) END), 0)
                 FROM credit_note_line c JOIN sales_invoice_line i ON i.company_id=c.company_id AND i.invoice_id=n.invoice_id AND i.line_no=c.invoice_line_no
                 CROSS JOIN LATERAL (SELECT GREATEST(sum(z.qty - z.returned_qty), 0.0001) AS kept FROM credit_note_line z JOIN credit_note zn ON zn.company_id=z.company_id AND zn.id=z.credit_id
                                      WHERE z.company_id=c.company_id AND zn.invoice_id=n.invoice_id AND z.invoice_line_no=c.invoice_line_no) k
                WHERE c.company_id=n.company_id AND c.credit_id=n.id)
              - COALESCE((SELECT sum(s.value) FROM stock_move s WHERE s.company_id=n.company_id AND s.doc_type='CN' AND s.doc_id=n.id AND s.kind='return_in'), 0) AS profit
         FROM credit_note n WHERE n.company_id=$1 AND n.invoice_id IS NOT NULL AND n.doc_date BETWEEN $2 AND $3
       UNION ALL
       SELECT 'refund', 'rf:'||u.id, n.doc_no, u.doc_date, n.invoice_id, round(u.amount * n.subtotal / NULLIF(n.total, 0), 2), 0
         FROM party_advance_use u JOIN party_advance a ON a.company_id=u.company_id AND a.id=u.advance_id AND a.kind='customer' JOIN credit_note n ON n.company_id=a.company_id AND a.ref='Credit note '||n.doc_no AND n.customer_id=a.party_id
        WHERE u.company_id=$1 AND u.kind='refund' AND n.invoice_id IS NOT NULL AND u.doc_date BETWEEN $2 AND $3)
     SELECT n.kind, n.id, n.no, to_char(n.d,'YYYY-MM-DD') AS date, v.salesman_id, v.id AS invoice_id, v.doc_no AS invoice_no, c.name AS customer, to_char(v.doc_date,'YYYY-MM') AS sold, n.net, n.profit,
            ARRAY(SELECT DISTINCT to_char(r.doc_date,'YYYY-MM') FROM customer_receipt_allocation a JOIN customer_receipt r ON r.company_id=a.company_id AND r.id=a.receipt_id WHERE a.company_id=v.company_id AND a.invoice_id=v.id) AS paid,
            (SELECT COALESCE(sum(round(a.amount * v.subtotal / NULLIF(v.total, 0), 2)), 0) FROM customer_receipt_allocation a WHERE a.company_id=v.company_id AND a.invoice_id=v.id) AS most
       FROM n JOIN sales_invoice v ON v.company_id=$1 AND v.id=n.invoice_id JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
      WHERE v.salesman_id = ANY($4) AND NOT v.opening AND c.counterpart_id IS NULL AND NOT EXISTS (SELECT 1 FROM pos_sale s WHERE s.company_id=v.company_id AND s.invoice_id=v.id)
      ORDER BY n.d, n.no, n.id`, [companyId, `${from}-01`, monthEnd(m), ps.map(x => x.userId)])).rows
  const given = new Map<string, Decimal>(), later = (x: string) => x >= from && !approved.has(x)
  const before = nextMonth(m, -1), carry = new Map<string, string>()
  if (before >= from) for (const l of approved.has(before) ? runs.filter(r => r.month === before && r.user_id).map(r => ({ userId: r.user_id, carried: r.carried })) : await compute(tx, companyId, before)) carry.set(l.userId, l.carried)
  for (const pl of ps) {
    const returns: TakenBack[] = []
    for (const r of rows.filter(x => x.salesman_id === pl.userId)) {
      const was = paidOn.get(`${pl.userId}:${r.invoice_id}`), basis = was ?? pl.basis
      if ((basis === 'collections') !== (r.kind === 'refund') || (!was && !(basis === 'collections' ? r.paid.some(later) : later(r.sold)))) continue
      let net = D(basis === 'profit' ? r.profit : r.net)
      // money given back never takes more than what was collected on the invoice
      if (basis === 'collections') { const so = given.get(r.invoice_id) ?? D(0); net = Decimal.min(net, Decimal.max(0, D(r.most).minus(so))); given.set(r.invoice_id, so.plus(net)) }
      if (taken.has(r.id) || open(r.date.slice(0, 7)) !== m || net.isZero()) continue
      returns.push({ id: r.id, no: r.no, date: r.date, invoiceId: r.invoice_id, invoiceNo: r.invoice_no, customer: r.customer, net: net.toFixed(2) })
    }
    const carriedIn = D(carry.get(pl.userId) ?? 0), returned = returns.reduce((s, x) => s.plus(x.net), carriedIn)
    if (returns.length || carriedIn.gt(0)) out.set(pl.userId, { returned, carriedIn, returns })
  }
  return out
}

type Line = { userId: string; commission: string }
const brief = (lines: Line[]) => lines.filter(l => D(l.commission).gt(0)).map(l => ({ userId: l.userId, commission: D(l.commission).toFixed(2) })).sort((a, b) => a.userId.localeCompare(b.userId))
/** What the sales manager agreed for a month, and whether the figures are still the same. */
async function agreement(tx: Tx, companyId: string, m: string, lines: Line[]) {
  const a = (await tx.query<{ by: string; at: string; note: string; lines: Line[] }>(`SELECT u.name AS by, to_char(a.agreed_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS at, a.note, a.lines FROM commission_agreement a JOIN app_user u ON u.company_id=a.company_id AND u.id=a.agreed_by
    WHERE a.company_id=$1 AND a.month=$2`, [companyId, m])).rows[0]
  const key = (xs: Line[]) => brief(xs).map(l => `${l.userId}:${l.commission}`).join('|')
  return a ? { ...a, stands: key(a.lines) === key(lines) } : null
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
        ? (await tx.query(`SELECT l.user_id AS "userId", u.name, l.collected, l.commission, l.basis, l.new_customers AS "newCustomers", l.incentive, l.returned, l.carried_in AS "carriedIn", l.carried, l.returns, l.detail AS invoices FROM commission_run_line l JOIN app_user u ON u.company_id=l.company_id AND u.id=l.user_id
              WHERE l.company_id=$1 AND l.run_id=$2 ORDER BY u.name`, [p.companyId, run.id])).rows
        : await compute(tx, p.companyId, m)
      // a salesperson without Finance sees only their own commission and plan
      const first = await agreeFirst(tx, p.companyId), all = can(p, 'finance', 'view') || (first && manages(p))
      const mine = <T extends { userId: string }>(xs: T[]) => all ? xs : xs.filter(x => x.userId === p.userId)
      const shown = mine(lines as { userId: string; commission: string }[])
      const ps = mine(await plans(tx, p.companyId))
      const users = all ? (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM app_user WHERE company_id=$1 AND active ORDER BY name`, [p.companyId])).rows : []
      const post = can(p, 'finance', 'post'), agreed = run || !first ? null : await agreement(tx, p.companyId, m, lines as Line[])
      const total = shown.reduce((s: Decimal, l) => s.plus(l.commission), D(0))
      return { month: m, run: all ? run : run && { ...run, total: total.toFixed(2) }, lines: shown, plans: ps, users, total: total.toFixed(2), returnsFrom: await returnsFrom(tx, p.companyId),
        agreeFirst: first, agreed: agreed && { by: agreed.by, at: agreed.at, note: agreed.note, stands: agreed.stands },
        actions: [...(!run && post && m <= today().slice(0, 7) && total.gt(0) && (!first || agreed?.stands) ? ['approve'] : []),
          ...(first && !run && manages(p) && m <= today().slice(0, 7) && total.gt(0) && !agreed?.stands && !(lines as Line[]).some(l => l.userId === p.userId && D(l.commission).gt(0)) ? ['agree'] : []), ...(post ? ['plans'] : [])] }
    })
  })

  app.put('/commission-plans/:userId', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const userId = (req.params as { userId: string }).userId
    const b = z.object({ rate: rate('Commission rate'), target: money('Monthly target').optional(), bonusRate: rate('Rate above target').optional(),
      basis: z.enum(['collections', 'revenue', 'profit']).optional(), newCustomer: money('Amount for each new customer').optional() }).parse(req.body)
    const bonus = b.bonusRate && b.bonusRate.gt(0) ? b.bonusRate : b.rate
    if (bonus.lt(b.rate)) throw badRequest('The rate above target should be at least the normal rate.')
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, userId])).rowCount) throw badRequest('Choose a salesman.')
      const before = (await tx.query<{ basis: Basis; new_customer_amount: string }>('SELECT rate, target, bonus_rate, basis, new_customer_amount FROM commission_plan WHERE company_id=$1 AND user_id=$2', [p.companyId, userId])).rows[0] ?? null
      const basis = b.basis ?? before?.basis ?? 'collections', newCustomer = D(b.newCustomer ?? before?.new_customer_amount ?? 0).toFixed(2)
      await tx.query(`INSERT INTO commission_plan (company_id, user_id, rate, target, bonus_rate, updated_by, basis, new_customer_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                      ON CONFLICT (company_id, user_id) DO UPDATE SET rate=EXCLUDED.rate, target=EXCLUDED.target, bonus_rate=EXCLUDED.bonus_rate, updated_by=EXCLUDED.updated_by, updated_at=now(), basis=EXCLUDED.basis, new_customer_amount=EXCLUDED.new_customer_amount`,
        [p.companyId, userId, b.rate.toFixed(3), (b.target ?? D(0)).toFixed(2), bonus.toFixed(3), p.userId, basis, newCustomer])
      await audit(tx, p, 'update', 'commission_plan', userId, before, { rate: b.rate.toFixed(3), target: (b.target ?? D(0)).toFixed(2), bonusRate: bonus.toFixed(3), basis, newCustomer }, req.ip)
      return { ok: true }
    })
  })

  /** Whether the sales manager agrees each month before Finance approves it, and whether commission is taken back on returns, from the first month still open. */
  app.put('/commission-plans', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ agreeFirst: z.boolean().optional(), takeBack: z.boolean().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.agreeFirst !== undefined) {
        const before = await agreeFirst(tx, p.companyId)
        await tx.query('INSERT INTO crm_setting (company_id, commission_agree) VALUES ($1,$2) ON CONFLICT (company_id) DO UPDATE SET commission_agree=$2', [p.companyId, b.agreeFirst])
        await audit(tx, p, 'update', 'commission_plan', 'agree-first', { agreeFirst: before }, { agreeFirst: b.agreeFirst }, req.ip)
      }
      const since = await returnsFrom(tx, p.companyId)
      if (b.takeBack !== undefined && b.takeBack !== !!since) {
        let from: string | null = null
        if (b.takeBack) { const done = new Set((await tx.query<{ month: string }>('SELECT month FROM commission_run WHERE company_id=$1', [p.companyId])).rows.map(r => r.month)); from = today().slice(0, 7); while (done.has(from)) from = nextMonth(from) }
        await tx.query('INSERT INTO crm_setting (company_id, commission_returns_from) VALUES ($1,$2) ON CONFLICT (company_id) DO UPDATE SET commission_returns_from=$2', [p.companyId, from])
        await audit(tx, p, 'update', 'commission_plan', 'take-back', { takeBackFrom: since }, { takeBackFrom: from }, req.ip)
      }
      return { ok: true }
    })
  })

  /** The sales manager agrees a month's commissions as they stand. Figures that change afterwards need agreeing again. */
  app.post('/commissions/agree', async req => {
    const p = me(req)
    const b = z.object({ month, total: z.string().max(30), note: z.string().trim().max(500).default('') }).parse(req.body)
    if (!manages(p)) throw forbidden('Only a sales manager can agree commissions.')
    if (b.month > today().slice(0, 7)) throw badRequest('That month has not started yet.')
    return withCompany(db, p.companyId, async tx => {
      if (!(await agreeFirst(tx, p.companyId))) throw conflict('Commissions are approved by Finance here, without agreeing them first.')
      if ((await tx.query('SELECT 1 FROM commission_run WHERE company_id=$1 AND month=$2', [p.companyId, b.month])).rowCount) throw conflict(`Commissions for ${b.month} are already approved.`)
      const lines = await compute(tx, p.companyId, b.month), total = lines.reduce((s, l) => s.plus(l.commission), D(0)).toFixed(2)
      if (!D(total).gt(0)) throw conflict(`No commission was earned in ${b.month}.`)
      if (lines.some(l => l.userId === p.userId && D(l.commission).gt(0))) throw forbidden('You earn commission in this month, so someone else has to agree it.')
      if (total !== D(b.total).toFixed(2)) throw conflict('The figures have changed since you opened them. Look at them again.')
      await tx.query(`INSERT INTO commission_agreement (company_id, month, total, lines, note, agreed_by) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (company_id, month) DO UPDATE SET total=EXCLUDED.total, lines=EXCLUDED.lines, note=EXCLUDED.note, agreed_by=EXCLUDED.agreed_by, agreed_at=now()`, [p.companyId, b.month, total, JSON.stringify(brief(lines)), b.note, p.userId])
      await audit(tx, p, 'agree', 'commission_run', b.month, null, { month: b.month, total, note: b.note }, req.ip)
      return { month: b.month, total }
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
      const computed = await compute(tx, p.companyId, b.month), lines = computed.filter(l => D(l.commission).gt(0))
      if (!lines.length) throw conflict(`No commission was earned in ${b.month}: nothing was collected on salesmen's invoices.`)
      if (await agreeFirst(tx, p.companyId)) {
        const a = await agreement(tx, p.companyId, b.month, computed)
        if (!a) throw conflict('The sales manager has to agree this month first.')
        if (!a.stands) throw conflict('The figures have changed since the sales manager agreed them. They have to be agreed again.')
      }
      const total = lines.reduce((s, l) => s.plus(l.commission), D(0))
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'COM', t)
      // booked at the month's end, or today for the month still running
      const date = monthEnd(b.month) < t ? monthEnd(b.month) : t
      await tx.query('INSERT INTO commission_run (company_id, id, doc_no, month, doc_date, total, approved_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, docNo, b.month, date, total.toFixed(2), p.userId])
      // someone whose returns took the whole month is kept with it, so that what is left comes off the next one
      for (const l of computed.filter(x => D(x.commission).gt(0) || D(x.returned).gt(0))) await tx.query('INSERT INTO commission_run_line (company_id, run_id, user_id, collected, commission, detail, basis, new_customers, incentive, returned, carried_in, carried, returns) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
        [p.companyId, id, l.userId, l.collected, l.commission, JSON.stringify(l.invoices), l.basis, l.newCustomers, l.incentive, l.returned, l.carriedIn, l.carried, JSON.stringify(l.returns)])
      const branchId = p.branches === 'all' ? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY id LIMIT 1', [p.companyId])).rows[0]!.id : p.branches[0]!
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId, sourceType: 'commission_run', sourceId: id, narration: `Sales commission ${b.month} (${docNo}): ${lines.length} salesmen, paid with payroll`,
        lines: [{ purpose: 'commission_expense', debit: total }, { purpose: 'commission_payable', credit: total }] })
      await audit(tx, p, 'approve', 'commission_run', id, null, { docNo, month: b.month, total: total.toFixed(2), lines: lines.map(l => ({ userId: l.userId, commission: l.commission })) }, req.ip)
      return { id, docNo, month: b.month, total: total.toFixed(2), journal: j?.docNo ?? null }
    })
  })
}
