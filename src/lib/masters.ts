import { stageDefs } from './stages'
import type { Data, ModuleId } from './types'
import { isReportGroup } from './transactions'
import { countOf } from './screenCounts'
import { currencyOptions } from './currency'
import { unitList } from './units'

/** Master data: the lists every transaction picks from. Each one still lives in its own module (same address, same
 *  permissions, same industry and edition switches) but the menu shows them together under Masters. */
export interface MasterDef { id: string; label: string; module: ModuleId; page: string; blurb: string; count: (d: Data) => number | undefined; /** The menu group it is listed under: Accounts, Inventory, HR & Payroll or CRM. Customers, Suppliers and Salesmen are under Accounts. */ group: MasterGroup }
/** The server build (VITE_SERVER=1); the GitHub Pages demo never sets it, so server-only masters stay out of the demo. */
const SERVER_BUILD = import.meta.env?.VITE_SERVER === '1'
/** Masters that exist only on the server (kept in its value lists and bank master). */
const SERVER_MASTERS: MasterDef[] = [
  { id: 'cost-centre-master', group: 'finance', label: 'Cost Centres', module: 'finance', page: 'cost-centre-master', blurb: 'Departments, projects and your own: set on items, customers, suppliers, banks and journal lines.', count: d => (d.lists?.values ?? []).filter(v => v.list === 'cost_centre' && v.active).length },
  { id: 'bank-accounts', group: 'finance', label: 'Bank Accounts', module: 'finance', page: 'bank-accounts', blurb: 'Your banks: IBAN, SWIFT, account number and currency, each with its ledger account.', count: d => (d.bankAccounts ?? []).filter(b => b.active).length },
  { id: 'item-lists', group: 'inventory', label: 'Brands, Divisions & Item Types', module: 'inventory', page: 'item-lists', blurb: 'Brands, divisions, departments and item types items are reported by.', count: d => (d.lists?.values ?? []).filter(v => ['brand', 'division', 'department', 'item_type'].includes(v.list) && v.active).length },
  // BRD BR-06: customer type is a master, picked on the customer
  { id: 'customer-types', group: 'crm', label: 'Customer Types', module: 'crm', page: 'customer-types', blurb: 'Trade, Project, Retail, Export…: how customers are classed and reported.', count: d => (d.lists?.values ?? []).filter(v => v.list === 'customer_type' && v.active).length },
  // round 3 (13 Dec): Mr, Mrs, Ms… picked for an individual customer or supplier and for a contact person
  { id: 'titles', group: 'crm', label: 'Titles', module: 'crm', page: 'titles', blurb: 'Mr, Mrs, Ms, Miss, Dr, Eng: picked for an individual customer or supplier and their contact person.', count: d => (d.lists?.values ?? []).filter(v => v.list === 'title' && v.active).length },
  { id: 'places', group: 'crm', label: 'Countries & Cities', module: 'crm', page: 'places', blurb: 'Countries and the cities under them, picked on customers and suppliers.', count: d => (d.lists?.values ?? []).filter(v => v.list === 'city' && v.active).length },
  // 21 Dec (client): freight, duty… each billed to its supplier or owed on an account of its own, with a VAT default
  { id: 'landed-charge-types', group: 'finance', label: 'Landed Cost Charge Types', module: 'procurement', page: 'landed-charge-types', blurb: 'Freight, customs duty, insurance: billed to the supplier or owed on an account such as Customs duty payable.', count: d => (d.lists?.values ?? []).filter(v => v.list === 'landed_charge' && v.active).length },
  { id: 'own-lists', group: 'general', label: 'Your Own Lists', module: 'settings', page: 'lists', blurb: 'Lists you make yourself, such as Warranty or Region, shown as fields on items, customers or suppliers.', count: d => (d.lists?.defs ?? []).filter(l => l.custom && l.active).length },
]
export const MASTERS: MasterDef[] = [
  { id: 'items', group: 'inventory', label: 'Items', module: 'inventory', page: 'items', blurb: 'Products and services you buy, stock and sell, with their units, cost and price.', count: d => d.items.length },
  { id: 'variants', group: 'inventory', label: 'Item Variants', module: 'inventory', page: 'variants', blurb: 'One product in many sizes or colours, each a stock item of its own.', count: d => d.items.filter(i => i.variantOf).length },
  { id: 'units', group: 'inventory', label: 'Units of Measure (UOM)', module: 'inventory', page: 'units', blurb: 'PCS, BOX, CTN and the rest, and which items come in packs.', count: d => unitList(d).length },
  { id: 'paper', group: 'inventory', label: 'Paper & Board', module: 'inventory', page: 'paper', blurb: 'Paper items with GSM and sheet size, and the sheets, reams, kilos and tonnes calculator.', count: d => d.items.filter(i => i.paper).length },
  { id: 'categories', group: 'inventory', label: 'Item Categories', module: 'inventory', page: 'categories', blurb: 'The categories and groups items are filed and reported under.', count: d => new Set(d.items.map(i => i.group)).size },
  { id: 'price-lists', group: 'inventory', label: 'Price Lists', module: 'sales', page: 'price-lists', blurb: 'Selling prices for trade, wholesale or project customers.', count: d => (d.priceLists ?? []).length },
  { id: 'contacts', group: 'crm', label: 'Contacts', module: 'crm', page: 'contacts', blurb: 'The people at your customers and suppliers.', count: d => (d.contacts ?? []).length },
  { id: 'crm-settings', group: 'crm', label: 'CRM Settings', module: 'crm', page: 'settings', blurb: 'The stages of your sales pipeline with the chance of winning at each, and your sales teams.', count: d => stageDefs(d).filter(s => s.active).length },
  { id: 'lead-rules', group: 'crm', label: 'Lead Scoring & Assignment', module: 'crm', page: 'lead-rules', blurb: 'Who gets each new lead (by city or in turn), and how leads are scored A to D.', count: d => (d.leadRouting?.owners ?? []).length },
  { id: 'employees', group: 'hr', label: 'Employees', module: 'hr', page: 'employees', blurb: 'Your staff: pay, visa, bank and joining details.', count: countOf('employees', d => d.employees.filter(e => e.status !== 'Left').length) },
  { id: 'devices', group: 'hr', label: 'Punching Machines', module: 'hr', page: 'devices', blurb: 'Attendance devices, staff device IDs and punch log imports.', count: countOf('devices', d => (d.punchDevices ?? []).length) },
  { id: 'departments', group: 'hr', label: 'Departments', module: 'hr', page: 'departments', blurb: 'Departments and job titles, with headcount.', count: countOf('departments', d => new Set(d.employees.filter(e => e.status !== 'Left').map(e => e.department)).size) },
  // Customers, suppliers and salesmen are listed under Accounts (the user's ask, 9 Dec); their screens, addresses and permissions stay in CRM and Sales
  { id: 'customers', group: 'finance', label: 'Customers', module: 'crm', page: 'customers', blurb: 'Who you sell to: contact details, TRN, credit days and limit.', count: d => d.customers.filter(c => !c.internal).length },
  { id: 'suppliers', group: 'finance', label: 'Suppliers', module: 'crm', page: 'suppliers', blurb: 'Who you buy from, including subcontractors and overseas suppliers.', count: d => d.suppliers.filter(s => !s.internal).length },
  { id: 'salesmen', group: 'finance', label: 'Salesmen', module: 'sales', page: 'salesmen', blurb: 'Who sells: name, area, branch and monthly target. Tagged on every order and invoice.', count: d => (d.salesmen ?? []).filter(s => s.active).length },
  { id: 'accounts', group: 'finance', label: 'Chart of Accounts', module: 'finance', page: 'accounts', blurb: 'The ledger accounts every posting goes to.', count: d => d.accounts.length },
  { id: 'payment-terms', group: 'finance', label: 'Payment Terms', module: 'finance', page: 'payment-terms', blurb: 'Instalment templates for invoices and bills.', count: d => (d.paymentTerms ?? []).length },
  { id: 'bank-rules', group: 'finance', label: 'Bank Rules', module: 'finance', page: 'bank-rules', blurb: 'Words on a bank statement line and the account they book to: DEWA to utilities, ENOC to fuel.', count: d => (d.bankRules ?? []).length },
  { id: 'currencies', group: 'finance', label: 'Currencies & Rates', module: 'finance', page: 'currencies', blurb: 'Foreign currencies and their exchange rates.', count: d => currencyOptions(d).length },
  { id: 'boms', group: 'inventory', label: 'Bills of Materials (BOM)', module: 'manufacturing', page: 'boms', blurb: 'What goes into each item you make.', count: d => (d.boms ?? []).length },
  { id: 'locations', group: 'inventory', label: 'Branches & Warehouses', module: 'branches', page: 'locations', blurb: 'Where you trade from and hold stock.', count: d => d.warehouses.length },
  ...(SERVER_BUILD ? SERVER_MASTERS : []),
]
export const masterById = (id: string) => MASTERS.find(m => m.id === id)
/** Masters are grouped in four: Accounts, Inventory, HR & Payroll and CRM. The menu opens each group in place. */
export type MasterGroup = 'finance' | 'inventory' | 'hr' | 'crm' | 'general'
export const MASTER_GROUPS: readonly { id: MasterGroup; label: string }[] = [
  { id: 'finance', label: 'Accounts' }, { id: 'inventory', label: 'Inventory' }, { id: 'hr', label: 'HR & Payroll' }, { id: 'crm', label: 'CRM' },
  // the server's own lists (dynamic masters)
  ...(SERVER_BUILD ? [{ id: 'general' as const, label: 'General' }] : []),
]
export const isMasterGroup = (p: string) => MASTER_GROUPS.some(g => g.id === p)
export const masterOf = (m: ModuleId, p: string | undefined) => (p ? MASTERS.find(x => x.module === m && x.page === p) : undefined)
export const isMasterPage = (m: ModuleId, p: string) => m !== 'masters' && !!masterOf(m, p)

/** Screens grouped the way the menu shows them: masters under Masters, everything else in its own module. */
export function screenGroups(mods: { id: ModuleId; label: string; pages: { id: string; label: string }[] }[]) {
  return mods.map(m => ({ id: m.id, label: m.label, keys: m.id === 'masters'
    ? m.pages.map(p => (p.id === 'home' ? 'masters:home' : (x => (x ? `${x.module}:${x.page}` : ''))(masterById(p.id)))).filter(Boolean)
    : m.pages.filter(p => !isMasterPage(m.id, p.id) && !(m.id === 'reports' && isReportGroup(p.id))).map(p => `${m.id}:${p.id}`) }))
}
