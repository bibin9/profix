import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, canBranch, badRequest, notFound } from '../access.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

/* Masters > Departments on the server (full test 9 Dec): the departments and job titles of people still working, with
   headcount (and monthly pay for HR). Renaming one moves everyone in it, in every branch. */
export async function departmentRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/departments', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<{ department: string; designation: string; branch_id: string; pay: string }>(
        `SELECT department, designation, branch_id, (basic + housing + transport + other)::text AS pay FROM employee WHERE company_id=$1 AND status='Active'`, [p.companyId])).rows.filter(r => canBranch(p, r.branch_id))
      const group = (k: 'department' | 'designation') => [...new Set(rows.map(r => r[k]))].sort().map(name => {
        const mine = rows.filter(r => r[k] === name)
        return { name, people: mine.length, pay: mine.reduce((s, r) => s + Number(r.pay), 0).toFixed(2), departments: [...new Set(mine.map(r => r.department))] }
      })
      return { departments: group('department'), titles: group('designation'), canEdit: can(p, 'hr', 'create') }
    })
  })
  app.post('/departments/rename', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ kind: z.enum(['department', 'designation']), from: z.string().min(1).max(80), to: z.string().trim().min(1, 'Enter the new name.').max(80) }).parse(req.body)
    checkFields(b, null, { to: 'name' })
    if (b.from === b.to) throw badRequest('The new name is the same as the old one.')
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query(`UPDATE employee SET ${b.kind}=$3, version=version+1 WHERE company_id=$1 AND ${b.kind}=$2 AND status='Active'`, [p.companyId, b.from, b.to])
      if (!r.rowCount) throw notFound(b.kind === 'department' ? 'Department' : 'Job title')
      await audit(tx, p, 'rename', b.kind, b.from, { name: b.from }, { name: b.to, people: r.rowCount }, req.ip)
      return { moved: r.rowCount }
    })
  })
}
