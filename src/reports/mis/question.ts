/* The question under a Profitability chart that ranks one dimension (round 6: it read "Which item contribute most?"). */
import { getLang, t, tf } from '../../lib/i18n'

/** Plurals the rules below would get wrong or that read better; every dimension label is covered here or by the rules. */
const PLURAL: Record<string, string> = { salesperson: 'salespeople', category: 'categories', branch: 'branches' }

/** The plural of a dimension label, in lower case: "Item" → "items", "Category" → "categories", "Stock group" → "stock groups". */
export function pluralLabel(label: string): string {
  const s = label.trim().toLowerCase()
  if (PLURAL[s]) return PLURAL[s]
  const words = s.split(' '), last = words.pop() ?? ''
  const p = PLURAL[last] ?? (/[^aeiou]y$/.test(last) ? last.slice(0, -1) + 'ies' : /(s|x|z|ch|sh)$/.test(last) ? last + 'es' : last + 's')
  return [...words, p].join(' ')
}

/** "Which items contribute most? Click a bar to see its transactions." For a pair of dimensions ("Division › Department"):
 *  "Which division and department pairs contribute most? …". Arabic uses the plural nouns in both cases. */
export function contributeQuestion(label: string): string {
  const parts = label.split(' › ')
  const ar = getLang() === 'ar'
  if (parts.length === 2) return tf('Which {a} and {b} pairs contribute most? Click a bar to see its transactions.',
    ar ? { a: t(pluralLabel(parts[0])), b: t(pluralLabel(parts[1])) } : { a: parts[0].toLowerCase(), b: parts[1].toLowerCase() })
  return tf('Which {things} contribute most? Click a bar to see its transactions.', { things: ar ? t(pluralLabel(label)) : pluralLabel(label) })
}
