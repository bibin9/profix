/*
 * Finding a report by what people type (UAT 26 Dec: the report search showed 0 for "stock report", "aging", "supplier payments",
 * "how much stock do we have"). Before, the whole phrase had to stand in the report's name or description, letter by letter.
 *
 * Now, for every list of reports:
 *  - each word is looked for by itself, in any order, singular or plural (lib/searchWords, as the item search does);
 *  - words that say nothing about the report ("report", "how much", "do we have") are left out;
 *  - the everyday word finds the report's own: "aging" Ageing, "vendor" Supplier, "P&L" Profit and Loss, "who owes me" Receivable;
 *  - only when nothing has every word: one slip of the keys is forgiven, then the reports with most of the words are shown.
 * Everything the whole phrase found before is still found. Reports whose name has the words come first.
 */
import { allNear, compact, hayOf, wordForms, type Hay } from './searchWords'

/** Words that carry no meaning for a report search. */
const FILLER = new Set(('a an the of for by in on to at with and or is are was do does did can i me my we us our you your it its there this that what which who whom how much many have has had show see find get give list view open all any '
  + 'need want please report reports').split(' '))

/** Words that mean the same on a report. The typed word also finds the others of its line. */
const SAME: string[][] = [
  ['ageing', 'aging', 'aged'],
  ['stock', 'inventory'],
  ['supplier', 'vendor', 'creditor'],
  ['customer', 'client', 'buyer', 'debtor'],
  ['item', 'product', 'sku'],
  ['purchase', 'purchasing', 'procurement', 'buying'],
  ['salesman', 'salesperson', 'salesmen'],
  ['employee', 'staff'],
  ['payroll', 'salary', 'salaries', 'wages'],
  ['shortage', 'reorder', 'low'],
  ['warehouse', 'location', 'store'],
  ['branch', 'branches'],
  ['cheque', 'check', 'pdc'],
]
/** One way only: the typed word on the left also finds a report with one of the words on the right. */
const ALSO: Record<string, string[]> = {
  owes: ['outstanding', 'receivable'], owe: ['outstanding', 'receivable', 'payable'], owed: ['outstanding', 'receivable', 'payable'], debt: ['outstanding', 'receivable'],
  payment: ['paid', 'payable'], paid: ['payment'], pay: ['payable', 'payment'], receipt: ['received', 'collection'], collection: ['receipt', 'receivable'],
  statement: ['ledger', 'balance'], soa: ['ledger', 'balance'], sold: ['sales'], sell: ['sales'], sale: ['sales'], bought: ['purchase'], buy: ['purchase'],
  quantity: ['qty', 'balance'], tax: ['vat'], bill: ['purchase'], turnover: ['sales'], revenue: ['sales', 'income'], money: ['cash'], discount: ['discounts'], leave: ['leave', 'attendance'],
}
/** Short names and phrases, written out before the words are taken apart. */
const PHRASE: [RegExp, string][] = [
  [/\bp\s*(&|and|\/|n)\s*l\b|\bpnl\b/g, 'profit loss'], [/\btb\b/g, 'trial balance'], [/\bgl\b/g, 'general ledger'], [/\bar\b/g, 'receivable'], [/\bap\b/g, 'payable'],
  [/\bvat returns?\b/g, 'vat 201'], [/\be[\s-]?invoic(e|es|ing)\b/g, 'e-invoicing'],
]
const singular = (w: string) => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w

/** A report that sorts what is owed by its age is an ageing report, whatever its name (UAT review, 31 Dec: "receivables ageing" found
 *  0 reports, as Accounts Receivable says "unpaid customer invoices by age"). */
const BY_AGE = /\bby (their )?age\b|\bhow (late|old)\b|\bdays (overdue|late|old)\b|\bage bucket/i

/** The words of a report search that say something, in lower case. A search of filler words only keeps them. */
export function reportWords(q: string): string[] {
  let s = q.trim().toLowerCase()
  for (const [re, to] of PHRASE) s = s.replace(re, to)
  const all = s.split(/[\s,;?!"()]+/).filter(Boolean)
  const said = all.filter(w => !FILLER.has(w))
  return said.length ? said : all
}
const alternatives = (w: string): string[] => {
  const k = singular(w)
  return [w, ...SAME.filter(g => g.includes(w) || g.includes(k)).flat(), ...(ALSO[w] ?? ALSO[k] ?? [])]
}
/** A word is found at the start of a word of the report ("owes" must not find "Lowest"); a longer one also inside it. */
const has = (h: Hay, w: string) => wordForms(w).some(f => {
  if (f.length > 5 && (h.text.includes(f) || h.flat.includes(compact(f)))) return true
  for (let i = h.text.indexOf(f); i >= 0; i = h.text.indexOf(f, i + 1)) if (!i || !/[\p{L}\p{N}]/u.test(h.text[i - 1]!)) return true
  return false
})
const found = (h: Hay, w: string) => alternatives(w).some(x => has(h, x))

/** The reports a search finds, those with the words in their name first. No search text gives the list back as it is.
 *  `text` gives a report's name and the rest of what it is found by (what it answers, its other names, its area). */
export function findReports<T>(list: T[], q: string, text: (x: T) => { name: string; rest: string }): T[] {
  const phrase = q.trim().toLowerCase()
  if (!phrase) return list
  const words = reportWords(q)
  const rows = list.map(x => { const { name, rest } = text(x); return { x, name: hayOf(name), all: hayOf(`${name} ${rest}${BY_AGE.test(`${name} ${rest}`) ? ' ageing' : ''}`) } })
  const inOrder = (hit: typeof rows) => {
    const rank = (r: (typeof rows)[number]) => r.name.text.includes(phrase) ? 0 : words.every(w => has(r.name, w)) ? 1 : words.every(w => found(r.name, w)) ? 2 : 3
    return hit.map(r => ({ r, k: rank(r) })).sort((a, b) => a.k - b.k).map(v => v.r.x)
  }
  const every = rows.filter(r => r.all.text.includes(phrase) || words.every(w => found(r.all, w)))
  if (every.length) return inOrder(every)
  const near = rows.filter(r => allNear(r.all, words))
  if (near.length) return inOrder(near)
  if (words.length < 2) return []
  const most = rows.map(r => ({ r, n: words.filter(w => found(r.all, w)).length }))
  const top = Math.max(0, ...most.map(m => m.n))
  return top * 2 > words.length ? inOrder(most.filter(m => m.n === top).map(m => m.r)) : []
}
