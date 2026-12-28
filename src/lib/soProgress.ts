/**
 * Client list 23 Dec (SO-04): a saved sales order's status comes from what was delivered and what was billed: Pending
 * Delivery, Partially Delivered, Pending Billing, Partially Billed or Closed. While goods are still to go out the delivery
 * decides (an order both partly delivered and partly billed reads Partially Delivered); once all are out, the billing does.
 * How far each has come shows separately beside it. A draft, a held or a cancelled order keeps its own status.
 */
export type SoStatusShown = 'Pending Delivery' | 'Partially Delivered' | 'Pending Billing' | 'Partially Billed' | 'Closed'
export type Progress = 'Pending' | 'Partial' | 'Done'
export interface SoProgress { status: string; delivery: Progress | null; billing: Progress; /** 0 to 1 */ billedShare: number; /** what is still to be billed, at the order's own prices before VAT (UAT 28 Dec) */ toBill: number }
interface FlowLine { lineNo: number; kind: string; delivered: number; invoiced?: number }
const MIN = 0.0001

const progress = (done: number, all: number): Progress => done <= MIN ? 'Pending' : done >= all - MIN ? 'Done' : 'Partial'

export function soProgress(so: { status: string; closedShort?: true; lines: { lineNo?: number; sku: string; qty: number; price: number }[] }, flow?: { lines: FlowLine[] }): SoProgress | null {
  if (!flow || !['Confirmed', 'Partly delivered', 'Delivered'].includes(so.status)) return null
  const stock = flow.lines.filter(l => l.kind === 'stock')
  const qtyOf = (l: FlowLine) => so.lines.find(x => x.lineNo === l.lineNo)
  const sum = (ls: number[]) => ls.reduce((s, x) => s + x, 0)
  const delivery = stock.length ? progress(sum(stock.map(l => Math.min(l.delivered, qtyOf(l)?.qty ?? l.delivered))), sum(stock.map(l => qtyOf(l)?.qty ?? l.delivered))) : null
  // a line is weighed by its value, so one cheap piece billed does not read as half the order; free lines by quantity
  const value = sum(flow.lines.map(l => { const o = qtyOf(l); return o ? o.qty * o.price : 0 }))
  const weight = (l: FlowLine) => value > MIN ? qtyOf(l)?.price ?? 0 : 1
  // an order closed short gave up what was not delivered: what went out is all there is to bill
  const ended = !!so.closedShort
  const toBill = (l: FlowLine) => ended && l.kind === 'stock' ? Math.max(l.delivered, l.invoiced ?? 0) : qtyOf(l)?.qty ?? 0
  const billed = flow.lines.map(l => Math.min(l.invoiced ?? 0, toBill(l)))
  const all = sum(flow.lines.map(toBill)), done = sum(billed)
  const billing = progress(done, all)
  const vAll = sum(flow.lines.map(l => toBill(l) * weight(l))), vDone = sum(flow.lines.map((l, i) => billed[i]! * weight(l)))
  const status: SoStatusShown = delivery && delivery !== 'Done' && !ended ? (delivery === 'Pending' ? 'Pending Delivery' : 'Partially Delivered')
    : billing === 'Done' ? 'Closed' : billing === 'Partial' ? 'Partially Billed' : 'Pending Billing'
  return { status, delivery: ended && delivery ? 'Done' : delivery, billing, billedShare: vAll > MIN ? Math.min(1, vDone / vAll) : billing === 'Done' ? 1 : 0,
    toBill: Math.max(0, Math.round(sum(flow.lines.map((l, i) => (toBill(l) - billed[i]!) * (qtyOf(l)?.price ?? 0))) * 100) / 100) }
}
