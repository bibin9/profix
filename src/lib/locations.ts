/* Deactivating, reactivating and deleting branches and warehouses.
 * A location that was ever used stays on its old documents and in reports, so it is deactivated, never deleted:
 * it drops out of the pickers on new documents. Delete is only for a location nothing refers to. */
import type { Data } from './types'
import { fail } from './engine'
import { audit } from './approvals'
import { round2 } from './util'

/** Something that stops a location being deactivated, with the document to open to clear it. */
export interface LocationBlocker { label: string; open?: { kind: string; id: string } }

const whName = (d: Data, id: string) => d.warehouses.find(w => w.id === id)?.name ?? id

/** A warehouse new documents may use: itself and its branch active. */
export function isLiveWarehouse(d: Data, id: string): boolean {
  const w = d.warehouses.find(x => x.id === id)
  return !!w && !w.inactive && !d.branches.find(b => b.id === w.branchId)?.inactive
}
export const isLiveBranch = (d: Data, id: string) => { const b = d.branches.find(x => x.id === id); return !!b && !b.inactive }
/** Warehouses for a picker on a new document. keep: the value already chosen, kept so an older document still shows it. */
export const liveWarehouses = (d: Data, keep?: string) => d.warehouses.filter(w => w.id === keep || isLiveWarehouse(d, w.id))
export const liveBranches = (d: Data, keep?: string) => d.branches.filter(b => b.id === keep || !b.inactive)
/** First warehouse a new document defaults to. */
export const firstLiveWarehouse = (d: Data, pred: (w: Data['warehouses'][number]) => boolean = () => true) => d.warehouses.find(w => isLiveWarehouse(d, w.id) && pred(w))

/** Stock on hand in a warehouse, by item, from the stock ledger. */
export function stockIn(d: Data, wh: string): { sku: string; qty: number }[] {
  const by = new Map<string, number>()
  for (const m of d.movements) if (m.wh === wh) by.set(m.sku, (by.get(m.sku) ?? 0) + m.qty)
  return [...by].map(([sku, qty]) => ({ sku, qty: round2(qty) })).filter(x => Math.abs(x.qty) > 1e-9)
}

export function warehouseBlockers(d: Data, id: string): LocationBlocker[] {
  const out: LocationBlocker[] = []
  const stock = stockIn(d, id)
  if (stock.length) out.push({ label: `Stock on hand: ${stock.slice(0, 5).map(s => `${s.qty} × ${s.sku}`).join(', ')}${stock.length > 5 ? ` and ${stock.length - 5} more items` : ''}. Transfer it out or count it to zero first.` })
  for (const t of d.transfers) if ((t.fromWh === id || t.toWh === id) && t.status !== 'Received') out.push({ label: `Transfer ${t.no} is ${t.status.toLowerCase()}`, open: { kind: 'transfer', id: t.id } })
  for (const p of d.pos) if (p.wh === id && p.status !== 'Received') out.push({ label: `Purchase order ${p.no} is ${p.status.toLowerCase()}`, open: { kind: 'po', id: p.id } })
  for (const s of d.salesOrders) if (s.wh === id && ['Confirmed', 'Partly delivered', 'On credit hold'].includes(s.status)) out.push({ label: `Sales order ${s.no} is ${s.status.toLowerCase()}`, open: { kind: 'so', id: s.id } })
  for (const q of d.quotations) if (q.wh === id && (['Draft', 'Awaiting approval', 'Sent'].includes(q.status) || (q.status === 'Accepted' && !q.soId))) out.push({ label: `Quotation ${q.no} is ${q.status.toLowerCase()}`, open: { kind: 'quote', id: q.id } })
  for (const e of d.enquiries) if (e.wh === id && e.status === 'Open') out.push({ label: `Enquiry ${e.no} is open`, open: { kind: 'enquiry', id: e.id } })
  for (const m of d.materialRequests) if (m.wh === id && ['Awaiting approval', 'Approved', 'Partly fulfilled'].includes(m.status)) out.push({ label: `Material request ${m.no} is ${m.status.toLowerCase()}`, open: { kind: 'mr', id: m.id } })
  for (const r of d.rfqs) if (r.wh === id && r.status === 'Open') out.push({ label: `Request for quotes ${r.no} is open`, open: { kind: 'rfq', id: r.id } })
  for (const w of d.workOrders ?? []) if ((w.wh === id || w.fgWh === id) && ['Not started', 'In process'].includes(w.status)) out.push({ label: `Work order ${w.no} is ${w.status.toLowerCase()}`, open: { kind: 'wo', id: w.id } })
  for (const x of d.deals) if (x.wh === id && x.stage !== 'Won' && x.stage !== 'Lost') out.push({ label: `Deal ${x.no} is at ${x.stage}`, open: { kind: 'deal', id: x.id } })
  for (const p of d.pickLists ?? []) if (p.wh === id && (p.status === 'Open' || p.status === 'Picked')) out.push({ label: `Pick list ${p.no} is ${p.status.toLowerCase()}` })
  for (const o of d.subcontractOrders ?? []) if ((o.wh === id || o.subWh === id) && ['To send', 'At subcontractor', 'Partly received'].includes(o.status)) out.push({ label: `Subcontract order ${o.no} is ${o.status.toLowerCase()}` })
  for (const t of d.posTerminals ?? []) if (t.wh === id) out.push({ label: `POS till ${t.name} sells from it` })
  if (d.webShop?.warehouse === id) out.push({ label: 'The web shop sells from it' })
  return out
}

export function branchBlockers(d: Data, id: string): LocationBlocker[] {
  const out: LocationBlocker[] = []
  for (const w of d.warehouses) if (w.branchId === id && !w.inactive) out.push({ label: `Warehouse ${w.name} is still active. Deactivate it first.` })
  for (const u of d.users) if (u.active && Array.isArray(u.branches) && u.branches.length && u.branches.every(b => b === id)) out.push({ label: `User ${u.name} works only in this branch. Give them another branch first.` })
  for (const e of d.employees) if (e.branchId === id && e.status !== 'Left') out.push({ label: `Employee ${e.name} is on this branch`, open: { kind: 'employee', id: e.id } })
  for (const p of d.projects ?? []) if (p.branchId === id && (p.status === 'Open' || p.status === 'On hold')) out.push({ label: `Project ${p.no} is ${p.status.toLowerCase()}`, open: { kind: 'project', id: p.id } })
  return out
}

/** Whether anything at all refers to the location: any document, entry, setting or user. Deleting is allowed only then. */
function referenced(d: Data, id: string, skip: string[]): boolean {
  const needle = JSON.stringify(id)
  for (const [k, v] of Object.entries(d)) {
    if (skip.includes(k) || v == null || typeof v !== 'object') continue
    if (JSON.stringify(v).includes(needle)) return true
  }
  return false
}
export const warehouseNeverUsed = (d: Data, id: string) => !referenced(d, id, ['warehouses', 'audit'])
export const branchNeverUsed = (d: Data, id: string) => !referenced(d, id, ['branches', 'audit'])

const findWh = (d: Data, id: string) => d.warehouses.find(w => w.id === id) ?? fail('Warehouse not found.')
const findBr = (d: Data, id: string) => d.branches.find(b => b.id === id) ?? fail('Branch not found.')
const why = (bs: LocationBlocker[]) => bs.map(b => b.label).join('; ')

export function deactivateWarehouse(d: Data, id: string, by: string) {
  const w = findWh(d, id)
  if (w.inactive) fail(`${w.name} is already inactive.`)
  const bs = warehouseBlockers(d, id)
  if (bs.length) fail(`${w.name} can't be deactivated yet: ${why(bs)}.`)
  w.inactive = true
  audit(d, by, w.id, w.code, 'Deactivated warehouse', w.name)
}
export function reactivateWarehouse(d: Data, id: string, by: string) {
  const w = findWh(d, id)
  if (!w.inactive) fail(`${w.name} is already active.`)
  if (!isLiveBranch(d, w.branchId)) fail(`Its branch ${d.branches.find(b => b.id === w.branchId)?.name ?? ''} is inactive. Reactivate the branch first.`)
  delete w.inactive
  audit(d, by, w.id, w.code, 'Reactivated warehouse', w.name)
}
export function deleteWarehouse(d: Data, id: string, by: string) {
  const w = findWh(d, id)
  if (!warehouseNeverUsed(d, id)) fail(`${w.name} has been used, so it can't be deleted. Deactivate it instead.`)
  d.warehouses = d.warehouses.filter(x => x.id !== id)
  audit(d, by, w.id, w.code, 'Deleted warehouse', w.name)
}
export function deactivateBranch(d: Data, id: string, by: string) {
  const b = findBr(d, id)
  if (b.inactive) fail(`${b.name} is already inactive.`)
  if (d.branches.filter(x => !x.inactive).length <= 1) fail('This is your only active branch. Keep at least one.')
  const bs = branchBlockers(d, id)
  if (bs.length) fail(`${b.name} can't be deactivated yet: ${why(bs)}.`)
  b.inactive = true
  audit(d, by, b.id, b.code, 'Deactivated branch', b.name)
}
export function reactivateBranch(d: Data, id: string, by: string) {
  const b = findBr(d, id)
  if (!b.inactive) fail(`${b.name} is already active.`)
  delete b.inactive
  audit(d, by, b.id, b.code, 'Reactivated branch', b.name)
}
export function deleteBranch(d: Data, id: string, by: string) {
  const b = findBr(d, id)
  if (d.branches.length <= 1) fail('This is your only branch. Keep at least one.')
  if (!branchNeverUsed(d, id)) fail(`${b.name} has been used, so it can't be deleted. Deactivate it instead.`)
  d.branches = d.branches.filter(x => x.id !== id)
  audit(d, by, b.id, b.code, 'Deleted branch', b.name)
}
/** Name for a warehouse in messages, marked when inactive. */
export const whLabel = (d: Data, id: string) => `${whName(d, id)}${d.warehouses.find(w => w.id === id)?.inactive ? ' (inactive)' : ''}`
