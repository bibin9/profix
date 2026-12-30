import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq, withCompany } from '../db.js'
import { can, forbidden, badRequest, notFound, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { D } from '../money.js'
import { me } from '../app.js'
import { randomUUID } from 'node:crypto'
import { deletableSalesmen } from '../salesmanUse.js'
import { nextSalesCode } from '../people.js'
import { checkFields } from '../masterFields.js'

const amount = z.union([z.string(), z.number()]).transform(v => String(v).trim()).refine(v => /^\d+(\.\d{1,2})?$/.test(v), 'A target is an amount of zero or more, up to 2 decimals.')
const month = z.string().regex(/^\d{4}-\d{2}$/, 'Month as YYYY-MM')
const view = (p: Principal) => { if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see sales.') }
/** Outside agents are kept on the Employees screen too (29 Dec), so HR adds and edits them there. */
const addPeople = (p: Principal) => { if (!can(p, 'hr', 'create')) manage(p) }
/** Setting salesmen's areas and targets is a manager's job: it needs both creating and posting sales. */
const manage = (p: Principal) => { if (!can(p, 'sales', 'create') || !can(p, 'sales', 'post')) throw forbidden('Only a sales manager can set salesmen and targets.') }

/** Salesmen (users credited with sales), their area, branch and standing target, and targets by month. */
export async function salesmenRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/salesmen', async req => {
    const p = me(req)
    view(p)
    return (await cq(db, p.companyId,
      `SELECT u.id, u.name, u.email, u.active AS "userActive", u.role_id AS "roleId",
              COALESCE(s.code, '') AS code, COALESCE(s.area, '') AS area, s.branch_id AS "branchId", COALESCE(s.phone, '') AS phone,
              COALESCE(s.target, 0) AS target, u.active AND COALESCE(s.active, true) AS active, s.user_id IS NOT NULL AS profile, u.agent, e.id AS "empId", e.name AS "empName", u.person_kind AS kind,
              COALESCE(e.cost_centre, dep.cost_centre) AS "costCentre",
              EXISTS (SELECT 1 FROM sales_invoice v WHERE v.company_id=u.company_id AND v.salesman_id=u.id) AS sold
         FROM app_user u LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id LEFT JOIN employee e ON e.company_id=u.company_id AND e.user_id=u.id LEFT JOIN department dep ON dep.company_id=e.company_id AND dep.name=e.department
        WHERE u.company_id=$1 ORDER BY u.name`, [p.companyId])).rows
  })

  /** The salesmen that can be deleted now, for the bins on the Salesmen screen. DELETE /records/salesman/:id deletes one. */
  app.get('/salesmen/deletable', async req => {
    const p = me(req)
    manage(p)
    return withCompany(db, p.companyId, tx => deletableSalesmen(tx, p.companyId))
  })

  /**
   * A new salesman by name (UAT 8 Dec: "salesman creation not happening", "add salesman and new salesman"): an outside
   * agent, or staff who do not use the system. Sales can be credited to them like any salesman. They get a user row,
   * marked as an agent, that can never sign in (no password, no known email) and is not listed under Users & Roles.
   * Someone who should sign in is added as a user first and then set up as a salesman with PUT.
   */
  app.post('/salesmen', async req => {
    const p = me(req)
    addPeople(p)
    const b = z.object({
      // staff: an employee whose record HR completes later; else an outside agent
      staff: z.boolean().default(false),
      name: z.string().trim().min(1, 'Enter the salesman\'s name.').max(120), code: z.string().trim().toUpperCase().max(20).default(''),
      area: z.string().trim().max(80).default(''), branchId: z.string().nullish(), phone: z.string().trim().max(40).default(''), target: amount.default('0'),
    }).parse(req.body)
    checkFields(b, null, { name: 'person', phone: 'phone' })
    return withCompany(db, p.companyId, async tx => {
      if (b.branchId && !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw badRequest('Choose one of the branches.')
      if ((await tx.query(`SELECT 1 FROM app_user u JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id WHERE u.company_id=$1 AND lower(u.name)=lower($2) AND s.active`, [p.companyId, b.name])).rowCount)
        throw badRequest(`There is already a salesman called ${b.name}.`)
      // the role decides nothing for an agent (it cannot sign in); the Sales role when the company has it
      const role = (await tx.query<{ id: string }>(`SELECT id FROM role WHERE company_id=$1 ORDER BY (id='sales') DESC, id LIMIT 1`, [p.companyId])).rows[0]
      if (!role) throw badRequest('Set up a role first.')
      const id = randomUUID()
      const code = b.code || await nextSalesCode(tx, p.companyId)
      // "!" is not a password hash, so no password ever matches; the email is on a reserved domain nobody can receive at
      await tx.query(`INSERT INTO app_user (company_id, id, email, name, role_id, all_branches, password_hash, active, agent, person_kind) VALUES ($1,$2,$3,$4,$5,false,'!',true,true,$6)`,
        [p.companyId, id, `agent-${id}@agents.invalid`, b.name, role.id, b.staff ? 'staff' : 'agent'])
      await tx.query(`INSERT INTO salesman_profile (company_id, user_id, code, area, branch_id, phone, target, active) VALUES ($1,$2,$3,$4,$5,$6,$7,true)`,
        [p.companyId, id, code, b.area, b.branchId ?? null, b.phone, D(b.target).toFixed(2)])
      await audit(tx, p, 'create', 'salesman', id, null, { ...b, code, agent: !b.staff }, req.ip)
      return { id, code, name: b.name }
    })
  })

  app.put('/salesmen/:id', async req => {
    const p = me(req)
    addPeople(p)
    const id = (req.params as { id: string }).id
    const b = z.object({
      code: z.string().trim().toUpperCase().max(20).default(''), area: z.string().trim().max(80).default(''), branchId: z.string().nullish(),
      phone: z.string().trim().max(40).default(''), target: amount.default('0'), active: z.boolean().default(true),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const u = (await tx.query('SELECT id, name, active, agent FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!u) throw notFound('User')
      if (!u.agent) manage(p)
      // someone who left, or was switched off under Users & Roles, cannot be sold under again until their sign-in is back on
      if (b.active && !u.active) throw badRequest(`${u.name} is switched off under Users & Roles, so they cannot be an active salesman.`)
      if (b.branchId && !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw badRequest('Choose one of the branches.')
      const before = (await tx.query('SELECT code, area, branch_id, phone, target, active FROM salesman_profile WHERE company_id=$1 AND user_id=$2', [p.companyId, id])).rows[0] ?? null
      checkFields(b, before, { phone: 'phone' })
      await tx.query(
        `INSERT INTO salesman_profile (company_id, user_id, code, area, branch_id, phone, target, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (company_id, user_id) DO UPDATE SET code=$3, area=$4, branch_id=$5, phone=$6, target=$7, active=$8, updated_at=now()`,
        [p.companyId, id, b.code, b.area, b.branchId ?? null, b.phone, D(b.target).toFixed(2), b.active])
      await audit(tx, p, before ? 'update' : 'create', 'salesman', id, before, b, req.ip)
      return { ok: true }
    })
  })

  app.get('/salesman-targets', async req => {
    const p = me(req)
    view(p)
    const q = z.object({ from: month.optional(), to: month.optional() }).parse(req.query)
    return (await cq(db, p.companyId,
      `SELECT user_id AS "salesmanId", month, amount FROM salesman_target WHERE company_id=$1 AND ($2::text IS NULL OR month >= $2) AND ($3::text IS NULL OR month <= $3) ORDER BY month, user_id`,
      [p.companyId, q.from ?? null, q.to ?? null])).rows
  })

  app.put('/salesman-targets', async req => {
    const p = me(req)
    manage(p)
    const b = z.object({ salesmanId: z.string().min(1), month, amount }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, b.salesmanId])).rowCount) throw badRequest('Choose a salesman from the list.')
      const before = (await tx.query('SELECT amount FROM salesman_target WHERE company_id=$1 AND user_id=$2 AND month=$3', [p.companyId, b.salesmanId, b.month])).rows[0] ?? null
      await tx.query(
        `INSERT INTO salesman_target (company_id, user_id, month, amount, set_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (company_id, user_id, month) DO UPDATE SET amount=$4, set_by=$5, set_at=now()`,
        [p.companyId, b.salesmanId, b.month, D(b.amount).toFixed(2), p.userId])
      await audit(tx, p, 'update', 'salesman_target', `${b.salesmanId}:${b.month}`, before, { amount: D(b.amount).toFixed(2) }, req.ip)
      return { ok: true }
    })
  })
}
