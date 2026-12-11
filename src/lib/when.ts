/* History times in the company's own local time (Asia/Dubai), the same in English and Arabic: a step taken at 06:24 UTC
 * reads 10:24 on both screens, never the browser's or the server's clock (retest, Arabic item 6). */
import { getLang } from './i18n'
import { fmtDate } from './util'

export const COMPANY_TZ = 'Asia/Dubai'

/** The calendar day of a moment in the company's time zone, as YYYY-MM-DD. */
export function companyDay(at: string | number | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: COMPANY_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}
/** The clock time of a moment in the company's time zone, 24-hour: "10:24". */
export function companyTime(at: string | number | Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: COMPANY_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at))
}
/** "11 Dec 2026, 10:24" (or "11 Dec, 10:24" without the year) in Dubai time; Arabic screens get the Arabic month and comma. */
export function companyWhen(at: string | number | Date, opts: { year?: boolean } = {}): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return String(at ?? '')
  const day = fmtDate(companyDay(d))
  const shown = opts.year === false ? day.replace(/\s+\d{4}$/, '') : day
  return `${shown}${getLang() === 'ar' ? '، ' : ', '}${companyTime(d)}`
}
