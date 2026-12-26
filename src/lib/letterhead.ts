/* The company's own heading on every printed page (26 Dec: "add the company logo in every document"): the logo chosen once in
   Settings, Company Profile, with the company's name, address, contacts and TRN. The documents of lib/customerPaper draw the same
   heading themselves; every other page (purchase order, transfer note, pick list, registers, exported reports) takes it from here. */
import { paperSettings } from './customerPaper'
import type { CompanyProfile } from './types'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
/** A picture kept with the company, or an https link: nothing else is put on a page. */
export const isLogo = (logo?: string): logo is string => !!logo && /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/.test(logo)
export const logoTag = (logo?: string, style = '') => isLogo(logo) ? `<img class="lh-logo" src="${esc(logo)}" alt=""${style ? ` style="${style}"` : ''}>` : ''

/** The documents' own colour (Customise on a document, or the brand colour), the same one on every page. */
export const docColour = (c: Pick<CompanyProfile, 'paper' | 'brandColor'>) => paperSettings(c.paper, c.brandColor).accent

/** The heading's styles, for a page that does not use printDoc's STYLE. */
export const headCss = (brand: string) => `
  .lh-logo { display: block; max-height: 60px; max-width: 200px; object-fit: contain }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${esc(brand)}; padding-bottom: 10px; gap: 16px; font-size: 12px; line-height: 1.45 }
  .top .co { overflow-wrap: anywhere } .top .co b { font-size: 16px } .top .co .lh-logo { margin-bottom: 6px } .top .m { color: #6b7280 }
  .top h1, .lh-title h1 { margin: 0; font-size: 20px; text-align: right } .top h1 span, .lh-title h1 span { display: block; font-size: 16px; font-weight: 600; color: #374151 }
  .top.lh-cards { border-bottom: 1px solid #d5dddc } .top.lh-cards .co b:first-child { color: ${esc(brand)} } .top.lh-cards .lh-logo { flex: none; object-position: right top }
  .lh-title { margin: 14px 0 12px } .lh-title h1 { text-align: left; font-size: 24px; color: ${esc(brand)} } .lh-title h1 span { display: inline-block; margin-left: 8px; color: #566463 }`

/** The company on one side, its logo on the other and the title below, as on the invoice; with the other looks the logo is
 *  above the name and the title beside it, as those looks have it. */
export function letterhead(c: CompanyProfile, title: [string, string]): string {
  const cards = paperSettings(c.paper, c.brandColor).look === 'cards', logo = logoTag(c.logo)
  const co = `<b>${esc(c.legalName || c.name)}</b><br>${c.address ? `${esc(c.address)}<br>` : ''}${[c.phone, c.email].filter(Boolean).map(esc).join(' · ')}${c.trn ? `<br><b>TRN ${esc(c.trn)}</b> <span class="m" dir="rtl">الرقم الضريبي</span>` : ''}`
  const h1 = `<h1>${esc(title[0])}${title[1] ? `<span dir="rtl">${esc(title[1])}</span>` : ''}</h1>`
  return cards ? `<div class="top lh-cards"><div class="co">${co}</div>${logo}</div><div class="lh-title">${h1}</div>` : `<div class="top"><div class="co">${logo}${co}</div>${h1}</div>`
}
