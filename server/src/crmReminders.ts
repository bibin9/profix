import type { Tx } from './db.js'
import { crmLimits } from './crmAccess.js'

/* CRM stage 1: reminders of activities, and telling a team's manager about ones left open. Run by the server's timer every
   minute, one company at a time. Each reminder and each report is marked in the database, so a restart repeats nothing. */
const tell = (tx: Tx, companyId: string, userId: string, ev: string, title: string, body: string, docNo: string | null, docId: string | null) =>
  tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, doc_no, title, body) SELECT $1,u.id,$3,'crm_activity',$4,$5,$6,$7 FROM app_user u WHERE u.company_id=$1 AND u.id=$2 AND u.active`,
    [companyId, userId, ev, docId, docNo, title.slice(0, 200), body.slice(0, 1000)])
const dmy = (d: string) => d.split('-').reverse().join('/')

/** `now` is given by tests. An activity without a time is taken to be at 08:00; one nobody owns reminds whoever made it. */
export async function crmSweep(tx: Tx, companyId: string, now = new Date()): Promise<{ reminded: number; reported: number }> {
  const due = (await tx.query<{ id: string; no: string; type: string; subject: string; due: string; time: string | null; owner_id: string }>(
    `UPDATE crm_activity SET reminded_at=$2 WHERE company_id=$1 AND status='Open' AND remind_min IS NOT NULL AND reminded_at IS NULL AND COALESCE(owner_id, created_by) IS NOT NULL
        AND ((due + COALESCE(time,'08:00')::time) AT TIME ZONE 'Asia/Dubai') - remind_min * interval '1 minute' <= $2
      RETURNING id, doc_no AS no, type, subject, to_char(due,'YYYY-MM-DD') AS due, time, COALESCE(owner_id, created_by) AS owner_id`, [companyId, now])).rows
  for (const a of due) await tell(tx, companyId, a.owner_id, 'crm.reminder', `${a.type}: ${a.subject}`, `${a.no} · ${dmy(a.due)}${a.time ? ` at ${a.time}` : ''}`, a.no, a.id)

  const { escalateDays } = await crmLimits(tx, companyId)
  if (!escalateDays) return { reminded: due.length, reported: 0 }
  // one message for each manager and salesperson, naming the activities, not one for each
  const late = (await tx.query<{ id: string; no: string; subject: string; due: string; owner: string; manager: string }>(
    `SELECT DISTINCT a.id, a.doc_no AS no, a.subject, to_char(a.due,'YYYY-MM-DD') AS due, a.owner, t.manager_id AS manager
       FROM crm_activity a JOIN crm_team_member m ON m.company_id=a.company_id AND m.user_id=a.owner_id JOIN crm_team t ON t.company_id=m.company_id AND t.id=m.team_id AND t.active
      WHERE a.company_id=$1 AND a.status='Open' AND a.escalated_on IS NULL AND t.manager_id <> a.owner_id AND a.due + $2::int <= ($3::timestamptz AT TIME ZONE 'Asia/Dubai')::date
      ORDER BY due, no`, [companyId, escalateDays, now])).rows
  const groups = new Map<string, typeof late>()
  for (const a of late) { const k = `${a.manager}|${a.owner}`; groups.set(k, [...(groups.get(k) ?? []), a]) }
  for (const g of groups.values()) {
    const a = g[0]!, more = g.length - 5
    await tell(tx, companyId, a.manager, 'crm.overdue', g.length === 1 ? `${a.owner} has not closed ${a.no}: ${a.subject}` : `${a.owner} has ${g.length} overdue follow-ups`,
      g.slice(0, 5).map(x => `${x.no} ${x.subject}, due ${dmy(x.due)}`).join(' · ') + (more > 0 ? ` · and ${more} more` : ''), g.length === 1 ? a.no : null, g.length === 1 ? a.id : null)
  }
  if (late.length) await tx.query(`UPDATE crm_activity SET escalated_on=($3::timestamptz AT TIME ZONE 'Asia/Dubai')::date WHERE company_id=$1 AND id = ANY($2)`, [companyId, [...new Set(late.map(a => a.id))], now])
  return { reminded: due.length, reported: groups.size }
}
