/* The item import's catalogue columns (the single-sheet item template, 2 Jan): where a row is filed in the category tree, its
   attribute values, the product family it belongs to, its VAT and what kind of item it is. Only reading and planning happens
   here; dataimport.ts checks the rows with it and importServer.ts saves them. */
import type { CatNode, Data, Item } from './types'
import { catNode, catNodes, chainOf, effectiveAttrs, itemAttrRows, specValue } from './catalogue'

type Values = Record<string, string>
const lc = (s: string) => s.trim().toLowerCase()
const text = (s?: string) => (s ?? '').trim()

/* ---------------- category tree ---------------- */
const isNode = (n: CatNode, name: string) => lc(n.name) === lc(name) || (!!n.listCode && lc(n.listCode) === lc(name))
export interface Filed { /** the node, when every level is there */ node?: CatNode; /** the levels as named, top first */ path: string[]; /** the levels not in the tree yet */ missing: string[][]; /** a level that is switched off */ off?: string }
/** Category, sub category and sub category 2 as a place in the tree. A sub category on its own is looked for where the item is now. */
export function fileIn(d: Data, v: Values, it?: Item): Filed {
  const nodes = catNodes(d), now = it?.catId ? chainOf(nodes, it.catId) : []
  const top = text(v.category) || (text(v.group) ? now[0]?.name ?? '' : '')
  const path = top ? [top, text(v.group), text(v.sub2)].filter(Boolean) : []
  const out: Filed = { path, missing: [] }, names: string[] = []
  let at: CatNode | undefined
  for (const name of path) {
    const next: CatNode | undefined = out.missing.length ? undefined : nodes.find(n => n.parentId === (at?.id ?? null) && isNode(n, name))
    names.push(next?.name ?? name)
    if (!next) { out.missing.push([...names]); continue }
    if (!next.active) out.off ??= next.path
    at = next
  }
  if (!out.missing.length && at) {
    // a row that names only the upper levels of where the item already is leaves it there
    const stays = it?.catId && now.some(n => n.id === at!.id)
    out.node = stays ? catNode(d, it!.catId) : at
  }
  return out
}

/* ---------------- attributes ---------------- */
export const ATTR_SLOTS = [1, 2, 3, 4] as const
export interface RowAttr { n: number; /** as written, with its unit */ label: string; name: string; unit: string; value: string }
/** "Tip size (mm)" is the attribute Tip size, measured in mm. */
export function attrHead(s: string): { name: string; unit: string } {
  const m = text(s).replace(/\s*\*$/, '').match(/^(.*\S)\s*\(([^()]{1,20})\)$/)
  return m ? { name: m[1]!.trim(), unit: m[2]!.trim() } : { name: text(s).replace(/\s*\*$/, ''), unit: '' }
}
export const attrsIn = (v: Values): RowAttr[] => ATTR_SLOTS.flatMap(n => {
  const label = text(v[`attr${n}Name`]), value = text(v[`attr${n}Value`])
  return label || value ? [{ n, label, ...attrHead(label), value }] : []
})
/** The row's attribute values as the item keeps them: the category's own spelling, without a unit typed after a number. */
export function specIn(d: Data, v: Values, catId?: string | null): { spec: Values; unknown: RowAttr[]; errors: string[] } {
  const eff = effectiveAttrs(d, catId), spec: Values = {}, unknown: RowAttr[] = [], errors: string[] = []
  for (const a of attrsIn(v)) {
    const l = `Attribute ${a.n}`
    if (!a.label) { errors.push(`${l}: enter its name, such as Colour or Size.`); continue }
    // a name kept for every row of the sheet may have no value on this one
    if (!a.value) continue
    if (a.name.length > 40) errors.push(`${l} name is longer than 40 characters.`)
    if (a.value.length > 200) errors.push(`${l} value is longer than 200 characters.`)
    const at = eff.find(x => lc(x.name) === lc(a.label)) ?? eff.find(x => lc(x.name) === lc(a.name))
    const key = at?.name ?? (catId || d.catalogue ? a.name : a.label)
    if (specValue(spec, key)) { errors.push(`${key} is given twice.`); continue }
    let value = a.value
    if (at?.unit && a.unit && lc(at.unit) !== lc(a.unit)) errors.push(`${at.name} is kept in ${at.unit} for this category, not ${a.unit}.`)
    if (at?.kind === 'number') {
      if (at.unit && lc(value).endsWith(lc(at.unit))) value = value.slice(0, -at.unit.length).trim()
      if (!/^-?\d+(\.\d+)?$/.test(value)) errors.push(`${at.name} must be a number${at.unit ? ` (in ${at.unit})` : ''}.`)
    }
    if (at?.kind === 'list') {
      const known = at.options.find(o => lc(o) === lc(value))
      if (known) value = known; else errors.push(`${at.name}: ${value} is not one of ${at.options.join(', ')}. Add it in Item Categories, or correct the file.`)
    }
    spec[key] = value
    if (!at) unknown.push(a)
  }
  return { spec, unknown, errors }
}
/** The item's first attribute values for the template's columns, with the unit in the name. */
export const attrCells = (d: Data, it: Item): string[] => {
  const eff = effectiveAttrs(d, it.catId)
  const rows = itemAttrRows(d, { catId: it.catId, spec: it.spec }).map(([name]) => { const u = eff.find(a => a.name === name)?.unit; return [u ? `${name} (${u})` : name, specValue(it.spec, name)] })
  return ATTR_SLOTS.flatMap(n => rows[n - 1] ?? ['', ''])
}

/* ---------------- what the file needs that is not set up yet ---------------- */
export interface NewNode { path: string[] }
export interface NewAttr { path: string[]; name: string; unit: string }
/** Category levels and attributes the rows use that the catalogue does not have, parents first. */
export function catalogueGaps(d: Data, rows: Values[], itemOf: (v: Values) => Item | undefined, legacy: (v: Values) => boolean): { nodes: NewNode[]; attrs: NewAttr[] } {
  const nodes = new Map<string, NewNode>(), attrs = new Map<string, NewAttr>()
  const k = (p: string[]) => p.map(lc).join(' › ')
  for (const v of rows) {
    const it = itemOf(v), f = fileIn(d, v, it)
    if (f.missing.length && legacy(v)) continue
    for (const p of f.missing) nodes.set(k(p), { path: p })
    const node = f.node ?? (f.path.length ? undefined : catNode(d, it?.catId))
    const path = node ? chainOf(catNodes(d), node.id).map(n => n.name) : f.missing[f.missing.length - 1]
    if (!path) continue
    // a new level under one already there is asked what that one is asked
    const above = node ?? catNodes(d).filter(n => k(path).startsWith(`${lc(n.path)} › `)).sort((a, b) => b.depth - a.depth)[0]
    for (const a of specIn(d, v, above?.id).unknown) attrs.set(`${k(path)}|${lc(a.name)}`, { path, name: a.name, unit: a.unit })
  }
  // an attribute a category gets is asked for in everything under it, so the levels below do not get it again
  const list = [...attrs.values()].sort((a, b) => a.path.length - b.path.length)
  const keep = list.filter((a, i) => !list.slice(0, i).some(b => lc(b.name) === lc(a.name) && k(a.path).startsWith(`${k(b.path)} › `)))
  return { nodes: [...nodes.values()].sort((a, b) => a.path.length - b.path.length), attrs: keep }
}

/* ---------------- kind of item, VAT ---------------- */
const KINDS: Record<string, '' | 'service' | 'nonstock'> = { 'stock item': '', stock: '', goods: '', service: 'service', services: 'service', 'non stock item': 'nonstock', 'non stock': 'nonstock', nonstock: 'nonstock', 'nonstock item': 'nonstock' }
/** '' a stock item, undefined a word that is neither. */
export const kindIn = (s: string) => KINDS[lc(s).replace(/[-_]+/g, ' ')]
export const KIND_LABEL = { '': 'Stock item', service: 'Service', nonstock: 'Non-stock item' } as const

export interface TaxName { code: string; name: string }
const TAXES: TaxName[] = [{ code: 'SR', name: 'VAT 5%' }, { code: 'ZR', name: 'VAT 0%' }, { code: 'EX', name: 'Exempt' }, { code: 'OS', name: 'Out of scope' }]
const TAX_ALSO: Record<string, string> = { '5%': 'SR', '5': 'SR', '0.05': 'SR', standard: 'SR', 'standard rated': 'SR', '0%': 'ZR', '0': 'ZR', zero: 'ZR', 'zero rated': 'ZR', 'vat exempt': 'EX' }
/** The tax code for what the VAT column says: a code, its name, or the plain rate. */
export function taxIn(s: string, codes?: TaxName[] | null): string | undefined {
  const k = lc(s), all = codes?.length ? codes : TAXES
  const hit = all.find(t => lc(t.code) === k) ?? all.find(t => lc(t.name) === k)
  if (hit) return hit.code
  const code = TAX_ALSO[k] ?? TAXES.find(t => lc(t.name) === k)?.code
  return code && all.some(t => t.code === code) ? code : undefined
}
export const taxName = (code?: string) => (code ? TAXES.find(t => t.code === code)?.name ?? code : '')

/* ---------------- product families ---------------- */
/** A family already here, read from the server (or from the demo's own templates). */
export interface FamilyHere { sku: string; name: string; attributes: { name: string; values: string[] }[]; variants: { sku: string; values: Values }[] }
export interface FamilyRow { line: number; sku: string; spec: Values; cost: number; price: number }
export interface FamilyPlan { name: string; /** the family's own code */ sku: string; here?: FamilyHere; /** what its variants differ by */ vary: string[]; rows: FamilyRow[]; errors: Map<number, string[]> }

/** A family's own code from its name; its variants keep the codes in the file. */
function familySku(name: string, taken: Set<string>) {
  const all = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, ''), cut = all.lastIndexOf('-', 26)
  // a long name is cut between two words where it can be
  const base = all.length <= 26 ? all : all.slice(0, cut > 7 ? cut : 26)
  const from = base.length > 1 ? base : 'FAMILY'
  let s = from
  for (let k = 2; taken.has(s); k++) s = `${from}-${k}`
  taken.add(s)
  return s
}
const combo = (vary: string[], spec: Values) => vary.map(a => lc(specValue(spec, a))).join('|')
/** One plan per family named in the file, for the rows that are new: what the variants differ by, and what stops a row from joining. */
export function planFamilies(rows: { family: string; row: FamilyRow }[], here: FamilyHere[], takenSkus: Iterable<string>): FamilyPlan[] {
  const taken = new Set([...takenSkus].map(s => s.toUpperCase())), groups = new Map<string, { name: string; rows: FamilyRow[] }>()
  for (const { family, row } of rows) { const k = lc(family), g = groups.get(k) ?? { name: family.trim(), rows: [] }; g.rows.push(row); groups.set(k, g) }
  return [...groups].map(([k, g]) => {
    const was = here.find(f => lc(f.name) === k) ?? here.find(f => lc(f.sku) === k)
    const errors = new Map<number, string[]>(), bad = (r: FamilyRow, m: string) => errors.set(r.line, [...(errors.get(r.line) ?? []), m])
    const names = [...new Map(g.rows.flatMap(r => Object.keys(r.spec)).map(n => [lc(n), n])).values()]
    const differs = (n: string) => new Set(g.rows.map(r => lc(specValue(r.spec, n)))).size > 1
    const vary = was ? was.attributes.map(a => a.name) : g.rows.length > 1 && names.some(differs) ? names.filter(differs) : names
    const seen = new Map<string, string>(was?.variants.map(v => [combo(vary, v.values), v.sku]) ?? [])
    for (const r of g.rows) {
      if (g.name.length < 2 || g.name.length > 160) bad(r, 'Product family: use a name of 2 to 160 characters.')
      if (!(r.cost > 0) || !(r.price > 0)) bad(r, `Enter the cost and selling price: items of a product family need both.`)
      if (!vary.length) { bad(r, `${g.name}: give each item of the family an attribute, such as Colour or Size, with its value.`); continue }
      const none = vary.filter(a => !specValue(r.spec, a))
      if (none.length) { bad(r, `${g.name} comes in different ${none.join(', ')}: enter it for this item too.`); continue }
      for (const a of vary) { if (a.length > 30) bad(r, `${a}: an attribute of a product family is at most 30 characters.`); if (specValue(r.spec, a).length > 30) bad(r, `${a}: a value in a product family is at most 30 characters.`) }
      const c = combo(vary, r.spec), twin = seen.get(c)
      if (twin) bad(r, `${g.name}: ${twin} already has ${vary.map(a => `${a} ${specValue(r.spec, a)}`).join(', ')}. Give this item another value.`)
      else seen.set(c, r.sku)
    }
    for (const a of vary) {
      const values = new Set([...(was?.attributes.find(x => x.name === a)?.values ?? []), ...g.rows.map(r => specValue(r.spec, a))].map(lc))
      if (values.size > 50) for (const r of g.rows) bad(r, `${g.name}: ${a} can have up to 50 values.`)
    }
    return { name: g.name, sku: was?.sku ?? familySku(g.name, taken), ...(was ? { here: was } : {}), vary, rows: g.rows, errors }
  })
}
/** The values of one attribute over some rows, each once. */
export const valuesOf = (rows: { spec: Values }[], a: string) => [...new Map(rows.map(r => specValue(r.spec, a)).map(v => [lc(v), v])).values()]
/** What the family's rows share, kept on the family itself. */
export const sharedSpec = (rows: { spec: Values }[], vary: string[]): Values => Object.fromEntries(Object.entries(rows[0]?.spec ?? {})
  .filter(([k, v]) => !vary.some(a => lc(a) === lc(k)) && rows.every(r => lc(specValue(r.spec, k)) === lc(v))))
/** The families of the browser demo, which keeps them in the books. */
export const demoFamilies = (d: Data): FamilyHere[] => d.items.filter(i => i.hasVariants).map(t => ({ sku: t.sku, name: t.name, attributes: (t.attributes ?? []).map(a => ({ name: a.name, values: a.values.map(v => v.value) })), variants: d.items.filter(i => i.variantOf === t.sku).map(i => ({ sku: i.sku, values: i.attrs ?? {} })) }))
