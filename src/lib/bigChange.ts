/* A rise on the period before, as the change badges show it (percentages, 27 Dec).
 *
 * The change is worked out as before: (now − before) ÷ before. Only its look changes when it is very large: a rise of ten
 * times or more (+1,000% and up, usually because the period before was tiny) reads as a multiple, "42×", which says the same
 * thing at a glance where "+4081%" looks like an error. The exact percentage is kept for the tooltip, so it can still be
 * read. Falls, and rises under +1,000%, are shown exactly as they always were.
 */
import { tf } from './i18n'

/** From this rise (a fraction: 10 = +1,000%) a change is shown as a multiple of the period before. */
export const MULTIPLE_FROM = 10

/** How many times the period before the figure now is, rounded, when the rise is large enough to show that way; else null. */
export function riseMultiple(change: number | null | undefined): number | null {
  if (change == null || !Number.isFinite(change) || change < MULTIPLE_FROM) return null
  return Math.round(1 + change)
}

/** "42×" (Arabic "42 ضعفًا"): the figure is about 42 times the one before. */
export const multipleText = (n: number) => tf('{n}×', { n: n.toLocaleString('en-US') })
