/* The Reports menu (UAT review 11 Dec, "Reports menu"): seven areas with one name each, used the same way in the menu and
   in the Report Library's tabs, the four or five reports people open most in each area, then "More in this area", which
   opens that area's Library tab. One "Start here" row pins three dashboards above the areas.
   Nothing was taken away: every screen the old menu listed is still in one area (the area pages that list "every report
   in this area" sit at the foot of their area), and every report keeps its id and its address. */
import type { ModuleId } from './types'
import type { CatId } from '../reports/mis/catalog'

/** One menu entry: a screen (module and page) or a view of Profitability & Margins. */
export type ReportMenuTarget = { page: [ModuleId, string] } | { mis: string }
export interface ReportMenuEntry { target: ReportMenuTarget; /** the name shown, when it is not the screen's own name */ label?: string }
export interface ReportArea {
  id: string; label: string; blurb: string
  /** the Report Library tab that "More in this area" opens */
  cat: CatId
  entries: ReportMenuEntry[]
  /** the area pages ("every report in this area") that belong here; listed at the foot of the area */
  groups: string[]
}

const pg = (m: ModuleId, p: string, label?: string): ReportMenuEntry => ({ target: { page: [m, p] }, ...(label ? { label } : {}) })
const mis = (id: string): ReportMenuEntry => ({ target: { mis: id } })

/** The pinned row at the top of the Reports menu. */
export const START_HERE: string[] = ['mis', 'profitability', 'my-dashboards']

export const REPORT_AREAS: ReportArea[] = [
  // 1 Jan, the user: the three main reports stand in Overview too, besides their own area (the same screens), and PROfixs Assist (AI) left it. Assist opens
  // from the Alerts bell, the question box in Help and Quick actions
  { id: 'overview', label: 'Overview', cat: 'executive', blurb: 'The main reports, the library of every report, company insights and your own reports.',
    entries: [pg('reports', 'sales-reports'), pg('reports', 'purchase-reports'), pg('finance', 'financial-statements'), pg('reports', 'report-hub'), pg('reports', 'report-explorer'), pg('reports', 'insights'), pg('reports', 'builder')], groups: ['dashboards'] },
  { id: 'sales', label: 'Sales and customers', cat: 'sales', blurb: 'What sold, to whom, by whom, and the CRM pipeline.',
    entries: [pg('sales', 'register'), pg('reports', 'sales-reports'), pg('reports', 'sales-performance'), pg('sales', 'salesman-reports'), pg('crm', 'reports'), pg('sales', 'last-rates')], groups: ['sales', 'crm'] },
  { id: 'profit', label: 'Profit', cat: 'profit', blurb: 'Gross profit by line, item, customer, salesperson and branch.',
    entries: [pg('reports', 'sales-margin'), mis('item'), mis('customer'), mis('salesman'), mis('branch')], groups: [] },
  { id: 'purchasing', label: 'Purchasing', cat: 'purchasing', blurb: 'Orders, receipts, purchase prices and landed cost.',
    entries: [pg('procurement', 'register'), pg('reports', 'purchase-reports'), pg('reports', 'procurement-status'), mis('ppv'), mis('landed'), mis('write-offs'), pg('procurement', 'last-rates')], groups: ['purchase'] },
  { id: 'stock', label: 'Stock', cat: 'inventory', blurb: 'Stock on hand and its value, movements, ageing and shortages.',
    entries: [pg('reports', 'stock-valuation'), pg('reports', 'category-brand'), pg('reports', 'low-stock'), pg('reports', 'stock-status'), pg('reports', 'ledger'), pg('reports', 'stock-aging'), pg('reports', 'in-transit')], groups: ['inventory'] },
  // Sales Register and Purchase Register (BR-111) head Sales and customers and Purchasing, one click from the menu (21 Dec, the user's ask)
  // Category & Brand Reports sat in no area of the menu; it is listed under Stock (14 Dec, the user's pick: "in inventory")
  { id: 'finance', label: 'Finance and VAT', cat: 'finance', blurb: 'Financial statements, receivables, ledgers and VAT.',
    entries: [pg('finance', 'financial-statements'), pg('reports', 'receivables-aging'), pg('finance', 'ledger'), pg('finance', 'statements')], groups: ['finance'] },
  // VAT Return was also listed here; it is where the return is filed, paid and locked, so it is listed once, under
  // Transactions › Finance (13 Dec, one home per report). The Report Library still finds it.
  { id: 'hr', label: 'HR and Projects', cat: 'hr', blurb: 'People and payroll, projects and production.',
    entries: [pg('hr', 'home', 'HR dashboard'), pg('hr', 'gratuity', 'End of Service Gratuity'), pg('projects', 'list', 'Project Summary'), mis('projects'), pg('manufacturing', 'plan', 'Production Planning Report')], groups: ['hr', 'production'] },
]

/** What a user may open, as the menu sees it. */
export interface ReportMenuAccess { page: (m: ModuleId, p: string) => boolean; mis: (id: string) => boolean; group: (id: string) => boolean }
export interface ShownArea extends Omit<ReportArea, 'entries' | 'groups'> { entries: ReportMenuEntry[]; groups: string[] }

/** The areas as one user sees them: only what they may open, and no empty area. */
export function shownAreas(may: ReportMenuAccess): ShownArea[] {
  return REPORT_AREAS.map(a => ({ ...a, entries: a.entries.filter(e => 'mis' in e.target ? may.mis(e.target.mis) : may.page(e.target.page[0], e.target.page[1])), groups: a.groups.filter(may.group) }))
    .filter(a => a.entries.length > 0 || a.groups.length > 0)
}

export const entryKey = (t: ReportMenuTarget) => ('mis' in t ? `mis:${t.mis}` : `${t.page[0]}:${t.page[1]}`)

/** The area a screen belongs to, so the menu opens there; null when it is in none. */
export function areaOf(module: ModuleId, page: string): string | null {
  // a main report opens the menu at its own area, not at Overview, which lists it too
  for (const a of [...REPORT_AREAS.slice(1), REPORT_AREAS[0]!]) {
    if (module === 'reports' && a.groups.includes(page)) return a.id
    if (a.entries.some(e => entryKey(e.target) === `${module}:${page}`)) return a.id
  }
  return null
}

/** Every target the Reports menu can open, for the reachability test. */
export const menuTargets = (): string[] => [
  ...START_HERE.map(p => `reports:${p}`),
  ...REPORT_AREAS.flatMap(a => [...a.entries.map(e => entryKey(e.target)), ...a.groups.map(g => `reports:${g}`), 'reports:report-hub']),
]
