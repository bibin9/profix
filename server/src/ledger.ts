import { randomUUID } from 'node:crypto'
import type { Tx } from './db.js'
import { D, type Decimal } from './money.js'
import { badRequest, HttpError } from './access.js'
import { nextDocNo } from './numbering.js'

/** One ledger line: by purpose (the account automatic postings use, such as 'inventory') or by account code. */
export interface PostLine { purpose?: string; account?: string; debit?: Decimal | string; credit?: Decimal | string; partyId?: string | null; narration?: string; branchId?: string; costCentre?: string | null; ccDefault?: string | null
  /** the account is an item's own ledger for this entry (itemLedger.ts) */ item?: boolean
  /** a journal entered in a foreign currency: this line's amount in it, as typed */ fxAmount?: Decimal }

/*
 * The chart of accounts is read once per transaction (one round trip: about 60 rows) for the purposes and types that
 * postings look up line by line; anything not found there (an account added later in the same transaction) is still
 * looked up on its own.
 */
const chartCache = new WeakMap<Tx, Promise<{ purpose: Map<string, string>; type: Map<string, string>; stock: Map<string, string> }>>()
function chart(tx: Tx, companyId: string) {
  let c = chartCache.get(tx)
  if (!c) {
    c = tx.query<{ code: string; name: string; purpose: string | null; type: string; active: boolean; stock: boolean }>(`SELECT code, name, purpose, type, active, 'inventory' = ANY(item_use) AS stock FROM account WHERE company_id=$1`, [companyId]).then(r => {
      const purpose = new Map<string, string>(), type = new Map<string, string>(), stock = new Map<string, string>()
      for (const a of r.rows) { type.set(companyId + '|' + a.code, a.type); if (a.stock) stock.set(companyId + '|' + a.code, a.name); if (a.purpose && a.active) purpose.set(companyId + '|' + a.purpose, a.code) }
      return { purpose, type, stock }
    })
    chartCache.set(tx, c)
  }
  return c
}
const accountCache = new WeakMap<Tx, Map<string, string>>()
async function accountFor(tx: Tx, companyId: string, purpose: string): Promise<string> {
  let m = accountCache.get(tx)
  if (!m) { m = new Map(); accountCache.set(tx, m) }
  const hit = m.get(purpose) ?? (await chart(tx, companyId)).purpose.get(companyId + '|' + purpose)
  if (hit) return hit
  const r = await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1 AND purpose=$2 AND active', [companyId, purpose])
  if (!r.rows[0]) throw badRequest(`No active account is set up for "${purpose}". Ask Finance to check the chart of accounts.`)
  m.set(purpose, r.rows[0].code)
  return r.rows[0].code
}

const plCache = new WeakMap<Tx, Map<string, boolean>>()
/** Is the account an income or expense account (the ones a cost centre report splits)? */
async function isPl(tx: Tx, companyId: string, account: string) {
  let m = plCache.get(tx)
  if (!m) { m = new Map(); plCache.set(tx, m) }
  const k = companyId + '|' + account
  const known = (await chart(tx, companyId)).type.get(k)
  if (!m.has(k)) m.set(k, ['Income', 'Expense'].includes(known ?? (await tx.query<{ type: string }>('SELECT type FROM account WHERE company_id=$1 AND code=$2', [companyId, account])).rows[0]?.type ?? ''))
  return m.get(k)!
}
/** Cost centres set on items, by SKU (items without one are left out). */
export async function itemCostCentres(tx: Tx, companyId: string, skus: string[]) {
  const m = new Map<string, string>()
  if (!skus.length) return m
  for (const r of (await tx.query<{ sku: string; cost_centre: string }>('SELECT sku, cost_centre FROM item WHERE company_id=$1 AND sku = ANY($2) AND cost_centre IS NOT NULL', [companyId, [...new Set(skus)]])).rows) m.set(r.sku, r.cost_centre)
  return m
}
/** The cost centre of each employee: their own, else their department's (29 Dec). */
export async function employeeCostCentres(tx: Tx, companyId: string, empIds: string[]) {
  return new Map((await tx.query<{ id: string; cc: string | null }>(`SELECT e.id, COALESCE(e.cost_centre, d.cost_centre) AS cc FROM employee e LEFT JOIN department d ON d.company_id=e.company_id AND d.name=e.department
    WHERE e.company_id=$1 AND e.id = ANY($2)`, [companyId, empIds])).rows.map(r => [r.id, r.cc]))
}
export async function projectCostCentre(tx: Tx, companyId: string, projectId: string | null | undefined) {
  return projectId ? (await tx.query<{ cc: string | null }>('SELECT cost_centre AS cc FROM project WHERE company_id=$1 AND id=$2', [companyId, projectId])).rows[0]?.cc ?? null : null
}
/** The cost centre of a salesman (a user): their employee record's own, else their department's. */
const SALESMAN_CC = (user: string) => `(SELECT COALESCE(e.cost_centre, d.cost_centre) FROM employee e LEFT JOIN department d ON d.company_id=e.company_id AND d.name=e.department
        WHERE e.company_id=$1 AND e.user_id=${user} ORDER BY e.status, e.id LIMIT 1)`
/** The cost centre of an invoice's entries, and of its delivery and credit notes: the one chosen on it, the project it bills,
 *  the customer's, else its salesman's (29 Dec). */
export async function invoiceCostCentre(tx: Tx, companyId: string, invoiceId: string, customerId: string) {
  return (await tx.query<{ cc: string | null }>(`SELECT COALESCE(v.cost_centre,
      (SELECT pr.cost_centre FROM project_bill b JOIN project pr ON pr.company_id=b.company_id AND pr.id=b.project_id WHERE b.company_id=$1 AND b.invoice_id=$2 LIMIT 1),
      (SELECT cost_centre FROM party WHERE company_id=$1 AND id=$3), ${SALESMAN_CC('v.salesman_id')}) AS cc FROM sales_invoice v WHERE v.company_id=$1 AND v.id=$2`, [companyId, invoiceId, customerId])).rows[0]?.cc ?? null
}
/** The same for goods that go out on a sales order, before its invoice: as the invoice raised from it will have it. */
export async function orderCostCentre(tx: Tx, companyId: string, soId: string, customerId: string) {
  return (await tx.query<{ cc: string | null }>(`SELECT COALESCE(o.cost_centre, (SELECT cost_centre FROM party WHERE company_id=$1 AND id=$3),
      ${SALESMAN_CC('CASE WHEN o.salesman_set THEN o.salesman_id ELSE o.created_by END')}) AS cc FROM sales_order o WHERE o.company_id=$1 AND o.id=$2`, [companyId, soId, customerId])).rows[0]?.cc ?? null
}
/** The cost centre of a salesman's sales, when nothing nearer names one. */
export async function salesmanCostCentre(tx: Tx, companyId: string, userId: string | null | undefined) {
  return userId ? (await tx.query<{ cc: string | null }>(`SELECT ${SALESMAN_CC('$2')} AS cc`, [companyId, userId])).rows[0]?.cc ?? null : null
}
/** The cost centre set on a customer or supplier, if any. */
export async function partyCostCentre(tx: Tx, companyId: string, partyId: string | null | undefined) {
  if (!partyId) return null
  return (await tx.query<{ cost_centre: string | null }>('SELECT cost_centre FROM party WHERE company_id=$1 AND id=$2', [companyId, partyId])).rows[0]?.cost_centre ?? null
}

/**
 * Post a balanced journal in the caller's transaction. Zero lines are dropped; lines on the same
 * account, side, party, branch and cost centre are merged. The database also refuses an unbalanced journal at commit.
 * An income or expense line without a cost centre takes the journal's (from the customer or supplier), else its branch's.
 */
/** Documents that carry VAT: none may be dated inside a filed VAT period. */
const VAT_DOCS = new Set(['sales_invoice', 'credit_note', 'purchase_bill', 'purchase_return', 'interco_charge'])

export async function postJournal(tx: Tx, j: { companyId: string; userId: string | null; date: string; branchId: string; sourceType: string; sourceId: string; narration: string; lines: PostLine[]; fx?: { currency: string; rate: string }; costCentre?: string | null; bankCurrency?: string | null }) {
  const merged = new Map<string, { account: string; debit: Decimal; credit: Decimal; partyId: string | null; branchId: string; narration?: string; costCentre: string | null; fxAmount: Decimal | null }>()
  // accounts that may be a bank: named directly, or the bank or cash purpose (other purposes are never banks)
  const maybeBank = new Set<string>()
  for (const l of j.lines) {
    const debit = D(l.debit ?? 0).toDecimalPlaces(2), credit = D(l.credit ?? 0).toDecimalPlaces(2)
    if (debit.isZero() && credit.isZero()) continue
    if (debit.isNeg() || credit.isNeg()) throw new Error('Journal amounts must not be negative')
    const account = l.account ?? await accountFor(tx, j.companyId, l.purpose!)
    // a stock account of an item's own holds only what its documents put there, like the company's Inventory
    const stockName = l.account && !l.item ? (await chart(tx, j.companyId)).stock.get(j.companyId + '|' + l.account) : undefined
    if (stockName) throw badRequest(`${account} · ${stockName} holds the stock of items and is kept by their own documents (stock entries). Choose another account.`)
    if ((l.account && !l.item) || l.purpose === 'bank' || l.purpose === 'cash' || l.purpose === 'till') maybeBank.add(account)
    const branchId = l.branchId ?? j.branchId
    // a cost centre given on the line is kept; an income or expense line otherwise takes its item's or the journal's (customer or supplier, project, the employee's department); its branch is on the line already
    const cc = l.costCentre ?? (await isPl(tx, j.companyId, account) ? (l.ccDefault ?? j.costCentre ?? null) : null)
    const side = debit.gt(0) ? 'D' : 'C'
    const key = [account, side, l.partyId ?? '', branchId, cc ?? ''].join('|')
    const cur = merged.get(key)
    if (cur) { cur.debit = cur.debit.plus(debit); cur.credit = cur.credit.plus(credit); if (l.fxAmount) cur.fxAmount = (cur.fxAmount ?? D(0)).plus(l.fxAmount) }
    else merged.set(key, { account, debit, credit, partyId: l.partyId ?? null, branchId, narration: l.narration, costCentre: cc, fxAmount: l.fxAmount ?? null })
  }
  const lines = [...merged.values()]
  if (!lines.length) return null
  // a filed VAT return locks its period: no VAT document, and no journal touching the VAT accounts, can be dated inside it
  // (the filing's own clearing journal, dated on the period's last day, is the one exception)
  if (j.sourceType !== 'vat_return' && (VAT_DOCS.has(j.sourceType) || (await tx.query(`SELECT 1 FROM account WHERE company_id=$1 AND code = ANY($2) AND purpose IN ('vat_out','vat_in')`, [j.companyId, lines.map(l => l.account)])).rowCount)) {
    const f = (await tx.query<{ label: string }>(`SELECT label FROM vat_return WHERE company_id=$1 AND $2::date BETWEEN period_from AND period_to`, [j.companyId, j.date])).rows[0]
    if (f) throw new HttpError(409, `The VAT return for ${f.label} is filed, so nothing with VAT can be dated ${j.date}. Date it after the period.`, 'conflict')
  }
  // a bank account kept in a foreign currency takes only money in that currency: a foreign receipt or payment
  // (bankCurrency), or a journal made in that currency (fx). Anything in the base currency goes through a base bank.
  const foreignBanks = !maybeBank.size ? [] : (await tx.query<{ account: string; currency: string; bank_name: string; base: string }>(
    `SELECT b.account, b.currency, b.bank_name, c.base_currency AS base FROM bank_account b JOIN company c ON c.id=b.company_id
      WHERE b.company_id=$1 AND b.account = ANY($2) AND b.currency <> c.base_currency`, [j.companyId, [...maybeBank]])).rows
  for (const b of foreignBanks) {
    const money = j.bankCurrency ?? j.fx?.currency ?? b.base
    if (money !== b.currency) throw new HttpError(409, `${b.bank_name} is kept in ${b.currency}, so it only takes ${b.currency}. Use a ${money !== b.base ? `${money} or ${b.base}` : b.base} bank account for this ${money} amount, or record it in ${b.currency}.`, 'conflict')
  }
  const dr = lines.reduce((s, l) => s.plus(l.debit), D(0)), cr = lines.reduce((s, l) => s.plus(l.credit), D(0))
  if (!dr.eq(cr)) throw new Error(`Journal does not balance (debit ${dr.toFixed(2)}, credit ${cr.toFixed(2)})`)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, j.companyId, 'JV', j.date)
  await tx.query(
    `INSERT INTO journal (company_id, id, doc_no, journal_date, branch_id, source_type, source_id, narration, posted_by, currency, fx_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [j.companyId, id, docNo, j.date, j.branchId, j.sourceType, j.sourceId, j.narration, j.userId, j.fx?.currency ?? null, j.fx?.rate ?? null])
  // every line in one statement (one round trip), in the same order as before
  const row = (i: number) => '($1,$2,' + [3, 4, 5, 6, 7, 8, 9, 10].map(k => '$' + (k + i * 8)).join(',') + ')'
  await tx.query(`INSERT INTO journal_line (company_id, journal_id, account, branch_id, debit, credit, party_id, narration, cost_centre, fx_amount) VALUES ${lines.map((_, i) => row(i)).join(',')}`,
    [j.companyId, id, ...lines.flatMap(l => [l.account, l.branchId, l.debit.toFixed(2), l.credit.toFixed(2), l.partyId, l.narration ?? null, l.costCentre, l.fxAmount?.toFixed(4) ?? null])])
  return { id, docNo }
}
