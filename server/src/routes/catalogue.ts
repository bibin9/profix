import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { me } from '../app.js'
import { checkDelete } from './records.js'
import { attrs, checkMove, newNodeId, nodes, pathOf, seedTree, subtree, syncLists } from '../catalogue.js'
import { checkFields } from '../masterFields.js'

/* Masters › Item Categories (BRD v1.2, BR-18 and BR-19): nested categories of any depth, renamed, moved, switched off or
   deleted with integrity checks, and the attributes each category asks for on its items. */

const canView = (p: Principal) => can(p, 'inventory', 'view') || can(p, 'sales', 'view') || can(p, 'procurement', 'view')
const version = z.number().int().positive()
const AttrIn = z.object({
  name: z.string().trim().min(1, 'Name the attribute.').max(40), unit: z.string().trim().max(20).default(''),
  kind: z.enum(['text', 'number', 'list']).default('text'),
  options: z.array(z.string().trim().min(1).max(40)).max(100).default([]),
  required: z.boolean().default(false), filterable: z.boolean().default(true), sort: z.number().int().min(0).max(9999).default(0),
})
function checkAttr(a: z.infer<typeof AttrIn>) {
  if (a.kind === 'list' && !a.options.length) throw badRequest(`List the values ${a.name} can take.`)
  if (new Set(a.options.map(o => o.toLowerCase())).size !== a.options.length) throw badRequest(`A value of ${a.name} is listed twice.`)
  if (a.kind !== 'list') a.options = []
}

export async function catalogueRoutes(app: FastifyInstance) {
  const db = app.db

  /** The tree (each node with its path, depth and item counts) and the attributes of every category. */
  app.get('/item-categories', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden()
    return withCompany(db, p.companyId, async tx => {
      await seedTree(tx, p.companyId)
      const all = await nodes(tx, p.companyId)
      const counts = new Map((await tx.query<{ cat_id: string; n: number; live: number }>(
        `SELECT cat_id, count(*)::int AS n, count(*) FILTER (WHERE active OR has_variants)::int AS live FROM item WHERE company_id=$1 AND cat_id IS NOT NULL GROUP BY cat_id`, [p.companyId])).rows.map(r => [r.cat_id, r]))
      return {
        nodes: all.map(n => ({ ...n, path: pathOf(all, n.id), depth: pathOf(all, n.id).split(' › ').length, items: counts.get(n.id)?.n ?? 0, liveItems: counts.get(n.id)?.live ?? 0 })),
        attributes: await attrs(tx, p.companyId),
        canEdit: can(p, 'inventory', 'create'),
      }
    })
  })

  app.post('/item-categories', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const b = z.object({ name: z.string().trim().min(1, 'Name the category.').max(80), parentId: z.string().trim().nullish().transform(v => v || null), sort: z.number().int().min(0).max(9999).default(0) }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    return withCompany(db, p.companyId, async tx => {
      await seedTree(tx, p.companyId)
      const all = await nodes(tx, p.companyId)
      if (b.parentId) {
        const par = all.find(n => n.id === b.parentId)
        if (!par) throw notFound('Parent category')
        if (!par.active) throw badRequest(`${pathOf(all, par.id)} is inactive.`)
      }
      if (all.some(n => n.parentId === b.parentId && n.name.toLowerCase() === b.name.toLowerCase()))
        throw conflict(`${b.name} is already there${b.parentId ? ` under ${pathOf(all, b.parentId)}` : ''}.`)
      const id = await newNodeId()
      await tx.query('INSERT INTO item_cat (company_id, id, name, parent_id, sort) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, b.name, b.parentId, b.sort])
      await syncLists(tx, p.companyId, id)
      const now = await nodes(tx, p.companyId)
      await audit(tx, p, 'create', 'item_category', id, null, { name: b.name, path: pathOf(now, id) }, req.ip)
      return { ...now.find(n => n.id === id)!, path: pathOf(now, id) }
    })
  })

  /** Rename, move under another parent (never under itself), reorder, or switch on and off. */
  app.put('/item-categories/:id', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    const b = z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().trim().nullish().transform(v => v || null), active: z.boolean().default(true), sort: z.number().int().min(0).max(9999).default(0), version }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const all = await nodes(tx, p.companyId)
      const n = all.find(x => x.id === id)
      if (!n) throw notFound('Category')
      checkFields(b, n, { name: 'name' })
      checkMove(all, id, b.parentId)
      if (all.some(x => x.id !== id && x.parentId === b.parentId && x.name.toLowerCase() === b.name.toLowerCase()))
        throw conflict(`${b.name} is already there${b.parentId ? ` under ${pathOf(all, b.parentId)}` : ''}.`)
      if (!b.active && n.active) {
        // switching off must not leave items or subcategories in a category nobody can pick
        const live = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM item WHERE company_id=$1 AND cat_id=$2 AND (active OR has_variants)', [p.companyId, id])).rows[0]!.n
        if (live) throw conflict(`${pathOf(all, id)} has ${live} active item${live === 1 ? '' : 's'}. Move them to another category first.`)
        const kids = all.filter(x => x.parentId === id && x.active).length
        if (kids) throw conflict(`${pathOf(all, id)} has ${kids} active subcategor${kids === 1 ? 'y' : 'ies'}. Switch them off or move them first.`)
      }
      if (b.active && b.parentId && all.find(x => x.id === b.parentId)?.active === false) throw badRequest('Its parent category is inactive.')
      const r = await tx.query('UPDATE item_cat SET name=$3, parent_id=$4, active=$5, sort=$6, version=version+1 WHERE company_id=$1 AND id=$2 AND version=$7',
        [p.companyId, id, b.name, b.parentId, b.active, b.sort, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this category after you opened it. Reload and try again.')
      // a renamed first- or second-level node renames the stock category or group reports show (its code stays)
      if (n.listCode && b.name !== n.name && n.parentId === b.parentId) {
        const list = n.parentId ? 'item_group' : 'item_category'
        const clash = (await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND lower(name)=lower($3) AND code<>$4', [p.companyId, list, b.name, n.listCode])).rowCount
        if (!clash) await tx.query('UPDATE list_value SET name=$4, version=version+1 WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, n.listCode, b.name])
      }
      if (n.parentId !== b.parentId) await syncLists(tx, p.companyId, id)
      const now = await nodes(tx, p.companyId)
      await audit(tx, p, 'update', 'item_category', id, { name: n.name, parentId: n.parentId, active: n.active }, { name: b.name, parentId: b.parentId, active: b.active, path: pathOf(now, id) }, req.ip)
      return { ...now.find(x => x.id === id)!, path: pathOf(now, id) }
    })
  })

  /**
   * Delete a category with nothing under it: no item (active or not) and no subcategory. The stock category or group value
   * it stood for goes too when nothing else uses it: left on the lists, an emptied tree would be filled from it again.
   */
  app.delete('/item-categories/:id', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      // held until the delete is done, so nobody files an item in it or adds a subcategory meanwhile
      await tx.query('SELECT id FROM item_cat WHERE company_id=$1 ORDER BY id FOR UPDATE', [p.companyId])
      const all = await nodes(tx, p.companyId)
      const n = all.find(x => x.id === id)
      if (!n) throw notFound('Category')
      const used = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM item WHERE company_id=$1 AND cat_id=$2', [p.companyId, id])).rows[0]!.n
      if (used) throw conflict(`${pathOf(all, id)} is used by ${used} item${used === 1 ? '' : 's'}, so it cannot be deleted. Switch it off instead, once its items are moved.`)
      if (subtree(all, id).length > 1) throw conflict(`${pathOf(all, id)} has subcategories. Delete or move them first.`)
      await tx.query('DELETE FROM item_cat_attr WHERE company_id=$1 AND cat_id=$2', [p.companyId, id])
      await tx.query('DELETE FROM item_cat WHERE company_id=$1 AND id=$2', [p.companyId, id])
      if (n.listCode) {
        const list = n.parentId ? 'item_group' : 'item_category'
        const shared = all.some(k => k.id !== id && k.listCode === n.listCode && !k.parentId === !n.parentId)
        const there = (await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [p.companyId, list, n.listCode])).rowCount
        const v = !shared && there ? await checkDelete(tx, p, `list:${list}`, n.listCode) : null
        if (v?.deletable && v.remove) await v.remove()
      }
      await audit(tx, p, 'delete', 'item_category', id, { name: n.name, path: pathOf(all, id) }, null, req.ip)
      return { deleted: id }
    })
  })

  app.post('/item-categories/:id/attributes', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const catId = (req.params as { id: string }).id
    const b = AttrIn.parse(req.body)
    checkAttr(b)
    return withCompany(db, p.companyId, async tx => {
      const all = await nodes(tx, p.companyId)
      if (!all.some(n => n.id === catId)) throw notFound('Category')
      if ((await tx.query('SELECT 1 FROM item_cat_attr WHERE company_id=$1 AND cat_id=$2 AND lower(name)=lower($3)', [p.companyId, catId, b.name])).rowCount)
        throw conflict(`${pathOf(all, catId)} already has ${b.name}.`)
      const id = 'a-' + (await newNodeId()).slice(2)
      await tx.query(`INSERT INTO item_cat_attr (company_id, id, cat_id, name, unit, kind, options, required, filterable, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [p.companyId, id, catId, b.name, b.unit, b.kind, JSON.stringify(b.options), b.required, b.filterable, b.sort])
      await audit(tx, p, 'create', 'item_category_attr', id, null, { catId, ...b }, req.ip)
      return (await attrs(tx, p.companyId)).find(a => a.id === id)
    })
  })

  /** Change an attribute. Items already saved stay valid; the category screen lists those that need a look. */
  app.put('/item-category-attributes/:id', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const id = (req.params as { id: string }).id
    const b = AttrIn.extend({ active: z.boolean().default(true), version }).parse(req.body)
    checkAttr(b)
    return withCompany(db, p.companyId, async tx => {
      const cur = (await attrs(tx, p.companyId)).find(a => a.id === id)
      if (!cur) throw notFound('Attribute')
      if ((await tx.query('SELECT 1 FROM item_cat_attr WHERE company_id=$1 AND cat_id=$2 AND lower(name)=lower($3) AND id<>$4', [p.companyId, cur.catId, b.name, id])).rowCount)
        throw conflict(`This category already has ${b.name}.`)
      const r = await tx.query(`UPDATE item_cat_attr SET name=$3, unit=$4, kind=$5, options=$6, required=$7, filterable=$8, sort=$9, active=$10, version=version+1
                                 WHERE company_id=$1 AND id=$2 AND version=$11`,
        [p.companyId, id, b.name, b.unit, b.kind, JSON.stringify(b.options), b.required, b.filterable, b.sort, b.active, b.version])
      if (!r.rowCount) throw conflict('Someone else changed this attribute after you opened it. Reload and try again.')
      // a renamed attribute keeps the values items already have
      if (b.name !== cur.name) {
        const all = await nodes(tx, p.companyId)
        await tx.query(`UPDATE item SET spec = (spec - $3::text) || jsonb_build_object($4::text, spec->$3::text) WHERE company_id=$1 AND cat_id = ANY($2) AND spec ? $3::text`,
          [p.companyId, subtree(all, cur.catId), cur.name, b.name])
      }
      await audit(tx, p, 'update', 'item_category_attr', id, cur, b, req.ip)
      return (await attrs(tx, p.companyId)).find(a => a.id === id)
    })
  })
}
