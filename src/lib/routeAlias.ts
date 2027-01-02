import type { ModuleId } from './types'

/**
 * Addresses people type or bookmark for a screen that lives in another module (retest review 11 Dec: #/sales/customers,
 * #/procurement/bills and #/finance/bank-cash showed "Page not found"). Each one opens the existing screen at its own
 * address; the screens' own addresses are unchanged.
 */
export const ROUTE_ALIASES: Readonly<Record<string, { module: ModuleId; page: string }>> = {
  'sales/customers': { module: 'crm', page: 'customers' },
  'procurement/suppliers': { module: 'crm', page: 'suppliers' },
  'procurement/bills': { module: 'finance', page: 'bills' },
  'finance/bank-cash': { module: 'finance', page: 'bank' },
  // round 2 (11 Dec): a one-word address for the items list (#/items) opened "Page not found"
  'items': { module: 'inventory', page: 'items' },
  // 22 Dec: Process Setup is called Workflow Studio; its own address stays, and its new name works too
  'settings/workflow-studio': { module: 'settings', page: 'process' },
}
/** With the server only: the older Workflows screen is replaced by Workflow Studio. The offline demo keeps it. */
const SERVER_ALIASES: typeof ROUTE_ALIASES = (import.meta as { env?: { VITE_SERVER?: string } }).env?.VITE_SERVER === '1' ? { 'settings/workflows': { module: 'settings', page: 'process' },
  // 2 Jan 2027 ("link for download the connector from the site"): the address the website opens; App.tsx shows Live from Tally there
  'settings/tally-connector': { module: 'settings', page: 'import' } } : {}

/** The screen an alias address stands for, or undefined when the address is a screen's own. A one-word alias (#/items) is
 *  never the name of a module, so a module's own address (#/sales) is left alone. */
export function routeAlias(module: string, page?: string): { module: ModuleId; page: string } | undefined {
  const k = page ? `${module}/${page}` : module
  return Object.hasOwn(ROUTE_ALIASES, k) ? ROUTE_ALIASES[k] : Object.hasOwn(SERVER_ALIASES, k) ? SERVER_ALIASES[k] : undefined
}
