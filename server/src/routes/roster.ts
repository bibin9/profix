import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cq, withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, notFound, badRequest, conflict } from '../access.js'
import { me } from '../app.js'

/* HR > Shift Roster: the shift of each person on each day, of the branches the user works in. HR plans it; whoever sees HR
   reads it. A person on approved leave is not given a shift, and someone who has left is not on it. */
const DateZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date.').refine(s => { const t = Date.parse(`${s}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s }, 'Enter the date.')
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const words = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const NAMES: Record<string, string> = { 'sh-am': 'Morning', 'sh-pm': 'Evening', 'sh-off': 'Office' }

export async function rosterRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/shifts', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    const from = DateZ.parse((req.query as { from?: string }).from), to = plus(from, 6), args = [p.companyId, p.branches === 'all' ? null : p.branches]
    const mine = `e.company_id=$1 AND e.status<>'Left' AND ($2::text[] IS NULL OR e.branch_id = ANY($2))`
    const [employees, shifts, leaves] = await Promise.all([
      cq(db, p.companyId, `SELECT e.id, e.name, e.designation, to_char(e.join_date,'YYYY-MM-DD') AS "joinDate" FROM employee e WHERE ${mine} AND e.join_date <= $3::date ORDER BY e.name, e.id`, [...args, to]),
      cq(db, p.companyId, `SELECT s.emp_id AS "empId", to_char(s.work_date,'YYYY-MM-DD') AS date, s.shift_id AS "shiftId" FROM shift_roster s JOIN employee e ON e.company_id=s.company_id AND e.id=s.emp_id
        WHERE ${mine} AND s.work_date BETWEEN $3::date AND $4::date`, [...args, from, to]),
      cq(db, p.companyId, `SELECT l.emp_id AS "empId", to_char(l.from_date,'YYYY-MM-DD') AS from, to_char(l.to_date,'YYYY-MM-DD') AS to FROM leave_request l JOIN employee e ON e.company_id=l.company_id AND e.id=l.emp_id
        WHERE ${mine} AND l.status='Approved' AND l.from_date <= $4::date AND l.to_date >= $3::date`, [...args, from, to]),
    ])
    return { employees: employees.rows, shifts: shifts.rows, leaves: leaves.rows, canEdit: can(p, 'hr', 'create') }
  })

  app.put('/shifts', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ empId: z.string().min(1, 'Choose the employee.'), date: DateZ, shiftId: z.enum(['', 'sh-am', 'sh-pm', 'sh-off'], { message: 'Unknown shift.' }) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const e = (await tx.query<{ name: string; branch: string; status: string; joined: string }>(`SELECT name, branch_id AS branch, status, to_char(join_date,'YYYY-MM-DD') AS joined FROM employee WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, b.empId])).rows[0]
      if (!e || !canBranch(p, e.branch)) throw notFound('Employee not found.')
      if (e.status === 'Left') throw conflict(`${e.name} has left the company.`)
      const was = (await tx.query<{ shift_id: string }>('SELECT shift_id FROM shift_roster WHERE company_id=$1 AND emp_id=$2 AND work_date=$3', [p.companyId, b.empId, b.date])).rows[0]?.shift_id ?? ''
      if (was === b.shiftId) return { ok: true }
      if (!b.shiftId) await tx.query('DELETE FROM shift_roster WHERE company_id=$1 AND emp_id=$2 AND work_date=$3', [p.companyId, b.empId, b.date])
      else {
        if (b.date < e.joined) throw badRequest(`${e.name} joins on ${words(e.joined)}.`)
        if ((await tx.query(`SELECT 1 FROM leave_request WHERE company_id=$1 AND emp_id=$2 AND status='Approved' AND from_date<=$3::date AND to_date>=$3::date`, [p.companyId, b.empId, b.date])).rowCount) throw conflict('That person is on approved leave that day.')
        await tx.query('INSERT INTO shift_roster (company_id, emp_id, work_date, shift_id) VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, emp_id, work_date) DO UPDATE SET shift_id=EXCLUDED.shift_id', [p.companyId, b.empId, b.date, b.shiftId])
      }
      await audit(tx, p, 'update', 'shift_roster', b.empId, { name: e.name, date: b.date, shift: NAMES[was] ?? 'Off' }, { name: e.name, date: b.date, shift: NAMES[b.shiftId] ?? 'Off' }, req.ip)
      return { ok: true }
    })
  })

  /** One week onto the next. A day already planned there takes this week's shift; a person on leave that day is left out. */
  app.post('/shifts/copy', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { from } = z.object({ from: DateZ }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const args = [p.companyId, from, p.branches === 'all' ? null : p.branches]
      const src = `FROM shift_roster s JOIN employee e ON e.company_id=s.company_id AND e.id=s.emp_id
        WHERE s.company_id=$1 AND s.work_date BETWEEN $2::date AND $2::date + 6 AND e.status<>'Left' AND ($3::text[] IS NULL OR e.branch_id = ANY($3))`
      const all = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n ${src}`, args)).rows[0]!.n)
      if (!all) throw badRequest('This week has no shifts to copy.')
      const copied = (await tx.query(`INSERT INTO shift_roster (company_id, emp_id, work_date, shift_id)
        SELECT s.company_id, s.emp_id, s.work_date + 7, s.shift_id ${src}
           AND NOT EXISTS (SELECT 1 FROM leave_request l WHERE l.company_id=s.company_id AND l.emp_id=s.emp_id AND l.status='Approved' AND s.work_date + 7 BETWEEN l.from_date AND l.to_date)
        ON CONFLICT (company_id, emp_id, work_date) DO UPDATE SET shift_id=EXCLUDED.shift_id`, args)).rowCount ?? 0
      await audit(tx, p, 'copy', 'shift_roster', from, null, { week: plus(from, 7), shifts: copied }, req.ip)
      return { copied, onLeave: all - copied }
    })
  })
}
