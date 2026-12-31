import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, canBranch, changedSince, conflict, forbidden, isFullAdmin, notFound, type Principal } from '../access.js'
import { nextCode } from '../numbering.js'
import { D, Decimal, parseDec } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { calculate, type Policy, type Sale } from '../commission/engine.js'
import { periodOf, policyProblems, PolicyZ, type PolicyIn } from '../commission/policy.js'
import { compile, FIGURES, LogicZ, nameZ, StepZ, work, type Problem, type Step } from '../commission/logic.js'
import { categoryChains, loadOwn, loadSales, loadTargets, loadWorld } from '../commission/world.js'
import { book, decideSheet, editSettlement, lock, need, owed, prepareSettlements, prepareSheets, READY, rights, runCalculation, seesSql, setting, settlements, settlement, settlementStep, sheet, sheets, sheetStep, submitSheet, type Stage } from '../commission/service.js'

/* Sales Commission Management (28 Dec): the screens' API. Policies, simulator, processing, approvals, settlements, dashboard and
   reports. The calculation is commission/engine.ts; what is kept and booked is commission/service.ts. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.')
const optDay = day.nullish().transform(v => v ?? null)
const reasonZ = z.string().trim().min(3, 'Give a reason.').max(500)
const idOf = (req: { params: unknown }) => (req.params as { id: string }).id
export const view = (p: Principal) => { if (!['sales', 'finance'].some(m => Object.entries(p.perms).some(([k, a]) => (k === m || k.startsWith(`${m}:`)) && a?.includes('view')))) throw forbidden('Your role cannot see commissions.') }

interface VersionRow { versionNo: number; name: string; priority: number; effectiveFrom: string; effectiveTo: string | null; appliesFrom: string; config: PolicyIn['config']; reason: string; createdByName: string | null; createdAt: string }
const VERSION = `v.version_no AS "versionNo", v.name, v.priority, to_char(v.effective_from,'YYYY-MM-DD') AS "effectiveFrom", to_char(v.effective_to,'YYYY-MM-DD') AS "effectiveTo", to_char(v.applies_from,'YYYY-MM-DD') AS "appliesFrom", v.config, v.reason,
  (SELECT u.name FROM app_user u WHERE u.company_id=v.company_id AND u.id=v.created_by) AS "createdByName", to_char(v.created_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "createdAt"`
interface PolicyRow extends VersionRow { id: string; code: string; status: 'Draft' | 'Active' | 'Inactive'; inactiveFrom: string | null; used: boolean; mine: boolean }

/** Who counts as a salesman (alias u): an agent, a sales role, a salesman's file, or someone who has sold. */
const SELLS = `(u.agent OR u.role_id='sales' OR EXISTS (SELECT 1 FROM salesman_profile s WHERE s.company_id=u.company_id AND s.user_id=u.id AND s.active) OR EXISTS (SELECT 1 FROM sales_invoice v WHERE v.company_id=u.company_id AND v.salesman_id=u.id))`
const people = async (tx: Tx, companyId: string) => (await tx.query<{ id: string; name: string }>(`SELECT u.id, u.name FROM app_user u WHERE u.company_id=$1 AND u.active AND ${SELLS} ORDER BY u.name`, [companyId])).rows

async function policyRows(tx: Tx, p: Principal, id?: string) {
  const r = rights(p)
  const rows = (await tx.query<PolicyRow>(`SELECT p.id, p.code, p.status, to_char(p.inactive_from,'YYYY-MM-DD') AS "inactiveFrom", ${VERSION}, EXISTS (SELECT 1 FROM commission_earning e WHERE e.company_id=p.company_id AND e.policy_id=p.id) AS used,
      (v.config->'scope'->'salesmen' = '[]'::jsonb AND v.config->'scope'->'teams' = '[]'::jsonb AND EXISTS (SELECT 1 FROM app_user u WHERE u.company_id=p.company_id AND u.id=$3 AND ${SELLS}) OR v.config->'scope'->'salesmen' ? $3 OR EXISTS (SELECT 1 FROM crm_team_member m WHERE m.company_id=p.company_id AND m.user_id=$3 AND v.config->'scope'->'teams' ? m.team_id) OR EXISTS (SELECT 1 FROM jsonb_array_elements(v.config->'sharing') s WHERE s->>'userId'=$3)) AS mine
     FROM commission_policy p JOIN commission_policy_version v ON v.company_id=p.company_id AND v.policy_id=p.id AND v.version_no=p.version_no WHERE p.company_id=$1 AND ($2::text IS NULL OR p.id=$2) ORDER BY v.priority, p.code`, [p.companyId, id ?? null, p.userId])).rows
  // someone who does not manage commission sees the policies in use that pay them, not the drafts and not what others earn
  return rows.filter(x => r.all || (x.mine && x.status === 'Active')).filter(x => r.all && p.branches !== 'all' ? !x.config.scope.branches.length || x.config.scope.branches.some(b => canBranch(p, b)) : true)
    .map(x => ({ ...x, actions: [...(r.policies ? ['edit', 'duplicate'] : []), ...(r.activate && x.status !== 'Active' ? ['activate'] : []), ...(r.activate && x.status === 'Active' ? ['deactivate'] : []), ...(r.policies && x.status === 'Draft' ? ['delete'] : [])] }))
}
export async function policy(tx: Tx, p: Principal, id: string) {
  const x = (await policyRows(tx, p, id))[0]
  if (!x) throw notFound('Commission policy')
  return x
}
async function full(tx: Tx, p: Principal, id: string) {
  const x = await policy(tx, p, id)
  if (!rights(p).all) return { ...x, versions: [], history: [], periods: [] }
  const versions = (await tx.query<VersionRow>(`SELECT ${VERSION} FROM commission_policy_version v WHERE v.company_id=$1 AND v.policy_id=$2 ORDER BY v.version_no DESC`, [p.companyId, id])).rows
  const history = (await tx.query(`SELECT a.action, a.before, a.after, u.name AS by, to_char(a.at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD"T"HH24:MI') AS at FROM audit_log a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id WHERE a.company_id=$1 AND a.entity='commission_policy' AND a.entity_id=$2 ORDER BY a.id DESC LIMIT 200`, [p.companyId, id])).rows
  const periods = (await tx.query(`SELECT to_char(e.period_start,'YYYY-MM-DD') AS "start", to_char(e.period_end,'YYYY-MM-DD') AS "end", max(e.version_no) AS "versionNo", sum(e.calculated) AS calculated, sum(e.approved) AS approved, bool_or(pv.version_no IS NOT NULL) AS held
      FROM commission_earning e LEFT JOIN commission_period_version pv ON pv.company_id=e.company_id AND pv.policy_id=e.policy_id AND pv.period_start=e.period_start WHERE e.company_id=$1 AND e.policy_id=$2 GROUP BY e.period_start, e.period_end ORDER BY 1 DESC`, [p.companyId, id])).rows
  return { ...x, versions, history, periods }
}
/** Refuse what cannot work, and names that are not in the company's lists. */
async function checkPolicy(tx: Tx, p: Principal, b: PolicyIn) {
  const wrong = policyProblems(b, (await loadOwn(tx, p.companyId)).list)
  if (wrong.length) throw badRequest(wrong.join(' '))
  const s = b.config.scope
  const known = async (list: string[], sql: string, what: string) => {
    if (!list.length) return
    const got = new Set((await tx.query<{ id: string }>(sql, [p.companyId, list])).rows.map(r => r.id)), no = list.filter(x => !got.has(x))
    if (no.length) throw badRequest(`${what} is not in your lists any more: ${no.slice(0, 3).join(', ')}.`)
  }
  await known(s.branches, 'SELECT id FROM branch WHERE company_id=$1 AND id = ANY($2)', 'A branch')
  await known([...new Set([...s.salesmen, ...b.config.sharing.map(x => x.userId).filter(x => x !== 'seller')])], 'SELECT id FROM app_user WHERE company_id=$1 AND id = ANY($2)', 'A salesman')
  await known(s.teams, 'SELECT id FROM crm_team WHERE company_id=$1 AND id = ANY($2)', 'A sales team')
  await known(s.customers, `SELECT id FROM party WHERE company_id=$1 AND id = ANY($2)`, 'A customer')
  await known(s.customerGroups, 'SELECT id FROM customer_group WHERE company_id=$1 AND id = ANY($2)', 'A customer group')
  await known([...new Set([...s.items, ...b.config.components.flatMap(c => c.method === 'product' ? c.rates.filter(r => r.by === 'item').map(r => r.id) : [])])], 'SELECT sku AS id FROM item WHERE company_id=$1 AND sku = ANY($2)', 'An item')
}
const addVersion = (tx: Tx, p: Principal, id: string, no: number, b: PolicyIn, appliesFrom: string, reason: string) => tx.query(
  `INSERT INTO commission_policy_version (company_id, policy_id, version_no, name, priority, effective_from, effective_to, applies_from, config, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
   ON CONFLICT (company_id, policy_id, version_no) DO UPDATE SET name=EXCLUDED.name, priority=EXCLUDED.priority, effective_from=EXCLUDED.effective_from, effective_to=EXCLUDED.effective_to, applies_from=EXCLUDED.applies_from, config=EXCLUDED.config, reason=EXCLUDED.reason, created_by=EXCLUDED.created_by, created_at=now()`,
  [p.companyId, id, no, b.name, b.priority, b.effectiveFrom, b.effectiveTo, appliesFrom, JSON.stringify(b.config), reason, p.userId])
const said = (x: Pick<PolicyRow, 'name' | 'priority' | 'effectiveFrom' | 'effectiveTo' | 'config'>) => ({ name: x.name, priority: x.priority, effectiveFrom: x.effectiveFrom, effectiveTo: x.effectiveTo, ...x.config })
/** Only what changed, old and new, for the history. */
function diff(a: Record<string, unknown>, b: Record<string, unknown>) {
  const before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
  const same = (x: unknown, y: unknown): boolean => x === y || (!!x && !!y && typeof x === 'object' && typeof y === 'object' && [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => same((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k])))
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[k], b[k])) { before[k] = a[k] ?? null; after[k] = b[k] ?? null }
  return { before, after }
}

const EARNING = `e.id, e.policy_id AS "policyId", v.name AS policy, p.code AS "policyCode", e.version_no AS "versionNo", to_char(e.period_start,'YYYY-MM-DD') AS "periodStart", to_char(e.period_end,'YYYY-MM-DD') AS "periodEnd", e.user_id AS "userId", u.name AS salesman, e.seller_id AS "sellerId", su.name AS seller,
  e.kind, e.ref_id AS "refId", e.doc_no AS "docNo", to_char(e.doc_date,'YYYY-MM-DD') AS date, e.customer_id AS "customerId", c.name AS customer, e.branch_id AS "branchId", b.name AS branch, e.sales, e.profit, e.collected, e.quantity, e.calculated, e.released, e.approved, e.settled, e.booked, e.waits, e.reason,
  e.detail, (e.refused IS NOT NULL AND e.refused = e.released AND e.released <> e.approved) AS refused,
  (SELECT jsonb_build_object('id', s.id, 'no', s.doc_no, 'status', s.status, 'amount', l.amount) FROM commission_sheet_line l JOIN commission_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id WHERE l.company_id=e.company_id AND l.earning_id=e.id AND l.open) AS sheet,
  COALESCE((SELECT sum(l.amount) FROM commission_settlement_line l JOIN commission_settlement s ON s.company_id=l.company_id AND s.id=l.settlement_id WHERE l.company_id=e.company_id AND l.earning_id=e.id AND s.status='Submitted'), 0) AS "inPayroll"
  FROM commission_earning e JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id JOIN app_user su ON su.company_id=e.company_id AND su.id=e.seller_id JOIN branch b ON b.company_id=e.company_id AND b.id=e.branch_id LEFT JOIN party c ON c.company_id=e.company_id AND c.id=e.customer_id
    LEFT JOIN commission_policy p ON p.company_id=e.company_id AND p.id=e.policy_id LEFT JOIN commission_policy_version v ON v.company_id=e.company_id AND v.policy_id=e.policy_id AND v.version_no=e.version_no`
type Num = string
export interface EarningRow { id: string; policyId: string | null; kind: string; waits: string; calculated: Num; released: Num; approved: Num; settled: Num; inPayroll: Num; refused: boolean; sheet: { id: string; no: string; status: string; amount: string } | null }
/** The four statuses of a row, each on its own: worked out, released, approved, settled. */
export function statuses(e: EarningRow) {
  const calc = D(e.calculated), rel = D(e.released), app = D(e.approved), set = D(e.settled), pay = D(e.inPayroll)
  return {
    calculation: e.kind === 'adjustment' ? 'Adjusted by hand' : calc.isZero() && !app.isZero() ? 'Reversed' : 'Calculated',
    eligibility: calc.isZero() && rel.isZero() ? 'Nothing due' : e.waits === 'approval' && app.isZero() ? 'Released on approval' : rel.eq(calc) ? 'Released' : rel.isZero() ? (e.waits === 'target' ? 'Waiting for target' : e.waits === 'rule' ? 'Held by the rule' : e.waits === 'period' ? 'Waiting for the period to end' : e.waits === 'day' ? 'Waiting for the calculation day' : 'Waiting for payment') : 'Part released',
    approval: e.sheet?.status === 'Submitted' ? 'Submitted' : e.sheet ? 'On a draft sheet' : e.refused ? 'Rejected' : rel.eq(app) ? (app.isZero() ? 'Not due yet' : 'Approved') : app.isZero() ? 'Ready for approval' : 'Change to approve',
    settlement: app.isZero() && set.isZero() ? 'Not due yet' : set.eq(app) ? (pay.gt(0) ? 'In payroll' : 'Settled') : set.isZero() ? 'Not settled' : set.abs().gt(app.abs()) ? 'To recover' : 'Part settled',
  }
}
const MONEY = ['estimated', 'earned', 'pendingApproval', 'pendingCollection', 'pendingTarget', 'pendingRule', 'approved', 'payable', 'paid'] as const
const RangeZ = z.object({ from: day.optional(), to: day.optional(), userId: z.string().max(80).optional(), policyId: z.string().max(80).optional() })
/** By the period of the commission; a sale's own date is on the row. */
async function earnings(tx: Tx, p: Principal, x: z.infer<typeof RangeZ> & { id?: string; sheetId?: string; settlementId?: string }) {
  return (await tx.query(`SELECT ${EARNING} WHERE e.company_id=$1 AND ${seesSql(p)} AND ($2::date IS NULL OR e.period_end >= $2) AND ($3::date IS NULL OR e.period_start <= $3) AND ($4::text IS NULL OR e.user_id=$4) AND ($5::text IS NULL OR e.policy_id=$5) AND ($6::text IS NULL OR e.id=$6)
      AND ($7::text IS NULL OR EXISTS (SELECT 1 FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND l.sheet_id=$7)) AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM commission_settlement_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND l.settlement_id=$8))
      ORDER BY e.doc_date DESC, e.doc_no DESC, u.name LIMIT 20000`, [p.companyId, x.from ?? null, x.to ?? null, x.userId ?? null, x.policyId ?? null, x.id ?? null, x.sheetId ?? null, x.settlementId ?? null])).rows
    .map(r => ({ ...r, ...statuses(r as EarningRow) }))
}

export async function commissionManagementRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- policies ---------------- */
  app.get('/commission-policies', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const r = rights(p), rows = await policyRows(tx, p)
      if (!r.all) return { rows, rights: r, choices: null, setting: null }
      const q = async (sql: string) => (await tx.query(sql, [p.companyId])).rows
      return {
        rows, rights: r, setting: await setting(tx, p.companyId),
        choices: {
          salesmen: await people(tx, p.companyId),
          everyone: await q('SELECT id, name FROM app_user WHERE company_id=$1 AND active ORDER BY name'),
          branches: (await q('SELECT id, name FROM branch WHERE company_id=$1 ORDER BY name')).filter(b => canBranch(p, b.id)),
          teams: await q('SELECT id, name FROM crm_team WHERE company_id=$1 AND active ORDER BY name'),
          customerGroups: await q('SELECT id, name FROM customer_group WHERE company_id=$1 ORDER BY name'),
          accounts: r.settings ? await q(`SELECT code AS id, name, type FROM account WHERE company_id=$1 AND active AND type IN ('expense','liability') ORDER BY code`) : [],
          // the monthly plans of Sales Commissions, to start a policy from
          plans: (await q(`SELECT c.user_id AS "userId", u.name, c.rate, c.target, c.bonus_rate AS "bonusRate", c.basis FROM commission_plan c JOIN app_user u ON u.company_id=c.company_id AND u.id=c.user_id WHERE c.company_id=$1 ORDER BY u.name`)),
        },
      }
    })
  })
  app.get('/commission-policies/:id', async req => { const p = me(req); view(p); return withCompany(db, p.companyId, tx => full(tx, p, idOf(req))) })
  app.post('/commission-policies', async req => {
    const p = me(req); need(p, 'policies', 'set up commission policies')
    const b = PolicyZ.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await checkPolicy(tx, p, b)
      const id = randomUUID(), code = await nextCode(tx, p.companyId, 'commission_policy', 'CP')
      await tx.query(`INSERT INTO commission_policy (company_id, id, code, created_by) VALUES ($1,$2,$3,$4)`, [p.companyId, id, code, p.userId])
      await addVersion(tx, p, id, 1, b, b.effectiveFrom, '')
      await audit(tx, p, 'create', 'commission_policy', id, null, { code, ...said(b) }, req.ip)
      return full(tx, p, id)
    })
  })
  app.put('/commission-policies/:id', async req => {
    const p = me(req), id = idOf(req); need(p, 'policies', 'change commission policies')
    const b = PolicyZ.parse(req.body), x = z.object({ rev: z.number().int().optional(), reason: z.string().trim().max(500).default(''), appliesFrom: optDay }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const was = await policy(tx, p, id)
      if (x.rev !== undefined && x.rev !== was.versionNo) throw changedSince(was.name)
      await checkPolicy(tx, p, b)
      const d = diff(said(was), said(b))
      if (!Object.keys(d.after).length) return full(tx, p, id)
      if (was.status === 'Draft') await addVersion(tx, p, id, was.versionNo, b, b.effectiveFrom, '')
      else {
        // in use: a change is a new version, and what was worked out and approved before keeps the one it was made with
        if (x.reason.length < 3) throw badRequest('Say why the policy is changed. It is kept in its history.')
        const from = x.appliesFrom ?? periodOf(today(), b.config.frequency).start
        if (from !== periodOf(from, 'monthly').start) throw badRequest('A change applies from the first day of a month.')
        if (from !== periodOf(from, b.config.frequency).start || from !== periodOf(from, was.config.frequency).start) throw badRequest(`A change of a policy paid ${was.config.frequency === b.config.frequency ? was.config.frequency : `${was.config.frequency}, then ${b.config.frequency},`} applies from the first day of a ${[was.config.frequency, b.config.frequency].includes('annually') ? 'year' : 'quarter'}.`)
        const no = was.versionNo + 1
        await addVersion(tx, p, id, no, b, from, x.reason)
        await tx.query('UPDATE commission_policy SET version_no=$3, updated_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, id, no])
      }
      await audit(tx, p, 'update', 'commission_policy', id, d.before, { ...d.after, ...(x.reason ? { reason: x.reason } : {}), ...(was.status !== 'Draft' ? { version: was.versionNo + 1, appliesFrom: x.appliesFrom ?? undefined } : {}) }, req.ip)
      if (was.status !== 'Draft') await runCalculation(tx, p, { how: 'manual', reason: `${b.name} changed`, ip: req.ip })
      return full(tx, p, id)
    })
  })
  app.post('/commission-policies/:id/:step', async req => {
    const p = me(req), { id, step } = z.object({ id: z.string(), step: z.enum(['activate', 'deactivate', 'recalculate']) }).parse(req.params)
    const b = z.object({ reason: z.string().trim().max(500).default(''), periodStart: optDay }).parse(req.body ?? {})
    need(p, step === 'recalculate' ? 'process' : 'activate', step === 'recalculate' ? 'recalculate commission' : `${step} commission policies`)
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const x = await policy(tx, p, id)
      if (step === 'recalculate') {
        // an approved period takes the latest version only when someone asks for it, with a reason; the difference is approved again
        if (!b.periodStart) throw badRequest('Choose the period.')
        if (b.reason.length < 3) throw badRequest('Say why the period is recalculated.')
        if (x.status === 'Draft') throw conflict(`${x.name} is not in use.`)
        const pin = (await tx.query<{ version_no: number }>('SELECT version_no FROM commission_period_version WHERE company_id=$1 AND policy_id=$2 AND period_start=$3', [p.companyId, id, b.periodStart])).rows[0]
        await tx.query(`INSERT INTO commission_period_version (company_id, policy_id, period_start, version_no, reason, set_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (company_id, policy_id, period_start) DO UPDATE SET version_no=EXCLUDED.version_no, reason=EXCLUDED.reason, set_by=EXCLUDED.set_by, set_at=now()`,
          [p.companyId, id, b.periodStart, x.versionNo, b.reason, p.userId])
        await audit(tx, p, 'recalculate', 'commission_policy', id, { period: b.periodStart, version: pin?.version_no ?? null }, { period: b.periodStart, version: x.versionNo, reason: b.reason }, req.ip)
        await runCalculation(tx, p, { how: 'recalculation', from: b.periodStart, to: periodOf(b.periodStart, x.config.frequency).end, reason: b.reason, ip: req.ip })
        return full(tx, p, id)
      }
      if ((step === 'activate') === (x.status === 'Active')) throw conflict(`${x.name} is already ${x.status.toLowerCase()}.`)
      if (step === 'activate') await checkPolicy(tx, p, { name: x.name, priority: x.priority, effectiveFrom: x.effectiveFrom, effectiveTo: x.effectiveTo, config: x.config })
      else if (x.status !== 'Active') throw conflict(`${x.name} is not in use.`)
      await tx.query(`UPDATE commission_policy SET status=$3, inactive_from=$4, updated_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, id, step === 'activate' ? 'Active' : 'Inactive', step === 'activate' ? null : new Date(Date.parse(today()) + 86400000).toISOString().slice(0, 10)])
      await audit(tx, p, step, 'commission_policy', id, { status: x.status }, { status: step === 'activate' ? 'Active' : 'Inactive', ...(b.reason ? { reason: b.reason } : {}) }, req.ip)
      await runCalculation(tx, p, { how: 'manual', reason: `${x.name} ${step === 'activate' ? 'activated' : 'made inactive'}`, ip: req.ip })
      return full(tx, p, id)
    })
  })
  app.delete('/commission-policies/:id', async req => {
    const p = me(req), id = idOf(req); need(p, 'policies', 'delete commission policies')
    return withCompany(db, p.companyId, async tx => {
      const x = await policy(tx, p, id)
      if (x.status !== 'Draft') throw conflict(`${x.name} has been in use, so it is kept. Make it inactive instead.`)
      await tx.query('DELETE FROM commission_policy WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'commission_policy', id, { code: x.code, ...said(x) }, null, req.ip)
      return { ok: true }
    })
  })

  /* ---------------- simulator: reads only ---------------- */
  const amount = (field: string, max = '999999999') => z.union([z.string(), z.number()]).transform((v, ctx) => { try { return parseDec(v === '' ? '0' : v, field, { min: 0, max }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message + '.' }); return z.NEVER } })
  const SampleZ = z.object({ date: day, userId: z.string().max(80), sales: amount('Sales'), cost: amount('Cost'), quantity: amount('Quantity').default(D(1)), returned: amount('Returned').default(D(0)), paid: amount('Paid %', '100').default(D(100)), item: z.string().max(200).default(''), category: z.string().max(200).default(''), brand: z.string().max(200).default(''), customerId: z.string().max(80).default(''), branchId: z.string().max(80).default('') })
  app.post('/commission-policies/simulate', async req => {
    const p = me(req); need(p, 'policies', 'test commission policies')
    const b = z.object({ policies: z.array(z.object({ id: z.string().max(80).optional(), policy: PolicyZ.optional() })).min(1).max(6), data: z.enum(['history', 'sample']), from: day, to: day, targets: z.record(z.string(), amount('Target')).default({}), samples: z.array(SampleZ).max(100).default([]) }).parse(req.body)
    if (b.to < b.from) throw badRequest('The end date is before the start date.')
    if (Date.parse(b.to) - Date.parse(b.from) > 750 * 86400000) throw badRequest('Test at most two years at a time.')
    return withCompany(db, p.companyId, async tx => {
      const names = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(u => [u.id, u.name]))
      const list: Policy[] = [], own = (await loadOwn(tx, p.companyId)).list
      for (const [i, x] of b.policies.entries()) {
        const saved = x.id ? await policy(tx, p, x.id) : null, use = x.policy ?? (saved && { name: saved.name, priority: saved.priority, effectiveFrom: saved.effectiveFrom, effectiveTo: saved.effectiveTo, config: saved.config })
        if (!use) throw badRequest('Choose a policy to test.')
        const wrong = policyProblems(use, own)
        if (wrong.length) throw badRequest(`${use.name}: ${wrong.join(' ')}`)
        // tested on the whole range, whatever dates it will run on later
        list.push({ id: x.policy ? `test-${i}` : x.id!, code: saved?.code ?? `Test ${i + 1}`, inactiveFrom: null, pinned: new Map(), versions: [{ no: 1, name: use.name, priority: use.priority, appliesFrom: b.from, effectiveFrom: b.from, effectiveTo: b.to, config: use.config }] })
      }
      const items = new Map((await tx.query(`SELECT sku, name, category, brand, cat_id, item_group FROM item WHERE company_id=$1 AND sku = ANY($2)`, [p.companyId, b.samples.map(s => s.item)])).rows.map(r => [r.sku as string, r]))
      const customers = new Map((await tx.query(`SELECT id, name, customer_group_id AS g FROM party WHERE company_id=$1 AND id = ANY($2)`, [p.companyId, b.samples.map(s => s.customerId)])).rows.map(r => [r.id as string, r]))
      const chain = await categoryChains(tx, p.companyId)
      const samples = (): Sale[] => b.samples.map((s, i) => {
        const left = Decimal.max(0, s.sales.minus(s.returned)), part = s.sales.isZero() ? D(0) : left.div(s.sales), paid = left.mul(s.paid).div(100), it = items.get(s.item)
        return { kind: 'invoice', id: `sample-${i}`, no: `Sample ${i + 1}`, date: s.date, branchId: s.branchId, customerId: s.customerId, customer: customers.get(s.customerId)?.name ?? '', groupId: customers.get(s.customerId)?.g ?? null, currency: '', rate: '1',
          net: left, due: left, paid, money: paid.isZero() ? [] : [{ date: s.date, no: '', amount: paid }], discountPct: D(0), till: false, newCustomer: false, sellers: [{ userId: s.userId, percent: '100' }],
          lines: [{ no: 1, sku: s.item, name: it?.name ?? '', category: s.category ? '' : it?.category ?? '', cats: s.category ? [...chain(s.category), s.category] : chain(it?.cat_id ?? null, it?.item_group), brand: s.brand || (it?.brand ?? ''), qty: s.quantity.mul(part), net: left, profit: left.minus(s.cost.mul(part)) }] }
      })
      const typed = new Map(Object.entries(b.targets))
      // each policy by itself, so that methods can be compared on the same sales
      const world = await loadWorld(tx, p.companyId, { policies: list, from: b.from, to: b.to }), sales = b.data === 'sample' ? samples() : world.sales
      const targetOf: typeof world.targetOf = (u, m, x) => typed.get(u) ?? world.targetOf(u, m, x)
      const out = list.map(one => {
        const r = calculate({ ...world, sales, targetOf, policies: [one] }), sum = (k: 'calculated' | 'released') => r.earned.reduce((s, e) => s.plus(e[k]), D(0)).toFixed(2)
        return { id: one.id, name: one.versions[0]!.name, total: sum('calculated'), released: sum('released'), sales: new Set(r.earned.filter(e => !e.calculated.isZero()).map(e => e.ref)).size,
          people: r.summaries.map(s => ({ userId: s.sellerId, name: names.get(s.sellerId) ?? '', start: s.period.start, end: s.period.end, sales: s.sales.toFixed(2), profit: s.profit.toFixed(2), collected: s.collected.toFixed(2), quantity: s.qty.toString(), target: s.target?.toFixed(2) ?? null, achieved: s.achieved?.toFixed(1) ?? null, commission: s.commission.toFixed(2), notes: s.notes, logic: s.logic ?? null })),
          rows: r.earned.slice(0, 2000).map(e => ({ key: `${e.period.start}|${e.userId}|${e.sellerId}|${e.ref}`, docNo: e.no, refId: b.data === 'history' && e.kind === 'invoice' ? e.ref : null, date: e.date, customer: sales.find(s => s.id === e.ref)?.customer ?? '', salesman: names.get(e.userId) ?? '', sales: e.sales.toFixed(2), profit: e.profit.toFixed(2), collected: e.collected.toFixed(2), calculated: e.calculated.toFixed(2), released: e.released.toFixed(2), paidPct: e.paidPct, parts: e.parts, lines: e.lines, logic: e.logic ?? null })),
          skipped: r.skipped.slice(0, 200).map(s => ({ no: s.no, salesman: names.get(s.sellerId) ?? '', why: s.why })) }
      })
      return { tested: sales.length, policies: out }
    })
  })

  /* ---------------- the logic builder ---------------- */
  /** Reads a rule while it is being built: what is wrong with each step, its formula, and its result on the figures typed to try it. */
  app.post('/commission-policies/check', async req => {
    const p = me(req); need(p, 'policies', 'set up commission policies')
    const b = z.object({ logic: z.object({ steps: z.array(z.unknown()).max(20, 'Use at most 20 steps.'), earned: z.string().max(60).default(''), share: z.string().max(60).nullish(), held: z.enum(['carry', 'drop']).default('carry') }), byShare: z.boolean().default(false), values: z.record(z.string().max(60), z.string().max(30)).default({}) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const own = (await loadOwn(tx, p.companyId)).list, problems: Problem[] = [], good: Step[] = []
      let broken = -1
      b.logic.steps.forEach((s, i) => { const r = StepZ.safeParse(s); if (r.success) { if (broken < 0) good.push(r.data) } else { if (broken < 0) broken = i; problems.push({ step: i, text: [...new Set(r.error.issues.map(x => x.message))].slice(0, 2).join(' ') }) } })
      if (!good.length) return { problems, formulas: [], uses: [], results: [], earned: null, share: null, notes: [] }
      // one step cannot be read yet: the ones above it still show their result
      const r = compile(LogicZ.parse({ ...b.logic, steps: good, earned: b.logic.earned || '-', share: b.byShare ? b.logic.share || '-' : null }), own)
      problems.unshift(...r.problems.filter(x => broken < 0 || x.step !== null))
      const whole = r.ok ?? compile(LogicZ.parse({ steps: good.map(s => ({ ...s, unit: 'amount' })), earned: good.at(-1)!.name }), own).ok
      if (!whole) return { problems, formulas: r.formulas, uses: [], results: [], earned: null, share: null, notes: [] }
      const unit = (n: string) => [...FIGURES, ...own].find(f => f.name === n)!.unit, typed = (n: string) => { try { const v = parseDec(b.values[n] || '0', n, { min: '-999999999999', max: '999999999999' }); return unit(n) === 'percent' ? v.div(100) : v } catch { return D(0) } }
      const out = work(whole, typed)
      return { problems, formulas: r.formulas, uses: [...whole.uses].map(name => ({ name, unit: unit(name) })), results: out.steps.map((s, i) => ({ name: s.name, unit: good[i]!.unit, value: s.value.toDecimalPlaces(6).toString() })), earned: r.ok ? out.earned.toFixed(2) : null, share: r.ok?.share ? out.share.toDecimalPlaces(6).toString() : null, notes: out.notes }
    })
  })
  /* figures the company enters itself */
  const monthZ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the month.')
  const figureRows = async (tx: Tx, companyId: string) => {
    const versions = (await tx.query<{ name: string; config: PolicyIn['config'] }>(`SELECT v.name, v.config FROM commission_policy_version v WHERE v.company_id=$1 AND jsonb_typeof(v.config->'logic')='object'`, [companyId])).rows, { defs, list } = await loadOwn(tx, companyId)
    const by = versions.map(v => ({ name: v.name, uses: compile({ ...v.config.logic!, share: null }, list).ok?.uses ?? new Set<string>(), steps: v.config.logic!.steps.map(s => s.name.toLowerCase()) }))
    return { rows: defs.map(d => ({ ...d, usedBy: [...new Set(by.filter(v => v.uses.has(d.name)).map(v => v.name))] })), steps: by }
  }
  app.get('/commission-policies/figures', async req => {
    const p = me(req); view(p)
    const r = rights(p)
    if (!r.all) throw forbidden('Your role cannot see the figures of other salesmen.')
    return withCompany(db, p.companyId, async tx => ({ ready: FIGURES, own: (await figureRows(tx, p.companyId)).rows, rights: r }))
  })
  app.post('/commission-policies/figures', async req => {
    const p = me(req); need(p, 'policies', 'add figures for commission')
    const b = z.object({ name: nameZ, unit: z.enum(['amount', 'percent', 'number']), over: z.enum(['sum', 'average']).default('sum') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const low = b.name.toLowerCase(), had = await figureRows(tx, p.companyId)
      if (FIGURES.some(f => f.name.toLowerCase() === low) || had.rows.some(f => f.name.toLowerCase() === low)) throw conflict(`There is already a figure called ${b.name}.`)
      if (['if', 'and', 'or', 'not', 'min', 'max', 'round', 'abs', 'band', 'parts'].includes(low)) throw badRequest(`"${b.name}" is a word formulas use. Choose another name.`)
      const step = had.steps.find(v => v.steps.includes(low))
      if (step) throw conflict(`${step.name} already has a step called ${b.name}. Choose another name.`)
      const id = randomUUID()
      await tx.query('INSERT INTO commission_figure (company_id, id, name, unit, over, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, b.name, b.unit, b.over, p.userId])
      await audit(tx, p, 'create', 'commission_figure', id, null, b, req.ip)
      return { id, ...b, usedBy: [] }
    })
  })
  app.delete('/commission-policies/figures/:id', async req => {
    const p = me(req), id = idOf(req); need(p, 'policies', 'delete figures for commission')
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const f = (await figureRows(tx, p.companyId)).rows.find(x => x.id === id)
      if (!f) throw notFound('Figure')
      if (f.usedBy.length) throw conflict(`${f.name} is used by ${f.usedBy.slice(0, 3).join(', ')}, so it is kept.`)
      await tx.query('DELETE FROM commission_figure WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'commission_figure', id, { name: f.name, unit: f.unit }, null, req.ip)
      return { ok: true }
    })
  })
  const figureValues = async (tx: Tx, p: Principal, month: string) => ({ month, rights: rights(p), figures: (await figureRows(tx, p.companyId)).rows, people: await people(tx, p.companyId), values: (await tx.query(`SELECT figure_id AS "figureId", user_id AS "userId", trim_scale(value)::text AS value FROM commission_figure_value WHERE company_id=$1 AND month=$2`, [p.companyId, month])).rows })
  app.get('/commission-targets/figures/:month', async req => {
    const p = me(req); view(p); const month = monthZ.parse((req.params as { month: string }).month)
    if (!rights(p).all && !rights(p).targets) throw forbidden('Your role cannot see the figures of other salesmen.')
    return withCompany(db, p.companyId, tx => figureValues(tx, p, month))
  })
  app.put('/commission-targets/figures/:month', async req => {
    const p = me(req); need(p, 'targets', 'enter figures for commission'); const month = monthZ.parse((req.params as { month: string }).month)
    const b = z.object({ values: z.array(z.object({ figureId: z.string().max(80), userId: z.string().max(80), value: z.union([z.string(), z.number()]).transform((v, ctx) => { if (String(v).trim() === '') return null; try { return parseDec(v, 'The figure', { dp: 4, min: '-999999999', max: '999999999' }).toString() } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message + '.' }); return z.NEVER } }) })).max(5000) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const defs = new Map((await loadOwn(tx, p.companyId)).defs.map(d => [d.id, d.name])), was = new Map((await figureValues(tx, p, month)).values.map(v => [`${v.figureId}|${v.userId}`, v.value as string]))
      const who = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(u => [u.id, u.name])), before: Record<string, unknown> = {}, after: Record<string, unknown> = {}
      for (const v of b.values) {
        if (!defs.has(v.figureId) || !who.has(v.userId)) throw badRequest('A figure or salesman is not in your lists any more. Open the page again.')
        const old = was.get(`${v.figureId}|${v.userId}`) ?? null
        if (old === null ? v.value === null : v.value !== null && D(old).eq(v.value)) continue
        if (v.userId === p.userId && !isFullAdmin(p)) throw forbidden('This is your own figure, so someone else has to enter it.')
        if (v.value === null) await tx.query('DELETE FROM commission_figure_value WHERE company_id=$1 AND figure_id=$2 AND user_id=$3 AND month=$4', [p.companyId, v.figureId, v.userId, month])
        else await tx.query('INSERT INTO commission_figure_value (company_id, figure_id, user_id, month, value, set_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (company_id, figure_id, user_id, month) DO UPDATE SET value=EXCLUDED.value, set_by=EXCLUDED.set_by, set_at=now()', [p.companyId, v.figureId, v.userId, month, v.value, p.userId])
        const k = `${defs.get(v.figureId)}, ${who.get(v.userId)}`; before[k] = old; after[k] = v.value
      }
      if (Object.keys(after).length) {
        await audit(tx, p, 'update', 'commission_figure', month, before, { month, ...after }, req.ip)
        await runCalculation(tx, p, { how: 'manual', reason: `Own figures of ${month} entered`, ip: req.ip })
      }
      return figureValues(tx, p, month)
    })
  })

  /* ---------------- settings ---------------- */
  app.put('/commission-policies/settings', async req => {
    const p = me(req); need(p, 'settings', 'change commission settings')
    const b = z.object({ expenseAccount: z.string().max(40), payableAccount: z.string().max(40), stage: z.enum(['earned', 'approved', 'settled']), settleBy: z.enum(['payroll', 'payment']), auto: z.boolean(), version: z.number().int().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const was = await setting(tx, p.companyId)
      if (b.version !== undefined && b.version !== was.version) throw changedSince('Commission settings')
      const types = new Map((await tx.query<{ code: string; type: string }>(`SELECT code, type FROM account WHERE company_id=$1 AND active AND code = ANY($2)`, [p.companyId, [b.expenseAccount, b.payableAccount]])).rows.map(a => [a.code, a.type.toLowerCase()]))
      if (types.get(b.expenseAccount) !== 'expense') throw badRequest('Choose an expense account for commission.')
      if (types.get(b.payableAccount) !== 'liability') throw badRequest('Choose a liability account for commission payable.')
      const open = D((await tx.query<{ v: string }>('SELECT COALESCE(sum(booked - settled), 0) AS v FROM commission_earning WHERE company_id=$1', [p.companyId])).rows[0]!.v)
      const booked = (await tx.query('SELECT 1 FROM commission_earning WHERE company_id=$1 AND booked <> settled LIMIT 1', [p.companyId])).rowCount
      if (booked && b.payableAccount !== was.payableAccount) throw conflict(`${open.toFixed(2)} is still owed on account ${was.payableAccount}. Settle it before you change the payable account.`)
      await tx.query(`INSERT INTO commission_setting (company_id, expense_account, payable_account, stage, settle_by, auto_calculate, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (company_id) DO UPDATE SET expense_account=$2, payable_account=$3, stage=$4, settle_by=$5, auto_calculate=$6, updated_by=$7, updated_at=now(), version=commission_setting.version+1`, [p.companyId, b.expenseAccount, b.payableAccount, b.stage, b.settleBy, b.auto, p.userId])
      const now = await setting(tx, p.companyId), d = diff({ ...was, version: 0, lastRunAt: null }, { ...now, version: 0, lastRunAt: null })
      if (Object.keys(d.after).length) await audit(tx, p, 'update', 'commission_setting', p.companyId, d.before, d.after, req.ip)
      // booked at another stage from now on: only the difference is posted, so nothing is an expense twice
      if (b.stage !== was.stage) await book(tx, p, { type: 'commission_setting', id: randomUUID(), narration: `Sales commission is now booked when ${({ earned: 'earned', approved: 'approved', settled: 'settled' } as Record<Stage, string>)[b.stage]}` })
      return now
    })
  })

  /* ---------------- processing ---------------- */
  app.get('/commission-processing', async req => {
    const p = me(req); view(p)
    const q = RangeZ.parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const r = rights(p), rows = await earnings(tx, p, q)
      const last = (await tx.query(`SELECT c.how, to_char(c.run_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD"T"HH24:MI') AS at, u.name AS by, c.changed, c.total, c.reason, to_char(c.period_from,'YYYY-MM-DD') AS from, to_char(c.period_to,'YYYY-MM-DD') AS to FROM commission_calculation c LEFT JOIN app_user u ON u.company_id=c.company_id AND u.id=c.run_by WHERE c.company_id=$1 ORDER BY c.run_at DESC LIMIT 20`, [p.companyId])).rows
      return { rows, rights: r, runs: r.all ? last : [], salesmen: r.all ? await people(tx, p.companyId) : [], branches: r.adjust ? (await tx.query('SELECT id, name FROM branch WHERE company_id=$1 ORDER BY name', [p.companyId])).rows : [], setting: r.all ? await setting(tx, p.companyId) : null, me: p.userId, admin: isFullAdmin(p) }
    })
  })
  app.post('/commission-processing/calculate', async req => {
    const p = me(req); need(p, 'process', 'calculate commission')
    const b = z.object({ from: optDay, to: optDay }).parse(req.body ?? {})
    if (b.from && b.to && b.to < b.from) throw badRequest('The end date is before the start date.')
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query(`SELECT 1 FROM commission_policy WHERE company_id=$1 AND status <> 'Draft'`, [p.companyId])).rowCount) throw conflict('No commission policy is active yet. Activate one on Commission Policies first.')
      return runCalculation(tx, p, { how: 'manual', ...b, ip: req.ip })
    })
  })
  /** What a calculation would change, without keeping anything. */
  app.get('/commission-processing/preview', async req => {
    const p = me(req); need(p, 'process', 'calculate commission')
    const q = RangeZ.parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const res = calculate(await loadWorld(tx, p.companyId)), mine = res.earned.filter(e => (!q.from || e.period.end >= q.from) && (!q.to || e.period.start <= q.to))
      const names = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(u => [u.id, u.name]))
      const now = new Map((await tx.query(`SELECT user_id, sum(calculated) AS c, sum(released) AS r FROM commission_earning WHERE company_id=$1 AND policy_id IS NOT NULL AND ($2::date IS NULL OR period_end >= $2) AND ($3::date IS NULL OR period_start <= $3) GROUP BY user_id`, [p.companyId, q.from ?? null, q.to ?? null])).rows.map(r => [r.user_id as string, r]))
      const by = new Map<string, { calculated: Decimal; released: Decimal; sales: number }>()
      for (const e of mine) { const x = by.get(e.userId) ?? { calculated: D(0), released: D(0), sales: 0 }; by.set(e.userId, { calculated: x.calculated.plus(e.calculated), released: x.released.plus(e.released), sales: x.sales + 1 }) }
      return { rows: [...new Set([...by.keys(), ...now.keys()])].map(u => ({ userId: u, salesman: names.get(u) ?? '', sales: by.get(u)?.sales ?? 0, before: D(now.get(u)?.c).toFixed(2), calculated: (by.get(u)?.calculated ?? D(0)).toFixed(2), released: (by.get(u)?.released ?? D(0)).toFixed(2) })).sort((a, b) => a.salesman.localeCompare(b.salesman)),
        skipped: res.skipped.slice(0, 500).map(s => ({ no: s.no, salesman: names.get(s.sellerId) ?? '', why: s.why })) }
    })
  })
  app.post('/commission-processing/sheets', async req => {
    const p = me(req), b = z.object({ userIds: z.array(z.string().max(80)).max(500).default([]), from: optDay, to: optDay, note: z.string().trim().max(500).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => ({ sheets: await prepareSheets(tx, p, b, req.ip) }))
  })
  app.post('/commission-processing/adjustments', async req => {
    const p = me(req); need(p, 'adjust', 'adjust commission')
    const b = z.object({ userId: z.string().min(1, 'Choose the salesman.').max(80), date: day, branchId: z.string().min(1, 'Choose the branch.').max(80), reason: reasonZ, refNo: z.string().trim().max(60).default(''),
      amount: z.union([z.string(), z.number()]).transform((v, ctx) => { try { return parseDec(v, 'Amount', { dp: 2, min: '-99999999', max: '99999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message + '.' }); return z.NEVER } }).refine(v => !v.isZero(), 'Enter the amount: above zero to add, below zero to take off.') }).parse(req.body)
    if (b.date > today()) throw badRequest('The date cannot be in the future.')
    if (b.userId === p.userId && !isFullAdmin(p)) throw forbidden('This is your own commission, so someone else has to adjust it.')
    return withCompany(db, p.companyId, async tx => {
      const u = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, b.userId])).rows[0]
      if (!u) throw badRequest('Choose the salesman.')
      if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw badRequest('Choose the branch.')
      const id = randomUUID(), at = periodOf(b.date, 'monthly'), no = await nextCode(tx, p.companyId, 'commission_adjustment', 'ADJ', 5)
      await tx.query(`INSERT INTO commission_earning (company_id, id, period_start, period_end, user_id, seller_id, kind, ref_id, doc_no, doc_date, branch_id, calculated, released, reason, detail, created_by) VALUES ($1,$2,$3,$4,$5,$5,'adjustment',$2,$6,$7,$8,$9,$9,$10,$11,$12)`,
        [p.companyId, id, at.start, at.end, b.userId, no, b.date, b.branchId, b.amount.toFixed(2), b.reason, JSON.stringify({ parts: [], lines: [], refNo: b.refNo }), p.userId])
      await audit(tx, p, 'create', 'commission_adjustment', id, null, { no, salesman: u.name, amount: b.amount.toFixed(2), date: b.date, reason: b.reason, ...(b.refNo ? { refNo: b.refNo } : {}) }, req.ip)
      if ((await setting(tx, p.companyId)).stage === 'earned') await book(tx, p, { type: 'commission_adjustment', id, narration: `Commission adjustment ${no}: ${u.name}` })
      return (await earnings(tx, p, { id }))[0]
    })
  })
  app.delete('/commission-processing/adjustments/:id', async req => {
    const p = me(req), id = idOf(req); need(p, 'adjust', 'adjust commission')
    return withCompany(db, p.companyId, async tx => {
      const e = (await tx.query<{ doc_no: string; calculated: string; reason: string; user_id: string; used: boolean; booked: string }>(`SELECT doc_no, calculated, reason, user_id, booked, (approved <> 0 OR EXISTS (SELECT 1 FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id)) AS used FROM commission_earning e WHERE company_id=$1 AND id=$2 AND kind='adjustment' FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!e) throw notFound('Adjustment')
      if (e.used || !D(e.booked).isZero()) throw conflict(`${e.doc_no} is on an approval sheet or booked already. Enter another adjustment to correct it.`)
      await tx.query('DELETE FROM commission_earning WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'commission_adjustment', id, { no: e.doc_no, amount: e.calculated, reason: e.reason }, null, req.ip)
      return { ok: true }
    })
  })
  /** Commission turned down can be sent again, after someone looked at it. */
  app.post('/commission-processing/send-again', async req => {
    const p = me(req); need(p, 'process', 'prepare commission for approval')
    const b = z.object({ ids: z.array(z.string().max(80)).min(1).max(5000), reason: reasonZ }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const n = (await tx.query(`UPDATE commission_earning SET refused=NULL, updated_at=now() WHERE company_id=$1 AND id = ANY($2) AND refused IS NOT NULL`, [p.companyId, b.ids])).rowCount ?? 0
      if (!n) throw conflict('None of these was rejected.')
      await audit(tx, p, 'send_again', 'commission_earning', b.ids[0]!, null, { rows: n, reason: b.reason }, req.ip)
      if ((await setting(tx, p.companyId)).stage === 'earned') await book(tx, p, { type: 'commission_calculation', id: randomUUID(), narration: 'Sales commission sent for approval again' })
      return { rows: n }
    })
  })
  /* several salesmen on one invoice */
  const share = async (tx: Tx, p: Principal, no: string) => {
    const v = (await tx.query(`SELECT v.id, v.doc_no AS "docNo", to_char(v.doc_date,'YYYY-MM-DD') AS date, c.name AS customer, v.subtotal, v.salesman_id AS "salesmanId", u.name AS salesman, v.branch_id AS "branchId" FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id LEFT JOIN app_user u ON u.company_id=v.company_id AND u.id=v.salesman_id
        WHERE v.company_id=$1 AND (v.id=$2 OR lower(v.doc_no)=lower($2)) AND NOT v.opening`, [p.companyId, no.trim()])).rows[0]
    if (!v || !canBranch(p, v.branchId)) throw notFound('Invoice')
    const shares = (await tx.query(`SELECT s.user_id AS "userId", u.name, s.percent FROM commission_invoice_share s JOIN app_user u ON u.company_id=s.company_id AND u.id=s.user_id WHERE s.company_id=$1 AND s.invoice_id=$2 ORDER BY s.percent DESC, u.name`, [p.companyId, v.id])).rows
    return { ...v, shares, approved: !!(await tx.query('SELECT 1 FROM commission_earning WHERE company_id=$1 AND ref_id=$2 AND approved <> 0', [p.companyId, v.id])).rowCount }
  }
  app.get('/commission-processing/shares/:id', async req => { const p = me(req); need(p, 'adjust', 'share an invoice between salesmen'); return withCompany(db, p.companyId, tx => share(tx, p, idOf(req))) })
  app.put('/commission-processing/shares/:id', async req => {
    const p = me(req); need(p, 'adjust', 'share an invoice between salesmen')
    const b = z.object({ shares: z.array(z.object({ userId: z.string().min(1, 'Choose the salesman.').max(80), percent: z.union([z.string(), z.number()]).transform((v, ctx) => { try { return parseDec(v, 'Share %', { min: '0.001', max: '100', dp: 3 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message + '.' }); return z.NEVER } }) })).max(20), reason: reasonZ }).parse(req.body)
    const sum = b.shares.reduce((s, x) => s.plus(x.percent), D(0))
    if (b.shares.length && !sum.eq(100)) throw badRequest(`The shares come to ${sum.toString()}%. They must come to 100%.`)
    if (new Set(b.shares.map(x => x.userId)).size !== b.shares.length) throw badRequest('The same salesman is listed twice.')
    if (!isFullAdmin(p) && b.shares.some(x => x.userId === p.userId)) throw forbidden('Someone else has to give you a share.')
    return withCompany(db, p.companyId, async tx => {
      await lock(tx, p.companyId)
      const was = await share(tx, p, idOf(req))
      await tx.query('DELETE FROM commission_invoice_share WHERE company_id=$1 AND invoice_id=$2', [p.companyId, was.id])
      for (const x of b.shares) await tx.query('INSERT INTO commission_invoice_share (company_id, invoice_id, user_id, percent, set_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, was.id, x.userId, x.percent.toFixed(3), p.userId])
      const now = await share(tx, p, was.id), brief = (s: typeof now) => s.shares.map((x: { name: string; percent: string }) => ({ name: x.name, percent: x.percent }))
      await audit(tx, p, 'update', 'commission_invoice_share', was.id, { invoice: was.docNo, shares: brief(was) }, { invoice: was.docNo, shares: brief(now), reason: b.reason }, req.ip)
      await runCalculation(tx, p, { how: 'manual', reason: `${was.docNo} shared: ${b.reason}`, ip: req.ip })
      return now
    })
  })

  /* ---------------- approvals ---------------- */
  app.get('/commission-approvals', async req => { const p = me(req); view(p); return withCompany(db, p.companyId, async tx => ({ rows: await sheets(tx, p), rights: rights(p) })) })
  app.get('/commission-approvals/:id', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const s = await sheet(tx, p, idOf(req)), on = new Map((await tx.query<{ earning_id: string; amount: string }>('SELECT earning_id, amount FROM commission_sheet_line WHERE company_id=$1 AND sheet_id=$2', [p.companyId, s.id])).rows.map(l => [l.earning_id, l.amount]))
      return { ...s, lines: (await earnings(tx, p, { sheetId: s.id })).map(e => ({ ...e, amount: on.get(e.id)! })) }
    })
  })
  const Step = z.enum(['submit', 'approve', 'reject', 'refresh', 'recall', 'discard'])
  const oneStep = (tx: Tx, p: Principal, id: string, step: z.infer<typeof Step>, reason: string, ip: string) => step === 'submit' ? submitSheet(tx, p, id, reason, ip) : step === 'approve' || step === 'reject' ? decideSheet(tx, p, id, step === 'approve', reason, ip) : sheetStep(tx, p, id, step, reason, ip)
  app.post('/commission-approvals/:id/:step', async req => {
    const p = me(req), x = z.object({ id: z.string(), step: Step }).parse(req.params), b = z.object({ reason: z.string().trim().max(500).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => ({ sheet: await oneStep(tx, p, x.id, x.step, b.reason, req.ip) }))
  })
  /** Many sheets at once. Each is its own step: one that cannot go on says why, and the others still do. */
  app.post('/commission-approvals/many', async req => {
    const p = me(req), b = z.object({ ids: z.array(z.string().max(80)).min(1, 'Choose at least one sheet.').max(200), step: z.enum(['submit', 'approve', 'reject']), reason: z.string().trim().max(500).default('') }).parse(req.body)
    if (b.step === 'reject' && b.reason.length < 3) throw badRequest('Say why they are rejected.')
    const results: { id: string; docNo: string; ok: boolean; status: string; problem: string }[] = []
    for (const id of new Set(b.ids)) {
      try { const s = await withCompany(db, p.companyId, tx => oneStep(tx, p, id, b.step, b.reason, req.ip)); results.push({ id, docNo: s!.docNo, ok: true, status: s!.status, problem: '' }) } catch (e) {
        if (!(e as { status?: number }).status || (e as { status: number }).status >= 500) throw e
        results.push({ id, docNo: '', ok: false, status: '', problem: (e as Error).message })
      }
    }
    return { done: results.filter(r => r.ok).length, results }
  })

  /* ---------------- settlements ---------------- */
  const SettleZ = z.object({ method: z.enum(['payroll', 'payment']), date: day, bankAccount: z.string().max(40).nullish().transform(v => v || null), reference: z.string().trim().max(120).default(''), note: z.string().trim().max(500).default('') })
  app.get('/commission-settlements', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const r = rights(p), base = (await tx.query<{ c: string }>('SELECT base_currency AS c FROM company WHERE id=$1', [p.companyId])).rows[0]!.c
      return { rows: await settlements(tx, p), owed: await owed(tx, p), rights: r, setting: r.all ? await setting(tx, p.companyId) : null, me: p.userId, admin: isFullAdmin(p),
        banks: r.settle ? (await tx.query(`SELECT a.code AS id, COALESCE(b.bank_name || ' ' || b.account_no, a.name) AS name FROM account a LEFT JOIN LATERAL (SELECT * FROM bank_account x WHERE x.company_id=a.company_id AND x.account=a.code AND x.active LIMIT 1) b ON true WHERE a.company_id=$1 AND a.active AND (a.purpose='cash' OR b.id IS NOT NULL) AND COALESCE(b.currency,$2)=$2 ORDER BY a.code`, [p.companyId, base])).rows : [] }
    })
  })
  app.get('/commission-settlements/:id', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const s = await settlement(tx, p, idOf(req)), on = new Map((await tx.query<{ earning_id: string; amount: string }>('SELECT earning_id, amount FROM commission_settlement_line WHERE company_id=$1 AND settlement_id=$2', [p.companyId, s.id])).rows.map(l => [l.earning_id, l.amount]))
      return { ...s, lines: (await earnings(tx, p, { settlementId: s.id })).map(e => ({ ...e, amount: on.get(e.id)! })) }
    })
  })
  app.post('/commission-settlements', async req => {
    const p = me(req), b = SettleZ.extend({ userIds: z.array(z.string().max(80)).min(1, 'Choose at least one salesman.').max(500) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => ({ settlements: await prepareSettlements(tx, p, b, req.ip) }))
  })
  app.put('/commission-settlements/:id', async req => { const p = me(req), b = SettleZ.parse(req.body); return withCompany(db, p.companyId, tx => editSettlement(tx, p, idOf(req), b, req.ip)) })
  app.post('/commission-settlements/:id/:step', async req => {
    const p = me(req), x = z.object({ id: z.string(), step: z.enum(['submit', 'discard', 'cancel']) }).parse(req.params), b = z.object({ reason: z.string().trim().max(500).default('') }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => ({ settlement: await settlementStep(tx, p, x.id, x.step, b.reason, req.ip) }))
  })

  /* ---------------- dashboard and reports ---------------- */
  /** Sales, profit and collections of each salesman, straight from the books, whether a policy pays on them or not. */
  async function performance(tx: Tx, p: Principal, from: string, to: string) {
    const r = rights(p), sales = (await loadSales(tx, p.companyId, { from, to, paidToo: true })).filter(s => p.branches === 'all' || !r.all || canBranch(p, s.branchId))
    const by = new Map<string, { sales: Decimal; profit: Decimal; collected: Decimal; quantity: Decimal; invoices: number }>(), months = new Map<string, Map<string, { sales: Decimal; profit: Decimal; collected: Decimal }>>()
    const at = (u: string) => { let x = by.get(u); if (!x) by.set(u, x = { sales: D(0), profit: D(0), collected: D(0), quantity: D(0), invoices: 0 }); return x }
    const mon = (u: string, d: string) => { let m = months.get(u); if (!m) months.set(u, m = new Map()); const k = d.slice(0, 7); let x = m.get(k); if (!x) m.set(k, x = { sales: D(0), profit: D(0), collected: D(0) }); return x }
    for (const s of sales) for (const who of s.sellers) {
      if (!r.all && who.userId !== p.userId) continue
      const w = D(who.percent).div(100), x = at(who.userId)
      if (s.date >= from && s.date <= to) {
        const profit = s.lines.reduce((t, l) => t.plus(l.profit), D(0)).mul(w), net = s.net.mul(w), m = mon(who.userId, s.date)
        x.sales = x.sales.plus(net); x.profit = x.profit.plus(profit); x.quantity = x.quantity.plus(s.lines.reduce((t, l) => t.plus(l.qty), D(0)).mul(w)); if (s.kind === 'invoice') x.invoices++
        m.sales = m.sales.plus(net); m.profit = m.profit.plus(profit)
      }
      let open = Decimal.max(0, s.due)
      for (const q of s.money) { const a = Decimal.min(open, q.amount); open = open.minus(a); if (q.date < from || q.date > to || s.due.isZero()) continue; const v = a.mul(s.net).div(s.due).mul(w), m = mon(who.userId, q.date); x.collected = x.collected.plus(v); m.collected = m.collected.plus(v) }
    }
    return { by, months }
  }
  app.get('/commission-dashboard', async req => {
    const p = me(req); view(p)
    const q = z.object({ from: day, to: day }).parse(req.query)
    if (q.to < q.from) throw badRequest('The end date is before the start date.')
    return withCompany(db, p.companyId, async tx => {
      const r = rights(p), back = new Date(Date.UTC(Number(q.to.slice(0, 4)), Number(q.to.slice(5, 7)) - 12, 1)).toISOString().slice(0, 10)
      const perf = await performance(tx, p, q.from, q.to), year = q.from <= back ? perf : await performance(tx, p, back, q.to), targetOf = await loadTargets(tx, p.companyId)
      const money = (await tx.query(`SELECT e.user_id AS "userId", sum(e.calculated) AS estimated, sum(e.released) AS earned, sum(CASE WHEN ${READY} OR EXISTS (SELECT 1 FROM commission_sheet_line l WHERE l.company_id=e.company_id AND l.earning_id=e.id AND l.open) THEN e.released - e.approved ELSE 0 END) AS "pendingApproval",
          sum(CASE WHEN e.waits='payment' THEN e.calculated - e.released ELSE 0 END) AS "pendingCollection", sum(CASE WHEN e.waits='target' THEN e.calculated - e.released ELSE 0 END) AS "pendingTarget", sum(CASE WHEN e.waits IN ('rule','period','day') THEN e.calculated - e.released ELSE 0 END) AS "pendingRule", sum(e.approved) AS approved, sum(e.approved - e.settled) AS payable,
          sum(e.settled) - COALESCE(sum((SELECT sum(l.amount) FROM commission_settlement_line l JOIN commission_settlement s ON s.company_id=l.company_id AND s.id=l.settlement_id WHERE l.company_id=e.company_id AND l.earning_id=e.id AND s.status='Submitted')), 0) AS paid
         FROM commission_earning e WHERE e.company_id=$1 AND ${seesSql(p)} AND e.period_end >= $2 AND e.period_start <= $3 GROUP BY e.user_id`, [p.companyId, q.from, q.to])).rows
      const trend = (await tx.query(`SELECT to_char(e.period_start,'YYYY-MM') AS month, e.user_id AS "userId", sum(e.calculated) AS estimated, sum(e.released) AS earned, sum(e.settled) AS paid FROM commission_earning e WHERE e.company_id=$1 AND ${seesSql(p)} AND e.period_end >= $2 AND e.period_start <= $3 GROUP BY 1, 2`, [p.companyId, back, q.to])).rows
      const names = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(u => [u.id, u.name]))
      // the target of the months the range covers, in full months
      const span = { start: periodOf(q.from, 'monthly').start, end: periodOf(q.to, 'monthly').end }, list: string[] = []
      for (let m = span.start; m <= span.end; m = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 10)) list.push(m)
      const target = (u: string) => { const whole = list.length === 3 || list.length === 12 ? targetOf(u, 'sales', { start: span.start, end: span.end }) : null; return whole ?? list.reduce((s, m) => s.plus(targetOf(u, 'sales', periodOf(m, 'monthly')) ?? 0), D(0)) }
      const ids = new Set([...perf.by.keys(), ...money.map(m => m.userId as string), ...(r.all && p.branches === 'all' ? (await people(tx, p.companyId)).map(x => x.id) : [p.userId])])
      const rows = [...ids].map(id => {
        const s = perf.by.get(id), m = money.find(x => x.userId === id), t = target(id)
        return { userId: id, name: names.get(id) ?? '', sales: (s?.sales ?? D(0)).toFixed(2), profit: (s?.profit ?? D(0)).toFixed(2), collected: (s?.collected ?? D(0)).toFixed(2), quantity: (s?.quantity ?? D(0)).toString(), invoices: s?.invoices ?? 0, target: t.toFixed(2),
          ...Object.fromEntries(MONEY.map(k => [k, D(m?.[k]).toFixed(2)])) as Record<(typeof MONEY)[number], string> }
      }).filter(x => !r.all || x.userId === p.userId || Number(x.sales) || Number(x.collected) || Number(x.target) || Number(x.estimated) || Number(x.approved)).sort((a, b) => Number(b.estimated) - Number(a.estimated) || a.name.localeCompare(b.name))
      const months: string[] = []
      for (let i = 0; i < 12; i++) months.push(new Date(Date.UTC(Number(back.slice(0, 4)), Number(back.slice(5, 7)) - 1 + i, 1)).toISOString().slice(0, 7))
      return { all: r.all, me: p.userId, rights: r, rows, trend: months.map(m => ({ month: m, people: [...new Set([...year.months.keys(), ...trend.map(t => t.userId as string)])].flatMap(u => {
        const s = year.months.get(u)?.get(m), t = trend.find(x => x.month === m && x.userId === u)
        return s || t ? [{ userId: u, sales: (s?.sales ?? D(0)).toFixed(2), profit: (s?.profit ?? D(0)).toFixed(2), collected: (s?.collected ?? D(0)).toFixed(2), commission: D(t?.estimated).toFixed(2), paid: D(t?.paid).toFixed(2) }] : []
      }) })) }
    })
  })
  app.get('/commission-reports', async req => {
    const p = me(req); view(p)
    const q = RangeZ.parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const r = rights(p)
      return { rows: await earnings(tx, p, q), rights: r, me: p.userId, salesmen: r.all ? await people(tx, p.companyId) : [{ id: p.userId, name: p.name }] }
    })
  })
  /** What was approved for one salesman and what was paid, in order, with the balance after each. */
  app.get('/commission-reports/statement', async req => {
    const p = me(req); view(p)
    const q = z.object({ userId: z.string().max(80), from: day, to: day }).parse(req.query)
    if (q.userId !== p.userId && !(rights(p).all && p.branches === 'all')) throw forbidden('You can see your own statement only.')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<{ date: string; no: string; what: string; id: string; kind: string; amount: string; sales: number; note: string }>(`
        SELECT to_char(s.decided_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS date, s.doc_no AS no, 'Commission approved' AS what, s.id, 'sheet' AS kind, s.total AS amount, (SELECT count(*)::int FROM commission_sheet_line l WHERE l.company_id=s.company_id AND l.sheet_id=s.id) AS sales, s.note, s.decided_at AS at FROM commission_sheet s WHERE s.company_id=$1 AND s.user_id=$2 AND s.status='Approved'
        UNION ALL SELECT to_char(s.doc_date,'YYYY-MM-DD'), s.doc_no, CASE WHEN s.method='payroll' THEN CASE WHEN s.status='Paid' THEN 'Paid with payroll' ELSE 'Sent to payroll' END ELSE 'Paid from the bank' END, s.id, 'settlement', -s.total, 0, s.reference, s.submitted_at FROM commission_settlement s WHERE s.company_id=$1 AND s.user_id=$2 AND s.status IN ('Submitted','Paid')
        ORDER BY 1, at`, [p.companyId, q.userId])).rows
      let balance = D(0), opening = D(0)
      const lines = []
      for (const x of rows) { balance = balance.plus(x.amount); if (x.date < q.from) opening = balance; else if (x.date <= q.to) lines.push({ date: x.date, no: x.no, what: x.what, id: x.id, kind: x.kind, sales: x.sales, note: x.note, amount: D(x.amount).toFixed(2), balance: balance.toFixed(2) }) }
      const name = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, q.userId])).rows[0]?.name ?? ''
      return { userId: q.userId, name, opening: opening.toFixed(2), closing: (lines.at(-1)?.balance ?? opening.toFixed(2)), lines, earnings: await earnings(tx, p, q) }
    })
  })
  /** Every amount added by hand, taken back on a sheet, rejected, or cancelled after it was paid. */
  app.get('/commission-reports/corrections', async req => {
    const p = me(req); view(p)
    const q = RangeZ.parse(req.query)
    return withCompany(db, p.companyId, async tx => ({ rows: (await tx.query(`SELECT * FROM (
        SELECT e.id, 'Adjustment' AS what, e.doc_no AS no, to_char(e.doc_date,'YYYY-MM-DD') AS date, u.name AS salesman, e.user_id AS "userId", e.calculated AS amount, e.reason, cu.name AS by, COALESCE(e.detail->>'refNo','') AS document FROM commission_earning e JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id LEFT JOIN app_user cu ON cu.company_id=e.company_id AND cu.id=e.created_by WHERE e.company_id=$1 AND e.kind='adjustment' AND ${seesSql(p)}
        UNION ALL SELECT s.id||e.id, 'Taken back', s.doc_no, to_char(COALESCE(s.decided_at, s.created_at) AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD'), u.name, e.user_id, l.amount, 'The sale was returned, cancelled or changed, or its payment was reversed', du.name, e.doc_no FROM commission_sheet_line l JOIN commission_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id LEFT JOIN app_user du ON du.company_id=s.company_id AND du.id=s.decided_by
           WHERE l.company_id=$1 AND l.amount < 0 AND e.kind <> 'adjustment' AND s.status='Approved' AND ${seesSql(p)}
        UNION ALL SELECT s.id||e.id, 'Rejected', s.doc_no, to_char(s.decided_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD'), u.name, e.user_id, l.amount, s.reason, du.name, e.doc_no FROM commission_sheet_line l JOIN commission_sheet s ON s.company_id=l.company_id AND s.id=l.sheet_id JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id LEFT JOIN app_user du ON du.company_id=s.company_id AND du.id=s.decided_by
           WHERE l.company_id=$1 AND s.status='Rejected' AND ${seesSql(p)}
        UNION ALL SELECT s.id||e.id, 'Settlement cancelled', s.doc_no, to_char(s.doc_date,'YYYY-MM-DD'), u.name, e.user_id, l.amount, s.reason, NULL, e.doc_no FROM commission_settlement_line l JOIN commission_settlement s ON s.company_id=l.company_id AND s.id=l.settlement_id JOIN commission_earning e ON e.company_id=l.company_id AND e.id=l.earning_id JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id
           WHERE l.company_id=$1 AND s.status='Cancelled' AND ${seesSql(p)}) x WHERE ($2::text IS NULL OR x.date >= $2) AND ($3::text IS NULL OR x.date <= $3) AND ($4::text IS NULL OR x."userId"=$4) ORDER BY date DESC, no DESC LIMIT 10000`, [p.companyId, q.from ?? null, q.to ?? null, q.userId ?? null])).rows }))
  })
}
