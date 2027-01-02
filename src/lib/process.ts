import { api, ApiError } from './server'
import type { BuyOrderId, SaleOrderId } from './docOrder'

/* Process Setup on the screens (server build): the shapes the server answers with, and the calls. */

export type Flow = 'sales' | 'purchase' | 'transfer' | 'books' | 'masters' | 'crm'
export type StepMode = 'mandatory' | 'optional' | 'disabled'
/** The documents held where they are posted (Workflow Studio 1B): what waits for approval is their draft. */
export type ProcPostingType = 'delivery' | 'invoice' | 'receipt' | 'grn' | 'bill' | 'supplier_payment' | 'journal' | 'pdc' | 'stock_entry' | 'landed_cost' | 'expense_claim' | 'leave'
/** The documents held on their own record before their next step. */
export type ProcRecordType = 'quotation' | 'sales_order' | 'material_request' | 'purchase_order' | 'transfer' | 'sales_return' | 'purchase_return' | 'payroll' | 'commission' | MasterKind
/** New and changed records: the change itself waits, beside the record. */
export type MasterKind = 'customer' | 'supplier' | 'item'
export const isMaster = (docType: string): docType is MasterKind => docType === 'customer' || docType === 'supplier' || docType === 'item'
export type ProcDocType = ProcRecordType | ProcPostingType
export interface Cond { amountFrom?: number; amountTo?: number; discountPctAbove?: number; marginPctBelow?: number; overCreditLimit?: boolean; itemCategories?: string[]; branchIds?: string[]; serviceOnly?: boolean; cashSale?: boolean; warrantyCase?: boolean }
export type FieldId = string
export type TestOp = 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'empty' | 'yes' | 'no' | 'in' | 'notIn'
export interface Test { field: FieldId; op: TestOp; value?: number; to?: number; values?: string[]; /** recentTotal only: over how many days, today included */ days?: number }
/** Grouped conditions: tests and groups joined by all of or any of. */
export interface When { join: 'all' | 'any'; items: (Test | When)[] }
export interface CondField { id: FieldId; label: string; type: 'number' | 'yesno' | 'choice'; unit?: string; of?: 'category' | 'branch' | 'warehouse' | 'party' | 'partyGroup' | 'currency' | 'department' | 'role' | 'leaveType' | 'masterWhat'; docs: string[] }
export type Position = 'reporting_manager' | 'branch_manager' | 'department_head'
export interface ApproverGroup { id: string; name: string; active: boolean; members: string[] }
export interface Level { name: string; need: 'any' | 'all' | 'min'; min?: number; roles: string[]; users: string[]; positions?: Position[]; groups?: string[]; escalateAfterHours?: number; escalateToRole?: string; escalateToUser?: string; /** remind those who must approve after this many hours, then again every so many */ remindAfterHours?: number; remindEveryHours?: number; /** asked at the same time as the level before it */ with?: true }
export interface ApprovalRule { id: string; name: string; gate: string; active: boolean; conditions: Cond; when?: When; separate?: boolean; ownerSelf?: boolean; /** may be approved together with others in My Tasks */ bulk?: true; levels: Level[] }
export interface Skip { step: string; name: string; conditions: Cond }
/** An outside system PROfixs tells. The address and the key stay on the server. */
export interface OutsideLink { id: string; name: string; host: string; details: boolean; active: boolean }
export interface Notify { event: string; maker: boolean; approvers: boolean; roles: string[]; users: string[]; channels: ('inapp' | 'email')[] }
/** Workflow Studio, Phase 3 step 4: a step a document can wait at, and what PROfixs does then. */
export interface ActionTrigger { flow: Flow; id: string; step: string; label: string; /** the moment itself, for a message sent at once */ said: string; kind: string; amount: boolean; party: boolean; draft?: 'delivery' | 'invoice'; /** the days count down to its date */ before?: true }
/** CRM stage 2a: a follow-up PROfixs plans for the salesperson. */
export type FollowUpType = 'Call' | 'Visit' | 'Meeting' | 'Email' | 'Task'
export type AutoPosition = Position | 'sales_manager'
export interface Automation { id: string; active: boolean; on: string; days: number; act: 'task' | 'draft' | 'send' | 'followup' | 'notify'; followUp?: FollowUpType; /** send: the outside system that is told */ link?: string; title: string; maker: boolean; roles: string[]; users: string[]; positions: AutoPosition[]; groups: string[]; due?: number; email?: true; stays?: true; amountFrom?: number; branchIds?: string[]; partyIds?: string[] }
/** One task PROfixs made, as its person or the setup screen sees it. */
export interface TodoRow { id: string; title: string; why: string; docKind: string; docId: string; docNo: string; party: string; branchName: string; who: string; dueOn: string | null; overdue: boolean; draftId: string | null; draftNo: string | null; draftNote: string
  status: 'open' | 'done' | 'moved' | 'failed' | 'sending' | 'sent'; problem: string; note: string; /** a message to an outside system, not a task */ message?: true; madeAt: string; closedAt: string | null; closedBy: string; /** the document may be opened by this person */ opens: boolean; mine: boolean }
export interface Rules { creditLimit?: 'block' | 'approval' | 'refuse' | 'warn' | 'off'; partialDelivery?: boolean; partialInvoice?: boolean; deliverNoStock?: boolean; depositAuto?: 'off' | 'order' | 'all'; partialReceipt?: boolean; numbering?: 'company' | 'branch'; mandatoryFields?: Record<string, string[]>; draft?: Record<string, boolean>; posted?: Record<string, 'owner_finance' | 'owner' | 'off'>
  /** Workflow Studio 2A: the order of documents, the standard first and the others also allowed (company or branch) */ saleOrder?: SaleOrderId[]; buyOrder?: BuyOrderId[] }
/** One order of documents to choose from. */
export interface OrderChoice<T extends string = string> { id: T; label: string; help: string }
export interface Def { steps: Record<string, StepMode>; skips: Skip[]; rules: Required<Rules>; approvals: ApprovalRule[]; notifications: Notify[]; /** left out while there are none */ automations?: Automation[] }
export type Override = { steps?: Record<string, StepMode>; skips?: Skip[]; rules?: Rules; approvals?: ApprovalRule[]; notifications?: Notify[]; automations?: Automation[] }

export interface StepInfo { id: string; label: string; modes: StepMode[]; locked?: string; gate: { docType: ProcDocType; gate: string; label: string; doc: string } | null; help: Partial<Record<StepMode, string>>; fields?: { id: string; label: string }[]; skippable?: boolean; draft?: boolean; posted?: boolean }
export interface Version { id: string; versionNo: number; status: string; definition: Override; note: string; createdBy: string | null; createdAt: string; publishedBy: string | null; publishedAt: string | null
  /** a draft set to be published at a time, by whom, and why the last set time did not publish it */ publishAt?: string | null; publishFor?: string | null; problem?: string }
export interface Template { id: string; flow: Flow; scopeKind: 'company' | 'branch' | 'department'; branchId: string | null; department: string | null; live?: Version; draft?: Version; /** what the draft (or the live version) holds, as a mark: sent back so that nobody's changes are lost */ rev: string
  versions: { id: string; versionNo: number; status: string; note: string; publishedBy: string | null; publishedAt: string | null; createdBy: string | null; createdAt: string }[] }
/** One day's working hours; null: a day off. A week has seven, Sunday first. */
export type DayHours = { from: string; to: string } | null
export interface Holiday { id?: string; name: string; from: string; to: string; branchId: string | null }
/** Working hours and holidays: how the hours of reminders and late approvals are counted. */
export interface WorkCalendar { active: boolean; version: number; hours: DayHours[]; branches: { branchId: string; hours: DayHours[] }[]; holidays: Holiday[] }
export interface Setup {
  calendar: WorkCalendar
  canEdit: boolean
  catalog: { flows: { id: Flow; label: string; steps: StepInfo[]; rules: (keyof Rules)[]; defaults: Def }[]; events: { id: string; label: string; group: string; flow?: Flow }[]; fields: CondField[]; triggers: ActionTrigger[]; crmPositions?: { id: AutoPosition; label: string; help: string }[]; positions: { id: Position; label: string; help: string }[]; saleOrders: OrderChoice<SaleOrderId>[]; buyOrders: OrderChoice<BuyOrderId>[]; masterWhat: { id: string; label: string }[] }
  roles: { id: string; name: string }[]; branches: { id: string; name: string; code: string; managerId: string | null }[]; departments: string[]; categories: string[]
  users: { id: string; name: string; roleId: string; department: string; managerId: string | null }[]; templates: Template[]
  links: OutsideLink[]; heads: { department: string; userId: string }[]; groups: ApproverGroup[]; warehouses: { id: string; name: string }[]; partyGroups: { id: string; name: string }[]; currencies: string[]; parties: { id: string; name: string }[]; mailReady: boolean
}
/** One step of a whole process walked through. */
export interface WalkStep { id: string; label: string; state: 'runs' | 'optional' | 'skipped' | 'off' | 'aside' | 'not_needed'; joined: boolean; why: string | null; who: string[]; more: number; draft: boolean; fields: string[]; moves: string | null; told: string[]
  levels: { level: number; people: string[]; remindAt: string | null; lateAt: string | null }[]; problems: string[] }
export interface SimResult {
  walk: { order: string | null; orders: string[]; steps: WalkStep[]; approvals: number; problems: number }
  doc: { docNo: string; doc: string; party: string; amount: string | null; branch: string; maker: string | null } | null
  steps: { id: string; label: string; mode: StepMode; locked: boolean; skipped: boolean; skipReason: string | null }[]
  gates: { step: string; label: string; needsApproval: boolean; rule: string | null; reasons: string[]; levels: { level: number; with?: true; need: string; min?: number; approvers: string[]; reminder: string | null; escalation: string | null }[] }[]
  rules: Required<Rules>; sources: { scope: string; versionNo: number; label: string }[]
}
/** The approval state of one document, as the server sends it with the document. */
export interface ApprovalView { status: 'required' | 'pending' | 'approved' | 'rejected' | 'sent_back'; message: string; rule: string; reasons: string[]; requestId: string | null
  level?: number; levels?: number; waitingFor?: string; since?: string; escalated?: boolean; canDecide?: boolean; decidedBy?: string; decisionReason?: string; /** when it is late, while it waits */ dueAt?: string; sides?: SideView[] }
/** One of the approvals asked at the same time. */
export interface SideView { level: number; who: string; done: boolean; by: string; escalated: boolean; since: string; dueAt?: string }
/** What Process Setup adds to a document on the screens: its approval state and the approval steps this user may take now. */
export interface ProcState { approval: ApprovalView; actions: string[] }
export const procOf = (d: { approval?: ApprovalView; actions?: string[] }): { proc: ProcState } | Record<string, never> => d.approval ? { proc: { approval: d.approval, actions: d.actions ?? [] } } : {}

/** True when Process Setup holds the document's next step (confirm, accept, dispatch) for approval: the screen leaves that button out. */
export const heldForApproval = (proc: ProcState | undefined, step: string) => !!proc && proc.approval.status !== 'approved' && !proc.actions.includes(step)
export interface InboxRow { id: string; docType: ProcDocType; docId: string; docNo: string; doc: string; party: string; /** null: the cost of stock, for a role that does not see cost */ amount: string | null; branchId: string; branchName: string; rule: string; reasons: string[]; status: string
  level: number; levels: number; note: string; escalated: boolean; requestedBy: string; requestedAt: string; decidedAt: string | null; waitingFor: string | null; dueAt: string | null; actingFor: string | null; message: string
  /** approvals asked at the same time now; null where one is asked at a time */ sides: SideView[] | null
  steps: { level: number; side: string | null; by: string; actingFor: string | null; decision: string; reason: string; at: string }[]; actions: string[] }
export interface Delegate { id: string; userId: string; userName: string; delegateId: string; delegateName: string; from: string; to: string; note: string; active: boolean; inForce: boolean }
export interface Note { id: string; event: string; docType: string | null; docId: string | null; docNo: string | null; title: string; body: string; read: boolean; at: string }

/** Applying a scope's own settings over the level above (the same rule as the server). */
export function applyOverride(base: Def, o?: Override | null): Def {
  if (!o) return base
  return { steps: { ...base.steps, ...(o.steps ?? {}) }, skips: o.skips ?? base.skips,
    rules: { ...base.rules, ...(o.rules ?? {}), mandatoryFields: { ...base.rules.mandatoryFields, ...(o.rules?.mandatoryFields ?? {}) }, draft: { ...(base.rules.draft ?? {}), ...(o.rules?.draft ?? {}) }, posted: { ...(base.rules.posted ?? {}), ...(o.rules?.posted ?? {}) } },
    approvals: o.approvals ?? base.approvals, notifications: o.notifications ?? base.notifications,
    ...(o.automations ?? base.automations ? { automations: o.automations ?? base.automations } : {}) }
}

/** CRM Settings opens the Workflow Studio at the CRM. */
let flowNext: Flow | null = null
export const showFlow = (f: Flow) => { flowNext = f }
export const takeFlowNext = () => { const f = flowNext; flowNext = null; return f }

export const processSetupOnServer = () => api<Setup>('GET', '/process/setup')
export const newTemplateOnServer = (b: { flow: Flow; scopeKind: 'branch' | 'department'; branchId?: string; department?: string }) => api<{ id: string }>('POST', '/process/templates', b)
export const saveDraftOnServer = (id: string, definition: Override, rev: string) => api<{ ok: true; rev: string }>('PUT', `/process/templates/${id}/draft`, { definition, rev })
export const discardDraftOnServer = (id: string, rev: string) => api('DELETE', `/process/templates/${id}/draft`, { rev })
export const publishOnServer = (id: string, note: string, rev?: string) => api<{ versionNo: number }>('POST', `/process/templates/${id}/publish`, { note, rev })
/** What an earlier version set. */
export const versionOnServer = (id: string, versionId: string) => api<{ id: string; definition: Override }>('GET', `/process/templates/${id}/versions/${encodeURIComponent(versionId)}`)
/** Publish the draft at a set time; the draft is held until then. */
export const scheduleOnServer = (id: string, note: string, at: string, rev?: string) => api<{ versionNo: number; publishAt: string }>('POST', `/process/templates/${id}/schedule`, { note, at, rev })
export const unscheduleOnServer = (id: string) => api('DELETE', `/process/templates/${id}/schedule`, {})
export type FileKind = 'role' | 'user' | 'group' | 'branch' | 'warehouse' | 'party' | 'partyGroup' | 'link'
/** A workflow file read for one setup: the setup when everything in it was found here, else what has to be chosen. */
export interface FileRead { definition: Override | null; missing: { kind: FileKind; id: string; name: string; where: string[]; suggest: string | null }[]; matched: { kind: FileKind; name: string }[]; notes: string[]; from: { versionNo: number; exportedAt: string } }
/** Phase 4: changes prepared from plain words. `next` holds only the parts that differ, each one whole. */
export interface Suggestion { status: 'ok' | 'question' | 'capped' | 'refused' | 'failed'; understood: string; question: string; cannot: string[]
  next: { approvals?: ApprovalRule[]; automations?: Automation[]; steps?: Record<string, StepMode>; rules?: { creditLimit: 'approval' } }; changes: { kind: 'approval' | 'task' | 'step'; id: string; how: 'new' | 'changed' }[] }
export const suggestOnServer = (id: string, text: string, definition: Override) => api<Suggestion>('POST', `/process/templates/${id}/suggest`, { text, definition })
export const versionFileOnServer = (id: string, versionId: string) => api<{ versionNo: number }>('GET', `/process/templates/${id}/versions/${encodeURIComponent(versionId)}/file`)
export const readFileOnServer = (id: string, file: unknown, choose: Record<string, string>) => api<FileRead>('POST', `/process/templates/${id}/read-file`, { file, choose })
export const restoreVersionOnServer = (id: string, versionId: string, rev: string) => api<{ fromVersion: number }>('POST', `/process/templates/${id}/restore`, { versionId, rev })
export const retireTemplateOnServer = (id: string) => api('POST', `/process/templates/${id}/retire`, {})
export const saveCalendarOnServer = (b: WorkCalendar) => api<WorkCalendar>('PUT', '/process/calendar', b)
export const savePeopleOnServer = (b: { branches: { id: string; managerId: string | null }[]; heads: { department: string; userId: string | null }[]; users: { id: string; department: string; managerId: string | null }[] }) => api<{ changed: number }>('PUT', '/process/people', b)
export const saveGroupOnServer = (b: { id?: string; name: string; members: string[]; active: boolean; /** as it was opened */ was?: { name: string; members: string[]; active: boolean } }) => api<{ id: string }>('PUT', '/process/groups', b)
export const simulateOnServer = (b: object) => api<SimResult>('POST', '/process/simulate', b)

export const approvalsOnServer = (scope: 'mine' | 'sent' | 'all') => api<InboxRow[]>('GET', `/approvals?scope=${scope}`)
/** My Tasks: every approval in one list, the company's rules (workflow) and the modules' own approvals (module). */
export type TaskBox = 'mine' | 'sent' | 'returned' | 'done' | 'all'
export type ModuleTask = 'material_request' | 'transfer_request' | 'expense_claim' | 'leave' | 'payroll' | 'muster' | 'estimate' | 'commission'
export type TaskRow = Omit<InboxRow, 'docType' | 'amount' | 'rule'> & { source: 'workflow' | 'module'; docType: ProcDocType | ModuleTask; amount: string | null; rule: string | null; overdue: boolean; /** may be approved together with others */ bulk?: boolean }
export interface TaskDetail { row: TaskRow; facts: { label: string; value: string; kind?: 'date' | 'money' }[]; cols: { key: string; label: string; num?: boolean }[]; lines: Record<string, string>[] }
export const tasksOnServer = (box: TaskBox) => api<{ rows: TaskRow[]; counts: { mine: number; returned: number } }>('GET', `/approvals/tasks?box=${box}`)
export const todosOnServer = (box: 'open' | 'closed') => api<{ rows: TodoRow[]; open: number }>('GET', `/approvals/todo?box=${box}`)
/** The bell opens My Tasks at the To do list: remembered for the page that is about to open, and told to one that is open already. */
let todoNext = false
export const TODO_EVENT = 'profix:todo'
export const showTodos = () => { todoNext = true; window.dispatchEvent(new Event(TODO_EVENT)) }
export const takeTodoNext = () => { const v = todoNext; todoNext = false; return v }
export const finishTodoOnServer = (id: string, note: string) => api('POST', `/approvals/todo/${encodeURIComponent(id)}/done`, { note })
export const actionRunsOnServer = (flow: Flow) => api<{ rows: TodoRow[]; counts: Record<string, number> }>('GET', `/process/actions?flow=${flow}`)
export const saveLinkOnServer = (b: { id?: string; name: string; url: string; details: boolean; active: boolean; newKey?: boolean }) => api<{ link: OutsideLink; key?: string }>('PUT', '/process/links', b)
export const removeLinkOnServer = (id: string) => api('DELETE', `/process/links/${encodeURIComponent(id)}`)
export const testLinkOnServer = (id: string) => api<{ ok: boolean; problem?: string }>('POST', `/process/links/${encodeURIComponent(id)}/test`, {})
export const retryActionOnServer = (id: string) => api<{ status: string; problem?: string }>('POST', `/process/actions/${encodeURIComponent(id)}/retry`, {})
export const taskDetailOnServer = (type: ModuleTask | MasterKind, id: string) => api<TaskDetail>('GET', `/approvals/tasks/${type}/${encodeURIComponent(id)}`)
export const sendForApprovalOnServer = (docType: ProcDocType, docId: string, note = '') => api<{ requestId: string }>('POST', '/approvals', { docType, docId, note })
export const decideApprovalOnServer = (id: string, what: 'approve' | 'reject' | 'send-back', reason = '') => api<{ status: string; level: number; waitingFor?: string; /** what a claim, leave or purchase request did next by itself */ next?: string }>('POST', `/approvals/${id}/${what}`, { reason })
/** The steps whose approvals may be given many at once (the server's BULK_DOCS): these post nothing by themselves. */
export const BULK_GATES = ['quotation.convert', 'sales_order.confirm', 'purchase_order.confirm', 'transfer.dispatch', 'material_request.submit', 'leave.submit', 'customer.save', 'supplier.save', 'item.save']
/** Documents of the whole company: they have no branch, so no branch manager and no condition on a branch. */
export const wholeCompany = (docType: string) => docType === 'payroll' || docType === 'commission' || isMaster(docType)
export const positionsFor = (setup: Pick<Setup, 'catalog'>, docType: string) => setup.catalog.positions.filter(p => !wholeCompany(docType) || p.id !== 'branch_manager')
/** What staff ask for: once approved it goes on by itself to the approval its module always asks for. */
export const ASKED_BY_STAFF: ProcDocType[] = ['material_request', 'expense_claim', 'leave']
export interface ManyResult { approved: number; results: { id: string; docNo: string | null; ok: boolean; status: string | null; waitingFor: string | null; next?: string | null; problem: string | null }[] }
export const approveManyOnServer = (ids: string[]) => api<ManyResult>('POST', '/approvals/approve-many', { ids })
/** What waits for approval on one customer, supplier or item. */
export interface MasterChange { id: string; kind: MasterKind; action: 'new' | 'change'; docNo: string; name: string; recordId: string; status: 'pending' | 'approved' | 'rejected' | 'sent_back' | 'not_sent'; message: string; by: string; requestId: string | null
  lines: { label: string; from: string; to: string }[]; actions: string[]; /** what was entered and not approved, for the form */ proposed?: Record<string, unknown> }
export const masterChangeOnServer = (kind: MasterKind, key: string) => api<{ change: MasterChange | null }>('GET', `/master-approvals/${kind}/${encodeURIComponent(key)}`).then(r => r.change)
export const masterActOnServer = (kind: MasterKind, key: string, act: 'send' | 'use' | 'drop') => api<{ message: string }>('POST', `/master-approvals/${kind}/${encodeURIComponent(key)}/${act}`, {})
export const withdrawApprovalOnServer = (id: string) => api<{ status: string }>('POST', `/approvals/${id}/withdraw`, {})
export const reassignApprovalOnServer = (id: string, userId: string, reason: string, level?: number) => api<{ waitingFor: string }>('POST', `/approvals/${id}/reassign`, { userId, reason, level })
export const delegatesOnServer = () => api<{ rows: Delegate[]; users: { id: string; name: string; roleId: string }[]; canSetForOthers: boolean; me: string }>('GET', '/approvals/delegates')
export const addDelegateOnServer = (b: { userId?: string; delegateId: string; from: string; to: string; note: string }) => api<{ id: string }>('POST', '/approvals/delegates', b)
export const endDelegateOnServer = (id: string) => api('POST', `/approvals/delegates/${id}/end`, {})
export const notificationsOnServer = () => api<{ unread: number; rows: Note[] }>('GET', '/notifications')
export const readNotificationsOnServer = (ids?: string[]) => api('POST', '/notifications/read', ids ? { ids } : {})
export const outboxOnServer = () => api<{ mailService: boolean; rows: { id: string; to: string; subject: string; status: string; attempts: number; error: string | null; at: string; sentAt: string | null }[] }>('GET', '/notifications/outbox')
export const retryEmailOnServer = (id: string) => api('POST', `/notifications/outbox/${id}/retry`, {})

/**
 * Take a step that the company's setup may hold for approval (confirm an order, dispatch a transfer). When the server
 * answers that approval is needed, the document is sent for approval straight away, so the user finishes from the one
 * screen: the answer says what it now waits for instead of the step's own result.
 */
export async function orApproval<T>(docType: ProcDocType, docId: string, step: () => Promise<T>): Promise<{ done: T; waiting?: undefined } | { done?: undefined; waiting: string }> {
  try { return { done: await step() } } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'approval_required') throw e
    // already waiting: say so; otherwise send it now
    if (/^Waiting for /.test(e.message)) return { waiting: e.message }
    try { await sendForApprovalOnServer(docType, docId) } catch (e2) {
      // the role cannot send it (or it was just sent by someone else): the document stays a draft with the reason shown on it
      return { waiting: e2 instanceof ApiError && e2.status === 409 ? e2.message : e.message }
    }
    return { waiting: 'Sent for approval. ' + e.message.replace(/\. Send it for approval first\.$/, '.').replace(/^Needs /, 'Waiting for ') }
  }
}

/* Mandatory fields (Process Setup): where the company made a field mandatory that the form did not ask for, the server
   names it, a small popup asks for it on the same screen, and the save is sent again with it. Nothing typed is lost. */
export interface FieldAsk { ids: string[]; message: string; resolve: (v: Record<string, string> | null) => void }
export const FIELD_LABEL: Record<string, { label: string; type: 'text' | 'date' }> = {
  customerRef: { label: 'Customer PO / reference', type: 'text' }, supplierRef: { label: 'Supplier reference', type: 'text' },
  expectedDate: { label: 'Expected date', type: 'date' }, notes: { label: 'Notes', type: 'text' },
}
let fieldAsker: ((a: FieldAsk) => void) | null = null
export const setFieldAsker = (f: ((a: FieldAsk) => void) | null) => { fieldAsker = f }
export async function withFields<T>(call: (extra: Record<string, string>) => Promise<T>): Promise<T> {
  let extra: Record<string, string> = {}
  for (let k = 0; ; k++) {
    try { return await call(extra) } catch (e) {
      const ask = fieldAsker
      if (!(e instanceof ApiError) || !e.code?.startsWith('fields_required:') || !ask || k >= 3) throw e
      const ids = e.code.slice('fields_required:'.length).split(',').filter(Boolean)
      const got = await new Promise<Record<string, string> | null>(resolve => ask({ ids, message: e.message, resolve }))
      if (!got) throw e
      extra = { ...extra, ...got }
    }
  }
}

/* ---------------- live path: where one document stands in its process ---------------- */
export type PathDocType = 'enquiry' | 'quotation' | 'sales_order' | 'sales_invoice' | 'material_request' | 'rfq' | 'purchase_order' | 'goods_receipt' | 'purchase_bill' | 'transfer'
  | 'delivery_note' | 'customer_receipt' | 'credit_note' | 'supplier_payment' | 'purchase_return' | 'return_request' | 'draft'
export interface PathDoc { type: string; draftType?: string; id: string; no: string; date: string | null; status: string; by: string; at: string | null; here: boolean }
export interface PathLevel { level: number; who: string; state: 'done' | 'waiting' | 'later' | 'stopped'; by: { name: string; actingFor: string; decision: string; reason: string; at: string }[]; since: string | null; dueAt: string | null; escalated: boolean; together: boolean }
export interface PathApproval { docNo: string; rule: string; reasons: string[]; status: string; sentBy: string; sentAt: string; levels: PathLevel[] }
export interface PathStep { id: string; label: string; state: 'done' | 'part' | 'now' | 'waiting' | 'later' | 'passed' | 'off' | 'not_needed' | 'stopped'; optional: boolean; docs: PathDoc[]; /** documents this user may not open */ hidden: number
  left: { what: 'deliver' | 'invoice' | 'receive' | 'bill'; qty: string } | null; who: string[]; more: number; approvals: PathApproval[]; expects: { rule: string; who: string[] } | null; moves: string | null }
export interface DocPath { docNo: string; flow: Flow; order: string | null; setup: { scope: string; versionNo: number }[]; stopped: boolean; finished: boolean; steps: PathStep[] }
export const progressOnServer = (type: PathDocType, id: string) => api<DocPath>('GET', `/process/progress/${type}/${encodeURIComponent(id)}`)

/* ---------------- where work waits: real times per step and per approval ---------------- */
export interface WaitFigure { count: number; usual: number | null; longest: number | null }
export interface WaitDoc { type: string; id: string; no: string; party: string; hours: number }
export interface WaitStep extends WaitFigure { id: string; what: string; whose: 'team' | 'customer' | 'supplier' | 'terms'; step: string; day: number; before: WaitFigure; now: { count: number; oldest: number | null; docs: WaitDoc[]; hidden: number }; slow: WaitDoc[] }
export interface WaitApproval extends WaitFigure { ruleId: string; name: string; step: string; doc: string; day: number; before: WaitFigure; approved: number; sentBack: number; rejected: number; now: { count: number; oldest: number | null }; people: { name: string; count: number; usual: number }[] }
export interface WaitTip { kind: 'reminder' | 'limit' | 'returned' | 'together' | 'old'; step: string; name: string; count: number; of: number; hours: number; day: number; ruleId?: string; /** a higher amount to ask from, and how many would then not have waited */ limit?: { from: number; to: number; saved: number } }
export interface WaitTimes { flow: Flow; from: string; to: string; working: boolean; slowest: string | null; steps: WaitStep[]; approvals: WaitApproval[]; tips: WaitTip[]; versions: { id: string; versionNo: number; branch: string | null; publishedAt: string }[] }
export const waitTimesOnServer = (q: { flow: Flow; branchId: string; days: number; since: string }) => api<WaitTimes>('GET', `/process/times?${new URLSearchParams({ flow: q.flow, days: String(q.days), ...(q.branchId ? { branchId: q.branchId } : {}), ...(q.since ? { since: q.since } : {}) })}`)
