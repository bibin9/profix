import { ensureCurrencyDetail } from '../fx.js'
import { nodeFor, seedTree } from '../catalogue.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { forbidden, notFound, badRequest, conflict, can, type Principal } from '../access.js'
import { LISTS, LIST_NAMES, canAddTo, canAddToCustom, checkListValue, customDef, isCustom, type ListName, type ListDefRow } from '../lists.js'
import type { Tx } from '../db.js'
import { me } from '../app.js'
import { checkFields } from '../masterFields.js'

const ValueIn = z.object({
  code: z.string().trim().toUpperCase().max(20).optional(), name: z.string().trim().min(1).max(80),
  parent: z.string().trim().max(40).nullish(), sort: z.number().int().min(0).max(9999).default(0),
  // a currency added from a popup: its symbol and decimal places (the master's fields), else the ISO standard
  symbol: z.string().trim().max(8).optional(), decimals: z.number().int().min(0).max(3).optional(),
})
const DefIn = z.object({
  label: z.string().trim().min(1, 'Name the list.').max(60),
  appliesTo: z.array(z.enum(['item', 'customer', 'supplier'])).max(3).default([]),
})

/** A list by name: built-in, or one of the company's own. Says who may add to it. */
async function resolve(tx: Tx, p: Principal, name: string) {
  if ((LIST_NAMES as string[]).includes(name)) {
    const d = LISTS[name as ListName]
    return { list: name, label: d.label, parent: d.parent as string | null, code: d.code, canCreate: canAddTo(p, name as ListName), custom: false }
  }
  if (!isCustom(name)) throw notFound('List')
  const d = await customDef(tx, p.companyId, name)
  if (!d) throw notFound('List')
  return { list: name, label: d.label, parent: null, code: 'name' as const, canCreate: d.active && canAddToCustom(p, d), custom: true }
}
const VALUE_COLS = 'code, name, parent, active, sort, version, made_for AS "madeFor"'
const slug = (label: string) => 'u_' + label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36)

/**
 * Value lists behind dropdowns: built-in ones (item categories and groups, countries, cities, currencies, cost centres,
 * brands …) and the company's own lists (dynamic masters, such as Warranty or Season), which can be shown as a field on
 * items, customers or suppliers. Any signed-in user can read them to fill a dropdown; adding follows the list's modules.
 * Each response says whether this user may add, so the "+ New" option shows only when it will work.
 */
export async function listRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/lists', async req => {
    const p = me(req)
    const defs = (await cq(db, p.companyId, 'SELECT list, label, applies_to AS "appliesTo", active, version FROM list_def WHERE company_id=$1 ORDER BY lower(label)', [p.companyId])).rows as ListDefRow[]
    return [
      ...LIST_NAMES.map(l => ({ list: l, label: LISTS[l].label, parent: LISTS[l].parent, enterCode: LISTS[l].code !== 'name', canCreate: canAddTo(p, l), custom: false, appliesTo: [] as string[], active: true })),
      ...defs.map(d => ({ list: d.list, label: d.label, parent: null, enterCode: false, canCreate: d.active && canAddToCustom(p, d), custom: true, appliesTo: d.appliesTo, active: d.active, version: d.version })),
    ]
  })

  /** Every value of every list in one go, for filling dropdowns (active and inactive: old records still name them). */
  app.get('/list-values', async req => {
    const p = me(req)
    return (await cq(db, p.companyId, `SELECT list, ${VALUE_COLS} FROM list_value WHERE company_id=$1 ORDER BY list, sort, name`, [p.companyId])).rows
  })

  app.get('/lists/:list', async req => {
    const p = me(req)
    const name = (req.params as { list: string }).list
    const q = z.object({ active: z.enum(['true', 'false', 'all']).default('true'), parent: z.string().optional(), q: z.string().trim().optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const def = await resolve(tx, p, name)
      const r = await tx.query(
        `SELECT ${VALUE_COLS} FROM list_value
          WHERE company_id=$1 AND list=$2 AND ($3 = 'all' OR active = ($3 = 'true'))
            AND ($4::text IS NULL OR parent = $4) AND ($5::text IS NULL OR name ILIKE '%'||$5||'%' OR code ILIKE '%'||$5||'%')
          ORDER BY sort, name`, [p.companyId, name, q.active, q.parent ?? null, q.q || null])
      return { list: name, label: def.label, canCreate: def.canCreate, rows: r.rows }
    })
  })

  app.post('/lists/:list', async req => {
    const p = me(req)
    const name = (req.params as { list: string }).list
    const b = ValueIn.parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      const def = await resolve(tx, p, name)
      if (!def.canCreate) throw forbidden(`Your role cannot add to ${def.label.toLowerCase()}.`)
      let code: string
      if (def.code === 'name') code = b.name
      else {
        if (!b.code || !def.code.test(b.code))
          throw badRequest(name === 'country' ? 'Enter the two-letter ISO country code.' : name === 'currency' ? 'Enter the three-letter ISO currency code.' : 'Enter a short code: letters, digits and dashes, up to 12.')
        code = b.code
      }
      let parent: string | null = null
      if (def.parent) {
        if (!b.parent) throw badRequest(`Choose the ${def.parent === 'country' ? 'country' : 'category'} first.`)
        parent = (await checkListValue(tx, p.companyId, def.parent, b.parent)).code
      }
      const dup = await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND (lower(code)=lower($3) OR lower(name)=lower($4))', [p.companyId, name, code, b.name])
      if (dup.rowCount) throw conflict(`${b.name} is already in ${def.label.toLowerCase()}.`)
      await tx.query('INSERT INTO list_value (company_id, list, code, name, parent, sort) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, name, code, b.name, parent, b.sort])
      if (name === 'currency') await ensureCurrencyDetail(tx, p.companyId, code, { symbol: b.symbol, decimals: b.decimals }) // MC-02: its symbol and decimals in the currency master
      // item catalogue: a stock category or group added here also joins the category tree (BR-17)
      if (name === 'item_category') { await seedTree(tx, p.companyId); await nodeFor(tx, p.companyId, code, '') }
      if (name === 'item_group' && parent) { await seedTree(tx, p.companyId); await nodeFor(tx, p.companyId, parent, code) }
      await audit(tx, p, 'create', `list:${name}`, code, null, { name: b.name, parent }, req.ip)
      return (await tx.query(`SELECT ${VALUE_COLS} FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3`, [p.companyId, name, code])).rows[0]
    })
  })

  /** Rename, re-parent, re-order or deactivate. The code never changes, so records that use it are unaffected. */
  app.put('/lists/:list/:code', async req => {
    const p = me(req)
    const { list: name, code } = req.params as { list: string; code: string }
    const b = ValueIn.omit({ code: true }).extend({ active: z.boolean().default(true), version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const def = await resolve(tx, p, name)
      if (!def.canCreate) throw forbidden()
      const before = (await tx.query(`SELECT ${VALUE_COLS} FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3`, [p.companyId, name, code])).rows[0]
      if (!before) throw notFound('Value')
      checkFields(b, before, { name: 'name' })
      let parent: string | null = null
      if (def.parent) {
        if (!b.parent) throw badRequest(`Choose the ${def.parent === 'country' ? 'country' : 'category'}.`)
        parent = (await checkListValue(tx, p.companyId, def.parent, b.parent, before.parent)).code
      }
      const dup = await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND lower(name)=lower($3) AND code<>$4', [p.companyId, name, b.name, code])
      if (dup.rowCount) throw conflict(`${b.name} is already in ${def.label.toLowerCase()}.`)
      const r = await tx.query('UPDATE list_value SET name=$4, parent=$5, sort=$6, active=$7, version=version+1 WHERE company_id=$1 AND list=$2 AND code=$3 AND version=$8',
        [p.companyId, name, code, b.name, parent, b.sort, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this value after you opened it. Reload and try again.')
      await audit(tx, p, 'update', `list:${name}`, code, before, { name: b.name, parent, active: b.active }, req.ip)
      return (await tx.query(`SELECT ${VALUE_COLS} FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3`, [p.companyId, name, code])).rows[0]
    })
  })

  // ---- The company's own lists (dynamic masters) ----------------------------
  /** A new list, such as Warranty, Season or Sales region, optionally shown as a field on items, customers or suppliers. */
  app.post('/list-defs', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only the owner or an administrator can add a new list.')
    const b = DefIn.parse(req.body)
    checkFields(b, null, { label: 'name' })
    const list = slug(b.label)
    if (list.length < 3) throw badRequest('Name the list with at least one letter or digit.')
    return withCompany(db, p.companyId, async tx => {
      const dup = await tx.query('SELECT 1 FROM list_def WHERE company_id=$1 AND (list=$2 OR lower(label)=lower($3))', [p.companyId, list, b.label])
      if (dup.rowCount || Object.values(LISTS).some(l => l.label.toLowerCase() === b.label.toLowerCase())) throw conflict(`There is already a list called ${b.label}.`)
      await tx.query('INSERT INTO list_def (company_id, list, label, applies_to) VALUES ($1,$2,$3,$4)', [p.companyId, list, b.label, [...new Set(b.appliesTo)]])
      await audit(tx, p, 'create', 'list_def', list, null, b, req.ip)
      return customDef(tx, p.companyId, list)
    })
  })

  /** Rename it, change where it shows, or switch it off. Values already on records stay. */
  app.put('/list-defs/:list', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'create')) throw forbidden('Only the owner or an administrator can change a list.')
    const list = (req.params as { list: string }).list
    const b = DefIn.extend({ active: z.boolean().default(true), version: z.number().int().positive() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await customDef(tx, p.companyId, list)
      if (!before) throw notFound('List')
      checkFields(b, before, { label: 'name' })
      const dup = await tx.query('SELECT 1 FROM list_def WHERE company_id=$1 AND lower(label)=lower($2) AND list<>$3', [p.companyId, b.label, list])
      if (dup.rowCount) throw conflict(`There is already a list called ${b.label}.`)
      const r = await tx.query('UPDATE list_def SET label=$3, applies_to=$4, active=$5, version=version+1 WHERE company_id=$1 AND list=$2 AND version=$6',
        [p.companyId, list, b.label, [...new Set(b.appliesTo)], b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this list after you opened it. Reload and try again.')
      await audit(tx, p, 'update', 'list_def', list, before, b, req.ip)
      return customDef(tx, p.companyId, list)
    })
  })
}
