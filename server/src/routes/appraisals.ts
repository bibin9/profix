import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, canBranch, can, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Appraisals (HR > Appraisals, full test 9 Dec). HR opens one review cycle at a time and agrees weighted goals with each
   person; the employee's self scores are entered, then the manager's; the weighted manager score gives the rating and a
   suggested pay rise, applied to basic salary once. Nobody completes their own review. */
type Goal = { title: string; weight: number; self?: number; manager?: number }
const RATINGS = [{ from: 4.5, rating: 'Outstanding', rise: 8 }, { from: 3.5, rating: 'Exceeds expectations', rise: 5 }, { from: 2.5, rating: 'Meets expectations', rise: 3 },
  { from: 1.5, rating: 'Needs improvement', rise: 0 }, { from: 0, rating: 'Unsatisfactory', rise: 0 }]
const ratingFor = (s: number) => RATINGS.find(r => s >= r.from)!
const weighted = (goals: Goal[], k: 'self' | 'manager') => Math.round(goals.reduce((s, g) => s + (g[k] ?? 0) * g.weight, 0)) / 100
const dateRe = /^\d{4}-\d{2}-\d{2}$/

interface Cycle { id: string; no: string; name: string; from: string; to: string; status: 'Open' | 'Closed' }
interface Appr { id: string; cycleId: string; empId: string; empName: string; designation: string; branchId: string; userId: string | null; hasLogin: boolean; reviewer: string; goals: Goal[]; status: string
  selfNote: string | null; managerNote: string | null; score: string | null; rating: string | null; increment: string | null; appliedOn: string | null; basic: string }

const cyclesOf = async (tx: Tx, companyId: string) => (await tx.query<Cycle>(
  `SELECT id, doc_no AS no, name, to_char(from_date,'YYYY-MM-DD') AS "from", to_char(to_date,'YYYY-MM-DD') AS "to", status FROM appraisal_cycle WHERE company_id=$1 ORDER BY from_date DESC`, [companyId])).rows
const apprsOf = async (tx: Tx, companyId: string, id?: string) => (await tx.query<Appr>(
  `SELECT a.id, a.cycle_id AS "cycleId", a.emp_id AS "empId", e.name AS "empName", e.designation, e.branch_id AS "branchId", e.user_id AS "userId", a.reviewer, a.goals, a.status,
          a.self_note AS "selfNote", a.manager_note AS "managerNote", a.score, a.rating, a.increment, (e.user_id IS NOT NULL) AS "hasLogin", to_char(a.applied_on,'YYYY-MM-DD') AS "appliedOn", e.basic
     FROM appraisal a JOIN employee e ON e.company_id=a.company_id AND e.id=a.emp_id WHERE a.company_id=$1 AND ($2::text IS NULL OR a.id=$2) ORDER BY e.emp_no`, [companyId, id ?? null])).rows

const Scores = z.object({ scores: z.array(z.number().int()).min(1), note: z.string().trim().max(1000).default('') })
const scoresOk = (s: number[], n: number) => { if (s.length !== n || s.some(x => !(x >= 1 && x <= 5))) throw badRequest('Score every goal from 1 to 5.') }

export async function appraisalRoutes(app: FastifyInstance) {
  const db = app.db
  const visible = (p: Principal, a: Appr) => canBranch(p, a.branchId)
  const one = async (tx: Tx, p: Principal, id: string) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`apr:${p.companyId}:${id}`])
    const a = (await apprsOf(tx, p.companyId, id))[0]
    if (!a || !visible(p, a)) throw notFound('Appraisal')
    return a
  }

  /** The self scores, from the person (My Tasks) or entered for them by HR. */
  const saveSelf = async (tx: Tx, p: Principal, a: Appr, b: z.infer<typeof Scores>, ip: string) => {
    if (a.status !== 'Goals set') throw conflict('The self review is already done.')
    scoresOk(b.scores, a.goals.length)
    const goals = a.goals.map((g, i) => ({ ...g, self: b.scores[i] }))
    await tx.query(`UPDATE appraisal SET goals=$3, self_note=$4, status='Manager review' WHERE company_id=$1 AND id=$2`, [p.companyId, a.id, JSON.stringify(goals), b.note || null])
    await audit(tx, p, 'self_review', 'appraisal', a.id, null, { score: weighted(goals, 'self'), by: a.userId === p.userId ? 'employee' : 'HR' }, ip)
  }
  /** The bell of the person reviewed, when they sign in to PROfixs (not for what they did themselves). */
  const tell = (tx: Tx, p: Principal, userId: string | null, id: string, title: string, body: string) => userId && userId !== p.userId
    ? tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, title, body) SELECT $1,u.id,'hr.appraisal','appraisal',$3,$4,$5 FROM app_user u WHERE u.company_id=$1 AND u.id=$2 AND u.active`, [p.companyId, userId, id, title, body]) : null

  app.get('/appraisals', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => ({ cycles: await cyclesOf(tx, p.companyId), appraisals: (await apprsOf(tx, p.companyId)).filter(a => visible(p, a)), canEdit: can(p, 'hr', 'create') }))
  })

  /* The person's own reviews, whatever their role: they need only the sign-in that HR linked to their employee record. */
  const mineOf = async (tx: Tx, p: Principal, id?: string) => {
    const cycles = new Map((await cyclesOf(tx, p.companyId)).map(c => [c.id, c]))
    return (await apprsOf(tx, p.companyId, id)).filter(a => a.userId === p.userId).map(a => ({ id: a.id, cycle: cycles.get(a.cycleId)?.name ?? '', to: cycles.get(a.cycleId)?.to ?? null, open: cycles.get(a.cycleId)?.status === 'Open',
      reviewer: a.reviewer, goals: a.status === 'Completed' ? a.goals : a.goals.map(({ manager: _, ...g }) => g), status: a.status, selfNote: a.selfNote, ...(a.status === 'Completed' ? { managerNote: a.managerNote, score: a.score, rating: a.rating } : {}) }))
  }
  app.get('/my-appraisals', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, tx => mineOf(tx, p))
  })

  app.post('/my-appraisals/:id/self', async req => {
    const p = me(req), { id } = req.params as { id: string }
    const b = Scores.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`apr:${p.companyId}:${id}`])
      const a = (await apprsOf(tx, p.companyId, id)).find(x => x.userId === p.userId)
      if (!a) throw notFound('Appraisal')
      await saveSelf(tx, p, a, b, req.ip)
      return (await mineOf(tx, p, id))[0]
    })
  })

  app.post('/appraisal-cycles', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ name: z.string().trim().min(1, 'Name the review cycle.').max(120), from: z.string().regex(dateRe), to: z.string().regex(dateRe) }).parse(req.body)
    if (b.to < b.from) throw badRequest('The end date must be after the start date.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`aprc:${p.companyId}`])
      if ((await tx.query(`SELECT 1 FROM appraisal_cycle WHERE company_id=$1 AND status='Open'`, [p.companyId])).rowCount) throw conflict('Close the open review cycle before starting a new one.')
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'APR', today())
      await tx.query('INSERT INTO appraisal_cycle (company_id, id, doc_no, name, from_date, to_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, no, b.name, b.from, b.to, p.userId])
      await audit(tx, p, 'create', 'appraisal_cycle', id, null, { no, name: b.name }, req.ip)
      return (await cyclesOf(tx, p.companyId)).find(c => c.id === id)
    })
  })

  app.post('/appraisal-cycles/:id/close', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const c = (await cyclesOf(tx, p.companyId)).find(x => x.id === id)
      if (!c) throw notFound('Review cycle')
      if (c.status === 'Closed') throw conflict(`${c.name} is already closed.`)
      const open = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM appraisal WHERE company_id=$1 AND cycle_id=$2 AND status <> 'Completed'`, [p.companyId, id])).rows[0]!.n
      if (open) throw conflict(`${open} review${open > 1 ? 's are' : ' is'} not complete yet.`)
      await tx.query(`UPDATE appraisal_cycle SET status='Closed', closed_by=$3 WHERE company_id=$1 AND id=$2`, [p.companyId, id, p.userId])
      await audit(tx, p, 'close', 'appraisal_cycle', id, null, { name: c.name }, req.ip)
      return { ...c, status: 'Closed' }
    })
  })

  /** Goals for one person in the open cycle; they can change until the self review is in. */
  app.post('/appraisals', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ cycleId: z.string().min(1), empId: z.string().min(1, 'Choose the employee.'), reviewer: z.string().trim().max(120), goals: z.array(z.object({ title: z.string().trim().max(200), weight: z.number() })).max(20) }).parse(req.body)
    if (!b.reviewer) throw badRequest('Choose who reviews them.')
    const goals = b.goals.filter(g => g.title)
    if (!goals.length) throw badRequest('Add at least one goal.')
    if (goals.some(g => !(g.weight > 0))) throw badRequest('Give every goal a weight above zero.')
    const sum = goals.reduce((s, g) => s + g.weight, 0)
    if (Math.round(sum) !== 100) throw badRequest(`The weights add up to ${sum}%. They must add up to 100%.`)
    return withCompany(db, p.companyId, async tx => {
      const c = (await cyclesOf(tx, p.companyId)).find(x => x.id === b.cycleId)
      if (!c) throw notFound('Review cycle')
      if (c.status !== 'Open') throw conflict(`${c.name} is closed.`)
      const e = (await tx.query<{ id: string; name: string; status: string; branch_id: string }>('SELECT id, name, status, branch_id FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, b.empId])).rows[0]
      if (!e || !canBranch(p, e.branch_id)) throw badRequest('Choose the employee.')
      if (e.status === 'Left') throw badRequest(`${e.name} has left.`)
      const ex = (await tx.query<{ id: string; status: string }>('SELECT id, status FROM appraisal WHERE company_id=$1 AND cycle_id=$2 AND emp_id=$3', [p.companyId, c.id, e.id])).rows[0]
      if (ex && ex.status !== 'Goals set') throw conflict(`${e.name}'s review has started. Goals can no longer change.`)
      const id = ex?.id ?? randomUUID()
      const clean = goals.map(g => ({ title: g.title, weight: g.weight }))
      if (ex) await tx.query('UPDATE appraisal SET goals=$3, reviewer=$4 WHERE company_id=$1 AND id=$2', [p.companyId, id, JSON.stringify(clean), b.reviewer])
      else await tx.query(`INSERT INTO appraisal (company_id, id, cycle_id, emp_id, reviewer, goals, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,'Goals set',$7)`, [p.companyId, id, c.id, e.id, b.reviewer, JSON.stringify(clean), p.userId])
      await audit(tx, p, 'goals', 'appraisal', id, null, { employee: e.name, cycle: c.name, goals: clean.length }, req.ip)
      const now = (await apprsOf(tx, p.companyId, id))[0]!
      if (!ex) await tell(tx, p, now.userId, id, 'Your self review is waiting', `${c.name}: score your goals in My Tasks. ${b.reviewer} reviews them after you.`)
      return now
    })
  })

  app.post('/appraisals/:id/self', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = Scores.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const a = await one(tx, p, (req.params as { id: string }).id)
      await saveSelf(tx, p, a, b, req.ip)
      return (await apprsOf(tx, p.companyId, a.id))[0]
    })
  })

  app.post('/appraisals/:id/manager', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = Scores.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const a = await one(tx, p, (req.params as { id: string }).id)
      if (a.status !== 'Manager review') throw conflict(a.status === 'Completed' ? 'This review is already complete.' : 'Wait for the employee\'s self review first.')
      if (a.userId && a.userId === p.userId) throw forbidden('Someone else completes your own review.')
      scoresOk(b.scores, a.goals.length)
      if (!b.note) throw badRequest('Add a comment the employee will read: what went well and what to work on.')
      const goals = a.goals.map((g, i) => ({ ...g, manager: b.scores[i] }))
      const score = weighted(goals, 'manager'), r = ratingFor(score)
      await tx.query(`UPDATE appraisal SET goals=$3, manager_note=$4, score=$5, rating=$6, increment=$7, status='Completed' WHERE company_id=$1 AND id=$2`, [p.companyId, a.id, JSON.stringify(goals), b.note, score, r.rating, r.rise])
      await audit(tx, p, 'complete', 'appraisal', a.id, null, { score, rating: r.rating }, req.ip)
      await tell(tx, p, a.userId, a.id, 'Your review is complete', `${a.reviewer} completed your review. Read it in My Tasks.`)
      return (await apprsOf(tx, p.companyId, a.id))[0]
    })
  })

  /** The pay rise goes on basic salary from today: the next payroll and gratuity use it. Once only. */
  app.post('/appraisals/:id/increment', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = z.object({ pct: z.number() }).parse(req.body)
    if (!(b.pct >= 0 && b.pct <= 20)) throw badRequest('Enter a rise from 0% to 20%.')
    return withCompany(db, p.companyId, async tx => {
      const a = await one(tx, p, (req.params as { id: string }).id)
      if (a.status !== 'Completed') throw conflict('Complete the review first.')
      if (a.appliedOn) throw conflict(`The pay rise was already applied on ${a.appliedOn}.`)
      if (a.userId && a.userId === p.userId) throw forbidden('Someone else applies your own pay rise.')
      const basic = D(a.basic).times(1 + b.pct / 100).toDecimalPlaces(2)
      await tx.query('UPDATE employee SET basic=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, a.empId, basic.toFixed(2)])
      await tx.query('UPDATE appraisal SET increment=$3, applied_on=$4 WHERE company_id=$1 AND id=$2', [p.companyId, a.id, b.pct, today()])
      await audit(tx, p, 'pay_rise', 'employee', a.empId, { basic: a.basic }, { basic: basic.toFixed(2), pct: b.pct }, req.ip)
      return (await apprsOf(tx, p.companyId, a.id))[0]
    })
  })
}
