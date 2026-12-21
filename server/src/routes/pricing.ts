import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { cq, withCompany, type Tx } from '../db.js'
import { can, forbidden, badRequest, notFound, conflict, type Principal } from '../access.js'
import { audit } from '../audit.js'
import { D, r2, parseDec } from '../money.js'
import { me } from '../app.js'

/*
 * Price lists and payment terms (functionality list, item 1).
 * - A price list holds a selling price per item for a group of customers; a customer buys on one list, or on the item's
 *   standard selling price. Sales staff with create rights keep the lists; anyone who may see sales or finance reads them.
 * - Payment terms split an invoice or bill into instalments with their own due dates. Finance with posting rights keeps
 *   them, gives a customer or supplier default terms, and puts terms on an unpaid document. A new credit invoice or a new
 *   bill for a party with default terms takes them, and its due date becomes the last instalment's.
 */

const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const price = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { const d = parseDec(v, field, { min: 0, dp: 2, max: '999999999' }); if (d.isZero()) throw new Error(`Enter a ${field.toLowerCase()} above zero.`); return d }
  catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const viewSales = (p: Principal) => { if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) throw forbidden('Your role cannot see price lists.') }
const editPrices = (p: Principal) => { if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can change price lists.') }
const editTerms = (p: Principal) => { if (!can(p, 'finance', 'post')) throw forbidden('Only finance can set payment terms.') }

export interface TermLine { label: string; pct: string; days: number }
const termLines = z.array(z.object({
  label: z.string().trim().max(60).default(''),
  pct: z.union([z.string(), z.number()]).transform(v => String(v).trim()),
  days: z.union([z.string(), z.number()]).transform(v => Number(v)),
})).max(12)

/** The instalments, checked: each above zero, whole days in date order, adding up to exactly 100%. */
export function checkTermLines(raw: z.infer<typeof termLines>): TermLine[] {
  const lines = raw.filter(l => l.label || (l.pct && l.pct !== '0'))
  if (!lines.length) throw badRequest('Add at least one instalment.')
  let sum = D(0)
  const out = lines.map((l, i) => {
    let pct
    try { pct = parseDec(l.pct, 'Percentage', { min: 0, dp: 2, max: 100 }) } catch { throw badRequest('Every instalment needs a percentage above zero.') }
    if (pct.isZero()) throw badRequest('Every instalment needs a percentage above zero.')
    if (!Number.isInteger(l.days) || l.days < 0 || l.days > 3650) throw badRequest('Days after the invoice date must be a whole number, 0 or more.')
    sum = sum.plus(pct)
    return { label: l.label || `Instalment ${i + 1}`, pct: pct.toString(), days: l.days }
  })
  if (!sum.eq(100)) throw badRequest(`The instalments add up to ${sum.toString()}%. They must add up to 100%.`)
  if (out.some((l, i) => i > 0 && l.days < out[i - 1]!.days)) throw badRequest('List the instalments in date order.')
  return out
}

/** A party's default terms for a new document: the terms id and the due date of the last instalment. */
export async function partyTerms(tx: Tx, companyId: string, partyId: string, date: string): Promise<{ termsId: string; due: string } | null> {
  const r = (await tx.query<{ id: string; lines: TermLine[] }>(
    `SELECT t.id, t.lines FROM party p JOIN payment_terms t ON t.company_id=p.company_id AND t.id=p.payment_terms_id WHERE p.company_id=$1 AND p.id=$2 AND t.active`, [companyId, partyId])).rows[0]
  if (!r || !r.lines.length) return null
  return { termsId: r.id, due: addDays(date, r.lines[r.lines.length - 1]!.days) }
}

export async function pricingRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- price lists ---------------- */
  app.get('/price-lists', async req => {
    const p = me(req)
    viewSales(p)
    const lists = (await cq(db, p.companyId, `SELECT id, name, note, active, version FROM price_list WHERE company_id=$1 ORDER BY lower(name)`, [p.companyId])).rows
    const prices = (await cq<{ list_id: string; sku: string; price: string }>(db, p.companyId, `SELECT list_id, sku, price FROM price_list_price WHERE company_id=$1`, [p.companyId])).rows
    return lists.map(l => ({ ...l, prices: Object.fromEntries(prices.filter(x => x.list_id === l.id).map(x => [x.sku, x.price])) }))
  })

  /** A new list: every item's price from the standard selling price or another list, moved by a percentage. */
  app.post('/price-lists', async req => {
    const p = me(req)
    editPrices(p)
    const b = z.object({ name: z.string().trim().min(1, 'Give the price list a name.').max(60), note: z.string().trim().max(200).default(''), fromList: z.string().nullish(),
      pct: z.union([z.string(), z.number()]).default('0').transform(v => String(v).trim() || '0') }).parse(req.body)
    let pct
    try { pct = parseDec(b.pct, 'Adjustment', { min: -90, max: 500, dp: 2 }) } catch { throw badRequest('Adjust prices by a percentage between -90 and 500.') }
    return withCompany(db, p.companyId, async tx => {
      if ((await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND lower(name)=lower($2)', [p.companyId, b.name])).rowCount) throw conflict(`A price list called ${b.name} already exists.`)
      if (b.fromList && !(await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND id=$2', [p.companyId, b.fromList])).rowCount) throw badRequest('The list to start from was not found.')
      const id = randomUUID()
      await tx.query('INSERT INTO price_list (company_id, id, name, note, created_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, b.name, b.note, p.userId])
      const base = (await tx.query<{ sku: string; base: string }>(
        `SELECT i.sku, COALESCE(lp.price, i.sale_price) AS base FROM item i
           LEFT JOIN price_list_price lp ON lp.company_id=i.company_id AND lp.sku=i.sku AND lp.list_id=$2
          WHERE i.company_id=$1 AND i.active`, [p.companyId, b.fromList ?? null])).rows
      let n = 0
      for (const r of base) {
        const v = r2(D(r.base).mul(D(100).plus(pct)).div(100))
        if (v.lte(0)) continue
        await tx.query('INSERT INTO price_list_price (company_id, list_id, sku, price, updated_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, r.sku, v.toFixed(2), p.userId]); n++
      }
      await audit(tx, p, 'create', 'price_list', id, null, { name: b.name, fromList: b.fromList ?? null, pct: pct.toString(), items: n }, req.ip)
      return { id, name: b.name, items: n }
    })
  })

  /** Rename a list, or switch it off (its customers go back to standard selling only when they are moved). */
  app.put('/price-lists/:id', async req => {
    const p = me(req)
    editPrices(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ name: z.string().trim().min(1, 'Give the price list a name.').max(60), note: z.string().trim().max(200).default(''), active: z.boolean().default(true), version: z.number().int() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query('SELECT name, note, active, version FROM price_list WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Price list')
      if (cur.version !== b.version) throw conflict('Someone else changed this price list. Reload and try again.')
      if ((await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND lower(name)=lower($2) AND id<>$3', [p.companyId, b.name, id])).rowCount) throw conflict(`A price list called ${b.name} already exists.`)
      if (!b.active) {
        const used = (await tx.query<{ name: string }>('SELECT name FROM party WHERE company_id=$1 AND price_list_id=$2 AND active ORDER BY name LIMIT 3', [p.companyId, id])).rows
        if (used.length) throw conflict(`${used.map(x => x.name).join(', ')} still buy on this list. Move them to another list first.`)
      }
      await tx.query('UPDATE price_list SET name=$3, note=$4, active=$5, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, b.note, b.active])
      await audit(tx, p, 'update', 'price_list', id, cur, b, req.ip)
      return { ok: true }
    })
  })

  /** One item's price on a list. Never below the item's cost; never zero. */
  app.put('/price-lists/:id/prices', async req => {
    const p = me(req)
    editPrices(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ sku: z.string().min(1), price: price('Price') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND id=$2', [p.companyId, id])).rowCount) throw notFound('Price list')
      const it = (await tx.query<{ std_cost: string; avg: string | null }>(
        `SELECT i.std_cost, c.avg_cost AS avg FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, b.sku])).rows[0]
      if (!it) throw notFound('Item')
      const cost = D(it.avg && D(it.avg).gt(0) ? it.avg : it.std_cost)
      if (b.price.lt(cost)) throw badRequest(`AED ${b.price.toFixed(2)} is below the cost of ${b.sku} (AED ${r2(cost).toFixed(2)}).`)
      const before = (await tx.query('SELECT price FROM price_list_price WHERE company_id=$1 AND list_id=$2 AND sku=$3', [p.companyId, id, b.sku])).rows[0] ?? null
      await tx.query(`INSERT INTO price_list_price (company_id, list_id, sku, price, updated_by) VALUES ($1,$2,$3,$4,$5)
                      ON CONFLICT (company_id, list_id, sku) DO UPDATE SET price=$4, updated_by=$5, updated_at=now()`, [p.companyId, id, b.sku, b.price.toFixed(2), p.userId])
      await audit(tx, p, 'update', 'price_list_price', `${id}:${b.sku}`, before, { price: b.price.toFixed(2) }, req.ip)
      return { ok: true, price: b.price.toFixed(2) }
    })
  })

  /** Which list a customer buys on; null = the items' standard selling prices. */
  app.put('/customers/:id/price-list', async req => {
    const p = me(req)
    editPrices(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ priceListId: z.string().nullish() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ price_list_id: string | null }>(`SELECT price_list_id FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Customer')
      if (b.priceListId && !(await tx.query('SELECT 1 FROM price_list WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.priceListId])).rowCount) throw badRequest('Price list not found.')
      await tx.query('UPDATE party SET price_list_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.priceListId || null])
      await audit(tx, p, 'update', 'party', id, { priceListId: c.price_list_id }, { priceListId: b.priceListId || null }, req.ip)
      return { ok: true }
    })
  })

  /* ---------------- customer special rates (21 Dec, stationery checklist 2.2) ----------------
   * A rate for one customer and one item. It wins over the customer's price list and the item's selling price when a
   * quotation, order or invoice line is filled; the line can still be changed. Same rules as a price list price: sales
   * staff who create quotations and orders keep them, never zero and never below the item's cost. */
  app.get('/customer-rates', async req => {
    const p = me(req)
    viewSales(p)
    const q = z.object({ customerId: z.string().optional() }).parse(req.query ?? {})
    return (await cq(db, p.companyId, `SELECT r.party_id AS "customerId", r.sku, r.price, r.updated_at AS "updatedAt", u.name AS "updatedBy"
        FROM customer_rate r LEFT JOIN app_user u ON u.company_id=r.company_id AND u.id=r.updated_by
       WHERE r.company_id=$1 AND ($2::text IS NULL OR r.party_id=$2) ORDER BY r.party_id, r.sku`, [p.companyId, q.customerId ?? null])).rows
  })

  app.put('/customers/:id/rates', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can set special rates.')
    const id = (req.params as { id: string }).id
    const b = z.object({ sku: z.string().trim().toUpperCase().min(1, 'Choose the item.'), price: price('Special rate') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (!(await tx.query(`SELECT 1 FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, id])).rowCount) throw notFound('Customer')
      const it = (await tx.query<{ std_cost: string; avg: string | null; has_variants: boolean }>(
        `SELECT i.std_cost, c.avg_cost AS avg, EXISTS (SELECT 1 FROM item v WHERE v.company_id=i.company_id AND v.variant_of=i.sku) AS has_variants
           FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, b.sku])).rows[0]
      if (!it) throw notFound('Item')
      if (it.has_variants) throw badRequest(`${b.sku} is a product family. Give the rate on each variant.`)
      const cost = D(it.avg && D(it.avg).gt(0) ? it.avg : it.std_cost)
      if (b.price.lt(cost)) throw badRequest(`AED ${b.price.toFixed(2)} is below the cost of ${b.sku} (AED ${r2(cost).toFixed(2)}).`)
      const before = (await tx.query('SELECT price FROM customer_rate WHERE company_id=$1 AND party_id=$2 AND sku=$3', [p.companyId, id, b.sku])).rows[0] ?? null
      await tx.query(`INSERT INTO customer_rate (company_id, party_id, sku, price, updated_by) VALUES ($1,$2,$3,$4,$5)
                      ON CONFLICT (company_id, party_id, sku) DO UPDATE SET price=$4, updated_by=$5, updated_at=now()`, [p.companyId, id, b.sku, b.price.toFixed(2), p.userId])
      await audit(tx, p, before ? 'update' : 'create', 'customer_rate', `${id}:${b.sku}`, before, { price: b.price.toFixed(2) }, req.ip)
      return { ok: true, customerId: id, sku: b.sku, price: b.price.toFixed(2) }
    })
  })

  app.post('/customers/:id/rates/remove', async req => {
    const p = me(req)
    if (!can(p, 'sales', 'create')) throw forbidden('Only sales staff who create quotations and orders can remove special rates.')
    const id = (req.params as { id: string }).id
    const b = z.object({ sku: z.string().trim().toUpperCase().min(1) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('DELETE FROM customer_rate WHERE company_id=$1 AND party_id=$2 AND sku=$3 RETURNING price', [p.companyId, id, b.sku])).rows[0]
      if (!before) throw notFound('Special rate')
      await audit(tx, p, 'delete', 'customer_rate', `${id}:${b.sku}`, before, null, req.ip)
      return { ok: true }
    })
  })

  /* ---------------- payment terms ---------------- */
  app.get('/payment-terms', async req => {
    const p = me(req)
    if (!can(p, 'finance', 'view') && !can(p, 'sales', 'view') && !can(p, 'procurement', 'view')) throw forbidden('Your role cannot see payment terms.')
    return (await cq(db, p.companyId, `SELECT id, name, lines, active, version FROM payment_terms WHERE company_id=$1 ORDER BY lower(name)`, [p.companyId])).rows
  })

  app.post('/payment-terms', async req => {
    const p = me(req)
    editTerms(p)
    const b = z.object({ name: z.string().trim().min(1, 'Name the payment terms.').max(60), lines: termLines }).parse(req.body)
    const lines = checkTermLines(b.lines)
    return withCompany(db, p.companyId, async tx => {
      if ((await tx.query('SELECT 1 FROM payment_terms WHERE company_id=$1 AND lower(name)=lower($2)', [p.companyId, b.name])).rowCount) throw conflict(`"${b.name}" already exists.`)
      const id = randomUUID()
      await tx.query('INSERT INTO payment_terms (company_id, id, name, lines) VALUES ($1,$2,$3,$4)', [p.companyId, id, b.name, JSON.stringify(lines)])
      await audit(tx, p, 'create', 'payment_terms', id, null, { name: b.name, lines }, req.ip)
      return { id, name: b.name, lines }
    })
  })

  /** Change terms. Documents already on them keep the due date they were given; their instalments follow the new split. */
  app.put('/payment-terms/:id', async req => {
    const p = me(req)
    editTerms(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ name: z.string().trim().min(1, 'Name the payment terms.').max(60), lines: termLines, version: z.number().int() }).parse(req.body)
    const lines = checkTermLines(b.lines)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query('SELECT name, lines, version FROM payment_terms WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Payment terms')
      if (cur.version !== b.version) throw conflict('Someone else changed these terms. Reload and try again.')
      if ((await tx.query('SELECT 1 FROM payment_terms WHERE company_id=$1 AND lower(name)=lower($2) AND id<>$3', [p.companyId, b.name, id])).rowCount) throw conflict(`"${b.name}" already exists.`)
      await tx.query('UPDATE payment_terms SET name=$3, lines=$4, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, JSON.stringify(lines)])
      await audit(tx, p, 'update', 'payment_terms', id, { name: cur.name, lines: cur.lines }, { name: b.name, lines }, req.ip)
      return { ok: true }
    })
  })

  /** A customer's or supplier's default terms; null = back to their credit days. */
  for (const kind of ['customer', 'supplier'] as const) {
    app.put(`/${kind}s/:id/payment-terms`, async req => {
      const p = me(req)
      editTerms(p)
      const id = (req.params as { id: string }).id
      const b = z.object({ termsId: z.string().nullish() }).parse(req.body)
      return withCompany(db, p.companyId, async tx => {
        const c = (await tx.query<{ payment_terms_id: string | null }>('SELECT payment_terms_id FROM party WHERE company_id=$1 AND id=$2 AND kind=$3', [p.companyId, id, kind])).rows[0]
        if (!c) throw notFound(kind === 'customer' ? 'Customer' : 'Supplier')
        if (b.termsId && !(await tx.query('SELECT 1 FROM payment_terms WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.termsId])).rowCount) throw badRequest('Payment terms not found.')
        await tx.query('UPDATE party SET payment_terms_id=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.termsId || null])
        await audit(tx, p, 'update', 'party', id, { paymentTermsId: c.payment_terms_id }, { paymentTermsId: b.termsId || null }, req.ip)
        return { ok: true }
      })
    })
  }

  /** Put terms on one invoice or bill, before any payment: its due date becomes the last instalment's. */
  for (const [path, table, label] of [['sales-invoices', 'sales_invoice', 'Invoice'], ['purchase-bills', 'purchase_bill', 'Bill']] as const) {
    app.post(`/${path}/:id/terms`, async req => {
      const p = me(req)
      editTerms(p)
      const id = (req.params as { id: string }).id
      const b = z.object({ termsId: z.string().min(1, 'Choose the payment terms.') }).parse(req.body)
      return withCompany(db, p.companyId, async tx => {
        const credited = table === 'sales_invoice' ? ', credited' : ", 0 AS credited"
        const doc = (await tx.query<{ doc_no: string; doc_date: string; paid: string; credited: string; terms_id: string | null; due_date: string; branch_id: string }>(
          `SELECT doc_no, to_char(doc_date, 'YYYY-MM-DD') AS doc_date, paid${credited}, terms_id, to_char(due_date, 'YYYY-MM-DD') AS due_date, branch_id FROM ${table} WHERE company_id=$1 AND id=$2 FOR UPDATE`, [p.companyId, id])).rows[0]
        if (!doc) throw notFound(label)
        if (p.branches !== 'all' && !p.branches.includes(doc.branch_id)) throw forbidden('You do not have access to this branch.')
        if (D(doc.paid).gt(0) || D(doc.credited).gt(0)) throw conflict(`${doc.doc_no} is already part paid. Terms can only change before payment starts.`)
        const t = (await tx.query<{ lines: TermLine[] }>('SELECT lines FROM payment_terms WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.termsId])).rows[0]
        if (!t) throw badRequest('Payment terms not found.')
        const due = addDays(doc.doc_date, t.lines[t.lines.length - 1]!.days)
        await tx.query(`UPDATE ${table} SET terms_id=$3, due_date=$4 WHERE company_id=$1 AND id=$2`, [p.companyId, id, b.termsId, due])
        await audit(tx, p, 'update', table, id, { termsId: doc.terms_id, dueDate: doc.due_date }, { termsId: b.termsId, dueDate: due }, req.ip)
        return { ok: true, dueDate: due }
      })
    })
  }
}
