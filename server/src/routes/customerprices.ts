import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, notFound, conflict, badRequest, type Principal } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { D, r2 } from '../money.js'
import { packPriceProblem, type PackPrice } from '../packPrices.js'
import { allowedOf, baseCurrency, requireAllowedCurrency } from '../fx.js'

/*
 * Fixed customer prices (BR-103). A customer buys an item, in one unit, at a set price from a date and, if given, to a
 * date. Whoever sells to that customer gets the price by default on the document's date and may change it on the line
 * (discount limits and approvals then apply as for any price). For any one date a customer, item and unit has one price:
 * an overlapping period is refused. Every change is kept: set, changed, ended, removed, imported.
 * 22 Dec: a price may be for a customer group instead (migration 156): everyone in it gets it, unless they have their own.
 *
 * Who: Owner, Finance and sales staff who may raise quotations and orders set them (the same as price lists); anyone who
 * sees sales or finance sees and uses them.
 */
const sees = (p: Principal) => can(p, 'sales', 'view') || can(p, 'finance', 'view')
const mayEdit = (p: Principal) => can(p, 'sales', 'create') || can(p, 'finance', 'create')
const viewOnly = (p: Principal) => { if (!sees(p)) throw forbidden('Your role cannot see customer prices.') }
const editOnly = (p: Principal) => { if (!mayEdit(p)) throw forbidden('Only Owner, Finance and sales staff who raise quotations and orders can set customer prices.') }

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const amount = z.union([z.string(), z.number()]).transform(v => String(v).trim().replace(/,/g, ''))
  .refine(v => /^\d+(\.\d{1,4})?$/.test(v) && Number(v) > 0, 'Price must be more than zero, with at most 4 decimals')
const PriceIn = z.object({
  customerId: z.string().optional(), customerGroupId: z.string().optional(), sku: z.string().min(1, 'Choose the item'), uom: z.string().optional(),
  price: amount, currency: z.string().regex(/^[A-Z]{3}$/, 'Currency as a 3-letter code').optional(),
  validFrom: day, validTo: day.nullish(), note: z.string().max(500).optional(),
}).refine(b => !!b.customerId !== !!b.customerGroupId, 'Choose the customer or the customer group')
const PriceEdit = z.object({ price: amount.optional(), validFrom: day.optional(), validTo: day.nullish(), note: z.string().max(500).optional(), version: z.number().int() })

const SELECT = `SELECT cp.id, COALESCE(cp.customer_id,'') AS "customerId", cp.customer_group_id AS "customerGroupId", COALESCE(c.name, g.name) AS "customerName", COALESCE(c.code,'') AS "customerCode", cp.sku, i.name AS "itemName",
    cp.uom, cp.price::text AS price, cp.currency, to_char(cp.valid_from,'YYYY-MM-DD') AS "validFrom", to_char(cp.valid_to,'YYYY-MM-DD') AS "validTo",
    cp.note, cp.set_by AS "setBy", su.name AS "setByName", cp.created_at AS "createdAt", cp.updated_at AS "updatedAt", uu.name AS "updatedByName", cp.version
  FROM customer_price cp LEFT JOIN party c ON c.company_id=cp.company_id AND c.id=cp.customer_id LEFT JOIN customer_group g ON g.company_id=cp.company_id AND g.id=cp.customer_group_id JOIN item i ON i.company_id=cp.company_id AND i.sku=cp.sku
  LEFT JOIN app_user su ON su.company_id=cp.company_id AND su.id=cp.set_by LEFT JOIN app_user uu ON uu.company_id=cp.company_id AND uu.id=cp.updated_by`
export interface CustomerPriceRow { id: string; /** '' on a customer group's price */ customerId: string; customerGroupId: string | null; customerName: string; customerCode: string; sku: string; itemName: string; uom: string; price: string; currency: string
  validFrom: string; validTo: string | null; note: string; setBy: string | null; setByName: string | null; version: number }

/** Who a price is for: a customer or a customer group. */
const whose = (b: { customerId?: string; customerGroupId?: string | null }): { customerId?: string; customerGroupId?: string } => b.customerGroupId ? { customerGroupId: b.customerGroupId } : { customerId: b.customerId }
const statusOf = (r: { validFrom: string; validTo: string | null }, on: string) => r.validFrom > on ? 'upcoming' : r.validTo && r.validTo < on ? 'ended' : 'active'
const fmt = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m! - 1]} ${y}` }
const period = (from: string, to: string | null) => to ? `${fmt(from)} to ${fmt(to)}` : `${fmt(from)} with no end date`

async function history(tx: Tx, p: Principal, priceId: string, action: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  await tx.query(`INSERT INTO customer_price_history (company_id, price_id, action, old_price, new_price, before, after, user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [p.companyId, priceId, action, before?.price ?? null, after?.price ?? null, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, p.userId])
}

/** Checks one price and returns it ready to save: the customer or group, the item and its unit, the currency, no overlap. */
async function checked(tx: Tx, p: Principal, b: { customerId?: string; customerGroupId?: string | null; sku: string; uom?: string; price: string; currency?: string; validFrom: string; validTo?: string | null }, selfId?: string) {
  const cust = (await tx.query<{ name: string }>(b.customerGroupId ? 'SELECT name FROM customer_group WHERE company_id=$1 AND id=$2' : `SELECT name FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`,
    [p.companyId, b.customerGroupId || b.customerId])).rows[0]
  if (!cust) throw notFound(b.customerGroupId ? 'Customer group' : 'Customer')
  const it = (await tx.query<{ name: string; uom: string; cost: string; active: boolean }>(
    `SELECT i.name, i.uom, COALESCE(nullif(c.avg_cost, 0), i.std_cost, 0)::text AS cost, i.active FROM item i LEFT JOIN item_cost c ON c.company_id=i.company_id AND c.sku=i.sku
      WHERE i.company_id=$1 AND i.sku=$2`, [p.companyId, b.sku])).rows[0]
  if (!it) throw notFound(`Item ${b.sku}`)
  if (!it.active) throw badRequest(`${b.sku} is inactive: make it active before giving it a customer price.`)
  const units = new Map<string, number>([[it.uom, 1]])
  for (const u of (await tx.query<{ uom: string; factor: string }>('SELECT uom, factor FROM item_unit WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rows) units.set(u.uom, Number(u.factor))
  const uom = b.uom || it.uom
  if (!units.has(uom)) throw badRequest(`${b.sku} is not sold in ${uom}. Its units: ${[...units.keys()].join(', ')}.`)
  const base = await baseCurrency(tx, p.companyId)
  // 26 Dec: a customer's own price is in one of their allowed currencies (left out: the base currency, or the billing one
  // where the base is not on the list). A price that exists keeps its currency; a group's price may be in any.
  const allowed = b.customerId && !selfId ? (await allowedOf(tx, p.companyId, b.customerId))?.allowed ?? [] : []
  const currency = b.currency || (allowed.length && !allowed.includes(base) ? allowed[0]! : base)
  if (allowed.length) await requireAllowedCurrency(tx, p.companyId, b.customerId!, currency === base ? null : currency)
  if (b.validTo && b.validTo < b.validFrom) throw badRequest('Valid to must be on or after valid from.')
  // never below cost, as on a price list (in the base currency, for the item's own unit)
  if (currency === base) {
    const perBase = D(b.price).div(units.get(uom)!)
    if (D(it.cost).gt(0) && perBase.lt(it.cost)) throw badRequest(`${currency} ${D(b.price).toFixed(2)} is below the cost of ${b.sku} (${currency} ${r2(D(it.cost).mul(units.get(uom)!)).toFixed(2)} a ${uom}).`)
  }
  // one price for a customer (or group), item and unit on any date: two saves at once wait for each other here
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`customer_price:${p.companyId}:${b.customerGroupId || b.customerId}:${b.sku}`])
  const clash = (await tx.query<{ validFrom: string; validTo: string | null; price: string; currency: string }>(
    `SELECT to_char(valid_from,'YYYY-MM-DD') AS "validFrom", to_char(valid_to,'YYYY-MM-DD') AS "validTo", price::text AS price, currency FROM customer_price
      WHERE company_id=$1 AND ${b.customerGroupId ? 'customer_group_id' : 'customer_id'}=$2 AND sku=$3 AND uom=$4 AND ($5::text IS NULL OR id <> $5)
        AND valid_from <= COALESCE($7::date, 'infinity'::date) AND COALESCE(valid_to, 'infinity'::date) >= $6::date LIMIT 1`,
    [p.companyId, b.customerGroupId || b.customerId, b.sku, uom, selfId ?? null, b.validFrom, b.validTo ?? null])).rows[0]
  if (clash) throw conflict(`${cust.name} already has a price for ${b.sku} (${uom}) of ${clash.currency} ${D(clash.price).toFixed(2)} for ${period(clash.validFrom, clash.validTo)}. End that price first, or choose dates outside it.`)
  // the same customer's (or group's) prices for the item's other units on any of these dates keep the pack price rule
  const others = (await tx.query<{ uom: string; price: string }>(
    `SELECT uom, price::text AS price FROM customer_price
      WHERE company_id=$1 AND ${b.customerGroupId ? 'customer_group_id' : 'customer_id'}=$2 AND sku=$3 AND uom<>$4 AND currency=$5 AND ($6::text IS NULL OR id <> $6)
        AND valid_from <= COALESCE($8::date, 'infinity'::date) AND COALESCE(valid_to, 'infinity'::date) >= $7::date`,
    [p.companyId, b.customerGroupId || b.customerId, b.sku, uom, currency, selfId ?? null, b.validFrom, b.validTo ?? null])).rows
  for (const o of others) {
    const pair: PackPrice[] = [{ uom, factor: units.get(uom)!, price: b.price }, { uom: o.uom, factor: units.get(o.uom) ?? 1, price: o.price }]
    const bad = units.has(o.uom) && packPriceProblem(pair, currency)
    if (bad) throw badRequest(`${cust.name}, ${b.sku}: ${bad}`)
  }
  return { customerName: cust.name, uom, currency, itemName: it.name }
}

export async function customerPriceRoutes(app: FastifyInstance) {
  const db = app.db

  /** Customer prices, newest first; for one customer, their group's too. status: current (active and upcoming, what sales lines use), active, upcoming, ended, all. */
  app.get('/customer-prices', async req => {
    const p = me(req)
    viewOnly(p)
    const q = z.object({ customerId: z.string().optional(), sku: z.string().optional(), status: z.enum(['current', 'active', 'upcoming', 'ended', 'all']).default('all'),
      on: day.optional() }).parse(req.query ?? {})
    const on = q.on ?? today()
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND ($2::text IS NULL OR cp.customer_id=$2 OR cp.customer_group_id=(SELECT customer_group_id FROM party WHERE company_id=$1 AND id=$2)) AND ($3::text IS NULL OR cp.sku=$3)
          AND ($4 <> 'current' OR COALESCE(cp.valid_to, 'infinity'::date) >= $5::date)
        ORDER BY COALESCE(c.name, g.name), cp.sku, cp.valid_from DESC`, [p.companyId, q.customerId ?? null, q.sku ?? null, q.status, on])).rows
      const out = rows.map(r => ({ ...r, status: statusOf(r, on) }))
      return q.status === 'all' || q.status === 'current' ? out : out.filter(r => r.status === q.status)
    })
  })

  app.post('/customer-prices', async req => {
    const p = me(req)
    editOnly(p)
    const b = PriceIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = await checked(tx, p, b)
      const id = randomUUID()
      const row = { ...whose(b), sku: b.sku, uom: c.uom, price: D(b.price).toFixed(4), currency: c.currency, validFrom: b.validFrom, validTo: b.validTo ?? null, note: b.note?.trim() ?? '' }
      await tx.query(`INSERT INTO customer_price (company_id, id, customer_id, sku, uom, price, currency, valid_from, valid_to, note, set_by, updated_by, customer_group_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)`,
        [p.companyId, id, row.customerId ?? null, row.sku, row.uom, row.price, row.currency, row.validFrom, row.validTo, row.note, p.userId, row.customerGroupId ?? null])
      await history(tx, p, id, 'set', null, row)
      await audit(tx, p, 'create', 'customer_price', id, null, row, req.ip)
      return (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** A change of price, dates or note. The customer, item and unit stay: a different one is a new price. */
  app.put('/customer-prices/:id', async req => {
    const p = me(req)
    editOnly(p)
    const id = (req.params as { id: string }).id
    const b = PriceEdit.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2 FOR UPDATE OF cp`, [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Customer price')
      if (cur.version !== b.version) throw conflict('Someone changed this price since you opened it. Open it again to see the latest.')
      const next = { price: b.price !== undefined ? D(b.price).toFixed(4) : D(cur.price).toFixed(4), validFrom: b.validFrom ?? cur.validFrom,
        validTo: b.validTo !== undefined ? b.validTo ?? null : cur.validTo, note: b.note !== undefined ? b.note.trim() : cur.note }
      await checked(tx, p, { ...whose(cur), sku: cur.sku, uom: cur.uom, price: next.price, currency: cur.currency, validFrom: next.validFrom, validTo: next.validTo }, id)
      const before = { price: D(cur.price).toFixed(4), validFrom: cur.validFrom, validTo: cur.validTo, note: cur.note }
      if (JSON.stringify(before) === JSON.stringify(next)) return cur
      await tx.query(`UPDATE customer_price SET price=$3, valid_from=$4, valid_to=$5, note=$6, updated_by=$7, updated_at=now(), version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, next.price, next.validFrom, next.validTo, next.note, p.userId])
      await history(tx, p, id, 'changed', before, next)
      await audit(tx, p, 'update', 'customer_price', id, before, next, req.ip)
      return (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** End a price: it applies up to and including lastDay (today unless given); from the next day lines fall back to the price list. */
  app.post('/customer-prices/:id/end', async req => {
    const p = me(req)
    editOnly(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ lastDay: day.optional(), version: z.number().int() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2 FOR UPDATE OF cp`, [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Customer price')
      if (cur.version !== b.version) throw conflict('Someone changed this price since you opened it. Open it again to see the latest.')
      const last = b.lastDay ?? today()
      if (last < cur.validFrom) throw badRequest(`This price starts on ${fmt(cur.validFrom)}, after ${fmt(last)}. Remove it instead.`)
      if (cur.validTo && cur.validTo <= last) throw badRequest(`This price already ends on ${fmt(cur.validTo)}.`)
      await tx.query(`UPDATE customer_price SET valid_to=$3, updated_by=$4, updated_at=now(), version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, id, last, p.userId])
      await history(tx, p, id, 'ended', { price: D(cur.price).toFixed(4), validTo: cur.validTo }, { price: D(cur.price).toFixed(4), validTo: last })
      await audit(tx, p, 'update', 'customer_price', id, { validTo: cur.validTo }, { validTo: last }, req.ip)
      return (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2`, [p.companyId, id])).rows[0]
    })
  })

  /** Remove a price set by mistake. Its history stays. Documents already raised keep the prices they were given. */
  app.delete('/customer-prices/:id', async req => {
    const p = me(req)
    editOnly(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const cur = (await tx.query<CustomerPriceRow>(`${SELECT} WHERE cp.company_id=$1 AND cp.id=$2 FOR UPDATE OF cp`, [p.companyId, id])).rows[0]
      if (!cur) throw notFound('Customer price')
      await tx.query('DELETE FROM customer_price WHERE company_id=$1 AND id=$2', [p.companyId, id])
      const before = { ...whose(cur), sku: cur.sku, uom: cur.uom, price: D(cur.price).toFixed(4), currency: cur.currency, validFrom: cur.validFrom, validTo: cur.validTo, note: cur.note }
      await history(tx, p, id, 'removed', before, null)
      await audit(tx, p, 'delete', 'customer_price', id, before, null, req.ip)
      return { ok: true }
    })
  })

  /** What happened to one price, newest first. */
  app.get('/customer-prices/:id/history', async req => {
    const p = me(req)
    viewOnly(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => (await tx.query(
      `SELECT h.action, h.old_price::text AS "oldPrice", h.new_price::text AS "newPrice", h.before, h.after, h.at, u.name AS "userName"
         FROM customer_price_history h LEFT JOIN app_user u ON u.company_id=h.company_id AND u.id=h.user_id
        WHERE h.company_id=$1 AND h.price_id=$2 ORDER BY h.at DESC, h.id DESC`, [p.companyId, id])).rows)
  })

  /**
   * Import from Excel: the rows as read from the sheet (customer by code or name, or a customer group by name; item by SKU). All or nothing: when any
   * row is wrong nothing is saved and every wrong row is named. check=true only checks.
   */
  app.post('/customer-prices/import', async req => {
    const p = me(req)
    editOnly(p)
    const b = z.object({ check: z.boolean().optional(), rows: z.array(z.object({
      customer: z.string().trim().optional(), customerGroup: z.string().trim().optional(), sku: z.string().trim().min(1, 'Item is empty'), uom: z.string().trim().optional(),
      price: z.union([z.string(), z.number()]), currency: z.string().trim().optional(), validFrom: z.string().trim(), validTo: z.string().trim().optional(), note: z.string().optional(),
    })).min(1, 'The sheet has no rows').max(5000, 'At most 5,000 rows at a time') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const errors: { row: number; message: string }[] = []
      const made: string[] = []
      for (const [k, r] of b.rows.entries()) {
        const rowNo = k + 2 // the sheet's row number, under its heading row
        await tx.query(`SAVEPOINT cp_row`)
        try {
          if (!r.customer && !r.customerGroup) throw badRequest('Give the customer or the customer group.')
          if (r.customer && r.customerGroup) throw badRequest('Give the customer or the customer group, not both.')
          const grp = r.customerGroup ? (await tx.query<{ id: string }>('SELECT id FROM customer_group WHERE company_id=$1 AND lower(name)=lower($2)', [p.companyId, r.customerGroup])).rows[0] : undefined
          if (r.customerGroup && !grp) throw badRequest(`No customer group called "${r.customerGroup}".`)
          const cust = grp ? [] : (await tx.query<{ id: string }>(`SELECT id FROM party WHERE company_id=$1 AND kind='customer' AND (lower(code)=lower($2) OR lower(name)=lower($2)) ORDER BY (lower(code)=lower($2)) DESC LIMIT 2`, [p.companyId, r.customer])).rows
          if (!grp && !cust.length) throw badRequest(`No customer with the code or name "${r.customer}".`)
          const parsed = PriceIn.safeParse({ ...(grp ? { customerGroupId: grp.id } : { customerId: cust[0]!.id }), sku: r.sku, uom: r.uom || undefined, price: r.price, currency: r.currency ? r.currency.toUpperCase() : undefined,
            validFrom: toIso(r.validFrom), validTo: r.validTo ? toIso(r.validTo) : null, note: r.note })
          if (!parsed.success) throw badRequest(parsed.error.issues.map(i => i.message).join('; '))
          const c = await checked(tx, p, parsed.data)
          const id = randomUUID()
          const row = { ...whose(parsed.data), sku: parsed.data.sku, uom: c.uom, price: D(parsed.data.price).toFixed(4), currency: c.currency, validFrom: parsed.data.validFrom, validTo: parsed.data.validTo ?? null, note: parsed.data.note?.trim() ?? '' }
          await tx.query(`INSERT INTO customer_price (company_id, id, customer_id, sku, uom, price, currency, valid_from, valid_to, note, set_by, updated_by, customer_group_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)`,
            [p.companyId, id, row.customerId ?? null, row.sku, row.uom, row.price, row.currency, row.validFrom, row.validTo, row.note, p.userId, row.customerGroupId ?? null])
          await history(tx, p, id, 'imported', null, row)
          made.push(id)
          await tx.query(`RELEASE SAVEPOINT cp_row`)
        } catch (e) {
          await tx.query(`ROLLBACK TO SAVEPOINT cp_row`)
          errors.push({ row: rowNo, message: e instanceof Error ? e.message : String(e) })
        }
      }
      if (errors.length || b.check) {
        // nothing is kept: an import is all or nothing
        await tx.query(`DELETE FROM customer_price_history WHERE company_id=$1 AND price_id = ANY($2)`, [p.companyId, made])
        await tx.query(`DELETE FROM customer_price WHERE company_id=$1 AND id = ANY($2)`, [p.companyId, made])
        return { ok: errors.length === 0, saved: 0, checked: b.rows.length, errors }
      }
      await audit(tx, p, 'import', 'customer_price', `${made.length} rows`, null, { ids: made }, req.ip)
      return { ok: true, saved: made.length, checked: b.rows.length, errors: [] }
    })
  })
}

/** A date from a sheet: 2027-03-31, 31/03/2027, 31-03-2027, 31 Mar 2027, or an Excel day number. */
export function toIso(v: string): string {
  const s = v.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{4})$/)
  if (m) { const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2]!.toLowerCase()); if (mo >= 0) return `${m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}` }
  if (/^\d{5}$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000); return d.toISOString().slice(0, 10) }
  return s
}
