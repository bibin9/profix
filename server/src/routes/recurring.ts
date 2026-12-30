import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { submitting, type Submitting } from '../process/posting.js'
import { draftForApproval } from './postingDrafts.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, HttpError, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDec } from '../money.js'
import { today } from '../stock.js'
import { FxIn, fxCols, rateOn } from '../fx.js'
import { me } from '../app.js'
import { CostCentreIn, checkCostCentres } from '../docCostCentre.js'

/* Recurring transactions (Finance > Recurring). A profile makes an invoice, an expense bill or a journal on a schedule.
   Each run claims its scheduled date first (one row per date, so a double click or two people cannot make it twice),
   then posts the document through the same API call the screens use, with the caller's own session and permissions,
   then records the document. If the posting is refused, the claim is taken back and the profile stays as it was. */
export const FREQUENCIES = ['Weekly', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly'] as const
type Frequency = typeof FREQUENCIES[number]
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const addMonths = (iso: string, n: number) => {
  const [y, m, dd] = iso.split('-').map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`
}
/** The date after this one on the schedule; 31 Jan monthly gives 28 Feb (the screens use the same rule). */
export const nextDate = (iso: string, f: Frequency) => f === 'Weekly' ? addDays(iso, 7) : addMonths(iso, f === 'Monthly' ? 1 : f === 'Quarterly' ? 3 : f === 'Half-yearly' ? 6 : 12)
const amount = (field: string, dp = 2) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v === '' ? 0 : v, field, { min: 0, dp, max: '999999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})

const ProfileIn = z.object({
  name: z.string().trim().min(1, 'Give the profile a name, for example "Warehouse rent" or "AMC: Corniche Facilities".').max(120),
  kind: z.enum(['invoice', 'bill', 'journal']), frequency: z.enum(FREQUENCIES), start: dateStr, end: dateStr.nullish(), branchId: z.string().min(1, 'Choose the branch.'),
  memo: z.string().trim().max(300).default(''),
  customerId: z.string().optional(), lines: z.array(z.object({ sku: z.string().trim().toUpperCase().optional(), description: z.string().trim().max(1900), qty: amount('Quantity'), price: amount('Price', 4) })).max(50).optional(),
  supplierId: z.string().optional(), account: z.string().optional(), net: amount('Amount').optional(), supplierRef: z.string().trim().max(40).default(''),
  // client notes 17 Dec: a journal line may also name its customer or supplier, a tax code and its own narration
  journal: z.array(z.object({ account: z.string().trim().min(1), debit: amount('Debit').default(D(0)), credit: amount('Credit').default(D(0)),
    partyId: z.string().trim().max(60).nullish(), taxCode: z.string().trim().max(20).nullish(), narration: z.string().trim().max(300).nullish(), costCentre: CostCentreIn })).max(50).optional(),
  // a journal entered in a foreign currency: its amounts are in it, and each run takes the rate of its day (this rate when none is kept)
  fx: FxIn,
})
type ProfileInT = z.infer<typeof ProfileIn>

interface Row { id: string; no: string; name: string; kind: 'invoice' | 'bill' | 'journal'; frequency: Frequency; start: string; end: string | null; nextRun: string; status: 'Active' | 'Paused' | 'Ended'; branchId: string; memo: string
  customerId: string | null; supplierId: string | null; account: string | null; net: string | null; supplierRef: string; lines: { sku: string; description: string; qty: string; price: string }[] | null; journal: { account: string; debit: string; credit: string; partyId?: string; taxCode?: string; narration?: string; costCentre?: string }[] | null; version: number; createdBy: string | null; currency: string | null; fxRate: string | null }

async function read(tx: Tx, companyId: string, id?: string) {
  const ps = (await tx.query<Row>(
    `SELECT id, doc_no AS no, name, kind, frequency, to_char(start_date,'YYYY-MM-DD') AS start, to_char(end_date,'YYYY-MM-DD') AS "end", to_char(next_run,'YYYY-MM-DD') AS "nextRun", status, branch_id AS "branchId", memo,
            customer_id AS "customerId", supplier_id AS "supplierId", account, net, supplier_ref AS "supplierRef", lines, journal, version, created_by AS "createdBy", currency, fx_rate AS "fxRate"
       FROM recurring_profile WHERE company_id=$1 AND ($2::text IS NULL OR id=$2) ORDER BY doc_no`, [companyId, id ?? null])).rows
  if (!ps.length) return []
  const runs = (await tx.query<{ profileId: string; forDate: string; date: string; docId: string; docNo: string; total: string }>(
    `SELECT profile_id AS "profileId", to_char(for_date,'YYYY-MM-DD') AS "forDate", to_char(doc_date,'YYYY-MM-DD') AS date, doc_id AS "docId", doc_no AS "docNo", total
       FROM recurring_run WHERE company_id=$1 AND status='done' AND profile_id = ANY($2) ORDER BY for_date`, [companyId, ps.map(p => p.id)])).rows
  // made, and waiting for approval before they are posted (Workflow Studio 1B)
  const waits = (await tx.query<{ profileId: string; forDate: string; draftId: string; draftNo: string }>(
    `SELECT r.profile_id AS "profileId", to_char(r.for_date,'YYYY-MM-DD') AS "forDate", r.draft_id AS "draftId", d.draft_no AS "draftNo" FROM recurring_run r JOIN posting_draft d ON d.company_id=r.company_id AND d.id=r.draft_id
      WHERE r.company_id=$1 AND r.status='waiting' AND r.profile_id = ANY($2) ORDER BY r.for_date`, [companyId, ps.map(p => p.id)])).rows
  return ps.map(p => ({ ...p, waiting: waits.filter(w => w.profileId === p.id).map(({ profileId: _p, ...w }) => w), created: runs.filter(r => r.profileId === p.id).map(r => ({ forDate: r.forDate, date: r.date, docId: r.docId, docNo: r.docNo, total: r.total })) }))
}

/** Check a profile against the books: the party, items, accounts and branch exist and the user may use them. */
async function check(tx: Tx, p: Principal, b: ProfileInT): Promise<{ lines?: NonNullable<ProfileInT['lines']>; journal?: NonNullable<ProfileInT['journal']>; fx?: [string | null, string | null] }> {
  if (b.end && b.end < b.start) throw badRequest('The end date is before the first date.')
  requireBranch(p, b.branchId)
  if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
  const party = async (id: string | undefined, kind: 'customer' | 'supplier') => {
    const r = id ? (await tx.query<{ active: boolean; name: string }>('SELECT active, name FROM party WHERE company_id=$1 AND id=$2 AND kind=$3', [p.companyId, id, kind])).rows[0] : undefined
    if (!r) throw badRequest(`Choose the ${kind}.`)
    if (!r.active) throw badRequest(`${r.name} is inactive.`)
  }
  if (b.kind === 'invoice') {
    await party(b.customerId, 'customer')
    const ls = (b.lines ?? []).filter(l => l.description || l.price.gt(0) || l.sku)
    if (!ls.length) throw badRequest('Add at least one line to bill.')
    for (const l of ls) {
      if (!l.description) throw badRequest('Each line needs a description.')
      if (!l.sku) throw badRequest(`"${l.description}": choose the item or service it is billed as.`)
      if (!(l.qty.gt(0) && l.price.gt(0))) throw badRequest(`"${l.description}": enter a quantity and a price above zero.`)
      const it = (await tx.query<{ active: boolean; has_variants: boolean }>('SELECT active, has_variants FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, l.sku])).rows[0]
      if (!it) throw notFound(`Item ${l.sku}`)
      if (!it.active) throw badRequest(`${l.sku} is inactive.`)
      if (it.has_variants) throw badRequest(`${l.sku} is a variant template. Choose one of its variants.`)
    }
    return { lines: ls }
  }
  if (b.kind === 'bill') {
    await party(b.supplierId, 'supplier')
    const a = b.account ? (await tx.query<{ type: string; active: boolean; purpose: string | null; bank: boolean }>('SELECT type, active, purpose, bank FROM account WHERE company_id=$1 AND code=$2', [p.companyId, b.account])).rows[0] : undefined
    if (!a || !a.active) throw badRequest('Choose the expense account.')
    if (a.purpose || a.bank || !['Expense', 'Asset'].includes(a.type)) throw badRequest(`Account ${b.account} cannot be used on a bill. Choose an expense or asset account.`)
    if (!b.net?.gt(0)) throw badRequest('Enter the amount before VAT.')
    return {}
  }
  const ls = (b.journal ?? []).filter(l => l.debit.gt(0) || l.credit.gt(0))
  if (ls.length < 2) throw badRequest('A journal needs at least two lines.')
  for (const l of ls) {
    if (l.debit.gt(0) && l.credit.gt(0)) throw badRequest(`Account ${l.account}: a line is a debit or a credit, not both.`)
    const a = (await tx.query<{ active: boolean }>('SELECT active FROM account WHERE company_id=$1 AND code=$2', [p.companyId, l.account])).rows[0]
    if (!a || !a.active) throw badRequest(`Unknown account ${l.account}.`)
  }
  // a line with a tax code adds its VAT on its own side, as the journal posting does
  let dr = D(0), cr = D(0)
  for (const l of ls) {
    const rate = l.taxCode ? (await tx.query<{ rate: string }>('SELECT rate FROM tax_code WHERE company_id=$1 AND code=$2 AND active', [p.companyId, l.taxCode])).rows[0]?.rate : '0'
    if (rate == null) throw badRequest(`Unknown tax code ${l.taxCode}.`)
    const vat = D(l.debit.plus(l.credit).mul(rate).div(100).toFixed(2))
    if (l.debit.gt(0)) dr = dr.plus(l.debit).plus(vat); else cr = cr.plus(l.credit).plus(vat)
  }
  if (!dr.eq(cr)) throw badRequest(`Debits (${dr.toFixed(2)}) and credits (${cr.toFixed(2)}) must be equal.`)
  await checkCostCentres(tx, p.companyId, { lines: ls })
  return { journal: ls, fx: await fxCols(tx, p.companyId, b.fx) }
}

const cols = (b: ProfileInT, c: Awaited<ReturnType<typeof check>>) => ({
  customer_id: b.kind === 'invoice' ? b.customerId! : null,
  lines: b.kind === 'invoice' ? JSON.stringify(c.lines!.map(l => ({ sku: l.sku, description: l.description, qty: l.qty.toFixed(), price: l.price.toFixed(4) }))) : null,
  supplier_id: b.kind === 'bill' ? b.supplierId! : null, account: b.kind === 'bill' ? b.account! : null, net: b.kind === 'bill' ? b.net!.toFixed(2) : null, supplier_ref: b.kind === 'bill' ? b.supplierRef : '',
  journal: b.kind === 'journal' ? JSON.stringify(c.journal!.map(l => ({ account: l.account, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2), ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.taxCode ? { taxCode: l.taxCode } : {}), ...(l.narration ? { narration: l.narration } : {}), ...(l.costCentre ? { costCentre: l.costCentre } : {}) }))) : null,
})

/**
 * Workflow Studio 1B: a recurring document that waits for approval keeps its date, so it is not made twice. Its draft posted, the
 * date is done; its draft deleted, the date is given back as if it had not been run (unless a later one was made since: then it
 * is left out, as Skip does).
 */
export async function recurringDraftPosted(tx: Tx, p: Principal, draftId: string, d: { doc_type: string; form: unknown }, doc: { id: string | null; no: string | null }, body: unknown) {
  if (!(d.form as { recurring?: unknown } | null)?.recurring) return
  const b = (body ?? {}) as { sourceId?: string; total?: string }
  const r = (await tx.query<{ profile_id: string; for_date: string }>(`UPDATE recurring_run SET status='done', doc_id=$3, doc_no=$4, total=$5 WHERE company_id=$1 AND draft_id=$2 AND status='waiting' RETURNING profile_id, to_char(for_date,'YYYY-MM-DD') AS for_date`,
    [p.companyId, draftId, (d.doc_type === 'journal' ? b.sourceId : null) ?? doc.id ?? '', doc.no ?? '', String(b.total ?? '0')])).rows[0]
  if (r) await audit(tx, p, 'run', 'recurring_profile', r.profile_id, null, { forDate: r.for_date, docNo: doc.no, total: b.total, approved: true })
}
export async function recurringDraftDeleted(tx: Tx, p: Principal, draftId: string, ip?: string) {
  const r = (await tx.query<{ profile_id: string; for_date: string }>(`DELETE FROM recurring_run WHERE company_id=$1 AND draft_id=$2 AND status='waiting' RETURNING profile_id, to_char(for_date,'YYYY-MM-DD') AS for_date`, [p.companyId, draftId])).rows[0]
  if (!r) return
  const x = (await tx.query<{ next: string; frequency: Frequency; status: string }>(`SELECT to_char(next_run,'YYYY-MM-DD') AS next, frequency, status FROM recurring_profile WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, r.profile_id])).rows[0]
  const back = !!x && x.next === nextDate(r.for_date, x.frequency)
  // an ended profile that ended with this very date runs it again; one that was stopped by hand stays stopped
  if (back) await tx.query(`UPDATE recurring_profile SET next_run=$3, status=CASE WHEN status='Ended' AND end_date IS NOT NULL AND next_run > end_date THEN 'Active' ELSE status END, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, r.profile_id, r.for_date])
  await audit(tx, p, back ? 'run_undone' : 'skip', 'recurring_profile', r.profile_id, { forDate: r.for_date, waiting: true }, { nextRun: back ? r.for_date : x?.next }, ip)
}

export async function recurringRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/recurring', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => (await read(tx, p.companyId)).filter(x => canBranch(p, x.branchId)))
  })

  app.post('/recurring', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = ProfileIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await check(tx, p, b)
      const id = randomUUID()
      const no = await nextDocNo(tx, p.companyId, 'RP', b.start)
      const v = cols(b, c)
      await tx.query(`INSERT INTO recurring_profile (company_id, id, doc_no, name, kind, frequency, start_date, end_date, next_run, branch_id, memo, customer_id, lines, supplier_id, account, net, supplier_ref, journal, created_by, currency, fx_rate)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$7,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
        [p.companyId, id, no, b.name, b.kind, b.frequency, b.start, b.end ?? null, b.branchId, b.memo, v.customer_id, v.lines, v.supplier_id, v.account, v.net, v.supplier_ref, v.journal, p.userId, ...(c.fx ?? [null, null])])
      await audit(tx, p, 'create', 'recurring_profile', id, null, { no, name: b.name, kind: b.kind, frequency: b.frequency, start: b.start, end: b.end ?? null }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  app.put('/recurring/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = ProfileIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const x = (await tx.query<{ kind: string; start_date: string; next_run: string; status: string; branch_id: string; end_date: string | null }>(
        `SELECT kind, start_date::text, next_run::text, status, branch_id, end_date::text FROM recurring_profile WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!x || !canBranch(p, x.branch_id)) throw notFound('Profile')
      if (x.kind !== b.kind) throw badRequest('The type cannot change after the profile is saved. Make a new profile instead.')
      const c = await check(tx, p, b)
      const made = Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM recurring_run WHERE company_id=$1 AND profile_id=$2', [p.companyId, id])).rows[0]!.n)
      // the first date moves the schedule only while nothing was made from it
      const nextRun = x.start_date !== b.start && !made ? b.start : x.next_run
      const status = x.status === 'Ended' && (!b.end || nextRun <= b.end) ? 'Active' : x.status
      const v = cols(b, c)
      await tx.query(`UPDATE recurring_profile SET name=$3, frequency=$4, start_date=$5, end_date=$6, next_run=$7, status=$8, branch_id=$9, memo=$10, customer_id=$11, lines=$12, supplier_id=$13, account=$14, net=$15, supplier_ref=$16, journal=$17,
                       currency=CASE WHEN $18 THEN $19 ELSE currency END, fx_rate=CASE WHEN $18 THEN $20::numeric ELSE fx_rate END, version=version+1
                       WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, b.name, b.frequency, b.start, b.end ?? null, nextRun, status, b.branchId, b.memo, v.customer_id, v.lines, v.supplier_id, v.account, v.net, v.supplier_ref, v.journal, b.fx !== undefined, ...(c.fx ?? [null, null])])
      await audit(tx, p, 'update', 'recurring_profile', id, { start: x.start_date, end: x.end_date, status: x.status }, { name: b.name, frequency: b.frequency, start: b.start, end: b.end ?? null, nextRun, status }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  /** Pause, resume or stop for good. */
  app.post('/recurring/:id/status', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ status: z.enum(['Active', 'Paused', 'Ended']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const x = (await tx.query<{ no: string; status: string; branch_id: string; next_run: string; end_date: string | null }>(
        'SELECT doc_no AS no, status, branch_id, next_run::text, end_date::text FROM recurring_profile WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!x || !canBranch(p, x.branch_id)) throw notFound('Profile')
      if (x.status === b.status) throw conflict(`${x.no} is already ${b.status.toLowerCase()}.`)
      if (x.status === 'Ended' && b.status === 'Active' && x.end_date && x.next_run > x.end_date) throw conflict('The end date has passed. Change the end date first.')
      await tx.query('UPDATE recurring_profile SET status=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.status])
      await audit(tx, p, 'status', 'recurring_profile', id, { status: x.status }, { status: b.status }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  /** Skip the next date without making anything. */
  app.post('/recurring/:id/skip', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const x = (await tx.query<{ no: string; status: string; branch_id: string; next_run: string; end_date: string | null; frequency: Frequency }>(
        'SELECT doc_no AS no, status, branch_id, next_run::text, end_date::text, frequency FROM recurring_profile WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!x || !canBranch(p, x.branch_id)) throw notFound('Profile')
      if (x.status === 'Ended') throw conflict(`${x.no} has ended.`)
      const next = nextDate(x.next_run, x.frequency)
      const status = x.end_date && next > x.end_date ? 'Ended' : x.status
      await tx.query('UPDATE recurring_profile SET next_run=$3, status=$4, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, next, status])
      await audit(tx, p, 'skip', 'recurring_profile', id, { nextRun: x.next_run }, { nextRun: next, status }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })

  /** Claim the next date of a profile, post its document as the caller, then record it (or give the claim back). */
  const runOne = async (req: FastifyRequest, p: Principal, id: string, mode: 'due' | 'now') => {
    const on = today()
    const claim = await withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM recurring_profile WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const cur = (await read(tx, p.companyId, id))[0]
      if (!cur || !canBranch(p, cur.branchId)) throw notFound('Profile')
      if (cur.status !== 'Active') { if (mode === 'now') throw conflict(`${cur.no} is ${cur.status.toLowerCase()}. Resume it first.`); return null }
      if (mode === 'due' && (cur.nextRun > on || (cur.end && cur.nextRun > cur.end))) return null
      const docDate = cur.nextRun > on ? on : cur.nextRun
      try {
        await tx.query(`INSERT INTO recurring_run (company_id, profile_id, for_date, doc_date, created_by) VALUES ($1,$2,$3,$4,$5)`, [p.companyId, id, cur.nextRun, docDate, p.userId])
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw conflict(`${cur.no} already made a document for ${cur.nextRun}.`)
        throw e
      }
      const next = nextDate(cur.nextRun, cur.frequency)
      const status = cur.end && next > cur.end ? 'Ended' : 'Active'
      await tx.query('UPDATE recurring_profile SET next_run=$3, status=$4, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, next, status])
      return { x: cur, forDate: cur.nextRun, docDate, next, status }
    })
    if (!claim) return null
    const { x, forDate, docDate } = claim
    const period = forDate.slice(0, 7)
    let call: { url: string; payload: object }
    if (x.kind === 'invoice') {
      const wh = await withCompany(db, p.companyId, async tx => (await tx.query<{ id: string }>('SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY code LIMIT 1', [p.companyId, x.branchId])).rows[0]?.id)
      call = { url: '/api/sales-invoices', payload: { customerId: x.customerId, wh: wh ?? 'none', date: docDate, customerRef: `${x.no}/${period}`, notes: x.memo || x.name,
        lines: (x.lines ?? []).map(l => ({ sku: l.sku, description: `${l.description} (${period})`, qty: l.qty, unitPrice: l.price })) } }
    } else if (x.kind === 'bill') {
      const ref = `${x.supplierRef || x.no}/${period}${x.frequency === 'Weekly' ? `-${forDate.slice(8)}` : ''}`
      call = { url: '/api/purchase-bills', payload: { supplierId: x.supplierId, supplierInvoiceNo: ref, date: docDate, branchId: x.branchId, notes: `${x.name} (${period})`,
        lines: [{ account: x.account, description: `${x.name} (${period})`, qty: 1, unitPrice: x.net }] } }
    } else {
      // in its own currency, at the rate of the day it is made for
      const rate = x.currency ? (await withCompany(db, p.companyId, tx => rateOn(tx, p.companyId, x.currency!, docDate)))?.rate.toFixed(6) ?? x.fxRate : null
      call = { url: '/api/journals', payload: { ...(x.currency && rate ? { fx: { currency: x.currency, rate } } : {}), date: docDate, branchId: x.branchId, narration: `${x.memo || x.name} (${period})`, lines: (x.journal ?? []).map(l => ({ account: l.account, debit: l.debit, credit: l.credit, ...(l.partyId ? { partyId: l.partyId } : {}), ...(l.taxCode ? { taxCode: l.taxCode } : {}), ...(l.narration ? { narration: l.narration } : {}), ...(l.costCentre ? { costCentre: l.costCentre } : {}) })) } }
    }
    const s: Submitting = {}
    const r = await submitting.run(s, async () => await app.inject({ method: 'POST', url: call.url, payload: call.payload, headers: { cookie: req.headers.cookie ?? '', 'content-type': 'application/json' } }))
    const body = r.json() as { id?: string; sourceId?: string; docNo?: string; total?: string; message?: string }
    // a rule of Process Setup holds it: it waits as a draft, sent for approval, and its date stays used so it is made only once
    if (r.statusCode !== 200 && s.held) {
      const held = s.held
      return withCompany(db, p.companyId, async tx => {
        const d = await draftForApproval(tx, p, { docType: x.kind, path: call.url.replace(/^\/api/, ''), payload: call.payload as Record<string, unknown>, text: `${x.no} · ${x.name} (${period})`, form: { recurring: x.id } }, held, req.ip)
        await tx.query(`UPDATE recurring_run SET status='waiting', draft_id=$4, total=$5 WHERE company_id=$1 AND profile_id=$2 AND for_date=$3`, [p.companyId, id, forDate, d.id, held.amount])
        await audit(tx, p, 'run', 'recurring_profile', id, null, { forDate, docDate, draftNo: d.draftNo, waiting: true, total: held.amount }, req.ip)
        return { profile: x.no, forDate, date: docDate, docId: d.id, docNo: d.draftNo, total: held.amount, waiting: d.message }
      })
    }
    if (r.statusCode !== 200) {
      // refused (closed period, credit limit, no permission …): give the date back, as if it had not been run
      await withCompany(db, p.companyId, async tx => {
        await tx.query(`DELETE FROM recurring_run WHERE company_id=$1 AND profile_id=$2 AND for_date=$3 AND status='pending'`, [p.companyId, id, forDate])
        await tx.query('UPDATE recurring_profile SET next_run=$3, status=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND next_run=$5', [p.companyId, id, forDate, x.status, claim.next])
      })
      throw new HttpError(r.statusCode >= 500 ? 500 : r.statusCode, `${x.no} for ${forDate}: ${body.message ?? 'the document could not be posted.'}`)
    }
    // a journal's total is the one it posted, with any VAT on its lines (client notes 17 Dec)
    const total = x.kind === 'journal' ? (body.total ?? (x.journal ?? []).reduce((s, l) => s.plus(l.debit), D(0)).toFixed(2)) : String(body.total ?? '0')
    const docId = x.kind === 'journal' ? (body.sourceId ?? body.id ?? '') : (body.id ?? '')
    await withCompany(db, p.companyId, async tx => {
      await tx.query(`UPDATE recurring_run SET status='done', doc_id=$4, doc_no=$5, total=$6 WHERE company_id=$1 AND profile_id=$2 AND for_date=$3`, [p.companyId, id, forDate, docId, body.docNo ?? '', total])
      await audit(tx, p, 'run', 'recurring_profile', id, null, { forDate, docDate, docNo: body.docNo, total }, req.ip)
    })
    return { profile: x.no, forDate, date: docDate, docId, docNo: body.docNo ?? '', total }
  }

  /** Make what is due on one profile (every date up to today), or the next one now, ahead of its date. */
  app.post('/recurring/:id/run', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    const b = z.object({ mode: z.enum(['due', 'now']).default('due') }).parse(req.body ?? {})
    const made = []
    if (b.mode === 'now') made.push((await runOne(req, p, id, 'now'))!)
    else for (let i = 0; i < 60; i++) { const r = await runOne(req, p, id, 'due'); if (!r) break; made.push(r) }
    if (!made.length) throw conflict('Nothing is due on this profile yet.')
    return { made }
  })

  /** Make everything due today across the profiles the user may see, oldest first. */
  app.post('/recurring/run-due', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const ids = await withCompany(db, p.companyId, async tx => (await tx.query<{ id: string; branch_id: string }>(
      `SELECT id, branch_id FROM recurring_profile WHERE company_id=$1 AND status='Active' AND next_run <= $2 AND (end_date IS NULL OR next_run <= end_date) ORDER BY next_run, doc_no`, [p.companyId, today()])).rows.filter(r => canBranch(p, r.branch_id)).map(r => r.id))
    const made = []
    for (const id of ids) for (let i = 0; i < 60; i++) { const r = await runOne(req, p, id, 'due'); if (!r) break; made.push(r) }
    if (!made.length) throw conflict('Nothing is due today.')
    return { made }
  })
}
