import { wrongWayRound } from '../packPrices.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, badRequest, conflict, notFound } from '../access.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'
import { PRIMARY_GROUPS } from '../primaryGroups.js'
import { itemsOnAccount } from '../itemLedger.js'

const PRIMARY_NAMES = ['Fixed Assets', 'Investments', 'Current Assets', 'Bank Accounts', 'Cash-in-Hand', 'Sundry Debtors', 'Stock-in-Hand', 'Loans & Advances (Asset)', 'Deposits (Asset)',
  'Loans (Liability)', 'Current Liabilities', 'Duties & Taxes', 'Sundry Creditors', 'Provisions', 'Capital Account', 'Reserves & Surplus', 'Sales Accounts', 'Direct Incomes',
  'Indirect Incomes', 'Purchase Accounts', 'Direct Expenses', 'Indirect Expenses'].map(n => n.toLowerCase())

interface GroupRow { id: string; name: string; parentId: string; type: string; version: number }
const GCOLS = 'id, name, parent_id AS "parentId", type, version'

/** The nature of a group (primary or the company's own), or null when there is no such group. */
export async function groupType(tx: Tx, companyId: string, id: string): Promise<string | null> {
  if (PRIMARY_GROUPS[id]) return PRIMARY_GROUPS[id]!
  return (await tx.query<{ type: string }>('SELECT type FROM account_group WHERE company_id=$1 AND id=$2', [companyId, id])).rows[0]?.type ?? null
}
export interface MovedAccount { code: string; name: string; type: string; bank: boolean; system: boolean; purpose: string | null; itemUse: string[] }
export const MOVE_COLS = 'code, name, type, bank, system, purpose, item_use AS "itemUse"'
/** The system accounts that are income or expense by what they are for: they may go anywhere and come back. The others hold a
 *  running balance (customers, stock, VAT …), whatever group they are under now. The same list is in src/lib/coa.ts. */
export const PL_PURPOSES = new Set(['sales', 'interco_income', 'disposal_gain', 'fx', 'fx_unrealised', 'discount_received', 'cogs', 'price_diff', 'stock_adjust', 'mfg_absorbed', 'discount_allowed', 'cash_over_short',
  'salaries_expense', 'gratuity_expense', 'commission_expense', 'bank_charges', 'tr_interest', 'rounding', 'interco_expense', 'ct_expense', 'depreciation', 'disposal_loss'])
const isPL = (t: string) => t === 'Income' || t === 'Expense'
/** May this account take another nature? Refused only where the books would break; the screens say the same (moveBlock in src/lib/coa.ts). */
export async function checkNatureChange(tx: Tx, companyId: string, a: MovedAccount, type: string) {
  if (a.type === type) return
  if (a.bank && type !== 'Asset') throw conflict(`${a.name} is a bank or cash account, so it stays under an asset group.`)
  if (a.system && !(a.purpose ? PL_PURPOSES.has(a.purpose) : a.code >= '4000') && isPL(type)) throw conflict(`${a.name} holds a balance PROfixs keeps from your documents, so it stays under an asset, liability or equity group.`)
  const used = await itemsOnAccount(tx, companyId, a.code)
  if (used) throw conflict(`${a.code} ${a.name} is the ledger of ${used}. Choose another account on the item first.`)
  if (a.itemUse.length) throw conflict(`${a.name} holds entries of items, so it stays under groups of its own nature.`)
}
async function checkName(tx: Tx, companyId: string, name: string, self?: string) {
  if (PRIMARY_NAMES.includes(name.toLowerCase())) throw conflict(`${name} is a main group. Use a different name.`)
  if ((await tx.query('SELECT 1 FROM account_group WHERE company_id=$1 AND lower(name)=lower($2) AND id IS DISTINCT FROM $3', [companyId, name, self ?? null])).rowCount) throw conflict(`A group called ${name} already exists.`)
  if ((await tx.query('SELECT 1 FROM account WHERE company_id=$1 AND lower(name)=lower($2)', [companyId, name])).rowCount) throw conflict(`${name} is already an account name. Use a different group name.`)
}

/**
 * Account groups and sub-groups (Tally style) and compound units. Groups nest as deep as needed; a group's nature comes from
 * the primary group at its top, and an account moved to a group takes its nature (client, 29 Dec: a ledger may move to any group).
 */
export async function coaRoutes(app: FastifyInstance) {
  const db = app.db
  const name = z.string().trim().min(1, 'Enter a group name.').max(80).transform(s => s.replace(/\s+/g, ' '))

  app.get('/account-groups', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return (await cq(db, p.companyId, `SELECT ${GCOLS} FROM account_group WHERE company_id=$1 ORDER BY lower(name)`, [p.companyId])).rows
  })

  app.post('/account-groups', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const b = z.object({ name, parentId: z.string().min(1, 'Choose the group it goes under.') }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      const type = await groupType(tx, p.companyId, b.parentId)
      if (!type) throw badRequest('Choose the group it goes under.')
      await checkName(tx, p.companyId, b.name)
      const id = `grp-${randomUUID().slice(0, 8)}`
      await tx.query('INSERT INTO account_group (company_id, id, name, parent_id, type) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, b.name, b.parentId, type])
      await audit(tx, p, 'create', 'account_group', id, null, { ...b, type }, req.ip)
      return (await tx.query<GroupRow>(`SELECT ${GCOLS} FROM account_group WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** Rename or move under any other group (never under itself or its own sub-groups); what is in it takes the new nature. */
  app.put('/account-groups/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const id = (req.params as { id: string }).id
    if (PRIMARY_GROUPS[id]) throw conflict('Main groups are fixed. Create a sub-group under it instead.')
    const b = z.object({ name, parentId: z.string().min(1), version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query<GroupRow>(`SELECT ${GCOLS} FROM account_group WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!before) throw notFound('Group')
      checkFields(b, before, { name: 'name' })
      await checkName(tx, p.companyId, b.name, id)
      let type: string | null = before.type
      if (b.parentId !== before.parentId) {
        type = await groupType(tx, p.companyId, b.parentId)
        if (!type) throw badRequest('Choose the group it goes under.')
        // not under itself or one of its own sub-groups
        for (let g: string | undefined = b.parentId, n = 0; g && n < 100; n++) {
          if (g === id) throw badRequest('A group can’t go under itself or one of its own sub-groups.')
          g = (await tx.query<{ parent_id: string }>('SELECT parent_id FROM account_group WHERE company_id=$1 AND id=$2', [p.companyId, g])).rows[0]?.parent_id
        }
      }
      const r = await tx.query('UPDATE account_group SET name=$3, parent_id=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$5', [p.companyId, id, b.name, b.parentId, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this group after you opened it. Reload and try again.')
      if (type !== before.type) {
        const inside = (await tx.query<{ id: string }>(
          `WITH RECURSIVE t AS (SELECT id FROM account_group WHERE company_id=$1 AND id=$2
             UNION SELECT g.id FROM account_group g JOIN t ON g.parent_id=t.id WHERE g.company_id=$1) SELECT id FROM t`, [p.companyId, id])).rows.map(x => x.id)
        const accounts = (await tx.query<MovedAccount>(`SELECT ${MOVE_COLS} FROM account WHERE company_id=$1 AND group_id = ANY($2) AND type=$3 ORDER BY code FOR UPDATE`, [p.companyId, inside, before.type])).rows
        for (const a of accounts) await checkNatureChange(tx, p.companyId, a, type)
        await tx.query('UPDATE account_group SET type=$3 WHERE company_id=$1 AND id = ANY($2)', [p.companyId, inside, type])
        await tx.query('UPDATE account SET type=$3, version=version+1 WHERE company_id=$1 AND code = ANY($2)', [p.companyId, accounts.map(a => a.code), type])
        for (const a of accounts) await audit(tx, p, 'update', 'account', a.code, { type: a.type }, { type, movedWithGroup: b.name }, req.ip)
      }
      await audit(tx, p, 'update', 'account_group', id, before, b, req.ip)
      return (await tx.query<GroupRow>(`SELECT ${GCOLS} FROM account_group WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** Only an empty group: no sub-groups and no accounts in it. */
  app.delete('/account-groups/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'create')
    const id = (req.params as { id: string }).id
    if (PRIMARY_GROUPS[id]) throw conflict('Main groups can’t be deleted.')
    return withCompany(db, p.companyId, async tx => {
      const g = (await tx.query<GroupRow>(`SELECT ${GCOLS} FROM account_group WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
      if (!g) throw notFound('Group')
      if ((await tx.query('SELECT 1 FROM account_group WHERE company_id=$1 AND parent_id=$2', [p.companyId, id])).rowCount) throw conflict(`Move or delete the sub-groups of ${g.name} first.`)
      if ((await tx.query('SELECT 1 FROM account WHERE company_id=$1 AND group_id=$2', [p.companyId, id])).rowCount) throw conflict(`Move the accounts in ${g.name} to another group first.`)
      await tx.query('DELETE FROM account_group WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'delete', 'account_group', id, g, null, req.ip)
      return { ok: true }
    })
  })

  // ---- Compound units ------------------------------------------------------
  app.get('/uom-compounds', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, 'SELECT code, first, factor, second FROM uom_compound WHERE company_id=$1 ORDER BY first, second, factor', [p.companyId])).rows
  })

  const CompoundIn = z.object({ first: z.string().trim().toUpperCase().min(1), second: z.string().trim().toUpperCase().min(1), factor: z.union([z.number(), z.string()]).transform(Number) })
  const compoundOf = (body: unknown) => {
    const b = CompoundIn.parse(body)
    if (!Number.isFinite(b.factor) || b.factor <= 1 || Math.round(b.factor * 1e6) !== b.factor * 1e6) throw badRequest('The conversion must be more than 1, such as 12.')
    if (b.first === b.second) throw badRequest('Pick two different units.')
    if (wrongWayRound(b.first, b.second)) throw badRequest(`One ${b.first} cannot hold ${b.factor} ${b.second}. Put the bigger unit first: ${b.second} of ${b.factor} ${b.first}.`)
    return { ...b, code: `${b.first} of ${b.factor} ${b.second}` }
  }
  const ownUnits = async (tx: Tx, companyId: string, want: string[]) => {
    const us = (await tx.query<{ code: string }>('SELECT code FROM uom WHERE company_id=$1 AND code = ANY($2) AND active', [companyId, want])).rows.map(r => r.code)
    for (const u of want) if (!us.includes(u)) throw badRequest(`${u} is not one of your units. Add it as a simple unit first.`)
  }

  /** BOX of 12 PCS: two units the company has, and how many of the second make one of the first. */
  app.post('/uom-compounds', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const { code, ...b } = compoundOf(req.body)
    return withCompany(db, p.companyId, async tx => {
      await ownUnits(tx, p.companyId, [b.first, b.second])
      if ((await tx.query('SELECT 1 FROM uom_compound WHERE company_id=$1 AND code=$2', [p.companyId, code])).rowCount) throw conflict(`${code} already exists.`)
      await tx.query('INSERT INTO uom_compound (company_id, code, first, factor, second) VALUES ($1,$2,$3,$4,$5)', [p.companyId, code, b.first, b.factor, b.second])
      await audit(tx, p, 'create', 'uom_compound', code, null, b, req.ip)
      return { code, first: b.first, factor: b.factor, second: b.second }
    })
  })

  /** Correct a compound unit. It only fills in a new pack's conversion: items keep the packs saved on them. */
  app.put('/uom-compounds/:code', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const was = (req.params as { code: string }).code
    const { code, ...b } = compoundOf(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ first: string; factor: string; second: string }>('SELECT first, factor, second FROM uom_compound WHERE company_id=$1 AND code=$2 FOR UPDATE', [p.companyId, was])).rows[0]
      if (!c) throw notFound('Compound unit')
      await ownUnits(tx, p.companyId, [b.first, b.second].filter(u => u !== c.first && u !== c.second))
      if (code !== was && (await tx.query('SELECT 1 FROM uom_compound WHERE company_id=$1 AND code=$2', [p.companyId, code])).rowCount) throw conflict(`${code} already exists.`)
      await tx.query('UPDATE uom_compound SET code=$3, first=$4, factor=$5, second=$6 WHERE company_id=$1 AND code=$2', [p.companyId, was, code, b.first, b.factor, b.second])
      await audit(tx, p, 'update', 'uom_compound', code, { ...c, factor: Number(c.factor) }, b, req.ip)
      return { code, first: b.first, factor: b.factor, second: b.second }
    })
  })
}
