import { ambient } from './db.js'
import type { Tx } from './db.js'

/**
 * Next document number, gapless within a committed transaction: the series row is locked
 * until the posting commits, so two users can never get the same number, and a rolled-back
 * posting gives its number back.
 */
export async function nextDocNo(tx: Tx, companyId: string, docType: string, date: string, prefix = docType): Promise<string> {
  // BR-105: an amended document keeps its number (the first number of its series asked for while the amend posts it)
  const a = ambient.getStore()
  if (a?.forced && !a.forced.used && a.companyId === companyId && docType.split('@')[0] === a.forced.series) { a.forced.used = true; return a.forced.no }
  const year = Number(date.slice(0, 4))
  // one statement (one round trip): a new series starts at 1 and stores 2 as the next; an existing one is bumped under its row lock
  const r = await tx.query<{ prefix: string; next_no: number }>(
    `INSERT INTO doc_series (company_id, doc_type, year, prefix, next_no) VALUES ($1,$2,$3,$4,2)
     ON CONFLICT (company_id, doc_type, year) DO UPDATE SET next_no = doc_series.next_no + 1 RETURNING prefix, next_no - 1 AS next_no`,
    [companyId, docType, year, prefix])
  const row = r.rows[0]!
  return `${row.prefix}-${year}-${String(row.next_no).padStart(5, '0')}`
}

/** Next master code such as C-012 (one running series per company and kind, no year). */
export async function nextCode(tx: Tx, companyId: string, series: string, prefix: string, pad = 3): Promise<string> {
  await tx.query(`INSERT INTO doc_series (company_id, doc_type, year, prefix) VALUES ($1,$2,0,$3) ON CONFLICT DO NOTHING`, [companyId, series, prefix])
  const r = await tx.query<{ prefix: string; n: number }>(
    `UPDATE doc_series SET next_no = next_no + 1 WHERE company_id=$1 AND doc_type=$2 AND year=0 RETURNING prefix, next_no - 1 AS n`, [companyId, series])
  const row = r.rows[0]!
  return `${row.prefix}-${String(row.n).padStart(pad, '0')}`
}
