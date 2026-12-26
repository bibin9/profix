/* Item variants: one template item (for example a panel light) with attributes such as wattage and colour
   temperature; each combination is its own SKU with its own barcode, stock and price. The template is never
   stocked or sold; documents use the variants. Ideas follow ERPNext's Item Variants and Item Attribute; the code is our own. */
import type { Data, Item } from './types'
import { PostingError, addItem, balance, notBelowZero } from './engine'
import { audit } from './approvals'
import { round2 } from './util'

const fail = (msg: string): never => { throw new PostingError(msg) }
type Attr = NonNullable<Item['attributes']>[number]

export const templatesOf = (d: Data) => d.items.filter(i => i.hasVariants)
export const variantsOf = (d: Data, sku: string) => d.items.filter(i => i.variantOf === sku)

export function createTemplate(d: Data, p: { sku: string; name: string; category: string; group: string; uom: Item['uom']; cost: number; price: number; reorderLevel?: number; attributes: Attr[] }, by: string): Item {
  const attrs = p.attributes.map(a => ({ name: a.name.trim(), values: a.values.map(v => ({ value: v.value.trim(), code: (v.code || v.value).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6), ...(v.priceDelta ? { priceDelta: round2(v.priceDelta) } : {}) })).filter(v => v.value) })).filter(a => a.name)
  if (!attrs.length) fail('Add at least one attribute, for example Size or Colour.')
  for (const a of attrs) {
    if (!a.values.length) fail(`Give ${a.name} at least one value.`)
    if (new Set(a.values.map(v => v.code)).size !== a.values.length) fail(`Two values of ${a.name} have the same code.`)
  }
  if (new Set(attrs.map(a => a.name.toLowerCase())).size !== attrs.length) fail('Each attribute name can appear once.')
  if (!(p.price > 0) || !(p.cost > 0)) fail('Enter the base cost and price; variants start from them.')
  addItem(d, { sku: p.sku, name: p.name, barcode: '', uom: p.uom, category: p.category, group: p.group, cost: round2(p.cost), price: round2(p.price), reorderLevel: 0, hasVariants: true, attributes: attrs })
  const t = d.items.find(i => i.sku === p.sku.trim().toUpperCase())!
  audit(d, by, t.sku, t.sku, 'Variant template created', attrs.map(a => `${a.name}: ${a.values.map(v => v.value).join('/')}`).join(' · '))
  return t
}

/** Every combination of the attribute values. */
export function combinations(attrs: Attr[]): Attr['values'][] {
  return attrs.reduce<Attr['values'][]>((acc, a) => acc.flatMap(c => a.values.map(v => [...c, v])), [[]])
}
const variantSku = (t: Item, combo: Attr['values']) => [t.sku, ...combo.map(v => v.code)].join('-')

function nextBarcode(d: Data) {
  const nums = d.items.map(i => Number(i.barcode)).filter(n => Number.isFinite(n) && n >= 500000 && n < 600000)
  return String(nums.length ? Math.max(...nums) + 1 : 500001)
}

/** Create the variants that do not exist yet (all combinations, or only the ones picked). Price adds each value's surcharge; cost keeps the template's margin. */
export function makeVariants(d: Data, sku: string, by: string, only?: string[], reorderLevel = 0) {
  const t = d.items.find(i => i.sku === sku && i.hasVariants) ?? fail('Choose a template item.')
  const made: Item[] = []
  for (const combo of combinations(t.attributes ?? [])) {
    const vs = variantSku(t, combo)
    if (only && !only.includes(vs)) continue
    if (d.items.some(i => i.sku === vs)) continue
    const price = round2(t.price + combo.reduce((s, v) => s + (v.priceDelta ?? 0), 0))
    const it: Item = { sku: vs, name: `${t.name} ${combo.map(v => v.value).join(' ')}`, barcode: nextBarcode(d), uom: t.uom, category: t.category, group: t.group, ...(t.brand ? { brand: t.brand } : {}), ...(t.description ? { description: t.description } : {}), cost: round2(t.cost * price / t.price), price, reorderLevel, variantOf: t.sku, attrs: Object.fromEntries((t.attributes ?? []).map((a, i) => [a.name, combo[i].value])) }
    d.items.push(it); made.push(it)
  }
  if (!made.length) fail('All the variants already exist.')
  audit(d, by, t.sku, t.sku, 'Variants created', `${made.length}: ${made.map(m => m.sku).join(', ')}`)
  return made
}

/** Copy a new base price to every variant, keeping each value's surcharge. */
export function repriceVariants(d: Data, sku: string, price: number, by: string) {
  const t = d.items.find(i => i.sku === sku && i.hasVariants) ?? fail('Choose a template item.')
  if (!(price > 0)) fail('Enter the new base price.')
  t.price = round2(price)
  const vs = variantsOf(d, sku)
  for (const v of vs) {
    const delta = (t.attributes ?? []).reduce((s, a) => s + (a.values.find(x => x.value === v.attrs?.[a.name])?.priceDelta ?? 0), 0)
    v.price = round2(price + delta)
  }
  audit(d, by, t.sku, t.sku, 'Variant prices updated', `base ${t.price.toFixed(2)} · ${vs.length} variants`)
  return vs.length
}

/** Stock as a grid: first attribute down, second across (other attributes summed). */
export function stockMatrix(d: Data, sku: string, wh?: string) {
  const t = d.items.find(i => i.sku === sku && i.hasVariants) ?? fail('Choose a template item.')
  const [rowA, colA] = t.attributes ?? []
  const whs = wh ? [wh] : d.warehouses.map(w => w.id)
  const qty = (v: Item) => whs.reduce((s, w) => s + notBelowZero(balance(d, v.sku, w)), 0)
  const vs = variantsOf(d, sku)
  const cols = colA ? colA.values.map(v => v.value) : ['Stock']
  const rows = (rowA?.values ?? []).map(r => ({ value: r.value, cells: cols.map(c => { const m = vs.filter(v => v.attrs?.[rowA.name] === r.value && (!colA || v.attrs?.[colA.name] === c)); return m.length ? { qty: m.reduce((s, v) => s + qty(v), 0), skus: m.map(v => v.sku) } : null }) }))
  return { template: t, rowName: rowA?.name ?? '', colName: colA?.name ?? '', cols, rows, total: vs.reduce((s, v) => s + qty(v), 0) }
}

export function seedVariants(d: Data) {
  createTemplate(d, { sku: 'PNL-SLIM', name: 'LED Slim Panel', category: 'Lighting', group: 'Indoor Lighting', uom: 'PCS', cost: 30, price: 52, attributes: [
    { name: 'Wattage', values: [{ value: '12W', code: '12' }, { value: '18W', code: '18', priceDelta: 8 }, { value: '24W', code: '24', priceDelta: 16 }] },
    { name: 'Colour', values: [{ value: 'Warm 3000K', code: '30' }, { value: 'Neutral 4000K', code: '40' }, { value: 'Daylight 6500K', code: '65', priceDelta: 2 }] },
  ] }, 'u1')
  makeVariants(d, 'PNL-SLIM', 'u1', undefined, 10)
}
