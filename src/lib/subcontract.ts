/* Subcontracting (manufacturing): an outside workshop makes or finishes goods from our materials. We send the
   components to them (they stay our stock, in a warehouse named after the subcontractor), they send back the finished
   item, and they bill only for their work. The finished goods cost the materials used plus the service charge. Ideas
   follow ERPNext's Subcontracting Order and Subcontracting Receipt; the code is our own. */
import type { Data, Warehouse } from './types'
import { PostingError, assertVatOpen, balance, buildIndex, nextNo, post, reservedQty, avgCostAsOf } from './engine'
import { createExpenseBill, ACC } from './accounting'
import { audit } from './approvals'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/** Saved as a draft and submitted (PROfixs save concept); nothing is sent on a draft. */
export type SCOStatus = 'Draft' | 'To send' | 'At subcontractor' | 'Partly received' | 'Received' | 'Cancelled'
export interface SCReceipt { id: string; no: string; date: string; qty: number; material: number; service: number; unitCost: number; billId?: string; billNo?: string; /** Server books: this role does not see what stock costs */ noCost?: true }
export interface SubcontractOrder {
  id: string; no: string; date: string; expected: string; supplierId: string; bomId: string; sku: string; qty: number
  /** Subcontractor's charge per finished unit, before VAT. */
  rate: number
  /** Our warehouse: materials go out from here and finished goods come back here. */
  wh: string; subWh?: string; status: SCOStatus; by: string
  sent: { sku: string; qty: number }[]; receipts: SCReceipt[]
  /** Server books: the steps this user may take now, and the components as the server counts them. */
  srv?: { actions: string[]; version: number; supplier: string; needs: ScoNeed[] }
}
export interface ScoNeed { sku: string; need: number; sent: number; left: number; here: number; there: number }

export const scos = (d: Data) => d.subcontractOrders ?? []
const sco = (d: Data, id: string) => scos(d).find(x => x.id === id) ?? fail('Subcontract order not found.')
const bomOf = (d: Data, o: SubcontractOrder) => (d.boms ?? []).find(b => b.id === o.bomId) ?? fail('Bill of materials not found.')
export const receivedQty = (o: SubcontractOrder) => o.receipts.reduce((s, r) => s + r.qty, 0)
/** Components needed for a number of finished units. */
export function needsFor(d: Data, o: SubcontractOrder, qty = o.qty) {
  const b = bomOf(d, o)
  return b.lines.map(l => ({ sku: l.sku, qty: Math.ceil(l.qty * qty / b.qty - 1e-9) }))
}
/** Components still to send: the full order less what has gone already. */
export function toSend(d: Data, o: SubcontractOrder) {
  return needsFor(d, o).map(n => ({ sku: n.sku, qty: Math.max(0, n.qty - (o.sent.find(s => s.sku === n.sku)?.qty ?? 0)) })).filter(n => n.qty > 0)
}

/** Each component of an order: needed, sent, still to send, free here and held by the subcontractor for it. */
export const scoNeeds = (d: Data, o: SubcontractOrder): ScoNeed[] => o.srv?.needs ?? needsFor(d, o).map(n => ({ sku: n.sku, need: n.qty, sent: o.sent.find(s => s.sku === n.sku)?.qty ?? 0, left: o.status === 'Cancelled' || o.status === 'Received' ? 0 : toSend(d, o).find(s => s.sku === n.sku)?.qty ?? 0,
  here: Math.max(0, balance(d, n.sku, o.wh) - reservedQty(d, n.sku, o.wh)), there: o.subWh ? Math.max(0, balance(d, n.sku, o.subWh)) : 0 }))
/** The steps open on an order now: a button shows only when its step is the valid next one. */
export function scoActions(d: Data, o: SubcontractOrder): string[] {
  if (o.srv) return o.srv.actions
  if (o.status === 'Draft') return ['edit', 'submit']
  const bill = o.receipts.some(r => !r.billId) ? ['bill'] : []
  if (o.status === 'To send') return [...(scoNeeds(d, o).every(n => n.here >= n.left) ? ['send'] : []), 'cancel']
  return o.status === 'At subcontractor' || o.status === 'Partly received' ? ['receive', 'close', ...bill] : bill
}

/** The subcontractor's warehouse: our stock held at their premises. Made the first time materials go to them. */
export function subWarehouse(d: Data, supplierId: string, branchId: string): Warehouse {
  const s = d.suppliers.find(x => x.id === supplierId) ?? fail('Choose the subcontractor.')
  const existing = d.warehouses.find(w => w.subcontractor === supplierId)
  if (existing) return existing
  const w: Warehouse = { id: `WH-SUB-${s.code.replace(/\W/g, '')}`, code: `SUB-${s.code.replace(/\W/g, '')}`, name: `At ${s.name} (subcontractor)`, branchId, subcontractor: supplierId }
  d.warehouses.push(w)
  return w
}

export function createSubcontractOrder(d: Data, p: { supplierId: string; bomId: string; qty: number; rate: number; wh: string; expected?: string; date?: string; draft?: boolean }, by: string): SubcontractOrder {
  if (!d.suppliers.some(s => s.id === p.supplierId)) fail('Choose the subcontractor.')
  const b = (d.boms ?? []).find(x => x.id === p.bomId && x.active) ?? fail('Choose an active bill of materials.')
  if (!(p.qty > 0) || !Number.isInteger(p.qty)) fail('Enter a whole quantity to make.')
  if (!(p.rate > 0)) fail("Enter the subcontractor's charge per unit.")
  const wh = d.warehouses.find(w => w.id === p.wh && !w.subcontractor) ?? fail('Choose our warehouse for materials and finished goods.')
  const date = p.date ?? today()
  const o: SubcontractOrder = { id: uid('sco'), no: nextNo(d, 'SCO'), date, expected: p.expected ?? addDays(date, 10), supplierId: p.supplierId, bomId: b.id, sku: b.sku, qty: p.qty, rate: round2(p.rate), wh: wh.id, status: p.draft ? 'Draft' : 'To send', by, sent: [], receipts: [] }
  ;(d.subcontractOrders ??= []).push(o)
  audit(d, by, o.id, o.no, 'Subcontract order created', `${o.qty} × ${o.sku} at AED ${o.rate.toFixed(2)} each`)
  return o
}

/** Change an order that is still a draft. */
export function changeSubcontract(d: Data, id: string, p: { supplierId: string; bomId: string; qty: number; rate: number; wh: string; expected: string }, by: string) {
  const o = sco(d, id)
  if (o.status !== 'Draft') fail(`${o.no} is ${o.status.toLowerCase()}. Only a draft can be changed.`)
  const b = (d.boms ?? []).find(x => x.id === p.bomId && x.active) ?? fail('Choose an active bill of materials.')
  if (!(p.qty > 0) || !Number.isInteger(p.qty)) fail('Enter a whole quantity to make.')
  if (!(p.rate > 0)) fail("Enter the subcontractor's charge per unit.")
  Object.assign(o, { supplierId: p.supplierId, bomId: b.id, sku: b.sku, qty: p.qty, rate: round2(p.rate), wh: p.wh, expected: p.expected })
  audit(d, by, o.id, o.no, 'Draft changed')
}
export function submitSubcontract(d: Data, id: string, by: string) {
  const o = sco(d, id)
  if (o.status !== 'Draft') fail(`${o.no} is already submitted (${o.status.toLowerCase()}).`)
  o.status = 'To send'
  audit(d, by, o.id, o.no, 'Submitted')
}
/** Nothing more comes from them: the components they did not use come back to our store. */
export function closeSubcontract(d: Data, id: string, by: string, date = today()) {
  const o = sco(d, id)
  if (o.status !== 'At subcontractor' && o.status !== 'Partly received') fail(`${o.no} is ${o.status.toLowerCase()}.`)
  const got = receivedQty(o), no = nextNo(d, 'SCT'), sup = d.suppliers.find(s => s.id === o.supplierId)?.name
  for (const n of needsFor(d, o, got)) {
    const back = (o.sent.find(s => s.sku === n.sku)?.qty ?? 0) - n.qty
    if (!(back > 0)) continue
    post(d, { date, sku: n.sku, wh: o.subWh!, qty: -back, kind: 'TRANSFER_OUT', docType: 'SCO', docId: o.id, docNo: o.no, refNo: no, party: `Back from ${sup}` })
    post(d, { date, sku: n.sku, wh: o.wh, qty: back, kind: 'TRANSFER_IN', docType: 'SCO', docId: o.id, docNo: o.no, refNo: no, party: `Back from ${sup}` })
  }
  if (got) o.qty = got
  o.status = got ? 'Received' : 'Cancelled'
  audit(d, by, o.id, o.no, 'Closed', `${got} received`)
}

/** Send the components to the subcontractor: stock moves to their warehouse, still ours and still valued. */
export function sendMaterials(d: Data, id: string, by: string, date = today()) {
  const o = sco(d, id)
  if (o.status === 'Draft') fail(`${o.no} is a draft. Submit it first.`)
  if (o.status === 'Cancelled' || o.status === 'Received') fail(`${o.no} is ${o.status.toLowerCase()}.`)
  const lines = toSend(d, o)
  if (!lines.length) fail('Every component has already been sent.')
  const short = lines.map(l => ({ ...l, free: balance(d, l.sku, o.wh) - reservedQty(d, l.sku, o.wh) })).filter(l => l.free < l.qty)
  if (short.length) fail(`Not enough in stock to send: ${short.map(s => `${s.sku} needs ${s.qty}, ${Math.max(0, s.free)} free`).join('; ')}. Buy or transfer them first.`)
  const sub = subWarehouse(d, o.supplierId, d.warehouses.find(w => w.id === o.wh)!.branchId)
  o.subWh = sub.id
  const no = nextNo(d, 'SCT')
  const sup = d.suppliers.find(s => s.id === o.supplierId)?.name
  for (const l of lines) {
    post(d, { date, sku: l.sku, wh: o.wh, qty: -l.qty, kind: 'TRANSFER_OUT', docType: 'SCO', docId: o.id, docNo: o.no, refNo: no, party: `To ${sup}` })
    post(d, { date, sku: l.sku, wh: sub.id, qty: l.qty, kind: 'TRANSFER_IN', docType: 'SCO', docId: o.id, docNo: o.no, refNo: no, party: `To ${sup}` })
    const s = o.sent.find(x => x.sku === l.sku); if (s) s.qty += l.qty; else o.sent.push({ ...l })
  }
  if (o.status === 'To send') o.status = 'At subcontractor'
  audit(d, by, o.id, o.no, 'Materials sent', `${no}: ${lines.map(l => `${l.qty} × ${l.sku}`).join(', ')}`)
  return no
}

/** The finished goods come back: their components are used up at the subcontractor and the goods arrive at material plus service cost. */
export function receiveFinished(d: Data, id: string, qty: number, by: string, date = today()): SCReceipt {
  const o = sco(d, id)
  if (o.status === 'Draft' || o.status === 'To send') fail('Send the materials first.')
  if (o.status === 'Cancelled' || o.status === 'Received') fail(`${o.no} is ${o.status.toLowerCase()}.`)
  const left = o.qty - receivedQty(o)
  if (!(qty > 0) || !Number.isInteger(qty)) fail('Enter a whole quantity received.')
  if (qty > left) fail(`Only ${left} left to receive on ${o.no}.`)
  assertVatOpen(d, date, 'The receipt')
  const used = needsFor(d, o, receivedQty(o) + qty).map(n => ({ sku: n.sku, qty: n.qty - (needsFor(d, o, receivedQty(o)).find(x => x.sku === n.sku)?.qty ?? 0) }))
  const short = used.filter(u => balance(d, u.sku, o.subWh!) < u.qty)
  if (short.length) fail(`The subcontractor does not hold enough of our materials: ${short.map(s => `${s.qty} × ${s.sku}`).join(', ')}. Send them first.`)
  const idx = buildIndex(d)
  const material = round2(used.reduce((s, u) => s + u.qty * avgCostAsOf(idx, u.sku, date), 0))
  const service = round2(o.rate * qty)
  const unitCost = round2((material + service) / qty)
  const r: SCReceipt = { id: uid('scr'), no: nextNo(d, 'SCR'), date, qty, material, service, unitCost }
  const sup = d.suppliers.find(s => s.id === o.supplierId)?.name
  for (const u of used) if (u.qty) post(d, { date, sku: u.sku, wh: o.subWh!, qty: -u.qty, kind: 'ADJUST_OUT', docType: 'SCO', docId: o.id, docNo: o.no, refNo: r.no, party: `Used by ${sup}` })
  post(d, { date, sku: o.sku, wh: o.wh, qty, kind: 'ADJUST_IN', docType: 'SCO', docId: o.id, docNo: o.no, refNo: r.no, unitCost, party: `Made by ${sup}` })
  o.receipts.push(r)
  o.status = receivedQty(o) >= o.qty ? 'Received' : 'Partly received'
  audit(d, by, o.id, o.no, 'Finished goods received', `${r.no}: ${qty} × ${o.sku} at AED ${unitCost.toFixed(2)} each`)
  return r
}

/** Book the subcontractor's bill for the work received and not yet billed. It clears goods received not invoiced. */
export function billSubcontract(d: Data, id: string, supplierRef: string, by: string, date = today()) {
  const o = sco(d, id)
  const open = o.receipts.filter(r => !r.billId)
  if (!open.length) fail('Everything received is already billed.')
  const net = round2(open.reduce((s, r) => s + r.service, 0))
  const bill = createExpenseBill(d, { supplierId: o.supplierId, supplierRef, account: ACC.grni, net, date, memo: `${o.no} subcontracting: ${open.map(r => `${r.no} ${r.qty} × ${o.sku}`).join(', ')}`, branchId: d.warehouses.find(w => w.id === o.wh)?.branchId })
  for (const r of open) r.billId = bill.id
  audit(d, by, o.id, o.no, 'Billed', `${bill.no} AED ${bill.total.toFixed(2)}`)
  return bill
}

export function cancelSubcontract(d: Data, id: string, by: string) {
  const o = sco(d, id)
  if (o.sent.length) fail(`Materials have gone to the subcontractor on ${o.no}. Receive what was made instead.`)
  o.status = 'Cancelled'
  audit(d, by, o.id, o.no, 'Cancelled')
}

/** Seed: a panel-wiring workshop and one order waiting for materials to be sent. No stock moves, so other industries see nothing new. */
export function seedSubcontracting(d: Data, T: string) {
  if (!d.suppliers.some(s => s.id === 's-scw1')) d.suppliers.push({ id: 's-scw1', code: 'S-SCW1', name: 'Al Noor Panel Wiring Workshop', contact: 'Faisal Noor', phone: '+971 6 555 0190', email: 'jobs@alnoorpanels.example', city: 'Sharjah', trn: '100190482700003', creditDays: 30 })
  const b = (d.boms ?? []).find(x => x.sku === 'DBA-12' && x.isDefault)
  if (b) createSubcontractOrder(d, { supplierId: 's-scw1', bomId: b.id, qty: 4, rate: 95, wh: 'WH-DXB-MAIN', date: addDays(T, -1), expected: addDays(T, 9) }, 'u3')
}
