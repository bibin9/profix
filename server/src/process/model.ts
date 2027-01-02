import { z } from 'zod'
import * as core from '../workflow-core/index.js'

/* Process Setup: the shape of a process definition, the shipped default (the flows exactly as they worked before
   Process Setup), and the catalogue the setup screen is drawn from. Nothing here reads the database. */

export const FLOWS = ['sales', 'purchase', 'transfer', 'books', 'masters', 'crm'] as const
export type Flow = typeof FLOWS[number]
export type StepMode = 'mandatory' | 'optional' | 'disabled'
/** Workflow Studio 1B: documents that post to stock or the books. Each waits as its posting draft (posting_draft.doc_type). */
export const POSTING_DOCS = ['delivery', 'invoice', 'receipt', 'grn', 'bill', 'supplier_payment', 'journal', 'pdc', 'stock_entry', 'landed_cost', 'expense_claim', 'leave'] as const
export type PostingDoc = typeof POSTING_DOCS[number]
/** Workflow Studio 3C: a new customer, supplier or item, or a change to one. Each waits as its master_change (process/masters.ts). */
export const MASTERS = ['customer', 'supplier', 'item'] as const
export type MasterKind = typeof MASTERS[number]
export const isMaster = (t: string): t is MasterKind => (MASTERS as readonly string[]).includes(t)
export type DocType = 'quotation' | 'sales_order' | 'material_request' | 'purchase_order' | 'transfer' | 'sales_return' | 'purchase_return' | 'payroll' | 'commission' | MasterKind | PostingDoc
export const DOC_TYPES: DocType[] = ['quotation', 'sales_order', 'material_request', 'purchase_order', 'transfer', 'sales_return', 'purchase_return', 'payroll', 'commission', ...MASTERS, ...POSTING_DOCS]
export const isPostingDoc = (t: string): t is PostingDoc => (POSTING_DOCS as readonly string[]).includes(t)

/** Where each document stops for approval: the action that waits, and what it is called on the screens. */
export const GATES: Record<DocType, { gate: string; flow: Flow; action: string; label: string; doc: string; table: string }> = {
  quotation: { gate: 'quotation.convert', flow: 'sales', action: 'convert', label: 'Accept quotation (make the sales order)', doc: 'Quotation', table: 'quotation' },
  sales_order: { gate: 'sales_order.confirm', flow: 'sales', action: 'confirm', label: 'Confirm sales order', doc: 'Sales order', table: 'sales_order' },
  // Workflow Studio 3B (23 Dec): what staff ask for. Once approved, each goes on by itself to the approval it always had (process/follow.ts)
  material_request: { gate: 'material_request.submit', flow: 'purchase', action: 'submit', label: 'Send purchase request to the buyers (at cost)', doc: 'Purchase request', table: 'material_request' },
  purchase_order: { gate: 'purchase_order.confirm', flow: 'purchase', action: 'confirm', label: 'Confirm purchase order', doc: 'Purchase order', table: 'purchase_order' },
  transfer: { gate: 'transfer.dispatch', flow: 'transfer', action: 'dispatch', label: 'Dispatch stock transfer', doc: 'Stock transfer', table: 'transfer' },
  // client feedback 16 Dec (8.2, 8.5): a return request is approved before the return (credit or debit note) is posted
  sales_return: { gate: 'sales_return.post', flow: 'sales', action: 'post', label: 'Post sales return (goods back and credit note)', doc: 'Sales return request', table: 'return_request' },
  purchase_return: { gate: 'purchase_return.post', flow: 'purchase', action: 'post', label: 'Post purchase return (goods out and debit note)', doc: 'Purchase return request', table: 'return_request' },
  // Workflow Studio 1B (22 Dec): Submit on the draft of a posting document. Sales and purchase returns have their gates above.
  delivery: { gate: 'delivery.post', flow: 'sales', action: 'submit', label: 'Post delivery note (goods out, at their selling price)', doc: 'Delivery note', table: 'posting_draft' },
  invoice: { gate: 'invoice.post', flow: 'sales', action: 'submit', label: 'Post sales invoice', doc: 'Sales invoice', table: 'posting_draft' },
  receipt: { gate: 'receipt.post', flow: 'sales', action: 'submit', label: 'Post customer receipt', doc: 'Customer receipt', table: 'posting_draft' },
  grn: { gate: 'grn.post', flow: 'purchase', action: 'submit', label: 'Post goods receipt (goods in, at cost before VAT)', doc: 'Goods receipt', table: 'posting_draft' },
  bill: { gate: 'bill.post', flow: 'purchase', action: 'submit', label: 'Post supplier bill', doc: 'Supplier bill', table: 'posting_draft' },
  supplier_payment: { gate: 'supplier_payment.post', flow: 'purchase', action: 'submit', label: 'Post supplier payment', doc: 'Supplier payment', table: 'posting_draft' },
  journal: { gate: 'journal.post', flow: 'books', action: 'submit', label: 'Post journal entry', doc: 'Journal entry', table: 'posting_draft' },
  pdc: { gate: 'pdc.post', flow: 'books', action: 'submit', label: 'Record post-dated cheque', doc: 'Post-dated cheque', table: 'posting_draft' },
  stock_entry: { gate: 'stock_entry.post', flow: 'books', action: 'submit', label: 'Post stock entry or damage (at cost)', doc: 'Stock entry', table: 'posting_draft' },
  landed_cost: { gate: 'landed_cost.post', flow: 'books', action: 'submit', label: 'Post landed cost', doc: 'Landed cost', table: 'posting_draft' },
  expense_claim: { gate: 'expense_claim.submit', flow: 'books', action: 'submit', label: 'Send expense claim to Finance', doc: 'Expense claim', table: 'posting_draft' },
  leave: { gate: 'leave.submit', flow: 'books', action: 'submit', label: 'Send leave request to HR', doc: 'Leave request', table: 'posting_draft' },
  payroll: { gate: 'payroll.submit', flow: 'books', action: 'submit', label: 'Finance approves payroll (net to pay)', doc: 'Payroll', table: 'payroll_run' },
  // 28 Dec: one salesman's commission. Once approved it goes on by itself to the commission approval (process/follow.ts)
  commission: { gate: 'commission.submit', flow: 'books', action: 'submit', label: 'Send sales commission for approval (commission to approve)', doc: 'Commission approval sheet', table: 'commission_sheet' },
  customer: { gate: 'customer.save', flow: 'masters', action: 'save', label: 'Add or change a customer', doc: 'Customer', table: 'master_change' },
  supplier: { gate: 'supplier.save', flow: 'masters', action: 'save', label: 'Add or change a supplier', doc: 'Supplier', table: 'master_change' },
  item: { gate: 'item.save', flow: 'masters', action: 'save', label: 'Add or change an item', doc: 'Item', table: 'master_change' },
}
/** Documents about one employee: the positions of a rule (reporting manager, department head) are that employee's. */
export const STAFF_DOCS: DocType[] = ['expense_claim', 'leave']
/** Documents with no amount of their own. */
export const NO_AMOUNT: DocType[] = ['leave', ...MASTERS]
/** Documents of the whole company, with no branch of their own: only someone with every branch may approve them, except customers,
    suppliers and items, which every branch works with (isMaster). */
export const WHOLE_COMPANY: DocType[] = ['payroll', 'commission', ...MASTERS]
/** What a rule for customers, suppliers and items can look at: what is new or changed. Anything not named here is "other". */
export const MASTER_WHAT = [
  { id: 'new', label: 'A new record' }, { id: 'credit', label: 'Credit limit or payment terms' }, { id: 'bank', label: 'Bank details' }, { id: 'price', label: 'Prices or discount' },
  { id: 'tax', label: 'Name, TRN, VAT or unit' }, { id: 'active', label: 'Made active or inactive' }, { id: 'other', label: 'Anything else (contact, address, notes)' },
] as const
export const LEAVE_TYPES = ['Annual', 'Sick', 'Unpaid'] as const
/** Documents whose waiting approvals may be given many at once, when their rule allows it. Only those that by themselves move
    no money and no stock: approving one lets its maker go on. Everything that posts, and returns, is looked at one by one. */
export const BULK_DOCS: DocType[] = ['quotation', 'sales_order', 'purchase_order', 'transfer', 'material_request', 'leave', ...MASTERS]
export const gateDocType = (gate: string) => DOC_TYPES.find(t => GATES[t].gate === gate)

/** Conditions of an approval rule or an allowed skip. Every condition given must hold. */
export const CondZ = z.object({
  amountFrom: z.number().min(0).max(1e12).optional(),
  amountTo: z.number().min(0).max(1e12).optional(),
  discountPctAbove: z.number().min(0).max(100).optional(),
  marginPctBelow: z.number().min(-1000).max(100).optional(),
  overCreditLimit: z.boolean().optional(),
  itemCategories: z.array(z.string().min(1).max(80)).max(50).optional(),
  branchIds: z.array(z.string().min(1)).max(100).optional(),
  serviceOnly: z.boolean().optional(),
  cashSale: z.boolean().optional(),
  /** a return request marked as a warranty case (16 Dec 8.2) */
  warrantyCase: z.boolean().optional(),
}).strict()
export type Cond = z.infer<typeof CondZ>

/* ---- grouped conditions (Workflow Studio 1A, 22 Dec) ------------------------------------------------------
   A small tree of tests joined by "all of" or "any of", up to three groups deep, over a fixed list of facts the server
   works out itself. There is no formula or code in it. A fact that is not known (a margin on a service) never satisfies
   a comparison; only "is not known" does. */
export const FIELDS = [
  { id: 'amount', label: 'Total (AED, incl. VAT)', type: 'number', unit: 'AED', docs: DOC_TYPES.filter(t => !NO_AMOUNT.includes(t)) },
  // one large document made as several small ones (Codex, SEC-03): the days are part of the condition
  { id: 'recentTotal', label: 'Total over several days, same customer, supplier or employee', type: 'number', unit: 'AED', docs: ['sales_order', 'purchase_order', 'invoice', 'bill', 'supplier_payment', 'expense_claim'] },
  { id: 'discountPct', label: 'Highest line discount', type: 'number', unit: '%', docs: ['quotation', 'sales_order', 'invoice'] },
  { id: 'marginPct', label: 'Lowest margin on a stock line', type: 'number', unit: '%', docs: ['quotation', 'sales_order', 'invoice'] },
  { id: 'creditDays', label: 'Payment terms of the customer or supplier', type: 'number', unit: 'days', docs: ['quotation', 'sales_order', 'purchase_order', 'sales_return', 'purchase_return', 'delivery', 'invoice', 'receipt', 'grn', 'bill', 'supplier_payment', 'pdc', 'landed_cost', 'customer', 'supplier'] },
  { id: 'masterWhat', label: 'What is new or changed', type: 'choice', of: 'masterWhat', docs: MASTERS },
  { id: 'creditLimit', label: 'Credit limit', type: 'number', unit: 'AED', docs: ['customer'] },
  { id: 'noCreditLimit', label: 'No credit limit is set', type: 'yesno', docs: ['customer'] },
  { id: 'salePrice', label: 'Selling price', type: 'number', unit: 'AED', docs: ['item'] },
  { id: 'priceChange', label: 'Selling price goes up or down by', type: 'number', unit: '%', docs: ['item'] },
  { id: 'overCreditLimit', label: 'Customer is over their credit limit', type: 'yesno', docs: ['quotation', 'sales_order', 'invoice'] },
  { id: 'newParty', label: 'New customer or supplier (nothing invoiced yet)', type: 'yesno', docs: ['quotation', 'sales_order', 'purchase_order', 'delivery', 'invoice', 'grn', 'bill', 'supplier_payment'] },
  // a supplier bill against its purchase order and what was received
  { id: 'billPriceOver', label: 'Price above the purchase order', type: 'number', unit: '%', docs: ['bill'] },
  { id: 'billAhead', label: 'Billed before the goods are received', type: 'yesno', docs: ['bill'] },
  { id: 'billOffOrder', label: 'Has a line that is not on a purchase order', type: 'yesno', docs: ['bill'] },
  { id: 'budgetUsed', label: 'Budget used with this document', type: 'number', unit: '%', docs: ['bill', 'journal'] },
  { id: 'serviceOnly', label: 'Services only', type: 'yesno', docs: ['quotation', 'sales_order', 'invoice'] },
  { id: 'warrantyCase', label: 'Warranty case', type: 'yesno', docs: ['sales_return', 'purchase_return'] },
  { id: 'category', label: 'Item category', type: 'choice', of: 'category', docs: ['quotation', 'sales_order', 'material_request', 'purchase_order', 'transfer', 'sales_return', 'purchase_return', 'delivery', 'invoice', 'grn', 'bill', 'stock_entry', 'item'] },
  { id: 'branch', label: 'Branch', type: 'choice', of: 'branch', docs: DOC_TYPES.filter(t => !WHOLE_COMPANY.includes(t)) },
  { id: 'warehouse', label: 'Warehouse', type: 'choice', of: 'warehouse', docs: ['quotation', 'sales_order', 'material_request', 'purchase_order', 'transfer', 'delivery', 'invoice', 'grn', 'stock_entry', 'landed_cost'] },
  { id: 'party', label: 'Customer or supplier', type: 'choice', of: 'party', docs: ['quotation', 'sales_order', 'purchase_order', 'sales_return', 'purchase_return', 'delivery', 'invoice', 'receipt', 'grn', 'bill', 'supplier_payment', 'pdc', 'landed_cost'] },
  { id: 'partyGroup', label: 'Customer group', type: 'choice', of: 'partyGroup', docs: ['quotation', 'sales_order', 'sales_return', 'delivery', 'invoice', 'receipt', 'customer'] },
  { id: 'currency', label: 'Currency', type: 'choice', of: 'currency', docs: ['quotation', 'sales_order', 'purchase_order', 'invoice', 'receipt', 'bill', 'supplier_payment', 'journal'] },
  { id: 'department', label: 'Department of the person sending it', type: 'choice', of: 'department', docs: DOC_TYPES },
  { id: 'leaveDays', label: 'Working days of leave', type: 'number', unit: 'days', docs: ['leave'] },
  { id: 'leaveType', label: 'Type of leave', type: 'choice', of: 'leaveType', docs: ['leave'] },
  { id: 'empDepartment', label: 'Department of the employee', type: 'choice', of: 'department', docs: STAFF_DOCS },
  { id: 'makerRole', label: 'Role of the person sending it', type: 'choice', of: 'role', docs: DOC_TYPES },
] as const
export type FieldId = typeof FIELDS[number]['id']
export const OPS = { number: ['gt', 'gte', 'lt', 'lte', 'between', 'empty'], yesno: ['yes', 'no'], choice: ['in', 'notIn', 'empty'] } as const
const Num = z.number().min(-1e12).max(1e12)
export const TestZ = z.object({
  field: z.enum(FIELDS.map(f => f.id) as [FieldId, ...FieldId[]], 'A condition uses something PROfixs does not know.'),
  op: z.enum(['gt', 'gte', 'lt', 'lte', 'between', 'empty', 'yes', 'no', 'in', 'notIn'], 'A condition compares in a way PROfixs does not know.'),
  value: Num.optional(), to: Num.optional(),
  /** recentTotal only: over how many days, today included */
  days: z.number().int().min(1).max(90).optional(),
  values: z.array(z.string().min(1).max(120)).max(100).optional(),
}).strict()
export type Test = z.infer<typeof TestZ>
export type Group = core.Group<Test>
export type When = Group
export const isGroup = (x: Test | Group): x is Group => core.isGroup(x)
const groupZ = (depth: number): z.ZodType<Group> => z.object({
  join: z.enum(['all', 'any']),
  items: z.array(depth > 1 ? z.union([TestZ, groupZ(depth - 1)]) : TestZ).min(1, 'A group of conditions is empty: add a condition or remove the group.').max(20),
}).strict() as unknown as z.ZodType<Group>
export const WhenZ = groupZ(3)
export const testsOf = (g: Group | undefined): Test[] => core.testsOf<Test>(g)

/** Approvers by position, worked out for each document when it is sent. */
export const POSITIONS = [
  { id: 'reporting_manager', label: 'Reporting manager', help: 'of the person who sends the document' },
  { id: 'branch_manager', label: 'Branch manager', help: 'of the document’s branch' },
  { id: 'department_head', label: 'Department head', help: 'of the sender’s department' },
] as const
export type Position = typeof POSITIONS[number]['id']
/** CRM stage 2a: who can also be asked by an automatic action of the CRM. It is no approver. */
export const CRM_POSITIONS = [{ id: 'sales_manager', label: 'Sales manager', help: 'the manager of the salesperson’s team' }] as const
export type AutoPosition = Position | typeof CRM_POSITIONS[number]['id']

export const LevelZ = z.object({
  name: z.string().trim().max(60).default(''),
  /** any: one of the approvers is enough. all: every role and every user named must approve (in parallel). min: a number of people. */
  need: z.enum(['any', 'all', 'min']).default('any'),
  /** min: at least this many different people of those named */
  min: z.number().int().min(2).max(10).optional(),
  roles: z.array(z.string().min(1)).max(20).default([]),
  users: z.array(z.string().min(1)).max(50).default([]),
  positions: z.array(z.enum(['reporting_manager', 'branch_manager', 'department_head'])).max(3).optional(),
  groups: z.array(z.string().min(1)).max(20).optional(),
  escalateAfterHours: z.number().min(0.01).max(24 * 60).optional(),
  escalateToRole: z.string().min(1).optional(),
  escalateToUser: z.string().min(1).optional(),
  /** a first reminder to those who must approve after this many hours, and again every so many hours until it is decided */
  remindAfterHours: z.number().min(0.01).max(24 * 60).optional(),
  remindEveryHours: z.number().min(0.01).max(24 * 60).optional(),
  /** asked at the same time as the level before it; the document goes on when every one of them has approved */
  with: z.literal(true).optional(),
}).strict().refine(l => l.roles.length + l.users.length + (l.positions?.length ?? 0) + (l.groups?.length ?? 0) > 0, 'Choose at least one approver (a position, a role, a group or a user).')
  .refine(l => l.need !== 'min' || !!l.min, 'Say how many people must approve.')
  .refine(l => !l.escalateAfterHours || !!(l.escalateToRole || l.escalateToUser), 'Choose who the approval escalates to.')
  .refine(l => !l.remindEveryHours || !!l.remindAfterHours, 'Say when the first reminder is sent.')
  .refine(l => !l.remindAfterHours || !l.escalateAfterHours || l.remindAfterHours < l.escalateAfterHours, 'The first reminder must come before the approval escalates.')
export type Level = z.infer<typeof LevelZ>

export const ApprovalRuleZ = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1, 'Give the rule a name.').max(80),
  gate: z.string(),
  active: z.boolean().default(true),
  conditions: CondZ.default({}),
  /** grouped conditions, on top of the ones above: both must hold */
  when: WhenZ.optional(),
  /** true: someone who approved one level is not asked again at a later one */
  separate: z.boolean().optional(),
  /** false: an Owner may not approve a document they sent themselves, while another approver exists */
  ownerSelf: z.boolean().optional(),
  /** its documents may be approved together with others in My Tasks (only BULK_DOCS) */
  bulk: z.literal(true).optional(),
  levels: z.array(LevelZ).min(1, 'Add at least one approval level.').max(5).refine(l => !l[0]?.with, 'The first approval of a rule has none before it, so it cannot be asked at the same time as one.'),
}).strict()
export type ApprovalRule = z.infer<typeof ApprovalRuleZ>
/** The steps of a rule's approvals: level numbers (from 1), those asked at the same time together. */
export { stagesOf } from '../workflow-core/index.js'

export const SkipZ = z.object({ step: z.string(), name: z.string().trim().max(80).default(''), conditions: CondZ }).strict()
export type Skip = z.infer<typeof SkipZ>

export const EVENTS = [
  { id: 'approval.requested', label: 'Sent for approval', group: 'Approvals' },
  { id: 'approval.approved', label: 'Approved', group: 'Approvals' },
  { id: 'approval.rejected', label: 'Rejected', group: 'Approvals' },
  { id: 'approval.sent_back', label: 'Sent back for revision', group: 'Approvals' },
  { id: 'approval.reminder', label: 'Reminder (still waiting for approval)', group: 'Approvals' },
  { id: 'approval.escalated', label: 'Escalated (not decided in time)', group: 'Approvals' },
  { id: 'quotation.accepted', label: 'Quotation accepted', group: 'Steps', flow: 'sales' },
  { id: 'sales_order.confirmed', label: 'Sales order confirmed', group: 'Steps', flow: 'sales' },
  { id: 'delivery.posted', label: 'Delivery note sent', group: 'Steps', flow: 'sales' },
  { id: 'invoice.posted', label: 'Invoice posted', group: 'Steps', flow: 'sales' },
  { id: 'purchase_order.confirmed', label: 'Purchase order confirmed', group: 'Steps', flow: 'purchase' },
  { id: 'goods_receipt.posted', label: 'Goods received', group: 'Steps', flow: 'purchase' },
  { id: 'transfer.dispatched', label: 'Transfer dispatched', group: 'Steps', flow: 'transfer' },
  { id: 'transfer.received', label: 'Transfer received', group: 'Steps', flow: 'transfer' },
] as const
export type EventId = typeof EVENTS[number]['id']

/* ---- what PROfixs does by itself (Workflow Studio, Phase 3 step 4) -------------------------------------------
   One sentence each: when a document waits at a step (at once, or for so many days), make a task for someone, or prepare the
   next document as a draft with its task, or tell an outside system (process/links.ts). Chosen from these fixed lists. Nothing here
   posts, approves or pays anything. */
export const TRIGGERS = [
  { flow: 'sales', id: 'quotation', step: 'quotation', label: 'Quotation sent, customer has not ordered yet', event: 'quotation.sent', said: 'Quotation sent', kind: 'quotation', amount: true, party: true },
  { flow: 'sales', id: 'sales_order', step: 'sales_order', label: 'Sales order made, not confirmed yet', event: 'sales_order.created', said: 'Sales order made', kind: 'sales_order', amount: true, party: true },
  { flow: 'sales', id: 'delivery_note', step: 'delivery_note', label: 'Sales order confirmed, goods not delivered yet', event: 'sales_order.confirmed', said: 'Sales order confirmed', kind: 'sales_order', amount: true, party: true, draft: 'delivery' },
  { flow: 'sales', id: 'invoice', step: 'invoice', label: 'Goods delivered, not invoiced yet', event: 'delivery.posted', said: 'Goods delivered', kind: 'delivery_note', amount: false, party: true, draft: 'invoice' },
  { flow: 'sales', id: 'invoice_first', step: 'invoice', label: 'Order of services confirmed, not invoiced yet', event: 'service_order.confirmed', said: 'Order of services confirmed', kind: 'sales_order', amount: true, party: true, draft: 'invoice' },
  { flow: 'sales', id: 'payment', step: 'payment', label: 'Sales invoice posted, not paid yet', event: 'invoice.posted', said: 'Sales invoice posted', kind: 'sales_invoice', amount: true, party: true },
  { flow: 'purchase', id: 'material_request', step: 'material_request', label: 'Purchase request sent, not decided yet', event: 'purchase_request.sent', said: 'Purchase request sent', kind: 'material_request', amount: false, party: false },
  { flow: 'purchase', id: 'rfq', step: 'rfq', label: 'Supplier quotes asked, no order yet', event: 'rfq.sent', said: 'Supplier quotes asked', kind: 'rfq', amount: false, party: false },
  { flow: 'purchase', id: 'purchase_order', step: 'purchase_order', label: 'Purchase order made, not confirmed yet', event: 'purchase_order.created', said: 'Purchase order made', kind: 'purchase_order', amount: true, party: true },
  { flow: 'purchase', id: 'goods_receipt', step: 'goods_receipt', label: 'Purchase order confirmed, goods not received yet', event: 'purchase_order.confirmed', said: 'Purchase order confirmed', kind: 'purchase_order', amount: true, party: true },
  { flow: 'purchase', id: 'bill', step: 'bill', label: 'Goods received, no supplier bill yet', event: 'goods_receipt.posted', said: 'Goods received', kind: 'goods_receipt', amount: false, party: true },
  { flow: 'purchase', id: 'payment', step: 'payment', label: 'Supplier bill posted, not paid yet', event: 'bill.posted', said: 'Supplier bill posted', kind: 'purchase_bill', amount: true, party: true },
  { flow: 'transfer', id: 'dispatch', step: 'dispatch', label: 'Transfer made, goods not sent yet', event: 'transfer.created', said: 'Transfer made', kind: 'transfer', amount: false, party: false },
  { flow: 'transfer', id: 'receive', step: 'receive', label: 'Transfer sent, goods not received yet', event: 'transfer.sent', said: 'Transfer sent', kind: 'transfer', amount: false, party: false },
  { flow: 'books', id: 'expense_claim', step: 'expense_claim', label: 'Expense claim sent, not decided yet', event: 'expense_claim.sent', said: 'Expense claim sent', kind: 'expense_claim', amount: true, party: false },
  { flow: 'books', id: 'expense_paid', step: 'expense_claim', label: 'Expense claim approved, not paid yet', event: 'expense_claim.approved', said: 'Expense claim approved', kind: 'expense_claim', amount: true, party: false },
  { flow: 'books', id: 'leave', step: 'leave', label: 'Leave request sent, not decided yet', event: 'leave.sent', said: 'Leave request sent', kind: 'leave', amount: false, party: false },
  // CRM stage 2a. `before`: the days count down to its date. `again`: it may happen to the same record more than once
  { flow: 'crm', id: 'lead', step: 'lead', label: 'New lead, not contacted yet', event: 'lead.created', said: 'New lead', kind: 'crm_lead', amount: true, party: false },
  { flow: 'crm', id: 'lead_open', step: 'lead', label: 'Lead contacted, not converted or closed yet', event: 'lead.contacted', said: 'Lead contacted', kind: 'crm_lead', amount: true, party: false },
  { flow: 'crm', id: 'deal_quiet', step: 'deal', label: 'Open deal with no follow-up planned', event: 'deal.quiet', said: 'Deal left without a follow-up', kind: 'deal', amount: true, party: true, again: true },
  { flow: 'crm', id: 'deal_late', step: 'deal', label: 'Open deal past its expected close date', event: 'deal.late', said: 'Deal past its expected close date', kind: 'deal', amount: true, party: true, again: true },
  { flow: 'crm', id: 'deal_lost', step: 'deal', label: 'Deal lost, customer not asked why yet', event: 'deal.lost', said: 'Deal lost', kind: 'deal', amount: true, party: true, again: true },
  { flow: 'crm', id: 'quote_expiring', step: 'quote', label: 'Quotation about to expire, not ordered yet', event: 'quotation.expiring', said: 'Quotation about to expire', kind: 'quotation', amount: true, party: true, before: true },
  { flow: 'crm', id: 'invoice_overdue', step: 'care', label: 'Sales invoice past its due date, not paid yet', event: 'invoice.overdue', said: 'Sales invoice past its due date', kind: 'sales_invoice', amount: true, party: true },
  { flow: 'crm', id: 'customer_quiet', step: 'care', label: 'Customer has not bought again since the last invoice', event: 'customer.quiet', said: 'Last invoice of a customer', kind: 'sales_invoice', amount: false, party: true },
  // CRM stage 3c
  { flow: 'crm', id: 'ticket_new', step: 'care', label: 'New complaint, nobody started on it yet', event: 'complaint.created', said: 'New complaint', kind: 'crm_ticket', amount: false, party: true },
  { flow: 'crm', id: 'ticket_late', step: 'care', label: 'Complaint past its time, not resolved yet', event: 'complaint.late', said: 'Complaint past its time', kind: 'crm_ticket', amount: false, party: true, again: true },
] as const satisfies readonly { flow: Flow; id: string; step: string; label: string; event: string; said: string; kind: string; amount: boolean; party: boolean; draft?: 'delivery' | 'invoice'; before?: true; again?: true }[]
export type Trigger = { flow: Flow; id: string; step: string; label: string; /** its name in a message to an outside system: never changed, others build on it */ event: string; /** the moment itself, for a message sent at once */ said: string; kind: typeof TRIGGERS[number]['kind']; amount: boolean; party: boolean; draft?: 'delivery' | 'invoice'; /** the days count down to its date */ before?: true; /** may happen to the same record more than once */ again?: true }
export const triggerOf = (flow: Flow, id: string): Trigger | undefined => TRIGGERS.find(t => t.flow === flow && t.id === id)
export const AutomationZ = z.object({
  id: z.string().min(1).max(60),
  active: z.boolean().default(true),
  /** what it waits for: one of TRIGGERS of its flow */
  on: z.string(),
  /** 0: as soon as it happens; else once the document has waited this many days */
  days: z.number().int().min(0).max(365).default(0),
  act: z.enum(['task', 'draft', 'send', 'followup', 'notify']).default('task'),
  /** followup (CRM): what is planned for the salesperson; notify (CRM): a message only, nothing to do */
  followUp: z.enum(['Call', 'Visit', 'Meeting', 'Email', 'Task']).optional(),
  /** send: the outside system that is told */
  link: z.string().min(1).max(80).optional(),
  title: z.string().trim().min(3, 'Say what is to be done (at least 3 characters).').max(120),
  /** who gets it: the person who made the document, and anyone named as on an approval */
  maker: z.boolean().default(false),
  roles: z.array(z.string().min(1)).max(20).default([]),
  users: z.array(z.string().min(1)).max(50).default([]),
  positions: z.array(z.enum(['reporting_manager', 'branch_manager', 'department_head', 'sales_manager'])).max(4).default([]),
  groups: z.array(z.string().min(1)).max(20).default([]),
  /** to be done within this many days; left out: no date */
  due: z.number().int().min(0).max(365).optional(),
  /** told by email too, besides the bell */
  email: z.literal(true).optional(),
  /** stays until someone says it is done, also when the document has moved on */
  stays: z.literal(true).optional(),
  amountFrom: z.number().min(0).max(1e12).optional(),
  branchIds: z.array(z.string().min(1)).max(100).optional(),
  partyIds: z.array(z.string().min(1)).max(100).optional(),
}).strict().refine(a => a.act === 'send' ? !!a.link : !a.link, 'Choose the outside system.').refine(a => (a.act === 'followup') === !!a.followUp, 'Choose the kind of follow-up.').refine(a => a.act === 'send' || a.maker || a.roles.length + a.users.length + a.positions.length + a.groups.length > 0, 'Choose who gets the task.')
export type Automation = z.infer<typeof AutomationZ>

export const NotifyZ = z.object({
  event: z.string(),
  maker: z.boolean().default(false),
  approvers: z.boolean().default(false),
  roles: z.array(z.string().min(1)).max(20).default([]),
  users: z.array(z.string().min(1)).max(50).default([]),
  channels: z.array(z.enum(['inapp', 'email'])).min(1).max(2).default(['inapp']),
}).strict()
export type Notify = z.infer<typeof NotifyZ>

/**
 * Workflow Studio 2A (23 Dec): the order the documents of a sale or a purchase come in. A fixed list, each one built and
 * tested, so stock, cost and the books stay right in every one of them. The first one chosen is the standard.
 */
export const SALE_ORDERS = [
  { id: 'delivery_first', label: 'Delivery note, then invoice', help: 'The goods go out on a delivery note. The invoice bills what went out.' },
  { id: 'together', label: 'Delivery note and invoice together', help: 'One step sends the goods and raises their invoice.' },
  { id: 'invoice_first', label: 'Invoice, then delivery note', help: 'The invoice is raised first and the income is booked with it. The goods stay reserved; stock and cost move when they go out.' },
  { id: 'pay_first', label: 'Invoice, payment, then delivery note', help: 'As the invoice first, and the goods go out only once the invoice is fully paid. It cannot be mixed with the others.' },
] as const
export type SaleOrder = typeof SALE_ORDERS[number]['id']
export const BUY_ORDERS = [
  { id: 'receipt_first', label: 'Goods receipt, then bill', help: 'The goods come in first. The bill follows for what was received. An overseas supplier may still be billed first, as always.' },
  { id: 'bill_first', label: 'Bill, then goods receipt', help: 'The supplier bill comes first and its value waits in Goods in Transit. The goods receipt moves it into stock.' },
] as const
export type BuyOrder = typeof BUY_ORDERS[number]['id']
/** What every company follows until it chooses: exactly how PROfixs worked before the choice. */
export const SALE_DEFAULT: SaleOrder[] = ['delivery_first', 'together']
export const BUY_DEFAULT: BuyOrder[] = ['receipt_first']
/** May an order's goods be invoiced before they go out? */
export const invoicesAhead = (o: readonly SaleOrder[]) => o.includes('invoice_first') || o.includes('pay_first')

export interface Rules {
  /** sales: block = stop over the limit (Finance can release), approval = send for approval instead, off = no limit check */
  creditLimit?: 'block' | 'approval' | 'refuse' | 'warn' | 'off'
  partialDelivery?: boolean
  partialInvoice?: boolean
  /** Client list 23 Dec (DN-04): goods may go out on a delivery note before the store holds them, by a role with that right.
   *  Off (the default): a delivery without stock is refused. */
  deliverNoStock?: boolean
  /** Client list 23 Dec (DA-02): deposits set against an invoice as it is posted: never, its own order's, or the customer's general ones too. */
  depositAuto?: 'off' | 'order' | 'all'
  partialReceipt?: boolean
  /** company = one series per document type; branch = a series per branch, with the branch code in the number */
  numbering?: 'company' | 'branch'
  /** fields that must be filled, by step: { sales_order: ['customerRef'] } */
  mandatoryFields?: Record<string, string[]>
  /** 21 Dec (client): Save makes a draft first, then Submit moves it on (PROfixs concept). A step set to false here saves and
   *  submits in one go, through the same approval flow. Steps left out keep the draft. { quotation: false } */
  draft?: Record<string, boolean>
  /** 22 Dec (client): who may delete or amend a posted document of this step (BR-105). Steps left out: the Owner and Finance.
   *  { invoice: 'owner' } lets only the Owner; 'off' lets no one (reverse it with its return or a journal instead). */
  posted?: Record<string, 'owner_finance' | 'owner' | 'off'>
  /** Workflow Studio 2A: the orders of documents a sale from a sales order may follow, the standard one first */
  saleOrder?: SaleOrder[]
  /** Workflow Studio 2A: the same for a purchase from a purchase order */
  buyOrder?: BuyOrder[]
}
export interface Def { steps: Record<string, StepMode>; skips: Skip[]; rules: Required<Rules>; approvals: ApprovalRule[]; notifications: Notify[]; /** left out while there are none, so that a setup without them stays what it was */ automations?: Automation[] }
/** What one scope (company, branch, department) sets itself; anything left out comes from the scope above. */
export type Override = { steps?: Record<string, StepMode>; skips?: Skip[]; rules?: Rules; approvals?: ApprovalRule[]; notifications?: Notify[]; automations?: Automation[] }

interface StepInfo { id: string; label: string; modes: StepMode[]; locked?: string; gate?: DocType; help: Partial<Record<StepMode, string>>; fields?: { id: string; label: string }[]; skippable?: boolean; draft?: boolean
  /** BR-105: a posted document of this step can be deleted or amended; Process Setup says by whom */
  posted?: boolean }

export const CATALOG: Record<Flow, { label: string; steps: StepInfo[]; rules: (keyof Rules)[] }> = {
  sales: {
    label: 'Sales',
    rules: ['creditLimit', 'partialDelivery', 'partialInvoice', 'deliverNoStock', 'depositAuto', 'numbering', 'saleOrder'],
    steps: [
      { id: 'enquiry', label: 'Enquiry', modes: ['optional', 'disabled'], draft: true, help: { optional: 'Enquiries can be recorded and quoted.', disabled: 'New enquiries are switched off.' } },
      { id: 'quotation', label: 'Quotation', modes: ['optional', 'mandatory', 'disabled'], gate: 'quotation', skippable: true, draft: true,
        fields: [{ id: 'notes', label: 'Notes' }],
        help: { optional: 'A sale may start with a quotation or straight at the sales order.', mandatory: 'Every sales order must come from an accepted quotation.', disabled: 'New quotations are switched off.' } },
      { id: 'sales_order', label: 'Sales order', modes: ['optional', 'mandatory'], gate: 'sales_order', skippable: true, draft: true,
        fields: [{ id: 'customerRef', label: 'Customer PO / reference' }, { id: 'notes', label: 'Notes' }],
        help: { optional: 'An invoice or delivery note may be raised without a sales order.', mandatory: 'No invoice or delivery note without a sales order.' } },
      { id: 'delivery_note', label: 'Delivery note', modes: ['mandatory'], gate: 'delivery', draft: true, posted: true, locked: 'Built in: stock items go out on a delivery note. The order of documents says if it comes before or after the invoice. Services have no delivery.', help: {} },
      { id: 'invoice', label: 'Tax invoice', modes: ['mandatory'], gate: 'invoice', draft: true, posted: true, locked: 'Built in: every sale ends in a tax invoice.', help: {} },
      { id: 'delivery_receipt', label: 'Customer delivery receipt', modes: ['optional', 'disabled'], help: { optional: 'The customer\'s signed receipt can be recorded on the invoice.', disabled: 'Delivery receipts are not recorded.' } },
      { id: 'payment', label: 'Customer payment', modes: ['mandatory'], gate: 'receipt', draft: true, posted: true, locked: 'Built in: Finance records the receipt against the invoice.', help: {} },
      { id: 'sales_return', label: 'Sales return / credit note', modes: ['optional', 'disabled'], draft: true, help: { optional: 'Finance can issue credit notes and take goods back.', disabled: 'Credit notes are switched off.' } },
      { id: 'sales_return_request', label: 'Sales return request (approve before posting)', modes: ['optional', 'mandatory'], gate: 'sales_return',
        help: { optional: 'A return posts at once, unless an approval rule for returns holds it for approval first.', mandatory: 'Every sales return is raised as a return request first. It posts the goods back and the credit note once approved (where a rule applies).' } },
    ],
  },
  purchase: {
    label: 'Purchase',
    rules: ['partialReceipt', 'numbering', 'buyOrder'],
    steps: [
      { id: 'material_request', label: 'Purchase request', modes: ['optional', 'mandatory', 'disabled'], gate: 'material_request', draft: true, help: { optional: 'Buying may start with a request or straight at the order.', mandatory: 'Supplier quotes and purchase orders must come from an approved request.', disabled: 'New purchase requests are switched off.' } },
      { id: 'rfq', label: 'Supplier quotes (RFQ)', modes: ['optional', 'mandatory', 'disabled'], skippable: true, draft: true, help: { optional: 'Quotes can be compared before ordering.', mandatory: 'Every purchase order must come from an awarded request for quotation.', disabled: 'Requests for quotation are switched off.' } },
      { id: 'purchase_order', label: 'Purchase order', modes: ['optional', 'mandatory'], gate: 'purchase_order', skippable: true, draft: true,
        fields: [{ id: 'supplierRef', label: 'Supplier reference' }, { id: 'expectedDate', label: 'Expected date' }, { id: 'notes', label: 'Notes' }],
        help: { optional: 'Goods may be received without a purchase order.', mandatory: 'No goods receipt without a purchase order.' } },
      { id: 'goods_receipt', label: 'Goods receipt (GRN)', modes: ['mandatory'], gate: 'grn', draft: true, posted: true, locked: 'Built in: stock comes in on a goods receipt.', help: {} },
      { id: 'bill', label: 'Supplier bill', modes: ['mandatory'], gate: 'bill', draft: true, posted: true, locked: 'Built in: Finance enters the supplier\'s invoice. The order of documents says if it comes after or before the goods.', help: {} },
      { id: 'payment', label: 'Supplier payment', modes: ['mandatory'], gate: 'supplier_payment', draft: true, posted: true, locked: 'Built in: Finance pays against the bill.', help: {} },
      { id: 'purchase_return', label: 'Purchase return', modes: ['optional', 'disabled'], draft: true, help: { optional: 'Goods can be sent back to the supplier.', disabled: 'Purchase returns are switched off.' } },
      { id: 'purchase_return_request', label: 'Purchase return request (approve before posting)', modes: ['optional', 'mandatory'], gate: 'purchase_return',
        help: { optional: 'A purchase return posts at once, unless an approval rule for returns holds it for approval first.', mandatory: 'Every purchase return is raised as a return request first. It posts the goods out and the debit note once approved (where a rule applies).' } },
    ],
  },
  transfer: {
    label: 'Stock transfer',
    rules: ['numbering'],
    steps: [
      { id: 'transfer', label: 'Transfer request (draft)', modes: ['mandatory'], gate: 'transfer', draft: true, fields: [{ id: 'notes', label: 'Notes' }], locked: 'Built in: a transfer starts as a draft; stock does not move yet.', help: {} },
      { id: 'dispatch', label: 'Dispatch', modes: ['mandatory'], locked: 'Built in: the sending store dispatches; the stock is in transit.', help: {} },
      { id: 'receive', label: 'Receive', modes: ['mandatory'], locked: 'Built in: the receiving store receives all or part.', help: {} },
    ],
  },
  // BRD 20 Dec (BR-104 stage 3): documents outside the sales and purchase flows that post to stock or the books, and staff claims and leave. Each is
  // saved as a draft and posted on Submit; the switch makes Save post at once instead.
  books: {
    label: 'Accounts, stock and staff entries',
    rules: [],
    steps: [
      { id: 'journal', label: 'Journal entry', modes: ['mandatory'], gate: 'journal', draft: true, locked: 'Built in: Finance posts manual journals; debits equal credits.', help: {} },
      { id: 'pdc', label: 'Post-dated cheque', modes: ['mandatory'], gate: 'pdc', draft: true, locked: 'Built in: cheques received from customers and issued to suppliers, cleared on their date.', help: {} },
      { id: 'stock_entry', label: 'Stock entry and damage', modes: ['mandatory'], gate: 'stock_entry', draft: true, locked: 'Built in: stock issued, received or written off as damaged, with its reason.', help: {} },
      { id: 'landed_cost', label: 'Landed cost', modes: ['mandatory'], gate: 'landed_cost', draft: true, locked: 'Built in: freight, duty and other charges spread over a goods receipt.', help: {} },
      { id: 'stock_count', label: 'Stock count', modes: ['mandatory'], draft: true, locked: 'Built in: the counted quantities; the differences are posted as an adjustment.', help: {} },
      { id: 'expense_claim', label: 'Expense claim', modes: ['mandatory'], gate: 'expense_claim', draft: true, locked: 'Built in: a submitted claim waits for Finance to approve and reimburse it.', help: {} },
      { id: 'leave', label: 'Leave request', modes: ['mandatory'], gate: 'leave', draft: true, locked: 'Built in: a submitted request waits for HR to approve it.', help: {} },
      { id: 'commission', label: 'Sales commission', modes: ['mandatory'], gate: 'commission', locked: 'Built in: a commission approval sheet is submitted, then approved by Finance or a sales manager, and paid with payroll or from the bank.', help: {} },
      { id: 'payroll', label: 'Payroll', modes: ['mandatory'], gate: 'payroll', locked: 'Built in: HR prepares the month, and Finance approves it and pays the salaries.', help: {} },
    ],
  },
  // Workflow Studio 3C (23 Dec): the records every document is made with. Saved as always; a rule can hold a new one, or a change, until it is approved
  masters: {
    label: 'Customers, suppliers and items',
    rules: [],
    steps: [
      { id: 'customer', label: 'Customer', modes: ['mandatory'], gate: 'customer', locked: 'Built in: saved from the customer form, or while making a document. A rule can ask for approval first.', help: {} },
      { id: 'supplier', label: 'Supplier', modes: ['mandatory'], gate: 'supplier', locked: 'Built in: saved from the supplier form, or while making a document. A rule can ask for approval first.', help: {} },
      { id: 'item', label: 'Item', modes: ['mandatory'], gate: 'item', locked: 'Built in: saved from the item form, or while making a document. A rule can ask for approval first.', help: {} },
    ],
  },
  // CRM stage 2a: no approvals of its own (a quotation is approved in the sales flow); here is only what PROfixs does by itself
  crm: {
    label: 'CRM',
    rules: [],
    steps: [
      { id: 'lead', label: 'Lead', modes: ['mandatory'], locked: 'Built in: a new lead is given to a salesperson (CRM Settings, lead assignment), contacted, and converted to a customer or closed.', help: {} },
      { id: 'deal', label: 'Deal', modes: ['mandatory'], locked: 'Built in: a deal moves through the stages of your pipeline until it is won or lost.', help: {} },
      { id: 'quote', label: 'Quotation', modes: ['mandatory'], locked: 'Built in: the quotation is made and approved in the Sales flow. Here PROfixs can remind before it expires.', help: {} },
      { id: 'care', label: 'Customer after the sale', modes: ['mandatory'], locked: 'Built in: overdue invoices, and customers who have stopped buying.', help: {} },
    ],
  },
}

const APPROVAL_NOTIFY: Notify[] = [
  { event: 'approval.requested', maker: false, approvers: true, roles: [], users: [], channels: ['inapp'] },
  { event: 'approval.escalated', maker: false, approvers: true, roles: [], users: [], channels: ['inapp'] },
  { event: 'approval.approved', maker: true, approvers: false, roles: [], users: [], channels: ['inapp'] },
  { event: 'approval.rejected', maker: true, approvers: false, roles: [], users: [], channels: ['inapp'] },
  { event: 'approval.sent_back', maker: true, approvers: false, roles: [], users: [], channels: ['inapp'] },
]

/** The shipped default: the flows exactly as they worked before Process Setup. No approvals, nothing switched off. */
export function defaultDef(flow: Flow): Def {
  const steps: Record<string, StepMode> = {}
  for (const s of CATALOG[flow].steps) steps[s.id] = s.locked ? 'mandatory' : 'optional'
  return {
    steps, skips: [],
    rules: { creditLimit: 'block', partialDelivery: true, partialInvoice: true, partialReceipt: true, deliverNoStock: false, depositAuto: 'order', numbering: 'company', mandatoryFields: {}, draft: {}, posted: {}, saleOrder: [...SALE_DEFAULT], buyOrder: [...BUY_DEFAULT] },
    approvals: [], notifications: APPROVAL_NOTIFY.map(n => ({ ...n })),
  }
}

/** Lay one scope's settings over the definition from the scope above it. */
export function applyOverride(base: Def, o: Override | null | undefined): Def {
  if (!o) return base
  return {
    steps: { ...base.steps, ...(o.steps ?? {}) },
    skips: o.skips ?? base.skips,
    rules: { ...base.rules, ...(o.rules ?? {}), mandatoryFields: { ...base.rules.mandatoryFields, ...(o.rules?.mandatoryFields ?? {}) }, draft: { ...(base.rules.draft ?? {}), ...(o.rules?.draft ?? {}) }, posted: { ...(base.rules.posted ?? {}), ...(o.rules?.posted ?? {}) } },
    approvals: o.approvals ?? base.approvals,
    notifications: o.notifications ?? base.notifications,
    ...(o.automations ?? base.automations ? { automations: o.automations ?? base.automations } : {}),
  }
}

/** A stable text of a value (keys sorted), for comparing and hashing definitions. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v as object).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}

/** Check one scope's settings for a flow; returns it cleaned, or throws a message an admin can act on. */
export function parseOverride(flow: Flow, raw: unknown): Override {
  const cat = CATALOG[flow]
  const stepIds = new Set(cat.steps.map(s => s.id))
  const gates = new Set(cat.steps.filter(s => s.gate).map(s => GATES[s.gate!].gate))
  const Z = z.object({
    steps: z.record(z.string(), z.enum(['mandatory', 'optional', 'disabled'])).optional(),
    skips: z.array(SkipZ).max(20).optional(),
    rules: z.object({
      creditLimit: z.enum(['block', 'approval', 'refuse', 'warn', 'off']).optional(),
      partialDelivery: z.boolean().optional(), partialInvoice: z.boolean().optional(), partialReceipt: z.boolean().optional(), deliverNoStock: z.boolean().optional(), depositAuto: z.enum(['off', 'order', 'all']).optional(),
      numbering: z.enum(['company', 'branch']).optional(),
      mandatoryFields: z.record(z.string(), z.array(z.string()).max(10)).optional(),
      draft: z.record(z.string(), z.boolean()).optional(),
      posted: z.record(z.string(), z.enum(['owner_finance', 'owner', 'off'])).optional(),
      saleOrder: z.array(z.enum(['delivery_first', 'together', 'invoice_first', 'pay_first'])).min(1, 'Choose the standard order of the sales documents.').max(4).optional(),
      buyOrder: z.array(z.enum(['receipt_first', 'bill_first'])).min(1, 'Choose the standard order of the purchase documents.').max(2).optional(),
    }).strict().optional(),
    approvals: z.array(ApprovalRuleZ).max(30).optional(),
    notifications: z.array(NotifyZ).max(40).optional(),
    automations: z.array(AutomationZ).max(30).optional(),
  }).strict()
  const o = Z.parse(raw ?? {})
  const bad = (m: string): never => { throw new Error(m) }
  for (const [id, mode] of Object.entries(o.steps ?? {})) {
    const s = cat.steps.find(x => x.id === id) ?? bad(`${id} is not a step of the ${cat.label} flow.`)
    if (s.locked) bad(`${s.label} is built in and cannot be changed.`)
    if (!s.modes.includes(mode)) bad(`${s.label} cannot be set to ${mode}.`)
  }
  for (const k of Object.keys(o.rules ?? {})) if (k !== 'mandatoryFields' && k !== 'draft' && k !== 'posted' && !cat.rules.includes(k as keyof Rules)) bad(`${k} is not a rule of the ${cat.label} flow.`)
  for (const list of [o.rules?.saleOrder, o.rules?.buyOrder]) if (list && new Set<string>(list).size !== list.length) bad('An order of documents is chosen twice.')
  if (o.rules?.saleOrder?.includes('pay_first') && o.rules.saleOrder.length > 1) bad('Payment before delivery cannot be mixed with another order: the goods could then go out unpaid.')
  for (const [step, fields] of Object.entries(o.rules?.mandatoryFields ?? {})) {
    const s = cat.steps.find(x => x.id === step) ?? bad(`${step} is not a step of the ${cat.label} flow.`)
    for (const f of fields) if (!s.fields?.some(x => x.id === f)) bad(`${f} cannot be made mandatory on ${s.label}.`)
  }
  for (const step of Object.keys(o.rules?.draft ?? {})) {
    const s = cat.steps.find(x => x.id === step) ?? bad(`${step} is not a step of the ${cat.label} flow.`)
    if (!s.draft) bad(`${s.label} has no draft to switch off.`)
  }
  for (const step of Object.keys(o.rules?.posted ?? {})) {
    const s = cat.steps.find(x => x.id === step) ?? bad(`${step} is not a step of the ${cat.label} flow.`)
    if (!s.posted) bad(`${s.label} is not deleted or amended after posting.`)
  }
  for (const k of o.skips ?? []) {
    const s = cat.steps.find(x => x.id === k.step)
    if (!s?.skippable) bad(`${s?.label ?? k.step} cannot have an allowed skip.`)
    if (!Object.values(k.conditions).some(v => v !== undefined && (!Array.isArray(v) || v.length))) bad('An allowed skip needs at least one condition.')
  }
  const ids = new Set<string>()
  for (const r of o.approvals ?? []) {
    if (!gates.has(r.gate)) bad(`${r.name}: choose which step this rule holds for approval.`)
    if (ids.has(r.id)) bad(`${r.name}: two rules have the same id.`)
    ids.add(r.id)
    if (r.bulk && !BULK_DOCS.includes(gateDocType(r.gate)!)) bad(`${r.name}: these documents are approved one by one.`)
    const c = r.conditions
    if (c.amountFrom !== undefined && c.amountTo !== undefined && c.amountTo < c.amountFrom) bad(`${r.name}: the amount range ends before it starts.`)
    const doc = gateDocType(r.gate)
    if (doc && NO_AMOUNT.includes(doc) && (c.amountFrom !== undefined || c.amountTo !== undefined)) bad(`${r.name}: ${doc === 'item' ? 'an' : 'a'} ${GATES[doc].doc.toLowerCase()} has no amount.`)
    if (doc && WHOLE_COMPANY.includes(doc)) {
      if (c.branchIds?.length) bad(`${r.name}: ${doc === 'item' ? 'an' : 'a'} ${GATES[doc].doc.toLowerCase()} covers every branch.`)
      if (r.levels.some(l => l.positions?.includes('branch_manager'))) bad(`${r.name}: ${doc === 'item' ? 'an' : 'a'} ${GATES[doc].doc.toLowerCase()} covers every branch, so it has no branch manager. Choose someone else.`)
    }
    for (const t of testsOf(r.when)) {
      const f = FIELDS.find(x => x.id === t.field)!
      if (!doc || !(f.docs as readonly string[]).includes(doc)) bad(`${r.name}: “${f.label}” cannot be used on this document.`)
      if (!(OPS[f.type] as readonly string[]).includes(t.op)) bad(`${r.name}: “${f.label}” cannot be compared that way.`)
      if (f.type === 'number' && t.op !== 'empty' && t.value === undefined) bad(`${r.name}: enter a number for “${f.label}”.`)
      if (t.field === 'recentTotal' && !t.days) bad(`${r.name}: enter over how many days the total is counted (1 to 90).`)
      if (t.field !== 'recentTotal' && t.days !== undefined) bad(`${r.name}: “${f.label}” is not counted over days.`)
      if (t.op === 'between' && (t.to === undefined || t.to < t.value!)) bad(`${r.name}: the range for “${f.label}” ends before it starts.`)
      if (t.field === 'masterWhat' && t.values?.some(v => !MASTER_WHAT.some(w => w.id === v))) bad(`${r.name}: “${f.label}” names something PROfixs does not know.`)
      if ((t.op === 'in' || t.op === 'notIn') && !t.values?.length) bad(`${r.name}: choose at least one value for “${f.label}”.`)
    }
  }
  for (const n of o.notifications ?? []) {
    const e = EVENTS.find(x => x.id === n.event) ?? bad(`${n.event} is not an event.`)
    if ('flow' in e && e.flow !== flow) bad(`${e.label} is not an event of the ${cat.label} flow.`)
    if (!n.maker && !n.approvers && !n.roles.length && !n.users.length) bad(`${e.label}: choose who is told.`)
  }
  const autos = new Set<string>()
  for (const a of o.automations ?? []) {
    const t = triggerOf(flow, a.on) ?? bad(`“${a.title}”: choose when it happens.`)
    if (autos.has(a.id)) bad(`“${a.title}”: two of them have the same id.`)
    autos.add(a.id)
    if ((a.act === 'followup' || a.act === 'notify' || a.positions.includes('sales_manager')) && flow !== 'crm') bad(`“${a.title}”: follow-ups, messages and the sales manager are only for the CRM.`)
    if (t.before && !a.days) bad(`“${a.title}”: enter how many days before.`)
    if (a.act === 'draft' && !t.draft) bad(`“${a.title}”: PROfixs cannot prepare a document at this step. Make a task instead.`)
    if (a.amountFrom !== undefined && !t.amount) bad(`“${a.title}”: these documents have no total to look at.`)
    if (a.partyIds?.length && !t.party) bad(`“${a.title}”: these documents have no customer or supplier.`)
  }
  void stepIds
  return o
}
