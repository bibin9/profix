/* PROfix brand: the product name and its mark, as plain strings for printed pages, the manual and the favicon.
   The mark is a bold "P" with a check stroke beside it: the P for PROfix, the check for work done right. */
export const BRAND = 'PROfix'
export const BRAND_HTML = '<b>PRO</b>fix'
export function logoSvg(size = 32, c: { from?: string; to?: string; tick?: string } = {}) {
  const from = c.from ?? '#5eb8ad', to = c.to ?? '#0f766e', tick = c.tick ?? '#b8f0e6'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="PROfix"><defs><linearGradient id="pfx" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#pfx)"/><path d="M10.5 24.5V7.8h6a5.2 5.2 0 0 1 0 10.4h-6" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.4 22.6l2.7 2.7 5.6-6.4" fill="none" stroke="${tick}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}
