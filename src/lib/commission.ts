/* Sales Commission Management (28 Dec), server only: what the screens send and get, the ready-made templates, and a policy said in
   words. Nothing here works out commission: the server does (server/src/commission), so a screen can never show another figure. */
import { api } from './server'
import { nextDay, paidOn } from './commissionDays'
import { fmtAED, fmtDate, today } from './util'
import { t, tf } from './i18n'

export type Basis = 'sales' | 'profit' | 'collection'
export type Metric = Basis | 'quantity'
export interface Slab { from: string; to: string | null; rate: string }
export interface Rate { by: 'item' | 'category' | 'brand'; id: string; pay: 'rate' | 'unit'; rate: string }
export type Component =
  | { method: 'sales'; rate: string } | { method: 'collection'; rate: string } | { method: 'profit'; rate: string; losses: boolean }
  | { method: 'target'; reach: string; pay: 'rate' | 'amount'; rate: string | null; amount: string | null; on: 'all' | 'above' }
  | { method: 'slab'; measure: 'amount' | 'quantity' | 'achievement'; mode: 'progressive' | 'flat'; basis: Basis; pay: 'rate' | 'unit' | 'amount'; slabs: Slab[] }
  | { method: 'fixed'; per: 'invoice' | 'quantity'; amount: string }
  | { method: 'product'; basis: Basis; otherwise: string | null; rates: Rate[] }
export type Method = Component['method']
export interface Scope { branches: string[]; salesmen: string[]; teams: string[]; customers: string[]; customerGroups: string[]; items: string[]; categories: string[]; brands: string[] }
export type Frequency = 'monthly' | 'quarterly' | 'annually'
export type ReleaseOn = 'invoice' | 'partial' | 'full' | 'target' | 'approval' | 'logic'
/* custom logic: the company's own steps (31 Dec) */
export type Unit = 'amount' | 'percent' | 'number'
export interface Operand { is: 'name' | 'number' | 'percent'; v: string }
export type CalcOp = '+' | '-' | '*' | '/' | 'min' | 'max'
export type Cmp = '>=' | '>' | '<=' | '<' | '=' | '<>'
export type LogicStep = { name: string; unit: Unit } & (
  | { type: 'calc'; first: Operand; more: { op: CalcOp; by: Operand }[] }
  | { type: 'table'; of: Operand; mode: 'flat' | 'parts'; from: 'number' | 'percent'; gives: 'number' | 'percent'; rows: { from: string; value: string }[] }
  | { type: 'if'; all: boolean; tests: { a: Operand; cmp: Cmp; b: Operand }[]; then: Operand; other: Operand }
  | { type: 'formula'; text: string })
export interface Logic { steps: LogicStep[]; earned: string; share: string | null; held: 'carry' | 'drop' }
export interface Figure { name: string; unit: Unit; group: string; about: string }
export interface OwnFigure { id: string; name: string; unit: Unit; over: 'sum' | 'average'; usedBy: string[] }
export interface LogicCheck { problems: { step: number | null; text: string }[]; formulas: string[]; uses: { name: string; unit: Unit }[]; results: { name: string; unit: Unit; value: string }[]; earned: string | null; share: string | null; notes: string[] }
export interface LogicDetail { earned: string; share: string; steps: { name: string; unit: Unit; text: string; value: string }[]; figures: { name: string; unit: Unit; value: string }[]; releases: { start: string; end: string; share: string; on?: string }[]; total: string }
export interface FigureMonth { month: string; rights: Rights; figures: OwnFigure[]; people: Named[]; values: { figureId: string; userId: string; value: string }[] }
export interface Config {
  description: string; components: Component[]; logic?: Logic | null; scope: Scope; frequency: Frequency
  target: { source: 'policy' | 'targets'; metric: Metric; amount: string | null } | null
  minMargin: string | null; minSales: string | null; maxCommission: string | null
  /** taken off the profit before commission */ overhead?: { of: 'sales' | 'cost' | 'profit'; percent: string } | null
  release: { on: ReleaseOn; reach: string | null; /** days of the month; none: as soon as it is due */ calcDay?: number | null; payDay?: number | null }; allowOthers: boolean; sharing: { userId: string; percent: string }[]
  conditions: { till: boolean; maxDiscount: string | null; paidWithin: number | string | null; minInvoice: string | null; newCustomers: boolean; oldInvoices: boolean }
}
export interface PolicyIn { name: string; priority: number | string; effectiveFrom: string; effectiveTo: string | null; config: Config }
export interface Version extends PolicyIn { versionNo: number; appliesFrom: string; reason: string; createdByName: string | null; createdAt: string }
export interface Policy extends Version { id: string; code: string; status: 'Draft' | 'Active' | 'Inactive'; inactiveFrom: string | null; used: boolean; actions: string[] }
export interface PolicyFull extends Policy {
  versions: Version[]; history: { action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; by: string | null; at: string }[]
  periods: { start: string; end: string; versionNo: number; calculated: string; approved: string; held: boolean }[]
}
export interface Rights { all: boolean; policies: boolean; activate: boolean; process: boolean; adjust: boolean; approve: boolean; settle: boolean; settings: boolean; targets: boolean; export: boolean }
export interface Setting { expenseAccount: string; payableAccount: string; stage: 'earned' | 'approved' | 'settled'; settleBy: 'payroll' | 'payment'; auto: boolean; lastRunAt: string | null; version: number }
export interface Named { id: string; name: string }
export interface Choices { salesmen: Named[]; everyone: Named[]; branches: Named[]; teams: Named[]; customerGroups: Named[]; accounts: (Named & { type: string })[]; plans: { userId: string; name: string; rate: string; target: string; bonusRate: string; basis: 'collections' | 'revenue' | 'profit' }[] }
export interface PolicyList { rows: Policy[]; rights: Rights; choices: Choices | null; setting: Setting | null }

export interface EarnedLine { no: number; sku: string; name: string; category: string; brand: string; qty: string; sales: string; profit: string; amount: string }
export interface EarnedPart { method: Method | 'logic'; label: string; base: string; amount: string }
export interface Earning {
  id: string; policyId: string | null; policy: string | null; policyCode: string | null; versionNo: number | null; periodStart: string; periodEnd: string; userId: string; salesman: string; sellerId: string; seller: string
  kind: 'invoice' | 'credit' | 'adjustment' | 'period'; refId: string; docNo: string; date: string; customerId: string | null; customer: string | null; branchId: string; branch: string
  sales: string; profit: string; collected: string; quantity: string; calculated: string; released: string; approved: string; settled: string; booked: string; waits: string; reason: string; refused: boolean; inPayroll: string
  detail: { parts: EarnedPart[]; lines: EarnedLine[]; currency?: string; rate?: string; share?: string; credit?: string; paidPct?: string; refNo?: string; logic?: LogicDetail; calcOn?: string; payOn?: string; overhead?: { of: 'sales' | 'cost' | 'profit'; percent: string; amount: string } } | null
  sheet: { id: string; no: string; status: string; amount: string } | null
  calculation: string; eligibility: string; approval: string; settlement: string; /** on a sheet or a settlement: what is on it */ amount?: string
}
export interface Sheet { id: string; docNo: string; date: string; userId: string; salesman: string; status: 'Draft' | 'Submitted' | 'Approved' | 'Rejected'; total: string; note: string; reason: string; createdByName: string | null; submittedByName: string | null; submittedAt: string | null; decidedByName: string | null; decidedAt: string | null; sales: number; changed: boolean; journals: string[]; actions: string[]; approval?: { status: string; message: string } }
export interface Settlement { id: string; docNo: string; date: string; userId: string; salesman: string; method: 'payroll' | 'payment'; status: 'Draft' | 'Submitted' | 'Paid' | 'Cancelled'; total: string; bankAccount: string | null; bankName: string | null; reference: string; note: string; reason: string; payrollNo: string | null; payrollId: string | null; createdByName: string | null; journals: string[]; changed: boolean; actions: string[] }
export interface Owed { userId: string; salesman: string; amount: string; sales: number; employee: boolean; payOn: string | null }
export interface SettleIn { method: 'payroll' | 'payment'; date: string; bankAccount: string | null; reference: string; note: string }
export interface SimRow { key: string; docNo: string; refId: string | null; date: string; customer: string; salesman: string; sales: string; profit: string; collected: string; calculated: string; released: string; paidPct: string; parts: EarnedPart[]; lines: EarnedLine[]; logic: LogicDetail | null }
export interface SimPolicy { id: string; name: string; total: string; released: string; sales: number; people: { userId: string; name: string; start: string; end: string; sales: string; profit: string; collected: string; quantity: string; target: string | null; achieved: string | null; commission: string; notes: string[]; logic: LogicDetail | null }[]; rows: SimRow[]; skipped: { no: string; salesman: string; why: string }[] }
export interface Sample { date: string; userId: string; sales: string; cost: string; quantity: string; returned: string; paid: string; item: string; category: string; brand: string; customerId: string; branchId: string }
export interface DashRow { userId: string; name: string; sales: string; profit: string; collected: string; quantity: string; invoices: number; target: string; estimated: string; earned: string; pendingApproval: string; pendingCollection: string; pendingTarget: string; pendingRule: string; approved: string; payable: string; paid: string }
export interface Dash { all: boolean; me: string; rights: Rights; rows: DashRow[]; trend: { month: string; people: { userId: string; sales: string; profit: string; collected: string; commission: string; paid: string }[] }[] }

type Range = { from?: string; to?: string; userId?: string; policyId?: string }
const qs = (x: Record<string, string | undefined>) => { const s = new URLSearchParams(Object.entries(x).filter((e): e is [string, string] => !!e[1])).toString(); return s ? `?${s}` : '' }
export const com = {
  policies: () => api<PolicyList>('GET', '/commission-policies'),
  policy: (id: string) => api<PolicyFull>('GET', `/commission-policies/${id}`),
  save: (p: PolicyIn, id?: string, more: { rev?: number; reason?: string; appliesFrom?: string | null } = {}) => api<PolicyFull>(id ? 'PUT' : 'POST', `/commission-policies${id ? `/${id}` : ''}`, { ...p, ...more }),
  policyStep: (id: string, step: 'activate' | 'deactivate' | 'recalculate', body: { reason?: string; periodStart?: string } = {}) => api<PolicyFull>('POST', `/commission-policies/${id}/${step}`, body),
  removePolicy: (id: string) => api('DELETE', `/commission-policies/${id}`),
  simulate: (b: { policies: { id?: string; policy?: PolicyIn }[]; data: 'history' | 'sample'; from: string; to: string; targets?: Record<string, string>; samples?: Sample[] }) => api<{ tested: number; policies: SimPolicy[] }>('POST', '/commission-policies/simulate', b),
  figures: () => api<{ ready: Figure[]; own: OwnFigure[]; rights: Rights }>('GET', '/commission-policies/figures'),
  newFigure: (f: { name: string; unit: Unit; over: 'sum' | 'average' }) => api<OwnFigure>('POST', '/commission-policies/figures', f),
  removeFigure: (id: string) => api('DELETE', `/commission-policies/figures/${id}`),
  checkLogic: (b: { logic: Logic; byShare: boolean; values: Record<string, string> }) => api<LogicCheck>('POST', '/commission-policies/check', b),
  figureMonth: (month: string) => api<FigureMonth>('GET', `/commission-targets/figures/${month}`),
  saveFigures: (month: string, values: { figureId: string; userId: string; value: string }[]) => api<FigureMonth>('PUT', `/commission-targets/figures/${month}`, { values }),
  settings: (s: Omit<Setting, 'lastRunAt'>) => api<Setting>('PUT', '/commission-policies/settings', s),
  processing: (r: Range) => api<{ rows: Earning[]; rights: Rights; runs: { how: string; at: string; by: string | null; changed: number; total: string; reason: string; from: string | null; to: string | null }[]; salesmen: Named[]; branches: Named[]; setting: Setting | null; me: string; admin: boolean }>('GET', `/commission-processing${qs(r)}`),
  preview: (r: Range) => api<{ rows: { userId: string; salesman: string; sales: number; before: string; calculated: string; released: string }[]; skipped: { no: string; salesman: string; why: string }[] }>('GET', `/commission-processing/preview${qs(r)}`),
  calculate: (r: Range) => api<{ changed: number; sales: number; total: string }>('POST', '/commission-processing/calculate', { from: r.from || null, to: r.to || null }),
  prepare: (b: { userIds: string[]; from?: string | null; to?: string | null; note?: string }) => api<{ sheets: Sheet[] }>('POST', '/commission-processing/sheets', b),
  adjust: (b: { userId: string; date: string; branchId: string; amount: string; reason: string; refNo: string }) => api<Earning>('POST', '/commission-processing/adjustments', b),
  removeAdjustment: (id: string) => api('DELETE', `/commission-processing/adjustments/${id}`),
  sendAgain: (ids: string[], reason: string) => api<{ rows: number }>('POST', '/commission-processing/send-again', { ids, reason }),
  shares: (id: string) => api<{ id: string; docNo: string; date: string; customer: string; subtotal: string; salesmanId: string | null; salesman: string | null; approved: boolean; shares: { userId: string; name: string; percent: string }[] }>('GET', `/commission-processing/shares/${encodeURIComponent(id)}`),
  share: (id: string, shares: { userId: string; percent: string }[], reason: string) => api('PUT', `/commission-processing/shares/${encodeURIComponent(id)}`, { shares, reason }),
  sheets: () => api<{ rows: Sheet[]; rights: Rights }>('GET', '/commission-approvals'),
  sheet: (id: string) => api<Sheet & { lines: Earning[] }>('GET', `/commission-approvals/${id}`),
  sheetStep: (id: string, step: string, reason = '') => api<{ sheet: Sheet | null }>('POST', `/commission-approvals/${id}/${step}`, { reason }),
  sheetsStep: (ids: string[], step: 'submit' | 'approve' | 'reject', reason = '') => api<{ done: number; results: { id: string; docNo: string; ok: boolean; problem: string }[] }>('POST', '/commission-approvals/many', { ids, step, reason }),
  settlements: () => api<{ rows: Settlement[]; owed: Owed[]; rights: Rights; setting: Setting | null; banks: Named[]; me: string; admin: boolean }>('GET', '/commission-settlements'),
  settlement: (id: string) => api<Settlement & { lines: Earning[] }>('GET', `/commission-settlements/${id}`),
  settle: (b: SettleIn & { userIds: string[] }) => api<{ settlements: Settlement[] }>('POST', '/commission-settlements', b),
  editSettlement: (id: string, b: SettleIn) => api<Settlement>('PUT', `/commission-settlements/${id}`, b),
  settlementStep: (id: string, step: string, reason = '') => api<{ settlement: Settlement | null }>('POST', `/commission-settlements/${id}/${step}`, { reason }),
  dashboard: (from: string, to: string) => api<Dash>('GET', `/commission-dashboard?from=${from}&to=${to}`),
  reports: (r: Range) => api<{ rows: Earning[]; rights: Rights; me: string; salesmen: Named[] }>('GET', `/commission-reports${qs(r)}`),
  corrections: (r: Range) => api<{ rows: { id: string; what: string; no: string; date: string; salesman: string; amount: string; reason: string; by: string | null; document: string }[] }>('GET', `/commission-reports/corrections${qs(r)}`),
  statement: (userId: string, from: string, to: string) => api<{ userId: string; name: string; opening: string; closing: string; lines: { date: string; no: string; what: string; id: string; kind: 'sheet' | 'settlement'; sales: number; note: string; amount: string; balance: string }[]; earnings: Earning[] }>('GET', `/commission-reports/statement${qs({ userId, from, to })}`),
}

/* ---------------- the names of things ---------------- */
export const METHODS: { id: Method; label: string; blurb: string }[] = [
  { id: 'sales', label: '% of sales', blurb: 'A share of what was sold, before VAT and after discounts.' },
  { id: 'profit', label: '% of gross profit', blurb: 'A share of what was sold less what the goods cost.' },
  { id: 'collection', label: '% of money collected', blurb: 'A share of what customers paid on the invoices.' },
  { id: 'target', label: 'Reaching a target', blurb: 'A rate or a fixed amount once the target is reached.' },
  { id: 'slab', label: 'Slabs', blurb: 'The rate rises as sales, quantity or the target reached goes up.' },
  { id: 'fixed', label: 'Fixed amount', blurb: 'The same amount for each invoice or each unit sold.' },
  { id: 'product', label: 'By item, category or brand', blurb: 'Each product has its own rate.' },
]
export const methodLabel = (m: Method) => METHODS.find(x => x.id === m)!.label
export const BASES: { id: Basis; label: string }[] = [{ id: 'sales', label: 'Sales' }, { id: 'profit', label: 'Gross profit' }, { id: 'collection', label: 'Money collected' }]
export const COM_METRICS: { id: Metric; label: string }[] = [...BASES, { id: 'quantity', label: 'Quantity sold' }]
export const FREQUENCIES: { id: Frequency; label: string }[] = [{ id: 'monthly', label: 'Every month' }, { id: 'quarterly', label: 'Every quarter' }, { id: 'annually', label: 'Every year' }]
export const RELEASES: { id: ReleaseOn; label: string; blurb: string }[] = [
  { id: 'invoice', label: 'As soon as it is invoiced', blurb: 'All of it can be approved once the invoice is posted.' },
  { id: 'partial', label: 'In step with payments', blurb: 'If the customer paid 40%, 40% of the commission is released.' },
  { id: 'full', label: 'Only when fully paid', blurb: 'Nothing is released until the invoice is settled in full.' },
  { id: 'target', label: 'When the target is reached', blurb: 'It waits until the salesman reaches the share of the target you set.' },
  { id: 'approval', label: 'When a manager or Finance approves it', blurb: 'Nothing else has to happen first: the approval releases it.' },
]
/** Only custom logic can say how much is released. */
export const BY_STEP: { id: ReleaseOn; label: string; blurb: string } = { id: 'logic', label: 'By a step of the logic', blurb: 'One of your steps says what share is paid. It is worked out once the period is over.' }
const label = (list: { id: string; label: string }[], id: string) => t(list.find(x => x.id === id)?.label ?? id)

/* ---------------- templates ---------------- */
export const emptyScope = (): Scope => ({ branches: [], salesmen: [], teams: [], customers: [], customerGroups: [], items: [], categories: [], brands: [] })
export const newComponent = (m: Method): Component => m === 'sales' || m === 'collection' ? { method: m, rate: '' } : m === 'profit' ? { method: m, rate: '', losses: false }
  : m === 'target' ? { method: m, reach: '100', pay: 'rate', rate: '', amount: '', on: 'all' } : m === 'fixed' ? { method: m, per: 'invoice', amount: '' }
  : m === 'slab' ? { method: m, measure: 'amount', mode: 'progressive', basis: 'sales', pay: 'rate', slabs: [{ from: '0', to: '', rate: '' }, { from: '', to: null, rate: '' }] }
  : { method: m, basis: 'sales', otherwise: '', rates: [{ by: 'item', id: '', pay: 'rate', rate: '' }] }
export const emptyConfig = (x: Partial<Config> = {}): Config => ({
  description: '', components: [newComponent('sales')], logic: null, scope: emptyScope(), frequency: 'monthly', target: null, minMargin: '', minSales: '', maxCommission: '', release: { on: 'full', reach: '100' }, allowOthers: false, sharing: [],
  conditions: { till: false, maxDiscount: '', paidWithin: '', minInvoice: '', newCustomers: false, oldInvoices: false }, ...x })
export interface Template { id: string; label: string; blurb: string; /** built from custom logic */ logic?: true; config: () => Config }
/* ready-made logic: the steps are filled in, the company's own rates are left empty */
const at = (v: string): Operand => ({ is: 'name', v }), pct = (v = ''): Operand => ({ is: 'percent', v }), num1 = (v = ''): Operand => ({ is: 'number', v })
const calc = (name: string, first: Operand, more: [CalcOp, Operand][] = [], unit: Unit = 'amount'): LogicStep => ({ name, unit, type: 'calc', first, more: more.map(([op, by]) => ({ op, by })) })
export const newStep = (type: LogicStep['type'], name: string, unit: Unit = 'amount'): LogicStep => type === 'calc' ? calc(name, at(''), [['*', pct()]], unit) : type === 'table' ? { name, unit, type, of: at(''), mode: 'flat', from: 'percent', gives: 'percent', rows: [{ from: '0', value: '' }, { from: '', value: '' }] }
  : type === 'if' ? { name, unit, type, all: true, tests: [{ a: at(''), cmp: '>=', b: num1() }], then: at(''), other: num1('0') } : { name, unit, type, text: '' }
const logicConfig = (steps: LogicStep[], earned: string, x: Partial<Config> = {}, share: string | null = null): Config => emptyConfig({ components: [], logic: { steps, earned, share, held: 'carry' }, ...(share ? { release: { on: 'logic', reach: '100' } } : {}), ...x })
export const blankLogic = (): Logic => ({ steps: [newStep('calc', 'Commission')], earned: 'Commission', share: null, held: 'carry' })
const LOGIC_TEMPLATES: Template[] = [
  { id: 'overdue', logic: true, label: '% of profit, by overdue collected', blurb: 'If 70% of the overdue was collected, 70% of the commission is paid and the rest is held.', config: () => logicConfig([calc('Commission earned', at('Gross profit'), [['*', pct()]]), calc('Share to pay', at('Overdue collected %'), [], 'percent')], 'Commission earned', {}, 'Share to pay') },
  { id: 'overdue-bands', logic: true, label: '% of profit, overdue in bands', blurb: 'Nothing below 50% collected, half from 50%, all from 80%. Change the bands to your own.', config: () => logicConfig([calc('Commission earned', at('Gross profit'), [['*', pct()]]), { name: 'Share to pay', unit: 'percent', type: 'table', of: at('Overdue collected %'), mode: 'flat', from: 'percent', gives: 'percent', rows: [{ from: '0', value: '0' }, { from: '50', value: '50' }, { from: '80', value: '100' }] }], 'Commission earned', {}, 'Share to pay') },
  { id: 'above-target', logic: true, label: 'A higher rate above target', blurb: 'One rate on sales up to the target, another on what is above it.', config: () => logicConfig([calc('Up to the target', at('Sales'), [['min', at('Target')], ['*', pct()]]), calc('Above the target', at('Sales'), [['-', at('Target')], ['max', num1('0')], ['*', pct()]]), calc('Commission', at('Up to the target'), [['+', at('Above the target')]])], 'Commission', { target: { ...salesTarget } }) },
  { id: 'old-debt', logic: true, label: 'Less a part of old debt', blurb: 'A share of profit, less a share of what is overdue for more than 90 days.', config: () => logicConfig([calc('Commission before debt', at('Gross profit'), [['*', pct()]]), calc('Taken off for old debt', at('Overdue over 90 days'), [['*', pct()]]), calc('Commission', at('Commission before debt'), [['-', at('Taken off for old debt')]])], 'Commission') },
  { id: 'if-sales', logic: true, label: '% of profit, if sales are enough', blurb: 'A share of profit, only when sales reach the amount you set.', config: () => logicConfig([calc('Full commission', at('Gross profit'), [['*', pct()]]), { name: 'Commission', unit: 'amount', type: 'if', all: true, tests: [{ a: at('Sales'), cmp: '>=', b: num1() }], then: at('Full commission'), other: num1('0') }], 'Commission') },
  { id: 'two-scores', logic: true, label: 'Sales score and collection score', blurb: 'A full bonus split between the target reached and the overdue collected.', config: () => logicConfig([calc('Sales score', at('Target reached %'), [['min', pct('100')], ['*', pct()]], 'percent'), calc('Collection score', at('Overdue collected %'), [['*', pct()]], 'percent'), calc('Commission', at('Sales score'), [['+', at('Collection score')], ['*', num1()]])], 'Commission', { target: { ...salesTarget } }) },
  { id: 'team-bonus', logic: true, label: 'Team bonus', blurb: 'A share of the team\'s profit, split equally, when the team reaches its target.', config: () => logicConfig([calc('Share of each', at('Team profit'), [['*', pct()], ['/', at('Team members')]]), { name: 'Commission', unit: 'amount', type: 'if', all: true, tests: [{ a: at('Team sales'), cmp: '>=', b: at('Team target') }], then: at('Share of each'), other: num1('0') }], 'Commission', { target: { ...salesTarget } }) },
  { id: 'own-logic', logic: true, label: 'Build your own', blurb: 'Start with one empty step and add as many as you need.', config: () => logicConfig(blankLogic().steps, 'Commission') },
]
const salesTarget = { source: 'targets' as const, metric: 'sales' as const, amount: '' }
/** Ready-made shapes to start from. The rates are left empty: they are the company's own. */
export const TEMPLATES: Template[] = [
  { id: 'sales', label: '% of sales', blurb: 'A share of every sale, released as the customer pays.', config: () => emptyConfig({ release: { on: 'partial', reach: '100' } }) },
  { id: 'profit', label: '% of profit, when paid in full', blurb: 'A share of the gross profit, held until the invoice is settled.', config: () => emptyConfig({ components: [newComponent('profit')] }) },
  { id: 'collection', label: '% of money collected', blurb: 'A share of what customers pay, in the month they pay it.', config: () => emptyConfig({ components: [newComponent('collection')], release: { on: 'invoice', reach: '100' } }) },
  { id: 'slab', label: 'Sales slabs', blurb: 'Each part of the month\'s sales earns the rate of its slab.', config: () => emptyConfig({ components: [{ method: 'slab', measure: 'amount', mode: 'progressive', basis: 'sales', pay: 'rate', slabs: [{ from: '0', to: '50000', rate: '' }, { from: '50000', to: '100000', rate: '' }, { from: '100000', to: '200000', rate: '' }, { from: '200000', to: null, rate: '' }] }] }) },
  { id: 'target', label: 'Reaching the sales target', blurb: 'A rate on the month\'s sales once the target is reached.', config: () => emptyConfig({ components: [newComponent('target')], target: { ...salesTarget } }) },
  { id: 'achievement', label: 'Slabs by % of target', blurb: 'The more of the target is reached, the higher the rate on all sales.', config: () => emptyConfig({ components: [{ method: 'slab', measure: 'achievement', mode: 'flat', basis: 'sales', pay: 'rate', slabs: [{ from: '0', to: '80', rate: '0' }, { from: '80', to: '100', rate: '' }, { from: '100', to: null, rate: '' }] }], target: { ...salesTarget } }) },
  { id: 'fixed', label: 'Fixed amount', blurb: 'The same amount for each invoice, or each unit sold.', config: () => emptyConfig({ components: [newComponent('fixed')] }) },
  { id: 'product', label: 'By item, category or brand', blurb: 'Different rates for different products, and one for the rest.', config: () => emptyConfig({ components: [newComponent('product')] }) },
  { id: 'mixed', label: 'Sales and profit together', blurb: 'A small share of sales and a share of profit, added up.', config: () => emptyConfig({ components: [newComponent('sales'), newComponent('profit')] }) },
  ...LOGIC_TEMPLATES,
]
/** A policy that pays what a monthly plan of Sales Commissions pays. */
export const fromPlan = (p: Choices['plans'][number]): Config => {
  const basis: Basis = p.basis === 'collections' ? 'collection' : p.basis === 'profit' ? 'profit' : 'sales', two = Number(p.target) > 0 && Number(p.bonusRate) !== Number(p.rate), n = (v: string) => String(Number(v))
  return emptyConfig({ scope: { ...emptyScope(), salesmen: [p.userId] }, release: { on: 'invoice', reach: '100' },
    components: [two ? { method: 'slab', measure: 'amount', mode: 'progressive', basis, pay: 'rate', slabs: [{ from: '0', to: n(p.target), rate: n(p.rate) }, { from: n(p.target), to: null, rate: n(p.bonusRate) }] } : basis === 'profit' ? { method: 'profit', rate: n(p.rate), losses: false } : { method: basis, rate: n(p.rate) }] })
}

/* ---------------- a policy in words ---------------- */
const num = (v: string | number | null | undefined) => Number(v ?? 0)
const plain = (v: string | null) => num(v).toLocaleString('en-US', { maximumFractionDigits: 4 })
export function componentWords(c: Component): string {
  if (c.method === 'sales' || c.method === 'profit' || c.method === 'collection') return tf(c.method === 'sales' ? '{n}% of sales' : c.method === 'profit' ? '{n}% of gross profit' : '{n}% of money collected', { n: plain(c.rate) })
  if (c.method === 'fixed') return tf(c.per === 'invoice' ? '{amount} for each invoice' : '{amount} for each unit sold', { amount: fmtAED(num(c.amount)) })
  if (c.method === 'target') return c.pay === 'amount' ? tf('{amount} on reaching {n}% of the target', { amount: fmtAED(num(c.amount)), n: plain(c.reach) }) : tf(c.on === 'above' ? '{rate}% on what is above the target, from {n}% of it' : '{rate}% on reaching {n}% of the target', { rate: plain(c.rate), n: plain(c.reach) })
  if (c.method === 'product') return tf('{n} item, category and brand rates on {basis}', { n: c.rates.length, basis: label(BASES, c.basis).toLowerCase() })
  const rates = c.slabs.map(s => num(s.rate)), lo = Math.min(...rates), hi = Math.max(...rates), unit = c.pay === 'rate' ? '%' : ''
  return tf(c.mode === 'flat' ? 'Flat slabs on {what}, {lo} to {hi}' : 'Progressive slabs on {what}, {lo} to {hi}', { what: c.measure === 'amount' ? label(BASES, c.basis).toLowerCase() : t(c.measure === 'quantity' ? 'quantity sold' : 'the target reached'), lo: `${lo}${unit}`, hi: `${hi}${unit}` })
}
export const howWords = (c: Config) => c.logic ? tf('Custom logic: {steps}', { steps: c.logic.steps.map(s => s.name).join(', ') }) : c.components.map(componentWords).join(' + ')
export const releaseWords = (c: Config) => c.release.on === 'logic' ? tf('By the step "{step}"', { step: c.logic?.share ?? '' }) : label(RELEASES, c.release.on)
/** The day the period before today's is worked out on, and paid on: the example the form and the policy show. */
export function dayExample(c: Config, now: string) {
  if (!c.release.calcDay) return null
  const len = c.frequency === 'monthly' ? 1 : c.frequency === 'quarterly' ? 3 : 12, y = Number(now.slice(0, 4)), a = Math.floor((Number(now.slice(5, 7)) - 1) / len) * len, iso = (m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
  const end = iso(a, 0), calc = nextDay(end, c.release.calcDay)
  return { period: periodName(iso(a - len, 1), end), calc: fmtDate(calc), pay: c.release.payDay ? fmtDate(paidOn(calc, c.release.payDay)) : null }
}
export const dayWords = (day: number) => tf('Day {n} of the month', { n: day })
export const frequencyWords = (c: Config) => label(FREQUENCIES, c.frequency)
export const datesWords = (p: Pick<PolicyIn, 'effectiveFrom' | 'effectiveTo'>) => p.effectiveTo ? tf('{from} to {to}', { from: fmtDate(p.effectiveFrom), to: fmtDate(p.effectiveTo) }) : tf('From {date}', { date: fmtDate(p.effectiveFrom) })

/* ---------------- slabs ---------------- */
/** The same checks the server makes, as the slabs are typed: gaps, overlaps, wrong ends and rates. */
export function slabProblems(slabs: Slab[], pay: 'rate' | 'unit' | 'amount' = 'rate'): string[] {
  const out: string[] = [], at = slabs.map((s, i) => ({ i: i + 1, from: num(s.from), to: s.to === null || s.to === '' ? null : num(s.to), rate: num(s.rate) })).sort((a, b) => a.from - b.from || a.i - b.i), f = (v: number) => v.toLocaleString('en-US')
  if (!at.length) return [t('Add at least one slab.')]
  for (const s of at) {
    if (s.to !== null && s.to <= s.from) out.push(tf('Slab {n}: "to" must be more than "from".', { n: s.i }))
    if (pay === 'rate' && (s.rate > 100 || s.rate < 0)) out.push(tf('Slab {n}: the rate must be between 0 and 100%.', { n: s.i }))
  }
  if (at[0]!.from !== 0) out.push(t('The first slab must start at 0.'))
  for (let k = 1; k < at.length; k++) {
    const a = at[k - 1]!, b = at[k]!
    if (a.to === null || b.from < a.to) out.push(tf('Slabs {a} and {b} overlap.', { a: a.i, b: b.i }))
    else if (b.from > a.to) out.push(tf('Nothing covers {from} to {to}.', { from: f(a.to), to: f(b.from) }))
  }
  if (at.at(-1)!.to !== null) out.push(t('Leave the last "to" empty: no upper limit.'))
  return out
}

/* ---------------- periods ---------------- */
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
export const PERIOD_CHOICES = ['This month', 'Last month', 'This quarter', 'Last quarter', 'This year', 'Last year', 'Custom'] as const
export type PeriodChoice = typeof PERIOD_CHOICES[number]
export function rangeOf(c: PeriodChoice, on = today()): { from: string; to: string } {
  const y = Number(on.slice(0, 4)), m = Number(on.slice(5, 7)) - 1, q = Math.floor(m / 3) * 3
  return c === 'Last month' ? { from: iso(y, m - 1, 1), to: iso(y, m, 0) } : c === 'This quarter' ? { from: iso(y, q, 1), to: iso(y, q + 3, 0) } : c === 'Last quarter' ? { from: iso(y, q - 3, 1), to: iso(y, q, 0) }
    : c === 'This year' ? { from: iso(y, 0, 1), to: iso(y, 12, 0) } : c === 'Last year' ? { from: iso(y - 1, 0, 1), to: iso(y - 1, 12, 0) } : { from: iso(y, m, 1), to: iso(y, m + 1, 0) }
}
/** The period a commission row belongs to: Dec 2026, Q4 2026 or 2026. */
export const periodName = (start: string, end: string) => { const months = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7)) + 1
  return months === 12 ? start.slice(0, 4) : months === 3 ? `Q${(Number(start.slice(5, 7)) + 2) / 3} ${start.slice(0, 4)}` : new Date(`${start}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) }

/* ---------------- custom logic ---------------- */
export const UNITS: { id: Unit; label: string }[] = [{ id: 'amount', label: 'An amount' }, { id: 'percent', label: 'A percentage' }, { id: 'number', label: 'A number' }]
export const unitText = (v: string | number, unit: Unit) => unit === 'amount' ? fmtAED(num(v)) : unit === 'percent' ? `${(num(v) * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : num(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** A step takes another name: every step that uses it, and what the policy pays by, follow. */
export function renameStep(l: Logic, i: number, name: string): Logic {
  const old = l.steps[i]!.name, put = (o: Operand): Operand => (o.is === 'name' && same(o.v, old) ? { ...o, v: name } : o), carry = !!old.trim() && !!name.trim()
  const words = carry ? new RegExp(`(?<![\\p{L}\\p{N}])${esc(old.trim())}(?![\\p{L}\\p{N}])`, 'giu') : null
  const steps = l.steps.map((s, j): LogicStep => j === i ? { ...s, name } : j < i || !carry ? s : s.type === 'calc' ? { ...s, first: put(s.first), more: s.more.map(m => ({ ...m, by: put(m.by) })) } : s.type === 'table' ? { ...s, of: put(s.of) }
    : s.type === 'if' ? { ...s, tests: s.tests.map(x => ({ ...x, a: put(x.a), b: put(x.b) })), then: put(s.then), other: put(s.other) } : { ...s, text: s.text.replace(words!, () => name) })
  return { ...l, steps, earned: same(l.earned, old) ? name : l.earned, share: l.share !== null && same(l.share, old) ? name : l.share }
}
/** Read one figure in place of another in every step, leaving steps whose own name holds it as they are. */
export function swapFigure(l: Logic, old: string, name: string): Logic {
  const put = (o: Operand): Operand => (o.is === 'name' && same(o.v, old) ? { ...o, v: name } : o), longer = l.steps.map(s => s.name).filter(x => x.length > old.length && x.toLowerCase().includes(old.toLowerCase())).sort((a, b) => b.length - a.length)
  const words = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...longer, old].map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu')
  return { ...l, steps: l.steps.map((s): LogicStep => s.type === 'calc' ? { ...s, first: put(s.first), more: s.more.map(m => ({ ...m, by: put(m.by) })) } : s.type === 'table' ? { ...s, of: put(s.of) }
    : s.type === 'if' ? { ...s, tests: s.tests.map(x => ({ ...x, a: put(x.a), b: put(x.b) })), then: put(s.then), other: put(s.other) } : { ...s, text: s.text.replace(words, m => (same(m, old) ? name : m)) }) }
}
/** Whether the commission is worked out on profit, so that an overhead can come off it. */
export const usesProfit = (c: Config) => !!c.logic || c.components.some(x => x.method === 'profit' || ((x.method === 'slab' || x.method === 'product') && x.basis === 'profit') || (x.method === 'target' && c.target?.metric === 'profit'))
export const OVERHEADS = [{ id: 'sales' as const, label: '% of sales' }, { id: 'cost' as const, label: '% of what the goods cost' }, { id: 'profit' as const, label: '% of gross profit' }]
export const overheadWords = (o: { of: 'sales' | 'cost' | 'profit'; percent: string }) => tf(o.of === 'sales' ? '{n}% of sales' : o.of === 'cost' ? '{n}% of what the goods cost' : '{n}% of gross profit', { n: plain(o.percent) })
const TARGET_FIGURES = ['Target', 'Target reached %', 'Team target']
/** Whether the rule reads a target, so that the form asks where it comes from. */
export function logicUsesTarget(l: Logic): boolean {
  const names = l.steps.map(s => s.name).filter(Boolean).sort((a, b) => b.length - a.length), hit = (o: Operand) => o.is === 'name' && TARGET_FIGURES.some(f => same(f, o.v)) && !names.some(x => same(x, o.v))
  return l.steps.some(s => s.type === 'calc' ? hit(s.first) || s.more.some(m => hit(m.by)) : s.type === 'table' ? hit(s.of) : s.type === 'if' ? s.tests.some(x => hit(x.a) || hit(x.b)) || hit(s.then) || hit(s.other)
    : /(?<![\p{L}\p{N}])target(?![\p{L}\p{N}])/iu.test(names.reduce((text, x) => text.replace(new RegExp(esc(x), 'giu'), ' '), s.text)))
}
/** A step in one line, as a formula reads. */
export function stepText(s: LogicStep): string {
  if (s.type === 'formula') return s.text
  const say = (o: Operand) => o.is === 'percent' ? `${o.v}%` : o.is === 'number' ? num(o.v).toLocaleString('en-US', { maximumFractionDigits: 6 }) : o.v, sign: Record<CalcOp, string> = { '*': '×', '/': '÷', '+': '+', '-': '−', min: 'at most', max: 'at least' }
  if (s.type === 'calc') return [say(s.first), ...s.more.map(m => m.op === 'min' || m.op === 'max' ? `, ${t(m.op === 'min' ? 'but at most' : 'but at least')} ${say(m.by)}` : ` ${sign[m.op]} ${say(m.by)}`)].join('')
  if (s.type === 'table') return `${say(s.of)}: ${s.rows.map(r => `${t('from')} ${r.from}${s.from === 'percent' ? '%' : ''} → ${r.value}${s.gives === 'percent' ? '%' : ''}`).join(', ')}`
  const cmp: Record<Cmp, string> = { '>=': '≥', '>': '>', '<=': '≤', '<': '<', '=': '=', '<>': '≠' }
  return `${t('If')} ${s.tests.map(x => `${say(x.a)} ${cmp[x.cmp]} ${say(x.b)}`).join(` ${t(s.all ? 'and' : 'or')} `)}, ${t('then')} ${say(s.then)}, ${t('otherwise')} ${say(s.other)}`
}
