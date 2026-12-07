import type { DrawerSpec } from './store'
import type { Data, Approval, ApprovalRules, Quotation, PurchaseOrder, AppUser } from './types'
import { nextNo, PostingError, docValue, createPO, createEnquiry, quoteEnquiry, priceFor } from './engine'
import { addDays, round2, today, uid } from './util'
import { approvalsOn } from './industry'

const fail = (m: string): never => { throw new PostingError(m) }

export const defaultApprovalRules = (): ApprovalRules => ({
  discountPct: { owner: 100, finance: 15, warehouse: 0, sales: 5, hr: 0 }, minMarginPct: 12, poAbove: 25000, approverRoles: ['owner', 'finance'],
})
export const rulesOf = (d: Data): ApprovalRules => ({ ...defaultApprovalRules(), ...d.company.approvals })
const roleOf = (d: Data, userId: string) => d.users.find(u => u.id === userId)?.roleId ?? ''
const userName = (d: Data, userId?: string) => d.users.find(u => u.id === userId)?.name ?? (userId?.startsWith('portal:') ? `Customer portal (${userId.slice(7)})` : 'Unknown user')

/** Record an action in the audit trail. */
export function audit(d: Data, userId: string, docId: string, docNo: string, action: string, detail?: string) {
  d.audit.push({ id: uid('aud'), at: new Date().toISOString(), userId, roleId: roleOf(d, userId), docId, docNo, action, detail })
}
export const historyOf = (d: Data, docId: string) => d.audit.filter(a => a.docId === docId).sort((a, b) => (a.at < b.at ? 1 : -1))

/** Discount of each quoted line against list price, and margin against cost. */
export function quoteChecks(d: Data, q: { customerId?: string; lines: { sku: string; qty: number; price: number }[] }, userId: string) {
  const r = rulesOf(d)
  const lines = q.lines.map(l => {
    const it = d.items.find(i => i.sku === l.sku)!
    // discount is measured against the customer's own price list, so list prices do not need approval
    const list = priceFor(d, q.customerId, l.sku)
    const disc = list ? (list - l.price) / list : 0
    const margin = l.price ? (l.price - it.cost) / l.price : 0
    return { sku: l.sku, list, price: l.price, cost: it.cost, disc, margin }
  })
  const limit = (r.discountPct[roleOf(d, userId)] ?? 0) / 100
  const maxDisc = Math.max(0, ...lines.map(l => l.disc))
  const minMargin = Math.min(1, ...lines.map(l => l.margin))
  const reasons: string[] = []
  if (maxDisc > limit + 1e-9) reasons.push(`Discount ${(maxDisc * 100).toFixed(1)}% is above the ${(limit * 100).toFixed(0)}% limit for ${d.roles.find(x => x.id === roleOf(d, userId))?.name ?? 'this role'}`)
  if (minMargin < r.minMarginPct / 100 - 1e-9) reasons.push(`Margin ${(minMargin * 100).toFixed(1)}% is below the minimum of ${r.minMarginPct}%`)
  const below = lines.filter(l => l.price < l.cost)
  if (below.length) reasons.push(`Below cost on ${below.map(l => l.sku).join(', ')}`)
  return { lines, limit, maxDisc, minMargin, reasons }
}

function request(d: Data, kind: Approval['kind'], docId: string, docNo: string, amount: number, reasons: string[], userId: string, note?: string, date = today()): Approval {
  const a: Approval = { id: uid('apr'), no: nextNo(d, 'APR'), kind, docId, docNo, amount: round2(amount), reasons, requestedBy: userId, requestedOn: date, note, status: 'Pending' }
  d.approvals.push(a)
  audit(d, userId, docId, docNo, 'Sent for approval', reasons.join('; '))
  return a
}

/** Change a draft quotation's unit price. */
export function setQuotePrice(d: Data, quoteId: string, sku: string, price: number, userId: string) {
  const q = d.quotations.find(x => x.id === quoteId) ?? fail('Quotation not found.')
  if (q.status !== 'Draft') fail(`${q.no} is ${q.status.toLowerCase()}. Only a draft can be changed.`)
  if (!(price > 0)) fail('Enter a price above zero.')
  const l = q.lines.find(x => x.sku === sku) ?? fail('Line not found.')
  const old = l.price
  l.price = round2(price)
  audit(d, userId, q.id, q.no, 'Price changed', `${sku}: ${old.toFixed(2)} → ${l.price.toFixed(2)}`)
}

/** Send a draft quotation. Above the user's limits it goes to a manager first. Returns the approval if one was needed. */
export function sendQuote(d: Data, quoteId: string, userId: string, note?: string, date = today()): Approval | undefined {
  const q = d.quotations.find(x => x.id === quoteId) ?? fail('Quotation not found.')
  if (q.status !== 'Draft') fail(`${q.no} is already ${q.status.toLowerCase()}.`)
  const c = quoteChecks(d, q, userId)
  if (c.reasons.length && approvalsOn(d.company)) {
    const a = request(d, 'quote', q.id, q.no, docValue(q.lines), c.reasons, userId, note, date)
    q.status = 'Awaiting approval'; q.approvalId = a.id
    return a
  }
  q.status = 'Sent'; q.date = date; q.validUntil = addDays(date, 14)
  audit(d, userId, q.id, q.no, 'Sent to customer')
  return undefined
}

/** A purchase order above the limit waits for approval before goods can be received. */
export function createPOWithApproval(d: Data, p: Parameters<typeof createPO>[1], userId: string): PurchaseOrder {
  const po = createPO(d, p)
  po.createdBy = userId
  audit(d, userId, po.id, po.no, 'Created')
  const net = po.lines.reduce((s, l) => s + l.qty * l.cost, 0)
  const r = rulesOf(d)
  if (net > r.poAbove && approvalsOn(d.company)) {
    const a = request(d, 'po', po.id, po.no, net, [`Order value AED ${net.toLocaleString('en-US', { maximumFractionDigits: 0 })} is above AED ${r.poAbove.toLocaleString('en-US')}`], userId)
    po.status = 'Awaiting approval'; po.approvalId = a.id
  }
  return po
}

export const canDecide = (d: Data, a: Approval, user: AppUser) => a.status === 'Pending' && a.requestedBy !== user.id && rulesOf(d).approverRoles.includes(user.roleId)

export function decide(d: Data, approvalId: string, user: AppUser, approve: boolean, note = '', date = today()) {
  const a = d.approvals.find(x => x.id === approvalId) ?? fail('Approval not found.')
  if (a.status !== 'Pending') fail(`${a.no} was already ${a.status.toLowerCase()}.`)
  if (a.requestedBy === user.id) fail('You cannot approve your own request.')
  if (!rulesOf(d).approverRoles.includes(user.roleId)) fail('Your role cannot approve this. Ask the Owner or Finance Manager.')
  if (!approve && !note.trim()) fail('Give a reason when rejecting.')
  a.status = approve ? 'Approved' : 'Rejected'; a.decidedBy = user.id; a.decidedOn = date; a.decisionNote = note.trim() || undefined
  if (a.kind === 'quote') {
    const q = d.quotations.find(x => x.id === a.docId) as Quotation
    if (approve) { q.status = 'Sent'; q.date = date; q.validUntil = addDays(date, 14) } else q.status = 'Draft'
  } else if (a.kind === 'mr') {
    const mr = d.materialRequests.find(x => x.id === a.docId)
    if (mr) mr.status = approve ? 'Approved' : 'Rejected'
  } else if (a.kind === 'credit') {
    const so = d.salesOrders.find(x => x.id === a.docId)
    if (so) so.status = approve ? 'Confirmed' : 'Cancelled'
  } else {
    const po = d.pos.find(x => x.id === a.docId) as PurchaseOrder
    if (approve) po.status = 'Open'
  }
  audit(d, user.id, a.docId, a.docNo, approve ? 'Approved' : 'Rejected', note.trim() || `${a.no}`)
  if (approve && a.kind === 'quote') audit(d, user.id, a.docId, a.docNo, 'Sent to customer', 'after approval')
}
/** The document an approval is about, for opening it. */
export const approvalTarget = (a: Approval): DrawerSpec => a.kind === 'quote' ? { kind: 'quote', id: a.docId } : a.kind === 'mr' ? { kind: 'mr', id: a.docId } : a.kind === 'credit' ? { kind: 'so', id: a.docId } : { kind: 'po', id: a.docId }
export const approvalKindLabel = (a: Approval) => a.kind === 'quote' ? 'Quotation' : a.kind === 'mr' ? 'Material request' : a.kind === 'credit' ? 'Credit limit' : 'Purchase order'
export const pendingFor = (d: Data, user: AppUser) => d.approvals.filter(a => canDecide(d, a, user))
export { userName }

/** Two requests waiting in the Owner's inbox, so the demo shows the flow. */
export function seedApprovals(d: Data, T: string) {
  const e = createEnquiry(d, { customerId: 'c4', source: 'WhatsApp', subject: 'Warehouse high-bay lighting, 2nd phase', owner: 'Aisha', wh: 'WH-SHJ', date: addDays(T, -2),
    lines: [{ sku: 'FLD-50', qty: 40, price: 0 }, { sku: 'LED-18', qty: 120, price: 0 }] })
  const q = quoteEnquiry(d, e.id, { date: addDays(T, -1), draft: true, by: 'u4' })
  for (const l of q.lines) l.price = round2(l.price * 0.88)
  audit(d, 'u4', q.id, q.no, 'Created from ' + e.no)
  sendQuote(d, q.id, 'u4', 'Repeat customer, competing offer at 10% below list.', addDays(T, -1))
  const po = createPOWithApproval(d, { supplierId: 's1', wh: 'WH-DXB-MAIN', date: addDays(T, -1), expected: addDays(T, 9), lines: [{ sku: 'LED-12', qty: 900, cost: 22 }, { sku: 'LED-18', qty: 500, cost: 29 }] }, 'u2')
  void po
}
