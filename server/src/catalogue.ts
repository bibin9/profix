import { randomUUID } from 'node:crypto'
import type { Tx } from './db.js'
import { badRequest, conflict, notFound } from './access.js'
import { ensureListValue } from './lists.js'

/* Item catalogue (BRD v1.2, BR-17 to BR-19): the nested category tree, its attributes, and how an item's place in the tree
   fills the stock category and stock group that reports still use (migration 088). */

export interface CatNode { id: string; name: string; parentId: string | null; listCode: string | null; active: boolean; sort: number; version: number }
export interface CatAttr { id: string; catId: string; name: string; unit: string; kind: 'text' | 'number' | 'list'; options: string[]; required: boolean; filterable: boolean; sort: number; active: boolean; version: number }

/** A company whose tree is still empty (new, or cleared by a factory reset) gets one built from its stock categories and groups. */
export async function seedTree(tx: Tx, companyId: string) {
  await tx.query('SELECT item_cat_seed($1)', [companyId])
}
export async function nodes(tx: Tx, companyId: string): Promise<CatNode[]> {
  return (await tx.query<CatNode>(`SELECT id, name, parent_id AS "parentId", list_code AS "listCode", active, sort, version FROM item_cat WHERE company_id=$1 ORDER BY sort, lower(name)`, [companyId])).rows
}
export async function attrs(tx: Tx, companyId: string): Promise<CatAttr[]> {
  return (await tx.query<CatAttr>(`SELECT id, cat_id AS "catId", name, unit, kind, options, required, filterable, sort, active, version FROM item_cat_attr WHERE company_id=$1 ORDER BY sort, lower(name)`, [companyId])).rows
}
/** The node and its ancestors, top first. */
export function chain(all: CatNode[], id: string): CatNode[] {
  const by = new Map(all.map(n => [n.id, n]))
  const out: CatNode[] = []
  let cur = by.get(id)
  while (cur && out.length < 50) { out.unshift(cur); cur = cur.parentId ? by.get(cur.parentId) : undefined }
  return out
}
export const pathOf = (all: CatNode[], id: string) => chain(all, id).map(n => n.name).join(' › ')
/** The attributes an item in this category is asked for: its own and its ancestors', the nearest one winning on a shared name. */
export function effectiveAttrs(all: CatNode[], list: CatAttr[], id: string | null | undefined): CatAttr[] {
  if (!id) return []
  const out = new Map<string, CatAttr>()
  for (const n of chain(all, id)) for (const a of list.filter(x => x.catId === n.id && x.active)) out.set(a.name.toLowerCase(), a)
  return [...out.values()]
}

/** The stock category and stock group an item filed under this node has (first and second level of its chain). */
export function legacyOf(all: CatNode[], id: string): { category: string; group: string } {
  const c = chain(all, id)
  return { category: c[0]?.listCode ?? '', group: c[1]?.listCode ?? '' }
}

/** Gives the first two levels of a subtree the stock category and group values they stand for, after a node is made or moved. */
export async function syncLists(tx: Tx, companyId: string, rootId: string) {
  const all = await nodes(tx, companyId)
  const todo = [rootId]
  while (todo.length) {
    const id = todo.shift()!
    const c = chain(all, id)
    const n = c[c.length - 1]!
    const depth = c.length
    let code: string | null = null
    if (depth === 1) code = await listCodeFor(tx, companyId, 'item_category', n, null)
    else if (depth === 2) code = await listCodeFor(tx, companyId, 'item_group', n, c[0]!.listCode)
    if (code !== n.listCode) { await tx.query('UPDATE item_cat SET list_code=$3 WHERE company_id=$1 AND id=$2', [companyId, n.id, code]); n.listCode = code }
    todo.push(...all.filter(x => x.parentId === id).map(x => x.id))
  }
  // the items in the subtree follow
  const sub = subtree(all, rootId)
  for (const id of sub) {
    const l = legacyOf(all, id)
    await tx.query('UPDATE item SET category=$3, item_group=$4 WHERE company_id=$1 AND cat_id=$2 AND (category<>$3 OR item_group<>$4)', [companyId, id, l.category, l.group])
  }
}
export function subtree(all: CatNode[], id: string): string[] {
  const out = [id]
  for (let i = 0; i < out.length; i++) out.push(...all.filter(x => x.parentId === out[i]).map(x => x.id))
  return out
}

/** The list value a first- or second-level node stands for: its current one when still right, else one with its name (made if missing). */
async function listCodeFor(tx: Tx, companyId: string, list: 'item_category' | 'item_group', n: CatNode, parent: string | null) {
  if (n.listCode) {
    const cur = (await tx.query<{ parent: string | null }>('SELECT parent FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [companyId, list, n.listCode])).rows[0]
    if (cur) {
      if (list === 'item_group' && cur.parent !== parent) await tx.query('UPDATE list_value SET parent=$4, version=version+1 WHERE company_id=$1 AND list=$2 AND code=$3', [companyId, list, n.listCode, parent])
      return n.listCode
    }
  }
  const same = (await tx.query<{ code: string; parent: string | null }>('SELECT code, parent FROM list_value WHERE company_id=$1 AND list=$2 AND lower(name)=lower($3)', [companyId, list, n.name])).rows[0]
  // a value of that name not yet claimed by another node (and, for a group, under the same category) is reused
  if (same && (list === 'item_category' || same.parent === parent) &&
      !(await tx.query('SELECT 1 FROM item_cat WHERE company_id=$1 AND list_code=$2 AND id<>$3 AND (parent_id IS NULL) = $4', [companyId, same.code, n.id, list === 'item_category'])).rowCount)
    return same.code
  let name = n.name
  if (same) name = `${n.name} (${parent ?? 'top'})`
  for (let k = 2; (await tx.query('SELECT 1 FROM list_value WHERE company_id=$1 AND list=$2 AND (lower(name)=lower($3) OR code=$3)', [companyId, list, name])).rowCount; k++) name = `${n.name} (${parent ?? 'top'} ${k})`
  await ensureListValue(tx, companyId, list, name, name, parent)
  return name
}

export async function newNodeId() { return 'n-' + randomUUID().replace(/-/g, '').slice(0, 12) }

/** A node an item may be filed under: it exists and is active (an item may keep one since switched off). */
export async function checkNode(tx: Tx, companyId: string, id: string, unchanged?: string | null) {
  const all = await nodes(tx, companyId)
  const n = all.find(x => x.id === id)
  if (!n) throw badRequest('That category is not in the item categories. Add it with + New first.')
  if (id !== unchanged && chain(all, id).some(x => !x.active)) throw badRequest(`${pathOf(all, id)} is inactive.`)
  return { all, node: n }
}

/**
 * Attribute values of an item against its category's attributes: a required one must be given (on a new item, or when the
 * category changes), a number must be a number, a list value one of its options. Values of attributes the category does
 * not ask for (such as a variant's own) are kept as given.
 */
export function checkSpec(eff: CatAttr[], spec: Record<string, string>, requireAll: boolean, path: string, skip: string[] = []) {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(spec)) { const t = String(v ?? '').trim(); if (t) out[k.trim()] = t }
  const missing: string[] = []
  for (const a of eff) {
    const key = Object.keys(out).find(k => k.toLowerCase() === a.name.toLowerCase())
    const v = key ? out[key]! : ''
    if (key && key !== a.name) { delete out[key]; out[a.name] = v }
    if (!v) { if (a.required && requireAll && !skip.some(x => x.toLowerCase() === a.name.toLowerCase())) missing.push(a.name); continue }
    if (a.kind === 'number' && !/^-?\d+(\.\d+)?$/.test(v)) throw badRequest(`${a.name} must be a number${a.unit ? ` (in ${a.unit})` : ''}.`)
    if (a.kind === 'list' && !a.options.some(o => o.toLowerCase() === v.toLowerCase())) throw badRequest(`${a.name}: ${v} is not one of ${a.options.join(', ')}.`)
    if (a.kind === 'list') out[a.name] = a.options.find(o => o.toLowerCase() === v.toLowerCase())!
  }
  if (missing.length) throw badRequest(`${path} needs ${missing.join(', ')}.`)
  if (Object.keys(out).length > 40) throw badRequest('An item can have at most 40 attribute values.')
  return out
}

/** Where an item is filed and its attribute values: fills the stock category and group, checks the values, and saves both. */
export async function fileItem(tx: Tx, companyId: string, sku: string, catId: string | null, spec: Record<string, string> | undefined, o: { isNew: boolean; before?: { catId?: string | null; spec?: Record<string, string> | null }; /** attributes a family varies by: its variants carry them */ skip?: string[] }) {
  if (!catId) {
    await tx.query('UPDATE item SET cat_id=NULL, spec=$3 WHERE company_id=$1 AND sku=$2', [companyId, sku, JSON.stringify(spec ?? o.before?.spec ?? {})])
    return
  }
  const { all } = await checkNode(tx, companyId, catId, o.before?.catId)
  const eff = effectiveAttrs(all, await attrs(tx, companyId), catId)
  const changed = o.isNew || o.before?.catId !== catId
  const clean = checkSpec(eff, spec ?? o.before?.spec ?? {}, changed, pathOf(all, catId), o.skip)
  const l = legacyOf(all, catId)
  await tx.query('UPDATE item SET cat_id=$3, spec=$4, category=$5, item_group=$6 WHERE company_id=$1 AND sku=$2', [companyId, sku, catId, JSON.stringify(clean), l.category, l.group])
}

/** Cycle check: a node cannot go under itself or under one of its own subcategories. */
export function checkMove(all: CatNode[], id: string, parentId: string | null) {
  if (!parentId) return
  if (!all.some(x => x.id === parentId)) throw notFound('Parent category')
  if (subtree(all, id).includes(parentId)) throw conflict('A category cannot go under itself or one of its own subcategories.')
}

/** The node an item saved with only a stock category and group belongs in (an older screen, an import, the API), if any. */
export async function nodeFor(tx: Tx, companyId: string, category: string, group: string): Promise<string | null> {
  if (!category && !group) return null
  await seedTree(tx, companyId)
  const all = await nodes(tx, companyId)
  let root = all.find(n => !n.parentId && n.listCode === category)
  // a stock category or group added since the tree was built (the old lists screen, an import): it joins the tree
  if (!root && category) root = await nodeForValue(tx, companyId, 'item_category', category, null, all)
  if (group) {
    let g = all.find(n => n.listCode === group && (root ? n.parentId === root.id : !n.parentId && !category))
    if (!g && root) g = await nodeForValue(tx, companyId, 'item_group', group, root.id, all)
    if (g) return g.id
  }
  return root?.id ?? null
}
/** A tree node for a stock category (top level) or a stock group (under its category's node), made when missing. */
export async function nodeForValue(tx: Tx, companyId: string, list: 'item_category' | 'item_group', code: string, parentId: string | null, all?: CatNode[]): Promise<CatNode | undefined> {
  const v = (await tx.query<{ code: string; name: string; active: boolean }>('SELECT code, name, active FROM list_value WHERE company_id=$1 AND list=$2 AND code=$3', [companyId, list, code])).rows[0]
  if (!v) return undefined
  const ns = all ?? await nodes(tx, companyId)
  const have = ns.find(n => n.listCode === v.code && (n.parentId ?? null) === parentId)
  if (have) return have
  // a node of that name already there (made in the tree) takes the value
  const same = ns.find(n => (n.parentId ?? null) === parentId && n.name.toLowerCase() === v.name.toLowerCase())
  if (same) { if (!same.listCode) await tx.query('UPDATE item_cat SET list_code=$3 WHERE company_id=$1 AND id=$2', [companyId, same.id, v.code]); return { ...same, listCode: same.listCode ?? v.code } }
  const id = await newNodeId()
  await tx.query('INSERT INTO item_cat (company_id, id, name, parent_id, list_code, active) VALUES ($1,$2,$3,$4,$5,$6)', [companyId, id, v.name, parentId, v.code, v.active])
  const n: CatNode = { id, name: v.name, parentId, listCode: v.code, active: v.active, sort: 0, version: 1 }
  ns.push(n)
  return n
}
