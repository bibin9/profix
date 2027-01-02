import type { Tx } from './db.js'

/*
 * What stops a salesman from being deleted (25 Dec: "dont we need delete in salesmen?"). A salesman is a user row with a
 * salesman profile, and there are two kinds:
 *  - an agent, a person by name who never signs in: deleting takes the user row too, so anything that names them blocks it;
 *  - a user who signs in: deleting takes them off the salesmen list (profile, targets, commission plan) and leaves the
 *    login alone, so only what credits them as a salesman blocks it.
 * The screen's bin, the check and the delete all read this one list. tests/salesmen-delete.test.ts fails when a new
 * foreign key to app_user is missing from it.
 */
export interface SalesmanRef { label: string; kind?: string; table: string; col: string
  /** stops an agent only: a user who signs in keeps their user row, so it still points at someone */ agentOnly?: boolean
  /** the document or record named to the user, for the row x that holds the salesman */ no: string; id?: string
  /** how the row x names salesman $ID, when it is not simply x.col = $ID */ on?: string }
const has = (...cols: string[]) => `(${cols.map(c => `x.${c}::text LIKE '%"' || $ID || '"%'`).join(' OR ')})`
export const SALESMAN_REFS: SalesmanRef[] = [
  { label: 'Sales invoice', kind: 'invoice', table: 'sales_invoice', col: 'salesman_id', no: 'x.doc_no', id: 'x.id' },
  { label: 'Sales order', kind: 'so', table: 'sales_order', col: 'salesman_id', no: 'x.doc_no', id: 'x.id' },
  { label: 'Customer', table: 'party', col: 'salesman_id', no: 'x.name', id: 'x.id' },
  { label: 'Unposted draft', table: 'posting_draft', col: 'payload', no: 'x.draft_no', id: 'x.id', on: `x.status <> 'submitted' AND x.payload->>'salesmanId' = $ID` },
  { label: 'Customer change waiting for approval', table: 'master_change', col: 'payload', no: 'x.name', id: 'x.id', on: `x.status = 'draft' AND x.payload->>'salesmanId' = $ID` },
  { label: 'Tally connection', table: 'tally_link', col: 'created_by', no: `COALESCE(NULLIF(x.tally_company, ''), 'Tally')` },
  { label: 'Commission earned', table: 'commission_earning', col: 'user_id', no: 'x.doc_no' },
  { label: 'Commission earned', table: 'commission_earning', col: 'seller_id', no: 'x.doc_no' },
  { label: 'Commission approval sheet', table: 'commission_sheet', col: 'user_id', no: 'x.doc_no' },
  { label: 'Commission settlement', table: 'commission_settlement', col: 'user_id', no: 'x.doc_no' },
  { label: 'Share of an invoice', table: 'commission_invoice_share', col: 'user_id', no: '(SELECT v.doc_no FROM sales_invoice v WHERE v.company_id=x.company_id AND v.id=x.invoice_id)' },
  { label: 'Commission policy', table: 'commission_policy_version', col: 'config', no: 'x.name', on: `(x.config->'scope'->'salesmen' ? $ID OR EXISTS (SELECT 1 FROM jsonb_array_elements(x.config->'sharing') s WHERE s->>'userId' = $ID))` },
  { label: 'Approved commissions', table: 'commission_run_line', col: 'user_id', no: '(SELECT r.doc_no FROM commission_run r WHERE r.company_id=x.company_id AND r.id=x.run_id)' },
  { label: 'Agreed commissions', table: 'commission_agreement', col: 'lines', no: 'x.month', on: has('lines') },
  { label: 'Enquiry', kind: 'enquiry', table: 'enquiry', col: 'owner_id', no: 'x.doc_no', id: 'x.id', agentOnly: true },
  { label: 'Deal', kind: 'deal', table: 'deal', col: 'owner_id', no: 'x.doc_no', id: 'x.id', agentOnly: true },
  { label: 'Deal', kind: 'deal', table: 'deal_member', col: 'user_id', no: '(SELECT d.doc_no FROM deal d WHERE d.company_id=x.company_id AND d.id=x.deal_id)', id: 'x.deal_id', agentOnly: true },
  { label: 'Lead', table: 'crm_lead', col: 'owner_id', no: 'x.doc_no', id: 'x.id', agentOnly: true },
  { label: 'CRM activity', table: 'crm_activity', col: 'owner_id', no: 'x.doc_no', id: 'x.id', agentOnly: true },
  { label: 'Complaint', table: 'crm_ticket', col: 'owner_id', no: 'x.doc_no', id: 'x.id', agentOnly: true },
  { label: 'CRM team', table: 'crm_team', col: 'manager_id', no: 'x.name', id: 'x.id', agentOnly: true },
  { label: 'CRM team', table: 'crm_team_member', col: 'user_id', no: '(SELECT t.name FROM crm_team t WHERE t.company_id=x.company_id AND t.id=x.team_id)', agentOnly: true },
  { label: 'Sales goal', table: 'sales_goal', col: 'scope_id', no: 'x.starts', id: 'x.id', on: `x.scope = 'person' AND x.scope_id = $ID`, agentOnly: true },
  { label: 'Lead sharing rules', table: 'lead_routing', col: 'owners', no: `'1 record'`, on: has('owners', 'city_owners', 'rules'), agentOnly: true },
  { label: 'Approval process', table: 'process_version', col: 'definition', no: `'1 record'`, on: `x.status IN ('draft','published') AND ${has('definition')}`, agentOnly: true },
  { label: 'Approver group', table: 'approver_group_member', col: 'user_id', no: '(SELECT g.name FROM approver_group g WHERE g.company_id=x.company_id AND g.id=x.group_id)', agentOnly: true },
  { label: 'Approval stand-in', table: 'approval_delegate', col: 'user_id', no: `'1 record'`, agentOnly: true },
  { label: 'Approval stand-in', table: 'approval_delegate', col: 'delegate_id', no: `'1 record'`, agentOnly: true },
  { label: 'Department head', table: 'department_head', col: 'user_id', no: 'x.department', agentOnly: true },
  { label: 'Branch manager', table: 'branch', col: 'manager_user_id', no: 'x.name', agentOnly: true },
  { label: 'Manager of a user', table: 'app_user', col: 'manager_user_id', no: 'x.name', agentOnly: true },
  { label: 'Note on a document', table: 'document_note', col: 'by_user', no: `'1 record'`, agentOnly: true },
  { label: 'Employee', table: 'employee', col: 'user_id', no: 'x.name', id: 'x.id', agentOnly: true },
]
/** The salesman's own setup: goes with them. The user row's own rows (session, user_branch) go by cascade. */
export const SALESMAN_OWN = ['salesman_target', 'commission_plan', 'salesman_profile', 'commission_figure_value']

const cond = (r: SalesmanRef, id: string) => (r.on ?? `x.${r.col} = $ID`).replaceAll('$ID', id)
const usedSql = (refs: SalesmanRef[]) => refs.map(r => `EXISTS (SELECT 1 FROM ${r.table} x WHERE x.company_id = u.company_id AND ${cond(r, 'u.id')})`).join(' OR ')

export interface SalesmanRow { id: string; name: string; agent: boolean; role_id: string }
/** Listed as a salesman whatever their profile says: a user in the Sales role (the screen lists every one of them). */
export const alwaysListed = (u: { agent: boolean; role_id: string }) => !u.agent && u.role_id === 'sales'

/** The salesmen that can be deleted now, nothing using them. An agent may have no profile: a factory reset clears the
 *  profiles and keeps the user rows, so agents from before it are still listed. */
export async function deletableSalesmen(tx: Tx, companyId: string): Promise<{ id: string; login: boolean }[]> {
  return (await tx.query<{ id: string; login: boolean }>(
    `SELECT u.id, NOT u.agent AS login FROM app_user u LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id
      WHERE u.company_id=$1 AND (u.agent OR (s.user_id IS NOT NULL AND u.role_id <> 'sales'))
        AND NOT (${usedSql(SALESMAN_REFS.filter(r => !r.agentOnly))})
        AND NOT (u.agent AND (${usedSql(SALESMAN_REFS.filter(r => r.agentOnly))}))
      ORDER BY u.name`, [companyId])).rows
}

/** The records that use this salesman, each named once (at most six of a kind, the last carrying the count). */
export async function salesmanBlockers(tx: Tx, companyId: string, u: SalesmanRow) {
  const out: { label: string; no: string; id?: string; kind?: string; count?: number }[] = []
  for (const r of SALESMAN_REFS.filter(x => u.agent || !x.agentOnly)) {
    const rows = (await tx.query<{ no: string; id: string | null; n: number }>(
      `SELECT no, id, count(*) OVER ()::int AS n FROM (SELECT DISTINCT ${r.no}::text AS no, ${r.id ?? 'NULL'}::text AS id FROM ${r.table} x WHERE x.company_id=$1 AND ${cond(r, '$2::text')}) q ORDER BY no LIMIT 6`, [companyId, u.id])).rows
    rows.forEach((x, i) => out.push({ label: r.label, no: x.no ?? '1 record', ...(x.id ? { id: x.id } : {}), ...(r.kind ? { kind: r.kind } : {}),
      ...(i === rows.length - 1 && x.n > rows.length ? { count: x.n } : {}) }))
  }
  return out
}
