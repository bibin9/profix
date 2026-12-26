import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, changedSince, type Principal } from '../access.js'
import { nextDocNo, nextCode } from '../numbering.js'
import { D, parseDec } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

/* Recruitment (HR > Recruitment): job openings and the applicants for each, moved one step at a time from applied to
   screening, interview, offer and hired (or rejected with a reason). Each step checks the stage it moves from in the
   same statement, so a double click cannot take it twice. Hiring adds the applicant to Employees with the offered pay;
   their visa, Emirates ID and bank details are then completed on the employee (paid in cash until then). */
const SOURCES = ['Referral', 'LinkedIn', 'Job board', 'Walk-in', 'Agency'] as const
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const amount = (field: string, opt = true) => z.union([z.string(), z.number()]).optional().transform((v, ctx) => {
  if (v === undefined || v === '') { if (opt) return D(0); ctx.addIssue({ code: 'custom', message: `Enter the ${field.toLowerCase()}.` }); return z.NEVER }
  try { return parseDec(v, field, { min: 0, dp: 2, max: '99999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const skills = z.array(z.string().trim().max(60)).max(40).default([]).transform(s => s.filter(Boolean))
const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

interface Job { id: string; no: string; title: string; department: string; branchId: string; positions: number; payMin: string; payMax: string; minYears: number; skills: string[]; description: string
  status: 'Open' | 'On hold' | 'Filled' | 'Closed'; opened: string; createdBy: string | null; hired: number; rev: string }
interface Apl { id: string; jobId: string; name: string; nationality: string; email: string; phone: string; source: string; applied: string; years: number; skills: string[]; expected: string
  stage: 'Applied' | 'Screening' | 'Interview' | 'Offer' | 'Hired' | 'Rejected'; ivDate: string | null; ivWith: string | null; ivScore: number | null; ivNote: string | null
  offerBasic: string | null; offerHousing: string | null; offerTransport: string | null; offerJoin: string | null; offerSent: string | null; rejectReason: string | null; empId: string | null; empNo: string | null; rev: string }

async function jobs(tx: Tx, companyId: string, id?: string) {
  return (await tx.query<Job>(
    `SELECT j.id, j.doc_no AS no, j.title, j.department, j.branch_id AS "branchId", j.positions, j.pay_min AS "payMin", j.pay_max AS "payMax", j.min_years AS "minYears", j.skills, j.description, j.status,
            to_char(j.opened,'YYYY-MM-DD') AS opened, j.created_by AS "createdBy",
            (SELECT count(*)::int FROM job_applicant a WHERE a.company_id=j.company_id AND a.job_id=j.id AND a.stage='Hired') AS hired, j.xmin::text AS rev
       FROM job_opening j WHERE j.company_id=$1 AND ($2::text IS NULL OR j.id=$2) ORDER BY j.opened, j.doc_no`, [companyId, id ?? null])).rows
}
async function applicants(tx: Tx, companyId: string, where: { id?: string; jobIds?: string[] }) {
  return (await tx.query<Apl>(
    `SELECT a.id, a.job_id AS "jobId", a.name, a.nationality, a.email, a.phone, a.source, to_char(a.applied,'YYYY-MM-DD') AS applied, a.years, a.skills, a.expected, a.stage,
            to_char(a.iv_date,'YYYY-MM-DD') AS "ivDate", a.iv_with AS "ivWith", a.iv_score AS "ivScore", a.iv_note AS "ivNote",
            a.offer_basic AS "offerBasic", a.offer_housing AS "offerHousing", a.offer_transport AS "offerTransport", to_char(a.offer_join,'YYYY-MM-DD') AS "offerJoin", to_char(a.offer_sent,'YYYY-MM-DD') AS "offerSent",
            a.reject_reason AS "rejectReason", a.emp_id AS "empId", e.emp_no AS "empNo", a.xmin::text AS rev
       FROM job_applicant a LEFT JOIN employee e ON e.company_id=a.company_id AND e.id=a.emp_id
      WHERE a.company_id=$1 AND ($2::text IS NULL OR a.id=$2) AND ($3::text[] IS NULL OR a.job_id = ANY($3)) ORDER BY a.applied, a.name`, [companyId, where.id ?? null, where.jobIds ?? null])).rows
}

const JobIn = z.object({
  title: z.string().trim().min(1, 'Enter the job title.').max(120), department: z.string().trim().max(60).default(''), branchId: z.string().min(1, 'Choose the branch.'),
  positions: z.coerce.number().int().min(1, 'Hire at least one person.').max(500), payMin: amount('Least pay'), payMax: amount('Most pay'), minYears: z.coerce.number().int().min(0).max(60).default(0),
  skills, description: z.string().trim().max(2000).default(''),
})
const payRange = (b: z.infer<typeof JobIn>) => { if (!b.payMax.gt(0) || b.payMin.gt(b.payMax)) throw badRequest('Enter the pay range: the most must be above zero and not below the least.') }
const ApplicantIn = z.object({
  name: z.string().trim().min(1, 'Enter the applicant\'s name.').max(120), nationality: z.string().trim().max(60).default(''), email: z.string().trim().max(120).default(''), phone: z.string().trim().max(40).default(''),
  source: z.enum(SOURCES).default('LinkedIn'), years: z.coerce.number().int().min(0).max(60).default(0), skills, expected: amount('Expected pay'),
})

export async function recruitmentRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/recruitment', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'view')
    return withCompany(db, p.companyId, async tx => {
      const o = (await jobs(tx, p.companyId)).filter(j => canBranch(p, j.branchId))
      return { openings: o, applicants: o.length ? await applicants(tx, p.companyId, { jobIds: o.map(j => j.id) }) : [] }
    })
  })

  app.post('/job-openings', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const b = JobIn.parse(req.body)
    payRange(b)
    requireBranch(p, b.branchId)
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
      const id = randomUUID(), date = today()
      const no = await nextDocNo(tx, p.companyId, 'JOB', date)
      await tx.query(`INSERT INTO job_opening (company_id, id, doc_no, title, department, branch_id, positions, pay_min, pay_max, min_years, skills, description, opened, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, no, b.title, b.department, b.branchId, b.positions, b.payMin.toFixed(2), b.payMax.toFixed(2), b.minYears, b.skills, b.description, date, p.userId])
      await audit(tx, p, 'create', 'job_opening', id, null, { docNo: no, title: b.title, positions: b.positions }, req.ip)
      return (await jobs(tx, p.companyId, id))[0]
    })
  })

  /** Correct an opening until it is filled or closed. Those already hired still fit in it. */
  app.put('/job-openings/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    const b = JobIn.extend({ rev: z.string().max(40) }).parse(req.body)
    payRange(b)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM job_opening WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const j = (await jobs(tx, p.companyId, id))[0]
      if (!j) throw notFound('Job opening')
      requireBranch(p, j.branchId)
      if (j.status === 'Filled' || j.status === 'Closed') throw conflict(`${j.no} is ${j.status.toLowerCase()}.`)
      if (j.rev !== b.rev) throw changedSince(j.no)
      if (b.positions <= j.hired) throw badRequest(`${j.hired} already hired, so it needs more people than that. Close the opening to stop hiring.`)
      if (b.branchId !== j.branchId) {
        requireBranch(p, b.branchId)
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
      }
      const next = { title: b.title, department: b.department, branchId: b.branchId, positions: b.positions, payMin: b.payMin.toFixed(2), payMax: b.payMax.toFixed(2), minYears: b.minYears, skills: b.skills, description: b.description }
      await tx.query('UPDATE job_opening SET title=$3, department=$4, branch_id=$5, positions=$6, pay_min=$7, pay_max=$8, min_years=$9, skills=$10, description=$11, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, ...Object.values(next)])
      await audit(tx, p, 'update', 'job_opening', id, Object.fromEntries(Object.keys(next).map(k => [k, j[k as keyof typeof next]])), next, req.ip)
      return (await jobs(tx, p.companyId, id))[0]
    })
  })

  /** On hold, closed, reopened; filled only once everyone is hired (hiring the last person does it). */
  app.post('/job-openings/:id/status', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    const b = z.object({ status: z.enum(['Open', 'On hold', 'Closed', 'Filled']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const j = (await jobs(tx, p.companyId, id))[0]
      if (!j) throw notFound('Job opening')
      requireBranch(p, j.branchId)
      if (b.status === 'Filled' && j.hired < j.positions) throw badRequest('It is filled once everyone is hired. Close it instead to stop hiring.')
      if (b.status === 'Open' && j.status === 'Filled') throw conflict(`${j.no} is filled.`)
      if (j.status === b.status) throw conflict(`${j.no} is already ${b.status.toLowerCase()}.`)
      await tx.query('UPDATE job_opening SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.status])
      await audit(tx, p, 'status', 'job_opening', id, { status: j.status }, { status: b.status }, req.ip)
      return (await jobs(tx, p.companyId, id))[0]
    })
  })

  app.post('/job-openings/:id/applicants', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    const b = ApplicantIn.parse(req.body)
    if (!b.email && !b.phone) throw badRequest('Enter an email or a phone number.')
    if (!emailOk(b.email)) throw badRequest('That email address does not look right.')
    checkFields(b, null, { name: 'person', nationality: 'person', email: 'email', phone: 'phone' })
    return withCompany(db, p.companyId, async tx => {
      const j = (await jobs(tx, p.companyId, id))[0]
      if (!j) throw notFound('Job opening')
      requireBranch(p, j.branchId)
      if (j.status !== 'Open') throw conflict(`${j.no} is ${j.status.toLowerCase()}: reopen it to add applicants.`)
      const aid = randomUUID()
      try {
        await tx.query('SAVEPOINT apl')
        await tx.query(`INSERT INTO job_applicant (company_id, id, job_id, name, nationality, email, phone, source, applied, years, skills, expected, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [p.companyId, aid, id, b.name, b.nationality, b.email, b.phone, b.source, today(), b.years, b.skills, b.expected.toFixed(2), p.userId])
      } catch (e) {
        if ((e as { code?: string }).code === '23505') { await tx.query('ROLLBACK TO SAVEPOINT apl'); throw conflict(`${b.email} already applied for this job.`) }
        throw e
      }
      await audit(tx, p, 'add_applicant', 'job_opening', id, null, { applicant: b.name }, req.ip)
      return (await applicants(tx, p.companyId, { id: aid }))[0]
    })
  })

  /** Correct an applicant's details until they are hired (their employee record is then the one to change) or rejected. */
  app.put('/applicants/:id', async req => {
    const p = me(req)
    requirePerm(p, 'hr', 'create')
    const { id } = req.params as { id: string }
    const b = ApplicantIn.extend({ rev: z.string().max(40) }).parse(req.body)
    if (!b.email && !b.phone) throw badRequest('Enter an email or a phone number.')
    if (!emailOk(b.email)) throw badRequest('That email address does not look right.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM job_applicant WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const a = (await applicants(tx, p.companyId, { id }))[0]
      if (!a) throw notFound('Applicant')
      requireBranch(p, (await jobs(tx, p.companyId, a.jobId))[0]!.branchId)
      if (a.stage === 'Hired' || a.stage === 'Rejected') throw conflict(`${a.name} is already ${a.stage.toLowerCase()}.`)
      if (a.rev !== b.rev) throw changedSince(a.name)
      checkFields(b, a, { name: 'person', nationality: 'person', email: 'email', phone: 'phone' })
      const next = { name: b.name, nationality: b.nationality, email: b.email, phone: b.phone, source: b.source, years: b.years, skills: b.skills, expected: b.expected.toFixed(2) }
      try {
        await tx.query('SAVEPOINT apl')
        await tx.query('UPDATE job_applicant SET name=$3, nationality=$4, email=$5, phone=$6, source=$7, years=$8, skills=$9, expected=$10, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, ...Object.values(next)])
      } catch (e) {
        if ((e as { code?: string }).code === '23505') { await tx.query('ROLLBACK TO SAVEPOINT apl'); throw conflict(`${b.email} already applied for this job.`) }
        throw e
      }
      await audit(tx, p, 'update', 'job_applicant', id, Object.fromEntries(Object.keys(next).map(k => [k, a[k as keyof typeof next]])), next, req.ip)
      return (await applicants(tx, p.companyId, { id }))[0]
    })
  })

  /** One step for one applicant: checks the job's branch, then moves the stage only from the stages given. */
  const step = (fn: (tx: Tx, p: Principal, a: Apl, j: Job, body: unknown) => Promise<{ from: Apl['stage'][]; set: Record<string, unknown>; what: string; after?: () => Promise<void> }>) =>
    async (req: FastifyRequest) => {
      const p = me(req)
      requirePerm(p, 'hr', 'create')
      const { id } = req.params as { id: string }
      return withCompany(db, p.companyId, async tx => {
        const a = (await applicants(tx, p.companyId, { id }))[0]
        if (!a) throw notFound('Applicant')
        const j = (await jobs(tx, p.companyId, a.jobId))[0]!
        requireBranch(p, j.branchId)
        if (a.stage === 'Hired' || a.stage === 'Rejected') throw conflict(`${a.name} is already ${a.stage.toLowerCase()}.`)
        const s = await fn(tx, p, a, j, req.body ?? {})
        const cols = Object.keys(s.set)
        const moved = await tx.query(`UPDATE job_applicant SET ${cols.map((c, i) => `${c}=$${i + 3}`).join(', ')}, version=version+1 WHERE company_id=$1 AND id=$2 AND stage = ANY($${cols.length + 3})`,
          [p.companyId, id, ...Object.values(s.set), s.from])
        if (!moved.rowCount) throw conflict(`${a.name} has moved on. Reload and try again.`)
        await s.after?.()
        await audit(tx, p, s.what, 'job_applicant', id, { stage: a.stage }, s.set, req.ip)
        return (await applicants(tx, p.companyId, { id }))[0]
      })
    }

  app.post('/applicants/:id/shortlist', step(async (_tx, _p, a) => {
    if (a.stage !== 'Applied') throw conflict(`${a.name} is past screening.`)
    return { from: ['Applied'], set: { stage: 'Screening' }, what: 'shortlist' }
  }))

  app.post('/applicants/:id/interview', step(async (_tx, _p, a, _j, body) => {
    const b = z.object({ date: dateStr, with: z.string().trim().max(120).default('') }).parse(body)
    if (!(a.stage === 'Screening' || (a.stage === 'Interview' && !a.ivScore))) throw conflict('Shortlist the applicant before inviting them to an interview.')
    if (!b.with) throw badRequest('Say who will interview them.')
    return { from: ['Screening', 'Interview'], set: { stage: 'Interview', iv_date: b.date, iv_with: b.with, iv_score: null, iv_note: null }, what: 'interview' }
  }))

  app.post('/applicants/:id/score', step(async (_tx, _p, a, _j, body) => {
    const b = z.object({ score: z.coerce.number().int().min(1, 'Score the interview from 1 to 5.').max(5, 'Score the interview from 1 to 5.'), note: z.string().trim().max(500).default('') }).parse(body)
    if (a.stage !== 'Interview') throw conflict('Book the interview first.')
    if (a.ivScore) throw conflict(`${a.name}'s interview is already scored.`)
    return { from: ['Interview'], set: { iv_score: b.score, iv_note: b.note }, what: 'score' }
  }))

  app.post('/applicants/:id/offer', step(async (_tx, _p, a, j, body) => {
    const b = z.object({ basic: amount('Basic salary', false), housing: amount('Housing'), transport: amount('Transport'), joinDate: dateStr }).parse(body)
    if (a.stage !== 'Interview' || !a.ivScore) throw conflict('Score the interview before making an offer.')
    if (!b.basic.gt(0)) throw badRequest('Enter the basic salary.')
    const pkg = b.basic.plus(b.housing).plus(b.transport)
    if (pkg.gt(j.payMax)) throw badRequest(`The package of AED ${pkg.toFixed(0)} a month is above this job's range (up to AED ${D(j.payMax).toFixed(0)}). Raise the range on the opening first if it is agreed.`)
    if (b.joinDate < today()) throw badRequest('Choose a joining date from today on.')
    return { from: ['Interview'], set: { stage: 'Offer', offer_basic: b.basic.toFixed(2), offer_housing: b.housing.toFixed(2), offer_transport: b.transport.toFixed(2), offer_join: b.joinDate, offer_sent: today() }, what: 'offer' }
  }))

  /** The applicant accepted: a new employee with the offered pay, in the opening's branch; the last one fills the opening. */
  app.post('/applicants/:id/hire', step(async (tx, p, a, j) => {
    if (a.stage !== 'Offer') throw conflict('Make an offer before hiring.')
    await tx.query('SELECT 1 FROM job_opening WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, j.id])
    const hired = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM job_applicant WHERE company_id=$1 AND job_id=$2 AND stage='Hired'`, [p.companyId, j.id])).rows[0]!.n
    if (hired >= j.positions) throw conflict(`All ${j.positions} position${j.positions > 1 ? 's are' : ' is'} already filled.`)
    // the visa, Emirates ID and passport dates are not known yet: left blank, so the alerts ask HR for them (the joining date used to stand in for them and read as expired)
    const empId = randomUUID()
    const no = await nextCode(tx, p.companyId, 'EMPLOYEE', 'EMP')
    await tx.query(`INSERT INTO employee (company_id, id, emp_no, name, nationality, department, designation, branch_id, join_date, email, phone, basic, housing, transport, pay_method)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'cash')`,
      [p.companyId, empId, no, a.name, a.nationality || 'Not stated', j.department, j.title, j.branchId, a.offerJoin, a.email, a.phone, a.offerBasic, a.offerHousing ?? '0', a.offerTransport ?? '0'])
    await audit(tx, p, 'create', 'employee', empId, null, { empNo: no, name: a.name, from: j.no })
    return {
      from: ['Offer'], set: { stage: 'Hired', emp_id: empId }, what: 'hire',
      after: async () => {
        if (hired + 1 >= j.positions) {
          await tx.query(`UPDATE job_opening SET status='Filled', version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, j.id])
          await tx.query(`UPDATE job_applicant SET stage='Rejected', reject_reason='Position filled', version=version+1 WHERE company_id=$1 AND job_id=$2 AND stage NOT IN ('Hired','Rejected')`, [p.companyId, j.id])
        }
      },
    }
  }))

  app.post('/applicants/:id/reject', step(async (_tx, _p, a, _j, body) => {
    const b = z.object({ reason: z.string().trim().max(300).default('') }).parse(body)
    if (!b.reason) throw badRequest('Give a reason, so the next person reading it knows why.')
    return { from: ['Applied', 'Screening', 'Interview', 'Offer'], set: { stage: 'Rejected', reject_reason: b.reason }, what: 'reject' }
  }))
}
