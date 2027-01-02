import { logoSvg, tagline } from './brand'
import { MODULES } from './store'
import { screenGroups } from './masters'
import { EDITIONS, EDITION_HIDES, INDUSTRIES, PAGE_NEEDS, MODULE_NEEDS, type EditionId, type IndustryId } from './industry'
import type { ModuleId } from './types'

/** One row of the edition comparison. `ed` says which editions include it; `inds` lists the industries that use it when not all do. */
export interface EdRow { label: string; ed: Record<EditionId, boolean | string>; inds?: IndustryId[]; ai?: boolean; note?: string }
export interface EdGroup { id: string; label: string; rows: EdRow[] }
const all = (v: boolean | string = true): Record<EditionId, boolean | string> => ({ starter: v, business: v, enterprise: v })
const IND_SHORT: Record<IndustryId, string> = { trading: 'Trading', retail: 'Retail', services: 'Services', manufacturing: 'Manufacturing', contracting: 'Contracting' }
export const indNames = (ids?: IndustryId[]) => ids && ids.length < INDUSTRIES.length ? ids.map(i => IND_SHORT[i]).join(', ') : ''

/** The comparison is built from the same rules the app uses to switch screens on and off, so it cannot drift from what customers get. */
export function editionGroups(): EdGroup[] {
  const basics: EdGroup = { id: 'basics', label: 'Size and ways of working', rows: [
    { label: 'Users', ed: { starter: EDITIONS[0].who, business: EDITIONS[1].who, enterprise: EDITIONS[2].who } },
    { label: 'Approval steps (discounts, purchases, payments)', ed: { starter: false, business: true, enterprise: true }, note: 'Starter documents go straight through' },
    { label: 'Workflow builder: your own approval stages', ed: { starter: false, business: false, enterprise: true } },
    { label: 'Group companies and consolidation', ed: { starter: false, business: false, enterprise: true } },
    { label: 'API and webhooks', ed: { starter: false, business: false, enterprise: true } },
    { label: 'WooCommerce web shop sync: products, stock and orders', ed: { starter: false, business: false, enterprise: true } },
    { label: 'Audit log: who changed what', ed: { starter: false, business: true, enterprise: true } },
    { label: 'Custom fields on customers, items and orders', ed: all() },
    { label: 'Users, roles and branch access', ed: all() },
    { label: 'Arabic and English, right to left', ed: all() },
    { label: 'Bank statements: Excel, PDF, MT940, camt', ed: all() },
    { label: 'Pick screens by industry, hide what you do not use', ed: all() },
  ] }
  const ai: EdGroup = { id: 'ai', label: 'AI built in', rows: [
    { label: 'Read a document: supplier bill, delivery note or Emirates ID into a draft', ed: all(), ai: true },
    { label: 'Tell it what to do: "Create a quote for Corniche with last month\'s prices"', ed: all(), ai: true },
    { label: 'Ask questions about the business in plain words', ed: all(), ai: true },
    { label: 'Bank matching: each bank line matched or a fix suggested', ed: all(), ai: true },
    { label: 'Cash forecast for the next 13 weeks', ed: all(), ai: true },
    { label: 'Demand forecast: what to reorder before it runs out', ed: all(), ai: true, inds: ['trading', 'retail', 'manufacturing', 'contracting'] },
    { label: 'Checks on the books: duplicate bills and unusual entries', ed: all(), ai: true },
    { label: 'Project cost at completion', ed: all(), ai: true, inds: ['services', 'contracting'] },
    { label: 'Drawing take-off: MEP plan to BOQ lines', ed: all(), ai: true, inds: ['contracting'] },
  ] }
  const skip = new Set(['home', 'demo', 'navigation', 'custom-fields', 'workflows', 'api', 'group', 'assist', 'insights'])
  // grouped as the menu shows them: master lists under Masters, the rest in their own module
  const label = (k: string) => { const [m, p] = k.split(':'); return MODULES.find(x => x.id === m)?.pages.find(x => x.id === p)?.label ?? p }
  const mods = screenGroups(MODULES.filter(m => m.id !== 'branches' && m.id !== 'settings' && m.id !== 'transactions')).map(g => ({ id: g.id, label: g.label, rows: g.keys.filter(k => !skip.has(k.split(':')[1])).map(k => {
    const m = k.split(':')[0] as ModuleId
    const inds = PAGE_NEEDS[k] ?? MODULE_NEEDS[m]
    return { label: label(k), ed: { starter: !EDITION_HIDES.starter.includes(k), business: !EDITION_HIDES.business.includes(k), enterprise: !EDITION_HIDES.enterprise.includes(k) }, inds } as EdRow
  }) }))
  const ms = mods.filter(m => m.rows.length)
  return [basics, ai, ...ms.filter(m => m.id === 'masters'), ...ms.filter(m => m.id !== 'masters')]
}
export const differs = (r: EdRow) => !(r.ed.starter === r.ed.business && r.ed.business === r.ed.enterprise)

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const cell = (v: boolean | string) => v === true ? '<td class="y">✓</td>' : v === false ? '<td class="n">–</td>' : `<td class="t">${esc(v)}</td>`
/** A one-page sheet for clients: print it or save it as PDF. */
export function editionSheetHtml(product = 'PROfixs') {
  const groups = editionGroups()
  const th = `<tr><th></th>${EDITIONS.map(e => `<th>${e.name}</th>`).join('')}</tr>`
  const tables = groups.map(g => `<table><thead><tr class="g"><th colspan="4">${esc(g.label)}</th></tr>${th}</thead><tbody>` + g.rows.map(r => `<tr${differs(r) ? ' class="d"' : ''}><td>${r.ai ? '<span class="ai">AI</span> ' : ''}${esc(r.label)}${indNames(r.inds) ? ` <span class="ind">${esc(indNames(r.inds))}</span>` : ''}</td>${cell(r.ed.starter)}${cell(r.ed.business)}${cell(r.ed.enterprise)}</tr>`).join('') + '</tbody></table>').join('')
  const blurbs = EDITIONS.map(e => `<div><b>${e.name}</b> · ${esc(e.who)}<p>${esc(e.blurb)}</p></div>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(product)} editions</title><style>
@page{size:A4;margin:9mm}body{font:7.2px/1.12 system-ui,-apple-system,Segoe UI,sans-serif;color:#0f1b2d;margin:12px}h1{font-size:16px;margin:0 0 2px}.sub{color:#5a6678;margin:0 0 7px;font-size:9px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:8px}.cards div{border:1px solid #d9e0ea;border-radius:6px;padding:5px 8px;font-size:9px}.cards p{margin:2px 0 0;color:#5a6678}
.cols{columns:2;column-gap:14px}table{width:100%;border-collapse:collapse;break-inside:avoid;margin-bottom:4px}th,td{padding:1px 4px;border-bottom:1px solid #edf0f4;text-align:left}
thead tr:last-child th{font-weight:600;color:#5a6678;text-align:center;width:13%;font-size:7.8px}thead tr:last-child th:first-child{width:auto}tr.g th{background:#eef3f7;font-size:9px;padding:2.5px 4px}
td.y,td.n,td.t{text-align:center}td.y{color:#0f766e;font-weight:700}td.n{color:#a0aab8}td.t{font-size:7.6px}tr.d td:first-child{font-weight:650}
.ai{background:#6d28d9;color:#fff;border-radius:3px;padding:0 3px;font-size:7px;font-weight:700}.ind{color:#5a6678;font-size:7px;border:1px solid #d9e0ea;border-radius:3px;padding:0 3px}
.foot{color:#5a6678;margin-top:4px;font-size:8.4px}
</style></head><body><h1 style="display:flex;align-items:center;gap:8px">${logoSvg(22)} ${esc(product)}: Starter, Business and Enterprise <span data-print="tagline" style="margin-inline-start:auto;font-size:9px;font-weight:400;color:#5a6678">${tagline()}</span></h1><p class="sub">One product in three sizes. Each company is set up for its industry: screens tagged with an industry appear only for companies in that industry. Bold rows differ between editions. UAE pack included in every edition: 5% VAT and VAT 201, corporate tax, post-dated cheques, Emirates ID and visa tracking. WPS payroll and gratuity come with Business and Enterprise.</p>
<div class="cards">${blurbs}</div><div class="cols">${tables}</div>
</body></html>`
}
