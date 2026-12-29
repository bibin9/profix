import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, canBranch, badRequest, conflict, notFound } from '../access.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'
import { checkListValue } from '../lists.js'

/* Masters > Departments on the server. Since 29 Dec a department is a record of its own, used by employees, users, department
   heads, process setups and job openings: a new one typed anywhere joins this list (a database trigger), a rename moves all of
   them, and each has a cost centre so payroll and claims split by department. Job titles stay as they are on the employees. */
const NameIn = z.string().trim().min(1, 'Enter the name.').max(80)
interface Dept { name: string; costCentre: string | null; active: boolean; version: number }
/** Where a department is used. An employee who has left keeps its name, and that does not stop anything. */
const usedBy = async (tx: Tx, companyId: string, name: string) => (await tx.query<{ what: string }>(
  `SELECT 'employees' AS what WHERE EXISTS (SELECT 1 FROM employee WHERE company_id=$1 AND department=$2)
   UNION ALL SELECT 'users' WHERE EXISTS (SELECT 1 FROM app_user WHERE company_id=$1 AND department=$2)
   UNION ALL SELECT 'a department head' WHERE EXISTS (SELECT 1 FROM department_head WHERE company_id=$1 AND department=$2)
   UNION ALL SELECT 'a process setup' WHERE EXISTS (SELECT 1 FROM process_template WHERE company_id=$1 AND department=$2)
   UNION ALL SELECT 'job openings' WHERE EXISTS (SELECT 1 FROM job_opening WHERE company_id=$1 AND department=$2)`, [companyId, name])).rows.map(r => r.what)
const read = async (tx: Tx, companyId: string, name: string) => (await tx.query<Dept>(
  'SELECT name, cost_centre AS "costCentre", active, version FROM department WHERE company_id=$1 AND lower(name)=lower($2) FOR UPDATE', [companyId, name])).rows[0]

/** Move everything from one department name to another. Into one that already exists, the two become one. */
async function moveAll(tx: Tx, companyId: string, from: Dept, to: string) {
  const other = to.toLowerCase() === from.name.toLowerCase() ? undefined : await read(tx, companyId, to)
  if (!other) {
    await tx.query('UPDATE department SET name=$3, version=version+1 WHERE company_id=$1 AND name=$2', [companyId, from.name, to])
    // its cost centre follows the new name, unless someone gave the cost centre a name of its own
    if (from.costCentre) await tx.query(`UPDATE list_value v SET name=$3, version=version+1 WHERE company_id=$1 AND list='cost_centre' AND code=$2 AND made_for='department' AND name=$4
      AND NOT EXISTS (SELECT 1 FROM list_value x WHERE x.company_id=v.company_id AND x.list=v.list AND x.code<>v.code AND lower(x.name)=lower($3))`, [companyId, from.costCentre, to, from.name])
  } else {
    const twice = (await tx.query('SELECT 1 FROM process_template a JOIN process_template b ON b.company_id=a.company_id AND b.flow=a.flow AND b.department=$3 WHERE a.company_id=$1 AND a.department=$2 LIMIT 1', [companyId, from.name, other.name])).rowCount
    if (twice) throw conflict(`${from.name} and ${other.name} both have a process setup of their own for the same documents. Remove one of them in Process Setup first.`)
    // the one it joins keeps its head
    await tx.query('DELETE FROM department_head WHERE company_id=$1 AND department=$2 AND EXISTS (SELECT 1 FROM department_head WHERE company_id=$1 AND department=$3)', [companyId, from.name, other.name])
  }
  const name = other?.name ?? to
  const moved = (await tx.query<{ status: string }>('UPDATE employee SET department=$3, version=version+1 WHERE company_id=$1 AND department=$2 RETURNING status', [companyId, from.name, name])).rows.filter(r => r.status === 'Active').length
  for (const t of ['app_user', 'department_head', 'process_template', 'job_opening']) await tx.query(`UPDATE ${t} SET department=$3 WHERE company_id=$1 AND department=$2`, [companyId, from.name, name])
  if (other) await tx.query('DELETE FROM department WHERE company_id=$1 AND name=$2', [companyId, from.name])
  return moved
}

export async function departmentRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/departments', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<{ department: string; designation: string; branch_id: string; pay: string }>(
        `SELECT department, designation, branch_id, (basic + housing + transport + other)::text AS pay FROM employee WHERE company_id=$1 AND status='Active'`, [p.companyId])).rows.filter(r => canBranch(p, r.branch_id))
      const master = new Map((await tx.query<Dept & { head: string | null; costCentreName: string | null; used: boolean }>(
        `SELECT d.name, d.cost_centre AS "costCentre", v.name AS "costCentreName", d.active, d.version, u.name AS head,
                (EXISTS (SELECT 1 FROM employee x WHERE x.company_id=d.company_id AND x.department=d.name) OR EXISTS (SELECT 1 FROM app_user x WHERE x.company_id=d.company_id AND x.department=d.name)
                 OR EXISTS (SELECT 1 FROM process_template x WHERE x.company_id=d.company_id AND x.department=d.name) OR EXISTS (SELECT 1 FROM job_opening x WHERE x.company_id=d.company_id AND x.department=d.name) OR h.user_id IS NOT NULL) AS used
           FROM department d LEFT JOIN department_head h ON h.company_id=d.company_id AND h.department=d.name LEFT JOIN app_user u ON u.company_id=h.company_id AND u.id=h.user_id
           LEFT JOIN list_value v ON v.company_id=d.company_id AND v.list='cost_centre' AND v.code=d.cost_centre WHERE d.company_id=$1`, [p.companyId])).rows.map(d => [d.name, d]))
      const group = (k: 'department' | 'designation', all: string[] = []) => [...new Set([...rows.map(r => r[k]), ...all])].sort().map(name => {
        const mine = rows.filter(r => r[k] === name)
        return { name, people: mine.length, pay: mine.reduce((s, r) => s + Number(r.pay), 0).toFixed(2), departments: [...new Set(mine.map(r => r.department))] }
      })
      const edit = can(p, 'hr', 'create')
      return { departments: group('department', [...master.keys()]).map(g => { const m = master.get(g.name); return { ...g, head: m?.head ?? null, costCentre: m?.costCentre ?? null, costCentreName: m?.costCentreName ?? null, active: m?.active ?? true, version: m?.version ?? 0,
          actions: edit && m ? ['edit', ...(m.used ? [] : ['delete'])] : [] } }),
        titles: group('designation'), canEdit: edit }
    })
  })
  app.post('/departments', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ name: NameIn, costCentre: z.string().max(20).optional() }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      const cur = await read(tx, p.companyId, b.name)
      if (cur) throw conflict(cur.active ? `${cur.name} is already in Departments.` : `${cur.name} is already in Departments, switched off. Switch it on again.`)
      const cc = b.costCentre ? (await checkListValue(tx, p.companyId, 'cost_centre', b.costCentre)).code : null
      await tx.query('INSERT INTO department (company_id, name, cost_centre) VALUES ($1,$2,$3)', [p.companyId, b.name, cc])
      const d = (await read(tx, p.companyId, b.name))!
      await audit(tx, p, 'create', 'department', d.name, null, { name: d.name, costCentre: d.costCentre }, req.ip)
      return d
    })
  })
  /** Name, cost centre and on or off, in one save. */
  app.put('/departments', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ was: z.string().min(1).max(80), name: NameIn, costCentre: z.string().max(20).nullish(), active: z.boolean(), version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = await read(tx, p.companyId, b.was)
      if (!d) throw notFound('Department')
      if (d.version !== b.version) throw conflict('Someone else saved this department after you opened it. Reload and try again.')
      checkFields(b, d, { name: 'name' })
      if (b.name.toLowerCase() !== d.name.toLowerCase() && await read(tx, p.companyId, b.name)) throw conflict(`${b.name} is already in Departments.`)
      if (!b.active && d.active) {
        const n = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM employee WHERE company_id=$1 AND department=$2 AND status='Active'`, [p.companyId, d.name])).rows[0]!.n
        if (n) throw conflict(`${n} ${n === 1 ? 'person works' : 'people work'} in ${d.name}. Move them to another department first.`)
      }
      const cc = b.costCentre ? (await checkListValue(tx, p.companyId, 'cost_centre', b.costCentre, d.costCentre)).code : d.costCentre
      const moved = b.name === d.name ? 0 : await moveAll(tx, p.companyId, d, b.name)
      await tx.query('UPDATE department SET cost_centre=$3, active=$4, version=version+1 WHERE company_id=$1 AND name=$2', [p.companyId, b.name, cc, b.active])
      await audit(tx, p, 'update', 'department', b.name, { name: d.name, costCentre: d.costCentre, active: d.active }, { name: b.name, costCentre: cc, active: b.active }, req.ip)
      return { moved }
    })
  })
  app.post('/departments/delete', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ name: z.string().min(1).max(80) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = await read(tx, p.companyId, b.name)
      if (!d) throw notFound('Department')
      const used = await usedBy(tx, p.companyId, d.name)
      if (used.length) throw conflict(`${d.name} is used by ${used.join(', ')}. Switch it off instead.`)
      await tx.query('DELETE FROM department WHERE company_id=$1 AND name=$2', [p.companyId, d.name])
      await audit(tx, p, 'delete', 'department', d.name, { name: d.name, costCentre: d.costCentre }, null, req.ip)
      return { ok: true }
    })
  })
  app.post('/departments/rename', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ kind: z.enum(['department', 'designation']), from: z.string().min(1).max(80), to: z.string().trim().min(1, 'Enter the new name.').max(80) }).parse(req.body)
    checkFields(b, null, { to: 'name' })
    if (b.from === b.to) throw badRequest('The new name is the same as the old one.')
    return withCompany(db, p.companyId, async tx => {
      let moved: number
      if (b.kind === 'department') {
        const d = await read(tx, p.companyId, b.from)
        if (!d) throw notFound('Department')
        moved = await moveAll(tx, p.companyId, d, b.to)
      } else {
        moved = (await tx.query(`UPDATE employee SET designation=$3, version=version+1 WHERE company_id=$1 AND designation=$2 AND status='Active'`, [p.companyId, b.from, b.to])).rowCount ?? 0
        if (!moved) throw notFound('Job title')
      }
      await audit(tx, p, 'rename', b.kind, b.from, { name: b.from }, { name: b.to, people: moved }, req.ip)
      return { moved }
    })
  })
}
