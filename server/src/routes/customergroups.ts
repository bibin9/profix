import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { cq, withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, notFound, conflict, badRequest, type Principal } from '../access.js'
import { me } from '../app.js'
import { parseDec } from '../money.js'
import { changeMany } from '../process/masters.js'
import { checkFields } from '../masterFields.js'

/*
 * Customer groups for pricing (22 Dec). A group has a discount % and a price list; every customer in it gets them on new
 * sales lines unless they have their own (see migration 155 for the order). A customer is in one group: choosing them for
 * another moves them. Who: the same as price lists. Sales staff who raise quotations and orders set them; anyone who
 * sees sales or finance sees them, because their sales lines use them. A group is deleted from the common delete
 * (records.ts), once no customer is in it.
 */
const viewOnly = (p: Principal) => { if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see customer groups.') }
const editOnly = (p: Principal) => { if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can change customer groups.') }

const GroupIn = z.object({
  name: z.string().trim().min(1, 'Give the customer group a name.').max(60),
  note: z.string().trim().max(200).default(''),
  discount: z.union([z.string(), z.number()]).default('0').transform((v, ctx) => {
    try { return parseDec(String(v).trim() || '0', 'Discount %', { min: 0, max: '99.99', dp: 2 }).toFixed(2) }
    catch { ctx.addIssue({ code: 'custom', message: 'The discount is a percentage from 0 to 99.99.' }); return z.NEVER }
  }),
  priceListId: z.string().trim().max(60).nullish().transform(v => v || null),
  /** every customer in the group; left out = unchanged */
  customerIds: z.array(z.string().min(1)).max(20000).optional(),
})

async function checkList(tx: Tx, p: Principal, id: string | null, was: string | null = null) {
  if (!id || id === was) return
  if (!(await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND id=$2 AND active', [p.companyId, id])).rowCount) throw badRequest('Price list not found.')
}
async function nameFree(tx: Tx, p: Principal, name: string, self = '') {
  if ((await tx.query('SELECT 1 FROM customer_group WHERE company_id=$1 AND lower(name)=lower($2) AND id<>$3', [p.companyId, name, self])).rowCount) throw conflict(`A customer group called ${name} already exists.`)
}
/** Puts exactly these customers in the group. Each customer whose group changes gets a new version, so a form still open on them cannot put the old group back. */
async function setMembers(tx: Tx, p: Principal, groupId: string, ids: string[]) {
  const want = [...new Set(ids)]
  const found = Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM party WHERE company_id=$1 AND kind='customer' AND id = ANY($2)`, [p.companyId, want])).rows[0]!.n)
  if (found !== want.length) throw badRequest('One of the customers was not found. Reload and try again.')
  const moves = (await tx.query<{ id: string }>(`SELECT id FROM party WHERE company_id=$1 AND kind='customer' AND ((customer_group_id=$2 AND NOT (id = ANY($3))) OR (id = ANY($3) AND customer_group_id IS DISTINCT FROM $2))`, [p.companyId, groupId, want])).rows.map(r => r.id)
  return changeMany(tx, p, 'customer', moves, async () => {
    const removed = (await tx.query<{ id: string }>(`UPDATE party SET customer_group_id=NULL, version=version+1 WHERE company_id=$1 AND customer_group_id=$2 AND NOT (id = ANY($3)) RETURNING id`, [p.companyId, groupId, want])).rows.map(r => r.id)
    const added = (await tx.query<{ id: string }>(`UPDATE party SET customer_group_id=$2, version=version+1 WHERE company_id=$1 AND kind='customer' AND id = ANY($3) AND customer_group_id IS DISTINCT FROM $2 RETURNING id`, [p.companyId, groupId, want])).rows.map(r => r.id)
    return { added, removed }
  })
}
/** The customer's group chosen on their own form: left out = unchanged, null or '' = none. */
export async function partyGroup(tx: Tx, p: Principal, id: string, want: string | null | undefined, was?: string | null) {
  if (want === undefined) return
  const next = want || null
  if (next === (was ?? null)) return
  editOnly(p)
  if (next && !(await tx.query('SELECT 1 FROM customer_group WHERE company_id=$1 AND id=$2', [p.companyId, next])).rowCount) throw badRequest('Customer group not found.')
  await tx.query('UPDATE party SET customer_group_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, next])
}

const COLS = `id, name, note, discount::text AS discount, price_list_id AS "priceListId", version`

export async function customerGroupRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/customer-groups', async req => {
    const p = me(req)
    viewOnly(p)
    return (await cq(db, p.companyId, `SELECT ${COLS} FROM customer_group WHERE company_id=$1 ORDER BY lower(name)`, [p.companyId])).rows
  })

  app.post('/customer-groups', async req => {
    const p = me(req)
    editOnly(p)
    const b = GroupIn.parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      await nameFree(tx, p, b.name)
      await checkList(tx, p, b.priceListId)
      const id = randomUUID()
      await tx.query('INSERT INTO customer_group (company_id, id, name, note, discount, price_list_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)', [p.companyId, id, b.name, b.note, b.discount, b.priceListId, p.userId])
      const m = await setMembers(tx, p, id, b.customerIds ?? [])
      await audit(tx, p, 'create', 'customer_group', id, null, { name: b.name, note: b.note, discount: b.discount, priceListId: b.priceListId, customersAdded: m.added }, req.ip)
      return { id, name: b.name, customers: m.added.length }
    })
  })

  app.put('/customer-groups/:id', async req => {
    const p = me(req)
    editOnly(p)
    const id = (req.params as { id: string }).id
    const b = GroupIn.extend({ version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<{ name: string; note: string; discount: string; priceListId: string | null; version: number }>(`SELECT ${COLS} FROM customer_group WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Customer group')
      if (cur.version !== b.version) throw conflict('Someone else changed this customer group. Reload and try again.')
      checkFields(b, cur, { name: 'name' })
      await nameFree(tx, p, b.name, id)
      await checkList(tx, p, b.priceListId, cur.priceListId)
      await tx.query('UPDATE customer_group SET name=$3, note=$4, discount=$5, price_list_id=$6, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, b.note, b.discount, b.priceListId])
      const m = b.customerIds ? await setMembers(tx, p, id, b.customerIds) : { added: [], removed: [] }
      await audit(tx, p, 'update', 'customer_group', id, cur, { name: b.name, note: b.note, discount: b.discount, priceListId: b.priceListId, customersAdded: m.added, customersRemoved: m.removed }, req.ip)
      const n = Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM party WHERE company_id=$1 AND customer_group_id=$2', [p.companyId, id])).rows[0]!.n)
      return { id, name: b.name, customers: n }
    })
  })
}
