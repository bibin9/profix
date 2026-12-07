import { randomUUID } from 'node:crypto'
import type { Tx } from './db.js'
import { D, type Decimal } from './money.js'
import { badRequest } from './access.js'
import { nextDocNo } from './numbering.js'

/** One ledger line: by purpose (the account automatic postings use, such as 'inventory') or by account code. */
export interface PostLine { purpose?: string; account?: string; debit?: Decimal | string; credit?: Decimal | string; partyId?: string | null; narration?: string; branchId?: string; costCentre?: string | null }

const accountCache = new WeakMap<Tx, Map<string, string>>()
async function accountFor(tx: Tx, companyId: string, purpose: string): Promise<string> {
  let m = accountCache.get(tx)
  if (!m) { m = new Map(); accountCache.set(tx, m) }
  const hit = m.get(purpose)
  if (hit) return hit
  const r = await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1 AND purpose=$2 AND active', [companyId, purpose])
  if (!r.rows[0]) throw badRequest(`No active account is set up for "${purpose}". Ask Finance to check the chart of accounts.`)
  m.set(purpose, r.rows[0].code)
  return r.rows[0].code
}

/**
 * Post a balanced journal in the caller's transaction. Zero lines are dropped; lines on the same
 * account, side, party and branch are merged. The database also refuses an unbalanced journal at commit.
 */
export async function postJournal(tx: Tx, j: { companyId: string; userId: string | null; date: string; branchId: string; sourceType: string; sourceId: string; narration: string; lines: PostLine[]; fx?: { currency: string; rate: string } }) {
  const merged = new Map<string, { account: string; debit: Decimal; credit: Decimal; partyId: string | null; branchId: string; narration?: string; costCentre: string | null }>()
  for (const l of j.lines) {
    const debit = D(l.debit ?? 0).toDecimalPlaces(2), credit = D(l.credit ?? 0).toDecimalPlaces(2)
    if (debit.isZero() && credit.isZero()) continue
    if (debit.isNeg() || credit.isNeg()) throw new Error('Journal amounts must not be negative')
    const account = l.account ?? await accountFor(tx, j.companyId, l.purpose!)
    const branchId = l.branchId ?? j.branchId
    const side = debit.gt(0) ? 'D' : 'C'
    const key = [account, side, l.partyId ?? '', branchId, l.costCentre ?? ''].join('|')
    const cur = merged.get(key)
    if (cur) { cur.debit = cur.debit.plus(debit); cur.credit = cur.credit.plus(credit) }
    else merged.set(key, { account, debit, credit, partyId: l.partyId ?? null, branchId, narration: l.narration, costCentre: l.costCentre ?? null })
  }
  const lines = [...merged.values()]
  if (!lines.length) return null
  const dr = lines.reduce((s, l) => s.plus(l.debit), D(0)), cr = lines.reduce((s, l) => s.plus(l.credit), D(0))
  if (!dr.eq(cr)) throw new Error(`Journal does not balance (debit ${dr.toFixed(2)}, credit ${cr.toFixed(2)})`)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, j.companyId, 'JV', j.date)
  await tx.query(
    `INSERT INTO journal (company_id, id, doc_no, journal_date, branch_id, source_type, source_id, narration, posted_by, currency, fx_rate) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [j.companyId, id, docNo, j.date, j.branchId, j.sourceType, j.sourceId, j.narration, j.userId, j.fx?.currency ?? null, j.fx?.rate ?? null])
  for (const l of lines)
    await tx.query(`INSERT INTO journal_line (company_id, journal_id, account, branch_id, debit, credit, party_id, narration, cost_centre) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [j.companyId, id, l.account, l.branchId, l.debit.toFixed(2), l.credit.toFixed(2), l.partyId, l.narration ?? null, l.costCentre])
  return { id, docNo }
}
