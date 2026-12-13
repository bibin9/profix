/** Modules and actions, matching the PROfix prototype's role model (src/lib/access.ts). */
export const MODULES = ['reports', 'inventory', 'procurement', 'sales', 'finance', 'crm', 'hr', 'projects', 'manufacturing', 'branches', 'settings'] as const
export type ModuleId = typeof MODULES[number]
export const ACTIONS = ['view', 'create', 'post', 'export'] as const
export type PermAction = typeof ACTIONS[number]
export type Perms = Partial<Record<ModuleId, PermAction[]>>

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
}

export function can(p: Principal, m: ModuleId, a: PermAction): boolean {
  return p.perms[m]?.includes(a) ?? false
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

/** Who may see what stock cost (standard cost, average cost, stock value): finance viewers, and those who may export
 *  inventory (they adjust and value stock). The same rule as the stock screens (security review B18, BRD BR-33). */
export const seesStockCost = (p: Principal) => can(p, 'finance', 'view') || can(p, 'inventory', 'export')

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
