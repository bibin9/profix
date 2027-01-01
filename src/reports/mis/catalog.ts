/* The report library: every report in eight business categories, with what it answers.
   Existing reports keep their own screens and addresses; this only lists them. */
import { insideOf } from '../../lib/oneHome'
import type { ModuleId } from '../../lib/types'
import { LIBRARY, homeKey, type LibEntry, type LibTarget } from '../reportBuilder'
import { ss, ls } from '../../lib/tenants'

/* Seven areas (UAT review 11 Dec, "Reports menu"), named the same in the Reports menu and in these tabs. The ids stay as
   they were, so saved tabs, favourites and test ids keep working; Projects and operations joined HR as "HR and Projects". */
export type CatId = 'executive' | 'sales' | 'profit' | 'purchasing' | 'inventory' | 'finance' | 'hr'
export const CATEGORIES: { id: CatId; label: string; blurb: string; icon: string }[] = [
  { id: 'executive', label: 'Overview', blurb: 'The company on one page: Executive MIS and the dashboards of each area.', icon: 'gauge' },
  { id: 'sales', label: 'Sales and customers', blurb: 'What sold, to whom, by whom and through which channel, and the CRM pipeline.', icon: 'cart' },
  { id: 'profit', label: 'Profit', blurb: 'Gross profit by product, customer, branch and salesperson, the P&L and margin exceptions.', icon: 'percent' },
  { id: 'purchasing', label: 'Purchasing', blurb: 'Orders, receipts, supplier spend, purchase prices, landed cost and write-offs.', icon: 'truck' },
  { id: 'inventory', label: 'Stock', blurb: 'Stock on hand, value, ageing, movements and shortages.', icon: 'boxes' },
  { id: 'finance', label: 'Finance and VAT', blurb: 'Financial statements, ledgers, receivables, payables, VAT and cash.', icon: 'landmark' },
  { id: 'hr', label: 'HR and Projects', blurb: 'Headcount, attendance, payroll cost and end of service; projects, service calls and production.', icon: 'users' },
]
/** A tab id kept from before (Projects and operations is now part of HR and Projects); anything unknown opens Overview. */
export const catOf = (v: string | null | undefined): CatId => v === 'projects' ? 'hr' : CATEGORIES.some(c => c.id === v) ? v as CatId : 'executive'

/** What a report needs and whether the books hold it. */
export type Readiness = 'ready' | 'limited' | 'needs-data'
export interface HubEntry {
  id: string; name: string; what: string; cat: CatId; module: ModuleId
  /** An existing screen, a builder preset, or a view of the Profitability & Margins hub. */
  target: LibTarget | { mis: string }
  readiness?: Readiness; needs?: string; keywords?: string
  /** Other names the same report is listed under, folded into this entry by hubDistinct. */
  also?: string[]
}

const AREA_CAT: Record<string, CatId> = { Dashboards: 'executive', Management: 'executive', Accounts: 'finance', Selling: 'sales', CRM: 'sales', Buying: 'purchasing', Stock: 'inventory', 'HR and payroll': 'hr', Manufacturing: 'hr', Projects: 'hr' }
/** Reports that belong to another area than their library area: landed cost is a purchasing question. */
const CAT_OF_NAME: Record<string, CatId> = { 'Landed Cost Report': 'purchasing', 'Purchase Register with Discounts and Returns': 'purchasing' }
/** Views of Profitability & Margins that answer a purchasing question sit under Purchasing. */
const MIS_CAT: Record<string, CatId> = { ppv: 'purchasing', landed: 'purchasing', 'write-offs': 'purchasing' }
/** Existing library reports that answer a profitability question are also listed under Profitability. */
const ALSO_PROFIT = new Set(['Gross Profit', 'Profit and Loss Statement', 'Profit and Loss by Cost Centre', 'Budget Variance Report', 'Profit Report', 'Sales with Cost', 'Sales Profit Analysis Report', 'Project Summary'])
/** A report renamed after its id was set keeps its old id, so favourites, recents and links still find it. */
// Purchase dashboard and Purchase Tracker were Procurement … before the Purchase naming (review 11 Dec, batch 6)
const OLD_SLUG: Record<string, string> = { 'Salesman by month': 'sales-man-month-wise', 'Purchase dashboard': 'procurement-dashboard', 'Purchase Tracker': 'procurement-tracker' }
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/* The Profitability & Margins hub's own views (see Profitability.tsx), by report family A to I. */
export interface MisView { id: string; family: string; name: string; what: string; module: ModuleId; readiness: Readiness; needs?: string; finance?: boolean }
export const FAMILIES = [
  'A · Company financial performance', 'B · Organisational profitability', 'C · Product profitability', 'D · Customer profitability',
  'E · Sales team and channel', 'F · Transaction profitability', 'G · Projects and services', 'H · Inventory and procurement economics', 'I · Management analysis',
]
const V = (family: number, id: string, name: string, what: string, o: Partial<MisView> = {}): MisView => ({ id, family: FAMILIES[family], name, what, module: 'sales', readiness: 'ready', ...o })
export const MIS_VIEWS: MisView[] = [
  V(0, 'pnl', 'Profit and loss', 'Revenue, cost of sales, gross profit, expenses and net profit from the general ledger, with the previous period.', { module: 'finance', finance: true }),
  V(0, 'trend', 'Profitability by period', 'Net sales, gross profit and margin month by month, quarter or year.'),
  V(0, 'budget', 'Actual against budget', 'Income and expense accounts against their budget for the year, by account.', { module: 'finance', finance: true }),
  V(0, 'expenses', 'Expense breakdown', 'Operating expenses by account and their share of net sales.', { module: 'finance', finance: true }),
  V(0, 'ebitda', 'EBITDA and EBIT', 'Earnings before interest, tax, depreciation and amortisation.', { module: 'finance', finance: true, readiness: 'needs-data', needs: 'The chart of accounts does not tag accounts as depreciation, amortisation, interest or income tax. Needed: an account classification for each of these (for example an account purpose), so EBIT and EBITDA can be added back without guessing from account names.' }),
  V(1, 'branch', 'Branch profitability', 'Net sales, cost, gross profit and margin for each branch.'),
  V(1, 'cost-centre', 'Profit by cost centre', 'Income, costs and profit for each cost centre from the ledger (opens the existing Finance screen).', { module: 'finance', finance: true }),
  V(1, 'division', 'Division and department', 'Gross profit by the item\'s division and department.'),
  V(1, 'region', 'Region and area', 'Gross profit by the customer\'s region and area.'),
  V(1, 'warehouse', 'Warehouse-related gross profit', 'Gross profit of sales shipped from each warehouse (sales-order deliveries only).', { readiness: 'limited', needs: 'Direct invoices and point-of-sale sales do not carry a warehouse in the report data, so they show as "No warehouse".' }),
  V(2, 'item', 'Item (SKU) gross profit', 'Quantity, net sales, cost, gross profit, margin and markup per item.'),
  V(2, 'category', 'Category gross profit', 'Gross profit per item category.'),
  V(2, 'group', 'Stock group gross profit', 'Gross profit per stock group.'),
  V(2, 'brand', 'Brand gross profit', 'Gross profit per brand.'),
  V(2, 'variant', 'Variant profitability', 'Gross profit of item variants rolled up to their template.', { readiness: 'limited', needs: 'Only items set up as variants of a template are grouped; other items show as "Not a variant".' }),
  V(2, 'extremes', 'Highest and lowest margin items', 'Items ranked by gross margin, with sales so small items do not mislead.'),
  V(2, 'mix', 'Sales mix and contribution', 'Each item\'s share of net sales against its share of gross profit, as a scatter.'),
  V(2, 'item-trend', 'Product profitability trend', 'Gross profit of the top items, month by month.'),
  V(3, 'customer', 'Customer gross profit', 'Net sales, gross profit and margin per customer.'),
  V(3, 'customer-type', 'Customer type and business type', 'Gross profit by customer type (key account, project, trade…) and business type.'),
  V(3, 'customer-item', 'Customer by product', 'What each customer bought and the margin on it.'),
  V(3, 'new-returning', 'New and returning customers', 'Gross profit from customers buying for the first time in the period against those who bought before.'),
  V(3, 'ranking', 'Customer ranking and concentration', 'Customers ranked by net sales and gross profit, with the share the top customers hold.'),
  V(3, 'customer-net', 'Customer net profitability', 'Profit after service costs or allocated expenses per customer.', { readiness: 'needs-data', needs: 'No approved cost-to-serve or expense allocation basis exists (delivery, credit, rebate or service cost per customer). Gross profit per customer is shown instead.' }),
  V(4, 'salesman', 'Salesperson gross profit', 'Net sales, gross profit and margin per salesperson.'),
  V(4, 'salesman-customer', 'Salesperson by customer', 'Each salesperson\'s customers and the margin on them.'),
  V(4, 'salesman-item', 'Salesperson by item', 'What each salesperson sold and at what margin.'),
  V(4, 'channel', 'Sales channel', 'Point of sale, direct invoice, project billing and service calls. Payment mode is not a channel.'),
  V(4, 'targets', 'Targets and achievement', 'Each salesperson\'s monthly target against net sales and gross profit.'),
  V(4, 'team', 'Sales team', 'Gross profit by sales team.', { readiness: 'needs-data', needs: 'Salespeople are not grouped into teams in the masters. Needed: a sales team on each salesperson.' }),
  V(5, 'invoice', 'Invoice gross profit', 'Gross profit and margin per invoice, with credit notes.'),
  V(5, 'line', 'Invoice line gross profit', 'Every sold and returned line with its cost basis.'),
  V(5, 'order', 'Sales order profitability', 'Each order\'s billed value and margin, and the estimated margin on what is not billed yet.'),
  V(5, 'discount', 'Discount impact', 'List value, discounts given and what they did to gross profit.'),
  V(5, 'returns', 'Returns and credit notes', 'Revenue and cost reversed by credit notes, by reason and customer.'),
  V(5, 'below-cost', 'Below-cost and low-margin sales', 'Lines sold below cost or below a margin you choose.'),
  V(5, 'quote', 'Quotation margin (estimated)', 'Each quotation\'s margin at the estimated cost on its date, and its actual margin once invoiced.'),
  V(6, 'projects', 'Project profitability', 'Billed, unbilled, labour and material cost, margin and budget used per project.', { module: 'projects', readiness: 'limited', needs: 'Labour cost is estimated from each person\'s monthly salary ÷ 208 hours, not posted payroll.' }),
  V(6, 'service', 'Service call billing', 'Charges billed on service calls.', { module: 'projects', readiness: 'limited', needs: 'Engineer time and parts are not linked to service calls, so only the billed side is shown.' }),
  V(7, 'gmroi', 'Gross margin return on inventory (GMROI)', 'Gross profit for each unit of currency of average stock held at cost.', { module: 'inventory' }),
  V(7, 'write-offs', 'Write-offs and adjustments', 'Stock taken out as damage, issue or count difference, at the cost posted.', { module: 'inventory' }),
  V(7, 'ppv', 'Purchase price trend and variance', 'What each item cost on purchase orders month by month, against its earlier average.', { module: 'procurement' }),
  V(7, 'landed', 'Landed cost impact', 'Freight, duty and clearing added to receipts, and how much they add to unit cost.', { module: 'procurement' }),
  V(8, 'concentration', 'Revenue and profit concentration', 'How much of net sales and gross profit the top customers and items hold.'),
  V(8, 'erosion', 'Margin erosion', 'Items and customers whose margin fell against the comparison period, in percentage points.'),
  V(8, 'bridge', 'Profit bridge', 'Gross profit change between two periods split into volume, mix, price and cost.'),
  V(8, 'heatmap', 'Gross profit heatmap', 'Gross profit by month and branch or category.'),
  V(8, 'whatif', 'What-if scenarios', 'Try a price, cost, discount or volume change on the period\'s sales. Nothing is saved.'),
  V(8, 'breakeven', 'Break-even and contribution', 'Contribution margin and the sales needed to cover fixed costs.', { module: 'finance', finance: true, readiness: 'needs-data', needs: 'Expense accounts are not classified as fixed or variable. Needed: a fixed/variable flag on each expense account (or an approved split).' }),
]
export const misView = (id: string) => MIS_VIEWS.find(v => v.id === id)

/** Library reports placed in the seven areas, plus the MIS views. */
export function hubEntries(): HubEntry[] {
  const out: HubEntry[] = [
    { id: 'mis-executive', name: 'Executive MIS', what: 'Sales, margin, profit, cash, receivables, payables and stock on one page, against the previous period.', cat: 'executive', module: 'finance', target: { page: ['reports', 'mis'] }, keywords: 'dashboard kpi summary management' },
    { id: 'mis-profit-hub', name: 'Profitability & Margins', what: 'Every profitability report in one workspace: P&L, branch, item, customer, salesperson, invoice and more.', cat: 'profit', module: 'sales', target: { page: ['reports', 'profitability'] }, keywords: 'sales profitability report gross profit margin markup' },
  ]
  for (const v of MIS_VIEWS) out.push({ id: `mis-${v.id}`, name: v.name, what: v.what, cat: MIS_CAT[v.id] ?? 'profit', module: v.module, target: { mis: v.id }, readiness: v.readiness, needs: v.needs, keywords: v.family })
  for (const a of LIBRARY) for (const e of a.reports as LibEntry[]) {
    const cat = CAT_OF_NAME[e.name] ?? (/CRM|Pipeline|Opportunity|Forecast/.test(e.name) ? 'sales' : AREA_CAT[a.area] ?? 'executive')
    const base = { name: e.name, what: e.what, module: a.module, target: e.target, keywords: `${a.area} ${e.erp ?? ''}`, ...('later' in e.target ? { readiness: 'needs-data' as const, needs: e.target.later } : {}) }
    out.push({ id: `lib-${slug(a.area)}-${OLD_SLUG[e.name] ?? slug(e.name)}`, cat, ...base })
    if (ALSO_PROFIT.has(e.name)) out.push({ id: `lib-profit-${slug(e.name)}`, cat: 'profit', ...base })
  }
  return out
}

/* ---------- each report once (retest review 11 Dec: the library listed some reports twice) ---------- */
/** The entries to list, each report once: an entry that opens exactly what an earlier one opens (the same screen, view or
 *  builder preset) is folded into that earlier one, whose card names the other names under "Also listed as" and whose
 *  search finds them. Ids are untouched, so favourites, recents and links to a folded entry still open it. Reports that
 *  need data first open nothing yet and are never folded. */
export function hubDistinct(list: HubEntry[]): HubEntry[] {
  const first = new Map<string, HubEntry>()
  const out: HubEntry[] = []
  for (const e of list) {
    if ('later' in e.target) { out.push(e); continue }
    // a statement that is a tab of Financial Statements counts as that screen (13 Dec, one home per report)
    const k = 'mis' in e.target ? JSON.stringify(e.target) : homeKey(e.target)
    const kept = first.get(k)
    if (!kept) { const copy = { ...e }; first.set(k, copy); out.push(copy); continue }
    // 31 Dec, the user's ask: the Purchase Register is listed as itself, opening on bills and returns, not as one of its tabs; its id stays, so links and favourites work
    if ('page' in e.target && 'page' in kept.target && insideOf(kept.target.page[0], kept.target.page[1])?.key && !insideOf(e.target.page[0], e.target.page[1])) {
      const copy = { ...e, id: kept.id, also: [kept.name, ...(kept.also ?? [])], keywords: `${e.keywords ?? ''} ${kept.keywords ?? ''} ${kept.name}`.trim() }
      first.set(k, copy); out[out.indexOf(kept)] = copy; continue
    }
    if (e.name !== kept.name && !kept.also?.includes(e.name)) { kept.also = [...(kept.also ?? []), e.name]; kept.keywords = `${kept.keywords ?? ''} ${e.name}`.trim() }
  }
  return out
}

/* ---------- one heading per subject, so near-duplicates sit together (UAT review 11 Dec) ---------- */
const SUBJECTS: Partial<Record<CatId, [RegExp, string][]>> = {
  sales: [
    [/Quotation|Enquir/, 'Quotations and enquiries'], [/CRM|Pipeline|Opportunit|Forecast|Lead|Deal/, 'Leads and CRM'],
    [/Sales ?Man|Salesman|Sales ?Person|Target/i, 'By salesman'], [/Return|Credit Note|Cancelled/, 'Returns, credit notes and cancelled invoices'],
    [/Order|Deliver/, 'Orders and deliveries'], [/Customer Type|Business Type/, 'By customer type and business type'], [/Customer/, 'By customer'],
    [/Item|Category|Brand|Group|Department|Division/, 'By item and brand'], [/Region|Area|Territory|Branch/, 'By branch, region and area'],
    [/Month|Date|Week|Year/, 'By day, week, month and year'], [/Cash|Credit|Card/, 'Cash, card and credit sales'], [/Profit|Cost/, 'Sales profit'], [/./, 'Sales summary'],
  ],
  finance: [
    [/VAT|E-Invoicing|FTA|Tax/, 'VAT and tax'], [/Statements|Trial|Profit|Balance Sheet|Cash Flow|Budget/, 'Financial statements'],
    [/Receivable|Customer|Invoice/, 'Customers and receivables'], [/Payable|Supplier|Bill/, 'Suppliers and payables'],
    [/Asset|Depreciation/, 'Fixed assets'], [/Cheque|Bank|Cash|Payment/, 'Cash, bank and cheques'], [/./, 'Ledger and registers'],
  ],
  purchasing: [[/Return|Write-off|Debit/, 'Returns and write-offs'], [/Price|Landed|Rate/i, 'Prices and costs'], [/Supplier/, 'By supplier'], [/Item|Brand/, 'By item and brand'], [/Order|Receipt|Request/, 'Orders and receipts'], [/./, 'Purchase summary']],
  inventory: [[/Adjust|Damage|Expire/, 'Adjustments and damage'], [/Transfer|Transit|Ledger|Movement/, 'Movements and transfers'], [/Age?ing|Aging/, 'Ageing'], [/Value|Valuation|Price/, 'Stock value and prices'], [/Short|Out of|Low|Back|Reorder/, 'Low, out of stock and on order'], [/./, 'Stock on hand']],
  executive: [[/dashboard/i, 'Dashboards by area'], [/Top|Best/, 'Top 20 and best performers'], [/Growth|Comparison|Performance/, 'Growth and comparison'], [/./, 'Money and stock position']],
}
/* 29 Dec (the owner: "ordered in such way that user won't get any confusions, segregated properly"): every tab in clear
   sections, always in this order, the main report of each section first. A report is placed by name; one added later
   without a place falls to the word rules above and joins the section they name (tests/report-order.test.ts asks for a place). */
export const SECTIONS: Partial<Record<CatId, [string, string[]][]>> = {
  executive: [
    ['Company and your own', ['Executive MIS', 'My dashboards', 'My dashboard']],
    ['Top 20 and best performers', ['Top 20 Customers by Sales', 'Top 20 Items by Sales', 'Best Profit-Making Items']],
    ['Growth and comparison', ['Year-on-Year Comparison', 'Monthly Sales Comparison', 'Customer Sales Growth', 'Brand-wise Sales Performance']],
    ['Money and stock position', ['Receivables vs Payables Summary', 'Purchases vs Sales', 'Total Inventory Investment', 'Dead Stock Value']],
    ['Dashboards by area', ['Sales dashboard', 'Purchase dashboard', 'Inventory dashboard', 'Finance dashboard', 'HR dashboard', 'Projects dashboard', 'Manufacturing dashboard']],
  ],
  sales: [
    ['Sales summary', ['Sales Reports', 'Sales Register (all documents)', 'Sales Performance', 'Daily Sales & Collection', 'Sales Report All Type', 'Summarized Sales Report']],
    ['By day, week, month and year', ['By Invoice Date', 'By Week', 'Sales Analytics', 'Sales Month Wise', 'By Year']],
    ['By customer', ['Customer-wise Sales', 'Sales by Customer Summary', 'Customer Wise', 'Customer + Item Wise', 'Customer Month Wise', 'Customer Sales Trend', 'Customer Last Rates', 'Customer Credit Balance', 'Customer Slab Wise (ABC)', 'Customer Retention', 'Customer Lifetime Value', 'Inactive Customers']],
    ['By customer type and business type', ['Customer Type Wise', 'Customer Type + Category Wise', 'Customer Type Month Wise', 'Business Type Wise', 'Business Type + Customer Wise', 'Business Type + Category Wise', 'Business Type + Item Wise', 'Business Type Month Wise']],
    ['By item and brand', ['Item-wise Sales History', 'Item Wise', 'Item Wise Sales with Date', 'Brand Wise', 'Category Wise', 'Category & Brand Reports', 'Group Wise', 'Department Wise', 'Item Month Wise (Qty)', 'Item Month Wise (Price)', 'Division Month Wise']],
    ['By salesman', ['Salesman Reports', 'Salesman Wise', 'Salesman + Date Wise', 'Salesman + Item Wise', 'Salesman by month', 'Salesman Target vs Achievement', 'Region + Salesman Wise', 'Area + Salesman Wise', 'Business Type + Salesman Wise', 'Salesperson Performance']],
    ['By branch, region and area', ['Territory-wise Sales', 'Region Wise', 'Area Wise', 'Region Month Wise']],
    ['Cash, card and credit sales', ['Cash Sales Collection', 'By Transaction Mode', 'Cash Sales (POS)', 'Cash Sales (Direct)', 'Credit Card Sales (POS)', 'Credit Card Sales (Direct)', 'Credit Sales (POS)', 'Credit Sales (Direct)']],
    ['Quotations and enquiries', ['Quotation Report', 'Quotation Conversion', 'Quotation Trends', 'Sales Person-wise Quotations', 'Lost Quotations', 'Pending Enquiry List', 'Lost Opportunity', 'Opportunity Summary by Source']],
    ['Orders and deliveries', ['Sales Order Analysis', 'Pending Deliveries', 'Pending Orders by Salesman', 'Delivery Note Trends']],
    ['Returns, credit notes and cancelled invoices', ['Credit Note Report', 'Sales Returns', 'Cancelled Invoices']],
    ['Sales profit', ['Profit Report', 'Sales Profit Analysis Report', 'Sales with Cost']],
    ['Leads and CRM', ['CRM dashboard', 'CRM Reports', 'Sales Forecast vs Target', 'Sales Pipeline Analytics', 'Sales Funnel', 'Lead Conversion', 'Lead Source Effectiveness', 'Open Deals Ageing', 'Lost Deals', 'Follow-up Effectiveness', 'Campaign Return (ROI)', 'Complaints and Response']],
  ],
  purchasing: [
    ['Purchase summary', ['Purchase Reports', 'Purchase Register with Discounts and Returns', 'Purchase Register (all documents)', 'Daily Purchases', 'Purchase Analytics']],
    ['By supplier', ['Supplier-wise Purchases', 'Supplier-wise Purchase History', 'Supplier Scorecards']],
    ['By item and brand', ['Item-wise Purchase History', 'Brand-wise Purchases']],
    ['Prices and costs', ['Supplier Last Rates', 'Purchase Price Comparison', 'Supplier Quotation Comparison', 'Purchase price trend and variance', 'Landed Cost Report', 'Landed cost impact']],
    ['Orders and receipts', ['Purchase Order Analysis', 'Purchase Order Items To Be Received', 'Goods Receipt Register', 'Purchase Tracker', 'Requested Items To Order and Receive']],
    ['Returns and write-offs', ['Purchase Return Report', 'Write-offs and adjustments']],
  ],
  inventory: [
    ['Stock on hand', ['Stock by Location', 'Stock Balance', 'Brand-wise Stock', 'Stock by Category, Brand and Family', 'Batch-wise Balance History', 'Serial No Ledger']],
    ['Stock value and prices', ['Stock Value and Valuation', 'Warehouse-wise Stock Value', 'Stock Value by Category', 'Item Prices']],
    ['Low, out of stock and on order', ['Item Shortage Report', 'Out of Stock Items', 'Stock Projected Qty', 'Back Orders']],
    ['Ageing', ['Stock Ageing']],
    ['Movements and transfers', ['Stock Ledger', 'Stock Ledger Entries', 'Stock Transfers', 'Stock in Transit']],
    ['Adjustments and damage', ['Stock Adjustments', 'Damaged and Expired Stock']],
  ],
  finance: [
    ['Financial statements', ['Financial Statements', 'Gross Profit']],
    ['Customers and receivables', ['Customer Balances', 'Statement of Account', 'Accounts Receivable', 'Accounts Receivable Summary', 'Monthly Ageing', 'Overdue Invoices', 'Salesman Outstanding', 'Customer Ledger Summary', 'Customer Payment History', 'Customer Advance Payments']],
    ['Suppliers and payables', ['Payables Ageing', 'Payables Due', 'Accounts Payable', 'Accounts Payable Summary', 'Overdue Purchase Bills', 'Supplier Ledger Summary', 'Supplier Payment History', 'Supplier Advance Payments']],
    ['VAT and tax', ['UAE VAT 201', 'VAT Transaction Details', 'Cash Purchases & VAT', 'E-Invoicing (PINT AE)', 'UAE Corporate Tax']],
    ['Cash, bank and cheques', ['Cash and Bank Book', 'Bank Reconciliation Statement', 'Payment Entries', 'Post-Dated Cheques', 'Cheque Maturity by Month']],
    ['Ledger and registers', ['General Ledger', 'Sales Register', 'Item-wise Sales Register', 'Purchase Register', 'Item-wise Purchase Register']],
    ['Fixed assets', ['Fixed Asset Register', 'Asset Depreciation Ledger']],
  ],
}
const PLACE = new Map<string, [number, number]>()
for (const [cat, secs] of Object.entries(SECTIONS)) secs!.forEach(([, names], i) => names.forEach((n, j) => PLACE.set(`${cat}|${n}`, [i, j])))
/** Where a report sits in its tab: its section, then its place in it. Without a place of its own: after the placed ones. */
const placeOf = (e: HubEntry): [number, number] => PLACE.get(`${e.cat}|${e.name}`) ?? [Math.max(0, SECTIONS[e.cat]?.findIndex(([h]) => h === subjectOf(e)) ?? 0) , 999]

/** The heading a report is listed under in its tab. */
export function subjectOf(e: HubEntry): string {
  if (e.cat === 'profit') {
    if ('mis' in e.target) { const v = misView(e.target.mis); return v ? v.family.replace(/^[A-Z] · /, '') : '' }
    if (e.id === 'mis-profit-hub') return 'Company financial performance'
    return /Loss|Budget/.test(e.name) ? 'Company financial performance' : /Project/.test(e.name) ? 'Projects and services' : 'Transaction profitability'
  }
  if (e.cat === 'hr') return e.module === 'hr' ? 'HR and payroll' : e.module === 'manufacturing' ? 'Production' : 'Projects'
  const at = PLACE.get(`${e.cat}|${e.name}`)
  if (at) return SECTIONS[e.cat]![at[0]]![0]
  const rules = SUBJECTS[e.cat]
  return rules?.find(([re]) => re.test(e.name))?.[1] ?? ''
}
/** A report that cannot show figures until something is set up. */
export const needsSetup = (e: HubEntry) => e.readiness === 'needs-data' || 'later' in e.target
/** A tab's reports in sections: always in the order of SECTIONS (Profit and HR: as they come); reports that need setup last. */
export function hubSections(list: HubEntry[]): { subject: string; entries: HubEntry[] }[] {
  const out: { subject: string; entries: HubEntry[] }[] = []
  const add = (subject: string, e: HubEntry) => { const s = out.find(x => x.subject === subject); if (s) s.entries.push(e); else out.push({ subject, entries: [e] }) }
  const at = new Map(list.map(e => [e, placeOf(e)] as const))
  const tab = (e: HubEntry) => CATEGORIES.findIndex(c => c.id === e.cat)
  for (const e of [...list].sort((a, b) => tab(a) - tab(b) || (SECTIONS[a.cat] ? at.get(a)![0] - at.get(b)![0] || at.get(a)![1] - at.get(b)![1] : 0))) if (!needsSetup(e)) add(subjectOf(e), e)
  for (const e of list) if (needsSetup(e)) add(NEEDS_SETUP, e)
  return out
}
/** The same sections for library entries shown elsewhere (All reports, an area's page, the Sales Reports list), so a report
 *  is under the same heading wherever it is listed. */
export function sectionsOf<T extends { name: string }>(list: T[], areaOf: (x: T) => string): { subject: string; entries: T[] }[] {
  const by = new Map<string, HubEntry>(hubEntries().map(e => [e.id, e])), back = new Map<HubEntry, T>()
  const hub = list.flatMap(x => { const id = `${slug(areaOf(x))}-${OLD_SLUG[x.name] ?? slug(x.name)}`, e = by.get(`lib-${id}`); if (!e) return []; back.set(e, x); return [e] })
  return hubSections(hub).map(s => ({ subject: s.subject, entries: s.entries.map(e => back.get(e)!) }))
}
export const NEEDS_SETUP = 'Needs setup'

/* ---------- the Library tab to open (the Reports menu's "More in this area") ---------- */
export const HUB_CAT = 'qanat.reportHubCat'
export function setLibraryTab(cat: CatId | 'saved') {
  try { sessionStorage.setItem(HUB_CAT, cat) } catch { /* ignore */ }
  window.dispatchEvent(new CustomEvent('qanat-hub-cat', { detail: cat }))
}

/** After a report is saved, the library opens on Saved reports; on a phone that fold is brought into view, once (25 Dec). */
let toSaved = false
export function openSavedTab() { toSaved = true; setLibraryTab('saved') }
export const savedJustOpened = () => toSaved
export const savedShownOnce = () => { toSaved = false }

/* ---------- favourites and recently opened (per user, per company, in this browser) ---------- */
const FAV = 'qanat.reportFavs', RECENT = 'qanat.reportRecent'
const read = (k: string, user: string): string[] => { try { const v = JSON.parse(ls.get(`${k}.${user}`) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [] } catch { return [] } }
export const favourites = (user: string) => read(FAV, user)
export function toggleFavourite(user: string, id: string) {
  const cur = favourites(user); const next = cur.includes(id) ? cur.filter(x => x !== id) : [id, ...cur].slice(0, 30)
  ls.set(`${FAV}.${user}`, JSON.stringify(next)); return next
}
export const recents = (user: string) => read(RECENT, user)
export function noteRecent(user: string, id: string) { ls.set(`${RECENT}.${user}`, JSON.stringify([id, ...recents(user).filter(x => x !== id)].slice(0, 8))) }

/* ---------- opening a hub view with its context ---------- */
export const MIS_NAV = 'qanat.misNav'
/** The view the profitability screen shows next, without going there (the Report Explorer draws it in its own page). */
export function holdMisView(view: string, patch: Record<string, unknown> = {}) {
  try { ss.set(MIS_NAV, JSON.stringify({ view, ...patch })) } catch { /* ignore */ }
}
export function openMisView(view: string, patch: Record<string, unknown> = {}) {
  holdMisView(view, patch)
  if (location.hash !== '#/reports/profitability') location.hash = '#/reports/profitability'
  window.dispatchEvent(new Event('qanat-mis-nav'))
}
