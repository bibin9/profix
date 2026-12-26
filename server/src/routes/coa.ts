import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, cq, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, badRequest, conflict, notFound } from '../access.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

/** The fixed primary groups (as in Tally), by id and nature; the screens show their names. Your own groups go under them. */
export const PRIMARY_GROUPS: Record<string, string> = {
  'g-fixed': 'Asset', 'g-investments': 'Asset', 'g-current-assets': 'Asset', 'g-bank': 'Asset', 'g-cash': 'Asset', 'g-debtors': 'Asset', 'g-stock': 'Asset',
  'g-loans-adv': 'Asset', 'g-deposits': 'Asset', 'g-loans': 'Liability', 'g-current-liab': 'Liability', 'g-duties': 'Liability', 'g-creditors': 'Liability',
  'g-provisions': 'Liability', 'g-capital': 'Equity', 'g-reserves': 'Equity', 'g-sales': 'Income', 'g-direct-inc': 'Income', 'g-indirect-inc': 'Income',
  'g-purchase': 'Expense', 'g-direct-exp': 'Expense', 'g-indirect-exp': 'Expense',
}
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
async function checkName(tx: Tx, companyId: string, name: string, self?: string) {
  if (PRIMARY_NAMES.includes(name.toLowerCase())) throw conflict(`${name} is a main group. Use a different name.`)
  if ((await tx.query('SELECT 1 FROM account_group WHERE company_id=$1 AND lower(name)=lower($2) AND id IS DISTINCT FROM $3', [companyId, name, self ?? null])).rowCount) throw conflict(`A group called ${name} already exists.`)
  if ((await tx.query('SELECT 1 FROM account WHERE company_id=$1 AND lower(name)=lower($2)', [companyId, name])).rowCount) throw conflict(`${name} is already an account name. Use a different group name.`)
}

/**
 * Account groups and sub-groups (Tally style) and compound units. Groups nest as deep as needed; a group's nature comes from
 * the primary group at its top, so an account only moves between groups of its own nature.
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

  /** Rename or move under another group of the same nature (never under itself or its own sub-groups). */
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
      if (b.parentId !== before.parentId) {
        const type = await groupType(tx, p.companyId, b.parentId)
        if (!type) throw badRequest('Choose the group it goes under.')
        if (type !== before.type) throw badRequest(`${before.name} holds ${before.type.toLowerCase()} accounts, so it can only move under another ${before.type.toLowerCase()} group.`)
        // not under itself or one of its own sub-groups
        for (let g: string | undefined = b.parentId, n = 0; g && n < 100; n++) {
          if (g === id) throw badRequest('A group can’t go under itself or one of its own sub-groups.')
          g = (await tx.query<{ parent_id: string }>('SELECT parent_id FROM account_group WHERE company_id=$1 AND id=$2', [p.companyId, g])).rows[0]?.parent_id
        }
      }
      const r = await tx.query('UPDATE account_group SET name=$3, parent_id=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$5', [p.companyId, id, b.name, b.parentId, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this group after you opened it. Reload and try again.')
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
