import type { Tx } from './db.js'
import { conflict, forbidden, type Principal } from './access.js'
import { audit } from './audit.js'

/**
 * Someone who has left (29 Dec: the final settlement closed the employee's record, but their sign-in kept working and they
 * could still be picked as a salesman). The final settlement now switches off their sign-in, ends every session they have
 * open and takes them off the active salesmen. Documents and reports keep their name. An administrator can switch the
 * sign-in on again under Users & Roles.
 */
export async function closeAccess(tx: Tx, p: Principal, userId: string, why: { employee: string; name: string }, ip?: string): Promise<boolean> {
  // the same lock as Users & Roles takes, so two people cannot switch off the last two Owners at once
  await tx.query(`SELECT id FROM app_user WHERE company_id=$1 AND role_id='owner' FOR UPDATE`, [p.companyId])
  const u = (await tx.query<{ role_id: string; active: boolean; agent: boolean }>('SELECT role_id, active, agent FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, userId])).rows[0]
  if (!u) return false
  if (u.role_id === 'owner' && u.active) {
    if (p.roleId !== 'owner') throw forbidden(`${why.name} signs in as an Owner. Only an Owner can settle and close their access.`)
    const n = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM app_user WHERE company_id=$1 AND role_id='owner' AND active`, [p.companyId])).rows[0]!.n
    if (n <= 1) throw conflict(`${why.name} is the only active Owner. Make someone else an Owner under Users & Roles first.`)
  }
  const sales = (await tx.query('UPDATE salesman_profile SET active=false, updated_at=now() WHERE company_id=$1 AND user_id=$2 AND active', [p.companyId, userId])).rowCount
  await tx.query('UPDATE app_user SET active=false WHERE company_id=$1 AND id=$2', [p.companyId, userId])
  await tx.query('DELETE FROM session WHERE company_id=$1 AND user_id=$2', [p.companyId, userId])
  if (u.active || sales) await audit(tx, p, 'update', 'user', userId, { active: u.active, salesman: !!sales }, { active: false, salesman: false, employeeLeft: why.employee }, ip)
  return u.active && !u.agent
}
