/* Parts of a whole for the pie and donut charts (RxPie): pure, so the tests can check it. */
import { t } from '../../lib/i18n'
import { PIE_COLORS, PIE_OTHERS } from './palette'

export interface PiePart { name: string; value: number }
export interface PieSlice extends PiePart { share: number; color: string; parts?: string[] }

/** Groups the parts into at most `max` slices: the largest first, the small ones as Others. Pure, for tests. */
export function pieSlices(data: PiePart[], max = 6, minShare = 0.03, first?: string): { slices: PieSlice[]; total: number; negatives: number } {
  const pos = data.filter(d => d.value > 0.004).sort((a, b) => b.value - a.value)
  const negatives = data.filter(d => d.value < -0.004).length
  const total = pos.reduce((s, d) => s + d.value, 0)
  if (!total) return { slices: [], total: 0, negatives }
  const keep: PiePart[] = [], rest: PiePart[] = []
  for (const d of pos) (keep.length < max - 1 && d.value / total >= minShare ? keep : rest).push(d)
  // a single small part is shown as itself, not as "Others (1)"
  if (rest.length === 1) { keep.push(rest[0]); rest.length = 0 }
  // the measure's colour leads; palette colours of nearly the same hue are skipped so no two slices look alike
  const pal = first ? [first, ...PIE_COLORS.filter(c => hueGap(c, first) > 22)] : PIE_COLORS
  const slices: PieSlice[] = keep.map((d, i) => ({ ...d, share: d.value / total, color: pal[i % pal.length] }))
  if (rest.length) { const v = rest.reduce((s, d) => s + d.value, 0); slices.push({ name: `${t('Others')} (${rest.length})`, value: Math.round(v * 100) / 100, share: v / total, color: PIE_OTHERS, parts: rest.map(d => d.name) }) }
  return { slices, total: Math.round(total * 100) / 100, negatives }
}

function hue(hex: string): number {
  const n = parseInt(hex.replace('#', ''), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  if (!d) return 0
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return (h * 60 + 360) % 360
}
const hueGap = (a: string, b: string) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d) }
