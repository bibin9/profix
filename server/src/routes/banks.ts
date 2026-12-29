import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, badRequest, conflict, notFound } from '../access.js'
import { checkListValue } from '../lists.js'
import { parseDec, D } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { baseCurrency } from '../fx.js'
import { checkFields } from '../masterFields.js'

/** IBAN check (ISO 13616): country, check digits, then mod 97 of the rearranged number is 1. UAE IBANs are 23 characters. */
export function ibanOk(iban: string) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  if (iban.startsWith('AE') && iban.length !== 23) return false
  const r = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55))
  let m = 0
  for (const ch of r) m = (m * 10 + Number(ch)) % 97
  return m === 1
}
const clean = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, '').toUpperCase()

const BankIn = z.object({
  bankName: z.string().trim().min(1, 'Enter the bank name.').max(120),
  accountName: z.string().trim().max(120).default(''),
  accountNo: z.string().trim().max(40).default(''),
  iban: z.string().nullish().transform(v => clean(v) || null),
  swift: z.string().nullish().transform(v => clean(v) || null),
  bankBranch: z.string().trim().max(120).default(''),
  // left out: the company's base currency for a new bank, unchanged for an existing one
  currency: z.string().trim().toUpperCase().refine(v => v === '' || v.length === 3, 'Choose a currency.').default(''),
  branchId: z.string().trim().nullish().transform(v => v || null),
  costCentre: z.string().trim().max(40).nullish().transform(v => v || null),
})
const COLS = `b.id, b.account, a.name AS "ledgerName", b.bank_name AS "bankName", b.account_name AS "accountName", b.account_no AS "accountNo", b.iban, b.swift,
  b.bank_branch AS "bankBranch", b.currency, b.branch_id AS "branchId", b.cost_centre AS "costCentre", b.active, b.version,
  COALESCE((SELECT sum(l.debit - l.credit) FROM journal_line l WHERE l.company_id=b.company_id AND l.account=b.account), 0) AS balance,
  (SELECT base_currency FROM company WHERE id=b.company_id) AS "baseCurrency",
  (SELECT round(x, GREATEST(2, scale(trim_scale(x)))) FROM (SELECT CASE WHEN b.currency <> (SELECT base_currency FROM company WHERE id=b.company_id) THEN
    COALESCE((SELECT sum(r.fx_amount) FROM customer_receipt r WHERE r.company_id=b.company_id AND r.bank_account=b.account AND r.currency=b.currency
               AND NOT EXISTS (SELECT 1 FROM settlement_reversal v WHERE v.company_id=r.company_id AND v.kind='customer_receipt' AND v.source_id=r.id)), 0)
    - COALESCE((SELECT sum(s.fx_amount) FROM supplier_payment s WHERE s.company_id=b.company_id AND s.bank_account=b.account AND s.currency=b.currency
               AND NOT EXISTS (SELECT 1 FROM settlement_reversal v WHERE v.company_id=s.company_id AND v.kind='supplier_payment' AND v.source_id=s.id)), 0)
    + COALESCE((SELECT sum(round((l.debit - l.credit) / j.fx_rate, 2)) FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
                 WHERE l.company_id=b.company_id AND l.account=b.account AND j.currency=b.currency AND j.source_type NOT IN ('customer_receipt', 'supplier_payment')), 0)
  END AS x) fxb) AS "balanceFx"`
// balanceFx: for a bank kept in a foreign currency, its balance in that currency (receipts and payments in it at their own
// amounts, and journals made in it, such as its opening balance); balance stays the base-currency value in the books

async function check(tx: Tx, companyId: string, b: z.infer<typeof BankIn>, id: string | null, before?: { costCentre: string | null; currency?: string }) {
  if (!b.currency) b.currency = before?.currency ?? await baseCurrency(tx, companyId)
  if (b.iban && !ibanOk(b.iban)) throw badRequest(`${b.iban} is not a valid IBAN. A UAE IBAN is AE, two check digits and 19 digits (23 characters).`)
  if (b.swift && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(b.swift)) throw badRequest('A SWIFT (BIC) code is 8 or 11 letters and digits, such as EBILAEAD.')
  checkFields(b, before, { bankName: 'name', accountName: 'name', accountNo: 'accountNo' })
  if (b.iban) {
    const d = (await tx.query('SELECT bank_name FROM bank_account WHERE company_id=$1 AND iban=$2 AND id IS DISTINCT FROM $3', [companyId, b.iban, id])).rows[0]
    if (d) throw conflict(`This IBAN is already on ${d.bank_name}.`)
  }
  b.currency = (await checkListValue(tx, companyId, 'currency', b.currency)).code
  if (b.costCentre) b.costCentre = (await checkListValue(tx, companyId, 'cost_centre', b.costCentre, before?.costCentre)).code
  if (b.branchId && !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [companyId, b.branchId])).rowCount) throw badRequest('No such branch.')
}

/**
 * Bank accounts: the bank's details (IBAN, SWIFT, account number, branch, currency) behind a bank ledger account.
 * Creating one creates its ledger account (or uses a bank ledger account that has no bank details yet) and can post
 * the opening balance. Every receipt and payment screen picks bank accounts by their ledger account.
 */
export async function bankRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/bank-accounts', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId, `SELECT ${COLS} FROM bank_account b JOIN account a ON a.company_id=b.company_id AND a.code=b.account WHERE b.company_id=$1 ORDER BY b.bank_name, b.account`, [p.companyId])).rows
  })

  app.post('/bank-accounts', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const money = z.union([z.string(), z.number()]).transform((v, ctx) => {
      try { return parseDec(v === '' ? 0 : v, 'Opening balance', { dp: 2 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
    })
    const b = BankIn.extend({
      // an existing bank ledger account without details, or a new code (blank: the next free 11xx code)
      account: z.string().trim().regex(/^\d{3,8}$/, 'Account code: 3 to 8 digits').optional(),
      openingBalance: money.optional(), openingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      // a bank kept in a foreign currency: the opening balance is in that currency, at this rate (base currency for 1 unit)
      openingRate: z.union([z.string(), z.number()]).optional().transform((v, ctx) => {
        if (v === undefined || v === '') return undefined
        try { return parseDec(v, 'Exchange rate', { min: '0.000001', dp: 6 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
      }),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await check(tx, p.companyId, b, null)
      const name = `${b.bankName}${b.accountNo ? ' ' + b.accountNo.slice(-4) : ''}`.slice(0, 120)
      let code = b.account
      const acc = code ? (await tx.query<{ type: string; bank: boolean }>('SELECT type, bank FROM account WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0] : undefined
      if (acc) {
        if (!acc.bank) throw badRequest(`${code} is not a bank or cash account.`)
        if ((await tx.query('SELECT 1 FROM bank_account WHERE company_id=$1 AND account=$2', [p.companyId, code])).rowCount) throw conflict(`${code} already has bank details.`)
      } else {
        if (!code) {
          const used = new Set((await tx.query<{ code: string }>("SELECT code FROM account WHERE company_id=$1 AND code LIKE '11__'", [p.companyId])).rows.map(r => r.code))
          for (let n = 1111; n <= 1199 && !code; n++) if (!used.has(String(n))) code = String(n)
          if (!code) throw badRequest('Enter the ledger account code for this bank.')
        }
        await tx.query('INSERT INTO account (company_id, code, name, type, bank) VALUES ($1,$2,$3,\'Asset\',true)', [p.companyId, code, name])
      }
      const id = `BA-${code}`
      await tx.query(`INSERT INTO bank_account (company_id, id, account, bank_name, account_name, account_no, iban, swift, bank_branch, currency, branch_id, cost_centre)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [p.companyId, id, code, b.bankName, b.accountName, b.accountNo, b.iban, b.swift, b.bankBranch, b.currency, b.branchId, b.costCentre])
      let opening = null
      if (b.openingBalance && !b.openingBalance.isZero()) {
        requirePerm(p, 'finance', 'post')
        // the bank's opening balance is not split by branch (UAT 8 Dec): with no branch chosen it is booked once, to the
        // first branch the user works in, so the books stay balanced per branch without asking
        const obBranch = b.branchId ?? (p.branches === 'all'
          ? (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 ORDER BY id LIMIT 1', [p.companyId])).rows[0]?.id
          : p.branches[0])
        if (!obBranch) throw badRequest('Set up a branch first.')
        requireBranch(p, obBranch)
        const date = b.openingDate ?? today()
        if (date > today()) throw badRequest('The date cannot be in the future.')
        const base = await baseCurrency(tx, p.companyId)
        const foreign = b.currency !== base
        if (foreign && !b.openingRate) throw badRequest(`Enter the exchange rate for the opening balance: how many ${base} one ${b.currency} buys.`)
        const fxAmt = b.openingBalance.abs(), dr = b.openingBalance.gt(0)
        const amt = foreign ? fxAmt.mul(b.openingRate!).toDecimalPlaces(2) : fxAmt
        opening = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: obBranch, sourceType: 'bank_opening', sourceId: randomUUID(),
          ...(foreign ? { fx: { currency: b.currency, rate: b.openingRate!.toFixed(6) } } : {}),
          narration: `Opening balance ${b.bankName}${b.accountNo ? ' ' + b.accountNo : ''}${foreign ? `: ${b.currency} ${fxAmt.toFixed(2)} at ${b.openingRate!.toFixed()}` : ''}`,
          lines: [{ account: code!, debit: dr ? amt : D(0), credit: dr ? D(0) : amt, costCentre: b.costCentre, ...(foreign ? { fxAmount: fxAmt } : {}) }, { purpose: 'opening', debit: dr ? D(0) : amt, credit: dr ? amt : D(0), ...(foreign ? { fxAmount: fxAmt } : {}) }] })
      }
      await audit(tx, p, 'create', 'bank_account', id, null, { ...b, account: code, openingBalance: b.openingBalance?.toFixed(2) }, req.ip)
      const row = (await tx.query(`SELECT ${COLS} FROM bank_account b JOIN account a ON a.company_id=b.company_id AND a.code=b.account WHERE b.company_id=$1 AND b.id=$2`, [p.companyId, id])).rows[0]
      return { ...row, openingDocNo: opening?.docNo ?? null }
    })
  })

  /** Change the bank's details or deactivate. The ledger account keeps its code; its name follows the bank. */
  app.put('/bank-accounts/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const id = (req.params as { id: string }).id
    const b = BankIn.extend({ active: z.boolean().default(true), version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query(`SELECT ${COLS} FROM bank_account b JOIN account a ON a.company_id=b.company_id AND a.code=b.account WHERE b.company_id=$1 AND b.id=$2`, [p.companyId, id])).rows[0]
      if (!before) throw notFound('Bank account')
      await check(tx, p.companyId, b, id, before)
      // money already booked through the bank is in its currency, so the currency stays once anything is posted
      if (b.currency !== before.currency && (await tx.query('SELECT 1 FROM journal_line WHERE company_id=$1 AND account=$2 LIMIT 1', [p.companyId, before.account])).rowCount)
        throw conflict(`${before.bankName} already has postings in ${before.currency}, so its currency cannot change. Add a new bank account for ${b.currency}.`)
      const r = await tx.query(`UPDATE bank_account SET bank_name=$3, account_name=$4, account_no=$5, iban=$6, swift=$7, bank_branch=$8, currency=$9, branch_id=$10, cost_centre=$11, active=$12, version=version+1
                                 WHERE company_id=$1 AND id=$2 AND version=$13`,
        [p.companyId, id, b.bankName, b.accountName, b.accountNo, b.iban, b.swift, b.bankBranch, b.currency, b.branchId, b.costCentre, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this bank account after you opened it. Reload and try again.')
      // the ledger account follows: its name, and inactive when the bank is closed (unless automatic postings use it)
      await tx.query('UPDATE account SET name=$3, active = CASE WHEN system THEN true ELSE $4 END, version=version+1 WHERE company_id=$1 AND code=$2',
        [p.companyId, before.account, `${b.bankName}${b.accountNo ? ' ' + b.accountNo.slice(-4) : ''}`.slice(0, 120), b.active])
      await audit(tx, p, 'update', 'bank_account', id, before, b, req.ip)
      return (await tx.query(`SELECT ${COLS} FROM bank_account b JOIN account a ON a.company_id=b.company_id AND a.code=b.account WHERE b.company_id=$1 AND b.id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** Income and expenses by cost centre for a period; lines without one are shown as Unassigned. */
  app.get('/reports/cost-centres', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT v.code AS "costCentre", v.name,
              COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.type='Income'), 0) AS income,
              COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.type='Expense'), 0) AS expense
         FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
         JOIN account a ON a.company_id=l.company_id AND a.code=l.account
         LEFT JOIN list_value v ON v.company_id=l.company_id AND v.list='cost_centre' AND v.code=l.cost_centre AND NOT (v.made_for='branch' AND NOT v.active) -- one made with a branch only repeats the branch
        WHERE l.company_id=$1 AND a.type IN ('Income','Expense') AND ($2::date IS NULL OR j.journal_date >= $2) AND ($3::date IS NULL OR j.journal_date <= $3)
        GROUP BY v.code, v.name ORDER BY v.code NULLS LAST`, [p.companyId, q.from ?? null, q.to ?? null])
    return r.rows.map(x => ({ ...x, net: D(x.income).minus(D(x.expense)).toFixed(2) }))
  })
}
