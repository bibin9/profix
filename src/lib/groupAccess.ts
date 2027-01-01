import type { ModuleId } from './types'
import { MASTERS, isMasterGroup } from './masters'
import { TRANSACTIONS, TX_GROUPS, REPORT_GROUP_MODULES } from './transactions'

/** The modules that hold business records: a report reads at least one of them. */
const RECORD_MODULES: ModuleId[] = ['sales', 'procurement', 'inventory', 'finance', 'crm', 'hr', 'projects', 'manufacturing']
/** Pages under Reports that are for everyone: they show the person's own work, or explain the screens they have. */
const FOR_EVERYONE = new Set(['home', 'overview', 'help', 'approvals', 'assist'])

/** Is this group page or report closed to the role? The menus leave these out already; this answers for a typed or shared
 *  address. It looks at the role alone: a module the company switched off has its own words. */
export function groupClosed(m: ModuleId | string, page: string, view: (m: ModuleId) => boolean, open: (m: ModuleId, page: string) => boolean): boolean {
  if (m === 'masters') return isMasterGroup(page) && !MASTERS.some(x => x.group === page && view(x.module) && open(x.module, x.page))
  if (m === 'transactions') return TX_GROUPS.some(g => g.id === page) && !TRANSACTIONS.some(x => x.group === page && view(x.module) && open(x.module, x.page))
  // Deleted Documents names customers and amounts: Finance and the Owner only, as its menu entry already is
  if (m === 'settings' && page === 'deleted') return !view('finance')
  // Purchase Reports reads supplier bills: for the roles that see them
  if (m === 'reports' && page === 'purchase-reports') return !view('finance') || !open('finance', 'bills')
  // Category & Brand Reports has its own words for a role it is not for
  if (m !== 'reports' || page === 'category-brand' || FOR_EVERYONE.has(page)) return false
  if (!RECORD_MODULES.some(view)) return true
  const mods = REPORT_GROUP_MODULES[page]
  return !!mods && !mods.some(x => x === 'reports' || view(x))
}
