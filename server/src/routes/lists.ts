import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, cq } from '../db.js'
import { audit } from '../audit.js'
import { forbidden, notFound, badRequest, conflict } from '../access.js'
import { LISTS, LIST_NAMES, canAddTo, checkListValue, type ListName } from '../lists.js'
import { me } from '../app.js'

const listName = (v: string): ListName => {
  if (!(LIST_NAMES as string[]).includes(v)) throw notFound('List')
  return v as ListName
}
const ValueIn = z.object({
  code: z.string().trim().toUpperCase().max(20).optional(), name: z.string().trim().min(1).max(80),
  parent: z.string().trim().max(40).nullish(), sort: z.number().int().min(0).max(9999).default(0),
})

/**
 * Value lists behind dropdowns (item categories, item groups, countries, cities, currencies).
 * Any signed-in user can read them to fill a dropdown; adding and editing follows the list's modules.
 * Each response says whether this user may add, so the "+ New" button shows only when it will work.
 */
export async function listRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/lists', async req => {
    const p = me(req)
    return LIST_NAMES.map(l => ({ list: l, label: LISTS[l].label, parent: LISTS[l].parent, enterCode: LISTS[l].code !== 'name', canCreate: canAddTo(p, l) }))
  })

  app.get('/lists/:list', async req => {
    const p = me(req)
    const list = listName((req.params as { list: string }).list)
    const q = z.object({ active: z.enum(['true', 'false', 'all']).default('true'), parent: z.string().optional(), q: z.string().trim().optional() }).parse(req.query)
    const r = await cq(db, p.companyId,
      `SELECT code, name, parent, active, sort, version FROM list_value
        WHERE company_id=$1 AND list=$2 AND ($3 = 'all' OR active = ($3 = 'true'))
          AND ($4::text IS NULL OR parent = $4) AND ($5::text IS NULL OR name ILIKE '%'||$5||'%' OR code ILIKE '%'||$5||'%')
        ORDER BY sort, name`, [p.companyId, list, q.active, q.parent ?? null, q.q || null])
    return { list, label: LISTS[list].label, canCreate: canAddTo(p, list), rows: r.rows }
  })

  app.post('/lists/:list', async req => {
    const p = me(req)
    const list = listName((req.params as { list: string }).list)
    if (!canAddTo(p, list)) throw forbidden(`Your role cannot add to ${LISTS[list].label.toLowerCase()}.`)
    const b = ValueIn.parse(req.body)
    const def = LISTS[list]
    let code: string
    if (def.code === 'name') code = b.name
    else {
      if (!b.code || !def.code.test(b.code)) throw badRequest(`Enter the ${list === 'country' ? 'two-letter ISO country' : 'three-letter ISO currency'} code.`)
      code = b.code
    }
    return withCompany(db, p.companyId, async tx => {
      let parent: string | null = null
      if (def.parent) {
        if (!b.parent) throw badRequest(`Choose the ${def.parent === 'country' ? 'country' : 'category'} first.`)
        parent = (await checkListValue(tx, p.companyId, def.parent as ListName, b.parent)).code
      }
      const dup = await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND (lower(code)=lower($3) OR lower(name)=lower($4))', [p.companyId, list, code, b.name])
      if (dup.rowCount) throw conflict(`${b.name} is already in ${def.label.toLowerCase()}.`)
      await tx.query('INSERT INTO list_value (company_id, list, code, name, parent, sort) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, list, code, b.name, parent, b.sort])
      await audit(tx, p, 'create', `list:${list}`, code, null, { name: b.name, parent }, req.ip)
      return (await tx.query('SELECT code, name, parent, active, sort, version FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, code])).rows[0]
    })
  })

  /** Rename, re-parent, re-order or deactivate. The code never changes, so records that use it are unaffected. */
  app.put('/lists/:list/:code', async req => {
    const p = me(req)
    const { list: l, code } = req.params as { list: string; code: string }
    const list = listName(l)
    if (!canAddTo(p, list)) throw forbidden()
    const b = ValueIn.omit({ code: true }).extend({ active: z.boolean().default(true), version: z.number().int().positive() }).parse(req.body)
    const def = LISTS[list]
    return withCompany(db, p.companyId, async tx => {
      const before = (await tx.query('SELECT code, name, parent, active, sort, version FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, code])).rows[0]
      if (!before) throw notFound('Value')
      let parent: string | null = null
      if (def.parent) {
        if (!b.parent) throw badRequest(`Choose the ${def.parent === 'country' ? 'country' : 'category'}.`)
        parent = (await checkListValue(tx, p.companyId, def.parent as ListName, b.parent, before.parent)).code
      }
      const dup = await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND lower(name)=lower($3) AND code<>$4', [p.companyId, list, b.name, code])
      if (dup.rowCount) throw conflict(`${b.name} is already in ${def.label.toLowerCase()}.`)
      const r = await tx.query('UPDATE list_value SET name=$4, parent=$5, sort=$6, active=$7, version=version+1 WHERE company_id=$1 AND list=$2 AND code=$3 AND version=$8',
        [p.companyId, list, code, b.name, parent, b.sort, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else saved this value after you opened it. Reload and try again.')
      await audit(tx, p, 'update', `list:${list}`, code, before, { name: b.name, parent, active: b.active }, req.ip)
      return (await tx.query('SELECT code, name, parent, active, sort, version FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, code])).rows[0]
    })
  })
}
