/* Round 9 (UAT retest): the records named in a "Can't delete" note read as one sentence: "Used by sales invoice
 * INV-2026-00013 and delivery note DN-2026-00013." and "Used by 1 customer receipt." (it read ", Customer receipt 1 record").
 * The server names a record either by its document number or, where it has none, by a count ("1 record", "3 lines"). */
import { getLang, joinList, listComma, t, tCount } from './i18n'

export interface UsedByBlocker { label: string; no: string; count?: number }

/** "3 records" or "1 line" from the server: a count, not a document number. */
const COUNTED = /^(\d+) (record|line)s?$/
/** Labels whose English plural is not the last word plus s: counted as "2 stock on hand records". */
const NO_PLURAL = /\b(of|on|or|for|applied|access|balances)\b|[(/]|^Payroll$/i
function plural(w: string): string {
  return /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : /(s|x|z|ch|sh)$/i.test(w) ? `${w}es` : `${w}s`
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** A blocker's label inside the sentence: translated, and in English with a small first letter ("sales invoice"). */
export function usedByLabel(label: string): string {
  return getLang() === 'ar' ? t(label) : lower(label)
}
/** A counted blocker as words: "1 customer receipt", "3 customer receipts", "2 stock movement lines"; in Arabic the label
 *  and its count ("سند قبض (سجل واحد)"). A blocker named by its document number gives null. */
export function usedByCount(b: UsedByBlocker): string | null {
  const m = COUNTED.exec(b.no)
  if (!m) return null
  const n = Number(m[1]), unit = m[2] as 'record' | 'line'
  if (getLang() === 'ar') return `${t(b.label)} (${tCount(n, unit, `${unit}s`)})`
  const one = lower(b.label)
  if (unit === 'line') return tCount(n, `${one} line`, `${one} lines`)
  if (NO_PLURAL.test(b.label)) return tCount(n, `${one} record`, `${one} records`)
  const words = one.split(' ')
  return tCount(n, one, [...words.slice(0, -1), plural(words[words.length - 1])].join(' '))
}
/** What goes before the i-th of n items in the sentence: nothing, the comma of the reader's language, or "and" before the
 *  last; with more left out ("and 3 more" follows), commas only. */
export function usedBySep(i: number, n: number, more = 0): string {
  if (i === 0) return ''
  if (i === n - 1 && !more) return getLang() === 'ar' ? ' و' : ' and '
  return listComma()
}
/** The whole list as plain text, as the note reads it: "sales invoice INV-1 and 1 customer receipt". */
export function usedByText(blockers: UsedByBlocker[]): string {
  return joinList(blockers.map(b => usedByCount(b) ?? `${usedByLabel(b.label)} ${b.no}`))
}
