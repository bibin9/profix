import type { Tx } from './db.js'

/**
 * Next document number, gapless within a committed transaction: the series row is locked
 * until the posting commits, so two users can never get the same number, and a rolled-back
 * posting gives its number back.
 */
export async function nextDocNo(tx: Tx, companyId: string, docType: string, date: string, prefix = docType): Promise<string> {
  const year = Number(date.slice(0, 4))
  await tx.query(
    `INSERT INTO doc_series (company_id, doc_type, year, prefix) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [companyId, docType, year, prefix])
  const r = await tx.query<{ prefix: string; next_no: number }>(
    `UPDATE doc_series SET next_no = next_no + 1 WHERE company_id=$1 AND doc_type=$2 AND year=$3 RETURNING prefix, next_no - 1 AS next_no`,
    [companyId, docType, year])
  const row = r.rows[0]!
  return `${row.prefix}-${year}-${String(row.next_no).padStart(5, '0')}`
}
