/* Stock depth: material issue and receipt, physical counts, landed cost, batches with expiry, serial numbers and units of measure.
   Batches and serials are assigned automatically from the stock movements (first expiry first out, then first in first out),
   so every delivery, transfer and return knows which lots and units it carried. Ideas follow ERPNext's stock module; the code is our own. */
import type { Bill, Data, LandedCost, Movement, StockEntry, StockPurpose } from './types'
import { PostingError, VAT_RATE, assertVatOpen, balance, buildIndex, createPO, createSO, deliverSO, key, nextNo, post, receivePO, reservedQty, type Index } from './engine'
import { ACC, createBillFromPO } from './accounting'
import { audit } from './approvals'
import { controlsOf } from './trade'
import { addDays, daysBetween, round2, round4, today, uid } from './util'

const fail = (msg: string): never => { throw new PostingError(msg) }
export const STOCK_ACC = { adjust: '5100', consumed: '6750', received: '4100', damage: '5150' } as const

/* ---------------- material issue and receipt ---------------- */
export function createStockEntry(d: Data, p: { purpose: Exclude<StockPurpose, 'Stock Count'>; wh: string; lines: { sku: string; qty: number; cost?: number }[]; account?: string; reason: string; date?: string; projectId?: string; damageType?: string }, by: string): StockEntry {
  // damage: goods broken, expired or missing, written off to the P&L (Stock Damage & Write-off) at their cost
  const out = p.purpose === 'Material Issue' || p.purpose === 'Damage'
  const wh = d.warehouses.find(w => w.id === p.wh) ?? fail('Choose a warehouse.')
  const lines = p.lines.filter(l => l.qty > 0)
  if (!lines.length) fail('Add at least one item with a quantity.')
  if (p.purpose === 'Damage' && !p.damageType) fail('Choose what happened to the goods: breakage, water damage, expired …')
  if (!p.reason.trim()) fail(p.purpose === 'Damage' ? 'Describe the damage, for example where it was found and how.' : p.purpose === 'Material Issue' ? 'Say what the goods are used for, for example a site job or showroom display.' : 'Say where the goods came from, for example a free sample or goods found.')
  const account = p.account || (p.purpose === 'Damage' ? STOCK_ACC.damage : p.purpose === 'Material Issue' ? STOCK_ACC.consumed : STOCK_ACC.received)
  if (!d.accounts.find(a => a.code === account)) fail('Choose the account to post against.')
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The stock entry')
  for (const l of lines) {
    if (!d.items.find(i => i.sku === l.sku)) fail(`Unknown item ${l.sku}.`)
    if (!Number.isInteger(l.qty)) fail(`Quantity for ${l.sku} must be a whole number.`)
    if (out) {
      const avail = balance(d, l.sku, p.wh) - (p.purpose === 'Damage' ? 0 : reservedQty(d, l.sku, p.wh))
      if (l.qty > avail && controlsOf(d).negativeStock !== 'allow') fail(p.purpose === 'Damage' ? `Only ${Math.max(0, avail)} × ${l.sku} on hand in ${wh.name}.` : `Only ${Math.max(0, avail)} × ${l.sku} free in ${wh.name} (the rest is on hand for customer orders).`)
    } else if (!(Number(l.cost) > 0)) fail(`Enter the unit cost for ${l.sku}.`)
  }
  const e: StockEntry = { id: uid('ste'), no: nextNo(d, p.purpose === 'Damage' ? 'DMG' : 'STE'), date, purpose: p.purpose, wh: p.wh, account, reason: p.reason.trim(), by, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.cost ? round4(l.cost) : undefined })), ...(p.projectId ? { projectId: p.projectId } : {}), ...(p.damageType ? { damageType: p.damageType } : {}) }
  for (const l of e.lines) post(d, { date, sku: l.sku, wh: p.wh, qty: out ? -l.qty : l.qty, kind: out ? 'ADJUST_OUT' : 'ADJUST_IN', docType: 'STE', docId: e.id, docNo: e.no, refNo: e.no, unitCost: l.cost, party: e.reason })
  d.stockEntries = [...(d.stockEntries ?? []), e]
  audit(d, by, e.id, e.no, p.purpose, `${wh.name} · ${e.lines.length} lines · ${p.damageType ? p.damageType + ' · ' : ''}${e.reason}`)
  return e
}

/* ---------------- physical count ---------------- */
/** What the system expects on the shelf in a warehouse: every item that has moved there or is counted. */
export function countSheet(d: Data, wh: string) {
  const idx = buildIndex(d)
  const skus = new Set(d.movements.filter(m => m.wh === wh).map(m => m.sku))
  return d.items.filter(i => skus.has(i.sku)).map(i => ({ sku: i.sku, name: i.name, uom: i.uom, book: idx.balance.get(key(i.sku, wh)) ?? 0, cost: idx.avgTimeline.get(i.sku)?.at(-1)?.avg ?? i.cost }))
}
/** Post a count: differences become stock gains or losses against Stock Adjustments. */
export function postStockCount(d: Data, p: { wh: string; counts: Record<string, number>; reason?: string; date?: string }, by: string): StockEntry {
  const wh = d.warehouses.find(w => w.id === p.wh) ?? fail('Choose a warehouse.')
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The stock count')
  const sheet = countSheet(d, p.wh)
  const counted = Object.entries(p.counts).filter(([, v]) => Number.isFinite(v))
  if (!counted.length) fail('Enter at least one counted quantity.')
  const lines: StockEntry['lines'] = []
  for (const [sku, c] of counted) {
    if (c < 0 || !Number.isInteger(c)) fail(`Counted quantity for ${sku} must be a whole number, zero or more.`)
    const book = sheet.find(s => s.sku === sku)?.book ?? 0
    lines.push({ sku, qty: c - book, book, counted: c })
  }
  const e: StockEntry = { id: uid('ste'), no: nextNo(d, 'STE'), date, purpose: 'Stock Count', wh: p.wh, account: STOCK_ACC.adjust, reason: p.reason?.trim() || `Count at ${wh.name}`, by, lines }
  for (const l of lines) if (l.qty) post(d, { date, sku: l.sku, wh: p.wh, qty: l.qty, kind: l.qty > 0 ? 'ADJUST_IN' : 'ADJUST_OUT', docType: 'STE', docId: e.id, docNo: e.no, refNo: e.no, party: 'Stock count' })
  d.stockEntries = [...(d.stockEntries ?? []), e]
  const diff = lines.filter(l => l.qty).length
  audit(d, by, e.id, e.no, 'Stock count posted', `${wh.name} · ${lines.length} counted, ${diff} different`)
  return e
}

/* ---------------- landed cost ---------------- */
export function receiptsForLanded(d: Data) {
  return d.pos.flatMap(po => po.receipts.map(r => ({ po, r }))).filter(x => !(d.landedCosts ?? []).some(l => l.receiptNo === x.r.no)).sort((a, b) => b.r.date.localeCompare(a.r.date))
}
/** Receipts that can take a landed cost: on the server its own goods receipts (GRN numbers, what each brought in; of one order,
 *  of several, or without one), else the demo's. */
export function landedReceipts(d: Data): { poId: string; poNo: string; supplierId: string; r: { id?: string; no: string; date: string; lines: { sku: string; qty: number; cost: number }[] } }[] {
  if (!d.landedReceipts) return receiptsForLanded(d).map(({ po, r }) => ({ poId: po.id, poNo: po.no, supplierId: po.supplierId, r: { no: r.no, date: r.date, lines: r.lines.map(l => ({ sku: l.sku, qty: l.qty, cost: po.lines.find(x => x.sku === l.sku)?.cost ?? 0 })) } }))
  return d.landedReceipts.map(x => {
    const po = d.pos.find(p => p.id === x.poId), own = d.grns?.find(g => g.id === x.id), g = po?.grns?.find(g => g.id === x.id)
    // services and non-stock items went straight to cost: the charges go onto the stock items only
    const lines = own ? own.lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.cost })) : (g?.lines ?? []).map(l => ({ sku: l.sku, qty: l.qty, cost: po?.lines.find(p => p.sku === l.sku)?.cost ?? 0 }))
    return { poId: x.poId, poNo: x.poNo ?? po?.no ?? '', supplierId: x.supplierId ?? po?.supplierId ?? '', r: { id: x.id, no: x.no, date: x.date, lines: lines.filter(l => !d.items.find(i => i.sku === l.sku)?.kind) } }
  })
}
/**
 * Splits an amount over weights so the parts, each to the fils, add up to it exactly (22 Dec: 60.00 showed as 0.55 + 5.46 a
 * unit, 60.10 in all). Every part is rounded down, then the fils left over go to the parts that lost the most in rounding.
 */
export function spreadExact(total: number, weights: number[]): number[] {
  const base = weights.reduce((a, w) => a + w, 0)
  if (!(base > 0)) return weights.map(() => 0)
  const fils = Math.round(total * 100), raw = weights.map(w => fils * w / base), out = raw.map(x => Math.floor(x + 1e-9))
  const left = fils - out.reduce((a, x) => a + x, 0)
  raw.map((x, i) => ({ i, lost: x - out[i]! })).sort((a, b) => b.lost - a.lost || a.i - b.i).slice(0, left).forEach(x => { out[x.i]!++ })
  return out.map(x => x / 100)
}
/** What each line of a landed cost took of the charges, adding up to them exactly. The server keeps it; an older demo voucher
 *  kept only the cost per unit, so it is spread again by that. */
export function landedAmounts(l: Pick<LandedCost, 'alloc' | 'charges'>): number[] {
  if (l.alloc.every(a => a.amount !== undefined)) return l.alloc.map(a => a.amount!)
  return spreadExact(round2(l.charges.reduce((s, c) => s + c.amount, 0)), l.alloc.map(a => a.perUnit * a.qty))
}
/** Spread freight, duty and clearing over one goods receipt by value or by quantity, and book the charges as a bill. */
export function createLandedCost(d: Data, p: { poId: string; receiptNo: string; supplierId: string; supplierRef: string; charges: { label: string; amount: number; vat: boolean }[]; method: 'value' | 'qty'; date?: string; /** another supplier's charges, added in the same step */ together?: boolean }, by: string): LandedCost {
  const po = d.pos.find(x => x.id === p.poId) ?? fail('Purchase order not found.')
  const r = po.receipts.find(x => x.no === p.receiptNo) ?? fail('Choose the goods receipt the charges belong to.')
  if (!p.together && (d.landedCosts ?? []).some(l => l.receiptNo === r.no)) fail(`${r.no} already has landed costs.`)
  const sup = d.suppliers.find(s => s.id === p.supplierId) ?? fail('Choose who charged the freight or duty.')
  if (!p.supplierRef.trim()) fail("Enter the forwarder's or customs invoice number.")
  const charges = p.charges.filter(c => c.label.trim() && c.amount > 0)
  if (!charges.length) fail('Enter at least one charge.')
  const date = p.date ?? today()
  assertVatOpen(d, date, 'The landed cost')
  const total = round2(charges.reduce((s, c) => s + c.amount, 0))
  const movs = d.movements.filter(m => m.refNo === r.no && m.kind === 'RECEIPT')
  const base = movs.reduce((s, m) => s + (p.method === 'qty' ? m.qty : m.qty * (m.unitCost ?? 0)), 0)
  if (!(base > 0)) fail('Nothing to spread the charges over.')
  const parts = spreadExact(total, movs.map(m => (p.method === 'qty' ? m.qty : m.qty * (m.unitCost ?? 0))))
  const alloc = movs.map((m, i) => ({ movementId: m.id, sku: m.sku, qty: m.qty, amount: parts[i]!, perUnit: Math.round(parts[i]! / m.qty * 10000) / 10000 }))
  const net = total, vat = round2(charges.filter(c => c.vat).reduce((s, c) => s + c.amount, 0) * VAT_RATE)
  const bill: Bill = { id: uid('bill'), no: nextNo(d, 'BILL'), supplierRef: p.supplierRef.trim(), date, dueDate: addDays(date, sup.creditDays), supplierId: sup.id, branchId: d.warehouses.find(w => w.id === po.wh)?.branchId ?? 'BR-DXB',
    receiptIds: [], expenseAccount: ACC.inventory, memo: `Landed cost on ${r.no} (${po.no}): ${charges.map(c => c.label).join(', ')}`, net, vat, total: round2(net + vat), paid: 0 }
  d.bills.push(bill)
  const lc: LandedCost = { id: uid('lcv'), no: nextNo(d, 'LCV'), date, poId: po.id, receiptNo: r.no, supplierId: sup.id, billId: bill.id, supplierRef: bill.supplierRef, charges, method: p.method, alloc, by }
  d.landedCosts = [...(d.landedCosts ?? []), lc]
  audit(d, by, lc.id, lc.no, 'Landed cost added', `${r.no} · AED ${total.toFixed(2)} by ${p.method === 'qty' ? 'quantity' : 'value'}`)
  return lc
}

/* ---------------- batches and serial numbers (derived from movements) ---------------- */
const IN = new Set(['OPENING', 'RECEIPT', 'RETURN_IN', 'ADJUST_IN'])
export interface Lot { batch: string; sku: string; wh: string; qty: number; received: string; expiry: string | null; source: string }
export interface Unit { serial: string; sku: string; wh: string | null; received: string; source: string; out?: { date: string; doc: string; party?: string; kind: string } }
export interface Tracking {
  lots: Lot[]; lotsByMovement: Map<string, { batch: string; qty: number; expiry: string | null }[]>
  units: Unit[]; unitsByMovement: Map<string, string[]>
}
export function tracking(idx: Index): Tracking {
  const items = idx.items
  const queues = new Map<string, Lot[]>(), transit = new Map<string, Lot[]>()
  const lotsByMovement = new Map<string, { batch: string; qty: number; expiry: string | null }[]>()
  const unitQ = new Map<string, Unit[]>(), unitTransit = new Map<string, Unit[]>(), unitsByMovement = new Map<string, string[]>()
  const all: Unit[] = []
  const serialNo = new Map<string, number>()
  const fefo = (a: Lot, b: Lot) => (a.expiry ?? '9999') .localeCompare(b.expiry ?? '9999') || a.received.localeCompare(b.received)
  for (const m of idx.sorted as Movement[]) {
    const it = items.get(m.sku); if (!it) continue
    const k = key(m.sku, m.wh)
    if (it.batchTracked) {
      const q = queues.get(k) ?? []; queues.set(k, q)
      if (IN.has(m.kind)) {
        const life = it.shelfLifeDays ?? 0
        const lot: Lot = { batch: m.batch ?? `${m.sku}-${m.refNo.replace(/[^A-Z0-9]/gi, '')}`, sku: m.sku, wh: m.wh, qty: m.qty, received: m.date, expiry: m.expiry ?? (life ? addDays(m.date, life) : null), source: m.refNo }
        q.push(lot); lotsByMovement.set(m.id, [{ batch: lot.batch, qty: m.qty, expiry: lot.expiry }])
      } else if (m.kind === 'TRANSFER_IN') {
        const tq = transit.get(m.docId + '|' + m.sku) ?? []
        let left = m.qty; const got: { batch: string; qty: number; expiry: string | null }[] = []
        while (left > 0 && tq.length) { const t = tq[0], n = Math.min(left, t.qty); t.qty -= n; left -= n; got.push({ batch: t.batch, qty: n, expiry: t.expiry }); if (t.qty <= 0) tq.shift()
          const ex = q.find(x => x.batch === t.batch); if (ex) ex.qty += n; else q.push({ ...t, qty: n, wh: m.wh }) }
        lotsByMovement.set(m.id, got)
      } else if (m.qty < 0) {
        // first expiry first out, but never an expired lot while a good one is left
        // 27 Dec: a batch named on the movement (chosen on the sale) is the one that goes
        q.sort((a, b) => (m.batch ? Number(b.batch === m.batch) - Number(a.batch === m.batch) : 0) || Number(!!a.expiry && a.expiry < m.date) - Number(!!b.expiry && b.expiry < m.date) || fefo(a, b))
        let left = -m.qty; const got: { batch: string; qty: number; expiry: string | null }[] = []
        for (const lot of q) { if (left <= 0) break; if (lot.qty <= 0) continue; const n = Math.min(left, lot.qty); lot.qty -= n; left -= n; got.push({ batch: lot.batch, qty: n, expiry: lot.expiry }) }
        lotsByMovement.set(m.id, got)
        if (m.kind === 'TRANSFER_OUT') { const tq = transit.get(m.docId + '|' + m.sku) ?? []; for (const g of got) tq.push({ batch: g.batch, sku: m.sku, wh: '', qty: g.qty, received: m.date, expiry: g.expiry, source: m.refNo }); transit.set(m.docId + '|' + m.sku, tq) }
      }
    }
    if (it.serialTracked) {
      const q = unitQ.get(k) ?? []; unitQ.set(k, q)
      if (IN.has(m.kind)) {
        const got: string[] = []
        for (let i = 0; i < m.qty; i++) {
          const n = (serialNo.get(m.sku) ?? 0) + 1; serialNo.set(m.sku, n)
          const u: Unit = { serial: `${it.serialPrefix ?? m.sku.replace(/[^A-Z0-9]/gi, '')}-${m.date.slice(2, 4)}${m.date.slice(5, 7)}-${String(n).padStart(5, '0')}`, sku: m.sku, wh: m.wh, received: m.date, source: m.refNo }
          q.push(u); all.push(u); got.push(u.serial)
        }
        unitsByMovement.set(m.id, got)
      } else if (m.kind === 'TRANSFER_IN') {
        const tq = unitTransit.get(m.docId + '|' + m.sku) ?? []
        const got = tq.splice(0, m.qty); for (const u of got) { u.wh = m.wh; u.out = undefined; q.push(u) }
        unitsByMovement.set(m.id, got.map(u => u.serial))
      } else if (m.qty < 0) {
        const got = q.splice(0, -m.qty)
        for (const u of got) { u.wh = null; u.out = { date: m.date, doc: m.refNo, party: m.party, kind: m.kind } }
        unitsByMovement.set(m.id, got.map(u => u.serial))
        if (m.kind === 'TRANSFER_OUT') { const tq = unitTransit.get(m.docId + '|' + m.sku) ?? []; tq.push(...got); unitTransit.set(m.docId + '|' + m.sku, tq) }
      }
    }
  }
  const lots = [...queues.values()].flat().filter(l => l.qty > 0)
  return { lots, lotsByMovement, units: all, unitsByMovement }
}
/** Lots by expiry for the batch screen and dashboards. */
export function expirySummary(t: Tracking, asOf = today()) {
  const dated = t.lots.filter(l => l.expiry)
  return {
    expired: dated.filter(l => l.expiry! < asOf), soon: dated.filter(l => l.expiry! >= asOf && daysBetween(asOf, l.expiry!) <= 60),
    ok: dated.filter(l => daysBetween(asOf, l.expiry!) > 60),
  }
}

/* ---------------- demo data ---------------- */
/** A sealant with shelf life (three lots, one close to expiry), serial-numbered distribution boards, box units, a count, an issue and a landed cost. */
export function seedStock(d: Data, T: string) {
  d.stockEntries = []; d.landedCosts = []
  // a sealant with a 12-month shelf life, and the freight forwarder who clears imports
  if (!d.items.some(i => i.sku === 'SIL-300')) d.items.push({ sku: 'SIL-300', name: 'Silicone Sealant 300ml (clear)', barcode: '400020', uom: 'PCS', category: 'Accessories', group: 'Fixings & Sealants', cost: 11, price: 19, reorderLevel: 48, batchTracked: true, shelfLifeDays: 365 })
  if (!d.suppliers.some(s => s.id === 's5')) d.suppliers.push({ id: 's5', code: 'S-005', name: 'Gulf Freight & Clearing LLC', contact: 'Nadia Rahman', phone: '+971 4 555 0505', email: 'ops@gulffreight.example', city: 'Jebel Ali', trn: '100005482700031', creditDays: 30 })
  const it = (sku: string) => d.items.find(i => i.sku === sku)
  const db = it('DB-12W'); if (db) { db.serialTracked = true; db.serialPrefix = 'DB12' }
  for (const s of ['CBL-25', 'CBL-40']) { const c = it(s); if (c) { c.batchTracked = true; c.shelfLifeDays = 0 } }
  const sil = it('SIL-300')
  if (sil) {
    for (const [ago, qty] of [[330, 120], [150, 96], [25, 144]] as const) {
      const po = createPO(d, { supplierId: 's4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'SIL-300', qty, cost: sil.cost }], date: addDays(T, -ago - 6) })
      receivePO(d, po.id, [{ sku: 'SIL-300', qty }], addDays(T, -ago))
      if (ago > 8) createBillFromPO(d, po.id, { supplierRef: `LB-SIL-${ago}`, date: addDays(T, -ago + 1) })
    }
    for (const [ago, cid, qty] of [[200, 'c1', 40], [90, 'c7', 30], [40, 'c2', 24], [8, 'c5', 12]] as const) {
      try { const so = createSO(d, { customerId: cid, wh: 'WH-DXB-MAIN', lines: [{ sku: 'SIL-300', qty, price: sil.price }], date: addDays(T, -ago - 2), by: 'u4' }); if (so.status === 'Confirmed') deliverSO(d, so.id, addDays(T, -ago)) } catch { /* skip */ }
    }
  }
  // the showroom took a few items for display; samples came in from a supplier
  try { createStockEntry(d, { purpose: 'Material Issue', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 4 }, { sku: 'SWT-1G', qty: 6 }], reason: 'Showroom display wall', date: addDays(T, -21) }, 'u3') } catch { /* skip */ }
  try { createStockEntry(d, { purpose: 'Material Receipt', wh: 'WH-DXB-MAIN', lines: [{ sku: 'EXT-04', qty: 5, cost: 21 }], reason: 'Free samples from Lumenbay', date: addDays(T, -12) }, 'u3') } catch { /* skip */ }
  // last month's count at Abu Dhabi found two short
  try {
    const sheet = countSheet(d, 'WH-AUH-MUS')
    const counts: Record<string, number> = {}
    sheet.forEach((s, i) => { counts[s.sku] = Math.max(0, s.book - (i === 1 ? 2 : 0)) })
    postStockCount(d, { wh: 'WH-AUH-MUS', counts, reason: 'Month-end count, Mussafah', date: addDays(T, -30) }, 'u3')
  } catch { /* skip */ }
  // sea freight and customs on the latest receipt from Shenzhen
  const fwd = d.suppliers.find(s => s.id === 's5')
  const rec = d.pos.filter(p => p.supplierId === 's1' && p.receipts.length).flatMap(p => p.receipts.map(r => ({ p, r }))).filter(x => x.r.date <= addDays(T, -10)).sort((a, b) => b.r.date.localeCompare(a.r.date))[0]
  if (fwd && rec) {
    const value = d.movements.filter(m => m.refNo === rec.r.no).reduce((s, m) => s + m.qty * (m.unitCost ?? 0), 0)
    createLandedCost(d, { poId: rec.p.id, receiptNo: rec.r.no, supplierId: fwd.id, supplierRef: `GFC-${rec.r.no.replace(/\D/g, '')}`, method: 'value', date: addDays(rec.r.date, 3),
      charges: [{ label: 'Sea freight Shenzhen to Jebel Ali', amount: round2(value * 0.06), vat: true }, { label: 'Customs duty 5%', amount: round2(value * 0.05), vat: false }, { label: 'Clearing and delivery', amount: 850, vat: true }] }, 'u2')
  }
}
export { balance as stockBalance }
