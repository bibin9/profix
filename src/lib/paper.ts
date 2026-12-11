/* Paper and board: units that depend on the sheet. A ream is a count of sheets, but a mill sells by weight, so how many
   sheets make a kilo depends on the paper's weight (GSM, grams per square metre) and the sheet size:
     one sheet weighs GSM × width (m) × length (m) ÷ 1000 kg.
   Stock stays in sheets; reams and pallets become ordinary pack units, and kilos are worked out by formula wherever a
   quantity is typed ("250 kg" on an order line becomes the nearest whole number of sheets). Our own code. */
import type { Data, Item } from './types'
import { PostingError, addItem } from './engine'
import { postOpeningStock } from './trade'
import { today } from './util'
import { addUnit, saveItemUnits, unitDef } from './units'
import { audit } from './approvals'
import { firstLiveWarehouse } from './locations'

export interface PaperSpec {
  /** Grams per square metre, e.g. 80 for copy paper, 300 for board. */
  gsm: number
  /** Sheet size in centimetres, e.g. 70 × 100, or 21 × 29.7 for A4. */
  widthCm: number; lengthCm: number
  /** Sheets in one ream: 500 for paper, often 250 or 100 for board. */
  sheetsPerReam: number
  /** Reams on one pallet, when it is bought or sold by the pallet. */
  reamsPerPallet?: number
}
export const SHEET_SIZES: { name: string; w: number; l: number }[] = [
  { name: 'A4 (21 × 29.7 cm)', w: 21, l: 29.7 }, { name: 'A3 (29.7 × 42 cm)', w: 29.7, l: 42 }, { name: 'SRA3 (32 × 45 cm)', w: 32, l: 45 },
  { name: '50 × 70 cm', w: 50, l: 70 }, { name: '61 × 86 cm', w: 61, l: 86 }, { name: '65 × 90 cm', w: 65, l: 90 },
  { name: '70 × 100 cm', w: 70, l: 100 }, { name: '72 × 102 cm', w: 72, l: 102 },
]
const fail = (m: string): never => { throw new PostingError(m) }
const r = (n: number, dp: number) => { const k = 10 ** dp; return Math.round(n * k) / k }

export function checkSpec(p: PaperSpec) {
  if (!(p.gsm >= 20 && p.gsm <= 2000)) fail('Enter the paper weight in GSM, between 20 and 2000.')
  if (!(p.widthCm > 0 && p.lengthCm > 0 && p.widthCm <= 300 && p.lengthCm <= 300)) fail('Enter the sheet width and length in centimetres.')
  if (!(p.sheetsPerReam >= 1) || !Number.isInteger(p.sheetsPerReam)) fail('Enter the sheets in a ream as a whole number, such as 500 or 250.')
  if (p.reamsPerPallet != null && p.reamsPerPallet !== 0 && (!(p.reamsPerPallet >= 1) || !Number.isInteger(p.reamsPerPallet))) fail('Enter the reams on a pallet as a whole number.')
}
/** Weight of one sheet in kg. */
export const sheetKg = (p: PaperSpec) => p.gsm * (p.widthCm / 100) * (p.lengthCm / 100) / 1000
/** All the conversions for one spec, for the calculator and the item card. */
export function paperFacts(p: PaperSpec) {
  const kg = sheetKg(p)
  return {
    sheetKg: r(kg, 6), sheetGrams: r(kg * 1000, 2), sheetsPerKg: r(1 / kg, 3), reamKg: r(kg * p.sheetsPerReam, 3),
    sheetsPerTonne: Math.round(1000 / kg), reamsPerTonne: r(1000 / (kg * p.sheetsPerReam), 2),
    palletSheets: p.reamsPerPallet ? p.reamsPerPallet * p.sheetsPerReam : undefined,
    palletKg: p.reamsPerPallet ? r(kg * p.sheetsPerReam * p.reamsPerPallet, 1) : undefined,
  }
}
export type PaperUnit = 'SHT' | 'REAM' | 'KG' | 'MT' | 'PLT'
/** A quantity in any paper unit, as sheets (whole sheets: a mill weight is rounded to the nearest sheet). */
export function toSheets(p: PaperSpec, qty: number, unit: PaperUnit) {
  const kg = sheetKg(p)
  switch (unit) {
    case 'SHT': return Math.round(qty)
    case 'REAM': return Math.round(qty * p.sheetsPerReam)
    case 'PLT': return Math.round(qty * p.sheetsPerReam * (p.reamsPerPallet || fail('Set the reams on a pallet first.')))
    case 'KG': return Math.round(qty / kg)
    case 'MT': return Math.round(qty * 1000 / kg)
  }
}
/** Sheets shown in every unit. */
export function fromSheets(p: PaperSpec, sheets: number) {
  const kg = sheets * sheetKg(p)
  return { sheets, reams: r(sheets / p.sheetsPerReam, 3), kg: r(kg, 2), tonnes: r(kg / 1000, 4), pallets: p.reamsPerPallet ? r(sheets / (p.sheetsPerReam * p.reamsPerPallet), 3) : undefined }
}
/** A price per sheet given as a price per ream, per kg or per tonne, and back. */
export function pricePerSheet(p: PaperSpec, price: number, per: 'SHT' | 'REAM' | 'KG' | 'MT') {
  const kg = sheetKg(p)
  return r(per === 'SHT' ? price : per === 'REAM' ? price / p.sheetsPerReam : per === 'KG' ? price * kg : price * kg / 1000, 6)
}
export function pricesFrom(p: PaperSpec, perSheet: number) {
  const kg = sheetKg(p)
  return { sheet: r(perSheet, 4), ream: r(perSheet * p.sheetsPerReam, 2), kg: r(perSheet / kg, 3), tonne: r(perSheet / kg * 1000, 2) }
}
/** Weight of a quantity of an item, when it is paper. */
export const weightKg = (it: Item | undefined, qty: number) => (it?.paper ? r(qty * sheetKg(it.paper), 2) : undefined)
/** "250 kg" or "1.2 MT" typed for a paper item: sheets, or undefined when the unit is not a weight or the item is not paper. */
export function weightToSheets(it: Item, qty: number, unit: string) {
  if (!it.paper) return undefined
  if (unit === 'KG' || unit === 'KGS') return toSheets(it.paper, qty, 'KG')
  if (unit === 'MT' || unit === 'TON' || unit === 'TONNE') return toSheets(it.paper, qty, 'MT')
  return undefined
}

/** Make an item a paper item: keep the spec, and set REAM (and PLT) as its pack units with the right number of sheets. */
export function setPaper(d: Data, sku: string, p: PaperSpec | undefined, by: string) {
  const it = d.items.find(i => i.sku === sku) ?? fail('Item not found.')
  if (!p) { it.paper = undefined; audit(d, by, sku, sku, 'Paper details removed'); return it }
  checkSpec(p)
  if (unitDef(d, it.uom)?.whole === false) fail(`${it.sku} is kept in ${it.uom}. Paper is kept in sheets (SHT or PCS).`)
  if (!unitDef(d, 'REAM')) addUnit(d, { code: 'REAM', name: 'Ream', whole: true })
  if (p.reamsPerPallet && !unitDef(d, 'PLT')) addUnit(d, { code: 'PLT', name: 'Pallet', whole: true })
  const others = (it.uoms ?? []).filter(u => u.uom !== 'REAM' && u.uom !== 'PLT')
  const units = [
    ...(p.sheetsPerReam > 1 ? [{ uom: 'REAM', factor: p.sheetsPerReam, ...(it.uoms?.find(u => u.uom === 'REAM')?.price ? { price: it.uoms.find(u => u.uom === 'REAM')!.price } : {}) }] : []),
    ...(p.reamsPerPallet ? [{ uom: 'PLT', factor: p.sheetsPerReam * p.reamsPerPallet }] : []),
    ...others.filter(u => u.factor !== p.sheetsPerReam && u.factor !== p.sheetsPerReam * (p.reamsPerPallet ?? 0)),
  ]
  const keep = (u?: string) => (u && units.some(x => x.uom === u) ? u : undefined)
  saveItemUnits(d, sku, units, keep(it.buyUom) ?? (p.reamsPerPallet ? 'PLT' : 'REAM'), keep(it.sellUom) ?? 'REAM')
  it.paper = { gsm: p.gsm, widthCm: p.widthCm, lengthCm: p.lengthCm, sheetsPerReam: p.sheetsPerReam, ...(p.reamsPerPallet ? { reamsPerPallet: p.reamsPerPallet } : {}) }
  const f = paperFacts(p)
  audit(d, by, sku, sku, 'Paper details set', `${p.gsm} gsm ${p.widthCm} × ${p.lengthCm} cm · ${f.sheetGrams} g a sheet · ${f.reamKg} kg a ream`)
  return it
}

/** Sample paper and board for a printing-supplies trader, with opening stock. */
export const SAMPLE_PAPER: { sku: string; name: string; spec: PaperSpec; cost: number; price: number; barcode: string; hs: string; origin: string }[] = [
  { sku: 'PAP-ART300', name: 'Art board gloss 300 gsm 70 × 100', spec: { gsm: 300, widthCm: 70, lengthCm: 100, sheetsPerReam: 100, reamsPerPallet: 40 }, cost: 0.96, price: 1.25, barcode: '890300', hs: '4810.13.00', origin: 'CN' },
  { sku: 'PAP-WF80', name: 'Woodfree offset 80 gsm 61 × 86', spec: { gsm: 80, widthCm: 61, lengthCm: 86, sheetsPerReam: 500, reamsPerPallet: 50 }, cost: 0.17, price: 0.23, barcode: '890080', hs: '4802.56.00', origin: 'ID' },
  { sku: 'PAP-A4-80', name: 'Copy paper A4 80 gsm', spec: { gsm: 80, widthCm: 21, lengthCm: 29.7, sheetsPerReam: 500, reamsPerPallet: 200 }, cost: 0.024, price: 0.034, barcode: '890004', hs: '4802.56.10', origin: 'TH' },
  { sku: 'PAP-DUP250', name: 'Duplex board grey back 250 gsm 65 × 90', spec: { gsm: 250, widthCm: 65, lengthCm: 90, sheetsPerReam: 100, reamsPerPallet: 60 }, cost: 0.52, price: 0.70, barcode: '890250', hs: '4810.92.00', origin: 'IN' },
]
export const paperItems = (d: Data) => d.items.filter(i => i.paper)
/** Adds the sample paper items (kept in sheets, sold by the ream) with opening stock in the main warehouse. */
export function addSamplePaper(d: Data, by: string, date = today()) {
  if (!unitDef(d, 'SHT')) addUnit(d, { code: 'SHT', name: 'Sheet', whole: true })
  const wh = firstLiveWarehouse(d, w => !w.subcontractor)?.id ?? fail('Add a warehouse first.')
  const added: string[] = []
  for (const s of SAMPLE_PAPER) {
    if (d.items.some(i => i.sku === s.sku)) continue
    addItem(d, { sku: s.sku, name: s.name, barcode: s.barcode, uom: 'SHT', category: 'Paper & Board', group: s.spec.gsm >= 200 ? 'Board' : 'Paper', cost: s.cost, price: s.price, reorderLevel: s.spec.sheetsPerReam * 20, hsCode: s.hs, origin: s.origin })
    setPaper(d, s.sku, s.spec, by)
    added.push(s.sku)
  }
  if (!added.length) fail('The sample paper items are already there.')
  postOpeningStock(d, { date, note: 'Sample paper stock', lines: added.map(sku => { const s = SAMPLE_PAPER.find(x => x.sku === sku)!; return { sku, wh, qty: s.spec.sheetsPerReam * (s.spec.reamsPerPallet ?? 10) * 3, cost: s.cost } }) }, by)
  return added
}
