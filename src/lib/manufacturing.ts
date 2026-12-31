/* Manufacturing and assembly: bills of materials with operations, work orders that check materials, request what is
   short, consume components and receive finished goods at cost. Concepts follow ERPNext's BOM, Work Order and
   Stock Entry (Manufacture); the code is our own. */
import type { BOM, Data, WorkOrder } from './types'
import { PostingError, assertVatOpen, balance, notBelowZero, buildIndex, nextNo, post, reservedQty, avgCostAsOf, type Index } from './engine'
import { createMR } from './buying'
import { audit } from './approvals'
import { addDays, round2, today, uid } from './util'

export const MFG_ACC = { absorbed: '5200', variance: '5210' } as const
const fail = (m: string): never => { throw new PostingError(m) }

export const opsCostPerUnit = (b: BOM) => round2(b.operations.reduce((s, o) => s + (o.minutes / 60) * o.ratePerHour, 0) / b.qty)
export const opsMinutes = (b: BOM) => b.operations.reduce((s, o) => s + o.minutes, 0)
/** Material and operations cost of one finished unit at today's average costs. */
export function bomCost(idx: Index, b: BOM, asOf = today()) {
  const lines = b.lines.map(l => { const c = l.cost ?? (b.noCost ? 0 : avgCostAsOf(idx, l.sku, asOf)); return { ...l, unit: c, cost: round2(c * l.qty / b.qty) } })
  const materials = round2(lines.reduce((s, l) => s + l.cost, 0)), ops = opsCostPerUnit(b)
  return { lines, materials, ops, unit: round2(materials + ops) }
}
export function addBOM(d: Data, p: { sku: string; qty: number; lines: { sku: string; qty: number }[]; operations: { name: string; minutes: number; ratePerHour: number }[] }, by: string): BOM {
  if (!d.items.find(i => i.sku === p.sku)) fail('Choose the item this makes.')
  if (!(p.qty > 0)) fail('Enter how many the recipe makes.')
  const lines = p.lines.filter(l => l.sku && l.qty)
  if (!lines.length) fail('Add at least one component.')
  for (const l of lines) { if (!d.items.find(i => i.sku === l.sku)) fail(`Unknown item ${l.sku}.`); if (l.sku === p.sku) fail('An item cannot be a component of itself.'); if (!(l.qty > 0)) fail(`Enter the quantity of ${l.sku}.`) }
  if (new Set(lines.map(l => l.sku)).size !== lines.length) fail('Each component once, please.')
  for (const o of p.operations) if (!o.name.trim() || o.minutes < 0 || o.ratePerHour < 0) fail('Each operation needs a name, minutes and an hourly rate.')
  const list = d.boms ??= []
  const first = !list.some(b => b.sku === p.sku && b.active)
  const b: BOM = { id: uid('bom'), no: nextNo(d, 'BOM'), sku: p.sku, qty: p.qty, lines, operations: p.operations.filter(o => o.name.trim()), isDefault: first, active: true, createdOn: today() }
  list.push(b)
  audit(d, by, b.id, b.no, 'Bill of materials created', `${p.sku} · ${lines.length} components`)
  return b
}
export function setDefaultBOM(d: Data, id: string, by: string) {
  const b = (d.boms ?? []).find(x => x.id === id) ?? fail('BOM not found.')
  for (const x of d.boms ?? []) if (x.sku === b.sku) x.isDefault = x.id === id
  audit(d, by, b.id, b.no, 'Made default')
}

/** What a work order still needs, against what is free in its warehouse. The server counts its own. */
export function woNeeds(d: Data, wo: WorkOrder, qty = wo.qty - produced(wo)): { sku: string; need: number; free: number; net: number; short: number }[] {
  if (wo.srv) return wo.srv.needs.map(x => ({ ...x, free: notBelowZero(x.net) }))
  const b = (d.boms ?? []).find(x => x.id === wo.bomId)!
  return b.lines.map(l => { const need = Math.ceil(l.qty * qty / b.qty - 1e-9), net = balance(d, l.sku, wo.wh) - reservedQty(d, l.sku, wo.wh)
    return { sku: l.sku, need, free: notBelowZero(net), net, short: Math.max(0, need - net) } })
}
const LIVE: readonly string[] = ['Not started', 'In process']
export const woLive = (wo: WorkOrder) => LIVE.includes(wo.status)
/** The material requests raised for an order. */
export const woRequests = (d: Data, wo: WorkOrder) => wo.srv?.mrs ?? (wo.mrIds ?? []).flatMap(id => { const m = d.materialRequests.find(x => x.id === id); return m ? [{ id, no: m.no, status: m.status as string }] : [] })
const MR_OPEN = ['Draft', 'Awaiting approval', 'Approved', 'Partly fulfilled']
/** What is short and nobody has asked for yet: a request on its way is not raised twice. */
function woAsk(d: Data, wo: WorkOrder, needs = woNeeds(d, wo)) {
  const open = (wo.mrIds ?? []).flatMap(id => d.materialRequests.filter(m => m.id === id && MR_OPEN.includes(m.status)))
  return needs.map(n => ({ sku: n.sku, qty: Math.max(0, n.short - open.flatMap(m => m.lines).filter(l => l.sku === n.sku).reduce((s, l) => s + l.qty, 0)) })).filter(n => n.qty > 0)
}
/** The open orders in turn, the earliest first, each taking its part of the free stock: which still have something to ask for. */
export function planAsk(d: Data): { wo: WorkOrder; ask: { sku: string; qty: number }[] }[] {
  const live = (d.workOrders ?? []).filter(woLive).sort((a, b) => a.planned.localeCompare(b.planned) || a.no.localeCompare(b.no))
  if (live.some(w => w.srv)) return live.filter(w => w.srv!.planAsk).map(wo => ({ wo, ask: [] }))
  const taken = new Map<string, number>()
  return live.map(wo => {
    const needs = woNeeds(d, wo).map(n => { const net = n.net - (taken.get(`${wo.wh}|${n.sku}`) ?? 0); return { ...n, net, short: Math.max(0, n.need - net) } })
    for (const n of needs) taken.set(`${wo.wh}|${n.sku}`, (taken.get(`${wo.wh}|${n.sku}`) ?? 0) + Math.min(n.need, Math.max(0, n.net)))
    return { wo, ask: woAsk(d, wo, needs) }
  }).filter(x => x.ask.length > 0)
}
/** The steps open on a work order now: a button shows only when its step is the valid next one. */
export function woActions(d: Data, wo: WorkOrder): string[] {
  if (wo.srv) return wo.srv.actions
  if (wo.status === 'Draft') return ['edit', 'submit']
  if (!woLive(wo)) return []
  return [...(woAsk(d, wo).length ? ['request'] : []), ...(woNeeds(d, wo, 1).every(n => n.short === 0) ? ['produce'] : []), wo.entries.length ? 'close_short' : 'cancel']
}
/** Whether the materials in the store are enough for so many units. */
export const woEnough = (d: Data, wo: WorkOrder, qty: number) => wo.srv ? qty <= wo.srv.canMake : woNeeds(d, wo, qty).every(n => n.short === 0)
export const produced = (wo: WorkOrder) => wo.entries.reduce((s, e) => s + e.qty, 0)

export function createWorkOrder(d: Data, p: { bomId: string; qty: number; wh: string; fgWh?: string; planned?: string; projectId?: string; draft?: boolean }, by: string): WorkOrder {
  const b = (d.boms ?? []).find(x => x.id === p.bomId && x.active) ?? fail('Choose an active bill of materials.')
  if (!(p.qty > 0) || !Number.isInteger(p.qty)) fail('Enter a whole quantity to make.')
  if (!d.warehouses.find(w => w.id === p.wh)) fail('Choose the warehouse the materials come from.')
  const wo: WorkOrder = { id: uid('wo'), no: nextNo(d, 'WO'), bomId: b.id, sku: b.sku, qty: p.qty, wh: p.wh, fgWh: p.fgWh || p.wh, planned: p.planned ?? today(), status: p.draft ? 'Draft' : 'Not started', entries: [], ...(p.projectId ? { projectId: p.projectId } : {}) }
  d.workOrders = [...(d.workOrders ?? []), wo]
  audit(d, by, wo.id, wo.no, 'Work order created', `${p.qty} × ${b.sku}`)
  return wo
}
/** Change a work order that is still a draft. */
export function changeWorkOrder(d: Data, id: string, p: { bomId: string; qty: number; wh: string; planned: string }, by: string) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (wo.status !== 'Draft') fail(`${wo.no} is ${wo.status.toLowerCase()}. Only a draft can be changed.`)
  const b = (d.boms ?? []).find(x => x.id === p.bomId && x.active) ?? fail('Choose an active bill of materials.')
  if (!(p.qty > 0) || !Number.isInteger(p.qty)) fail('Enter a whole quantity to make.')
  Object.assign(wo, { bomId: b.id, sku: b.sku, qty: p.qty, wh: p.wh, fgWh: p.wh, planned: p.planned })
  audit(d, by, wo.id, wo.no, 'Draft changed', `${p.qty} × ${b.sku}`)
}
export function submitWorkOrder(d: Data, id: string, by: string) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (wo.status !== 'Draft') fail(`${wo.no} is already submitted (${wo.status.toLowerCase()}).`)
  wo.status = 'Not started'
  audit(d, by, wo.id, wo.no, 'Submitted')
}
/** Raise a material request for the components that are short. */
export function requestShortages(d: Data, id: string, by: string, plan?: { sku: string; qty: number }[]) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (!plan && !woNeeds(d, wo).some(n => n.short > 0)) fail('Nothing is short: all materials are in stock.')
  const short = plan ?? woAsk(d, wo)
  if (!short.length) fail('What is short is already requested.')
  const mr = createMR(d, { wh: wo.wh, neededBy: wo.planned > today() ? wo.planned : addDays(today(), 3), purpose: `Materials for ${wo.no} (${wo.qty} × ${wo.sku})`, lines: short }, by)
  wo.mrIds = [...(wo.mrIds ?? []), mr.id]
  audit(d, by, wo.id, wo.no, 'Materials requested', mr.no)
  return mr
}
/** Make some or all of the order: components leave stock, the finished goods arrive at material plus operations cost. */
export function produce(d: Data, id: string, p: { qty: number; date?: string; inspection?: { passed: boolean; note: string } }, by: string) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (wo.status === 'Completed' || wo.status === 'Cancelled') fail(`${wo.no} is ${wo.status.toLowerCase()}.`)
  if (wo.status === 'Draft') fail(`${wo.no} is a draft. Submit it first.`)
  const left = wo.qty - produced(wo)
  if (!(p.qty > 0) || !Number.isInteger(p.qty)) fail('Enter a whole quantity.')
  if (p.qty > left) fail(`Only ${left} left to make on ${wo.no}.`)
  if (p.inspection && !p.inspection.passed) fail(`Quality inspection failed: ${p.inspection.note || 'no note'}. Fix the units before receiving them.`)
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The production entry')
  const b = (d.boms ?? []).find(x => x.id === wo.bomId)!
  const needs = woNeeds(d, wo, p.qty)
  const short = needs.filter(n => n.short > 0)
  if (short.length) fail(`Not enough materials in stock: ${short.map(s => `${s.short} × ${s.sku}`).join(', ')}. Request them first.`)
  const idx = buildIndex(d)
  const mat = needs.reduce((s, n) => s + n.need * avgCostAsOf(idx, n.sku, date), 0)
  const ops = round2(opsCostPerUnit(b) * p.qty)
  const unitCost = round2((mat + ops) / p.qty)
  const e = { id: uid('mfg'), no: nextNo(d, 'MFG'), date, qty: p.qty, unitCost, opsCost: ops, ...(p.inspection ? { inspection: { ...p.inspection, by } } : {}) }
  for (const n of needs) post(d, { date, sku: n.sku, wh: wo.wh, qty: -n.need, kind: 'ADJUST_OUT', docType: 'WO', docId: wo.id, docNo: wo.no, refNo: e.no, party: `Consumed for ${wo.sku}` })
  post(d, { date, sku: wo.sku, wh: wo.fgWh, qty: p.qty, kind: 'ADJUST_IN', docType: 'WO', docId: wo.id, docNo: wo.no, refNo: e.no, unitCost, party: `Made on ${wo.no}` })
  wo.entries.push(e)
  wo.status = produced(wo) >= wo.qty ? 'Completed' : 'In process'
  audit(d, by, wo.id, wo.no, 'Produced', `${p.qty} × ${wo.sku} at AED ${unitCost.toFixed(2)} each`)
  return e
}
export function cancelWorkOrder(d: Data, id: string, by: string) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (wo.entries.length) fail(`${wo.no} has production booked. Close it short instead.`)
  wo.status = 'Cancelled'
  audit(d, by, wo.id, wo.no, 'Work order cancelled')
}
export function closeShort(d: Data, id: string, by: string) {
  const wo = (d.workOrders ?? []).find(x => x.id === id) ?? fail('Work order not found.')
  if (!wo.entries.length) fail('Nothing made yet: cancel it instead.')
  const was = wo.qty; wo.qty = produced(wo); wo.status = 'Completed'
  audit(d, by, wo.id, wo.no, 'Closed short', `${wo.qty} of ${was} made`)
}

/* ---------------- demo data ---------------- */
export function seedManufacturing(d: Data, T: string) {
  d.boms = []; d.workOrders = []
  const add = (sku: string, name: string, cat: string, group: string, cost: number, price: number, barcode: string) => { if (!d.items.find(i => i.sku === sku)) d.items.push({ sku, name, barcode, uom: 'PCS', category: cat, group, cost, price, reorderLevel: 4 }) }
  add('DBA-12', 'Distribution Board 12 Way, wired and tested', 'Switchgear', 'Assembled Boards', 395, 560, '100090')
  add('KIT-SITE', 'Site Lighting Kit (4 floodlights)', 'Lighting', 'Kits', 300, 445, '100091')
  const b1 = addBOM(d, { sku: 'DBA-12', qty: 1, lines: [{ sku: 'DB-12W', qty: 1 }, { sku: 'MCB-32', qty: 8 }, { sku: 'SIL-300', qty: 1 }], operations: [{ name: 'Assemble and wire', minutes: 90, ratePerHour: 60 }, { name: 'Insulation and load test', minutes: 20, ratePerHour: 75 }] }, 'u3')
  const b2 = addBOM(d, { sku: 'KIT-SITE', qty: 1, lines: [{ sku: 'FLD-50', qty: 4 }, { sku: 'EXT-04', qty: 2 }, { sku: 'CND-20', qty: 10 }], operations: [{ name: 'Kit, label and pack', minutes: 15, ratePerHour: 45 }] }, 'u3')
  b1.createdOn = b2.createdOn = '2026-08-01'
  const W = 'WH-DXB-MAIN'
  const w1 = createWorkOrder(d, { bomId: b1.id, qty: 6, wh: W, planned: addDays(T, -16) }, 'u3')
  try { produce(d, w1.id, { qty: 6, date: addDays(T, -14), inspection: { passed: true, note: 'All boards passed insulation test' } }, 'u3') } catch { /* short */ }
  const w2 = createWorkOrder(d, { bomId: b2.id, qty: 5, wh: W, planned: addDays(T, -4) }, 'u3')
  try { produce(d, w2.id, { qty: 2, date: addDays(T, -3) }, 'u3') } catch { /* short */ }
  createWorkOrder(d, { bomId: b1.id, qty: 25, wh: W, planned: addDays(T, 7) }, 'u3')
}
