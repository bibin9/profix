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
import { postJournal } from '../ledger.js'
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
interface UseRow { vat: string; id: string; advanceId: string; kind: 'apply' | 'refund'; docId: string | null; docNo: string | null; applicationNo: string | null; date: string; amount: string; bankAccount: string | null; reason: string }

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
    `SELECT u.vat, u.id, u.advance_id AS "advanceId", u.kind, u.doc_id AS "docId", COALESCE(b.doc_no, i.doc_no) AS "docNo", x.doc_no AS "applicationNo", to_char(u.doc_date,'YYYY-MM-DD') AS date, u.amount, u.bank_account AS "bankAccount", u.reason
       FROM party_advance_use u
       LEFT JOIN purchase_bill b ON b.company_id=u.company_id AND b.id=u.doc_id
       LEFT JOIN sales_invoice i ON i.company_id=u.company_id AND i.id=u.doc_id
       LEFT JOIN advance_application x ON x.company_id=u.company_id AND x.id=u.application_id
      WHERE u.company_id=$1 AND u.advance_id = ANY($2) ORDER BY u.doc_date, u.posted_at`, [companyId, a.map(x => x.id)])).rows
  return a.map(x => {
    const uses = u.filter(y => y.advanceId === x.id).map(y => ({ id: y.id, kind: y.kind, docId: y.docId, docNo: y.docNo, applicationNo: y.applicationNo, date: y.date, amount: y.amount, bankAccount: y.bankAccount, reason: y.reason, vat: y.vat }))
    const used = uses.reduce((s, y) => s.plus(y.amount), D(0))
    const vatUsed = uses.reduce((s, y) => s.plus(y.vat), D(0))
    // vatLeft: VAT inside the deposit not yet taken back (client feedback 16 Dec)
    return { ...x, uses, used: used.toFixed(2), left: D(x.amount).minus(used).toFixed(2), vatLeft: D(x.vat).minus(vatUsed).toFixed(2) }
  })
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
        const table = kind === 'supplier' ? 'purchase_bill' : 'sales_invoice'
        const partyCol = kind === 'supplier' ? 'supplier_id' : 'customer_id'
        const doc = (await tx.query<{ doc_no: string; party: string; total: string; paid: string; credited: string; branch_id: string; doc_date: string; po_id: string | null }>(
          `SELECT doc_no, ${partyCol} AS party, total, paid, ${kind === 'customer' ? 'credited' : '0'} AS credited, branch_id, doc_date::text, ${kind === 'supplier' ? 'po_id' : 'NULL'} AS po_id
             FROM ${table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, b.docId])).rows[0]
        if (!doc) throw notFound(kind === 'supplier' ? 'Bill' : 'Invoice')
        requireBranch(p, doc.branch_id)
        if (doc.party !== a.partyId) throw badRequest(`${doc.doc_no} is not for this ${kind}.`)
        if (kind === 'supplier' && a.orderId && doc.po_id && doc.po_id !== a.orderId) throw badRequest(`This advance is for ${a.orderNo}; ${doc.doc_no} is for another order.`)
        if (a.uses.some(u => u.kind === 'apply' && u.docId === b.docId)) throw conflict(`${a.docNo} was already set against ${doc.doc_no}.`)
        const open = D(doc.total).minus(doc.paid).minus(doc.credited)
        if (!open.gt(0)) throw conflict(`${doc.doc_no} has nothing left to pay.`)
        if (b.amount.gt(a.left)) throw conflict(`Only AED ${D(a.left).toFixed(2)} of ${a.docNo} is left.`)
        if (b.amount.gt(open)) throw conflict(`${doc.doc_no} has only AED ${open.toFixed(2)} left to pay.`)
        // and one use of the party's advance account at a time, whichever screen it is used from (financial review 9 Dec)
        await lockAdvance(tx, p.companyId, a.partyId, kind)
        const held = await advanceByBranch(tx, p.companyId, a.partyId, kind)
        const avail = held.reduce((s, h) => s.plus(h.amount), D(0))
        if (b.amount.gt(avail)) throw conflict(`The ${kind}'s advance account holds only AED ${avail.toFixed(2)}.`)
        const date = [b.date, doc.doc_date, a.date].sort().at(-1)!
        const aid = randomUUID()
        const docNo = await nextDocNo(tx, p.companyId, 'ADV', date)
        await tx.query(`INSERT INTO advance_application (company_id, id, doc_no, kind, party_id, doc_id, doc_date, branch_id, amount, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [p.companyId, aid, docNo, kind, a.partyId, b.docId, date, doc.branch_id, b.amount.toFixed(2), p.userId])
        const vatBack = kind === 'customer' ? depositVatShare(a, b.amount) : D(0)
        await tx.query(`INSERT INTO party_advance_use (company_id, id, advance_id, kind, doc_id, application_id, doc_date, amount, posted_by, vat) VALUES ($1,$2,$3,'apply',$4,$5,$6,$7,$8,$9)`,
          [p.companyId, randomUUID(), a.id, b.docId, aid, date, b.amount.toFixed(2), p.userId, vatBack.toFixed(2)])
        await tx.query(`UPDATE ${table} SET paid = paid + $3 WHERE company_id=$1 AND id=$2`, [p.companyId, b.docId, b.amount.toFixed(2)])
        const lines = kind === 'supplier'
          ? [{ purpose: 'ap', debit: b.amount, partyId: a.partyId }, ...takeAdvance(held, doc.branch_id, b.amount, 'supplier', a.partyId)]
          : [...takeAdvance(held, doc.branch_id, b.amount, 'customer', a.partyId), { purpose: 'ar', credit: b.amount, partyId: a.partyId }, ...vatOnDepositBack(vatBack)]
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: doc.branch_id, sourceType: 'advance_application', sourceId: aid,
          narration: `${a.docNo} set against ${kind === 'supplier' ? 'bill' : 'invoice'} ${doc.doc_no} (${docNo})`, lines })
        await audit(tx, p, 'apply_advance', table, b.docId, null, { docNo, advance: a.docNo, amount: b.amount.toFixed(2) }, req.ip)
        return { ...(await readAdvances(tx, p.companyId, kind, advId))[0]!, journal: j?.docNo ?? null, applicationNo: docNo }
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
