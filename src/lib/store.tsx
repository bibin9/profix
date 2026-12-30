import { markFromLink, takePanelFromAddress } from './panelLink'
import { onePage } from './recordPage'
import { browserSteppedBack, clearTrail, replaceScreen, trailAt, trailPlace, undoScreen } from './backTrail'
import { closeTopLayer } from './backLayer'
import { noteSave } from './saves'
import { arrive, leaving, openNext, panelsToReopen, type KeptScreen } from './keptScreens'
import { routeAlias } from './routeAlias'
import { applyTheme, resolveTheme } from './theme'
import { setLang, t } from './i18n'
import { REFRESH_EVENT, onOtherTabSaved } from './dataRefresh'
import { companyHidesModule, companyHidesPage } from './industry'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Data, Filters, ModuleId, NavSection, Prefs, SavedView } from './types'
import { buildIndex, PostingError, type Index } from './engine'
import { DATA_VERSION, emptyData, seedData } from './seed'
import { applyCountry, setCountry } from './country'
import { industryDefaults } from './industry'
import { buildBooks, currentTenantId, ls, pack, ss, syncTenantFromData, tenantById, tk, unpack, type BookMakers } from './tenants'
import { addDays, today, uid } from './util'
import { keepForRoute, routeKey } from './drawerRoute'
import { hasUnsaved, LEAVE_STOPPED } from './unsavedDrafts'
import { withoutErrors } from './toastRules'
import { MASTERS, MASTER_GROUPS } from './masters'
import { autoSend as autoSendEInvoices } from './einvoice'
import { TRANSACTIONS, TX_GROUPS, REPORT_GROUPS, REPORT_GROUP_MODULES, reportGroupLabel } from './transactions'
import { can as canFn, allowedBranches, currentUser as curUser, roleOf } from './access'
import type { AppUser, PermAction, Role } from './types'
import { roleHidesPage, roleOpensDrawer, isScreenBased, permsCan } from './screens'
import { groupClosed } from './groupAccess'
import { applyFont } from './fonts'
import { setChartZoom } from '../reports/charts/WrapTick'
import { loadUserSettings, forgetUserSettings, flushUserSettings, saveUserSetting, userSettingsOwner, pickDisplay, useUserSettings, userSettingsApplied, DISPLAY_KEYS } from './userSettings'
import { SERVER, ApiError, type AskedFor, booksChanged, booksOf, forgetBooks, isLightScreen, loadServerData, loadStats, serverChangePassword, serverLogin, serverLogout, serverMe, serverSaveBranch, switchCompanyOnServer, isReturnRequest, isDraftSaved } from './server'

/** How often an open dashboard asks for new figures. */
const DASH_MS = 60_000
/** A screen of live figures: Home, the dashboards of each area, My dashboards and Executive MIS. */
export const isDashboard = (r: { module: string; page?: string }) => r.module === 'reports' ? ['home', 'overview', 'my-dashboards', 'mis'].includes(r.page ?? 'home') : r.module !== 'masters' && (r.page ?? 'home') === 'home'

export const MODULES: { id: ModuleId; label: string; optional: boolean; pages: { id: string; label: string }[] }[] = [
  { id: 'reports', label: 'Reports', optional: false, pages: [
    // Home: the server build's landing page after sign-in (KPI board and big buttons, 8 Dec request); not in the offline demo
    { id: 'home', label: 'Home' },
    { id: 'insights', label: 'Company Insights' }, { id: 'assist', label: 'PROfix Assist (AI)' }, { id: 'overview', label: 'Dashboard' }, { id: 'approvals', label: 'My Tasks' }, { id: 'library', label: 'All Reports' }, { id: 'report-hub', label: 'Report Library' }, { id: 'report-explorer', label: 'Report Explorer' }, { id: 'mis', label: 'Executive MIS' }, { id: 'profitability', label: 'Profitability & Margins' }, { id: 'my-dashboards', label: 'My dashboards' }, { id: 'help', label: 'Help & User Manual' }, { id: 'builder', label: 'Report Builder' }, { id: 'stock-valuation', label: 'Stock on Hand & Valuation' },
    { id: 'ledger', label: 'Stock Movement Ledger' }, { id: 'in-transit', label: 'Stock in Transit' }, { id: 'low-stock', label: 'Low Stock' }, { id: 'stock-status', label: 'Item Stock Status' },
    { id: 'procurement-status', label: 'Purchase Status' }, { id: 'receivables-aging', label: 'Receivables Ageing' },
    { id: 'stock-aging', label: 'Stock Ageing' }, { id: 'sales-margin', label: 'Sales & Gross Margin' }, { id: 'sales-reports', label: 'Sales Reports' }, { id: 'sales-performance', label: 'Sales Performance' }, { id: 'category-brand', label: 'Category & Brand Reports' },
    // CRM stage 2c (BRD CRM-13): the CRM reports no other screen gives
    { id: 'crm-leads', label: 'Lead Conversion' }, { id: 'crm-sources', label: 'Lead Source Effectiveness' }, { id: 'crm-funnel', label: 'Sales Funnel' }, { id: 'crm-ageing', label: 'Open Deals Ageing' }, { id: 'crm-lost', label: 'Lost Deals' }, { id: 'crm-conversion', label: 'Quotation Conversion' }, { id: 'crm-people', label: 'Salesperson Performance' }, { id: 'crm-follow-ups', label: 'Follow-up Effectiveness' }, { id: 'crm-campaign-roi', label: 'Campaign Return (ROI)' }, { id: 'crm-inactive', label: 'Inactive Customers' }, { id: 'crm-retention', label: 'Customer Retention' }, { id: 'crm-customer-value', label: 'Customer Lifetime Value' }, { id: 'crm-complaints', label: 'Complaints and Response' }, ...REPORT_GROUPS.map(g => ({ id: g.id, label: reportGroupLabel(g.id) }))] },
  { id: 'inventory', label: 'Inventory', optional: true, pages: [{ id: 'home', label: 'Inventory Home' }, { id: 'items', label: 'Items' }, { id: 'stock', label: 'Stock by Location' }, { id: 'transfers', label: 'Transfers' }, { id: 'pick-lists', label: 'Pick Lists' }, { id: 'back-orders', label: 'Back Orders' }, { id: 'opening-stock', label: 'Opening Stock' }, { id: 'entries', label: 'Stock Entries' }, { id: 'damage', label: 'Damage & Write-off' }, { id: 'count', label: 'Stock Count' }, { id: 'batches', label: 'Batches & Expiry' }, { id: 'serials', label: 'Serial Numbers' }, { id: 'variants', label: 'Item Variants' }, { id: 'units', label: 'Units of Measure (UOM)' }, { id: 'paper', label: 'Paper & Board' }, { id: 'categories', label: 'Item Categories' }, { id: 'quality', label: 'Quality Inspections' }] },
  { id: 'procurement', label: 'Purchase', optional: true, pages: [{ id: 'home', label: 'Purchase Home' }, { id: 'orders', label: 'Purchase Orders' }, { id: 'requests', label: 'Material Requests' }, { id: 'rfqs', label: 'Supplier Quotes (RFQ)' }, { id: 'receipts', label: 'Goods Receipts (GRN)' }, { id: 'returns', label: 'Purchase Returns' }, { id: 'register', label: 'Purchase Register' }, { id: 'landed-costs', label: 'Landed Costs' }, { id: 'lcs', label: 'Letters of Credit (LC) & Trust Receipts' }, { id: 'advances', label: 'Supplier Advances' }, { id: 'last-rates', label: 'Supplier Last Rates' }, { id: 'scorecards', label: 'Supplier Scorecards' }, { id: 'grn-register', label: 'Goods Receipt Register' }] },
  { id: 'sales', label: 'Sales', optional: true, pages: [{ id: 'home', label: 'Sales Home' }, { id: 'pos', label: 'Point of Sale' }, { id: 'enquiries', label: 'Enquiries' }, { id: 'quotations', label: 'Quotations' }, { id: 'orders', label: 'Sales Orders' }, { id: 'delivery-notes', label: 'Delivery Notes' }, { id: 'invoices', label: 'Invoices' }, { id: 'returns', label: 'Sales Returns' }, { id: 'register', label: 'Sales Register' }, { id: 'packages', label: 'Packages & Shipments' }, { id: 'last-rates', label: 'Customer Last Rates' }, { id: 'salesman-reports', label: 'Salesman Reports' }, { id: 'cash-collection', label: 'Cash Sales Collection' }, { id: 'daily-sales', label: 'Daily Sales & Collection' }, { id: 'pending-deliveries', label: 'Pending Deliveries' }, { id: 'salesmen', label: 'Salesmen' }, { id: 'price-lists', label: 'Price Lists' }, { id: 'commissions', label: 'Sales Commissions' }, { id: 'portal', label: 'Customer Portal' }, { id: 'commission-dashboard', label: 'Commission Dashboard' }, { id: 'commission-policies', label: 'Commission Policies' }, { id: 'commission-targets', label: 'Sales Targets' }, { id: 'commission-processing', label: 'Commission Processing' }, { id: 'commission-approvals', label: 'Commission Approvals' }, { id: 'commission-settlements', label: 'Commission Settlements' }, { id: 'commission-reports', label: 'Commission Reports' }] },
  { id: 'finance', label: 'Finance', optional: true, pages: [
    { id: 'home', label: 'Finance Home' },
    { id: 'financial-statements', label: 'Financial Statements' },
    { id: 'pnl', label: 'Profit & Loss' }, { id: 'balance-sheet', label: 'Balance Sheet' }, { id: 'trial-balance', label: 'Trial Balance' },
    { id: 'ledger', label: 'General Ledger' }, { id: 'journal', label: 'Journal Entries' }, { id: 'recurring', label: 'Recurring Transactions' }, { id: 'accounts', label: 'Chart of Accounts' },
    { id: 'bills', label: 'Purchase Bills' }, { id: 'supplier-payments', label: 'Supplier Payments' }, { id: 'balances', label: 'Customer Balances' },
    { id: 'receipts', label: 'Customer Receipts' }, { id: 'customer-advances', label: 'Customer Advances' }, { id: 'cheques', label: 'Post-Dated Cheques (PDC)' }, { id: 'cheque-printing', label: 'Cheque Printing' }, { id: 'monthly-ageing', label: 'Monthly Ageing' }, { id: 'payables-ageing', label: 'Payables Ageing' }, { id: 'payables-due', label: 'Payables Due' }, { id: 'purchase-register', label: 'Purchase Register' }, { id: 'statements', label: 'Statements of Account' }, { id: 'reminders', label: 'Payment Reminders' }, { id: 'payment-terms', label: 'Payment Terms' }, { id: 'bank', label: 'Bank & Cash' }, { id: 'bank-rules', label: 'Bank Rules' },
    { id: 'vat', label: 'VAT Return (VAT 201)' }, { id: 'cash-vat', label: 'Cash Purchases & VAT' }, { id: 'vat-transactions', label: 'VAT Transaction Details' }, { id: 'cancelled-invoices', label: 'Cancelled Invoices' }, { id: 'einvoicing', label: 'E-Invoicing' }, { id: 'corporate-tax', label: 'Corporate Tax' }, { id: 'opening', label: 'Opening Balances' },
    { id: 'cash-flow', label: 'Cash Flow' }, { id: 'cost-centres', label: 'Profit & Loss by Cost Centre' }, { id: 'group', label: 'Group Companies' }, { id: 'budgets', label: 'Budget vs Actual' }, { id: 'assets', label: 'Fixed Assets' }, { id: 'amortization', label: 'Spread Prepaid Costs (Amortization)' }, { id: 'period-close', label: 'Period Close' },
    { id: 'currencies', label: 'Currencies & Rates' }, { id: 'fx-revaluation', label: 'Currency Gain or Loss (Revaluation)' }] },
  { id: 'crm', label: 'CRM', optional: true, pages: [{ id: 'home', label: 'CRM Home' }, { id: 'my-work', label: 'My Work' }, { id: 'leads', label: 'Leads' }, { id: 'pipeline', label: 'Sales Pipeline' }, { id: 'activities', label: 'Activities' }, { id: 'conversations', label: 'Conversations' }, { id: 'complaints', label: 'Complaints' }, { id: 'forecast', label: 'Forecast & Targets' }, { id: 'lead-rules', label: 'Lead Scoring & Assignment' }, { id: 'reports', label: 'CRM Reports' }, { id: 'customers', label: 'Customers' }, { id: 'suppliers', label: 'Suppliers' }, { id: 'contacts', label: 'Contacts' }, { id: 'campaigns', label: 'Campaigns' }, { id: 'settings', label: 'CRM Settings' }] },
  { id: 'hr', label: 'HR & Payroll', optional: true, pages: [
    { id: 'home', label: 'HR Home' },
    { id: 'employees', label: 'Employees' }, { id: 'departments', label: 'Departments' }, { id: 'documents', label: 'Visas & Documents' }, { id: 'attendance', label: 'Attendance' }, { id: 'checkins', label: 'Check-in' }, { id: 'muster', label: 'Site Muster' }, { id: 'devices', label: 'Punching Machines' },
    { id: 'leave', label: 'Leave' }, { id: 'payroll', label: 'Payroll' }, { id: 'claims', label: 'Expense Claims' }, { id: 'shifts', label: 'Shift Roster' }, { id: 'recruitment', label: 'Recruitment' }, { id: 'appraisals', label: 'Appraisals' }, { id: 'gratuity', label: 'End of Service' }] },
  { id: 'manufacturing', label: 'Manufacturing', optional: true, pages: [{ id: 'home', label: 'Manufacturing Home' }, { id: 'boms', label: 'Bills of Materials (BOM)' }, { id: 'work-orders', label: 'Work Orders' }, { id: 'plan', label: 'Production Plan' }, { id: 'subcontracting', label: 'Subcontracting' }] },
  { id: 'projects', label: 'Projects', optional: true, pages: [{ id: 'home', label: 'Projects Home' }, { id: 'estimates', label: 'Estimates & Bills of Quantities (BOQ)' }, { id: 'list', label: 'Projects' }, { id: 'tasks', label: 'Tasks' }, { id: 'timesheets', label: 'Timesheets' }, { id: 'service', label: 'Service Calls' }] },
  { id: 'transactions', label: 'All documents', optional: false, pages: [{ id: 'home', label: 'All documents' }, ...TX_GROUPS.map(g => ({ id: g.id, label: g.label }))] },
  { id: 'masters', label: 'Lists', optional: false, pages: [{ id: 'home', label: 'All lists' }, ...MASTER_GROUPS.map(g => ({ id: g.id, label: g.label })), ...MASTERS.map(m => ({ id: m.id, label: m.label }))] },
  { id: 'branches', label: 'Branches', optional: true, pages: [{ id: 'locations', label: 'Branches & Warehouses' }] },
  { id: 'settings', label: 'Settings', optional: false, pages: [{ id: 'company', label: 'Company Profile' }, { id: 'organization', label: 'Organization & Plan' }, { id: 'users', label: 'Users & Roles' }, { id: 'controls', label: 'Sales & Stock Controls' }, { id: 'import', label: 'Data Import' }, { id: 'navigation', label: 'Navigation' }, { id: 'custom-fields', label: 'Custom Fields' }, { id: 'workflows', label: 'Workflows' }, { id: 'process', label: 'Workflow Studio' }, { id: 'api', label: 'API & Webhooks' }, { id: 'web-shop', label: 'Web Shop (WooCommerce)' }, { id: 'whatsapp', label: 'WhatsApp' }, { id: 'email', label: 'Email Sending' }, { id: 'assist', label: 'Smart Alerts & AI Ask' }, { id: 'country', label: 'Country & Compliance' }, { id: 'audit', label: 'Audit Log' }, { id: 'deleted', label: 'Deleted Documents' }, { id: 'demo', label: 'Sample Data' }, { id: 'danger', label: 'Danger zone' }] },
]
/** A failure that is not the server's own answer, in words an employee understands (usability audit 9 Dec):
 *  a dropped connection reads "Failed to fetch" in the browser, which says nothing to the user. */
const plainError = (e: unknown) => {
  const m = (e as Error)?.message ?? String(e)
  return e instanceof TypeError && /fetch|network|load failed/i.test(m)
    ? 'Could not reach the server. Check your internet connection, then try again.'
    : `Something went wrong: ${m}`
}
export const moduleById = (id: ModuleId) => MODULES.find(m => m.id === id)!
export const SHORTCUTS: { id: string; label: string; route: Route }[] = [
  ...MODULES.map(m => ({ id: m.id, label: m.label, route: { module: m.id } as Route })),
  { id: 'report:low-stock', label: 'Low Stock', route: { module: 'reports', page: 'low-stock' } },
  { id: 'report:ledger', label: 'Movement Ledger', route: { module: 'reports', page: 'ledger' } },
  { id: 'report:in-transit', label: 'Stock in Transit', route: { module: 'reports', page: 'in-transit' } },
  { id: 'inventory:transfers', label: 'Transfers', route: { module: 'inventory', page: 'transfers' } },
  { id: 'procurement:orders', label: 'Purchase Orders', route: { module: 'procurement', page: 'orders' } },
  { id: 'crm:pipeline', label: 'Sales Pipeline', route: { module: 'crm', page: 'pipeline' } },
]
export const QUICK_ACTIONS = [
  { id: 'transfer', label: 'Stock Transfer' }, { id: 'mr', label: 'Material Request' }, { id: 'po', label: 'Purchase Order' }, { id: 'enquiry', label: 'Enquiry' }, { id: 'so', label: 'Sales Order' }, { id: 'deal', label: 'Pipeline Deal' },
  { id: 'invoice', label: 'Sales Invoice' }, { id: 'bill', label: 'Purchase Bill' },
  { id: 'item', label: 'Item' }, { id: 'customer', label: 'Customer' }, { id: 'supplier', label: 'Supplier' }, { id: 'warehouse', label: 'Warehouse' },
] as const

export function defaultPrefs(): Prefs {
  return {
    // every-module menus in the order the user asked for (13 Dec): Masters, Transactions, Operations, Finance &
    // Relationships, HR & Payroll, Reports, Settings, so the four main menus keep their order with the module menus between
    sections: [
      // plain names (report step 5, 21 Dec): the ids stay, so saved menus, pins and addresses keep working
      { id: 'masters', label: 'Lists', modules: ['masters'] },
      { id: 'transactions', label: 'All documents', modules: ['transactions'] },
      { id: 'operations', label: 'Sell, Buy & Stock', modules: ['inventory', 'procurement', 'sales', 'projects', 'manufacturing'] },
      { id: 'money', label: 'Money & Contacts', modules: ['finance', 'crm'] },
      { id: 'people', label: 'People', modules: ['hr'] },
      { id: 'insights', label: 'Insights', modules: ['reports'] },
      { id: 'setup', label: 'Setup', modules: ['branches', 'settings'] },
    ],
    hidden: [], pinned: [], quickCreate: ['transfer', 'po', 'enquiry', 'so', 'invoice', 'bill', 'item'],
    defaultBranch: 'all', landing: 'reports', sidebarCollapsed: false, presentation: false, branch: 'all', warehouse: 'all', demoGuide: true, navLayout: 'top', currentUser: 'u1', v: 7, menu: 'full',
  }
}
/** The four menus: four entries that together reach every screen (see tests/menu.test.ts). Since 13 Dec the every-module
 *  menus are the default and these four are the choice in Edit menu and Settings › Navigation. */
export const SIMPLE_SECTIONS: NavSection[] = [
  { id: 'masters', label: 'Lists', modules: ['masters'] },
  { id: 'transactions', label: 'All documents', modules: ['transactions'] },
  { id: 'insights', label: 'Reports', modules: ['reports'] },
  { id: 'setup', label: 'Settings', modules: ['settings', 'branches'] },
]
/** One plain line for each menu group (report step 5, 21 Dec): what lives there, shown at the top of its menu. */
export const GROUP_LINE: Record<string, string> = {
  masters: 'Customers, suppliers, items, accounts and staff',
  transactions: 'Find any document or start a new one',
  operations: 'Quotes, orders, invoices, purchases and stock',
  money: 'Receipts, payments, bank, VAT and follow-ups',
  people: 'Staff, attendance, leave and salaries',
}
/** The names the menu groups had before step 5. A saved group still called this takes the new name once; a name the
 *  user chose is kept. */
export const OLD_GROUP_LABEL: Record<string, string> = { masters: 'Masters', transactions: 'Transactions', operations: 'Operations', money: 'Finance & Relationships' }
/** Saved menu groups after step 5: each group still carrying its old default name gets the new plain name. */
export function renameDefaultGroups(sections: NavSection[]): NavSection[] {
  const next = Object.fromEntries(defaultPrefs().sections.map(x => [x.id, x.label]))
  return sections.map(x => OLD_GROUP_LABEL[x.id] !== undefined && x.label === OLD_GROUP_LABEL[x.id] && next[x.id] ? { ...x, label: next[x.id] } : x)
}
/** The menu groups to draw: the simple four, or the user's own groups with every module. */
export const menuSections = (p: Prefs) => (p.menu === 'full' ? p.sections : SIMPLE_SECTIONS)
export function defaultFilters(): Omit<Filters, 'branch' | 'warehouse'> {
  const t = today()
  return { asOf: t, from: addDays(t, -29), to: t, category: 'all', group: 'all', sku: 'all', customer: 'all', brand: 'all', segment: null }
}

export interface Route { module: ModuleId; page?: string }
/** keep: the drawer underneath stays mounted (hidden) while this one is open, so a half-filled document keeps its entries.
 *  typed: what the user typed in a dropdown's search before choosing "+ New …"; the new record's name starts with it. */
/** Supplier quotes asked for from another screen (10 Dec): the sales order short of stock, or the Low Stock list.
 *  The request opens as a side panel over that screen, filled in with its warehouse and items. */
export interface RfqPreset { wh: string; lines: { sku: string; qty: number }[]; soId?: string; soNo?: string; from: 'so' | 'low-stock' }
export type DrawerSpec = { keep?: boolean; typed?: string
  /** BR-104 stage 3: a posting form opened again to edit this saved draft (by its id) */
  draftOf?: string
  /** BR-105: with draftOf, the form reopened to amend the posted document it was submitted as */
  amendPosted?: { type: string; id: string; no?: string; reason: string }
  /** 28 Dec: a New form opened by Copy on a saved document, and what it starts with */
  copy?: import('./copyDoc').DocCopy } & (
  | { kind: 'posting-draft'; id: string }
  | { kind: 'item'; sku: string } | { kind: 'item-new'; pick?: string; /** item catalogue: open on Item with variants */ family?: boolean } | { kind: 'item-edit'; sku: string } | { kind: 'item-ledgers'; sku: string; family?: boolean } | { kind: 'family-extend'; sku: string }
  | { kind: 'transfer'; id: string } | { kind: 'transfer-new'; preset?: { sku?: string; toWh?: string; fromWh?: string; qty?: number; reason?: string }; /** change this draft */ edit?: string }
  | { kind: 'transfer-request-new'; preset?: { sku?: string; toWh?: string; fromWh?: string; qty?: number }; edit?: string }
  | { kind: 'po'; id: string } | { kind: 'po-new'; preset?: { sku?: string; wh?: string; qty?: number; supplierId?: string }; amend?: string }
  | { kind: 'so'; id: string } | { kind: 'so-new'; fromQuote?: string; accepted?: { by?: string; on?: string }; customerId?: string; amend?: string; declines?: import('./server').QuoteDeclineIn[] } | { kind: 'deal'; id: string } | { kind: 'deal-new'; preset?: { stage?: string; customerId?: string } }
  | { kind: 'invoice'; id: string } | { kind: 'srn'; id: string } | { kind: 'srn-new'; invoiceId: string } | { kind: 'refund'; invoiceId: string } | { kind: 'mr'; id: string } | { kind: 'mr-new' } | { kind: 'rfq'; id: string } | { kind: 'rfq-new' } | { kind: 'rfq-ask'; preset: RfqPreset } | { kind: 'rfq-suppliers'; id: string; no: string; invited: string[] } | { kind: 'prn'; id: string } | { kind: 'prn-new'; poId: string } | { kind: 'retreq'; id: string } | { kind: 'enquiry'; id: string } | { kind: 'enquiry-new'; customerId?: string } | { kind: 'enquiry-edit'; id: string } | { kind: 'quote-new'; /** a new version of this quotation */ revise?: string; fromEnquiry?: string; customerId?: string; /** items to start with, at the customer's own prices */ items?: { sku: string; qty: number }[] } | { kind: 'quote-edit'; id: string } | { kind: 'quote'; id: string }
  | { kind: 'party'; type: 'customers' | 'suppliers'; id: string } | { kind: 'profile'; of: import('../drawers/Profile').ProfileOf } | { kind: 'party-new'; type: 'customers' | 'suppliers'; pick?: string; /** with typed: the TRN read from the supplier's bill */ trn?: string } | { kind: 'party-edit'; type: 'customers' | 'suppliers'; id: string }
  | { kind: 'warehouse-new'; pick?: string } | { kind: 'unit-new'; pick?: string; compound?: boolean } | { kind: 'branch-new'; pick?: string } | { kind: 'branch-edit'; id: string } | { kind: 'warehouse-edit'; id: string } | { kind: 'account-new'; pick?: string; type?: import('./types').AccountType; groupId?: string } | { kind: 'bank-new'; pick?: string } | { kind: 'salesman-new'; pick?: string } | { kind: 'account'; code: string } | { kind: 'group'; id?: string; parentId?: string } | { kind: 'opening'; id: string }
  | { kind: 'bill'; id: string } | { kind: 'bill-new'; poId?: string; supplierId?: string; full?: boolean; /** filled in from a received e-invoice */ einv?: string } | { kind: 'grni' } | { kind: 'vat-box'; from: string; to: string; box: string; /** box 1: the emirate's code on the server, its name in the demo */ emirate?: string; label: string } | { kind: 'stock-figure'; sku: string; wh: string; figure: import('./stockstatus').StockFigure } | { kind: 'payment'; id: string } | { kind: 'supplier-pay'; supplierId?: string; billId?: string; full?: boolean }
  | { kind: 'journal'; id: string } | { kind: 'journal-new' } | { kind: 'pdc'; id: string } | { kind: 'ste'; id: string } | { kind: 'count-new' } | { kind: 'ste-new'; purpose: 'Material Issue' | 'Material Receipt' | 'Damage'; /** the branch whose store it starts on */ branchId?: string; /** the project the goods are for */ projectId?: string } | { kind: 'lcv'; id: string } | { kind: 'lcv-new'; receiptNo?: string } | { kind: 'pdc-new'; direction: 'in' | 'out'; partyId?: string }
  | { kind: 'wo'; id: string } | { kind: 'wo-new'; bomId?: string } | { kind: 'bom'; id: string } | { kind: 'bom-new' }
  | { kind: 'project'; id: string } | { kind: 'project-new' } | { kind: 'project-edit'; id: string } | { kind: 'time-new'; projectId?: string } | { kind: 'time-edit'; id: string } | { kind: 'service'; id: string } | { kind: 'service-new' } | { kind: 'service-edit'; id: string } | { kind: 'task-edit'; id: string }
  | { kind: 'asset'; id: string } | { kind: 'asset-new' } | { kind: 'asset-edit'; id: string } | { kind: 'claim'; id: string } | { kind: 'claim-new' }
  // client feedback 16 Dec: Pay advance from a purchase order, Collect deposit from a sales order (a popup over the order)
  | { kind: 'order-advance'; side: 'po' | 'so'; id: string }
  // client list 23 Dec: a customer deposit or supplier advance has its own panel, opened from its number
  | { kind: 'deposit'; side: 'customer' | 'supplier'; id: string }
  | { kind: 'employee'; id: string } | { kind: 'leave-new'; empId?: string } | { kind: 'payroll'; id: string } | { kind: 'payslip'; runId: string; empId: string }
  | { kind: 'ticket'; id: string } | { kind: 'ticket-new'; id?: string; preset?: import('../drawers/Tickets').TicketPreset }
  | { kind: 'lead'; id: string } | { kind: 'lead-new'; id?: string } | { kind: 'lead-import' } | { kind: 'lead-merge'; id: string; from?: string } | { kind: 'customer-merge'; id: string } | { kind: 'campaign-new'; pick?: string } | { kind: 'contact-new'; pick?: string; partyId: string } | { kind: 'deal-edit'; id: string } | { kind: 'message-new'; about: import('./crmMessages').MsgAbout; note?: boolean } | { kind: 'activity-new'; id?: string; due?: string; time?: string; subject?: string; type?: import('./crm').ActivityType; related?: { kind: import('./crm').RelatedKind; id: string } }
  | { kind: 'invoice-new'; customerId?: string } | { kind: 'receipt-new'; customerId?: string; full?: boolean; invoiceIds?: string[] } | { kind: 'doc-pick'; for: 'grn' | 'srn' | 'prn' }
  | { kind: 'grn'; id: string } | { kind: 'grn-new'; supplierId?: string } | { kind: 'grn-multi'; supplierId?: string; poId?: string; fromForm?: boolean } | { kind: 'ret-direct'; for: 'prn' | 'srn'; partyId?: string } | { kind: 'dn-new'; customerId?: string; fromQuote?: string } | { kind: 'dn'; id: string } | { kind: 'so-multi'; mode: 'deliver' | 'invoice'; customerId?: string; soId?: string; fromForm?: boolean; start?: import('../drawers/SalesMulti').MultiForm } | { kind: 'bill-multi'; supplierId?: string; poIds?: string[]; fromForm?: boolean } | { kind: 'quote-multi'; customerId?: string; fromForm?: boolean } | { kind: 'return-multi'; side: 'customer' | 'supplier'; partyId?: string; fromForm?: boolean })

export interface ReportState { filters: Omit<Filters, 'branch' | 'warehouse'>; columns: string[] | null; sort: SavedView['sort']; groupBy: string; viewId: string | null }
export interface Toast { id: string; kind: 'ok' | 'err' | 'info'; text: string; /** when it was shown, ms */ at?: number }

const LS = { data: 'qanat.data', prefs: 'qanat.prefs', views: 'qanat.views', reports: 'qanat.reportState' }
type Scoped = { get: (k: string) => string | null; set: (k: string, v: string) => void }
function load<T>(k: string, fallback: () => T, valid: (v: T) => boolean = () => true, store: Scoped = ls): T {
  try { const raw = store.get(k); if (raw) { const v = unpack<T>(raw); if (valid(v)) return v } } catch { /* ignore */ }
  return fallback()
}

function save(store: Scoped, k: string, v: unknown, packed = false) { store.set(k, packed ? pack(v) : JSON.stringify(v)) }

/** What the tenant layer needs to make a company's books. */
export const bookMakers = (): BookMakers => ({ seedData, emptyData, industryDefaults, setCountry, defaultPrefs })

interface Ctx {
  /** the posted document whose form this is, while it is being changed: its reads are asked for as if it were reversed */
  amending?: import('./server').AmendRef
  data: Data; idx: Index; prefs: Prefs; views: SavedView[]
  route: Route; navigate: (r: Route) => void
  /** The screens Back can return to as they were left, oldest first; the last one is the screen shown (26 Dec). */
  screens: Screen[]
  /** A record made from "+ New …" in a document's list, by the token that list asked with: the list then selects it. */
  picked: Record<string, string>; setPicked: (token: string, id: string) => void
  drawers: DrawerSpec[]; openDrawer: (d: DrawerSpec, replace?: boolean) => void; closeDrawer: () => void; closeAllDrawers: () => void
  act: (fn: (d: Data) => unknown, ok?: string | (() => string), opts?: { quiet?: boolean }) => boolean
  setPrefs: (fn: (p: Prefs) => Prefs) => void
  setViews: (fn: (v: SavedView[]) => SavedView[]) => void
  reportState: Record<string, ReportState>; setReportState: (id: string, fn: (s: ReportState) => ReportState) => void
  toasts: Toast[]; toast: (kind: Toast['kind'], text: string) => void; dismissToast?: (id: string) => void
  resetDemo: (resetPrefs: boolean) => void
  demoProgress: Record<string, boolean>; markDemo: (k: string) => void
  busy: boolean
  can: (m: ModuleId, a: PermAction) => boolean; user: AppUser; role: Role; branchesAllowed: string[] | 'all'; shown: (m: ModuleId) => boolean
  pagesOf: (m: ModuleId) => { id: string; label: string }[]; defaultPage: (m: ModuleId) => string
  /** Module allowed for this company and role, even if the user hid it from their own menu. */
  available: (m: ModuleId) => boolean; allPagesOf: (m: ModuleId) => { id: string; label: string }[]
  /** Screen-level access (16 Dec): may this person's role open the screen? Always true for a role with no screen list. */
  screenOpen: (m: ModuleId | string, page: string) => boolean
  signedIn: boolean; signIn: (userId: string, o?: { noTour?: boolean }) => void; signOut: () => void
  tour: boolean; setTour: (on: boolean) => void
  /** Server mode: the books live in the PROfix server's database (see lib/server.ts). */
  server: boolean; serverReady: boolean
  /** False while a screen that needs no books (Workflow Studio, My Tasks) shows and the books are still on their way. */
  booksReady: boolean
  /** The books could not be read behind such a screen: the wait offers Try again. */
  booksFailed: boolean
  /** The session ended with work open: the screen stays as it was behind the sign-in, and signing in again as the same person carries on (usability audit UX-022). */
  sessionHeld: boolean
  /** 'change' when the user must set a new password first; then call it again with `next`. */
  serverSignIn: (email: string, password: string, next?: string) => Promise<boolean | 'change'>
  /** Run an API call for a flow moved to the server, then reload the books. Errors show as a toast. */
  serverAct: <T>(fn: () => Promise<T>, ok?: string | ((r: T) => string)) => Promise<T | undefined>
  /** Server mode: open another company of the group with the same sign-in. */
  switchCompany: (companyId: string) => Promise<boolean>
  reload: () => Promise<unknown>
  /** The round Refresh button (22 Dec): reads the records again and keeps the screen, its filters and everything typed.
   *  False when they could not be read (it says so). quiet: no message, for a change made in another tab. */
  refresh: (o?: { quiet?: boolean }) => Promise<boolean>
  /** Goes up on each refresh, for screens that read their own lists. */
  refreshTick: number; refreshing: boolean
}
type Screen = KeptScreen<DrawerSpec, ReportState>
const C = createContext<Ctx | null>(null)
export const useApp = () => useContext(C)!
/** The same app over changed books: an amend form sees them as if its document were already reversed (asReversed). */
export function WithBooks({ change, amending, children }: { change: (d: Data) => Data; amending?: import('./server').AmendRef; children: ReactNode }) {
  const app = useApp()
  const { data } = app.idx
  const idx = useMemo(() => buildIndex(change(data)), [data, change])
  const value = useMemo(() => ({ ...app, idx, amending }), [app, idx, amending])
  return <C.Provider value={value}>{children}</C.Provider>
}

/** The app as one screen sees it when that screen is drawn inside another (a report in the Report Explorer): its own place, the same books. */
export function AtScreen({ route, children }: { route: Route; children: ReactNode }) {
  const app = useApp()
  const { module, page } = route
  const value = useMemo(() => ({ ...app, route: { module, page } }), [app, module, page])
  return <C.Provider value={value}>{children}</C.Provider>
}

/** A screen kept for Back: while another screen shows, it stays exactly as it was left and takes no part in the app. */
export function KeptApp({ shown, children }: { shown: boolean; children: ReactNode }) {
  const app = useApp()
  const held = useRef(app)
  useLayoutEffect(() => { if (shown) held.current = app })
  return <C.Provider value={shown ? app : held.current}>{children}</C.Provider>
}

function parseHash(landing: ModuleId): Route {
  const h = location.hash.replace(/^#\/?/, '')
  const [m, p] = h.split('/')
  if (m && MODULES.some(x => x.id === m)) return { module: m as ModuleId, page: p || undefined }
  // round 2 (11 Dec): a one-word address that stands for a screen (#/items) opens that screen at its own address, as
  // #/finance/bank-cash does; the address bar and Back's list get the screen's own address in its place
  const a = m && !p ? routeAlias(m) : undefined
  if (a) { replaceScreen(`#/${a.module}/${a.page}`); return { module: a.module, page: a.page } }
  return { module: landing }
}

/** Home's own address on the server (#/reports/home); the offline demo keeps #/reports. */
const HOME_HASH = () => (SERVER ? '#/reports/home' : '#/reports')
/** A route to Reports with no page means Home on the server: give it Home's own address. */
const homeRoute = (r: Route): Route => (SERVER && r.module === 'reports' && !r.page ? { ...r, page: 'home' } : r)
/** True when the address bar asks for Reports itself (#/reports), as a shared link or bookmark does: on the server that
 *  opens the Report Library, not Home (UX review 11 Dec, problem 5). */
export const askedForReports = () => SERVER && /^#\/?reports\/?$/.test(location.hash)

/** On the server, a shared link (#/finance/bills, or /finance/bills) is kept through sign-in (UAT review F14). */
function askedRoute(): string | null {
  if (!SERVER) return null
  const path = location.pathname.replace(/^\/+|\/+$/g, '')
  if (!location.hash && path && MODULES.some(x => x.id === path.split('/')[0])) history.replaceState(null, '', `/#/${path}${location.search}`)
  const h = location.hash.replace(/^#\/?/, '')
  return h && (MODULES.some(x => x.id === h.split('/')[0]) || (!h.includes('/') && routeAlias(h))) ? `#/${h}` : null
}

/** How long the whole books may take before the menus show without them. Small books are in by then, so nothing flickers. */
const SHELL_AFTER_MS = 2000
export function AppProvider({ children }: { children: ReactNode }) {
  const [asked0] = useState(askedRoute)
  const asked = useRef<string | null>(asked0)
  // a record panel the address asks for (Open in new window, 15 Dec): opened once the books are loaded and someone is signed in
  const [askedPanel0] = useState(takePanelFromAddress)
  const askedPanel = useRef(askedPanel0)
  const [data, setData] = useState<Data>(() => (SERVER ? emptyData() : load(LS.data, seedData, v => v.version === DATA_VERSION)))
  const dataRef = useRef(data)
  // a new browser session (nothing in this tab's session storage yet): sign-in then starts on the user's own branch
  const [newSession] = useState(() => { try { return !ss.get('qanat.session') } catch { return false } })
  // the branch last kept on the server for each user, so an unchanged branch is not sent again
  const savedBranch = useRef<Record<string, string>>({})
  const [prefs, setPrefsState] = useState<Prefs>(() => {
    const saved = load<Prefs>(LS.prefs, defaultPrefs, v => Array.isArray(v.sections))
    const p = { ...defaultPrefs(), ...saved }
    // preferences saved by an older version: switch to the new default top menu once
    if ((saved.v ?? 1) < 2) { p.navLayout = 'top'; p.v = 2 }
    // HR & Payroll arrived in v3: give it its own menu group if no group holds it yet
    if (!p.sections.some(x => x.modules.includes('manufacturing'))) { const ops = p.sections.find(x => x.modules.includes('inventory')) ?? p.sections[0]; ops.modules = [...ops.modules, 'manufacturing'] }
    if (!p.sections.some(x => x.modules.includes('projects'))) { const ppl = p.sections.find(x => x.modules.includes('hr')) ?? p.sections[p.sections.length - 1]; ppl.modules = [...ppl.modules, 'projects'] }
    if (!p.sections.some(x => x.modules.includes('hr'))) { const at = Math.max(0, p.sections.findIndex(x => x.id === 'setup')); p.sections = [...p.sections.slice(0, at), { id: 'people', label: 'People', modules: ['hr'] }, ...p.sections.slice(at)] }
    // Masters arrived later: one menu for all master data, just before Setup
    if (!p.sections.some(x => x.modules.includes('masters'))) { const at = p.sections.findIndex(x => x.id === 'setup'); const i = at < 0 ? p.sections.length : at; p.sections = [...p.sections.slice(0, i), { id: 'masters', label: 'Lists', modules: ['masters'] }, ...p.sections.slice(i)] }
    // Transactions arrived later: one menu for every entry screen, just before Masters
    if (!p.sections.some(x => x.modules.includes('transactions'))) { const at = p.sections.findIndex(x => x.modules.includes('masters')); const i = at < 0 ? p.sections.length : at; p.sections = [...p.sections.slice(0, i), { id: 'transactions', label: 'All documents', modules: ['transactions'] }, ...p.sections.slice(i)] }
    // v4: the menu starts with just Masters, Transactions, Reports and Settings; module menus can be switched back on
    if ((saved.v ?? 1) < 4) p.menu = 'simple'
    // v5: the Low Stock and Transfers shortcuts are no longer pinned to the top bar by default (both stay in the menus);
    // a user who pinned anything else keeps their own pins
    if ((saved.v ?? 1) < 5 && Array.isArray(saved.pinned)) p.pinned = saved.pinned.filter(id => id !== 'report:low-stock' && id !== 'inventory:transfers')
    // v5: Sales Invoice and Purchase Bill join Quick Create (8 Dec request), after Sales Order, for everyone once
    if ((saved.v ?? 1) < 5 && Array.isArray(saved.quickCreate)) { const q = saved.quickCreate.filter(x => x !== 'invoice' && x !== 'bill'); const at = q.includes('so') ? q.indexOf('so') + 1 : q.length; p.quickCreate = [...q.slice(0, at), 'invoice' as const, 'bill' as const, ...q.slice(at)] }
    // v6 (13 Dec): menus still in the old default order (Reports first, Masters and Transactions near the end) move to the
    // new order once; a user who arranged their own groups keeps their order
    const OLD_ORDER = ['insights', 'operations', 'money', 'people', 'masters', 'transactions', 'setup']
    if ((saved.v ?? 1) < 6 && p.sections.map(x => x.id).join() === OLD_ORDER.join()) { const want = defaultPrefs().sections.map(x => x.id); p.sections = want.map(id => p.sections.find(x => x.id === id)!) }
    // v6 (13 Dec request): the every-module menus are the default; everyone moves to them once and can go back to the four
    // menus in Edit menu or Settings › Navigation (a choice made after this is kept)
    if ((saved.v ?? 1) < 6) p.menu = 'full'
    // v7 (report step 5, 21 Dec): groups still called by their old default names take the plain names once; a group the
    // user renamed keeps its name, and nothing else (order, hidden screens, pins, Quick Create) changes
    if ((saved.v ?? 1) < 7) p.sections = renameDefaultGroups(p.sections)
    p.v = 7
    // A new browser session starts on the user's default branch; reloads keep the active one.
    try {
      if (!ss.get('qanat.session')) { p.branch = p.defaultBranch; p.warehouse = 'all'; ss.set('qanat.session', '1') }
    } catch { /* ignore */ }
    return p
  })
  const [views, setViewsState] = useState<SavedView[]>(() => load(LS.views, () => []))
  const [reportState, setRS] = useState<Record<string, ReportState>>(() => load(LS.reports, () => ({}), () => true, ss))
  const [route, setRoute] = useState<Route>(() => parseHash(prefs.landing))
  const [drawers, setDrawers] = useState<DrawerSpec[]>([])
  const drawersRef = useRef(drawers)
  drawersRef.current = drawers
  const [screens, setScreensState] = useState<Screen[]>(() => [openNext<DrawerSpec, ReportState>(location.hash, trailPlace())])
  const screensRef = useRef(screens)
  const setScreens = useCallback((s: Screen[]) => { screensRef.current = s; setScreensState(s) }, [])
  const [picked, setPickedState] = useState<Record<string, string>>({})
  const setPicked = useCallback((token: string, id: string) => setPickedState(p => ({ ...p, [token]: id })), [])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [busy, setBusy] = useState(false)
  const [signedIn, setSignedIn] = useState(() => { return !SERVER && !!ss.get('qanat.auth') })
  const [serverReady, setServerReady] = useState(!SERVER)
  const [booksReady, setBooksReady] = useState(!SERVER)
  const [booksFailed, setBooksFailed] = useState(false)
  const [heldFor, setHeldFor] = useState<string | null>(null)
  const userNow = useRef(prefs.currentUser)
  useEffect(() => { userNow.current = prefs.currentUser }, [prefs.currentUser])
  const [tour, setTour] = useState(false)
  const [demoProgress, setDemoProgress] = useState<Record<string, boolean>>(() => load('qanat.demo', () => ({}), () => true, ss))

  useEffect(() => { if (SERVER) return; save(ls, LS.data, data, true); syncTenantFromData(currentTenantId(), data) }, [data])
  useEffect(() => { save(ls, LS.prefs, prefs) }, [prefs])
  useEffect(() => { save(ls, LS.views, views) }, [views])
  // 20 Dec: on the server, display choices and saved views are kept with the person's login too (lib/userSettings)
  const displayJson = JSON.stringify(pickDisplay(prefs as unknown as Record<string, unknown>))
  const mineLoaded = useUserSettings() !== null
  useEffect(() => { if (SERVER && mineLoaded && userSettingsOwner() === prefs.currentUser) saveUserSetting('display', JSON.parse(displayJson)) }, [displayJson, prefs.currentUser, mineLoaded])
  useEffect(() => { if (SERVER && mineLoaded && userSettingsOwner() === prefs.currentUser) saveUserSetting('views', views) }, [views, prefs.currentUser, mineLoaded])
  useEffect(() => { save(ss, LS.reports, reportState) }, [reportState])
  const reportsRef = useRef(reportState)
  useLayoutEffect(() => { reportsRef.current = reportState }, [reportState])
  useEffect(() => { save(ss, 'qanat.demo', demoProgress) }, [demoProgress])
  // the screen each open panel was opened on, so a change of address closes the panels of the screen before (UX review 11 Dec)
  const drawerOn = useRef(new WeakMap<DrawerSpec, string>())
  // the signed-in role, for the panel opener (screen-level access, 16 Dec)
  const roleRef = useRef<Role | undefined>(undefined)
  const landingRef = useRef(prefs.landing)
  useEffect(() => { landingRef.current = prefs.landing }, [prefs.landing])
  const drawersNow = useRef(drawers)
  useEffect(() => { drawersNow.current = drawers }, [drawers])
  useEffect(() => {
    const on = (e: HashChangeEvent) => {
      // the browser's or the phone's back with a panel or popup open: that closes first, the screen stays (26 Dec). The way
      // back came from this screen, so it is put back, as for unsaved typing below.
      if (browserSteppedBack()) {
        const stay = new URL(e.oldURL).hash || '#/', state = history.state
        if (closeTopLayer(() => { history.pushState(state, '', stay); undoScreen(stay) })) return
      }
      const r = parseHash(prefs.landing), k = routeKey(r)
      // a panel with unsaved typing would close: stay on its screen and ask first (stream J draft protection)
      if (hasUnsaved() && keepForRoute(drawersNow.current, d => drawerOn.current.get(d), k) !== drawersNow.current) {
        const stay = new URL(e.oldURL).hash || '#/'
        history.pushState(history.state, '', stay); undoScreen(stay)
        window.dispatchEvent(new Event(LEAVE_STOPPED))
        return
      }
      setRoute(r)
      const { screens: next, back } = arrive(leaving(screensRef.current, drawersRef.current, reportsRef.current, trailAt), location.hash, trailPlace(), trailAt)
      if (next.at(-1)!.key !== screensRef.current.at(-1)?.key) setScreens(next)
      if (back) {
        // back on a screen as it was left: its open records and its report's filters return with it
        setDrawers(panelsToReopen(back.panels))
        const page = r.page, kept = page ? back.reports?.[page] : undefined
        if (page && kept) setRS(all => (all[page] === kept ? all : { ...all, [page]: kept }))
      } else setDrawers(ds => keepForRoute(ds, d => drawerOn.current.get(d), k))
      setToasts(withoutErrors)
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [prefs.landing])
  // a reload or closing the tab with unsaved typing: the browser asks "Leave site?" first
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (hasUnsaved()) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [])
  useEffect(() => {
    // keep several open tabs in step so a stale tab cannot post the same document twice
    const on = (e: StorageEvent) => {
      if (!e.newValue) return
      try {
        if (e.key === tk(LS.data)) { const v = unpack<Data>(e.newValue); dataRef.current = v; setData(v) }
        else if (e.key === tk(LS.views)) setViewsState(JSON.parse(e.newValue))
      } catch { /* ignore */ }
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  setChartZoom(prefs.textSize, prefs.presentation) // read by the charts below as they render, so their names get the room the letters need
  useEffect(() => { document.documentElement.classList.toggle('presentation', prefs.presentation) }, [prefs.presentation])
  useEffect(() => { const c = document.documentElement.classList; for (const s of ['smaller', 'small', 'large', 'larger']) c.toggle(`ts-${s}`, prefs.textSize === s) }, [prefs.textSize])
  useEffect(() => { applyFont(prefs.font) }, [prefs.font])

  const idx = useMemo(() => buildIndex(data), [data])
  const toast = useCallback((kind: Toast['kind'], text: string) => {
    const id = uid('t')
    // a success clears any error still showing: the problem it named is solved (UAT 8 Dec: "error is not vanishing")
    setToasts(t => [...(kind === 'ok' ? t.filter(x => x.kind !== 'err') : t).slice(-1), { id, kind, text, at: Date.now() }])
    // on the server an error stays long enough to read and act on, and can be dismissed (UAT review F10)
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), kind === 'err' ? (SERVER ? 20000 : 6000) : 3800)
  }, [])
  const dismissToast = useCallback((id: string) => setToasts(t => t.filter(x => x.id !== id)), [])
  // an error also goes once the user starts correcting the form: typing or picking a value clears it
  useEffect(() => {
    // only an error shown before this keystroke or pick is cleared, after the form has taken the value (clearing first would re-render the field before React reads it)
    const clear = (e: Event) => { if ((e.target as HTMLElement | null)?.closest?.('.toasts')) return; const now = Date.now(); setTimeout(() => setToasts(t => t.some(x => x.kind === 'err' && (x.at ?? 0) < now) ? t.filter(x => !(x.kind === 'err' && (x.at ?? 0) < now)) : t)) }
    document.addEventListener('input', clear, true); document.addEventListener('change', clear, true)
    return () => { document.removeEventListener('input', clear, true); document.removeEventListener('change', clear, true) }
  }, [])
  const userRef = useRef(prefs.currentUser); userRef.current = prefs.currentUser
  const act = useCallback((fn: (d: Data) => unknown, ok?: string | (() => string), opts?: { quiet?: boolean }) => {
    // server mode: only flows moved to the server may change the books, so nothing is kept in one browser alone
    if (SERVER) { toast('err', 'This step is not connected to the server yet, so it was not saved.'); return false }
    const draft = structuredClone(dataRef.current)
    try {
      fn(draft)
      // UAE e-invoicing with automatic sending: a newly issued invoice or credit note goes straight to the ASP
      if (draft.einvoice?.autoSend) { try { autoSendEInvoices(draft, userRef.current) } catch { /* left in the E-Invoicing queue */ } }
    } catch (e) {
      toast('err', e instanceof PostingError ? e.message : `Something went wrong: ${(e as Error).message}`)
      return false
    }
    dataRef.current = draft
    noteSave()
    setData(draft)
    // brief cool-down so a double click cannot hit the next posting button that replaces this one
    if (!opts?.quiet) { setBusy(true); setTimeout(() => setBusy(false), 700) }
    if (ok) toast('ok', typeof ok === 'function' ? ok() : ok)
    return true
  }, [toast])
  const navigate = useCallback((r0: Route) => {
    // on the server Home has its own address, #/reports/home, so a shared #/reports link can open the Report Library
    // (UX review 11 Dec, problem 5); going "home" from anywhere in the app still lands on Home
    const r = homeRoute(r0)
    const h = `#/${r.module}${r.page ? '/' + r.page : ''}`
    const kept = leaving(screensRef.current, drawersRef.current, reportsRef.current, trailAt)
    if (location.hash !== h) { location.hash = h; setScreens([...kept.filter(x => x.place <= trailPlace()), openNext<DrawerSpec, ReportState>(h, trailPlace() + 1)]) }
    else setScreens(arrive(kept, h, trailPlace(), trailAt).screens)
    // round 8: another screen starts without the last screen's error
    setRoute(r); setDrawers([]); setToasts(withoutErrors)
  }, [])
  const setPrefs = useCallback((fn: (p: Prefs) => Prefs) => setPrefsState(p => fn(p)), [])
  const setViews = useCallback((fn: (v: SavedView[]) => SavedView[]) => setViewsState(v => fn(v)), [])
  const setReportState = useCallback((id: string, fn: (s: ReportState) => ReportState) => setRS(all => {
    const cur = all[id] ?? { filters: defaultFilters(), columns: null, sort: null, groupBy: '', viewId: null }
    return { ...all, [id]: fn(cur) }
  }), [])
  const resetDemo = useCallback((resetPrefs: boolean) => {
    if (SERVER) { toast('err', 'Sample data is only for the demo; the server keeps your real books.'); return }
    const tn = tenantById(currentTenantId())
    const fresh = tn && tn.id !== 'marwa' ? buildBooks(tn, bookMakers()) : seedData()
    dataRef.current = fresh; setData(fresh); setViewsState([]); setRS({}); setDrawers([]); setDemoProgress({})
    if (resetPrefs) setPrefsState(defaultPrefs())
    toast('ok', tn?.start === 'blank' ? `${tn.name}: books reset to empty.` : 'Demo data reset. LED-12 is back to 84 in Dubai Main and 6 in Sharjah.')
  }, [toast])
  const markDemo = useCallback((k: string) => setDemoProgress(p => (p[k] ? p : { ...p, [k]: true })), [])

  const openDrawer = useCallback((spec: DrawerSpec, replace?: boolean) => {
    // a customer, supplier or item has one page, whichever way the link to it was written
    const d = onePage(spec)
    // screen-level access (16 Dec): a form or record of a screen the role may not open is not opened from anywhere
    if (!roleOpensDrawer(roleRef.current, d)) { toast('err', 'Your role cannot open this screen. Ask an Owner to add it in Settings › Users & Roles.'); return }
    // UAT 21 Dec ("after save please be on the same screen for submit button"): a saved document opens in place of its
    // form, on every transaction screen, so its next step (Submit) is right there. This replaces the 17 Dec list landing.
    // A form that goes back to the document it was started from (Record supplier bill on a PO) still does so itself.
    drawerOn.current.set(d, routeKey(parseHash(landingRef.current)))
    setDrawers(s => {
      if (!replace) return [...s, d]
      // an amended document opens in place of its form, and its old version, now reversed, is no longer behind it for Back
      const old = s[s.length - 1]?.amendPosted?.id
      return [...s.slice(0, -1).filter(x => !old || !('id' in x) || x.id !== old), d]
    })
  }, [toast])
  // round 8: closing or cancelling a form takes its error message away with it
  const closeDrawer = useCallback(() => { setDrawers(s => s.slice(0, -1)); setToasts(withoutErrors) }, [])
  const closeAllDrawers = useCallback(() => { setDrawers([]); setToasts(withoutErrors) }, [])
  useEffect(() => {
    if (!signedIn || !serverReady || !askedPanel.current) return
    const d = askedPanel.current as DrawerSpec; askedPanel.current = null
    markFromLink(d)
    openDrawer(d)
  }, [signedIn, serverReady, openDrawer])
  useMemo(() => setLang(prefs.lang ?? 'en'), [prefs.lang])
  useMemo(() => applyCountry(data.company), [data.company])
  useMemo(() => applyTheme((prefs.look ?? 'daylight') !== 'company' ? resolveTheme(prefs.look ?? 'daylight') : resolveTheme(data.company.theme, data.company.brandColor), !!prefs.dark), [data.company.theme, data.company.brandColor, prefs.dark, prefs.look])
  const user = curUser(data, prefs.currentUser)
  const role = roleOf(data, user)
  roleRef.current = role
  // the CRM reports follow the CRM module, in the menu and by their address alike
  const crmReports = !companyHidesModule(data.company, 'crm') && canFn(data, prefs.currentUser, 'crm', 'view')
  const can = useCallback((m: ModuleId, a: PermAction) => (m === 'masters' ? MASTERS.some(x => canFn(data, prefs.currentUser, x.module, a)) : m === 'transactions' ? TRANSACTIONS.some(x => canFn(data, prefs.currentUser, x.module, a)) : canFn(data, prefs.currentUser, m, a)), [data, prefs.currentUser])
  // a group page (Masters, Transactions, Reports) with nothing in it for the role, and a report for a role with no business
  // records at all (User Administrator), say No access by their address too, not an empty list (24 Dec test run)
  const screenOpen = useCallback((m: ModuleId | string, page: string) => !roleHidesPage(role, m, page) && (m !== 'reports' || !page.startsWith('crm-') || crmReports)
    && !groupClosed(m, page, x => can(x, 'view'), (x, p) => !roleHidesPage(role, x, p)), [role, crmReports, can])
  const branchesAllowed = allowedBranches(data, prefs.currentUser)
  const co = data.company
  // Masters: a master screen shows when its own module and screen are open to this user and company
  const masterList = useCallback(() => MASTERS.filter(x => !companyHidesModule(co, x.module) && can(x.module, 'view') && !companyHidesPage(co, x.module, x.page) && !roleHidesPage(role, x.module, x.page)), [can, co, role])
  // Transactions: an entry screen shows when its own module and screen are open to this user and company
  const txList = useCallback(() => TRANSACTIONS.filter(x => !companyHidesModule(co, x.module) && can(x.module, 'view') && !companyHidesPage(co, x.module, x.page) && !roleHidesPage(role, x.module, x.page)), [can, co, role])
  // a role limited to some screens (16 Dec) has a module only where it has one of that module's screens; Reports keeps Home
  const hasScreenIn = useCallback((m: ModuleId) => !isScreenBased(role.perms) || m === 'reports' || permsCan(role.perms, m, 'view'), [role])
  const shown = useCallback((m: ModuleId) => !prefs.hidden.includes(m) && (m === 'masters' ? masterList().some(x => !prefs.hidden.includes(x.module)) : m === 'transactions' ? txList().some(x => !prefs.hidden.includes(x.module)) : !companyHidesModule(co, m) && can(m, 'view') && hasScreenIn(m)), [prefs.hidden, can, co, masterList, txList, hasScreenIn])
  const available = useCallback((m: ModuleId) => (m === 'masters' ? masterList().length > 0 : m === 'transactions' ? txList().length > 0 : !companyHidesModule(co, m) && can(m, 'view') && hasScreenIn(m)), [can, co, masterList, txList, hasScreenIn])
  const allPagesOf = useCallback((m: ModuleId) => (m === 'masters' ? [moduleById(m).pages[0], ...MASTER_GROUPS.filter(g => masterList().some(x => x.group === g.id)), ...masterList().map(x => ({ id: x.id, label: x.label }))]
    : m === 'transactions' ? moduleById(m).pages.filter(p => p.id === 'home' || txList().some(x => x.group === p.id))
    // Data tools (Sample Data, Danger zone) are for the Owner only; the Danger zone holds the server's Factory reset (review 11 Dec, batch 6)
    : moduleById(m).pages.filter(p => !roleHidesPage(role, m, p.id) && !(m === 'settings' && (p.id === 'demo' || p.id === 'danger') && (role.id !== 'owner' || (p.id === 'danger' && !SERVER))) && !(m === 'settings' && p.id === 'assist' && !SERVER) && !(m === 'settings' && p.id === 'email' && !SERVER) && !(m === 'settings' && p.id === 'deleted' && (!SERVER || (role.id !== 'owner' && !can('finance', 'view')))) && !(m === 'sales' && p.id === 'delivery-notes' && !SERVER) && !companyHidesPage(co, m, p.id) && !(m === 'reports' && p.id === 'home' && !SERVER) && !(m === 'reports' && p.id === 'overview' && SERVER) && !(m === 'reports' && p.id === 'insights' && !can('finance', 'view'))
      // BR-30: category and brand reports read the server's books, for a role that sees sales or stock
      && !(m === 'reports' && p.id === 'category-brand' && (!SERVER || (!can('sales', 'view') && !can('finance', 'view') && !can('inventory', 'view')))) && !(m === 'reports' && p.id.startsWith('crm-') && !crmReports) && !(m === 'reports' && REPORT_GROUP_MODULES[p.id] && !REPORT_GROUP_MODULES[p.id].some(x => x === 'reports' || (!companyHidesModule(co, x) && can(x, 'view')))))), [can, co, masterList, txList, role, crmReports])
  const pagesOf = useCallback((m: ModuleId) => allPagesOf(m).filter(p => !(prefs.hiddenPages ?? []).includes(`${m}:${p.id}`)), [allPagesOf, prefs.hiddenPages])
  // on the server everyone starts on Home (8 Dec request); the offline demo keeps Company Insights or the role dashboard
  const defaultPage = useCallback((m: ModuleId) => (m === 'reports' ? (SERVER && pagesOf('reports').some(p => p.id === 'home')) ? 'home' : (role.id === 'owner' && can('finance', 'view') && pagesOf('reports').some(p => p.id === 'insights') ? 'insights' : 'overview') : (pagesOf(m)[0] ?? moduleById(m).pages[0]).id), [role.id, can, pagesOf])
  // remember the branch per user, not per browser: on the server with the user's account, in the offline demo per user id
  useEffect(() => {
    if (!signedIn || !serverReady) return
    const u = prefs.currentUser, b = prefs.branch
    if (!SERVER) return // the offline demo keeps it in its preferences at the next sign-in (see signIn)
    if (savedBranch.current[u] === b) return
    const t = setTimeout(() => { serverSaveBranch(b).then(() => { savedBranch.current[u] = b }, () => { /* not kept this time; the next change tries again */ }) }, 400)
    return () => clearTimeout(t)
  }, [signedIn, serverReady, prefs.currentUser, prefs.branch])
  // keep the active branch inside the signed-in user's scope
  useEffect(() => {
    if (branchesAllowed !== 'all' && !branchesAllowed.includes(prefs.branch)) setPrefsState(p => ({ ...p, branch: branchesAllowed[0] ?? 'all', warehouse: 'all' }))
  }, [branchesAllowed, prefs.branch])
  const signIn = useCallback((userId: string, o?: { noTour?: boolean }) => {
    const u = data.users.find(x => x.id === userId)
    ss.set('qanat.auth', userId)
    // each user starts in the branch they last worked in (kept per user), else their default as before
    setPrefsState(p => {
      const mine = p.branchByUser?.[userId]
      const ok = !!u && !!mine && (mine === 'all' ? u.branches === 'all' : (u.branches === 'all' || u.branches.includes(mine)) && data.branches.some(b => b.id === mine))
      // switching straight from another user: they keep their branch for their own next sign-in (sign-out keeps it too)
      return { ...p, ...(signedIn ? { branchByUser: { ...p.branchByUser, [p.currentUser]: p.branch } } : {}), currentUser: userId, branch: ok ? mine! : !u || u.branches === 'all' ? p.defaultBranch : u.branches[0], warehouse: 'all' }
    })
    setSignedIn(true); setDrawers([])
    const h = HOME_HASH(); clearTrail(h); if (location.hash !== h) location.hash = h
    setScreens([openNext(h, trailPlace())])
    setRoute(homeRoute({ module: 'reports' }))
    if (!prefs.tourDone && !o?.noTour) setTimeout(() => setTour(true), 450)
  }, [data.users, data.branches, prefs.tourDone, signedIn])
  const signOut = useCallback(() => { if (!SERVER) setPrefsState(p => ({ ...p, branchByUser: { ...p.branchByUser, [p.currentUser]: p.branch } })); setHeldFor(null); if (SERVER) { void flushUserSettings().then(() => serverLogout()).catch(() => {}); forgetUserSettings(); forgetBooks(); readShown.current = ++readSeq.current } ss.remove('qanat.auth'); setSignedIn(false); setDrawers([]); setScreens([openNext(location.hash, trailPlace())]); setTour(false) }, [setScreens])
  // ---- server mode ----
  /** fresh: a sign-in (or a new browser session), which starts on the user's own last branch, kept with their account. */
  const readSeq = useRef(0), readShown = useRef(0)
  const reload = useCallback(async (fresh = false, light = false, opening = false) => {
    const seq = ++readSeq.current
    // asked for beside the session: what changed since the last read, so only the lists that changed are read again
    const changed = booksChanged()
    const me = await serverMe()
    // a session whose starting password is not changed yet opens nothing: back to sign-in, which asks for the new one
    if (me.mustChangePassword) throw new Error('Change your starting password first.')
    const t0 = performance.now(); loadStats.timings = []
    // this person's own settings (20 Dec) load beside the books; a refresh of the same person keeps what is on screen
    const prevUser = userNow.current
    const newPerson = fresh || prevUser !== me.user.id
    const asked: AskedFor | undefined = opening ? new Map() : undefined
    const settings = newPerson || userSettingsOwner() !== me.user.id ? loadUserSettings(me.user.id) : Promise.resolve(null)
    // the small lists are asked for first: a browser sends only a few requests at a time, and they would wait behind the large ones
    const smallLists = opening ? changed.then(c => loadServerData(me, c, true, asked)) : null
    const whole = changed.then(c => loadServerData(me, c, light, asked))
    let d: Data, few = light
    if (opening) {
      // large books take seconds: when they are not in by then, the menus show with the small lists, and the books follow
      const small = Promise.all([smallLists!, new Promise(done => setTimeout(done, SHELL_AFTER_MS))])
      const first = await Promise.race([whole.then(x => ({ d: x, few: false })), small.then(([x]) => ({ d: x, few: true }), () => whole.then(x => ({ d: x, few: false })))])
      d = first.d; few = first.few
    } else d = await whole
    const mine = await settings
    // for tracing a slow sign-in: the slowest lists, in the browser console and in window.__profixLoad
    try {
      const slow = [...loadStats.timings].sort((a, b) => b.ms - a.ms).slice(0, 8)
      ;(window as unknown as { __profixLoad?: unknown }).__profixLoad = { totalMs: Math.round(performance.now() - t0), requests: loadStats.timings.length, slowest: slow }
      if (performance.now() - t0 > 3000) console.info('PROfix: books loaded in', Math.round(performance.now() - t0), 'ms; slowest lists:', slow)
    } catch { /* ignore */ }
    // an older read that finishes after a newer one never puts its records back
    if (seq > readShown.current) { readShown.current = seq; dataRef.current = d; setData(d); setBooksReady(!few); setBooksFailed(false) }
    // a new person in this browser: their own display and saved views. Nothing kept on the server yet: the same person
    // keeps what this browser has (and it is sent up); someone else starts from the standard look, and the previous
    // person's views are put aside in this browser for them, not shown to the next person
    let display: Partial<Prefs> = {}
    if (mine && newPerson) {
      const sd = mine.display as Partial<Prefs> | undefined
      if (sd && typeof sd === 'object') display = pickDisplay(sd as Record<string, unknown>) as Partial<Prefs>
      else if (prevUser !== me.user.id) { const d0 = defaultPrefs(); display = { navLayout: d0.navLayout, sidebarCollapsed: false, presentation: false, dark: undefined, look: undefined, density: undefined, textSize: undefined, font: undefined } }
      for (const k of DISPLAY_KEYS) if (!(k in display) && sd) (display as Record<string, unknown>)[k] = undefined
      const sv = mine.views as SavedView[] | undefined
      if (Array.isArray(sv)) setViewsState(sv)
      else if (prevUser !== me.user.id) setViewsState(cur => { if (cur.length && prevUser) save(ls, `${LS.views}.of.${prevUser}`, cur); return load<SavedView[]>(`${LS.views}.of.${me.user.id}`, () => []) })
    }
    const last = me.user.lastBranch && (me.user.lastBranch === 'all' || d.branches.some(b => b.id === me.user.lastBranch)) ? me.user.lastBranch : null
    if (last) savedBranch.current[me.user.id] = last
    setPrefsState(p => {
      // a sign-in, or someone else than the last person in this browser: their own last branch, else their default
      if (fresh || p.currentUser !== me.user.id) {
        const branch = last ?? (me.user.branches === 'all' ? p.defaultBranch : me.user.branches[0] ?? 'all')
        const inScope = me.user.branches === 'all' ? branch === 'all' || d.branches.some(b => b.id === branch) : me.user.branches.includes(branch)
        return { ...p, ...display, currentUser: me.user.id, tourDone: true, demoGuide: false, branch: inScope ? branch : me.user.branches === 'all' ? 'all' : me.user.branches[0] ?? 'all', warehouse: branch === p.branch && p.currentUser === me.user.id ? p.warehouse : 'all' }
      }
      return { ...p, currentUser: me.user.id, tourDone: true, demoGuide: false, ...(me.user.branches !== 'all' && !me.user.branches.includes(p.branch) ? { branch: me.user.branches[0] ?? 'all', warehouse: 'all' } : {}) }
    })
    // once the screens hold this person's display and views, changes are kept with their login
    if (mine) setTimeout(userSettingsApplied, 0)
    // the rest of the books, already on their way behind the menus
    const rest = opening && few ? whole.then(x => { if (seq >= readShown.current) { dataRef.current = x; setData(x); setBooksReady(true); setBooksFailed(false) } }, e => { if (seq >= readShown.current) throw e }) : undefined
    rest?.catch(() => undefined)
    return { who: me.user.id, rest }
  }, [])
  /** Books that could not be read behind a screen that is already open: the session ended, or the screen offers to try again. */
  const booksLate = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) { setHeldFor(userNow.current); setSignedIn(false); toast('err', 'Your session ended. Sign in again. What you were working on is kept.') }
    else setBooksFailed(true)
  }, [toast])
  /** Reads the whole books behind a screen that opened without them. Whatever was opened meanwhile waits, and says so. */
  const readBooks = useCallback(() => { reload().catch(booksLate) }, [reload, booksLate])
  useEffect(() => {
    if (!SERVER) return
    // Workflow Studio and My Tasks show nothing from the books: they open on the small lists, and the books follow (24 Dec)
    const light = isLightScreen(parseHash('reports'))
    // any other screen opens with its menus once the small lists are in, when the books are large (25 Dec)
    reload(newSession, light, !light).then(r => { setSignedIn(true); if (light) setTimeout(readBooks, 0); else r.rest?.catch(booksLate) }, () => setSignedIn(false)).finally(() => setServerReady(true))
  }, [reload, readBooks, booksLate, newSession])
  const serverSignIn = useCallback(async (email: string, password: string, next?: string): Promise<boolean | 'change'> => {
    try {
      const r = await serverLogin(email, password)
      if (r.mustChangePassword && !next) return 'change'
      if (r.mustChangePassword && next) await serverChangePassword(password, next)
      // the same person signing in again after their session ended keeps the branch they were in
      // (their open forms need the whole books at once, so those are waited for)
      const { who, rest } = await reload(!heldFor, false, !heldFor)
      rest?.catch(booksLate)
      // the same person signing in after their session ended carries on where they were, with the open forms as typed
      if (heldFor && heldFor === who) { setHeldFor(null); setSignedIn(true); return true }
      setHeldFor(null)
      setSignedIn(true); setDrawers([])
      // back to the page the link asked for, else Reports
      const h = asked.current ?? HOME_HASH(); asked.current = null
      clearTrail(h)
      if (location.hash !== h) location.hash = h
      setScreens([openNext(h, trailPlace())])
      setRoute(parseHash('reports'))
      return true
    } catch (e) { toast('err', e instanceof ApiError ? e.message : `Could not reach the server: ${(e as Error).message}`); return false }
  }, [reload, toast, heldFor, booksLate])
  const [refreshTick, setRefreshTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const refreshRun = useRef<Promise<boolean> | null>(null)
  const refresh = useCallback((o?: { quiet?: boolean }): Promise<boolean> => {
    if (!SERVER) return Promise.resolve(true)
    if (refreshRun.current) return refreshRun.current
    setRefreshing(true)
    const run = (async () => {
      try {
        await reload()
        // answers kept outside the screens are dropped, the open drafts and the screens' own lists are read again
        window.dispatchEvent(new Event(REFRESH_EVENT)); window.dispatchEvent(new Event('profix-drafts'))
        setRefreshTick(n => n + 1)
        return true
      } catch (e) {
        if (o?.quiet) return false
        if (e instanceof ApiError && e.status === 401) { setHeldFor(userNow.current); setSignedIn(false); toast('err', 'Your session ended. Sign in again. What you were working on is kept.') }
        else toast('err', t('The latest records could not be loaded. What you typed is kept. Check the connection and try once more.'))
        return false
      } finally { refreshRun.current = null; setRefreshing(false) }
    })()
    refreshRun.current = run
    return run
  }, [reload, toast])
  // a record added in another tab of this browser shows here by itself: at once when this tab is in view, else when the
  // person comes back to it. It waits while a save is on its way here, and reads once however many changes were made.
  const waiting = useRef(false)
  const busyNow = useRef(busy)
  useEffect(() => { busyNow.current = busy }, [busy])
  useEffect(() => {
    if (!SERVER || !signedIn) return
    let timer = 0
    const go = () => {
      window.clearTimeout(timer)
      if (!waiting.current || document.visibilityState !== 'visible') return
      timer = window.setTimeout(() => {
        if (!waiting.current || document.visibilityState !== 'visible') return
        if (busyNow.current || refreshRun.current) { go(); return }
        waiting.current = false
        void refresh({ quiet: true })
      }, 700)
    }
    const off = onOtherTabSaved(b => { if (b && b === booksOf()) { waiting.current = true; go() } })
    document.addEventListener('visibilitychange', go)
    return () => { off(); window.clearTimeout(timer); document.removeEventListener('visibilitychange', go) }
  }, [signedIn, refresh])
  // 29 Dec (Delmon: "real-time business figures on the Dashboard"): a dashboard left open shows what others post by itself. It
  // asks what changed once a minute, only while it is on the screen with nothing open over it, and reads again only then.
  const onDash = SERVER && signedIn && isDashboard(route) && !drawers.length
  useEffect(() => {
    if (!onDash) return
    let last = '', live = true
    const look = async () => {
      if (document.visibilityState !== 'visible' || busyNow.current || refreshRun.current) return
      const c = await booksChanged()
      if (!live || !c) return
      const now = JSON.stringify([c.version, c.today, c.tables])
      if (c.all || now !== last) { last = now; if (c.all || Object.keys(c.tables).length) await refresh({ quiet: true }) }
    }
    const h = window.setInterval(() => void look(), DASH_MS)
    const back = () => void look()
    document.addEventListener('visibilitychange', back)
    return () => { live = false; window.clearInterval(h); document.removeEventListener('visibilitychange', back) }
  }, [onDash, refresh])
  const switchCompany = useCallback(async (companyId: string) => {
    setBusy(true)
    try {
      await switchCompanyOnServer(companyId)
      setDrawers([])
      // branches differ per company: start on all the person may see; reload narrows it if they have fewer
      setPrefsState(p => ({ ...p, branch: 'all', warehouse: 'all' }))
      await reload()
      const name = dataRef.current?.myCompanies?.find(c => c.id === companyId)?.name ?? dataRef.current?.company.name
      const h = HOME_HASH(), moves = location.hash !== h; if (moves) location.hash = h
      // Back never shows a screen of the other company as it was left
      setScreens([openNext(h, trailPlace() + (moves ? 1 : 0))])
      setRoute(homeRoute({ module: 'reports' }))
      toast('ok', `Now working in ${name}.`)
      return true
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setHeldFor(userNow.current); setSignedIn(false); toast('err', 'Your session ended. Sign in again. What you were working on is kept.') }
      else toast('err', e instanceof ApiError ? e.message : plainError(e))
      return false
    } finally { setTimeout(() => setBusy(false), 300) }
  }, [reload, toast])
  const serverAct = useCallback(async <T,>(fn: () => Promise<T>, ok?: string | ((r: T) => string)) => {
    setBusy(true)
    try {
      const r = await fn()
      // BR-104 stage 3 (PROfix save concept): Save kept a draft; nothing was posted. The draft opens in place of the form,
      // with its Submit, Edit and Delete; the form's own steps after posting do not run
      if (isDraftSaved(r)) {
        const d = r.postingDraft
        window.dispatchEvent(new Event('profix-drafts'))
        toast('ok', `${d.typeLabel} saved as draft ${d.draftNo}. ${r.waiting ? `${r.waiting}. Nothing is posted yet.` : d.docType === 'expense_claim' || d.docType === 'leave' ? 'It is not sent until you submit it.' : 'Nothing is posted until you submit it.'}`)
        if (r.closeForm) setDrawers([])
        openDrawer({ kind: 'posting-draft', id: d.id }, !r.closeForm && !r.over)
        return undefined
      }
      // saved: a slow or failed refresh afterwards must not read as a failed save (the user might save it again)
      // a return kept as a return request (Process Setup): say so, not that the return was posted
      // Sales & Stock Controls set to warn: the sale went ahead, and the message says what to watch
      const caution = (r as { creditWarning?: string } | undefined)?.creditWarning
      const said0 = isReturnRequest(r) ? () => r.returnRequest.message : typeof ok === 'function' ? () => ok(r) : () => ok ?? ''
      const said = caution ? () => `${said0()} ${t('Warning:')} ${caution}` : said0
      // a customer, supplier or item that waits for approval says so; a change that waits was not saved yet, so only that is said
      const w = (r as { waiting?: { action?: string; message?: string } } | undefined)?.waiting
      if (w?.message) { try { await reload() } catch { /* the notice below still stands */ } toast('ok', w.action === 'new' && ok ? `${said()} ${w.message}` : w.message); return r }
      try { await reload() } catch { if (ok) toast('ok', `${said()} The screen could not refresh; reload the page to see it.`); return r }
      if (ok) toast('ok', said())
      return r
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setHeldFor(userNow.current); setSignedIn(false); toast('err', 'Your session ended. Sign in again. What you were working on is kept.') }
      // Workflow Studio 1B: a rule held what this screen posts, and the server kept it as a draft that waits for approval:
      // the popup that asked for it closes, and the draft opens over the screen it came from
      else if (e instanceof ApiError && e.code?.startsWith('held_for_approval:')) {
        window.dispatchEvent(new Event('profix-held')); window.dispatchEvent(new Event('profix-drafts'))
        toast('ok', e.message)
        // an advance is taken on a form of its own over its order: that form is done too
        setDrawers(s => s[s.length - 1]?.kind === 'order-advance' ? s.slice(0, -1) : s)
        openDrawer({ kind: 'posting-draft', id: e.code.slice('held_for_approval:'.length) })
      }
      else toast('err', e instanceof ApiError ? e.message : plainError(e))
      return undefined
    } finally { setTimeout(() => setBusy(false), 300) }
  }, [reload, toast, openDrawer])
  const value: Ctx = {
    data, idx, prefs, views, route, navigate, drawers, screens,
    openDrawer, closeDrawer, closeAllDrawers,
    picked, setPicked, act, setPrefs, setViews, reportState, setReportState, toasts, toast, dismissToast: SERVER ? dismissToast : undefined, resetDemo, demoProgress, markDemo, busy, can, user, role, branchesAllowed, shown, pagesOf, defaultPage, available, allPagesOf, screenOpen,
    signedIn, signIn, signOut, tour, setTour,
    server: SERVER, serverReady, booksReady, booksFailed, sessionHeld: !!heldFor && !signedIn, serverSignIn, serverAct, reload, refresh, refreshTick, refreshing, switchCompany,
  }
  return <C.Provider value={value}>{children}</C.Provider>
}

/** Names for the active branch / warehouse context, shown on reports and documents. */
export function useScope() {
  const { prefs, idx } = useApp()
  const branch = prefs.branch === 'all' ? 'All branches' : idx.branches.get(prefs.branch)?.name ?? 'All branches'
  const warehouse = prefs.warehouse === 'all' ? 'All warehouses' : idx.whs.get(prefs.warehouse)?.name ?? 'All warehouses'
  return { branch, warehouse, branchId: prefs.branch, warehouseId: prefs.warehouse }
}
