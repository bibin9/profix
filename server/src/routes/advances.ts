import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { gatePosting } from '../process/posting.js'
import { orHold } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDec, Decimal } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { currentDef } from '../process/engine.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { advanceByBranch, lockAdvance, takeAdvance, depositVatShare, vatOnDepositBack } from './settle.js'

/* Supplier advances (Procurement > Supplier Advances) and customer advances (Finance > Customer Advances).
   Paying or receiving one posts it to the party's advance account; it is then set off against their bills or invoices
   (an advance_application, as "Apply advance" does), or, for a customer, refunded from the bank. */
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const docDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const money = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try {
    const d = parseDec(v, field, { min: 0, dp: 2, max: '999999999999' })
    if (d.isZero()) throw new Error(`Enter the ${field.toLowerCase()}.`)
    return d
  } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

type Kind = 'customer' | 'supplier'
interface AdvRow { vat: string; id: string; docNo: string; kind: Kind; date: string; partyId: string; branchId: string; amount: string; bankAccount: string; recoveryPct: string | null; orderId: string | null; orderNo: string | null; ref: string; note: string; postedBy: string | null }
interface UseRow { vat: string; id: string; advanceId: string; applicationId: string | null; kind: 'apply' | 'refund' | 'release'; reverses: string | null; auto: boolean; docId: string | null; docNo: string | null; applicationNo: string | null; date: string; amount: string; bankAccount: string | null; reason: string }

async function readAdvances(tx: Tx, companyId: string, kind: Kind, id?: string) {
  const a = (await tx.query<AdvRow>(
    `SELECT a.vat, a.id, a.doc_no AS "docNo", a.kind, to_char(a.doc_date,'YYYY-MM-DD') AS date, a.party_id AS "partyId", a.branch_id AS "branchId", a.amount, a.bank_account AS "bankAccount",
            a.recovery_pct AS "recoveryPct", a.order_id AS "orderId", COALESCE(po.doc_no, so.doc_no) AS "orderNo", a.ref, a.note, a.posted_by AS "postedBy"
       FROM party_advance a
       LEFT JOIN purchase_order po ON a.kind='supplier' AND po.company_id=a.company_id AND po.id=a.order_id
       LEFT JOIN sales_order so ON a.kind='customer' AND so.company_id=a.company_id AND so.id=a.order_id
      WHERE a.company_id=$1 AND a.kind=$2 AND ($3::text IS NULL OR a.id=$3) ORDER BY a.doc_date, a.doc_no`, [companyId, kind, id ?? null])).rows
  if (!a.length) return []
  const u = (await tx.query<UseRow>(
    `SELECT u.vat, u.id, u.application_id AS "applicationId", u.reverses, u.auto, u.advance_id AS "advanceId", u.kind, u.doc_id AS "docId", COALESCE(b.doc_no, i.doc_no) AS "docNo", x.doc_no AS "applicationNo", to_char(u.doc_date,'YYYY-MM-DD') AS date, u.amount, u.bank_account AS "bankAccount", u.reason
       FROM party_advance_use u
       LEFT JOIN purchase_bill b ON b.company_id=u.company_id AND b.id=u.doc_id
       LEFT JOIN sales_invoice i ON i.company_id=u.company_id AND i.id=u.doc_id
       LEFT JOIN advance_application x ON x.company_id=u.company_id AND x.id=u.application_id
      WHERE u.company_id=$1 AND u.advance_id = ANY($2) ORDER BY u.doc_date, u.posted_at`, [companyId, a.map(x => x.id)])).rows
  return a.map(x => {
    const uses = u.filter(y => y.advanceId === x.id).map(y => ({ id: y.id, applicationId: y.applicationId, kind: y.kind, reverses: y.reverses, auto: y.auto, docId: y.docId, docNo: y.docNo, applicationNo: y.applicationNo, date: y.date, amount: y.amount, bankAccount: y.bankAccount, reason: y.reason, vat: y.vat }))
    const used = uses.reduce((s, y) => s.plus(y.amount), D(0))
    const vatUsed = uses.reduce((s, y) => s.plus(y.vat), D(0))
    // vatLeft: VAT inside the deposit not yet taken back (client feedback 16 Dec)
    return { ...x, uses, used: used.toFixed(2), left: D(x.amount).minus(used).toFixed(2), vatLeft: D(x.vat).minus(vatUsed).toFixed(2) }
  })
}

type Adv = Awaited<ReturnType<typeof readAdvances>>[number]

/** The purchase orders a supplier bill is for: the one on its header, and those its lines name (a bill over several orders). */
async function billOrders(tx: Tx, companyId: string, billId: string): Promise<string[]> {
  return (await tx.query<{ po: string }>(`SELECT po_id AS po FROM purchase_bill WHERE company_id=$1 AND id=$2 AND po_id IS NOT NULL
      UNION SELECT po_id FROM purchase_bill_line WHERE company_id=$1 AND bill_id=$2 AND po_id IS NOT NULL`, [companyId, billId])).rows.map(r => r.po)
}

/** Set part of an advance against one of the party's open bills or invoices: the checks, the records and the journal. */
async function applyTo(tx: Tx, p: Principal, kind: Kind, a: Adv, x: { docId: string; amount: Decimal; date: string; ip?: string; auto?: boolean }) {
  const table = kind === 'supplier' ? 'purchase_bill' : 'sales_invoice'
  const partyCol = kind === 'supplier' ? 'supplier_id' : 'customer_id'
  const doc = (await tx.query<{ doc_no: string; party: string; total: string; paid: string; credited: string; branch_id: string; doc_date: string; po_id: string | null }>(
    `SELECT doc_no, ${partyCol} AS party, total, paid, ${kind === 'customer' ? 'credited' : '0'} AS credited, branch_id, doc_date::text, ${kind === 'supplier' ? 'po_id' : 'NULL'} AS po_id
       FROM ${table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, x.docId])).rows[0]
  if (!doc) throw notFound(kind === 'supplier' ? 'Bill' : 'Invoice')
  if (!x.auto) requireBranch(p, doc.branch_id)
  if (doc.party !== a.partyId) throw badRequest(`${doc.doc_no} is not for this ${kind}.`)
  // a bill over several orders takes the advance of any of them (its header names only the first)
  if (kind === 'supplier' && a.orderId && doc.po_id && doc.po_id !== a.orderId && !(await billOrders(tx, p.companyId, x.docId)).includes(a.orderId)) throw badRequest(`This advance is for ${a.orderNo}; ${doc.doc_no} is for another order.`)
  if (a.uses.some(u => u.kind === 'apply' && u.docId === x.docId && !a.uses.some(r => r.reverses === u.id))) throw conflict(`${a.docNo} was already set against ${doc.doc_no}.`)
  const open = D(doc.total).minus(doc.paid).minus(doc.credited)
  if (!open.gt(0)) throw conflict(`${doc.doc_no} has nothing left to pay.`)
  if (x.amount.gt(a.left)) throw conflict(`Only AED ${D(a.left).toFixed(2)} of ${a.docNo} is left.`)
  if (x.amount.gt(open)) throw conflict(`${doc.doc_no} has only AED ${open.toFixed(2)} left to pay.`)
  // and one use of the party's advance account at a time, whichever screen it is used from (financial review 9 Dec)
  await lockAdvance(tx, p.companyId, a.partyId, kind)
  const held = await advanceByBranch(tx, p.companyId, a.partyId, kind)
  const avail = held.reduce((s, h) => s.plus(h.amount), D(0))
  if (x.amount.gt(avail)) throw conflict(`The ${kind}'s advance account holds only AED ${avail.toFixed(2)}.`)
  const date = [x.date, doc.doc_date, a.date].sort().at(-1)!
  const aid = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'ADV', date)
  await tx.query(`INSERT INTO advance_application (company_id, id, doc_no, kind, party_id, doc_id, doc_date, branch_id, amount, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [p.companyId, aid, docNo, kind, a.partyId, x.docId, date, doc.branch_id, x.amount.toFixed(2), p.userId])
  const vatBack = kind === 'customer' ? depositVatShare(a, x.amount) : D(0)
  await tx.query(`INSERT INTO party_advance_use (company_id, id, advance_id, kind, doc_id, application_id, doc_date, amount, posted_by, vat, auto) VALUES ($1,$2,$3,'apply',$4,$5,$6,$7,$8,$9,$10)`,
    [p.companyId, randomUUID(), a.id, x.docId, aid, date, x.amount.toFixed(2), p.userId, vatBack.toFixed(2), !!x.auto])
  await tx.query(`UPDATE ${table} SET paid = paid + $3 WHERE company_id=$1 AND id=$2`, [p.companyId, x.docId, x.amount.toFixed(2)])
  const lines = kind === 'supplier'
    ? [{ purpose: 'ap', debit: x.amount, partyId: a.partyId }, ...takeAdvance(held, doc.branch_id, x.amount, 'supplier', a.partyId)]
    : [...takeAdvance(held, doc.branch_id, x.amount, 'customer', a.partyId), { purpose: 'ar', credit: x.amount, partyId: a.partyId }, ...vatOnDepositBack(vatBack)]
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: doc.branch_id, sourceType: 'advance_application', sourceId: aid,
    narration: `${a.docNo} set against ${kind === 'supplier' ? 'bill' : 'invoice'} ${doc.doc_no} (${docNo})`, lines })
  await audit(tx, p, 'apply_advance', table, x.docId, null, { docNo, advance: a.docNo, amount: x.amount.toFixed(2), ...(x.auto ? { automatic: true } : {}) }, x.ip)
  return { docNo, journal: j?.docNo ?? null, amount: x.amount }
}

/**
 * Client list 23 Dec (DA-03, DA-04): take back what was set against an invoice or bill. The entry is reversed on the
 * date given (Dr Receivables, Cr Advances from Customers, on the branches it was taken from), the invoice owes it
 * again, and the money is free on the deposit. Nothing already posted is changed.
 */
async function releaseUse(tx: Tx, p: Principal, kind: Kind, a: Adv, x: { useId: string; reason: string; date: string; ip?: string }) {
  const u = a.uses.find(y => y.id === x.useId && y.kind === 'apply')
  if (!u) throw notFound('Allocation')
  if (a.uses.some(r => r.reverses === u.id)) throw conflict(`${a.docNo} was already taken back from ${u.docNo ?? 'this document'}.`)
  const table = kind === 'supplier' ? 'purchase_bill' : 'sales_invoice'
  const doc = (await tx.query<{ doc_no: string; branch_id: string; paid: string }>(`SELECT doc_no, branch_id, paid FROM ${table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, u.docId])).rows[0]
  if (!doc) throw notFound(kind === 'supplier' ? 'Bill' : 'Invoice')
  requireBranch(p, doc.branch_id)
  const amount = D(u.amount)
  if (amount.gt(doc.paid)) throw conflict(`${doc.doc_no} shows less paid than this allocation. Refresh and try again.`)
  await lockAdvance(tx, p.companyId, a.partyId, kind)
  // give it back to the branches the allocation took it from, less what an earlier reversal of the same entry gave back
  const purpose = kind === 'customer' ? 'customer_advance' : 'supplier_advance'
  const sign = kind === 'customer' ? 'l.debit - l.credit' : 'l.credit - l.debit'
  const from = (await tx.query<{ branchId: string; q: string }>(
    `SELECT l.branch_id AS "branchId", sum(${sign}) AS q FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
       JOIN account c ON c.company_id=l.company_id AND c.code=l.account AND c.purpose=$3
      WHERE j.company_id=$1 AND j.source_type='advance_application' AND (j.source_id=$2 OR j.source_id IN (SELECT id FROM advance_application WHERE company_id=$1 AND reverses=$2))
      GROUP BY l.branch_id HAVING sum(${sign}) > 0`, [p.companyId, u.applicationId, purpose])).rows
    .sort((m, k) => (m.branchId === a.branchId ? -1 : k.branchId === a.branchId ? 1 : m.branchId.localeCompare(k.branchId)))
  let need = amount
  const back: PostLine[] = []
  for (const h of from) {
    if (!need.gt(0)) break
    const q = Decimal.min(need, D(h.q))
    need = need.minus(q)
    back.push(kind === 'customer' ? { purpose, credit: q, partyId: a.partyId, branchId: h.branchId } : { purpose, debit: q, partyId: a.partyId, branchId: h.branchId })
    if (h.branchId !== doc.branch_id) {
      back.push(kind === 'customer' ? { purpose: 'inter_branch', debit: q, branchId: h.branchId } : { purpose: 'inter_branch', credit: q, branchId: h.branchId })
      back.push(kind === 'customer' ? { purpose: 'inter_branch', credit: q, branchId: doc.branch_id } : { purpose: 'inter_branch', debit: q, branchId: doc.branch_id })
    }
  }
  if (need.gt(0)) throw conflict(`The entry that set ${a.docNo} against ${doc.doc_no} was not found in full, so it cannot be taken back here.`)
  const date = x.date < u.date ? u.date : x.date
  const aid = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'ADV', date)
  const vat = D(u.vat)
  await tx.query(`INSERT INTO advance_application (company_id, id, doc_no, kind, party_id, doc_id, doc_date, branch_id, amount, posted_by, reverses) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [p.companyId, aid, docNo, kind, a.partyId, u.docId, date, doc.branch_id, amount.neg().toFixed(2), p.userId, u.applicationId])
  await tx.query(`INSERT INTO party_advance_use (company_id, id, advance_id, kind, doc_id, application_id, doc_date, amount, reason, posted_by, vat, reverses) VALUES ($1,$2,$3,'release',$4,$5,$6,$7,$8,$9,$10,$11)`,
    [p.companyId, randomUUID(), a.id, u.docId, aid, date, amount.neg().toFixed(2), x.reason, p.userId, vat.neg().toFixed(2), u.id])
  await tx.query(`UPDATE ${table} SET paid = paid - $3 WHERE company_id=$1 AND id=$2`, [p.companyId, u.docId, amount.toFixed(2)])
  const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: doc.branch_id, sourceType: 'advance_application', sourceId: aid,
    narration: `${a.docNo} taken back from ${kind === 'supplier' ? 'bill' : 'invoice'} ${doc.doc_no} (${docNo}): ${x.reason}`,
    lines: [...(kind === 'supplier' ? [{ purpose: 'ap', credit: amount, partyId: a.partyId }] : [{ purpose: 'ar', debit: amount, partyId: a.partyId }]), ...back,
      ...(vat.gt(0) ? [{ purpose: 'vat_on_advance', debit: vat }, { purpose: 'vat_out', credit: vat }] : [])] })
  await audit(tx, p, 'release_advance', table, u.docId!, { advance: a.docNo, amount: amount.toFixed(2) }, { docNo, reason: x.reason }, x.ip)
  return { docNo, journal: j?.docNo ?? null, amount, date }
}

/** Advances named on an invoice as it is made: how much of each to use on it. 0 keeps an order's own advance off it. */
export const AdvancesZ = z.array(z.object({ id: z.string().min(1).max(100), amount: z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, 'Amount from the advance', { min: 0, dp: 2, max: '999999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
}) })).max(100).optional()
export type AdvancePicks = z.infer<typeof AdvancesZ>

/** The deposit rule of a branch: an order's own advances go against its invoice unless the company says by hand, or all. */
const depositRule = async (tx: Tx, p: Principal, branchId: string) => (await currentDef(tx, p, 'sales', branchId))?.rules.depositAuto ?? 'order'

/** The advances of a customer that an invoice may use: not one kept for another order that is still open. */
async function advancesFor(tx: Tx, p: Principal, x: { customerId: string; branchId: string; soIds: string[] }) {
  const mode = await depositRule(tx, p, x.branchId)
  const open = (await readAdvances(tx, p.companyId, 'customer')).filter(a => a.partyId === x.customerId && D(a.left).gt(0))
  const others = [...new Set(open.filter(a => a.orderId && !x.soIds.includes(a.orderId)).map(a => a.orderId!))]
  const closed = new Set(others.length ? (await tx.query<{ id: string }>(`SELECT id FROM sales_order WHERE company_id=$1 AND id = ANY($2) AND status IN ('invoiced','closed','cancelled')`, [p.companyId, others])).rows.map(r => r.id) : [])
  return open.map(a => {
    const own = !!a.orderId && x.soIds.includes(a.orderId)
    return { a, own, kept: !!a.orderId && !own && !closed.has(a.orderId), auto: own ? mode !== 'off' : mode === 'all' && !a.orderId && a.branchId === x.branchId }
  })
}

/**
 * Client list 23 Dec (DA-02): when an invoice is posted, set the customer's deposits against it by the rule of the
 * branch: 'order' uses the deposits taken on the invoice's own sales order; 'all' uses those first, then the customer's
 * general deposits held at the same branch, oldest first. A deposit kept for another open order is never touched. Never
 * more than the invoice still owes or the deposit has left.
 * Client 26 Dec: 'order' is how it works unless the company chose otherwise, and an advance received on account is used
 * only when it is named on the invoice (`picks`), for the amount given. What is named goes first.
 */
export async function autoDeposits(tx: Tx, p: Principal, x: { invoiceId: string; ip?: string; picks?: AdvancePicks }): Promise<{ no: string; amount: string }[]> {
  const inv = (await tx.query<{ doc_no: string; customer_id: string; branch_id: string; so_id: string | null; date: string; open: string }>(
    `SELECT doc_no, customer_id, branch_id, so_id, doc_date::text AS date, total - paid - credited AS open FROM sales_invoice WHERE company_id=$1 AND id=$2`, [p.companyId, x.invoiceId])).rows[0]
  const named = new Map((x.picks ?? []).map(k => [k.id, k.amount]))
  if (named.size !== (x.picks ?? []).length) throw badRequest('An advance is listed twice on this invoice.')
  const use = [...named].filter(([, q]) => q.gt(0))
  if (!inv || (!D(inv.open).gt(0) && !use.length)) return []
  const orders = (await tx.query<{ so: string }>('SELECT DISTINCT so_id AS so FROM sales_invoice_line WHERE company_id=$1 AND invoice_id=$2 AND so_id IS NOT NULL', [p.companyId, x.invoiceId])).rows.map(r => r.so)
  if (inv.so_id) orders.push(inv.so_id)
  // the same lock as Apply advance, taken before the balances are read
  await lockAdvance(tx, p.companyId, inv.customer_id, 'customer')
  const mine = await advancesFor(tx, p, { customerId: inv.customer_id, branchId: inv.branch_id, soIds: orders })
  let open = D(inv.open)
  const done: { no: string; amount: string }[] = []
  for (const [id, q] of use) {
    const f = mine.find(m => m.a.id === id)
    if (!f || !canBranch(p, f.a.branchId)) throw conflict('An advance chosen on this invoice has nothing left, or is another customer\'s. Open the invoice again and choose from what is left.')
    if (f.kept) throw conflict(`${f.a.docNo} was received for ${f.a.orderNo}, which is still open, so it is kept for that order.`)
    if (q.gt(open)) throw conflict(`The advances chosen are more than ${inv.doc_no} has left to pay (AED ${open.toFixed(2)}).`)
    await applyTo(tx, p, 'customer', f.a, { docId: x.invoiceId, amount: q, date: inv.date, ip: x.ip })
    open = open.minus(q)
    done.push({ no: f.a.docNo, amount: q.toFixed(2) })
  }
  const auto = mine.filter(m => m.auto && !named.has(m.a.id) && m.a.date <= inv.date)
  for (const { a } of [...auto.filter(m => m.own), ...auto.filter(m => !m.own)]) {
    if (!open.gt(0)) break
    const held = (await advanceByBranch(tx, p.companyId, a.partyId, 'customer')).reduce((s, h) => s.plus(h.amount), D(0))
    const q = Decimal.min(open, D(a.left), held)
    if (!q.gt(0)) continue
    await applyTo(tx, p, 'customer', a, { docId: x.invoiceId, amount: q, date: inv.date, ip: x.ip, auto: true })
    open = open.minus(q)
    done.push({ no: a.docNo, amount: q.toFixed(2) })
  }
  return done
}

/**
 * Client, 26 Dec: the advances on a supplier bill, in the same step that posts it. An advance paid on one of the bill's
 * own purchase orders is set off by itself (as much as its recovery % takes of this bill). An advance on account is never
 * taken by itself: the bill names it with the amount. An order's advance named with an amount takes that amount, or none
 * at 0. Never more than the bill owes.
 */
export async function billAdvances(tx: Tx, p: Principal, x: { billId: string; named: { id: string; amount: Decimal }[]; ip?: string }): Promise<{ no: string; amount: string }[]> {
  const bill = (await tx.query<{ supplier_id: string; date: string; total: string; open: string }>(
    `SELECT supplier_id, doc_date::text AS date, total, total - paid AS open FROM purchase_bill WHERE company_id=$1 AND id=$2`, [p.companyId, x.billId])).rows[0]
  if (!bill) return []
  if (x.named.some(n => n.amount.gt(0))) requirePerm(p, 'finance', 'post')
  if (new Set(x.named.map(n => n.id)).size !== x.named.length) throw badRequest('An advance is named twice on this bill.')
  const orders = await billOrders(tx, p.companyId, x.billId)
  if (!orders.length && !x.named.length) return []
  // the same lock as Apply advance, taken before the balances are read
  await lockAdvance(tx, p.companyId, bill.supplier_id, 'supplier')
  const all = await readAdvances(tx, p.companyId, 'supplier')
  const own = all.filter(a => a.partyId === bill.supplier_id && a.orderId && orders.includes(a.orderId) && D(a.left).gt(0) && !x.named.some(n => n.id === a.id))
  const use: { a: Adv; amount: Decimal; auto: boolean }[] = own.map(a => {
    const pct = D(a.recoveryPct ?? 100)
    return { a, auto: true, amount: Decimal.min(D(a.left), pct.gte(100) ? D(a.left) : r2(D(bill.total).mul(pct).div(100))) }
  })
  for (const n of x.named) {
    if (!n.amount.gt(0)) continue
    const a = all.find(y => y.id === n.id)
    if (!a || !canBranch(p, a.branchId)) throw notFound('Advance')
    if (n.amount.gt(a.left)) throw conflict(`Only AED ${D(a.left).toFixed(2)} of ${a.docNo} is left. Change the amount set off on the bill.`)
    // what the user named comes first: the automatic ones take what the bill still owes after it
    use.unshift({ a, amount: n.amount, auto: false })
  }
  let open = D(bill.open)
  const done: { no: string; amount: string }[] = []
  for (const u of use) {
    const held = u.auto ? (await advanceByBranch(tx, p.companyId, u.a.partyId, 'supplier')).reduce((s, h) => s.plus(h.amount), D(0)) : u.amount
    const q = Decimal.min(open, u.amount, held)
    if (!q.gt(0)) continue
    await applyTo(tx, p, 'supplier', u.a, { docId: x.billId, amount: q, date: bill.date, ip: x.ip, auto: u.auto })
    open = open.minus(q)
    done.push({ no: u.a.docNo, amount: q.toFixed(2) })
  }
  return done
}

/** What the invoice forms list, for whoever may raise the invoice: the advances it can use, and which of them it takes by itself. */
export async function usableAdvances(tx: Tx, p: Principal, x: { customerId: string; branchId: string; soIds: string[] }) {
  return (await advancesFor(tx, p, x)).filter(m => !m.kept && canBranch(p, m.a.branchId)).sort((m, k) => Number(k.own) - Number(m.own))
    .map(({ a, own, auto }) => ({ id: a.id, docNo: a.docNo, date: a.date, left: a.left, branchId: a.branchId, orderNo: a.orderNo, own, auto }))
}

/** Only the user's branches; the list a role may see: supplier advances for finance or procurement, customer advances for finance. */
function mayView(p: Principal, kind: Kind) {
  if (kind === 'customer') requirePerm(p, 'finance', 'view')
  else if (!can(p, 'finance', 'view') && !can(p, 'procurement', 'view')) throw forbidden('Your role cannot view supplier advances.')
}

async function bankAccount(tx: Tx, companyId: string, code: string, what: string) {
  const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!bank || !bank.active || !bank.bank) throw badRequest(`Choose the bank or cash account it is ${what}.`)
}

async function party(tx: Tx, companyId: string, id: string, kind: Kind) {
  const r = (await tx.query<{ id: string; name: string; active: boolean; currency: string; base: string }>('SELECT id, name, active, currency, (SELECT base_currency FROM company WHERE id=$1) AS base FROM party WHERE company_id=$1 AND id=$2 AND kind=$3', [companyId, id, kind])).rows[0]
  if (!r) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
  if (!r.active) throw badRequest(`${r.name} is inactive.`)
  // MC-03: the party's currency is its preferred one, filled on new documents; any document may be in another
  return r
}

export async function advanceRoutes(app: FastifyInstance) {
  const db = app.db

  for (const kind of ['supplier', 'customer'] as const) {
    const base = kind === 'supplier' ? '/supplier-advances' : '/customer-advances'

    app.get(base, async req => {
      const p = me(req)
      mayView(p, kind)
      return withCompany(db, p.companyId, async tx => (await readAdvances(tx, p.companyId, kind)).filter(a => canBranch(p, a.branchId)))
    })

    /** Pay an advance to a supplier (Dr Advances to Suppliers, Cr bank), or receive one from a customer (Dr bank, Cr Advances from Customers). */
    app.post(base, async req => {
      const p = me(req)
      requirePerm(p, 'finance', 'post')
      const b = z.object({
        partyId: z.string().min(1), amount: money('Advance amount'), bankAccount: z.string().min(1), date: docDate, branchId: z.string().optional(),
        orderId: z.string().optional(), recoveryPct: z.union([z.string(), z.number()]).optional(), ref: z.string().trim().max(60).default(''), note: z.string().trim().max(300).default(''),
        // client feedback 16 Dec (sheet 4.3): a customer deposit may include VAT at the standard rate (optional)
        withVat: z.boolean().optional(),
      }).parse(req.body)
      if (b.withVat && kind !== 'customer') throw badRequest('VAT is included only on a deposit received from a customer.')
      return orHold(app, req, { docType: kind === 'supplier' ? 'supplier_payment' : 'receipt', path: base, payload: req.body, text: `${kind === 'supplier' ? 'Advance to supplier' : 'Advance from customer'} ${b.ref}`.trim() }, () => withCompany(db, p.companyId, async tx => {
        const pt = await party(tx, p.companyId, b.partyId, kind)
        await bankAccount(tx, p.companyId, b.bankAccount, kind === 'supplier' ? 'paid from' : 'received into')
        let pct: Decimal | null = null
        if (kind === 'supplier') {
          pct = D(b.recoveryPct ?? 100)
          if (!(pct.gt(0) && pct.lte(100))) throw badRequest('Enter how much of each bill recovers the advance: 1% to 100%.')
        }
        let branchId = b.branchId
        if (b.orderId) {
          if (kind === 'supplier') {
            const po = (await tx.query<{ doc_no: string; supplier_id: string; branch_id: string; total: string; status: string }>('SELECT doc_no, supplier_id, branch_id, total, status FROM purchase_order WHERE company_id=$1 AND id=$2', [p.companyId, b.orderId])).rows[0]
            if (!po) throw notFound('Purchase order')
            if (po.supplier_id !== pt.id) throw badRequest(`${po.doc_no} is with another supplier.`)
            if (po.status === 'cancelled') throw badRequest(`${po.doc_no} is cancelled.`)
            const already = D((await tx.query<{ s: string }>(`SELECT COALESCE(sum(amount),0) AS s FROM party_advance WHERE company_id=$1 AND kind='supplier' AND order_id=$2`, [p.companyId, b.orderId])).rows[0]!.s)
            if (already.plus(b.amount).gt(po.total)) throw conflict(`Advances on ${po.doc_no} would be more than the order is worth (AED ${D(po.total).toFixed(2)} with VAT).`)
            branchId = po.branch_id
          } else {
            const so = (await tx.query<{ doc_no: string; customer_id: string; branch_id: string; status: string }>('SELECT doc_no, customer_id, branch_id, status FROM sales_order WHERE company_id=$1 AND id=$2', [p.companyId, b.orderId])).rows[0]
            if (!so) throw notFound('Sales order')
            if (so.customer_id !== pt.id) throw badRequest(`${so.doc_no} is for another customer.`)
            if (so.status === 'cancelled') throw badRequest(`${so.doc_no} is cancelled.`)
            branchId = so.branch_id
          }
        }
        if (!branchId) throw badRequest('Choose the branch for this advance.')
        requireBranch(p, branchId)
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, branchId])).rowCount) throw notFound('Branch')
        // the VAT inside a deposit received with VAT: amount × rate ÷ (100 + rate), at the standard rate (SR)
        let vat = D(0)
        if (b.withVat) {
          const sr = (await tx.query<{ rate: string }>(`SELECT rate FROM tax_code WHERE company_id=$1 AND code='SR' AND active`, [p.companyId])).rows[0]
          if (!sr || !D(sr.rate).gt(0)) throw badRequest('No standard VAT rate (SR) is set up, so VAT cannot be included. Ask Finance to check the tax codes.')
          vat = r2(b.amount.times(sr.rate).div(D(100).plus(sr.rate)))
          if (!vat.gt(0)) throw badRequest('The deposit is too small to include VAT.')
        }
        const id = randomUUID()
        const docNo = await nextDocNo(tx, p.companyId, kind === 'supplier' ? 'SADV' : 'CADV', b.date)
        await tx.query(`INSERT INTO party_advance (company_id, id, doc_no, kind, doc_date, party_id, branch_id, amount, bank_account, recovery_pct, order_id, ref, note, posted_by, vat)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [p.companyId, id, docNo, kind, b.date, pt.id, branchId, b.amount.toFixed(2), b.bankAccount, pct?.toFixed(2) ?? null, b.orderId ?? null, b.ref, b.note, p.userId, vat.toFixed(2)])
        gatePosting(tx, p, kind === 'supplier' ? 'supplier_payment' : 'receipt', id)
        // with VAT: the VAT is due now (VAT Output), held against 1415 VAT on Customer Deposits until the invoice charges it
        const lines = kind === 'supplier'
          ? [{ purpose: 'supplier_advance', debit: b.amount, partyId: pt.id }, { account: b.bankAccount, credit: b.amount }]
          : [{ account: b.bankAccount, debit: b.amount }, { purpose: 'customer_advance', credit: b.amount, partyId: pt.id },
            ...(vat.gt(0) ? [{ purpose: 'vat_on_advance', debit: vat }, { purpose: 'vat_out', credit: vat }] : [])]
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: kind === 'supplier' ? 'supplier_advance' : 'customer_advance', sourceId: id,
          narration: `${kind === 'supplier' ? 'Advance paid to' : 'Advance received from'} ${pt.name} (${docNo})${b.ref ? ` ${b.ref}` : ''}`, lines })
        await audit(tx, p, 'post', `${kind}_advance`, id, null, { docNo, partyId: pt.id, amount: b.amount.toFixed(2), orderId: b.orderId ?? null, recoveryPct: pct?.toFixed(2) ?? null, ...(vat.gt(0) ? { vat: vat.toFixed(2) } : {}) }, req.ip)
        return { ...(await readAdvances(tx, p.companyId, kind, id))[0]!, journal: j?.docNo ?? null }
      }))
    })

    /** Set part of the advance against one of the party's open bills (Dr Payables, Cr Advances to Suppliers) or invoices (Dr Advances from Customers, Cr Receivables). */
    app.post(`${base}/:id/apply`, async req => {
      const p = me(req)
      requirePerm(p, 'finance', 'post')
      const advId = (req.params as { id: string }).id
      const b = z.object({ docId: z.string().min(1), amount: money('Amount'), date: docDate }).parse(req.body)
      return withCompany(db, p.companyId, async tx => {
        // one use of an advance at a time, so two people cannot spend the same balance
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`adv:${p.companyId}:${advId}`])
        const a = (await readAdvances(tx, p.companyId, kind, advId))[0]
        if (!a || !canBranch(p, a.branchId)) throw notFound('Advance')
        const r = await applyTo(tx, p, kind, a, { docId: b.docId, amount: b.amount, date: b.date, ip: req.ip })
        return { ...(await readAdvances(tx, p.companyId, kind, advId))[0]!, journal: r.journal, applicationNo: r.docNo }
      })
    })

    /** Take an allocation back, or move it: with toDocId the same amount (as far as that document owes) goes to another invoice or bill at once. */
    app.post(`${base}/:id/release`, async req => {
      const p = me(req)
      requirePerm(p, 'finance', 'post')
      const advId = (req.params as { id: string }).id
      const b = z.object({ useId: z.string().min(1), reason: z.string().trim().max(200), date: docDate, toDocId: z.string().min(1).optional() }).parse(req.body)
      if (!b.reason) throw badRequest('Say why it is taken back, for example "Set against the wrong invoice".')
      return withCompany(db, p.companyId, async tx => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`adv:${p.companyId}:${advId}`])
        const read = async () => (await readAdvances(tx, p.companyId, kind, advId))[0]
        const a = await read()
        if (!a || !canBranch(p, a.branchId)) throw notFound('Advance')
        if (b.toDocId && a.uses.find(u => u.id === b.useId)?.docId === b.toDocId) throw badRequest('Choose another document to move it to.')
        const r = await releaseUse(tx, p, kind, a, { useId: b.useId, reason: b.reason, date: b.date, ip: req.ip })
        let moved: { docNo: string; amount: Decimal } | null = null
        if (b.toDocId) {
          const table = kind === 'supplier' ? 'purchase_bill' : 'sales_invoice'
          const to = (await tx.query<{ open: string }>(`SELECT total - paid ${kind === 'customer' ? '- credited' : ''} AS open FROM ${table} WHERE company_id=$1 AND id=$2`, [p.companyId, b.toDocId])).rows[0]
          if (!to) throw notFound(kind === 'supplier' ? 'Bill' : 'Invoice')
          moved = await applyTo(tx, p, kind, (await read())!, { docId: b.toDocId, amount: D(to.open).gt(0) ? Decimal.min(r.amount, D(to.open)) : r.amount, date: b.date, ip: req.ip })
        }
        return { ...(await read())!, journal: r.journal, applicationNo: r.docNo, movedAmount: moved?.amount.toFixed(2) ?? null }
      })
    })
  }

  /** Refund what is left of a customer's advance from the bank (Dr Advances from Customers, Cr bank). */
  app.post('/customer-advances/:id/refund', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const advId = (req.params as { id: string }).id
    const b = z.object({ amount: money('Amount to refund'), bankAccount: z.string().min(1), reason: z.string().trim().max(200), date: docDate }).parse(req.body)
    if (!b.reason) throw badRequest('Say why it is refunded, for example "Order cancelled".')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`adv:${p.companyId}:${advId}`])
      const a = (await readAdvances(tx, p.companyId, 'customer', advId))[0]
      if (!a || !canBranch(p, a.branchId)) throw notFound('Advance')
      await bankAccount(tx, p.companyId, b.bankAccount, 'paid from')
      if (b.amount.gt(a.left)) throw conflict(`Only AED ${D(a.left).toFixed(2)} of ${a.docNo} is left to refund.`)
      await lockAdvance(tx, p.companyId, a.partyId, 'customer')
      const held = await advanceByBranch(tx, p.companyId, a.partyId, 'customer')
      const avail = held.reduce((s, h) => s.plus(h.amount), D(0))
      if (b.amount.gt(avail)) throw conflict(`The customer's advance account holds only AED ${avail.toFixed(2)}.`)
      const date = b.date < a.date ? a.date : b.date
      const id = randomUUID()
      // a refund of a deposit received with VAT takes back its share of that VAT (client feedback 16 Dec)
      const vatBack = depositVatShare(a, b.amount)
      await tx.query(`INSERT INTO party_advance_use (company_id, id, advance_id, kind, doc_date, amount, bank_account, reason, posted_by, vat) VALUES ($1,$2,$3,'refund',$4,$5,$6,$7,$8,$9)`,
        [p.companyId, id, a.id, date, b.amount.toFixed(2), b.bankAccount, b.reason, p.userId, vatBack.toFixed(2)])
      // the refund's journal points at the advance, so the ledger opens the advance it came from
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: a.branchId, sourceType: 'customer_advance', sourceId: a.id,
        narration: `Refund of ${a.docNo}: ${b.reason}`,
        lines: [...takeAdvance(held, a.branchId, b.amount, 'customer', a.partyId), { account: b.bankAccount, credit: b.amount }, ...vatOnDepositBack(vatBack)] })
      await audit(tx, p, 'refund', 'customer_advance', a.id, null, { amount: b.amount.toFixed(2), reason: b.reason }, req.ip)
      return { ...(await readAdvances(tx, p.companyId, 'customer', advId))[0]!, journal: j?.docNo ?? null }
    })
  })
}
