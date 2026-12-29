import type { FastifyInstance } from 'fastify'
import { checkListValue } from '../lists.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, changedSince, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDec, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Amortization (Finance > Amortization): a cost paid in advance sits in Prepaid Expenses and is charged to the P&L in
   equal monthly parts (the last month takes the rounding), each dated the last day of its month and posted once. */
const PREPAID = '1450'
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/
const addMonths = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }

interface Row { id: string; no: string; name: string; expenseAccount: string; prepaidAccount: string; amount: string; start: string; months: number; branchId: string; costCentre: string | null; paidFrom: string | null; openJournalNo: string | null; createdOn: string; createdBy: string | null; rev: string
  posted: { month: string; amount: string; journalNo: string | null }[] }

async function read(tx: Tx, companyId: string, id?: string): Promise<Row[]> {
  const a = (await tx.query<Omit<Row, 'posted'>>(
    `SELECT id, doc_no AS no, name, expense_account AS "expenseAccount", prepaid_account AS "prepaidAccount", amount, start_month AS start, months, branch_id AS "branchId", cost_centre AS "costCentre",
            paid_from AS "paidFrom", open_journal_no AS "openJournalNo", to_char(created_on,'YYYY-MM-DD') AS "createdOn", created_by AS "createdBy", xmin::text AS rev
       FROM amortization WHERE company_id=$1 AND ($2::text IS NULL OR id=$2) ORDER BY doc_no`, [companyId, id ?? null])).rows
  if (!a.length) return []
  const p = (await tx.query<{ id: string; month: string; amount: string; journalNo: string | null }>(
    `SELECT amortization_id AS id, month, amount, journal_no AS "journalNo" FROM amortization_post WHERE company_id=$1 AND amortization_id = ANY($2) ORDER BY month`, [companyId, a.map(x => x.id)])).rows
  return a.map(x => ({ ...x, posted: p.filter(y => y.id === x.id).map(y => ({ month: y.month, amount: y.amount, journalNo: y.journalNo })) }))
}
const left = (a: Row) => D(a.amount).minus(a.posted.reduce((s, p) => s.plus(p.amount), D(0)))
/** The charge for one month: equal parts, the last month takes what is left. */
const chargeFor = (a: Row, month: string): Decimal => {
  const end = addMonths(a.start, a.months - 1)
  if (month < a.start || month > end || a.posted.some(p => p.month === month)) return D(0)
  const base = r2(D(a.amount).div(a.months))
  return month === end ? left(a) : Decimal.min(base, left(a))
}

/** The months with a prepaid cost's charge not yet posted, and for how many schedules (the Period Close checklist). */
export async function amortizationDue(tx: Tx, companyId: string, months: string[]) {
  const rows = await read(tx, companyId)
  return months.map(m => ({ month: m, n: rows.filter(a => chargeFor(a, m).gt(0)).length })).filter(x => x.n)
}

async function account(tx: Tx, companyId: string, code: string) {
  return (await tx.query<{ type: string; active: boolean; bank: boolean; system: boolean }>('SELECT type, active, bank, system FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
}
/** The branch it is booked in, and the cost centre if one is given. Until 29 Dec the branch was sent as the cost centre; that still works. */
async function placeOf(tx: Tx, companyId: string, b: { costCentre?: string | null; branchId?: string }, now?: Row) {
  if (b.costCentre && (await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [companyId, b.costCentre])).rowCount) return { branchId: b.costCentre, costCentre: null }
  return { branchId: b.branchId || now?.branchId, costCentre: b.costCentre ? (await checkListValue(tx, companyId, 'cost_centre', b.costCentre, now?.costCentre)).code : null }
}

export async function amortizationRoutes(app: FastifyInstance) {
  const db = app.db
  const visible = (p: Principal, a: Row) => canBranch(p, a.branchId)
  /** Edit until all of it is charged. Once the payment or a month is posted, the amount and where it is booked stay; once a month is posted, so do its months. */
  const locksOf = (a: Row) => [...(a.openJournalNo || a.posted.length ? ['booked'] : []), ...(a.posted.length ? ['months'] : [])]
  const shape = (p: Principal, a: Row) => ({ ...a, canEdit: left(a).gt(0) && can(p, 'finance', 'post') && canBranch(p, a.branchId), locks: locksOf(a) })
  const AmortIn = z.object({
    name: z.string().trim().min(1, 'Describe what was paid in advance, for example "Warehouse rent 2026".').max(120), expenseAccount: z.string().min(1, 'Choose the expense account the monthly charge goes to.'),
    amount: z.union([z.string(), z.number()]), start: z.string().regex(monthRe, 'Choose the first month.'), months: z.number().int('Spread it over 2 to 120 whole months.').min(2, 'Spread it over 2 to 120 whole months.').max(120, 'Spread it over 2 to 120 whole months.'),
    costCentre: z.string().nullish(), branchId: z.string().optional(),
  })
  const amountOf = (v: string | number) => {
    const amount = parseDec(v, 'Amount', { min: 0, dp: 2, max: '999999999999' })
    if (!amount.gt(0)) throw badRequest('Enter the amount paid in advance.')
    return amount
  }
  const checkExpense = async (tx: Tx, p: Principal, code: string) => {
    const exp = await account(tx, p.companyId, code)
    if (!exp || !exp.active || exp.type !== 'Expense' || exp.system) throw badRequest('Choose the expense account the monthly charge goes to.')
  }

  app.get('/amortizations', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => (await read(tx, p.companyId)).filter(a => visible(p, a)).map(a => shape(p, a)))
  })

  /** A new schedule. Paid from a bank: Dr Prepaid Expenses, Cr bank now; blank: a bill already put it in Prepaid Expenses. */
  app.post('/amortizations', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = AmortIn.extend({ paidFrom: z.string().nullish() }).parse(req.body)
    const amount = amountOf(b.amount)
    return withCompany(db, p.companyId, async tx => {
      await checkExpense(tx, p, b.expenseAccount)
      if (!(await account(tx, p.companyId, PREPAID))) throw badRequest('The prepaid expenses account (1450) is missing from the chart of accounts.')
      const { branchId, costCentre } = await placeOf(tx, p.companyId, b)
      if (!branchId) throw badRequest('Choose the branch.')
      requireBranch(p, branchId)
      if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, branchId])).rowCount) throw notFound('Branch')
      const date = today()
      const id = randomUUID()
      const no = await nextDocNo(tx, p.companyId, 'AMZ', date)
      let openNo: string | null = null
      if (b.paidFrom) {
        const bank = await account(tx, p.companyId, b.paidFrom)
        if (!bank || !bank.active || !bank.bank) throw badRequest('Choose the bank or cash account it was paid from.')
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId, sourceType: 'amortization', sourceId: id, narration: `${no} paid in advance: ${b.name}`,
          lines: [{ account: PREPAID, debit: amount }, { account: b.paidFrom, credit: amount }] })
        openNo = j?.docNo ?? null
      }
      await tx.query(`INSERT INTO amortization (company_id, id, doc_no, name, expense_account, prepaid_account, amount, start_month, months, branch_id, cost_centre, paid_from, open_journal_no, created_on, created_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [p.companyId, id, no, b.name, b.expenseAccount, PREPAID, amount.toFixed(2), b.start, b.months, branchId, costCentre, b.paidFrom || null, openNo, date, p.userId])
      await audit(tx, p, 'create', 'amortization', id, null, { no, name: b.name, amount: amount.toFixed(2), start: b.start, months: b.months, paidFrom: b.paidFrom || null }, req.ip)
      return shape(p, (await read(tx, p.companyId, id))[0]!)
    })
  })

  /** Correct a schedule: its description and the account of the months still to come, and the rest for as long as nothing was posted from it. */
  app.put('/amortizations/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = req.params as { id: string }
    const b = AmortIn.extend({ rev: z.string().max(40) }).parse(req.body)
    const amount = amountOf(b.amount)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`amz:${p.companyId}`])
      const a = (await read(tx, p.companyId, id))[0]
      if (!a || !visible(p, a)) throw notFound('Schedule')
      requireBranch(p, a.branchId)
      if (!left(a).gt(0)) throw conflict(`${a.no} is completed: every month is already charged.`)
      if (a.rev !== b.rev) throw changedSince(a.no)
      const at = await placeOf(tx, p.companyId, b, a), costCentre = at.costCentre
      const next = { name: b.name, expenseAccount: b.expenseAccount, amount: amount.toFixed(2), start: b.start, months: b.months, branchId: at.branchId!, costCentre }
      const was = { name: a.name, expenseAccount: a.expenseAccount, amount: D(a.amount).toFixed(2), start: a.start, months: a.months, branchId: a.branchId, costCentre: a.costCentre }
      const locks = locksOf(a)
      if (locks.includes('booked') && (['amount', 'branchId', 'costCentre'] as const).some(k => next[k] !== was[k])) throw conflict(`The amount, branch and cost centre of ${a.no} can no longer change: they are already posted to the books.`)
      if (locks.includes('months') && (next.start !== was.start || next.months !== was.months)) throw conflict(`The months of ${a.no} can no longer change: ${a.posted.length} already posted.`)
      if (next.expenseAccount !== was.expenseAccount) await checkExpense(tx, p, next.expenseAccount)
      if (next.branchId !== was.branchId) {
        requireBranch(p, next.branchId)
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, next.branchId])).rowCount) throw notFound('Branch')
      }
      await tx.query('UPDATE amortization SET name=$3, expense_account=$4, amount=$5, start_month=$6, months=$7, branch_id=$8, cost_centre=$9 WHERE company_id=$1 AND id=$2',
        [p.companyId, id, next.name, next.expenseAccount, next.amount, next.start, next.months, next.branchId, next.costCentre])
      await audit(tx, p, 'update', 'amortization', id, was, next, req.ip)
      return shape(p, (await read(tx, p.companyId, id))[0]!)
    })
  })

  /** Post one month's charge for every schedule due in it: Dr expense (its cost centre), Cr Prepaid Expenses, on the month's last day. */
  app.post('/amortizations/post', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ month: z.string().regex(monthRe, 'Choose the month.') }).parse(req.body)
    const date = monthEnd(b.month)
    if (date > today()) throw badRequest(`${b.month} has not ended yet. Post it from ${date}.`)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`amz:${p.companyId}`])
      const due = (await read(tx, p.companyId)).filter(a => visible(p, a) && chargeFor(a, b.month).gt(0))
      if (!due.length) throw conflict(`Nothing to amortize for ${b.month}.`)
      const done = []
      for (const a of due) {
        const amt = chargeFor(a, b.month)
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: a.branchId, sourceType: 'amortization', sourceId: a.id, narration: `${a.no} amortization ${b.month}: ${a.name}`,
          costCentre: a.costCentre ?? undefined, lines: [{ account: a.expenseAccount, debit: amt }, { account: a.prepaidAccount, credit: amt }] })
        await tx.query('INSERT INTO amortization_post (company_id, amortization_id, month, amount, journal_no, posted_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, a.id, b.month, amt.toFixed(2), j?.docNo ?? null, p.userId])
        await audit(tx, p, 'post', 'amortization', a.id, null, { month: b.month, amount: amt.toFixed(2), journal: j?.docNo ?? null }, req.ip)
        done.push({ id: a.id, no: a.no, amount: amt.toFixed(2), journal: j?.docNo ?? null })
      }
      return { month: b.month, date, posted: done }
    })
  })
}
