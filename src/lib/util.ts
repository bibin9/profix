import { smallS } from './brand'
import { getLang, t } from './i18n'
export const pad = (n: number, w = 2) => String(n).padStart(w, '0')
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`
}
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number)
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000)
}
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// Arabic screens show Arabic month names, in the same day-month-year order (review, Arabic section)
const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
export const monthName = (i: number) => (getLang() === 'ar' ? MONTHS_AR : MONTHS_EN)[i]
/** '2026-12' as a short month label in the reader's language: 'Dec 26' or 'ديسمبر 26'. */
export const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${monthName(Number(m) - 1)} ${y.slice(2)}` }
/** Round 4 (C4): a month with its full year, "Dec 2026", where "Dec 26" could be read as the 26th of December. */
export const monthYear = (ym: string) => { const [y, m] = ym.split('-'); return `${monthName(Number(m) - 1)} ${y}` }
/** A chart's month tick: the month alone, with the year ("Jan '26") on the first tick and on every January. */
export const monthTick = (ym: string, first = false) => { const [y, m] = ym.split('-'); return first || m === '01' ? `${monthName(Number(m) - 1)} \u2019${y.slice(2)}` : monthName(Number(m) - 1) }
/** A month in full in a sentence: "December 2026", or its Arabic name on an Arabic screen. */
export const monthInFull = (ym: string) => getLang() === 'ar' ? monthYear(ym) : new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export function fmtDate(iso?: string): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-').map(Number)
  return `${pad(d)} ${monthName(m - 1)} ${y}`
}
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** The same style inside a message or letter to a customer, which stays in its own language whatever the screen is in: 25 Nov 2026. */
export function letterDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return y && m && d ? `${pad(d)} ${EN_MONTHS[m - 1]} ${y}` : iso
}
/** A period in the app's one date style (UX review 11 Dec, problem 14): "12 Nov – 11 Dec 2026", the year once when both ends share it. */
export function fmtRange(from?: string, to?: string): string {
  if (!from || !to) return `${fmtDate(from)} – ${fmtDate(to)}`
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${fmtDate(from)} – ${fmtDate(to)}`
  return `${fmtDate(from).replace(/ \d{4}$/, '')} – ${fmtDate(to)}`
}
/** "New …" for a document or record, in one style everywhere (review 11 Dec, batch 6): sentence case in English
 *  ("Stock Transfer" → "New stock transfer"); in Arabic the verb comes first and agrees with any noun ("إنشاء أمر بيع"),
 *  where "جديد" before the noun read backwards. */
export function newLabel(label: string): string {
  return getLang() === 'ar' ? `${t('Create new')} ${t(label)}` : `${t('New')} ${lowerWords(t(label))}`
}
/** Menu text in sentence case (UX review 11 Dec, problem 14): "Sales Order" → "sales order" after a verb, so the menu reads
 *  "New sales order". Words in capitals (LPO, VAT, LC) and words in other scripts stay as they are. */
export function lowerWords(label: string): string {
  return label.replace(/\b([A-Z])([a-z]+)\b/g, (_, a: string, b: string) => a.toLowerCase() + b)
}
export function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number)
  return `${d} ${monthName(m - 1)}`
}
const aedFmt = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const aed0 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const qtyFmt = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 2 })
let CUR = 'AED'
/** The company's currency code, set from its country pack. */
export const setCurrencyCode = (c: string) => { CUR = c }
export const currencyCode = () => CUR
export const fmtAED = (v: number) => `${CUR} ${aedFmt.format(round2(v))}`
export const fmtAEDShort = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1_000_000) return `${CUR} ${(v / 1_000_000).toFixed(2)}M`
  if (a >= 10_000) return `${CUR} ${(v / 1000).toFixed(1)}K`
  return `${CUR} ${aed0.format(v)}`
}
export const fmtNum = (v: number) => aedFmt.format(round2(v))
/** Round 15 (UX-20261215-02): a unit rate (an average cost, a unit cost or a price per unit) is not money to the fils.
 *  It shows at least 2 and up to 4 decimals, the same 4 decimals unit prices are kept to (round4), so 0.024 a sheet
 *  reads 0.024, not 0.02, and 3 reads 3.00. A rate too small for 4 decimals (under 0.00005) keeps 2 significant
 *  figures, so it never reads as zero. Values (quantity × rate) are still worked out from the full rate and rounded
 *  to the fils once, as before. */
const rateFmt = new Intl.NumberFormat('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
const rateTiny = new Intl.NumberFormat('en-AE', { maximumSignificantDigits: 2 })
export const fmtRateNum = (v: number) => (v !== 0 && Math.abs(v) < 0.00005 ? rateTiny.format(v) : rateFmt.format(round4(v)))
export const fmtRate = (v: number) => `${CUR} ${fmtRateNum(v)}`
/** A unit rate as a number for a spreadsheet or CSV: the full rate to 6 decimals (a number, not text). */
export const rateOut = (v: number) => Math.round((v + Number.EPSILON) * 1e6) / 1e6
export const fmtQty = (v: number) => qtyFmt.format(v)
export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
/** Unit prices and costs keep 4 decimals, so a box of 24 at 200 is exactly 200 again on the document. */
export const round4 = (v: number) => Math.round((v + Number.EPSILON) * 10000) / 10000
const issued = new Set<string>()
export function uid(prefix = 'id'): string {
  // the sample data makes thousands of ids in the same millisecond: draw again on the rare repeat, so two records never share one
  let id: string
  do id = `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`; while (issued.has(id))
  issued.add(id)
  return id
}
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function csvEscape(v: unknown): string {
  let s = v == null ? '' : String(v)
  // text that a spreadsheet would run as a formula (=, +, -, @, tab or carriage return first, also after spaces) is kept as
  // text with a leading apostrophe; real numbers, such as -12.50, stay numbers (security review S02)
  if (typeof v === 'string' && /^[\s]*[=+\-@\t\r]/.test(s) && !/^\s*[+-]?\d+(\.\d+)?\s*$/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([type.startsWith('text/html') ? smallS(text) : text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
/** Words long enough (a customer's, supplier's or item's full name) to need a second line in a list or a wide place on a form. */
export const isLongName = (v: unknown): boolean => typeof v === 'string' && v.length > 32 && v.trim().includes(' ')
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
/** Compact axis label: AED 140K, AED 1.2M. */
export const fmtAxis = (v: number) => {
  const a = Math.abs(v)
  if (a >= 1e6) return `AED ${+(v / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `AED ${+(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`
  return `AED ${Math.round(v)}`
}

/** The last n months as YYYY-MM, oldest first, ending with this month (for small trend lines). */
export const lastMonths = (n: number): string[] => {
  const d = new Date(today() + 'T00:00:00Z'), out: string[] = []
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7))
  return out
}

/** A form that opens above the row or card it was opened from: bring it into view. */
export const showForm = (testid: string) => { requestAnimationFrame(() => document.querySelector(`[data-testid="${testid}"]`)?.scrollIntoView({ block: 'center' })) }

/** What the browser tab says: the open company, or only the product when none is open (the same words as index.html). */
export const tabTitle = (company?: string) => (company?.trim() ? `${company.trim()} · PROfixs` : 'PROfixs · Business ERP')
