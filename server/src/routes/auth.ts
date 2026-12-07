import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withTx, withCompany } from '../db.js'
import { hashPassword, verifyPassword, passwordProblem, sha256 } from '../password.js'
import { createSession, endSession, SESSION_COOKIE, SESSION_HOURS } from '../session.js'
import { audit } from '../audit.js'
import { HttpError, badRequest } from '../access.js'
import { me } from '../app.js'

const MAX_FAILS = 5
const LOCK_MINUTES = 15

export async function authRoutes(app: FastifyInstance) {
  const db = app.db
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', maxAge: SESSION_HOURS * 3600 }

  app.post('/login', async (req, reply) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body)
    const bad = new HttpError(401, 'Email or password is wrong.', 'bad_credentials')
    const r = await withTx(db, tx => tx.query<{ company_id: string; user_id: string; password_hash: string; locked_until: Date | null; active: boolean; must_change_pw: boolean }>(
      'SELECT * FROM auth_find_user($1)', [body.email]))
    const u = r.rows[0]
    if (!u || !u.active) {
      await hashPassword(body.password) // same time as a real check, so emails cannot be probed
      throw bad
    }
    if (u.locked_until && u.locked_until > new Date())
      throw new HttpError(423, `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`, 'locked')
    if (!(await verifyPassword(body.password, u.password_hash))) {
      await withCompany(db, u.company_id, async tx => {
        // Count the failure atomically; the fifth in a row locks the account.
        await tx.query(
          `UPDATE app_user SET failed_logins = CASE WHEN failed_logins + 1 >= $3 THEN 0 ELSE failed_logins + 1 END,
                               locked_until = CASE WHEN failed_logins + 1 >= $3 THEN now() + make_interval(mins => $4) ELSE locked_until END
            WHERE company_id=$1 AND id=$2`, [u.company_id, u.user_id, MAX_FAILS, LOCK_MINUTES])
        await audit(tx, { companyId: u.company_id, userId: u.user_id }, 'login_failed', 'user', u.user_id, null, null, req.ip)
      })
      throw bad
    }
    return withCompany(db, u.company_id, async tx => {
      await tx.query(`UPDATE app_user SET failed_logins=0, locked_until=NULL WHERE company_id=$1 AND id=$2`, [u.company_id, u.user_id])
      const s = await createSession(tx, u.company_id, u.user_id)
      await audit(tx, { companyId: u.company_id, userId: u.user_id }, 'login', 'user', u.user_id, null, null, req.ip)
      reply.setCookie(SESSION_COOKIE, s.token, cookieOpts)
      return { ok: true, mustChangePassword: u.must_change_pw }
    })
  })

  app.post('/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) await endSession(db, token)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return { ok: true }
  })

  app.get('/me', async req => {
    const p = me(req)
    const c = await withCompany(db, p.companyId, tx => tx.query<{ name: string; base_currency: string }>('SELECT name, base_currency FROM company WHERE id=$1', [p.companyId]))
    return { user: { id: p.userId, name: p.name, email: p.email, roleId: p.roleId, branches: p.branches }, perms: p.perms, company: { id: p.companyId, ...c.rows[0] } }
  })

  app.post('/change-password', async req => {
    const p = me(req)
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body)
    const problem = passwordProblem(body.next)
    if (problem) throw badRequest(problem)
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ password_hash: string }>('SELECT password_hash FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, p.userId])
      if (!(await verifyPassword(body.current, r.rows[0]!.password_hash))) throw new HttpError(401, 'Current password is wrong.', 'bad_credentials')
      await tx.query('UPDATE app_user SET password_hash=$3, must_change_pw=false WHERE company_id=$1 AND id=$2', [p.companyId, p.userId, await hashPassword(body.next)])
      // Sign out this user's other sessions.
      await tx.query(`DELETE FROM session WHERE company_id=$1 AND user_id=$2 AND token_hash <> $3`,
        [p.companyId, p.userId, sha256(req.cookies[SESSION_COOKIE] ?? '')])
      await audit(tx, p, 'change_password', 'user', p.userId, null, null, req.ip)
      return { ok: true }
    })
  })
}
