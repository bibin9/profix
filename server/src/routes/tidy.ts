import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { forbidden, conflict, type Principal } from '../access.js'
import { me } from '../app.js'
import { testLook, type TidyBranch, type TidyUser, type TidyStep } from '../tidy.js'

/* Report step 7 (21 Dec): Settings › Sample Data › Tidy test branches and users. The Owner only.
 * GET /tidy/review lists every branch and user, test-looking ones first.
 * POST /tidy/apply with dryRun true says exactly what would change and changes nothing; with dryRun false it makes
 * those changes in one go, or none if anything has changed since. Nothing is ever deleted. */

const ownerOnly = (p: Principal) => { if (p.roleId !== 'owner') throw forbidden('Only the Owner can tidy test branches and users.') }

const ApplyIn = z.object({
  renames: z.array(z.object({ branchId: z.string().min(1), name: z.string().trim().min(1, 'Give the branch a name.').max(120) })).max(200).default([]),
  switchOff: z.array(z.string().min(1)).max(500).default([]),
  dryRun: z.boolean().default(true),
})

async function review(tx: Tx, p: Principal) {
  const b = await tx.query<{ id: string; code: string; name: string; city: string; active: boolean; warehouses: number; users: number }>(
    `SELECT b.id, b.code, b.name, b.city, b.active,
       (SELECT count(*)::int FROM warehouse w WHERE w.company_id=b.company_id AND w.branch_id=b.id) AS warehouses,
       (SELECT count(*)::int FROM user_branch ub JOIN app_user u ON u.company_id=ub.company_id AND u.id=ub.user_id AND u.active
         WHERE ub.company_id=b.company_id AND ub.branch_id=b.id) AS users
     FROM branch b WHERE b.company_id=$1 ORDER BY b.code`, [p.companyId])
  const u = await tx.query<{ id: string; name: string; email: string; username: string | null; role_id: string; role_name: string; active: boolean; last_login_at: Date | null }>(
    `SELECT u.id, u.name, COALESCE(u.email,'') AS email, u.username, u.role_id, r.name AS role_name, u.active, u.last_login_at
     FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id
     WHERE u.company_id=$1 ORDER BY u.name`, [p.companyId])
  const branches: TidyBranch[] = b.rows.map(x => ({ ...x, looksTest: testLook(x.name, x.code, x.city) }))
  const users: TidyUser[] = u.rows.map(x => ({
    id: x.id, name: x.name, email: x.email, username: x.username ?? '', roleId: x.role_id, roleName: x.role_name, active: x.active,
    lastLoginAt: x.last_login_at ? new Date(x.last_login_at).toISOString() : null, you: x.id === p.userId,
    looksTest: testLook(x.name, x.username, x.email),
  }))
  // test-looking ones first, each list otherwise in its own order
  const first = <T extends { looksTest: string | null }>(xs: T[]) => [...xs.filter(x => x.looksTest), ...xs.filter(x => !x.looksTest)]
  return { branches: first(branches), users: first(users) }
}

/** Each change asked for, with the reason it cannot be made where one cannot. */
async function plan(tx: Tx, p: Principal, body: z.infer<typeof ApplyIn>): Promise<TidyStep[]> {
  const { branches, users } = await review(tx, p)
  const steps: TidyStep[] = []
  const seen = new Set<string>()
  for (const r of body.renames) {
    const br = branches.find(x => x.id === r.branchId)
    if (!br) { steps.push({ kind: 'rename-branch', id: r.branchId, label: r.branchId, from: '', to: r.name, refused: 'This branch is not in this company.' }); continue }
    const step: TidyStep = { kind: 'rename-branch', id: br.id, label: br.code, from: br.name, to: r.name }
    if (seen.has('b:' + br.id)) step.refused = 'This branch is listed twice.'
    else if (r.name === br.name) step.refused = 'The new name is the same as the old one.'
    else if (branches.some(x => x.id !== br.id && x.name.toLowerCase() === r.name.toLowerCase())
      || body.renames.some(o => o.branchId !== br.id && o.name.toLowerCase() === r.name.toLowerCase())) step.refused = 'Another branch has this name.'
    seen.add('b:' + br.id)
    steps.push(step)
  }
  const activeOwners = users.filter(x => x.roleId === 'owner' && x.active).length
  let ownersOff = 0
  for (const id of body.switchOff) {
    const us = users.find(x => x.id === id)
    if (!us) { steps.push({ kind: 'switch-off-user', id, label: id, from: '', to: '', refused: 'This user is not in this company.' }); continue }
    const step: TidyStep = { kind: 'switch-off-user', id: us.id, label: us.name, from: 'Can sign in', to: 'Switched off' }
    if (seen.has('u:' + us.id)) step.refused = 'This user is listed twice.'
    else if (us.you) step.refused = 'You cannot switch yourself off.'
    else if (!us.active) step.refused = 'Already switched off.'
    else if (us.roleId === 'owner' && activeOwners - ownersOff <= 1) step.refused = 'The company needs at least one active Owner.'
    if (!step.refused && us.roleId === 'owner') ownersOff++
    seen.add('u:' + us.id)
    steps.push(step)
  }
  return steps
}

export async function tidyRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/tidy/review', async req => {
    const p = me(req)
    ownerOnly(p)
    return withCompany(db, p.companyId, tx => review(tx, p))
  })

  app.post('/tidy/apply', async req => {
    const p = me(req)
    ownerOnly(p)
    const body = ApplyIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (!body.dryRun) {
        // the same locks as a user change, so two Owners cannot each switch the other off at once
        await tx.query(`SELECT id FROM app_user WHERE company_id=$1 AND role_id='owner' FOR UPDATE`, [p.companyId])
        if (body.renames.length) await tx.query('SELECT id FROM branch WHERE company_id=$1 AND id = ANY($2) FOR UPDATE', [p.companyId, body.renames.map(r => r.branchId)])
        if (body.switchOff.length) await tx.query('SELECT id FROM app_user WHERE company_id=$1 AND id = ANY($2) FOR UPDATE', [p.companyId, body.switchOff])
      }
      const steps = await plan(tx, p, body)
      if (body.dryRun) return { dryRun: true, steps, changes: steps.filter(s => !s.refused).length }
      if (!steps.length) throw conflict('Nothing to change.')
      const refused = steps.filter(s => s.refused)
      if (refused.length) throw conflict(`Nothing was changed: ${refused.map(s => `${s.label}: ${s.refused}`).join(' ')} Review the changes again.`)
      for (const s of steps) {
        if (s.kind === 'rename-branch') {
          const cur = (await tx.query('SELECT name, city, active FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, s.id])).rows[0]
          await tx.query('UPDATE branch SET name=$3 WHERE company_id=$1 AND id=$2', [p.companyId, s.id, s.to])
          await audit(tx, p, 'update', 'branch', s.id, cur, { ...cur, name: s.to, via: 'Tidy test branches and users' }, req.ip)
        } else {
          const cur = (await tx.query('SELECT role_id, active, all_branches FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, s.id])).rows[0]
          await tx.query('UPDATE app_user SET active=false WHERE company_id=$1 AND id=$2', [p.companyId, s.id])
          await tx.query('DELETE FROM session WHERE company_id=$1 AND user_id=$2', [p.companyId, s.id])
          await audit(tx, p, 'update', 'user', s.id, cur, { role: cur.role_id, active: false, via: 'Tidy test branches and users' }, req.ip)
        }
      }
      return { dryRun: false, steps, changes: steps.length }
    })
  })
}

