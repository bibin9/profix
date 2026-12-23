/* PROfix brand: the product name and its mark, as plain strings for printed pages, the manual and the favicon.
   The mark is the "ix" of the user's wordmark on a navy square (9 Dec; it replaced the old "P" mark everywhere on 10 Dec). */
export const BRAND = 'PROfix'
/** The one tagline, in its two halves (the sign-in page colours the second). Change it here and it changes everywhere the logo is. */
export const TAGLINE = { en: ['Your business,', 'professionally fixed.'], ar: ['أعمالك،', 'مُنجزة باحتراف.'] } as const
export const tagline = (lang: 'en' | 'ar' = 'en') => TAGLINE[lang].join(' ')
/** The small line that ends the footer of a printed page. It names PROfix, so it is never read as the client's own slogan. */
export const PRINT_TAGLINE = `<div data-print="tagline" style="margin-top:2px;font-size:.9em">PROfix: ${tagline()}</div>`
/** The PROfix wordmark for printed pages (the user's logo, 9 Dec), in place of the old bold-PRO text. */
export const BRAND_HTML = wordmarkSvg(26)
export function wordmarkSvg(height = 26, text = '#101f3d', accent = '#2f8383') {
  return `<svg xmlns="http://www.w3.org/2000/svg" height="${height}" viewBox="0 0 274 84" role="img" aria-label="PROfix"><text x="0" y="74" font-size="92" font-weight="800" textLength="190" lengthAdjust="spacingAndGlyphs" fill="${text}" font-family="'Plus Jakarta Sans', system-ui, sans-serif" letter-spacing="-1">PROf</text><rect x="196" y="28" width="19" height="46" rx="1.5" fill="${text}"/><circle cx="206" cy="13" r="11.5" fill="${accent}"/><polygon points="222,28 241,28 273,74 254,74" fill="${text}"/><polygon points="222,74 241,74 273,28 254,28" fill="${accent}"/></svg>`
}
/** The PROfix mark for printed pages (the user's logo, 9 Dec): the "ix" on a navy square. The colour options are kept for older callers. */
export function logoSvg(size = 32, _c: { from?: string; to?: string; tick?: string } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="PROfix"><rect width="32" height="32" rx="8" fill="#111b32"/><rect x="6.5" y="13" width="4.6" height="13" rx=".6" fill="#f1f5fc"/><circle cx="8.8" cy="8.2" r="2.9" fill="#2f8383"/><polygon points="13,13 17.6,13 26,26 21.4,26" fill="#f1f5fc"/><polygon points="13,26 17.6,26 26,13 21.4,13" fill="#2f8383"/></svg>`
}
