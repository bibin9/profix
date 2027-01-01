import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { HttpError, forbidden, notFound, badRequest, type Principal } from '../access.js'
import { me } from '../app.js'
import { sha256, verifyPassword } from '../password.js'
import { SESSION_COOKIE } from '../session.js'
import { SECRET_COLUMN } from '../companyExport.js'

/**
 * Factory reset: an Owner clears every transaction of their company and the masters that go with them (customers,
 * suppliers, items and their categories, brands, units, lists, employees, price lists, projects and so on), for testing. Users, roles, branches, warehouses,
 * the chart of accounts, tax codes, currencies, the unit PCS, the list values a new company starts with and company settings stay. A full backup of the company is kept
 * first and can be downloaded.
 *
 * Offered only where it is switched on:
 *  - FACTORY_RESET=on: offered.
 *  - FACTORY_RESET=off: never offered (production).
 *  - not set: offered only where a sample password is set (SEED_PASSWORD, the UAT and test servers), never otherwise.
 */
export function factoryResetEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.FACTORY_RESET ?? '').trim().toLowerCase()
  if (['on', '1', 'true', 'yes'].includes(flag)) return true
  if (flag) return false
  return !!env.SEED_PASSWORD?.trim()
}

/** What the screen groups the cleared tables under, so the Owner sees what will go in plain words. */
const AREAS: [string, RegExp][] = [
  ['Customers and suppliers', /^(party|party_address|party_advance|party_advance_use|portal_access|price_list|price_list_price|customer_price|customer_group|payment_terms|salesman_)/],
  ['Item categories', /^item_cat(_attr|egory_list)?$/],
  ['Brands, units and lists', /^(uom|uom_compound|list_def|list_value)$/],
  ['Items and stock', /^(item|stock_|cost_layer|transfer|landed_|pick_list|package|qc_|ncr)/],
  ['Sales', /^(enquiry|quotation|sales_|delivery_note|credit_note|customer_receipt|deal|estimate|pos_|commission_|payment_reminder|customer_unlock_request|crm_)/],
  ['Purchases', /^(purchase_|goods_receipt|supplier_payment|material_request|rfq|letter_of_credit|trust_receipt)/],
  ['Manufacturing', /^(bom|work_order|production_run|subcontract_)/],
  ['Accounts and banking', /^(journal|chain_deletion|hidden_doc|pdc|bank_|vat_return|contra|advance_application|amortization|recurring_|budget|fixed_asset|asset_|interco_|fx_rate|fx_revaluation|settlement_reversal|opening_batch|data_import)/],
  ['Custom fields filled in', /^custom_value$/],
  ['People and payroll', /^(employee|shift_roster|attendance|leave_request|payroll_|final_settlement|staff_advance|expense_claim|appraisal|job_|muster_|checkin|punch_|time_entry)/],
  ['Projects and service', /^(project|service_call)/],
  ['Document numbers (start again from 1)', /^doc_series$/],
  ['Attachments', /^attachment$/],
  ['Notes', /^document_note$/],
  ['Emails sent', /^mail_log$/],
]
export const areaOf = (t: string) => AREAS.find(([, re]) => re.test(t))?.[0] ?? 'Other records'

/** Names that look like a secret but are not one: the fingerprints of documents, and a limit. */
const NOT_SECRET = new Set(['content_hash', 'xml_hash', 'hash', 'monthly_token_cap'])
/** The rows of a backup without passwords, keys and tokens, for its download (1 Jan 2027). Done here, so backups taken earlier are covered too. */
export function withoutSecrets(data: Record<string, Record<string, unknown>[]>) {
  return Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.map(r =>
    Object.fromEntries(Object.entries(r).filter(([c]) => NOT_SECRET.has(c) || !SECRET_COLUMN.test(c))))]))
}

function ownerOnly(p: Principal) {
  if (p.roleId !== 'owner') throw forbidden('Only an Owner can reset the company.')
  if (!factoryResetEnabled()) throw new HttpError(404, 'Factory reset is not available on this server.', 'not_found')
}

export async function factoryResetRoutes(app: FastifyInstance) {
  const db = app.db

  /** Whether this server offers it, and for an Owner what a reset would clear (rows per area) and the backups kept. */
  app.get('/company/factory-reset', async req => {
    const p = me(req)
    const enabled = factoryResetEnabled()
    if (p.roleId !== 'owner' || !enabled) return { enabled: false }
    const token = sha256(req.cookies[SESSION_COOKIE] ?? '')
    return withCompany(db, p.companyId, async tx => {
      const counts = (await tx.query<{ c: Record<string, number> }>('SELECT factory_reset_preview($1) AS c', [token])).rows[0]!.c
      const areas: Record<string, number> = {}
      for (const [t, n] of Object.entries(counts)) areas[areaOf(t)] = (areas[areaOf(t)] ?? 0) + Number(n)
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]!.name
      const backups = (await tx.query<{ id: string; taken_at: Date; taken_by: string | null; by_name: string | null; rows: string }>(
        `SELECT b.id, b.taken_at, b.taken_by, u.name AS by_name,
                (SELECT coalesce(sum(v::bigint), 0) FROM jsonb_each_text(b.row_counts) AS e(k, v))::text AS rows
           FROM company_backup b LEFT JOIN app_user u ON u.company_id = b.company_id AND u.id = b.taken_by
          ORDER BY b.taken_at DESC LIMIT 20`)).rows
      return {
        enabled: true, company,
        total: Object.values(counts).reduce((s, n) => s + Number(n), 0),
        areas: Object.entries(areas).map(([area, rows]) => ({ area, rows })).sort((a, b) => b.rows - a.rows),
        tables: counts,
        keeps: ['Company profile and settings', 'Branches and warehouses', 'Users, roles and sign-ins', 'Chart of accounts and bank accounts',
          'Tax codes, currencies and the unit PCS', 'Standard countries, cities, titles and landed cost charges, and cost centres of the branches', 'E-invoicing, corporate tax and Tally settings', 'The audit trail'],
        backups: backups.map(b => ({ id: b.id, takenAt: b.taken_at, by: b.by_name ?? b.taken_by ?? '', rows: Number(b.rows) })),
      }
    })
  })

  /** The reset. Needs the Owner's password again and the company name typed exactly; a backup is kept first. */
  app.post('/company/factory-reset', async req => {
    const p = me(req)
    ownerOnly(p)
    const b = z.object({ password: z.string().min(1, 'Enter your password.').max(1024), confirmName: z.string().max(200) }).parse(req.body)
    const token = sha256(req.cookies[SESSION_COOKIE] ?? '')
    // the password first, in its own transaction, so a wrong one is recorded in the audit trail
    const ok = await withCompany(db, p.companyId, async tx => {
      const r = await tx.query<{ password_hash: string }>('SELECT password_hash FROM app_user WHERE company_id=$1 AND id=$2', [p.companyId, p.userId])
      const good = !!r.rows[0] && await verifyPassword(b.password, r.rows[0].password_hash)
      if (!good) await audit(tx, p, 'factory_reset_refused', 'company', p.companyId, null, { reason: 'wrong password' }, req.ip)
      return good
    })
    if (!ok) throw new HttpError(401, 'The password is not right.', 'bad_credentials')
    const backupId = `BK-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${randomUUID().slice(0, 6)}`
    try {
      const r = await withCompany(db, p.companyId, tx =>
        tx.query<{ r: { backupId: string; deleted: Record<string, number> } }>('SELECT factory_reset($1,$2,$3) AS r', [token, b.confirmName, backupId]))
      const deleted = r.rows[0]!.r.deleted
      return { ok: true, backupId, rows: Object.values(deleted).reduce((s, n) => s + Number(n), 0) }
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code === '22023') throw badRequest((e as Error).message)
      if (code === '42501') throw forbidden((e as Error).message)
      if (code === '55P03') throw new HttpError(409, 'The company is busy right now. Try the reset again in a minute.', 'conflict')
      throw e
    }
  })

  /** Download a backup as JSON (every row the company had, by table, without passwords and keys). Owner only. */
  app.get<{ Params: { id: string } }>('/company/backups/:id', async (req, reply) => {
    const p = me(req)
    if (p.roleId !== 'owner') throw forbidden('Only an Owner can download a backup.')
    const r = await withCompany(db, p.companyId, tx => tx.query<{ id: string; taken_at: Date; row_counts: unknown; data: Record<string, Record<string, unknown>[]> }>(
      'SELECT id, taken_at, row_counts, data FROM company_backup WHERE id=$1', [req.params.id]))
    const row = r.rows[0]
    if (!row) throw notFound('Backup')
    reply.header('content-type', 'application/json; charset=utf-8')
    reply.header('content-disposition', `attachment; filename="${p.companyId}-${row.id}.json"`)
    return JSON.stringify({ company: p.companyId, backup: row.id, takenAt: row.taken_at, rowCounts: row.row_counts, data: withoutSecrets(row.data) })
  })
}
