import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withTx, withCompany } from '../db.js'
import { hashPassword, verifyPassword, chosenPasswordProblem, sha256, newToken } from '../password.js'
import { createSession, endSession, loadPrincipal, SESSION_COOKIE, SESSION_HOURS } from '../session.js'
import { audit } from '../audit.js'
import { HttpError, badRequest } from '../access.js'
import { me } from '../app.js'
import { isPlatformAdmin } from '../platform.js'

import { signInGate, signInFailed, signInOk, sleep } from '../throttle.js'

export async function authRoutes(app: FastifyInstance) {
  const db = app.db
  const cookieOpts = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: (process.env.NODE_ENV === 'production' ? true : 'auto') as true | 'auto', maxAge: SESSION_HOURS * 3600 }

  app.post('/login', async (req, reply) => {
    // email: an email or a username; a huge password is refused before any hashing (security review A13)
    const body = z.object({ email: z.string().trim().min(1).max(200), password: z.string().min(1).max(1024) }).parse(req.body)
    const bad = new HttpError(401, 'Email or password is wrong.', 'bad_credentials')
    // No account is ever locked by wrong passwords (anyone could lock a colleague out). An address that keeps failing
    // waits longer before each answer, then is refused for a while; an account failing from many addresses is slowed too.
    const gate = signInGate(req.ip, body.email)
    if ('refuse' in gate) {
      reply.header('retry-after', String(gate.refuse))
      // "network", not "address": people read "address" as their email address and think their account is locked
      const min = Math.ceil(gate.refuse / 60)
      throw new HttpError(429, `Too many wrong sign-ins from your network. Your account is not locked. Try again in ${min} minute${min === 1 ? '' : 's'}.`, 'rate_limited')
    }
    if (gate.delayMs) await sleep(gate.delayMs)
    const r = await withTx(db, tx => tx.query<{ company_id: string; user_id: string; password_hash: string; locked_until: Date | null; active: boolean; must_change_pw: boolean }>(
      'SELECT * FROM auth_find_user($1)', [body.email]))
    const u = r.rows[0]
    if (!u || !u.active) {
      await hashPassword(body.password) // same time as a real check, so emails cannot be probed
      await sleep(signInFailed(req.ip, body.email))
      throw bad
    }
    if (!(await verifyPassword(body.password, u.password_hash))) {
      const wait = signInFailed(req.ip, body.email)
      await withCompany(db, u.company_id, async tx => {
        await tx.query('UPDATE app_user SET failed_logins = failed_logins + 1 WHERE company_id=$1 AND id=$2', [u.company_id, u.user_id])
        await audit(tx, { companyId: u.company_id, userId: u.user_id }, 'login_failed', 'user', u.user_id, null, null, req.ip)
      })
      await sleep(wait)
      throw bad
    }
    signInOk(req.ip, body.email)
    return withCompany(db, u.company_id, async tx => {
      await tx.query(`UPDATE app_user SET failed_logins=0, locked_until=NULL WHERE company_id=$1 AND id=$2`, [u.company_id, u.user_id])
      const s = await createSession(tx, u.company_id, u.user_id)
      await tx.query('SELECT auth_mark_login($1,$2)', [u.company_id, u.user_id])
      await audit(tx, { companyId: u.company_id, userId: u.user_id }, 'login', 'user', u.user_id, null, null, req.ip)
      reply.setCookie(SESSION_COOKIE, s.token, cookieOpts)
      return { ok: true, mustChangePassword: u.must_change_pw }
    })
  })

  app.post('/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) {
      // report step 1 (20 Dec): signing out goes in the audit trail too, as signing in does. A failure to record it is
      // logged on the server and never keeps the person signed in.
      try {
        const who = await loadPrincipal(db, token)
        if (who) await withCompany(db, who.companyId, tx => audit(tx, who, 'logout', 'user', who.userId, null, null, req.ip))
      } catch (e) { req.log.error({ err: e }, 'audit of sign-out failed') }
      await endSession(db, token)
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: cookieOpts.secure })
    return { ok: true }
  })

  app.get('/me', async req => {
    const p = me(req)
    // one read for the company and this person's last branch: who-am-I stays at 4 round trips (query-count test)
    const r = await withCompany(db, p.companyId, tx => tx.query<{ name: string; base_currency: string; last_branch: string | null }>(
      'SELECT c.name, c.base_currency, u.last_branch FROM company c LEFT JOIN app_user u ON u.company_id=c.id AND u.id=$2 WHERE c.id=$1', [p.companyId, p.userId]))
    const { last_branch: last = null, ...company } = r.rows[0] ?? { name: undefined, base_currency: undefined, last_branch: null }
    const c = { rows: [company] }
    // the branch this person last worked in (kept per user, not per browser), if they may still see it
    const lastBranch = last && (last === 'all' ? p.branches === 'all' : p.branches === 'all' || p.branches.includes(last)) ? last : null
    return { user: { id: p.userId, name: p.name, email: p.email, username: p.username ?? null, roleId: p.roleId, roleName: p.roleName ?? null, roleDocsOnly: !!p.roleDocsOnly, crmScope: p.crmScope ?? 'all', branches: p.branches, lastBranch }, perms: p.perms, company: { id: p.companyId, ...c.rows[0] }, mustChangePassword: !!p.mustChange, ...(isPlatformAdmin(p) ? { platformAdmin: true } : {}) }
  })

  /** Remember the branch this person is working in, so their next sign-in starts there on any browser. */
  app.put('/branch', async req => {
    const p = me(req)
    const { branch } = z.object({ branch: z.string().trim().min(1).max(100) }).parse(req.body)
    if (branch === 'all' ? p.branches !== 'all' : p.branches !== 'all' && !p.branches.includes(branch)) throw new HttpError(403, 'You do not have access to that branch.', 'forbidden')
    return withCompany(db, p.companyId, async tx => {
      if (branch !== 'all' && !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, branch])).rowCount) throw badRequest('No such branch.')
      await tx.query('UPDATE app_user SET last_branch=$3 WHERE company_id=$1 AND id=$2', [p.companyId, p.userId, branch])
      return { ok: true, branch }
    })
  })

  /** The group's companies this person can open, with their role in each; the one in use is marked. */
  app.get('/companies', async req => {
    me(req)
    const r = await withTx(db, tx => tx.query<{ company_id: string; name: string; logo_url: string | null; role_id: string; role_name: string; current: boolean }>(
      'SELECT company_id, name, logo_url, role_id, role_name, current FROM auth_companies($1)', [sha256(req.cookies[SESSION_COOKIE] ?? '')]))
    return r.rows.map(x => ({ id: x.company_id, name: x.name, logoUrl: x.logo_url ?? '', roleId: x.role_id, roleName: x.role_name, current: x.current }))
  })

  /** Open another company of the group with the same sign-in. The old session ends; a new one starts there. */
  app.post('/switch', async (req, reply) => {
    const p = me(req)
    const b = z.object({ companyId: z.string().min(1) }).parse(req.body)
    if (b.companyId === p.companyId) return { ok: true, companyId: p.companyId }
    const token = newToken(), expires = new Date(Date.now() + SESSION_HOURS * 3600_000)
    let userId: string
    try {
      userId = (await withTx(db, tx => tx.query<{ u: string }>('SELECT auth_switch($1,$2,$3,$4) AS u', [sha256(req.cookies[SESSION_COOKIE] ?? ''), b.companyId, sha256(token), expires]))).rows[0]!.u
    } catch (e) {
      if ((e as { code?: string }).code === '42501') throw new HttpError(403, 'You do not have access to that company.', 'forbidden')
      throw e
    }
    await withCompany(db, p.companyId, tx => audit(tx, p, 'switch_company', 'company', b.companyId, null, null, req.ip))
    await withCompany(db, b.companyId, tx => audit(tx, { companyId: b.companyId, userId }, 'login', 'user', userId, null, { from: p.companyId }, req.ip))
    reply.setCookie(SESSION_COOKIE, token, cookieOpts)
    return { ok: true, companyId: b.companyId }
  })

  app.post('/change-password', async req => {
    const p = me(req)
    const body = z.object({ current: z.string().max(1024), next: z.string().max(1024) }).parse(req.body)
    const problem = chosenPasswordProblem(body.next)
    if (problem) throw badRequest(problem)
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ password_hash: string }>('SELECT password_hash FROM app_user WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, p.userId])
      if (!(await verifyPassword(body.current, r.rows[0]!.password_hash))) throw new HttpError(401, 'Current password is wrong.', 'bad_credentials')
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name
      const named = chosenPasswordProblem(body.next, [company, p.name, p.email])
      if (named) throw badRequest(named)
      const hash = await hashPassword(body.next)
      await tx.query('UPDATE app_user SET password_hash=$3, must_change_pw=false WHERE company_id=$1 AND id=$2', [p.companyId, p.userId, hash])
      // one person, one password: the same on their rows in the group's other companies
      await tx.query('SELECT auth_set_group_password($1,$2)', [sha256(req.cookies[SESSION_COOKIE] ?? ''), hash])
      // Sign out this user's other sessions.
      await tx.query(`DELETE FROM session WHERE company_id=$1 AND user_id=$2 AND token_hash <> $3`,
        [p.companyId, p.userId, sha256(req.cookies[SESSION_COOKIE] ?? '')])
      await audit(tx, p, 'change_password', 'user', p.userId, null, null, req.ip)
      return { ok: true }
    })
  })
}
