/* Text sizes written in px follow the user's text size too (22 Dec). The screens set most small texts (the top bar, menus,
   labels, chips) in px, which "Text size" could not reach. While building, every `font-size: 13px` becomes
   `max(11px, calc(13px * var(--fz, 1)))`: exactly 13px at the Normal size, and never under 11px (or its own size, when
   that is already smaller) at the small ones. --fz is set in grid-tools.css. The source files stay in plain px. */
interface Decl { prop: string; value: string; important?: boolean; parent?: unknown }
const PX = /^([0-9]*\.?[0-9]+)px$/
const BOX = /\b(input|select|textarea)\b|ss-input|ss-sheet/

export function scaled(value: string, selector = ''): string {
  const m = PX.exec(value.trim())
  if (!m || selector.includes('.ts-pick') || selector.includes('.font-pick')) return value
  const n = Number(m[1])
  if (!n) return value
  // an iPhone zooms the page in when a box under 16px is tapped: those boxes never go below 16px
  const floor = n >= 16 && BOX.test(selector) ? 16 : Math.min(n, 11)
  return `max(${floor}px, calc(${n}px * var(--fz, 1)))`
}
export const scaleText = () => ({
  postcssPlugin: 'profix-scale-text',
  Declaration(d: Decl) { if (d.prop === 'font-size') { const v = scaled(d.value, (d.parent as { selector?: string } | undefined)?.selector); if (v !== d.value) d.value = v } },
})
