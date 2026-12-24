/* Small helpers every report definition uses (kept apart so defs.tsx and crmDefs.tsx do not wait for each other). */
import { getLang, t } from '../lib/i18n'
import { R11_REPORT_WORDS_AR } from '../lib/i18n-r11'
import { round2 } from '../lib/util'
import type { Row } from '../components/DataTable'

/** a status or movement word inside a report table, in the reader's language; the row keeps the English word for sorting,
 *  filtering and export */
export const rw = (v: unknown) => { const s = String(v ?? ''); return getLang() === 'ar' ? (R11_REPORT_WORDS_AR[s] ?? t(s)) : s }
export function chartFrom(rows: Row[], k: string, v: (r: Row) => number, top = 10) {
  const m = new Map<string, number>()
  for (const r of rows) m.set(String(r[k]), (m.get(String(r[k])) ?? 0) + v(r))
  return [...m].map(([name, value]) => ({ name, value: round2(value) })).sort((a, b) => b.value - a.value).slice(0, top)
}
