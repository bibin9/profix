import { countryHidesPage } from './country'
import type { CompanyProfile, ModuleId } from './types'

export type IndustryId = 'trading' | 'retail' | 'services' | 'manufacturing' | 'contracting'
export interface IndustryProfile { id: IndustryId; name: string; blurb: string; later?: string }

/** Like ERPNext "domains": a company ticks one or more industries, and each screen shows when at least one ticked industry uses it. */
export const INDUSTRIES: IndustryProfile[] = [
  { id: 'trading', name: 'Trading and distribution', blurb: 'Buy and sell goods from warehouses: stock, transfers, receipts, returns and stock reports.' },
  { id: 'retail', name: 'Retail', blurb: 'Shops and showrooms selling from stock: price lists, shifts, stock and returns.' },
  { id: 'services', name: 'Services', blurb: 'Sell time, contracts or projects: projects, timesheets, service calls, invoices, HR and finance. No stock screens.' },
  { id: 'manufacturing', name: 'Manufacturing', blurb: 'Bills of materials, work orders and production plans; raw materials in, finished goods out.' },
  { id: 'contracting', name: 'Contracting', blurb: 'MEP, fit-out and steel contractors: estimation and BOQ, projects, material requests to site, timesheets.' },
]
const STOCK: IndustryId[] = ['trading', 'retail', 'manufacturing', 'contracting']
const B2B: IndustryId[] = ['trading', 'services', 'manufacturing', 'contracting']
const JOBS: IndustryId[] = ['services', 'contracting']
/** Whole modules that only some industries use. */
export const MODULE_NEEDS: Partial<Record<ModuleId, IndustryId[]>> = {
  manufacturing: ['manufacturing'], projects: JOBS,
}
/** Screens that only some industries use. Everything not listed is used by all. Keys are `module:page`. */
export const PAGE_NEEDS: Record<string, IndustryId[]> = {
  'reports:stock-valuation': STOCK, 'reports:ledger': STOCK, 'reports:in-transit': STOCK, 'reports:low-stock': STOCK, 'reports:stock-status': STOCK, 'reports:stock-aging': STOCK,
  'sales:pos': ['retail'], 'inventory:variants': ['trading', 'retail'],
  'inventory:quality': ['trading', 'manufacturing', 'contracting'], 'procurement:scorecards': STOCK,
  'inventory:stock': STOCK, 'inventory:transfers': STOCK, 'inventory:pick-lists': ['trading', 'retail', 'manufacturing'], 'inventory:back-orders': STOCK,
  'procurement:receipts': STOCK, 'procurement:returns': STOCK, 'procurement:landed-costs': ['trading', 'manufacturing', 'retail'],
  'procurement:requests': ['manufacturing', 'contracting'], 'procurement:rfqs': B2B,
  'sales:enquiries': B2B, 'sales:quotations': B2B, 'sales:returns': STOCK, 'sales:price-lists': ['trading', 'retail', 'manufacturing'], 'sales:portal': B2B,
  'crm:pipeline': B2B, 'procurement:advances': B2B, 'finance:customer-advances': B2B, 'crm:forecast': B2B, 'crm:lead-rules': B2B, 'crm:settings': B2B,
  'sales:packages': ['trading', 'manufacturing', 'contracting'],
  'projects:estimates': ['contracting'], 'projects:tasks': JOBS, 'projects:timesheets': JOBS, 'projects:service': ['services', 'contracting'],
  'hr:shifts': ['retail', 'manufacturing', 'services'], 'hr:muster': JOBS,
  'finance:currencies': ['trading', 'manufacturing'], 'inventory:paper': ['trading', 'retail', 'manufacturing'], 'procurement:lcs': ['trading', 'manufacturing'], 'settings:web-shop': ['trading', 'retail', 'manufacturing'], 'finance:fx-revaluation': ['trading', 'manufacturing'],
}
export const pageKey = (m: ModuleId, p: string) => `${m}:${p}`
export const industriesOf = (c: CompanyProfile): IndustryId[] => (c.industries?.length ? c.industries : ['trading'])
export const industryLabel = (c: CompanyProfile) => industriesOf(c).map(i => INDUSTRIES.find(x => x.id === i)?.name ?? i).join(', ')
export const companyHidesModule = (c: CompanyProfile, m: ModuleId) => (c.hiddenModules ?? []).includes(m)
export type EditionId = 'starter' | 'business' | 'enterprise'
export interface EditionProfile { id: EditionId; name: string; who: string; blurb: string }
/** One product, three sizes. Starter is for a small shop with one or two people doing everything; Business adds approvals and controls; Enterprise is where multi-company, workflows and integrations will live. */
export const EDITIONS: EditionProfile[] = [
  { id: 'starter', name: 'Starter', who: '1 to 5 users', blurb: 'The essentials. No approval steps, no supplier quote comparison, no payroll screens.' },
  { id: 'business', name: 'Business', who: '5 to 50 users', blurb: 'Everything in Starter, plus approvals, supplier quote comparison, CRM pipeline and payroll.' },
  { id: 'enterprise', name: 'Enterprise', who: '50+ users, groups', blurb: 'Everything in Business, plus group companies, the workflow builder and the API.' },
]
/** Screens each edition leaves out. */
export const EDITION_HIDES: Record<EditionId, string[]> = {
  starter: ['hr:checkins', 'hr:muster', 'hr:devices', 'procurement:advances', 'finance:payment-terms', 'hr:recruitment', 'hr:appraisals', 'crm:campaigns', 'manufacturing:subcontracting', 'inventory:pick-lists', 'sales:commissions', 'sales:commission-dashboard', 'sales:commission-policies', 'sales:commission-targets', 'sales:commission-processing', 'sales:commission-approvals', 'sales:commission-settlements', 'sales:commission-reports', 'sales:portal', 'reports:builder', 'inventory:variants', 'procurement:landed-costs', 'procurement:rfqs', 'inventory:quality', 'procurement:scorecards', 'reports:approvals', 'crm:pipeline', 'crm:forecast', 'crm:lead-rules', 'sales:packages', 'hr:payroll', 'hr:gratuity', 'hr:attendance', 'hr:shifts', 'settings:audit', 'settings:workflows', 'finance:group', 'settings:api', 'finance:budgets', 'finance:cost-centres', 'finance:fx-revaluation', 'projects:timesheets', 'procurement:lcs', 'settings:web-shop'],
  business: ['finance:group', 'settings:api', 'settings:workflows', 'settings:web-shop'], enterprise: [],
}
export const editionOf = (c: CompanyProfile): EditionId => c.edition ?? 'business'
export const editionName = (c: CompanyProfile) => EDITIONS.find(e => e.id === editionOf(c))!.name
/** Starter has no approval steps: documents go straight through. */
export const approvalsOn = (c: CompanyProfile) => editionOf(c) !== 'starter'
// On the server a Business company can already add sister companies (one sign-in for the group), so it also gets
// the Group Companies screen for charges and netting between them. The demo keeps the edition list as it is.
const ON_SERVER = (import.meta as { env?: { VITE_SERVER?: string } }).env?.VITE_SERVER === '1'
export const editionHidesPage = (c: CompanyProfile, m: ModuleId, p: string) =>
  !(ON_SERVER && editionOf(c) === 'business' && pageKey(m, p) === 'finance:group') && EDITION_HIDES[editionOf(c)].includes(pageKey(m, p))
/** 22 Dec (the Owner's choice): Settings › Workflows never saved on the server; Workflow Studio does its work there, and the
 *  old address opens it (lib/routeAlias.ts).
 *  Screens whose saving has not moved to the server yet: the server build leaves them out of every menu, list and link
 *  until each is built there, so no one fills in a form that cannot be saved (UI gap audit, the Owner's choice, 9 Dec).
 *  The offline demo keeps them all. Bank Rules stays: the client asked for that screen by name on 8 Dec.
 *  Built on the server since (9 Dec) and back in the build: landed costs, supplier and customer advances, recurring,
 *  amortization, expense claims, recruitment, estimates, and CRM leads, tasks and activities, campaigns and contacts. */
export const NOT_ON_SERVER: string[] = ['settings:workflows']
/** Screens that only exist with the server (they have nothing to save to in the offline demo): left out of the demo's menus. */
export const ONLY_ON_SERVER: string[] = ['settings:process', 'crm:conversations', 'crm:complaints', 'reports:crm-complaints',
  // Sales Commission Management (28 Dec): worked out, approved and booked by the server
  'sales:commission-dashboard', 'sales:commission-policies', 'sales:commission-targets', 'sales:commission-processing', 'sales:commission-approvals', 'sales:commission-settlements', 'sales:commission-reports']
export const serverLacksPage = (m: ModuleId, p: string) => (ON_SERVER && NOT_ON_SERVER.includes(pageKey(m, p))) || (!ON_SERVER && ONLY_ON_SERVER.includes(pageKey(m, p)))
export const companyHidesPage = (c: CompanyProfile, m: ModuleId, p: string) => (c.hiddenPages ?? []).includes(pageKey(m, p)) || editionHidesPage(c, m, p) || countryHidesPage(c, pageKey(m, p)) || serverLacksPage(m, p)
/** Screens and modules to switch off for a set of industries. */
export const hiddenFor = (ids: IndustryId[]) => Object.entries(PAGE_NEEDS).filter(([, need]) => !need.some(n => ids.includes(n))).map(([k]) => k)
export const modulesHiddenFor = (ids: IndustryId[]) => (Object.entries(MODULE_NEEDS) as [ModuleId, IndustryId[]][]).filter(([, need]) => !need.some(n => ids.includes(n))).map(([m]) => m)
/** A company set up for these industries: only the screens they use. */
export const industryDefaults = (ids: IndustryId[]) => ({ industries: INDUSTRIES.map(i => i.id).filter(i => ids.includes(i)), hiddenPages: hiddenFor(ids), hiddenModules: modulesHiddenFor(ids) })
/** Tick or untick an industry. At least one stays ticked. Replaces the company's switched-off screens with that mix's defaults. */
export function toggleIndustry(c: CompanyProfile, id: IndustryId): Pick<CompanyProfile, 'industries' | 'hiddenPages' | 'hiddenModules'> {
  const cur = industriesOf(c)
  const next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]
  return industryDefaults(next.length ? next : cur)
}

/** Screens most people open rarely. Menus fold them under "More" so the everyday screens stand out; they stay one click away and links still reach them. */
export const ADVANCED = new Set<string>([
  'reports:overview', 'reports:builder', 'reports:in-transit', 'reports:stock-aging', 'reports:procurement-status', 'reports:ledger',
  'inventory:entries', 'inventory:batches', 'inventory:serials', 'inventory:variants',
  'procurement:landed-costs', 'procurement:scorecards', 'inventory:paper',
  'sales:portal', 'sales:price-lists', 'sales:commissions',
  'finance:trial-balance', 'finance:ledger', 'finance:journal', 'finance:accounts', 'finance:opening', 'finance:cash-flow', 'finance:cost-centres',
  'finance:budgets', 'finance:period-close', 'finance:payment-terms', 'finance:currencies', 'finance:fx-revaluation', 'finance:assets',
  'hr:shifts', 'hr:appraisals', 'settings:navigation', 'settings:custom-fields', 'settings:audit', 'settings:api', 'settings:workflows',
])
export const isAdvanced = (m: ModuleId, p: string) => ADVANCED.has(pageKey(m, p))
