import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, badRequest, conflict, type Principal } from '../access.js'
import { D, r2, parseDecIn, type Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Corporate tax on the server (full test 9 Dec): the UAE estimate for the calendar tax year, worked out from the ledger
   (0% on the first AED 375,000 of taxable income, 9% above), with Finance's adjustments, and the provision booked to
   the ledger for the difference from what is already provided. */
const THRESHOLD = D(375000), RATE = D('0.09'), SBR_REVENUE = D(3000000)
const dateRe = /^\d{4}-\d{2}-\d{2}$/
interface Settings { entertainment: string; fines: string; exemptIncome: string; lossBroughtForward: string; sbr: boolean }
const blank: Settings = { entertainment: '0', fines: '0', exemptIncome: '0', lossBroughtForward: '0', sbr: false }

async function settings(tx: Tx, companyId: string, year: string): Promise<Settings> {
  const r = (await tx.query<Settings>(`SELECT entertainment, fines, exempt_income AS "exemptIncome", loss_bf AS "lossBroughtForward", sbr FROM ct_settings WHERE company_id=$1 AND year=$2`, [companyId, year])).rows[0]
  return r ?? blank
}
async function compute(tx: Tx, companyId: string, to: string) {
  const year = to.slice(0, 4), from = `${year}-01-01`, end = `${year}-12-31`
  const s = await settings(tx, companyId, year)
  const r = (await tx.query<{ type: string; purpose: string | null; amt: string }>(
    `SELECT a.type, a.purpose, sum(CASE WHEN a.type='Income' THEN l.credit - l.debit ELSE l.debit - l.credit END)::text AS amt
       FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
      WHERE l.company_id=$1 AND j.journal_date BETWEEN $2 AND $3 AND a.type IN ('Income','Expense') GROUP BY a.type, a.purpose`, [companyId, from, to])).rows
  const sum = (f: (x: { type: string; purpose: string | null }) => boolean) => r.filter(f).reduce((t, x) => t.plus(x.amt), D(0))
  const revenue = r2(sum(x => x.type === 'Income'))
  const taxBooked = r2(sum(x => x.purpose === 'ct_expense'))
  const profit = r2(revenue.minus(sum(x => x.type === 'Expense')).plus(taxBooked))
  const entertainment = r2(D(s.entertainment).mul('0.5'))
  const adjusted = r2(profit.plus(entertainment).plus(s.fines).minus(s.exemptIncome))
  const lossUsed = r2(Decimal_min(D(s.lossBroughtForward), Decimal_max(D(0), adjusted).mul('0.75')))
  const taxable = r2(Decimal_max(D(0), adjusted.minus(lossUsed)))
  const sbrEligible = revenue.lte(SBR_REVENUE) && end <= '2026-12-31'
  const sbr = s.sbr && sbrEligible
  const tax = sbr ? D(0) : r2(Decimal_max(D(0), taxable.minus(THRESHOLD)).mul(RATE))
  const due = new Date(Date.UTC(Number(year) + 1, 9, 0)).toISOString().slice(0, 10) // nine months after the year: 30 Sep
  return { year, from, to, end, settings: s, revenue, profit, entertainment, fines: D(s.fines), exempt: D(s.exemptIncome), adjusted, lossUsed, taxable,
    zeroBand: Decimal_min(taxable, THRESHOLD), ninePct: Decimal_max(D(0), taxable.minus(THRESHOLD)), tax, sbr, sbrEligible, taxBooked, toBook: r2(tax.minus(taxBooked)), due }
}
const Decimal_min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b)
const Decimal_max = (a: Decimal, b: Decimal) => (a.gt(b) ? a : b)
const out = (c: Awaited<ReturnType<typeof compute>>, p: Principal) => ({
  year: c.year, from: c.from, to: c.to, end: c.end, due: c.due, settings: c.settings, sbr: c.sbr, sbrEligible: c.sbrEligible, canEdit: can(p, 'finance', 'post'),
  ...Object.fromEntries((['revenue', 'profit', 'entertainment', 'fines', 'exempt', 'adjusted', 'lossUsed', 'taxable', 'zeroBand', 'ninePct', 'tax', 'taxBooked', 'toBook'] as const).map(k => [k, c[k].toFixed(2)])),
})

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
    const b = z.object({ year: z.string().regex(/^\d{4}$/), entertainment: z.union([z.string(), z.number()]), fines: z.union([z.string(), z.number()]), exemptIncome: z.union([z.string(), z.number()]),
      lossBroughtForward: z.union([z.string(), z.number()]), sbr: z.boolean() }).parse(req.body)
    const v = { e: parseDecIn(b.entertainment, 'Client entertainment', { min: 0, dp: 2 }), f: parseDecIn(b.fines, 'Fines', { min: 0, dp: 2 }), x: parseDecIn(b.exemptIncome, 'Exempt income', { min: 0, dp: 2 }), l: parseDecIn(b.lossBroughtForward, 'Losses brought forward', { min: 0, dp: 2 }) }
    return withCompany(db, p.companyId, async tx => {
      const before = await settings(tx, p.companyId, b.year)
      await tx.query(`INSERT INTO ct_settings (company_id, year, entertainment, fines, exempt_income, loss_bf, sbr, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
                      ON CONFLICT (company_id, year) DO UPDATE SET entertainment=$3, fines=$4, exempt_income=$5, loss_bf=$6, sbr=$7, updated_by=$8, updated_at=now()`,
        [p.companyId, b.year, v.e.toFixed(2), v.f.toFixed(2), v.x.toFixed(2), v.l.toFixed(2), b.sbr, p.userId])
      await audit(tx, p, 'update', 'ct_settings', b.year, before, b, req.ip)
      return out(await compute(tx, p.companyId, b.year === today().slice(0, 4) ? today() : `${b.year}-12-31`), p)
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
      const c = await compute(tx, p.companyId, b.to)
      if (c.toBook.abs().lt('0.01')) throw conflict('The provision already matches the estimate.')
      const up = c.toBook.gt(0), amt = c.toBook.abs()
      const br = (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 AND active ORDER BY code LIMIT 1', [p.companyId])).rows[0]!.id
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.to, branchId: br, sourceType: 'corporate_tax', sourceId: `${c.year}:${b.to}`,
        narration: `Corporate tax provision FY ${c.year} (estimate to ${b.to})`,
        lines: [{ purpose: 'ct_expense', debit: up ? amt : undefined, credit: up ? undefined : amt }, { purpose: 'ct_payable', debit: up ? undefined : amt, credit: up ? amt : undefined }] })
      await audit(tx, p, 'post', 'corporate_tax', c.year, { booked: c.taxBooked.toFixed(2) }, { toBook: c.toBook.toFixed(2), journal: j?.docNo ?? null }, req.ip)
      return { ...out(await compute(tx, p.companyId, b.to), p), journal: j?.docNo ?? null, booked: c.toBook.toFixed(2) }
    })
  })
}
