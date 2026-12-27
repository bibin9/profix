import { t, tf } from './i18n'

/** A line of the e-invoice check in the screen's language (26 Dec). The server writes them in English with the customer's own
 *  values inside, so what stands in quotes, and any figure, is taken out before the sentence is looked up and put back after.
 *  A field such as "BT-48 Buyer TRN" keeps its code and has its name translated. */
export function tIssue(s: string): string {
  const field = /^((?:BT|BG|BTAE)-\d+) (.+)$/.exec(s)
  if (field) return `${field[1]} ${tIssue(field[2]!)}`
  if (t(s) !== s) return t(s)
  const vals: Record<string, string> = {}
  const key = s.replace(/15 digits starting with 1|"[^"]*"|\d+(?:[.,]\d+)*/g, m => { if (m.startsWith('15 digits')) return m; const k = `v${Object.keys(vals).length + 1}`; vals[k] = m === '"blank"' ? `"${t('blank')}"` : m; return `{${k}}` })
  return t(key) === key ? s : tf(key, vals)
}
