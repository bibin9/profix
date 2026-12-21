import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { D, r2, parseDecIn, type Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import {
  THRESHOLD, SBR_REVENUE, SBR_LAST_END, CHECKS, blankProfile, periodFor, periodsUpTo, periodByKey, prevPeriod, beforeFirst, firstPeriodProblem, dueDate, sbrCheck,
  computePeriod, whole, type CtProfile, type Period, type EarlierRevenue, type SbrReason, type Adjust,
} from '../ctaxcalc.js'

/* Corporate tax on the server (full test 9 Dec): the UAE estimate for the tax period, worked out from the ledger
   (0% on the first AED 375,000 of taxable income, 9% above), with Finance's adjustments, and the provision booked to
   the ledger for the difference from what is already provided.
   Report step 8 (21 Dec), corporate tax depth, added: the company's tax profile (financial year start, first period,
   CT TRN, MNE group, free zone person), Small Business Relief to 31 Dec 2029 with the every-earlier-period test and its
   reasons, a loss register across periods, more adjustment lines with notes, checks for the accountant, marking a period
   final, and the pack for the accountant. The rules themselves are in ../ctaxcalc.ts.
   Settings stay keyed by a year (ct_settings.year): the calendar year for a January year start, as before; for any other
   start, and for a first period, the year the period ENDS in (FY Apr 2026 – Mar 2027 is "2027"). */
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const NOTE_KEYS = ['entertainment', 'fines', 'exemptIncome', 'donations', 'nonBusiness', 'otherNd', 'exemptUaeDiv', 'exemptParticipation', 'exemptOther'] as const
type NoteKey = typeof NOTE_KEYS[number]
interface Settings {
  entertainment: string; fines: string; exemptIncome: string; lossBroughtForward: string; sbr: boolean
  donations: string; nonBusiness: string; otherNd: string; otherNdDesc: string; exemptUaeDiv: string; exemptParticipation: string; exemptOther: string
  notes: Partial<Record<NoteKey, string>>; netInterest: string | null; rpTotal: string | null; rpMaxCategory: string | null; cpMax: string | null
}
interface Filed { filedOn: string | null; filedBy: string | null; filedByName: string | null; filedAt: string | null; snapshot: Record<string, string | boolean> | null }
const blank: Settings = { entertainment: '0', fines: '0', exemptIncome: '0', lossBroughtForward: '0', sbr: false, donations: '0', nonBusiness: '0', otherNd: '0', otherNdDesc: '',
  exemptUaeDiv: '0', exemptParticipation: '0', exemptOther: '0', notes: {}, netInterest: null, rpTotal: null, rpMaxCategory: null, cpMax: null }

async function settingsRow(tx: Tx, companyId: string, year: string): Promise<(Settings & Filed) | null> {
  const r = (await tx.query<Settings & Filed>(
    `SELECT s.entertainment, s.fines, s.exempt_income AS "exemptIncome", s.loss_bf AS "lossBroughtForward", s.sbr, s.donations, s.non_business AS "nonBusiness",
            s.other_nd AS "otherNd", s.other_nd_desc AS "otherNdDesc", s.exempt_uae_div AS "exemptUaeDiv", s.exempt_participation AS "exemptParticipation",
            s.exempt_other AS "exemptOther", s.notes, s.net_interest AS "netInterest", s.rp_total AS "rpTotal", s.rp_max_category AS "rpMaxCategory", s.cp_max AS "cpMax",
            to_char(s.filed_on, 'YYYY-MM-DD') AS "filedOn", s.filed_by AS "filedBy", u.name AS "filedByName", s.filed_at::text AS "filedAt", s.filed_snapshot AS snapshot
       FROM ct_settings s LEFT JOIN app_user u ON u.company_id=s.company_id AND u.id=s.filed_by WHERE s.company_id=$1 AND s.year=$2`, [companyId, year])).rows[0]
  return r ?? null
}
const pick = (r: Settings): Settings => ({ entertainment: r.entertainment, fines: r.fines, exemptIncome: r.exemptIncome, lossBroughtForward: r.lossBroughtForward, sbr: r.sbr,
  donations: r.donations, nonBusiness: r.nonBusiness, otherNd: r.otherNd, otherNdDesc: r.otherNdDesc, exemptUaeDiv: r.exemptUaeDiv, exemptParticipation: r.exemptParticipation,
  exemptOther: r.exemptOther, notes: r.notes ?? {}, netInterest: r.netInterest, rpTotal: r.rpTotal, rpMaxCategory: r.rpMaxCategory, cpMax: r.cpMax })
async function settings(tx: Tx, companyId: string, year: string): Promise<Settings> {
  const r = await settingsRow(tx, companyId, year)
  return r ? pick(r) : blank
}
const adjustOf = (s: Settings): Adjust => ({ entertainment: D(s.entertainment), fines: D(s.fines), exemptIncome: D(s.exemptIncome), donations: D(s.donations), nonBusiness: D(s.nonBusiness),
  otherNd: D(s.otherNd), exemptUaeDiv: D(s.exemptUaeDiv), exemptParticipation: D(s.exemptParticipation), exemptOther: D(s.exemptOther) })

async function profile(tx: Tx, companyId: string): Promise<CtProfile> {
  const r = (await tx.query<CtProfile>(`SELECT fy_start_month AS "fyStartMonth", to_char(first_from,'YYYY-MM-DD') AS "firstFrom", to_char(first_to,'YYYY-MM-DD') AS "firstTo",
      ct_trn AS "ctTrn", mne_member AS "mneMember", qfzp FROM ct_profile WHERE company_id=$1`, [companyId])).rows[0]
  return r ?? blankProfile
}
async function priorRevenue(tx: Tx, companyId: string) {
  return (await tx.query<{ periodEnd: string; revenue: string; note: string }>(`SELECT to_char(period_end,'YYYY-MM-DD') AS "periodEnd", revenue::text, note FROM ct_prior_revenue WHERE company_id=$1 ORDER BY period_end`, [companyId])).rows
}
/** Income, expenses and the corporate tax already booked, between two dates. */
async function ledger(tx: Tx, companyId: string, from: string, to: string) {
  const r = (await tx.query<{ type: string; purpose: string | null; amt: string }>(
    `SELECT a.type, a.purpose, sum(CASE WHEN a.type='Income' THEN l.credit - l.debit ELSE l.debit - l.credit END)::text AS amt
       FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
      WHERE l.company_id=$1 AND j.journal_date BETWEEN $2 AND $3 AND a.type IN ('Income','Expense') GROUP BY a.type, a.purpose`, [companyId, from, to])).rows
  const sum = (f: (x: { type: string; purpose: string | null }) => boolean) => r.filter(f).reduce((t, x) => t.plus(x.amt), D(0))
  return { revenue: sum(x => x.type === 'Income'), expenses: sum(x => x.type === 'Expense'), taxBooked: sum(x => x.purpose === 'ct_expense'), active: r.length > 0 }
}

/** The estimate for the tax period that holds `to`, worked out from its start to `to`, with every earlier tax period
 *  worked out in full for the loss register and the Small Business Relief history. */
async function compute(tx: Tx, companyId: string, to: string) {
  const pr = await profile(tx, companyId)
  if (beforeFirst(pr, to)) throw badRequest(`That date is before the company's first tax period (from ${pr.firstFrom}).`)
  const P = periodFor(pr, to)
  const chain: Period[] = [P]
  for (let q = prevPeriod(pr, P); q; q = prevPeriod(pr, q)) chain.unshift(q)
  const typed = await priorRevenue(tx, companyId)
  const rows: { p: Period; row: (Settings & Filed) | null; s: Settings; full: Awaited<ReturnType<typeof ledger>> }[] = []
  for (const p of chain) { const row = await settingsRow(tx, companyId, p.key); rows.push({ p, row, s: row ? pick(row) : blank, full: await ledger(tx, companyId, p.from, p.end) }) }
  // the loss register starts at the earliest tax period with postings or saved adjustments; the typed "losses brought
  // forward" of that period are the losses from before PROfix. A later period keeps the figure Finance typed for it, when
  // they typed one, as it was used before this change (21 Dec review); otherwise it takes the register's figure
  let start = rows.findIndex(x => x.full.active || x.row)
  if (start < 0) start = rows.length - 1
  const earlier: EarlierRevenue[] = typed.map(x => ({ end: x.periodEnd, revenue: D(x.revenue), source: 'typed' as const }))
  const register: { key: string; from: string; end: string; bf: string; incurred: string; used: string; carried: string; sbr: boolean; final: boolean; current: boolean; typed: boolean }[] = []
  let bf = D(0)
  const typedKeys = new Set<string>()
  let current: (ReturnType<typeof computePeriod> & { sbrEligible: boolean; reasons: SbrReason[]; periodRevenue: Decimal }) | null = null
  for (let i = 0; i < rows.length; i++) {
    const { p, s, full, row } = rows[i]!, isP = i === rows.length - 1
    // the revenue test is on the whole period (the current period: what is posted so far)
    const check = sbrCheck(pr, p, full.revenue, earlier)
    const sbrOn = s.sbr && check.eligible
    const typedHere = i === start || (i > start && !!row && D(s.lossBroughtForward).gt(0))
    if (typedHere) { bf = D(s.lossBroughtForward); typedKeys.add(p.key) }
    const l = isP ? await ledger(tx, companyId, P.from, to) : full
    const c = computePeriod(l, adjustOf(s), i >= start ? bf : D(0), sbrOn, pr.qfzp)
    if (i >= start) {
      register.push({ key: p.key, from: p.from, end: p.end, bf: c.lossBf.toFixed(2), incurred: c.lossIncurred.toFixed(2), used: c.lossUsed.toFixed(2), carried: c.lossCarried.toFixed(2),
        sbr: sbrOn, final: !!row?.filedOn, current: isP, typed: typedKeys.has(p.key) })
      bf = c.lossCarried
    }
    if (isP) current = { ...c, sbrEligible: check.eligible, reasons: check.reasons, periodRevenue: r2(full.revenue) }
    if (full.active) earlier.push({ end: p.end, revenue: full.revenue, source: 'ledger' })
  }
  const pRow = rows[rows.length - 1]!
  const final = pRow.row?.filedOn ? { on: pRow.row.filedOn, by: pRow.row.filedBy, byName: pRow.row.filedByName, at: pRow.row.filedAt, snapshot: pRow.row.snapshot } : null
  return { pr, P, to, s: pRow.s, c: current!, start: rows[start]!.p.key, typedKeys, register, final, typed, chain: chain.map(p => ({ key: p.key, from: p.from, end: p.end })) }
}
type Computed = Awaited<ReturnType<typeof compute>>
const checksOf = (s: Settings) => ([['interest', s.netInterest, CHECKS.interest], ['rp-total', s.rpTotal, CHECKS.rpTotal], ['rp-category', s.rpMaxCategory, CHECKS.rpCategory], ['connected', s.cpMax, CHECKS.connected]] as const)
  .map(([code, v, limit]) => ({ code, value: v == null ? null : D(v).toFixed(2), threshold: limit.toFixed(2), over: v == null ? null : D(v).gt(limit) }))
const snapshotOf = (x: Computed) => ({ revenue: x.c.revenue.toFixed(2), adjusted: x.c.adjusted.toFixed(2), lossUsed: x.c.lossUsed.toFixed(2), taxable: x.c.taxable.toFixed(2), tax: x.c.tax.toFixed(2), sbr: x.s.sbr && x.c.sbrEligible })
/** The periods the screen offers: every tax period up to today's (or up to the one shown, when later), and the one shown. */
const pickable = (x: Computed) => {
  const t = today(), list = x.to <= t ? periodsUpTo(x.pr, t).map(p => ({ key: p.key, from: p.from, end: p.end })) : x.chain
  return list.some(p => p.key === x.P.key) ? list : [...list, { key: x.P.key, from: x.P.from, end: x.P.end }].sort((a, b) => a.from.localeCompare(b.from))
}
const out = (x: Computed, p: Principal) => {
  const { c, P, s } = x
  const sbr = s.sbr && c.sbrEligible
  // a free zone person's tax is not worked out here, so nothing is offered for booking
  const toBook = c.taxComputed ? r2(c.tax.minus(c.taxBooked)) : D(0)
  const snap = x.final?.snapshot
  return {
    // the fields as before (9 Dec), with the same meaning; year is the settings key of the period
    year: P.key, from: P.from, to: x.to, end: P.end, due: dueDate(P.end), settings: s, sbr, sbrEligible: c.sbrEligible, canEdit: can(p, 'finance', 'post'),
    ...Object.fromEntries((['revenue', 'profit', 'entertainment', 'fines', 'exempt', 'adjusted', 'lossUsed', 'taxable', 'zeroBand', 'ninePct', 'tax', 'taxBooked'] as const).map(k => [k, c[k].toFixed(2)])),
    toBook: toBook.toFixed(2),
    // report step 8
    period: { from: P.from, end: P.end, key: P.key, first: P.first, ended: P.end < today() },
    profile: x.pr, priorRevenue: x.typed, periods: pickable(x),
    periodRevenue: c.periodRevenue.toFixed(2), sbrReasons: c.reasons, sbrLastEnd: SBR_LAST_END,
    donations: c.donations.toFixed(2), nonBusiness: c.nonBusiness.toFixed(2), otherNd: c.otherNd.toFixed(2),
    exemptSplit: { uaeDividends: c.exemptSplit.uaeDividends.toFixed(2), participation: c.exemptSplit.participation.toFixed(2), other: c.exemptSplit.other.toFixed(2) },
    lossBf: c.lossBf.toFixed(2), lossIncurred: c.lossIncurred.toFixed(2), lossCarried: c.lossCarried.toFixed(2), lossTypedUsed: x.typedKeys.has(P.key), registerStart: x.start, register: x.register,
    qfzp: x.pr.qfzp, taxComputed: c.taxComputed, checks: checksOf(s),
    final: x.final ? { on: x.final.on, by: x.final.by, byName: x.final.byName, at: x.final.at } : null,
    changedSinceFinal: !!snap && x.to >= P.end && (String(snap.tax) !== c.tax.toFixed(2) || String(snap.taxable) !== c.taxable.toFixed(2)),
    canFinal: can(p, 'finance', 'post') && !x.final && P.end < today(), canReopen: p.roleId === 'owner' && !!x.final,
  }
}

const money = z.union([z.string(), z.number()])
const optMoney = z.union([z.string(), z.number(), z.null()]).optional()
const decIn = (v: unknown, label: string) => parseDecIn(v, label, { min: 0, dp: 2 })
const isFinal = async (tx: Tx, companyId: string, year: string) => !!(await tx.query(`SELECT 1 FROM ct_settings WHERE company_id=$1 AND year=$2 AND filed_on IS NOT NULL`, [companyId, year])).rowCount
const finalMsg = (key: string) => `The tax period ${key} is marked final (filed). Its adjustments are read only and no provision is booked for it; only the Owner can reopen it.`

export async function ctaxRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/corporate-tax', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ to: z.string().regex(dateRe).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => out(await compute(tx, p.companyId, q.to ?? today()), p))
  })
  app.put('/corporate-tax/settings', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ year: z.string().regex(/^\d{4}$/), entertainment: money, fines: money, exemptIncome: money, lossBroughtForward: money, sbr: z.boolean(),
      // report step 8: optional, so a caller that does not send them keeps what is saved
      donations: money.optional(), nonBusiness: money.optional(), otherNd: money.optional(), otherNdDesc: z.string().trim().max(200).optional(),
      exemptUaeDiv: money.optional(), exemptParticipation: money.optional(), exemptOther: money.optional(),
      notes: z.partialRecord(z.enum(NOTE_KEYS), z.string().trim().max(200)).optional(),
      netInterest: optMoney, rpTotal: optMoney, rpMaxCategory: optMoney, cpMax: optMoney }).parse(req.body)
    const v = { e: parseDecIn(b.entertainment, 'Entertainment', { min: 0, dp: 2 }), f: parseDecIn(b.fines, 'Fines', { min: 0, dp: 2 }), x: parseDecIn(b.exemptIncome, 'Exempt income', { min: 0, dp: 2 }), l: parseDecIn(b.lossBroughtForward, 'Losses brought forward', { min: 0, dp: 2 }) }
    return withCompany(db, p.companyId, async tx => {
      const P = periodByKey(await profile(tx, p.companyId), b.year)
      if (await isFinal(tx, p.companyId, P.key)) throw conflict(finalMsg(P.key))
      const before = await settings(tx, p.companyId, b.year)
      const n = (k: 'donations' | 'nonBusiness' | 'otherNd' | 'exemptUaeDiv' | 'exemptParticipation' | 'exemptOther', label: string) => b[k] === undefined ? D(before[k]) : decIn(b[k], label)
      const o = (k: 'netInterest' | 'rpTotal' | 'rpMaxCategory' | 'cpMax', label: string) => b[k] === undefined ? before[k] : b[k] === null || b[k] === '' ? null : decIn(b[k], label).toFixed(2)
      const nd = { donations: n('donations', 'Donations'), nonBusiness: n('nonBusiness', 'Expenses not wholly for the business'), otherNd: n('otherNd', 'Other non-deductible'),
        exemptUaeDiv: n('exemptUaeDiv', 'UAE dividends'), exemptParticipation: n('exemptParticipation', 'Participation exemption'), exemptOther: n('exemptOther', 'Other exempt income') }
      const desc = b.otherNdDesc ?? before.otherNdDesc
      if (nd.otherNd.gt(0) && !desc) throw badRequest('Describe the other non-deductible expenses.')
      const notes = b.notes === undefined ? before.notes : Object.fromEntries(Object.entries(b.notes).filter(([, t]) => t))
      const chk = { netInterest: o('netInterest', 'Net interest'), rpTotal: o('rpTotal', 'Related-party transactions'), rpMaxCategory: o('rpMaxCategory', 'Largest related-party category'), cpMax: o('cpMax', 'Largest payment to a connected person') }
      await tx.query(`INSERT INTO ct_settings (company_id, year, entertainment, fines, exempt_income, loss_bf, sbr, updated_by, donations, non_business, other_nd, other_nd_desc, exempt_uae_div, exempt_participation, exempt_other, notes, net_interest, rp_total, rp_max_category, cp_max)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
                      ON CONFLICT (company_id, year) DO UPDATE SET entertainment=$3, fines=$4, exempt_income=$5, loss_bf=$6, sbr=$7, updated_by=$8, updated_at=now(), donations=$9, non_business=$10,
                        other_nd=$11, other_nd_desc=$12, exempt_uae_div=$13, exempt_participation=$14, exempt_other=$15, notes=$16, net_interest=$17, rp_total=$18, rp_max_category=$19, cp_max=$20`,
        [p.companyId, b.year, v.e.toFixed(2), v.f.toFixed(2), v.x.toFixed(2), v.l.toFixed(2), b.sbr, p.userId, nd.donations.toFixed(2), nd.nonBusiness.toFixed(2), nd.otherNd.toFixed(2), desc,
          nd.exemptUaeDiv.toFixed(2), nd.exemptParticipation.toFixed(2), nd.exemptOther.toFixed(2), JSON.stringify(notes), chk.netInterest, chk.rpTotal, chk.rpMaxCategory, chk.cpMax])
      await audit(tx, p, 'update', 'ct_settings', b.year, before, b, req.ip)
      const t = today()
      return out(await compute(tx, p.companyId, P.from <= t && t <= P.end ? t : P.end), p)
    })
  })
  /** Book the provision up to a date: the difference between the estimate and what is already provided. */
  app.post('/corporate-tax/book', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ to: z.string().regex(dateRe) }).parse(req.body)
    if (b.to > today()) throw badRequest('The date cannot be in the future.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ctax:${p.companyId}`])
      const x = await compute(tx, p.companyId, b.to)
      if (x.final) throw conflict(finalMsg(x.P.key))
      if (!x.c.taxComputed) throw conflict('PROfix does not work out the tax of a Qualifying Free Zone Person yet, so no provision is booked here. Your accountant works it out.')
      const c = x.c, toBook = r2(c.tax.minus(c.taxBooked))
      if (toBook.abs().lt('0.01')) throw conflict('The provision already matches the estimate.')
      const up = toBook.gt(0), amt = toBook.abs()
      const br = (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 AND active ORDER BY code LIMIT 1', [p.companyId])).rows[0]!.id
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.to, branchId: br, sourceType: 'corporate_tax', sourceId: `${x.P.key}:${b.to}`,
        narration: `Corporate tax provision FY ${x.P.key} (estimate to ${b.to})`,
        lines: [{ purpose: 'ct_expense', debit: up ? amt : undefined, credit: up ? undefined : amt }, { purpose: 'ct_payable', debit: up ? undefined : amt, credit: up ? amt : undefined }] })
      await audit(tx, p, 'post', 'corporate_tax', x.P.key, { booked: c.taxBooked.toFixed(2) }, { toBook: toBook.toFixed(2), journal: j?.docNo ?? null }, req.ip)
      return { ...out(await compute(tx, p.companyId, b.to), p), journal: j?.docNo ?? null, booked: toBook.toFixed(2) }
    })
  })

  /* ---- report step 8: the tax profile, the revenue of earlier periods, final and reopen, the pack ---- */
  app.put('/corporate-tax/profile', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ fyStartMonth: z.number().int().min(1).max(12), firstFrom: z.string().regex(dateRe).nullable().optional(), firstTo: z.string().regex(dateRe).nullable().optional(),
      ctTrn: z.string().trim().max(20).optional(), mneMember: z.boolean().optional(), qfzp: z.boolean().optional() }).parse(req.body)
    const ctTrn = (b.ctTrn ?? '').replace(/\s/g, '')
    if (ctTrn && !/^1\d{14}$/.test(ctTrn)) throw badRequest('A Corporate Tax TRN is 15 digits starting with 1.')
    const next: CtProfile = { fyStartMonth: b.fyStartMonth, firstFrom: b.firstFrom || null, firstTo: b.firstTo || null, ctTrn, mneMember: !!b.mneMember, qfzp: !!b.qfzp }
    const bad = firstPeriodProblem(next)
    if (bad) throw badRequest(bad)
    return withCompany(db, p.companyId, async tx => {
      const before = await profile(tx, p.companyId)
      const periodChanged = before.fyStartMonth !== next.fyStartMonth || before.firstFrom !== next.firstFrom || before.firstTo !== next.firstTo
      if (periodChanged && (await tx.query(`SELECT 1 FROM ct_settings WHERE company_id=$1 AND filed_on IS NOT NULL`, [p.companyId])).rowCount)
        throw conflict('A tax period is marked final (filed), so the financial year and the first period cannot change. The Owner can reopen the period first.')
      await tx.query(`INSERT INTO ct_profile (company_id, fy_start_month, first_from, first_to, ct_trn, mne_member, qfzp, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                      ON CONFLICT (company_id) DO UPDATE SET fy_start_month=$2, first_from=$3, first_to=$4, ct_trn=$5, mne_member=$6, qfzp=$7, updated_by=$8, updated_at=now()`,
        [p.companyId, next.fyStartMonth, next.firstFrom, next.firstTo, next.ctTrn, next.mneMember, next.qfzp, p.userId])
      await audit(tx, p, 'update', 'ct_profile', p.companyId, before, next, req.ip)
      return { profile: next }
    })
  })
  app.post('/corporate-tax/prior-revenue', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ periodEnd: z.string().regex(dateRe), revenue: money, note: z.string().trim().max(200).optional() }).parse(req.body)
    const rev = decIn(b.revenue, 'Revenue')
    if (b.periodEnd < '2023-06-01' || b.periodEnd >= today()) throw badRequest('Give the end of a tax period that is over: after 1 June 2023 and before today.')
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query(`SELECT revenue::text, note FROM ct_prior_revenue WHERE company_id=$1 AND period_end=$2`, [p.companyId, b.periodEnd])).rows[0] ?? null
      await tx.query(`INSERT INTO ct_prior_revenue (company_id, period_end, revenue, note, updated_by) VALUES ($1,$2,$3,$4,$5)
                      ON CONFLICT (company_id, period_end) DO UPDATE SET revenue=$3, note=$4, updated_by=$5, updated_at=now()`, [p.companyId, b.periodEnd, rev.toFixed(2), b.note ?? '', p.userId])
      await audit(tx, p, before ? 'update' : 'create', 'ct_prior_revenue', b.periodEnd, before, { revenue: rev.toFixed(2), note: b.note ?? '' }, req.ip)
      return { priorRevenue: await priorRevenue(tx, p.companyId) }
    })
  })
  app.delete('/corporate-tax/prior-revenue/:end', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { end } = z.object({ end: z.string().regex(dateRe) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query(`DELETE FROM ct_prior_revenue WHERE company_id=$1 AND period_end=$2 RETURNING revenue::text, note`, [p.companyId, end])).rows[0]
      if (!before) throw badRequest('There is no revenue typed for that period.')
      await audit(tx, p, 'delete', 'ct_prior_revenue', end, before, null, req.ip)
      return { priorRevenue: await priorRevenue(tx, p.companyId) }
    })
  })
  /** Finance marks a period's workings final (filed), with the day it was filed. */
  app.post('/corporate-tax/final', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ year: z.string().regex(/^\d{4}$/), filedOn: z.string().regex(dateRe) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const P = periodByKey(await profile(tx, p.companyId), b.year)
      if (P.end >= today()) throw badRequest('A tax period can be marked final once it has ended.')
      if (b.filedOn <= P.end || b.filedOn > today()) throw badRequest('The filing date is after the period ends and not in the future.')
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ctax:${p.companyId}`])
      if (await isFinal(tx, p.companyId, P.key)) throw conflict('This tax period is already marked final.')
      const x = await compute(tx, p.companyId, P.end)
      await tx.query(`INSERT INTO ct_settings (company_id, year, updated_by) VALUES ($1,$2,$3) ON CONFLICT (company_id, year) DO NOTHING`, [p.companyId, P.key, p.userId])
      const snap = snapshotOf(x)
      await tx.query(`UPDATE ct_settings SET filed_on=$3, filed_by=$4, filed_at=now(), filed_snapshot=$5 WHERE company_id=$1 AND year=$2`, [p.companyId, P.key, b.filedOn, p.userId, JSON.stringify(snap)])
      await audit(tx, p, 'final', 'ct_settings', P.key, null, { filedOn: b.filedOn, ...snap }, req.ip)
      return out(await compute(tx, p.companyId, P.end), p)
    })
  })
  /** Only the Owner reopens a final period, with a reason. */
  app.post('/corporate-tax/reopen', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    if (p.roleId !== 'owner') throw forbidden('Only the Owner can reopen a tax period marked final.')
    const b = z.object({ year: z.string().regex(/^\d{4}$/), reason: z.string().trim().min(5, 'Give the reason for reopening (at least 5 characters).').max(300) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const row = await settingsRow(tx, p.companyId, b.year)
      if (!row?.filedOn) throw conflict('This tax period is not marked final.')
      await tx.query(`UPDATE ct_settings SET filed_on=NULL, filed_by=NULL, filed_at=NULL, filed_snapshot=NULL WHERE company_id=$1 AND year=$2`, [p.companyId, b.year])
      await audit(tx, p, 'reopen', 'ct_settings', b.year, { filedOn: row.filedOn, filedBy: row.filedBy, snapshot: row.snapshot }, { reason: b.reason }, req.ip)
      const P = periodByKey(await profile(tx, p.companyId), b.year)
      return out(await compute(tx, p.companyId, P.end), p)
    })
  })
  /** The pack for the accountant: the figures in the order of the FTA return guide's fields, in whole dirhams. An estimate;
   *  PROfix does not file with the FTA. The screen shows it and writes the same figures to a CSV. */
  app.get('/corporate-tax/pack', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ to: z.string().regex(dateRe).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const x = await compute(tx, p.companyId, q.to ?? today())
      const co = (await tx.query<{ name: string; legal: string | null }>(`SELECT name, legal_name AS legal FROM company WHERE id=$1`, [p.companyId])).rows[0]!
      const o = out(x, p), c = x.c, s = x.s
      const n = s.notes ?? {}
      const accountingAfterTax = r2(c.profit.minus(c.taxBooked))
      const other918 = r2(c.taxBooked.plus(c.fines).plus(c.otherNd))
      const lines: { field: string; label: string; amount: string | null; note?: string; sub?: boolean }[] = [
        { field: '7.1.1', label: 'Accounting income (net profit after tax, per the books)', amount: whole(accountingAfterTax) },
        { field: '9.1.1', label: 'Entertainment not deductible (50%)', amount: whole(c.entertainment), note: n.entertainment },
        { field: '9.1.3', label: 'Donations to bodies that are not approved', amount: whole(c.donations), note: n.donations },
        { field: '9.1.7', label: 'Expenses not wholly for the business', amount: whole(c.nonBusiness), note: n.nonBusiness },
        { field: '9.1.8', label: 'Other non-deductible expenses', amount: whole(other918) },
        { field: '9.1.8', label: 'Corporate tax booked, added back', amount: whole(c.taxBooked), sub: true },
        { field: '9.1.8', label: 'Fines and penalties', amount: whole(c.fines), note: n.fines, sub: true },
        { field: '9.1.8', label: 'Other non-deductible', amount: whole(c.otherNd), note: [s.otherNdDesc, n.otherNd].filter(Boolean).join('; ') || undefined, sub: true },
        { field: '7.7', label: 'Exempt income', amount: whole(c.exempt) },
        { field: '7.7', label: 'UAE dividends', amount: whole(c.exemptSplit.uaeDividends), note: n.exemptUaeDiv, sub: true },
        { field: '7.7', label: 'Participation exemption', amount: whole(c.exemptSplit.participation), note: n.exemptParticipation, sub: true },
        { field: '7.7', label: 'Other exempt income', amount: whole(c.exemptSplit.other), note: [n.exemptOther, n.exemptIncome].filter(Boolean).join('; ') || undefined, sub: true },
        { field: '10.1.1', label: 'Taxable income or tax loss for the period', amount: whole(c.adjusted) },
        { field: '17.1', label: 'Tax losses brought forward', amount: whole(c.lossBf), sub: true },
        { field: '17.1', label: 'Tax loss incurred in the period', amount: whole(c.lossIncurred), sub: true },
        { field: '17.1', label: 'Tax losses used in the period', amount: whole(c.lossUsed), sub: true },
        { field: '17.1', label: 'Tax losses carried forward', amount: whole(c.lossCarried), sub: true },
        { field: '10.4.1', label: 'Taxable income after losses', amount: whole(c.taxable) },
        { field: '10.4.2', label: 'Corporate tax liability', amount: c.taxComputed ? whole(c.tax) : null },
        { field: '10.4.5', label: 'Corporate tax payable', amount: c.taxComputed ? whole(c.tax) : null },
      ]
      return {
        notice: 'Estimate for the accountant. PROfix does not file with the FTA. Check every figure before filing on EmaraTax.',
        company: co.legal || co.name, ctTrn: x.pr.ctTrn, period: o.period, due: o.due, to: x.to, revenue: whole(c.periodRevenue),
        sbr: o.sbr, sbrEligible: o.sbrEligible, sbrReasons: o.sbrReasons, qfzp: x.pr.qfzp, mneMember: x.pr.mneMember, taxComputed: c.taxComputed, final: o.final,
        lines, register: x.register, checks: o.checks, threshold: THRESHOLD.toFixed(0), sbrRevenueLimit: SBR_REVENUE.toFixed(0),
      }
    })
  })
}
