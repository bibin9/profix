import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { orHold } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, screenCan, seesStockCost, notFound, badRequest, conflict, changedSince, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDecIn, type Decimal } from '../money.js'
import { today } from '../stock.js'
import { autoDeposits } from './advances.js'
import { projectCostCentre } from '../ledger.js'
import { me } from '../app.js'
import { customer, priceLines, postInvoice, creditCheck } from './sales.js'
import { refuseFrozen } from '../freeze.js'
import { checkFields } from '../masterFields.js'

/* Projects on the server (full test 9 Dec): projects for customers, their tasks, the hours people log against them,
   and billing: time and materials bills every unbilled billable hour at the project rate; fixed price bills a stage
   as a percentage of the contract. A bill is an ordinary sales invoice (Dr Receivables, Cr Sales and VAT).
   Labour cost is each person's monthly package over 208 hours; it is shown only to roles that may see pay or the books. */
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const SERVICE_SKU = 'PRJ-SERVICE'
const seesCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'hr', 'view')

interface PRow { id: string; no: string; name: string; customerId: string; customerName: string; branchId: string; branchName: string; managerId: string | null; managerName: string | null
  start: string; end: string; billing: 'time' | 'fixed'; rate: string; contractValue: string; budgetCost: string; status: 'Open' | 'On hold' | 'Completed'
  /** changes with every save: an edit made on an older copy is refused */ rev: string; /** what can no longer change on it */ locks: ('customer' | 'branch' | 'billing')[] }
interface TRow { id: string; no: string; projectId: string; title: string; empId: string | null; empName: string | null; due: string; estHours: string; status: 'To do' | 'In progress' | 'Done'; hours: string; rev: string }
interface ERow { id: string; projectId: string; taskId: string | null; taskTitle: string | null; empId: string; empName: string; date: string; hours: string; billable: boolean; note: string; invoiceId: string | null; invoiceNo: string | null; hourly: string
  rev: string; /** the check-in or site muster the hours came from */ source: 'checkin' | 'muster' | null }

async function projects(tx: Tx, p: Principal, id?: string): Promise<PRow[]> {
  const r = (await tx.query<PRow>(
    `SELECT j.id, j.doc_no AS no, j.name, j.customer_id AS "customerId", c.name AS "customerName", j.branch_id AS "branchId", b.name AS "branchName", j.manager_id AS "managerId", e.name AS "managerName",
            to_char(j.start_date,'YYYY-MM-DD') AS start, to_char(j.end_date,'YYYY-MM-DD') AS "end", j.billing, j.rate, j.contract_value AS "contractValue", j.budget_cost AS "budgetCost", j.status, j.xmin::text AS rev,
            array_remove(ARRAY[CASE WHEN x.billed OR x.quoted THEN 'customer' END, CASE WHEN x.billed OR x.goods THEN 'branch' END, CASE WHEN x.billed OR x.quoted THEN 'billing' END], NULL) AS locks
       FROM project j JOIN party c ON c.company_id=j.company_id AND c.id=j.customer_id JOIN branch b ON b.company_id=j.company_id AND b.id=j.branch_id
       LEFT JOIN employee e ON e.company_id=j.company_id AND e.id=j.manager_id
       CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM project_bill k WHERE k.company_id=j.company_id AND k.project_id=j.id)
                                  OR EXISTS (SELECT 1 FROM posting_draft d WHERE d.company_id=j.company_id AND d.path='/projects/' || j.id || '/bill' AND d.status IN ('draft','submitting')) AS billed,
                                  EXISTS (SELECT 1 FROM estimate q WHERE q.company_id=j.company_id AND q.project_id=j.id) AS quoted,
                                  EXISTS (SELECT 1 FROM stock_adjustment a WHERE a.company_id=j.company_id AND a.project_id=j.id) AS goods) x
      WHERE j.company_id=$1 AND ($2::text IS NULL OR j.id=$2) ORDER BY j.doc_no DESC`, [p.companyId, id ?? null])).rows
  return r.filter(x => canBranch(p, x.branchId))
}
async function tasks(tx: Tx, companyId: string, ids: string[]): Promise<TRow[]> {
  if (!ids.length) return []
  return (await tx.query<TRow>(
    `SELECT t.id, t.doc_no AS no, t.project_id AS "projectId", t.title, t.emp_id AS "empId", e.name AS "empName", to_char(t.due_date,'YYYY-MM-DD') AS due, t.est_hours AS "estHours", t.status, t.xmin::text AS rev,
            COALESCE((SELECT sum(hours) FROM time_entry x WHERE x.company_id=t.company_id AND x.task_id=t.id), 0)::text AS hours
       FROM project_task t LEFT JOIN employee e ON e.company_id=t.company_id AND e.id=t.emp_id
      WHERE t.company_id=$1 AND t.project_id = ANY($2) ORDER BY t.due_date, t.doc_no`, [companyId, ids])).rows
}
async function entries(tx: Tx, companyId: string, ids: string[], from?: string): Promise<ERow[]> {
  if (!ids.length) return []
  return (await tx.query<ERow>(
    `SELECT x.id, x.project_id AS "projectId", x.task_id AS "taskId", t.title AS "taskTitle", x.emp_id AS "empId", e.name AS "empName", to_char(x.work_date,'YYYY-MM-DD') AS date, x.hours, x.billable, x.note,
            x.invoice_id AS "invoiceId", v.doc_no AS "invoiceNo", round((e.basic + e.housing + e.transport + e.other) / 208, 2)::text AS hourly, x.xmin::text AS rev,
            CASE WHEN EXISTS (SELECT 1 FROM muster_line m WHERE m.company_id=x.company_id AND m.time_entry_id=x.id) THEN 'muster' WHEN EXISTS (SELECT 1 FROM checkin k WHERE k.company_id=x.company_id AND k.time_entry_id=x.id) THEN 'checkin' END AS source
       FROM time_entry x JOIN employee e ON e.company_id=x.company_id AND e.id=x.emp_id
       LEFT JOIN project_task t ON t.company_id=x.company_id AND t.id=x.task_id LEFT JOIN sales_invoice v ON v.company_id=x.company_id AND v.id=x.invoice_id
      WHERE x.company_id=$1 AND x.project_id = ANY($2) AND ($3::date IS NULL OR x.work_date >= $3) ORDER BY x.work_date DESC, x.created_at DESC`, [companyId, ids, from ?? null])).rows
}
async function bills(tx: Tx, companyId: string, ids: string[]) {
  if (!ids.length) return []
  return (await tx.query<{ projectId: string; invoiceId: string; invoiceNo: string; date: string; net: string; total: string; hours: string | null; percent: string | null }>(
    `SELECT b.project_id AS "projectId", b.invoice_id AS "invoiceId", v.doc_no AS "invoiceNo", to_char(v.doc_date,'YYYY-MM-DD') AS date, b.net, v.total, b.hours, b.percent
       FROM project_bill b JOIN sales_invoice v ON v.company_id=b.company_id AND v.id=b.invoice_id WHERE b.company_id=$1 AND b.project_id = ANY($2) ORDER BY v.doc_no`, [companyId, ids])).rows
}

interface MRow { projectId: string; id: string; no: string; date: string; note: string; purpose: string; lines: { sku: string; name: string; qty: string; value: string }[]; value: string }
/** Goods issued to the projects, less what came back, at the cost the ledger has for them. */
async function materials(tx: Tx, companyId: string, ids: string[]): Promise<MRow[]> {
  if (!ids.length) return []
  return (await tx.query<MRow>(
    `SELECT a.project_id AS "projectId", a.id, a.doc_no AS no, to_char(a.doc_date,'YYYY-MM-DD') AS date, a.notes AS note, a.purpose,
            json_agg(json_build_object('sku', m.sku, 'name', i.name, 'qty', m.qty_out - m.qty_in, 'value', CASE WHEN m.qty_out > 0 THEN m.value ELSE -m.value END) ORDER BY m.id) AS lines,
            sum(CASE WHEN m.qty_out > 0 THEN m.value ELSE -m.value END)::text AS value
       FROM stock_adjustment a JOIN stock_move m ON m.company_id=a.company_id AND m.doc_id=a.id JOIN item i ON i.company_id=m.company_id AND i.sku=m.sku
      WHERE a.company_id=$1 AND a.project_id = ANY($2) GROUP BY a.project_id, a.id, a.doc_no, a.doc_date, a.notes, a.purpose ORDER BY a.doc_date DESC, a.doc_no DESC`, [companyId, ids])).rows
}

/** Every project with its hours, cost (for roles that may see it), billing and margin. */
function summarise(p: Principal, pr: PRow, ts: TRow[], es: ERow[], bs: Awaited<ReturnType<typeof bills>>, ms: MRow[]) {
  const mine = es.filter(e => e.projectId === pr.id), tk = ts.filter(t => t.projectId === pr.id), bl = bs.filter(b => b.projectId === pr.id)
  const hours = mine.reduce((s, e) => s.plus(e.hours), D(0)), billable = mine.filter(e => e.billable).reduce((s, e) => s.plus(e.hours), D(0))
  const unbilled = mine.filter(e => e.billable && !e.invoiceId).reduce((s, e) => s.plus(e.hours), D(0))
  const labour = r2(mine.reduce((s, e) => s.plus(D(e.hours).mul(e.hourly)), D(0)))
  const billed = bl.reduce((s, b) => s.plus(b.net), D(0))
  const toBill = pr.billing === 'time' ? r2(unbilled.mul(pr.rate)) : D(pr.contractValue).minus(billed)
  const done = tk.filter(t => t.status === 'Done').length
  const cost = seesCost(p), goods = ms.filter(m => m.projectId === pr.id), material = goods.reduce((s, m) => s.plus(m.value), D(0))
  // a role that sees pay but not stock cost (HR) is not shown a margin or a budget figure the materials could be worked out from
  const whole = cost && (seesStockCost(p) || !goods.length), spent = labour.plus(material)
  return { ...pr, hours: hours.toFixed(2), billableHours: billable.toFixed(2), unbilledHours: unbilled.toFixed(2), tasks: tk.length, done, progress: tk.length ? done / tk.length : 0,
    estHours: tk.reduce((s, t) => s.plus(t.estHours), D(0)).toFixed(2), billed: billed.toFixed(2), toBill: (toBill.isNeg() ? D(0) : toBill).toFixed(2),
    labour: cost ? labour.toFixed(2) : null, materials: whole ? material.toFixed(2) : null, margin: whole ? billed.minus(spent).toFixed(2) : null, budgetUsed: whole && D(pr.budgetCost).gt(0) ? spent.div(pr.budgetCost).toNumber() : null,
    budgetCost: cost ? pr.budgetCost : null, invoices: bl }
}
function actions(p: Principal, s: ReturnType<typeof summarise>, openTasks: number) {
  const a: string[] = []
  if (s.status !== 'Completed' && can(p, 'projects', 'create')) a.push('edit')
  if (s.status !== 'Open') { if (can(p, 'projects', 'post') && s.status === 'On hold') a.push('reopen'); return a }
  if (can(p, 'projects', 'create')) a.push('add_task', 'log_time')
  if (screenCan(p.perms, 'inventory:entries', 'post')) a.push('issue')
  if (can(p, 'projects', 'post')) {
    if (s.billing === 'time' ? D(s.unbilledHours).gt(0) : D(s.toBill).gt(0)) a.push('bill')
    a.push('hold')
    if (!openTasks) a.push('complete')
  }
  return a
}
const emps = async (tx: Tx, companyId: string) => (await tx.query<{ id: string; name: string; department: string; designation: string }>(
  `SELECT id, name, department, designation FROM employee WHERE company_id=$1 AND status='Active' ORDER BY name`, [companyId])).rows

// an amount left blank on the form (cost budget, or the rate of a fixed-price job) is 0, not an error
const optAmount = z.preprocess(v => (v === '' || v === null ? 0 : v), z.union([z.string(), z.number()])).default(0)
const ProjectIn = z.object({ name: z.string().trim().min(1, 'Name the project.').max(160), customerId: z.string().min(1, 'Choose the customer.'), branchId: z.string().min(1, 'Choose the branch.'),
  managerId: z.string().max(60).optional(), start: z.string().regex(dateRe), end: z.string().regex(dateRe), billing: z.enum(['time', 'fixed']),
  rate: optAmount, contractValue: optAmount, budgetCost: optAmount })
const TaskIn = z.object({ title: z.string().trim().min(1, 'Describe the task.').max(200), empId: z.string().max(60).optional(), due: z.string().regex(dateRe), estHours: z.union([z.string(), z.number()]).default(0) })
const TimeIn = z.object({ projectId: z.string().min(1, 'Choose the project.'), taskId: z.string().max(60).optional(), empId: z.string().min(1, 'Choose the person.'), date: z.string().regex(dateRe),
  hours: z.union([z.string(), z.number()]), billable: z.boolean().default(true), note: z.string().max(400).default('') })

async function employee(tx: Tx, companyId: string, id: string) {
  const e = (await tx.query<{ name: string; status: string }>('SELECT name, status FROM employee WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]
  if (!e) throw badRequest('Choose the employee.')
  if (e.status === 'Left') throw badRequest(`${e.name} has left the company.`)
  return e
}
async function lockProject(tx: Tx, p: Principal, id: string) {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`project:${p.companyId}:${id}`])
  const pr = (await projects(tx, p, id))[0]
  if (!pr) throw notFound('Project')
  return pr
}

export async function projectRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/projects', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'view')
    const q = z.object({ from: z.string().regex(dateRe).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const ps = await projects(tx, p)
      const ids = ps.map(x => x.id)
      const [ts, es, bs, ms] = await Promise.all([tasks(tx, p.companyId, ids), entries(tx, p.companyId, ids), bills(tx, p.companyId, ids), materials(tx, p.companyId, ids)])
      const rows = ps.map(x => { const s = summarise(p, x, ts, es, bs, ms); return { ...s, actions: actions(p, s, ts.filter(t => t.projectId === x.id && t.status !== 'Done').length) } })
      const cost = seesCost(p), stockCost = seesStockCost(p)
      const from = q.from ?? '0000-01-01'
      return { rows, tasks: ts, entries: es.filter(e => e.date >= from).map(e => ({ ...e, hourly: cost ? e.hourly : null, canEdit: can(p, 'projects', 'create') && !e.invoiceId && e.source !== 'muster' && ps.find(x => x.id === e.projectId)?.status === 'Open' })),
        materials: ms.map(m => stockCost ? m : { ...m, value: null, lines: m.lines.map(l => ({ ...l, value: null })) }), employees: await emps(tx, p.companyId),
        canCreate: can(p, 'projects', 'create'), canPost: can(p, 'projects', 'post'), seesCost: cost,
        // a role that may start a project but has no customer list of its own (HR, for a site muster) still picks the customer
        customers: can(p, 'projects', 'create') ? (await tx.query<{ id: string; name: string }>(`SELECT id, name FROM party WHERE company_id=$1 AND kind='customer' AND active ORDER BY name LIMIT 5000`, [p.companyId])).rows : [] }
    })
  })

  /** The open projects goods can be issued to: also for the storekeeper, who may have no Projects menu. */
  app.get('/projects/open', async req => {
    const p = me(req)
    if (!can(p, 'projects', 'view')) requirePerm(p, 'inventory', 'post')
    return withCompany(db, p.companyId, async tx => (await projects(tx, p)).filter(x => x.status === 'Open').map(x => ({ id: x.id, no: x.no, name: x.name, customerName: x.customerName, branchId: x.branchId })))
  })

  app.post('/projects', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const b = ProjectIn.parse(req.body)
    checkFields(b, null, { name: 'name' })
    requireBranch(p, b.branchId)
    const rate = parseDecIn(b.rate, 'Rate', { min: 0, dp: 2 }), value = parseDecIn(b.contractValue, 'Contract value', { min: 0, dp: 2 }), budget = parseDecIn(b.budgetCost, 'Cost budget', { min: 0, dp: 2 })
    if (b.end < b.start) throw badRequest('The end date is before the start.')
    if (b.billing === 'time' && !rate.gt(0)) throw badRequest('Enter the hourly rate charged to the customer.')
    if (b.billing === 'fixed' && !value.gt(0)) throw badRequest('Enter the contract value.')
    return withCompany(db, p.companyId, async tx => {
      await customer(tx, p.companyId, b.customerId)
      const br = (await tx.query<{ active: boolean }>('SELECT active FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rows[0]
      if (!br || !br.active) throw badRequest('Choose an active branch.')
      if (b.managerId) await employee(tx, p.companyId, b.managerId)
      const id = randomUUID()
      const no = await nextDocNo(tx, p.companyId, 'PRJ', b.start)
      await tx.query(`INSERT INTO project (company_id, id, doc_no, name, customer_id, branch_id, manager_id, start_date, end_date, billing, rate, contract_value, budget_cost, created_by)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, no, b.name, b.customerId, b.branchId, b.managerId || null, b.start, b.end, b.billing, b.billing === 'time' ? rate.toFixed(2) : '0', b.billing === 'fixed' ? value.toFixed(2) : '0', budget.toFixed(2), p.userId])
      await audit(tx, p, 'create', 'project', id, null, { no, name: b.name, billing: b.billing }, req.ip)
      return { id, no }
    })
  })

  /** Change a project that is not completed. Once it is billed its customer, branch and billing stay as the invoices have them;
   *  the contract can't go below what is billed. The budget is left alone for a role that may not see it. */
  app.put('/projects/:id', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = ProjectIn.extend({ budgetCost: optAmount.optional(), rev: z.string().max(40) }).parse(req.body)
    const rate = parseDecIn(b.rate, 'Rate', { min: 0, dp: 2 }), value = parseDecIn(b.contractValue, 'Contract value', { min: 0, dp: 2 })
    if (b.end < b.start) throw badRequest('The end date is before the start.')
    if (b.billing === 'time' && !rate.gt(0)) throw badRequest('Enter the hourly rate charged to the customer.')
    if (b.billing === 'fixed' && !value.gt(0)) throw badRequest('Enter the contract value.')
    return withCompany(db, p.companyId, async tx => {
      const pr = await lockProject(tx, p, id)
      if (pr.status === 'Completed') throw conflict(`${pr.no} is completed.`)
      if (pr.rev !== b.rev) throw changedSince(pr.no)
      checkFields(b, pr, { name: 'name' })
      const kept = (what: PRow['locks'][number], changed: boolean, label: string) => { if (changed && pr.locks.includes(what)) throw conflict(`The ${label} of ${pr.no} can no longer change: it is already used on its estimate, invoices or stock entries.`) }
      kept('customer', b.customerId !== pr.customerId, 'customer'); kept('branch', b.branchId !== pr.branchId, 'branch'); kept('billing', b.billing !== pr.billing, 'billing')
      if (b.customerId !== pr.customerId) await customer(tx, p.companyId, b.customerId)
      if (b.branchId !== pr.branchId) {
        requireBranch(p, b.branchId)
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.branchId])).rowCount) throw badRequest('Choose an active branch.')
      }
      if (b.managerId && b.managerId !== pr.managerId) await employee(tx, p.companyId, b.managerId)
      const first = (await tx.query<{ d: string | null }>(`SELECT to_char(min(work_date),'YYYY-MM-DD') AS d FROM time_entry WHERE company_id=$1 AND project_id=$2`, [p.companyId, id])).rows[0]!.d
      if (first && b.start > first) throw badRequest(`Time was logged on ${first}, so the project can't start after that day.`)
      const billed = D((await tx.query<{ n: string }>('SELECT COALESCE(sum(net),0)::text AS n FROM project_bill WHERE company_id=$1 AND project_id=$2', [p.companyId, id])).rows[0]!.n)
      if (b.billing === 'fixed' && value.lt(billed)) throw conflict(`AED ${billed.toFixed(2)} of the contract is already billed, so its value can't be less.`)
      const budget = seesCost(p) && b.budgetCost !== undefined ? parseDecIn(b.budgetCost, 'Cost budget', { min: 0, dp: 2 }).toFixed(2) : pr.budgetCost
      const next = { name: b.name, customerId: b.customerId, branchId: b.branchId, managerId: b.managerId || null, start: b.start, end: b.end, billing: b.billing, rate: b.billing === 'time' ? rate.toFixed(2) : '0.00', contractValue: b.billing === 'fixed' ? value.toFixed(2) : '0.00', budgetCost: budget }
      await tx.query(`UPDATE project SET name=$3, customer_id=$4, branch_id=$5, manager_id=$6, start_date=$7, end_date=$8, billing=$9, rate=$10, contract_value=$11, budget_cost=$12 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, next.name, next.customerId, next.branchId, next.managerId, next.start, next.end, next.billing, next.rate, next.contractValue, next.budgetCost])
      const was = Object.fromEntries(Object.keys(next).map(k => [k, pr[k as keyof typeof next]]))
      await audit(tx, p, 'update', 'project', id, was, next, req.ip)
      return { id, no: pr.no }
    })
  })

  app.post('/projects/:id/status', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ status: z.enum(['Open', 'On hold', 'Completed']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const pr = await lockProject(tx, p, id)
      requireBranch(p, pr.branchId)
      if (pr.status === b.status) throw conflict(`${pr.no} is already ${b.status.toLowerCase()}.`)
      if (pr.status === 'Completed') throw conflict(`${pr.no} is completed.`)
      if (b.status === 'Completed' && (await tx.query(`SELECT 1 FROM project_task WHERE company_id=$1 AND project_id=$2 AND status<>'Done' LIMIT 1`, [p.companyId, id])).rowCount)
        throw conflict('Finish or remove the open tasks first.')
      await tx.query('UPDATE project SET status=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.status])
      await audit(tx, p, 'status', 'project', id, { status: pr.status }, { status: b.status }, req.ip)
      return { id, status: b.status }
    })
  })

  app.post('/projects/:id/tasks', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = TaskIn.parse(req.body)
    const est = parseDecIn(b.estHours, 'Estimated hours', { min: 0, dp: 2 })
    return withCompany(db, p.companyId, async tx => {
      const pr = await lockProject(tx, p, id)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`)
      if (b.empId) await employee(tx, p.companyId, b.empId)
      const tid = randomUUID()
      const no = await nextDocNo(tx, p.companyId, 'TASK', today())
      await tx.query(`INSERT INTO project_task (company_id, id, doc_no, project_id, title, emp_id, due_date, est_hours, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, tid, no, id, b.title, b.empId || null, b.due, est.toFixed(2), p.userId])
      await audit(tx, p, 'create', 'project_task', tid, null, { no, project: pr.no, title: b.title }, req.ip)
      return { id: tid, no }
    })
  })

  /** Correct a task while its project is open. */
  app.put('/project-tasks/:id', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = TaskIn.extend({ rev: z.string().max(40) }).parse(req.body)
    const est = parseDecIn(b.estHours, 'Estimated hours', { min: 0, dp: 2 })
    return withCompany(db, p.companyId, async tx => {
      const of = (await tx.query<{ project_id: string }>('SELECT project_id FROM project_task WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!of) throw notFound('Task')
      const pr = await lockProject(tx, p, of.project_id)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`)
      const t = (await tx.query<{ no: string; title: string; empId: string | null; due: string; estHours: string; rev: string }>(
        `SELECT doc_no AS no, title, emp_id AS "empId", to_char(due_date,'YYYY-MM-DD') AS due, est_hours::text AS "estHours", xmin::text AS rev FROM project_task WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]!
      if (t.rev !== b.rev) throw changedSince(t.no)
      if (b.empId && b.empId !== t.empId) await employee(tx, p.companyId, b.empId)
      const next = { title: b.title, empId: b.empId || null, due: b.due, estHours: est.toFixed(2) }
      await tx.query('UPDATE project_task SET title=$3, emp_id=$4, due_date=$5, est_hours=$6 WHERE company_id=$1 AND id=$2', [p.companyId, id, next.title, next.empId, next.due, next.estHours])
      await audit(tx, p, 'update', 'project_task', id, { title: t.title, empId: t.empId, due: t.due, estHours: t.estHours }, next, req.ip)
      return { id, no: t.no }
    })
  })

  app.post('/project-tasks/:id/status', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = z.object({ status: z.enum(['To do', 'In progress', 'Done']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = (await tx.query<{ project_id: string; status: string; title: string }>('SELECT project_id, status, title FROM project_task WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!t) throw notFound('Task')
      const pr = await lockProject(tx, p, t.project_id)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`)
      if (t.status === b.status) throw conflict(`${t.title} is already ${b.status.toLowerCase()}.`)
      await tx.query('UPDATE project_task SET status=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.status])
      await audit(tx, p, 'status', 'project_task', id, { status: t.status }, { status: b.status }, req.ip)
      return { id, status: b.status }
    })
  })

  app.post('/timesheets', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const b = TimeIn.parse(req.body)
    const hours = parseDecIn(b.hours, 'Hours', { min: 0, dp: 2 })
    if (!hours.gt(0) || hours.gt(16)) throw badRequest('Hours must be between 0 and 16.')
    if (b.date > today()) throw badRequest('Time cannot be logged for a future day.')
    return withCompany(db, p.companyId, async tx => {
      const pr = await lockProject(tx, p, b.projectId)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: time can no longer be logged.`)
      if (b.date < pr.start) throw badRequest(`${pr.no} starts on ${pr.start}.`)
      const e = await employee(tx, p.companyId, b.empId)
      if (b.taskId) {
        const t = (await tx.query<{ project_id: string; status: string }>('SELECT project_id, status FROM project_task WHERE company_id=$1 AND id=$2', [p.companyId, b.taskId])).rows[0]
        if (!t || t.project_id !== b.projectId) throw badRequest('That task belongs to another project.')
        if (t.status === 'To do') await tx.query(`UPDATE project_task SET status='In progress' WHERE company_id=$1 AND id=$2`, [p.companyId, b.taskId])
      }
      // one person's day is checked under a lock on that person and day, so two saves at once cannot pass 16 hours
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`timesheet:${p.companyId}:${b.empId}:${b.date}`])
      const day = D((await tx.query<{ h: string }>('SELECT COALESCE(sum(hours),0)::text AS h FROM time_entry WHERE company_id=$1 AND emp_id=$2 AND work_date=$3', [p.companyId, b.empId, b.date])).rows[0]!.h)
      if (day.plus(hours).gt(16)) throw conflict(`${e.name} already has ${day.toFixed()} hours on ${b.date}. A day cannot exceed 16.`)
      const id = randomUUID()
      await tx.query(`INSERT INTO time_entry (company_id, id, project_id, task_id, emp_id, work_date, hours, billable, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [p.companyId, id, b.projectId, b.taskId || null, b.empId, b.date, hours.toFixed(2), b.billable, b.note.trim(), p.userId])
      await audit(tx, p, 'create', 'time_entry', id, null, { project: pr.no, emp: e.name, date: b.date, hours: hours.toFixed(2) }, req.ip)
      return { id, hours: hours.toFixed(2) }
    })
  })

  /** Correct hours not yet invoiced, on an open project. Hours from a site muster are corrected on the muster; hours from a check-in keep its person and day. */
  app.put('/timesheets/:id', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = TimeIn.extend({ rev: z.string().max(40) }).parse(req.body)
    const hours = parseDecIn(b.hours, 'Hours', { min: 0, dp: 2 })
    if (!hours.gt(0) || hours.gt(16)) throw badRequest('Hours must be between 0 and 16.')
    if (b.date > today()) throw badRequest('Time cannot be logged for a future day.')
    return withCompany(db, p.companyId, async tx => {
      const at = (await tx.query<{ project_id: string }>('SELECT project_id FROM time_entry WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
      if (!at) throw notFound('Timesheet entry')
      // both projects are locked in one order, so two people moving hours between them cannot wait on each other
      const held = new Map<string, PRow>()
      for (const x of [...new Set([at.project_id, b.projectId])].sort()) held.set(x, await lockProject(tx, p, x))
      const e0 = (await entries(tx, p.companyId, [at.project_id])).find(x => x.id === id)
      if (!e0 || e0.rev !== b.rev) throw conflict('These hours were changed by someone else since you opened them. Open them again to see the latest.')
      if (e0.invoiceId) throw conflict(`These hours are on invoice ${e0.invoiceNo}, so they can't be changed.`)
      if (e0.source === 'muster') throw conflict('These hours came from a site muster. Reopen the muster to correct them.')
      if (e0.source === 'checkin' && (b.empId !== e0.empId || b.date !== e0.date)) throw conflict('These hours came from a check-in, so the person and the day stay as they are.')
      for (const pr of held.values()) if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}: its hours can no longer be changed.`)
      const pr = held.get(b.projectId)!
      if (b.date < pr.start) throw badRequest(`${pr.no} starts on ${pr.start}.`)
      const name = b.empId === e0.empId ? e0.empName : (await employee(tx, p.companyId, b.empId)).name
      if (b.taskId) {
        const t = (await tx.query<{ project_id: string; status: string }>('SELECT project_id, status FROM project_task WHERE company_id=$1 AND id=$2', [p.companyId, b.taskId])).rows[0]
        if (!t || t.project_id !== b.projectId) throw badRequest('That task belongs to another project.')
        if (t.status === 'To do') await tx.query(`UPDATE project_task SET status='In progress' WHERE company_id=$1 AND id=$2`, [p.companyId, b.taskId])
      }
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`timesheet:${p.companyId}:${b.empId}:${b.date}`])
      const day = D((await tx.query<{ h: string }>('SELECT COALESCE(sum(hours),0)::text AS h FROM time_entry WHERE company_id=$1 AND emp_id=$2 AND work_date=$3 AND id<>$4', [p.companyId, b.empId, b.date, id])).rows[0]!.h)
      if (day.plus(hours).gt(16)) throw conflict(`${name} already has ${day.toFixed()} hours on ${b.date}. A day cannot exceed 16.`)
      await tx.query('UPDATE time_entry SET project_id=$3, task_id=$4, emp_id=$5, work_date=$6, hours=$7, billable=$8, note=$9 WHERE company_id=$1 AND id=$2',
        [p.companyId, id, b.projectId, b.taskId || null, b.empId, b.date, hours.toFixed(2), b.billable, b.note.trim()])
      await audit(tx, p, 'update', 'time_entry', id, { project: held.get(e0.projectId)!.no, emp: e0.empName, date: e0.date, hours: e0.hours, task: e0.taskTitle, billable: e0.billable, note: e0.note },
        { project: pr.no, emp: name, date: b.date, hours: hours.toFixed(2), billable: b.billable, note: b.note.trim() }, req.ip)
      return { id, hours: hours.toFixed(2) }
    })
  })

  /** Bill the customer: every unbilled billable hour (time and materials), or a stage of the contract (fixed price). */
  app.post('/projects/:id/bill', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ date: z.string().regex(dateRe).optional(), percent: z.union([z.string(), z.number()]).optional() }).parse(req.body)
    const date = b.date ?? today()
    return orHold(app, req, { docType: 'invoice', path: `/projects/${id}/bill`, payload: req.body, text: 'Project billing' }, () => withCompany(db, p.companyId, async tx => {
      const pr = await lockProject(tx, p, id)
      requireBranch(p, pr.branchId)
      if (pr.status !== 'Open') throw conflict(`${pr.no} is ${pr.status.toLowerCase()}.`)
      const cust = await customer(tx, p.companyId, pr.customerId, 'finish')
      const wh = (await tx.query<{ id: string }>('SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY code LIMIT 1', [p.companyId, pr.branchId])).rows[0]
      if (!wh) throw badRequest(`The branch ${pr.branchName} has no active warehouse to invoice from.`)
      // the project's service item, made once per company: not stocked, standard rated
      await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, tax_code) SELECT $1, $2, 'Project services', 'PCS', 'Services', 'service', 'SR'
                       WHERE NOT EXISTS (SELECT 1 FROM item WHERE company_id=$1 AND sku=$2)`, [p.companyId, SERVICE_SKU])
      let line: { qty: string; price: string; description: string }, hours: string | null = null, percent: string | null = null
      let open: string[] = []
      if (pr.billing === 'time') {
        const rows = (await tx.query<{ id: string; hours: string; title: string | null }>(
          `SELECT x.id, x.hours, t.title FROM time_entry x LEFT JOIN project_task t ON t.company_id=x.company_id AND t.id=x.task_id
            WHERE x.company_id=$1 AND x.project_id=$2 AND x.billable AND x.invoice_id IS NULL AND x.work_date <= $3`, [p.companyId, id, date])).rows
        if (!rows.length) throw conflict('There are no unbilled billable hours.')
        const byTask = new Map<string, Decimal>()
        for (const r of rows) byTask.set(r.title ?? 'General work', (byTask.get(r.title ?? 'General work') ?? D(0)).plus(r.hours))
        const h = rows.reduce((s, r) => s.plus(r.hours), D(0))
        hours = h.toFixed(2); open = rows.map(r => r.id)
        line = { qty: hours, price: D(pr.rate).toFixed(2), description: `${pr.name}: ${[...byTask].map(([k, v]) => `${k} ${v.toFixed()} h`).join(', ')}` }
      } else {
        const pct = parseDecIn(b.percent ?? '', 'Stage %', { min: 0, max: 100, dp: 2 })
        if (!pct.gt(0)) throw badRequest('Enter the stage to bill as a percentage of the contract.')
        const billed = D((await tx.query<{ n: string }>('SELECT COALESCE(sum(net),0)::text AS n FROM project_bill WHERE company_id=$1 AND project_id=$2', [p.companyId, id])).rows[0]!.n)
        const amount = r2(D(pr.contractValue).mul(pct).div(100))
        const left = D(pr.contractValue).minus(billed)
        if (amount.gt(left)) throw conflict(`Only AED ${left.toFixed(2)} of the contract is left to bill.`)
        percent = pct.toFixed(2)
        line = { qty: '1', price: amount.toFixed(2), description: `${pr.name}: stage billing ${pct.toFixed()}% of contract` }
      }
      const priced = await priceLines(tx, p, cust, [{ sku: SERVICE_SKU, description: line.description, qty: D(line.qty), unitPrice: D(line.price), discount: D(0) } as Parameters<typeof priceLines>[3][number]])
      refuseFrozen(cust)
      await creditCheck(tx, p, pr.branchId, cust, priced.total)
      const inv = await postInvoice(tx, p, { date, cust, wh: wh.id, branchId: pr.branchId, customerRef: pr.no, costCentre: await projectCostCentre(tx, p.companyId, id),
        lines: priced.lines.map(l => ({ sku: l.sku, description: l.description, stock: l.stock, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, taxCode: l.tax.code, vatRate: l.tax.rate, net: l.net, vat: l.vat })) })
      await autoDeposits(tx, p, { invoiceId: inv.id, ip: req.ip }) // by the deposit rule of the branch (23 Dec)
      if (open.length) await tx.query('UPDATE time_entry SET invoice_id=$3 WHERE company_id=$1 AND id = ANY($2) AND invoice_id IS NULL', [p.companyId, open, inv.id])
      await tx.query('INSERT INTO project_bill (company_id, project_id, invoice_id, hours, percent, net, billed_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [p.companyId, id, inv.id, hours, percent, priced.subtotal.toFixed(2), p.userId])
      await audit(tx, p, 'post', 'sales_invoice', inv.id, null, { docNo: inv.docNo, project: pr.no, total: inv.total.toFixed(2) }, req.ip)
      return { invoiceId: inv.id, invoiceNo: inv.docNo, total: inv.total.toFixed(2), hours, percent, journal: inv.journal }
    }))
  })
}

