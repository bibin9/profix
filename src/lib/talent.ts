/* HR depth: recruitment (job openings and an applicant pipeline that ends in a new employee) and appraisals (a review
   cycle with weighted goals, a self review, a manager review, a final rating and a suggested pay rise). Ideas follow
   ERPNext's Job Opening, Job Applicant, Job Offer, Appraisal Cycle and Appraisal; the code is our own. */
import type { Data, Employee } from './types'
import { PostingError, nextNo } from './engine'
import { audit } from './approvals'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ---------------- recruitment ---------------- */
export type OpeningStatus = 'Open' | 'On hold' | 'Filled' | 'Closed'
export interface JobOpening {
  id: string; no: string; title: string; department: string; branchId: string; positions: number
  /** Monthly package range (basic + allowances) the role can pay. */
  payMin: number; payMax: number; minYears: number; skills: string[]; description: string
  status: OpeningStatus; opened: string; by: string; /** server books: the version Edit saves over */ rev?: string
}
export const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected'] as const
export type ApplicantStage = typeof STAGES[number]
export const SOURCES = ['Referral', 'LinkedIn', 'Job board', 'Walk-in', 'Agency'] as const
export interface Applicant {
  id: string; jobId: string; name: string; nationality: string; email: string; phone: string; source: typeof SOURCES[number]
  applied: string; years: number; skills: string[]; expected: number; stage: ApplicantStage
  interview?: { date: string; with: string; score?: number; note?: string }
  offer?: { basic: number; housing: number; transport: number; joinDate: string; sentOn: string }
  rejectReason?: string; empId?: string; rev?: string
}
export const openings = (d: Data) => d.jobOpenings ?? []
export const applicants = (d: Data) => d.applicants ?? []
export const hiredFor = (d: Data, jobId: string) => applicants(d).filter(a => a.jobId === jobId && a.stage === 'Hired').length
const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

export function addOpening(d: Data, p: Omit<JobOpening, 'id' | 'no' | 'status' | 'opened' | 'by'> & { opened?: string }, by: string): JobOpening {
  if (!p.title.trim()) fail('Enter the job title.')
  if (!d.branches.some(b => b.id === p.branchId)) fail('Choose the branch.')
  if (!(p.positions >= 1)) fail('Hire at least one person.')
  if (!(p.payMax > 0) || p.payMin > p.payMax) fail('Enter the pay range: the most must be above zero and not below the least.')
  const o: JobOpening = { ...p, title: p.title.trim(), skills: p.skills.map(s => s.trim()).filter(Boolean), id: uid('job'), no: nextNo(d, 'JOB'), status: 'Open', opened: p.opened ?? today(), by }
  ;(d.jobOpenings ??= []).push(o)
  audit(d, by, o.id, o.no, 'Job opening created', `${o.title}, ${o.positions} position${o.positions > 1 ? 's' : ''}`)
  return o
}
export function setOpeningStatus(d: Data, id: string, status: OpeningStatus, by: string) {
  const o = openings(d).find(x => x.id === id) ?? fail('Opening not found.')
  if (status === 'Filled' && hiredFor(d, id) < o.positions) fail('It is filled once everyone is hired. Close it instead to stop hiring.')
  o.status = status
  audit(d, by, o.id, o.no, status === 'Open' ? 'Reopened' : status)
}

export function addApplicant(d: Data, p: Omit<Applicant, 'id' | 'stage' | 'applied'> & { applied?: string }, by: string): Applicant {
  const o = openings(d).find(x => x.id === p.jobId) ?? fail('Choose the job they applied for.')
  if (o.status !== 'Open') fail(`${o.no} is ${o.status.toLowerCase()}: reopen it to add applicants.`)
  if (!p.name.trim()) fail('Enter the applicant\'s name.')
  if (!p.email.trim() && !p.phone.trim()) fail('Enter an email or a phone number.')
  if (!emailOk(p.email.trim())) fail('That email address does not look right.')
  if (p.email.trim() && applicants(d).some(a => a.jobId === p.jobId && a.email.toLowerCase() === p.email.trim().toLowerCase())) fail(`${p.email} already applied for this job.`)
  const a: Applicant = { ...p, name: p.name.trim(), email: p.email.trim(), phone: p.phone.trim(), skills: p.skills.map(s => s.trim()).filter(Boolean), id: uid('apl'), stage: 'Applied', applied: p.applied ?? today() }
  ;(d.applicants ??= []).push(a)
  audit(d, by, o.id, o.no, 'Applicant added', a.name)
  return a
}
const get = (d: Data, id: string) => applicants(d).find(x => x.id === id) ?? fail('Applicant not found.')
const openingOf = (d: Data, a: Applicant) => openings(d).find(o => o.id === a.jobId) ?? fail('Job opening not found.')
const live = (a: Applicant) => { if (a.stage === 'Hired' || a.stage === 'Rejected') fail(`${a.name} is already ${a.stage.toLowerCase()}.`) }

export function shortlist(d: Data, id: string, by: string) {
  const a = get(d, id); live(a)
  if (a.stage !== 'Applied') fail(`${a.name} is past screening.`)
  a.stage = 'Screening'
  audit(d, by, a.jobId, a.name, 'Shortlisted')
}
export function scheduleInterview(d: Data, id: string, date: string, withWho: string, by: string) {
  const a = get(d, id); live(a)
  if (a.stage !== 'Screening' && a.stage !== 'Interview') fail('Shortlist the applicant before inviting them to an interview.')
  if (!date) fail('Choose the interview date.')
  if (!withWho.trim()) fail('Say who will interview them.')
  a.stage = 'Interview'; a.interview = { date, with: withWho.trim() }
  audit(d, by, a.jobId, a.name, 'Interview booked', `${date} with ${withWho.trim()}`)
}
export function scoreInterview(d: Data, id: string, score: number, note: string, by: string) {
  const a = get(d, id); live(a)
  const iv = a.stage === 'Interview' ? a.interview : undefined
  if (!iv) return fail('Book the interview first.')
  if (!(score >= 1 && score <= 5)) fail('Score the interview from 1 to 5.')
  iv.score = score; iv.note = note.trim()
  audit(d, by, a.jobId, a.name, 'Interview scored', `${score} of 5`)
}
export function makeOffer(d: Data, id: string, p: { basic: number; housing: number; transport: number; joinDate: string }, by: string, on = today()) {
  const a = get(d, id); live(a)
  const o = openingOf(d, a)
  if (a.stage !== 'Interview' || !a.interview?.score) fail('Score the interview before making an offer.')
  if (!(p.basic > 0)) fail('Enter the basic salary.')
  const pkg = round2(p.basic + (p.housing || 0) + (p.transport || 0))
  if (pkg > o.payMax) fail(`The package of AED ${pkg.toFixed(0)} a month is above this job's range (up to AED ${o.payMax.toFixed(0)}). Raise the range on the opening first if it is agreed.`)
  if (!p.joinDate || p.joinDate < on) fail('Choose a joining date from today on.')
  a.stage = 'Offer'; a.offer = { basic: round2(p.basic), housing: round2(p.housing || 0), transport: round2(p.transport || 0), joinDate: p.joinDate, sentOn: on }
  audit(d, by, o.id, o.no, 'Offer made', `${a.name}: AED ${pkg.toFixed(0)} a month, joining ${p.joinDate}`)
}
/** The applicant accepted: they become an employee with the offered pay, joining on the offer date. */
export function hire(d: Data, id: string, by: string): Employee {
  const a = get(d, id); live(a)
  const o = openingOf(d, a)
  const offer = a.stage === 'Offer' ? a.offer : undefined
  if (!offer) return fail('Make an offer before hiring.')
  if (hiredFor(d, o.id) >= o.positions) fail(`All ${o.positions} position${o.positions > 1 ? 's are' : ' is'} already filled.`)
  const n = Math.max(0, ...d.employees.map(e => Number(e.no.replace(/\D/g, '')) || 0)) + 1
  const e: Employee = {
    id: uid('emp'), no: `EMP-${String(n).padStart(3, '0')}`, name: a.name, nationality: a.nationality || 'Not stated', department: o.department, designation: o.title, branchId: o.branchId,
    joinDate: offer.joinDate, status: 'Active', email: a.email, phone: a.phone, basic: offer.basic, housing: offer.housing, transport: offer.transport, other: 0,
    // the visa and Emirates ID are due by the joining date: Visas & Documents shows them until HR records the real dates
    visaExpiry: offer.joinDate, eidExpiry: offer.joinDate, passportExpiry: '', laborCardNo: '', bank: '', iban: '', routingCode: '', leaveBalance: 0, advance: 0,
  }
  d.employees.push(e)
  a.stage = 'Hired'; a.empId = e.id
  if (hiredFor(d, o.id) >= o.positions) {
    o.status = 'Filled'
    for (const x of applicants(d)) if (x.jobId === o.id && x.stage !== 'Hired' && x.stage !== 'Rejected') { x.stage = 'Rejected'; x.rejectReason = 'Position filled' }
  }
  audit(d, by, e.id, e.no, 'Hired', `${e.name} as ${o.title} (${o.no})`)
  return e
}
export function reject(d: Data, id: string, reason: string, by: string) {
  const a = get(d, id); live(a)
  if (!reason.trim()) fail('Give a reason, so the next person reading it knows why.')
  a.stage = 'Rejected'; a.rejectReason = reason.trim()
  audit(d, by, a.jobId, a.name, 'Rejected', reason.trim())
}

/** AI match: how well an applicant fits the opening, from skills, experience and expected pay, with the reasons. */
export function matchScore(o: JobOpening, a: Applicant): { score: number; reasons: string[] } {
  const want = o.skills.map(s => s.toLowerCase())
  const has = new Set(a.skills.map(s => s.toLowerCase()))
  const hit = want.filter(s => has.has(s))
  const skill = want.length ? hit.length / want.length : 1
  const exp = o.minYears ? Math.min(1, a.years / o.minYears) : 1
  const pay = !a.expected || a.expected <= o.payMax ? 1 : Math.max(0, 1 - (a.expected - o.payMax) / o.payMax * 2)
  const score = Math.round(100 * (0.5 * skill + 0.3 * exp + 0.2 * pay))
  const reasons: string[] = []
  reasons.push(want.length ? `${hit.length} of ${want.length} skills${want.length > hit.length ? `; missing ${want.filter(s => !has.has(s)).join(', ')}` : ''}` : 'No skills listed on the opening')
  reasons.push(a.years >= o.minYears ? `${a.years} years' experience (needs ${o.minYears})` : `Only ${a.years} of ${o.minYears} years' experience`)
  if (a.expected) reasons.push(a.expected <= o.payMax ? `Expects AED ${a.expected.toFixed(0)}, within range` : `Expects AED ${a.expected.toFixed(0)}, above the range`)
  return { score, reasons }
}

/* ---------------- appraisals ---------------- */
export interface AppraisalCycle { id: string; no: string; name: string; from: string; to: string; status: 'Open' | 'Closed'; by: string }
export type AppraisalStatus = 'Goals set' | 'Self review' | 'Manager review' | 'Completed'
export interface Goal { title: string; weight: number; self?: number; manager?: number }
export interface Appraisal {
  id: string; cycleId: string; empId: string; reviewer: string; goals: Goal[]; status: AppraisalStatus
  selfNote?: string; managerNote?: string; score?: number; rating?: Rating; increment?: number; appliedOn?: string
}
export type Rating = 'Outstanding' | 'Exceeds expectations' | 'Meets expectations' | 'Needs improvement' | 'Unsatisfactory'
/** Rating bands and the pay rise each suggests. */
export const RATINGS: { from: number; rating: Rating; rise: number }[] = [
  { from: 4.5, rating: 'Outstanding', rise: 8 }, { from: 3.5, rating: 'Exceeds expectations', rise: 5 }, { from: 2.5, rating: 'Meets expectations', rise: 3 },
  { from: 1.5, rating: 'Needs improvement', rise: 0 }, { from: 0, rating: 'Unsatisfactory', rise: 0 },
]
export const ratingFor = (score: number) => RATINGS.find(r => score >= r.from)!
export const cycles = (d: Data) => d.appraisalCycles ?? []
export const appraisals = (d: Data) => d.appraisals ?? []
const weighted = (goals: Goal[], k: 'self' | 'manager') => round2(goals.reduce((s, g) => s + (g[k] ?? 0) * g.weight, 0) / 100)
export const selfScore = (a: Appraisal) => (a.goals.every(g => g.self) ? weighted(a.goals, 'self') : null)

export function createCycle(d: Data, p: { name: string; from: string; to: string }, by: string): AppraisalCycle {
  if (!p.name.trim()) fail('Name the review cycle.')
  if (!p.from || !p.to || p.to < p.from) fail('The end date must be after the start date.')
  if (cycles(d).some(c => c.status === 'Open')) fail('Close the open review cycle before starting a new one.')
  const c: AppraisalCycle = { id: uid('cyc'), no: nextNo(d, 'APR'), name: p.name.trim(), from: p.from, to: p.to, status: 'Open', by }
  ;(d.appraisalCycles ??= []).push(c)
  audit(d, by, c.id, c.no, 'Review cycle started', c.name)
  return c
}
function checkGoals(goals: Goal[]) {
  const g = goals.filter(x => x.title.trim())
  if (!g.length) fail('Add at least one goal.')
  if (g.some(x => !(x.weight > 0))) fail('Give every goal a weight above zero.')
  const sum = g.reduce((s, x) => s + x.weight, 0)
  if (Math.round(sum) !== 100) fail(`The weights add up to ${sum}%. They must add up to 100%.`)
  return g.map(x => ({ title: x.title.trim(), weight: x.weight }))
}
export function setGoals(d: Data, cycleId: string, empId: string, goals: Goal[], reviewer: string, by: string): Appraisal {
  const c = cycles(d).find(x => x.id === cycleId) ?? fail('Review cycle not found.')
  if (c.status !== 'Open') fail(`${c.name} is closed.`)
  const e = d.employees.find(x => x.id === empId) ?? fail('Choose the employee.')
  if (e.status === 'Left') fail(`${e.name} has left.`)
  if (!reviewer.trim()) fail('Choose who reviews them.')
  const clean = checkGoals(goals)
  let a = appraisals(d).find(x => x.cycleId === cycleId && x.empId === empId)
  if (a && a.status !== 'Goals set') fail(`${e.name}'s review has started. Goals can no longer change.`)
  if (a) { a.goals = clean; a.reviewer = reviewer.trim() }
  else { a = { id: uid('apr'), cycleId, empId, reviewer: reviewer.trim(), goals: clean, status: 'Goals set' }; (d.appraisals ??= []).push(a) }
  audit(d, by, e.id, e.no, 'Goals set', `${c.name}: ${clean.length} goals`)
  return a
}
const empNo = (d: Data, a: Appraisal) => d.employees.find(e => e.id === a.empId)?.no ?? a.empId
const appr = (d: Data, id: string) => appraisals(d).find(x => x.id === id) ?? fail('Appraisal not found.')
const scoresOk = (s: number[], n: number) => { if (s.length !== n || s.some(x => !(x >= 1 && x <= 5))) fail('Score every goal from 1 to 5.') }

/** The employee scores themselves on each goal. */
export function submitSelf(d: Data, id: string, scores: number[], note: string, by: string) {
  const a = appr(d, id)
  if (a.status !== 'Goals set' && a.status !== 'Self review') fail('The self review is already done.')
  scoresOk(scores, a.goals.length)
  a.goals.forEach((g, i) => { g.self = scores[i] })
  a.selfNote = note.trim(); a.status = 'Manager review'
  audit(d, by, a.empId, empNo(d, a), 'Self review done', `${weighted(a.goals, 'self')} of 5`)
}
/** The manager's scores decide the final rating and the suggested pay rise. */
export function submitManager(d: Data, id: string, scores: number[], note: string, by: string) {
  const a = appr(d, id)
  if (a.status !== 'Manager review') fail(a.status === 'Completed' ? 'This review is already complete.' : 'Wait for the employee\'s self review first.')
  scoresOk(scores, a.goals.length)
  if (!note.trim()) fail('Add a comment the employee will read: what went well and what to work on.')
  a.goals.forEach((g, i) => { g.manager = scores[i] })
  a.managerNote = note.trim(); a.score = weighted(a.goals, 'manager')
  const r = ratingFor(a.score); a.rating = r.rating; a.increment = r.rise; a.status = 'Completed'
  audit(d, by, a.empId, empNo(d, a), 'Appraisal completed', `${a.score} of 5, ${r.rating}`)
}
/** Apply the pay rise to basic salary. It shows in the next payroll and in gratuity from then on. Once only. */
export function applyIncrement(d: Data, id: string, pct: number, by: string, on = today()) {
  const a = appr(d, id)
  if (a.status !== 'Completed') fail('Complete the review first.')
  if (a.appliedOn) fail(`The pay rise was already applied on ${a.appliedOn}.`)
  if (!(pct >= 0 && pct <= 20)) fail('Enter a rise from 0% to 20%.')
  const e = d.employees.find(x => x.id === a.empId) ?? fail('Employee not found.')
  const before = e.basic
  e.basic = round2(e.basic * (1 + pct / 100))
  a.increment = pct; a.appliedOn = on
  audit(d, by, e.id, e.no, 'Pay rise applied', `${pct}%: basic AED ${before.toFixed(0)} → ${e.basic.toFixed(0)}`)
  return e.basic
}
export function closeCycle(d: Data, id: string, by: string) {
  const c = cycles(d).find(x => x.id === id) ?? fail('Review cycle not found.')
  const open = appraisals(d).filter(a => a.cycleId === id && a.status !== 'Completed')
  if (open.length) fail(`${open.length} review${open.length > 1 ? 's are' : ' is'} not complete yet.`)
  c.status = 'Closed'
  audit(d, by, c.id, c.no, 'Review cycle closed', c.name)
}
export const STARTER_GOALS: Record<string, Goal[]> = {
  Sales: [{ title: 'Collect the monthly sales target', weight: 50 }, { title: 'Win new customers', weight: 30 }, { title: 'Keep quotations and CRM up to date', weight: 20 }],
  Warehouse: [{ title: 'Stock count accuracy', weight: 40 }, { title: 'Deliveries picked on time', weight: 40 }, { title: 'Safety and housekeeping', weight: 20 }],
  default: [{ title: 'Deliver the main duties of the role', weight: 60 }, { title: 'Teamwork and reliability', weight: 25 }, { title: 'Learning and improvement', weight: 15 }],
}
export const goalsFor = (dept: string) => (STARTER_GOALS[dept] ?? STARTER_GOALS.default).map(g => ({ ...g }))

/** Seed: two job openings with applicants at every stage, and this year's review cycle part way through. */
export function seedTalent(d: Data, T: string) {
  d.jobOpenings = []; d.applicants = []; d.appraisalCycles = []; d.appraisals = []
  const dxb = d.branches.find(b => b.id === 'BR-DXB')?.id ?? d.branches[0].id
  const shj = d.branches.find(b => b.id === 'BR-SHJ')?.id ?? dxb
  const sales = addOpening(d, { title: 'Sales Executive', department: 'Sales', branchId: dxb, positions: 1, payMin: 8000, payMax: 11000, minYears: 3, skills: ['B2B sales', 'Electrical products', 'Arabic', 'CRM'], description: 'Sell lighting and switchgear to contractors in Dubai. UAE driving licence needed.', opened: addDays(T, -24) }, 'u5')
  const store = addOpening(d, { title: 'Storekeeper', department: 'Warehouse', branchId: shj, positions: 1, payMin: 3500, payMax: 5000, minYears: 2, skills: ['Forklift', 'Stock counts', 'Barcode scanning'], description: 'Receive, put away and pick stock at the Sharjah warehouse.', opened: addDays(T, -10) }, 'u5')
  const A = (o: JobOpening, name: string, nat: string, src: Applicant['source'], ago: number, years: number, skills: string[], expected: number) =>
    addApplicant(d, { jobId: o.id, name, nationality: nat, email: `${name.split(' ')[0].toLowerCase()}.${name.split(' ')[1].toLowerCase()}@mail.example`, phone: `+971 55 ${String(4100000 + ago * 7331).slice(-7, -4)} ${String(1000 + ago * 97).slice(-4)}`, source: src, applied: addDays(T, -ago), years, skills, expected }, 'u5')
  const a1 = A(sales, 'Hassan Darwish', 'Jordan', 'LinkedIn', 20, 6, ['B2B sales', 'Electrical products', 'Arabic', 'CRM'], 10500)
  const a2 = A(sales, 'Priya Raman', 'India', 'Referral', 18, 4, ['B2B sales', 'Electrical products', 'CRM'], 9000)
  const a3 = A(sales, 'Omar Siddiqui', 'Pakistan', 'Job board', 12, 2, ['Retail sales', 'Arabic'], 12500)
  A(sales, 'Grace Achieng', 'Kenya', 'Job board', 3, 5, ['B2B sales', 'CRM', 'Construction'], 8500)
  A(store, 'Suresh Gurung', 'Nepal', 'Walk-in', 6, 4, ['Forklift', 'Stock counts', 'Barcode scanning'], 4200)
  const s2 = A(store, 'Ali Hamdan', 'Egypt', 'Agency', 4, 1, ['Forklift'], 5200)
  shortlist(d, a1.id, 'u5'); scheduleInterview(d, a1.id, addDays(T, -6), 'Layla Haddad', 'u5'); scoreInterview(d, a1.id, 4, 'Strong with contractors, knows our product range.', 'u5')
  shortlist(d, a2.id, 'u5'); scheduleInterview(d, a2.id, addDays(T, 2), 'Rohan Pillai', 'u5')
  shortlist(d, a3.id, 'u5'); reject(d, a3.id, 'Retail background only, and expects more than the range.', 'u5')
  shortlist(d, s2.id, 'u5')

  const year = T.slice(0, 4)
  const c = createCycle(d, { name: `${year} annual review`, from: `${year}-01-01`, to: `${year}-12-31` }, 'u5')
  const mgr = d.employees.find(e => e.designation === 'General Manager')?.name ?? 'General Manager'
  const people = d.employees.filter(e => e.status !== 'Left').slice(2, 10)
  people.forEach((e, i) => {
    const ap = setGoals(d, c.id, e.id, goalsFor(e.department), e.department === 'Sales' ? (d.employees.find(x => x.designation === 'Key Account Manager' && x.id !== e.id)?.name ?? mgr) : mgr, 'u5')
    if (i < 5) submitSelf(d, ap.id, ap.goals.map((_, k) => [4, 4, 3, 5, 4][(i + k) % 5]), 'Busy year; met most of what we agreed.', e.id)
    if (i < 3) submitManager(d, ap.id, ap.goals.map((_, k) => [[5, 4, 5], [4, 3, 4], [3, 3, 2]][i][k % 3]), ['Outstanding year: brought in the two largest contractor accounts.', 'Reliable and accurate. Work on planning ahead for busy weeks.', 'Meets the basics. Needs to keep records up to date without reminders.'][i], 'u1')
  })
}
