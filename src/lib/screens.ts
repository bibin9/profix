/* Screen-level access (16 Dec, owner's ask for a client demo user; the model is WB ERP's RBAC). A role's perms hold
   module keys ("sales": every screen of Sales) and screen keys ("sales:invoices": that screen alone), each with its own
   View / Create / Post / Export. A module tick covers every screen of the module; a screen tick counts for its module
   too, so the module's menu shows. A role with module keys only (every role made before 16 Dec) works as before. The
   server enforces the same rules (server/src/access.ts); these helpers keep refused screens out of menus and panels. */
import type { ModuleId, PermAction, Perms, Role } from './types'

/** Pages that share another screen's tick: the Delivery Notes list (report step 2, 20 Dec) reads what the Sales Orders
 *  screen already lets a role see (the server gives /delivery-notes the same screen). The Report Explorer shows the
 *  reports of the Report Library, so it goes with the library's tick. */
const SAME_SCREEN: Record<string, string> = { 'sales:delivery-notes': 'sales:orders', 'reports:report-explorer': 'reports:report-hub' }
export const screenKey = (m: string, page: string) => SAME_SCREEN[`${m}:${page}`] ?? `${m}:${page}`

/** Does the role give rights screen by screen? */
export const isScreenBased = (perms: Perms | undefined) => !!perms && Object.keys(perms).some(k => k.includes(':'))
const acts = (perms: Perms, k: string) => (perms as Record<string, PermAction[] | undefined>)[k] ?? []
/** The action on one screen: its own tick, or its module's tick. */
export function screenCan(perms: Perms, screen: string, a: PermAction): boolean {
  return acts(perms, screen).includes(a) || acts(perms, screen.split(':')[0]!).includes(a)
}
/** The action anywhere in the module: the module's tick or any of its screens' ticks. */
export function permsCan(perms: Perms, m: string, a: PermAction): boolean {
  if (acts(perms, m).includes(a)) return true
  return Object.keys(perms).some(k => k.startsWith(`${m}:`) && acts(perms, k).includes(a))
}

/** Home is everyone's landing page, and Help explains the screens they have: neither is ever taken away. */
const ALWAYS_OPEN = new Set(['reports:home', 'reports:help'])

/** Does this role leave the screen out? Only a role with screen ticks can: the screen opens with its own View tick or
 *  its module's. Module rights alone keep every screen the module allows, as before. */
export function roleHidesPage(role: Pick<Role, 'perms'> | undefined, m: ModuleId | string, page: string): boolean {
  if (!role || !isScreenBased(role.perms)) return false
  if (m === 'masters' || m === 'transactions') return false // hubs: their entries are checked one by one
  const k = screenKey(m, page)
  if (ALWAYS_OPEN.has(k)) return false
  return !screenCan(role.perms, k, 'view')
}

/** The screen a form or record panel belongs to, by its kind. Panels not listed (pickers, notes) follow the module rights. */
export const DRAWER_SCREEN: Record<string, string> = {
  'item': 'inventory:items', 'item-new': 'inventory:items', 'item-edit': 'inventory:items', 'item-ledgers': 'inventory:items', 'family-extend': 'inventory:variants', 'unit-new': 'inventory:units',
  'transfer': 'inventory:transfers', 'transfer-new': 'inventory:transfers', 'transfer-request-new': 'inventory:transfers', 'ste': 'inventory:entries', 'ste-new': 'inventory:entries', 'count-new': 'inventory:count', 'stock-figure': 'inventory:stock',
  'party-new': 'crm:customers', 'party-edit': 'crm:customers', 'party': 'crm:customers',
  'lead': 'crm:leads', 'lead-new': 'crm:leads', 'lead-import': 'crm:leads', 'lead-merge': 'crm:leads', 'customer-merge': 'crm:customers', 'campaign-new': 'crm:campaigns', 'contact-new': 'crm:contacts', 'deal': 'crm:pipeline', 'deal-new': 'crm:pipeline', 'deal-edit': 'crm:pipeline', 'activity-new': 'crm:activities',
  'enquiry': 'sales:enquiries', 'enquiry-new': 'sales:enquiries', 'enquiry-edit': 'sales:enquiries', 'quote': 'sales:quotations', 'quote-new': 'sales:quotations', 'quote-edit': 'sales:quotations', 'quote-multi': 'sales:quotations',
  'so': 'sales:orders', 'so-new': 'sales:orders', 'so-multi': 'sales:orders', 'dn-new': 'sales:orders', 'dn': 'sales:orders',
  'invoice': 'sales:invoices', 'invoice-new': 'sales:invoices', 'srn': 'sales:returns', 'srn-new': 'sales:returns', 'return-multi': 'sales:returns', 'ret-direct': 'sales:returns', 'salesman-new': 'sales:salesmen',
  'po': 'procurement:orders', 'po-new': 'procurement:orders', 'mr': 'procurement:requests', 'mr-new': 'procurement:requests',
  'rfq': 'procurement:rfqs', 'rfq-new': 'procurement:rfqs', 'rfq-ask': 'procurement:rfqs', 'rfq-suppliers': 'procurement:rfqs', 'grn': 'procurement:receipts', 'grn-new': 'procurement:receipts', 'grn-multi': 'procurement:receipts', 'grni': 'procurement:receipts',
  'prn': 'procurement:returns', 'prn-new': 'procurement:returns', 'lcv': 'procurement:landed-costs', 'lcv-new': 'procurement:landed-costs',
  'bill': 'finance:bills', 'bill-new': 'finance:bills', 'bill-multi': 'finance:bills', 'supplier-pay': 'finance:supplier-payments', 'payment': 'finance:supplier-payments',
  'receipt-new': 'finance:receipts', 'pdc': 'finance:cheques', 'pdc-new': 'finance:cheques',
  'journal': 'finance:journal', 'journal-new': 'finance:journal', 'account': 'finance:accounts', 'account-new': 'finance:accounts', 'bank-new': 'finance:bank',
  'asset': 'finance:assets', 'asset-new': 'finance:assets', 'opening': 'finance:opening', 'vat-box': 'finance:vat',
}

/** The screen of a panel: a customer or supplier panel follows which of the two it shows. */
export function drawerScreen(d: { kind: string; type?: unknown; of?: unknown }): string | undefined {
  // a customer's, supplier's or item's overview follows that master's screen
  if (d.kind === 'profile') { const t = (d.of as { type?: string } | undefined)?.type; return t === 'items' ? 'inventory:items' : t === 'suppliers' ? 'crm:suppliers' : 'crm:customers' }
  const s = DRAWER_SCREEN[d.kind]
  if (s === 'crm:customers' && d.type === 'suppliers') return 'crm:suppliers'
  return s
}

/** May this role open the panel? Only a role with screen ticks can be refused. */
export function roleOpensDrawer(role: Pick<Role, 'perms'> | undefined, d: { kind: string; type?: unknown; of?: unknown }): boolean {
  if (!role || !isScreenBased(role.perms)) return true
  const s = drawerScreen(d)
  if (!s) return true
  const [m, page] = s.split(':') as [string, string]
  return !roleHidesPage(role, m, page)
}

/* The same path map as the server's (server/src/access.ts, SCREEN_PATHS; a unit test keeps the two equal). A role with
   screen ticks does not ask for another screen's documents at all, so loading the books makes no refused calls. */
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
  // the stages, teams and people every CRM screen needs are read by all of them; changing them is this screen's
  'crm-setup': { screen: 'crm:settings', block: 'write' },
  'sales-goals': { screen: 'crm:forecast', block: 'write' },
  // CRM stage 3: templates are read by the message form; a lead, deal or customer shows its own messages
  'crm-templates': { screen: 'crm:settings', block: 'write' },
  'conversations': { screen: 'crm:conversations', block: 'all' },
  'tickets': { screen: 'crm:complaints', block: 'all' },
  // Reports: the report screens' own figures (Home reads the books the role already has)
  'reports': { screen: 'reports:report-hub', block: 'all' },
  'report-data': { screen: 'reports:report-hub', block: 'all' },
  // 20 Dec: saved Report Builder reports and their folders (the same rule as the server's)
  'custom-reports': { screen: 'reports:builder', block: 'write' },
  'report-folders': { screen: 'reports:builder', block: 'write' },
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

/** Would the server refuse this call for a role with these rights? */
export function pathRefused(perms: Perms | null | undefined, method: string, path: string): boolean {
  if (!perms || !isScreenBased(perms)) return false
  const screen = screenOfPath(method, path)
  if (!screen) return false
  return !screenCan(perms, screen, 'view')
}
