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
}

/** The screen an alias address stands for, or undefined when the address is a screen's own. */
export function routeAlias(module: string, page?: string): { module: ModuleId; page: string } | undefined {
  return page ? ROUTE_ALIASES[`${module}/${page}`] : undefined
}
