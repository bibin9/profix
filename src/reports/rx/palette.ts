/* One set of metric colours for every report, dashboard and widget: sales and amounts are blue, gross profit teal,
   cost violet, the comparison amber, counts and balances navy. The MIS screens use the same values (mis/fmt.ts MEASURE).
   Red is kept for losses and exceptions. */
import { MEASURE } from '../mis/fmt'

export type MetricTone = 'blue' | 'teal' | 'violet' | 'navy' | 'amber'
/** Chart colour of each tone (on light panels; every one is at least 3:1 against the lavender, teal and blue panels). */
export const TONE_COLOR: Record<MetricTone, string> = { blue: MEASURE.net, teal: MEASURE.gp, violet: MEASURE.cost, navy: '#22345C', amber: MEASURE.prior }
/** The tone of a field, by what it measures. */
export function toneOf(key: string): MetricTone {
  const k = key.toLowerCase()
  if (/margin|profit|gp\b|^gp|gross/.test(k)) return 'teal'
  if (/cost|cogs|expense|purchase|bill|spend|payable/.test(k)) return 'violet'
  if (/target|prior|prev|budget/.test(k)) return 'amber'
  if (/count|qty|lines|invoices|records|vat|tax|balance|outstanding|overdue/.test(k)) return 'navy'
  return 'blue'
}

/** Coordinated widget colour themes a user can pick for a dashboard widget. Each keeps white text readable on the
   solid widget (4.8:1 or better) and gives a chart colour that reads on the light panels. */
export interface WidgetTheme { id: string; name: string; solid: string; solid2: string; chart: string; soft: string; line: string }
export const WIDGET_THEMES: WidgetTheme[] = [
  { id: 'auto', name: 'Metric colour', solid: '', solid2: '', chart: '', soft: '', line: '' },
  { id: 'teal', name: 'Teal', solid: '#0B6E74', solid2: '#0D7F85', chart: '#087F83', soft: '#E3F2F0', line: '#C3E2DD' },
  { id: 'violet', name: 'Violet', solid: '#5B3FD0', solid2: '#6E4FE0', chart: '#7054D6', soft: '#F0ECFA', line: '#DCD2F4' },
  { id: 'blue', name: 'Blue', solid: '#2459A8', solid2: '#2E6BC4', chart: '#3275CC', soft: '#E8EFF9', line: '#CCDAEE' },
  { id: 'navy', name: 'Navy', solid: '#111B32', solid2: '#22345C', chart: '#22345C', soft: '#E3E9F3', line: '#C9D4E6' },
  { id: 'amber', name: 'Amber', solid: '#8A5A0F', solid2: '#9B6714', chart: '#B57616', soft: '#FBF1E0', line: '#EED9B4' },
]
export const TONE_THEME: Record<MetricTone, string> = { blue: 'blue', teal: 'teal', violet: 'violet', navy: 'navy', amber: 'amber' }
export const widgetTheme = (id: string, tone: MetricTone): WidgetTheme => WIDGET_THEMES.find(x => x.id === (id === 'auto' || !id ? TONE_THEME[tone] : id)) ?? WIDGET_THEMES[3]
/** Slice colours for a share chart: the metric colours first, then lighter partners. */
export const SLICES = ['#3275CC', '#087F83', '#7054D6', '#B57616', '#22345C', '#5FA8A8', '#A493F2', '#7FAEEB']
/** Pie slices: bright, clearly different colours in a fixed order (teal, violet, amber, blue, rose, green, plum, olive),
   each at least 3:1 against the light panels; "Others" is always slate. */
export const PIE_COLORS = ['#0D7F85', '#6E4FE0', '#B8740F', '#2E6BC4', '#C23A6C', '#23804A', '#9B3FB5', '#6F7A0E']
export const PIE_OTHERS = '#6B7A90'
