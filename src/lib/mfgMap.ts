/* Manufacturing as the server gives it, in the shape the screens use. */
import type { BOM, WorkOrder, WOStatus } from './types'
import type { SubcontractOrder, SCOStatus } from './subcontract'

type N = string | number | null
const n = (x: N | undefined) => Number(x ?? 0)
export interface SBom { id: string; docNo: string; date: string; sku: string; qty: N; operations: BOM['operations']; isDefault: boolean; active: boolean; lines: { sku: string; qty: N; cost: N }[] }
export interface SWo { id: string; docNo: string; date: string; bomId: string; sku: string; qty: N; wh: string; branchId: string; planned: string; status: string; version: number; canMake: N; planAsk?: boolean; actions: string[]
  mrIds: string[]; mrs: { id: string; docNo: string; status: string }[]; needs: { sku: string; need: N; net: N; short: N }[]
  runs: { id: string; docNo: string; date: string; qty: N; unitCost: N; opsCost: N; note: string; by: string | null }[] }
export interface SSco { id: string; docNo: string; date: string; expected: string; supplierId: string; supplierName: string; bomId: string; sku: string; qty: N; rate: N; wh: string; subWh: string | null; branchId: string; status: string; version: number; actions: string[]
  sent: { sku: string; qty: N }[]; needs: { sku: string; need: N; sent: N; left: N; here: N; there: N }[]
  receipts: { id: string; docNo: string; date: string; qty: N; material: N; service: N; unitCost: N; billId: string | null; billNo: string | null }[] }

export const mapBom = (b: SBom): BOM => ({ id: b.id, no: b.docNo, sku: b.sku, qty: n(b.qty), operations: b.operations, isDefault: b.isDefault, active: b.active, createdOn: b.date,
  lines: b.lines.map(l => ({ sku: l.sku, qty: n(l.qty), ...(l.cost === null ? {} : { cost: n(l.cost) }) })), ...(b.lines.some(l => l.cost === null) ? { noCost: true as const } : {}) })
export const mapWo = (w: SWo): WorkOrder => ({ id: w.id, no: w.docNo, bomId: w.bomId, sku: w.sku, qty: n(w.qty), wh: w.wh, fgWh: w.wh, planned: w.planned, status: w.status as WOStatus, mrIds: w.mrIds,
  entries: w.runs.map(r => ({ id: r.id, no: r.docNo, date: r.date, qty: n(r.qty), unitCost: n(r.unitCost), opsCost: n(r.opsCost), ...(r.unitCost === null ? { noCost: true as const } : {}), ...(r.note ? { inspection: { passed: true, note: r.note, by: r.by ?? '' } } : {}) })),
  srv: { actions: w.actions, version: w.version, canMake: n(w.canMake), planAsk: !!w.planAsk, mrs: w.mrs.map(m => ({ id: m.id, no: m.docNo, status: m.status })), needs: w.needs.map(x => ({ sku: x.sku, need: n(x.need), net: n(x.net), short: n(x.short) })) } })
export const mapSco = (o: SSco): SubcontractOrder => ({ id: o.id, no: o.docNo, date: o.date, expected: o.expected, supplierId: o.supplierId, bomId: o.bomId, sku: o.sku, qty: n(o.qty), rate: n(o.rate), wh: o.wh, ...(o.subWh ? { subWh: o.subWh } : {}), status: o.status as SCOStatus, by: '',
  sent: o.sent.map(s => ({ sku: s.sku, qty: n(s.qty) })),
  receipts: o.receipts.map(r => ({ id: r.id, no: r.docNo, date: r.date, qty: n(r.qty), material: n(r.material), service: n(r.service), unitCost: n(r.unitCost), ...(r.unitCost === null ? { noCost: true as const } : {}), ...(r.billId ? { billId: r.billId, billNo: r.billNo ?? '' } : {}) })),
  srv: { actions: o.actions, version: o.version, supplier: o.supplierName, needs: o.needs.map(x => ({ sku: x.sku, need: n(x.need), sent: n(x.sent), left: n(x.left), here: n(x.here), there: n(x.there) })) } })
