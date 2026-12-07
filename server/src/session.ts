import type { Db, Tx } from './db.js'
import type { Principal, Perms } from './access.js'
import { newToken, sha256 } from './password.js'

export const SESSION_COOKIE = 'profix_session'
export const SESSION_HOURS = 12

export async function createSession(tx: Tx | Db, companyId: string, userId: string): Promise<{ token: string; expires: Date }> {
  const token = newToken()
  const expires = new Date(Date.now() + SESSION_HOURS * 3600_000)
  await tx.query(`INSERT INTO session (token_hash, company_id, user_id, expires_at) VALUES ($1,$2,$3,$4)`,
    [sha256(token), companyId, userId, expires])
  return { token, expires }
}

export async function endSession(db: Db, token: string) {
  await db.query('DELETE FROM session WHERE token_hash=$1', [sha256(token)])
}

/** Resolve a session cookie to the user, role and branches. Inactive users and companies get nothing. */
export async function loadPrincipal(db: Db, token: string): Promise<Principal | null> {
  const r = await db.query<{ company_id: string; user_id: string; name: string; email: string; role_id: string; perms: Perms; all_branches: boolean; branches: string[] | null }>(
    `SELECT s.company_id, s.user_id, u.name, u.email, u.role_id, r.perms, u.all_branches,
            (SELECT array_agg(branch_id ORDER BY branch_id) FROM user_branch ub WHERE ub.company_id=u.company_id AND ub.user_id=u.id) AS branches
       FROM session s
       JOIN app_user u ON u.company_id=s.company_id AND u.id=s.user_id AND u.active
       JOIN company c ON c.id=s.company_id AND c.active
       JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id
      WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha256(token)])
  const row = r.rows[0]
  if (!row) return null
  return {
    companyId: row.company_id, userId: row.user_id, name: row.name, email: row.email, roleId: row.role_id,
    perms: row.perms, branches: row.all_branches ? 'all' : (row.branches ?? []),
  }
}
