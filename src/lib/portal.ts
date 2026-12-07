/* Customer portal: what a customer sees when they sign in to the company's website.
   Their orders and deliveries, quotations to accept, invoices to pay by card, a statement, quote requests and
   support tickets, all landing in the same records staff work on.
   Ideas from ERPNext's portal (orders, invoices, quotations, issues for website users); our own code. */
import type { Data } from './types'
import type { Index } from './engine'
import { PostingError, createEnquiry, acceptQuote, declineQuote, invoiceBalance } from './engine'
import { receiveCustomer } from './accounting'
import { openServiceCall } from './projects'
import { audit } from './approvals'
import { round2, today } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export interface PortalUser { customerId: string; email: string; invitedOn: string; invitedBy: string; lastSeen?: string }
export const PORTAL_BANK = '1110'

export const portalUsers = (d: Data) => d.portalUsers ?? []
export const portalUserFor = (d: Data, customerId: string) => portalUsers(d).find(u => u.customerId === customerId)

export function inviteToPortal(d: Data, customerId: string, email: string, by: string): PortalUser {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Choose a customer.')
  if (c.internal) fail('Group companies do not use the customer portal.')
  const e = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('Enter a valid email address.')
  if (portalUserFor(d, customerId)) fail(`${c.name} already has portal access.`)
  if (portalUsers(d).some(u => u.email === e)) fail('That email is already used by another customer.')
  const u: PortalUser = { customerId, email: e, invitedOn: today(), invitedBy: by }
  d.portalUsers = [...portalUsers(d), u]
  audit(d, by, customerId, c.name, 'Portal access granted', e)
  return u
}
export function revokePortal(d: Data, customerId: string, by: string) {
  const u = portalUserFor(d, customerId) ?? fail('No portal access to remove.')
  d.portalUsers = portalUsers(d).filter(x => x !== u)
  audit(d, by, customerId, d.customers.find(c => c.id === customerId)?.name ?? customerId, 'Portal access removed', u.email)
}
const mustHave = (d: Data, customerId: string) => portalUserFor(d, customerId) ?? fail('This customer has no portal access.')
const portalBy = (d: Data, customerId: string) => `portal:${mustHave(d, customerId).email}`

/** Everything the customer sees on their portal home. */
export function portalView(idx: Index, customerId: string, on = today()) {
  const d = idx.data
  const orders = d.salesOrders.filter(s => s.customerId === customerId).sort((a, b) => b.date.localeCompare(a.date)).map(s => {
    const ordered = s.lines.reduce((t, l) => t + l.qty, 0)
    const delivered = d.movements.filter(m => m.docId === s.id && m.kind === 'ISSUE').reduce((t, m) => t - m.qty, 0)
    return { so: s, value: round2(s.lines.reduce((t, l) => t + l.qty * l.price, 0)), pct: ordered ? Math.min(100, Math.round(delivered / ordered * 100)) : 0 }
  })
  const invoices = d.invoices.filter(i => i.customerId === customerId).sort((a, b) => b.date.localeCompare(a.date)).map(i => ({ inv: i, balance: invoiceBalance(i), overdue: invoiceBalance(i) > 0.005 && i.dueDate < on }))
  const quotes = d.quotations.filter(q => q.customerId === customerId && q.status === 'Sent' && q.validUntil >= on)
  const tickets = (d.serviceCalls ?? []).filter(c => c.customerId === customerId).sort((a, b) => b.opened.localeCompare(a.opened))
  const requests = d.enquiries.filter(e => e.customerId === customerId && e.source === 'Portal')
  const owed = round2(invoices.reduce((s, x) => s + Math.max(0, x.balance), 0))
  const overdue = round2(invoices.filter(x => x.overdue).reduce((s, x) => s + x.balance, 0))
  return { orders, invoices, quotes, tickets, requests, owed, overdue, openOrders: orders.filter(o => o.so.status !== 'Delivered' && o.so.status !== 'Cancelled').length }
}

/** Card payment through the payment gateway: lands as a receipt in the bank, matched to the invoice. */
export function portalPay(d: Data, customerId: string, invoiceId: string, amount: number, card: string) {
  const by = portalBy(d, customerId)
  const inv = d.invoices.find(i => i.id === invoiceId && i.customerId === customerId) ?? fail('Invoice not found.')
  if (!/^\d{4}$/.test(card)) fail('Enter the last four digits of the card.')
  const pay = receiveCustomer(d, inv.id, amount, PORTAL_BANK)
  pay.ref = `${inv.no} · card ••${card} (portal)`
  audit(d, by, inv.id, inv.no, 'Paid on the portal', `AED ${pay.amount.toFixed(2)}`)
  return pay
}
export function portalAccept(d: Data, customerId: string, quoteId: string, accept: boolean) {
  const by = portalBy(d, customerId)
  const q = d.quotations.find(x => x.id === quoteId && x.customerId === customerId) ?? fail('Quotation not found.')
  if (accept) { const so = acceptQuote(d, q.id); audit(d, by, q.id, q.no, 'Accepted on the portal', so.no); return so }
  declineQuote(d, q.id); audit(d, by, q.id, q.no, 'Declined on the portal')
}
export function portalRequestQuote(d: Data, customerId: string, p: { subject: string; lines: { sku: string; qty: number }[] }) {
  const by = portalBy(d, customerId)
  const lines = p.lines.filter(l => l.sku && l.qty > 0)
  if (!lines.length) fail('Add at least one item and quantity.')
  const e = createEnquiry(d, { customerId, source: 'Portal', subject: p.subject, owner: 'Unassigned', wh: 'WH-DXB-MAIN', lines: lines.map(l => ({ ...l, price: 0 })) })
  audit(d, by, e.id, e.no, 'Quote requested on the portal')
  return e
}
export function portalTicket(d: Data, customerId: string, p: { issue: string; sku?: string; serial?: string; urgent?: boolean }) {
  const by = portalBy(d, customerId)
  const c = openServiceCall(d, { customerId, issue: p.issue, sku: p.sku || undefined, serial: p.serial || undefined, priority: p.urgent ? 'High' : 'Medium' }, by)
  return c
}

export function seedPortal(d: Data) {
  d.portalUsers = []
  inviteToPortal(d, 'c7', 'grace@palmgrovepm.example', 'u4')
  inviteToPortal(d, 'c4', 'faisal@majazworks.example', 'u4')
  d.portalUsers[0].lastSeen = today()
}
