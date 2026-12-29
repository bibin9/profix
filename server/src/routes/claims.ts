import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec, Decimal } from '../money.js'
import { employeeCostCentres, postJournal, type PostLine } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { gatePosting } from '../process/posting.js'
import { bankAcc, payLines } from './hr.js'

/* Expense claims (HR > Expense Claims). HR submits a claim for an employee, one line per receipt; Finance approves it
   (Dr each expense in the employee's branch, Dr VAT recoverable on tax invoices, Cr 2310 owed to the employee) or
   rejects it with a reason, then reimburses it (Dr 2310, Cr bank). Each step is taken once: the status moves on in
   the same statement that checks it, so a double click or two people cannot approve or pay a claim twice. */
const VAT = D('0.05')
const r2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)

interface ClaimRow { id: string; no: string; empId: string; empName: string; branchId: string; date: string; status: 'Submitted' | 'Approved' | 'Rejected' | 'Paid'; subtotal: string; vat: string; total: string
  createdBy: string | null; decidedBy: string | null; decidedOn: string | null; note: string; journalNo: string | null; paidOn: string | null; bankAccount: string | null; payJournalNo: string | null }

async function read(tx: Tx, companyId: string, id?: string) {
  const c = (await tx.query<ClaimRow>(
    `SELECT c.id, c.doc_no AS no, c.emp_id AS "empId", e.name AS "empName", c.branch_id AS "branchId", to_char(c.claim_date,'YYYY-MM-DD') AS date, c.status, c.subtotal, c.vat, c.total,
            c.created_by AS "createdBy", c.decided_by AS "decidedBy", to_char(c.decided_on,'YYYY-MM-DD') AS "decidedOn", c.note, c.journal_no AS "journalNo",
            to_char(c.paid_on,'YYYY-MM-DD') AS "paidOn", c.bank_account AS "bankAccount", c.pay_journal_no AS "payJournalNo"
       FROM expense_claim c JOIN employee e ON e.company_id=c.company_id AND e.id=c.emp_id
      WHERE c.company_id=$1 AND ($2::text IS NULL OR c.id=$2) ORDER BY c.claim_date, c.doc_no`, [companyId, id ?? null])).rows
  if (!c.length) return []
  const l = (await tx.query<{ claimId: string; account: string; description: string; amount: string; vat: string }>(
    `SELECT claim_id AS "claimId", account, description, amount, vat FROM expense_claim_line WHERE company_id=$1 AND claim_id = ANY($2) ORDER BY claim_id, line_no`, [companyId, c.map(x => x.id)])).rows
  return c.map(x => ({ ...x, lines: l.filter(y => y.claimId === x.id).map(y => ({ account: y.account, description: y.description, amount: y.amount, vat: y.vat })) }))
}

/** What this user may decide on a claim now, as the approve and reject steps below check it (My Tasks). */
export const claimActions = (p: Principal, c: { status: string; branchId: string }) => c.status === 'Submitted' && can(p, 'finance', 'post') && canBranch(p, c.branchId) ? ['approve', 'reject'] : []

/** HR sees the claims it raises, Finance the claims it decides and pays; each only for its own branches. */
function mayView(p: Principal) {
  if (!can(p, 'hr', 'view') && !can(p, 'finance', 'view')) throw forbidden()
}

/** Raise a claim for an employee. Called by the screen, and by an approved draft that goes on by itself (process/follow.ts). */
export async function createClaim(tx: Tx, p: Principal, body: unknown, ip?: string) {
  if (!can(p, 'hr', 'create')) throw forbidden()
  const b = z.object({
    empId: z.string().min(1, 'Choose the employee.'),
    lines: z.array(z.object({ account: z.string().min(1, 'Choose an expense account.'), description: z.string().trim().max(200), amount: z.union([z.string(), z.number()]), withVat: z.boolean().default(false) })).max(50),
  }).parse(body)
  const lines = b.lines.filter(l => l.description || Number(l.amount))
  if (!lines.length) throw badRequest('Add at least one expense.')
  const parsed = lines.map(l => {
    if (!l.description) throw badRequest('Describe each expense.')
    const amount = parseDec(l.amount, `Amount for "${l.description}"`, { min: 0, dp: 2, max: '9999999' })
    if (!amount.gt(0)) throw badRequest(`Enter the amount for "${l.description}".`)
    return { account: l.account, description: l.description, amount, vat: l.withVat ? r2(amount.times(VAT)) : D(0) }
  })
  const e = (await tx.query<{ name: string; branch_id: string; status: string }>('SELECT name, branch_id, status FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, b.empId])).rows[0]
  if (!e) throw notFound('Employee')
  requireBranch(p, e.branch_id)
  if (e.status !== 'Active') throw badRequest(`${e.name} has left: a claim can only be made for a current employee.`)
  for (const l of parsed) {
    const a = (await tx.query<{ type: string; active: boolean; system: boolean; purpose: string | null }>('SELECT type, active, system, purpose FROM account WHERE company_id=$1 AND code=$2', [p.companyId, l.account])).rows[0]
    if (!a || a.type !== 'Expense' || !a.active || a.system || a.purpose) throw badRequest(`Choose an expense account for "${l.description}".`)
  }
  const subtotal = parsed.reduce((s, l) => s.plus(l.amount), D(0)), vat = parsed.reduce((s, l) => s.plus(l.vat), D(0))
  const id = randomUUID(), date = today()
  const no = await nextDocNo(tx, p.companyId, 'EXC', date)
  await tx.query(`INSERT INTO expense_claim (company_id, id, doc_no, emp_id, branch_id, claim_date, subtotal, vat, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [p.companyId, id, no, b.empId, e.branch_id, date, subtotal.toFixed(2), vat.toFixed(2), subtotal.plus(vat).toFixed(2), p.userId])
  let n = 0
  for (const l of parsed) await tx.query('INSERT INTO expense_claim_line (company_id, claim_id, line_no, account, description, amount, vat) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [p.companyId, id, ++n, l.account, l.description, l.amount.toFixed(2), l.vat.toFixed(2)])
  gatePosting(tx, p, 'expense_claim', id)
  await audit(tx, p, 'submit', 'expense_claim', id, null, { docNo: no, empId: b.empId, total: subtotal.plus(vat).toFixed(2) }, ip)
  return (await read(tx, p.companyId, id))[0]!
}

/** Finance's decision on a claim. */
export async function decideClaim(tx: Tx, p: Principal, id: string, approve: boolean, note: string, ip?: string) {
  const c = (await read(tx, p.companyId, id))[0]
  if (!c) throw notFound('Claim')
  requireBranch(p, c.branchId)
  const date = today()
  const moved = await tx.query(`UPDATE expense_claim SET status=$3, decided_by=$4, decided_on=$5, note=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND status='Submitted'`,
    [p.companyId, id, approve ? 'Approved' : 'Rejected', p.userId, date, note])
  if (!moved.rowCount) throw conflict(`${c.no} is already ${c.status.toLowerCase()}.`)
  if (approve) {
    const lines: PostLine[] = c.lines.map(l => ({ account: l.account, debit: l.amount, branchId: c.branchId, narration: l.description }))
    if (D(c.vat).gt(0)) lines.push({ purpose: 'vat_in', debit: c.vat, branchId: c.branchId })
    lines.push({ purpose: 'claims_payable', credit: c.total, branchId: c.branchId })
    const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: c.branchId, sourceType: 'expense_claim', sourceId: id, narration: `Expense claim ${c.no} · ${c.empName}`, costCentre: (await employeeCostCentres(tx, p.companyId, [c.empId])).get(c.empId) ?? null, lines })
    await tx.query('UPDATE expense_claim SET journal_no=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, j?.docNo ?? null])
  }
  await audit(tx, p, approve ? 'approve' : 'reject', 'expense_claim', id, { status: 'Submitted' }, { status: approve ? 'Approved' : 'Rejected', note }, ip)
  return (await read(tx, p.companyId, id))[0]!
}

export async function claimRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/expense-claims', async req => {
    const p = me(req)
    mayView(p)
    return withCompany(db, p.companyId, async tx => (await read(tx, p.companyId)).filter(c => canBranch(p, c.branchId)))
  })

  /** The employees a claim can be made for: active, in the user's branches. */
  app.get('/expense-claims/employees', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    return withCompany(db, p.companyId, async tx => (await tx.query<{ id: string; name: string; branchId: string }>(
      `SELECT id, name, branch_id AS "branchId" FROM employee WHERE company_id=$1 AND status='Active' ORDER BY name`, [p.companyId])).rows.filter(e => canBranch(p, e.branchId)))
  })

  app.post('/expense-claims', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    return withCompany(db, p.companyId, tx => createClaim(tx, p, req.body, req.ip))
  })

  const decide = (approve: boolean) => async (req: import('fastify').FastifyRequest) => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ note: z.string().trim().max(300).default('') }).parse(req.body ?? {})
    if (!approve && !b.note) throw badRequest('Say why the claim is rejected.')
    return withCompany(db, p.companyId, tx => decideClaim(tx, p, id, approve, b.note, req.ip))
  }
  app.post('/expense-claims/:id/approve', decide(true))
  app.post('/expense-claims/:id/reject', decide(false))

  app.post('/expense-claims/:id/pay', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ bankAccount: z.string().min(1, 'Choose the bank or cash account to pay from.') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = (await read(tx, p.companyId, id))[0]
      if (!c) throw notFound('Claim')
      requireBranch(p, c.branchId)
      if (c.status !== 'Approved') throw conflict(c.status === 'Paid' ? `${c.no} is already reimbursed.` : `${c.no} must be approved before it is paid.`)
      await bankAcc(tx, p.companyId, b.bankAccount)
      const date = today()
      const moved = await tx.query(`UPDATE expense_claim SET status='Paid', paid_on=$3, bank_account=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND status='Approved'`, [p.companyId, id, date, b.bankAccount])
      if (!moved.rowCount) throw conflict(`${c.no} is already reimbursed.`)
      const { lines } = await payLines(tx, p.companyId, b.bankAccount, new Map([[c.branchId, D(c.total)]]), 'claims_payable')
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: c.branchId, sourceType: 'expense_claim', sourceId: id, narration: `Expense claim ${c.no} reimbursed · ${c.empName}`, lines })
      await tx.query('UPDATE expense_claim SET pay_journal_no=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, j?.docNo ?? null])
      await audit(tx, p, 'pay', 'expense_claim', id, { status: 'Approved' }, { status: 'Paid', bankAccount: b.bankAccount, total: c.total }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })
}
