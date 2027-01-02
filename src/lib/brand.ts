/* PROfixs brand: the product name and its mark, as plain strings for printed pages, the manual and the favicon.
   The mark is the "ix" of the user's wordmark on a navy square (9 Dec; it replaced the old "P" mark everywhere on 10 Dec). */
export const BRAND = 'PROfixs'
/** The one tagline, in its two halves (the sign-in page colours the second). Change it here and it changes everywhere the logo is. */
export const TAGLINE = { en: ['Your business,', 'professionally fixed.'], ar: ['أعمالك،', 'مُنجزة باحتراف.'] } as const
export const tagline = (lang: 'en' | 'ar' = 'en') => TAGLINE[lang].join(' ')
/** The small line that ends the footer of a printed page. It names PROfixs, so it is never read as the client's own slogan. */
export const PRINT_TAGLINE = `<div data-print="tagline" style="margin-top:2px;font-size:.9em">PROfixs: ${tagline()}</div>`
/** The PROfixs wordmark for printed pages (the user's logo, 9 Dec), in place of the old bold-PRO text. */
export const BRAND_HTML = wordmarkSvg(26)
export function wordmarkSvg(height = 26, text = '#101f3d', accent = '#2f8383') {
  return `<svg xmlns="http://www.w3.org/2000/svg" height="${height}" viewBox="0 0 298 84" role="img" aria-label="PROfixs"><text x="0" y="74" font-size="92" font-weight="800" textLength="190" lengthAdjust="spacingAndGlyphs" fill="${text}" font-family="'Plus Jakarta Sans', system-ui, sans-serif" letter-spacing="-1">PROf</text><rect x="196" y="28" width="19" height="46" rx="1.5" fill="${text}"/><circle cx="206" cy="13" r="11.5" fill="${accent}"/><polygon points="222,28 241,28 273,74 254,74" fill="${text}"/><polygon points="222,74 241,74 273,28 254,28" fill="${accent}"/><path transform="translate(277 74.4) scale(.5) translate(-278 -75.2)" d="M299 75.2Q291.3 75.2 285.7 71.6Q280 68 278 61.9L287.3 57.5Q289.1 61.2 292.2 63.3Q295.2 65.4 299 65.4Q301.7 65.4 303.1 64.3Q304.6 63.2 304.6 61.3Q304.6 60.3 304.1 59.5Q303.6 58.8 302.5 58.2Q301.5 57.6 300 57.2L292.1 55Q286.4 53.4 283.3 49.8Q280.3 46.2 280.3 41.2Q280.3 36.9 282.5 33.7Q284.7 30.5 288.7 28.6Q292.7 26.8 297.9 26.8Q304.7 26.8 309.8 30Q314.9 33.2 317.1 38.9L307.6 43.4Q306.6 40.5 303.9 38.7Q301.3 37 297.9 37Q295.4 37 294 38Q292.6 39 292.6 40.8Q292.6 41.7 293.1 42.5Q293.6 43.3 294.8 43.9Q295.9 44.5 297.6 45L305 47.2Q310.8 48.9 313.8 52.3Q316.9 55.8 316.9 60.8Q316.9 65.1 314.6 68.3Q312.4 71.5 308.4 73.4Q304.4 75.2 299 75.2Z" fill="${text}"/></svg>`
}
/** The PROfixs mark for printed pages (the user's logo, 9 Dec): the "ix" on a navy square. The colour options are kept for older callers. */
export function logoSvg(size = 32, _c: { from?: string; to?: string; tick?: string } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="PROfixs"><rect width="32" height="32" rx="8" fill="#111b32"/><rect x="6.5" y="13" width="4.6" height="13" rx=".6" fill="#f1f5fc"/><circle cx="8.8" cy="8.2" r="2.9" fill="#2f8383"/><polygon points="13,13 17.6,13 26,26 21.4,26" fill="#f1f5fc"/><polygon points="13,26 17.6,26 26,13 21.4,13" fill="#2f8383"/></svg>`
}
/** The small "s" in the product's name on a printed page, which may use the computer's own typeface: every mention in the page's
 *  text, never in its title, styles or attributes. */
export const smallS = (html: string) => html.replace(/<(title|style|script|svg)\b[\s\S]*?<\/\1>|>[^<]*/gi, m =>
  m.startsWith('>') ? m.replaceAll(BRAND, `${BRAND.slice(0, -1)}<span style="font-size:.5em;font-weight:bold">s</span>`) : m)
