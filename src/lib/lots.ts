/* The batches a line of goods comes into stock with (27 Dec). One line can come in several batches, each with its own
 * quantity and dates (client: "of 500, 200 are one batch, 100 another and the rest a third, each with its own expiry"). */
import { tf } from './i18n'
import { fmtQty } from './util'
import { badQty, packText, qtyInPacks } from './units'
import type { Data, Item } from './types'

/** One batch. qty is as typed; left out, the batch takes what the others leave. */
export interface LotPart { batch: string; mfg?: string; expiry?: string; qty?: string }
/** The batch a line comes in with, and the others when it came in several. */
export interface Lot extends LotPart { more?: LotPart[] }
/** A batch as a posted document's line gives it. */
export interface SavedLot { batchNo: string; qty?: string | number; expiryDate?: string | null }
/** A line coming into stock, with its batch if one was typed. */
export interface LotLine { sku: string; qty: number; lot?: Lot; /** the document it is on, where several are received together */ on?: string }

const r4 = (n: number) => Math.round(n * 10000) / 10000
export const partsOf = ({ more, ...first }: Lot): LotPart[] => [first, ...(more ?? [])]
const typed = (p: LotPart) => p.qty !== undefined && p.qty !== ''

/** How many of each batch came: the line's whole quantity for one batch; for several, what was typed, the last one left open taking the rest. */
export function lotQtys(lot: Lot, qty: number): number[] {
  const parts = partsOf(lot)
  if (parts.length === 1) return [qty]
  const rest = r4(Math.max(0, qty - parts.reduce((s, p) => s + (typed(p) ? Number(p.qty) || 0 : 0), 0)))
  const open = parts.findLastIndex(p => !typed(p))
  return parts.map((p, i) => typed(p) ? Number(p.qty) || 0 : i === open ? rest : 0)
}

/** One more batch on the line: what the others hold so far is kept, and the new one takes the rest. */
export function addLot(lot: Lot | undefined, qty: number): Lot {
  const from = lot ?? { batch: '' }, held = lotQtys(from, qty)
  const [first, ...more] = partsOf(from).map((p, i) => ({ ...p, qty: String(held[i]) }))
  return { ...first!, more: [...more, { batch: '' }] }
}
/** A batch taken off the line: the last one left takes its quantity. */
export function dropLot(lot: Lot, at: number): Lot {
  const left = partsOf(lot).filter((_p, i) => i !== at)
  const [first, ...more] = left.map((p, i) => { if (i < left.length - 1) return p; const { qty: _q, ...x } = p; return x })
  return { ...first!, ...(more.length ? { more } : {}) }
}

/** Whether the server asks for a batch when this item comes in: tracked by batch, with tracking on for the company. */
export const takesBatch = (data: Data, it: Item | undefined): boolean => !!it?.batchTracked && data.company.batchTracking !== false

/** What the lines coming in still need before they can be saved, in words, or '' when nothing is missing. */
export function lotGap(data: Data, items: ReadonlyMap<string, Item>, lines: LotLine[]): string {
  for (const l of lines) {
    const it = items.get(l.sku)
    if (!(l.qty > 0) || !takesBatch(data, it)) continue
    const sku = l.on ? tf('{sku} on {no}', { sku: l.sku, no: l.on }) : l.sku
    const parts = partsOf(l.lot ?? { batch: '' }), qtys = lotQtys(l.lot ?? { batch: '' }, l.qty), seen = new Set<string>()
    if (parts.length === 1 && !parts[0]!.batch?.trim()) return tf(!it!.hasExpiry || parts[0]!.expiry ? '{sku} is tracked by batch: enter its batch number.' : '{sku} is tracked by batch: enter its batch number and expiry date.', { sku })
    for (const [i, p] of parts.entries()) {
      const no = p.batch?.trim().toUpperCase()
      if (!no) return tf('{sku}: enter the number of batch {n}, or remove it.', { sku, n: i + 1 })
      if (seen.has(no)) return tf('{sku}: batch {no} is entered twice.', { sku, no })
      seen.add(no)
      if (it!.hasExpiry && !p.expiry) return parts.length === 1 ? tf('{sku}: enter the expiry date of its batch.', { sku }) : tf('{sku}: enter the expiry date of batch {no}.', { sku, no })
      if (it!.hasExpiry && p.mfg && p.expiry! <= p.mfg) return tf('{sku}: the expiry date must be after the made-on date.', { sku })
    }
    if (parts.length === 1) continue
    const odd = parts.findIndex(p => badQty(p.qty))
    if (odd >= 0) return tf('{sku}: the quantity of batch {no} cannot be read. Write it like {eg}.', { sku, no: parts[odd]!.batch.trim().toUpperCase(), eg: packText(it, Math.max(...(it!.uoms ?? []).map(u => u.factor), 1) + 5) })
    const sum = r4(qtys.reduce((s, n) => s + n, 0))
    if (sum !== r4(l.qty)) return tf(sum > l.qty ? '{sku}: the batches add up to {a}, more than the {b} coming in.' : '{sku}: the batches add up to {a} of {b}.', { sku, a: qtyInPacks(it, sum), b: qtyInPacks(it, l.qty) })
    const none = qtys.findIndex(n => !(n > 0))
    if (none >= 0) return tf('{sku}: enter how many came in batch {no}.', { sku, no: parts[none]!.batch.trim().toUpperCase() })
  }
  return ''
}

/** "Batch B-1, expires 12 Jan 2027", with how many (in the item's packs, where it has them) when the line came in several batches: a saved draft's and a receipt's lines. */
export const lotSaid = (b: { batchNo?: string; expiryDate?: string | null; qty?: string | number }, day: (d: string) => string, several = false, it?: Item) => {
  if (!b.batchNo) return ''
  const said = b.expiryDate ? tf('Batch {no}, expires {date}', { no: b.batchNo, date: day(b.expiryDate) }) : tf('Batch {no}', { no: b.batchNo })
  return several && b.qty !== undefined ? `${said} × ${it ? qtyInPacks(it, Number(b.qty)) : fmtQty(Number(b.qty))}` : said
}

/** Nearest expiry on top; a batch without a date comes last. */
export const nearestExpiry = <T extends { expiryDate?: string | null }>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'))
