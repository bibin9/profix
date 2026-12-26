import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { orHold } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, notFound, badRequest, conflict, changedSince, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDecIn } from '../money.js'
import { today } from '../stock.js'
import { autoDeposits } from './advances.js'
import { me } from '../app.js'
import { customer, priceLines, postInvoice, creditCheck } from './sales.js'
import { refuseFrozen } from '../freeze.js'

/* Service calls on the server (full test 9 Dec). Response time: Urgent 4 h, High 1 day, Medium 3 days, Low 7 days.
   Warranty: 24 months from the day the serial number was sold. A visit outside warranty is invoiced to the customer. */
const SLA_HOURS: Record<string, number> = { Urgent: 4, High: 24, Medium: 72, Low: 168 }
const WARRANTY_DAYS = 24 * 30
const SERVICE_SKU = 'SVC-VISIT'
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const slaDue = (opened: string, priority: string) => new Date(new Date(opened + 'T09:00:00Z').getTime() + (SLA_HOURS[priority] ?? 72) * 3600000).toISOString().slice(0, 10)
const canBill = (p: Principal) => can(p, 'sales', 'create') || can(p, 'finance', 'create') || can(p, 'projects', 'post')

export async function warranty(tx: Tx, companyId: string, serial: string) {
  const u = (await tx.query<{ sku: string; status: string; out_kind: string | null; out_date: string | null; party: string | null; party_id: string | null }>(
    `SELECT s.sku, s.status, s.out_kind, to_char(s.out_date,'YYYY-MM-DD') AS out_date, p.name AS party, s.party_id FROM item_serial s LEFT JOIN party p ON p.company_id=s.company_id AND p.id=s.party_id
      WHERE s.company_id=$1 AND lower(s.serial_no)=lower($2)`, [companyId, serial.trim()])).rows[0]
  if (!u) return { covered: false, note: 'Serial number not found' }
  if (u.status !== 'out' || u.out_kind !== 'issue' || !u.out_date) return { covered: false, sku: u.sku, note: 'This unit has not been sold' }
  const until = addDays(u.out_date, WARRANTY_DAYS)
  return { covered: today() <= until, sku: u.sku, until, party: u.party, partyId: u.party_id, note: today() <= until ? `Under warranty until ${until}` : `Warranty ended ${until}` }
}

interface Row { id: string; no: string; customerId: string; customerName: string; opened: string; issue: string; sku: string | null; serial: string | null; priority: string; status: string
  warranty: boolean | null; warrantyNote: string | null; empId: string | null; empName: string | null; visitDate: string | null; resolution: string | null; resolvedOn: string | null; charge: string | null; invoiceId: string | null; invoiceNo: string | null; rev: string }
async function calls(tx: Tx, companyId: string, id?: string): Promise<Row[]> {
  return (await tx.query<Row>(
    `SELECT c.id, c.doc_no AS no, c.customer_id AS "customerId", p.name AS "customerName", to_char(c.opened,'YYYY-MM-DD') AS opened, c.issue, c.sku, c.serial_no AS serial, c.priority, c.status,
            c.warranty, c.warranty_note AS "warrantyNote", c.emp_id AS "empId", e.name AS "empName", to_char(c.visit_date,'YYYY-MM-DD') AS "visitDate", c.resolution,
            to_char(c.resolved_on,'YYYY-MM-DD') AS "resolvedOn", c.charge, c.invoice_id AS "invoiceId", v.doc_no AS "invoiceNo", c.xmin::text AS rev
       FROM service_call c JOIN party p ON p.company_id=c.company_id AND p.id=c.customer_id LEFT JOIN employee e ON e.company_id=c.company_id AND e.id=c.emp_id
       LEFT JOIN sales_invoice v ON v.company_id=c.company_id AND v.id=c.invoice_id
      WHERE c.company_id=$1 AND ($2::text IS NULL OR c.id=$2) ORDER BY c.opened DESC, c.doc_no DESC`, [companyId, id ?? null])).rows
}
function actions(p: Principal, c: Row) {
  const a: string[] = []
  if (!can(p, 'projects', 'create')) return a
  if (c.status === 'Open' || c.status === 'Scheduled') a.push('edit', 'schedule', 'resolve')
  if (c.status === 'Resolved') a.push('close')
  return a
}
const shape = (p: Principal, c: Row) => ({ ...c, due: slaDue(c.opened, c.priority), actions: actions(p, c), canCharge: canBill(p) })

export async function serviceRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/service-calls', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'view')
    return withCompany(db, p.companyId, async tx => ({
      rows: (await calls(tx, p.companyId)).map(c => shape(p, c)),
      employees: (await tx.query('SELECT id, name, branch_id AS "branchId" FROM employee WHERE company_id=$1 AND status=\'Active\' ORDER BY name', [p.companyId])).rows,
      canCreate: can(p, 'projects', 'create'), canCharge: canBill(p),
    }))
  })
  app.get('/warranty/:serial', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'view')
    const { serial } = req.params as { serial: string }
    return withCompany(db, p.companyId, tx => warranty(tx, p.companyId, serial))
  })
  const CallIn = z.object({ customerId: z.string().min(1, 'Choose the customer.'), issue: z.string().trim().min(1, 'Describe the problem.').max(400), serial: z.string().trim().max(60).optional(),
    sku: z.string().trim().max(60).optional(), priority: z.enum(['Urgent', 'High', 'Medium', 'Low']) })
  /** The warranty of the serial number for this customer: covered only when the unit was sold to them. */
  const cover = async (tx: Tx, companyId: string, b: { serial?: string; customerId: string }) => {
    const w = b.serial ? await warranty(tx, companyId, b.serial) : null
    const covered = w ? w.covered && (!('partyId' in w) || !w.partyId || w.partyId === b.customerId) : null
    return { covered, note: w ? (w.covered && !covered ? `${w.note}, but sold to ${w.party}` : w.note) : null, serialSku: w?.sku }
  }
  app.post('/service-calls', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const b = CallIn.extend({ date: z.string().regex(dateRe).optional() }).parse(req.body)
    const date = b.date ?? today()
    if (date > today()) throw badRequest('The call cannot be opened on a future day.')
    return withCompany(db, p.companyId, async tx => {
      await customer(tx, p.companyId, b.customerId, true)
      const { covered, note, serialSku } = await cover(tx, p.companyId, b)
      const sku = b.sku || serialSku || null
      if (sku && !(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, sku])).rowCount) throw badRequest(`Unknown item ${sku}.`)
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'SVC', date)
      await tx.query(`INSERT INTO service_call (company_id, id, doc_no, customer_id, opened, issue, sku, serial_no, priority, warranty, warranty_note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [p.companyId, id, no, b.customerId, date, b.issue, sku, b.serial || null, b.priority, covered, note, p.userId])
      await audit(tx, p, 'create', 'service_call', id, null, { no, priority: b.priority, issue: b.issue, warranty: covered }, req.ip)
      return shape(p, (await calls(tx, p.companyId, id))[0]!)
    })
  })
  /** Correct a call until it is resolved. The warranty is checked again for its serial number and customer. */
  app.put('/service-calls/:id', async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    const b = CallIn.extend({ rev: z.string().max(40) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`svc:${p.companyId}:${id}`])
      const c = (await calls(tx, p.companyId, id))[0]
      if (!c) throw notFound('Service call')
      if (c.status !== 'Open' && c.status !== 'Scheduled') throw conflict(`${c.no} is already ${c.status.toLowerCase()}.`)
      if ((await tx.query(`SELECT 1 FROM posting_draft WHERE company_id=$1 AND path=$2 AND status <> 'submitted'`, [p.companyId, `/service-calls/${id}/resolve`])).rowCount) throw conflict(`The visit invoice of ${c.no} is waiting for approval, so the call cannot change now.`)
      if (c.rev !== b.rev) throw changedSince(c.no)
      if (b.customerId !== c.customerId) await customer(tx, p.companyId, b.customerId, true)
      const serial = b.serial || null, again = serial !== c.serial || b.customerId !== c.customerId
      const w = again ? await cover(tx, p.companyId, b) : { covered: c.warranty, note: c.warrantyNote, serialSku: undefined }
      // another serial number is another unit: its own item is taken, not the one of the serial before it
      const sku = (serial !== c.serial && w.serialSku) || b.sku || w.serialSku || null
      if (sku && sku !== c.sku && !(await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, sku])).rowCount) throw badRequest(`Unknown item ${sku}.`)
      const next = { customerId: b.customerId, issue: b.issue, sku, serial, priority: b.priority, warranty: w.covered, warrantyNote: w.note }
      await tx.query('UPDATE service_call SET customer_id=$3, issue=$4, sku=$5, serial_no=$6, priority=$7, warranty=$8, warranty_note=$9 WHERE company_id=$1 AND id=$2', [p.companyId, id, ...Object.values(next)])
      await audit(tx, p, 'update', 'service_call', id, Object.fromEntries(Object.keys(next).map(k => [k, c[k as keyof typeof next]])), next, req.ip)
      return shape(p, (await calls(tx, p.companyId, id))[0]!)
    })
  })
  const step = (path: string, fn: (tx: Tx, p: Principal, c: Row, body: unknown, ip: string) => Promise<void>) => app.post(`/service-calls/:id/${path}`, async req => {
    const p = me(req)
    requirePerm(p, 'projects', 'create')
    const { id } = req.params as { id: string }
    return orHold(app, req, { docType: 'invoice', path: `/service-calls/${id}/${path}`, payload: req.body, text: 'Service visit' }, () => withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`svc:${p.companyId}:${id}`])
      const c = (await calls(tx, p.companyId, id))[0]
      if (!c) throw notFound('Service call')
      await fn(tx, p, c, req.body, req.ip)
      return shape(p, (await calls(tx, p.companyId, id))[0]!)
    }))
  })
  step('schedule', async (tx, p, c, body, ip) => {
    const b = z.object({ empId: z.string().min(1, 'Choose the technician.'), date: z.string().regex(dateRe) }).parse(body)
    if (c.status !== 'Open' && c.status !== 'Scheduled') throw conflict(`${c.no} is already ${c.status.toLowerCase()}.`)
    if (b.date < c.opened) throw badRequest('The visit cannot be before the call was opened.')
    const e = (await tx.query<{ name: string; status: string }>('SELECT name, status FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, b.empId])).rows[0]
    if (!e || e.status !== 'Active') throw badRequest('Choose an active technician.')
    await tx.query(`UPDATE service_call SET emp_id=$3, visit_date=$4, status='Scheduled' WHERE company_id=$1 AND id=$2`, [p.companyId, c.id, b.empId, b.date])
    await audit(tx, p, 'schedule', 'service_call', c.id, { empId: c.empId, visitDate: c.visitDate }, { empId: b.empId, visitDate: b.date, technician: e.name }, ip)
  })
  step('resolve', async (tx, p, c, body, ip) => {
    const b = z.object({ resolution: z.string().trim().min(1, 'Say what was done.').max(400), charge: z.union([z.string(), z.number()]).default(0), date: z.string().regex(dateRe).optional() }).parse(body)
    if (c.status !== 'Open' && c.status !== 'Scheduled') throw conflict(`${c.no} is already ${c.status.toLowerCase()}.`)
    const charge = parseDecIn(b.charge, 'Visit charge', { min: 0, dp: 2 })
    if (c.warranty && charge.gt(0)) throw badRequest('The item is under warranty: no charge.')
    const date = b.date ?? today()
    if (date > today()) throw badRequest('The date cannot be in the future.')
    if (date < c.opened) throw badRequest('The call cannot be resolved before it was opened.')
    let invoiceId: string | null = null, invoiceNo: string | null = null
    if (charge.gt(0)) {
      if (!canBill(p)) throw forbidden('Your role cannot invoice the customer. Resolve it at no charge, or ask Sales or Finance to resolve it.')
      const cust = await customer(tx, p.companyId, c.customerId, 'finish')
      const emp = c.empId ? (await tx.query<{ branch_id: string }>('SELECT branch_id FROM employee WHERE company_id=$1 AND id=$2', [p.companyId, c.empId])).rows[0] : undefined
      const whs = (await tx.query<{ id: string; branch_id: string }>('SELECT id, branch_id FROM warehouse WHERE company_id=$1 AND active ORDER BY code', [p.companyId])).rows.filter(w => canBranch(p, w.branch_id))
      const wh = whs.find(w => w.branch_id === emp?.branch_id) ?? whs[0]
      if (!wh) throw badRequest('There is no warehouse in your branches to invoice from.')
      await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, tax_code) SELECT $1, $2, 'Service visit', 'PCS', 'Services', 'service', 'SR'
                       WHERE NOT EXISTS (SELECT 1 FROM item WHERE company_id=$1 AND sku=$2)`, [p.companyId, SERVICE_SKU])
      const priced = await priceLines(tx, p, cust, [{ sku: SERVICE_SKU, description: `Service visit ${c.no}: ${c.issue}`.slice(0, 200), qty: D(1), unitPrice: charge, discount: D(0) } as Parameters<typeof priceLines>[3][number]])
      refuseFrozen(cust)
      await creditCheck(tx, p, wh.branch_id, cust, priced.total)
      const inv = await postInvoice(tx, p, { date, cust, wh: wh.id, branchId: wh.branch_id, customerRef: c.no,
        lines: priced.lines.map(l => ({ sku: l.sku, description: l.description, stock: l.stock, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, taxCode: l.tax.code, vatRate: l.tax.rate, net: l.net, vat: l.vat })) })
      await autoDeposits(tx, p, { invoiceId: inv.id, ip: ip }) // by the deposit rule of the branch (23 Dec)
      invoiceId = inv.id; invoiceNo = inv.docNo
      await audit(tx, p, 'post', 'sales_invoice', inv.id, null, { docNo: inv.docNo, serviceCall: c.no, total: inv.total.toFixed(2) }, ip)
    }
    await tx.query(`UPDATE service_call SET status='Resolved', resolution=$3, resolved_on=$4, charge=$5, invoice_id=$6 WHERE company_id=$1 AND id=$2`, [p.companyId, c.id, b.resolution, date, charge.toFixed(2), invoiceId])
    await audit(tx, p, 'resolve', 'service_call', c.id, { status: c.status }, { status: 'Resolved', resolution: b.resolution, charge: charge.toFixed(2), invoice: invoiceNo }, ip)
  })
  step('close', async (tx, p, c, _body, ip) => {
    if (c.status !== 'Resolved') throw conflict('Resolve the call before closing it.')
    await tx.query(`UPDATE service_call SET status='Closed' WHERE company_id=$1 AND id=$2`, [p.companyId, c.id])
    await audit(tx, p, 'close', 'service_call', c.id, { status: 'Resolved' }, { status: 'Closed' }, ip)
  })
}
