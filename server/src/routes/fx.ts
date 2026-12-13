import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { cq, withCompany } from '../db.js'
import { requirePerm, conflict } from '../access.js'
import { audit } from '../audit.js'
import { D, r2, parseDec, type Decimal } from '../money.js'
import { postJournal, type PostLine } from '../ledger.js'
import { me } from '../app.js'
import { baseCurrency } from '../fx.js'

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Exchange rates (base currency for 1 unit, from a date) and month-end revaluation of open foreign balances. */
export async function fxRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/fx-rates', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, `SELECT currency, rate_date AS date, rate FROM fx_rate WHERE company_id=$1 ORDER BY currency, rate_date DESC`, [p.companyId])).rows
      .map(r => ({ currency: r.currency, date: r.date, rate: Number(r.rate) }))
  })
  app.put('/fx-rates', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Choose a currency.'), date: dateStr,
      rate: z.union([z.string(), z.number()]).transform((v, ctx) => { try { return parseDec(v, 'Rate', { min: '0.000001', dp: 6 }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER } }),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.currency === await baseCurrency(tx, p.companyId)) throw conflict('The base currency has no exchange rate.')
      const before = (await tx.query('SELECT rate FROM fx_rate WHERE company_id=$1 AND currency=$2 AND rate_date=$3', [p.companyId, b.currency, b.date])).rows[0] ?? null
      await tx.query(`INSERT INTO fx_rate (company_id, currency, rate_date, rate, set_by) VALUES ($1,$2,$3,$4,$5)
                      ON CONFLICT (company_id, currency, rate_date) DO UPDATE SET rate=EXCLUDED.rate, set_by=EXCLUDED.set_by, set_at=now()`,
        [p.companyId, b.currency, b.date, b.rate.toFixed(6), p.userId])
      await audit(tx, p, 'set', 'fx_rate', `${b.currency}:${b.date}`, before, { rate: b.rate.toFixed() }, req.ip)
      return { currency: b.currency, date: b.date, rate: Number(b.rate) }
    })
  })

  /**
   * Month-end revaluation: each open foreign-currency invoice and bill is valued at the rate on the date; the difference
   * from its book value goes to exchange gain/loss, and is reversed the next day (the realised difference is booked on settlement).
   */
  app.post('/fx/revalue', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ date: dateStr, branchId: z.string().optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const done = await tx.query(`SELECT 1 FROM journal j WHERE j.company_id=$1 AND j.source_type='fx_revaluation' AND j.journal_date=$2
                                         AND NOT EXISTS (SELECT 1 FROM fx_revaluation_cancel c WHERE c.company_id=j.company_id AND c.run_id=j.source_id) LIMIT 1`, [p.companyId, b.date])
      if (done.rowCount) throw conflict(`Foreign balances were already revalued on ${b.date}.`)
      const rateOn = async (c: string) => (await tx.query<{ rate: string }>(`SELECT rate FROM fx_rate WHERE company_id=$1 AND currency=$2 AND rate_date <= $3 ORDER BY rate_date DESC LIMIT 1`, [p.companyId, c, b.date])).rows[0]?.rate
      const docs = [
        ...(await tx.query<{ kind: 'ar'; party: string; branch: string; currency: string; fx_rate: string; open: string }>(
          `SELECT 'ar' AS kind, customer_id AS party, branch_id AS branch, currency, fx_rate, total - paid - credited AS open FROM sales_invoice
            WHERE company_id=$1 AND currency IS NOT NULL AND doc_date <= $2 AND total - paid - credited > 0`, [p.companyId, b.date])).rows,
        ...(await tx.query<{ kind: 'ap'; party: string; branch: string; currency: string; fx_rate: string; open: string }>(
          `SELECT 'ap' AS kind, supplier_id AS party, branch_id AS branch, currency, fx_rate, total - paid AS open FROM purchase_bill
            WHERE company_id=$1 AND currency IS NOT NULL AND doc_date <= $2 AND total - paid > 0`, [p.companyId, b.date])).rows,
      ]
      // each branch's receivables and payables are revalued in a journal of that branch, with its own gain or loss,
      // so every branch's trial balance still agrees
      const byBranch = new Map<string, { lines: PostLine[]; net: Decimal }>()
      const missing = new Set<string>()
      for (const d of docs) {
        const r = await rateOn(d.currency)
        if (!r) { missing.add(d.currency); continue }
        const now = r2(D(d.open).div(d.fx_rate).mul(r))
        const delta: Decimal = now.minus(d.open) // + : receivable worth more / payable owes more
        if (delta.isZero()) continue
        const g = byBranch.get(d.branch) ?? { lines: [], net: D(0) }
        byBranch.set(d.branch, g)
        if (d.kind === 'ar') { g.lines.push(delta.gt(0) ? { purpose: 'ar', debit: delta, partyId: d.party, branchId: d.branch } : { purpose: 'ar', credit: delta.neg(), partyId: d.party, branchId: d.branch }); g.net = g.net.plus(delta) }
        else { g.lines.push(delta.gt(0) ? { purpose: 'ap', credit: delta, partyId: d.party, branchId: d.branch } : { purpose: 'ap', debit: delta.neg(), partyId: d.party, branchId: d.branch }); g.net = g.net.minus(delta) }
      }
      if (missing.size) throw conflict(`Set the rate for ${[...missing].join(', ')} on or before ${b.date} first.`)
      if (!byBranch.size) return { journal: null, reversal: null, amount: '0.00', documents: docs.length, journals: [] }
      const id = randomUUID()
      const flip = (l: PostLine): PostLine => ({ ...l, debit: l.credit, credit: l.debit })
      // the branch asked for (if any) is posted first; the rest in branch order
      const order = [...byBranch.keys()].sort((x, y) => (x === b.branchId ? -1 : y === b.branchId ? 1 : x.localeCompare(y)))
      const posted: { branchId: string; journal: string | null; reversal: string | null; amount: string }[] = []
      let net = D(0)
      for (const branchId of order) {
        const g = byBranch.get(branchId)!
        const lines = [...g.lines, g.net.gt(0) ? { purpose: 'fx_unrealised', credit: g.net, branchId } : { purpose: 'fx_unrealised', debit: g.net.neg(), branchId }]
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId, sourceType: 'fx_revaluation', sourceId: id, narration: `Revaluation of foreign balances at ${b.date} rates`, lines })
        const rv = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: addDays(b.date, 1), branchId, sourceType: 'fx_revaluation_reversal', sourceId: id, narration: `Reversal of the ${b.date} revaluation`, lines: lines.map(flip) })
        posted.push({ branchId, journal: j?.docNo ?? null, reversal: rv?.docNo ?? null, amount: g.net.toFixed(2) })
        net = net.plus(g.net)
      }
      const jn = posted.map(x => x.journal).filter(Boolean).join(', ') || null, rn = posted.map(x => x.reversal).filter(Boolean).join(', ') || null
      await audit(tx, p, 'post', 'fx_revaluation', id, null, { date: b.date, amount: net.toFixed(2), journal: jn, reversal: rn, branches: posted }, req.ip)
      return { journal: jn, reversal: rn, amount: net.toFixed(2), documents: docs.length, journals: posted }
    })
  })
}
