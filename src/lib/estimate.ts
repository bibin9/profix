/* Estimation for contractors (MEP, fit-out, steel fabrication): bill of quantities with a material take-off,
   a cost build-up per line (material with wastage, labour hours, equipment hours, or a subcontractor's rate),
   overheads, contingency and markup, margin check and approval, revisions, the commercial proposal, and on award
   a project whose budget is the estimate and a material request for what is short.
   Follows the White & Bright ERP requirements (CRM-05 to CRM-18, PRJ-01); concepts from ERPNext's Opportunity /
   Quotation and Project costing; our own code. */
import type { Data } from './types'
import { PostingError, nextNo, balance, notBelowZero } from './engine'
import { audit } from './approvals'
import { createProject, addTask } from './projects'
import { createMR } from './buying'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

export type Trade = 'mep' | 'fitout' | 'fabrication'
export const TRADES: { id: Trade; label: string; sections: string[] }[] = [
  { id: 'mep', label: 'MEP contracting', sections: ['Electrical', 'Plumbing & drainage', 'HVAC', 'Fire fighting'] },
  { id: 'fitout', label: 'Interior fit-out', sections: ['Partitions & ceilings', 'Finishes', 'Joinery', 'Electrical'] },
  { id: 'fabrication', label: 'Steel fabrication & erection', sections: ['Fabrication', 'Erection', 'Painting & coating'] },
]
export const UNITS = ['m', 'm²', 'No', 'Ton', 'Lot', 'Point', 'Set'] as const
export const CREW_RATES: Record<string, number> = { Electrician: 28, Plumber: 26, 'HVAC technician': 30, Fitter: 27, Carpenter: 25, Welder: 32, Painter: 20, Helper: 15 }

export interface SubBid { supplierId: string; rate: number }
export interface BoqLine {
  id: string; section: string; description: string; unit: string; qty: number
  /** Material: stock item (optional), stock units per BOQ unit, cost per stock unit, wastage. */
  sku?: string; matPer: number; matRate: number; wastage: number
  labourHrs: number; crew: string; equipHrs: number; equipRate: number
  bids?: SubBid[]; subcontract?: string
}
export interface Estimate {
  id: string; no: string; rev: number; date: string; customerId: string; title: string; trade: Trade; site: string
  supply: 'turnkey' | 'foc'; overheadPct: number; contingencyPct: number; markupPct: number; validDays: number
  lines: BoqLine[]; status: 'Draft' | 'Submitted' | 'Approved' | 'Sent' | 'Won' | 'Lost' | 'Superseded'
  approvedBy?: string; projectId?: string; mrId?: string; lostReason?: string; parentId?: string; notes?: string
  /** Server books: the branch, the version a draft is saved against, and on award the customer's PO, the project and the material request raised. */
  branchId?: string; version?: number; customerPo?: string; mrNo?: string; projectNo?: string
}

/* ---------------- the build-up ---------------- */
export function lineCost(l: BoqLine, supply: Estimate['supply']) {
  const material = supply === 'foc' ? 0 : l.qty * l.matPer * l.matRate * (1 + l.wastage / 100)
  const labour = l.qty * l.labourHrs * (CREW_RATES[l.crew] ?? 20)
  const equipment = l.qty * l.equipHrs * l.equipRate
  const self = material + labour + equipment
  const bid = l.subcontract ? l.bids?.find(b => b.supplierId === l.subcontract) : undefined
  const sub = bid ? l.qty * bid.rate : 0
  const direct = bid ? sub : self
  return { material: round2(bid ? 0 : material), labour: round2(bid ? 0 : labour), equipment: round2(bid ? 0 : equipment), sub: round2(sub), self: round2(self), direct: round2(direct) }
}
/** Lowest subcontractor bid against doing it ourselves. */
export function bestOption(l: BoqLine, supply: Estimate['supply']) {
  const self = lineCost({ ...l, subcontract: undefined }, supply).direct
  const bids = (l.bids ?? []).map(b => ({ ...b, total: round2(l.qty * b.rate) })).sort((a, b) => a.total - b.total)
  return { self, cheapest: bids[0], saving: bids[0] ? round2(self - bids[0].total) : 0 }
}
export function estimateTotals(e: Estimate) {
  const rows = e.lines.map(l => ({ l, c: lineCost(l, e.supply) }))
  const sum = (k: keyof ReturnType<typeof lineCost>) => round2(rows.reduce((s, r) => s + r.c[k], 0))
  const direct = sum('direct')
  const overhead = round2(direct * e.overheadPct / 100)
  const contingency = round2((direct + overhead) * e.contingencyPct / 100)
  const cost = round2(direct + overhead + contingency)
  const sell = round2(cost * (1 + e.markupPct / 100))
  const k = direct ? sell / direct : 0
  const priced = rows.map(r => ({ ...r, sellTotal: round2(r.c.direct * k), sellRate: r.l.qty ? round2(r.c.direct * k / r.l.qty) : 0 }))
  const bySection = [...new Set(e.lines.map(l => l.section))].map(s => ({ section: s, cost: round2(priced.filter(p => p.l.section === s).reduce((t, p) => t + p.c.direct, 0)), sell: round2(priced.filter(p => p.l.section === s).reduce((t, p) => t + p.sellTotal, 0)) }))
  return { rows: priced, material: sum('material'), labour: sum('labour'), equipment: sum('equipment'), sub: sum('sub'), direct, overhead, contingency, cost, profit: round2(sell - cost), sell, marginPct: sell ? round2((sell - cost) / sell * 100) : 0, bySection,
    hours: round2(e.lines.reduce((s, l) => s + (l.subcontract ? 0 : l.qty * l.labourHrs), 0)) }
}
/** Material take-off: stock items the job needs (with wastage) against what is free in stock. */
export function takeOff(d: Data, e: Estimate) {
  const need = new Map<string, number>()
  if (e.supply === 'turnkey') for (const l of e.lines) if (l.sku && !l.subcontract) need.set(l.sku, (need.get(l.sku) ?? 0) + l.qty * l.matPer * (1 + l.wastage / 100))
  return [...need].map(([sku, q]) => { const qty = Math.ceil(q - 1e-9); const stock = d.warehouses.reduce((s, w) => s + balance(d, sku, w.id), 0)
    return { sku, name: d.items.find(i => i.sku === sku)?.name ?? sku, qty, stock: notBelowZero(stock), short: Math.max(0, qty - stock) } })
}

/* ---------------- the workflow ---------------- */
const est = (d: Data, id: string) => (d.estimates ?? []).find(x => x.id === id) ?? fail('Estimate not found.')
const editable = (e: Estimate) => { if (e.status !== 'Draft') fail(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}. Make a revision to change it.`) }
export function createEstimate(d: Data, p: { customerId: string; title: string; trade: Trade; site: string; supply?: Estimate['supply'] }, by: string): Estimate {
  if (!d.customers.find(c => c.id === p.customerId)) fail('Choose the customer.')
  if (!p.title.trim()) fail('Name the job.')
  const e: Estimate = { id: uid('est'), no: nextNo(d, 'EST'), rev: 0, date: today(), customerId: p.customerId, title: p.title.trim(), trade: p.trade, site: p.site.trim(), supply: p.supply ?? 'turnkey',
    overheadPct: 12, contingencyPct: 3, markupPct: 15, validDays: 30, lines: [], status: 'Draft' }
  d.estimates = [...(d.estimates ?? []), e]
  audit(d, by, e.id, e.no, 'Estimate started', e.title)
  return e
}
export function addLine(d: Data, id: string, p: Omit<BoqLine, 'id'>, by: string): BoqLine {
  const e = est(d, id); editable(e)
  if (!p.description.trim()) fail('Describe the BOQ item.')
  if (!(p.qty > 0)) fail('Enter the quantity.')
  if ([p.matPer, p.matRate, p.wastage, p.labourHrs, p.equipHrs, p.equipRate].some(x => !(x >= 0))) fail('Rates and hours cannot be negative.')
  if (p.sku && !d.items.find(i => i.sku === p.sku)) fail(`Unknown item ${p.sku}.`)
  const l: BoqLine = { ...p, id: uid('boq'), description: p.description.trim() }
  e.lines.push(l)
  audit(d, by, e.id, e.no, 'BOQ line added', `${l.description} · ${l.qty} ${l.unit}`)
  return l
}
export function updateLine(d: Data, id: string, lineId: string, patch: Partial<BoqLine>) {
  const e = est(d, id); editable(e)
  const l = e.lines.find(x => x.id === lineId) ?? fail('Line not found.')
  if (patch.qty !== undefined && !(patch.qty > 0)) fail('Enter the quantity.')
  Object.assign(l, patch)
}
export function removeLine(d: Data, id: string, lineId: string) { const e = est(d, id); editable(e); e.lines = e.lines.filter(l => l.id !== lineId) }
export function setTerms(d: Data, id: string, p: Partial<Pick<Estimate, 'overheadPct' | 'contingencyPct' | 'markupPct' | 'supply' | 'validDays'>>) {
  const e = est(d, id); editable(e)
  for (const v of [p.overheadPct, p.contingencyPct, p.markupPct]) if (v !== undefined && !(v >= 0 && v <= 200)) fail('Percentages run from 0 to 200.')
  Object.assign(e, p)
}
export function addBid(d: Data, id: string, lineId: string, bid: SubBid) {
  const e = est(d, id); editable(e)
  const l = e.lines.find(x => x.id === lineId) ?? fail('Line not found.')
  if (!d.suppliers.find(s => s.id === bid.supplierId)) fail('Choose the subcontractor.')
  if (!(bid.rate > 0)) fail('Enter the subcontractor\'s rate.')
  l.bids = [...(l.bids ?? []).filter(b => b.supplierId !== bid.supplierId), bid]
}
export function chooseSub(d: Data, id: string, lineId: string, supplierId?: string) {
  const e = est(d, id); editable(e)
  const l = e.lines.find(x => x.id === lineId) ?? fail('Line not found.')
  if (supplierId && !l.bids?.some(b => b.supplierId === supplierId)) fail('That subcontractor has not bid on this line.')
  l.subcontract = supplierId || undefined
}
/** Below the company's minimum margin the estimate needs the owner; otherwise Finance or the owner approves. */
export function submitEstimate(d: Data, id: string, by: string) {
  const e = est(d, id); editable(e)
  if (!e.lines.length) fail('Add the BOQ first.')
  e.status = 'Submitted'
  const t = estimateTotals(e)
  audit(d, by, e.id, e.no, 'Submitted for approval', `Margin ${t.marginPct}% · ${t.sell.toFixed(2)}`)
}
export function approveEstimate(d: Data, id: string, userId: string) {
  const e = est(d, id)
  if (e.status !== 'Submitted') fail(`${e.no} is not waiting for approval.`)
  const role = d.users.find(u => u.id === userId)?.roleId
  const t = estimateTotals(e), min = d.company.approvals?.minMarginPct ?? 15
  if (t.marginPct < min && role !== 'owner') fail(`Margin ${t.marginPct}% is under the ${min}% minimum: the owner must approve.`)
  if (role !== 'owner' && role !== 'finance') fail('Finance or the owner approves estimates.')
  e.status = 'Approved'; e.approvedBy = userId
  audit(d, userId, e.id, e.no, 'Estimate approved', `Margin ${t.marginPct}%`)
}
export function markSent(d: Data, id: string, by: string) {
  const e = est(d, id)
  if (e.status !== 'Approved') fail('Approve the estimate before sending the proposal.')
  e.status = 'Sent'; audit(d, by, e.id, e.no, 'Proposal sent to the customer')
}
/** A new revision: a copy to change, the old one kept as superseded. */
export function reviseEstimate(d: Data, id: string, by: string, note = ''): Estimate {
  const e = est(d, id)
  if (e.status === 'Won' || e.status === 'Superseded') fail(`${e.no} rev ${e.rev} is ${e.status.toLowerCase()}.`)
  const r: Estimate = { ...structuredClone(e), id: uid('est'), rev: e.rev + 1, date: today(), status: 'Draft', approvedBy: undefined, parentId: e.id, notes: note || undefined, lines: e.lines.map(l => ({ ...structuredClone(l), id: uid('boq') })) }
  e.status = 'Superseded'
  d.estimates!.push(r)
  audit(d, by, r.id, r.no, `Revision ${r.rev}`, note || undefined)
  return r
}
export function loseEstimate(d: Data, id: string, reason: string, by: string) {
  const e = est(d, id)
  if (!['Sent', 'Approved'].includes(e.status)) fail('Only a proposal with the customer can be lost.')
  if (!reason.trim()) fail('Say why it was lost.')
  e.status = 'Lost'; e.lostReason = reason.trim(); audit(d, by, e.id, e.no, 'Lost', reason)
}
/** Award: project with the estimate as budget, one task per section, and a material request for what is short. */
export function winEstimate(d: Data, id: string, p: { start: string; end: string; customerPo: string }, by: string) {
  const e = est(d, id)
  if (e.status !== 'Sent' && e.status !== 'Approved') fail('Send the proposal before recording the award.')
  if (!p.customerPo.trim()) fail('Enter the customer\'s PO or LOA number.')
  const t = estimateTotals(e)
  const pr = createProject(d, { name: `${e.title} (${p.customerPo.trim()})`, customerId: e.customerId, branchId: 'BR-DXB', manager: 'e1', start: p.start, end: p.end, billing: 'fixed', rate: 0, contractValue: t.sell, budgetCost: t.cost }, by)
  for (const s of t.bySection) addTask(d, { projectId: pr.id, title: s.section, due: p.end, estHours: round2(e.lines.filter(l => l.section === s.section && !l.subcontract).reduce((h, l) => h + l.qty * l.labourHrs, 0)) }, by)
  const short = takeOff(d, e).filter(x => x.short > 0)
  if (short.length) { const mr = createMR(d, { wh: 'WH-DXB-MAIN', neededBy: addDays(p.start, -3) < today() ? today() : addDays(p.start, -3), purpose: `${pr.no} ${e.title}: material take-off`, lines: short.map(x => ({ sku: x.sku, qty: x.short })) }, by); e.mrId = mr.id }
  e.status = 'Won'; e.projectId = pr.id
  audit(d, by, e.id, e.no, 'Won', `${p.customerPo} · ${pr.no}`)
  return pr
}

/* ---------------- demo data ---------------- */
export function seedEstimates(d: Data, T: string) {
  d.estimates = []
  const subs = [['s-sub1', 'Al Noor Plumbing Contracting LLC'], ['s-sub2', 'CoolAir HVAC Services LLC'], ['s-sub3', 'FireSafe Systems LLC']]
  for (const [id, name] of subs) if (!d.suppliers.find(s => s.id === id)) d.suppliers.push({ id, code: `S-${String(d.suppliers.length + 1).padStart(3, '0')}`, name, contact: 'Estimation', phone: '+971 4 555 0700', email: 'tenders@sub.example', city: 'Dubai', trn: '100' + String(d.suppliers.length).padStart(12, '7'), creditDays: 45 })
  const L = (section: string, description: string, unit: string, qty: number, o: Partial<BoqLine>): Omit<BoqLine, 'id'> => ({ section, description, unit, qty, matPer: 1, matRate: 0, wastage: 0, labourHrs: 0, crew: 'Electrician', equipHrs: 0, equipRate: 0, ...o })
  const cost = (sku: string) => d.items.find(i => i.sku === sku)?.cost ?? 0
  const villa = createEstimate(d, { customerId: 'c7', title: 'G+1 villa MEP works, Al Barsha', trade: 'mep', site: 'Plot 214, Al Barsha South' }, 'u4')
  villa.date = addDays(T, -6)
  const lines = [
    L('Electrical', 'Wiring 2.5mm² in 20mm conduit, light and socket circuits', 'm', 1400, { sku: 'CBL-25', matPer: 0.01, matRate: cost('CBL-25'), wastage: 5, labourHrs: 0.12 }),
    L('Electrical', 'PVC conduit 20mm, concealed', 'm', 1200, { sku: 'CND-20', matPer: 1 / 3, matRate: cost('CND-20'), wastage: 8, labourHrs: 0.08, crew: 'Helper' }),
    L('Electrical', 'Light points with 12W LED panel', 'Point', 86, { sku: 'LED-12', matPer: 1, matRate: cost('LED-12'), labourHrs: 0.75 }),
    L('Electrical', 'Socket outlets 13A', 'No', 64, { sku: 'SKT-13A', matPer: 1, matRate: cost('SKT-13A'), labourHrs: 0.5 }),
    L('Electrical', 'Distribution board 12-way, wired and tested', 'No', 3, { sku: 'DBA-12', matPer: 1, matRate: cost('DBA-12'), labourHrs: 4 }),
    L('Plumbing & drainage', 'PPR pipework 20–32mm, hot and cold water', 'm', 380, { matRate: 9.5, wastage: 5, labourHrs: 0.3, crew: 'Plumber' }),
    L('Plumbing & drainage', 'UPVC drainage 110mm', 'm', 140, { matRate: 22, wastage: 5, labourHrs: 0.4, crew: 'Plumber' }),
    L('HVAC', 'Ducted split units 5 TR, supply and install', 'No', 4, { matRate: 9800, labourHrs: 16, crew: 'HVAC technician', equipHrs: 2, equipRate: 85 }),
    L('Fire fighting', 'Smoke detectors and fire alarm panel', 'Lot', 1, { matRate: 6200, labourHrs: 40 }),
  ]
  for (const l of lines) addLine(d, villa.id, l, 'u4')
  villa.markupPct = 12
  const ppr = villa.lines[5], hv = villa.lines[7], ff = villa.lines[8]
  addBid(d, villa.id, ppr.id, { supplierId: 's-sub1', rate: 24 })
  addBid(d, villa.id, hv.id, { supplierId: 's-sub2', rate: 11900 })
  addBid(d, villa.id, ff.id, { supplierId: 's-sub3', rate: 8900 })
  chooseSub(d, villa.id, hv.id, 's-sub2')
  submitEstimate(d, villa.id, 'u4')
  // a fit-out job already won last month, so the estimate became a project budget
  const fit = createEstimate(d, { customerId: 'c2', title: 'Showroom fit-out, Jumeirah', trade: 'fitout', site: 'Unit 3, Jumeirah Beach Road', supply: 'turnkey' }, 'u4')
  fit.date = addDays(T, -40)
  addLine(d, fit.id, L('Partitions & ceilings', 'Gypsum partition, 12.5mm double board', 'm²', 220, { matRate: 38, wastage: 7, labourHrs: 0.6, crew: 'Carpenter' }), 'u4')
  addLine(d, fit.id, L('Partitions & ceilings', 'Suspended ceiling 600×600', 'm²', 310, { matRate: 29, wastage: 5, labourHrs: 0.45, crew: 'Carpenter' }), 'u4')
  addLine(d, fit.id, L('Finishes', 'Emulsion paint, 3 coats', 'm²', 760, { matRate: 4.2, wastage: 10, labourHrs: 0.15, crew: 'Painter' }), 'u4')
  addLine(d, fit.id, L('Electrical', 'Light points with 18W LED panel', 'Point', 48, { sku: 'LED-18', matPer: 1, matRate: cost('LED-18'), labourHrs: 0.75 }), 'u4')
  submitEstimate(d, fit.id, 'u4'); approveEstimate(d, fit.id, 'u1'); markSent(d, fit.id, 'u4')
  winEstimate(d, fit.id, { start: addDays(T, -20), end: addDays(T, 25), customerPo: 'DRI/PO/2291' }, 'u1')
}
