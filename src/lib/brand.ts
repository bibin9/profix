/* PROfix brand: the product name and its mark, as plain strings for printed pages, the manual and the favicon.
   The mark is a bold "P" with a check stroke beside it: the P for PROfix, the check for work done right. */
export const BRAND = 'PROfix'
export const BRAND_HTML = '<b>PRO</b>fix'
/** The PROfix mark for printed pages (the user's logo, 9 Dec): the "ix" on a navy square. The colour options are kept for older callers. */
export function logoSvg(size = 32, _c: { from?: string; to?: string; tick?: string } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="PROfix"><rect width="32" height="32" rx="8" fill="#111b32"/><rect x="6.5" y="13" width="4.6" height="13" rx=".6" fill="#f1f5fc"/><circle cx="8.8" cy="8.2" r="2.9" fill="#2f8383"/><polygon points="13,13 17.6,13 26,26 21.4,26" fill="#f1f5fc"/><polygon points="13,26 17.6,26 26,13 21.4,13" fill="#2f8383"/></svg>`
}
