/* Pick lists: gather the goods for several sales orders in one walk round the warehouse. Lines are merged by item,
   sorted by shelf location, and the batch to take is suggested first-expiry-first. Short picks are taken off the latest
   orders first. Delivering the pick list delivers and invoices each order. Ideas follow ERPNext's Pick List; the code
   is our own. */
import type { Data, Item, SalesOrder } from './types'
import { PostingError, balance, buildIndex, deliverSO, nextNo, reservedQty, soOutstanding } from './engine'
import { tracking } from './stock'
import { wfStatus } from './customize'
import { audit } from './approvals'
import { today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export type PickStatus = 'Open' | 'Picked' | 'Delivered' | 'Cancelled'
export interface PickLine { sku: string; bin: string; batch?: string; qty: number; picked?: number; orders: { soId: string; qty: number }[]; short: number }
export interface PickList {
  id: string; no: string; date: string; wh: string; soIds: string[]; status: PickStatus; picker?: string; by: string
  lines: PickLine[]; pickedOn?: string; deliveredOn?: string; invoiceIds?: string[]
}

const CAT_AISLE: Record<string, string> = { Lighting: 'A', 'Cables & Wiring': 'B', Switchgear: 'C', Accessories: 'D' }
/** Shelf location of an item: aisle by category, then rack and level. The same layout in every warehouse (demo). */
export function binOf(d: Data, sku: string) {
  const it: Item | undefined = d.items.find(i => i.sku === sku)
  if (it?.bin) return it.bin
  const aisle = CAT_AISLE[it?.category ?? ''] ?? 'E'
  const same = d.items.filter(i => i.category === it?.category)
  const n = Math.max(0, same.findIndex(i => i.sku === sku))
  return `${aisle}-${String(Math.floor(n / 3) + 1).padStart(2, '0')}-${(n % 3) + 1}`
}

const pickable = (so: SalesOrder) => so.status === 'Confirmed' || so.status === 'Partly delivered'
/** An order still going through an approval workflow cannot be delivered, so it is not picked yet. */
const wfOpen = (d: Data, so: SalesOrder) => { const s = wfStatus(d, 'so', so.id); return !!s && !s.done }
export const awaitingApproval = (d: Data, wh: string) => d.salesOrders.filter(s => s.wh === wh && pickable(s) && wfOpen(d, s) && soOutstanding(s).length)
const openLists = (d: Data) => (d.pickLists ?? []).filter(p => p.status === 'Open' || p.status === 'Picked')
/** Sales orders in a warehouse with goods still to deliver that are not already on an open pick list. */
export function readyToPick(d: Data, wh: string) {
  const taken = new Set(openLists(d).flatMap(p => p.soIds))
  return d.salesOrders.filter(s => s.wh === wh && pickable(s) && !wfOpen(d, s) && !taken.has(s.id) && soOutstanding(s).length).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}

/** One pick list for several orders. Stock is shared out oldest order first; what cannot be covered shows as short. */
export function createPickList(d: Data, p: { wh: string; soIds: string[]; picker?: string; date?: string }, by: string): PickList {
  if (!p.soIds.length) fail('Tick at least one sales order to pick.')
  const ready = new Set(readyToPick(d, p.wh).map(s => s.id))
  const sos = p.soIds.map(id => d.salesOrders.find(s => s.id === id) ?? fail('Sales order not found.')).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  for (const so of sos) {
    if (so.wh !== p.wh) fail(`${so.no} ships from another warehouse.`)
    if (so.status === 'On credit hold') fail(`${so.no} is on credit hold. Finance must release it before picking.`)
    if (!ready.has(so.id)) fail(`${so.no} has nothing left to pick or is already on an open pick list.`)
  }
  const left = new Map<string, number>()
  const lines = new Map<string, PickLine>()
  for (const so of sos) for (const l of soOutstanding(so)) {
    // free stock: on hand less what orders outside this pick list have reserved
    if (!left.has(l.sku)) {
      const mine = sos.reduce((s, x) => s + (soOutstanding(x).find(y => y.sku === l.sku)?.qty ?? 0), 0)
      left.set(l.sku, Math.max(0, balance(d, l.sku, p.wh) - reservedQty(d, l.sku, p.wh) + mine))
    }
    const take = Math.min(l.qty, left.get(l.sku)!)
    left.set(l.sku, left.get(l.sku)! - take)
    const pl = lines.get(l.sku) ?? { sku: l.sku, bin: binOf(d, l.sku), qty: 0, orders: [], short: 0 }
    pl.qty += take; pl.short += l.qty - take
    pl.orders.push({ soId: so.id, qty: take })
    lines.set(l.sku, pl)
  }
  if (![...lines.values()].some(l => l.qty > 0)) fail('None of these orders can be picked: nothing is in stock.')
  // first-expiry-first: suggest the batch that expires soonest
  const lots = tracking(buildIndex(d)).lots.filter(l => l.wh === p.wh && l.qty > 0)
  for (const l of lines.values()) {
    const lot = lots.filter(x => x.sku === l.sku).sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999') || a.received.localeCompare(b.received))[0]
    if (lot) l.batch = lot.batch
  }
  const pl: PickList = { id: uid('pick'), no: nextNo(d, 'PL'), date: p.date ?? today(), wh: p.wh, soIds: sos.map(s => s.id), status: 'Open', picker: p.picker, by,
    lines: [...lines.values()].sort((a, b) => a.bin.localeCompare(b.bin)) }
  ;(d.pickLists ??= []).push(pl)
  audit(d, by, pl.id, pl.no, 'Pick list created', `${sos.map(s => s.no).join(', ')} · ${pl.lines.length} lines`)
  return pl
}

/** Record what was actually picked. A short pick is taken off the latest orders first. */
export function confirmPicked(d: Data, id: string, picked: Record<string, number>, by: string, date = today()) {
  const pl = (d.pickLists ?? []).find(x => x.id === id) ?? fail('Pick list not found.')
  if (pl.status !== 'Open') fail(`${pl.no} is already ${pl.status.toLowerCase()}.`)
  for (const l of pl.lines) {
    const q = picked[l.sku] ?? l.qty
    if (!Number.isInteger(q) || q < 0) fail(`Enter the quantity picked for ${l.sku} as a whole number.`)
    if (q > l.qty) fail(`Picked ${q} of ${l.sku}, but only ${l.qty} was on the list.`)
    l.picked = q
    let cut = l.qty - q
    for (const o of [...l.orders].reverse()) { const c = Math.min(cut, o.qty); o.qty -= c; cut -= c }
  }
  if (!pl.lines.some(l => (l.picked ?? 0) > 0)) fail('Nothing was picked. Cancel the pick list instead.')
  pl.status = 'Picked'; pl.pickedOn = date
  audit(d, by, pl.id, pl.no, 'Picked', pl.lines.filter(l => l.picked! < l.qty).map(l => `${l.sku} short ${l.qty - l.picked!}`).join(', ') || 'All picked')
}

/** Deliver what was picked: each order gets its own delivery note and tax invoice. */
export function deliverPickList(d: Data, id: string, by: string, date = today()) {
  const pl = (d.pickLists ?? []).find(x => x.id === id) ?? fail('Pick list not found.')
  if (pl.status === 'Open') fail('Confirm what was picked first.')
  if (pl.status !== 'Picked') fail(`${pl.no} is already ${pl.status.toLowerCase()}.`)
  pl.invoiceIds = []
  for (const soId of pl.soIds) {
    const lines = pl.lines.map(l => ({ sku: l.sku, qty: l.orders.find(o => o.soId === soId)?.qty ?? 0 })).filter(l => l.qty > 0)
    if (lines.length) pl.invoiceIds.push(deliverSO(d, soId, date, lines).id)
  }
  pl.status = 'Delivered'; pl.deliveredOn = date
  audit(d, by, pl.id, pl.no, 'Delivered', `${pl.invoiceIds.length} invoice(s)`)
  return pl.invoiceIds
}

export function cancelPickList(d: Data, id: string, by: string) {
  const pl = (d.pickLists ?? []).find(x => x.id === id) ?? fail('Pick list not found.')
  if (pl.status === 'Delivered') fail(`${pl.no} is delivered and cannot be cancelled.`)
  pl.status = 'Cancelled'
  audit(d, by, pl.id, pl.no, 'Cancelled')
}
