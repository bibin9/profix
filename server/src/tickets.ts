import type { Tx } from './db.js'
import { permsCan, type Perms } from './access.js'

/* CRM stage 3c: the setup of customer complaints, who is told about one, and the escalation of those past their time, run by the
   server's timer every minute. */
export const PRIORITIES = ['Urgent', 'High', 'Medium', 'Low'] as const
export type Priority = typeof PRIORITIES[number]
export interface TicketCategory { id: string; label: string; /** the sales team that looks after these */ teamId: string | null; active: boolean }
export interface TicketSetup { categories: TicketCategory[]; hours: Record<Priority, number>; /** hours past its time before the manager is told; null: never */ escalateHours: number | null }
const c = (id: string, label: string): TicketCategory => ({ id, label, teamId: null, active: true })
export const DEFAULT_TICKETS: TicketSetup = {
  categories: [c('faulty', 'Faulty or damaged goods'), c('wrong', 'Wrong or missing goods'), c('late', 'Late delivery'), c('price', 'Invoice or price'), c('warranty', 'Warranty claim'), c('service', 'Service or staff'), c('other', 'Other')],
  hours: { Urgent: 4, High: 24, Medium: 72, Low: 168 }, escalateHours: 0,
}
export async function ticketSetup(tx: Tx, companyId: string): Promise<TicketSetup> {
  const r = (await tx.query<{ c: TicketCategory[] | null; h: Record<Priority, number> | null; e: number | null }>(
    'SELECT ticket_categories AS c, ticket_hours AS h, ticket_escalate_hours AS e FROM crm_setting WHERE company_id=$1', [companyId])).rows[0]
  return r ? { categories: r.c ?? DEFAULT_TICKETS.categories, hours: r.h ?? DEFAULT_TICKETS.hours, escalateHours: r.e } : DEFAULT_TICKETS
}

export const tellTicket = (tx: Tx, companyId: string, users: string[], event: string, t: { id: string; no: string }, title: string, body: string) =>
  tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1,u.id,$3,'crm_ticket',$4,$5,$6,$7 FROM app_user u WHERE u.company_id=$1 AND u.id = ANY($2) AND u.active`,
    [companyId, [...new Set(users)], event, t.id, t.no, title.slice(0, 200), body.slice(0, 1000)])

/** Who answers for a complaint: the manager of its team, else of its owner's teams, else the sales managers of its branch. */
export async function managersOf(tx: Tx, companyId: string, t: { teamId: string | null; ownerId: string | null; branchId: string | null }): Promise<string[]> {
  const ids = async (sql: string, a: unknown[]) => (await tx.query<{ id: string }>(sql, [companyId, ...a])).rows.map(r => r.id)
  const active = `JOIN app_user u ON u.company_id=t.company_id AND u.id=t.manager_id AND u.active WHERE t.company_id=$1 AND t.active`
  const team = t.teamId ? await ids(`SELECT u.id FROM crm_team t ${active} AND t.id=$2`, [t.teamId]) : []
  if (team.length) return team
  const own = t.ownerId ? await ids(`SELECT DISTINCT u.id FROM crm_team t ${active} AND (t.manager_id=$2 OR EXISTS (SELECT 1 FROM crm_team_member m WHERE m.company_id=t.company_id AND m.team_id=t.id AND m.user_id=$2))`, [t.ownerId]) : []
  if (own.length) return own
  return (await tx.query<{ id: string; perms: Perms }>(`SELECT u.id, r.perms FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id WHERE u.company_id=$1 AND u.active
      AND ($2::text IS NULL OR u.all_branches OR EXISTS (SELECT 1 FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id AND b.branch_id=$2))`, [companyId, t.branchId])).rows.filter(u => permsCan(u.perms, 'crm', 'post') && permsCan(u.perms, 'crm', 'export')).map(u => u.id)
}

/** Complaints past their time are reported once: to the manager, and to whoever has it. `now` is given by tests. */
export async function ticketSweep(tx: Tx, companyId: string, now = new Date()): Promise<number> {
  const { escalateHours } = await ticketSetup(tx, companyId)
  if (escalateHours === null) return 0
  const late = (await tx.query<{ id: string; no: string; subject: string; party: string; teamId: string | null; ownerId: string | null; branchId: string | null }>(
    `UPDATE crm_ticket t SET escalated_at=$2, version=version+1 WHERE t.company_id=$1 AND t.status IN ('New','In progress') AND t.escalated_at IS NULL AND t.due_at + $3 * interval '1 hour' <= $2
      RETURNING t.id, t.doc_no AS no, t.subject, (SELECT p.name FROM party p WHERE p.company_id=t.company_id AND p.id=t.customer_id) AS party, t.team_id AS "teamId", t.owner_id AS "ownerId", t.branch_id AS "branchId"`, [companyId, now, escalateHours])).rows
  for (const t of late) await tellTicket(tx, companyId, [...await managersOf(tx, companyId, t), ...(t.ownerId ? [t.ownerId] : [])], 'crm.ticket.late', t, `Complaint past its time: ${t.no}`, `${t.party} · ${t.subject}`)
  return late.length
}
