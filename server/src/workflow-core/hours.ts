import { z } from 'zod'

/* Workflow core: working hours and holidays. How much working time lies between two moments, and when a number of working
   hours has passed. No calendar (null) means that every hour counts. A place without summer time is assumed: a day is always
   24 hours, and `offsetHours` says how far its clock is ahead of UTC (4, the UAE, when left out). */

const DAY = 86_400_000, HOUR = 3600_000, UAE = 4
const ahead = (cal: Calendar) => (cal.offsetHours ?? UAE) * HOUR
/** No approval waits longer than this; it also ends the search when a calendar leaves no time to work. */
const MOST_DAYS = 800

const TimeZ = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'Give the time as hours and minutes, for example 09:00.')
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
/** One day's hours, or null for a day off. */
const DayZ = z.object({ from: TimeZ, to: TimeZ }).strict().refine(d => minutes(d.to) > minutes(d.from), 'A working day must end after it starts.').nullable()
/** Seven days, Sunday first. */
export const HoursZ = z.array(DayZ).length(7).refine(h => h.some(Boolean), 'Choose at least one working day.')
export type Hours = z.infer<typeof HoursZ>
/** A usual week to start from: Monday to Friday. */
export const USUAL_HOURS: Hours = [null, ...Array.from({ length: 5 }, () => ({ from: '09:00', to: '18:00' })), null]

/** Days off, both ends included, as 2026-12-31. */
export interface Holiday { name: string; from: string; to: string }
export interface Calendar { hours: Hours; holidays: Holiday[]; offsetHours?: number }

/** The working time of the day `n` days after 1970 on the calendar's own clock, as moments; null on a day off or a holiday. */
function dayAt(cal: Calendar, n: number): [number, number] | null {
  const date = new Date(n * DAY), h = cal.hours[date.getUTCDay()], iso = date.toISOString().slice(0, 10)
  if (!h || cal.holidays.some(x => x.from <= iso && iso <= x.to)) return null
  const start = n * DAY - ahead(cal)
  return [start + minutes(h.from) * 60_000, start + minutes(h.to) * 60_000]
}
/** How many hours one working day has. */
export const dayHours = (d: { from: string; to: string }) => (minutes(d.to) - minutes(d.from)) / 60
const dayOf = (cal: Calendar, at: number) => Math.floor((at + ahead(cal)) / DAY)

/** Working time between two moments, in milliseconds. */
export function workedMs(cal: Calendar | null, from: Date, to: Date): number {
  if (!cal) return Math.max(0, +to - +from)
  let sum = 0
  for (let n = dayOf(cal, +from), last = Math.min(dayOf(cal, +to), n + MOST_DAYS); n <= last; n++) {
    const d = dayAt(cal, n)
    if (d) sum += Math.max(0, Math.min(d[1], +to) - Math.max(d[0], +from))
  }
  return sum
}

/** The moment when `ms` of working time has passed. Null when the calendar never gets there. */
export function workedUntil(cal: Calendar | null, from: Date, ms: number): Date | null {
  if (!cal) return new Date(+from + ms)
  let left = ms
  for (let n = dayOf(cal, +from), last = n + MOST_DAYS; n <= last; n++) {
    const d = dayAt(cal, n), start = d ? Math.max(d[0], +from) : 0
    if (!d || start >= d[1]) continue
    if (d[1] - start >= left) return new Date(start + left)
    left -= d[1] - start
  }
  return null
}
