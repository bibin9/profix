import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, requireBranch, notFound, badRequest, conflict } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, parseDecIn, type Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'

/* Opening balances (Finance > Opening Balances): a company's balances on its go-live date in one step. Account balances
   go in one journal; each open customer invoice and supplier bill becomes an opening invoice or bill of its own, so it
   can be collected or paid one by one. Whatever does not balance goes to Opening Balance Equity. All of it, or none. */
const dateRe = /^\d{4}-\d{2}-\d{2}$/
// receivables and payables come from the open documents; stock from Opening Stock; the rest are posted automatically
const NOT_BY_HAND: Record<string, string> = {
  ar: 'Enter receivables as open customer invoices, so they can be collected one by one.',
  ap: 'Enter payables as open supplier bills, so they can be paid one by one.',
  inventory: 'Enter stock through Opening Stock, so each item has a quantity and cost.',
  opening: 'Opening Balance Equity takes the difference by itself: leave it out.',
  grni: 'Goods received not invoiced is posted by receipts and bills: leave it out.',
  transit: 'Goods in transit is posted by transfers: leave it out.',
}
const Doc = z.object({ partyId: z.string().min(1), ref: z.string().trim().max(60).default(''), date: z.string().regex(dateRe).optional().or(z.literal('')), dueDate: z.string().regex(dateRe).optional().or(z.literal('')), amount: z.union([z.string(), z.number()]) })
const Body = z.object({
  date: z.string().regex(dateRe, 'Choose the go-live date.'),
  branchId: z.string().min(1, 'Choose the branch.'),
  accounts: z.array(z.object({ account: z.string().min(1), debit: z.union([z.string(), z.number()]).default(0), credit: z.union([z.string(), z.number()]).default(0) })).max(2000).default([]),
  invoices: z.array(Doc).max(5000).default([]),
  bills: z.array(Doc).max(5000).default([]),
})

interface Batch { id: string; no: string; date: string; branchId: string; journalNo: string | null; accounts: number; invoices: number; bills: number; toEquity: string; postedBy: string | null; postedByName: string | null; postedOn: string }
const read = async (tx: Tx, companyId: string, id?: string) => (await tx.query<Batch>(
  `SELECT b.id, b.doc_no AS no, to_char(b.go_live,'YYYY-MM-DD') AS date, b.branch_id AS "branchId", b.journal_no AS "journalNo", b.accounts, b.invoices, b.bills, b.to_equity AS "toEquity",
          b.posted_by AS "postedBy", u.name AS "postedByName", to_char(b.posted_at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD') AS "postedOn"
     FROM opening_batch b LEFT JOIN app_user u ON u.id = b.posted_by
    WHERE b.company_id=$1 AND ($2::text IS NULL OR b.id=$2) ORDER BY b.posted_at DESC`, [companyId, id ?? null])).rows

/** An opening invoice or bill already posted for this party under this reference (BRD BR-08: a retry or a second
 *  save of the same opening balance must not post it twice). Opening bills keep the reference as "<ref> (opening)". */
export async function openingRefTaken(tx: Tx, companyId: string, kind: 'customer' | 'supplier', partyId: string, ref: string) {
  const r = kind === 'customer'
    ? await tx.query<{ doc_no: string }>('SELECT doc_no FROM sales_invoice WHERE company_id=$1 AND customer_id=$2 AND opening AND lower(customer_ref)=lower($3) LIMIT 1', [companyId, partyId, ref])
    : await tx.query<{ doc_no: string }>('SELECT doc_no FROM purchase_bill WHERE company_id=$1 AND supplier_id=$2 AND opening AND lower(supplier_invoice_no)=lower($3) LIMIT 1', [companyId, partyId, `${ref} (opening)`])
  return r.rows[0]?.doc_no ?? null
}
export const openingTakenMsg = (kind: 'customer' | 'supplier', name: string, ref: string, docNo: string) =>
  `The opening ${kind === 'customer' ? 'invoice' : 'bill'} ${ref} for ${name} is already posted (${docNo}). It was not posted again.`

export async function openingRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/opening-balances', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, tx => read(tx, p.companyId))
  })

  app.post('/opening-balances', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = Body.parse(req.body)
    if (b.date > today()) throw badRequest('The go-live date cannot be in the future.')
    requireBranch(p, b.branchId)
    const amt = (v: string | number, what: string) => parseDecIn(v === '' ? 0 : v, what, { min: 0, dp: 2, max: '999999999999' })
    const lines = b.accounts.map(l => ({ account: l.account, debit: amt(l.debit, `Debit on ${l.account}`), credit: amt(l.credit, `Credit on ${l.account}`) })).filter(l => l.debit.gt(0) || l.credit.gt(0))
    for (const l of lines) if (l.debit.gt(0) && l.credit.gt(0)) throw badRequest(`Account ${l.account}: enter a debit or a credit, not both.`)
    // rows added for every customer or supplier and left at zero (no number either) are skipped, as on the screen
    const keep = (r: z.infer<typeof Doc>) => r.ref.trim() !== '' || D(r.amount === '' ? 0 : r.amount).gt(0)
    const invs = b.invoices.filter(keep), bills = b.bills.filter(keep)
    if (!lines.length && !invs.length && !bills.length) throw badRequest('Enter at least one balance.')

    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`opening:${p.companyId}`])
      // the accounts typed: each must exist, be active and not be one the other screens post
      for (const l of lines) {
        const a = (await tx.query<{ active: boolean; purpose: string | null; name: string }>('SELECT active, purpose, name FROM account WHERE company_id=$1 AND code=$2', [p.companyId, l.account])).rows[0]
        if (!a) throw badRequest(`Account ${l.account} is not in the chart of accounts.`)
        if (!a.active) throw badRequest(`${l.account} ${a.name} is inactive.`)
        if (a.purpose && NOT_BY_HAND[a.purpose]) throw badRequest(NOT_BY_HAND[a.purpose]!)
      }
      const wh = (await tx.query<{ id: string }>('SELECT id FROM warehouse WHERE company_id=$1 AND branch_id=$2 AND active ORDER BY id LIMIT 1', [p.companyId, b.branchId])).rows[0]?.id
      if (invs.length && !wh) throw badRequest('The branch has no active warehouse.')
      // each customer and supplier, checked before anything is posted; a line with no number gets OB-<code>
      const seen = new Map<string, number>(), typed = new Set<string>()
      const docs = async (rows: z.infer<typeof Doc>[], kind: 'customer' | 'supplier') => {
        const out: { party: { id: string; code: string; name: string }; ref: string; date: string; due: string; amount: Decimal }[] = []
        for (const r of rows) {
          const party = (await tx.query<{ id: string; code: string; name: string }>('SELECT id, code, name FROM party WHERE company_id=$1 AND id=$2 AND kind=$3', [p.companyId, r.partyId, kind])).rows[0]
          if (!party) throw badRequest(`Choose the ${kind} for ${kind === 'customer' ? 'invoice' : 'bill'} ${r.ref || '(no number)'}.`)
          const amount = amt(r.amount, 'Amount')
          if (!amount.gt(0)) throw badRequest(kind === 'customer' ? `Enter the amount ${party.name} owed${r.ref ? ` on ${r.ref}` : ''}.` : `Enter the amount owed to ${party.name}${r.ref ? ` on ${r.ref}` : ''}.`)
          let ref = r.ref.trim()
          if (!ref) {
            // a line with no number gets the next OB-<code> not already used by this party
            let n = seen.get(party.id) ?? 0
            do { n += 1; ref = `OB-${party.code}${n > 1 ? `-${n}` : ''}` } while (await openingRefTaken(tx, p.companyId, kind, party.id, ref))
            seen.set(party.id, n)
          } else {
            const key = `${party.id}|${ref.toLowerCase()}`
            if (typed.has(key)) throw badRequest(`${ref} is entered twice for ${party.name}.`)
            typed.add(key)
            const taken = await openingRefTaken(tx, p.companyId, kind, party.id, ref)
            if (taken) throw conflict(openingTakenMsg(kind, party.name, ref, taken))
          }
          const date = r.date || b.date
          if (date > today()) throw badRequest(`${ref}: the date cannot be in the future.`)
          out.push({ party, ref, date, due: r.dueDate || date, amount })
        }
        return out
      }
      const inv = await docs(invs, 'customer'), bil = await docs(bills, 'supplier')
      const id = randomUUID()
      const no = await nextDocNo(tx, p.companyId, 'OB', b.date)
      // the account balances, the difference to Opening Balance Equity (receivables and payables count: they post to it too)
      const ar = inv.reduce((s, x) => s.plus(x.amount), D(0)), ap = bil.reduce((s, x) => s.plus(x.amount), D(0))
      const dr = lines.reduce((s, l) => s.plus(l.debit), D(0)).plus(ar), cr = lines.reduce((s, l) => s.plus(l.credit), D(0)).plus(ap)
      const toEquity = dr.minus(cr)
      const acctEquity = lines.reduce((s, l) => s.plus(l.debit).minus(l.credit), D(0))
      let journalNo: string | null = null
      if (lines.length) {
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: b.branchId, sourceType: 'opening_balance', sourceId: id, narration: `${no} opening balances at ${b.date}`,
          lines: [...lines.map(l => ({ account: l.account, debit: l.debit, credit: l.credit })), acctEquity.gt(0) ? { purpose: 'opening', credit: acctEquity } : { purpose: 'opening', debit: acctEquity.neg() }] })
        journalNo = j?.docNo ?? null
      }
      for (const x of inv) {
        const docId = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'OBI', x.date, 'OB-INV')
        await tx.query(`INSERT INTO sales_invoice (company_id, id, doc_no, doc_date, due_date, customer_id, wh, branch_id, customer_ref, subtotal, vat, total, posted_by, opening)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,$10,$11,true)`, [p.companyId, docId, docNo, x.date, x.due, x.party.id, wh, b.branchId, x.ref, x.amount.toFixed(2), p.userId])
        await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: x.date, branchId: b.branchId, sourceType: 'sales_invoice', sourceId: docId,
          narration: `Opening invoice ${docNo} for ${x.party.name}, ref ${x.ref}, ${no}`, lines: [{ purpose: 'ar', debit: x.amount, partyId: x.party.id }, { purpose: 'opening', credit: x.amount }] })
      }
      for (const x of bil) {
        const docId = randomUUID(), docNo = await nextDocNo(tx, p.companyId, 'OBB', x.date, 'OB-BILL')
        await tx.query(`INSERT INTO purchase_bill (company_id, id, doc_no, doc_date, due_date, supplier_id, supplier_invoice_no, branch_id, subtotal, vat, total, notes, posted_by, opening)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$9,'Opening balance',$10,true)`, [p.companyId, docId, docNo, x.date, x.due, x.party.id, `${x.ref} (opening)`, b.branchId, x.amount.toFixed(2), p.userId])
        await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: x.date, branchId: b.branchId, sourceType: 'purchase_bill', sourceId: docId,
          narration: `Opening bill ${docNo} from ${x.party.name}, ref ${x.ref}, ${no}`, lines: [{ purpose: 'opening', debit: x.amount }, { purpose: 'ap', credit: x.amount, partyId: x.party.id }] })
      }
      await tx.query(`INSERT INTO opening_batch (company_id, id, doc_no, go_live, branch_id, journal_no, accounts, invoices, bills, to_equity, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [p.companyId, id, no, b.date, b.branchId, journalNo, lines.length, inv.length, bil.length, toEquity.toFixed(2), p.userId])
      await audit(tx, p, 'post', 'opening_batch', id, null, { no, date: b.date, accounts: lines.length, invoices: inv.length, bills: bil.length, toEquity: toEquity.toFixed(2) }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })
}
