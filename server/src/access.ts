/** Modules and actions, matching the PROfixs prototype's role model (src/lib/access.ts). */
export const MODULES = ['reports', 'inventory', 'procurement', 'sales', 'finance', 'crm', 'hr', 'projects', 'manufacturing', 'branches', 'settings'] as const
export type ModuleId = typeof MODULES[number]
export const ACTIONS = ['view', 'create', 'post', 'export'] as const
export type PermAction = typeof ACTIONS[number]
/** Rights by module (every screen of the module, as before 16 Dec) and, like WB ERP's access control, by screen:
 *  a "module:page" key such as "sales:invoices" gives its actions on that one screen. */
export type Perms = Partial<Record<ModuleId, PermAction[]>> & { [screen: `${string}:${string}`]: PermAction[] | undefined }

/** Who is calling, resolved from the session on every request. */
export interface Principal {
  companyId: string
  userId: string
  name: string
  email: string
  roleId: string
  perms: Perms
  /** 'all', or the branch ids this user may see and post in. */
  branches: 'all' | string[]
  /** The starting password is not changed yet: only signing out and changing it are allowed (security review A5). */
  mustChange?: boolean
  /** The screen of the request being served (screen-level roles only): its own rights decide the module checks. */
  screen?: string | null
  /** The short name they may sign in with, when set. */
  username?: string | null
  /** The role's name, for the screens of a user who does not read the role list. */
  roleName?: string
  /** The role sees only the sales invoices and purchase bills posted by users with that same role (16 Dec). */
  roleDocsOnly?: boolean
  /** The CRM records the role sees (CRM stage 0): of all its branches when left out, of the teams the user manages, or the user's own. */
  crmScope?: 'team' | 'own'
}

/** Does a role give rights screen by screen (16 Dec, like WB ERP)? A role with module rights only works as before. */
export const isScreenBased = (perms: Perms) => Object.keys(perms).some(k => k.includes(':'))
const acts = (perms: Perms, k: string) => (perms as Record<string, PermAction[] | undefined>)[k] ?? []
/** The action on one screen: its own tick, or its module's tick, which covers every screen of the module. */
export function screenCan(perms: Perms, screen: string, a: PermAction): boolean {
  return acts(perms, screen).includes(a) || acts(perms, screen.split(':')[0]!).includes(a)
}
/** The action anywhere in the module: the module's tick or any of its screens' (WB ERP's module check). */
export function permsCan(perms: Perms, m: string, a: PermAction): boolean {
  if (acts(perms, m).includes(a)) return true
  return Object.keys(perms).some(k => k.startsWith(`${m}:`) && acts(perms, k).includes(a))
}
/** May this person do the action in the module? Serving a screen of that module, the screen's own rights decide. */
export function can(p: Principal, m: ModuleId, a: PermAction): boolean {
  if (p.screen && p.screen.startsWith(`${m}:`)) return screenCan(p.perms, p.screen, a)
  return permsCan(p.perms, m, a)
}


/*
 * Screen-level access on the server (16 Dec). Each document an API path serves belongs to one screen. For a role that
 * gives rights screen by screen, a path of a screen it may not view is refused, and the module checks inside the route
 * read that screen's own ticks: 'all' binds every method (the screen's own documents), 'write' only changes, for lists
 * that other screens' forms read too (accounts, units, price lists, salesmen, customers, suppliers). Paths not listed
 * (items, stock, tax codes, branches, the session) follow the module rights, as before. A role with module rights only
 * is not affected. Keyed by the first part of the path after /api.
 */
export const SCREEN_PATHS: Record<string, { screen: string; block: 'all' | 'write' }> = {
  // Sales
  'enquiries': { screen: 'sales:enquiries', block: 'all' },
  'quotations': { screen: 'sales:quotations', block: 'all' },
  'sales-orders': { screen: 'sales:orders', block: 'all' },
  'delivery-notes': { screen: 'sales:orders', block: 'all' },
  'sales-invoices': { screen: 'sales:invoices', block: 'all' },
  'credit-notes': { screen: 'sales:returns', block: 'all' },
  'packages': { screen: 'sales:packages', block: 'all' },
  'pos': { screen: 'sales:pos', block: 'all' },
  'salesmen': { screen: 'sales:salesmen', block: 'write' },
  'salesman-targets': { screen: 'sales:salesman-reports', block: 'all' },
  'price-lists': { screen: 'sales:price-lists', block: 'write' },
  'customer-prices': { screen: 'sales:price-lists', block: 'write' },
  'customer-groups': { screen: 'sales:price-lists', block: 'write' },
  'commissions': { screen: 'sales:commissions', block: 'all' },
  'commission-plans': { screen: 'sales:commissions', block: 'all' },
  'commission-dashboard': { screen: 'sales:commission-dashboard', block: 'all' },
  'commission-policies': { screen: 'sales:commission-policies', block: 'all' },
  'commission-targets': { screen: 'sales:commission-targets', block: 'all' },
  'commission-processing': { screen: 'sales:commission-processing', block: 'all' },
  'commission-approvals': { screen: 'sales:commission-approvals', block: 'all' },
  'commission-settlements': { screen: 'sales:commission-settlements', block: 'all' },
  'commission-reports': { screen: 'sales:commission-reports', block: 'all' },
  'portal-access': { screen: 'sales:portal', block: 'all' },
  // Purchase
  'purchase-orders': { screen: 'procurement:orders', block: 'all' },
  'material-requests': { screen: 'procurement:requests', block: 'all' },
  'rfqs': { screen: 'procurement:rfqs', block: 'all' },
  'goods-receipts': { screen: 'procurement:receipts', block: 'all' },
  'purchase-returns': { screen: 'procurement:returns', block: 'all' },
  'landed-costs': { screen: 'procurement:landed-costs', block: 'all' },
  'lcs': { screen: 'procurement:lcs', block: 'all' },
  'trust-receipts': { screen: 'procurement:lcs', block: 'all' },
  'supplier-advances': { screen: 'procurement:advances', block: 'all' },
  'scorecards': { screen: 'procurement:scorecards', block: 'all' },
  // Manufacturing (the recipes are read by the work order and subcontracting forms too)
  'boms': { screen: 'manufacturing:boms', block: 'write' },
  'work-orders': { screen: 'manufacturing:work-orders', block: 'all' },
  'subcontract-orders': { screen: 'manufacturing:subcontracting', block: 'all' },
  // People
  'shifts': { screen: 'hr:shifts', block: 'all' },
  // Finance
  'purchase-bills': { screen: 'finance:bills', block: 'all' },
  'supplier-payments': { screen: 'finance:supplier-payments', block: 'all' },
  'customer-receipts': { screen: 'finance:receipts', block: 'all' },
  'customer-advances': { screen: 'finance:customer-advances', block: 'all' },
  'pdcs': { screen: 'finance:cheques', block: 'all' },
  'journals': { screen: 'finance:journal', block: 'all' },
  'recurring': { screen: 'finance:recurring', block: 'all' },
  'accounts': { screen: 'finance:accounts', block: 'write' },
  'account-groups': { screen: 'finance:accounts', block: 'write' },
  'bank-accounts': { screen: 'finance:bank', block: 'write' },
  'bank-recs': { screen: 'finance:bank', block: 'all' },
  'bank-rules': { screen: 'finance:bank-rules', block: 'all' },
  'bank-feed': { screen: 'finance:bank', block: 'all' },
  'vat-returns': { screen: 'finance:vat', block: 'all' },
  'einvoicing': { screen: 'finance:einvoicing', block: 'all' },
  'corporate-tax': { screen: 'finance:corporate-tax', block: 'all' },
  'opening-balances': { screen: 'finance:opening', block: 'all' },
  'budgets': { screen: 'finance:budgets', block: 'all' },
  'assets': { screen: 'finance:assets', block: 'all' },
  'amortizations': { screen: 'finance:amortization', block: 'all' },
  'period-close': { screen: 'finance:period-close', block: 'all' },
  'currencies': { screen: 'finance:currencies', block: 'write' },
  'fx-rates': { screen: 'finance:currencies', block: 'write' },
  'fx-settlements': { screen: 'finance:fx-revaluation', block: 'all' },
  'gl': { screen: 'finance:ledger', block: 'all' },
  'trial-balance': { screen: 'finance:trial-balance', block: 'all' },
  'statements': { screen: 'finance:statements', block: 'all' },
  'reminders': { screen: 'finance:reminders', block: 'all' },
  'payment-terms': { screen: 'finance:payment-terms', block: 'write' },
  'monthly-ageing': { screen: 'finance:monthly-ageing', block: 'all' },
  'payables': { screen: 'finance:payables-ageing', block: 'all' },
  'interco': { screen: 'finance:group', block: 'all' },
  'contras': { screen: 'finance:balances', block: 'all' },
  // Inventory
  'transfers': { screen: 'inventory:transfers', block: 'all' },
  'pick-lists': { screen: 'inventory:pick-lists', block: 'all' },
  'back-orders': { screen: 'inventory:back-orders', block: 'all' },
  'opening-stock': { screen: 'inventory:opening-stock', block: 'all' },
  'adjustments': { screen: 'inventory:entries', block: 'all' },
  'stock-cost-adjustments': { screen: 'inventory:entries', block: 'all' },
  'stock-counts': { screen: 'inventory:count', block: 'all' },
  'quality': { screen: 'inventory:quality', block: 'all' },
  'paper': { screen: 'inventory:paper', block: 'all' },
  'item-templates': { screen: 'inventory:variants', block: 'write' },
  'item-categories': { screen: 'inventory:categories', block: 'write' },
  'uoms': { screen: 'inventory:units', block: 'write' },
  'uom-compounds': { screen: 'inventory:units', block: 'write' },
  // CRM: customers and suppliers are read by the sales and purchase forms, so only their changes need the screen
  'customers': { screen: 'crm:customers', block: 'write' },
  'suppliers': { screen: 'crm:suppliers', block: 'write' },
  'leads': { screen: 'crm:leads', block: 'all' },
  'deals': { screen: 'crm:pipeline', block: 'all' },
  'activities': { screen: 'crm:activities', block: 'all' },
  'campaigns': { screen: 'crm:campaigns', block: 'all' },
  'contacts': { screen: 'crm:contacts', block: 'all' },
  'lead-routing': { screen: 'crm:lead-rules', block: 'all' },
  // CRM stage 0: the pipeline's stages and teams are read by every CRM screen, and changed on CRM Settings
  'crm-setup': { screen: 'crm:settings', block: 'write' },
  'sales-goals': { screen: 'crm:forecast', block: 'write' },
  // CRM stage 3: templates are read by the message form; a lead, deal or customer shows its own messages
  'crm-templates': { screen: 'crm:settings', block: 'write' },
  'conversations': { screen: 'crm:conversations', block: 'all' },
  'tickets': { screen: 'crm:complaints', block: 'all' },
  // Reports: the report screens' own figures (Home reads the books the role already has)
  'reports': { screen: 'reports:report-hub', block: 'all' },
  // 20 Dec: saved Report Builder reports and their folders; reading them is not screen-bound, keeping them needs the builder
  'custom-reports': { screen: 'reports:builder', block: 'write' },
  'report-folders': { screen: 'reports:builder', block: 'write' },
  'report-data': { screen: 'reports:report-hub', block: 'all' },
  'insights': { screen: 'reports:report-hub', block: 'all' },
  'receivables': { screen: 'reports:receivables-aging', block: 'all' },
  'low-stock': { screen: 'reports:low-stock', block: 'all' },
  'in-transit': { screen: 'reports:in-transit', block: 'all' },
  // Settings: users, roles and company settings keep their own module rights, and a limited role never changes them
  'custom-fields': { screen: 'settings:custom-fields', block: 'write' },
  'users': { screen: 'settings:users', block: 'all' },
  'roles': { screen: 'settings:users', block: 'all' },
}

/** The screen an API path belongs to and whether this method is refused there, or null when the path is not screen-bound. */
export function screenOfPath(method: string, url: string): string | null {
  const path = url.split('?')[0]!.replace(/^\/(api\/)?/, '')
  const seg = path.split('/')[0] ?? ''
  const rule = SCREEN_PATHS[seg]
  if (!rule) return null
  if (rule.block === 'write' && (method === 'GET' || method === 'HEAD')) return null
  return rule.screen
}

/** For a screen-based role: refuse a path of a screen it may not view, and name the screen the route's checks read. */
export function requireScreenForPath(p: Principal, method: string, url: string) {
  if (!isScreenBased(p.perms)) return
  const screen = screenOfPath(method, url)
  if (!screen) return
  if (!screenCan(p.perms, screen, 'view')) throw forbidden('Your role cannot open this screen.')
  p.screen = screen
}

/*
 * Documents by role (16 Dec, the owner's "role wise"): a role set to it sees only the sales invoices and purchase bills
 * posted by users who have that same role, in lists, panels, search and price history. Other roles see every document.
 */
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`
/** A SQL condition (starting with AND) for a document alias with posted_by and company_id; empty for other roles. */
export const roleDocsSql = (p: Principal, alias: string) => p.roleDocsOnly
  ? ` AND ${alias}.posted_by IN (SELECT ru.id FROM app_user ru WHERE ru.company_id=${alias}.company_id AND ru.role_id=${lit(p.roleId)})` : ''

/** May this person open that one document? Always, unless their role sees documents by role and another role posted it. */
export async function docVisible(tx: { query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }> }, p: Principal, table: 'sales_invoice' | 'purchase_bill', id: string): Promise<boolean> {
  if (!p.roleDocsOnly) return true
  return (await tx.query(`SELECT 1 FROM ${table} d WHERE d.company_id=$1 AND d.id=$2${roleDocsSql(p, 'd')}`, [p.companyId, id])).rows.length > 0
}

export function canBranch(p: Principal, branchId: string): boolean {
  return p.branches === 'all' || p.branches.includes(branchId)
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') { super(message) }
}
export const forbidden = (msg = 'You do not have permission for this.') => new HttpError(403, msg, 'forbidden')
export const notFound = (what = 'Record') => new HttpError(404, `${what} not found.`, 'not_found')
export const badRequest = (msg: string) => new HttpError(400, msg, 'bad_request')
export const conflict = (msg: string) => new HttpError(409, msg, 'conflict')
/** An edit saved over someone else's: `rev` is the version the form was opened on. */
export const changedSince = (what: string) => conflict(`${what} was changed by someone else since you opened it. Open it again to see the latest.`)

/** Who may see what stock cost (standard cost, average cost, stock value): finance viewers, and those who may export
 *  inventory (they adjust and value stock). The same rule as the stock screens (security review B18, BRD BR-33). */
export const seesStockCost = (p: Principal) => permsCan(p.perms, 'finance', 'view') || permsCan(p.perms, 'inventory', 'export')

/** Client answer 15 Dec (4.9): "Admin with full power". The Owner, or a role that holds every right in every module. Only
 *  they change a purchase order after goods are received on it, or the cost goods come in at on a goods receipt (16 Dec 2.3). */
export function isFullAdmin(p: Principal): boolean {
  return p.roleId === 'owner' || MODULES.every(m => ACTIONS.every(a => acts(p.perms, m).includes(a)))
}

export function requirePerm(p: Principal, m: ModuleId, a: PermAction) {
  if (!can(p, m, a)) throw forbidden(`Your role cannot ${a} in ${m}.`)
}
export function requireBranch(p: Principal, branchId: string) {
  if (!canBranch(p, branchId)) throw forbidden('You do not have access to this branch.')
}

const ALL: PermAction[] = ['view', 'create', 'post', 'export']
const V: PermAction[] = ['view']
const VE: PermAction[] = ['view', 'export']
/** Default roles for a new company: the same five as the prototype. */
export function defaultRoles(): { id: string; name: string; description: string; locked?: boolean; perms: Perms }[] {
  return [
    { id: 'owner', name: 'Owner', locked: true, description: 'Full access to every module, branch and setting.',
      perms: Object.fromEntries(MODULES.map(m => [m, ALL])) as Perms },
    { id: 'finance', name: 'Finance Manager', description: 'Reports, finance and purchasing. Views stock but does not move it.',
      perms: { reports: VE, inventory: V, procurement: ['view', 'create', 'export'], sales: VE, finance: ALL, crm: V, hr: ['view', 'post', 'export'], projects: ['view', 'post', 'export'], manufacturing: ['view', 'export'], branches: V, settings: [] } },
    { id: 'warehouse', name: 'Warehouse Supervisor', description: 'Moves stock: transfers, goods receipts and deliveries for assigned branches.',
      perms: { reports: VE, inventory: ALL, procurement: ['view', 'post'], sales: ['view', 'post'], finance: [], crm: [], hr: [], projects: ['view', 'create'], manufacturing: ALL, branches: V, settings: [] } },
    { id: 'sales', name: 'Sales', description: 'Pipeline, customers and sales orders. Sees stock availability.',
      perms: { reports: V, inventory: V, procurement: [], sales: ['view', 'create'], finance: [], crm: ['view', 'create', 'post'], hr: [], projects: ['view', 'create'], manufacturing: V, branches: [], settings: [] } },
    { id: 'hr', name: 'HR & Payroll Officer', description: 'Employees, documents, attendance, leave and monthly payroll. Finance approves and pays salaries.',
      perms: { reports: V, inventory: [], procurement: [], sales: [], finance: [], crm: [], hr: ['view', 'create', 'export'], projects: ['view', 'create'], manufacturing: [], branches: V, settings: [] } },
    // usability audit UX-020: three more starting roles a trading company asks for
    { id: 'branch_manager', name: 'Branch Manager', description: 'Runs the branches assigned: sells, buys, moves stock and follows up customers there. Sees finance figures; does not post accounts or manage users.',
      perms: { reports: VE, inventory: ALL, procurement: ALL, sales: ALL, finance: VE, crm: ALL, hr: V, projects: ALL, manufacturing: V, branches: V, settings: [] } },
    { id: 'purchaser', name: 'Purchaser', description: 'Suppliers, material requests, supplier quotes and purchase orders. The warehouse receives the goods; Finance pays.',
      perms: { reports: V, inventory: V, procurement: ['view', 'create', 'export'], sales: [], finance: [], crm: [], hr: [], projects: V, manufacturing: [], branches: V, settings: [] } },
    { id: 'user_admin', name: 'User Administrator', description: 'Users, roles and settings only. Sees no sales, stock or accounts.',
      perms: { reports: [], inventory: [], procurement: [], sales: [], finance: [], crm: [], hr: [], projects: [], manufacturing: [], branches: V, settings: ['view', 'create'] } },
  ]
}
