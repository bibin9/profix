import type { ModuleId } from './types'

/**
 * One home for each report (13 Dec request: "keep everything only in Financial Statements"). These statements are tabs of
 * Financial Statements, so menus, the "All finance reports" page and the Report Library list them once, there. Each one keeps
 * its screen and its id; its old address (a bookmark, a test, a link on Home) opens Financial Statements at its tab.
 */
export const FS_PAGE = 'financial-statements'
export const FS_TAB_KEY = 'qanat.fsTab'
/** The tab an old address hands over to a page that may be open already: such a page reads its saved tab only as it opens (2 Jan). */
let handed: { key: string; tab: string } | null = null
export const handTab = (key: string, tab: string) => { handed = { key, tab } }
/** The tab handed over to this page, once. */
export const takeTab = (key: string): string | undefined => { const h = handed; if (h?.key !== key) return undefined; handed = null; return h.tab }
export const INSIDE: Readonly<Record<string, { module: ModuleId; page: string; tab: string; key?: string }>> = {
  'finance:trial-balance': { module: 'finance', page: FS_PAGE, tab: 'trial-balance' },
  'finance:pnl': { module: 'finance', page: FS_PAGE, tab: 'pnl' },
  'finance:balance-sheet': { module: 'finance', page: FS_PAGE, tab: 'balance-sheet' },
  'finance:cash-flow': { module: 'finance', page: FS_PAGE, tab: 'cash-flow' },
  'finance:cost-centres': { module: 'finance', page: FS_PAGE, tab: 'cost-centres' },
  'finance:budgets': { module: 'finance', page: FS_PAGE, tab: 'budgets' },
  // 20 Dec, BR-111: the purchase register (bills, BR-45) and the goods receipt register (BR-46) are tabs of Purchase › Purchase
  // Register, which lists every purchase document; their old addresses open it at their tab. `key` hands the tab over, once.
  'finance:purchase-register': { module: 'procurement', page: 'register', tab: 'purchase_bill', key: 'qanat.purchaseRegOpen' },
  'procurement:grn-register': { module: 'procurement', page: 'register', tab: 'goods_receipt', key: 'qanat.purchaseRegOpen' },
}
/** The screen a page now lives inside, or undefined when it has its own place in the menus. */
export const insideOf = (module: string, page?: string) => (page && Object.hasOwn(INSIDE, `${module}:${page}`) ? INSIDE[`${module}:${page}`] : undefined)
