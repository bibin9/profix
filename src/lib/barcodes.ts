import type { Item } from './types'

/* 30 Dec (client): one unit can have more than one barcode, for example the same box in the maker's old and new packing.
   The first barcode of a unit stays where it was (on the item, or on the pack); the others are in item.moreBarcodes. */
export interface UnitBarcode { uom: string; barcode: string }
type Coded = Pick<Item, 'uom' | 'barcode' | 'uoms' | 'moreBarcodes'>

/** Every barcode of an item, each with the unit it is printed on. */
export const barcodesOf = (it: Coded): UnitBarcode[] => [{ uom: it.uom, barcode: it.barcode }, ...(it.uoms ?? []).map(u => ({ uom: u.uom, barcode: u.barcode ?? '' })), ...(it.moreBarcodes ?? [])].filter(b => !!b.barcode)
/** The barcodes of one unit, its first one first. */
export const unitBarcodes = (it: Coded, uom: string): string[] => barcodesOf(it).filter(b => b.uom === uom).map(b => b.barcode)
/** A typed or scanned code is one of the item's barcodes: the unit it is printed on. */
export const unitOfBarcode = (it: Coded, code: string): string | undefined => {
  const c = code.trim().toLowerCase()
  return c ? barcodesOf(it).find(b => b.barcode.toLowerCase() === c)?.uom : undefined
}
export const BARCODE = /^[A-Za-z0-9-]{4,40}$/

/** The item's barcodes put in order before it is saved: a further one goes with its unit, is not kept twice, and becomes the
 *  first one of a unit whose own was cleared. The server does the same (routes/masters.ts). */
export function settleBarcodes(it: Coded) {
  if (!it.moreBarcodes) return
  const packs = it.uoms ?? []
  it.moreBarcodes = it.moreBarcodes.map(b => ({ uom: b.uom, barcode: b.barcode.trim() })).filter(b => {
    const unit = b.uom === it.uom ? it : packs.find(u => u.uom === b.uom)
    if (!unit || !b.barcode || b.barcode === unit.barcode) return false
    if (unit.barcode) return true
    unit.barcode = b.barcode
    return false
  })
}

/** The barcodes in one cell of a file: more than one are separated with commas. */
export const codesIn = (cell: string | undefined) => [...new Set((cell ?? '').split(/[,;\n]+/).map(x => x.trim()).filter(Boolean))]
/** The codes of a file's cell on one unit. A list is all the barcodes of the unit; a single code leaves the others it has. */
export function withCodes(it: Item, uom: string, codes: string[]) {
  if (codes.length > 1) it.moreBarcodes = [...(it.moreBarcodes ?? []).filter(b => b.uom !== uom), ...codes.slice(1).map(barcode => ({ uom, barcode }))]
  settleBarcodes(it)
}
