import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { cq, withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, requirePerm, notFound, badRequest, conflict, type ModuleId, type Principal } from '../access.js'
import { me } from '../app.js'

/* Settings > Custom Fields: fields the company adds to its customers, suppliers, items, employees, orders, invoices and
   projects. Settings adds and removes a field; whoever may change such a record fills it in, and whoever may see the record
   sees what was filled in. */
const DOCTYPES = ['customer', 'supplier', 'item', 'employee', 'so', 'po', 'invoice', 'project'] as const
type Doctype = typeof DOCTYPES[number]
/** Where each kind of record lives, its branch, and the modules that see it and change it (the screens' own rules). */
const OF: Record<Doctype, { table: string; key: string; label: string; what: string; branch?: true; name: string; and?: string; view: ModuleId[]; edit: ModuleId[] }> = {
  customer: { table: 'party', key: 'id', label: 'Customer', what: 'customers', name: 'name', and: `AND t.kind='customer'`, view: ['crm', 'sales'], edit: ['crm', 'sales'] },
  supplier: { table: 'party', key: 'id', label: 'Supplier', what: 'suppliers', name: 'name', and: `AND t.kind='supplier'`, view: ['crm', 'procurement'], edit: ['crm', 'procurement'] },
  item: { table: 'item', key: 'sku', label: 'Item', what: 'items', name: 'name', view: ['inventory', 'sales', 'procurement'], edit: ['inventory'] },
  employee: { table: 'employee', key: 'id', label: 'Employee', what: 'employees', name: 'name', branch: true, view: ['hr'], edit: ['hr'] },
  so: { table: 'sales_order', key: 'id', label: 'Sales Order', what: 'sales orders', name: 'doc_no', branch: true, view: ['sales', 'finance'], edit: ['sales'] },
  po: { table: 'purchase_order', key: 'id', label: 'Purchase Order', what: 'purchase orders', name: 'doc_no', branch: true, view: ['procurement'], edit: ['procurement'] },
  invoice: { table: 'sales_invoice', key: 'id', label: 'Sales Invoice', what: 'sales invoices', name: 'doc_no', branch: true, view: ['sales', 'finance'], edit: ['sales'] },
  project: { table: 'project', key: 'id', label: 'Project', what: 'projects', name: 'doc_no', branch: true, view: ['projects'], edit: ['projects'] },
}
const FieldIn = z.object({
  doctype: z.enum(DOCTYPES, { message: 'Choose where the field goes.' }),
  label: z.string().trim().min(1, 'Name the field.').max(60, 'Keep the name under 60 letters.'),
  type: z.enum(['text', 'number', 'date', 'select', 'check'], { message: 'Choose the type.' }),
  options: z.array(z.string().max(80)).max(100).default([]).transform(o => [...new Set(o.map(x => x.trim()).filter(Boolean))]),
  required: z.boolean().default(false), showInList: z.boolean().default(false), hint: z.string().trim().max(200).default(''),
})
interface FieldRow { id: string; doctype: Doctype; label: string; type: 'text' | 'number' | 'date' | 'select' | 'check'; options: string[]; required: boolean; showInList: boolean; hint: string }
const COLS = `id, doctype, label, type, options, required, show_in_list AS "showInList", hint`
const sees = (p: Principal, d: Doctype) => OF[d].view.some(m => can(p, m, 'view'))
type Value = string | number | boolean
const okDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

/** What was typed, checked against the fields of that record. */
function clean(fields: FieldRow[], vals: Record<string, Value | null>) {
  const out: Record<string, Value> = {}
  for (const f of fields) {
    const v = vals[f.id]
    if (v === undefined || v === null || v === '' || (typeof v === 'string' && !v.trim())) { if (f.required && f.type !== 'check') throw badRequest(`${f.label} is required.`); continue }
    if (f.type === 'number') { const n = Number(v); if (!Number.isFinite(n)) throw badRequest(`${f.label} must be a number.`); out[f.id] = n }
    else if (f.type === 'check') out[f.id] = v === true || v === 'true'
    else if (f.type === 'date') { if (!okDate(String(v))) throw badRequest(`${f.label}: enter the date.`); out[f.id] = String(v) }
    else if (f.type === 'select') { if (!f.options.includes(String(v))) throw badRequest(`${f.label}: choose one of ${f.options.join(', ')}.`); out[f.id] = String(v) }
    else { const s = String(v).trim(); if (s.length > 500) throw badRequest(`${f.label}: keep it under 500 letters.`); out[f.id] = s }
  }
  return out
}
const fieldsOf = async (tx: Tx, companyId: string, d: Doctype) => (await tx.query<FieldRow>(`SELECT ${COLS} FROM custom_field WHERE company_id=$1 AND doctype=$2 ORDER BY created_at, id`, [companyId, d])).rows

export async function customFieldRoutes(app: FastifyInstance) {
  const db = app.db

  /** The fields, and what was filled in on the records this user may see. */
  app.get('/custom-fields', async req => {
    const p = me(req)
    const all = (await cq<FieldRow>(db, p.companyId, `SELECT ${COLS} FROM custom_field WHERE company_id=$1 ORDER BY created_at, id`, [p.companyId])).rows
    const fields = all.filter(f => sees(p, f.doctype) || can(p, 'settings', 'view'))
    const values: Record<string, Record<string, Value>> = {}
    for (const d of new Set(fields.map(f => f.doctype))) {
      if (!sees(p, d)) continue
      const o = OF[d], every = !o.branch || p.branches === 'all'
      const r = await cq<{ id: string; vals: Record<string, Value> }>(db, p.companyId, `SELECT v.record_id AS id, v.vals FROM custom_value v${every ? '' : ` JOIN ${o.table} t ON t.company_id=v.company_id AND t.${o.key}=v.record_id AND t.branch_id = ANY($3)`}
        WHERE v.company_id=$1 AND v.doctype=$2`, [p.companyId, d, ...(every ? [] : [p.branches])])
      for (const x of r.rows) values[`${d}:${x.id}`] = x.vals
    }
    return { fields, values }
  })

  app.post('/custom-fields', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const b = FieldIn.parse(req.body)
    if (b.type === 'select' && !b.options.length) throw badRequest('List the choices, separated by commas.')
    const options = b.type === 'select' ? b.options : []
    return withCompany(db, p.companyId, async tx => {
      const id = randomUUID()
      const r = await tx.query(`INSERT INTO custom_field (company_id, id, doctype, label, type, options, required, show_in_list, hint, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
        [p.companyId, id, b.doctype, b.label, b.type, JSON.stringify(options), b.required, b.showInList, b.hint, p.userId])
      if (!r.rowCount) throw conflict(`${b.label} already exists on that record.`)
      await audit(tx, p, 'create', 'custom_field', id, null, { name: b.label, on: OF[b.doctype].label, type: b.type, ...(options.length ? { options } : {}), required: b.required, showInList: b.showInList }, req.ip)
      return { id }
    })
  })

  /** Removes the field and what was filled in under it. The values go to the audit log first. */
  app.delete('/custom-fields/:id', async req => {
    const p = me(req)
    requirePerm(p, 'settings', 'create')
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const f = (await tx.query<FieldRow>(`DELETE FROM custom_field WHERE company_id=$1 AND id=$2 RETURNING ${COLS}`, [p.companyId, id])).rows[0]
      if (!f) throw notFound('Field not found.')
      const had = (await tx.query<{ id: string; v: Value }>('SELECT record_id AS id, vals -> $3 AS v FROM custom_value WHERE company_id=$1 AND doctype=$2 AND vals ? $3 FOR UPDATE', [p.companyId, f.doctype, id])).rows
      await tx.query('UPDATE custom_value SET vals = vals - $3 WHERE company_id=$1 AND doctype=$2 AND vals ? $3', [p.companyId, f.doctype, id])
      await audit(tx, p, 'delete', 'custom_field', id, { name: f.label, on: OF[f.doctype].label, type: f.type, values: Object.fromEntries(had.map(h => [h.id, h.v])) }, null, req.ip)
      return { records: had.length }
    })
  })

  // its own path: a role that cannot open Custom Fields still fills them in on its records
  app.put('/custom-values/:doctype/:id', async req => {
    const p = me(req)
    const { doctype, id } = req.params as { doctype: string; id: string }
    const d = z.enum(DOCTYPES).parse(doctype), o = OF[d]
    if (!o.edit.some(m => can(p, m, 'create'))) throw forbidden(`Your role cannot change ${o.what}.`)
    const { values } = z.object({ values: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const rec = (await tx.query<{ name: string; branch: string | null }>(`SELECT t.${o.name} AS name, ${o.branch ? 't.branch_id' : 'NULL'} AS branch FROM ${o.table} t WHERE t.company_id=$1 AND t.${o.key}=$2 ${o.and ?? ''} FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!rec || (rec.branch && !canBranch(p, rec.branch))) throw notFound(`${o.label} not found.`)
      const fields = await fieldsOf(tx, p.companyId, d)
      const next = clean(fields, values)
      const was = (await tx.query<{ vals: Record<string, Value> }>('SELECT vals FROM custom_value WHERE company_id=$1 AND doctype=$2 AND record_id=$3', [p.companyId, d, id])).rows[0]?.vals ?? {}
      await tx.query('INSERT INTO custom_value (company_id, doctype, record_id, vals) VALUES ($1,$2,$3,$4) ON CONFLICT (company_id, doctype, record_id) DO UPDATE SET vals=EXCLUDED.vals', [p.companyId, d, id, JSON.stringify(next)])
      const named = (v: Record<string, Value>) => Object.fromEntries(fields.map(f => [f.label, v[f.id] ?? null]))
      await audit(tx, p, 'update', 'custom_value', id, { record: rec.name, ...named(was) }, { record: rec.name, ...named(next) }, req.ip)
      return { values: next }
    })
  })
}
