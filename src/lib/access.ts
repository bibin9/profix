import type { AppUser, Data, ModuleId, PermAction, Role } from './types'
import { permsCan } from './screens'

const ALL: PermAction[] = ['view', 'create', 'post', 'export']
const V: PermAction[] = ['view']
const VE: PermAction[] = ['view', 'export']
const none: PermAction[] = []
export function seedRoles(): Role[] {
  return [
    { id: 'owner', name: 'Owner', locked: true, description: 'Full access to every module, branch and setting.',
      perms: { reports: ALL, inventory: ALL, procurement: ALL, sales: ALL, finance: ALL, crm: ALL, hr: ALL, projects: ALL, manufacturing: ALL, branches: ALL, settings: ALL } },
    { id: 'finance', name: 'Finance Manager', description: 'Reports, finance and purchasing. Views stock but does not move it.',
      perms: { reports: VE, inventory: V, procurement: ['view', 'create', 'export'], sales: VE, finance: ALL, crm: V, hr: ['view', 'post', 'export'], projects: ['view', 'post', 'export'], manufacturing: ['view', 'export'], branches: V, settings: none } },
    { id: 'warehouse', name: 'Warehouse Supervisor', description: 'Moves stock: transfers, goods receipts and deliveries for assigned branches.',
      perms: { reports: VE, inventory: ALL, procurement: ['view', 'post'], sales: ['view', 'post'], finance: none, crm: none, hr: none, projects: ['view', 'create'], manufacturing: ALL, branches: V, settings: none } },
    { id: 'sales', name: 'Sales', description: 'Pipeline, customers and sales orders. Sees stock availability.',
      perms: { reports: V, inventory: V, procurement: none, sales: ['view', 'create'], finance: none, crm: ['view', 'create', 'post'], hr: none, projects: ['view', 'create'], manufacturing: V, branches: none, settings: none } },
    { id: 'hr', name: 'HR & Payroll Officer', description: 'Employees, documents, attendance, leave and monthly payroll. Finance approves and pays salaries.',
      perms: { reports: V, inventory: none, procurement: none, sales: none, finance: none, crm: none, hr: ['view', 'create', 'export'], projects: ['view', 'create'], manufacturing: none, branches: V, settings: none } },
    // usability audit UX-020: three more starting roles a trading company asks for
    { id: 'branch_manager', name: 'Branch Manager', description: 'Runs the branches assigned: sells, buys, moves stock and follows up customers there. Sees finance figures; does not post accounts or manage users.',
      perms: { reports: VE, inventory: ALL, procurement: ALL, sales: ALL, finance: VE, crm: ALL, hr: V, projects: ALL, manufacturing: V, branches: V, settings: none } },
    { id: 'purchaser', name: 'Purchaser', description: 'Suppliers, material requests, supplier quotes and purchase orders. The warehouse receives the goods; Finance pays.',
      perms: { reports: V, inventory: V, procurement: ['view', 'create', 'export'], sales: none, finance: none, crm: none, hr: none, projects: V, manufacturing: none, branches: V, settings: none } },
    { id: 'user_admin', name: 'User Administrator', description: 'Users, roles and settings only. Sees no sales, stock or accounts.',
      perms: { reports: none, inventory: none, procurement: none, sales: none, finance: none, crm: none, hr: none, projects: none, manufacturing: none, branches: V, settings: ['view', 'create'] } },
  ]
}
export function seedUsers(): AppUser[] {
  return [
    { id: 'u1', name: 'Layla Haddad', email: 'layla@marwacoast.example', roleId: 'owner', branches: 'all', active: true },
    { id: 'u2', name: 'Arjun Menon', email: 'arjun@marwacoast.example', roleId: 'finance', branches: 'all', active: true },
    { id: 'u3', name: 'Yousuf Rahman', email: 'yousuf@marwacoast.example', roleId: 'warehouse', branches: ['BR-SHJ'], active: true },
    { id: 'u4', name: 'Aisha Karim', email: 'aisha@marwacoast.example', roleId: 'sales', branches: ['BR-DXB', 'BR-AUH'], active: true },
    { id: 'u5', name: 'Mariam Saeed', email: 'mariam@marwacoast.example', roleId: 'hr', branches: 'all', active: true },
  ]
}
export function currentUser(d: Data, id: string): AppUser {
  return d.users.find(u => u.id === id && u.active) ?? d.users.find(u => u.roleId === 'owner') ?? d.users[0]
}
export function roleOf(d: Data, u: AppUser): Role { return d.roles.find(r => r.id === u.roleId) ?? d.roles[0] }
export function can(d: Data, userId: string, m: ModuleId, a: PermAction): boolean {
  const u = currentUser(d, userId)
  // a module tick, or a tick on any of its screens (16 Dec, like WB ERP); each screen is then checked on its own
  return permsCan(roleOf(d, u).perms, m, a)
}
/** Client answer 15 Dec (4.9): "Admin with full power" is the Owner, or a role that holds every right in every module.
 *  Only they change a purchase order after goods came in on it, or the cost goods come in at on a receipt (16 Dec 2.3). */
export function isFullAdmin(d: Data, userId: string): boolean {
  const u = currentUser(d, userId)
  if (u.roleId === 'owner') return true
  const p = roleOf(d, u).perms as Record<string, PermAction[] | undefined>
  return (['reports', 'inventory', 'procurement', 'sales', 'finance', 'crm', 'hr', 'projects', 'manufacturing', 'branches', 'settings'] as const).every(m => (['view', 'create', 'post', 'export'] as const).every(a => p[m]?.includes(a)))
}
export function allowedBranches(d: Data, userId: string): string[] | 'all' { return currentUser(d, userId).branches }
