import { isMaster, wholeCompany, type ApprovalRule, type Cond, type Flow, type Level, type Position, type ProcDocType, type Setup } from './process'
import { freeName } from './flowChart'

/* Workflow Studio 2B: ready-made approvals. Each asks one or two amounts and who approves, and makes ordinary rules the
   administrator can change afterwards. Nothing is saved or published by choosing one. */

export type Who = `p:${Position}` | `r:${string}` | `u:${string}` | `g:${string}`
export interface Ask { id: string; label: string; kind: 'number' | 'who' | 'branch'; unit?: 'AED' | '%' | 'hours' | 'days'; start?: number; /** the first of these that exists */ who?: Who[]; /** may be left empty */ optional?: boolean; min?: number; max?: number }
export type Answers = Record<string, string>
export interface Ready { id: string; group: 'Common' | 'Sales' | 'Purchase' | 'Stock and accounts' | 'Staff' | 'New and changed records' | 'Whole process'; name: string; help: string; docs: ProcDocType[] | 'all'; /** a whole process: offered on any document of its flow */ flow?: Flow; asks: Ask[]
  make: (a: Answers, docType: ProcDocType) => Made[]; /** it needs the credit limit rule set to "Send for approval" */ creditApproval?: boolean }
interface Made { doc: ProcDocType; name: string; conditions?: Cond; when?: ApprovalRule['when']; levels: Level[] }

const level = (who: string, name = ''): Level => {
  const [k, id] = [who.slice(0, 1), who.slice(2)]
  return { name, need: 'any', roles: k === 'r' ? [id] : [], users: k === 'u' ? [id] : [], ...(k === 'p' ? { positions: [id as Position] } : {}), ...(k === 'g' ? { groups: [id] } : {}) }
}
const late = (l: Level, a: Answers): Level => Number(a.hours) > 0 ? { ...l, escalateAfterHours: Number(a.hours), escalateToRole: 'owner' } : l
const aed = (s: string | undefined) => Number(s).toLocaleString('en-US')
const M: Who[] = ['p:branch_manager'], F: Who[] = ['r:finance', 'r:owner'], O: Who[] = ['r:owner'], B: Who[] = ['p:reporting_manager']
const who = (id: string, label: string, list: Who[]): Ask => ({ id, label, kind: 'who', who: list })
const HOURS: Ask = { id: 'hours', label: 'Ask the Owner too if nobody decides within', kind: 'number', unit: 'hours', optional: true, min: 0.5, max: 1440 }
const what = (...values: string[]): ApprovalRule['when'] => ({ join: 'all', items: [{ field: 'masterWhat', op: 'in', values }] })
const yes = (field: string): ApprovalRule['when'] => ({ join: 'all', items: [{ field, op: 'yes' }] })

export const READY: Ready[] = [
  { id: 'one', group: 'Common', name: 'One approval', help: 'Every document waits for one person.', docs: 'all', asks: [who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: 'Every document', levels: [late(level(a.w1!), a)] }] },
  { id: 'two', group: 'Common', name: 'Two approvals', help: 'Every document waits for one person, then a second one.', docs: 'all', asks: [who('w1', 'First', M), who('w2', 'Then', F), HOURS],
    make: (a, doc) => [{ doc, name: 'Two approvals', levels: [late(level(a.w1!), a), late(level(a.w2!), a)] }] },
  { id: 'amount', group: 'Common', name: 'Approval by amount', help: 'Small documents go ahead. Larger ones wait for one person, and the largest for two.', docs: 'all',
    asks: [{ id: 'from', label: 'One approval above', kind: 'number', unit: 'AED', start: 5000 }, who('w1', 'Who approves', M), { id: 'big', label: 'Two approvals above', kind: 'number', unit: 'AED', start: 20000 }, who('w2', 'Second approval', F), HOURS],
    // the larger amount first: the first rule that fits is the one used
    make: (a, doc) => [{ doc, name: `Above AED ${aed(a.big)}`, conditions: { amountFrom: Number(a.big) }, levels: [late(level(a.w1!), a), late(level(a.w2!), a)] },
      { doc, name: `Above AED ${aed(a.from)}`, conditions: { amountFrom: Number(a.from) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'split', group: 'Common', name: 'Many small ones', help: 'Several small documents for the same customer, supplier or employee wait for approval once together they pass your limit. A large order made as small ones does not slip through.', docs: ['sales_order', 'purchase_order', 'invoice', 'bill', 'supplier_payment', 'expense_claim'],
    asks: [{ id: 'from', label: 'Together above', kind: 'number', unit: 'AED', start: 5000 }, { id: 'days', label: 'Over how many days, today included', kind: 'number', unit: 'days', start: 7, min: 1, max: 90 }, who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: `Above AED ${aed(a.from)} over ${Math.floor(Number(a.days))} days`, when: { join: 'all', items: [{ field: 'recentTotal', op: 'gt', value: Number(a.from), days: Math.floor(Number(a.days)) }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'branch', group: 'Common', name: 'Approval in one branch', help: 'Only documents of the branch you pick wait for approval.', docs: 'all', asks: [{ id: 'branch', label: 'Branch', kind: 'branch' }, who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: `Branch ${a.branchName ?? ''}`.trim(), conditions: { branchIds: [a.branch!] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'discount', group: 'Sales', name: 'Large discount', help: 'A line discount above your limit waits for approval.', docs: ['quotation', 'sales_order', 'invoice'], asks: [{ id: 'pct', label: 'Line discount above', kind: 'number', unit: '%', start: 10, max: 100 }, who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: `Discount above ${a.pct}%`, conditions: { discountPctAbove: Number(a.pct) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'margin', group: 'Sales', name: 'Low margin', help: 'A sale that earns less than your limit waits for approval.', docs: ['quotation', 'sales_order', 'invoice'], asks: [{ id: 'pct', label: 'Margin below', kind: 'number', unit: '%', start: 10, max: 100 }, who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: `Margin below ${a.pct}%`, conditions: { marginPctBelow: Number(a.pct) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'credit', group: 'Sales', name: 'Customer over credit limit', help: 'The order is sent for approval instead of stopping on credit hold.', docs: ['sales_order'], creditApproval: true, asks: [who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: 'Over credit limit', conditions: { overCreditLimit: true }, levels: [late(level(a.w1!), a)] }] },
  { id: 'newparty', group: 'Common', name: 'New customer or supplier', help: 'The first documents of a new customer or supplier wait for approval.', docs: ['quotation', 'sales_order', 'purchase_order', 'delivery', 'invoice', 'grn', 'bill', 'supplier_payment'], asks: [who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: 'New customer or supplier', when: yes('newParty'), levels: [late(level(a.w1!), a)] }] },
  { id: 'payment', group: 'Purchase', name: 'Supplier payment', help: 'Finance prepares the payment. The Owner approves it before it is posted.', docs: ['supplier_payment'], asks: [{ id: 'from', label: 'Payments above', kind: 'number', unit: 'AED', start: 1000 }, who('w1', 'Who approves', O), HOURS],
    make: (a, doc) => [{ doc, name: `Payments above AED ${aed(a.from)}`, conditions: { amountFrom: Number(a.from) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'match', group: 'Purchase', name: 'Supplier bill does not match', help: 'A bill with a higher price than its order, goods not received yet, or something nobody ordered waits for approval.', docs: ['bill'],
    asks: [{ id: 'pct', label: 'Price above the order by more than', kind: 'number', unit: '%', start: 2, max: 1000 }, who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: 'Bill does not match', when: { join: 'any', items: [{ field: 'billPriceOver', op: 'gt', value: Number(a.pct) }, { field: 'billAhead', op: 'yes' }, { field: 'billOffOrder', op: 'yes' }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'budget', group: 'Stock and accounts', name: 'Over budget', help: 'A cost that takes an account over its budget for the year waits for approval.', docs: ['bill', 'journal'], asks: [{ id: 'pct', label: 'Budget used above', kind: 'number', unit: '%', start: 100, max: 1000 }, who('w1', 'Who approves', O), HOURS],
    make: (a, doc) => [{ doc, name: `Budget used above ${a.pct}%`, when: { join: 'all', items: [{ field: 'budgetUsed', op: 'gt', value: Number(a.pct) }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'transfer', group: 'Stock and accounts', name: 'Stock transfer', help: 'Goods leave a store only after approval.', docs: ['transfer'], asks: [{ id: 'from', label: 'Goods worth more than', kind: 'number', unit: 'AED', start: 5000 }, who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: `Transfers above AED ${aed(a.from)}`, conditions: { amountFrom: Number(a.from) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'stock', group: 'Stock and accounts', name: 'Stock entry and damage', help: 'Stock written off or adjusted by hand waits for two people.', docs: ['stock_entry'], asks: [who('w1', 'First', M), who('w2', 'Then', F), HOURS],
    make: (a, doc) => [{ doc, name: 'Stock entries', levels: [late(level(a.w1!), a), late(level(a.w2!), a)] }] },
  { id: 'journal', group: 'Stock and accounts', name: 'Journal entry', help: 'One person prepares the journal and another approves it.', docs: ['journal'], asks: [who('w1', 'Who approves', O), HOURS],
    make: (a, doc) => [{ doc, name: 'Journal entries', levels: [late(level(a.w1!), a)] }] },
  { id: 'claim', group: 'Staff', name: 'Expense claim', help: 'The employee’s manager approves the claim first. Then it goes to Finance as always.', docs: ['expense_claim'], asks: [{ id: 'from', label: 'Claims above', kind: 'number', unit: 'AED', start: 500 }, who('w1', 'Who approves', B), HOURS],
    make: (a, doc) => [{ doc, name: `Claims above AED ${aed(a.from)}`, conditions: { amountFrom: Number(a.from) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'longleave', group: 'Staff', name: 'Long leave', help: 'Leave longer than your limit needs the employee’s manager first. Then it goes to HR as always.', docs: ['leave'], asks: [{ id: 'days', label: 'Leave longer than', kind: 'number', unit: 'days', start: 5, max: 366 }, who('w1', 'Who approves', B), HOURS],
    make: (a, doc) => [{ doc, name: `Leave over ${a.days} days`, when: { join: 'all', items: [{ field: 'leaveDays', op: 'gt', value: Number(a.days) }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'payroll', group: 'Staff', name: 'Payroll', help: 'One person approves the month HR prepared. Then Finance approves and pays it as always.', docs: ['payroll'], asks: [who('w1', 'Who approves', O), HOURS],
    make: (a, doc) => [{ doc, name: 'Payroll', levels: [late(level(a.w1!), a)] }] },
  { id: 'request', group: 'Purchase', name: 'Purchase request', help: 'A large request needs the manager first. Then it goes to the buyers as always.', docs: ['material_request'], asks: [{ id: 'from', label: 'Requests worth more than', kind: 'number', unit: 'AED', start: 5000 }, who('w1', 'Who approves', M), HOURS],
    make: (a, doc) => [{ doc, name: `Requests above AED ${aed(a.from)}`, conditions: { amountFrom: Number(a.from) }, levels: [late(level(a.w1!), a)] }] },
  { id: 'newrecord', group: 'New and changed records', name: 'New ones only', help: 'A new one waits for one person before documents can use it. Later changes go ahead.', docs: ['customer', 'supplier', 'item'], asks: [who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: `New ${doc}`, when: what('new'), levels: [late(level(a.w1!), a)] }] },
  { id: 'limit', group: 'New and changed records', name: 'High credit limit', help: 'A credit limit above your amount, or no limit at all, waits for approval. The old limit stays in use until then.', docs: ['customer'], asks: [{ id: 'from', label: 'Credit limit above', kind: 'number', unit: 'AED', start: 50000 }, who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: `Credit limit above AED ${aed(a.from)}`, when: { join: 'all', items: [{ field: 'masterWhat', op: 'in', values: ['new', 'credit'] }, { join: 'any', items: [{ field: 'creditLimit', op: 'gt', value: Number(a.from) }, { field: 'noCreditLimit', op: 'yes' }] }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'bank', group: 'New and changed records', name: 'Supplier bank details', help: 'New or changed bank details wait for approval, so no payment goes to an account nobody checked.', docs: ['supplier'], asks: [who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: 'Supplier bank details', when: what('new', 'bank'), levels: [late(level(a.w1!), a)] }] },
  { id: 'price', group: 'New and changed records', name: 'Large price change', help: 'A selling price moved up or down by more than your limit waits for approval. The old price stays in use until then.', docs: ['item'], asks: [{ id: 'pct', label: 'Price changed by more than', kind: 'number', unit: '%', start: 10, max: 1000 }, who('w1', 'Who approves', F), HOURS],
    make: (a, doc) => [{ doc, name: `Price changed by more than ${a.pct}%`, when: { join: 'all', items: [{ field: 'priceChange', op: 'gt', value: Number(a.pct) }] }, levels: [late(level(a.w1!), a)] }] },
  { id: 'p2p', group: 'Whole process', name: 'Purchase to payment', help: 'Large purchase orders and supplier payments wait for approval.', docs: 'all', flow: 'purchase',
    asks: [{ id: 'po', label: 'Purchase orders above', kind: 'number', unit: 'AED', start: 10000 }, who('w1', 'Who approves the order', M), { id: 'pay', label: 'Payments above', kind: 'number', unit: 'AED', start: 5000 }, who('w2', 'Who approves the payment', O), HOURS],
    make: a => [{ doc: 'purchase_order', name: `Purchase orders above AED ${aed(a.po)}`, conditions: { amountFrom: Number(a.po) }, levels: [late(level(a.w1!), a)] },
      { doc: 'supplier_payment', name: `Payments above AED ${aed(a.pay)}`, conditions: { amountFrom: Number(a.pay) }, levels: [late(level(a.w2!), a)] }] },
  { id: 'o2c', group: 'Whole process', name: 'Order to cash', help: 'Large discounts on quotations and orders over the credit limit wait for approval.', docs: 'all', flow: 'sales', creditApproval: true,
    asks: [{ id: 'pct', label: 'Quotation discount above', kind: 'number', unit: '%', start: 10, max: 100 }, who('w1', 'Who approves the discount', M), who('w2', 'Who approves over the credit limit', F), HOURS],
    make: a => [{ doc: 'quotation', name: `Quotation discount above ${a.pct}%`, conditions: { discountPctAbove: Number(a.pct) }, levels: [late(level(a.w1!), a)] },
      { doc: 'sales_order', name: 'Over credit limit', conditions: { overCreditLimit: true }, levels: [late(level(a.w2!), a)] }] },
]

/** The ready-made approvals that suit a document. */
export const readyFor = (docType: ProcDocType, flow: Flow) => READY.filter(r => (r.id === 'amount' && (docType === 'leave' || isMaster(docType))) || (r.id === 'branch' && wholeCompany(docType)) ? false : r.flow ? r.flow === flow : r.docs === 'all' || r.docs.includes(docType))

/** What the form starts with. */
export function startAnswers(r: Ready, s: Pick<Setup, 'roles' | 'branches'>, docType?: ProcDocType): Answers {
  const a: Answers = {}
  for (const q of r.asks) {
    if (q.kind === 'number') a[q.id] = q.start === undefined ? '' : String(q.start)
    else if (q.kind === 'branch') a[q.id] = s.branches[0]?.id ?? ''
    // payroll, customers, suppliers and items have no branch, so nobody is its branch manager: the Owner instead
    else a[q.id] = (docType && wholeCompany(docType) && q.who === M ? O : q.who)?.find(w => w[0] === 'p' || s.roles.some(x => x.id === w.slice(2))) ?? ''
  }
  return a
}
/** What is still missing in the form, in words. */
export function answerProblem(r: Ready, a: Answers, say = (text: string, q = '') => text.replace('{q}', q)): string {
  for (const q of r.asks) {
    const v = (a[q.id] ?? '').trim()
    if (q.kind === 'number') {
      if (!v && q.optional) continue
      const n = Number(v)
      if (!v || !Number.isFinite(n) || n < (q.min ?? 0) || n > (q.max ?? 1e12)) return say('Enter a number for “{q}”.', q.label)
    } else if (!v) return say('Choose “{q}”.', q.label)
  }
  if (r.id === 'amount' && Number(a.big) <= Number(a.from)) return say('The amount for two approvals must be the larger one.')
  return ''
}
/** The rules a ready-made approval gives, with names nothing else uses. */
export function makeReady(r: Ready, a: Answers, docType: ProcDocType, gateOf: (d: ProcDocType) => string, taken: string[], newId: () => string): ApprovalRule[] {
  const names = [...taken]
  return r.make(a, docType).map(m => {
    const name = freeName(m.name, names); names.push(name)
    return { id: newId(), name, gate: gateOf(m.doc), active: true, conditions: m.conditions ?? {}, ...(m.when ? { when: m.when } : {}), separate: true, levels: m.levels }
  })
}
