/* The folders of the Report Explorer. Nothing here is a new report: every entry is one of the Report Library
   (reports/mis/catalog), put in a folder by the area and section it already has, so the two always agree.
   Dashboards, work screens and views that need setup stay in the library and the menus; the Explorer is reports only. */
import type { BuilderSpec } from '../reportBuilder'
import { hubDistinct, hubEntries, hubSections, needsSetup, subjectOf, type HubEntry } from '../mis/catalog'

export type FolderId = 'sales' | 'purchase' | 'stock' | 'customer' | 'supplier' | 'profit' | 'vat' | 'salesman' | 'management' | 'crm' | 'hr' | 'saved'
export const FOLDERS: { id: FolderId; label: string }[] = [
  { id: 'sales', label: 'Sales' }, { id: 'purchase', label: 'Purchase' }, { id: 'stock', label: 'Inventory and stock' },
  { id: 'customer', label: 'Customers and receivables' }, { id: 'supplier', label: 'Suppliers and payables' },
  { id: 'profit', label: 'Profit and finance' }, { id: 'vat', label: 'UAE VAT' }, { id: 'salesman', label: 'Salesman performance' },
  { id: 'management', label: 'Management analysis' }, { id: 'crm', label: 'Leads and CRM' }, { id: 'hr', label: 'HR, payroll and projects' },
  { id: 'saved', label: 'Saved reports' },
]

/** Screens where work is done or figures are typed in, dashboards, and Sales Reports, whose own list of reports is in the folders one by one. */
const NOT_A_REPORT = new Set([
  'reports/mis', 'reports/profitability', 'reports/my-dashboards', 'reports/overview', 'reports/sales-reports', 'reports/sales-performance', 'crm/reports', 'crm/forecast', 'finance/corporate-tax',
  'finance/einvoicing', 'sales/returns', 'procurement/rfqs', 'procurement/landed-costs', 'inventory/entries',
  'hr/gratuity', 'hr/shifts', 'manufacturing/boms', 'manufacturing/plan', 'manufacturing/work-orders', 'projects/list', 'projects/service',
])
/** Views with no table of their own (a calculator, or a link to Financial Statements), and two whose table, without its
 *  chart, is another report's: the sales mix is Item gross profit, and the concentration is Customer ranking. */
const NOT_A_TABLE = new Set(['mis-whatif', 'mis-budget', 'mis-cost-centre', 'mis-mix', 'mis-concentration'])
export const isPlainReport = (e: HubEntry) => !needsSetup(e) && !NOT_A_TABLE.has(e.id)
  && !('page' in e.target && (e.target.page[1] === 'home' || NOT_A_REPORT.has(e.target.page.join('/'))))

/** Other names people look for a report by, on top of the library's own words. Only for finding it: the name shown stays the report's. */
const KNOWN_AS: Record<string, string> = {
  'lib-selling-by-invoice-date': 'daily weekly monthly yearly sales report', 'lib-selling-by-week': 'daily weekly monthly yearly sales report', 'lib-selling-sales-month-wise': 'daily weekly monthly yearly sales report', 'lib-selling-by-year': 'daily weekly monthly yearly sales report',
  'lib-selling-sales-register-all-documents': 'sales profitability gross profit margin by invoice', 'lib-accounts-sales-register': 'invoice-wise sales report', 'lib-selling-customer-item-wise': 'customer-wise purchase pattern', 'lib-selling-credit-note-report': 'sales return credit note debit note report', 'lib-selling-pending-deliveries': 'pending delivery report',
  'lib-buying-daily-purchases': 'daily monthly purchase report', 'lib-buying-purchase-analytics': 'daily monthly purchase report', 'lib-accounts-purchase-register': 'purchase invoice report', 'lib-buying-purchase-order-items-to-be-received': 'purchase order pending report',
  'lib-stock-stock-by-location': 'current stock availability warehouse-wise', 'lib-stock-stock-balance': 'current stock availability item-wise stock report', 'lib-stock-item-shortage-report': 'minimum stock reorder level report', 'lib-stock-stock-ledger': 'stock movement history',
  'lib-selling-category-brand-reports': 'fast moving slow moving non-moving items report',
  'lib-accounts-accounts-receivable': 'ageing report 30 60 90 120 days', 'lib-accounts-accounts-receivable-summary': 'customer-wise pending payments outstanding report', 'lib-selling-customer-credit-balance': 'customer credit limit report', 'lib-accounts-payables-ageing': 'supplier ageing report',
  'mis-trend': 'daily monthly yearly profit report', 'mis-item': 'item-wise gross profit report', 'mis-invoice': 'invoice-wise gross profit report', 'mis-customer': 'customer-wise profit report', 'mis-brand': 'brand-wise profit report', 'mis-salesman': 'salesman-wise gross profit report',
  'lib-selling-salesman-reports': 'salesman-wise collection report', 'lib-accounts-salesman-outstanding': 'salesman-wise outstanding report', 'lib-selling-pending-orders-by-salesman': 'salesman-wise order pending report', 'lib-accounts-vat-transaction-details': 'vat summary report tax credit note debit note',
}

/** The folder a report is in, from its area and section in the library. */
export function folderOf(e: HubEntry): FolderId {
  const s = subjectOf(e)
  switch (e.cat) {
    case 'sales': return s === 'By salesman' ? 'salesman' : s === 'Leads and CRM' ? 'crm' : s === 'Sales profit' ? 'profit' : 'sales'
    case 'purchasing': return 'purchase'
    case 'inventory': return 'stock'
    case 'finance': return s === 'Customers and receivables' ? 'customer' : s === 'Suppliers and payables' ? 'supplier' : s === 'VAT and tax' ? 'vat' : 'profit'
    case 'profit': return s === 'Sales team and channel' ? 'salesman' : s === 'Management analysis' ? 'management' : 'profit'
    case 'hr': return 'hr'
    default: return 'management'
  }
}

export interface XReport { id: string; name: string; what: string; folder: FolderId; section: string; words: string; entry?: HubEntry; saved?: BuilderSpec }
export interface XFolder { id: FolderId; label: string; reports: XReport[] }

const ofEntry = (e: HubEntry, section: string): XReport => ({ id: e.id, name: e.name, what: e.what, folder: folderOf(e), section, words: [e.keywords ?? '', KNOWN_AS[e.id] ?? '', ...(e.also ?? [])].join(' '), entry: e })
const ofSaved = (r: BuilderSpec): XReport => ({ id: `saved-${r.id}`, name: r.name, what: '', folder: 'saved', section: '', words: '', saved: r })

/** The folders with their reports, each report once and in the library's order; an empty folder is left out.
 *  `allowed` is the library's own rule (useReportAccess). */
export function explorerFolders(allowed: (e: HubEntry) => boolean, saved: BuilderSpec[] = []): XFolder[] {
  const list = hubDistinct(hubEntries().filter(allowed)).filter(isPlainReport)
  const all = [...hubSections(list).flatMap(s => s.entries.map(e => ofEntry(e, s.subject))), ...[...saved].sort((a, b) => a.name.localeCompare(b.name)).map(ofSaved)]
  return FOLDERS.map(f => ({ ...f, reports: all.filter(r => r.folder === f.id) })).filter(f => f.reports.length > 0)
}
