import { barcodesOf } from './barcodes'
import type { CatAttr, CatNode, Data, Item } from './types'

/* Item catalogue on the screens (BR-16 to BR-20): the category tree, the attributes an item is asked for, and the variant
   combinations a product family is previewed with before anything is saved. */

export const catNodes = (d: Data): CatNode[] => d.catalogue?.nodes ?? []
export const catNode = (d: Data, id?: string | null) => (id ? catNodes(d).find(n => n.id === id) : undefined)
export const catPath = (d: Data, id?: string | null) => catNode(d, id)?.path ?? ''
/** Active nodes, in tree order (each parent followed by its children), for pickers. The current one is kept even when off. */
export function treeOrder(nodes: CatNode[], keep?: string | null): CatNode[] {
  const kids = (p: string | null) => nodes.filter(n => n.parentId === p).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
  const out: CatNode[] = []
  const walk = (p: string | null) => { for (const n of kids(p)) { if (n.active || n.id === keep || subtreeIds(nodes, n.id).includes(keep ?? '')) out.push(n); walk(n.id) } }
  walk(null)
  return out
}
export function subtreeIds(nodes: CatNode[], id: string): string[] {
  const out = [id]
  for (let i = 0; i < out.length; i++) out.push(...nodes.filter(n => n.parentId === out[i]).map(n => n.id))
  return out
}
export function chainOf(nodes: CatNode[], id: string): CatNode[] {
  const by = new Map(nodes.map(n => [n.id, n]))
  const out: CatNode[] = []
  let cur = by.get(id)
  while (cur && out.length < 50) { out.unshift(cur); cur = cur.parentId ? by.get(cur.parentId) : undefined }
  return out
}
/** The attributes asked for in a category: its own and its ancestors', the nearest one winning on a shared name. */
export function effectiveAttrs(d: Data, id?: string | null): (CatAttr & { from: string })[] {
  if (!id) return []
  const all = catNodes(d), attrs = d.catalogue?.attributes ?? []
  const out = new Map<string, CatAttr & { from: string }>()
  for (const n of chainOf(all, id)) for (const a of attrs.filter(x => x.catId === n.id && x.active).sort((x, y) => x.sort - y.sort)) out.set(a.name.toLowerCase(), { ...a, from: n.name })
  return [...out.values()]
}
/** The value an item has for an attribute (names match without regard to capitals). */
export const specValue = (spec: Record<string, string> | undefined, name: string) => Object.entries(spec ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? ''
/** Where an item is filed, as its full path (Paper › Copy Paper › Photocopy paper); an item outside the tree shows its stock category and group. */
export const itemCatPath = (d: Data, it: Pick<Item, 'catId' | 'category' | 'group'>) => catPath(d, it.catId) || [it.category, it.group].filter(Boolean).join(' › ')
/** An item's attribute values to show: those its category asks for first, in that order and with their units (GSM 80, Tip size 0.7 mm), then any others it carries. */
export function itemAttrRows(d: Data, it: Pick<Item, 'catId' | 'spec'>): [string, string][] {
  const spec = it.spec ?? {}
  const out: [string, string][] = []
  const done = new Set<string>()
  for (const a of effectiveAttrs(d, it.catId)) {
    const v = specValue(spec, a.name)
    if (v) out.push([a.name, a.unit ? `${v} ${a.unit}` : v])
    done.add(a.name.toLowerCase())
  }
  for (const [k, v] of Object.entries(spec)) if (v && !done.has(k.toLowerCase())) out.push([k, v])
  return out
}
/** Items whose category asks for a required value they do not have: shown on the category screen for review. */
export function itemsToReview(d: Data, items: Item[] = d.items): { sku: string; name: string; missing: string[] }[] {
  return items.filter(i => i.catId && !i.variantOf).map(i => ({ sku: i.sku, name: i.name, missing: effectiveAttrs(d, i.catId).filter(a => a.required && !specValue(i.spec, a.name)).map(a => a.name) })).filter(r => r.missing.length)
}

/** A short code from a value, as the variant screen makes them: initials of several words, else its first four letters or digits. */
export function valueCode(value: string): string {
  const words = value.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  return (words.length > 1 ? words.map(w => /^\d/.test(w) ? w : w[0]).join('') : (words[0] ?? '')).slice(0, words.length > 1 ? 6 : 4)
}
export interface VariantAxis { name: string; values: string[] }
export interface VariantRow { key: string; values: Record<string, string>; on: boolean; sku: string; name: string; barcode: string; uom: string; cost: string; price: string; description: string }
/** What a family gives every variant to start with. */
export interface FamilyBase { sku: string; name: string; uom: string; cost: string; price: string; description?: string }
/** The most a family can vary by, the combinations a preview lists, the variants made at once, and the longest code. The same on the server. */
export const MAX_AXES = 10, MAX_PREVIEW = 1000, MAX_VARIANTS = 200, MAX_SKU = 30
/** How many combinations the chosen values make, without listing them. */
export const comboCount = (axes: VariantAxis[]): number => { const use = axes.filter(a => a.name.trim() && a.values.length); return use.length ? use.reduce((n, a) => n * a.values.length, 1) : 0 }
/** The code of each value of each attribute. With many attributes the codes are shortened until every variant's code fits. */
function axisCodes(use: VariantAxis[], sku: string): string[][] {
  const full = use.map(a => a.values.map(valueCode))
  let codes = full
  const longest = () => sku.length + codes.reduce((n, c) => n + 1 + Math.max(...c.map(x => x.length)), 0)
  for (let len = 5; len >= 1 && longest() > MAX_SKU; len--)
    codes = full.map(vals => {
      const seen = new Set<string>()
      return vals.map(v => { let c = v.slice(0, len), k = 2; while (c && seen.has(c)) c = `${v.slice(0, Math.max(1, len - String(k).length))}${k++}`; seen.add(c); return c })
    })
  return codes
}
/** Every combination of the chosen values, each a row of the preview (ticked, with a suggested code and name). Rows already
 *  edited keep their edits. Nothing is saved until the preview is confirmed (BR-20: no uncontrolled combinations). */
export function previewRows(axes: VariantAxis[], fam: FamilyBase, prev: VariantRow[] = []): VariantRow[] {
  const use = axes.filter(a => a.name.trim() && a.values.length)
  if (!use.length || comboCount(use) > MAX_PREVIEW) return []
  const code = fam.sku.trim().toUpperCase(), codes = axisCodes(use, code)
  const combos = use.reduce<Record<string, string>[]>((acc, a) => acc.flatMap(c => a.values.map(v => ({ ...c, [a.name]: v }))), [{}])
  return combos.map(values => {
    const key = use.map(a => `${a.name}=${values[a.name]}`).join('|')
    const old = prev.find(r => r.key === key)
    if (old) return old
    const vals = use.map(a => values[a.name]!)
    return { key, values, on: true, sku: [code, ...vals.map((v, i) => codes[i]![use[i]!.values.indexOf(v)]!)].filter(Boolean).join('-'), name: [fam.name.trim(), ...vals].filter(Boolean).join(' ').slice(0, 200), barcode: '', uom: fam.uom, cost: fam.cost, price: fam.price, description: fam.description ?? '' }
  })
}
/** Problems on the preview before saving: missing codes or names, codes or barcodes used twice or already taken. */
export function previewProblems(rows: VariantRow[], d: Data, familySku: string): Record<string, string> {
  const out: Record<string, string> = {}
  const on = rows.filter(r => r.on)
  const taken = new Set([...d.items, ...(d.inactiveItems ?? [])].map(i => i.sku.toUpperCase()))
  const bars = new Set([...d.items, ...(d.inactiveItems ?? [])].flatMap(i => barcodesOf(i).map(b => b.barcode)))
  for (const r of on) {
    const s = r.sku.trim().toUpperCase()
    if (!s) out[r.key] = 'Needs its SKU / Part Number'
    else if (!/^[A-Z0-9][A-Z0-9._/-]*$/.test(s)) out[r.key] = 'Letters, digits, dot, dash or slash only'
    else if (s.length > MAX_SKU) out[r.key] = `Longer than ${MAX_SKU} characters`
    else if (taken.has(s)) out[r.key] = `${s} already exists`
    else if (s === familySku.trim().toUpperCase()) out[r.key] = 'Same as the family code'
    else if (on.filter(x => x.sku.trim().toUpperCase() === s).length > 1) out[r.key] = `${s} is used twice`
    else if (!r.name.trim()) out[r.key] = 'Needs a name'
    else if (r.barcode.trim() && bars.has(r.barcode.trim())) out[r.key] = `Barcode ${r.barcode.trim()} already belongs to another item`
    else if (r.barcode.trim() && on.filter(x => x.barcode.trim() === r.barcode.trim()).length > 1) out[r.key] = `Barcode ${r.barcode.trim()} is used twice`
  }
  return out
}

export interface FamilyState { axes: VariantAxis[]; edits: Record<string, Partial<VariantRow>> }
/** The preview rows with the edits made on them (an edit stays with its combination while values are ticked and unticked). */
export function familyRows(fam: FamilyBase, state: FamilyState): VariantRow[] {
  return previewRows(state.axes, fam).map(r => ({ ...r, ...state.edits[r.key] }))
}

/** A family as it stands, for adding to it: what it varies by with the code of each value, and its variants with their values. */
export interface FamilyNow { sku: string; name: string; price: string; cost: string; description: string; attributes: { name: string; values: { value: string; code: string; priceDelta?: string }[] }[]; variants: { sku: string; values: Record<string, string> }[] }
const low = (s: string) => s.trim().toLowerCase()
const comboOf = (axes: VariantAxis[], values: Record<string, string>) => { const k = axes.map(a => low(specValue(values, a.name))); return k.every(Boolean) ? k.join('|') : '' }
/** The combinations a family does not have yet, for its old and new values together. One with a value no variant has is ticked;
 *  the ones left out when the family was made stay unticked. `existing`: the values its variants have, or are given now. */
export function extendRows(fam: FamilyNow, uom: string, axes: VariantAxis[], existing: Record<string, string>[], edits: FamilyState['edits'] = {}): VariantRow[] {
  const use = axes.filter(a => a.name.trim() && a.values.length)
  if (!use.length || comboCount(use) > MAX_PREVIEW) return []
  const known = (axis: string, v: string) => fam.attributes.find(a => low(a.name) === low(axis))?.values.find(x => low(x.value) === low(v))
  // the codes the family's own values have are kept; a new one gets its own, shortened where the whole code would be too long
  const codes = use.map(a => { const seen = new Set(a.values.map(v => known(a.name, v)?.code).filter(Boolean)); return a.values.map(v => { const k = known(a.name, v)?.code; if (k) return k; const c = valueCode(v); let x = c, n = 2; while (x && seen.has(x)) x = `${c.slice(0, 5)}${n++}`; seen.add(x); return x }) })
  const longest = () => fam.sku.length + codes.reduce((n, c) => n + 1 + Math.max(...c.map(x => x.length)), 0)
  for (let len = 5; len >= 1 && longest() > MAX_SKU; len--) use.forEach((a, i) => {
    const seen = new Set(a.values.map(v => known(a.name, v)?.code).filter(Boolean))
    codes[i] = a.values.map((v, j) => { if (known(a.name, v)) return codes[i]![j]!; const c = valueCode(v); let x = c.slice(0, len), n = 2; while (x && seen.has(x)) x = `${c.slice(0, Math.max(1, len - String(n).length))}${n++}`; seen.add(x); return x })
  })
  const have = new Set(existing.map(v => comboOf(use, v)).filter(Boolean))
  const held = use.map(a => new Set(existing.map(v => low(specValue(v, a.name))).filter(Boolean)))
  const combos = use.reduce<Record<string, string>[]>((acc, a) => acc.flatMap(c => a.values.map(v => ({ ...c, [a.name]: v }))), [{}])
  const base = Number(fam.price) || 0, cost = Number(fam.cost) || 0
  return combos.filter(values => !have.has(comboOf(use, values))).map(values => {
    const key = use.map(a => `${a.name}=${values[a.name]}`).join('|'), vals = use.map(a => values[a.name]!)
    const price = base + use.reduce((s, a) => s + Number(known(a.name, values[a.name]!)?.priceDelta ?? 0), 0)
    return { key, values, on: use.some((a, i) => !held[i]!.has(low(values[a.name]!))), sku: [fam.sku, ...vals.map((v, i) => codes[i]![use[i]!.values.indexOf(v)]!)].filter(Boolean).join('-'), name: [fam.name.trim(), ...vals].filter(Boolean).join(' ').slice(0, 200), barcode: '', uom,
      cost: String(base ? Math.round(cost * price / base * 100) / 100 : cost), price: String(Math.round(price * 100) / 100), description: fam.description, ...edits[key] }
  })
}
