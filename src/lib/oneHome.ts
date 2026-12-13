import type { ModuleId } from './types'

/**
 * One home for each report (13 Dec request: "keep everything only in Financial Statements"). These statements are tabs of
 * Financial Statements, so menus, the "All finance reports" page and the Report Library list them once, there. Each one keeps
 * its screen and its id; its old address (a bookmark, a test, a link on Home) opens Financial Statements at its tab.
 */
export const FS_PAGE = 'financial-statements'
export const FS_TAB_KEY = 'qanat.fsTab'
export const INSIDE: Readonly<Record<string, { module: ModuleId; page: string; tab: string }>> = {
  'finance:trial-balance': { module: 'finance', page: FS_PAGE, tab: 'trial-balance' },
  'finance:pnl': { module: 'finance', page: FS_PAGE, tab: 'pnl' },
  'finance:balance-sheet': { module: 'finance', page: FS_PAGE, tab: 'balance-sheet' },
  'finance:cash-flow': { module: 'finance', page: FS_PAGE, tab: 'cash-flow' },
  'finance:cost-centres': { module: 'finance', page: FS_PAGE, tab: 'cost-centres' },
  'finance:budgets': { module: 'finance', page: FS_PAGE, tab: 'budgets' },
}
/** The screen a page now lives inside, or undefined when it has its own place in the menus. */
export const insideOf = (module: string, page?: string) => (page && Object.hasOwn(INSIDE, `${module}:${page}`) ? INSIDE[`${module}:${page}`] : undefined)
