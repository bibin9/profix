/* The company's own address, phone, email and a QR code on every printed page, each where the company wants it (client, 2 Jan:
   "show their email, phone, address and QR code as per their wish, and position it as per the wish"). Chosen once under
   Customise on a document and kept with the company's design (PaperSettings.contact); a print template places the same parts as
   blocks of its own. The QR code here is the company's own, beside the one a tax invoice carries for its figures. */
import qrcode from 'qrcode-generator'
import { phoneShown } from './phone'

/** Where a detail stands: under the company name, at the top on the other side, or after everything else on the document. */
export const SPOTS = [['top', 'Under the name'], ['side', 'Top, other side'], ['left', 'Bottom left'], ['center', 'Bottom centre'], ['right', 'Bottom right'], ['off', 'Hide']] as const
export type Spot = typeof SPOTS[number][0]
export const DETAILS = ['address', 'phone', 'email'] as const
export type Detail = typeof DETAILS[number]
export const QR_OPENS = [['card', 'Our contact details, to save on the phone'], ['whatsapp', 'A WhatsApp chat with us'], ['link', 'Our website or another link']] as const
export interface ContactQr { opens: typeof QR_OPENS[number][0]; /** the WhatsApp number (blank: the company's phone) or the link */ to: string; /** the words under it; blank keeps the standard ones */ words: string }
export type PaperContact = Record<Detail | 'qr', Spot> & { code: ContactQr }
export const STANDARD_CONTACT: PaperContact = { address: 'top', phone: 'top', email: 'top', qr: 'off', code: { opens: 'card', to: '', words: '' } }

export function readCode(x: Partial<ContactQr> | undefined): ContactQr {
  const s = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : ''
  return { opens: QR_OPENS.some(([k]) => k === x?.opens) ? x!.opens! : 'card', to: s(x?.to, 300), words: s(x?.words, 60) }
}
export function readContact(x: Partial<PaperContact> | undefined): PaperContact {
  const at = (k: Detail | 'qr') => SPOTS.some(([s]) => s === x?.[k]) ? x![k]! : STANDARD_CONTACT[k]
  return { address: at('address'), phone: at('phone'), email: at('email'), qr: at('qr'), code: readCode(x?.code) }
}

/** The company's side of a page, as far as its contacts go. */
export interface Seller { name: string; address?: string; phone?: string; email?: string }
/** A UAE tax invoice and credit note must show the supplier's address (Article 59 of the VAT Executive Regulations). */
export const needsAddress = (kind: string) => kind === 'tax-invoice' || kind === 'credit-note'
/** The details that stand in one place on this document, in their usual order, without the blank ones. */
export const detailsAt = (co: Seller, c: PaperContact, spot: Spot, kind = ''): { key: Detail; value: string }[] =>
  DETAILS.map(key => ({ key, value: (co[key] ?? '').trim(), at: key === 'address' && c.address === 'off' && needsAddress(kind) ? 'top' : c[key] })).filter(x => x.value && x.at === spot).map(({ key, value }) => ({ key, value }))

/* ---------- the QR code ---------- */
/** The number WhatsApp opens: with its country code, digits only. Blank when the country cannot be told. */
export function waNumber(phone: string): string {
  const d = phoneShown(phone, '').replace(/\D/g, '').replace(/^00/, '')
  return /^[1-9]\d{7,14}$/.test(d) ? d : ''
}
/** A web address as a phone opens it; "www.company.ae" gets its https. Blank when it is not one. */
export function webLink(s: string): string {
  const v = s.trim(), full = /^https?:\/\//i.test(v) ? v : `https://${v}`
  if (!v || /\s/.test(v) || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v) && !/^https?:\/\//i.test(v)) return ''
  try { return /^[^.]+(\.[^.]+)+$/.test(new URL(full).hostname) ? full : '' } catch { return '' }
}
/** What the code holds: a contact card, a WhatsApp chat or the link. */
export function qrText(co: Seller, q: ContactQr): string {
  if (q.opens === 'link') return webLink(q.to)
  if (q.opens === 'whatsapp') { const n = waNumber(q.to.trim() || co.phone || ''); return n && `https://wa.me/${n}` }
  const v = (s: string) => s.trim().replace(/[\\;,]/g, c => `\\${c}`).replace(/\s*\r?\n\s*/g, '\\n'), phone = phoneShown(co.phone, '')
  if (!co.phone?.trim() && !co.email?.trim() && !co.address?.trim()) return ''
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:${v(co.name)};;;;`, `FN:${v(co.name)}`, `ORG:${v(co.name)}`, ...(phone ? [`TEL;TYPE=WORK:${v(phone)}`] : []), ...(co.email?.trim() ? [`EMAIL:${v(co.email)}`] : []), ...(co.address?.trim() ? [`ADR;TYPE=WORK:;;${v(co.address)};;;;`] : []), 'END:VCARD'].join('\r\n')
}
/** Why there is no code to print; blank when there is one. */
export function qrProblem(co: Seller, q: ContactQr): string {
  if (qrText(co, q)) return ''
  return q.opens === 'link' ? q.to.trim() ? 'This is not a web address. It looks like https://www.yourcompany.ae' : 'Enter the web address the code opens.'
    : q.opens === 'whatsapp' ? 'Enter the WhatsApp number with its country code, such as +971 50 123 4567.' : 'The company has no phone, email or address yet. Add them in Settings, Company Profile.'
}
export const QR_WORDS: Record<ContactQr['opens'], string> = { card: 'Scan to save our contact', whatsapp: 'Scan to chat on WhatsApp', link: 'Scan to open' }
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const drawn = new Map<string, string>()
function svgOf(text: string): string {
  const was = drawn.get(text)
  if (was !== undefined) return was
  // the drawing reads one byte a letter, so Arabic goes in as its UTF-8 bytes
  const q = qrcode(0, 'M'); let svg = ''
  try { q.addData(Array.from(new TextEncoder().encode(text), b => String.fromCharCode(b)).join('')); q.make(); svg = q.createSvgTag({ cellSize: 3, margin: 9, scalable: true }) } catch { /* more than a code can hold */ }
  if (drawn.size > 20) drawn.clear()
  drawn.set(text, svg)
  return svg
}
/** The code with its words, or nothing when it has nothing to open. */
export function contactQr(co: Seller, q: ContactQr): string {
  const text = qrText(co, q), svg = text && svgOf(text)
  return svg ? `<figure class="cq" data-contact-qr="${esc(text)}">${svg}<figcaption>${esc(q.words.trim() || QR_WORDS[q.opens])}</figcaption></figure>` : ''
}
export const qrAt = (co: Seller, c: PaperContact, spot: Spot) => spot !== 'off' && c.qr === spot ? contactQr(co, c.code) : ''

/* ---------- the parts of a page ---------- */
/** For pages on lib/customerPaper's sheet (cq- classes) and for the older ones (lib/letterhead) alike. */
export const CONTACT_CSS = `
.cq{margin:0;width:27mm;flex:none;text-align:center}.cq svg{display:block;width:27mm;height:27mm}.cq figcaption{font-size:7.4pt;line-height:1.3;margin-top:.8mm;overflow-wrap:anywhere}
.cq-top{display:flex;gap:6mm;align-items:flex-start;min-width:0}.cq-side{flex:none;max-width:88mm;text-align:right;overflow-wrap:anywhere}.cq-side p{margin:0;font-size:8.6pt;max-width:70mm;margin-inline-start:auto}.cq-row{display:flex;justify-content:flex-end;align-items:flex-start;gap:5mm}
.cq-foot{display:flex;gap:8mm;margin-top:6mm;break-inside:avoid;align-items:flex-end}.cq-foot>div{flex:1 1 0;min-width:0;display:flex;gap:4mm;align-items:center;font-size:8.6pt;line-height:1.5}.cq-foot p{margin:0;overflow-wrap:anywhere}
.cq-foot .center{justify-content:center;text-align:center}.cq-foot .right{flex-direction:row-reverse;text-align:right}`
const lines = (list: { key: Detail; value: string }[]) => list.map(x => `<p data-contact="${x.key}">${esc(x.value)}</p>`).join('')
/** The logo or the title, with what stands at the top on the other side. `inner` comes back as it was when nothing does. */
export function besideHead(inner: string, co: Seller, c: PaperContact, kind = ''): string {
  const text = lines(detailsAt(co, c, 'side', kind)), qr = qrAt(co, c, 'side')
  return text || qr ? `<div class="cq-side"><div class="cq-row">${qr}${inner}</div>${text}</div>` : inner
}
/** The company's block with the code beside it, when it stands there. */
export const withTopQr = (inner: string, co: Seller, c: PaperContact) => { const qr = qrAt(co, c, 'top'); return qr ? `<div class="cq-top">${inner}${qr}</div>` : inner }
/** The details and the code after everything else on the document; nothing when none stands there. */
export function contactFoot(co: Seller, c: PaperContact, kind = ''): string {
  const at = (s: Spot) => { const text = lines(detailsAt(co, c, s, kind)), qr = qrAt(co, c, s); return qr + (text && `<div>${text}</div>`) }
  const l = at('left'), m = at('center'), r = at('right')
  return l || m || r ? `<section class="cq-foot" data-print="contact"><div class="left">${l}</div>${m ? `<div class="center">${m}</div>` : ''}<div class="right">${r}</div></section>` : ''
}
