import { z } from 'zod'
import type { Tx } from '../db.js'

/* Workflow Studio 2D: working hours and holidays. The hours of an approval (when to remind, when it is late) are counted
   only while the document's branch is at work. A company that has not switched this on counts every hour, as before.
   PROfix keeps UAE time everywhere, which has no summer time, so a day is always 24 hours from 20:00 UTC. */

const DAY = 86_400_000, UAE = 4 * 3600_000
/** No approval waits longer than this; it also ends the search when a calendar leaves no time to work. */
const MOST_DAYS = 800

const TimeZ = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'Give the time as hours and minutes, for example 09:00.')
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
/** One day's hours, or null for a day off. */
const DayZ = z.object({ from: TimeZ, to: TimeZ }).strict().refine(d => minutes(d.to) > minutes(d.from), 'A working day must end after it starts.').nullable()
/** Seven days, Sunday first. */
export const HoursZ = z.array(DayZ).length(7).refine(h => h.some(Boolean), 'Choose at least one working day.')
export type Hours = z.infer<typeof HoursZ>
/** What the screen starts with: Monday to Friday, as PROfix counts leave days. */
export const USUAL_HOURS: Hours = [null, ...Array.from({ length: 5 }, () => ({ from: '09:00', to: '18:00' })), null]

export interface Holiday { name: string; from: string; to: string; branchId: string | null }
export interface Calendar { hours: Hours; holidays: Holiday[] }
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

/** The working time of the day `n` days after 1970 in the UAE, as moments; null on a day off or a holiday. */
function dayAt(cal: Calendar, n: number): [number, number] | null {
  const date = new Date(n * DAY), h = cal.hours[date.getUTCDay()], iso = date.toISOString().slice(0, 10)
  if (!h || cal.holidays.some(x => x.from <= iso && iso <= x.to)) return null
  const start = n * DAY - UAE
  return [start + minutes(h.from) * 60_000, start + minutes(h.to) * 60_000]
}
/** How many hours one working day has. */
export const dayHours = (d: { from: string; to: string }) => (minutes(d.to) - minutes(d.from)) / 60
const dayOf = (at: number) => Math.floor((at + UAE) / DAY)

/** Working time between two moments, in milliseconds. */
export function workedMs(cal: Calendar | null, from: Date, to: Date): number {
  if (!cal) return Math.max(0, +to - +from)
  let sum = 0
  for (let n = dayOf(+from), last = Math.min(dayOf(+to), n + MOST_DAYS); n <= last; n++) {
    const d = dayAt(cal, n)
    if (d) sum += Math.max(0, Math.min(d[1], +to) - Math.max(d[0], +from))
  }
  return sum
}

/** The moment when `ms` of working time has passed. Null when the calendar never gets there. */
export function workedUntil(cal: Calendar | null, from: Date, ms: number): Date | null {
  if (!cal) return new Date(+from + ms)
  let left = ms
  for (let n = dayOf(+from), last = n + MOST_DAYS; n <= last; n++) {
    const d = dayAt(cal, n), start = d ? Math.max(d[0], +from) : 0
    if (!d || start >= d[1]) continue
    if (d[1] - start >= left) return new Date(start + left)
    left -= d[1] - start
  }
  return null
}

/** A moment in words, in UAE time: "Tue 23 Dec, 14:30". */
export const dubai = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
