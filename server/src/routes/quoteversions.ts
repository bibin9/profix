import { canBranch, conflict, notFound, type Principal } from '../access.js'
import type { Tx } from '../db.js'
import { audit } from '../audit.js'
import { today } from '../stock.js'

/* Versions of a quotation (CRM stage 1). Revise makes a new quotation numbered after the first one (QT-2026-00012-R1); the
   version before it stays readable, marked revised, and the enquiry and deal it answered go on with the new one. */
interface Row { id: string; doc_no: string; status: string; valid_until: string; customer_id: string; branch_id: string; root_id: string | null; revision: number }
const COLS = `id, doc_no, status, to_char(valid_until,'YYYY-MM-DD') AS valid_until, customer_id, branch_id, root_id, revision`

/** A quotation the customer has, or one that expired before they answered, can be revised. */
export const canRevise = (q: { status: string; validUntil: string }) => q.status === 'sent' || (q.status === 'ready' && String(q.validUntil).slice(0, 10) < today())

/** The version being replaced, locked, with the number the new one gets. */
export async function versionToRevise(tx: Tx, p: Principal, id: string, customerId: string): Promise<{ old: Row; rootId: string; revision: number; docNo: string }> {
  const old = (await tx.query<Row>(`SELECT ${COLS} FROM quotation WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
  if (!old || !canBranch(p, old.branch_id)) throw notFound('Quotation')
  if (old.status === 'revised') throw conflict(`${old.doc_no} was already revised. Revise its latest version instead.`)
  if (!canRevise({ status: old.status, validUntil: old.valid_until })) throw conflict(old.status === 'draft' || old.status === 'ready' ? `${old.doc_no} has not gone to the customer yet. Edit it instead.` : `${old.doc_no} is already ${old.status === 'lost' ? 'declined' : old.status}.`)
  if (old.customer_id !== customerId) throw conflict('A new version is for the same customer. Make a new quotation for another one.')
  const rootId = old.root_id ?? old.id
  const at = (await tx.query<{ n: number; no: string }>(`SELECT COALESCE(max(revision),0)::int AS n, (SELECT doc_no FROM quotation WHERE company_id=$1 AND id=$2) AS no FROM quotation WHERE company_id=$1 AND root_id=$2`, [p.companyId, rootId])).rows[0]!
  const revision = at.n + 1
  return { old, rootId, revision, docNo: `${at.no ?? old.doc_no.replace(/-R\d+$/, '')}-R${revision}` }
}
/** The new version is saved: the old one is closed, and what it answered follows the new one. */
export async function versionMade(tx: Tx, p: Principal, v: { old: Row; rootId: string; revision: number }, made: { id: string; docNo: string }, ip?: string) {
  await tx.query('UPDATE quotation SET root_id=$3, revision=$4 WHERE company_id=$1 AND id=$2', [p.companyId, made.id, v.rootId, v.revision])
  await tx.query(`UPDATE quotation SET status='revised', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, v.old.id])
  await follow(tx, p.companyId, v.old.id, made.id)
  await audit(tx, p, 'revise', 'quotation', v.old.id, { status: v.old.status }, { status: 'revised', newVersion: made.docNo }, ip)
}
const follow = async (tx: Tx, companyId: string, from: string, to: string) => {
  await tx.query('UPDATE enquiry SET quote_id=$3 WHERE company_id=$1 AND quote_id=$2', [companyId, from, to])
  await tx.query('UPDATE deal SET quote_id=$3 WHERE company_id=$1 AND quote_id=$2 AND so_id IS NULL', [companyId, from, to])
}
/** A latest version is deleted: the one before it is with the customer again. `going`: every document deleted with it. */
export async function versionDeleted(tx: Tx, companyId: string, id: string, going: string[] = [id]) {
  const q = (await tx.query<{ root_id: string | null; revision: number; status: string }>('SELECT root_id, revision, status FROM quotation WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]
  if (!q?.root_id || q.status === 'revised') return
  const prev = (await tx.query<{ id: string }>(`SELECT id FROM quotation WHERE company_id=$1 AND (id=$2 OR root_id=$2) AND revision < $3 AND NOT (id = ANY($4)) ORDER BY revision DESC LIMIT 1`, [companyId, q.root_id, q.revision, going])).rows[0]
  if (!prev) return
  await tx.query(`UPDATE quotation SET status = CASE WHEN sent_on IS NOT NULL THEN 'sent' ELSE 'ready' END, version=version+1 WHERE company_id=$1 AND id=$2 AND status='revised'`, [companyId, prev.id])
  await follow(tx, companyId, id, prev.id)
}
/** Every version of quotation q, first to last; null for one that has only itself. */
export const VERSIONS_SQL = `(SELECT json_agg(json_build_object('id', v.id, 'docNo', v.doc_no, 'date', to_char(v.doc_date,'YYYY-MM-DD'), 'total', v.total::text, 'status', v.status) ORDER BY v.revision)
                FROM quotation v WHERE (q.revision > 0 OR q.status = 'revised') AND v.company_id=q.company_id AND (v.id = COALESCE(q.root_id, q.id) OR v.root_id = COALESCE(q.root_id, q.id)))`
