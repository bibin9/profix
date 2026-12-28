import { permsCan, type ModuleId, type PermAction } from '../access.js'
import { approvers, levelWho, sidesOf, type Facts, type Names, type Req } from './engine.js'
import { calendarFor, workedUntil } from './calendar.js'
import { CATALOG, GATES, STAFF_DOCS, WHOLE_COMPANY, SALE_DEFAULT, BUY_DEFAULT, stagesOf, type ApprovalRule, type BuyOrder, type Def, type EventId, type Flow, type SaleOrder } from './model.js'

/* Workflow Studio 2E: a whole process walked through, from the first document to the last, for a sample or a saved document.
   It only reads and works out: nothing is written. The order follows the order of documents the setup chose, and each step
   says who can do it, what the setup asks for, who approves and by when, what it moves, who is told, and what is wrong. */

type Right = [ModuleId, PermAction]
/** Who may take each step: any one of these rights, the same ones its route asks for. */
const RIGHTS: Record<Flow, Record<string, Right[]>> = {
  sales: { enquiry: [['sales', 'create']], quotation: [['sales', 'create']], sales_order: [['sales', 'create']], delivery_note: [['sales', 'post']], invoice: [['sales', 'create'], ['finance', 'create']],
    delivery_receipt: [['sales', 'post'], ['sales', 'create']], payment: [['finance', 'post']], sales_return: [['finance', 'create']], sales_return_request: [['finance', 'create']] },
  purchase: { material_request: [['procurement', 'create'], ['inventory', 'create']], rfq: [['procurement', 'create']], purchase_order: [['procurement', 'create']], goods_receipt: [['procurement', 'post']], bill: [['finance', 'create']],
    payment: [['finance', 'post']], purchase_return: [['procurement', 'post']], purchase_return_request: [['procurement', 'post']] },
  transfer: { transfer: [['inventory', 'create']], dispatch: [['inventory', 'post']], receive: [['inventory', 'post']] },
  books: { journal: [['finance', 'post']], pdc: [['finance', 'post']], stock_entry: [['inventory', 'post']], landed_cost: [['procurement', 'post'], ['procurement', 'create']], stock_count: [['inventory', 'post']], expense_claim: [['hr', 'create']], leave: [['hr', 'create']], payroll: [['hr', 'create']], commission: [['finance', 'post']] },
  masters: { customer: [['crm', 'create'], ['sales', 'create']], supplier: [['crm', 'create'], ['procurement', 'create']], item: [['inventory', 'create']] },
  crm: { lead: [['crm', 'create']], deal: [['crm', 'create']], quote: [['sales', 'create']], care: [['crm', 'create']] },
}
/** What a step moves in stock and in the books, in words. */
const MOVES: Record<Flow, Record<string, string>> = {
  sales: { sales_order: 'The goods are reserved for the customer.', delivery_note: 'The goods leave stock and their cost is booked.', invoice: 'The income and the VAT are booked, and the customer owes the amount.', payment: 'The money is booked and the customer owes less.', sales_return: 'The goods come back and a credit note is booked.' },
  purchase: { material_request: 'The buyers approve it, then ask for prices or move stock from another store.', goods_receipt: 'The goods come into stock at cost.', bill: 'The purchase and the VAT are booked, and the supplier is owed the amount.', payment: 'The money is booked and the supplier is owed less.', purchase_return: 'The goods leave stock and a debit note is booked.' },
  transfer: { dispatch: 'The goods leave the first store and are in transit.', receive: 'The goods are in the second store.' },
  books: { journal: 'The journal is booked.', pdc: 'The cheque is recorded, and cleared on its date.', stock_entry: 'Stock moves and its cost is booked.', landed_cost: 'The charges are added to the cost of the goods.', stock_count: 'The differences are booked.', expense_claim: 'Finance approves it: the expense is booked and the employee is owed the amount.', leave: 'HR approves it: the days are taken off the balance and payroll counts them.', payroll: 'Finance approves it: the salaries are booked in each branch, then paid.', commission: 'It is approved, booked as owed to the salesman, and paid with payroll or from the bank.' },
  masters: { customer: 'It can be used on documents, with its limit, terms and prices.', supplier: 'It can be used on documents, with its terms and bank details.', item: 'It can be bought, stocked and sold at its prices.' },
  crm: {},
}
const EVENT: Record<Flow, Record<string, EventId>> = {
  sales: { quotation: 'quotation.accepted', sales_order: 'sales_order.confirmed', delivery_note: 'delivery.posted', invoice: 'invoice.posted' },
  purchase: { purchase_order: 'purchase_order.confirmed', goods_receipt: 'goods_receipt.posted' }, transfer: { dispatch: 'transfer.dispatched', receive: 'transfer.received' }, books: {}, masters: {}, crm: {},
}
/** Steps beside the way: only where something comes back. */
const ASIDE = new Set(['sales_return', 'sales_return_request', 'purchase_return', 'purchase_return_request'])

export interface WalkLevel { level: number; remindAt: string | null; lateAt: string | null; people: string[] }
export interface WalkStep { id: string; label: string; state: 'runs' | 'optional' | 'skipped' | 'off' | 'aside' | 'not_needed'
  /** done together with the step before it */ joined: boolean; why: string | null; who: string[]; /** more people than those named */ more: number; draft: boolean; fields: string[]; moves: string | null; told: string[]; levels: WalkLevel[]; problems: string[] }
export interface Walk { order: string | null; orders: string[]; steps: WalkStep[]; approvals: number; problems: number }

/** The steps of a flow in the order this company's documents come. */
function inOrder(flow: Flow, order: SaleOrder | BuyOrder | null): string[] {
  const ids = CATALOG[flow].steps.map(s => s.id)
  const put = (list: string[]) => { const at = Math.min(...list.map(x => ids.indexOf(x))), rest = ids.filter(x => !list.includes(x)); return [...rest.slice(0, at), ...list, ...rest.slice(at)] }
  if (order === 'invoice_first') return put(['invoice', 'delivery_note'])
  if (order === 'pay_first') return put(['invoice', 'payment', 'delivery_note'])
  if (order === 'bill_first') return put(['bill', 'goods_receipt'])
  return ids
}

export function walk(q: { flow: Flow; def: Def; facts: Facts; n: Names; branchId: string; makerId?: string; order?: string; now?: Date
  /** the rule each step waits for, as the test works it out */ holds: { step: string; rule: ApprovalRule | null }[]
  skipped: Map<string, string | null>
  /** the employee a claim or a leave request is for */ about?: Req['about'] }): Walk {
  const { flow, def, n, branchId } = q, now = q.now ?? new Date(), cat = CATALOG[flow], cal = calendarFor(n.calendars, branchId)
  const orders: string[] = flow === 'sales' ? def.rules.saleOrder ?? SALE_DEFAULT : flow === 'purchase' ? def.rules.buyOrder ?? BUY_DEFAULT : []
  const order = (q.order && orders.includes(q.order) ? q.order : orders[0] ?? null) as SaleOrder | BuyOrder | null
  const here = [...n.users].filter(([, u]) => u.active && (u.allBranches || u.branches.includes(branchId)))
  // payroll, customers, suppliers and items belong to the whole company, not to one branch
  const everyone = [...n.users].filter(([, u]) => u.active)
  const services = flow === 'sales' && q.facts.serviceOnly
  const steps = inOrder(flow, order).map((id): WalkStep => {
    const s = cat.steps.find(x => x.id === id)!, mode = def.steps[id] ?? 'optional', hold = q.holds.find(h => h.step === id)
    const doers = (s.gate && WHOLE_COMPANY.includes(s.gate) ? everyone : here).filter(([, u]) => (RIGHTS[flow][id] ?? []).some(([m, a]) => permsCan(n.roles.get(u.roleId)?.perms ?? {}, m, a))).map(([uid, u]) => ({ uid, name: u.name }))
    const state = mode === 'disabled' ? 'off' : services && id === 'delivery_note' ? 'not_needed' : ASIDE.has(id) ? 'aside' : q.skipped.has(id) ? 'skipped' : mode === 'mandatory' ? 'runs' : 'optional'
    const live = state !== 'off' && state !== 'not_needed', problems: string[] = []
    if (live && !doers.length) problems.push(`Nobody in ${n.branches.get(branchId) ?? 'this branch'} can do this step. Give someone the right to do it, or access to the branch.`)
    const levels: WalkLevel[] = []
    if (live && hold?.rule) {
      const rule = hold.rule, maker = q.makerId ?? ''
      // as if it were sent now and each step before it were given at once: who could decide, and when it would be late
      for (const [at, stage] of stagesOf(rule.levels).entries()) {
        const req = { id: '', doc_type: s.gate, doc_id: '', doc_no: '', doc_version: 1, gate: rule.gate, branch_id: s.gate && WHOLE_COMPANY.includes(s.gate) ? '' : branchId, party_name: '', amount: '0', rule, reasons: [], status: 'pending', current_level: stage[0]!, level_started_at: now, escalated: false, note: '', requested_by: maker, requested_at: now, decided_at: null, reassigned_to: null, sides: {}, about: STAFF_DOCS.includes(s.gate!) ? q.about ?? null : null } as unknown as Req
        for (const side of sidesOf(req)) {
          const l = rule.levels[side.current_level - 1]!, able = [...approvers(side, n, [], [])]
          const soon = (h: number | undefined) => h && !at ? workedUntil(cal, now, h * 3600_000)?.toISOString() ?? null : null
          levels.push({ level: side.current_level, people: maker ? able.map(([uid]) => n.users.get(uid)?.name ?? '').filter(Boolean) : levelWho(l, n), remindAt: soon(l.remindAfterHours), lateAt: soon(l.escalateAfterHours) })
          // a position that depends on who sends the document is only known once that is chosen
          const known = maker || !l.positions?.some(x => x !== 'branch_manager')
          if (maker && able.length === 1 && able[0]![0] === maker) problems.push(`Level ${at + 1}: ${n.users.get(maker)?.name ?? 'the sender'} would approve their own document, because nobody else can.`)
          else if (known && able.every(([, v]) => v.slots.every(x => x === 'owner'))) problems.push(`Level ${at + 1} goes to the Owner, because nobody else can approve it here. Set the position under Approvers, or give the approver access to the branch.`)
        }
      }
    }
    const ev = EVENT[flow][id], told = !live || !ev ? [] : [...new Set(def.notifications.filter(x => x.event === ev).flatMap(x => [...(x.maker ? ['the person who raised it'] : []), ...x.roles.map(r => n.roles.get(r)?.name ?? ''), ...x.users.map(u => n.users.get(u)?.name ?? '')]))].filter(Boolean)
    const invoiceAhead = order === 'invoice_first' || order === 'pay_first'
    const moves = !live ? null : order === 'bill_first' && id === 'bill' ? 'The supplier is owed the amount. The value of the goods waits in Goods in Transit.' : order === 'bill_first' && id === 'goods_receipt' ? 'The goods move from Goods in Transit into stock.'
      : invoiceAhead && id === 'invoice' ? 'The income and the VAT are booked, and the customer owes the amount. The goods stay reserved.' : services && id === 'sales_order' ? null : MOVES[flow][id] ?? null
    return { id, label: s.label, state, joined: live && order === 'together' && id === 'invoice' && !services, why: q.skipped.get(id) ?? null, who: live ? doers.slice(0, 4).map(d => d.name) : [], more: live ? Math.max(0, doers.length - 4) : 0,
      draft: live && !!s.draft && def.rules.draft?.[id] !== false, fields: live ? (def.rules.mandatoryFields[id] ?? []).map(f => s.fields?.find(x => x.id === f)?.label ?? f) : [], moves, told, levels, problems }
  })
  return { order, orders, steps, approvals: steps.filter(s => s.state !== 'aside' && q.holds.some(h => h.step === s.id && h.rule) && s.state !== 'off' && s.state !== 'not_needed').length, problems: steps.reduce((x, s) => x + s.problems.length, 0) }
}
/** The saved documents a test can start from, by flow. */
export const SAVED_DOCS: Partial<Record<Flow, (keyof typeof GATES)[]>> = { sales: ['quotation', 'sales_order', 'sales_return'], purchase: ['purchase_order', 'material_request', 'purchase_return'], transfer: ['transfer'] }
