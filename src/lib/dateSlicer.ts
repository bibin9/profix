import type { Data } from './types'
import { addDays, daysBetween } from './util'

/** What the date slider works on: the days it spans, and the two ends picked (the same day twice for an "As of" date). */
export interface Span { min: string; max: string }
export interface Picked { from: string; to: string }
export type Part = 'from' | 'to' | 'both'

const YEARS_BACK = 10
const spans = new WeakMap<Data, string>()

/** The first day the slider reaches back to: 1 January of the year of the oldest document, at most ten years ago. */
export function firstDay(d: Data, today: string): string {
  let first = spans.get(d) ?? ''
  if (!first) {
    first = today
    for (const list of [d.invoices, d.bills, d.salesOrders, d.pos, d.payments, d.journals]) for (const x of list ?? []) if (x.date && x.date < first) first = x.date
    spans.set(d, first)
  }
  const year = Number(today.slice(0, 4))
  // a company with this year's documents only can still look back over last year
  return `${Math.max(year - YEARS_BACK, Math.min(year - 1, Number(first.slice(0, 4))))}-01-01`
}

/** The span always holds what is picked, so a date typed outside it still has a handle to drag. */
export function spanFor(min: string, max: string, p: Picked): Span {
  const days = [min, max, p.from, p.to].filter(Boolean).sort()
  return { min: days[0]!, max: days[days.length - 1]! }
}

/** An empty end is open: it sits at that end of the slider. Dates typed the wrong way round are read in order. */
export function ends(p: Picked, s: Span): Picked {
  const from = p.from || s.min, to = p.to || s.max
  return from <= to ? { from, to } : { from: to, to: from }
}

export const share = (day: string, s: Span) => { const all = daysBetween(s.min, s.max); return all ? daysBetween(s.min, day) / all : 0 }
export const dayAt = (at: number, s: Span) => addDays(s.min, Math.round(Math.min(1, Math.max(0, at)) * daysBetween(s.min, s.max)))
const clamp = (day: string, lo: string, hi: string) => (day < lo ? lo : day > hi ? hi : day)

/** Moves one end, or the whole range without changing its length, by a number of days; an end never passes the other. */
export function move(p: Picked, part: Part, days: number, s: Span): Picked {
  if (part === 'from') return { ...p, from: clamp(addDays(p.from, days), s.min, p.to) }
  if (part === 'to') return { ...p, to: clamp(addDays(p.to, days), p.from, s.max) }
  const n = Math.min(Math.max(days, daysBetween(p.from, s.min)), daysBetween(p.to, s.max))
  return { from: addDays(p.from, n), to: addDays(p.to, n) }
}

/** The same day one month on or back; the 31st goes to the last day of a shorter month. */
export function monthStep(day: string, n: number): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate()
  return daysBetween(day, new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10))
}
