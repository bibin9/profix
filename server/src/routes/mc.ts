import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { orHold } from './postingDrafts.js'
import { gatePosting } from '../process/posting.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, requireBranch, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { oneRowPerAdvance } from '../statement.js'
import { D, Decimal, r2, parseDec } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { baseCurrency, checkBankCurrency, foreignSettle, foreignOpenOf, rateOn, currencyDecimals, CURRENCY_FORMAT } from '../fx.js'

/*
 * Multi-currency accounting (MC-001): the currency master (MC-02), the rate to fill on a document (MC-04), receipts and
 * payments in a foreign currency over several invoices or bills with the exchange difference shown before posting
 * (MC-05, MC-06), reversal of a receipt or payment with its exchange difference (MC-06), currency-wise statements and
 * receivables ageing (MC-07, MC-08), the exchange gain and loss report (MC-08) and revaluation runs (MC-09).
 * The books stay in the base currency throughout; nothing here changes a posted figure.
 */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const f2 = (d: Decimal) => d.toFixed(2)
const decIn = (field: string, dp: number, min = '0.01') => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min, dp }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const branchesOf = (p: Principal) => p.branches === 'all' ? null : p.branches
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000)

type Kind = 'customer' | 'supplier'
const DOC = {
  customer: { table: 'sales_invoice', party: 'customer_id', open: 'total - paid - credited', label: 'invoice', head: 'customer_receipt', alloc: 'customer_receipt_allocation', allocDoc: 'invoice_id', allocHead: 'receipt_id', prefix: 'RCT', control: 'ar' },
  supplier: { table: 'purchase_bill', party: 'supplier_id', open: 'total - paid', label: 'bill', head: 'supplier_payment', alloc: 'supplier_payment_allocation', allocDoc: 'bill_id', allocHead: 'payment_id', prefix: 'PAY', control: 'ap' },
} as const

const SettleIn = z.object({
  kind: z.enum(['customer', 'supplier']), partyId: z.string().min(1, 'Choose the customer or supplier.'),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose a currency.'),
  rate: decIn('Exchange rate', 6, '0.000001'), date: dateStr.optional(), bankAccount: z.string().min(1, 'Choose the bank or cash account.'),
  reference: z.string().max(60).default(''),
  allocations: z.array(z.object({ docId: z.string().min(1), amount: decIn('Amount', 3) })).min(1, 'Choose at least one document to settle.').max(100),
})
type SettleInT = z.infer<typeof SettleIn>

/**
 * Work out a foreign-currency settlement without writing anything: per document its own rate, the amount in its
 * currency, the base amount it clears (at its own rate) and the base money at today's rate, and the exchange
 * difference. The bank moves by the whole foreign amount at the settlement rate, rounded once; any rounding fils
 * go to the last document's difference, so the parts always add up to the posting.
 */
async function planSettlement(tx: Tx, p: Principal, b: SettleInT, lock: boolean) {
  const d = DOC[b.kind]
  const date = b.date ?? today()
  if (date > today()) throw badRequest('The date cannot be in the future.')
  const base = await baseCurrency(tx, p.companyId)
  if (b.currency === base) throw badRequest(`${base} is the base currency. Use the normal ${b.kind === 'customer' ? 'receipt' : 'payment'}.`)
  const party = (await tx.query<{ id: string; name: string; kind: string }>('SELECT id, name, kind FROM party WHERE company_id=$1 AND id=$2', [p.companyId, b.partyId])).rows[0]
  if (!party || party.kind !== b.kind) throw notFound(b.kind === 'customer' ? 'Customer' : 'Supplier')
  const dp = await currencyDecimals(tx, p.companyId, b.currency)
  for (const a of b.allocations) if (a.amount.decimalPlaces() > dp) throw badRequest(`${b.currency} amounts carry ${dp} decimal${dp === 1 ? '' : 's'}; ${a.amount.toFixed()} has more.`)
  const ids = b.allocations.map(a => a.docId)
  if (new Set(ids).size !== ids.length) throw badRequest(`A ${d.label} is listed twice. Put the whole amount on one line.`)
  const rows = (await tx.query<{ id: string; doc_no: string; party: string; branch_id: string; currency: string | null; fx_rate: string | null; fx_total: string | null; total: string; open: string; date: string; due: string }>(
    `SELECT id, doc_no, ${d.party} AS party, branch_id, currency, fx_rate, fx_total, total, ${d.open} AS open, to_char(doc_date,'YYYY-MM-DD') AS date, to_char(due_date,'YYYY-MM-DD') AS due
       FROM ${d.table} WHERE company_id=$1 AND id = ANY($2) ORDER BY doc_date, doc_no ${lock ? 'FOR UPDATE' : ''}`, [p.companyId, ids])).rows
  const byId = new Map(rows.map(r => [r.id, r]))
  const lines = []
  for (const a of b.allocations) {
    const r = byId.get(a.docId)
    if (!r) throw notFound(b.kind === 'customer' ? 'Invoice' : 'Bill')
    if (r.party !== party.id) throw badRequest(`${r.doc_no} is not ${party.name}'s.`)
    requireBranch(p, r.branch_id)
    if (!r.currency || !r.fx_rate) throw badRequest(`${r.doc_no} is in ${base}. Settle it with the normal ${b.kind === 'customer' ? 'receipt' : 'payment'}.`)
    if (r.currency !== b.currency) throw badRequest(`${r.doc_no} is in ${r.currency}, not ${b.currency}. Settle each currency on its own.`)
    const open = D(r.open)
    if (!open.gt(0)) throw conflict(`${r.doc_no} is already settled.`)
    const own = { total: D(r.total), fxTotal: r.fx_total ? D(r.fx_total) : null }
    const s = foreignSettle(open, D(r.fx_rate), a.amount, b.rate, r.currency, r.doc_no, own)
    if ('error' in s) throw conflict(s.error!)
    lines.push({ docId: r.id, docNo: r.doc_no, date: r.date, dueDate: r.due, branchId: r.branch_id, docRate: D(r.fx_rate), amount: a.amount,
      foreignOpen: foreignOpenOf(open, D(r.fx_rate), own), baseOpen: open, settle: s.settle, cash: s.cash })
  }
  const branches = new Set(lines.map(l => l.branchId))
  if (branches.size > 1) throw badRequest(`These ${d.label}s are in different branches. Settle one branch at a time.`)
  const foreign = lines.reduce((t, l) => t.plus(l.amount), D(0))
  const cash = r2(foreign.mul(b.rate))
  // the bank figure is rounded once; its fils difference from the parts sits on the last document
  const parts = lines.reduce((t, l) => t.plus(l.cash), D(0))
  if (!parts.eq(cash)) lines[lines.length - 1]!.cash = lines[lines.length - 1]!.cash.plus(cash.minus(parts))
  const out = lines.map(l => {
    // a customer paying more base money than the invoice booked is a gain; a supplier paid more is a loss
    const diff = b.kind === 'customer' ? l.cash.minus(l.settle) : l.settle.minus(l.cash)
    return { ...l, diff }
  })
  const settle = out.reduce((t, l) => t.plus(l.settle), D(0)), diff = out.reduce((t, l) => t.plus(l.diff), D(0))
  return { party, base, date, branchId: lines[0]!.branchId, lines: out, foreign, cash, settle, diff }
}

const planOut = (b: SettleInT, x: Awaited<ReturnType<typeof planSettlement>>) => ({
  kind: b.kind, partyId: x.party.id, partyName: x.party.name, currency: b.currency, base: x.base, date: x.date, rate: b.rate.toFixed(),
  direction: `1 ${b.currency} = ${b.rate.toFixed()} ${x.base}`,
  lines: x.lines.map(l => ({ docId: l.docId, docNo: l.docNo, date: l.date, dueDate: l.dueDate, docRate: l.docRate.toFixed(), settlementRate: b.rate.toFixed(),
    foreignOpen: f2(l.foreignOpen), amount: l.amount.toFixed(), baseOpen: f2(l.baseOpen), baseCleared: f2(l.settle), baseAtRate: f2(l.cash), diff: f2(l.diff),
    result: l.diff.gt(0) ? 'gain' : l.diff.lt(0) ? 'loss' : 'none', full: l.settle.eq(l.baseOpen) })),
  totals: { foreign: x.foreign.toFixed(), baseCleared: f2(x.settle), baseAtRate: f2(x.cash), diff: f2(x.diff), result: x.diff.gt(0) ? 'gain' : x.diff.lt(0) ? 'loss' : 'none' },
})

async function checkMoneyAccount(tx: Tx, companyId: string, account: string, what: string) {
  const bank = (await tx.query<{ bank: boolean; active: boolean }>('SELECT bank, active FROM account WHERE company_id=$1 AND code=$2', [companyId, account])).rows[0]
  if (!bank || !bank.active || !bank.bank) throw badRequest(what)
}

export async function mcRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- MC-02: currency master ---------------- */
  /** Every currency in the Currencies list with its symbol, decimals, status, latest rate and rate history. */
  app.get('/currencies', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const base = await baseCurrency(tx, p.companyId)
      const rows = (await tx.query<{ code: string; name: string; active: boolean; symbol: string | null; decimals: number | null; version: number | null }>(
        `SELECT v.code, v.name, v.active, d.symbol, d.decimals, d.version FROM list_value v LEFT JOIN currency_detail d ON d.company_id=v.company_id AND d.code=v.code
          WHERE v.company_id=$1 AND v.list='currency' ORDER BY (v.code=$2) DESC, v.code`, [p.companyId, base])).rows
      const rates = (await tx.query<{ currency: string; date: string; rate: string; set_by: string | null }>(
        `SELECT r.currency, to_char(r.rate_date,'YYYY-MM-DD') AS date, r.rate, u.name AS set_by FROM fx_rate r LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.set_by
          WHERE r.company_id=$1 ORDER BY r.currency, r.rate_date DESC`, [p.companyId])).rows
      return { base, currencies: rows.map(r => {
        const h = rates.filter(x => x.currency === r.code)
        const f = CURRENCY_FORMAT[r.code]
        return { code: r.code, name: r.name, symbol: r.symbol ?? f?.symbol ?? '', decimals: r.decimals ?? f?.decimals ?? 2, active: r.active, base: r.code === base, version: r.version ?? 0,
          rate: r.code === base ? 1 : h[0] ? Number(h[0].rate) : null, rateDate: r.code === base ? null : h[0]?.date ?? null,
          direction: r.code === base ? null : `1 ${r.code} = ${h[0] ? Number(h[0].rate) : '?'} ${base}`,
          history: h.map(x => ({ date: x.date, rate: Number(x.rate), setBy: x.set_by ?? '' })) }
      }) }
    })
  })

  /** Change a currency's name, symbol, decimal places or status (finance, or whoever may change settings). */
  app.put('/currencies/:code', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'post') && !can(p, 'settings', 'create')) throw forbidden('Your role cannot change the currency master.')
    const code = String((req.params as { code: string }).code).trim().toUpperCase()
    const b = z.object({ name: z.string().trim().min(2).max(60).optional(), symbol: z.string().trim().max(8).optional(), decimals: z.number().int().min(0).max(3).optional(), active: z.boolean().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const v = (await tx.query<{ name: string; active: boolean }>(`SELECT name, active FROM list_value WHERE company_id=$1 AND list='currency' AND code=$2`, [p.companyId, code])).rows[0]
      if (!v) throw notFound('Currency')
      const base = await baseCurrency(tx, p.companyId)
      if (b.active === false && code === base) throw conflict(`${code} is the base currency and cannot be made inactive.`)
      const f = CURRENCY_FORMAT[code] ?? { symbol: '', decimals: 2 }
      const before = (await tx.query<{ symbol: string; decimals: number }>('SELECT symbol, decimals FROM currency_detail WHERE company_id=$1 AND code=$2', [p.companyId, code])).rows[0] ?? null
      await tx.query(`INSERT INTO currency_detail (company_id, code, symbol, decimals) VALUES ($1,$2,$3,$4)
                      ON CONFLICT (company_id, code) DO UPDATE SET symbol=EXCLUDED.symbol, decimals=EXCLUDED.decimals, version=currency_detail.version+1`,
        [p.companyId, code, b.symbol ?? before?.symbol ?? f.symbol, b.decimals ?? before?.decimals ?? f.decimals])
      if (b.name !== undefined || b.active !== undefined)
        await tx.query(`UPDATE list_value SET name=$3, active=$4, version=version+1 WHERE company_id=$1 AND list='currency' AND code=$2`, [p.companyId, code, b.name ?? v.name, b.active ?? v.active])
      await audit(tx, p, 'update', 'currency', code, { ...v, ...before }, b, req.ip)
      return { code, ok: true }
    })
  })

  /* ---------------- MC-04: the rate to fill on a document ---------------- */
  app.get('/fx-rates/on', async req => {
    const p = me(req)
    const q = z.object({ currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), date: dateStr.optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const date = q.date ?? today()
      const base = await baseCurrency(tx, p.companyId)
      const r = await rateOn(tx, p.companyId, q.currency, date)
      return { currency: q.currency, base, date, isBase: q.currency === base, rate: r ? Number(r.rate) : null, rateDate: r && q.currency !== base ? r.date : null,
        direction: q.currency === base ? null : `1 ${q.currency} = ${r ? Number(r.rate) : '?'} ${base}` }
    })
  })

  /* ---------------- MC-05 and MC-06: foreign receipts and payments ---------------- */
  /** What a foreign receipt or payment would post, before posting: per document the original and settlement rates and the exchange difference. */
  app.post('/fx-settlements/preview', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = SettleIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => planOut(b, await planSettlement(tx, p, b, false)))
  })

  /** Post a receipt (customer) or payment (supplier) in a foreign currency over one or more of the party's documents in it. */
  app.post('/fx-settlements', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = SettleIn.parse(req.body)
    return orHold(app, req, { docType: b.kind === 'customer' ? 'receipt' : 'supplier_payment', path: '/fx-settlements', payload: req.body, text: `${b.kind === 'customer' ? 'Foreign receipt' : 'Foreign payment'} ${b.reference}`.trim() }, () => withCompany(db, p.companyId, async tx => {
      const x = await planSettlement(tx, p, b, true)
      const d = DOC[b.kind]
      await checkMoneyAccount(tx, p.companyId, b.bankAccount, b.kind === 'customer' ? 'Receive into a bank or cash account.' : 'Pay from a bank or cash account.')
      await checkBankCurrency(tx, p.companyId, b.bankAccount, b.currency)
      const id = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, d.prefix, x.date)
      await tx.query(`INSERT INTO ${d.head} (company_id, id, doc_no, doc_date, ${d.party}, bank_account, amount, advance, reference, branch_id, posted_by, currency, fx_rate, fx_amount, fx_diff)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11,$12,$13,$14)`,
        [p.companyId, id, docNo, x.date, x.party.id, b.bankAccount, f2(x.cash), b.reference, x.branchId, p.userId, b.currency, b.rate.toFixed(6), x.foreign.toFixed(4), f2(x.diff)])
      gatePosting(tx, p, b.kind === 'customer' ? 'receipt' : 'supplier_payment', id)
      for (const l of x.lines) {
        await tx.query(`INSERT INTO ${d.alloc} (company_id, ${d.allocHead}, ${d.allocDoc}, amount, fx_amount, doc_rate, fx_diff) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [p.companyId, id, l.docId, f2(l.settle), l.amount.toFixed(4), l.docRate.toFixed(6), f2(l.diff)])
        await tx.query(`UPDATE ${d.table} SET paid = paid + $3 WHERE company_id=$1 AND id=$2`, [p.companyId, l.docId, f2(l.settle)])
      }
      const docs = x.lines.map(l => l.docNo).join(', ')
      const fxLine: PostLine = x.diff.gt(0) ? { purpose: 'fx', credit: x.diff } : { purpose: 'fx', debit: x.diff.neg() }
      const lines: PostLine[] = b.kind === 'customer'
        ? [{ account: b.bankAccount, debit: x.cash }, { purpose: 'ar', credit: x.settle, partyId: x.party.id }, fxLine]
        : [{ purpose: 'ap', debit: x.settle, partyId: x.party.id }, { account: b.bankAccount, credit: x.cash }, fxLine]
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: x.date, branchId: x.branchId, sourceType: d.head, sourceId: id, bankCurrency: b.currency,
        narration: `${b.kind === 'customer' ? 'Receipt' : 'Payment'} ${docNo} ${b.kind === 'customer' ? 'from' : 'to'} ${x.party.name}: ${b.currency} ${x.foreign.toFixed(2)} at ${b.rate.toFixed()} for ${docs}${b.reference ? ` (${b.reference})` : ''}`, lines })
      await audit(tx, p, 'post', d.head, id, null, { docNo, currency: b.currency, rate: b.rate.toFixed(), amount: x.foreign.toFixed(2), base: f2(x.cash), diff: f2(x.diff),
        allocations: x.lines.map(l => ({ doc: l.docNo, amount: l.amount.toFixed(), docRate: l.docRate.toFixed(), cleared: f2(l.settle), diff: f2(l.diff) })) }, req.ip)
      return { id, docNo, journal: j?.docNo ?? null, ...planOut(b, x) }
    }))
  })

  /**
   * Reverse a receipt or payment (base or foreign): the original stays as posted; the reversal posts the mirror of its
   * journal (bank, customer or supplier, exchange difference) and puts back what it settled on each document. Once only.
   * A receipt or payment with an advance part is refused: the advance may already be used; refund or reallocate it first.
   */
  app.post('/settlements/:kind/:id/reverse', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { kind: k, id } = req.params as { kind: string; id: string }
    const kind: Kind | null = k === 'customer-receipts' ? 'customer' : k === 'supplier-payments' ? 'supplier' : null
    if (!kind) throw notFound('Receipt or payment')
    const b = z.object({ reason: z.string().trim().min(3, 'Give the reason (at least 3 characters).').max(300), date: dateStr.optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const d = DOC[kind]
      const h = (await tx.query<{ doc_no: string; date: string; branch_id: string; advance: string; currency: string | null; amount: string; fx_diff: string | null }>(
        `SELECT doc_no, to_char(doc_date,'YYYY-MM-DD') AS date, branch_id, advance, currency, amount, fx_diff FROM ${d.head} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!h) throw notFound(kind === 'customer' ? 'Receipt' : 'Payment')
      requireBranch(p, h.branch_id)
      const date = b.date ?? today()
      if (date > today()) throw badRequest('The date cannot be in the future.')
      if (date < h.date) throw badRequest(`${h.doc_no} is dated ${h.date}; the reversal cannot be dated before it.`)
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`settle-rev:${p.companyId}:${id}`])
      const done = (await tx.query<{ doc_no: string }>('SELECT doc_no FROM settlement_reversal WHERE company_id=$1 AND kind=$2 AND source_id=$3', [p.companyId, d.head, id])).rows[0]
      if (done) throw conflict(`${h.doc_no} was already reversed by ${done.doc_no}.`)
      if (D(h.advance).gt(0)) throw conflict(`${h.doc_no} put ${f2(D(h.advance))} on account as an advance. Refund or reallocate the advance first; then reverse the rest with a journal.`)
      const allocs = (await tx.query<{ doc: string; amount: string; doc_no: string; paid: string }>(
        `SELECT a.${d.allocDoc} AS doc, a.amount, x.doc_no, x.paid FROM ${d.alloc} a JOIN ${d.table} x ON x.company_id=a.company_id AND x.id=a.${d.allocDoc}
          WHERE a.company_id=$1 AND a.${d.allocHead}=$2 ORDER BY x.doc_no FOR UPDATE OF x`, [p.companyId, id])).rows
      for (const a of allocs) {
        if (D(a.paid).lt(a.amount)) throw conflict(`${a.doc_no} no longer shows this ${kind === 'customer' ? 'receipt' : 'payment'} as paid. Check its settlements first.`)
        await tx.query(`UPDATE ${d.table} SET paid = paid - $3 WHERE company_id=$1 AND id=$2`, [p.companyId, a.doc, a.amount])
      }
      const orig = (await tx.query<{ account: string; branch_id: string; debit: string; credit: string; party_id: string | null; cost_centre: string | null }>(
        `SELECT l.account, l.branch_id, l.debit, l.credit, l.party_id, l.cost_centre FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id
          WHERE j.company_id=$1 AND j.source_type=$2 AND j.source_id=$3`, [p.companyId, d.head, id])).rows
      if (!orig.length) throw conflict(`${h.doc_no} has no posting to reverse.`)
      const rid = randomUUID()
      const docNo = await nextDocNo(tx, p.companyId, 'REV', date)
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: h.branch_id, sourceType: d.head + '_reversal', sourceId: rid, bankCurrency: h.currency,
        narration: `Reversal ${docNo} of ${kind === 'customer' ? 'receipt' : 'payment'} ${h.doc_no}: ${b.reason}`,
        lines: orig.map(l => ({ account: l.account, branchId: l.branch_id, debit: D(l.credit), credit: D(l.debit), partyId: l.party_id, costCentre: l.cost_centre })) })
      await tx.query(`INSERT INTO settlement_reversal (company_id, id, kind, source_id, doc_no, doc_date, reason, journal_id, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [p.companyId, rid, d.head, id, docNo, date, b.reason, j?.id ?? null, p.userId])
      await audit(tx, p, 'reverse', d.head, id, { docNo: h.doc_no }, { reversal: docNo, reason: b.reason, journal: j?.docNo ?? null, exchangeReversed: h.fx_diff ?? '0.00',
        restored: allocs.map(a => ({ doc: a.doc_no, amount: a.amount })) }, req.ip)
      return { id: rid, docNo, reversed: h.doc_no, journal: j?.docNo ?? null, exchangeReversed: h.fx_diff ?? '0.00', restored: allocs.map(a => ({ docId: a.doc, docNo: a.doc_no, amount: a.amount })) }
    })
  })

  /** Whether a receipt or payment is reversed, and by what (for the screens' next-step buttons). */
  app.get('/settlements/reversals', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT kind, source_id AS "sourceId", doc_no AS "docNo", to_char(doc_date,'YYYY-MM-DD') AS date, reason FROM settlement_reversal WHERE company_id=$1 ORDER BY doc_date DESC, doc_no DESC`, [p.companyId])).rows)
  })

  /* ---------------- MC-07: currency-wise statement ---------------- */
  /**
   * One customer's or supplier's statement with each entry's currency: transaction currency, own-currency amount,
   * rate and base amount, debit and credit, exchange adjustments, due date and days overdue; then what is open in each
   * currency (never added across currencies) and the consolidated base balance, which agrees with the ledger.
   * `currency` filters the entries (the base currency's code for base-currency entries).
   */
  app.get('/statements/:partyId/currency', async req => {
    const p = me(req)
    const partyId = (req.params as { partyId: string }).partyId
    const q = z.object({ kind: z.enum(['customer', 'supplier']).default('customer'), from: dateStr, to: dateStr, currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional() }).parse(req.query)
    if (!can(p, 'finance', 'view') && !(q.kind === 'customer' && can(p, 'sales', 'create'))) throw forbidden('Your role cannot see statements of account.')
    if (q.from > q.to) throw badRequest('The statement starts after it ends.')
    return withCompany(db, p.companyId, async tx => {
      const party = (await tx.query<{ name: string; kind: string; currency: string; credit_days: number }>('SELECT name, kind, currency, credit_days FROM party WHERE company_id=$1 AND id=$2', [p.companyId, partyId])).rows[0]
      if (!party || party.kind !== q.kind) throw notFound(q.kind === 'customer' ? 'Customer' : 'Supplier')
      const base = await baseCurrency(tx, p.companyId)
      const sign = q.kind === 'customer' ? 1 : -1
      const purposes = q.kind === 'customer' ? ['ar', 'customer_advance'] : ['ap', 'supplier_advance']
      const rows = oneRowPerAdvance((await tx.query<{ date: string; jv: string; source_type: string; source_id: string; purpose: string; narration: string; debit: string; credit: string }>(
        `SELECT to_char(j.journal_date,'YYYY-MM-DD') AS date, j.doc_no AS jv, j.source_type, j.source_id, a.purpose, COALESCE(NULLIF(l.narration,''), j.narration) AS narration, l.debit, l.credit
           FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND l.party_id=$2 AND a.purpose = ANY($3) AND j.journal_date <= $4 AND ($5::text[] IS NULL OR l.branch_id = ANY($5))
          ORDER BY j.journal_date, j.doc_no, l.id`, [p.companyId, partyId, purposes, q.to, branchesOf(p)])).rows, q.kind, base)
      // the document behind each entry, with its currency
      const ids = (t: string) => [...new Set(rows.filter(r => r.source_type === t).map(r => r.source_id))]
      type Src = { doc_no: string; currency: string | null; fx_rate: string | null; fx: string | null; base: string; due?: string | null; open?: string | null; fx_diff?: string | null; doc_rate?: string | null }
      const src = new Map<string, Src>()
      const load = async (t: string, sql: string) => { const list = ids(t); if (list.length) for (const r of (await tx.query<Src & { id: string }>(sql, [p.companyId, list])).rows) src.set(t + ':' + r.id, r) }
      if (q.kind === 'customer') {
        await load('sales_invoice', `SELECT id, doc_no, currency, fx_rate, fx_total AS fx, total AS base, to_char(due_date,'YYYY-MM-DD') AS due, total - paid - credited AS open FROM sales_invoice WHERE company_id=$1 AND id = ANY($2)`)
        await load('credit_note', `SELECT id, doc_no, currency, fx_rate, fx_total AS fx, total AS base FROM credit_note WHERE company_id=$1 AND id = ANY($2)`)
        await load('customer_receipt', `SELECT r.id, r.doc_no, r.currency, r.fx_rate, r.fx_amount AS fx, r.amount AS base, r.fx_diff,
                   (SELECT string_agg(DISTINCT a.doc_rate::text, ', ') FROM customer_receipt_allocation a WHERE a.company_id=r.company_id AND a.receipt_id=r.id) AS doc_rate
              FROM customer_receipt r WHERE r.company_id=$1 AND r.id = ANY($2)`)
      } else {
        await load('purchase_bill', `SELECT id, COALESCE(NULLIF(supplier_invoice_no,'') || ' / ' || doc_no, doc_no) AS doc_no, currency, fx_rate, fx_total AS fx, total AS base, to_char(due_date,'YYYY-MM-DD') AS due, total - paid AS open FROM purchase_bill WHERE company_id=$1 AND id = ANY($2)`)
        await load('purchase_return', `SELECT id, COALESCE(debit_note_no, doc_no) AS doc_no, currency, fx_rate, fx_total AS fx, total AS base FROM purchase_return WHERE company_id=$1 AND id = ANY($2)`)
        await load('supplier_payment', `SELECT r.id, r.doc_no, r.currency, r.fx_rate, r.fx_amount AS fx, r.amount AS base, r.fx_diff,
                   (SELECT string_agg(DISTINCT a.doc_rate::text, ', ') FROM supplier_payment_allocation a WHERE a.company_id=r.company_id AND a.payment_id=r.id) AS doc_rate
              FROM supplier_payment r WHERE r.company_id=$1 AND r.id = ANY($2)`)
      }
      const head = q.kind === 'customer' ? 'customer_receipt' : 'supplier_payment'
      const revIds = ids(head + '_reversal')
      if (revIds.length) for (const r of (await tx.query<{ id: string; doc_no: string; source_id: string }>('SELECT id, doc_no, source_id FROM settlement_reversal WHERE company_id=$1 AND id = ANY($2)', [p.companyId, revIds])).rows) {
        const o = (await tx.query<Src>(`SELECT doc_no, currency, fx_rate, fx_amount AS fx, amount AS base, fx_diff FROM ${head} WHERE company_id=$1 AND id=$2`, [p.companyId, r.source_id])).rows[0]
        if (o) src.set(head + '_reversal:' + r.id, { ...o, doc_no: `${r.doc_no} (reverses ${o.doc_no})`, fx_diff: o.fx_diff ? D(o.fx_diff).neg().toFixed(2) : null })
      }
      const t = q.to
      const entries = rows.map(r => {
        const s = src.get(r.source_type + ':' + r.source_id)
        const amount = D(r.debit).minus(r.credit).mul(sign)
        const isFx = !!s?.currency && !!s.fx_rate
        // the own-currency amount of this entry: the document's own-currency amount in the share this entry carries
        const fxAmt = isFx && s!.fx ? (D(s!.base).gt(0) ? r2(D(s!.fx).mul(amount.abs()).div(r.source_type.endsWith('receipt') || r.source_type.endsWith('payment') || r.source_type.endsWith('_reversal') ? D(r.debit).plus(r.credit) : D(s!.base))) : D(s!.fx)) : null
        const revalue = r.source_type.startsWith('fx_revaluation')
        const late = s?.due && D(s.open ?? 0).gt(0.005) ? daysBetween(s.due, t) : null
        return { date: r.date, docNo: s?.doc_no ?? /(?:[A-Z]{2,5}-)?[A-Z]{2,5}-\d{4}-\d{3,}/.exec(r.narration)?.[0] ?? r.jv, journal: r.jv, sourceType: r.source_type, memo: r.narration,
          currency: isFx ? s!.currency! : base, foreignAmount: fxAmt ? f2(fxAmt) : null, rate: isFx ? D(s!.fx_rate!).toFixed() : '1', docRate: s?.doc_rate ?? null,
          baseAmount: r.applied ?? f2(amount.abs()), debit: f2(D(r.debit)), credit: f2(D(r.credit)), exchangeDifference: s?.fx_diff && !D(s.fx_diff).isZero() ? D(s.fx_diff).toFixed(2) : null,
          exchangeAdjustment: revalue, dueDate: s?.due ?? null, overdueDays: late !== null && late > 0 ? late : 0, _amt: amount }
      })
      let opening = D(0)
      for (const e of entries) if (e.date < q.from) opening = opening.plus(e._amt)
      let run = opening
      const shown = entries.filter(e => e.date >= q.from).filter(e => !q.currency || e.currency === q.currency).map(({ _amt, ...e }) => { run = run.plus(_amt); return { ...e, balance: f2(run) } })
      // open in each currency: open documents in their own currency (never added across currencies), with their base value
      const d = DOC[q.kind]
      const open = (await tx.query<{ id: string; doc_no: string; currency: string | null; fx_rate: string | null; fx_total: string | null; total: string; open: string; due: string }>(
        `SELECT id, doc_no, currency, fx_rate, fx_total, total, ${d.open} AS open, to_char(due_date,'YYYY-MM-DD') AS due FROM ${d.table}
          WHERE company_id=$1 AND ${d.party}=$2 AND ${d.open} > 0.005 AND doc_date <= $3 AND ($4::text[] IS NULL OR branch_id = ANY($4))`, [p.companyId, partyId, q.to, branchesOf(p)])).rows
      const byCur = new Map<string, { foreign: Decimal; base: Decimal; overdue: Decimal; docs: number }>()
      for (const o of open) {
        const cur = o.currency ?? base
        const fx = o.currency && o.fx_rate ? foreignOpenOf(D(o.open), D(o.fx_rate), { total: D(o.total), fxTotal: o.fx_total ? D(o.fx_total) : null }) : D(o.open)
        const g = byCur.get(cur) ?? { foreign: D(0), base: D(0), overdue: D(0), docs: 0 }
        g.foreign = g.foreign.plus(fx); g.base = g.base.plus(o.open); g.docs++
        if (o.due < t) g.overdue = g.overdue.plus(fx)
        byCur.set(cur, g)
      }
      const ledger = entries.reduce((s, e) => s.plus(e._amt), D(0))
      const docsBase = open.reduce((s, o) => s.plus(o.open), D(0))
      return {
        party: { id: partyId, name: party.name, currency: party.currency, creditDays: party.credit_days }, base, from: q.from, to: q.to, currency: q.currency ?? null,
        opening: f2(opening), entries: shown, closing: f2(run),
        outstandingByCurrency: [...byCur.entries()].sort(([a], [b2]) => (a === base ? -1 : b2 === base ? 1 : a.localeCompare(b2)))
          .map(([currency, g]) => ({ currency, amount: f2(g.foreign), overdue: f2(g.overdue), baseEquivalent: f2(g.base), documents: g.docs })),
        consolidatedBase: f2(ledger),
        // open documents against the ledger: the difference is money on account (advances, unapplied credit) or other entries
        reconciliation: { openDocuments: f2(docsBase), ledger: f2(ledger), onAccount: f2(ledger.minus(docsBase)) },
        exchange: { realised: f2(entries.reduce((s, e) => s.plus(e.exchangeDifference && !e.exchangeAdjustment ? D(e.exchangeDifference) : 0), D(0))) },
      }
    })
  })

  /* ---------------- MC-08: receivables ageing with currencies ---------------- */
  app.get('/reports/receivables', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'view') && !can(p, 'sales', 'create')) throw forbidden('Your role cannot see receivables.')
    const q = z.object({ asOf: dateStr.optional(), customerId: z.string().optional(), branchId: z.string().optional(), currency: z.string().trim().toUpperCase().max(8).optional() }).parse(req.query)
    const asOf = q.asOf ?? today()
    return withCompany(db, p.companyId, async tx => {
      const base = await baseCurrency(tx, p.companyId)
      const docs = (await tx.query<{ id: string; doc_no: string; customer_id: string; name: string; date: string; due: string; currency: string | null; fx_rate: string | null; fx_total: string | null; total: string; open: string; branch_id: string }>(
        `SELECT v.id, v.doc_no, v.customer_id, c.name, to_char(v.doc_date,'YYYY-MM-DD') AS date, to_char(v.due_date,'YYYY-MM-DD') AS due, v.currency, v.fx_rate, v.fx_total, v.total,
                v.total - v.paid - v.credited AS open, v.branch_id
           FROM sales_invoice v JOIN party c ON c.company_id=v.company_id AND c.id=v.customer_id
          WHERE v.company_id=$1 AND v.total - v.paid - v.credited > 0.005 AND v.doc_date <= $2 AND ($3::text IS NULL OR v.customer_id=$3)
            AND ($4::text IS NULL OR v.branch_id=$4) AND ($5::text[] IS NULL OR v.branch_id = ANY($5)) ORDER BY c.name, v.due_date, v.doc_no`,
        [p.companyId, asOf, q.customerId ?? null, q.branchId ?? null, branchesOf(p)])).rows
        .filter(v => !q.currency || (v.currency ?? base) === q.currency)
      const bucket = (days: number) => days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'over90'
      const rows = docs.map(v => {
        const days = daysBetween(v.due, asOf)
        const cur = v.currency ?? base
        const fx = v.currency && v.fx_rate ? foreignOpenOf(D(v.open), D(v.fx_rate), { total: D(v.total), fxTotal: v.fx_total ? D(v.fx_total) : null }) : D(v.open)
        return { id: v.id, docNo: v.doc_no, customerId: v.customer_id, name: v.name, date: v.date, dueDate: v.due, days, bucket: bucket(days), currency: cur,
          rate: v.fx_rate ? D(v.fx_rate).toFixed() : '1', outstanding: f2(fx), baseOutstanding: f2(D(v.open)) }
      })
      // by customer and currency: one row each, so currencies are never added together; the base column may be
      type Ag = Record<'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'over90' | 'total' | 'base', Decimal>
      const by = new Map<string, Ag>()
      const meta = new Map<string, { customerId: string; name: string; currency: string }>()
      for (const r of rows) {
        const k = r.customerId + '|' + r.currency
        const g: Ag = by.get(k) ?? { current: D(0), d1_30: D(0), d31_60: D(0), d61_90: D(0), over90: D(0), total: D(0), base: D(0) }
        const bk = r.bucket as keyof Ag
        g[bk] = g[bk].plus(r.outstanding); g.total = g.total.plus(r.outstanding); g.base = g.base.plus(r.baseOutstanding)
        by.set(k, g); meta.set(k, { customerId: r.customerId, name: r.name, currency: r.currency })
      }
      const customers = [...by.entries()].map(([k, g]) => ({ ...meta.get(k)!, current: f2(g.current), d1_30: f2(g.d1_30), d31_60: f2(g.d31_60), d61_90: f2(g.d61_90), over90: f2(g.over90), total: f2(g.total), baseEquivalent: f2(g.base) }))
      const byCurrency = [...new Set(rows.map(r => r.currency))].map(c => ({ currency: c, amount: f2(rows.filter(r => r.currency === c).reduce((s, r) => s.plus(r.outstanding), D(0))),
        baseEquivalent: f2(rows.filter(r => r.currency === c).reduce((s, r) => s.plus(r.baseOutstanding), D(0))) }))
      const ar = (await tx.query<{ bal: string }>(
        `SELECT COALESCE(sum(l.debit - l.credit),0) AS bal FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND a.purpose='ar' AND j.journal_date <= $2 AND ($3::text IS NULL OR l.party_id=$3) AND ($4::text IS NULL OR l.branch_id=$4) AND ($5::text[] IS NULL OR l.branch_id = ANY($5))`,
        [p.companyId, asOf, q.customerId ?? null, q.branchId ?? null, branchesOf(p)])).rows[0]!.bal
      const docBase = rows.reduce((s, r) => s.plus(r.baseOutstanding), D(0))
      return { asOf, base, docs: rows, customers, byCurrency, totalBase: f2(docBase),
        control: q.currency ? null : { documents: f2(docBase), ledger: f2(D(ar)), difference: f2(D(ar).minus(docBase)) } }
    })
  })

  /* ---------------- MC-08: exchange gain and loss report ---------------- */
  app.get('/reports/fx-gain-loss', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ from: dateStr, to: dateStr, currency: z.string().trim().toUpperCase().max(8).optional() }).parse(req.query)
    if (q.from > q.to) throw badRequest('The report starts after it ends.')
    return withCompany(db, p.companyId, async tx => {
      const base = await baseCurrency(tx, p.companyId)
      const lines = (await tx.query<{ date: string; jv: string; source_type: string; source_id: string; narration: string; purpose: string; account: string; gain: string; branch_id: string }>(
        `SELECT to_char(j.journal_date,'YYYY-MM-DD') AS date, j.doc_no AS jv, j.source_type, j.source_id, j.narration, a.purpose, a.code AS account, sum(l.credit - l.debit) AS gain, l.branch_id
           FROM journal_line l JOIN journal j ON j.company_id=l.company_id AND j.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
          WHERE l.company_id=$1 AND a.purpose IN ('fx','fx_unrealised') AND j.journal_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR l.branch_id = ANY($4))
          GROUP BY 1,2,3,4,5,6,7,9 ORDER BY 1,2`, [p.companyId, q.from, q.to, branchesOf(p)])).rows
      type Detail = { party: string; currency: string | null; foreign: string | null; rate: string | null; documents: { docNo: string; docRate: string; foreign: string; diff: string }[] }
      const out: ({ date: string; journal: string; sourceType: string; kind: 'realised' | 'unrealised'; account: string; memo: string; gain: string; result: string } & Detail)[] = []
      for (const l of lines) {
        let detail: Detail = { party: '', currency: null, foreign: null, rate: null, documents: [] }
        const head = l.source_type.replace(/_reversal$/, '')
        if (head === 'customer_receipt' || head === 'supplier_payment') {
          const d = DOC[head === 'customer_receipt' ? 'customer' : 'supplier']
          const srcId = l.source_type.endsWith('_reversal') ? (await tx.query<{ source_id: string }>('SELECT source_id FROM settlement_reversal WHERE company_id=$1 AND id=$2', [p.companyId, l.source_id])).rows[0]?.source_id : l.source_id
          const h = srcId ? (await tx.query<{ name: string; currency: string | null; fx_amount: string | null; fx_rate: string | null }>(
            `SELECT pa.name, r.currency, r.fx_amount, r.fx_rate FROM ${d.head} r JOIN party pa ON pa.company_id=r.company_id AND pa.id=r.${d.party} WHERE r.company_id=$1 AND r.id=$2`, [p.companyId, srcId])).rows[0] : undefined
          const docs = srcId ? (await tx.query<{ doc_no: string; doc_rate: string | null; fx_amount: string | null; fx_diff: string | null }>(
            `SELECT x.doc_no, a.doc_rate, a.fx_amount, a.fx_diff FROM ${d.alloc} a JOIN ${d.table} x ON x.company_id=a.company_id AND x.id=a.${d.allocDoc} WHERE a.company_id=$1 AND a.${d.allocHead}=$2 ORDER BY x.doc_no`, [p.companyId, srcId])).rows : []
          if (h) detail = { party: h.name, currency: h.currency, foreign: h.fx_amount, rate: h.fx_rate ? D(h.fx_rate).toFixed() : null,
            documents: docs.map(x => ({ docNo: x.doc_no, docRate: x.doc_rate ? D(x.doc_rate).toFixed() : '', foreign: x.fx_amount ? D(x.fx_amount).toFixed(2) : '', diff: x.fx_diff ?? '' })) }
        }
        if (q.currency && detail.currency !== q.currency) continue
        out.push({ date: l.date, journal: l.jv, sourceType: l.source_type, kind: (l.purpose === 'fx' ? 'realised' : 'unrealised') as 'realised' | 'unrealised', account: l.account, memo: l.narration,
          gain: f2(D(l.gain)), result: D(l.gain).gte(0) ? 'gain' : 'loss', ...detail })
      }
      const sum = (k: string) => out.filter(r => r.kind === k).reduce((s, r) => s.plus(r.gain), D(0))
      const byCurrency = [...new Set(out.map(r => r.currency ?? base))].map(c => ({ currency: c, realised: f2(out.filter(r => (r.currency ?? base) === c && r.kind === 'realised').reduce((s, r) => s.plus(r.gain), D(0))) }))
      return { from: q.from, to: q.to, base, rows: out, realised: f2(sum('realised')), unrealised: f2(sum('unrealised')), net: f2(sum('realised').plus(sum('unrealised'))), byCurrency }
    })
  })

  /* ---------------- MC-09: revaluation runs and their controlled cancel ---------------- */
  app.get('/fx/revaluations', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const runs = (await tx.query<{ run: string; date: string; jvs: string; amount: string; reversal_jvs: string | null }>(
        `SELECT j.source_id AS run, to_char(min(j.journal_date),'YYYY-MM-DD') AS date, string_agg(DISTINCT j.doc_no, ', ') AS jvs,
                (SELECT sum(l.credit - l.debit) FROM journal_line l JOIN journal j2 ON j2.company_id=l.company_id AND j2.id=l.journal_id JOIN account a ON a.company_id=l.company_id AND a.code=l.account
                  WHERE j2.company_id=j.company_id AND j2.source_type='fx_revaluation' AND j2.source_id=j.source_id AND a.purpose='fx_unrealised') AS amount,
                (SELECT string_agg(j3.doc_no, ', ') FROM journal j3 WHERE j3.company_id=j.company_id AND j3.source_type='fx_revaluation_reversal' AND j3.source_id=j.source_id) AS reversal_jvs
           FROM journal j WHERE j.company_id=$1 AND j.source_type='fx_revaluation' GROUP BY j.company_id, j.source_id ORDER BY 2 DESC`, [p.companyId])).rows
      const cancels = new Map((await tx.query<{ run_id: string; reason: string; at: string; by: string | null }>(
        `SELECT c.run_id, c.reason, to_char(c.cancelled_at,'YYYY-MM-DD HH24:MI') AS at, u.name AS by FROM fx_revaluation_cancel c LEFT JOIN app_user u ON u.company_id=c.company_id AND u.id=c.cancelled_by WHERE c.company_id=$1`, [p.companyId])).rows.map(r => [r.run_id, r]))
      return runs.map(r => ({ runId: r.run, date: r.date, journals: r.jvs, reversals: r.reversal_jvs, amount: f2(D(r.amount ?? 0)), result: D(r.amount ?? 0).gte(0) ? 'gain' : 'loss',
        cancelled: cancels.get(r.run) ? { reason: cancels.get(r.run)!.reason, at: cancels.get(r.run)!.at, by: cancels.get(r.run)!.by ?? '' } : null,
        actions: cancels.has(r.run) || !can(p, 'finance', 'post') ? [] : ['cancel'] }))
    })
  })

  /** Cancel a revaluation run: the mirror of each of its journals and of their next-day reversals, so it leaves nothing behind; the date may then be revalued again. */
  app.post('/fx/revaluations/:runId/cancel', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const runId = (req.params as { runId: string }).runId
    const b = z.object({ reason: z.string().trim().min(3, 'Give the reason (at least 3 characters).').max(300) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`fx-reval-cancel:${p.companyId}:${runId}`])
      if ((await tx.query('SELECT 1 FROM fx_revaluation_cancel WHERE company_id=$1 AND run_id=$2', [p.companyId, runId])).rowCount) throw conflict('This revaluation is already cancelled.')
      const js = (await tx.query<{ id: string; doc_no: string; date: string; branch_id: string; source_type: string }>(
        `SELECT id, doc_no, to_char(journal_date,'YYYY-MM-DD') AS date, branch_id, source_type FROM journal WHERE company_id=$1 AND source_id=$2 AND source_type IN ('fx_revaluation','fx_revaluation_reversal') ORDER BY journal_date, doc_no`, [p.companyId, runId])).rows
      if (!js.length) throw notFound('Revaluation')
      if (js.some(j => j.branch_id && !(p.branches === 'all' || p.branches.includes(j.branch_id)))) throw forbidden('This revaluation covers branches you do not work in.')
      const posted: string[] = []
      for (const j of js) {
        const lines = (await tx.query<{ account: string; branch_id: string; debit: string; credit: string; party_id: string | null }>(
          'SELECT account, branch_id, debit, credit, party_id FROM journal_line WHERE company_id=$1 AND journal_id=$2', [p.companyId, j.id])).rows
        // each mirror on its own journal's date, so no period is left with half a run
        const m = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: j.date, branchId: j.branch_id, sourceType: 'fx_revaluation_cancel', sourceId: runId,
          narration: `Cancel of ${j.doc_no} (${j.source_type === 'fx_revaluation' ? 'revaluation' : 'its reversal'}): ${b.reason}`,
          lines: lines.map(l => ({ account: l.account, branchId: l.branch_id, debit: D(l.credit), credit: D(l.debit), partyId: l.party_id })) })
        if (m) posted.push(m.docNo)
      }
      await tx.query('INSERT INTO fx_revaluation_cancel (company_id, run_id, reason, cancelled_by) VALUES ($1,$2,$3,$4)', [p.companyId, runId, b.reason, p.userId])
      await audit(tx, p, 'cancel', 'fx_revaluation', runId, { journals: js.map(j => j.doc_no) }, { reason: b.reason, journals: posted }, req.ip)
      return { runId, cancelled: true, journals: posted }
    })
  })
}

