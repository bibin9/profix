import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, requireBranch, notFound, badRequest, conflict, changedSince, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { D, r2, parseDecIn, Decimal } from '../money.js'
import { postJournal } from '../ledger.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

/* Fixed assets (Finance > Fixed Assets, full test 9 Dec): straight-line depreciation each month from the month after
   purchase until the salvage value is reached; each month posted once, after it has ended. A sale or scrapping clears
   the cost and the depreciation and books the gain or loss. */
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
export const ASSET_CATEGORIES = ['Equipment', 'Warehouse equipment', 'Vehicles', 'Furniture', 'IT equipment', 'Buildings']

interface Row { id: string; no: string; name: string; category: string; account: string; branchId: string; purchaseDate: string; cost: string; salvage: string; lifeMonths: number; createdBy: string | null; rev: string
  depreciated: { month: string; amount: string; journalNo: string | null }[]; disposed: { date: string; proceeds: string; gainLoss: string; journalNo: string | null } | null }

async function read(tx: Tx, companyId: string, id?: string): Promise<Row[]> {
  const a = (await tx.query<Omit<Row, 'depreciated' | 'disposed'>>(
    `SELECT id, doc_no AS no, name, category, account, branch_id AS "branchId", to_char(purchase_date,'YYYY-MM-DD') AS "purchaseDate", cost, salvage, life_months AS "lifeMonths", created_by AS "createdBy", xmin::text AS rev
       FROM fixed_asset WHERE company_id=$1 AND ($2::text IS NULL OR id=$2) ORDER BY doc_no`, [companyId, id ?? null])).rows
  if (!a.length) return []
  const ids = a.map(x => x.id)
  const dep = (await tx.query<{ id: string; month: string; amount: string; journalNo: string | null }>(
    'SELECT asset_id AS id, month, amount, journal_no AS "journalNo" FROM asset_depreciation WHERE company_id=$1 AND asset_id = ANY($2) ORDER BY month', [companyId, ids])).rows
  const dis = (await tx.query<{ id: string; date: string; proceeds: string; gainLoss: string; journalNo: string | null }>(
    `SELECT asset_id AS id, to_char(disposed_on,'YYYY-MM-DD') AS date, proceeds, gain_loss AS "gainLoss", journal_no AS "journalNo" FROM asset_disposal WHERE company_id=$1 AND asset_id = ANY($2)`, [companyId, ids])).rows
  return a.map(x => {
    const d = dis.find(y => y.id === x.id)
    return { ...x, depreciated: dep.filter(y => y.id === x.id).map(y => ({ month: y.month, amount: y.amount, journalNo: y.journalNo })), disposed: d ? { date: d.date, proceeds: d.proceeds, gainLoss: d.gainLoss, journalNo: d.journalNo } : null }
  })
}
const accumulated = (a: Row) => a.depreciated.reduce((s, x) => s.plus(x.amount), D(0))
const left = (a: Row) => D(a.cost).minus(a.salvage).minus(accumulated(a))
const monthly = (a: Row) => r2(D(a.cost).minus(a.salvage).div(a.lifeMonths))
const chargeFor = (a: Row, month: string): Decimal => (a.disposed || a.purchaseDate.slice(0, 7) >= month || a.depreciated.some(x => x.month === month) || !left(a).gt(0)) ? D(0) : Decimal.min(monthly(a), left(a))

/** The months from `from` through `to` with depreciation not yet posted, and for how many assets (the Period Close checklist). */
export async function depreciationDue(tx: Tx, companyId: string, months: string[]) {
  const rows = await read(tx, companyId)
  return months.map(m => ({ month: m, n: rows.filter(a => chargeFor(a, m).gt(0)).length })).filter(x => x.n)
}

async function account(tx: Tx, companyId: string, code: string) {
  return (await tx.query<{ type: string; active: boolean; bank: boolean; purpose: string | null }>('SELECT type, active, bank, purpose FROM account WHERE company_id=$1 AND code=$2', [companyId, code])).rows[0]
}
async function byPurpose(tx: Tx, companyId: string, purpose: string) {
  const c = (await tx.query<{ code: string }>('SELECT code FROM account WHERE company_id=$1 AND purpose=$2', [companyId, purpose])).rows[0]?.code
  if (!c) throw badRequest(`The ${purpose.replace('_', ' ')} account is missing from the chart of accounts.`)
  return c
}

export async function assetRoutes(app: FastifyInstance) {
  const db = app.db
  const visible = (p: Principal, a: Row) => canBranch(p, a.branchId)
  /** Edit until it is sold or scrapped. Once a month is depreciated, what that was worked out from stays. */
  const shape = (p: Principal, a: Row) => ({ ...a, canEdit: !a.disposed && can(p, 'finance', 'post') && canBranch(p, a.branchId), locked: a.depreciated.length > 0 })
  const AssetIn = z.object({
    name: z.string().trim().min(1, 'Name the asset.').max(120), category: z.string().trim().min(1).max(60).default('Equipment'), account: z.string().min(1, 'Choose a fixed asset account.'),
    branchId: z.string().min(1, 'Choose the cost centre.'), purchaseDate: z.string().regex(dateRe, 'Enter the date it was bought.'), cost: z.union([z.string(), z.number()]),
    salvage: z.union([z.string(), z.number()]).default(0), lifeMonths: z.number().int('Enter its useful life in whole months.').min(1, 'Enter its useful life in months.').max(600, 'A useful life of up to 600 months.'),
  })
  const amountsOf = (b: z.infer<typeof AssetIn>) => {
    const cost = parseDecIn(b.cost === '' ? 0 : b.cost, 'Cost', { min: 0, dp: 2, max: '999999999999' }), salvage = parseDecIn(b.salvage === '' ? 0 : b.salvage, 'Salvage value', { min: 0, dp: 2, max: '999999999999' })
    if (!cost.gt(0)) throw badRequest('Enter what the asset cost.')
    if (salvage.gte(cost)) throw badRequest('Salvage value must be less than the cost.')
    if (b.purchaseDate > today()) throw badRequest('The purchase date cannot be in the future.')
    return { cost, salvage }
  }
  const checkPlace = async (tx: Tx, p: Principal, b: { account?: string; branchId?: string }) => {
    if (b.account) {
      const acc = await account(tx, p.companyId, b.account)
      if (!acc || !acc.active || acc.type !== 'Asset' || acc.bank || acc.purpose) throw badRequest('Choose a fixed asset account.')
    }
    if (b.branchId && !(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
  }

  app.get('/assets', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => (await read(tx, p.companyId)).filter(a => visible(p, a)).map(a => shape(p, a)))
  })

  app.post('/assets', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = AssetIn.parse(req.body)
    checkFields(b, null, { name: 'name' })
    const { cost, salvage } = amountsOf(b)
    requireBranch(p, b.branchId)
    return withCompany(db, p.companyId, async tx => {
      await checkPlace(tx, p, b)
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'AST', b.purchaseDate)
      await tx.query(`INSERT INTO fixed_asset (company_id, id, doc_no, name, category, account, branch_id, purchase_date, cost, salvage, life_months, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [p.companyId, id, no, b.name, b.category, b.account, b.branchId, b.purchaseDate, cost.toFixed(2), salvage.toFixed(2), b.lifeMonths, p.userId])
      await audit(tx, p, 'create', 'fixed_asset', id, null, { no, name: b.name, cost: cost.toFixed(2), lifeMonths: b.lifeMonths }, req.ip)
      return shape(p, (await read(tx, p.companyId, id))[0]!)
    })
  })

  /** Correct an asset. Nothing is posted by adding one, so all of it can change until its first month is depreciated; then only its name and category. */
  app.put('/assets/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = req.params as { id: string }
    const b = AssetIn.extend({ rev: z.string().max(40) }).parse(req.body)
    const { cost, salvage } = amountsOf(b)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`dep:${p.companyId}`])
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`asset:${p.companyId}:${id}`])
      const a = (await read(tx, p.companyId, id))[0]
      if (!a || !visible(p, a)) throw notFound('Asset')
      requireBranch(p, a.branchId)
      if (a.disposed) throw conflict(`${a.no} was already disposed of.`)
      if (a.rev !== b.rev) throw changedSince(a.no)
      checkFields(b, a, { name: 'name' })
      const next = { name: b.name, category: b.category, account: b.account, branchId: b.branchId, purchaseDate: b.purchaseDate, cost: cost.toFixed(2), salvage: salvage.toFixed(2), lifeMonths: b.lifeMonths }
      const was = { name: a.name, category: a.category, account: a.account, branchId: a.branchId, purchaseDate: a.purchaseDate, cost: D(a.cost).toFixed(2), salvage: D(a.salvage).toFixed(2), lifeMonths: a.lifeMonths }
      if (a.depreciated.length && (['account', 'branchId', 'purchaseDate', 'cost', 'salvage', 'lifeMonths'] as const).some(k => next[k] !== was[k])) throw conflict(`${a.no} is already being depreciated, so only its name and category can change.`)
      if (next.branchId !== was.branchId) requireBranch(p, next.branchId)
      await checkPlace(tx, p, { account: next.account !== was.account ? next.account : undefined, branchId: next.branchId !== was.branchId ? next.branchId : undefined })
      await tx.query('UPDATE fixed_asset SET name=$3, category=$4, account=$5, branch_id=$6, purchase_date=$7, cost=$8, salvage=$9, life_months=$10 WHERE company_id=$1 AND id=$2',
        [p.companyId, id, next.name, next.category, next.account, next.branchId, next.purchaseDate, next.cost, next.salvage, next.lifeMonths])
      await audit(tx, p, 'update', 'fixed_asset', id, was, next, req.ip)
      return shape(p, (await read(tx, p.companyId, id))[0]!)
    })
  })

  /** One month's depreciation for every asset that owes it, on the month's last day, once the month has ended. */
  app.post('/assets/depreciate', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = z.object({ month: z.string().regex(monthRe, 'Choose the month.') }).parse(req.body)
    const date = monthEnd(b.month)
    if (date > today()) throw badRequest(`${b.month} has not ended yet. Post it from ${date}.`)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`dep:${p.companyId}`])
      const due = (await read(tx, p.companyId)).filter(a => visible(p, a) && chargeFor(a, b.month).gt(0))
      if (!due.length) throw conflict(`Nothing to depreciate for ${b.month}.`)
      const dep = await byPurpose(tx, p.companyId, 'depreciation'), accDep = await byPurpose(tx, p.companyId, 'acc_dep')
      const done = []
      for (const a of due) {
        const amt = chargeFor(a, b.month)
        const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date, branchId: a.branchId, sourceType: 'depreciation', sourceId: a.id, narration: `${a.no} depreciation ${b.month}: ${a.name}`,
          lines: [{ account: dep, debit: amt }, { account: accDep, credit: amt }] })
        await tx.query('INSERT INTO asset_depreciation (company_id, asset_id, month, amount, journal_no, posted_by) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, a.id, b.month, amt.toFixed(2), j?.docNo ?? null, p.userId])
        await audit(tx, p, 'post', 'fixed_asset', a.id, null, { month: b.month, amount: amt.toFixed(2), journal: j?.docNo ?? null }, req.ip)
        done.push({ id: a.id, no: a.no, amount: amt.toFixed(2), journal: j?.docNo ?? null })
      }
      return { month: b.month, date, posted: done }
    })
  })

  /** Sold or scrapped: Dr Accumulated Depreciation, Cr the asset at cost, Dr the bank with what it fetched; the rest is a gain or loss. */
  app.post('/assets/:id/dispose', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ date: z.string().regex(dateRe, 'Enter the date.'), proceeds: z.union([z.string(), z.number()]).default(0), bankAccount: z.string().nullish() }).parse(req.body)
    const proceeds = parseDecIn(b.proceeds === '' ? 0 : b.proceeds, 'Sale proceeds', { min: 0, dp: 2, max: '999999999999' })
    if (b.date > today()) throw badRequest('The date cannot be in the future.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`asset:${p.companyId}:${id}`])
      const a = (await read(tx, p.companyId, id))[0]
      if (!a || !visible(p, a)) throw notFound('Asset')
      requireBranch(p, a.branchId)
      if (a.disposed) throw conflict(`${a.no} was already disposed of.`)
      if (b.date < a.purchaseDate) throw badRequest('It cannot be disposed of before it was bought.')
      if (proceeds.gt(0)) { const bank = b.bankAccount ? await account(tx, p.companyId, b.bankAccount) : undefined; if (!bank || !bank.active || !bank.bank) throw badRequest('Choose the bank or cash account the money went to.') }
      const acc = accumulated(a), nbv = D(a.cost).minus(acc), gl = proceeds.minus(nbv)
      const accDep = await byPurpose(tx, p.companyId, 'acc_dep')
      const lines: { account: string; debit?: Decimal; credit?: Decimal }[] = [{ account: accDep, debit: acc }, { account: a.account, credit: D(a.cost) }]
      if (proceeds.gt(0)) lines.push({ account: b.bankAccount!, debit: proceeds })
      if (gl.gt(0)) lines.push({ account: await byPurpose(tx, p.companyId, 'disposal_gain'), credit: gl })
      else if (gl.lt(0)) lines.push({ account: await byPurpose(tx, p.companyId, 'disposal_loss'), debit: gl.neg() })
      const j = await postJournal(tx, { companyId: p.companyId, userId: p.userId, date: b.date, branchId: a.branchId, sourceType: 'asset_disposal', sourceId: a.id, narration: `Disposal of ${a.no} ${a.name}`, lines })
      await tx.query('INSERT INTO asset_disposal (company_id, asset_id, disposed_on, proceeds, bank, gain_loss, journal_no, posted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [p.companyId, a.id, b.date, proceeds.toFixed(2), proceeds.gt(0) ? b.bankAccount : null, gl.toFixed(2), j?.docNo ?? null, p.userId])
      await audit(tx, p, 'dispose', 'fixed_asset', a.id, null, { date: b.date, proceeds: proceeds.toFixed(2), gainLoss: gl.toFixed(2), journal: j?.docNo ?? null }, req.ip)
      return (await read(tx, p.companyId, id))[0]
    })
  })
}
