import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, notFound, badRequest, conflict, forbidden, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { oneRowPerAdvance } from '../statement.js'
import { D, Decimal } from '../money.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { depreciationDue } from './assets.js'
import { amortizationDue } from './amortization.js'

/* Functionality list, item 4: statements of account and monthly ageing from the server's books, payment reminders
   (dunning) with account stop, and period close (books closed through a day, enforced by the database). */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const monthEnd = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10)
const n2 = (d: Decimal) => d.toDecimalPlaces(2).toFixed(2)
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches

/** Statements: Finance for both, Sales for customers. */
function requireStatements(p: Principal, kind: 'customer' | 'supplier') {
  if (can(p, 'finance', 'view')) return
  if (kind === 'customer' && can(p, 'sales', 'create')) return
  throw forbidden('Your role cannot see statements of account.')
}
const PURPOSES = { customer: ['ar', 'customer_advance'], supplier: ['ap', 'supplier_advance'] }

/** Open invoices (customers) or bills (suppliers) with what is still owed, in the user's branches. */
async function openDocs(tx: Tx, p: Principal, kind: 'customer' | 'supplier', partyId: string | null, asOf: string) {
  return (await tx.query<{ id: string; docNo: string; partyId: string; date: string; due: string; balance: string }>(kind === 'customer'
    ? `SELECT v.id, v.doc_no AS "docNo", v.customer_id AS "partyId", to_char(v.doc_date,'YYYY-MM-DD') AS date, to_char(v.due_date,'YYYY-MM-DD') AS due, v.total - v.paid - v.credited AS balance
         FROM sales_invoice v WHERE v.company_id=$1 AND v.total - v.paid - v.credited > 0.005 AND v.doc_date <= $2 AND ($3::text IS NULL OR v.customer_id=$3) AND ($4::text[] IS NULL OR v.branch_id = ANY($4))
        ORDER BY v.due_date, v.doc_no`
    : `SELECT b.id, b.doc_no AS "docNo", b.supplier_id AS "partyId", to_char(b.doc_date,'YYYY-MM-DD') AS date, to_char(b.due_date,'YYYY-MM-DD') AS due, b.total - b.paid AS balance
         FROM purchase_bill b WHERE b.company_id=$1 AND b.total - b.paid > 0.005 AND b.doc_date <= $2 AND ($3::text IS NULL OR b.supplier_id=$3) AND ($4::text[] IS NULL OR b.branch_id = ANY($4))
        ORDER BY b.due_date, b.doc_no`, [p.companyId, asOf, partyId, branchesOf(p)])).rows
}
async function pdcHeld(tx: Tx, p: Principal, kind: 'customer' | 'supplier') {
  return new Map((await tx.query<{ party_id: string; amount: string }>(
    `SELECT party_id, sum(amount) AS amount FROM pdc WHERE company_id=$1 AND direction=$2 AND status IN ('In hand','Deposited','Issued') AND ($3::text[] IS NULL OR branch_id = ANY($3)) GROUP BY party_id`,
    [p.companyId, kind === 'customer' ? 'in' : 'out', branchesOf(p)])).rows.map(r => [r.party_id, D(r.amount)]))
}

/* ---- reminders -------------------------------------------------------------------------------------------- */
export const REMINDER_LEVELS = [{ level: 1, name: 'Friendly reminder', from: 1 }, { level: 2, name: 'Firm reminder', from: 30 }, { level: 3, name: 'Final notice', from: 60 }] as const
export const REMINDER_GAP = 7
const levelForDays = (days: number) => (days >= 60 ? 3 : days >= 30 ? 2 : 1)

async function dunning(tx: Tx, p: Principal, on: string) {
  const docs = (await openDocs(tx, p, 'customer', null, on)).filter(x => x.due < on)
  const custs = (await tx.query<{ id: string; name: string; contact: string; email: string; phone: string; on_stop: boolean; credit_days: number }>(
    `SELECT id, name, contact, email, phone, on_stop, credit_days FROM party WHERE company_id=$1 AND kind='customer' AND (on_stop OR id = ANY($2))`, [p.companyId, [...new Set(docs.map(x => x.partyId))]])).rows
  const sent = (await tx.query<{ id: string; docNo: string; date: string; customerId: string; level: number; channel: string; invoiceIds: string[]; amount: string; stop: boolean }>(
    `SELECT id, doc_no AS "docNo", to_char(doc_date,'YYYY-MM-DD') AS date, customer_id AS "customerId", level, channel, invoice_ids AS "invoiceIds", amount, stop
       FROM payment_reminder WHERE company_id=$1 ORDER BY doc_date, doc_no`, [p.companyId])).rows
  return custs.map(c => {
    const invoices = docs.filter(x => x.partyId === c.id).map(x => ({ id: x.id, docNo: x.docNo, date: x.date, due: x.due, days: daysBetween(x.due, on), balance: x.balance })).sort((a, b) => b.days - a.days)
    const ids = new Set(invoices.map(x => x.id))
    // only reminders about invoices still unpaid count: once those are paid, the steps start again
    const mine = sent.filter(r => r.customerId === c.id && r.invoiceIds.some(id => ids.has(id)))
    const last = mine[mine.length - 1]
    const oldest = invoices[0]?.days ?? 0
    const next = !invoices.length || (last && last.level >= 3) ? null : Math.min(3, Math.max(levelForDays(oldest), (last?.level ?? 0) + 1))
    const from = last ? addDays(last.date, REMINDER_GAP) : on
    const due = next !== null && from <= on
    const actions = !can(p, 'finance', 'post') ? [] : [...(due ? ['send'] : []), ...(c.on_stop ? ['lift'] : [])]
    return { customerId: c.id, name: c.name, contact: c.contact, email: c.email, phone: c.phone, onStop: c.on_stop, invoices, amount: n2(invoices.reduce((s, x) => s.plus(x.balance), D(0))),
      oldest, last: last ?? null, sent: mine.length, next, from, due, actions }
  }).filter(r => r.invoices.length || r.onStop).sort((a, b) => Number(b.due) - Number(a.due) || b.oldest - a.oldest)
}

/** The next reminder of a customer, when it may go today. */
export async function dueReminder(tx: Tx, p: Principal, customerId: string, o: { stop: boolean; on: string }) {
  const row = (await dunning(tx, p, o.on)).find(r => r.customerId === customerId)
  if (!row || !row.invoices.length) throw conflict('Nothing is overdue for this customer.')
  if (!row.next) throw conflict(`The final notice has already gone to ${row.name}. Call them, or pass the account to collections.`)
  if (!row.due) throw conflict(`The last reminder went on ${row.last!.date}. Wait until ${row.from} before sending the next one.`)
  if (o.stop && row.next !== 3) throw badRequest('Only a final notice can put an account on stop.')
  return { ...row, next: row.next }
}
export async function sendReminder(tx: Tx, p: Principal, customerId: string, o: { channel: string; stop: boolean; on: string }, ip?: string) {
  await tx.query('SELECT 1 FROM party WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, customerId])
  const row = await dueReminder(tx, p, customerId, o)
  const id = randomUUID()
  const docNo = await nextDocNo(tx, p.companyId, 'REM', o.on)
  await tx.query(`INSERT INTO payment_reminder (company_id, id, doc_no, doc_date, customer_id, level, channel, invoice_ids, amount, stop, sent_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [p.companyId, id, docNo, o.on, customerId, row.next, o.channel, row.invoices.map(x => x.id), row.amount, o.stop, p.userId])
  await audit(tx, p, 'remind', 'party', customerId, null, { docNo, level: row.next, channel: o.channel, amount: row.amount }, ip)
  if (o.stop) {
    await tx.query('UPDATE party SET on_stop=true WHERE company_id=$1 AND id=$2', [p.companyId, customerId])
    await audit(tx, p, 'stop', 'party', customerId, { onStop: false }, { onStop: true, reason: `Final notice ${docNo}` }, ip)
  }
  return { docNo, level: row.next, name: row.name, amount: row.amount }
}

/* ---- period close ----------------------------------------------------------------------------------------- */
function quartersEnded(from: string, through: string) {
  const out: { id: string; label: string; from: string; to: string }[] = []
  let y = Number(from.slice(0, 4)), q = Math.floor((Number(from.slice(5, 7)) - 1) / 3)
  for (;;) {
    const start = `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`, end = monthEnd(`${y}-${String(q * 3 + 3).padStart(2, '0')}`)
    if (end > through) break
    out.push({ id: `${y}Q${q + 1}`, label: `Q${q + 1} ${y}`, from: start, to: end })
    q++; if (q === 4) { q = 0; y++ }
  }
  return out
}
/** The whole months being closed: after the last close, at most a year back; the last one only when the books were never closed. */
function monthsToClose(closed: string | null, through: string) {
  const out: string[] = []
  let m = through === monthEnd(through.slice(0, 7)) ? through.slice(0, 7) : addDays(`${through.slice(0, 7)}-01`, -1).slice(0, 7)
  while (out.length < 12 && (!closed || monthEnd(m) > closed)) { out.unshift(m); if (!closed) break; m = addDays(`${m}-01`, -1).slice(0, 7) }
  return out
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
const dmy = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
/** The month-end jobs that are easy to forget (acceptance test 25 Dec, QAF-007). They warn and never stop the close. */
async function monthEndJobs(tx: Tx, companyId: string, through: string) {
  const closed = (await tx.query<{ d: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS d FROM company WHERE id=$1`, [companyId])).rows[0]?.d ?? null
  const months = monthsToClose(closed, through)
  const list = (due: { month: string }[]) => `Not posted for ${due.map(x => monthName(x.month)).join(', ')}`
  const dep = await depreciationDue(tx, companyId, months), amo = await amortizationDue(tx, companyId, months)
  const rec = (await tx.query<{ no: string }>(`SELECT doc_no AS no FROM recurring_profile WHERE company_id=$1 AND status='Active' AND next_run <= $2 AND (end_date IS NULL OR next_run <= end_date) ORDER BY next_run, doc_no`, [companyId, through])).rows
  // open invoices and bills in another currency whose rate moved since they were booked, or that have no rate at all
  const fx = (await tx.query<{ currency: string; rate: string | null }>(
    `SELECT d.currency, (SELECT r.rate FROM fx_rate r WHERE r.company_id=$1 AND r.currency=d.currency AND r.rate_date <= $2 ORDER BY r.rate_date DESC LIMIT 1) AS rate
       FROM (SELECT currency, fx_rate FROM sales_invoice WHERE company_id=$1 AND currency IS NOT NULL AND doc_date <= $2 AND total - paid - credited > 0
             UNION SELECT currency, fx_rate FROM purchase_bill WHERE company_id=$1 AND currency IS NOT NULL AND doc_date <= $2 AND total - paid > 0) d
      WHERE (SELECT r.rate FROM fx_rate r WHERE r.company_id=$1 AND r.currency=d.currency AND r.rate_date <= $2 ORDER BY r.rate_date DESC LIMIT 1) IS DISTINCT FROM d.fx_rate`, [companyId, through])).rows
  const revalued = !!(await tx.query(`SELECT 1 FROM journal j WHERE j.company_id=$1 AND j.source_type='fx_revaluation' AND j.journal_date=$2
                                         AND NOT EXISTS (SELECT 1 FROM fx_revaluation_cancel c WHERE c.company_id=j.company_id AND c.run_id=j.source_id) LIMIT 1`, [companyId, through])).rowCount
  const open = [...new Set(fx.map(x => x.currency))].sort(), noRate = [...new Set(fx.filter(x => x.rate === null).map(x => x.currency))].sort()
  return [
    { id: 'depreciation', label: 'Depreciation posted', ok: !dep.length, soft: true, detail: dep.length ? list(dep) : 'All posted', go: ['finance', 'assets'] },
    { id: 'prepaid', label: 'Prepaid costs charged to their months', ok: !amo.length, soft: true, detail: amo.length ? list(amo) : 'All posted', go: ['finance', 'amortization'] },
    { id: 'recurring', label: 'Repeating entries made', ok: !rec.length, soft: true, detail: rec.length ? `${rec.slice(0, 5).map(r => r.no).join(', ')}${rec.length > 5 ? ` and ${rec.length - 5} more` : ''} due by ${dmy(through)}` : 'None waiting', go: ['finance', 'recurring'] },
    { id: 'revaluation', label: 'Open foreign balances revalued', ok: !open.length || (revalued && !noRate.length), soft: true,
      detail: noRate.length ? `No exchange rate for ${noRate.join(', ')}` : open.length && !revalued ? `${open.join(', ')} not revalued on ${dmy(through)}` : 'Nothing to revalue', go: ['finance', 'fx-revaluation'] },
  ]
}
async function closeChecks(tx: Tx, companyId: string, through: string) {
  const banks = (await tx.query<{ code: string; name: string; statement_date: string | null }>(
    `SELECT a.code, a.name, to_char(r.statement_date,'YYYY-MM-DD') AS statement_date FROM account a LEFT JOIN bank_rec r ON r.company_id=a.company_id AND r.account=a.code
      WHERE a.company_id=$1 AND a.bank AND a.active AND EXISTS (SELECT 1 FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
                                                                 WHERE l.company_id=a.company_id AND l.account=a.code AND j.journal_date <= $2) ORDER BY a.code`, [companyId, through])).rows
  const behind = banks.filter(b => !b.statement_date || b.statement_date < through)
  const first = (await tx.query<{ d: string | null }>(`SELECT to_char(min(doc_date),'YYYY-MM-DD') AS d FROM sales_invoice WHERE company_id=$1 AND NOT opening`, [companyId])).rows[0]?.d
  const filed = new Set((await tx.query<{ period_id: string }>('SELECT period_id FROM vat_return WHERE company_id=$1', [companyId])).rows.map(r => r.period_id))
  const vatOpen = first ? quartersEnded(first, through).filter(q => !filed.has(q.id)) : []
  const grni = Number((await tx.query<{ n: string }>(
    `SELECT count(DISTINCT o.id) AS n FROM purchase_order o JOIN purchase_order_line l ON l.company_id=o.company_id AND l.po_id=o.id
      WHERE o.company_id=$1 AND l.received_qty > l.billed_qty - l.transit_qty + l.return_unbilled_qty
        AND EXISTS (SELECT 1 FROM goods_receipt_order r WHERE r.company_id=o.company_id AND r.po_id=o.id AND r.doc_date <= $2)`, [companyId, through])).rows[0]!.n)
  const drafts = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM transfer WHERE company_id=$1 AND status='draft' AND doc_date <= $2`, [companyId, through])).rows[0]!.n)
  return [
    { id: 'bank', label: 'Bank statements reconciled to the period end', ok: !behind.length, soft: false,
      detail: behind.length ? behind.map(b => `${b.name}: ${b.statement_date ? `statement to ${dmy(b.statement_date)}` : 'no statement entered'}`).join('; ') : 'All reconciled', go: ['finance', 'bank'] },
    { id: 'vat', label: 'VAT returns filed for quarters that ended', ok: !vatOpen.length, soft: false, detail: vatOpen.length ? `${vatOpen.map(q => q.label).join(', ')} not filed` : 'All filed', go: ['finance', 'vat'] },
    { id: 'grni', label: 'Goods received have their supplier bills', ok: grni === 0, soft: true, detail: grni ? `${grni} orders with goods received but not billed (accrued as goods received not invoiced)` : 'All billed', go: ['procurement', 'receipts'] },
    { id: 'drafts', label: 'No draft transfers left in the period', ok: drafts === 0, soft: true, detail: drafts ? `${drafts} drafts` : 'None', go: ['inventory', 'transfers'] },
    ...await monthEndJobs(tx, companyId, through),
  ]
}

export async function closingRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---- statements of account ---- */
  /** Everyone with a balance: what is open and what is overdue, from the ledger and the open documents. */
  app.get('/statements', async req => {
    const p = me(req)
    const q = z.object({ kind: z.enum(['customer', 'supplier']).default('customer') }).parse(req.query)
    requireStatements(p, q.kind)
    const t = today()
    return withCompany(db, p.companyId, async tx => {
      const sign = q.kind === 'customer' ? 1 : -1
      const bal = (await tx.query<{ party_id: string; name: string; bal: string }>(
        `SELECT l.party_id, pa.name, sum(l.debit - l.credit) AS bal FROM journal_line l JOIN account a ON a.company_id=l.company_id AND a.code=l.account
           JOIN party pa ON pa.company_id=l.company_id AND pa.id=l.party_id
          WHERE l.company_id=$1 AND a.purpose = ANY($2) AND pa.kind=$3 AND ($4::text[] IS NULL OR l.branch_id = ANY($4)) GROUP BY l.party_id, pa.name`,
        [p.companyId, PURPOSES[q.kind], q.kind, branchesOf(p)])).rows
      const docs = await openDocs(tx, p, q.kind, null, t)
      const pdcs = await pdcHeld(tx, p, q.kind)
      return bal.map(b => ({ partyId: b.party_id, name: b.name, open: n2(D(b.bal).mul(sign)),
        overdue: n2(docs.filter(x => x.partyId === b.party_id && x.due < t).reduce((s, x) => s.plus(x.balance), D(0))), pdcHeld: n2(pdcs.get(b.party_id) ?? D(0)) }))
        .filter(x => !D(x.open).isZero()).sort((a, b) => Number(b.open) - Number(a.open))
    })
  })

  /** One customer's or supplier's statement: every entry in the books with them in date order, a running balance and ageing. */
  app.get('/statements/:partyId', async req => {
    const p = me(req)
    const partyId = (req.params as { partyId: string }).partyId
    const q = z.object({ kind: z.enum(['customer', 'supplier']).default('customer'), from: dateStr, to: dateStr }).parse(req.query)
    requireStatements(p, q.kind)
    if (q.from > q.to) throw badRequest('The statement starts after it ends.')
    return withCompany(db, p.companyId, async tx => {
      const party = (await tx.query<{ name: string; kind: string; contact: string; email: string; phone: string; credit_days: number }>(
        'SELECT name, kind, contact, email, phone, credit_days FROM party WHERE company_id=$1 AND id=$2', [p.companyId, partyId])).rows[0]
      if (!party || party.kind !== q.kind) throw notFound(q.kind === 'customer' ? 'Customer' : 'Supplier')
      const sign = q.kind === 'customer' ? 1 : -1
      const cur = (await tx.query<{ c: string }>('SELECT base_currency AS c FROM company WHERE id=$1', [p.companyId])).rows[0]?.c
      const rows = oneRowPerAdvance((await tx.query<{ date: string; jv: string; source_type: string; purpose: string; narration: string; debit: string; credit: string }>(
        `SELECT to_char(j.journal_date,'YYYY-MM-DD') AS date, j.doc_no AS jv, j.source_type, a.purpose, COALESCE(NULLIF(l.narration,''), j.narration) AS narration, l.debit, l.credit
           FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND l.party_id=$2 AND a.purpose = ANY($3) AND j.journal_date <= $4 AND ($5::text[] IS NULL OR l.branch_id = ANY($5))
          ORDER BY j.journal_date, j.doc_no, l.id`, [p.companyId, partyId, PURPOSES[q.kind], q.to, branchesOf(p)])).rows, q.kind, cur)
      let opening = D(0)
      for (const r of rows) if (r.date < q.from) opening = opening.plus(D(r.debit).minus(r.credit).mul(sign))
      let run = opening
      const lines = rows.filter(r => r.date >= q.from).map(r => {
        run = run.plus(D(r.debit).minus(r.credit).mul(sign))
        // the document behind the entry, as its number appears in the narration, else the journal
        const doc = /(?:[A-Z]{2,5}-)?[A-Z]{2,5}-\d{4}-\d{3,}/.exec(r.narration)?.[0] ?? r.jv
        return { date: r.date, doc, ref: r.jv, sourceType: r.source_type, memo: r.narration, debit: n2(D(r.debit)), credit: n2(D(r.credit)), balance: n2(run), ...(r.applied ? { applied: r.applied } : {}) }
      })
      const aging = { current: D(0), d30: D(0), d60: D(0), d90: D(0), over: D(0) }
      for (const o of await openDocs(tx, p, q.kind, partyId, q.to)) {
        const late = daysBetween(o.due, q.to)
        const k = late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'over'
        aging[k] = aging[k].plus(o.balance)
      }
      const pdc = (await pdcHeld(tx, p, q.kind)).get(partyId) ?? D(0)
      return { party: { id: partyId, name: party.name, contact: party.contact, email: party.email, phone: party.phone, creditDays: party.credit_days }, from: q.from, to: q.to,
        opening: n2(opening), lines, closing: n2(run), debits: n2(lines.reduce((s, l) => s.plus(l.debit), D(0))), credits: n2(lines.reduce((s, l) => s.plus(l.credit), D(0))),
        aging: Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, n2(v)])), pdcHeld: n2(pdc) }
    })
  })

  /** Client notes 17 Dec (2.1): the outstanding statement. Only what is still unpaid on the as-of date: each open invoice
   *  (or bill) with its date, due date, total, what is left and days overdue, then the ageing, what the ledger holds on
   *  account (advances, unapplied credit, journals to the party) and the balance. Same access as the ledger statement. */
  app.get('/statements/:partyId/outstanding', async req => {
    const p = me(req)
    const partyId = (req.params as { partyId: string }).partyId
    const q = z.object({ kind: z.enum(['customer', 'supplier']).default('customer'), asOf: dateStr.optional() }).parse(req.query)
    requireStatements(p, q.kind)
    const asOf = q.asOf ?? today()
    return withCompany(db, p.companyId, async tx => {
      const party = (await tx.query<{ name: string; kind: string; contact: string; email: string; phone: string; credit_days: number }>(
        'SELECT name, kind, contact, email, phone, credit_days FROM party WHERE company_id=$1 AND id=$2', [p.companyId, partyId])).rows[0]
      if (!party || party.kind !== q.kind) throw notFound(q.kind === 'customer' ? 'Customer' : 'Supplier')
      const docs = await openDocs(tx, p, q.kind, partyId, asOf)
      const totals = new Map((await tx.query<{ id: string; total: string }>(q.kind === 'customer'
        ? 'SELECT id, total FROM sales_invoice WHERE company_id=$1 AND id = ANY($2)' : 'SELECT id, total FROM purchase_bill WHERE company_id=$1 AND id = ANY($2)', [p.companyId, docs.map(d => d.id)])).rows.map(r => [r.id, r.total]))
      const aging = { current: D(0), d30: D(0), d60: D(0), d90: D(0), over: D(0) }
      const rows = docs.map(o => {
        const late = daysBetween(o.due, asOf)
        const k = late <= 0 ? 'current' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'over'
        aging[k] = aging[k].plus(o.balance)
        return { id: o.id, docNo: o.docNo, date: o.date, due: o.due, total: n2(D(totals.get(o.id) ?? o.balance)), balance: n2(D(o.balance)), days: Math.max(0, late) }
      })
      const open = rows.reduce((s, r) => s.plus(r.balance), D(0))
      const sign = q.kind === 'customer' ? 1 : -1
      const led = D((await tx.query<{ bal: string }>(
        `SELECT COALESCE(sum(l.debit - l.credit),0) AS bal FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND l.party_id=$2 AND a.purpose = ANY($3) AND j.journal_date <= $4 AND ($5::text[] IS NULL OR l.branch_id = ANY($5))`,
        [p.companyId, partyId, PURPOSES[q.kind], asOf, branchesOf(p)])).rows[0]!.bal).mul(sign)
      return { party: { id: partyId, name: party.name, contact: party.contact, email: party.email, phone: party.phone, creditDays: party.credit_days }, asOf, docs: rows,
        open: n2(open), overdue: n2(rows.filter(r => r.days > 0).reduce((s, r) => s.plus(r.balance), D(0))),
        aging: Object.fromEntries(Object.entries(aging).map(([k, v]) => [k, n2(v)])), ledger: n2(led), onAccount: n2(led.minus(open)) }
    })
  })

  /** What is still open, split by the month each invoice or bill was raised, with the overdue part. */
  app.get('/monthly-ageing', async req => {
    const p = me(req)
    const q = z.object({ kind: z.enum(['customer', 'supplier']).default('customer'), asOf: dateStr.optional(), months: z.coerce.number().int().min(1).max(24).default(6) }).parse(req.query)
    requireStatements(p, q.kind)
    const asOf = q.asOf ?? today()
    return withCompany(db, p.companyId, async tx => {
      const cols: string[] = []
      for (let i = 0; i < q.months; i++) { const d = new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 1 - i, 1)); cols.push(d.toISOString().slice(0, 7)) }
      const docs = await openDocs(tx, p, q.kind, null, asOf)
      const names = new Map((await tx.query<{ id: string; name: string; credit_days: number }>('SELECT id, name, credit_days FROM party WHERE company_id=$1 AND id = ANY($2)', [p.companyId, [...new Set(docs.map(d => d.partyId))]])).rows.map(r => [r.id, r]))
      const by = new Map<string, { byMonth: Decimal[]; older: Decimal; total: Decimal; overdue: Decimal; docs: number }>()
      for (const d of docs) {
        const r = by.get(d.partyId) ?? { byMonth: cols.map(() => D(0)), older: D(0), total: D(0), overdue: D(0), docs: 0 }
        const i = cols.indexOf(d.date.slice(0, 7))
        if (i >= 0) r.byMonth[i] = r.byMonth[i]!.plus(d.balance); else r.older = r.older.plus(d.balance)
        r.total = r.total.plus(d.balance); r.docs++
        if (d.due < asOf) r.overdue = r.overdue.plus(d.balance)
        by.set(d.partyId, r)
      }
      const rows = [...by.entries()].map(([id, r]) => ({ partyId: id, name: names.get(id)?.name ?? id, creditDays: names.get(id)?.credit_days ?? 0, byMonth: r.byMonth.map(n2), older: n2(r.older), total: n2(r.total), overdue: n2(r.overdue), docs: r.docs }))
        .sort((a, b) => Number(b.total) - Number(a.total))
      const sum = (f: (x: typeof rows[number]) => string) => n2(rows.reduce((s, x) => s.plus(f(x)), D(0)))
      return { cols, rows, totals: { byMonth: cols.map((_, i) => sum(x => x.byMonth[i]!)), older: sum(x => x.older), total: sum(x => x.total), overdue: sum(x => x.overdue) } }
    })
  })

  /* ---- payment reminders ---- */
  app.get('/reminders', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => ({
      rows: await dunning(tx, p, today()),
      history: (await tx.query(`SELECT r.id, r.doc_no AS "docNo", to_char(r.doc_date,'YYYY-MM-DD') AS date, r.customer_id AS "customerId", c.name, r.level, r.channel, r.amount, r.stop, u.name AS "by"
                                  FROM payment_reminder r JOIN party c ON c.company_id=r.company_id AND c.id=r.customer_id LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.sent_by
                                 WHERE r.company_id=$1 ORDER BY r.doc_date DESC, r.doc_no DESC LIMIT 200`, [p.companyId])).rows,
    }))
  })

  app.post('/reminders', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ customerId: z.string().min(1), channel: z.enum(['Email', 'WhatsApp', 'Letter']), stop: z.boolean().default(false) }).parse(req.body)
    return withCompany(db, p.companyId, tx => sendReminder(tx, p, b.customerId, { channel: b.channel, stop: b.stop, on: today() }, req.ip))
  })

  /** Every reminder due today, by one channel. Accounts are never put on stop in bulk. */
  app.post('/reminders/send-due', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ channel: z.enum(['Email', 'WhatsApp', 'Letter']) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const due = (await dunning(tx, p, today())).filter(r => r.due)
      if (!due.length) throw conflict('No reminders are due today.')
      const sent = []
      for (const r of due) sent.push(await sendReminder(tx, p, r.customerId, { channel: b.channel, stop: false, on: today() }, req.ip))
      return { sent }
    })
  })

  app.post('/customers/:id/lift-stop', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ name: string; on_stop: boolean }>(`SELECT name, on_stop FROM party WHERE company_id=$1 AND id=$2 AND kind='customer' FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Customer')
      if (!c.on_stop) throw conflict(`${c.name} is not on stop.`)
      await tx.query('UPDATE party SET on_stop=false WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'lift_stop', 'party', id, { onStop: true }, { onStop: false }, req.ip)
      return { id, onStop: false }
    })
  })

  /* ---- period close ---- */
  const wholeCompanyBooks = (p: Principal) => { if (p.branches !== 'all') throw forbidden('Closing or reopening the books locks every branch: it needs a user with access to all branches.') }
  app.get('/period-close', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ through: dateStr.optional() }).parse(req.query)
    const through = q.through ?? monthEnd(addDays(today().slice(0, 7) + '-01', -1).slice(0, 7))
    return withCompany(db, p.companyId, async tx => {
      const closed = (await tx.query<{ d: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS d FROM company WHERE id=$1`, [p.companyId])).rows[0]?.d ?? null
      const history = (await tx.query(`SELECT a.action, a.after, a.at, u.name AS "by" FROM audit_log a LEFT JOIN app_user u ON u.company_id=a.company_id AND u.id=a.user_id
                                        WHERE a.company_id=$1 AND a.entity='books' ORDER BY a.at DESC LIMIT 8`, [p.companyId])).rows
      // closing or reopening locks every branch, so it needs a user who works in all of them (security retest N6)
      const post = can(p, 'finance', 'post') && p.branches === 'all'
      return { closedThrough: closed, through, checks: await closeChecks(tx, p.companyId, through), history, actions: post ? ['close', ...(closed ? ['reopen'] : [])] : [] }
    })
  })

  app.post('/period-close', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    wholeCompanyBooks(p)
    const b = z.object({ through: dateStr }).parse(req.body)
    if (b.through >= today()) throw badRequest('Only past days can be closed.')
    return withCompany(db, p.companyId, async tx => {
      const closed = (await tx.query<{ d: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS d FROM company WHERE id=$1 FOR UPDATE`, [p.companyId])).rows[0]?.d ?? null
      if (closed && b.through < closed) throw conflict(`The books are already closed through ${closed}. Reopen first to move the date back.`)
      if (closed === b.through) throw conflict(`The books are already closed through ${closed}.`)
      const hard = (await closeChecks(tx, p.companyId, b.through)).filter(c => !c.ok && !c.soft)
      if (hard.length) throw conflict(`Fix these first: ${hard.map(c => `${c.label} (${c.detail})`).join('; ')}.`)
      await tx.query('UPDATE company SET books_closed_through=$2 WHERE id=$1', [p.companyId, b.through])
      await audit(tx, p, 'close', 'books', p.companyId, { closedThrough: closed }, { closedThrough: b.through }, req.ip)
      return { closedThrough: b.through }
    })
  })

  /** Reopen the last closed month (the date moves back to the end of the month before), with the reason audited. */
  app.post('/period-close/reopen', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    wholeCompanyBooks(p)
    const b = z.object({ reason: z.string().trim().max(300).default('') }).parse(req.body ?? {})
    if (b.reason.length < 5) throw badRequest('Say why the period is being reopened (at least 5 characters).')
    return withCompany(db, p.companyId, async tx => {
      const closed = (await tx.query<{ d: string | null }>(`SELECT to_char(books_closed_through,'YYYY-MM-DD') AS d FROM company WHERE id=$1 FOR UPDATE`, [p.companyId])).rows[0]?.d ?? null
      if (!closed) throw conflict('No period is closed.')
      const back = monthEnd(addDays(closed.slice(0, 7) + '-01', -1).slice(0, 7))
      await tx.query('UPDATE company SET books_closed_through=$2 WHERE id=$1', [p.companyId, back])
      await audit(tx, p, 'reopen', 'books', p.companyId, { closedThrough: closed }, { closedThrough: back, reason: b.reason }, req.ip)
      return { closedThrough: back }
    })
  })
}
