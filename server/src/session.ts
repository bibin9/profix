import { withTx, type Db, type Tx } from './db.js'
import type { Principal, Perms } from './access.js'
import { newToken, sha256 } from './password.js'

export const SESSION_COOKIE = 'profix_session'
export const SESSION_HOURS = 12

/** Create a session inside a company-scoped transaction. The cookie gets the token; the database keeps only its hash. */
export async function createSession(tx: Tx, companyId: string, userId: string): Promise<{ token: string; expires: Date }> {
  const token = newToken()
  const expires = new Date(Date.now() + SESSION_HOURS * 3600_000)
  await tx.query(`INSERT INTO session (token_hash, company_id, user_id, expires_at) VALUES ($1,$2,$3,$4)`,
    [sha256(token), companyId, userId, expires])
  return { token, expires }
}

export async function endSession(db: Db, token: string) {
  await withTx(db, tx => tx.query('SELECT auth_end_session($1)', [sha256(token)]))
}

/** Resolve a session cookie to the user, role and branches. Inactive users and companies get nothing. */
export async function loadPrincipal(db: Db, token: string): Promise<Principal | null> {
  // one round trip, no transaction: the lookup is a single read through a SECURITY DEFINER function (run on every request)
  const r = await db.query<{ company_id: string; user_id: string; name: string; email: string | null; role_id: string; perms: Perms; all_branches: boolean; branches: string[] | null; must_change_pw: boolean; username: string | null; role_name: string | null; role_docs_only: boolean | null; crm_scope: 'all' | 'team' | 'own' | null }>(
    'SELECT * FROM auth_session($1)', [sha256(token)])
  const row = r.rows[0]
  if (!row) return null
  return {
    companyId: row.company_id, userId: row.user_id, name: row.name, email: row.email ?? '', roleId: row.role_id,
    perms: row.perms, branches: row.all_branches ? 'all' : (row.branches ?? []),
    ...(row.must_change_pw ? { mustChange: true } : {}),
    ...(row.username ? { username: row.username } : {}),
    ...(row.role_name ? { roleName: row.role_name } : {}),
    ...(row.role_docs_only ? { roleDocsOnly: true } : {}),
    ...(row.crm_scope && row.crm_scope !== 'all' ? { crmScope: row.crm_scope } : {}),
  }
}
