import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Tx } from './db.js'
import { badRequest, conflict, forbidden, notFound, can, type Perms, type Principal } from './access.js'
import { audit } from './audit.js'
import { D } from './money.js'
import { hashPassword, chosenPasswordProblem, sha256 } from './password.js'
import { SALESMAN_REFS } from './salesmanUse.js'
import { closeAccess } from './leavers.js'

/*
 * One Employee master (29 Dec: "we do not need to maintain Employee and Salesman as two separate masters"). The employee
 * record sets up the person's sign-in and their sales setup. Both stay on their user row (app_user, salesman_profile), so
 * every invoice, order, target and commission keeps pointing at the same id and no history changes. An employee who sells
 * but does not sign in has a user row that cannot sign in (agent = true), as an outside agent has.
 */
export const LoginIn = z.object({
  on: z.boolean(), email: z.union([z.string().trim().email('Enter a valid email to sign in with.'), z.literal('')]).default(''),
  username: z.union([z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/, 'A username is 3 to 40 letters or numbers, and may have . _ or - after the first one.'), z.literal('')]).default(''),
  roleId: z.string().max(60).default(''), branches: z.union([z.literal('all'), z.array(z.string().min(1)).max(500)]).default([]),
  /** the starting password; needed for a new sign-in, and gives a new one on an existing sign-in */ password: z.string().max(1024).default(''),
})
export const SalesIn = z.object({
  on: z.boolean(), code: z.string().trim().toUpperCase().max(20).default(''), area: z.string().trim().max(80).default(''), branchId: z.string().nullish(),
  target: z.union([z.string(), z.number()]).transform(v => String(v).trim() || '0').refine(v => /^\d+(\.\d{1,2})?$/.test(v), 'A target is an amount of zero or more, up to 2 decimals.').default('0'),
})
export type Login = z.infer<typeof LoginIn>
export type Sales = z.infer<typeof SalesIn>
interface User { id: string; name: string; email: string | null; username: string | null; role_id: string; active: boolean; agent: boolean; all_branches: boolean; branches: string[] }

const isOwner = (p: Principal) => p.roleId === 'owner'
/** A role that manages the system: any right on Settings beyond looking. */
const managesSystem = (perms: Perms) => Object.entries(perms).some(([k, a]) => (k === 'settings' || k.startsWith('settings:')) && (a ?? []).some(x => x !== 'view'))
/** The roles this user may give on an employee's record. HR gives any role except Owner and those that manage system
 *  settings (the owner's decision, 29 Dec); an Owner gives any. */
export async function givableRoles(tx: Tx, p: Principal) {
  if (!can(p, 'hr', 'create')) return []
  const rows = (await tx.query<{ id: string; name: string; perms: Perms }>('SELECT id, name, perms FROM role WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
  return rows.filter(r => isOwner(p) || (r.id !== 'owner' && !managesSystem(r.perms))).map(r => ({ id: r.id, name: r.name }))
}
async function userRow(tx: Tx, companyId: string, id: string) {
  return (await tx.query<User>(`SELECT u.id, u.name, u.email, u.username, u.role_id, u.active, u.agent, u.all_branches,
    COALESCE((SELECT array_agg(b.branch_id ORDER BY b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id), '{}') AS branches
    FROM app_user u WHERE u.company_id=$1 AND u.id=$2 FOR UPDATE OF u`, [companyId, id])).rows[0]
}

/** One name everywhere: the employee's name is the name of their sign-in and salesman, also where the CRM keeps it as text. */
export async function renamePerson(tx: Tx, p: Principal, userId: string, name: string, ip?: string) {
  const u = (await tx.query<{ name: string }>('SELECT name FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, userId])).rows[0]
  if (!u || u.name === name) return
  await tx.query('UPDATE app_user SET name=$3 WHERE company_id=$1 AND id=$2', [p.companyId, userId, name])
  for (const t of ['crm_lead', 'deal', 'crm_activity', 'enquiry']) await tx.query(`UPDATE ${t} SET owner=$3 WHERE company_id=$1 AND owner_id=$2 AND owner <> $3`, [p.companyId, userId, name.slice(0, 80)])
  // the lead sharing rules name people; left alone when someone else in the company has the old name
  if (!(await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND name=$2 AND active', [p.companyId, u.name])).rowCount)
    await tx.query(`UPDATE lead_routing SET owners=replace(owners::text, $2, $3)::jsonb, city_owners=replace(city_owners::text, $2, $3)::jsonb, rules=replace(rules::text, $2, $3)::jsonb WHERE company_id=$1`,
      [p.companyId, JSON.stringify(u.name), JSON.stringify(name)])
  await audit(tx, p, 'rename', 'user', userId, { name: u.name }, { name }, ip)
}

/** The user row of an employee, made when they have none: it cannot sign in until a sign-in is given. */
async function ensureUser(tx: Tx, p: Principal, e: { id: string; name: string; userId: string | null }) {
  if (e.userId) return e.userId
  const role = (await tx.query<{ id: string }>(`SELECT id FROM role WHERE company_id=$1 ORDER BY (id='sales') DESC, id LIMIT 1`, [p.companyId])).rows[0]
  if (!role) throw badRequest('Set up a role first.')
  const id = randomUUID()
  // "!" is not a password hash, so no password ever matches; the email is on a reserved domain nobody can receive at
  await tx.query(`INSERT INTO app_user (company_id, id, email, name, role_id, all_branches, password_hash, active, agent) VALUES ($1,$2,$3,$4,$5,false,'!',true,true)`, [p.companyId, id, `agent-${id}@agents.invalid`, e.name, role.id])
  await tx.query('UPDATE employee SET user_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, e.id, id])
  return id
}

/** The next free salesman code, SM-001 and on. */
export async function nextSalesCode(tx: Tx, companyId: string) {
  const codes = new Set((await tx.query<{ code: string }>('SELECT code FROM salesman_profile WHERE company_id=$1', [companyId])).rows.map(r => r.code))
  let n = codes.size + 1
  while (codes.has(`SM-${String(n).padStart(3, '0')}`)) n++
  return `SM-${String(n).padStart(3, '0')}`
}

async function checkBranches(tx: Tx, p: Principal, ids: string[]) {
  const known = new Set((await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [p.companyId])).rows.map(b => b.id))
  if (ids.some(b => !known.has(b))) throw badRequest('Choose from the list of branches.')
}

/** Mark the employee as a sales representative, change the setup, or take the mark off (past documents keep their name). */
async function saveSales(tx: Tx, p: Principal, e: { id: string; name: string; phone: string; userId: string | null }, s: Sales, ip?: string) {
  if (!s.on && !e.userId) return null
  const userId = await ensureUser(tx, p, e)
  const before = (await tx.query('SELECT code, area, branch_id, target, active FROM salesman_profile WHERE company_id=$1 AND user_id=$2 FOR UPDATE', [p.companyId, userId])).rows[0] ?? null
  if (!s.on) {
    const role = (await tx.query<{ role_id: string }>('SELECT role_id FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, userId])).rows[0]!.role_id
    if (before ? !before.active : role !== 'sales') return userId // was not one
    await tx.query(`INSERT INTO salesman_profile (company_id, user_id, active) VALUES ($1,$2,false) ON CONFLICT (company_id, user_id) DO UPDATE SET active=false, updated_at=now()`, [p.companyId, userId])
    await audit(tx, p, 'update', 'salesman', userId, before, { active: false }, ip)
    return userId
  }
  if (s.branchId) await checkBranches(tx, p, [s.branchId])
  const code = s.code || before?.code || await nextSalesCode(tx, p.companyId)
  if ((await tx.query('SELECT 1 FROM salesman_profile WHERE company_id=$1 AND upper(code)=$2 AND user_id<>$3', [p.companyId, code, userId])).rowCount) throw badRequest(`Sales code ${code} is already used. Leave it blank to get the next one.`)
  const after = { code, area: s.area, branch_id: s.branchId || null, target: D(s.target).toFixed(2), active: true }
  if (before && before.code === after.code && before.area === after.area && before.branch_id === after.branch_id && D(before.target).eq(after.target) && before.active) return userId
  await tx.query(`INSERT INTO salesman_profile (company_id, user_id, code, area, branch_id, phone, target, active) VALUES ($1,$2,$3,$4,$5,$6,$7,true)
     ON CONFLICT (company_id, user_id) DO UPDATE SET code=$3, area=$4, branch_id=$5, phone=$6, target=$7, active=true, updated_at=now()`, [p.companyId, userId, code, s.area, s.branchId || null, e.phone, after.target])
  await audit(tx, p, before ? 'update' : 'create', 'salesman', userId, before, after, ip)
  return userId
}

/** Give the employee a sign-in, change it (role, branches, a new password), or switch it off. */
async function saveLogin(tx: Tx, p: Principal, e: { id: string; name: string; userId: string | null }, l: Login, sessionHash: string, ip?: string) {
  const cur = e.userId ? await userRow(tx, p.companyId, e.userId) : undefined
  const has = !!cur && !cur.agent
  if (!l.on) {
    if (!has || !cur.active) return e.userId
    if (cur.id === p.userId) throw forbidden('You cannot switch off your own sign-in.')
    await mayChange(tx, p, cur)
    await tx.query(`SELECT id FROM app_user WHERE company_id=$1 AND role_id='owner' FOR UPDATE`, [p.companyId])
    if (cur.role_id === 'owner' && (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM app_user WHERE company_id=$1 AND role_id='owner' AND active`, [p.companyId])).rows[0]!.n <= 1) throw conflict('The company needs at least one active Owner.')
    await tx.query('UPDATE app_user SET active=false WHERE company_id=$1 AND id=$2', [p.companyId, cur.id])
    await tx.query('DELETE FROM session WHERE company_id=$1 AND user_id=$2', [p.companyId, cur.id])
    await audit(tx, p, 'update', 'user', cur.id, { active: true }, { active: false }, ip)
    return cur.id
  }
  const email = l.email ? l.email.toLowerCase() : null, username = l.username || null
  if (!email && !username) throw badRequest('Give an email or a username, so they can sign in.')
  if (!l.roleId) throw badRequest('Choose the role for their sign-in.')
  const all = l.branches === 'all', branches = all ? [] : [...new Set(l.branches as string[])].sort()
  if (!all && !branches.length) throw badRequest('Choose the branches they may work in.')
  const same = has && cur.active && !l.password && cur.role_id === l.roleId && cur.all_branches === all && (all || cur.branches.join() === branches.join()) && (cur.email ?? '').toLowerCase() === (email ?? '') && (cur.username ?? '') === (username ?? '')
  if (same) return cur.id
  if (has) {
    if (cur.id === p.userId) throw forbidden('You cannot change your own sign-in here. Ask an Owner.')
    await mayChange(tx, p, cur)
  }
  if (!has || cur.role_id !== l.roleId) { if (!(await givableRoles(tx, p)).some(r => r.id === l.roleId)) throw forbidden('You cannot give that role. An Owner gives the Owner role and roles that manage the system settings.') }
  if (all ? p.branches !== 'all' && !cur?.all_branches : p.branches !== 'all' && branches.some(b => !p.branches.includes(b) && !cur?.branches.includes(b))) throw forbidden('You can give only the branches you work in yourself.')
  await checkBranches(tx, p, branches)
  if (email && (await tx.query('SELECT 1 FROM app_user WHERE company_id=$1 AND lower(email)=$2 AND id<>$3', [p.companyId, email, cur?.id ?? ''])).rowCount) throw conflict('That email already signs in to this company.')
  if (username && (await tx.query('SELECT 1 FROM app_user WHERE lower(username)=lower($1) AND NOT (company_id=$2 AND id=$3)', [username, p.companyId, cur?.id ?? ''])).rowCount) throw badRequest('That username is taken. Choose another.')
  let hash: string | null = null, must = true
  if (!has) {
    // someone who already signs in to another company of the group keeps their one password
    const g = email ? (await tx.query<{ password_hash: string; must_change_pw: boolean }>('SELECT * FROM group_user_hash($1,$2)', [sessionHash, email])).rows[0] : undefined
    if (g) { hash = g.password_hash; must = g.must_change_pw }
    else if (!l.password) throw badRequest('Give a starting password. They change it when they first sign in.')
  }
  if (!hash && l.password) {
    const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name
    const problem = chosenPasswordProblem(l.password, [company, e.name, email, username]); if (problem) throw badRequest(problem)
    hash = await hashPassword(l.password)
  }
  const id = await ensureUser(tx, p, e)
  try {
    await tx.query(`UPDATE app_user SET agent=false, person_kind=NULL, active=true, email=$3, username=$4, role_id=$5, all_branches=$6 WHERE company_id=$1 AND id=$2`, [p.companyId, id, email, username, l.roleId, all])
  } catch (x) {
    const c = x as { code?: string; constraint?: string }
    if (c.code === '23505') throw badRequest(c.constraint === 'app_user_username' ? 'That username is taken. Choose another.' : 'That email cannot be used here. Use another email, such as a work email for this company.')
    throw x
  }
  if (hash && !has) await tx.query('UPDATE app_user SET password_hash=$3, must_change_pw=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, hash, must])
  else if (hash) {
    // the same function as Users & Roles uses: it ends their sessions, and reaches their sign-in in the other companies of the group
    try { await tx.query('SELECT auth_admin_reset_password($1,$2,$3,$4)', [p.companyId, id, hash, isOwner(p)]) }
    catch (x) { if ((x as { code?: string }).code === 'P0001') throw forbidden('This person is an Owner in another company of the group. Ask an Owner.'); throw x }
  }
  await tx.query('DELETE FROM user_branch WHERE company_id=$1 AND user_id=$2', [p.companyId, id])
  for (const b of branches) await tx.query('INSERT INTO user_branch (company_id, user_id, branch_id) VALUES ($1,$2,$3)', [p.companyId, id, b])
  await audit(tx, p, has ? 'update' : 'create', 'user', id, has ? { role: cur.role_id, active: cur.active, email: cur.email, username: cur.username, branches: cur.all_branches ? 'all' : cur.branches } : null,
    { role: l.roleId, active: true, email, username, branches: all ? 'all' : branches, employee: e.name, ...(l.password ? { newPassword: true } : {}) }, ip)
  return id
}
/** Someone whose role this user could not give is changed by an Owner. */
async function mayChange(tx: Tx, p: Principal, u: User) {
  if (!(await givableRoles(tx, p)).some(r => r.id === u.role_id)) throw forbidden(`${u.name} signs in with a role you cannot give. Ask an Owner to change their sign-in.`)
}

/** Everything the employee record says about the person beside HR and pay, saved with the record in one go. */
export async function savePerson(tx: Tx, p: Principal, empId: string, b: { login?: Login; sales?: Sales }, sessionHash: string, ip?: string) {
  const e = (await tx.query<{ id: string; name: string; phone: string; department: string; userId: string | null; managerEmpId: string | null }>(
    'SELECT id, name, phone, department, user_id AS "userId", manager_emp_id AS "managerEmpId" FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, empId])).rows[0]
  if (!e) throw notFound('Employee')
  if (b.sales) e.userId = await saveSales(tx, p, e, b.sales, ip)
  if (b.login) e.userId = await saveLogin(tx, p, e, b.login, sessionHash, ip)
  if (!e.userId) return
  await renamePerson(tx, p, e.userId, e.name, ip)
  // approvals follow the department and the reporting manager on the user row: the employee record is where both are kept
  const boss = e.managerEmpId ? (await tx.query<{ u: string | null }>('SELECT user_id AS u FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, e.managerEmpId])).rows[0]?.u ?? null : undefined
  await tx.query(`UPDATE app_user SET person_kind=NULL, department=CASE WHEN $3 <> '' THEN $3 ELSE department END, manager_user_id=CASE WHEN $4 THEN $5 ELSE manager_user_id END WHERE company_id=$1 AND id=$2`, [p.companyId, e.userId, e.department, boss !== undefined && boss !== e.userId, boss ?? null])
}

/** An employee's manager must not report to them, directly or further up. */
export async function checkManager(tx: Tx, companyId: string, empId: string | null, managerId: string | null | undefined) {
  if (!managerId) return
  const m = (await tx.query<{ status: string; name: string }>('SELECT status, name FROM employee WHERE company_id=$1 AND id=$2', [companyId, managerId])).rows[0]
  if (!m) throw badRequest('Choose the reporting manager from the employees.')
  if (empId === managerId) throw badRequest('An employee cannot report to themselves.')
  if (empId && (await tx.query(`WITH RECURSIVE up(id, n) AS (SELECT manager_emp_id, 1 FROM employee WHERE company_id=$1 AND id=$2 UNION ALL SELECT e.manager_emp_id, up.n+1 FROM up JOIN employee e ON e.company_id=$1 AND e.id=up.id WHERE up.n < 50) SELECT 1 FROM up WHERE id=$3`, [companyId, managerId, empId])).rowCount)
    throw badRequest(`${m.name} already reports to this employee.`)
}

/** What the employee record shows of the person's sign-in and sales setup. */
export async function personOf(tx: Tx, companyId: string, userId: string | null) {
  if (!userId) return { login: null, sales: null }
  const u = (await tx.query(`SELECT u.email, u.username, u.role_id AS "roleId", r.name AS "roleName", u.active, u.agent, u.all_branches AS all, COALESCE((SELECT array_agg(b.branch_id ORDER BY b.branch_id) FROM user_branch b WHERE b.company_id=u.company_id AND b.user_id=u.id), '{}') AS branches,
      s.user_id IS NOT NULL AS prof, COALESCE(s.active, u.role_id='sales' AND NOT u.agent) AS sells, COALESCE(s.code,'') AS code, COALESCE(s.area,'') AS area, s.branch_id AS "salesBranch", COALESCE(s.target,0)::text AS target
    FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id WHERE u.company_id=$1 AND u.id=$2`, [companyId, userId])).rows[0]
  if (!u) return { login: null, sales: null }
  return {
    login: u.agent ? null : { on: u.active as boolean, email: (u.email ?? '') as string, username: (u.username ?? '') as string, roleId: u.roleId as string, roleName: u.roleName as string, branches: u.all ? 'all' as const : u.branches as string[] },
    sales: u.prof || u.sells ? { on: !!u.sells, code: u.code as string, area: u.area as string, branchId: u.salesBranch as string | null, target: u.target as string } : null,
  }
}

/* ---------------- matching the existing salesmen and users to employees ---------------- */
const clean = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
const digits = (s: string) => s.replace(/\D/g, '').replace(/^(00)?971/, '').replace(/^0+/, '')
/** How alike two names are: the same (spaces aside: Al Marri, Almarri), or one's words all found in the other ("Aisha K" is not enough). */
const alike = (a: string, b: string) => {
  const x = clean(a), y = clean(b)
  if (!x || !y) return false
  if (x === y || x.replace(/ /g, '') === y.replace(/ /g, '')) return true
  const [s, l] = x.split(' ').length <= y.split(' ').length ? [x.split(' '), y.split(' ')] : [y.split(' '), x.split(' ')]
  return s.length >= 2 && s.every(w => l.includes(w))
}
/** Users and salesmen with no employee record, each with the employees they may be and why. Nothing is linked here. */
export async function unmatched(tx: Tx, companyId: string, branches: string[] | null) {
  const people = (await tx.query<{ id: string; name: string; email: string; phone: string; agent: boolean; active: boolean; code: string; salesman: boolean; kind: string | null; invoices: number; roleName: string; branchId: string | null }>(
    `SELECT u.id, u.name, CASE WHEN u.agent THEN '' ELSE COALESCE(u.email,'') END AS email, COALESCE(s.phone,'') AS phone, u.agent, u.active AND COALESCE(s.active,true) AS active, COALESCE(s.code,'') AS code, u.person_kind AS kind, r.name AS "roleName", s.branch_id AS "branchId",
            (s.user_id IS NOT NULL OR u.role_id='sales') AS salesman, (SELECT count(*)::int FROM sales_invoice v WHERE v.company_id=u.company_id AND v.salesman_id=u.id) AS invoices
       FROM app_user u JOIN role r ON r.company_id=u.company_id AND r.id=u.role_id LEFT JOIN salesman_profile s ON s.company_id=u.company_id AND s.user_id=u.id
      WHERE u.company_id=$1 AND COALESCE(u.person_kind,'') NOT IN ('agent','other') AND NOT EXISTS (SELECT 1 FROM employee e WHERE e.company_id=u.company_id AND e.user_id=u.id)
        AND (u.active OR s.user_id IS NOT NULL)
      ORDER BY (u.person_kind='staff') DESC NULLS LAST, u.name`, [companyId])).rows
  const emps = (await tx.query<{ id: string; empNo: string; name: string; email: string; phone: string; userId: string | null; userName: string | null; agent: boolean | null; status: string; branch_id: string }>(
    `SELECT e.id, e.emp_no AS "empNo", e.name, e.email, e.phone, e.user_id AS "userId", u.name AS "userName", u.agent, e.status, e.branch_id FROM employee e LEFT JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id WHERE e.company_id=$1 AND ($2::text[] IS NULL OR e.branch_id = ANY($2)) ORDER BY e.name`, [companyId, branches])).rows
  // a person who signs in can be linked only to an employee without a sign-in; an agent's record can also be joined to it
  const open = (u: { agent: boolean }, e: typeof emps[number]) => !e.userId || u.agent
  return {
    people: people.map(u => ({
      ...u,
      suggestions: emps.filter(e => open(u, e)).map(e => ({ empId: e.id, why: [u.email && u.email.toLowerCase() === e.email.toLowerCase() ? 'email' : '', digits(u.phone).length >= 7 && digits(u.phone) === digits(e.phone) ? 'phone' : '', alike(u.name, e.name) ? 'name' : ''].filter(Boolean) }))
        .filter(x => x.why.length).sort((a, b) => Number(b.why.includes('email')) - Number(a.why.includes('email')) || b.why.length - a.why.length).slice(0, 3),
    })),
    employees: emps.map(e => ({ id: e.id, empNo: e.empNo, name: e.name, status: e.status, signsInAs: e.userId ? e.userName : null })),
  }
}

/** Say who someone is: an existing employee, an employee HR still has to record, an outside agent, or not an employee. */
export async function matchPerson(tx: Tx, p: Principal, userId: string, as: 'employee' | 'staff' | 'agent' | 'other', empId: string | undefined, ip?: string) {
  const u = await userRow(tx, p.companyId, userId)
  if (!u) throw notFound('Person')
  if ((await tx.query('SELECT 1 FROM employee WHERE company_id=$1 AND user_id=$2', [p.companyId, userId])).rowCount) throw conflict(`${u.name} is already linked to an employee. Reload the list.`)
  if (as === 'agent' && !u.agent) throw badRequest('An outside agent does not sign in. This person does.')
  if (as !== 'employee') {
    await tx.query('UPDATE app_user SET person_kind=$3 WHERE company_id=$1 AND id=$2', [p.companyId, userId, as])
    await audit(tx, p, 'match', 'user', userId, null, { name: u.name, as }, ip)
    return { name: u.name, joined: false, policies: [] as string[] }
  }
  if (!empId) throw badRequest('Choose the employee.')
  const e = (await tx.query<{ id: string; name: string; status: string; userId: string | null; branch_id: string }>('SELECT id, name, status, user_id AS "userId", branch_id FROM employee WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, empId])).rows[0]
  if (!e || (p.branches !== 'all' && !p.branches.includes(e.branch_id))) throw notFound('Employee')
  if (e.userId && !u.agent) throw conflict(`${e.name} already signs in with another user. Switch one of the two off under Users & Roles first.`)
  const policies = e.userId ? await joinAgent(tx, p, u, e.userId, e.name, ip) : []
  if (!e.userId) await tx.query('UPDATE employee SET user_id=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, empId, userId])
  const keep = e.userId ?? userId
  await tx.query('UPDATE app_user SET person_kind=NULL WHERE company_id=$1 AND id=$2', [p.companyId, keep])
  await audit(tx, p, 'match', 'employee', empId, null, { salesman: u.name, employee: e.name, joined: !!e.userId }, ip)
  if (e.status === 'Left') await closeAccess(tx, p, keep, { employee: empId, name: e.name }, ip)
  await savePerson(tx, p, empId, {}, '', ip)
  return { name: e.name, joined: !!e.userId, policies }
}

/** What still runs on and so follows the person to their login. Posted invoices, commission and notes are history: they stay
 *  on the salesman they were posted under, exactly as they were. */
const STAYS = new Set(['sales_invoice', 'commission_earning', 'commission_sheet', 'commission_settlement', 'commission_invoice_share', 'commission_run_line', 'commission_agreement', 'commission_policy_version', 'document_note', 'employee', 'lead_routing', 'process_version'])
const OPEN_ORDER = ` AND x.status IN ('draft','confirmed','partly_invoiced')`
/** The same person was kept twice: as a salesman who does not sign in, and as a user who does. Customers, open orders, leads
 *  and targets from this month on move to the user; the spare salesman takes the same name and is switched off. */
async function joinAgent(tx: Tx, p: Principal, from: User, to: string, name: string, ip?: string) {
  const target = await userRow(tx, p.companyId, to)
  if (!target) throw notFound('User')
  const moved: Record<string, number> = {}, args = [p.companyId, from.id, to]
  // lists of people that already have the user: the spare one just leaves
  for (const [t, k] of [['crm_team_member', 'team_id'], ['deal_member', 'deal_id'], ['approver_group_member', 'group_id']] as const)
    await tx.query(`DELETE FROM ${t} a USING ${t} b WHERE a.company_id=$1 AND a.user_id=$2 AND b.company_id=a.company_id AND b.user_id=$3 AND b.${k}=a.${k}`, args)
  await tx.query('DELETE FROM crm_suggestion_hidden WHERE company_id=$1 AND user_id=$2', [p.companyId, from.id])
  const clash = (await tx.query<{ what: string }>(`SELECT 'a target for ' || a.month AS what FROM salesman_target a JOIN salesman_target b ON b.company_id=a.company_id AND b.month=a.month AND b.user_id=$3 WHERE a.company_id=$1 AND a.user_id=$2 AND a.month >= to_char(now() AT TIME ZONE 'Asia/Dubai','YYYY-MM')
    UNION ALL SELECT 'a commission plan' FROM commission_plan a JOIN commission_plan b ON b.company_id=a.company_id AND b.user_id=$3 WHERE a.company_id=$1 AND a.user_id=$2 LIMIT 1`, args)).rows[0]
  if (clash) throw conflict(`${from.name} and ${target.name} both have ${clash.what}, so they cannot be joined. Remove one of the two first.`)
  for (const r of SALESMAN_REFS) {
    if (STAYS.has(r.table)) continue
    const n = r.col === 'payload'
      ? await tx.query(`UPDATE ${r.table} x SET payload=jsonb_set(x.payload, '{salesmanId}', to_jsonb($3::text)) WHERE x.company_id=$1 AND ${r.on!.replaceAll('$ID', '$2::text')}`, args)
      : await tx.query(`UPDATE ${r.table} x SET ${r.col}=$3 WHERE x.company_id=$1 AND ${(r.on ?? `x.${r.col}=$ID`).replaceAll('$ID', '$2')}${r.table === 'app_user' ? ' AND x.id<>$3' : ''}${r.table === 'sales_order' ? OPEN_ORDER : ''}`, args)
    if (n.rowCount) moved[r.label] = (moved[r.label] ?? 0) + n.rowCount
  }
  await tx.query(`UPDATE salesman_target SET user_id=$3 WHERE company_id=$1 AND user_id=$2 AND month >= to_char(now() AT TIME ZONE 'Asia/Dubai','YYYY-MM')`, args)
  await tx.query('UPDATE commission_plan SET user_id=$3 WHERE company_id=$1 AND user_id=$2', args)
  const old = (await tx.query('SELECT code, area, branch_id, phone, target, active FROM salesman_profile WHERE company_id=$1 AND user_id=$2', [p.companyId, from.id])).rows[0]
  if (old) await tx.query(`INSERT INTO salesman_profile (company_id, user_id, code, area, branch_id, phone, target, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (company_id, user_id) DO UPDATE SET code=COALESCE(NULLIF(salesman_profile.code,''),$3), area=COALESCE(NULLIF(salesman_profile.area,''),$4), branch_id=COALESCE(salesman_profile.branch_id,$5), phone=COALESCE(NULLIF(salesman_profile.phone,''),$6),
        target=CASE WHEN salesman_profile.target > 0 THEN salesman_profile.target ELSE $7 END, active=salesman_profile.active OR $8, updated_at=now()`, [p.companyId, to, await nextSalesCode(tx, p.companyId), old.area, old.branch_id, old.phone, old.target, old.active && target.active])
  await tx.query('UPDATE salesman_profile SET active=false, updated_at=now() WHERE company_id=$1 AND user_id=$2', [p.companyId, from.id])
  await tx.query(`UPDATE app_user SET active=false, person_kind='other' WHERE company_id=$1 AND id=$2`, [p.companyId, from.id])
  await renamePerson(tx, p, from.id, name, ip)
  await audit(tx, p, 'join', 'salesman', from.id, { name: from.name, ...old }, { into: to, name: target.name, moved }, ip)
  // a commission policy that names the spare salesman is changed by whoever keeps the policies
  return (await tx.query<{ name: string }>(`SELECT DISTINCT x.name FROM commission_policy_version x WHERE x.company_id=$1 AND (x.config->'scope'->'salesmen' ? $2::text OR EXISTS (SELECT 1 FROM jsonb_array_elements(x.config->'sharing') s WHERE s->>'userId' = $2)) ORDER BY 1`, [p.companyId, from.id])).rows.map(r => r.name)
}

/** The day after a planned last working day: the sign-in and the sales setup go off by themselves. Run every minute. */
export async function leaversSweep(tx: Tx, companyId: string) {
  const due = (await tx.query<{ emp_no: string; name: string; user_id: string }>(
    `SELECT e.emp_no, e.name, e.user_id FROM employee e JOIN app_user u ON u.company_id=e.company_id AND u.id=e.user_id WHERE e.company_id=$1 AND e.status='Active' AND e.last_day < (now() AT TIME ZONE 'Asia/Dubai')::date AND u.active ORDER BY e.emp_no`, [companyId])).rows
  const sys = { companyId, userId: null, roleId: 'owner' } as unknown as Principal
  // the last Owner is never switched off by itself: closeAccess refuses, and the others still go
  for (const d of due) await closeAccess(tx, sys, d.user_id, { employee: d.emp_no, name: d.name }).catch(x => { if ((x as { statusCode?: number }).statusCode !== 409) throw x })
  return due.length
}
export const sessionHashOf = (cookie: string | undefined) => sha256(cookie ?? '')
