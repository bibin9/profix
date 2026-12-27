import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, notFound, badRequest, conflict, type Principal } from '../access.js'
import { checkPackPrices } from '../packPrices.js'
import { D, parseDec, Decimal } from '../money.js'
import { checkListValue, ensureListValue } from '../lists.js'
import { me } from '../app.js'
import { attrs as catAttrs, checkSpec, effectiveAttrs, fileItem, nodes as catNodes, pathOf } from '../catalogue.js'
import { changeMany, changeMaster, newMaster } from '../process/masters.js'
import { checkFields } from '../masterFields.js'

/* Functionality list item 6: item variants. A template item (an LED slim panel) has attributes such as Wattage and
   Colour; each combination is its own item, with its own SKU, barcode, stock and price. The template itself is kept
   inactive, so it can never be stocked or sold. Ideas follow ERPNext's Item Variants; the code is our own. */

interface AttrValue { value: string; code: string; priceDelta?: string }
interface Attr { name: string; values: AttrValue[] }
const r2 = (d: Decimal) => d.toDecimalPlaces(2)
const dec = (field: string) => z.union([z.string(), z.number()]).transform((v, ctx) => {
  try { return parseDec(v, field, { min: 0, dp: 4, max: '999999999' }) } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); return z.NEVER }
})
const AttrIn = z.object({ name: z.string().trim().min(1).max(30), values: z.array(z.object({ value: z.string().trim().min(1).max(30), code: z.string().trim().toUpperCase().max(6).optional(), priceDelta: dec('Surcharge').optional() })).min(1).max(20) })

/** A short code from a value: initials for several words (Warm white → WW), else its first four letters or digits (Daylight → DAYL, 12W → 12W). */
const autoCode = (value: string) => {
  const words = value.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  return (words.length > 1 ? words.map(w => /^\d/.test(w) ? w : w[0]).join('') : (words[0] ?? '')).slice(0, words.length > 1 ? 6 : 4)
}
function combos(attrs: Attr[]): AttrValue[][] {
  return attrs.reduce<AttrValue[][]>((acc, a) => acc.flatMap(c => a.values.map(v => [...c, v])), [[]])
}
/** How many combinations the values make, without listing them (ten attributes can make millions). */
const comboCount = (attrs: Attr[]) => attrs.reduce((n, a) => n * a.values.length, 1)
/** The most a family can vary by, and the longest SKU / Part Number an item can have. */
const MAX_ATTRS = 10, MAX_SKU = 30
/** The longest code a family's variants can get from its values. */
const longestSku = (sku: string, attrs: Attr[]) => sku.length + attrs.reduce((n, a) => n + 1 + Math.max(...a.values.map(v => v.code.length)), 0)
/** With many attributes the codes made from the values are shortened until every variant's code fits; a code typed in is kept. */
function fitCodes(sku: string, attrs: Attr[], typed: (a: number, v: number) => boolean) {
  const full = attrs.map(a => a.values.map(v => v.code))
  for (let len = 5; len >= 1 && longestSku(sku, attrs) > MAX_SKU; len--)
    attrs.forEach((a, i) => {
      const seen = new Set(a.values.filter((_, j) => typed(i, j)).map(v => v.code))
      a.values.forEach((v, j) => {
        if (typed(i, j)) return
        let c = full[i]![j]!.slice(0, len), k = 2
        while (seen.has(c)) c = `${full[i]![j]!.slice(0, Math.max(1, len - String(k).length))}${k++}`
        v.code = c; seen.add(c)
      })
    })
}
/** A variant's brand: its own value when the family varies by Brand, else the family's. */
const brandFor = (values: Record<string, string>, common: string | undefined) => Object.entries(values).find(([k]) => k.toLowerCase() === 'brand')?.[1] ?? common ?? ''
async function template(tx: Tx, companyId: string, sku: string) {
  const t = (await tx.query<{ sku: string; name: string; uom: string; category: string; item_group: string; std_cost: string; sale_price: string; tax_code: string; attrs: Attr[]; brand: string; description: string; cat_id: string | null; spec: Record<string, string> | null }>(
    `SELECT sku, name, uom, category, item_group, std_cost, sale_price, tax_code, variant_attributes AS attrs, brand, description, cat_id, spec FROM item WHERE company_id=$1 AND sku=$2 AND has_variants`, [companyId, sku])).rows[0]
  if (!t) throw notFound('Variant template')
  return t
}
async function nextBarcode(tx: Tx, companyId: string) {
  const r = (await tx.query<{ m: string | null }>(`SELECT max(barcode::bigint) AS m FROM item_barcode WHERE company_id=$1 AND barcode ~ '^5[0-9]{5}$'`, [companyId])).rows[0]?.m
  return String(r ? Number(r) + 1 : 500001)
}
/** Create the variants that do not exist yet. Price adds each value's surcharge; cost keeps the template's margin. */
async function makeVariants(tx: Tx, p: Principal, sku: string, reorderLevel: Decimal) {
  const t = await template(tx, p.companyId, sku)
  const base = D(t.sale_price), cost = D(t.std_cost)
  const made: string[] = []
  if (comboCount(t.attrs) > 1000) throw badRequest('That makes more than 1,000 variants. Make the ones you need as a new product family.')
  // a combination made earlier with its own code (edited on the preview) is not made again under the automatic one
  const keyOf = (values: Record<string, string>) => t.attrs.map(a => (values[a.name] ?? '').toLowerCase()).join('|')
  const have = new Set((await tx.query<{ values: Record<string, string> | null; spec: Record<string, string> | null }>('SELECT variant_values AS values, spec FROM item WHERE company_id=$1 AND variant_of=$2', [p.companyId, t.sku])).rows.map(v => keyOf(valuesIn(t.attrs, v.values, v.spec))))
  for (const combo of combos(t.attrs)) {
    const vs = [t.sku, ...combo.map(v => v.code)].join('-')
    const values = Object.fromEntries(t.attrs.map((a, i) => [a.name, combo[i]!.value]))
    if (have.has(keyOf(values))) continue
    if (vs.length > MAX_SKU) throw badRequest(`${vs} is longer than ${MAX_SKU} characters. Use a shorter template code or shorter codes for the values.`)
    if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, vs])).rowCount) continue
    const price = r2(base.plus(combo.reduce((s, v) => s.plus(v.priceDelta ?? 0), D(0))))
    const vcost = base.isZero() ? cost : r2(cost.mul(price).div(base))
    const barcode = await nextBarcode(tx, p.companyId)
    // the family's brand, description, place in the category tree and shared values, so each variant is complete on a document
    await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, kind, std_cost, sale_price, reorder_level, tax_code, variant_of, variant_values, brand, description, cat_id, spec)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,'stock',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [p.companyId, vs, `${t.name} ${combo.map(v => v.value).join(' ')}`.slice(0, 200), barcode, t.uom, t.category, t.item_group, vcost.toFixed(4), price.toFixed(4), reorderLevel.toFixed(4), t.tax_code, t.sku, JSON.stringify(values),
        brandFor(values, t.brand), t.description, t.cat_id, JSON.stringify(t.cat_id || Object.keys(t.spec ?? {}).length ? { ...(t.spec ?? {}), ...values } : {})])
    await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [p.companyId, barcode, vs, t.uom])
    // a new variant starts with the family's own ledger accounts
    await tx.query('UPDATE item v SET ledgers=t.ledgers FROM item t WHERE v.company_id=$1 AND v.sku=$2 AND t.company_id=$1 AND t.sku=$3', [p.companyId, vs, t.sku])
    made.push(vs)
  }
  if (!made.length) throw conflict('All the variants already exist.')
  await audit(tx, p, 'variants', 'item', t.sku, null, { made }, undefined)
  return made
}
type Values = Record<string, string>
const valOf = (v: Values | null | undefined, name: string) => Object.entries(v ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? ''
/** A variant's value for each attribute of its family: its own, else what was filled in on the item itself (an attribute the family got later). */
const valuesIn = (attrs: Attr[], own: Values | null, spec: Values | null): Values => Object.fromEntries(attrs.map(a => [a.name, valOf(own, a.name) || valOf(spec, a.name)]).filter(([, v]) => v))
/** One combination, to compare; empty while a value is missing. */
const comboKey = (attrs: Attr[], v: Values) => { const k = attrs.map(a => valOf(v, a.name).toLowerCase()); return k.every(Boolean) ? k.join('|') : '' }
async function readTemplate(tx: Tx, p: Principal, sku: string, wh?: string) {
  const t = await template(tx, p.companyId, sku)
  const branches = p.branches === 'all' ? null : p.branches
  const vs = (await tx.query<{ sku: string; name: string; barcode: string | null; cost: string; price: string; values: Record<string, string>; active: boolean; stock: string; brand: string; description: string; spec: Values | null }>(
    `SELECT i.sku, i.name, i.barcode, i.std_cost AS cost, i.sale_price AS price, i.variant_values AS values, i.spec, i.active, i.brand, i.description,
            coalesce((SELECT sum(greatest(b.on_hand,0)) FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
                       WHERE b.company_id=i.company_id AND b.sku=i.sku AND ($3::text IS NULL OR b.wh=$3) AND ($4::text[] IS NULL OR w.branch_id = ANY($4))),0) AS stock
       FROM item i WHERE i.company_id=$1 AND i.variant_of=$2 ORDER BY i.sku`, [p.companyId, sku, wh ?? null, branches])).rows.map(v => ({ ...v, spec: v.spec ?? {}, values: { ...v.values, ...valuesIn(t.attrs, v.values, v.spec) } }))
  const made = new Set(vs.map(v => comboKey(t.attrs, v.values)).filter(Boolean))
  const [rowA, colA] = t.attrs
  const cols = colA ? colA.values.map(v => v.value) : ['Stock']
  const rows = (rowA?.values ?? []).map(rv => ({ value: rv.value, cells: cols.map(c => {
    const m = vs.filter(v => v.values[rowA!.name] === rv.value && (!colA || v.values[colA.name] === c))
    return m.length ? { qty: m.reduce((s, v) => s + Number(v.stock), 0), skus: m.map(v => v.sku) } : null
  }) }))
  return { sku: t.sku, name: t.name, brand: t.brand, description: t.description, price: t.sale_price, cost: t.std_cost, uom: t.uom, attributes: t.attrs, variants: vs, rowName: rowA?.name ?? '', colName: colA?.name ?? '', cols, rows,
    total: vs.reduce((s, v) => s + Number(v.stock), 0), catId: t.cat_id, spec: t.spec ?? {}, missing: Math.max(0, comboCount(t.attrs) - made.size), canEdit: can(p, 'inventory', 'create') }
}

/** The common brand, and each brand a family varies by, on the Brands list. */
async function brandsListed(tx: Tx, companyId: string, brand: string | undefined, attrs: Attr[]) {
  for (const b of new Set([...(brand ? [brand] : []), ...attrs.filter(a => a.name.toLowerCase() === 'brand').flatMap(a => a.values.map(v => v.value))]))
    await ensureListValue(tx, companyId, 'brand', b, b)
}
/** A description, as long as on the item itself. */
const DescIn = z.string().trim().max(2000)
const ChosenIn = z.object({
  values: z.record(z.string(), z.string().trim().min(1).max(30)),
  sku: z.string().trim().toUpperCase().min(1, 'Each variant needs its SKU / Part Number.').max(30).regex(/^[A-Z0-9][A-Z0-9._/-]*$/, 'SKU: letters, digits, dot, dash, slash'),
  name: z.string().trim().min(1, 'Each variant needs a name.').max(200),
  barcode: z.string().trim().max(40).regex(/^[A-Za-z0-9-]*$/, 'Barcode: letters, digits and dashes').optional(),
  uom: z.string().trim().toUpperCase().max(10).optional(), cost: dec('Cost').optional(), price: dec('Price').optional(), description: DescIn.optional(),
})
type Chosen = { sku: string; name: string; barcode?: string; uom?: string; cost?: Decimal; price?: Decimal; description?: string; values: Record<string, string> }
/** Chosen values, written as the family lists them. */
const canonValues = (attrs: Attr[], v: Values): Values => Object.fromEntries(attrs.map(a => [a.name, a.values.find(x => x.value.toLowerCase() === valOf(v, a.name).toLowerCase())!.value]))
const a2s = (v: Values) => JSON.stringify(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
/** What stops the chosen variants from being made: a value outside the list, a code or barcode used twice or taken, an unknown unit. */
async function chosenProblems(tx: Tx, p: Principal, b: { sku: string; uom: string; variants: Chosen[] }, attrs: Attr[]): Promise<string[]> {
  const skus = new Set<string>(), bars = new Set<string>(), combosSeen = new Set<string>()
  const problems: string[] = []
  for (const v of b.variants) {
    const key = attrs.map(a => {
      const val = Object.entries(v.values).find(([k]) => k.toLowerCase() === a.name.toLowerCase())?.[1]
      if (!val || !a.values.some(x => x.value.toLowerCase() === val.toLowerCase())) problems.push(`${v.sku}: choose one of ${a.values.map(x => x.value).join(', ')} for ${a.name}.`)
      return (val ?? '').toLowerCase()
    }).join('|')
    if (combosSeen.has(key)) problems.push(`${v.sku}: the same combination is listed twice.`)
    combosSeen.add(key)
    if (skus.has(v.sku) || v.sku === b.sku) problems.push(`SKU / Part Number ${v.sku} is used twice.`)
    skus.add(v.sku)
    if (v.barcode) { if (bars.has(v.barcode)) problems.push(`Barcode ${v.barcode} is used twice.`); bars.add(v.barcode) }
  }
  const taken = (await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, [...skus]])).rows
  for (const t of taken) problems.push(`SKU / Part Number ${t.sku} already exists.`)
  if (bars.size) for (const r of (await tx.query<{ barcode: string; sku: string }>('SELECT barcode, sku FROM item_barcode WHERE company_id=$1 AND barcode = ANY($2)', [p.companyId, [...bars]])).rows)
    problems.push(`Barcode ${r.barcode} already belongs to ${r.sku}.`)
  const units = new Set((await tx.query<{ code: string }>('SELECT code FROM uom WHERE company_id=$1', [p.companyId])).rows.map(r => r.code))
  for (const v of b.variants) if (v.uom && !units.has(v.uom)) problems.push(`${v.sku}: unit ${v.uom} is not in Units of Measure.`)
  if (!units.has(b.uom)) problems.push(`Unit ${b.uom} is not in Units of Measure.`)
  return problems
}
/**
 * A product family with only the variants picked on the preview (BR-20): each checked for its values, a free SKU and
 * barcode, a name and a known unit, all before anything is saved. The family itself is a template: never stocked or sold.
 */
async function familyWithChosen(tx: Tx, p: Principal, b: { sku: string; name: string; category: string; uom: string; cost: Decimal; price: Decimal; reorderLevel?: Decimal; taxCode: string;
  brand?: string; description?: string; catId?: string | null; spec?: Record<string, string>; variants: Chosen[] }, attrs: Attr[], ip?: string) {
  const problems = await chosenProblems(tx, p, b, attrs)
  if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rowCount) problems.unshift(`Item ${b.sku} already exists.`)
  if (problems.length) throw badRequest(problems.slice(0, 8).join(' '))
  const category = b.category ? (await checkListValue(tx, p.companyId, 'item_category', b.category)).code : ''
  await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, std_cost, sale_price, tax_code, active, has_variants, variant_attributes, brand, description)
                  VALUES ($1,$2,$3,$4,$5,'stock',$6,$7,$8,false,true,$9,$10,$11)`,
    [p.companyId, b.sku, b.name, b.uom, category, r2(b.cost).toFixed(4), r2(b.price).toFixed(4), b.taxCode, JSON.stringify(attrs), b.brand ?? '', b.description ?? ''])
  // Brand is optional (owner's ask, 14 Dec): only a brand given goes on the Brands list
  await brandsListed(tx, p.companyId, b.brand, attrs)
  if (b.catId !== undefined || b.spec) await fileItem(tx, p.companyId, b.sku, b.catId ?? null, b.spec, { isNew: true, skip: attrs.map(a => a.name) })
  const made: string[] = []
  for (const v of b.variants) {
    const values = canonValues(attrs, v.values)
    const uom = v.uom || b.uom
    await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, kind, std_cost, sale_price, reorder_level, tax_code, variant_of, variant_values, brand, description)
                    VALUES ($1,$2,$3,$4,$5,$6,'stock',$7,$8,$9,$10,$11,$12,$13,$14)`,
      [p.companyId, v.sku, v.name, v.barcode || null, uom, category, r2(v.cost ?? b.cost).toFixed(4), r2(v.price ?? b.price).toFixed(4), (b.reorderLevel ?? D(0)).toFixed(4), b.taxCode, b.sku, JSON.stringify(values), brandFor(values, b.brand), v.description ?? b.description ?? ''])
    if (v.barcode) await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [p.companyId, v.barcode, v.sku, uom])
    // the family's place in the tree and shared values, with the variant's own values (so search and filters find them)
    if (b.catId !== undefined || b.spec) await fileItem(tx, p.companyId, v.sku, b.catId ?? null, { ...(b.spec ?? {}), ...values }, { isNew: true })
    made.push(v.sku)
  }
  await audit(tx, p, 'create', 'item_template', b.sku, null, { name: b.name, attributes: attrs, brand: b.brand, description: b.description, catId: b.catId ?? null, made }, ip)
  const waiting = await newMaster(tx, p, 'item', b.sku, { variants: [b.sku, ...made], ip })
  return { ...(await readTemplate(tx, p, b.sku)), made, ...(waiting ? { waiting } : {}) }
}

export async function variantRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/item-templates', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    return withCompany(db, p.companyId, async tx => ({
      rows: (await tx.query(`SELECT t.sku, t.name, t.sale_price AS price, (SELECT count(*) FROM item v WHERE v.company_id=t.company_id AND v.variant_of=t.sku)::int AS variants
                               FROM item t WHERE t.company_id=$1 AND t.has_variants ORDER BY t.sku`, [p.companyId])).rows,
      canCreate: can(p, 'inventory', 'create'),
    }))
  })

  app.get('/item-templates/:sku', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'view')
    const q = z.object({ wh: z.string().optional() }).parse(req.query)
    return withCompany(db, p.companyId, tx => readTemplate(tx, p, (req.params as { sku: string }).sku.toUpperCase(), q.wh || undefined))
  })

  /** A template and, at once, every combination of its attribute values as its own item. */
  app.post('/item-templates', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const b = z.object({ sku: z.string().trim().toUpperCase().min(2).max(30).regex(/^[A-Z0-9-]+$/, 'Template SKU: letters, digits and dashes'), name: z.string().trim().min(2).max(160), category: z.string().trim().default(''),
      uom: z.string().trim().toUpperCase().default('PCS'), cost: dec('Base cost'), price: dec('Base price'), reorderLevel: dec('Reorder level').optional(), taxCode: z.string().trim().toUpperCase().default('SR'),
      attributes: z.array(AttrIn).min(1).max(MAX_ATTRS, `Up to ${MAX_ATTRS} attributes.`),
      // the description every variant starts with; one variant can have its own
      description: DescIn.optional(),
      // item catalogue (BR-16, BR-20): brand, place in the tree and shared attribute values, and the variants chosen on the
      // preview (each with its own code, name, barcode, unit, cost and price). Given: only these are made, never every
      // combination. Left out: every combination, as before.
      brand: z.string().trim().max(80).optional(), catId: z.string().trim().max(40).nullish(), spec: z.record(z.string().trim().min(1).max(40), z.string().trim().max(200)).optional(),
      variants: z.array(ChosenIn).min(1, 'Tick at least one variant to make.').max(200).optional() }).parse(req.body)
    checkFields(b, null, { name: 'name' })
    if (!b.cost.gt(0) || !b.price.gt(0)) throw badRequest('Enter the base cost and price; variants start from them.')
    const attrs: Attr[] = b.attributes.map(a => ({ name: a.name, values: a.values.map(v => ({ value: v.value, code: v.code ? v.code.replace(/[^A-Z0-9]/g, '').slice(0, 6) : autoCode(v.value), ...(v.priceDelta && !v.priceDelta.isZero() ? { priceDelta: r2(v.priceDelta).toFixed(2) } : {}) })) }))
    // an automatic code that clashes with an earlier one gets a number (WW, WW2); a code typed in must be unique
    b.attributes.forEach((a, i) => { const seen = new Set<string>(); a.values.forEach((v, j) => {
      const x = attrs[i]!.values[j]!
      if (!v.code && x.code) { let c = x.code, k = 2; while (seen.has(c)) c = `${x.code.slice(0, 5)}${k++}`; x.code = c }
      seen.add(x.code)
    }) })
    for (const a of attrs) {
      if (a.values.some(v => !v.code)) throw badRequest(`Each value of ${a.name} needs letters or digits for its code.`)
      if (new Set(a.values.map(v => v.code)).size !== a.values.length) throw badRequest(`Two values of ${a.name} have the same code.`)
    }
    if (new Set(attrs.map(a => a.name.toLowerCase())).size !== attrs.length) throw badRequest('Each attribute name can appear once.')
    fitCodes(b.sku, attrs, (i, j) => !!b.attributes[i]!.values[j]!.code)
    if (!b.variants && comboCount(attrs) > 200) throw badRequest('That makes more than 200 variants. Split it into smaller templates.')
    // Brand is optional for a product family too (owner's choice, 22 Dec; changes BRD v1.3 BR-84); its variants take it when set
    return withCompany(db, p.companyId, async tx => {
      if (b.variants) return familyWithChosen(tx, p, b as typeof b & { variants: NonNullable<typeof b.variants> }, attrs, req.ip)
      if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rowCount) throw conflict(`Item ${b.sku} already exists.`)
      const category = b.category ? (await checkListValue(tx, p.companyId, 'item_category', b.category)).code : ''
      // the template is inactive: it is never stocked or sold, only its variants are
      await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, std_cost, sale_price, tax_code, active, has_variants, variant_attributes, brand, description)
                      VALUES ($1,$2,$3,$4,$5,'stock',$6,$7,$8,false,true,$9,$10,$11)`,
        [p.companyId, b.sku, b.name, b.uom, category, r2(b.cost).toFixed(4), r2(b.price).toFixed(4), b.taxCode, JSON.stringify(attrs), b.brand ?? '', b.description ?? ''])
      await brandsListed(tx, p.companyId, b.brand, attrs)
      if (b.catId || b.spec) await fileItem(tx, p.companyId, b.sku, b.catId ?? null, b.spec, { isNew: true, skip: attrs.map(a => a.name) })
      await audit(tx, p, 'create', 'item_template', b.sku, null, { name: b.name, attributes: attrs, brand: b.brand, description: b.description }, req.ip)
      const made = await makeVariants(tx, p, b.sku, b.reorderLevel ?? D(0)), waiting = await newMaster(tx, p, 'item', b.sku, { variants: [b.sku, ...made], ip: req.ip })
      return { ...(await readTemplate(tx, p, b.sku)), made, ...(waiting ? { waiting } : {}) }
    })
  })

  /** Variants for combinations added since, or removed by mistake. */
  app.post('/item-templates/:sku/variants', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    return withCompany(db, p.companyId, async tx => {
      const read = await readTemplate(tx, p, sku), made = await makeVariants(tx, p, sku, D(0))
      // only the ones added now wait; with a family that still waits itself they join its approval
      const waiting = await newMaster(tx, p, 'item', sku, { variants: made, ip: req.ip })
      return { ...read, made, ...(waiting ? { waiting } : {}) }
    })
  })

  /**
   * More on a family that is already there (27 Dec): new values of the attributes it varies by, attributes it did not have,
   * the value the variants made so far take for those, and the new variants ticked on the preview. The variants made so far
   * keep their code, name, price and stock, so every report by family counts the old and the new ones together.
   */
  app.post('/item-templates/:sku/extend', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    const Val = z.string().trim().min(1).max(30)
    const b = z.object({
      attributes: z.array(z.object({ name: z.string().trim().min(1).max(30), values: z.array(Val).max(50) })).max(MAX_ATTRS).default([]),
      existing: z.array(z.object({ sku: z.string().trim().toUpperCase(), values: z.record(z.string(), Val) })).max(1000).default([]),
      // values the new variants share, such as one the category has come to require
      spec: z.record(z.string().trim().min(1).max(40), z.string().trim().max(200)).optional(),
      variants: z.array(ChosenIn).max(200, 'Up to 200 variants can be made at once.').default([]),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2 FOR UPDATE', [p.companyId, sku])
      const t = await template(tx, p.companyId, sku)
      const was = t.attrs, attrs: Attr[] = was.map(a => ({ name: a.name, values: a.values.map(v => ({ ...v })) }))
      const find = (name: string) => attrs.find(a => a.name.toLowerCase() === name.toLowerCase())
      const isNew = (name: string) => !was.some(a => a.name.toLowerCase() === name.toLowerCase())
      const addValue = (a: Attr, value: string) => {
        if (a.values.some(v => v.value.toLowerCase() === value.toLowerCase())) return
        const code = autoCode(value)
        if (!code) throw badRequest(`Each value of ${a.name} needs letters or digits for its code.`)
        let c = code, k = 2
        while (a.values.some(v => v.code === c)) c = `${code.slice(0, 6 - String(k).length)}${k++}`
        a.values.push({ value, code: c })
      }
      for (const x of b.attributes) {
        let a = find(x.name)
        if (!a) { a = { name: x.name, values: [] }; attrs.push(a) }
        for (const v of x.values) addValue(a, v)
      }
      if (attrs.length > MAX_ATTRS) throw badRequest(`Up to ${MAX_ATTRS} attributes.`)
      const vs = (await tx.query<{ sku: string; values: Values | null; spec: Values | null }>('SELECT sku, variant_values AS values, spec FROM item WHERE company_id=$1 AND variant_of=$2 ORDER BY sku FOR UPDATE', [p.companyId, sku])).rows
      const given = new Map(b.existing.map(e => [e.sku, e.values]))
      for (const s of given.keys()) if (!vs.some(v => v.sku === s)) throw badRequest(`${s} is not a variant of ${sku}.`)
      const next = new Map<string, Values>()
      for (const v of vs) {
        const now = valuesIn(attrs, v.values, v.spec)
        for (const [name, value] of Object.entries(given.get(v.sku) ?? {})) {
          const a = find(name)
          if (!a) throw badRequest(`${name} is not an attribute of ${sku}.`)
          now[a.name] = value
        }
        // a value the item already carried for a new attribute joins its list
        for (const a of attrs) { const value = now[a.name]; if (!value) continue
          const said = !!valOf(given.get(v.sku), a.name)
          if (isNew(a.name) && !said) addValue(a, value)
          now[a.name] = a.values.find(x => x.value.toLowerCase() === value.toLowerCase())?.value ?? value
          if (said && !a.values.some(x => x.value === now[a.name])) throw badRequest(`${v.sku}: choose one of ${a.values.map(x => x.value).join(', ')} for ${a.name}.`)
        }
        next.set(v.sku, now)
      }
      for (const a of attrs) {
        if (!a.values.length) throw badRequest(`Give ${a.name} at least one value.`)
        if (a.values.length > 50) throw badRequest(`${a.name} can have up to 50 values.`)
      }
      // the values follow the category where it has a list or asks for a number
      if (t.cat_id) {
        const all = await catNodes(tx, p.companyId), eff = effectiveAttrs(all, await catAttrs(tx, p.companyId), t.cat_id), path = pathOf(all, t.cat_id)
        for (const a of attrs) for (const v of a.values) if (!was.find(w => w.name === a.name)?.values.some(w => w.value === v.value)) checkSpec(eff, { [a.name]: v.value }, false, path)
      }
      fitCodes(sku, attrs, (i, j) => j < (was[i]?.values.length ?? 0))
      const changed = vs.filter(v => a2s(next.get(v.sku)!) !== a2s(valuesIn(was, v.values, null)))
      const grew = JSON.stringify(attrs) !== JSON.stringify(was)
      if (!grew && !changed.length && !b.variants.length) throw badRequest('Nothing to add. Pick a new value or attribute, or tick a variant to make.')
      // every combination is one item: among the variants made so far, and against the new ones
      const seen = new Map<string, string>()
      for (const v of vs) { const k = comboKey(attrs, next.get(v.sku)!); if (!k) continue
        if (seen.has(k)) throw badRequest(`${v.sku} and ${seen.get(k)} would be the same combination. Give one of them another value.`)
        seen.set(k, v.sku) }
      const problems = b.variants.length ? await chosenProblems(tx, p, { sku, uom: t.uom, variants: b.variants }, attrs) : []
      for (const v of b.variants) { const same = seen.get(comboKey(attrs, v.values)); if (same) problems.push(`${v.sku}: ${same} already is this combination.`) }
      if (problems.length) throw badRequest(problems.slice(0, 8).join(' '))
      const varies = (k: string) => !!find(k)
      const shared = Object.fromEntries(Object.entries({ ...(t.spec ?? {}), ...(b.spec ?? {}) }).filter(([k, v]) => v && !varies(k)))
      await changeMany(tx, p, 'item', [sku, ...changed.map(v => v.sku)], async () => {
        await tx.query('UPDATE item SET variant_attributes=$3, spec=$4, version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, sku, JSON.stringify(attrs), JSON.stringify(shared)])
        for (const v of changed) {
          const values = next.get(v.sku)!
          const spec = { ...Object.fromEntries(Object.entries(v.spec ?? {}).filter(([k]) => !varies(k))), ...values }
          await tx.query('UPDATE item SET variant_values=$3, spec=CASE WHEN $5 THEN $4::jsonb ELSE spec END, version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, v.sku, JSON.stringify(values), JSON.stringify(spec), !!t.cat_id || Object.keys(v.spec ?? {}).length > 0])
        }
      })
      await brandsListed(tx, p.companyId, undefined, attrs)
      const made: string[] = []
      for (const v of b.variants) {
        const values = canonValues(attrs, v.values), uom = v.uom || t.uom
        await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, kind, std_cost, sale_price, reorder_level, tax_code, variant_of, variant_values, brand, description, ledgers)
                        SELECT $1,$2,$3,$4,$5,t.category,t.item_group,'stock',$6,$7,0,t.tax_code,t.sku,$8,$9,$10,t.ledgers FROM item t WHERE t.company_id=$1 AND t.sku=$11`,
          [p.companyId, v.sku, v.name, v.barcode || null, uom, r2(v.cost ?? D(t.std_cost)).toFixed(4), r2(v.price ?? D(t.sale_price)).toFixed(4), JSON.stringify(values), brandFor(values, t.brand), v.description ?? t.description, sku])
        if (v.barcode) await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [p.companyId, v.barcode, v.sku, uom])
        if (t.cat_id || Object.keys(shared).length) await fileItem(tx, p.companyId, v.sku, t.cat_id, { ...shared, ...values }, { isNew: true })
        // tracked by batch, expiry or serial number when every variant made so far is
        await tx.query(`UPDATE item n SET batch_tracked=o.b, has_expiry=o.e, serial_tracked=o.s, shelf_life_days=CASE WHEN o.e THEN o.d ELSE 0 END
                          FROM (SELECT bool_and(batch_tracked) AS b, bool_and(has_expiry) AS e, bool_and(serial_tracked) AS s, min(shelf_life_days) AS d FROM item WHERE company_id=$1 AND variant_of=$3 AND sku = ANY($4)) o
                         WHERE n.company_id=$1 AND n.sku=$2 AND o.b IS NOT NULL`, [p.companyId, v.sku, sku, vs.map(x => x.sku)])
        made.push(v.sku)
      }
      await audit(tx, p, 'extend', 'item_template', sku, { attributes: was }, { attributes: attrs, made, ...(changed.length ? { values: Object.fromEntries(changed.map(v => [v.sku, next.get(v.sku)!])) } : {}) }, req.ip)
      const waiting = made.length ? await newMaster(tx, p, 'item', sku, { variants: made, ip: req.ip }) : undefined
      return { ...(await readTemplate(tx, p, sku)), made, ...(waiting ? { waiting } : {}) }
    })
  })

  /** A new base price for every variant, keeping each value's surcharge. */
  app.post('/item-templates/:sku/reprice', async req => {
    const p = me(req)
    requirePerm(p, 'inventory', 'create')
    const sku = (req.params as { sku: string }).sku.toUpperCase()
    const b = z.object({ price: dec('New base price') }).parse(req.body)
    if (!b.price.gt(0)) throw badRequest('Enter the new base price.')
    return withCompany(db, p.companyId, async tx => {
      const t = await template(tx, p.companyId, sku)
      const price = r2(b.price)
      await changeMaster(tx, p, 'item', sku, { ip: req.ip }, () => tx.query('UPDATE item SET sale_price=$3, version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, sku, price.toFixed(4)]))
      const vs = (await tx.query<{ sku: string; values: Record<string, string>; sale_price: string }>('SELECT sku, variant_values AS values, sale_price FROM item WHERE company_id=$1 AND variant_of=$2', [p.companyId, sku])).rows
      for (const v of vs) {
        const delta = t.attrs.reduce((s, a) => s.plus(a.values.find(x => x.value === v.values[a.name])?.priceDelta ?? 0), D(0))
        await changeMaster(tx, p, 'item', v.sku, { ip: req.ip }, () => tx.query('UPDATE item SET sale_price=$3, version=version+1 WHERE company_id=$1 AND sku=$2', [p.companyId, v.sku, r2(price.plus(delta)).toFixed(4)]))
        await checkPackPrices(tx, p.companyId, v.sku)
      }
      await audit(tx, p, 'reprice', 'item_template', sku, { price: t.sale_price }, { price: price.toFixed(2), variants: vs.length }, req.ip)
      return readTemplate(tx, p, sku)
    })
  })
}

/**
 * The family's brand or description changed on its own form: every variant still showing the old one (or none) takes the new
 * one. A variant given its own keeps it. A variant whose own change waits for approval keeps its version, so that change can
 * still be approved.
 */
export async function familyWords(tx: Tx, companyId: string, sku: string, was: { brand?: string | null; description?: string | null }) {
  const t = (await tx.query<{ brand: string; description: string; attrs: Attr[] | null }>('SELECT brand, description, variant_attributes AS attrs FROM item WHERE company_id=$1 AND sku=$2 AND has_variants', [companyId, sku])).rows[0]
  if (!t) return
  const byBrand = (t.attrs ?? []).some(a => a.name.toLowerCase() === 'brand')
  for (const col of ['brand', 'description'] as const) {
    if (t[col] === (was[col] ?? '') || (col === 'brand' && byBrand)) continue
    await tx.query(`UPDATE item v SET ${col}=$3, version=version + CASE WHEN EXISTS (SELECT 1 FROM master_change m WHERE m.company_id=v.company_id AND m.kind='item' AND m.record_id=v.sku AND m.status='draft') THEN 0 ELSE 1 END
                     WHERE company_id=$1 AND variant_of=$2 AND ${col} IN ('', $4)`, [companyId, sku, t[col], was[col] ?? ''])
  }
}
