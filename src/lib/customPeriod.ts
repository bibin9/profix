// Client 31 Dec: "Custom field for report date range". A dashboard that keeps its period by name ('ytd', '30d') keeps a
// custom one the same way, with its two dates in the name: 'custom:2026-01-01:2026-03-31'.
export type CustomPeriod = `custom:${string}`
const SHAPE = /^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/
const real = (s: string) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s }
export const customPeriod = (from: string, to: string): CustomPeriod => from <= to ? `custom:${from}:${to}` : `custom:${to}:${from}`
/** The two dates of a custom period; undefined for a named one, or for dates that do not exist. */
export function customDates(p: string | undefined): { from: string; to: string } | undefined {
  const m = SHAPE.exec(p ?? '')
  return m && real(m[1]!) && real(m[2]!) && m[1]! <= m[2]! ? { from: m[1]!, to: m[2]! } : undefined
}
export const isCustomPeriod = (p: string | undefined): p is CustomPeriod => !!customDates(p)
/** Is this day inside the dates chosen? An empty end is open. */
export const inSpan = (d: string, from: string, to: string) => (!from || d >= from) && (!to || d <= to)
