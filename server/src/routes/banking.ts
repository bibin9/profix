import { gatePosting } from '../process/posting.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { cq, withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, badRequest, notFound, conflict, requirePerm, requireBranch, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, type Decimal } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { vatReturnData } from './reports.js'

/*
 * Post-dated cheques, VAT 201 filing and bank reconciliation (functionality list, item 2). Finance posts; anyone with
 * finance view sees them.
 *
 * Cheques received: on receipt they settle the customer's invoices (Dr Post-Dated Cheques Received, Cr Receivables);
 * deposited when their date comes (no posting); cleared by the bank (Dr Bank, Cr Cheques Received); or returned unpaid
 * (Dr Receivables, Cr Cheques Received, the invoices open again; a bank charge Dr Bank Charges, Cr Bank).
 * Cheques issued: settle the supplier's bills (Dr Payables, Cr Post-Dated Cheques Issued); presented and paid
 * (Dr Cheques Issued, Cr Bank); or stopped before presentation (Dr Cheques Issued, Cr Payables, the bills open again).
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const pastDate = dateStr.optional().transform((v, ctx) => {
  const d = v ?? today()
  if (d > today()) { ctx.addIssue({ code: 'custom', message: 'The date cannot be in the future.' }); return z.NEVER }
  return d
})
const money = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { const d = parseDec(v, field, { min: 0, dp: 2, max: '999999999999' }); if (d.isZero()) throw new Error(`Enter the ${field.toLowerCase()}.`); return d }
  catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const post = (p: Principal) => { if (!can(p, 'finance', 'post')) throw forbidden('Only finance can record cheques.') }

type PdcRow = { id: string; doc_no: string; direction: 'in' | 'out'; party_id: string; cheque_no: string; cheque_date: string; amount: string; bank_account: string; branch_id: string; status: string; name: string }
async function loadPdc(tx: Tx, companyId: string, id: string): Promise<PdcRow> {
  const r = (await tx.query<PdcRow>(
    `SELECT c.id, c.doc_no, c.direction, c.party_id, c.cheque_no, to_char(c.cheque_date,'YYYY-MM-DD') AS cheque_date, c.amount, c.bank_account, c.branch_id, c.status, p.name
       FROM pdc c JOIN party p ON p.company_id=c.company_id AND p.id=c.party_id WHERE c.company_id=$1 AND c.id=$2 FOR UPDATE OF c`, [companyId, id])).rows[0]
  if (!r) throw notFound('Cheque')
  return r
}
async function history(tx: Tx, p: Principal, id: string, date: string, status: string, note?: string) {
  const n = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM pdc_history WHERE company_id=$1 AND pdc_id=$2', [p.companyId, id])).rows[0]!.n
  await tx.query('INSERT INTO pdc_history (company_id, pdc_id, seq, on_date, status, by_user, note) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, n + 1, date, status, p.userId, note ?? null])
}
async function bankAccount(tx: Tx, companyId: string, code: string) {
  const a = (await tx.query<{ name: string; bank: boolean; active: boolean }>('SELECT name, bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
  if (!a || !a.bank || !a.active) throw badRequest('Choose the bank account.')
  return a
}

export async function bankingRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- post-dated cheques ---------------- */
  app.get('/pdcs', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const rows = (await cq(db, p.companyId,
      `SELECT c.id, c.doc_no AS "no", c.direction, c.party_id AS "partyId", c.cheque_no AS "chequeNo", c.bank_name AS "bankName",
              to_char(c.cheque_date,'YYYY-MM-DD') AS "chequeDate", to_char(c.received_on,'YYYY-MM-DD') AS "receivedOn", c.amount, c.bank_account AS "bankAccount",
              c.branch_id AS "branchId", c.status, to_char(c.deposited_on,'YYYY-MM-DD') AS "depositedOn", to_char(c.cleared_on,'YYYY-MM-DD') AS "clearedOn",
              to_char(c.bounced_on,'YYYY-MM-DD') AS "bouncedOn", to_char(c.cancelled_on,'YYYY-MM-DD') AS "cancelledOn", c.reason,
              COALESCE((SELECT json_agg(json_build_object('docId', a.doc_id, 'amount', a.amount) ORDER BY a.doc_id) FROM pdc_allocation a WHERE a.company_id=c.company_id AND a.pdc_id=c.id), '[]') AS allocations,
              COALESCE((SELECT json_agg(json_build_object('date', to_char(h.on_date,'YYYY-MM-DD'), 'status', h.status, 'by', h.by_user, 'note', h.note) ORDER BY h.seq) FROM pdc_history h WHERE h.company_id=c.company_id AND h.pdc_id=c.id), '[]') AS history
         FROM pdc c WHERE c.company_id=$1 ${p.branches === 'all' ? '' : 'AND c.branch_id = ANY($2)'} ORDER BY c.cheque_date, c.doc_no`,
      p.branches === 'all' ? [p.companyId] : [p.companyId, p.branches])).rows
    return rows
  })

  /** A customer hands over a cheque, usually dated ahead. It settles their invoices now, oldest due first. */
  app.post('/pdcs/receive', async req => {
    const p = me(req)
    post(p)
    const b = z.object({ customerId: z.string().min(1, 'Choose a customer.'), chequeNo: z.string().trim().min(1, 'Enter the cheque number.').max(30), bankName: z.string().trim().min(1, 'Enter the bank the cheque is drawn on.').max(80),
      chequeDate: dateStr, amount: money('Cheque amount'), date: pastDate, invoiceIds: z.array(z.string()).max(200).optional(), bankAccount: z.string().default('1110'), branchId: z.string().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ name: string; active: boolean }>(`SELECT name, active FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.customerId])).rows[0]
      if (!c) throw badRequest('Choose a customer.')
      await bankAccount(tx, p.companyId, b.bankAccount)
      const open = (await tx.query<{ id: string; doc_no: string; branch_id: string; open: string }>(
        `SELECT id, doc_no, branch_id, total - paid - credited AS open FROM sales_invoice WHERE company_id=$1 AND customer_id=$2 AND total - paid - credited > 0
            AND ($3::text[] IS NULL OR id = ANY($3)) AND ($4::text[] IS NULL OR $3::text[] IS NOT NULL OR branch_id = ANY($4)) ORDER BY due_date, doc_no FOR UPDATE`,
        [p.companyId, b.customerId, b.invoiceIds?.length ? b.invoiceIds : null, p.branches === 'all' ? null : p.branches])).rows
      const due = open.reduce((s, i) => s.plus(i.open), D(0))
      if (b.amount.gt(due)) throw conflict(`The cheque is more than the customer's open invoices of AED ${due.toFixed(2)}.`)
      const branchId = b.branchId ?? open[0]?.branch_id
      if (!branchId) throw badRequest('Choose the branch for this cheque.')
      requireBranch(p, branchId)
      if ((await tx.query(`SELECT 1 FROM pdc WHERE company_id=$1 AND direction='in' AND party_id=$2 AND cheque_no=$3 AND status<>'Cancelled'`, [p.companyId, b.customerId, b.chequeNo])).rowCount)
        throw conflict(`Cheque ${b.chequeNo} is already recorded for this customer. Duplicate blocked.`)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'PDC', b.date)
      await tx.query(`INSERT INTO pdc (company_id, id, doc_no, direction, party_id, cheque_no, bank_name, cheque_date, received_on, amount, bank_account, branch_id, status, posted_by)
                      VALUES ($1,$2,$3,'in',$4,$5,$6,$7,$8,$9,$10,$11,'In hand',$12)`, [p.companyId, id, docNo, b.customerId, b.chequeNo, b.bankName, b.chequeDate, b.date, b.amount.toFixed(2), b.bankAccount, branchId, p.userId])
      gatePosting(tx, p, 'pdc', id)
      let left = b.amount
      for (const i of open) {
        if (left.lte(0)) break
        const a = Decimal_min(left, D(i.open))
        requireBranch(p, i.branch_id) // every invoice it settles, not only the cheque's branch (security review B17)
        await tx.query('UPDATE sales_invoice SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, i.id, a.toFixed(2)])
        await tx.query('INSERT INTO pdc_allocation (company_id, pdc_id, doc_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, i.id, a.toFixed(2)])
        left = left.minus(a)
      }
      await history(tx, p, id, b.date, 'In hand')
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'pdc', sourceId: id, narration: `Post-dated cheque ${b.chequeNo} from ${c.name}, dated ${b.chequeDate}`,
        lines: [{ purpose: 'pdc_in', debit: b.amount }, { purpose: 'ar', credit: b.amount, partyId: b.customerId }] })
      await audit(tx, p, 'create', 'pdc', id, null, { docNo, direction: 'in', chequeNo: b.chequeNo, amount: b.amount.toFixed(2), chequeDate: b.chequeDate }, req.ip)
      return { id, docNo, journal: j?.docNo ?? null }
    })
  })

  /** We hand a supplier a cheque dated ahead. It settles their bills now, earliest due first. */
  app.post('/pdcs/issue', async req => {
    const p = me(req)
    post(p)
    const b = z.object({ supplierId: z.string().min(1, 'Choose a supplier.'), chequeNo: z.string().trim().min(1, 'Enter the cheque number.').max(30), chequeDate: dateStr, amount: money('Cheque amount'),
      date: pastDate, billIds: z.array(z.string()).max(200).optional(), bankAccount: z.string().default('1110'), branchId: z.string().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const s = (await tx.query<{ name: string }>(`SELECT name FROM party WHERE company_id=$1 AND id=$2 AND kind='supplier'`, [p.companyId, b.supplierId])).rows[0]
      if (!s) throw badRequest('Choose a supplier.')
      const bank = await bankAccount(tx, p.companyId, b.bankAccount)
      const open = (await tx.query<{ id: string; doc_no: string; branch_id: string; open: string }>(
        `SELECT id, doc_no, branch_id, total - paid AS open FROM purchase_bill WHERE company_id=$1 AND supplier_id=$2 AND total - paid > 0
            AND ($3::text[] IS NULL OR id = ANY($3)) AND ($4::text[] IS NULL OR $3::text[] IS NOT NULL OR branch_id = ANY($4)) ORDER BY due_date, doc_no FOR UPDATE`,
        [p.companyId, b.supplierId, b.billIds?.length ? b.billIds : null, p.branches === 'all' ? null : p.branches])).rows
      const due = open.reduce((t, i) => t.plus(i.open), D(0))
      if (b.amount.gt(due)) throw conflict(`The cheque is more than the open bills of AED ${due.toFixed(2)}.`)
      const branchId = b.branchId ?? open[0]?.branch_id
      if (!branchId) throw badRequest('Choose the branch for this cheque.')
      requireBranch(p, branchId)
      if ((await tx.query(`SELECT 1 FROM pdc WHERE company_id=$1 AND direction='out' AND party_id=$2 AND cheque_no=$3 AND status<>'Cancelled'`, [p.companyId, b.supplierId, b.chequeNo])).rowCount)
        throw conflict(`Cheque ${b.chequeNo} is already recorded for this supplier. Duplicate blocked.`)
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'PDC', b.date)
      await tx.query(`INSERT INTO pdc (company_id, id, doc_no, direction, party_id, cheque_no, bank_name, cheque_date, received_on, amount, bank_account, branch_id, status, posted_by)
                      VALUES ($1,$2,$3,'out',$4,$5,$6,$7,$8,$9,$10,$11,'Issued',$12)`, [p.companyId, id, docNo, b.supplierId, b.chequeNo, bank.name, b.chequeDate, b.date, b.amount.toFixed(2), b.bankAccount, branchId, p.userId])
      gatePosting(tx, p, 'pdc', id)
      let left = b.amount
      for (const i of open) {
        if (left.lte(0)) break
        const a = Decimal_min(left, D(i.open))
        requireBranch(p, i.branch_id) // every bill it pays (security review B17)
        await tx.query('UPDATE purchase_bill SET paid = paid + $3 WHERE company_id=$1 AND id=$2', [p.companyId, i.id, a.toFixed(2)])
        await tx.query('INSERT INTO pdc_allocation (company_id, pdc_id, doc_id, amount) VALUES ($1,$2,$3,$4)', [p.companyId, id, i.id, a.toFixed(2)])
        left = left.minus(a)
      }
      await history(tx, p, id, b.date, 'Issued')
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'pdc', sourceId: id, narration: `Post-dated cheque ${b.chequeNo} to ${s.name}, dated ${b.chequeDate}`,
        lines: [{ purpose: 'ap', debit: b.amount, partyId: b.supplierId }, { purpose: 'pdc_out', credit: b.amount }] })
      await audit(tx, p, 'create', 'pdc', id, null, { docNo, direction: 'out', chequeNo: b.chequeNo, amount: b.amount.toFixed(2), chequeDate: b.chequeDate }, req.ip)
      return { id, docNo, journal: j?.docNo ?? null }
    })
  })

  /** Banked when its date comes; nothing is posted until the bank clears it. */
  app.post('/pdcs/:id/deposit', async req => {
    const p = me(req)
    post(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ date: pastDate, bankAccount: z.string().optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const c = await loadPdc(tx, p.companyId, id)
      requireBranch(p, c.branch_id)
      if (c.direction !== 'in' || c.status !== 'In hand') throw conflict(`${c.doc_no} is ${c.status.toLowerCase()}; only a cheque in hand can be deposited.`)
      if (b.date < c.cheque_date) throw conflict(`Cheque ${c.cheque_no} is dated ${c.cheque_date}. The bank will not accept it before then.`)
      if (b.bankAccount) await bankAccount(tx, p.companyId, b.bankAccount)
      await tx.query(`UPDATE pdc SET status='Deposited', deposited_on=$3, bank_account=COALESCE($4, bank_account) WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date, b.bankAccount ?? null])
      await history(tx, p, id, b.date, 'Deposited')
      await audit(tx, p, 'update', 'pdc', id, { status: c.status }, { status: 'Deposited', date: b.date }, req.ip)
      return { ok: true }
    })
  })

  /** The bank clears a deposited cheque, or pays an issued one. */
  app.post('/pdcs/:id/clear', async req => {
    const p = me(req)
    post(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ date: pastDate }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const c = await loadPdc(tx, p.companyId, id)
      requireBranch(p, c.branch_id)
      if (c.direction === 'in' && c.status !== 'Deposited') throw conflict(`${c.doc_no} must be deposited before it can clear.`)
      if (c.direction === 'out' && c.status !== 'Issued') throw conflict(`${c.doc_no} is ${c.status.toLowerCase()}.`)
      if (b.date < c.cheque_date) throw conflict(`Cheque ${c.cheque_no} is dated ${c.cheque_date}; it cannot clear before then.`)
      await tx.query(`UPDATE pdc SET status='Cleared', cleared_on=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date])
      await history(tx, p, id, b.date, 'Cleared')
      const lines: PostLine[] = c.direction === 'in' ? [{ account: c.bank_account, debit: c.amount }, { purpose: 'pdc_in', credit: c.amount }] : [{ purpose: 'pdc_out', debit: c.amount }, { account: c.bank_account, credit: c.amount }]
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: c.branch_id, sourceType: 'pdc', sourceId: id,
        narration: c.direction === 'in' ? `Cheque ${c.cheque_no} cleared: ${c.name}` : `Cheque ${c.cheque_no} presented and paid: ${c.name}`, lines })
      await audit(tx, p, 'update', 'pdc', id, { status: c.status }, { status: 'Cleared', date: b.date }, req.ip)
      return { ok: true, journal: j?.docNo ?? null }
    })
  })

  /** The bank returns a received cheque unpaid: the invoices it settled are open again; the bank's charge can be booked. */
  app.post('/pdcs/:id/bounce', async req => {
    const p = me(req)
    post(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ date: pastDate, reason: z.string().trim().max(200).default(''), charge: z.union([z.string(), z.number()]).default('0') }).parse(req.body ?? {})
    if (!b.reason) throw badRequest('Say why the bank returned the cheque, for example insufficient funds.')
    let charge: Decimal
    try { charge = parseDec(b.charge, 'Bank charge', { min: 0, dp: 2, max: '100000' }) } catch { throw badRequest('Enter the bank charge as an amount, or 0.') }
    return withCompany(db, p.companyId, async tx => {
      const c = await loadPdc(tx, p.companyId, id)
      requireBranch(p, c.branch_id)
      if (c.direction !== 'in' || !['In hand', 'Deposited'].includes(c.status)) throw conflict(`${c.doc_no} is ${c.status.toLowerCase()}; it cannot be marked as returned.`)
      const allocs = (await tx.query<{ doc_id: string; amount: string }>('SELECT doc_id, amount FROM pdc_allocation WHERE company_id=$1 AND pdc_id=$2', [p.companyId, id])).rows
      for (const a of allocs) await tx.query('UPDATE sales_invoice SET paid = greatest(0, paid - $3) WHERE company_id=$1 AND id=$2', [p.companyId, a.doc_id, a.amount])
      await tx.query(`UPDATE pdc SET status='Bounced', bounced_on=$3, reason=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date, b.reason])
      await history(tx, p, id, b.date, 'Bounced', b.reason)
      const lines: PostLine[] = [{ purpose: 'ar', debit: c.amount, partyId: c.party_id }, { purpose: 'pdc_in', credit: c.amount }]
      if (charge.gt(0)) lines.push({ purpose: 'bank_charges', debit: charge }, { account: c.bank_account, credit: charge })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: c.branch_id, sourceType: 'pdc', sourceId: id,
        narration: `Cheque ${c.cheque_no} returned unpaid: ${c.name} · ${b.reason}`, lines })
      await audit(tx, p, 'update', 'pdc', id, { status: c.status }, { status: 'Bounced', date: b.date, reason: b.reason, charge: charge.toFixed(2) }, req.ip)
      return { ok: true, journal: j?.docNo ?? null }
    })
  })

  /** Stop an issued cheque before it is presented: the supplier's bills are open again. */
  app.post('/pdcs/:id/cancel', async req => {
    const p = me(req)
    post(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ date: pastDate, reason: z.string().trim().max(200).default('') }).parse(req.body ?? {})
    if (!b.reason) throw badRequest('Say why the cheque is cancelled.')
    return withCompany(db, p.companyId, async tx => {
      const c = await loadPdc(tx, p.companyId, id)
      requireBranch(p, c.branch_id)
      if (c.direction !== 'out' || c.status !== 'Issued') throw conflict(`${c.doc_no} is ${c.status.toLowerCase()}; only an issued cheque can be cancelled.`)
      const allocs = (await tx.query<{ doc_id: string; amount: string }>('SELECT doc_id, amount FROM pdc_allocation WHERE company_id=$1 AND pdc_id=$2', [p.companyId, id])).rows
      for (const a of allocs) await tx.query('UPDATE purchase_bill SET paid = greatest(0, paid - $3) WHERE company_id=$1 AND id=$2', [p.companyId, a.doc_id, a.amount])
      await tx.query(`UPDATE pdc SET status='Cancelled', cancelled_on=$3, reason=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.date, b.reason])
      await history(tx, p, id, b.date, 'Cancelled', b.reason)
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: c.branch_id, sourceType: 'pdc', sourceId: id,
        narration: `Cheque ${c.cheque_no} cancelled: ${c.name} · ${b.reason}`, lines: [{ purpose: 'pdc_out', debit: c.amount }, { purpose: 'ap', credit: c.amount, partyId: c.party_id }] })
      await audit(tx, p, 'update', 'pdc', id, { status: c.status }, { status: 'Cancelled', date: b.date, reason: b.reason }, req.ip)
      return { ok: true, journal: j?.docNo ?? null }
    })
  })

  /* ---------------- VAT 201 filing ---------------- */
  app.get('/vat-returns', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId,
      `SELECT id, doc_no AS "no", period_id AS period, label, to_char(period_from,'YYYY-MM-DD') AS "from", to_char(period_to,'YYYY-MM-DD') AS "to", to_char(filed_on,'YYYY-MM-DD') AS "filedOn",
              filed_by AS "by", out_vat AS "outVat", in_vat AS "inVat", payable, journal_id AS "journalId", to_char(paid_on,'YYYY-MM-DD') AS "paidOn", payment_journal_id AS "paymentJournalId"
         FROM vat_return WHERE company_id=$1 ORDER BY period_from`, [p.companyId])).rows
  })

  /**
   * Mark a period's return as filed with the FTA: the VAT Output and VAT Input of the period move to VAT Due to the FTA
   * (branch by branch), and the period is locked for anything with VAT. Only after the period has ended, once, and only
   * when the ledger agrees with the return.
   */
  app.post('/vat-returns', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    if (p.branches !== 'all') throw forbidden('Filing the VAT return covers every branch, so it needs access to all of them.')
    const b = z.object({ periodId: z.string().trim().min(1).max(20), label: z.string().trim().min(1).max(60), from: dateStr, to: dateStr }).parse(req.body)
    if (b.from > b.to) throw badRequest('The period starts after it ends.')
    if (b.to >= today()) throw conflict(`${b.label} has not ended yet. File it after ${b.to}.`)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`vat:${p.companyId}`])
      if ((await tx.query('SELECT 1 FROM vat_return WHERE company_id=$1 AND (period_id=$2 OR (period_from <= $4 AND period_to >= $3))', [p.companyId, b.periodId, b.from, b.to])).rowCount)
        throw conflict(`A return covering ${b.label} is already filed.`)
      const r = await vatReturnData(tx, p.companyId, b.from, b.to)
      if (!r.ledger.agrees) throw conflict(`The ledger does not agree with the return yet. ${r.warnings.join(' ')}`)
      // the period's movement on the VAT accounts, by branch, cleared into VAT Due to the FTA
      const mv = (await tx.query<{ branch_id: string; purpose: string; net: string }>(
        `SELECT l.branch_id, a.purpose, sum(l.credit - l.debit) AS net FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
           JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND j.journal_date BETWEEN $2 AND $3 AND a.purpose IN ('vat_out','vat_in') GROUP BY l.branch_id, a.purpose`, [p.companyId, b.from, b.to])).rows
      const id = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'VAT', b.to)
      const lines: PostLine[] = []
      for (const m of mv) {
        const net = D(m.net), branchId = m.branch_id
        if (net.isZero()) continue
        // VAT Output has a credit balance (net > 0): debit it away; VAT Input a debit balance (net < 0): credit it away
        lines.push(net.gt(0) ? { purpose: m.purpose, debit: net, branchId } : { purpose: m.purpose, credit: net.neg(), branchId })
        lines.push(net.gt(0) ? { purpose: 'vat_due', credit: net, branchId } : { purpose: 'vat_due', debit: net.neg(), branchId })
      }
      const firstBranch = mv[0]?.branch_id ?? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY code LIMIT 1', [p.companyId])).rows[0]!.id
      // the return itself is written first, so the journal (dated on the last day of the period) is let through as the filing
      await tx.query(`INSERT INTO vat_return (company_id, id, doc_no, period_id, label, period_from, period_to, filed_on, filed_by, out_vat, in_vat, payable)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [p.companyId, id, docNo, b.periodId, b.label, b.from, b.to, today(), p.userId, r.box12, r.box13, r.box14])
      const j = lines.length ? await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.to, branchId: firstBranch, sourceType: 'vat_return', sourceId: id, narration: `VAT return ${b.label} filed with the FTA`, lines }) : null
      if (j) await tx.query('UPDATE vat_return SET journal_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, j.id])
      await audit(tx, p, 'create', 'vat_return', id, null, { docNo, period: b.label, outVat: r.box12, inVat: r.box13, payable: r.box14 }, req.ip)
      return { id, docNo, payable: r.box14, journal: j?.docNo ?? null }
    })
  })

  /** Pay a filed return's VAT to the FTA from a bank account: Dr VAT Due to the FTA, Cr Bank (each branch's share through inter-branch clearing). */
  app.post('/vat-returns/:id/pay', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    if (p.branches !== 'all') throw forbidden('Paying the VAT return covers every branch, so it needs access to all of them.')
    const id = (req.params as { id: string }).id
    const b = z.object({ bankAccount: z.string().min(1), date: pastDate, branchId: z.string().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const v = (await tx.query<{ doc_no: string; label: string; payable: string; paid_on: string | null; journal_id: string | null; filed_on: string }>(
        `SELECT doc_no, label, payable, paid_on, journal_id, to_char(filed_on,'YYYY-MM-DD') AS filed_on FROM vat_return WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!v) throw notFound('VAT return')
      if (v.paid_on) throw conflict(`${v.label} is already paid.`)
      if (!D(v.payable).gt(0)) throw conflict(`${v.label} has nothing to pay: it is a refund or nil return.`)
      if (b.date < v.filed_on) throw badRequest('The payment cannot be dated before the return was filed.')
      await bankAccount(tx, p.companyId, b.bankAccount)
      const shares = v.journal_id ? (await tx.query<{ branch_id: string; due: string }>(
        `SELECT l.branch_id, sum(l.credit - l.debit) AS due FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account AND a.purpose='vat_due'
          WHERE l.company_id=$1 AND l.journal_id=$2 GROUP BY l.branch_id HAVING sum(l.credit - l.debit) <> 0`, [p.companyId, v.journal_id])).rows : []
      const payer = b.branchId ?? (await tx.query<{ branch_id: string | null }>('SELECT branch_id FROM bank_account WHERE company_id=$1 AND account=$2', [p.companyId, b.bankAccount])).rows[0]?.branch_id ?? shares[0]?.branch_id
      if (!payer) throw badRequest('Choose the branch paying the VAT.')
      const lines: PostLine[] = [{ account: b.bankAccount, credit: D(v.payable), branchId: payer }]
      for (const s of shares) {
        const due = D(s.due)
        lines.push(due.gt(0) ? { purpose: 'vat_due', debit: due, branchId: s.branch_id } : { purpose: 'vat_due', credit: due.neg(), branchId: s.branch_id })
        if (s.branch_id !== payer) {
          lines.push(due.gt(0) ? { purpose: 'inter_branch', credit: due, branchId: s.branch_id } : { purpose: 'inter_branch', debit: due.neg(), branchId: s.branch_id })
          lines.push(due.gt(0) ? { purpose: 'inter_branch', debit: due, branchId: payer } : { purpose: 'inter_branch', credit: due.neg(), branchId: payer })
        }
      }
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: payer, sourceType: 'vat_payment', sourceId: id, narration: `VAT for ${v.label} paid to the FTA`, lines })
      await tx.query('UPDATE vat_return SET paid_on=$3, paid_from=$4, payment_journal_id=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.date, b.bankAccount, j?.id ?? null])
      await audit(tx, p, 'update', 'vat_return', id, { paidOn: null }, { paidOn: b.date, bankAccount: b.bankAccount }, req.ip)
      return { ok: true, journal: j?.docNo ?? null }
    })
  })

  /* ---------------- bank reconciliation ---------------- */
  app.get('/bank-recs', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const recs = (await cq(db, p.companyId, `SELECT account, to_char(statement_date,'YYYY-MM-DD') AS "statementDate", statement_balance AS "statementBalance", version FROM bank_rec WHERE company_id=$1`, [p.companyId])).rows
    const cl = (await cq<{ account: string; entry_key: string }>(db, p.companyId, 'SELECT account, entry_key FROM bank_rec_cleared WHERE company_id=$1 ORDER BY cleared_at', [p.companyId])).rows
    const accounts = new Set([...recs.map(r => r.account as string), ...cl.map(c => c.account)])
    return [...accounts].map(a => {
      const r = recs.find(x => x.account === a)
      return { account: a, statementDate: r?.statementDate ?? today(), statementBalance: r?.statementBalance ?? '0.00', version: r?.version ?? 0, cleared: cl.filter(c => c.account === a).map(c => c.entry_key) }
    })
  })

  const bankAcc = async (tx: Tx, companyId: string, account: string) => {
    const a = (await tx.query<{ bank: boolean }>('SELECT bank FROM account WHERE company_id=$1 AND code=$2', [companyId, account])).rows[0]
    if (!a?.bank) throw notFound('Bank account')
  }

  /** The bank statement's date and closing balance for an account. */
  app.put('/bank-recs/:account', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const account = (req.params as { account: string }).account
    const b = z.object({ statementDate: dateStr, statementBalance: z.union([z.string(), z.number()]) }).parse(req.body)
    let bal: Decimal
    try { bal = parseDec(b.statementBalance, 'Statement balance', { dp: 2, min: '-999999999999', max: '999999999999' }) } catch { throw badRequest('Enter the statement balance as an amount.') }
    return withCompany(db, p.companyId, async tx => {
      await bankAcc(tx, p.companyId, account)
      const before = (await tx.query('SELECT statement_date, statement_balance FROM bank_rec WHERE company_id=$1 AND account=$2', [p.companyId, account])).rows[0] ?? null
      await tx.query(`INSERT INTO bank_rec (company_id, account, statement_date, statement_balance, updated_by) VALUES ($1,$2,$3,$4,$5)
                      ON CONFLICT (company_id, account) DO UPDATE SET statement_date=$3, statement_balance=$4, updated_by=$5, updated_at=now(), version=bank_rec.version+1`,
        [p.companyId, account, b.statementDate, bal.toFixed(2), p.userId])
      await audit(tx, p, before ? 'update' : 'create', 'bank_rec', account, before, { statementDate: b.statementDate, statementBalance: bal.toFixed(2) }, req.ip)
      return { ok: true }
    })
  })

  /** Tick a book entry as on the statement, or untick it. The entry is a journal posted to this bank account. */
  app.post('/bank-recs/:account/toggle', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const account = (req.params as { account: string }).account
    const b = z.object({ key: z.string().min(1).max(80) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await bankAcc(tx, p.companyId, account)
      if (!(await tx.query('SELECT 1 FROM journal_line WHERE company_id=$1 AND journal_id=$2 AND account=$3', [p.companyId, b.key, account])).rowCount) throw badRequest('That entry is not on this bank account.')
      const had = (await tx.query('DELETE FROM bank_rec_cleared WHERE company_id=$1 AND account=$2 AND entry_key=$3', [p.companyId, account, b.key])).rowCount
      if (!had) await tx.query('INSERT INTO bank_rec_cleared (company_id, account, entry_key, cleared_by) VALUES ($1,$2,$3,$4)', [p.companyId, account, b.key, p.userId])
      await audit(tx, p, 'update', 'bank_rec_cleared', `${account}:${b.key}`, { cleared: !!had }, { cleared: !had }, req.ip)
      return { cleared: !had }
    })
  })
}

const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b)
