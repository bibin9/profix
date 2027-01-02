import type { Tx } from '../db.js'
import { USUAL_HOURS, type Calendar, type Holiday as DayOff, type Hours } from '../workflow-core/index.js'

/* Workflow Studio 2D: the working hours and holidays a company has set. The hours of an approval (when to remind, when it is
   late) are counted only while the document's branch is at work; the counting itself is in workflow-core/hours.ts. A company
   that has not switched this on counts every hour, as before. PROfixs keeps UAE time everywhere. */
export { dayHours, HoursZ, USUAL_HOURS, workedMs, workedUntil, type Calendar, type Hours } from '../workflow-core/index.js'

export interface Holiday extends DayOff { branchId: string | null }
export interface Calendars { active: boolean; company: Hours; branches: Map<string, Hours>; holidays: Holiday[] }

export async function calendars(tx: Tx, companyId: string): Promise<Calendars> {
  const rows = (await tx.query<{ branch_id: string; active: boolean; hours: Hours }>('SELECT branch_id, active, hours FROM work_calendar WHERE company_id=$1', [companyId])).rows
  const company = rows.find(r => !r.branch_id)
  if (!company?.active) return { active: false, company: company?.hours ?? USUAL_HOURS, branches: new Map(), holidays: [] }
  const holidays = (await tx.query<Holiday>(`SELECT name, from_date::text AS "from", to_date::text AS "to", branch_id AS "branchId" FROM work_holiday WHERE company_id=$1`, [companyId])).rows
  return { active: true, company: company.hours, branches: new Map(rows.filter(r => r.branch_id).map(r => [r.branch_id, r.hours])), holidays }
}

/** The calendar a document of this branch follows; null while the company counts every hour. */
export const calendarFor = (c: Calendars, branchId: string): Calendar | null =>
  c.active ? { hours: c.branches.get(branchId) ?? c.company, holidays: c.holidays.filter(h => !h.branchId || h.branchId === branchId) } : null

/** A moment in words, in UAE time: "Tue 23 Dec, 14:30". */
export const dubai = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
