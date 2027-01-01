/* 1 Jan, the user's ask ("like group by reports in NetSuite, for main sales and purchase reports"): one engine for the grouped
   sales and purchase reports. It takes invoiced or billed lines (returns negative), groups them by one or two things, splits the
   amounts side by side (month, quarter, year, branch, person), and gives the rows to show: a line per group, its documents or
   item lines when they are asked for, and a total after each open group. No React here: tests/grouped-reports.test.ts reads it. */
import { NO, totalName } from '../../lib/noName'
import { getLang, t } from '../../lib/i18n'
import { weekStart } from '../../lib/calendar'
import { fmtDate, round2 } from '../../lib/util'
import type { DrawerSpec } from '../../lib/store'

export type Side = 'sales' | 'purchase'
/** One line of an invoice, a bill or a return. Amounts are in the books' currency; a return's are negative. */
export interface Fact {
  id: string; docId: string; doc: string; open: DrawerSpec | null; ret: boolean; kind: string; date: string
  partyId: string; party: string; partyType: string; partyDept: string; country: string; personId: string; person: string; branchId: string; branch: string
  sku: string; item: string; category: string; itemDept: string; brand: string; uom: string; channel: string
  qty: number; discount: number; net: number; vat: number; /** null: not costed yet, or not for this role */ cost: number | null
  /** what else a sale is told apart by */ x?: Record<Extra, string>
}
/** 1 Jan: what the other sales reports are listed by, so Group by is on each of them. */
export type Extra = 'segment' | 'slab' | 'region' | 'area' | 'sgroup' | 'mode'
export type Dim = 'party' | 'type' | 'dept' | 'country' | 'person' | 'branch' | 'category' | 'item' | 'month' | 'quarter' | 'year' | 'doc' | 'date' | 'week' | 'brand' | 'idept' | Extra
export type Split = '' | 'month' | 'quarter' | 'year' | 'branch' | 'person'
export type Show = 'sum' | 'doc' | 'line'
export interface Layout { by: Dim; then: Dim | ''; split: Split; show: Show }

/** What each thing is called, by side. */
export const dimLabel = (side: Side, d: Dim): string => ({
  party: side === 'sales' ? 'Customer' : 'Supplier', type: side === 'sales' ? 'Customer type' : 'Supplier category', dept: 'Customer department', country: 'Country',
  person: side === 'sales' ? 'Salesman' : 'Buyer', branch: 'Branch', category: 'Item category', item: 'Item', month: 'Month', quarter: 'Quarter', year: 'Year',
  doc: side === 'sales' ? 'Invoice' : 'Bill', date: 'Date', week: 'Week starting', brand: 'Brand', idept: 'Item department', segment: 'Business type', slab: 'Customer slab', region: 'Region', area: 'Customer area', sgroup: 'Stock group', mode: 'Transaction mode' }[d])
export const dimsOf = (side: Side): Dim[] => side === 'sales'
  ? ['party', 'type', 'dept', 'segment', 'slab', 'region', 'area', 'country', 'person', 'branch', 'category', 'item', 'brand', 'idept', 'sgroup', 'doc', 'mode', 'date', 'week', 'month', 'quarter', 'year']
  : ['party', 'type', 'country', 'person', 'branch', 'category', 'item', 'brand', 'doc', 'date', 'week', 'month', 'quarter', 'year']
export const SPLITS: Split[] = ['', 'month', 'quarter', 'year', 'branch', 'person']

const TIME = new Set<string>(['date', 'week', 'month', 'quarter', 'year'])
export const quarter = (d: string) => `${d.slice(0, 4)}-Q${Math.ceil(Number(d.slice(5, 7)) / 3)}`
export function keyOf(f: Fact, d: Dim): string {
  switch (d) {
    case 'party': return f.partyId || f.party
    case 'type': return f.partyType
    case 'dept': return f.partyDept
    case 'country': return f.country
    case 'person': return f.personId || f.person
    case 'branch': return f.branchId || f.branch
    case 'category': return f.category
    case 'item': return f.sku || f.item
    case 'month': return f.date.slice(0, 7)
    case 'quarter': return quarter(f.date)
    case 'year': return f.date.slice(0, 4)
    case 'doc': return f.docId
    case 'date': return f.date
    case 'week': return weekStart(f.date)
    case 'brand': return f.brand
    case 'idept': return f.itemDept
    default: return f.x?.[d] ?? ''
  }
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(getLang() === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const timeName = (k: string) => k.includes('Q') ? `Q${k.slice(-1)} ${k.slice(0, 4)}` : k.length === 7 ? monthName(k) : k
/** Names from the books stay as entered; the ones a report makes itself ("No salesman") are said in the screen's language. */
const OWN = new Set<string>([...Object.values(NO), 'No country', 'No buyer', 'No supplier category', 'No customer department', 'Services', 'Expenses and charges', 'Walk-in customer', 'Counter sales', 'GCC & export', 'Northern Emirates', 'Cash', 'Credit', 'Credit card', 'Cash + card'])
const said = (s: string) => (OWN.has(s) ? t(s) : s)
export function nameOf(f: Fact, d: Dim): string {
  switch (d) {
    case 'party': return said(f.party)
    case 'type': return said(f.partyType)
    case 'dept': return said(f.partyDept)
    case 'country': return said(f.country)
    case 'person': return said(f.person)
    case 'branch': return said(f.branch)
    case 'category': return said(f.category)
    case 'item': return f.sku ? `${f.item} (${f.sku})` : said(f.item)
    case 'doc': return f.doc
    case 'date': case 'week': return fmtDate(keyOf(f, d))
    case 'month': case 'quarter': case 'year': return timeName(keyOf(f, d))
    default: return said(keyOf(f, d))
  }
}

export interface Measures { lines: number; docs: number; qty: number; discount: number; net: number; gp: number; costedNet: number; uncosted: number; vat: number; total: number }
export function measure(fs: readonly Fact[]): Measures {
  const m: Measures = { lines: fs.length, docs: new Set(fs.map(f => f.docId)).size, qty: 0, discount: 0, net: 0, gp: 0, costedNet: 0, uncosted: 0, vat: 0, total: 0 }
  for (const f of fs) { m.qty += f.qty; m.discount += f.discount; m.net += f.net; m.vat += f.vat; if (f.cost === null) m.uncosted++; else { m.gp += f.net - f.cost; m.costedNet += f.net } }
  for (const k of ['qty', 'discount', 'net', 'gp', 'costedNet', 'vat'] as const) m[k] = round2(m[k])
  m.total = round2(m.net + m.vat)
  return m
}

/** The periods from the first to the last, none left out, so a month without sales is a gap and not missing. */
export function periods(keys: string[], split: 'month' | 'quarter' | 'year'): string[] {
  const last = keys.at(-1)!, out: string[] = []
  let [y, n] = [Number(keys[0]!.slice(0, 4)), split === 'month' ? Number(keys[0]!.slice(5)) : split === 'quarter' ? Number(keys[0]!.slice(-1)) : 1]
  const most = split === 'month' ? 12 : split === 'quarter' ? 4 : 1
  for (;;) {
    const k = split === 'month' ? `${y}-${String(n).padStart(2, '0')}` : split === 'quarter' ? `${y}-Q${n}` : String(y)
    out.push(k)
    if (k >= last || out.length > 400) return out
    if (++n > most) { n = 1; y++ }
  }
}
export interface SplitCol { key: string; label: string }
/** The columns the amounts are split into: periods in order of time, branches and people by name. */
export function splitCols(fs: readonly Fact[], split: Split): SplitCol[] {
  if (!split || !fs.length) return []
  const m = new Map<string, string>()
  for (const f of fs) { const k = keyOf(f, split); if (!m.has(k)) m.set(k, nameOf(f, split)) }
  if (split === 'month' || split === 'quarter' || split === 'year') return periods([...m.keys()].sort(), split).map(k => ({ key: k, label: timeName(k) }))
  return [...m].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label))
}
/** Net amounts in each column. */
export function splitNet(fs: readonly Fact[], split: Split, cols: SplitCol[]): number[] {
  const m = new Map<string, number>()
  if (split) for (const f of fs) { const k = keyOf(f, split); m.set(k, (m.get(k) ?? 0) + f.net) }
  return cols.map(c => round2(m.get(c.key) ?? 0))
}

export type SortKey = 'name' | 'lines' | 'qty' | 'discount' | 'net' | 'gp' | 'margin' | 'vat' | 'total' | `col:${string}`
export interface Sort { key: SortKey; dir: 'asc' | 'desc' }
export interface Group { key: string; label: string; facts: Fact[] }
const marginOf = (m: Measures) => (m.costedNet > 0.005 ? m.gp / m.costedNet : -Infinity)
export const margin = (m: Measures): number | null => (m.costedNet > 0.005 ? m.gp / m.costedNet : null)
/** The groups of one level: the largest first, periods in order of time, or as a column header was clicked. */
export function groupsOf(fs: readonly Fact[], d: Dim, sort: Sort | null = null, split: Split = ''): Group[] {
  const m = new Map<string, Group>()
  for (const f of fs) { const k = keyOf(f, d); const g = m.get(k); if (g) g.facts.push(f); else m.set(k, { key: k, label: nameOf(f, d), facts: [f] }) }
  const all = [...m.values()], at = new Map<Group, number>()
  const sign = sort?.dir === 'asc' ? 1 : -1, by = sort?.key ?? (TIME.has(d) ? 'name' : 'net')
  if (by === 'name') return all.sort((a, b) => (sort ? sign : 1) * (TIME.has(d) ? a.key.localeCompare(b.key) : a.label.localeCompare(b.label)))
  for (const g of all) { const x = measure(g.facts); at.set(g, by.startsWith('col:') ? splitNet(g.facts, split, [{ key: by.slice(4), label: '' }])[0]! : by === 'margin' ? marginOf(x) : x[by as 'net']) }
  return all.sort((a, b) => sign * (at.get(a)! - at.get(b)! || 0) || a.label.localeCompare(b.label))
}

export interface OutRow { id: string; kind: 'group' | 'total' | 'doc' | 'line'; level: number; label: string; facts: Fact[]; /** it opens to more rows */ kids: boolean; /** open: its figures are on its total row, after what is in it */ open: boolean; at?: Fact }
export interface RowsAsk extends Layout { sort?: Sort | null; /** rows opened or folded one by one */ opened?: Record<string, boolean>; /** all opened or folded at once */ all?: boolean | null }

/** The rows to show. Unless someone opened or folded them: the first level is open when there is a second one; with documents, its first two groups are. */
export function rowsOf(fs: readonly Fact[], a: RowsAsk): OutRow[] {
  const levels = [a.by, ...(a.then && a.then !== a.by ? [a.then] : [])] as Dim[], out: OutRow[] = []
  // 1 Jan, the user: reports open by line, so every line is there to see; a very long report opens its first groups
  const every = a.show === 'line' && fs.length <= 1500
  const walk = (x: readonly Fact[], level: number, path: string) => {
    groupsOf(x, levels[level]!, a.sort, a.split).forEach((g, i) => {
      const id = `${path}|${g.key}`, more = level + 1 < levels.length, kids = more || a.show !== 'sum'
      const open = kids && (a.opened?.[id] ?? a.all ?? (level === 0 && (a.show === 'sum' || i < 2) || every))
      out.push({ id, kind: 'group', level, label: g.label, facts: g.facts, kids, open })
      if (!open) return
      if (more) walk(g.facts, level + 1, id)
      else if (a.show === 'line') for (const f of [...g.facts].sort(byDate)) out.push({ id: `${id}|${f.id}`, kind: 'line', level: level + 1, label: f.doc, facts: [f], kids: false, open: false, at: f })
      else {
        const docs = new Map<string, Fact[]>()
        for (const f of [...g.facts].sort(byDate)) { const d = docs.get(f.docId); if (d) d.push(f); else docs.set(f.docId, [f]) }
        for (const [k, d] of docs) out.push({ id: `${id}|${k}`, kind: 'doc', level: level + 1, label: d[0]!.doc, facts: d, kids: false, open: false, at: d[0] })
      }
      out.push({ id: `${id}|=`, kind: 'total', level, label: totalName(g.label), facts: g.facts, kids: false, open: false })
    })
  }
  walk(fs, 0, '')
  return out
}
const byDate = (a: Fact, b: Fact) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc)

/** What the rows are narrowed by; an empty choice narrows nothing. */
export interface Narrow { from?: string; to?: string; party?: string; type?: string; dept?: string; country?: string; person?: string; branch?: string; category?: string; item?: string; returns?: '' | 'out' | 'only'; find?: string }
/** What a report can be narrowed by with a list of its own. */
export type Pick1 = (typeof DIMS)[number]
const DIMS = ['party', 'type', 'dept', 'country', 'person', 'branch', 'category', 'item'] as const
export function narrow(fs: readonly Fact[], f: Narrow, levels: Dim[] = []): Fact[] {
  const find = f.find?.trim().toLowerCase()
  return fs.filter(x => (!f.from || x.date >= f.from) && (!f.to || x.date <= f.to) && DIMS.every(d => !f[d] || keyOf(x, d) === f[d])
    && (f.returns === 'out' ? !x.ret : f.returns === 'only' ? x.ret : true)
    && (!find || x.doc.toLowerCase().includes(find) || levels.some(d => nameOf(x, d).toLowerCase().includes(find))))
}
/** The choices of a filter, by name, with how the records call them. */
export function choices(fs: readonly Fact[], d: Dim): [string, string][] {
  const m = new Map<string, string>()
  for (const f of fs) { const k = keyOf(f, d); if (!m.has(k)) m.set(k, nameOf(f, d)) }
  return [...m].sort((a, b) => a[1].localeCompare(b[1]))
}
