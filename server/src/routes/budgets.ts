import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, requirePerm, badRequest } from '../access.js'
import { parseDecIn } from '../money.js'
import { me } from '../app.js'

/* Budgets on the server (full test 9 Dec): yearly figures per income or expense account and cost centre. Finance
   (post) sets them; anyone who sees the books reads them. Actuals come from the ledger the screen already reads. */
export async function budgetRoutes(app: FastifyInstance) {
  const db = app.db
  app.get('/budgets', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => ({
      rows: (await tx.query<{ year: string; account: string; cc: string; amount: string }>('SELECT year, account, cc, amount FROM budget WHERE company_id=$1 ORDER BY year, account, cc', [p.companyId])).rows,
      canEdit: can(p, 'finance', 'post'),
    }))
  })
  app.put('/budgets', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ year: z.string().regex(/^\d{4}$/), cc: z.string().min(1).max(60), lines: z.array(z.object({ account: z.string().min(1).max(20), amount: z.union([z.string(), z.number()]) })).min(1).max(500) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.cc !== 'all' && b.cc !== 'HO') {
        const ok = (await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2 UNION ALL SELECT 1 FROM list_value WHERE company_id=$1 AND list=\'cost_centre\' AND code=$2', [p.companyId, b.cc])).rowCount
        if (!ok) throw badRequest('Choose a cost centre.')
      }
      const out = []
      for (const l of b.lines) {
        const amount = parseDecIn(l.amount, `Budget for ${l.account}`, { min: 0, dp: 2 })
        const a = (await tx.query<{ type: string; name: string }>('SELECT type, name FROM account WHERE company_id=$1 AND code=$2', [p.companyId, l.account])).rows[0]
        if (!a) throw badRequest(`Unknown account ${l.account}.`)
        if (a.type !== 'Expense' && a.type !== 'Income') throw badRequest(`${l.account} ${a.name}: budgets are set on income and expense accounts.`)
        const before = (await tx.query<{ amount: string }>('SELECT amount FROM budget WHERE company_id=$1 AND year=$2 AND account=$3 AND cc=$4', [p.companyId, b.year, l.account, b.cc])).rows[0]
        await tx.query(`INSERT INTO budget (company_id, year, account, cc, amount, updated_by) VALUES ($1,$2,$3,$4,$5,$6)
                        ON CONFLICT (company_id, year, account, cc) DO UPDATE SET amount=$5, updated_by=$6, updated_at=now()`, [p.companyId, b.year, l.account, b.cc, amount.toFixed(2), p.userId])
        await audit(tx, p, 'update', 'budget', `${b.year}:${l.account}:${b.cc}`, before ? { amount: before.amount } : null, { amount: amount.toFixed(2) }, req.ip)
        out.push({ year: b.year, account: l.account, cc: b.cc, amount: amount.toFixed(2) })
      }
      return { rows: out }
    })
  })
}
