import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { requirePerm, can, notFound, badRequest, conflict, type Principal } from '../access.js'
import { D, parseDec, Decimal } from '../money.js'
import { checkListValue, ensureListValue } from '../lists.js'
import { me } from '../app.js'
import { fileItem } from '../catalogue.js'
import { changeMaster, newMaster } from '../process/masters.js'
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
async function template(tx: Tx, companyId: string, sku: string) {
  const t = (await tx.query<{ sku: string; name: string; uom: string; category: string; item_group: string; std_cost: string; sale_price: string; tax_code: string; attrs: Attr[] }>(
    `SELECT sku, name, uom, category, item_group, std_cost, sale_price, tax_code, variant_attributes AS attrs FROM item WHERE company_id=$1 AND sku=$2 AND has_variants`, [companyId, sku])).rows[0]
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
  for (const combo of combos(t.attrs)) {
    const vs = [t.sku, ...combo.map(v => v.code)].join('-')
    if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, vs])).rowCount) continue
    const price = r2(base.plus(combo.reduce((s, v) => s.plus(v.priceDelta ?? 0), D(0))))
    const vcost = base.isZero() ? cost : r2(cost.mul(price).div(base))
    const barcode = await nextBarcode(tx, p.companyId)
    const values = Object.fromEntries(t.attrs.map((a, i) => [a.name, combo[i]!.value]))
    await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, item_group, kind, std_cost, sale_price, reorder_level, tax_code, variant_of, variant_values)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,'stock',$8,$9,$10,$11,$12,$13)`,
      [p.companyId, vs, `${t.name} ${combo.map(v => v.value).join(' ')}`.slice(0, 200), barcode, t.uom, t.category, t.item_group, vcost.toFixed(4), price.toFixed(4), reorderLevel.toFixed(4), t.tax_code, t.sku, JSON.stringify(values)])
    await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [p.companyId, barcode, vs, t.uom])
    // a new variant starts with the family's own ledger accounts
    await tx.query('UPDATE item v SET ledgers=t.ledgers FROM item t WHERE v.company_id=$1 AND v.sku=$2 AND t.company_id=$1 AND t.sku=$3', [p.companyId, vs, t.sku])
    made.push(vs)
  }
  if (!made.length) throw conflict('All the variants already exist.')
  await audit(tx, p, 'variants', 'item', t.sku, null, { made }, undefined)
  return made
}
async function readTemplate(tx: Tx, p: Principal, sku: string, wh?: string) {
  const t = await template(tx, p.companyId, sku)
  const branches = p.branches === 'all' ? null : p.branches
  const vs = (await tx.query<{ sku: string; name: string; barcode: string | null; cost: string; price: string; values: Record<string, string>; active: boolean; stock: string }>(
    `SELECT i.sku, i.name, i.barcode, i.std_cost AS cost, i.sale_price AS price, i.variant_values AS values, i.active,
            coalesce((SELECT sum(greatest(b.on_hand,0)) FROM stock_balance b JOIN warehouse w ON w.company_id=b.company_id AND w.id=b.wh
                       WHERE b.company_id=i.company_id AND b.sku=i.sku AND ($3::text IS NULL OR b.wh=$3) AND ($4::text[] IS NULL OR w.branch_id = ANY($4))),0) AS stock
       FROM item i WHERE i.company_id=$1 AND i.variant_of=$2 ORDER BY i.sku`, [p.companyId, sku, wh ?? null, branches])).rows
  const [rowA, colA] = t.attrs
  const cols = colA ? colA.values.map(v => v.value) : ['Stock']
  const rows = (rowA?.values ?? []).map(rv => ({ value: rv.value, cells: cols.map(c => {
    const m = vs.filter(v => v.values[rowA!.name] === rv.value && (!colA || v.values[colA.name] === c))
    return m.length ? { qty: m.reduce((s, v) => s + Number(v.stock), 0), skus: m.map(v => v.sku) } : null
  }) }))
  return { sku: t.sku, name: t.name, price: t.sale_price, cost: t.std_cost, attributes: t.attrs, variants: vs, rowName: rowA?.name ?? '', colName: colA?.name ?? '', cols, rows,
    total: vs.reduce((s, v) => s + Number(v.stock), 0), missing: combos(t.attrs).length - vs.length, canEdit: can(p, 'inventory', 'create') }
}

type Chosen = { sku: string; name: string; barcode?: string; uom?: string; cost?: Decimal; price?: Decimal; values: Record<string, string> }
/**
 * A product family with only the variants picked on the preview (BR-20): each checked for its values, a free SKU and
 * barcode, a name and a known unit, all before anything is saved. The family itself is a template: never stocked or sold.
 */
async function familyWithChosen(tx: Tx, p: Principal, b: { sku: string; name: string; category: string; uom: string; cost: Decimal; price: Decimal; reorderLevel?: Decimal; taxCode: string;
  brand?: string; catId?: string | null; spec?: Record<string, string>; variants: Chosen[] }, attrs: Attr[], ip?: string) {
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
  if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rowCount) problems.push(`Item ${b.sku} already exists.`)
  const taken = (await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND sku = ANY($2)', [p.companyId, [...skus]])).rows
  for (const t of taken) problems.push(`SKU / Part Number ${t.sku} already exists.`)
  if (bars.size) for (const r of (await tx.query<{ barcode: string; sku: string }>('SELECT barcode, sku FROM item_barcode WHERE company_id=$1 AND barcode = ANY($2)', [p.companyId, [...bars]])).rows)
    problems.push(`Barcode ${r.barcode} already belongs to ${r.sku}.`)
  const units = new Set((await tx.query<{ code: string }>('SELECT code FROM uom WHERE company_id=$1', [p.companyId])).rows.map(r => r.code))
  for (const v of b.variants) if (v.uom && !units.has(v.uom)) problems.push(`${v.sku}: unit ${v.uom} is not in Units of Measure.`)
  if (!units.has(b.uom)) problems.push(`Unit ${b.uom} is not in Units of Measure.`)
  if (problems.length) throw badRequest(problems.slice(0, 8).join(' '))
  const category = b.category ? (await checkListValue(tx, p.companyId, 'item_category', b.category)).code : ''
  await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, std_cost, sale_price, tax_code, active, has_variants, variant_attributes, brand)
                  VALUES ($1,$2,$3,$4,$5,'stock',$6,$7,$8,false,true,$9,$10)`,
    [p.companyId, b.sku, b.name, b.uom, category, r2(b.cost).toFixed(4), r2(b.price).toFixed(4), b.taxCode, JSON.stringify(attrs), b.brand ?? ''])
  // Brand is optional (owner's ask, 14 Dec): only a brand given goes on the Brands list
  if (b.brand) await ensureListValue(tx, p.companyId, 'brand', b.brand, b.brand)
  if (b.catId !== undefined || b.spec) await fileItem(tx, p.companyId, b.sku, b.catId ?? null, b.spec, { isNew: true, skip: attrs.map(a => a.name) })
  const made: string[] = []
  for (const v of b.variants) {
    const values = Object.fromEntries(attrs.map(a => { const val = Object.entries(v.values).find(([k]) => k.toLowerCase() === a.name.toLowerCase())![1]; return [a.name, a.values.find(x => x.value.toLowerCase() === val.toLowerCase())!.value] }))
    const uom = v.uom || b.uom
    await tx.query(`INSERT INTO item (company_id, sku, name, barcode, uom, category, kind, std_cost, sale_price, reorder_level, tax_code, variant_of, variant_values, brand)
                    VALUES ($1,$2,$3,$4,$5,$6,'stock',$7,$8,$9,$10,$11,$12,$13)`,
      [p.companyId, v.sku, v.name, v.barcode || null, uom, category, r2(v.cost ?? b.cost).toFixed(4), r2(v.price ?? b.price).toFixed(4), (b.reorderLevel ?? D(0)).toFixed(4), b.taxCode, b.sku, JSON.stringify(values), b.brand ?? ''])
    if (v.barcode) await tx.query('INSERT INTO item_barcode (company_id, barcode, sku, uom) VALUES ($1,$2,$3,$4)', [p.companyId, v.barcode, v.sku, uom])
    // the family's place in the tree and shared values, with the variant's own values (so search and filters find them)
    if (b.catId !== undefined || b.spec) await fileItem(tx, p.companyId, v.sku, b.catId ?? null, { ...(b.spec ?? {}), ...values }, { isNew: true })
    made.push(v.sku)
  }
  await audit(tx, p, 'create', 'item_template', b.sku, null, { name: b.name, attributes: attrs, brand: b.brand, catId: b.catId ?? null, made }, ip)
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
      attributes: z.array(AttrIn).min(1).max(3),
      // item catalogue (BR-16, BR-20): brand, place in the tree and shared attribute values, and the variants chosen on the
      // preview (each with its own code, name, barcode, unit, cost and price). Given: only these are made, never every
      // combination. Left out: every combination, as before.
      brand: z.string().trim().max(80).optional(), catId: z.string().trim().max(40).nullish(), spec: z.record(z.string().trim().min(1).max(40), z.string().trim().max(200)).optional(),
      variants: z.array(z.object({
        values: z.record(z.string(), z.string().trim().min(1).max(30)),
        sku: z.string().trim().toUpperCase().min(1, 'Each variant needs its SKU / Part Number.').max(30).regex(/^[A-Z0-9][A-Z0-9._/-]*$/, 'SKU: letters, digits, dot, dash, slash'),
        name: z.string().trim().min(1, 'Each variant needs a name.').max(200),
        barcode: z.string().trim().max(40).regex(/^[A-Za-z0-9-]*$/, 'Barcode: letters, digits and dashes').optional(),
        uom: z.string().trim().toUpperCase().max(10).optional(), cost: dec('Cost').optional(), price: dec('Price').optional(),
      })).min(1, 'Tick at least one variant to make.').max(200).optional() }).parse(req.body)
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
    if (!b.variants && combos(attrs).length > 200) throw badRequest('That makes more than 200 variants. Split it into smaller templates.')
    // Brand is optional for a product family too (owner's choice, 22 Dec; changes BRD v1.3 BR-84); its variants take it when set
    return withCompany(db, p.companyId, async tx => {
      if (b.variants) return familyWithChosen(tx, p, b as typeof b & { variants: NonNullable<typeof b.variants> }, attrs, req.ip)
      if ((await tx.query('SELECT 1 FROM item WHERE company_id=$1 AND sku=$2', [p.companyId, b.sku])).rowCount) throw conflict(`Item ${b.sku} already exists.`)
      const category = b.category ? (await checkListValue(tx, p.companyId, 'item_category', b.category)).code : ''
      // the template is inactive: it is never stocked or sold, only its variants are
      await tx.query(`INSERT INTO item (company_id, sku, name, uom, category, kind, std_cost, sale_price, tax_code, active, has_variants, variant_attributes)
                      VALUES ($1,$2,$3,$4,$5,'stock',$6,$7,$8,false,true,$9)`,
        [p.companyId, b.sku, b.name, b.uom, category, r2(b.cost).toFixed(4), r2(b.price).toFixed(4), b.taxCode, JSON.stringify(attrs)])
      await audit(tx, p, 'create', 'item_template', b.sku, null, { name: b.name, attributes: attrs }, req.ip)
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
      }
      await audit(tx, p, 'reprice', 'item_template', sku, { price: t.sale_price }, { price: price.toFixed(2), variants: vs.length }, req.ip)
      return readTemplate(tx, p, sku)
    })
  })
}
