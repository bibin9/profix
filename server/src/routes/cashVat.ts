import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, badRequest, notFound, type Principal } from '../access.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { METHODS, METHOD_LABEL, DEFAULTS, settingsOf, supplies, assess, rollingOn, accountMethods, addMonths, isCash, branchesOf, type Method, type CashVatSettings, type Supply } from '../cashVat.js'

/*
 * Cash payments and the input VAT limit, phase A (report step 11): record how bills are paid, warn, and report.
 * Nothing here posts to the ledger or changes a VAT 201 figure. Read: Finance view. Set how a bill is paid: Finance
 * create (as entering a bill). Set how a payment was made: Finance post. Settings: administrators (Settings create).
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const method = z.enum(METHODS)
const f2 = (d: Decimal) => d.toFixed(2)

const settingsOut = (s: CashVatSettings, p: Principal, accounts: Map<string, Method | null>) => ({
  cashMethods: s.cashMethods, supplyLimit: f2(s.supplyLimit), rollingLimit: f2(s.rollingLimit), effectiveFrom: s.effectiveFrom, measure: s.measure, saved: s.saved,
  methods: METHODS.map(m => ({ id: m, label: METHOD_LABEL[m], cash: s.cashMethods.includes(m) })),
  accountMethods: Object.fromEntries(accounts), canEdit: can(p, 'settings', 'create'), defaults: DEFAULTS,
})

/** History enough to judge supplies from `from` on: everything from 12 months before it. */
async function withHistory(tx: Tx, p: Principal, s: CashVatSettings, from: string, to: string, branches: string[] | null) {
  const history = await supplies(tx, p.companyId, s, { from: addMonths(from, -12), to, branches })
  return { history, rows: history.filter(h => h.supplyDate >= from && h.supplyDate <= to) }
}

export interface Warning { kind: 'over_supply' | 'rolling' | 'near_limit_pattern' | 'part_cash' | 'before_rule'; level?: string; values: Record<string, string> }

/** What a form should warn about, for a supply about to be entered or paid in cash. Warns; never blocks. */
export async function warningsFor(tx: Tx, p: Principal, q: { date: string; method?: Method | null; account?: string; supplierId?: string; value?: string; net?: string; vat?: string; billIds?: string[]; amount?: string }) {
  const s = await settingsOf(tx, p.companyId)
  const acct = q.account ? (await accountMethods(tx, p.companyId)).get(q.account) ?? null : null
  const m = q.method ?? acct
  const out: Warning[] = []
  if (!isCash(s, m)) return { cash: false, method: m, warnings: out, settings: { supplyLimit: f2(s.supplyLimit), rollingLimit: f2(s.rollingLimit), effectiveFrom: s.effectiveFrom, measure: s.measure } }
  // the bills this concerns: a bill being entered (value given) or bills being paid (billIds)
  const billRows = q.billIds?.length ? await supplies(tx, p.companyId, s, { billIds: q.billIds }) : []
  const items: { supplyDate: string; supplierId: string; value: Decimal; vat: Decimal; share: Decimal; part: boolean }[] = billRows.map(b => {
    const paying = q.amount ? Decimal.min(D(b.total), D(q.amount)) : D(b.total)
    const cashAfter = Decimal.min(D(b.total), D(b.cash).plus(D(b.intent && isCash(s, b.intent) ? 0 : 1).mul(paying)))
    const share = D(b.total).gt(0) ? cashAfter.div(b.total) : D(0)
    return { supplyDate: b.supplyDate, supplierId: b.supplierId, value: D(b.value), vat: D(b.vat), share, part: share.gt(0) && share.lt(1) }
  })
  if (q.value) {
    const v = s.measure === 'net' && q.net ? D(q.net) : D(q.value)
    items.push({ supplyDate: q.date, supplierId: q.supplierId ?? '', value: v, vat: D(q.vat ?? 0), share: D(1), part: false })
  }
  for (const it of items) {
    if (it.value.gt(s.supplyLimit)) {
      if (it.supplyDate >= s.effectiveFrom) out.push({ kind: 'over_supply', values: { value: f2(it.value), vat: f2(it.vat.mul(it.share)), limit: f2(s.supplyLimit), from: s.effectiveFrom, measure: s.measure } })
      else out.push({ kind: 'before_rule', values: { value: f2(it.value), limit: f2(s.supplyLimit), from: s.effectiveFrom } })
    }
    if (it.part) out.push({ kind: 'part_cash', values: { share: it.share.mul(100).toFixed(0) } })
  }
  // the 12-month cash total with this added, on the latest date concerned
  const on = [q.date, ...items.map(i => i.supplyDate)].sort().at(-1)!
  const hist = await supplies(tx, p.companyId, s, { from: addMonths(on, -12), to: on })
  const ids = new Set(q.billIds ?? [])
  const before = rollingOn(s, hist.filter(h => !ids.has(h.billId)), on)
  const adding = items.reduce((t, i) => t.plus(i.value.mul(i.share)), D(0))
  const after = D(before.total).plus(adding)
  const pct = s.rollingLimit.gt(0) ? after.div(s.rollingLimit).mul(100) : D(0)
  const level = after.gt(s.rollingLimit) ? 'over' : pct.gte(95) ? 'p95' : pct.gte(80) ? 'p80' : null
  if (level) out.push({ kind: 'rolling', level, values: { total: f2(after), limit: f2(s.rollingLimit), headroom: f2(Decimal.max(D(0), s.rollingLimit.minus(after))), on,
    dropsOn: before.oldestDropsOn ?? '', from: s.effectiveFrom } })
  // several cash supplies from the same supplier just under the limit, within 30 days
  for (const it of items) {
    if (!it.supplierId || !(it.value.gte(s.supplyLimit.mul('0.9')) && it.value.lte(s.supplyLimit))) continue
    const near = hist.filter(h => h.supplierId === it.supplierId && !ids.has(h.billId) && D(h.cash).gt(0) && D(h.value).gte(s.supplyLimit.mul('0.9')) && D(h.value).lte(s.supplyLimit)
      && Math.abs(Date.parse(h.supplyDate) - Date.parse(it.supplyDate)) <= 30 * 86400000)
    if (near.length >= 1) { out.push({ kind: 'near_limit_pattern', values: { count: String(near.length + 1), limit: f2(s.supplyLimit) } }); break }
  }
  return { cash: true, method: m, warnings: out, settings: { supplyLimit: f2(s.supplyLimit), rollingLimit: f2(s.rollingLimit), effectiveFrom: s.effectiveFrom, measure: s.measure } }
}

export async function cashVatRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/cash-vat/settings', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => settingsOut(await settingsOf(tx, p.companyId), p, await accountMethods(tx, p.companyId)))
  })

  app.put('/cash-vat/settings', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = z.object({
      cashMethods: z.array(method).max(METHODS.length),
      supplyLimit: z.coerce.number().positive('Enter a limit above 0.').max(1e12),
      rollingLimit: z.coerce.number().positive('Enter a limit above 0.').max(1e13),
      effectiveFrom: dateStr,
      measure: z.enum(['gross', 'net']),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await settingsOf(tx, p.companyId)
      const cashMethods = [...new Set<Method>(['cash', ...b.cashMethods])]
      await tx.query(`INSERT INTO cash_vat_settings (company_id, cash_methods, supply_limit, rolling_limit, effective_from, measure, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
                      ON CONFLICT (company_id) DO UPDATE SET cash_methods=EXCLUDED.cash_methods, supply_limit=EXCLUDED.supply_limit, rolling_limit=EXCLUDED.rolling_limit,
                        effective_from=EXCLUDED.effective_from, measure=EXCLUDED.measure, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [p.companyId, cashMethods, b.supplyLimit.toFixed(2), b.rollingLimit.toFixed(2), b.effectiveFrom, b.measure, p.userId])
      const after = await settingsOf(tx, p.companyId)
      await audit(tx, p, 'update', 'cash_vat_settings', p.companyId,
        { cashMethods: before.cashMethods, supplyLimit: f2(before.supplyLimit), rollingLimit: f2(before.rollingLimit), effectiveFrom: before.effectiveFrom, measure: before.measure },
        { cashMethods: after.cashMethods, supplyLimit: f2(after.supplyLimit), rollingLimit: f2(after.rollingLimit), effectiveFrom: after.effectiveFrom, measure: after.measure }, req.ip)
      return settingsOut(after, p, await accountMethods(tx, p.companyId))
    })
  })

  /** What a bill or payment form should warn about. Read only. */
  app.post('/cash-vat/check', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const b = z.object({
      date: dateStr, method: method.nullish(), account: z.string().max(40).optional(), supplierId: z.string().max(80).optional(),
      value: z.string().regex(/^\d+(\.\d+)?$/).optional(), net: z.string().regex(/^\d+(\.\d+)?$/).optional(), vat: z.string().regex(/^\d+(\.\d+)?$/).optional(),
      amount: z.string().regex(/^\d+(\.\d+)?$/).optional(), billIds: z.array(z.string().max(80)).max(200).optional(),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.billIds?.length) {
        const own = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM purchase_bill WHERE company_id=$1 AND id = ANY($2)', [p.companyId, b.billIds])).rows
        for (const x of own) if (!canBranch(p, x.branch_id)) throw badRequest('A bill is in a branch you do not work in.')
      }
      return warningsFor(tx, p, b)
    })
  })

  /** The report: cash purchases and the VAT at risk, the 12-month cash total and the room left. */
  app.get('/cash-vat/report', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ asOf: dateStr.optional(), from: dateStr.optional(), to: dateStr.optional(), show: z.enum(['all', 'cash', 'unknown', 'flagged']).default('all') }).parse(req.query)
    const asOf = q.asOf ?? today()
    const to = q.to ?? asOf
    const from = q.from ?? addMonths(to, -12)
    if (from > to) throw badRequest('The start date is after the end date.')
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const branches = branchesOf(p)
      const { history, rows } = await withHistory(tx, p, s, from, to, branches)
      const judged = assess(s, rows, history, asOf)
      const shown = judged.filter(r => q.show === 'all' ? true : q.show === 'cash' ? D(r.cash).gt(0) : q.show === 'unknown' ? D(r.unknown).gt(0) : r.flags.some(f => f !== 'unknown'))
      // the 12-month limit is the whole company's (28 Dec): a user who works in some branches sees the company's cash
      // total and room left, with their own branches' share beside it, while the bills listed stay their branches' only
      const rolling = rollingOn(s, branches ? await supplies(tx, p.companyId, s, { from: addMonths(to, -12), to }) : history, to)
      const branchCash = branches ? rollingOn(s, history, to).total : null
      const sum = (f: (r: typeof judged[number]) => string) => f2(judged.reduce((t, r) => t.plus(f(r)), D(0)))
      return {
        asOf, from, to, scope: branches ? 'branches' : 'company',
        settings: { cashMethods: s.cashMethods, supplyLimit: f2(s.supplyLimit), rollingLimit: f2(s.rollingLimit), effectiveFrom: s.effectiveFrom, measure: s.measure },
        rolling, branchCash,
        totals: { supplies: judged.length, value: sum(r => r.value), cash: sum(r => r.cash), bank: sum(r => r.bank), other: sum(r => r.other), unknown: sum(r => r.unknown),
          unknownBills: judged.filter(r => D(r.unknown).gt(0)).length, vatAtRisk: sum(r => r.vatAtRisk), flagged: judged.filter(r => r.flags.some(f => f !== 'unknown')).length },
        rows: shown,
        methods: METHODS.map(m => ({ id: m, label: METHOD_LABEL[m], cash: s.cashMethods.includes(m) })),
      }
    })
  })

  /** One bill: how it is paid, part by part, and how it stands against the limits. */
  app.get('/cash-vat/bills/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const one = (await supplies(tx, p.companyId, s, { billIds: [id] }))[0]
      if (!one) throw notFound('Bill')
      requireBranch(p, one.branchId)
      const history = await supplies(tx, p.companyId, s, { from: addMonths(one.supplyDate, -12), to: one.supplyDate })
      return { bill: assess(s, [one], history, today())[0]!, settings: { supplyLimit: f2(s.supplyLimit), rollingLimit: f2(s.rollingLimit), effectiveFrom: s.effectiveFrom, measure: s.measure },
        methods: METHODS.map(m => ({ id: m, label: METHOD_LABEL[m], cash: s.cashMethods.includes(m) })) }
    })
  })

  const setBills = async (tx: Tx, p: Principal, ids: string[], set: { payIntent?: Method | null; supplyDate?: string | null }, ip: string) => {
    const rows = (await tx.query<{ id: string; doc_no: string; branch_id: string; doc_date: string; pay_intent: Method | null; supply_date: string | null; opening: boolean }>(
      `SELECT id, doc_no, branch_id, to_char(doc_date,'YYYY-MM-DD') AS doc_date, pay_intent, to_char(supply_date,'YYYY-MM-DD') AS supply_date, opening
         FROM purchase_bill WHERE company_id=$1 AND id = ANY($2) ORDER BY doc_no FOR UPDATE`, [p.companyId, ids])).rows
    if (rows.length !== new Set(ids).size) throw notFound('Bill')
    for (const r of rows) {
      requireBranch(p, r.branch_id)
      if (r.opening) throw badRequest(`${r.doc_no} is an opening balance, not a purchase.`)
      const next = { payIntent: set.payIntent === undefined ? r.pay_intent : set.payIntent, supplyDate: set.supplyDate === undefined ? r.supply_date : (set.supplyDate === r.doc_date ? null : set.supplyDate) }
      if (next.payIntent === r.pay_intent && next.supplyDate === r.supply_date) continue
      await tx.query('UPDATE purchase_bill SET pay_intent=$3, supply_date=$4 WHERE company_id=$1 AND id=$2', [p.companyId, r.id, next.payIntent, next.supplyDate])
      await audit(tx, p, 'update', 'purchase_bill', r.id, { docNo: r.doc_no, payIntent: r.pay_intent, supplyDate: r.supply_date }, { docNo: r.doc_no, ...next }, ip)
    }
    return rows.length
  }

  /** How one bill will be paid, and its date of supply when it differs from the bill date. */
  app.put('/cash-vat/bills/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ payIntent: method.nullable().optional(), supplyDate: dateStr.nullable().optional() }).parse(req.body)
    if (b.supplyDate && b.supplyDate > addMonths(today(), 12)) throw badRequest('The date of supply is too far ahead.')
    return withCompany(db, p.companyId, async tx => {
      await setBills(tx, p, [id], b, req.ip)
      const s = await settingsOf(tx, p.companyId)
      const one = (await supplies(tx, p.companyId, s, { billIds: [id] }))[0]!
      const history = await supplies(tx, p.companyId, s, { from: addMonths(one.supplyDate, -12), to: one.supplyDate })
      return { bill: assess(s, [one], history, today())[0]! }
    })
  })

  /** The same for several bills at once, from the review list. */
  app.post('/cash-vat/bills/set-method', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const b = z.object({ billIds: z.array(z.string().min(1).max(80)).min(1, 'Choose at least one bill.').max(500), payIntent: method.nullable() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => ({ updated: await setBills(tx, p, [...new Set(b.billIds)], { payIntent: b.payIntent }, req.ip) }))
  })

  /** How a payment was made, when it differs from what its account says (a card from the bank account, say). */
  app.put('/cash-vat/payments/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ payMethod: method.nullable() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      // payments cannot be changed once saved, so the lock is on its method alone
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`pay-method:${p.companyId}:${id}`])
      const r = (await tx.query<{ doc_no: string; branch_id: string; pay_method: Method | null }>(
        `SELECT sp.doc_no, sp.branch_id, pm.pay_method FROM supplier_payment sp LEFT JOIN supplier_payment_method pm ON pm.company_id=sp.company_id AND pm.payment_id=sp.id
          WHERE sp.company_id=$1 AND sp.id=$2`, [p.companyId, id])).rows[0]
      if (!r) throw notFound('Payment')
      requireBranch(p, r.branch_id)
      if (r.pay_method !== b.payMethod) {
        if (b.payMethod) await setPaymentMethod(tx, p, id, b.payMethod)
        else await tx.query('DELETE FROM supplier_payment_method WHERE company_id=$1 AND payment_id=$2', [p.companyId, id])
        await audit(tx, p, 'update', 'supplier_payment', id, { docNo: r.doc_no, payMethod: r.pay_method }, { docNo: r.doc_no, payMethod: b.payMethod }, req.ip)
      }
      return { id, payMethod: b.payMethod }
    })
  })
}

/** For the bill and payment routes: record how a new bill will be paid, or how a new payment was made. */
export async function recordBillIntent(tx: Tx, p: Principal, billId: string, payIntent: Method | null | undefined, supplyDate: string | null | undefined, ip: string) {
  if (!payIntent && !supplyDate) return
  await tx.query('UPDATE purchase_bill SET pay_intent=$3, supply_date=CASE WHEN $4::date = doc_date THEN NULL ELSE $4::date END WHERE company_id=$1 AND id=$2', [p.companyId, billId, payIntent ?? null, supplyDate ?? null])
  await audit(tx, p, 'update', 'purchase_bill', billId, null, { payIntent: payIntent ?? null, supplyDate: supplyDate ?? null }, ip)
}
async function setPaymentMethod(tx: Tx, p: Principal, paymentId: string, payMethod: Method) {
  await tx.query(`INSERT INTO supplier_payment_method (company_id, payment_id, pay_method, set_by) VALUES ($1,$2,$3,$4)
                  ON CONFLICT (company_id, payment_id) DO UPDATE SET pay_method=EXCLUDED.pay_method, set_by=EXCLUDED.set_by, set_at=now()`, [p.companyId, paymentId, payMethod, p.userId])
}
export async function recordPaymentMethod(tx: Tx, p: Principal, paymentId: string, payMethod: Method | null | undefined) {
  if (payMethod) await setPaymentMethod(tx, p, paymentId, payMethod)
}
export { METHODS as CASH_VAT_METHODS }
export type { Supply }
