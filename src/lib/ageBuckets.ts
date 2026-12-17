import { ls } from './tenants'

/**
 * Client notes 17 Dec (4.1): ageing buckets the user chooses. A bucket set is the list of day limits, such as 30, 60, 90:
 * that gives Current (or Not due and Due today on payables), 1–30, 31–60, 61–90 and Over 90 days. The standard set stays
 * 30, 60, 90, so every report reads exactly as before until the user picks another.
 */
export const STD_BOUNDS = [30, 60, 90]
export const AGE_PRESETS: { id: string; label: string; bounds: number[] }[] = [
  { id: '30,60,90', label: '30 / 60 / 90 days (standard)', bounds: [30, 60, 90] },
  { id: '30,60,90,120', label: '30 / 60 / 90 / 120 days', bounds: [30, 60, 90, 120] },
  { id: '15,30,45,60,90', label: '15 / 30 / 45 / 60 / 90 days', bounds: [15, 30, 45, 60, 90] },
  { id: '30,60,90,120,180,365', label: '30 / 60 / 90 / 120 / 180 / 365 days', bounds: [30, 60, 90, 120, 180, 365] },
]
export const MAX_BUCKETS = 10
export const MAX_DAYS = 3650

/** Reads typed limits ("15, 30, 45" or "15 30 45"): whole days, rising, at most ten, each from 1 to 3,650. */
export function parseBounds(text: string): { bounds: number[] } | { error: string } {
  const parts = text.split(/[\s,/;]+/).filter(Boolean)
  if (!parts.length) return { error: 'Type at least one number of days, such as 30, 60, 90.' }
  const nums = parts.map(Number)
  if (nums.some(n => !Number.isInteger(n) || n < 1 || n > MAX_DAYS)) return { error: `Each limit is a whole number of days from 1 to ${MAX_DAYS.toLocaleString()}.` }
  for (let i = 1; i < nums.length; i++) if (nums[i] <= nums[i - 1]) return { error: 'Type the limits from smallest to largest, each one larger than the last.' }
  if (nums.length > MAX_BUCKETS) return { error: `At most ${MAX_BUCKETS} limits.` }
  return { bounds: nums }
}
export const boundsKey = (b: number[]) => b.join(',')
/** The bounds kept in a filter or a saved view; anything unreadable falls back to the standard set. */
export function boundsOf(key: string | undefined | null): number[] {
  if (!key) return STD_BOUNDS
  const p = parseBounds(key)
  return 'bounds' in p ? p.bounds : STD_BOUNDS
}
export const isStd = (key: string | undefined | null) => boundsKey(boundsOf(key)) === boundsKey(STD_BOUNDS)
export const presetLabel = (key: string | undefined | null) => AGE_PRESETS.find(p => p.id === boundsKey(boundsOf(key)))?.label.replace(' (standard)', '') ?? `${boundsOf(key).join(' / ')} days`

/** The overdue bands for these limits: 1–30 days, 31–60 days, …, Over 90 days. */
export function overdueLabels(bounds: number[]): string[] {
  const out: string[] = []
  let lo = 1
  for (const b of bounds) { out.push(`${lo}–${b} days`); lo = b + 1 }
  out.push(`Over ${bounds[bounds.length - 1]} days`)
  return out
}
/** Which overdue band a number of days past due falls in (1 or more days); 0-based. */
export function overdueIndex(late: number, bounds: number[]): number {
  const i = bounds.findIndex(b => late <= b)
  return i < 0 ? bounds.length : i
}

/** The user's last choice for a report (receivables or payables), kept in this browser for the next visit. */
export const lastBounds = (report: 'ar' | 'ap') => ls.get(`qanat.ageBuckets.${report}`) || undefined
export const keepBounds = (report: 'ar' | 'ap', key: string) => { if (isStd(key)) ls.remove(`qanat.ageBuckets.${report}`); else ls.set(`qanat.ageBuckets.${report}`, key) }
