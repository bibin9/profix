/* Quality and supplier performance: inspection templates by item category, incoming and outgoing inspections with
   sampling, non-conformance reports with disposition (return to supplier, scrap, rework or use as is), and a supplier
   scorecard built from delivery, quality, fill rate and price. Ideas follow ERPNext's Quality Inspection, Non Conformance
   and Supplier Scorecard; the code is our own. */
import type { Data } from './types'
import { PostingError, createPO, nextNo, receivePO } from './engine'
import { createPurchaseReturn } from './buying'
import { createStockEntry, STOCK_ACC } from './stock'
import { audit } from './approvals'
import { addDays, daysBetween, round2, today, uid } from './util'
import { firstLiveWarehouse } from './locations'

const fail = (msg: string): never => { throw new PostingError(msg) }

export interface QcParam { name: string; kind: 'range' | 'check'; min?: number; max?: number; unit?: string }
export interface QcTemplate { id: string; name: string; category: string; params: QcParam[] }
export type InspectionType = 'Incoming' | 'Outgoing' | 'In-process'
export interface Inspection {
  id: string; no: string; date: string; type: InspectionType; sku: string; lotQty: number; sample: number
  /** For incoming goods: the purchase order, the receipt and the supplier. */
  poId?: string; receiptNo?: string; supplierId?: string; wh: string; refNo: string
  readings: { param: string; value: number | boolean | null; ok: boolean }[]
  rejectedQty: number; result: 'Accepted' | 'Rejected' | 'Partly accepted'; note: string; by: string; ncrId?: string
}
export type Disposition = 'Return to supplier' | 'Scrap' | 'Rework' | 'Use as is'
export const DISPOSITIONS: Disposition[] = ['Return to supplier', 'Scrap', 'Rework', 'Use as is']
export interface NCR {
  id: string; no: string; date: string; inspectionId?: string; sku: string; qty: number; supplierId?: string; wh: string
  problem: string; severity: 'Minor' | 'Major' | 'Critical'; owner: string; due: string
  disposition?: Disposition; rootCause?: string; action?: string; docNo?: string
  status: 'Open' | 'Action taken' | 'Closed'; closedOn?: string; verification?: string
}

/** Sample size from the lot size, a simplified general-inspection table: small lots are checked in full. */
export function sampleSize(lot: number) {
  if (lot <= 8) return lot
  if (lot <= 25) return 5
  if (lot <= 90) return 13
  if (lot <= 280) return 20
  if (lot <= 1200) return 32
  return 50
}

export const templates = (d: Data) => d.qcTemplates ?? []
export function templateFor(d: Data, sku: string): QcTemplate {
  const cat = d.items.find(i => i.sku === sku)?.category ?? ''
  return templates(d).find(t => t.category === cat) ?? templates(d).find(t => !t.category) ?? { id: 'generic', name: 'Visual check', category: '', params: [{ name: 'Packaging and labels', kind: 'check' }, { name: 'Matches the order', kind: 'check' }] }
}
export function checkReading(p: QcParam, v: number | boolean | null | undefined) {
  if (p.kind === 'check') return v === true
  if (typeof v !== 'number' || !Number.isFinite(v)) return false
  return (p.min === undefined || v >= p.min) && (p.max === undefined || v <= p.max)
}

/** Receipts of the last two weeks, for items whose category has an inspection template, that nobody has inspected yet. */
export function awaitingInspection(d: Data, asOf = today()) {
  const done = new Set((d.inspections ?? []).map(i => `${i.receiptNo}|${i.sku}`))
  const from = addDays(asOf, -14)
  const cats = new Set(templates(d).map(t => t.category))
  const needs = (sku: string) => cats.has(d.items.find(i => i.sku === sku)?.category ?? '')
  return d.pos.flatMap(po => po.receipts.filter(r => r.date >= from).flatMap(r => r.lines.filter(l => l.qty > 0 && needs(l.sku) && !done.has(`${r.no}|${l.sku}`))
    .map(l => ({ key: `${po.id}|${r.no}|${l.sku}`, poId: po.id, poNo: po.no, receiptNo: r.no, date: r.date, supplierId: po.supplierId, wh: r.wh ?? po.wh, sku: l.sku, qty: l.qty }))))
    .sort((a, b) => b.date.localeCompare(a.date))
}

export function recordInspection(d: Data, p: { type: InspectionType; sku: string; lotQty: number; poId?: string; receiptNo?: string; wh?: string; refNo?: string; readings: Record<string, number | boolean | null>; rejectedQty: number; note?: string; date?: string }, by: string): Inspection {
  const item = d.items.find(i => i.sku === p.sku) ?? fail('Choose the item inspected.')
  if (!(p.lotQty > 0) || !Number.isInteger(p.lotQty)) fail('Enter the lot quantity as a whole number.')
  const rej = Number(p.rejectedQty) || 0
  if (rej < 0 || !Number.isInteger(rej) || rej > p.lotQty) fail(`Rejected quantity must be a whole number from 0 to ${p.lotQty}.`)
  const po = p.poId ? d.pos.find(x => x.id === p.poId) : undefined
  if (p.type === 'Incoming' && !po) fail('Choose the goods receipt to inspect.')
  if (po && p.receiptNo && (d.inspections ?? []).some(i => i.receiptNo === p.receiptNo && i.sku === p.sku)) fail(`${p.sku} on ${p.receiptNo} is already inspected.`)
  const t = templateFor(d, item.sku)
  const readings = t.params.map(prm => { const v = p.readings[prm.name]; return { param: prm.name, value: v ?? null, ok: checkReading(prm, v) } })
  const missing = t.params.filter(prm => prm.kind === 'range' && (p.readings[prm.name] === undefined || p.readings[prm.name] === null || Number.isNaN(p.readings[prm.name])))
  if (missing.length) fail(`Enter a reading for ${missing.map(m => m.name).join(', ')}.`)
  const failed = readings.filter(r => !r.ok)
  if (failed.length && rej === 0) fail(`Failed: ${failed.map(f => f.param).join(', ')}. Enter how many units are rejected, or correct the reading.`)
  if (!failed.length && rej > 0 && !p.note?.trim()) fail('All checks passed: say why units are rejected.')
  const result: Inspection['result'] = rej === 0 ? 'Accepted' : rej === p.lotQty ? 'Rejected' : 'Partly accepted'
  const ins: Inspection = {
    id: uid('qi'), no: nextNo(d, 'QI'), date: p.date ?? today(), type: p.type, sku: item.sku, lotQty: p.lotQty, sample: sampleSize(p.lotQty),
    ...(po ? { poId: po.id, receiptNo: p.receiptNo, supplierId: po.supplierId } : {}), wh: p.wh ?? po?.wh ?? (firstLiveWarehouse(d) ?? d.warehouses[0]).id,
    refNo: p.refNo ?? p.receiptNo ?? '', readings, rejectedQty: rej, result, note: (p.note ?? '').trim(), by,
  }
  d.inspections = [...(d.inspections ?? []), ins]
  audit(d, by, ins.id, ins.no, `Inspection ${result.toLowerCase()}`, `${item.sku} · ${p.lotQty} in lot, sample ${ins.sample}${rej ? `, ${rej} rejected` : ''}${ins.refNo ? ` · ${ins.refNo}` : ''}`)
  if (rej > 0) {
    const problem = [failed.map(f => { const prm = t.params.find(x => x.name === f.param)!; return typeof f.value === 'number' ? `${f.param} ${f.value}${prm.unit ? ` ${prm.unit}` : ''} (${[prm.min !== undefined && `min ${prm.min}`, prm.max !== undefined && `max ${prm.max}`].filter(Boolean).join(', ')})` : `${f.param} failed` }).join('; '), ins.note].filter(Boolean).join('. ')
    const n = raiseNcr(d, { sku: item.sku, qty: rej, wh: ins.wh, supplierId: ins.supplierId, inspectionId: ins.id, problem, severity: rej === p.lotQty ? 'Major' : 'Minor', date: ins.date }, by)
    ins.ncrId = n.id
  }
  return ins
}

export function raiseNcr(d: Data, p: { sku: string; qty: number; wh: string; problem: string; severity: NCR['severity']; supplierId?: string; inspectionId?: string; owner?: string; date?: string }, by: string): NCR {
  if (!d.items.find(i => i.sku === p.sku)) fail('Choose the item.')
  if (!(p.qty > 0)) fail('Enter the quantity affected.')
  if (!p.problem.trim()) fail('Describe the problem.')
  const date = p.date ?? today()
  const n: NCR = { id: uid('ncr'), no: nextNo(d, 'NCR'), date, inspectionId: p.inspectionId, sku: p.sku, qty: p.qty, supplierId: p.supplierId, wh: p.wh, problem: p.problem.trim(), severity: p.severity, owner: p.owner ?? by, due: addDays(date, p.severity === 'Minor' ? 14 : 7), status: 'Open' }
  d.ncrs = [...(d.ncrs ?? []), n]
  audit(d, by, n.id, n.no, 'Non-conformance raised', `${p.severity} · ${p.qty} × ${p.sku} · ${n.problem}`)
  return n
}

/** Decide what happens to the rejected units. Return to supplier raises a purchase return with its debit note; scrap writes the stock off. */
export function disposeNcr(d: Data, id: string, p: { disposition: Disposition; rootCause: string; action: string }, by: string) {
  const n = (d.ncrs ?? []).find(x => x.id === id) ?? fail('Non-conformance not found.')
  if (n.status !== 'Open') fail(`${n.no} already has a decision.`)
  if (!p.rootCause.trim()) fail('Record the root cause, even if it is the supplier.')
  if (!p.action.trim()) fail('Record the corrective action so it does not happen again.')
  if (p.disposition === 'Return to supplier') {
    const ins = (d.inspections ?? []).find(i => i.id === n.inspectionId)
    const poId = ins?.poId ?? fail('Only goods received on a purchase order can go back to the supplier.')
    n.docNo = createPurchaseReturn(d, { poId, lines: [{ sku: n.sku, qty: n.qty }], reason: `${n.no}: ${n.problem}` }, by).no
  } else if (p.disposition === 'Scrap') {
    n.docNo = createStockEntry(d, { purpose: 'Material Issue', wh: n.wh, lines: [{ sku: n.sku, qty: n.qty }], account: STOCK_ACC.adjust, reason: `${n.no} scrapped: ${n.problem}` }, by).no
  }
  n.disposition = p.disposition; n.rootCause = p.rootCause.trim(); n.action = p.action.trim(); n.status = 'Action taken'
  audit(d, by, n.id, n.no, `Disposition: ${p.disposition}`, `${n.docNo ? `${n.docNo} · ` : ''}cause: ${n.rootCause} · action: ${n.action}`)
  return n
}

export function closeNcr(d: Data, id: string, verification: string, by: string) {
  const n = (d.ncrs ?? []).find(x => x.id === id) ?? fail('Non-conformance not found.')
  if (n.status !== 'Action taken') fail(n.status === 'Closed' ? `${n.no} is already closed.` : 'Decide the disposition before closing.')
  if (!verification.trim()) fail('Say how you checked the action worked.')
  n.status = 'Closed'; n.closedOn = today(); n.verification = verification.trim()
  audit(d, by, n.id, n.no, 'Closed', n.verification)
  return n
}

/* ---------------- supplier scorecard ---------------- */
export const SCORE_WEIGHTS = { onTime: 40, quality: 30, fill: 20, price: 10 }
export interface Scorecard { supplierId: string; name: string; pos: number; receipts: number; onTime: number; quality: number | null; fill: number; priceVar: number; returns: number; ncrs: number; score: number; grade: 'A' | 'B' | 'C' | 'D'; spend: number }

/** Each supplier scored out of 100 over a period: on-time receipts, inspection pass rate, quantity filled, and price against the standard cost. */
export function scorecards(d: Data, from = addDays(today(), -365), to = today()): Scorecard[] {
  return d.suppliers.filter(s => !s.internal).map(s => {
    const pos = d.pos.filter(p => p.supplierId === s.id && p.date >= from && p.date <= to && p.status !== 'Awaiting approval')
    const recs = pos.flatMap(p => p.receipts.map(r => ({ r, p })))
    if (!pos.length) return null
    const onTime = recs.length ? recs.filter(x => daysBetween(x.p.expected, x.r.date) <= 0).length / recs.length : 0
    const ins = (d.inspections ?? []).filter(i => i.supplierId === s.id && i.date >= from && i.date <= to)
    const insQty = ins.reduce((a, i) => a + i.lotQty, 0)
    const quality = insQty ? 1 - ins.reduce((a, i) => a + i.rejectedQty, 0) / insQty : null
    const due = pos.filter(p => p.expected <= to)
    const ordered = due.reduce((a, p) => a + p.lines.reduce((t, l) => t + l.qty, 0), 0)
    const fill = ordered ? Math.min(1, due.reduce((a, p) => a + p.lines.reduce((t, l) => t + l.received, 0), 0) / ordered) : 1
    const lines = pos.flatMap(p => p.lines)
    const std = lines.reduce((a, l) => a + l.qty * (d.items.find(i => i.sku === l.sku)?.cost ?? l.cost), 0)
    const spend = lines.reduce((a, l) => a + l.qty * l.cost, 0)
    const priceVar = std ? spend / std - 1 : 0
    const priceScore = Math.max(0, Math.min(1, 1 - priceVar * 5))
    // with no inspections yet, quality is left out and the other measures are scaled up to 100
    const W = SCORE_WEIGHTS, raw = onTime * W.onTime + fill * W.fill + priceScore * W.price
    const score = Math.round(quality === null ? raw / (100 - W.quality) * 100 : raw + quality * W.quality)
    return {
      supplierId: s.id, name: s.name, pos: pos.length, receipts: recs.length, onTime: round2(onTime), quality: quality === null ? null : round2(quality), fill: round2(fill), priceVar: round2(priceVar),
      returns: d.purchaseReturns.filter(r => r.supplierId === s.id && r.date >= from && r.date <= to).length, ncrs: (d.ncrs ?? []).filter(n => n.supplierId === s.id && n.date >= from && n.date <= to).length,
      score, grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D', spend: round2(spend),
    } as Scorecard
  }).filter((x): x is Scorecard => !!x).sort((a, b) => b.score - a.score)
}

/* ---------------- demo data ---------------- */
export function seedQuality(d: Data, T: string) {
  d.qcTemplates = [
    { id: 'qct-cbl', name: 'Cable incoming check', category: 'Cables & Wiring', params: [{ name: 'Conductor size', kind: 'range', min: 2.4, max: 2.6, unit: 'mm²' }, { name: 'Insulation resistance', kind: 'range', min: 20, unit: 'MΩ' }, { name: 'Length per roll', kind: 'range', min: 99, max: 101, unit: 'm' }, { name: 'Marking and certificate', kind: 'check' }] },
    { id: 'qct-led', name: 'Lighting incoming check', category: 'Lighting', params: [{ name: 'Light output', kind: 'range', min: 90, unit: '% of rated' }, { name: 'Power draw', kind: 'range', max: 105, unit: '% of rated' }, { name: 'Light-up test', kind: 'check' }, { name: 'Housing', kind: 'check' }] },
    { id: 'qct-swg', name: 'Switchgear incoming check', category: 'Switchgear', params: [{ name: 'Trip test', kind: 'check' }, { name: 'Terminals and casing', kind: 'check' }, { name: 'Rating label', kind: 'check' }] },
  ]
  d.inspections = []; d.ncrs = []
  const by = 'u3'
  // a cable delivery with a bad batch: 6 rolls short on length, partly rejected and an open NCR
  const po = createPO(d, { supplierId: 's2', wh: 'WH-DXB-MAIN', date: addDays(T, -9), expected: addDays(T, -4), lines: [{ sku: 'CBL-25', qty: 40, cost: 182 }] })
  receivePO(d, po.id, [{ sku: 'CBL-25', qty: 40 }], addDays(T, -3))
  const r = po.receipts[po.receipts.length - 1]
  recordInspection(d, { type: 'Incoming', sku: 'CBL-25', lotQty: 40, poId: po.id, receiptNo: r.no, readings: { 'Conductor size': 2.5, 'Insulation resistance': 45, 'Length per roll': 96.5, 'Marking and certificate': true }, rejectedQty: 6, note: '6 rolls measured 95 to 97 m', date: addDays(T, -3) }, by)
  // delivery history: the switchgear supplier ran late on some orders, the accessories supplier on most, and one order is still short
  d.pos.filter(p => p.supplierId === 's3' && p.receipts.length).forEach((p, i) => { if (i % 4 === 1) p.expected = addDays(p.receipts[0].date, -4) })
  d.pos.filter(p => p.supplierId === 's4' && p.receipts.length).forEach((p, i) => { if (i % 2 === 0) p.expected = addDays(p.receipts[0].date, -6) })
  const short = createPO(d, { supplierId: 's4', wh: 'WH-DXB-MAIN', date: addDays(T, -20), expected: addDays(T, -10), lines: [{ sku: 'EXT-04', qty: 120, cost: 23.5 }] })
  receivePO(d, short.id, [{ sku: 'EXT-04', qty: 70 }], addDays(T, -8))
  // earlier lighting receipt passed
  const led = d.pos.find(p => p.supplierId === 's1' && p.receipts.length)
  const lr = led?.receipts[0]
  if (led && lr) for (const l of lr.lines.slice(0, 1)) try { recordInspection(d, { type: 'Incoming', sku: l.sku, lotQty: l.qty, poId: led.id, receiptNo: lr.no, readings: { 'Light output': 97, 'Power draw': 99, 'Light-up test': true, 'Housing': true }, rejectedQty: 0, date: lr.date }, by) } catch { /* outside the window */ }
}
