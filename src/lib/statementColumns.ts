/* The Columns box of the financial statements (1 Jan, the user, as the income statements of NetSuite): the same statement once
   for each branch, department, project, cost centre, month, quarter or year, side by side. Each column is worked out by the
   statement's own rules (accounting.ts, control.ts) from the lines that belong in it, so a column is never added up another way.
   Checked by tests/statement-columns.test.ts. */
import type { Index } from './engine'
import type { JournalEntry } from './accounting'
import { HO, NONE, noneName, viewOf, type CcView } from './control'
import { addDays } from './util'
import { periods, quarter, timeName } from '../reports/grouped/groupRows'

export type StmtSplit = '' | CcView | 'month' | 'quarter' | 'year'
export const STMT_SPLITS: [StmtSplit, string][] = [['', 'Total only'], ['branch', 'Branch'], ['department', 'Department'], ['project', 'Project'], ['centre', 'Cost centre'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']]
const TIME = ['month', 'quarter', 'year'] as const
type Time = typeof TIME[number]
export const isTime = (s: StmtSplit): s is Time => (TIME as readonly string[]).includes(s)

/** One column: the entries in it and the dates it covers. */
export interface StmtCol { id: string; label: string; entries: JournalEntry[]; from: string; to: string }

const keyAt = (d: string, s: Time) => s === 'month' ? d.slice(0, 7) : s === 'quarter' ? quarter(d) : d.slice(0, 4)
/** The first and last day of 2026-03, 2026-Q1 or 2026. */
function daysOf(k: string, s: Time): [string, string] {
  const y = Number(k.slice(0, 4)), m = s === 'month' ? Number(k.slice(5)) : s === 'quarter' ? Number(k.slice(-1)) * 3 - 2 : 1, n = s === 'month' ? 1 : s === 'quarter' ? 3 : 12
  const day = (mm: number) => `${y + Math.floor((mm - 1) / 12)}-${String(((mm - 1) % 12) + 1).padStart(2, '0')}-01`
  return [day(m), addDays(day(m + n), -1)]
}
/** The lines of a period per branch, department, project or cost centre. Only those with lines have a column; the lines with
 *  none of the kind come last, so the columns always add up to the total. */
function byCentre(idx: Index, entries: JournalEntry[], view: CcView, from: string, to: string): StmtCol[] {
  const v = viewOf(idx.data, view), parts = new Map<string, JournalEntry[]>()
  for (const e of entries) {
    if (e.date < from || e.date > to) continue
    const own = new Map<string, JournalEntry['lines']>()
    for (const l of e.lines) { const k = v.at(l, e); own.set(k, [...(own.get(k) ?? []), l]) }
    for (const [k, lines] of own) { const p = parts.get(k) ?? []; p.push({ ...e, lines }); parts.set(k, p) }
  }
  const names = new Map((idx.data.lists?.values ?? []).filter(x => x.list === 'cost_centre').map(x => [x.code, x.name]))
  const order = [...v.ccs.map(c => c.id), ...[...parts.keys()].filter(k => k !== NONE && !v.ccs.some(c => c.id === k)), NONE]
  return order.filter(k => parts.has(k)).map(k => ({ id: k, from, to, entries: parts.get(k)!,
    label: k === NONE ? noneName(view) : v.ccs.find(c => c.id === k)?.name ?? names.get(k) ?? (k === HO ? 'Head Office' : k) }))
}
/** Columns of a statement for a period (Profit & Loss, Cash Flow). `has` says which accounts it is about: a department with
 *  lines on other accounts only has no column. */
export function periodCols(idx: Index, entries: JournalEntry[], split: StmtSplit, from: string, to: string, has: (code: string) => boolean): StmtCol[] {
  if (!split) return []
  const mine = entries.filter(e => e.date >= from && e.date <= to && e.lines.some(l => has(l.account)))
  if (!mine.length) return []
  if (!isTime(split)) return byCentre(idx, mine.map(e => ({ ...e, lines: e.lines.filter(l => has(l.account)) })), split, from, to)
  // the periods from the first entry to the last day asked for, each within the dates of the report
  const first = mine.reduce((m, e) => (e.date < m ? e.date : m), to), last = mine.reduce((m, e) => (e.date > m ? e.date : m), from)
  return periods([keyAt(first, split), keyAt(last, split)], split).map(k => { const [a, b] = daysOf(k, split); return { id: k, label: timeName(k), entries, from: a < from ? from : a, to: b > to ? to : b } })
}
/** Most period ends shown side by side: a year of months, two years of quarters, five years. */
const ENDS: Record<Time, number> = { month: 12, quarter: 8, year: 5 }
/** Columns of a statement as of a date (Balance Sheet, Trial Balance): the balances of each branch, department, project or cost
 *  centre, or the balances at the end of each period up to the date. Period ends are not added up. */
export function balanceCols(idx: Index, entries: JournalEntry[], split: StmtSplit, asOf: string): StmtCol[] {
  const mine = split ? entries.filter(e => e.date <= asOf && e.lines.length) : []
  if (!split || !mine.length) return []
  if (!isTime(split)) return byCentre(idx, mine, split, '', asOf)
  const first = mine.reduce((m, e) => (e.date < m ? e.date : m), asOf)
  return periods([keyAt(first, split), keyAt(asOf, split)], split).slice(-ENDS[split]).map(k => { const b = daysOf(k, split)[1]; return { id: k, label: timeName(k), entries, from: '', to: b > asOf ? asOf : b } })
}
