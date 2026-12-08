/** Brand themes. Colours are applied as CSS variables; charts read `chart` (kept in sync by applyTheme). */
export interface Theme { id: string; name: string; navy: string; navy2: string; navy3: string; navyText: string; accent: string; dark: string; muted: string }
export const THEMES: Theme[] = [
  // the default: navy sidebar #14213D, one teal accent #0F766E for primary actions (white on teal 5.5:1, white on navy 16:1)
  { id: 'teal', name: 'Navy & Teal', navy: '#14213d', navy2: '#1b2b4d', navy3: '#273a63', navyText: '#c7d2e0', accent: '#0f766e', dark: '#1e3a5f', muted: '#8aa1bd' },
  { id: 'qanat', name: 'Navy & Blue', navy: '#101f3d', navy2: '#172c50', navy3: '#263f69', navyText: '#d3def0', accent: '#245cc7', dark: '#24427a', muted: '#869cc0' },
  { id: 'gold', name: 'Midnight & Brass', navy: '#1c1d24', navy2: '#25262e', navy3: '#393743', navyText: '#ddd7cb', accent: '#866021', dark: '#353542', muted: '#a79b85' },
  { id: 'blue', name: 'Slate & Cobalt', navy: '#172039', navy2: '#222e48', navy3: '#293f68', navyText: '#d2dcec', accent: '#315ac4', dark: '#30436b', muted: '#889cbc' },
  { id: 'forest', name: 'Forest & Sage', navy: '#142820', navy2: '#1c372d', navy3: '#2b493c', navyText: '#cdded3', accent: '#377357', dark: '#274c3e', muted: '#87a697' },
  { id: 'plum', name: 'Aubergine & Rose', navy: '#291e31', navy2: '#362640', navy3: '#4c3657', navyText: '#e0d2e6', accent: '#994162', dark: '#513854', muted: '#a68da5' },
]
const hex = (h: string) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
const toHex = (c: number[]) => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')
/** Mix colour a with b by t (0 = a, 1 = b). */
export const mix = (a: string, b: string, t: number) => { const x = hex(a), y = hex(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)) }
const lum = (h: string) => { const [r, g, b] = hex(h).map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
/** Contrast ratio of white text on this colour. */
export const contrastWithWhite = (h: string) => 1.05 / (lum(h) + 0.05)
export const isHex = (s: string) => /^#[0-9a-fA-F]{6}$/.test(s)

export const chart = { accent: '#0f766e', light: '#5eb8ad', mid: '#2a9d8f', dark: '#1e3a5f', muted: '#8aa1bd', logoLine: '#99e0d6' }

export function resolveTheme(id?: string, brand?: string): Theme {
  const base = THEMES.find(t => t.id === id) ?? THEMES[0]
  if (id === 'custom' && brand && isHex(brand)) {
    // keep white text readable on buttons: darken the brand colour until contrast >= 4.5
    let acc = brand; for (let i = 0; i < 10 && contrastWithWhite(acc) < 4.5; i++) acc = mix(acc, '#000000', 0.12)
    return { ...THEMES[0], id: 'custom', name: 'Custom', accent: acc, navy: mix(acc, '#0b0f17', 0.82), navy2: mix(acc, '#0b0f17', 0.75), navy3: mix(acc, '#0b0f17', 0.62), navyText: mix(acc, '#ffffff', 0.8), dark: mix(acc, '#0b0f17', 0.6), muted: mix(acc, '#c3ccd8', 0.6) }
  }
  return base
}

export function applyTheme(t: Theme, dark = false) {
  const a = t.accent
  const base = dark ? '#151d29' : '#ffffff'
  Object.assign(chart, { accent: a, light: mix(a, '#ffffff', 0.4), mid: mix(a, '#ffffff', 0.18), dark: dark ? mix(t.dark, '#ffffff', 0.3) : t.dark, muted: t.muted, logoLine: mix(a, '#ffffff', 0.6) })
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('dark', dark)
  const r = document.documentElement.style
  const v: Record<string, string> = {
    '--navy': t.navy, '--navy-2': t.navy2, '--navy-3': t.navy3, '--navy-text': t.navyText,
    '--teal': dark ? mix(a, '#ffffff', 0.12) : a, '--teal-2': dark ? mix(a, '#ffffff', 0.45) : mix(a, '#000000', 0.18), '--teal-soft': mix(a, base, dark ? 0.78 : 0.9), '--teal-line': mix(a, base, dark ? 0.45 : 0.6),
    '--teal-light': chart.light, '--teal-hover': mix(a, base, dark ? 0.86 : 0.95),
    '--accent-bright': t.id === 'qanat' ? '#2dd4bf' : t.id === 'teal' ? '#5eead4' : mix(a, '#ffffff', 0.35),
  }
  for (const [k, val] of Object.entries(v)) r.setProperty(k, val)
}
