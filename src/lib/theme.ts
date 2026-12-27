/** Brand themes. Colours are applied as CSS variables; charts read `chart` (kept in sync by applyTheme). */
export interface Theme {
  id: string; name: string; navy: string; navy2: string; navy3: string; navyText: string; accent: string; dark: string; muted: string
  /** Full-look themes (redesign 9 Dec): their own workspace, panel, line and text colours, set over the defaults. */
  surface?: Record<string, string>
  /** A dark workspace whatever the user's dark-mode switch says. */
  darkSurface?: boolean
  /** Main buttons, when they differ from the accent, and the text on them. */
  primary?: string; onPrimary?: string; onAccent?: string
  /** Chart series in order. */
  palette?: string[]
  /** Accent of the wordmark (the i's dot and the x's rising stroke). */
  wmAccent?: string
}
export const THEMES: Theme[] = [
  // the default: navy sidebar #14213D, one teal accent #0F766E for primary actions (white on teal 5.5:1, white on navy 16:1)
  { id: 'teal', name: 'Navy & Teal', navy: '#14213d', navy2: '#1b2b4d', navy3: '#273a63', navyText: '#c7d2e0', accent: '#0f766e', dark: '#1e3a5f', muted: '#8aa1bd' },
  { id: 'qanat', name: 'Navy & Blue', navy: '#101f3d', navy2: '#172c50', navy3: '#263f69', navyText: '#d3def0', accent: '#245cc7', dark: '#24427a', muted: '#869cc0' },
  { id: 'gold', name: 'Midnight & Brass', navy: '#1c1d24', navy2: '#25262e', navy3: '#393743', navyText: '#ddd7cb', accent: '#866021', dark: '#353542', muted: '#a79b85' },
  { id: 'blue', name: 'Slate & Cobalt', navy: '#172039', navy2: '#222e48', navy3: '#293f68', navyText: '#d2dcec', accent: '#315ac4', dark: '#30436b', muted: '#889cbc' },
  { id: 'forest', name: 'Forest & Sage', navy: '#142820', navy2: '#1c372d', navy3: '#2b493c', navyText: '#cdded3', accent: '#377357', dark: '#274c3e', muted: '#87a697' },
  // redesign 9 Dec, Style 1: light workspace, deep navy bar, violet main buttons, teal accent (all text AA on its surface)
  { id: 'daylight', name: 'Daylight Violet & Teal', navy: '#111b32', navy2: '#1a2744', navy3: '#283a60', navyText: '#d5deeb', accent: '#087f83', dark: '#7054d6', muted: '#b57616',
    primary: '#6146d9', onPrimary: '#ffffff', palette: ['#087f83', '#7054d6', '#3275cc', '#b57616'], wmAccent: '#5fd0d0',
    surface: { '--bg': '#eef2f8', '--card': '#f8fafd', '--surface': '#f8fafd', '--surface-2': '#f1f5fa', '--surface-3': '#e3eaf5', '--th-bg': '#e3eaf5', '--line': '#d5deeb', '--line-2': '#e3eaf5', '--line-strong': '#b6c4d8', '--text': '#17243b', '--text-2': '#52627a', '--muted': '#52627a', '--field-line': '#7a8aa3', '--radius': '14px', '--shadow': '0 1px 2px rgba(17, 27, 50, .05), 0 4px 14px rgba(17, 27, 50, .06)' } },
  // redesign 9 Dec, Style 2: Midnight Violet & Cyan, a dark navy workspace; print stays light
  { id: 'midnight', name: 'Midnight Violet & Cyan', navy: '#10192d', navy2: '#18243d', navy3: '#25355a', navyText: '#afbcd2', accent: '#42dede', dark: '#b7a5ff', muted: '#f2bc66',
    darkSurface: true, primary: '#b7a5ff', onPrimary: '#17112d', onAccent: '#0c1222', palette: ['#42dede', '#b7a5ff', '#76a9ff', '#f2bc66'], wmAccent: '#6fd8d8',
    surface: { '--bg': '#0c1222', '--card': '#172238', '--surface': '#172238', '--surface-2': '#1b2841', '--surface-3': '#202e48', '--th-bg': '#202e48', '--line': '#34445e', '--line-2': '#27364f', '--line-strong': '#46587a', '--text': '#f1f5fc', '--text-2': '#afbcd2', '--muted': '#9fafc8', '--field-line': '#5d7091', '--radius': '16px', '--shadow': '0 1px 2px rgba(0, 0, 0, .35), 0 6px 18px rgba(0, 0, 0, .22)',
      '--teal-soft': '#2b2a52', '--teal-hover': '#1f2c47', '--teal-line': '#5b5597', '--teal-2': '#7ff0f0' } },
  // 24 Dec: the compact desktop look: small text, ruled lists. 26 Dec: Windows 11 finish, light grey face, one blue accent, rounded corners (classic.css)
  { id: 'classic', name: 'Classic', navy: '#005fb8', navy2: '#1a6fc0', navy3: '#3380c8', navyText: '#e6f0fa', accent: '#005fb8', dark: '#5b8fc2', muted: '#767676',
    primary: '#005fb8', onPrimary: '#ffffff', palette: ['#005fb8', '#7ba7d1', '#3b7d3b', '#b98a1e'],
    surface: { '--bg': '#f3f3f3', '--card': '#ffffff', '--surface': '#ffffff', '--surface-2': '#f9f9f9', '--surface-3': '#efefef', '--th-bg': '#f5f5f5', '--line': '#e0e0e0', '--line-2': '#ebebeb', '--line-strong': '#bdbdbd', '--text': '#1a1a1a', '--text-2': '#404040', '--muted': '#5c5c5c', '--field-line': '#868686', '--radius': '8px', '--shadow': '0 1px 2px rgba(0, 0, 0, .05)' } },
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

/** Every variable a full-look theme may set, so switching back to another theme clears them. */
const SURFACE_KEYS = ['--bg', '--card', '--surface', '--surface-2', '--surface-3', '--th-bg', '--line', '--line-2', '--line-strong', '--text', '--text-2', '--muted', '--field-line', '--radius', '--shadow', '--primary', '--primary-2', '--on-primary', '--on-accent', '--wm-accent']
export function applyTheme(t: Theme, dark = false) {
  const a = t.accent
  const dk = dark || !!t.darkSurface
  // 16 Dec: a light full-look theme with the user's dark mode on keeps the dark workspace (see below), so its soft tints are
  // mixed with the dark card, not the theme's light one (they were light pills with faint text, 1.6:1)
  const lightOverDark = dark && !t.darkSurface
  const base = (lightOverDark ? undefined : t.surface?.['--card']) ?? (dk ? '#151d29' : '#ffffff')
  const pal = t.palette
  Object.assign(chart, pal
    ? { accent: pal[0], dark: pal[1], mid: pal[2], muted: pal[3], light: mix(pal[0], dk ? '#000000' : '#ffffff', 0.35), logoLine: mix(pal[0], '#ffffff', 0.6) }
    : { accent: a, light: mix(a, '#ffffff', 0.4), mid: mix(a, '#ffffff', 0.18), dark: dark ? mix(t.dark, '#ffffff', 0.3) : t.dark, muted: t.muted, logoLine: mix(a, '#ffffff', 0.6) })
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('dark', dk)
  document.documentElement.dataset.theme = t.id
  const r = document.documentElement.style
  const v: Record<string, string> = {
    '--navy': t.navy, '--navy-2': t.navy2, '--navy-3': t.navy3, '--navy-text': t.navyText,
    '--teal': dk && !t.darkSurface ? mix(a, '#ffffff', 0.12) : a, '--teal-2': dk ? mix(a, '#ffffff', 0.45) : mix(a, '#000000', 0.18), '--teal-soft': mix(a, base, dk ? 0.78 : 0.9), '--teal-line': mix(a, base, dk ? 0.45 : 0.6),
    '--teal-light': chart.light, '--teal-hover': mix(a, base, dk ? 0.86 : 0.95),
    '--accent-bright': t.id === 'qanat' ? '#2dd4bf' : t.id === 'teal' ? '#5eead4' : mix(a, '#ffffff', 0.35),
  }
  // 16 Dec: in the user's dark mode the accent is lightened for text on the dark workspace, which leaves white letters on it
  // below 4.5:1 (avatars, the sales funnel bands). Those take the accent darkened until white reads on it
  let solid = a; for (let i = 0; i < 10 && contrastWithWhite(solid) < 4.5; i++) solid = mix(solid, '#000000', 0.12)
  v['--teal-solid'] = lightOverDark ? solid : v['--teal']!
  for (const k of SURFACE_KEYS) r.removeProperty(k)
  if (t.primary) Object.assign(v, { '--primary': t.primary, '--primary-2': mix(t.primary, dk ? '#ffffff' : '#000000', 0.18), '--on-primary': t.onPrimary ?? '#ffffff' })
  if (t.onAccent) v['--on-accent'] = t.onAccent
  if (t.wmAccent) v['--wm-accent'] = t.wmAccent
  // a light full-look theme with the user's dark mode on keeps the dark workspace
  if (!(dark && !t.darkSurface)) Object.assign(v, t.surface ?? {})
  for (const [k, val] of Object.entries(v)) r.setProperty(k, val)
}
