import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, canBranch, can, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const amt = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp: 2, max: '999999999999' })
    if (d.isZero()) throw new Error(`${field} must be more than zero`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

interface Side { id: string; code: string; name: string }
/** The customer and supplier records of one company, from either side's id. */
async function pairOf(tx: Tx, companyId: string, id: string): Promise<{ customer: Side; supplier: Side }> {
  const r = (await tx.query<{ id: string; kind: string; code: string; name: string; counterpart_id: string | null }>(
    'SELECT id, kind, code, name, counterpart_id FROM party WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]
  if (!r) throw notFound('Customer or supplier')
  if (!r.counterpart_id) throw conflict(`${r.name} is only a ${r.kind}. Mark it as also a ${r.kind === 'customer' ? 'supplier' : 'customer'} first.`)
  const o = (await tx.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM party WHERE company_id=$1 AND id=$2', [companyId, r.counterpart_id])).rows[0]!
  const me0 = { id: r.id, code: r.code, name: r.name }
  return r.kind === 'customer' ? { customer: me0, supplier: o } : { customer: o, supplier: me0 }
}

type Open = { id: string; docNo: string; date: string; dueDate: string; branchId: string; total: string; open: string }
const openInvoices = (tx: Tx, companyId: string, customerId: string, lock = false) => tx.query<Open>(
  `SELECT id, doc_no AS "docNo", doc_date AS date, due_date AS "dueDate", branch_id AS "branchId", total, total - paid - credited AS open
     FROM sales_invoice WHERE company_id=$1 AND customer_id=$2 AND total - paid - credited > 0 ORDER BY due_date, doc_no${lock ? ' FOR UPDATE' : ''}`, [companyId, customerId])
const openBills = (tx: Tx, companyId: string, supplierId: string, lock = false) => tx.query<Open>(
  `SELECT id, doc_no AS "docNo", doc_date AS date, due_date AS "dueDate", branch_id AS "branchId", total, total - paid AS open
     FROM purchase_bill WHERE company_id=$1 AND supplier_id=$2 AND total - paid > 0 ORDER BY due_date, doc_no${lock ? ' FOR UPDATE' : ''}`, [companyId, supplierId])

/** Take `amount` from the open documents, oldest due first, or as the user allocated it. */
function allocate(open: Open[], amount: Decimal, given: { id: string; amount: Decimal }[] | undefined, what: string) {
  const out: { doc: Open; amount: Decimal }[] = []
  if (given?.length) {
    const seen = new Set<string>()
    for (const g of given) {
      if (seen.has(g.id)) throw badRequest(`A ${what} is listed twice.`)
      seen.add(g.id)
      const doc = open.find(o => o.id === g.id)
      if (!doc) throw badRequest(`A ${what} is not open for this company.`)
      if (g.amount.gt(doc.open)) throw conflict(`${doc.docNo} has ${D(doc.open).toFixed(2)} open; you set off ${g.amount.toFixed(2)}.`)
      out.push({ doc, amount: g.amount })
    }
    const sum = out.reduce((s, x) => s.plus(x.amount), D(0))
    if (!sum.eq(amount)) throw badRequest(`The ${what}s add up to ${sum.toFixed(2)}, not the ${amount.toFixed(2)} being set off.`)
    return out
  }
  let left = amount
  for (const doc of open) {
    if (left.isZero()) break
    const take = Decimal.min(left, D(doc.open))
    out.push({ doc, amount: take }); left = left.minus(take)
  }
  return out
}

const sum = (rows: Open[]) => rows.reduce((s, r) => s.plus(r.open), D(0))

/**
 * A company that is both customer and supplier: its two balances side by side, and the contra (set-off)
 * that settles invoices against bills so only the difference is paid or collected.
 */
export async function contraRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/parties/:id/balance', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const pr = await pairOf(tx, p.companyId, (req.params as { id: string }).id)
      const inv = (await openInvoices(tx, p.companyId, pr.customer.id)).rows, bills = (await openBills(tx, p.companyId, pr.supplier.id)).rows
      const receivable = sum(inv), payable = sum(bills), net = receivable.minus(payable), canSetOff = Decimal.min(receivable, payable)
      return {
        ...pr, receivable: receivable.toFixed(2), payable: payable.toFixed(2), net: net.abs().toFixed(2),
        position: net.gt(0) ? 'they_owe_us' : net.lt(0) ? 'we_owe_them' : 'even',
        summary: net.gt(0) ? `${pr.customer.name} owes us AED ${net.toFixed(2)} after setting off what we owe them.`
          : net.lt(0) ? `We owe ${pr.supplier.name} AED ${net.abs().toFixed(2)} after setting off what they owe us.`
          : `What ${pr.customer.name} owes us and what we owe them are equal.`,
        canSetOff: canSetOff.toFixed(2), openInvoices: inv, openBills: bills,
        actions: canSetOff.gt(0) && can(p, 'finance', 'post') ? ['contra'] : [],
      }
    })
  })

  app.post('/contras', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({
      partyId: z.string().min(1), date: docDate, amount: amt('Amount').optional(), notes: z.string().trim().max(300).default(''), branchId: z.string().optional(),
      invoices: z.array(z.object({ invoiceId: z.string().min(1), amount: amt('Amount') })).max(200).optional(),
      bills: z.array(z.object({ billId: z.string().min(1), amount: amt('Amount') })).max(200).optional(),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const pr = await pairOf(tx, p.companyId, b.partyId)
      const inv = (await openInvoices(tx, p.companyId, pr.customer.id, true)).rows, bills = (await openBills(tx, p.companyId, pr.supplier.id, true)).rows
      const most = Decimal.min(sum(inv), sum(bills))
      if (most.isZero()) throw conflict(`Nothing to set off: ${sum(inv).isZero() ? `${pr.customer.name} owes us nothing` : `we owe ${pr.supplier.name} nothing`}.`)
      const amount = b.amount ?? most
      if (amount.gt(most)) throw conflict(`At most AED ${most.toFixed(2)} can be set off: the smaller of what they owe us and what we owe them.`)
      const ia = allocate(inv, amount, b.invoices?.map(x => ({ id: x.invoiceId, amount: x.amount })), 'invoice')
      const ba = allocate(bills, amount, b.bills?.map(x => ({ id: x.billId, amount: x.amount })), 'bill')
      for (const x of [...ia, ...ba]) if (!canBranch(p, x.doc.branchId)) throw badRequest(`${x.doc.docNo} is in a branch you do not have access to.`)
      const branchId = b.branchId ?? ia[0]!.doc.branchId
      requireBranch(p, branchId)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'CTR', b.date)
      await tx.query(`INSERT INTO contra (company_id, id, doc_no, doc_date, customer_id, supplier_id, amount, branch_id, notes, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [p.companyId, id, docNo, b.date, pr.customer.id, pr.supplier.id, amount.toFixed(2), branchId, b.notes, p.userId])
      for (const x of ia) {
        await tx.query('INSERT INTO contra_invoice (company_id, contra_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, x.doc.id, x.amount.toFixed(2)])
        await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, x.doc.id, x.amount.toFixed(2)])
      }
      for (const x of ba) {
        await tx.query('INSERT INTO contra_bill (company_id, contra_id, bill_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, x.doc.id, x.amount.toFixed(2)])
        await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, x.doc.id, x.amount.toFixed(2)])
      }
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'contra', sourceId: id,
        narration: `Contra ${docNo}: ${pr.customer.name} invoices set off against bills${b.notes ? ` (${b.notes})` : ''}`,
        lines: [{ purpose: 'ap', debit: amount, partyId: pr.supplier.id }, { purpose: 'ar', credit: amount, partyId: pr.customer.id }] })
      await audit(tx, p, 'post', 'contra', id, null, { docNo, customerId: pr.customer.id, supplierId: pr.supplier.id, amount: amount.toFixed(2) }, req.ip)
      return { ...(await readContra(tx, p, id))!, journal: j?.docNo ?? null }
    })
  })

  app.get('/contras', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ partyId: z.string().optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT k.id, k.doc_no AS "docNo", k.doc_date AS date, k.customer_id AS "customerId", k.supplier_id AS "supplierId", c.name, k.amount, k.branch_id AS "branchId", k.notes,
              (SELECT j.doc_no FROM journal j WHERE j.company_id=k.company_id AND j.source_type='contra' AND j.source_id=k.id LIMIT 1) AS "journalNo"
         FROM contra k JOIN party c ON c.company_id=k.company_id AND c.id=k.customer_id
        WHERE k.company_id=$1 AND ($2::text IS NULL OR $2 IN (k.customer_id, k.supplier_id)) ORDER BY k.doc_date DESC, k.doc_no DESC LIMIT 500`,
      [p.companyId, q.partyId ?? null])).rows)
  })
  app.get('/contras/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const k = await readContra(tx, p, (req.params as { id: string }).id)
      if (!k) throw notFound('Contra')
      return k
    })
  })
}

async function readContra(tx: Tx, p: Principal, id: string) {
  const k = (await tx.query(
    `SELECT k.id, k.doc_no AS "docNo", k.doc_date AS date, k.customer_id AS "customerId", k.supplier_id AS "supplierId", c.name, k.amount, k.branch_id AS "branchId", k.notes
       FROM contra k JOIN party c ON c.company_id=k.company_id AND c.id=k.customer_id WHERE k.company_id=$1 AND k.id=$2`, [p.companyId, id])).rows[0]
  if (!k || !canBranch(p, k.branchId)) return null
  k.invoices = (await tx.query(`SELECT a.invoice_id AS "invoiceId", v.doc_no AS "docNo", a.amount FROM contra_invoice a JOIN sales_invoice v ON v.company_id=a.company_id AND v.id=a.invoice_id
                                 WHERE a.company_id=$1 AND a.contra_id=$2 ORDER BY v.doc_no`, [p.companyId, id])).rows
  k.bills = (await tx.query(`SELECT a.bill_id AS "billId", b.doc_no AS "docNo", a.amount FROM contra_bill a JOIN purchase_bill b ON b.company_id=a.company_id AND b.id=a.bill_id
                              WHERE a.company_id=$1 AND a.contra_id=$2 ORDER BY b.doc_no`, [p.companyId, id])).rows
  return k
}
