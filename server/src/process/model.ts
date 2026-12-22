import { z } from 'zod'

/* Process Setup: the shape of a process definition, the shipped default (the flows exactly as they worked before
   Process Setup), and the catalogue the setup screen is drawn from. Nothing here reads the database. */

export const FLOWS = ['sales', 'purchase', 'transfer', 'books'] as const
export type Flow = typeof FLOWS[number]
export type StepMode = 'mandatory' | 'optional' | 'disabled'
export type DocType = 'quotation' | 'sales_order' | 'purchase_order' | 'transfer' | 'sales_return' | 'purchase_return'
export const DOC_TYPES: DocType[] = ['quotation', 'sales_order', 'purchase_order', 'transfer', 'sales_return', 'purchase_return']

/** Where each document stops for approval: the action that waits, and what it is called on the screens. */
export const GATES: Record<DocType, { gate: string; flow: Flow; action: string; label: string; doc: string; table: string }> = {
  quotation: { gate: 'quotation.convert', flow: 'sales', action: 'convert', label: 'Accept quotation (make the sales order)', doc: 'Quotation', table: 'quotation' },
  sales_order: { gate: 'sales_order.confirm', flow: 'sales', action: 'confirm', label: 'Confirm sales order', doc: 'Sales order', table: 'sales_order' },
  purchase_order: { gate: 'purchase_order.confirm', flow: 'purchase', action: 'confirm', label: 'Confirm purchase order', doc: 'Purchase order', table: 'purchase_order' },
  transfer: { gate: 'transfer.dispatch', flow: 'transfer', action: 'dispatch', label: 'Dispatch stock transfer', doc: 'Stock transfer', table: 'transfer' },
  // client feedback 16 Dec (8.2, 8.5): a return request is approved before the return (credit or debit note) is posted
  sales_return: { gate: 'sales_return.post', flow: 'sales', action: 'post', label: 'Post sales return (goods back and credit note)', doc: 'Sales return request', table: 'return_request' },
  purchase_return: { gate: 'purchase_return.post', flow: 'purchase', action: 'post', label: 'Post purchase return (goods out and debit note)', doc: 'Purchase return request', table: 'return_request' },
}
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

export const LevelZ = z.object({
  name: z.string().trim().max(60).default(''),
  /** any: one of the approvers is enough. all: every role and every user named must approve (in parallel). */
  need: z.enum(['any', 'all']).default('any'),
  roles: z.array(z.string().min(1)).max(20).default([]),
  users: z.array(z.string().min(1)).max(50).default([]),
  escalateAfterHours: z.number().min(0.01).max(24 * 60).optional(),
  escalateToRole: z.string().min(1).optional(),
  escalateToUser: z.string().min(1).optional(),
}).strict().refine(l => l.roles.length + l.users.length > 0, 'Choose at least one approver (a role or a user).')
  .refine(l => !l.escalateAfterHours || !!(l.escalateToRole || l.escalateToUser), 'Choose who the approval escalates to.')
export type Level = z.infer<typeof LevelZ>

export const ApprovalRuleZ = z.object({
  id: z.string().min(1).max(60),
  name: z.string().trim().min(1, 'Give the rule a name.').max(80),
  gate: z.string(),
  active: z.boolean().default(true),
  conditions: CondZ.default({}),
  levels: z.array(LevelZ).min(1, 'Add at least one approval level.').max(5),
}).strict()
export type ApprovalRule = z.infer<typeof ApprovalRuleZ>

export const SkipZ = z.object({ step: z.string(), name: z.string().trim().max(80).default(''), conditions: CondZ }).strict()
export type Skip = z.infer<typeof SkipZ>

export const EVENTS = [
  { id: 'approval.requested', label: 'Sent for approval', group: 'Approvals' },
  { id: 'approval.approved', label: 'Approved', group: 'Approvals' },
  { id: 'approval.rejected', label: 'Rejected', group: 'Approvals' },
  { id: 'approval.sent_back', label: 'Sent back for revision', group: 'Approvals' },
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

export const NotifyZ = z.object({
  event: z.string(),
  maker: z.boolean().default(false),
  approvers: z.boolean().default(false),
  roles: z.array(z.string().min(1)).max(20).default([]),
  users: z.array(z.string().min(1)).max(50).default([]),
  channels: z.array(z.enum(['inapp', 'email'])).min(1).max(2).default(['inapp']),
}).strict()
export type Notify = z.infer<typeof NotifyZ>

export interface Rules {
  /** sales: block = stop over the limit (Finance can release), approval = send for approval instead, off = no limit check */
  creditLimit?: 'block' | 'approval' | 'off'
  partialDelivery?: boolean
  partialInvoice?: boolean
  partialReceipt?: boolean
  /** company = one series per document type; branch = a series per branch, with the branch code in the number */
  numbering?: 'company' | 'branch'
  /** fields that must be filled, by step: { sales_order: ['customerRef'] } */
  mandatoryFields?: Record<string, string[]>
  /** 21 Dec (client): Save makes a draft first, then Submit moves it on (PROfix concept). A step set to false here saves and
   *  submits in one go, through the same approval flow. Steps left out keep the draft. { quotation: false } */
  draft?: Record<string, boolean>
  /** 22 Dec (client): who may delete or amend a posted document of this step (BR-105). Steps left out: the Owner and Finance.
   *  { invoice: 'owner' } lets only the Owner; 'off' lets no one (reverse it with its return or a journal instead). */
  posted?: Record<string, 'owner_finance' | 'owner' | 'off'>
}
export interface Def { steps: Record<string, StepMode>; skips: Skip[]; rules: Required<Rules>; approvals: ApprovalRule[]; notifications: Notify[] }
/** What one scope (company, branch, department) sets itself; anything left out comes from the scope above. */
export type Override = { steps?: Record<string, StepMode>; skips?: Skip[]; rules?: Rules; approvals?: ApprovalRule[]; notifications?: Notify[] }

interface StepInfo { id: string; label: string; modes: StepMode[]; locked?: string; gate?: DocType; help: Partial<Record<StepMode, string>>; fields?: { id: string; label: string }[]; skippable?: boolean; draft?: boolean
  /** BR-105: a posted document of this step can be deleted or amended; Process Setup says by whom */
  posted?: boolean }

export const CATALOG: Record<Flow, { label: string; steps: StepInfo[]; rules: (keyof Rules)[] }> = {
  sales: {
    label: 'Sales',
    rules: ['creditLimit', 'partialDelivery', 'partialInvoice', 'numbering'],
    steps: [
      { id: 'enquiry', label: 'Enquiry', modes: ['optional', 'disabled'], draft: true, help: { optional: 'Enquiries can be recorded and quoted.', disabled: 'New enquiries are switched off.' } },
      { id: 'quotation', label: 'Quotation', modes: ['optional', 'mandatory', 'disabled'], gate: 'quotation', skippable: true, draft: true,
        fields: [{ id: 'notes', label: 'Notes' }],
        help: { optional: 'A sale may start with a quotation or straight at the sales order.', mandatory: 'Every sales order must come from an accepted quotation.', disabled: 'New quotations are switched off.' } },
      { id: 'sales_order', label: 'Sales order', modes: ['optional', 'mandatory'], gate: 'sales_order', skippable: true, draft: true,
        fields: [{ id: 'customerRef', label: 'Customer PO / reference' }, { id: 'notes', label: 'Notes' }],
        help: { optional: 'An invoice or delivery note may be raised without a sales order.', mandatory: 'No invoice or delivery note without a sales order.' } },
      { id: 'delivery_note', label: 'Delivery note', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: stock items on an order go out on a delivery note before they are invoiced. Services have no delivery.', help: {} },
      { id: 'invoice', label: 'Tax invoice', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: every sale ends in a tax invoice.', help: {} },
      { id: 'delivery_receipt', label: 'Customer delivery receipt', modes: ['optional', 'disabled'], help: { optional: 'The customer\'s signed receipt can be recorded on the invoice.', disabled: 'Delivery receipts are not recorded.' } },
      { id: 'payment', label: 'Customer payment', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: Finance records the receipt against the invoice.', help: {} },
      { id: 'sales_return', label: 'Sales return / credit note', modes: ['optional', 'disabled'], draft: true, help: { optional: 'Finance can issue credit notes and take goods back.', disabled: 'Credit notes are switched off.' } },
      { id: 'sales_return_request', label: 'Sales return request (approve before posting)', modes: ['optional', 'mandatory'], gate: 'sales_return',
        help: { optional: 'A return posts at once, unless an approval rule for returns holds it for approval first.', mandatory: 'Every sales return is raised as a return request first. It posts the goods back and the credit note once approved (where a rule applies).' } },
    ],
  },
  purchase: {
    label: 'Purchase',
    rules: ['partialReceipt', 'numbering'],
    steps: [
      { id: 'material_request', label: 'Purchase request', modes: ['optional', 'mandatory', 'disabled'], draft: true, help: { optional: 'Buying may start with a request or straight at the order.', mandatory: 'Supplier quotes and purchase orders must come from an approved request.', disabled: 'New purchase requests are switched off.' } },
      { id: 'rfq', label: 'Supplier quotes (RFQ)', modes: ['optional', 'mandatory', 'disabled'], skippable: true, draft: true, help: { optional: 'Quotes can be compared before ordering.', mandatory: 'Every purchase order must come from an awarded request for quotation.', disabled: 'Requests for quotation are switched off.' } },
      { id: 'purchase_order', label: 'Purchase order', modes: ['optional', 'mandatory'], gate: 'purchase_order', skippable: true, draft: true,
        fields: [{ id: 'supplierRef', label: 'Supplier reference' }, { id: 'expectedDate', label: 'Expected date' }, { id: 'notes', label: 'Notes' }],
        help: { optional: 'Goods may be received without a purchase order.', mandatory: 'No goods receipt without a purchase order.' } },
      { id: 'goods_receipt', label: 'Goods receipt (GRN)', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: stock comes in on a goods receipt.', help: {} },
      { id: 'bill', label: 'Supplier bill', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: Finance enters the supplier\'s invoice against what was received.', help: {} },
      { id: 'payment', label: 'Supplier payment', modes: ['mandatory'], draft: true, posted: true, locked: 'Built in: Finance pays against the bill.', help: {} },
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
      { id: 'journal', label: 'Journal entry', modes: ['mandatory'], draft: true, locked: 'Built in: Finance posts manual journals; debits equal credits.', help: {} },
      { id: 'pdc', label: 'Post-dated cheque', modes: ['mandatory'], draft: true, locked: 'Built in: cheques received from customers and issued to suppliers, cleared on their date.', help: {} },
      { id: 'stock_entry', label: 'Stock entry and damage', modes: ['mandatory'], draft: true, locked: 'Built in: stock issued, received or written off as damaged, with its reason.', help: {} },
      { id: 'landed_cost', label: 'Landed cost', modes: ['mandatory'], draft: true, locked: 'Built in: freight, duty and other charges spread over a goods receipt.', help: {} },
      { id: 'stock_count', label: 'Stock count', modes: ['mandatory'], draft: true, locked: 'Built in: the counted quantities; the differences are posted as an adjustment.', help: {} },
      { id: 'expense_claim', label: 'Expense claim', modes: ['mandatory'], draft: true, locked: 'Built in: a submitted claim waits for Finance to approve and reimburse it.', help: {} },
      { id: 'leave', label: 'Leave request', modes: ['mandatory'], draft: true, locked: 'Built in: a submitted request waits for HR to approve it.', help: {} },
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
    rules: { creditLimit: 'block', partialDelivery: true, partialInvoice: true, partialReceipt: true, numbering: 'company', mandatoryFields: {}, draft: {}, posted: {} },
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
      creditLimit: z.enum(['block', 'approval', 'off']).optional(),
      partialDelivery: z.boolean().optional(), partialInvoice: z.boolean().optional(), partialReceipt: z.boolean().optional(),
      numbering: z.enum(['company', 'branch']).optional(),
      mandatoryFields: z.record(z.string(), z.array(z.string()).max(10)).optional(),
      draft: z.record(z.string(), z.boolean()).optional(),
      posted: z.record(z.string(), z.enum(['owner_finance', 'owner', 'off'])).optional(),
    }).strict().optional(),
    approvals: z.array(ApprovalRuleZ).max(30).optional(),
    notifications: z.array(NotifyZ).max(40).optional(),
  }).strict()
  const o = Z.parse(raw ?? {})
  const bad = (m: string): never => { throw new Error(m) }
  for (const [id, mode] of Object.entries(o.steps ?? {})) {
    const s = cat.steps.find(x => x.id === id) ?? bad(`${id} is not a step of the ${cat.label} flow.`)
    if (s.locked) bad(`${s.label} is built in and cannot be changed.`)
    if (!s.modes.includes(mode)) bad(`${s.label} cannot be set to ${mode}.`)
  }
  for (const k of Object.keys(o.rules ?? {})) if (k !== 'mandatoryFields' && k !== 'draft' && k !== 'posted' && !cat.rules.includes(k as keyof Rules)) bad(`${k} is not a rule of the ${cat.label} flow.`)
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
    const c = r.conditions
    if (c.amountFrom !== undefined && c.amountTo !== undefined && c.amountTo < c.amountFrom) bad(`${r.name}: the amount range ends before it starts.`)
  }
  for (const n of o.notifications ?? []) {
    const e = EVENTS.find(x => x.id === n.event) ?? bad(`${n.event} is not an event.`)
    if ('flow' in e && e.flow !== flow) bad(`${e.label} is not an event of the ${cat.label} flow.`)
    if (!n.maker && !n.approvers && !n.roles.length && !n.users.length) bad(`${e.label}: choose who is told.`)
  }
  void stepIds
  return o
}
