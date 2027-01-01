import type { Data, Item, ItemUnit } from './types'
import { PostingError } from './engine'
import { weightToSheets } from './paper'
import { isoLtr, tf } from './i18n'
import { fmtQty } from './util'
import { barcodesOf, settleBarcodes, unitOfBarcode } from './barcodes'

/** Units master: the codes items can be counted in. `whole` units cannot be split (no 2.5 PCS). */
export interface UnitDef {
  code: string; name: string; whole: boolean
  /** BRD BR-11: Unit Quantity Code, free text for the e-invoice (not checked against a list until the code list is confirmed). */
  uqc?: string
  /** A compound unit (Tally style): one `first` unit holds `factor` of the `second` unit, e.g. BOX of 12 PCS. Both are existing units. */
  compound?: { first: string; factor: number; second: string }
}

export const DEFAULT_UNITS: UnitDef[] = [
  // simple units
  { code: 'PCS', name: 'Pieces', whole: true }, { code: 'BOX', name: 'Box', whole: true }, { code: 'CTN', name: 'Carton', whole: true },
  { code: 'PKT', name: 'Packet', whole: true }, { code: 'DZN', name: 'Dozen', whole: true }, { code: 'SET', name: 'Set', whole: true },
  { code: 'PLT', name: 'Pallet', whole: true }, { code: 'ROLL', name: 'Roll', whole: true }, { code: 'LEN', name: 'Length', whole: true },
  { code: 'MTR', name: 'Metre', whole: false }, { code: 'KG', name: 'Kilogram', whole: false }, { code: 'LTR', name: 'Litre', whole: false },
]
/** Sample compound units: a dozen is 12 pieces, a cable roll is 100 metres, a pallet holds 40 cartons. */
export const DEFAULT_COMPOUNDS = [{ first: 'DZN', factor: 12, second: 'PCS' }, { first: 'ROLL', factor: 100, second: 'MTR' }, { first: 'PLT', factor: 40, second: 'CTN' }]
const fail = (m: string): never => { throw new PostingError(m) }
const r4 = (n: number) => Math.round(n * 10000) / 10000

export const unitList = (d: Data) => d.units ?? DEFAULT_UNITS
/** BRD BR-11: set a unit's description and UQC (code and conversions stay). */
export function setUnitUqc(d: Data, code: string, p: { name?: string; uqc?: string }) {
  const list = [...unitList(d)]
  const i = list.findIndex(u => u.code === code)
  if (i < 0) fail(`No unit ${code}.`)
  list[i] = { ...list[i], ...(p.name?.trim() ? { name: p.name.trim() } : {}), ...(p.uqc !== undefined ? { uqc: p.uqc.trim().toUpperCase() } : {}) }
  d.units = list
}
export const unitDef = (d: Data, code: string) => unitList(d).find(u => u.code === code)

/** A simple unit: just its name as printed on documents (BOX, CTN, KG), and an optional longer description. */
export function addUnit(d: Data, u: { code: string; name?: string; whole: boolean }) {
  const code = u.code.trim().toUpperCase()
  if (!code) fail('Enter the unit, such as BOX, CTN or KG.')
  if (!/^[A-Z0-9.]{1,8}$/.test(code)) fail('Keep the unit short, up to 8 letters or digits with no spaces, such as BOX, CTN or SQM. Put the full name in the description.')
  if (unitList(d).some(x => x.code === code)) fail(`Unit ${code} already exists.`)
  d.units = [...unitList(d), { code, name: u.name?.trim() || code, whole: u.whole }]
  return code
}
export const simpleUnits = (d: Data) => unitList(d).filter(u => !u.compound)
export const compoundUnits = (d: Data) => unitList(d).filter(u => !!u.compound)
export const compoundName = (c: { first: string; factor: number; second: string }) => `${c.first} of ${c.factor} ${c.second}`
/** A compound unit made of two existing units, e.g. first BOX, factor 12, second PCS: "BOX of 12 PCS". */
export function addCompoundUnit(d: Data, c: { first: string; factor: number; second: string }) {
  const first = simpleUnits(d).find(u => u.code === c.first) ?? fail('Choose the first (bigger) unit from the list.')
  const second = simpleUnits(d).find(u => u.code === c.second) ?? fail('Choose the second (smaller) unit from the list.')
  if (first.code === second.code) fail('The two units must be different, such as BOX of 12 PCS.')
  if (!(c.factor > 1)) fail(`Enter how many ${second.code} make one ${first.code}: a number above 1.`)
  if (second.whole && !Number.isInteger(c.factor)) fail(`${second.code} is counted in whole units, so one ${first.code} must hold a whole number of them.`)
  const code = compoundName({ first: first.code, factor: c.factor, second: second.code })
  // A duplicate is the same first unit, second unit and conversion. The same pair with another size (BOX of 10 PCS beside BOX of 24 PCS) is a different pack.
  if (unitList(d).some(x => x.code === code || (x.compound && x.compound.first === first.code && x.compound.second === second.code && x.compound.factor === c.factor))) fail(`${code} already exists.`)
  if (resolveFactor(d, second.code, first.code)) fail(`${second.code} is already made of ${first.code}; the conversion cannot go both ways.`)
  if (wrongWayRound(first.code, second.code)) fail(`One ${first.code} cannot hold ${c.factor} ${second.code}. Put the bigger unit first: ${second.code} of ${c.factor} ${first.code}.`)
  d.units = [...unitList(d), { code, name: `${first.name} of ${c.factor} ${second.name}`, whole: first.whole, compound: { first: first.code, factor: c.factor, second: second.code } }]
  return code
}
/** How many `base` units one `unit` holds, following compound units (BOX of 12 PCS, CTN of 10 BOX → CTN = 120 PCS). Undefined when no chain links them. */
export function resolveFactor(d: Data, unit: string, base: string, seen = new Set<string>()): number | undefined {
  if (unit === base) return 1
  if (seen.has(unit)) return undefined
  seen.add(unit)
  for (const c of compoundUnits(d)) {
    if (c.compound!.first !== unit) continue
    const rest = resolveFactor(d, c.compound!.second, base, seen)
    if (rest) return c.compound!.factor * rest
  }
  return undefined
}

/** Every size one `unit` can hold of `base`, following compound units, in the order they were created (the first is the default). BOX of 10 PCS and BOX of 24 PCS give [10, 24]. */
export function packSizes(d: Data, unit: string, base: string, seen = new Set<string>()): number[] {
  if (unit === base) return [1]
  if (seen.has(unit)) return []
  const out: number[] = []
  for (const c of compoundUnits(d)) {
    if (c.compound!.first !== unit) continue
    for (const k of packSizes(d, c.compound!.second, base, new Set([...seen, unit]))) { const v = r4(c.compound!.factor * k); if (!out.includes(v)) out.push(v) }
  }
  return out
}

/** Every unit of an item, smallest (the stock unit, factor 1) first. */
export const unitsOf = (it?: Item): ItemUnit[] => (it ? [{ uom: it.uom, factor: 1, barcode: it.barcode, price: it.price }, ...[...(it.uoms ?? [])].sort((a, b) => a.factor - b.factor)] : [])
export const factorOf = (it: Item | undefined, uom: string | undefined) => (!it || !uom || uom === it.uom ? 1 : it.uoms?.find(u => u.uom === uom)?.factor ?? 1)
/** Default unit on purchase or sales documents. */
export const docUnit = (it: Item | undefined, side: 'buy' | 'sell' | 'stock') => (!it ? '' : side === 'buy' ? it.buyUom ?? it.uom : side === 'sell' ? it.sellUom ?? it.uom : it.uom)

/** Selling price for one of this unit: its own price when set, otherwise the stock unit's price times the factor. */
export const unitPrice = (it: Item, uom: string) => { const u = it.uoms?.find(x => x.uom === uom); return u?.price ?? r4(it.price * (u?.factor ?? 1)) }

/** "2 CTN 3 BOX 5 PCS": a stock quantity spread over the item's units, biggest first. Plain "5 PCS" for single-unit items. */
export function compound(it: Item | undefined, qty: number): string {
  if (!it) return String(qty)
  const neg = qty < 0
  let left = Math.abs(qty)
  const parts: string[] = []
  for (const u of [...(it.uoms ?? [])].sort((a, b) => b.factor - a.factor)) {
    if (u.factor <= 1) continue
    const n = Math.floor(r4(left / u.factor))
    if (n > 0) { parts.push(`${n} ${u.uom}`); left = r4(left - n * u.factor) }
  }
  if (left > 0 || !parts.length) parts.push(`${left} ${it.uom}`)
  return (neg ? '−' : '') + parts.join(' ')
}
/** 16 Dec (UAT): the hover help on a quantity box. In mixed units it says how to type one, with an example and what each
 *  pack holds, in this item's own units; in a pack unit it says what one pack holds and how to mix units. When a
 *  quantity is entered it ends with the whole of it, since a long one such as "2 CTN 3 PKT 5 PCS" may not fit the box. */
export function qtyTip(it: Item | undefined, qty: number, mode: { mix?: boolean; uom?: string } = {}): string {
  if (!it?.uoms?.length) return ''
  const packs = [...it.uoms].filter(u => u.factor > 1).sort((a, b) => b.factor - a.factor)
  const holds = packs.map(u => `1 ${u.uom} = ${u.factor} ${it.uom}`).join(' · ')
  const example = [...packs.slice(0, 2).map((u, k) => `${[2, 3][k]} ${u.uom}`), `5 ${it.uom}`].join(' ')
  const now = qty ? `\nEntered: ${compound(it, qty)}${packs.some(u => qty >= u.factor) ? ` = ${qty} ${it.uom}` : ''}` : ''
  if (mode.mix) return `Type the quantity in this item's units, biggest first, for example ${example}.\n${holds}. Stock is counted in ${it.uom}.${now}`
  const u = mode.uom && mode.uom !== it.uom ? it.uoms.find(x => x.uom === mode.uom) : undefined
  return `${u ? `Quantity in ${u.uom}. 1 ${u.uom} = ${u.factor} ${it.uom}.` : `Quantity in ${it.uom}.`} To mix units, such as ${example}, choose Mixed units… in the unit box.\n${holds}.${now}`
}
/** The mixed-units box keeps its column width. While it has focus it is laid over its place (the wrapper holds the
 *  resting size, so no column moves) and grows to the left to show a long entry in full. The resting size is read on
 *  focus because it differs by screen and document. */
export const growOnFocus = (e: { currentTarget: HTMLInputElement }) => {
  const box = e.currentTarget, wrap = box.parentElement
  if (!wrap) return
  delete wrap.dataset.grow // measured at rest: the overlay applies only once the sizes are known
  wrap.style.setProperty('--qb', `${box.offsetWidth}px`)
  wrap.style.setProperty('--qh', `${box.offsetHeight}px`)
  wrap.dataset.grow = '1'
}
/** How many characters the box grows to: the longer of what is typed and its example, at least 12. */
export const growChars = (text: string, placeholder = '') => ({ '--qty-ch': Math.min(28, Math.max(12, text.length + 2, placeholder.length + 1)) }) as unknown as Record<string, number>
/** Only worth showing beside a plain quantity when the item has bigger units and the amount fills at least one. */
export const compoundHint = (it: Item | undefined, qty: number) => (it?.uoms?.some(u => Math.abs(qty) >= u.factor) ? compound(it, qty) : '')

/** What a quantity box gives for an entry it cannot read: not a number, so no total counts it and no form saves it. */
export const BAD_QTY = 'NaN'
export const badQty = (v: string | undefined) => v === BAD_QTY
/** A stock quantity as it is typed into a box that takes any of the item's units: "2 CTN 3 BOX", "5 PCS"; the bare number for an
 *  item without packs, and where the words would not read back as the same quantity (a unit code with a digit in it). */
export function packText(it: Item | undefined, qty: number): string {
  if (!it?.uoms?.length || !Number.isFinite(qty)) return String(qty)
  const said = compound(it, qty)
  try { return parseQty(it, said) === r4(qty) ? said : String(qty) } catch { return String(qty) }
}
/** 28 Dec (client: "can we do with the packet or carton also?"): a quantity of a batch in the item's packs with the stock unit
 *  beside it, "2 CTN 3 BOX (324 PCS)"; "5 PCS" for less than one pack, and the plain number for an item without packs. */
export function qtyInPacks(it: Item | undefined, qty: number): string {
  if (!it?.uoms?.length) return fmtQty(qty)
  const said = compoundHint(it, qty)
  return isoLtr(said ? `${said} (${fmtQty(qty)} ${it.uom})` : `${fmtQty(qty)} ${it.uom}`)
}
/** The same where the unit is always said, also for an item without packs: "324 PCS". */
export const qtyWithUnit = (it: Item | undefined, qty: number, uom = it?.uom ?? '') => it?.uoms?.length ? qtyInPacks(it, qty) : `${fmtQty(qty)} ${uom}`

/** Reads "2 ctn 3 box 5", "2CTN 3BOX 5PCS", "48" or "1.5 MTR" into stock units. A bare number is in `defUom` (the stock unit by default). */
export function parseQty(it: Item, text: string, defUom = it.uom): number {
  const t = text.trim().toUpperCase().replace(/,/g, '')
  if (!t) fail('Enter a quantity.')
  const re = /(\d+(?:\.\d+)?)\s*([A-Z]*)/g
  let total = 0, m: RegExpExecArray | null, seen = 0
  while ((m = re.exec(t))) {
    seen += m[0].length
    const n = Number(m[1]), code = m[2] || defUom
    // paper: a weight becomes whole sheets by GSM and sheet size
    const w = it.paper && !it.uoms?.some(u => u.uom === code) ? weightToSheets(it, n, code) : undefined
    if (w !== undefined) { total += w; continue }
    const f = code === it.uom ? 1 : it.uoms?.find(u => u.uom === code)?.factor
    if (!f) fail(`${it.sku} is not kept in ${code}. Use ${unitsOf(it).map(u => u.uom).join(', ')}${it.paper ? ', KG or MT' : ''}.`)
    total += n * f!
  }
  if (!seen || t.replace(/(\d+(?:\.\d+)?)\s*([A-Z]*)/g, '').trim()) fail(`Could not read “${text}”. Write it like 2 ${it.uoms?.[0]?.uom ?? it.uom} 5 ${it.uom}.`)
  return r4(total)
}

/** What one stock unit sells for when a quantity is spread over the item's packs, biggest first ("1 CTN 1 BOX"), each
 *  pack at its own price. priceIn gives the price per stock unit of goods sold in that unit. Undefined: no price known. */
export function mixPrice(it: Item, qty: number, priceIn: (uom: string) => number | undefined): number | undefined {
  const base = priceIn(it.uom)
  if (base == null || !(qty > 0)) return base
  let left = qty, total = 0, own = false
  for (const u of [...(it.uoms ?? [])].sort((a, b) => b.factor - a.factor)) {
    if (u.factor <= 1) continue
    const n = Math.floor(r4(left / u.factor))
    if (n <= 0) continue
    const p: number = priceIn(u.uom) ?? base
    if (p !== base) own = true
    total += n * u.factor * p; left = r4(left - n * u.factor)
  }
  return own ? r4((total + left * base) / qty) : base
}
const samePrice = (a: number | undefined, b: number | undefined) => a != null && b != null && Math.abs(a - b) < 0.00005

/** More of an item already on a line (scanned, picked or found): `n` of unit `uom`. The same unit is counted up. Another
 *  unit makes the line mixed units, so a carton then a box reads "1 CTN 1 BOX" and not 1.0833 CTN. priceIn is given on
 *  sales lines: each pack is then charged at its own price; a price typed on the line stays for what was already there. */
export function addToLine<T extends { qty: number; uom?: string; mix?: boolean; amount?: number }>(l: T, it: Item, uom: string, n: number, priceIn?: (uom: string) => number | undefined): T {
  const f = factorOf(it, uom), qty = r4(l.qty + n * f), was = l.uom ?? it.uom
  if (!it.uoms?.length || (!l.mix && was === uom)) return { ...l, qty }
  const next = { ...l, qty, mix: true, uom: it.uom }
  if (!priceIn || l.amount == null) return next
  if (!(l.qty > 0) || samePrice(l.amount, l.mix ? mixPrice(it, l.qty, priceIn) : priceIn(was))) return { ...next, amount: mixPrice(it, qty, priceIn) ?? l.amount }
  // a price typed by hand: a pack with a price of its own comes in at that, anything else at the typed price
  const own = priceIn(uom)
  return own == null || samePrice(own, priceIn(it.uom)) ? next : { ...next, amount: r4((l.qty * l.amount + n * f * own) / qty) }
}
/** The quantity typed on a mixed units line: at the packs' own prices it is priced again for the new packs; a typed price stays. */
export const mixQty = <T extends { qty: number; amount?: number }>(l: T, it: Item, qty: number, priceIn?: (uom: string) => number | undefined): T =>
  ({ ...l, qty, ...(priceIn && l.amount != null && l.qty > 0 && qty > 0 && samePrice(l.amount, mixPrice(it, l.qty, priceIn)) ? { amount: mixPrice(it, qty, priceIn) } : {}) })

/** More of an item in the basket: the same unit is counted up, another pack is kept beside it. */
export const basketMore = <B extends { sku: string; uom: string; qty: number; also?: { sku: string; uom: string; qty: number }[] }>(b: B, uom: string, qty: number): B => (b.uom === uom ? { ...b, qty: b.qty + qty }
  : { ...b, also: b.also?.some(a => a.uom === uom) ? b.also.map(a => (a.uom === uom ? { ...a, qty: a.qty + qty } : a)) : [...(b.also ?? []), { sku: b.sku, uom, qty }] })

/** A barcode or SKU, matched to the item and the unit it is printed on (a carton's barcode means one carton). */
export function findByCode(items: Item[], code: string): { it: Item; uom: string } | undefined {
  const c = code.trim().toLowerCase()
  if (!c) return undefined
  for (const it of items) {
    if (it.sku.toLowerCase() === c) return { it, uom: it.uom }
    const uom = unitOfBarcode(it, c)
    if (uom) return { it, uom }
  }
  return undefined
}

/** Units that are always one single piece, and units that always hold more than one of something. */
const PIECE_UNITS = new Set(['PCS', 'PC', 'PIECE', 'PIECES', 'EA', 'EACH', 'NOS', 'NO', 'UNIT', 'UNITS'])
const PACK_UNITS = new Set(['BOX', 'BX', 'CTN', 'CARTON', 'PKT', 'PACKET', 'PACK', 'PK', 'DZN', 'DOZ', 'DOZEN', 'SET', 'PLT', 'PALLET', 'CASE', 'CS', 'BDL', 'BUNDLE', 'BAG', 'REAM', 'RM', 'ROLL'])
/** One `big` said to hold several `small` is the wrong way round when `big` is a single piece and `small` a pack: a piece never
 *  holds 1,000 cartons. A piece holding metres or kilograms is right (a 6 metre length), so only packs count. */
export const wrongWayRound = (big: string, small: string) => PIECE_UNITS.has(big.trim().toUpperCase()) && PACK_UNITS.has(small.trim().toUpperCase())
/** UAT review, 31 Dec: an item kept in CTN with PCS "holding" 1,000 CTN sold one piece for the price of 1,000 cartons. The pack that
 *  is the wrong way round, by the units themselves or because the Units list already says the stock unit holds it, or null. The
 *  server refuses the same (server/src/packPrices.ts). locked: the stock unit is fixed, so the text says what to do instead. */
export function packInverted(stockUom: string, uoms: { uom: string; factor: number }[] | undefined, holds?: (unit: string, of: string) => number | undefined, locked = false): { at: string; factor: number; text: string } | null {
  for (const u of uoms ?? []) {
    if (!u.uom || !stockUom || !(u.factor > 1)) continue
    if (!wrongWayRound(u.uom, stockUom) && !((holds?.(stockUom, u.uom) ?? 0) > 1)) continue
    return { at: u.uom, factor: u.factor, text: tf(locked
      ? 'The pack is the wrong way round: it says one {pack} holds {n} {unit}, so one {pack} sells at the price of {n} {unit}. Remove the {pack} row. To sell this item by {pack}, create it as a new item with {pack} as the stock unit and {unit} as the pack.'
      : 'The pack is the wrong way round: it says one {pack} holds {n} {unit}. The stock unit is the smallest unit, so make {pack} the stock unit and {unit} the pack that holds {n} {pack}.', { pack: u.uom, unit: stockUom, n: fmtQty(u.factor) }) }
  }
  return null
}
/** The same item the right way round: the small unit is what stock is counted in, and the old stock unit is a pack of it. The
 *  other packs are dropped into the new unit too, and each unit keeps its own price and barcode. For an item not saved yet. */
export function turnRound<T extends { uom: string; price: number; cost: number; minPrice?: number; barcode?: string; uoms?: ItemUnit[]; buyUom?: string; sellUom?: string }>(it: T, at: string): T {
  const u = it.uoms?.find(x => x.uom === at)
  if (!u) return it
  const f = u.factor, was: ItemUnit = { uom: it.uom, factor: f, ...(it.barcode ? { barcode: it.barcode } : {}), ...(it.price ? { price: it.price } : {}) }
  return { ...it, uom: at, barcode: u.barcode ?? '', price: u.price != null && u.price < it.price ? u.price : r4(it.price / f), cost: r4(it.cost / f), ...(it.minPrice ? { minPrice: r4(it.minPrice / f) } : {}),
    uoms: [was, ...(it.uoms ?? []).filter(x => x.uom !== at).map(x => ({ ...x, factor: x.factor * f }))], buyUom: it.buyUom ?? it.uom, sellUom: it.sellUom ?? it.uom }
}

/** What is wrong with the packs typed on an item form, if anything (the same rules as saving them): a pack picked with no
 *  size, or a size of 1 or less, is refused instead of being left out of the save without a word. */
export function packProblem(stockUom: string, uoms: { uom: string; factor: number }[] | undefined): string | null {
  for (const u of uoms ?? []) {
    if (!u.uom && !u.factor) continue
    if (!u.uom) return `Choose the unit for the pack that holds ${u.factor} ${stockUom}, or remove that row.`
    if (!(u.factor > 1) || !Number.isInteger(u.factor)) return `${u.uom} must hold a whole number of ${stockUom}, more than 1 (for example 24). A pack of 1 is the stock unit itself: remove the ${u.uom} row, or make ${u.uom} the stock unit.`
  }
  return null
}

/** Pack prices (client, 27 Dec): the smaller the unit, the more each piece costs. Per piece a carton never costs more than a
 *  box, nor a box more than a single piece (the same is fine), and a whole pack costs more than one of a smaller unit. The
 *  server refuses the same (server/src/packPrices.ts). at: the unit to correct. A price of 0 is not set yet. */
export function packPriceProblem(stockUom: string, price: number, uoms: ItemUnit[] | undefined, money = (n: number) => `AED ${n.toFixed(2)}`): { at: string; text: string } | null {
  const all = [{ uom: stockUom, factor: 1, price, blank: false }, ...(uoms ?? []).filter(u => u.uom && u.factor > 1).map(u => ({ uom: u.uom, factor: u.factor, price: u.price ?? r4(price * u.factor), blank: u.price == null }))]
    .sort((a, b) => a.factor - b.factor).filter(u => u.price > 0)
  for (let i = 1; i < all.length; i++) {
    const big = all[i]!, small = all[i - 1]!, holds = r4(big.factor / small.factor), top = small.price * holds
    // half a fils on the smaller price: 55 for a box of 12 is the same price as 4.58 a piece
    if (big.price > (small.price + 0.005) * holds + 1e-9)
      return { at: big.uom, text: tf(big.blank ? '{big} has no price of its own, so it sells at {price}, which is dearer per piece than {small}. Enter a {big} price of {top} at most.' : '{big} price {price} is dearer per piece than {small}. {holds} {small} cost {top}, so one {big} can cost {top} at most.',
        { big: big.uom, small: small.uom, price: money(big.price), holds, top: money(top) }) }
    if (big.price <= small.price)
      return { at: big.uom, text: tf('{big} price {price} must be more than the {small} price of {least}, as one {big} holds {holds} {small}.', { big: big.uom, small: small.uom, price: money(big.price), least: money(small.price), holds }) }
  }
  return null
}

/** Replace an item's bigger units and its default buying and selling units. Each factor counts stock units. */
export function saveItemUnits(d: Data, sku: string, units: ItemUnit[], buyUom?: string, sellUom?: string) {
  const it = d.items.find(i => i.sku === sku) ?? fail('Item not found.')
  const clean = units.filter(u => u.uom).map(u => ({ uom: u.uom.trim().toUpperCase(), factor: Number(u.factor), ...(u.barcode?.trim() ? { barcode: u.barcode.trim() } : {}), ...(u.price ? { price: Number(u.price) } : {}) }))
  const codes = new Set<string>([it.uom])
  for (const u of clean) {
    if (!unitDef(d, u.uom)) fail(`Unit ${u.uom} is not in the Units list. Add it under Masters › Units first.`)
    if (codes.has(u.uom)) fail(`${u.uom} is listed twice. Each unit once, please.`)
    codes.add(u.uom)
    if (!(u.factor > 1) || !Number.isInteger(u.factor)) fail(`${u.uom} must hold a whole number of ${it.uom}, more than 1 (for example 24).`)
    if (u.price != null && u.price < 0) fail('A price cannot be negative.')
  }
  const had = JSON.stringify((it.uoms ?? []).map(u => [u.uom, u.factor]).sort()), now = JSON.stringify(clean.map(u => [u.uom, u.factor]).sort())
  const turned = had === now ? null : packInverted(it.uom, clean, (a, b) => resolveFactor(d, a, b))
  if (turned) fail(turned.text)
  if (new Set(clean.map(u => u.factor)).size < clean.length) fail('Two units hold the same number of pieces. Give each a different size.')
  for (const x of [buyUom, sellUom]) if (x && !codes.has(x)) fail(`${x} is not one of this item's units.`)
  const next = { uom: it.uom, barcode: it.barcode, uoms: clean, moreBarcodes: it.moreBarcodes }
  settleBarcodes(next)
  const mine = barcodesOf(next).map(b => b.barcode), taken = new Set(d.items.filter(x => x.sku !== sku).flatMap(x => barcodesOf(x).map(b => b.barcode)))
  const twice = mine.find((b, i) => taken.has(b) || mine.indexOf(b) !== i)
  if (twice) fail(`Barcode ${twice} is already used.`)
  it.barcode = next.barcode; if (next.moreBarcodes) it.moreBarcodes = next.moreBarcodes
  it.uoms = clean.length ? clean : undefined
  it.buyUom = buyUom && buyUom !== it.uom ? buyUom : undefined
  it.sellUom = sellUom && sellUom !== it.uom ? sellUom : undefined
}

/** "CTN = 10 BOX": how a bigger unit is made of the next smaller one, when it divides evenly. */
export function nestedLabel(it: Item, u: ItemUnit) {
  const smaller = unitsOf(it).filter(x => x.factor < u.factor).sort((a, b) => b.factor - a.factor)
  const inner = smaller.find(x => u.factor % x.factor === 0) ?? unitsOf(it)[0]
  return `${u.uom} = ${u.factor / inner.factor} ${inner.uom}${inner.factor > 1 ? ` (${u.factor} ${it.uom})` : ''}`
}

/** Sample data: bulbs bought by the carton and sold by the box, sockets bought by the carton, sealant by the box. */
export function seedUnits(d: Data) {
  d.units = [...DEFAULT_UNITS]
  for (const c of DEFAULT_COMPOUNDS) addCompoundUnit(d, c)
  const it = (sku: string) => d.items.find(i => i.sku === sku)
  const blb = it('BLB-09')
  if (blb) { blb.uoms = [{ uom: 'BOX', factor: 24, barcode: '100010-24', price: 204 }, { uom: 'CTN', factor: 240, barcode: '100010-240', price: 1944 }]; blb.buyUom = 'CTN'; blb.sellUom = 'BOX' }
  const skt = it('SKT-13A')
  if (skt) { skt.uoms = [{ uom: 'BOX', factor: 20, barcode: `${skt.barcode}-20` }, { uom: 'CTN', factor: 200, barcode: `${skt.barcode}-200` }]; skt.buyUom = 'CTN' }
  const led = it('LED-12')
  if (led) led.uoms = [{ uom: 'BOX', factor: 10 }]
  const sil = it('SIL-300')
  if (sil) { sil.uoms = [{ uom: 'BOX', factor: 24, barcode: `${sil.barcode}-24` }]; sil.buyUom = 'BOX' }
}

/** Rename an item category or group everywhere it is used. */
export function renameItemClass(d: Data, kind: 'category' | 'group', from: string, to: string) {
  const name = to.trim()
  if (!name) fail('Enter the new name.')
  const hit = d.items.filter(i => i[kind] === from)
  if (!hit.length) fail(`No items are in ${from}.`)
  for (const i of hit) i[kind] = name
  return hit.length
}
/** Rename a department or designation on every employee who has it. */
export function renameEmpClass(d: Data, kind: 'department' | 'designation', from: string, to: string) {
  const name = to.trim()
  if (!name) fail('Enter the new name.')
  const hit = d.employees.filter(e => e[kind] === from)
  if (!hit.length) fail(`No employees have ${from}.`)
  for (const e of hit) e[kind] = name
  return hit.length
}
