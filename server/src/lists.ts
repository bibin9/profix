import type { Tx } from './db.js'
import { can, badRequest, type Principal, type ModuleId } from './access.js'

/**
 * Value lists behind dropdowns that are not full masters of their own. Each has a master screen and can
 * be added to from the dropdown's "+ New" popup by users whose role may create in one of `modules`.
 * `code`: 'name' means the value's code is its name as first entered (renaming later changes only the label);
 * a RegExp means the user enters a standard code (ISO country or currency).
 */
export const LISTS = {
  item_category: { label: 'Item categories', modules: ['inventory'], code: 'name', parent: null },
  item_group: { label: 'Item groups', modules: ['inventory'], code: 'name', parent: 'item_category' },
  country: { label: 'Countries', modules: ['crm', 'sales', 'procurement'], code: /^[A-Z]{2}$/, parent: null },
  city: { label: 'Cities', modules: ['crm', 'sales', 'procurement'], code: 'name', parent: 'country' },
  currency: { label: 'Currencies', modules: ['finance'], code: /^[A-Z]{3}$/, parent: null },
  landed_charge: { label: 'Landed cost charge types', modules: ['finance', 'procurement'], code: 'name', parent: null },
} as const satisfies Record<string, { label: string; modules: ModuleId[]; code: 'name' | RegExp; parent: string | null }>
export type ListName = keyof typeof LISTS
export const LIST_NAMES = Object.keys(LISTS) as ListName[]

export const canAddTo = (p: Principal, list: ListName) => (LISTS[list].modules as readonly ModuleId[]).some(m => can(p, m, 'create'))

/** Values every new company starts with. */
export const DEFAULT_LIST_VALUES: [ListName, string, string, string?][] = [
  ...([['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'], ['OM', 'Oman'], ['QA', 'Qatar'], ['KW', 'Kuwait'], ['BH', 'Bahrain'],
    ['IN', 'India'], ['PK', 'Pakistan'], ['CN', 'China'], ['TR', 'Türkiye'], ['EG', 'Egypt'], ['GB', 'United Kingdom'], ['DE', 'Germany'],
    ['IT', 'Italy'], ['US', 'United States'], ['JP', 'Japan'], ['KR', 'South Korea']] as const).map(([c, n]) => ['country', c, n] as [ListName, string, string]),
  ...(['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah', 'Al Ain', 'Jebel Ali'] as const).map(c => ['city', c, c, 'AE'] as [ListName, string, string, string]),
  ...([['AED', 'UAE Dirham'], ['USD', 'US Dollar'], ['EUR', 'Euro'], ['GBP', 'Pound Sterling'], ['SAR', 'Saudi Riyal'], ['OMR', 'Omani Rial'],
    ['QAR', 'Qatari Riyal'], ['KWD', 'Kuwaiti Dinar'], ['BHD', 'Bahraini Dinar'], ['INR', 'Indian Rupee'], ['CNY', 'Chinese Yuan'], ['JPY', 'Japanese Yen']] as const)
    .map(([c, n]) => ['currency', c, n] as [ListName, string, string]),
  ...(['Freight', 'Customs duty', 'Clearing and forwarding', 'Transport', 'Insurance', 'Handling'] as const).map(c => ['landed_charge', c, c] as [ListName, string, string]),
]

/** Add a value if it is not there yet (seeding and imports). */
export async function ensureListValue(tx: Tx, companyId: string, list: ListName, code: string, name: string, parent?: string | null) {
  await tx.query('INSERT INTO list_value (company_id, list, code, name, parent) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
    [companyId, list, code, name, parent ?? null])
}

/**
 * Check that a value picked in a form is on its list and active. `unchanged` lets a record keep a value
 * that has since been deactivated. Returns the stored code (matching is case-insensitive) and its parent.
 */
export async function checkListValue(tx: Tx, companyId: string, list: ListName, value: string, unchanged?: string | null) {
  const r = (await tx.query<{ code: string; active: boolean; parent: string | null }>(
    'SELECT code, active, parent FROM list_value WHERE company_id=$1 AND list=$2 AND (lower(code)=lower($3) OR lower(name)=lower($3)) ORDER BY (code=$3) DESC LIMIT 1',
    [companyId, list, value])).rows[0]
  const label = LISTS[list].label.toLowerCase()
  if (!r) throw badRequest(`${value} is not in ${label}. Add it with + New first.`)
  if (!r.active && r.code !== unchanged) throw badRequest(`${value} is inactive in ${label}.`)
  return r
}
