import { moveNotes } from './docnotes.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, conflict, forbidden, notFound, type Principal } from '../access.js'
import { me } from '../app.js'
import { changeMaster } from '../process/masters.js'
import { readMaster, writeMaster } from './masters.js'
import { today } from '../stock.js'

/* CRM stage 1, customer 360: a customer entered twice becomes one. What is still only CRM moves to the customer that stays:
   contact persons, addresses, activities, leads, and the enquiries and deals nothing was quoted or ordered on. Every document
   and ledger entry stays with the customer it was made for, and an open one is finished there; that customer is switched off,
   so nothing new starts on it. */

/** What can be taken from the other customer, and the fields that go together. */
const TAKE = {
  contact: ['contact', 'contactTitle'], phone: ['phone', 'phoneCode'], email: ['email'], trn: ['trn', 'vatStatus', 'vatTreatment'],
  address: ['address', 'address2', 'area', 'city', 'state', 'country', 'poBox', 'postalCode'], licence: ['tradeLicenceNo', 'tradeLicenceExpiry'],
  category: ['category'], customerType: ['customerType'],
} as const
type Take = keyof typeof TAKE
const TAKES = Object.keys(TAKE) as Take[]

const manager = (p: Principal) => { if (!can(p, 'crm', 'post') || !can(p, 'crm', 'export')) throw forbidden('Only a sales manager can merge customers.') }
const empty = (x: unknown) => x === null || x === undefined || x === ''

interface Row { id: string; code: string; name: string; active: boolean; merged_into: string | null; unapproved: boolean }
async function pair(tx: Tx, p: Principal, id: string, from: string) {
  if (from === id) throw badRequest('Choose another customer to merge into this one.')
  const rows = (await tx.query<Row>(`SELECT id, code, name, active, merged_into, unapproved FROM party WHERE company_id=$1 AND kind='customer' AND id = ANY($2) ORDER BY id FOR UPDATE`, [p.companyId, [id, from]])).rows
  const keep = rows.find(r => r.id === id), gone = rows.find(r => r.id === from)
  if (!keep || !gone) throw notFound('Customer')
  for (const r of [keep, gone]) {
    if (r.merged_into) throw conflict(`${r.code} · ${r.name} was already merged into another customer.`)
    if (r.unapproved) throw conflict(`${r.code} · ${r.name} is waiting for approval. Approve or reject it first.`)
  }
  if (!keep.active) throw conflict(`${keep.code} · ${keep.name} is inactive. Make it active before merging another customer into it.`)
  // the counter sells to its own customer by its id
  if (from === 'c-walkin') throw conflict(`${gone.name} is used by counter sales and cannot be merged into another customer.`)
  return { keep, gone }
}

const NOTHING_MADE = { enquiry: 'quote_id IS NULL', deal: 'quote_id IS NULL AND so_id IS NULL' }
/** How much would move, and what stays under the other customer's own name. */
async function counts(tx: Tx, companyId: string, from: string) {
  const r = (await tx.query<Record<string, string>>(`SELECT
      (SELECT count(*) FROM crm_contact WHERE company_id=$1 AND party_id=$2) AS contacts,
      (SELECT count(*) FROM party_address WHERE company_id=$1 AND party_id=$2) AS addresses,
      (SELECT count(*) FROM crm_activity WHERE company_id=$1 AND rel_kind='customer' AND rel_id=$2) AS activities,
      (SELECT count(*) FROM deal WHERE company_id=$1 AND customer_id=$2 AND ${NOTHING_MADE.deal}) AS deals,
      (SELECT count(*) FROM enquiry WHERE company_id=$1 AND customer_id=$2 AND ${NOTHING_MADE.enquiry}) AS enquiries,
      (SELECT count(*) FROM quotation WHERE company_id=$1 AND customer_id=$2 AND status IN ('draft','ready','sent')) AS quotations,
      (SELECT count(*) FROM sales_order WHERE company_id=$1 AND customer_id=$2 AND status IN ('draft','confirmed','partly_invoiced')) AS orders,
      (SELECT count(*) FROM sales_invoice WHERE company_id=$1 AND customer_id=$2) AS invoices`, [companyId, from])).rows[0]!
  const n = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])) as Record<'contacts' | 'addresses' | 'activities' | 'deals' | 'enquiries' | 'quotations' | 'orders' | 'invoices', number>
  return { moves: { contacts: n.contacts, addresses: n.addresses, activities: n.activities, deals: n.deals, enquiries: n.enquiries }, stays: { quotations: n.quotations, orders: n.orders, invoices: n.invoices } }
}

export async function customerMergeRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/customers/:id/merge', async req => {
    const p = me(req)
    manager(p)
    const { id } = req.params as { id: string }, { from } = z.object({ from: z.string().min(1) }).parse(req.query)
    return withCompany(db, p.companyId, async tx => { await pair(tx, p, id, from); return counts(tx, p.companyId, from) })
  })

  app.post('/customers/:id/merge', async req => {
    const p = me(req)
    manager(p)
    const { id } = req.params as { id: string }
    const b = z.object({ from: z.string().min(1, 'Choose the other customer.'), take: z.array(z.enum(TAKES as [Take, ...Take[]])).default([]) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const { keep, gone } = await pair(tx, p, id, b.from)
      const mine = (await readMaster(tx, p.companyId, 'customer', id))!, theirs = (await readMaster(tx, p.companyId, 'customer', gone.id))!
      const moved = await counts(tx, p.companyId, gone.id)

      // the other one first: its TRN is then free for the one that stays
      await tx.query('UPDATE party SET active=false, merged_into=$3, merged_on=$4, merged_by=$5, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, gone.id, id, today(), p.userId])
      // customers merged into the other one earlier now lead here too
      await tx.query('UPDATE party SET merged_into=$3 WHERE company_id=$1 AND merged_into=$2', [p.companyId, gone.id, id])

      const arg = [p.companyId, gone.id, id]
      const hasMain = (await tx.query('SELECT 1 FROM crm_contact WHERE company_id=$1 AND party_id=$2 AND is_primary', [p.companyId, id])).rowCount
      await tx.query(`UPDATE crm_contact SET party_id=$3, is_primary=is_primary AND $4, version=version+1 WHERE company_id=$1 AND party_id=$2`, [...arg, !hasMain])
      const hasDefault = (await tx.query('SELECT 1 FROM party_address WHERE company_id=$1 AND party_id=$2 AND is_default_delivery AND active', [p.companyId, id])).rowCount
      await tx.query(`UPDATE party_address SET party_id=$3, is_default_delivery=is_default_delivery AND $4, version=version+1 WHERE company_id=$1 AND party_id=$2`, [...arg, !hasDefault])
      await tx.query(`UPDATE crm_activity SET rel_id=$3, version=version+1 WHERE company_id=$1 AND rel_kind='customer' AND rel_id=$2`, arg)
      await tx.query('UPDATE crm_lead SET customer_id=$3 WHERE company_id=$1 AND customer_id=$2', arg)
      await moveNotes(tx, p.companyId, { kind: 'customer', id: arg[1]! }, { kind: 'customer', id: arg[2]! })
      await tx.query('UPDATE crm_message SET party_id=$3 WHERE company_id=$1 AND party_id=$2', arg)
      await tx.query('UPDATE crm_ticket SET customer_id=$3, version=version+1 WHERE company_id=$1 AND customer_id=$2', arg)
      await tx.query(`UPDATE deal SET customer_id=$3, version=version+1 WHERE company_id=$1 AND customer_id=$2 AND ${NOTHING_MADE.deal}`, arg)
      await tx.query(`UPDATE enquiry SET customer_id=$3 WHERE company_id=$1 AND customer_id=$2 AND ${NOTHING_MADE.enquiry}`, arg)

      // details: an empty one is filled from the other customer, one that both have is changed only where asked
      const took = TAKES.filter(t => !empty(theirs[TAKE[t][0]]) && theirs[TAKE[t][0]] !== mine[TAKE[t][0]] && (b.take.includes(t) || empty(mine[TAKE[t][0]])))
      let waiting: unknown
      if (took.length) {
        const next = { ...mine, ...Object.fromEntries(took.flatMap(t => TAKE[t].map(f => [f, theirs[f]]))) }
        // the same checks, and the same approval where one is set, as a change made on the customer's own form
        waiting = (await changeMaster(tx, p, 'customer', id, { payload: next, ip: req.ip }, () => writeMaster(tx, p, 'customer', id, next, req.ip))).waiting
      }
      await audit(tx, p, 'merge', 'customer', id, null, { mergedCode: gone.code, mergedName: gone.name, took, ...moved }, req.ip)
      await audit(tx, p, 'merged_into', 'customer', gone.id, { active: gone.active }, { into: `${keep.code} · ${keep.name}` }, req.ip)
      return { id, took, ...moved, ...(waiting ? { waiting } : {}) }
    })
  })
}
