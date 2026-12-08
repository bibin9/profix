import { today } from '../lib/util'

/** Date range presets shared by the list tools. */
export const DATE_PRESETS = ['All dates', 'Today', 'This week', 'This month', 'Last month', 'This quarter', 'This year', 'Custom'] as const
export type DatePreset = typeof DATE_PRESETS[number]

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** The first and last day a preset covers, as YYYY-MM-DD; null for all dates. */
export function presetRange(p: DatePreset, on = today()): { from: string; to: string } | null {
  const [y, m, d] = on.split('-').map(Number) as [number, number, number]
  const day = new Date(y, m - 1, d)
  switch (p) {
    case 'Today': return { from: on, to: on }
    case 'This week': { const dow = (day.getDay() + 6) % 7; const s = new Date(y, m - 1, d - dow); return { from: iso(s), to: iso(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6)) } }
    case 'This month': return { from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) }
    case 'Last month': return { from: iso(new Date(y, m - 2, 1)), to: iso(new Date(y, m - 1, 0)) }
    case 'This quarter': { const q0 = Math.floor((m - 1) / 3) * 3; return { from: iso(new Date(y, q0, 1)), to: iso(new Date(y, q0 + 3, 0)) } }
    case 'This year': return { from: `${y}-01-01`, to: `${y}-12-31` }
    default: return null
  }
}
