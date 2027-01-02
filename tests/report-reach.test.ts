/* Nothing that was reachable before the Reports menu and Library were regrouped (UAT review 11 Dec) may disappear.
   The lists below were read from the code before the change (production/foundation at f32775a) and are frozen here:
   every report id with what it opens, every report screen, every report the library links to, and every entry of the
   old Reports menu. A builder preset is frozen as a hash of its exact definition.
   (Which figure its chart plots, chartOf, is left out: the 14 Dec chart fix changed only that, not what the entry opens.) */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODULES } from '../src/lib/store'
import { LIBRARY, type LibTarget } from '../src/reports/reportBuilder'
import { CATEGORIES, hubEntries, hubSections, misView, needsSetup, catOf } from '../src/reports/mis/catalog'
import { REPORT_AREAS, START_HERE, menuTargets, shownAreas, areaOf, entryKey } from '../src/lib/reportMenu'
import { REPORT_GROUPS, reportGroupLabel } from '../src/lib/transactions'

/** FNV-1a over the UTF-16 code units, so a preset can be frozen in a few characters. */
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) & 0xff; h = Math.imul(h, 0x01000193) >>> 0 } return h.toString(16).padStart(8, '0') }
const key = (t: LibTarget | { mis: string }) => 'page' in t ? `page:${t.page[0]}:${t.page[1]}` : 'mis' in t ? `mis:${t.mis}` : 'preset' in t ? `preset#${fnv(JSON.stringify(t.preset, (k, v) => (k === 'chartOf' ? undefined : v)))}` : `later:${t.later}`

const BASE_REPORT_PAGES = ["home", "insights", "assist", "overview", "approvals", "library", "report-hub", "mis", "profitability", "my-dashboards", "help", "builder", "stock-valuation", "ledger", "in-transit", "low-stock", "procurement-status", "receivables-aging", "stock-aging", "sales-margin", "sales-reports", "sales-performance", "dashboards", "sales", "purchase", "inventory", "finance", "hr", "production", "crm"]
/** [library id, what it opens] for all 217 entries of the Report Library before the change. Changed since by request only:
 *  Pending SO Items to Deliver opens Pending Deliveries, the same order lines with stock (21 Dec, "remove any duplicated links on reports"). */
const BASE_HUB: [string, string][] = [
  ["mis-executive", "page:reports:mis"], ["mis-profit-hub", "page:reports:profitability"], ["mis-pnl", "mis:pnl"],
  ["mis-trend", "mis:trend"], ["mis-budget", "mis:budget"], ["mis-expenses", "mis:expenses"],
  ["mis-ebitda", "mis:ebitda"], ["mis-branch", "mis:branch"], ["mis-cost-centre", "mis:cost-centre"],
  ["mis-division", "mis:division"], ["mis-region", "mis:region"], ["mis-warehouse", "mis:warehouse"],
  ["mis-item", "mis:item"], ["mis-category", "mis:category"], ["mis-group", "mis:group"],
  ["mis-brand", "mis:brand"], ["mis-variant", "mis:variant"], ["mis-extremes", "mis:extremes"],
  ["mis-mix", "mis:mix"], ["mis-item-trend", "mis:item-trend"], ["mis-customer", "mis:customer"],
  ["mis-customer-type", "mis:customer-type"], ["mis-customer-item", "mis:customer-item"], ["mis-new-returning", "mis:new-returning"],
  ["mis-ranking", "mis:ranking"], ["mis-customer-net", "mis:customer-net"], ["mis-salesman", "mis:salesman"],
  ["mis-salesman-customer", "mis:salesman-customer"], ["mis-salesman-item", "mis:salesman-item"], ["mis-channel", "mis:channel"],
  ["mis-targets", "mis:targets"], ["mis-team", "mis:team"], ["mis-invoice", "mis:invoice"],
  ["mis-line", "mis:line"], ["mis-order", "mis:order"], ["mis-discount", "mis:discount"],
  ["mis-returns", "mis:returns"], ["mis-below-cost", "mis:below-cost"], ["mis-quote", "mis:quote"],
  ["mis-projects", "mis:projects"], ["mis-service", "mis:service"], ["mis-gmroi", "mis:gmroi"],
  ["mis-write-offs", "mis:write-offs"], ["mis-ppv", "mis:ppv"], ["mis-landed", "mis:landed"],
  ["mis-concentration", "mis:concentration"], ["mis-erosion", "mis:erosion"], ["mis-bridge", "mis:bridge"],
  ["mis-heatmap", "mis:heatmap"], ["mis-whatif", "mis:whatif"], ["mis-breakeven", "mis:breakeven"],
  ["lib-dashboards-my-dashboards", "page:reports:my-dashboards"], ["lib-dashboards-my-dashboard", "page:reports:overview"], ["lib-dashboards-inventory-dashboard", "page:inventory:home"],
  ["lib-dashboards-procurement-dashboard", "page:procurement:home"], ["lib-dashboards-sales-dashboard", "page:sales:home"], ["lib-dashboards-finance-dashboard", "page:finance:home"],
  ["lib-dashboards-crm-dashboard", "page:crm:home"], ["lib-dashboards-crm-reports", "page:crm:reports"], ["lib-dashboards-sales-forecast-vs-target", "page:crm:forecast"],
  ["lib-dashboards-hr-dashboard", "page:hr:home"], ["lib-dashboards-manufacturing-dashboard", "page:manufacturing:home"], ["lib-dashboards-projects-dashboard", "page:projects:home"],
  ["lib-accounts-financial-statements", "page:finance:financial-statements"], ["lib-accounts-customer-balances", "page:finance:balances"], ["lib-accounts-monthly-ageing", "page:finance:monthly-ageing"],
  ["lib-accounts-general-ledger", "page:finance:ledger"], ["lib-accounts-trial-balance", "page:finance:trial-balance"], ["lib-accounts-profit-and-loss-statement", "page:finance:pnl"],
  ["lib-profit-profit-and-loss-statement", "page:finance:pnl"], ["lib-accounts-balance-sheet", "page:finance:balance-sheet"], ["lib-accounts-accounts-receivable", "page:reports:receivables-aging"],
  ["lib-accounts-accounts-receivable-summary", "preset#c5ded342"], ["lib-accounts-accounts-payable", "preset#738768e0"], ["lib-accounts-accounts-payable-summary", "preset#a5cbf675"],
  ["lib-accounts-sales-register", "preset#a8c05d98"], ["lib-accounts-item-wise-sales-register", "preset#c931329f"], ["lib-accounts-purchase-register", "preset#ed1357ac"],
  ["lib-accounts-item-wise-purchase-register", "preset#71350b98"], ["lib-accounts-gross-profit", "page:reports:sales-margin"], ["lib-profit-gross-profit", "page:reports:sales-margin"],
  ["lib-accounts-payment-entries", "preset#ce7251e6"], ["lib-accounts-customer-ledger-summary", "preset#79229ef9"], ["lib-accounts-supplier-ledger-summary", "preset#cd21e59c"],
  ["lib-accounts-uae-vat-201", "page:finance:vat"], ["lib-accounts-e-invoicing-pint-ae", "page:finance:einvoicing"], ["lib-accounts-fta-audit-file", "page:finance:vat"],
  ["lib-accounts-uae-corporate-tax", "page:finance:corporate-tax"], ["lib-accounts-statement-of-account", "page:finance:statements"], ["lib-accounts-post-dated-cheques", "preset#4ec0c86d"],
  ["lib-accounts-cheque-maturity-by-month", "preset#052c4ff8"], ["lib-accounts-bank-reconciliation-statement", "page:finance:bank"], ["lib-accounts-cash-flow", "page:finance:cash-flow"],
  ["lib-accounts-budget-variance-report", "page:finance:budgets"], ["lib-profit-budget-variance-report", "page:finance:budgets"], ["lib-accounts-profit-and-loss-by-cost-centre", "page:finance:cost-centres"],
  ["lib-profit-profit-and-loss-by-cost-centre", "page:finance:cost-centres"], ["lib-accounts-fixed-asset-register", "preset#f9600b3e"], ["lib-accounts-asset-depreciation-ledger", "preset#2dd8b2d1"],
  ["lib-selling-sales-reports", "page:reports:sales-reports"], ["lib-selling-sales-performance", "page:reports:sales-performance"], ["lib-selling-salesman-reports", "page:sales:salesman-reports"],
  ["lib-selling-cash-sales-collection", "page:sales:cash-collection"], ["lib-selling-customer-last-rates", "page:sales:last-rates"], ["lib-selling-sales-analytics", "preset#8d385dfc"],
  ["lib-selling-customer-wise-sales", "preset#05f88eb6"], ["lib-selling-item-wise-sales-history", "preset#a7898fcf"], ["lib-selling-territory-wise-sales", "preset#90efede4"],
  ["lib-selling-sales-order-analysis", "preset#d97e3255"], ["lib-selling-pending-so-items-to-deliver", "page:sales:pending-deliveries"], ["lib-selling-quotation-trends", "preset#edce513d"],
  ["lib-selling-lost-quotations", "preset#5477806e"] /* BRD 20 Dec: Ready to send is open, not lost */, ["lib-selling-lost-opportunity", "preset#1b67d6c1"], ["lib-selling-opportunity-summary-by-source", "preset#d8b6dff2"],
  ["lib-selling-sales-person-wise-quotations", "preset#9a5dab51"], ["lib-selling-sales-pipeline-analytics", "preset#67005cf3"], ["lib-selling-customer-credit-balance", "preset#a5f3fa24"],
  ["lib-selling-delivery-note-trends", "preset#ed108477"], ["lib-selling-sales-returns", "page:sales:returns"], ["lib-selling-sales-report-all-type", "preset#ade2a051"],
  ["lib-selling-cash-sales-pos", "preset#a7c1c138"], ["lib-selling-cash-sales-direct", "preset#da5c8150"], ["lib-selling-credit-card-sales-pos", "preset#afd29d97"],
  ["lib-selling-credit-card-sales-direct", "preset#401ade95"], ["lib-selling-credit-sales-pos", "preset#ad241a52"], ["lib-selling-credit-sales-direct", "preset#82ff5dda"],
  ["lib-selling-customer-wise", "preset#74e8cce4"], ["lib-selling-by-transaction-mode", "preset#fb74ccbd"], ["lib-selling-by-invoice-date", "preset#b3ea9f50"],
  ["lib-selling-salesman-wise", "preset#302fab1c"], ["lib-selling-category-wise", "preset#5f8f409c"], ["lib-selling-salesman-item-wise", "preset#82ac711d"],
  ["lib-selling-department-wise", "preset#1c38b01e"], ["lib-selling-item-wise", "preset#895ed709"], ["lib-selling-brand-wise", "preset#f145b5d3"],
  ["lib-selling-group-wise", "preset#43a389dd"], ["lib-selling-customer-item-wise", "preset#96e62845"], ["lib-selling-item-wise-sales-with-date", "preset#5d99ffdd"],
  ["lib-selling-customer-sales-trend", "preset#abba5ecd"], ["lib-selling-salesman-target-vs-achievement", "preset#40691d8d"], ["lib-selling-region-wise", "preset#5cc02878"],
  ["lib-selling-region-salesman-wise", "preset#036fc090"], ["lib-selling-area-wise", "preset#5b69b11b"], ["lib-selling-area-salesman-wise", "preset#9f8c8577"],
  ["lib-selling-customer-type-wise", "preset#f7684e64"], ["lib-selling-customer-type-category-wise", "preset#286a0a10"], ["lib-selling-business-type-wise", "preset#dc78669c"],
  ["lib-selling-business-type-category-wise", "preset#622a4668"], ["lib-selling-business-type-item-wise", "preset#83d3509d"], ["lib-selling-business-type-customer-wise", "preset#7f72aef0"],
  ["lib-selling-business-type-salesman-wise", "preset#6a7d7154"], ["lib-selling-customer-slab-wise-abc", "preset#e36ccd08"], ["lib-selling-profit-report", "preset#7130c3b4"],
  ["lib-profit-profit-report", "preset#7130c3b4"], ["lib-selling-summarized-sales-report", "preset#b6ef8e84"], ["lib-selling-sales-with-cost", "preset#50b5afaf"],
  ["lib-profit-sales-with-cost", "preset#50b5afaf"], ["lib-selling-sales-profit-analysis-report", "preset#b291a135"], ["lib-profit-sales-profit-analysis-report", "preset#b291a135"],
  ["lib-selling-pending-enquiry-list", "preset#1e9822ea"], ["lib-selling-sales-man-month-wise", "preset#3dda556c"], ["lib-selling-customer-month-wise", "preset#d8709d04"],
  ["lib-selling-sales-month-wise", "preset#cd00f424"], ["lib-selling-item-month-wise-qty", "preset#199e6441"], ["lib-selling-item-month-wise-price", "preset#7bc47dab"],
  ["lib-selling-business-type-month-wise", "preset#59568adc"], ["lib-selling-region-month-wise", "preset#9f69fd60"], ["lib-selling-customer-type-month-wise", "preset#8e210c74"],
  ["lib-selling-division-month-wise", "preset#d6f32f6f"], ["lib-buying-supplier-last-rates", "page:procurement:last-rates"], ["lib-buying-supplier-scorecards", "page:procurement:scorecards"],
  ["lib-buying-purchase-analytics", "preset#bec14ca3"], ["lib-buying-supplier-wise-purchases", "preset#e085554e"], ["lib-buying-purchase-order-analysis", "preset#51ad3af0"],
  ["lib-buying-purchase-order-items-to-be-received", "preset#3d32cde4"], ["lib-buying-procurement-tracker", "page:reports:procurement-status"], ["lib-buying-requested-items-to-order-and-receive", "preset#578b687e"],
  ["lib-buying-supplier-quotation-comparison", "page:procurement:rfqs"], ["lib-buying-item-wise-purchase-history", "preset#46097be0"], ["lib-stock-stock-by-location", "page:inventory:stock"],
  ["lib-stock-stock-balance", "preset#03b32bea"], ["lib-stock-warehouse-wise-stock-value", "preset#830d1920"], ["lib-stock-stock-value-by-category", "preset#c3e3ec99"],
  ["lib-stock-stock-ledger", "page:reports:ledger"], ["lib-stock-stock-ledger-entries", "preset#98dd0ea1"], ["lib-stock-stock-projected-qty", "preset#5d6a9166"],
  ["lib-stock-item-shortage-report", "page:reports:low-stock"], ["lib-stock-stock-ageing", "page:reports:stock-aging"], ["lib-stock-stock-value-and-valuation", "page:reports:stock-valuation"],
  ["lib-stock-stock-in-transit", "page:reports:in-transit"], ["lib-stock-back-orders", "page:inventory:back-orders"], ["lib-stock-item-prices", "preset#63936a98"],
  ["lib-stock-batch-wise-balance-history", "page:inventory:batches"], ["lib-stock-serial-no-ledger", "page:inventory:serials"], ["lib-stock-landed-cost-report", "page:procurement:landed-costs"],
  ["lib-hr-and-payroll-employee-analytics", "preset#8ff74da4"], ["lib-hr-and-payroll-employee-information", "preset#c5027d50"], ["lib-hr-and-payroll-visa-and-id-expiry", "preset#946302b7"],
  ["lib-hr-and-payroll-employee-leave-balance", "preset#afff2470"], ["lib-hr-and-payroll-monthly-attendance-sheet", "preset#364db4ce"], ["lib-hr-and-payroll-salary-register", "preset#2a62f116"],
  ["lib-hr-and-payroll-payroll-cost-by-department", "preset#642a36bd"], ["lib-hr-and-payroll-end-of-service-gratuity", "page:hr:gratuity"], ["lib-hr-and-payroll-employee-advance-summary", "preset#32218f9b"],
  ["lib-hr-and-payroll-expense-claim-summary", "preset#7dd7ca64"], ["lib-hr-and-payroll-shift-roster", "page:hr:shifts"], ["lib-manufacturing-bom-explorer", "page:manufacturing:boms"],
  ["lib-manufacturing-bom-stock-report", "page:manufacturing:plan"], ["lib-manufacturing-work-order-summary", "page:manufacturing:work-orders"], ["lib-manufacturing-production-planning-report", "page:manufacturing:plan"],
  ["lib-projects-project-summary", "page:projects:list"], ["lib-profit-project-summary", "page:projects:list"], ["lib-projects-daily-timesheet-summary", "preset#90b56817"],
  ["lib-projects-timesheet-billing-summary", "preset#2390ba89"], ["lib-projects-employee-hours-utilisation", "preset#b94fbe83"], ["lib-projects-project-wise-stock-tracking", "page:inventory:entries"],
  ["lib-projects-service-call-analysis", "page:projects:service"],
]
/** Every distinct report the report library (and the area pages) linked to (less the Pending SO Items preset, 21 Dec: see above). */
const BASE_LIB_TARGETS: string[] = [
  "page:crm:forecast", "page:crm:home", "page:crm:reports", "page:finance:balance-sheet",
  "page:finance:balances", "page:finance:bank", "page:finance:budgets", "page:finance:cash-flow",
  "page:finance:corporate-tax", "page:finance:cost-centres", "page:finance:einvoicing", "page:finance:financial-statements",
  "page:finance:home", "page:finance:ledger", "page:finance:monthly-ageing", "page:finance:pnl",
  "page:finance:statements", "page:finance:trial-balance", "page:finance:vat", "page:hr:gratuity",
  "page:hr:home", "page:hr:shifts", "page:inventory:back-orders", "page:inventory:batches",
  "page:inventory:entries", "page:inventory:home", "page:inventory:serials", "page:inventory:stock",
  "page:manufacturing:boms", "page:manufacturing:home", "page:manufacturing:plan", "page:manufacturing:work-orders",
  "page:procurement:home", "page:procurement:landed-costs", "page:procurement:last-rates", "page:procurement:rfqs",
  "page:procurement:scorecards", "page:projects:home", "page:projects:list", "page:projects:service",
  "page:reports:in-transit", "page:reports:ledger", "page:reports:low-stock", "page:reports:my-dashboards",
  "page:reports:overview", "page:reports:procurement-status", "page:reports:receivables-aging", "page:reports:sales-margin",
  "page:reports:sales-performance", "page:reports:sales-reports", "page:reports:stock-aging", "page:reports:stock-valuation",
  "page:sales:cash-collection", "page:sales:home", "page:sales:last-rates", "page:sales:returns",
  "page:sales:salesman-reports", "preset#036fc090", "preset#03b32bea", "preset#052c4ff8",
  "preset#05f88eb6", "preset#199e6441", "preset#1b67d6c1", "preset#1c38b01e",
  "preset#1e9822ea", "preset#2390ba89", "preset#286a0a10", "preset#2a62f116",
  "preset#2dd8b2d1", "preset#302fab1c", "preset#32218f9b", "preset#5477806e",
  "preset#364db4ce", "preset#3d32cde4", "preset#3dda556c", "preset#401ade95",
  "preset#40691d8d", "preset#43a389dd", "preset#46097be0", "preset#4ec0c86d",
  "preset#50b5afaf", "preset#51ad3af0", "preset#578b687e", "preset#59568adc",
  "preset#5b69b11b", "preset#5cc02878", "preset#5d6a9166", "preset#5d99ffdd",
  "preset#5f8f409c", "preset#622a4668", "preset#63936a98", "preset#642a36bd",
  "preset#67005cf3", "preset#6a7d7154", "preset#7130c3b4", "preset#71350b98",
  "preset#738768e0", "preset#74e8cce4", "preset#79229ef9", "preset#7bc47dab",
  "preset#7dd7ca64", "preset#7f72aef0", "preset#82ac711d", "preset#82ff5dda",
  "preset#830d1920", "preset#83d3509d", "preset#895ed709",
  "preset#8d385dfc", "preset#8e210c74", "preset#8ff74da4", "preset#90b56817",
  "preset#90efede4", "preset#946302b7", "preset#96e62845", "preset#98dd0ea1",
  "preset#9a5dab51", "preset#9f69fd60", "preset#9f8c8577", "preset#a5cbf675",
  "preset#a5f3fa24", "preset#a7898fcf", "preset#a7c1c138", "preset#a8c05d98",
  "preset#abba5ecd", "preset#ad241a52", "preset#ade2a051", "preset#afd29d97",
  "preset#afff2470", "preset#b291a135", "preset#b3ea9f50", "preset#b6ef8e84",
  "preset#b94fbe83", "preset#bec14ca3", "preset#c3e3ec99", "preset#c5027d50",
  "preset#c5ded342", "preset#c931329f", "preset#cd00f424", "preset#cd21e59c",
  "preset#ce7251e6", "preset#d6f32f6f", "preset#d8709d04", "preset#d8b6dff2",
  "preset#d97e3255", "preset#da5c8150", "preset#dc78669c", "preset#e085554e",
  "preset#e36ccd08", "preset#ed108477", "preset#ed1357ac", "preset#edce513d",
  "preset#f145b5d3", "preset#f7684e64", "preset#f9600b3e", "preset#fb74ccbd",
]
/** The old Reports menu: its two lists (main reports, then More with each area and the tools) and its Start here column. */
const BASE_MENU = [
  'reports:home', 'reports:report-hub', 'reports:mis', 'reports:profitability', 'reports:my-dashboards', 'reports:insights', 'reports:sales-reports',
  'reports:sales-performance', 'reports:sales-margin', 'reports:stock-valuation', 'reports:receivables-aging', 'reports:low-stock',
  'reports:dashboards', 'reports:sales', 'reports:purchase', 'reports:inventory', 'reports:finance', 'reports:hr', 'reports:production', 'reports:crm',
  'reports:builder', 'reports:assist', 'finance:financial-statements', 'reports:library',
]
const screens = new Set(MODULES.flatMap(m => m.pages.map(p => `${m.id}:${p.id}`)))

test('every report screen that existed before still exists, so its address and bookmarks still open it', () => {
  const now = new Set(MODULES.find(m => m.id === 'reports')!.pages.map(p => p.id))
  for (const p of BASE_REPORT_PAGES) assert.ok(now.has(p), `reports/${p}`)
})

test('every Report Library entry keeps its id and opens exactly what it opened before', () => {
  const now = new Map(hubEntries().map(e => [e.id, key(e.target)]))
  for (const [id, was] of BASE_HUB) assert.equal(now.get(id), was, id)
  assert.equal(new Set(hubEntries().map(e => e.id)).size, hubEntries().length, 'library ids are unique')
})

test('every report the library and the area pages linked to is still linked', () => {
  const now = new Set(LIBRARY.flatMap(a => a.reports.map(r => key(r.target))))
  for (const k of BASE_LIB_TARGETS) assert.ok(now.has(k), k)
})

test('everything the old Reports menu listed is still in the new menu (Home sits at the top of the side menu; All Reports opens the Library)', () => {
  const menu = new Set(menuTargets())
  for (const k of BASE_MENU) {
    assert.ok(screens.has(k), `${k} is still a screen`)
    if (k === 'reports:home' || k === 'reports:library' || k === 'reports:assist') continue // 1 Jan: the user took PROfixs Assist out of the menu
    assert.ok(menu.has(k), `${k} is in the Reports menu`)
  }
})

test('the Reports menu: seven areas named as the Library tabs, four to six reports each, and a Start here row of three dashboards', () => {
  assert.deepEqual(REPORT_AREAS.map(a => a.label), ['Overview', 'Sales and customers', 'Profit', 'Purchasing', 'Stock', 'Finance and VAT', 'HR and Projects'])
  assert.deepEqual(CATEGORIES.map(c => c.label), REPORT_AREAS.map(a => a.label))
  for (const a of REPORT_AREAS) {
    assert.equal(CATEGORIES.find(c => c.id === a.cat)?.label, a.label, `${a.id} opens its own Library tab`)
    // Stock lists seven: Category & Brand Reports joined it (14 Dec, the user's pick), then Item Stock Status (BRD v1.3,
    // BR-89, 15 Dec); nothing else left it
    // Sales and customers and Purchasing list six: their register (BR-111) was pinned at the top (21 Dec, the user's ask)
    // Purchasing lists seven: Purchase Reports joined it (1 Jan, the user's pick)
    assert.ok(a.entries.length >= 4 && a.entries.length <= (a.id === 'stock' || a.id === 'purchasing' || a.id === 'overview' ? 7 : a.id === 'sales' ? 6 : 5), `${a.id} lists ${a.entries.length}`)
  }
  assert.deepEqual(START_HERE, ['mis', 'profitability', 'my-dashboards'])
  for (const k of menuTargets()) assert.ok(k.startsWith('mis:') ? !!misView(k.slice(4)) : screens.has(k), `${k} opens a real screen`)
  // each area page sits in exactly one area
  for (const g of REPORT_GROUPS) assert.equal(REPORT_AREAS.filter(a => a.groups.includes(g.id)).length, 1, g.id)
  // Financial Statements is under Finance and VAT; the purchasing views moved to Purchasing; CRM is under Sales and customers
  // 1 Jan, the user: Overview lists the three main reports too, and no AI
  assert.deepEqual(REPORT_AREAS[0]!.entries.slice(0, 3).map(e => entryKey(e.target)), ['reports:sales-reports', 'reports:purchase-reports', 'finance:financial-statements'])
  assert.ok(!menuTargets().includes('reports:assist'))
  assert.equal(areaOf('finance', 'financial-statements'), 'finance')
  assert.equal(areaOf('reports', 'category-brand'), 'stock')
  assert.equal(areaOf('reports', 'stock-status'), 'stock')
  assert.equal(areaOf('crm', 'reports'), 'sales')
  assert.equal(areaOf('sales', 'register'), 'sales')
  assert.equal(areaOf('procurement', 'register'), 'purchasing')
  assert.equal(areaOf('reports', 'crm'), 'sales')
  for (const v of ['ppv', 'landed', 'write-offs']) assert.ok(REPORT_AREAS.find(a => a.id === 'purchasing')!.entries.some(e => 'mis' in e.target && e.target.mis === v), v)
})

test('a user sees only what they may open, and no empty area', () => {
  const none = shownAreas({ page: () => false, mis: () => false, group: () => false })
  assert.equal(none.length, 0)
  const salesOnly = shownAreas({ page: (m, p) => m === 'reports' && ['sales-reports', 'sales-performance'].includes(p), mis: () => false, group: g => g === 'sales' })
  assert.deepEqual(salesOnly.map(a => a.id), ['overview', 'sales'])
  assert.equal(salesOnly[1].entries.length, 2)
})

test('the two Sales entries have different names that say what each is', () => {
  const pages = MODULES.find(m => m.id === 'reports')!.pages
  const picker = pages.find(p => p.id === 'sales-reports')!.label, area = pages.find(p => p.id === 'sales')!.label
  assert.notEqual(picker.toLowerCase(), area.toLowerCase())
  assert.equal(area, 'All sales reports')
  assert.equal(reportGroupLabel('sales'), area)
})

test('the Library: purchasing views under Purchasing, the renamed salesman report keeps its id, and setup-needing reports last', () => {
  const e = hubEntries()
  for (const id of ['mis-ppv', 'mis-landed', 'mis-write-offs', 'lib-stock-landed-cost-report']) assert.equal(e.find(x => x.id === id)?.cat, 'purchasing', id)
  assert.equal(e.find(x => x.id === 'lib-dashboards-crm-reports')?.cat, 'sales')
  assert.equal(e.find(x => x.id === 'lib-accounts-financial-statements')?.cat, 'finance')
  assert.equal(e.find(x => x.id === 'lib-selling-sales-man-month-wise')?.name, 'Salesman by month')
  assert.ok(!e.some(x => x.name === 'Sales Man Month Wise'))
  assert.equal(catOf('projects'), 'hr'); assert.equal(catOf(null), 'executive'); assert.equal(catOf('sales'), 'sales')
  for (const c of CATEGORIES) {
    const secs = hubSections(e.filter(x => x.cat === c.id))
    assert.equal(secs.reduce((n, s) => n + s.entries.length, 0), e.filter(x => x.cat === c.id).length, `${c.id}: every report is listed`)
    const firstNeed = secs.findIndex(s => s.entries.some(needsSetup))
    if (firstNeed >= 0) { assert.equal(firstNeed, secs.length - 1, `${c.id}: needs setup comes last`); assert.ok(secs[firstNeed].entries.every(needsSetup)) }
  }
  // near-duplicates sit under one heading: every "… Wise" customer report together, every salesman report together
  const sales = hubSections(e.filter(x => x.cat === 'sales'))
  const under = (name: string) => sales.find(s => s.entries.some(x => x.name === name))?.subject
  assert.equal(under('Customer Wise'), under('Customer-wise Sales'))
  assert.equal(under('Salesman Wise'), under('Salesman by month'))
  assert.equal(under('Item Wise'), under('Item-wise Sales History'))
})
