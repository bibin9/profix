import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, canBranch, conflict, forbidden, notFound, type Principal } from '../access.js'
import { ownersAllowed } from '../crmAccess.js'
import { D } from '../money.js'
import { me } from '../app.js'

/* Targets beside each salesperson's monthly sales target (CRM BRD CRM-07, stage 2b): for a person, a team, a branch or the company,
   by month, quarter or year, on sales, gross profit, collections, quantity of products or new customers. What is achieved is worked
   out from the invoices and receipts by the same rules as Sales Performance, and never stored. A person's sales for a month is not
   kept here: that is the salesperson's monthly target, which Sales Performance and the forecast already use. */
const view = (p: Principal) => { if (!can(p, 'crm', 'view') && !can(p, 'sales', 'view')) throw forbidden('Your role cannot see sales targets.') }
const mayEdit = (p: Principal) => can(p, 'sales', 'create') && can(p, 'sales', 'post')
const GoalIn = z.object({
  scope: z.enum(['person', 'team', 'branch', 'company']), scopeId: z.string().max(80).default(''),
  metric: z.enum(['revenue', 'profit', 'collections', 'quantity', 'new_customers']), period: z.enum(['month', 'quarter', 'year']), starts: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the period.'),
  sku: z.string().trim().toUpperCase().max(80).default(''), category: z.string().trim().max(120).default(''),
  amount: z.union([z.string(), z.number()]).transform(v => String(v).trim()).refine(v => /^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Enter a target above zero, with up to 2 decimals.'),
})
const COLS = `g.id, g.scope, g.scope_id AS "scopeId", g.metric, g.period, g.starts, g.sku, g.category, g.amount,
  CASE g.scope WHEN 'person' THEN (SELECT u.name FROM app_user u WHERE u.company_id=g.company_id AND u.id=g.scope_id) WHEN 'team' THEN (SELECT t.name FROM crm_team t WHERE t.company_id=g.company_id AND t.id=g.scope_id)
    WHEN 'branch' THEN (SELECT b.name FROM branch b WHERE b.company_id=g.company_id AND b.id=g.scope_id) ELSE '' END AS name,
  CASE WHEN g.scope='team' THEN COALESCE((SELECT array_agg(m.user_id) FROM crm_team_member m WHERE m.company_id=g.company_id AND m.team_id=g.scope_id), '{}') END AS members`
interface Goal { id: string; scope: 'person' | 'team' | 'branch' | 'company'; scopeId: string; metric: string; period: string; starts: string; sku: string; category: string; amount: string; name: string; members: string[] | null }

/** The goals this person sees: people they see in the CRM, teams they lead or are in, their branches, and the company's for all branches. */
async function seen(tx: Tx, p: Principal, rows: Goal[]): Promise<Goal[]> {
  const allowed = await ownersAllowed(tx, p)
  const led = new Set((await tx.query<{ id: string }>('SELECT id FROM crm_team WHERE company_id=$1 AND manager_id=$2', [p.companyId, p.userId])).rows.map(r => r.id))
  return rows.filter(g => g.scope === 'person' ? !allowed || allowed.includes(g.scopeId)
    : g.scope === 'team' ? !allowed || led.has(g.scopeId) || g.members!.includes(p.userId)
      : g.scope === 'branch' ? canBranch(p, g.scopeId) : p.branches === 'all')
}
async function check(tx: Tx, p: Principal, b: z.infer<typeof GoalIn>) {
  const has = async (sql: string, ...a: string[]) => !!(await tx.query(sql, [p.companyId, ...a])).rowCount
  const month = Number(b.starts.slice(5))
  if (b.period === 'quarter' && month % 3 !== 1) throw badRequest('A quarter starts in January, April, July or October.')
  if (b.period === 'year' && month !== 1) throw badRequest('A year starts in January.')
  if (b.scope === 'person' && b.metric === 'revenue' && b.period === 'month') throw badRequest('A person\'s sales for a month is their monthly sales target. Set it with Set targets.')
  if (b.scope === 'company') { b.scopeId = ''; if (p.branches !== 'all') throw forbidden('Only someone with every branch sets a target for the company.') }
  if (b.scope === 'person' && !(await has('SELECT 1 FROM app_user WHERE company_id=$1 AND id=$2 AND active', b.scopeId))) throw badRequest('Choose the salesperson.')
  if (b.scope === 'team' && !(await has('SELECT 1 FROM crm_team WHERE company_id=$1 AND id=$2', b.scopeId))) throw badRequest('Choose the team.')
  if (b.scope === 'branch') { if (!(await has('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', b.scopeId))) throw badRequest('Choose the branch.'); if (!canBranch(p, b.scopeId)) throw forbidden('That is not one of your branches.') }
  if (b.metric !== 'quantity') { b.sku = ''; b.category = '' }
  if (b.sku) { b.category = ''; if (!(await has('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', b.sku))) throw badRequest('Choose the item from the list.') }
  if (b.metric === 'new_customers' && !/^\d+$/.test(D(b.amount).toString())) throw badRequest('New customers is a whole number.')
}
const taken = (e: unknown): never => { if ((e as { code?: string }).code === '23505') throw conflict('There is already a target for the same period and the same measure. Change that one.'); throw e }

export async function salesGoalRoutes(app: FastifyInstance) {
  const db = app.db
  const one = async (tx: Tx, p: Principal, id: string) => {
    const g = (await seen(tx, p, (await tx.query<Goal>(`SELECT ${COLS} FROM sales_goal g WHERE g.company_id=$1 AND g.id=$2`, [p.companyId, id])).rows))[0]
    if (!g) throw notFound('Target')
    return g
  }
  app.get('/sales-goals', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const rows = await seen(tx, p, (await tx.query<Goal>(`SELECT ${COLS} FROM sales_goal g WHERE g.company_id=$1 ORDER BY g.starts DESC, g.period, g.scope, g.metric`, [p.companyId])).rows)
      // the teams a target can be set for, and the forecast is shown by: every team for a sales manager, else the ones they lead or are in
      const teams = (await tx.query<{ id: string; name: string; members: string[] }>(`SELECT t.id, t.name, COALESCE((SELECT array_agg(m.user_id) FROM crm_team_member m WHERE m.company_id=t.company_id AND m.team_id=t.id), '{}') AS members FROM crm_team t WHERE t.company_id=$1 AND t.active
          AND ($2 OR t.manager_id=$3 OR EXISTS (SELECT 1 FROM crm_team_member m WHERE m.company_id=t.company_id AND m.team_id=t.id AND m.user_id=$3)) ORDER BY lower(t.name)`, [p.companyId, mayEdit(p), p.userId])).rows
      return { goals: rows, teams, canEdit: mayEdit(p) }
    })
  })
  const save = (p: Principal, id: string | null, body: unknown, ip: string) => {
    if (!mayEdit(p)) throw forbidden('Only a sales manager can set targets.')
    const b = GoalIn.parse(body)
    return withCompany(db, p.companyId, async tx => {
      const before = id ? await one(tx, p, id) : null, to = id ?? randomUUID()
      await check(tx, p, b)
      const vals = [p.companyId, to, b.scope, b.scopeId, b.metric, b.period, b.starts, b.sku, b.category, D(b.amount).toFixed(2), p.userId]
      await tx.query(before ? 'UPDATE sales_goal SET scope=$3, scope_id=$4, metric=$5, period=$6, starts=$7, sku=$8, category=$9, amount=$10, updated_by=$11, updated_at=now() WHERE company_id=$1 AND id=$2'
        : 'INSERT INTO sales_goal (company_id, id, scope, scope_id, metric, period, starts, sku, category, amount, created_by, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)', vals).catch(taken)
      await audit(tx, p, before ? 'update' : 'create', 'sales_goal', to, before, b, ip)
      return one(tx, p, to)
    })
  }
  app.post('/sales-goals', async req => save(me(req), null, req.body, req.ip))
  app.put('/sales-goals/:id', async req => save(me(req), (req.params as { id: string }).id, req.body, req.ip))
  app.delete('/sales-goals/:id', async req => {
    const p = me(req)
    if (!mayEdit(p)) throw forbidden('Only a sales manager can set targets.')
    return withCompany(db, p.companyId, async tx => {
      const g = await one(tx, p, (req.params as { id: string }).id)
      await tx.query('DELETE FROM sales_goal WHERE company_id=$1 AND id=$2', [p.companyId, g.id])
      await audit(tx, p, 'delete', 'sales_goal', g.id, g, null, req.ip)
      return { ok: true }
    })
  })
}
