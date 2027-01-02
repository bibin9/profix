import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, screenCan, notFound, badRequest, conflict, forbidden, MODULES, ACTIONS, type Principal, type Perms } from '../access.js'
import type { Tx } from '../db.js'
import { hashPassword, chosenPasswordProblem, sha256 } from '../password.js'
import { SESSION_COOKIE } from '../session.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

const UserIn = z.object({
  // an email, a username or both (16 Dec): someone without a work email signs in with a short username alone
  email: z.union([z.string().trim().email(), z.literal('')]).optional(),
  username: z.union([z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/, 'A username is 3 to 40 letters or numbers, and may have . _ or - after the first one.'), z.literal('')]).optional(),
  name: z.string().trim().min(1).max(120), roleId: z.string().min(1),
  branches: z.union([z.literal('all'), z.array(z.string()).min(1)]),
  password: z.string(),
}).refine(u => !!u.email || !!u.username, { message: 'Give an email or a username, so they can sign in.' })
/** A role's rights: a module key ("sales") covers every screen of the module; a screen key ("sales:invoices") gives
 *  rights on that screen alone (16 Dec, like WB ERP). */
const PERM_KEY = new RegExp(`^(${MODULES.join('|')})(:[a-z0-9-]{1,40})?$`)
const PermsIn = z.record(z.string().regex(PERM_KEY, 'Unknown module or screen.'), z.array(z.enum(ACTIONS)))
  .refine(o => Object.keys(o).length <= 600, 'Too many screens.')
  .transform(o => o as Perms)

/*
 * No one gives rights they do not hold (security review B20 to B22). Only an Owner makes or changes an Owner. Anyone
 * else who manages users can hand out, and edit, only roles whose every right they hold themselves, and cannot change
 * their own role, branches or active flag.
 */
const isOwner = (p: Principal) => p.roleId === 'owner'
const covers = (mine: Perms, want: Perms) => Object.entries(want).every(([k, acts]) => (acts ?? []).every(a =>
  k.includes(':') ? screenCan(mine, k, a) : (mine as Record<string, string[] | undefined>)[k]?.includes(a)))
async function roleWithin(tx: Tx, p: Principal, roleId: string) {
  if (isOwner(p)) return
  if (roleId === 'owner') throw forbidden('Only an Owner can make someone an Owner.')
  const r = (await tx.query<{ perms: Perms }>('SELECT perms FROM role WHERE company_id=$1 AND id=$2', [p.companyId, roleId])).rows[0]
  if (!r) throw badRequest('Choose a role.')
  if (!covers(p.perms, r.perms)) throw forbidden('That role has rights you do not have yourself. Ask an Owner to give it.')
}

export async function userRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/users', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'view')
    const r = await cq(db, p.companyId, 
      `SELECT u.id, COALESCE(u.email, '') AS email, u.username, u.name, u.role_id AS "roleId", u.active, u.all_branches AS "allBranches",
              COALESCE((SELECT array_agg(branch_id ORDER BY branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id), '{}') AS branches
         FROM app_user u WHERE u.company_id=$1 AND NOT u.agent ORDER BY u.name`, [p.companyId])
    return r.rows
  })

  /** Add a user. They must change the starting password at first sign-in. */
  app.post('/users', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const body = UserIn.parse(req.body)
    checkFields(body, null, { name: 'person', email: 'email' })
    const email = body.email ? body.email.toLowerCase() : null, username = body.username ? body.username : null
    const id = randomUUID()
    return withCompany(db, p.companyId, async tx => {
      await roleWithin(tx, p, body.roleId)
      // someone who already signs in to another company of the group keeps their one password
      const g = email ? (await tx.query<{ password_hash: string; must_change_pw: boolean; company_name: string }>('SELECT * FROM group_user_hash($1,$2)', [sha256(req.cookies[SESSION_COOKIE] ?? ''), email])).rows[0] : undefined
      if (!g) {
        const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name
        const problem = chosenPasswordProblem(body.password, [company, body.name, email, username]); if (problem) throw badRequest(problem)
      }
      if (email && (await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND lower(email)=lower($2)', [p.companyId, email])).rowCount) throw conflict('That email already signs in to this company.')
      if (username && (await tx.query('SELECT 1 FROM app_user WHERE lower(username)=lower($1)', [username])).rowCount) throw badRequest('That username is taken. Choose another.')
      try {
        await tx.query(
          `INSERT INTO app_user (company_id, id, email, username, name, role_id, all_branches, password_hash, must_change_pw) VALUES ($1,$2,$3,$9,$4,$5,$6,$7,$8)`,
          [p.companyId, id, email, body.name, body.roleId, body.branches === 'all', g?.password_hash ?? await hashPassword(body.password), g ? g.must_change_pw : true, username])
      } catch (e) {
        // the same answer as any other unusable email, so adding users cannot be used to find out who uses PROfixs elsewhere (C11)
        if ((e as { code?: string; constraint?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'app_user_username') throw badRequest('That username is taken. Choose another.')
        if ((e as { code?: string }).code === '23505') throw badRequest('That email cannot be used here. Use another email, such as a work email for this company.')
        throw e
      }
      if (body.branches !== 'all')
        for (const b of body.branches) await tx.query('INSERT INTO user_branch (company_id, user_id, branch_id) VALUES ($1,$2,$3)', [p.companyId, id, b])
      const { password: _pw, ...logged } = body
      await audit(tx, p, 'create', 'user', id, null, { ...logged, ...(g ? { sameSignInAs: g.company_name } : {}) }, req.ip)
      return { id, sameSignIn: g ? g.company_name : null }
    })
  })

  /** Change role, branches or active flag. The last active owner cannot be removed or demoted. */
  app.patch('/users/:id', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const { id } = req.params as { id: string }
    const body = z.object({ roleId: z.string().optional(), active: z.boolean().optional(), branches: UserIn.shape.branches.optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      // Lock all owners so two admins cannot each remove the other at once.
      await tx.query(`SELECT id FROM app_user WHERE company_id=$1 AND role_id='owner' FOR UPDATE`, [p.companyId])
      const cur = (await tx.query<{ role_id: string; active: boolean; all_branches: boolean }>(
        'SELECT role_id, active, all_branches FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur) throw notFound('User')
      const role = body.roleId ?? cur.role_id
      const active = body.active ?? cur.active
      if (cur.role_id === 'owner' && cur.active && (role !== 'owner' || !active)) {
        const owners = await tx.query(`SELECT count(*)::int AS n FROM app_user WHERE company_id=$1 AND role_id='owner' AND active`, [p.companyId])
        if (owners.rows[0].n <= 1) throw conflict('The company needs at least one active Owner.')
      }
      if (!isOwner(p)) {
        if (id === p.userId && (role !== cur.role_id || active !== cur.active || body.branches)) throw forbidden('You cannot change your own role, branches or access. Ask an Owner.')
        if (cur.role_id === 'owner') throw forbidden('Only an Owner can change an Owner.')
        if (role !== cur.role_id) await roleWithin(tx, p, role)
        else if (body.active === true || body.branches) await roleWithin(tx, p, cur.role_id)
      }
      const allBranches = body.branches ? body.branches === 'all' : cur.all_branches
      await tx.query('UPDATE app_user SET role_id=$3, active=$4, all_branches=$5 WHERE company_id=$1 AND id=$2', [p.companyId, id, role, active, allBranches])
      if (body.branches) {
        await tx.query('DELETE FROM user_branch WHERE company_id=$1 AND user_id=$2', [p.companyId, id])
        if (body.branches !== 'all')
          for (const b of body.branches) await tx.query('INSERT INTO user_branch (company_id, user_id, branch_id) VALUES ($1,$2,$3)', [p.companyId, id, b])
      }
      if (!active) await tx.query('DELETE FROM session WHERE company_id=$1 AND user_id=$2', [p.companyId, id])
      await audit(tx, p, 'update', 'user', id, cur, { role, active, branches: body.branches }, req.ip)
      return { ok: true }
    })
  })

  /**
   * Give a person who forgot their password a new starting one (security review A11). They must change it at their next
   * sign-in, and every session they had ends. The same rules as changing a user: only an Owner resets an Owner, and
   * anyone else only people whose role they could give. Your own password is changed under your name, with the current one.
   */
  app.post('/users/:id/reset-password', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const { id } = req.params as { id: string }
    const body = z.object({ password: z.string().max(1024) }).parse(req.body)
    if (id === p.userId) throw badRequest('Change your own password from your name at the top, with your current password.')
    const problem = chosenPasswordProblem(body.password)
    if (problem) throw badRequest(problem)
    const hash = await hashPassword(body.password)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ role_id: string; email: string }>('SELECT role_id, email FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur) throw notFound('User')
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name
      const named = chosenPasswordProblem(body.password, [company, cur.email])
      if (named) throw badRequest(named)
      if (!isOwner(p)) {
        if (cur.role_id === 'owner') throw forbidden('Only an Owner can reset an Owner\'s password.')
        await roleWithin(tx, p, cur.role_id)
      }
      try {
        await tx.query('SELECT auth_admin_reset_password($1,$2,$3,$4)', [p.companyId, id, hash, isOwner(p)])
      } catch (e) {
        if ((e as { code?: string }).code === 'P0001') throw forbidden('This person is an Owner in another company of the group. Ask an Owner.')
        throw e
      }
      await audit(tx, p, 'reset_password', 'user', id, null, { email: cur.email }, req.ip)
      return { ok: true }
    })
  })

  app.get('/roles', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'view')
    return (await cq(db, p.companyId, 'SELECT id, name, description, locked, perms, role_docs_only AS "roleDocsOnly", deliver_no_stock AS "deliverNoStock", crm_scope AS "crmScope", show_item_cost AS "showItemCost" FROM role WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
  })

  app.put('/roles/:id', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const { id } = req.params as { id: string }
    const body = z.object({ name: z.string().trim().min(1).max(60), description: z.string().max(300).default(''), perms: PermsIn, roleDocsOnly: z.boolean().optional(), deliverNoStock: z.boolean().optional(), showItemCost: z.boolean().optional(), crmScope: z.enum(['all', 'team', 'own']).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ locked: boolean; perms: Perms; role_docs_only: boolean; deliver_no_stock: boolean; crm_scope: string; show_item_cost: boolean }>('SELECT name, description, locked, perms, role_docs_only, deliver_no_stock, crm_scope, show_item_cost FROM role WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (cur?.locked) throw conflict('This role is locked and cannot be changed.')
      if (!isOwner(p) && (!covers(p.perms, body.perms) || (cur && !covers(p.perms, cur.perms))))
        throw forbidden('Only an Owner can give a role rights you do not have yourself, or change a role that has them.')
      // documents by role (16 Dec): a save that does not mention it keeps the role's setting
      const docsOnly = body.roleDocsOnly ?? cur?.role_docs_only ?? false
      const crmScope = body.crmScope ?? cur?.crm_scope ?? 'all'
      const itemCost = body.showItemCost ?? cur?.show_item_cost ?? true
      const noStock = body.deliverNoStock ?? cur?.deliver_no_stock ?? false
      if (noStock && !cur?.deliver_no_stock && !isOwner(p)) throw forbidden('Only an Owner can let a role deliver without stock.')
      if (cur) await tx.query('UPDATE role SET name=$3, description=$4, perms=$5, role_docs_only=$6, deliver_no_stock=$7, crm_scope=$8, show_item_cost=$9 WHERE company_id=$1 AND id=$2', [p.companyId, id, body.name, body.description, JSON.stringify(body.perms), docsOnly, noStock, crmScope, itemCost])
      else await tx.query('INSERT INTO role (company_id, id, name, description, perms, role_docs_only, deliver_no_stock, crm_scope, show_item_cost) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [p.companyId, id, body.name, body.description, JSON.stringify(body.perms), docsOnly, noStock, crmScope, itemCost])
      await audit(tx, p, cur ? 'update' : 'create', 'role', id, cur ?? null, body, req.ip)
      return { ok: true }
    })
  })
}
