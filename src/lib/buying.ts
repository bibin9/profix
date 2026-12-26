/* Buying flow, modelled on the usual ERP chain:
   material request → (approve) → stock transfer from a branch with free stock, or RFQ to suppliers
   → compare supplier quotes → award → purchase order → goods receipt → bill (three-way match) → purchase return / debit note. */
import type { Data, MaterialRequest, RFQ, PurchaseReturn, AppUser, Bill } from './types'
import { PostingError, nextNo, balance, notBelowZero, reservedQty, createTransfer, post, VAT_RATE } from './engine'
import { audit, createPOWithApproval, rulesOf } from './approvals'
import { approvalsOn } from './industry'
import { billBalance } from './accounting'
import { openPOLines } from './onorder'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
const whName = (d: Data, id: string) => d.warehouses.find(w => w.id === id)?.name ?? id
const supName = (d: Data, id: string) => d.suppliers.find(s => s.id === id)?.name ?? id

/* ---------------- material requests ---------------- */
export function createMR(d: Data, p: { wh: string; neededBy: string; purpose: string; lines: { sku: string; qty: number }[]; date?: string }, userId: string): MaterialRequest {
  if (!d.warehouses.find(w => w.id === p.wh)) fail('Choose the warehouse that needs the items.')
  const lines = p.lines.filter(l => l.sku && l.qty > 0)
  if (!lines.length) fail('Add at least one item with a quantity above zero.')
  const seen = new Set<string>()
  for (const l of lines) {
    if (!d.items.find(i => i.sku === l.sku)) fail(`Unknown SKU ${l.sku}`)
    if (!Number.isInteger(l.qty)) fail(`Quantity for ${l.sku} must be a whole number.`)
    if (seen.has(l.sku)) fail(`${l.sku} appears twice. Combine it into one line.`)
    seen.add(l.sku)
  }
  if (!p.purpose.trim()) fail('Say what the items are needed for.')
  const date = p.date ?? today()
  if (p.neededBy < date) fail('The needed-by date cannot be in the past.')
  const mr: MaterialRequest = {
    id: uid('mr'), no: nextNo(d, 'MR'), date, neededBy: p.neededBy, wh: p.wh, purpose: p.purpose.trim(), requestedBy: userId,
    lines: (lines as { sku: string; qty: number; desc?: string }[]).map(l => ({ sku: l.sku, qty: l.qty, viaTransfer: 0, viaPurchase: 0, ...(l.desc ? { desc: l.desc } : {}) })), status: 'Awaiting approval', transferIds: [], rfqIds: [],
  }
  d.materialRequests.push(mr)
  audit(d, userId, mr.id, mr.no, 'Created', `${mr.lines.length} item(s) for ${whName(d, mr.wh)}`)
  const value = mr.lines.reduce((s, l) => s + l.qty * (d.items.find(i => i.sku === l.sku)?.cost ?? 0), 0)
  if (!approvalsOn(d.company)) { mr.status = 'Approved'; audit(d, userId, mr.id, mr.no, 'Approved', 'No approval step in the Starter edition'); return mr }
  const a = { id: uid('apr'), no: nextNo(d, 'APR'), kind: 'mr' as const, docId: mr.id, docNo: mr.no, amount: round2(value), reasons: [`Material request for ${whName(d, mr.wh)}: ${mr.purpose}`], requestedBy: userId, requestedOn: date, status: 'Pending' as const }
  d.approvals.push(a); mr.approvalId = a.id
  audit(d, userId, mr.id, mr.no, 'Sent for approval')
  return mr
}

export const mrOutstanding = (l: MaterialRequest['lines'][number]) => l.qty - l.viaTransfer - l.viaPurchase
function mrRefresh(mr: MaterialRequest) {
  if (mr.status === 'Awaiting approval' || mr.status === 'Rejected') return
  const left = mr.lines.reduce((s, l) => s + mrOutstanding(l), 0)
  const done = mr.lines.reduce((s, l) => s + l.viaTransfer + l.viaPurchase, 0)
  mr.status = left <= 0 ? 'Fulfilled' : done > 0 ? 'Partly fulfilled' : 'Approved'
}

/** For each open line: can another warehouse spare it (free stock above its reorder level), or must it be bought? */
export function mrPlan(d: Data, mr: MaterialRequest) {
  return mr.lines.filter(l => mrOutstanding(l) > 0).map(l => {
    const need = mrOutstanding(l)
    const reorder = d.items.find(i => i.sku === l.sku)?.reorderLevel ?? 0
    const sources = d.warehouses.filter(w => w.id !== mr.wh).map(w => {
      // draft transfers already promised from this warehouse are not spare any more
      const promised = d.transfers.filter(t => t.status === 'Draft' && t.fromWh === w.id).reduce((s, t) => s + (t.lines.find(x => x.sku === l.sku)?.qty ?? 0), 0)
      const free = balance(d, l.sku, w.id) - reservedQty(d, l.sku, w.id) - promised
      return { wh: w.id, name: w.name, free: notBelowZero(free), spare: Math.max(0, free - reorder) }
    }).sort((a, b) => b.spare - a.spare)
    const best = sources[0]
    const transfer = best && best.spare > 0 ? Math.min(need, best.spare) : 0
    // already coming into the requesting warehouse on open purchase orders: shown beside the plan, so nobody buys it twice
    const coming = openPOLines(d, l.sku, mr.wh)
    return { sku: l.sku, need, fromWh: transfer ? best.wh : '', fromName: transfer ? best.name : '', transfer, buy: need - transfer, sources, onOrder: coming.reduce((a, o) => a + o.toCome, 0), onOrderPOs: coming.map(o => o.no) }
  })
}

const assertActionable = (mr: MaterialRequest) => {
  if (mr.status === 'Awaiting approval') fail(`${mr.no} is waiting for approval.`)
  if (mr.status === 'Rejected') fail(`${mr.no} was rejected.`)
  if (mr.status === 'Fulfilled') fail(`${mr.no} is already fulfilled.`)
}

/** Raise draft transfers for every line another warehouse can cover. */
export function mrTransfer(d: Data, mrId: string, userId: string) {
  const mr = d.materialRequests.find(x => x.id === mrId) ?? fail('Material request not found.')
  assertActionable(mr)
  const out: string[] = []
  // take spare stock from the best warehouse first, then the next, until nothing more can move
  for (let round = 0; round < d.warehouses.length; round++) {
    const plan = mrPlan(d, mr).filter(p => p.transfer > 0)
    if (!plan.length) break
    const bySource = new Map<string, { sku: string; qty: number }[]>()
    for (const p of plan) bySource.set(p.fromWh, [...(bySource.get(p.fromWh) ?? []), { sku: p.sku, qty: p.transfer }])
    for (const [from, lines] of bySource) {
      const t = createTransfer(d, { fromWh: from, toWh: mr.wh, lines, note: `For ${mr.no}: ${mr.purpose}` })
      mr.transferIds.push(t.id); out.push(t.no)
      for (const l of lines) mr.lines.find(x => x.sku === l.sku)!.viaTransfer += l.qty
      audit(d, userId, mr.id, mr.no, 'Transfer raised', `${t.no} from ${whName(d, from)}`)
    }
  }
  if (!out.length) fail('No other warehouse has spare stock for these items. Request supplier quotes instead.')
  mrRefresh(mr)
  return out
}

/** Send what is left to suppliers for quotes. */
export function mrToRFQ(d: Data, mrId: string, supplierIds: string[], userId: string): RFQ {
  const mr = d.materialRequests.find(x => x.id === mrId) ?? fail('Material request not found.')
  assertActionable(mr)
  const lines = mr.lines.filter(l => mrOutstanding(l) > 0).map(l => ({ sku: l.sku, qty: mrOutstanding(l) }))
  if (!lines.length) fail(`Nothing left to buy on ${mr.no}.`)
  const rfq = createRFQ(d, { wh: mr.wh, lines, supplierIds, mrId: mr.id, dueDate: addDays(today(), 3) }, userId)
  for (const l of lines) mr.lines.find(x => x.sku === l.sku)!.viaPurchase += l.qty
  mr.rfqIds.push(rfq.id)
  audit(d, userId, mr.id, mr.no, 'Quotes requested', `${rfq.no} to ${supplierIds.length} supplier(s)`)
  mrRefresh(mr)
  return rfq
}

/* ---------------- request for quotation and supplier quotes ---------------- */
export function createRFQ(d: Data, p: { wh: string; lines: { sku: string; qty: number }[]; supplierIds: string[]; dueDate?: string; mrId?: string; soId?: string; date?: string }, userId: string): RFQ {
  const sups = [...new Set(p.supplierIds)].filter(id => d.suppliers.some(s => s.id === id))
  if (sups.length < 2) fail('Invite at least two suppliers so their prices can be compared.')
  const lines = p.lines.filter(l => l.sku && l.qty > 0)
  if (!lines.length) fail('Add at least one item.')
  const date = p.date ?? today()
  const rfq: RFQ = { id: uid('rfq'), no: nextNo(d, 'RFQ'), date, dueDate: p.dueDate ?? addDays(date, 3), wh: p.wh, mrId: p.mrId, ...(p.soId ? { soId: p.soId } : {}), createdBy: userId, lines, supplierIds: sups, offers: [], status: 'Open' }
  d.rfqs.push(rfq)
  audit(d, userId, rfq.id, rfq.no, 'Sent to suppliers', sups.map(s => supName(d, s)).join(', '))
  return rfq
}

/** More suppliers on an open request (26 Dec): those already asked keep their prices. */
export function addRfqSuppliers(d: Data, rfqId: string, supplierIds: string[], userId: string) {
  const rfq = d.rfqs.find(x => x.id === rfqId) ?? fail('RFQ not found.')
  if (rfq.status !== 'Open') fail(`${rfq.no} is ${rfq.status.toLowerCase()}. Suppliers can no longer be added.`)
  const added = [...new Set(supplierIds)].filter(id => !rfq.supplierIds.includes(id) && d.suppliers.some(s => s.id === id))
  if (!added.length) fail('Tick at least one supplier to add.')
  if (rfq.supplierIds.length + added.length > 20) fail('A request can go to at most 20 suppliers.')
  rfq.supplierIds.push(...added)
  audit(d, userId, rfq.id, rfq.no, 'Supplier added', added.map(s => supName(d, s)).join(', '))
}

export function recordOffer(d: Data, rfqId: string, o: { supplierId: string; sku: string; price: number; leadDays: number }, userId: string) {
  const rfq = d.rfqs.find(x => x.id === rfqId) ?? fail('RFQ not found.')
  if (rfq.status !== 'Open') fail(`${rfq.no} is ${rfq.status.toLowerCase()}. Quotes can no longer change.`)
  if (!rfq.supplierIds.includes(o.supplierId)) fail('That supplier was not invited.')
  if (!rfq.lines.some(l => l.sku === o.sku)) fail(`${o.sku} is not on ${rfq.no}.`)
  if (!(o.price > 0)) fail('Enter a unit price above zero.')
  if (!(o.leadDays >= 0) || !Number.isInteger(o.leadDays)) fail('Lead time is a whole number of days.')
  rfq.offers = rfq.offers.filter(x => !(x.supplierId === o.supplierId && x.sku === o.sku))
  rfq.offers.push({ ...o, price: round2(o.price) })
  audit(d, userId, rfq.id, rfq.no, 'Quote recorded', `${supName(d, o.supplierId)} · ${o.sku} @ ${o.price.toFixed(2)}, ${o.leadDays} days`)
}

/** Side-by-side comparison. A supplier's total counts only when it priced every line. */
export function compareRFQ(d: Data, rfq: RFQ) {
  const offer = (s: string, sku: string) => rfq.offers.find(o => o.supplierId === s && o.sku === sku)
  const lowest = new Map<string, number>()
  for (const l of rfq.lines) {
    const ps = rfq.supplierIds.map(s => offer(s, l.sku)?.price).filter((x): x is number => x !== undefined)
    if (ps.length) lowest.set(l.sku, Math.min(...ps))
  }
  const suppliers = rfq.supplierIds.map(s => {
    const priced = rfq.lines.filter(l => offer(s, l.sku))
    const complete = priced.length === rfq.lines.length
    const total = round2(priced.reduce((t, l) => t + l.qty * offer(s, l.sku)!.price, 0))
    const lead = Math.max(0, ...priced.map(l => offer(s, l.sku)!.leadDays))
    return { supplierId: s, name: supName(d, s), complete, priced: priced.length, total, lead }
  })
  const full = suppliers.filter(s => s.complete).sort((a, b) => a.total - b.total || a.lead - b.lead)
  const best = full[0]?.supplierId
  return { offer, lowest, suppliers, best, saving: full.length > 1 ? round2(full[full.length - 1].total - full[0].total) : 0 }
}

/** Award the RFQ to one supplier and raise the purchase order at the quoted prices. */
export function awardRFQ(d: Data, rfqId: string, supplierId: string, reason: string, userId: string) {
  const rfq = d.rfqs.find(x => x.id === rfqId) ?? fail('RFQ not found.')
  if (rfq.status !== 'Open') fail(`${rfq.no} is already ${rfq.status.toLowerCase()}.`)
  const c = compareRFQ(d, rfq)
  const s = c.suppliers.find(x => x.supplierId === supplierId) ?? fail('That supplier was not invited.')
  if (!s.complete) fail(`${s.name} has not priced every line yet.`)
  if (c.best && c.best !== supplierId && !reason.trim()) fail(`${s.name} is not the lowest offer. Give a reason for choosing them.`)
  const po = createPOWithApproval(d, {
    supplierId, wh: rfq.wh, expected: addDays(today(), Math.max(1, s.lead)), note: `From ${rfq.no}${reason.trim() ? ` · ${reason.trim()}` : ''}`,
    lines: rfq.lines.map(l => ({ sku: l.sku, qty: l.qty, cost: c.offer(supplierId, l.sku)!.price, ...(l.desc ? { desc: l.desc } : {}) })),
  }, userId)
  rfq.status = 'Awarded'; rfq.poId = po.id
  rfq.award = { supplierId, reason: reason.trim() || undefined, by: userId, on: today() }
  audit(d, userId, rfq.id, rfq.no, 'Awarded', `${s.name} · ${po.no}${reason.trim() ? ` · ${reason.trim()}` : ''}`)
  audit(d, userId, po.id, po.no, 'Created from ' + rfq.no)
  return po
}
export function cancelRFQ(d: Data, rfqId: string, userId: string) {
  const rfq = d.rfqs.find(x => x.id === rfqId) ?? fail('RFQ not found.')
  if (rfq.status !== 'Open') fail(`${rfq.no} is already ${rfq.status.toLowerCase()}.`)
  rfq.status = 'Cancelled'
  audit(d, userId, rfq.id, rfq.no, 'Cancelled')
}

/* ---------------- purchase returns and debit notes ---------------- */
/** Quantity of each PO line that can still be returned. */
export function returnable(d: Data, poId: string) {
  const po = d.pos.find(p => p.id === poId) ?? fail('Purchase order not found.')
  return po.lines.map(l => {
    const back = d.purchaseReturns.filter(r => r.poId === poId).reduce((s, r) => s + (r.lines.find(x => x.sku === l.sku)?.qty ?? 0), 0)
    return { sku: l.sku, desc: l.desc, cost: l.cost, received: l.received, returned: back, left: l.received - back }
  })
}
export function createPurchaseReturn(d: Data, p: { poId: string; lines: { sku: string; qty: number }[]; reason: string; date?: string }, userId: string): PurchaseReturn {
  const po = d.pos.find(x => x.id === p.poId) ?? fail('Purchase order not found.')
  const can = returnable(d, po.id)
  const lines = p.lines.filter(l => l.qty > 0)
  if (!lines.length) fail('Enter a return quantity above zero for at least one line.')
  if (!p.reason.trim()) fail('Say why the goods are going back, for example damaged or wrong item.')
  for (const l of lines) {
    const r = can.find(x => x.sku === l.sku) ?? fail(`${l.sku} is not on ${po.no}.`)
    if (!Number.isInteger(l.qty)) fail('Return quantity must be a whole number.')
    if (l.qty > r.left) fail(`Cannot return ${l.qty} × ${l.sku}: only ${r.left} received and not yet returned on ${po.no}.`)
    const onHand = balance(d, l.sku, po.wh)
    if (l.qty > onHand) fail(`Only ${notBelowZero(onHand)} × ${l.sku} on hand in ${whName(d, po.wh)}.`)
  }
  const date = p.date ?? today()
  const withCost = lines.map(l => ({ sku: l.sku, qty: l.qty, cost: can.find(x => x.sku === l.sku)!.cost, desc: can.find(x => x.sku === l.sku)!.desc }))
  // an overseas supplier charged no VAT (reverse charge), so its debit note carries none either
  const overseas = d.suppliers.find(s => s.id === po.supplierId)?.vatTreatment === 'overseas'
  const net = round2(withCost.reduce((s, l) => s + l.qty * l.cost, 0)), vat = overseas ? 0 : round2(net * VAT_RATE), total = round2(net + vat)
  // if enough of the PO is still unbilled, the return comes off the next bill; otherwise a debit note is set off against a booked bill
  const billed = new Set(d.bills.flatMap(b => b.receiptIds))
  const unbilled = po.receipts.filter(r => !billed.has(r.id)).reduce((s, r) => s + r.lines.reduce((t, l) => t + l.qty * (po.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0), 0)
  const pendingReturns = d.purchaseReturns.filter(r => r.poId === po.id && r.mode === 'before-bill' && !r.billId).reduce((s, r) => s + r.net, 0)
  const mode: PurchaseReturn['mode'] = unbilled - pendingReturns >= net - 0.001 ? 'before-bill' : 'debit-note'
  const no = nextNo(d, 'PRN')
  const ret: PurchaseReturn = { id: uid('prn'), no, date, poId: po.id, supplierId: po.supplierId, wh: po.wh, reason: p.reason.trim(), by: userId, lines: withCost, net, vat, total, debitNoteNo: nextNo(d, 'DN'), applied: 0, mode }
  if (mode === 'debit-note') {
    const bill: Bill | undefined = d.bills.filter(b => b.poId === po.id && billBalance(b) > 0).sort((a, b) => b.date.localeCompare(a.date))[0]
    if (bill) { const a = Math.min(total, billBalance(bill)); bill.credits = round2((bill.credits ?? 0) + a); ret.billId = bill.id; ret.applied = round2(a) }
  }
  const sup = supName(d, po.supplierId)
  for (const l of withCost) post(d, { date, sku: l.sku, wh: po.wh, qty: -l.qty, kind: 'RETURN_OUT', docType: 'PRN', docId: ret.id, docNo: no, refNo: no, unitCost: l.cost, party: sup })
  d.purchaseReturns.push(ret)
  audit(d, userId, po.id, po.no, 'Goods returned', `${no} · ${ret.debitNoteNo} AED ${total.toFixed(2)} · ${ret.reason}`)
  audit(d, userId, ret.id, no, 'Created', `${ret.debitNoteNo} · ${mode === 'debit-note' ? 'set off against bill' : 'taken off the next bill'}`)
  return ret
}

/* ---------------- three-way match hold ---------------- */
export function releaseHold(d: Data, billId: string, user: AppUser, note: string) {
  const b = d.bills.find(x => x.id === billId) ?? fail('Bill not found.')
  if (!b.hold) fail(`${b.no} is not on hold.`)
  if (!rulesOf(d).approverRoles.includes(user.roleId)) fail('Only the Owner or Finance Manager can release a held bill.')
  if (!note.trim()) fail('Note why the difference is acceptable, for example a credit note is coming.')
  audit(d, user.id, b.id, b.no, 'Hold released', `${b.hold} · ${note.trim()}`)
  b.hold = undefined; b.releasedBy = user.id
}

/* ---------------- demo seed ---------------- */
export function seedBuying(d: Data, T: string) {
  // Sharjah asks for stock; Dubai can spare some LED panels, the rest needs buying.
  createMR(d, { wh: 'WH-SHJ', neededBy: addDays(T, 5), purpose: 'Al Qasimia school fit-out', date: addDays(T, -1), lines: [{ sku: 'LED-18', qty: 400 }, { sku: 'FLD-50', qty: 30 }] }, 'u3')
  // An open RFQ with three suppliers' quotes in
  const sups = d.suppliers.slice(0, 3).map(s => s.id)
  const items = d.items.slice(0, 3)
  const rfq = createRFQ(d, { wh: 'WH-DXB-MAIN', supplierIds: sups, date: addDays(T, -3), dueDate: addDays(T, 1), lines: items.map((it, i) => ({ sku: it.sku, qty: [200, 120, 80][i] })) }, 'u2')
  const bump = [[1.0, 0.97, 1.04], [0.95, 1.02, 0.99], [1.03, 1.0, 0.96]]
  sups.forEach((s, si) => items.forEach((it, ii) => { if (!(si === 2 && ii === 2)) recordOffer(d, rfq.id, { supplierId: s, sku: it.sku, price: round2(it.cost * bump[si][ii]), leadDays: [5, 9, 4][si] }, 'u2') }))
  // One return already sent back, on the latest fully received PO
  const po = [...d.pos].reverse().find(p => p.status === 'Received' && p.lines[0].sku !== 'LED-12' && p.lines[0].received >= 10 && balance(d, p.lines[0].sku, p.wh) >= 5)
  if (po) createPurchaseReturn(d, { poId: po.id, date: addDays(T, -2), reason: 'Damaged in transit', lines: [{ sku: po.lines[0].sku, qty: Math.min(5, po.lines[0].received) }] }, 'u3')
}
