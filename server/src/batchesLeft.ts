import { Decimal } from 'decimal.js'
import { D } from './money.js'

/*
 * Which purchases an item's stock is left from (client, 26 Dec: the item dropdown shows each purchase's quantity and cost).
 * The books keep a moving average, or FIFO layers without their warehouse, so it is worked out from the item's own stock
 * moves, warehouse by warehouse, in the order they were posted: goods that come in make a lot, goods that go out take the
 * oldest lot first (their own batch when they carry a batch number), a transfer takes its lots along, and goods a customer
 * returns go back to the lots they left. Nothing is posted or stored.
 */
export interface MoveRow { id: number; date: string; wh: string; kind: string; qtyIn: string; qtyOut: string; unitCost: string; docType: string; docId: string; docNo: string; partyId: string | null; batchNo: string | null }
/** A purchase, an opening stock or other goods in: what is left of it in one warehouse. */
export interface Lot { key: string; kind: string; date: string; docType: string; docId: string; docNo: string; unitCost: Decimal; batchNo: string | null; partyId: string | null; seq: number; qty: Decimal }

const oldest = (a: Lot, b: Lot) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.seq - b.seq)

export function lotsLeft(moves: MoveRow[]): Map<string, Lot[]> {
  const at = new Map<string, Lot[]>()
  const transit = new Map<string, Lot[]>()
  /** what each issue took, so a return can put it back */
  const issued: { wh: string; partyId: string | null; lots: Lot[] }[] = []
  /** goods delivered before they were received: the next goods in cover them first */
  const owed = new Map<string, Decimal>()
  const here = (wh: string) => at.get(wh) ?? (at.set(wh, []), at.get(wh)!)
  const put = (wh: string, lot: Lot) => {
    const debt = owed.get(wh)
    if (debt?.gt(0)) { const t = Decimal.min(debt, lot.qty); owed.set(wh, debt.minus(t)); lot = { ...lot, qty: lot.qty.minus(t) } }
    if (lot.qty.lte(0)) return
    const same = here(wh).find(l => l.key === lot.key)
    if (same) same.qty = same.qty.plus(lot.qty); else here(wh).push({ ...lot })
  }
  const take = (from: Lot[], qty: Decimal, order: (a: Lot, b: Lot) => number, only: (l: Lot) => boolean = () => true) => {
    const got: Lot[] = []
    for (const l of from.filter(only).sort(order)) {
      if (qty.lte(0)) break
      const t = Decimal.min(l.qty, qty)
      l.qty = l.qty.minus(t); qty = qty.minus(t); got.push({ ...l, qty: t })
    }
    for (let i = from.length - 1; i >= 0; i--) if (from[i]!.qty.lte(0)) from.splice(i, 1)
    return { got, left: qty }
  }
  for (const m of moves) {
    const qin = D(m.qtyIn), out = D(m.qtyOut)
    if (out.gt(0)) {
      const lots = here(m.wh)
      let got: Lot[] = [], left = out
      const from = (order: typeof oldest, only?: (l: Lot) => boolean) => { const r = take(lots, left, order, only); got = [...got, ...r.got]; left = r.left }
      if (m.batchNo) from(oldest, l => l.batchNo === m.batchNo)
      // goods sent back to a supplier are that supplier's, the latest first
      if (m.kind === 'return_out' && m.partyId) from((a, b) => oldest(b, a), l => l.partyId === m.partyId)
      from(oldest)
      if (left.gt(0)) owed.set(m.wh, (owed.get(m.wh) ?? D(0)).plus(left))
      if (m.kind === 'transfer_out') transit.set(m.docId, [...(transit.get(m.docId) ?? []), ...got])
      else if (m.kind === 'issue') issued.push({ wh: m.wh, partyId: m.partyId, lots: got })
      continue
    }
    if (qin.lte(0)) continue
    let left = qin
    if (m.kind === 'transfer_in') {
      const way = transit.get(m.docId) ?? []
      const r = take(way, left, oldest, m.batchNo ? l => l.batchNo === m.batchNo : undefined)
      r.got.forEach(l => put(m.wh, l)); left = r.left
    } else if (m.kind === 'return_in') {
      for (let i = issued.length - 1; i >= 0 && left.gt(0); i--) {
        const x = issued[i]!
        if (x.partyId !== m.partyId) continue
        const r = take(x.lots, left, (a, b) => oldest(b, a), m.batchNo ? l => l.batchNo === m.batchNo : undefined)
        r.got.forEach(l => put(m.wh, l)); left = r.left
      }
    }
    if (left.gt(0)) put(m.wh, { key: `${m.docId}|${D(m.unitCost).toFixed(4)}|${m.batchNo ?? ''}`, kind: m.kind, date: m.date, docType: m.docType, docId: m.docId, docNo: m.docNo, unitCost: D(m.unitCost), batchNo: m.batchNo, partyId: m.partyId, seq: m.id, qty: left })
  }
  return at
}
