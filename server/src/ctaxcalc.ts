/* Corporate tax depth (report step 8, 21 Dec): the rules worked out without the database, so each can be tested alone.
   The route (routes/ctax.ts) reads the ledger and the settings and hands the figures here.

   Sources (see reports/ct-audit/ct-audit.md):
   - Tax Period = the Financial Year (CTL Art. 57); a first Financial Year may run 6 to 18 months (FTA clarification CTP003).
   - Return and payment: within nine months of the end of the Tax Period (CTL Art. 48, 53).
   - Small Business Relief: revenue of AED 3m or less in the period and every earlier Tax Period (CTL Art. 21, MD 73 of 2023),
     for Tax Periods ending on or before 31 December 2029 (MD 131 of 2026, which replaced the 2026 end date); not for a
     Qualifying Free Zone Person or a member of an MNE group; no loss used or accrued in an SBR period (SBR guide 3.2.2).
   - Losses: used up to 75% of the period's taxable income before relief, earlier losses first (CTL Art. 37). */
import { D, r2, type Decimal } from './money.js'

export const THRESHOLD = D(375000), RATE = D('0.09'), SBR_REVENUE = D(3000000)
/** MD 131 of 2026: SBR for Tax Periods ending on or before this day (was 31 Dec 2026 under MD 73 of 2023). */
export const SBR_LAST_END = '2029-12-31'
/** The first Tax Periods are Financial Years starting on or after 1 June 2023. */
export const CT_START = '2023-06-01'
/** Checks for the accountant (shown, not worked out): CTL Art. 30 (interest), Returns guide 16.1 and 16.2 (related parties,
 *  connected persons). */
export const CHECKS = { interest: D(12000000), rpTotal: D(40000000), rpCategory: D(4000000), connected: D(500000) }

export interface CtProfile { fyStartMonth: number; firstFrom: string | null; firstTo: string | null; ctTrn: string; mneMember: boolean; qfzp: boolean }
export const blankProfile: CtProfile = { fyStartMonth: 1, firstFrom: null, firstTo: null, ctTrn: '', mneMember: false, qfzp: false }
export interface Period { from: string; end: string; key: string; first: boolean }

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const dt = (iso: string) => new Date(`${iso}T00:00:00Z`)
export const addDays = (iso: string, n: number) => { const d = dt(iso); d.setUTCDate(d.getUTCDate() + n); return ymd(d) }
/** The same day n months later (the 1st stays the 1st; used for period starts). */
export const addMonths = (iso: string, n: number) => { const d = dt(iso); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return ymd(d) }
/** The last day of the month that is n months after the month of iso. */
export const endOfMonthAfter = (iso: string, n: number) => ymd(new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + n + 1, 0)))

/** Return and payment are due by the last day of the ninth month after the period ends (31 Dec 2026 → 30 Sep 2027,
 *  31 Mar 2027 → 31 Dec 2027). */
export const dueDate = (end: string) => endOfMonthAfter(end, 9)

/** Settings (ct_settings) are keyed by a year. For a January year start it is the calendar year, as before. For any other
 *  start, and for a first period, the key is the year the period ENDS in (FY Apr 2026 – Mar 2027 is "2027"), so each
 *  period has one key and a 12-month year never shares one with the next. */
export function periodFor(pr: CtProfile, date: string): Period {
  if (pr.firstFrom && pr.firstTo && date >= pr.firstFrom && date <= pr.firstTo) return { from: pr.firstFrom, end: pr.firstTo, key: pr.firstTo.slice(0, 4), first: true }
  const m = pr.fyStartMonth, y = Number(date.slice(0, 4)), mo = Number(date.slice(5, 7))
  const from = `${mo >= m ? y : y - 1}-${String(m).padStart(2, '0')}-01`
  const end = addDays(addMonths(from, 12), -1)
  return { from, end, key: end.slice(0, 4), first: false }
}
/** The period whose key is this year: the first period when it ends that year, else the 12 months ending that year. */
export function periodByKey(pr: CtProfile, key: string): Period {
  if (pr.firstTo && pr.firstTo.slice(0, 4) === key) return periodFor(pr, pr.firstTo)
  const endMonth = pr.fyStartMonth === 1 ? 12 : pr.fyStartMonth - 1
  return periodFor(pr, `${key}-${String(endMonth).padStart(2, '0')}-01`)
}
/** Is the date before the company's first tax period (when one is set)? Such dates have no tax period here. */
export const beforeFirst = (pr: CtProfile, date: string) => !!pr.firstFrom && date < pr.firstFrom
/** A Tax Period at all: starts on or after 1 June 2023 (and is not before the first period). */
export const isTaxPeriod = (pr: CtProfile, p: Period) => p.from >= CT_START && !beforeFirst(pr, p.from)
/** The Tax Period before this one, or null when there is none (before 1 June 2023, or before the first period). */
export function prevPeriod(pr: CtProfile, p: Period): Period | null {
  if (p.first) return null
  const q = periodFor(pr, addDays(p.from, -1))
  return isTaxPeriod(pr, q) ? q : null
}
/** Every tax period up to the one holding the date, oldest first (the period picker on the screen). */
export function periodsUpTo(pr: CtProfile, date: string): Period[] {
  if (beforeFirst(pr, date)) return []
  const out = [periodFor(pr, date)]
  for (let q = prevPeriod(pr, out[0]!); q; q = prevPeriod(pr, q)) out.unshift(q)
  return out
}
/** A first period's checks: 6 to 18 months, starting on or after 1 June 2023, ending the day before a financial year starts. */
export function firstPeriodProblem(pr: CtProfile): string | null {
  if (!pr.firstFrom && !pr.firstTo) return null
  if (!pr.firstFrom || !pr.firstTo) return 'Give both the start and the end of the first tax period, or neither.'
  if (pr.firstFrom < CT_START) return 'A first tax period starts on or after 1 June 2023.'
  const next = addDays(pr.firstTo, 1)
  if (next <= pr.firstFrom) return 'The first tax period must end after it starts.'
  if (next < addMonths(pr.firstFrom, 6) || next > addMonths(pr.firstFrom, 18)) return 'A first tax period runs between 6 and 18 months.'
  if (next.slice(8) !== '01' || Number(next.slice(5, 7)) !== pr.fyStartMonth) return 'The first tax period must end the day before a financial year starts (the month the financial year starts in).'
  return null
}

export interface EarlierRevenue { end: string; revenue: Decimal; source: 'ledger' | 'typed' }
export type SbrReason = { code: 'qfzp' } | { code: 'mne' } | { code: 'revenue'; revenue: string } | { code: 'prior'; periods: { end: string; revenue: string; source: 'ledger' | 'typed' }[] }
  | { code: 'ends-after-2029' } | { code: 'starts-before-ct' }
/** Small Business Relief: available, or every reason it is not. */
export function sbrCheck(pr: CtProfile, p: Period, periodRevenue: Decimal, earlier: EarlierRevenue[]): { eligible: boolean; reasons: SbrReason[] } {
  const reasons: SbrReason[] = []
  if (pr.qfzp) reasons.push({ code: 'qfzp' })
  if (pr.mneMember) reasons.push({ code: 'mne' })
  if (p.end > SBR_LAST_END) reasons.push({ code: 'ends-after-2029' })
  if (p.from < CT_START) reasons.push({ code: 'starts-before-ct' })
  if (periodRevenue.gt(SBR_REVENUE)) reasons.push({ code: 'revenue', revenue: r2(periodRevenue).toFixed(2) })
  const over = earlier.filter(e => e.end < p.from && e.revenue.gt(SBR_REVENUE)).sort((a, b) => a.end.localeCompare(b.end))
  if (over.length) reasons.push({ code: 'prior', periods: over.map(e => ({ end: e.end, revenue: r2(e.revenue).toFixed(2), source: e.source })) })
  return { eligible: reasons.length === 0, reasons }
}

/** Finance's adjustments for one period (ct_settings), as decimals. Missing lines are 0. */
export interface Adjust { entertainment: Decimal; fines: Decimal; exemptIncome: Decimal; donations: Decimal; nonBusiness: Decimal; otherNd: Decimal
  exemptUaeDiv: Decimal; exemptParticipation: Decimal; exemptOther: Decimal }
export interface Ledger { revenue: Decimal; expenses: Decimal; taxBooked: Decimal }
/** One period's computation. bf: losses brought forward into it; sbr: relief elected AND available; qfzp: a free zone
 *  person, whose tax PROfix does not work out. */
export function computePeriod(l: Ledger, a: Adjust, bf: Decimal, sbr: boolean, qfzp: boolean) {
  const max = (x: Decimal, y: Decimal) => (x.gt(y) ? x : y), min = (x: Decimal, y: Decimal) => (x.lt(y) ? x : y)
  const revenue = r2(l.revenue), taxBooked = r2(l.taxBooked)
  const profit = r2(revenue.minus(l.expenses).plus(taxBooked)) // accounting profit before corporate tax
  const entertainment = r2(a.entertainment.mul('0.5')) // 50% of entertainment is not deductible (Art. 32)
  const exemptSplit = { uaeDividends: r2(a.exemptUaeDiv), participation: r2(a.exemptParticipation), other: r2(a.exemptOther.plus(a.exemptIncome)) }
  const exempt = r2(a.exemptIncome.plus(a.exemptUaeDiv).plus(a.exemptParticipation).plus(a.exemptOther))
  const adjusted = r2(profit.plus(entertainment).plus(a.fines).plus(a.donations).plus(a.nonBusiness).plus(a.otherNd).minus(exempt))
  // an SBR period uses no loss and accrues none; the losses carry past it to the next period (SBR guide 3.2.2, Example 10)
  const lossUsed = sbr ? D(0) : r2(min(bf, max(D(0), adjusted).mul('0.75')))
  const lossIncurred = sbr ? D(0) : r2(max(D(0), adjusted.neg()))
  const lossCarried = r2(bf.plus(lossIncurred).minus(lossUsed))
  const taxable = r2(max(D(0), adjusted.minus(lossUsed)))
  const tax = sbr || qfzp ? D(0) : r2(max(D(0), taxable.minus(THRESHOLD)).mul(RATE))
  return { revenue, profit, taxBooked, entertainment, fines: r2(a.fines), donations: r2(a.donations), nonBusiness: r2(a.nonBusiness), otherNd: r2(a.otherNd), exempt, exemptSplit,
    adjusted, lossBf: r2(bf), lossUsed, lossIncurred, lossCarried, taxable, zeroBand: min(taxable, THRESHOLD), ninePct: max(D(0), taxable.minus(THRESHOLD)), tax, taxComputed: !qfzp }
}

/** Whole dirhams for the return (Returns guide 6.1), half up. */
export const whole = (v: Decimal) => D(v).toDecimalPlaces(0).toFixed(0)
