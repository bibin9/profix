/* The one A4 design behind every document a customer receives (quotation, order, delivery note, invoice, credit note,
   receipt, statement). A document is described as a Paper; the company's own choices (look, colour, what is shown) are
   PaperSettings, so a user can change them from the document itself and every document follows.
   The page is one self-contained HTML string: the same string is the preview, the PDF, the HTML file and the print. */

import { footHtml, isRich, richHtml } from './richText'
import type { PaperLayout } from './paperTemplate'
import { templateBody, templateCss } from './templatePage'
import { CONTACT_CSS, STANDARD_CONTACT, besideHead, contactFoot, detailsAt, readContact, withTopQr, type PaperContact } from './companyContact'

export const PAPER_LOOKS = [['cards', 'Summary cards'], ['band', 'Colour header'], ['letterhead', 'White letterhead'], ['plain', 'Plain black']] as const
export type PaperLook = typeof PAPER_LOOKS[number][0]
export interface PaperSettings {
  look: PaperLook
  accent: string
  /** Arabic beside the English titles and column names */
  arabic: boolean
  /** Parts switched off, by PartKey */
  hide: string[]
  /** Columns and item details switched off, as "document kind:key", so a quotation can differ from an invoice */
  hideCols: string[]
  /** The company's own closing message; blank keeps the document's own */
  message: string
  /** Document types that print the items' pictures in a part above the signatures (31 Dec, client): quotations and sales orders until the company chooses.
   *  A print template may say so for itself (PaperLayout.pictures). */
  pictures: string[]
  /** Last day of each ageing period on statements: [30, 60, 90] gives 1–30, 31–60, 61–90 and over 90 days */
  ageing: number[]
  /** Where the company's own address, phone, email and QR code stand (2 Jan, client). A print template places them as its own blocks. */
  contact: PaperContact
  /** The print template in use and its page (lib/paperTemplate): the look and the hidden parts above then do not apply. Never saved with the company's own design. */
  template?: string
  layout?: PaperLayout
}
export const DEFAULT_PAPER: PaperSettings = { look: 'cards', accent: '#0f5c63', arabic: true, hide: [], hideCols: [], message: '', pictures: ['quotation', 'sales-order'], ageing: [30, 60, 90], contact: STANDARD_CONTACT }
export const PAPER_PARTS = [
  ['logo', 'Company logo'], ['summary', 'Amount highlight'], ['figures', 'Account summary'], ['words', 'Amount in words'], ['bank', 'Bank details'],
  ['qr', 'QR code'], ['aging', 'Ageing summary'], ['message', 'Closing message'], ['terms', 'Notes and terms'], ['signature', 'Signatures'],
] as const
export type PartKey = typeof PAPER_PARTS[number][0]
export const AGEING_MAX = 10
export const AGEING_LAST = 3650

export interface PaperCol { key: string; label: string; ar?: string; num?: boolean; /** can the user switch it off */ optional?: boolean }
export interface PaperParty { label: [string, string]; name: string; code?: string; attn: string; phone: string; email: string; address: string[]; trn: string; taxNo?: [string, string]; /** a place, a person or words of our own in the party's box: nobody to name a file after */ own?: boolean }
export interface PaperRow {
  cells: Record<string, string>
  /** Quiet lines under the item, each a detail the user can switch off by its key */
  notes?: { key: string; text: string; /** kept with bold words and lists (lib/richText) */ rich?: boolean }[]
  strong?: boolean
  /** a heading across the table */
  section?: string
  /** The address of the item's picture, made by itemPic (lib/itemPic) */
  pic?: string
  /** The item's code, for tests and for whoever reads the HTML file */
  line?: string
  /** test ids by column, on the screen's preview only */
  ids?: Record<string, string>
}
export interface PaperTable { cols: PaperCol[]; rows: PaperRow[] }
export interface Paper extends PaperTable {
  kind: string
  /** For a supplier or the office: the closing message written for customers is not printed on it */
  office?: boolean
  title: [string, string]; no: string
  /** Under the title: the period of a statement */
  period?: string
  seller: { name: string; address: string; phone: string; email: string; trn: string; logo?: string; signature?: string; bank?: string; terms?: string; footer?: string; tagline?: string }
  party: PaperParty
  facts: { label: string; ar?: string; value: string }[]
  /** The one figure the customer looks for first */
  summary?: { label: string; ar?: string; value: string; sub?: string; late?: boolean }
  /** Opening balance, invoices, payments and so on, as boxes above the entries */
  figures?: { label: string; ar?: string; value: string; tone?: 'in' | 'out' }[]
  /** Item details under the item name that can be switched off */
  details?: { key: string; label: string }[]
  /** A letter's text, in place of the table */
  letter?: { subject: string; body: string }
  empty?: string
  extra?: (PaperTable & { title: string })[]
  totals: { label: string; ar?: string; value: string; sub?: string; strong?: boolean; id?: string }[]
  words?: string
  aging?: { label: string; ar?: string; value: string; share: number; late?: boolean }[]
  agingNote?: string
  qr?: { /** SVG markup made by qrSvg */ svg: string; text: string }
  message?: string
  signatures?: { label: string; ar?: string; image?: boolean }[]
}

export const escHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const esc = escHtml
export const IMAGE = /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/
export const COLOUR = /^#[0-9a-f]{6}$/i
const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))

/** Does this document print the items' pictures? The template's own choice, else the company's for the document type. */
export const picturesOn = (s: PaperSettings, kind: string) => s.layout?.pictures ?? s.pictures.includes(kind)
/** How many item pictures stand side by side on the paper. */
const PICS_ACROSS = 5
/** The items' pictures in a part of their own above the signatures, so the items table stays compact (client, 31 Dec). Each item
 *  is there once, with the number of its line; an item without a picture is left out. */
export function picturesPart(p: Paper, s: PaperSettings, ids = false): string {
  if (!picturesOn(s, p.kind)) return ''
  const seen = new Map<string, { pic: string; name: string; nos: string[] }>()
  for (const [i, r] of p.rows.entries()) if (r.pic) { const no = r.cells.no ?? String(i + 1), was = seen.get(r.line ?? r.pic); if (was) was.nos.push(no); else seen.set(r.line ?? r.pic, { pic: r.pic, name: (r.cells.item ?? '').split('\n')[0], nos: [no] }) }
  const all = [...seen.values()]
  if (!all.length) return ''
  const rows = Array.from({ length: Math.ceil(all.length / PICS_ACROSS) }, (_, n) => all.slice(n * PICS_ACROSS, (n + 1) * PICS_ACROSS))
  // the heading stays with the first row of pictures, and a row is never cut by the end of a page
  return `<section class="pp-pics"${ids ? ' data-testid="paper-pictures"' : ''}>${rows.map((row, n) => `<div class="pp-pics-row">${n ? '' : `<h3 class="pp-h"><span>Item pictures${s.arabic ? ' <span dir="rtl" lang="ar">صور الأصناف</span>' : ''}</span></h3>`}<div class="pp-pics-set">${row.map(x => `<figure><span><img src="${escHtml(x.pic)}" alt=""></span><figcaption>${escHtml(x.nos.join(', '))}. ${escHtml(x.name)}</figcaption></figure>`).join('')}</div></div>`).join('')}</section>`
}

/** White or near-black, whichever reads better on the colour (a pale brand colour keeps readable text). */
export function inkOn(hex: string): string {
  const v = channels(hex).map(c => c / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const l = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0573 ? '#ffffff' : '#14201f'
}
/** The colour thinned with white: 0.07 is a faint wash of it. */
export const washOf = (hex: string, part: number) => '#' + channels(hex).map(c => Math.round(255 - (255 - c) * part).toString(16).padStart(2, '0')).join('')

/** What the company saved, over the standard: anything missing or out of range falls back to the standard. */
export function paperSettings(saved: Partial<PaperSettings> | undefined, brand?: string): PaperSettings {
  const s = { ...DEFAULT_PAPER, ...(brand && COLOUR.test(brand) ? { accent: brand.toLowerCase() } : {}), ...(saved ?? {}) }
  return { ...s, look: PAPER_LOOKS.some(([k]) => k === s.look) ? s.look : DEFAULT_PAPER.look, accent: COLOUR.test(s.accent) ? s.accent : DEFAULT_PAPER.accent, pictures: Array.isArray(s.pictures) ? s.pictures : DEFAULT_PAPER.pictures, ageing: ageingProblem(s.ageing) ? DEFAULT_PAPER.ageing : s.ageing, contact: readContact(s.contact) }
}
/** Why these ageing periods cannot be used; blank when they can. */
export function ageingProblem(days: number[]): string {
  if (!days.length || days.length > AGEING_MAX) return `Enter 1 to ${AGEING_MAX} periods.`
  if (days.some(n => !Number.isInteger(n) || n < 1 || n > AGEING_LAST)) return 'Each period ends on a whole number of days, from 1 to 3,650.'
  return days.some((n, i) => i > 0 && n <= days[i - 1]) ? 'Each period must end later than the one before it.' : ''
}
/** What is open, sorted into the ageing periods. days: how many days past the due date (0 or less is not due). */
export function ageingRows(open: { days: number; amount: number }[], limits: number[]): { label: string; amount: number; late: boolean }[] {
  const sum = (from: number, to: number) => Math.round(open.filter(o => o.days >= from && o.days <= to).reduce((s, o) => s + o.amount, 0) * 100) / 100
  return [{ label: 'Not due', amount: sum(-Infinity, 0), late: false },
    ...limits.map((n, i) => ({ label: `${(limits[i - 1] ?? 0) + 1}–${n} days`, amount: sum((limits[i - 1] ?? 0) + 1, n), late: true })),
    { label: `Over ${limits[limits.length - 1]} days`, amount: sum(limits[limits.length - 1] + 1, Infinity), late: true }]
}

export const paperCss = (s: PaperSettings): string => s.layout ? templateCss(s, s.layout, standardCss(s)) : standardCss(s)
function standardCss(s: PaperSettings): string {
  const a = COLOUR.test(s.accent) ? s.accent : DEFAULT_PAPER.accent
  // an accent too pale to read as text is only used as a fill
  const text = inkOn(a) === '#ffffff' ? a : '#14201f'
  return `
@page{size:A4;margin:14mm 0 14mm;@bottom-right{content:counter(page) " / " counter(pages);font:8pt "IBM Plex Sans",sans-serif;color:#566463;padding-right:14mm}}
@page:first{margin-top:0}
.pp,.pp *{box-sizing:border-box}
.pp{--a:${a};--on:${inkOn(a)};--at:${text};--ink:#14201f;--mute:#566463;--line:#d5dddc;--wash:${washOf(a, 0.06)};--wash2:${washOf(a, 0.13)};
 font:400 9.4pt/1.5 "IBM Plex Sans","IBM Plex Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif;letter-spacing:0;text-align:left;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
.pp p,.pp h1,.pp h2,.pp h3{margin:0;font-weight:inherit;font-size:inherit}
.pp-lab [dir=rtl],.pp dt [dir=rtl],.pp h1 [dir=rtl]{display:inline-block}
.pp [dir=rtl]{font-family:"IBM Plex Sans Arabic","IBM Plex Sans",Tahoma,sans-serif;unicode-bidi:isolate}
.pp-head{display:flex;justify-content:space-between;gap:12mm;padding:10mm 14mm 6mm}
.pp-logo{display:block;max-height:16mm;max-width:52mm;object-fit:contain;margin-bottom:3mm}
.pp-co b{display:block;font-size:14pt;line-height:1.2;font-weight:600;margin-bottom:1.5mm}
.pp-co{max-width:95mm;font-size:8.6pt;overflow-wrap:anywhere}
.pp-title{text-align:right;flex:none;max-width:85mm}
.pp-title h1{font-size:23pt;line-height:1.05;font-weight:600;letter-spacing:-.015em}
.pp-title [dir=rtl]{display:block;font-size:13pt;line-height:1.5;font-weight:500}
.pp-title p{margin-top:1.5mm;font-size:11pt;font-weight:500}
.pp-main{padding:0 14mm 2mm}
.pp-who{display:grid;grid-template-columns:1.25fr 1fr;gap:12mm;padding:6mm 0 5mm}
.pp-lab{color:var(--mute);font-size:8.4pt}
.pp-who h2{font-size:13pt;line-height:1.3;font-weight:600;margin:.5mm 0 1.5mm}
.pp-kv{display:grid;grid-template-columns:auto 1fr;gap:.6mm 5mm;margin:0}.pp-kv dt{color:var(--mute)}.pp-kv dd{margin:0;overflow-wrap:anywhere}
.pp-facts{align-content:start;grid-template-columns:1fr auto}.pp-facts dd{text-align:right;font-weight:500}.pp-facts [dir=rtl]{font-size:8pt}
.pp-sum{display:flex;justify-content:space-between;align-items:center;gap:8mm;background:var(--wash);padding:4mm 6mm;margin-bottom:4mm;break-inside:avoid}
.pp-sum strong{font-size:19pt;line-height:1.1;font-weight:600;color:var(--at);white-space:nowrap}.pp-sum .late{color:#a3271f;font-weight:500}
.pp-figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(30mm,1fr));gap:3mm;margin-bottom:5mm;break-inside:avoid}.pp-figs div{border:.25mm solid var(--line);padding:2.6mm 3.5mm}
.pp-figs b{display:block;font-size:12.5pt;line-height:1.35;font-weight:600;white-space:nowrap}.pp-figs .out b{color:var(--at)}.pp-figs .in b{color:#0a7a55}
.pp-h{font-size:12pt!important;font-weight:600!important;color:var(--at);margin:5mm 0 2mm!important;break-after:avoid;display:flex;justify-content:space-between;align-items:baseline;gap:6mm}.pp-h small{font-size:8.4pt;font-weight:400;color:var(--mute)}
.pp table{width:100%;border-collapse:collapse}
.pp thead{display:table-header-group}.pp tr{break-inside:avoid}.pp tr.strong{break-before:avoid}
.pp th{text-align:left;vertical-align:bottom;font-weight:500;font-size:8.4pt;line-height:1.35;padding:2.2mm 2mm;border-bottom:.5mm solid var(--at)}
.pp th [dir=rtl]{display:block;color:var(--mute);font-weight:400;text-align:inherit}
.pp td{padding:2.1mm 2mm;vertical-align:top;border-bottom:.2mm solid var(--line)}.pp td small{display:block;color:var(--mute);font-size:8.2pt;line-height:1.4}
.pp .n{text-align:right;white-space:nowrap}.pp .k{white-space:nowrap}.pp th:first-child,.pp td:first-child{padding-left:0}.pp th:last-child,.pp td:last-child{padding-right:0}
.pp-pics{padding-top:2mm}.pp-pics-row{break-inside:avoid;padding-top:3mm}.pp-pics-row .pp-h{margin-top:0!important}.pp-pics-set{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4mm}
.pp-pics figure{margin:0;min-width:0}.pp-pics figure>span{display:flex;align-items:center;justify-content:center;height:30mm;padding:1.5mm;border:.25mm solid var(--line);background:#fff}.pp-pics img{display:block;max-width:100%;max-height:27mm}.pp-pics figcaption{margin-top:1mm;font-size:8pt;line-height:1.35;color:var(--mute);overflow-wrap:anywhere}
.pp table.many{font-size:.8em}.pp table.many th{white-space:normal;vertical-align:bottom}.pp table.many :is(th,td){padding-left:1mm;padding-right:1mm}
.pp tr.strong td,.pp tr.sec td{font-weight:600}
.pp-end{display:flex;justify-content:space-between;gap:12mm;padding-top:5mm;break-inside:avoid}
.pp-side{flex:1;display:flex;gap:5mm;align-items:flex-start}.pp-qr{width:25mm;flex:none}.pp-qr svg{display:block;width:25mm;height:25mm}
.pp-tot{width:80mm;flex:none;margin:0}.pp-tot div{display:flex;justify-content:space-between;gap:5mm;padding:1.1mm 0}.pp-tot dd{margin:0;white-space:nowrap;text-align:right}.pp-tot dd small{display:block;color:var(--mute);font-size:8pt;font-weight:400}.pp-tot dt [dir=rtl]{color:var(--mute);font-size:8.4pt}
.pp-tot .strong{font-size:12pt;font-weight:600;border-top:.5mm solid var(--at);margin-top:1.5mm;padding-top:2.5mm;color:var(--at)}
.pp-age{padding-top:6mm;break-inside:avoid}.pp-bar{display:flex;height:3mm;gap:.6mm;margin:0 0 2.5mm}.pp-bar i{background:var(--a);min-width:.8mm}.pp-bar .late{background:#a3271f}
.pp-ages{display:grid;gap:3mm}.pp-ages b{display:block;font-weight:600;font-size:10.4pt;white-space:nowrap}.pp-ages .late b{color:#a3271f}
.pp-letter{padding:3mm 0 6mm}.pp-letter h2{font-size:13pt;font-weight:600;margin-bottom:4mm}.pp-letter p{white-space:pre-line;font-size:10pt;line-height:1.6;max-width:165mm}
.pp-foot{display:grid;grid-template-columns:1fr 1fr;gap:5mm 12mm;padding-top:6mm;break-inside:avoid}.pp-foot h2{font-weight:600;margin-bottom:1mm}.pp-foot .wide{grid-column:1/-1}.pp-pre{white-space:pre-line;overflow-wrap:anywhere}.pp-rich{overflow-wrap:anywhere}.pp a{color:inherit}
.pp-sign{display:flex;justify-content:space-between;gap:20mm;padding-top:14mm;break-inside:avoid}.pp-sign div{flex:1;max-width:70mm;border-top:.25mm solid var(--ink);padding-top:1.5mm;position:relative;font-size:8.6pt}.pp-sign img{position:absolute;bottom:100%;left:0;max-height:16mm;max-width:52mm}
.pp-thanks{color:var(--mute);font-size:8pt;margin-top:5mm;padding-top:2.5mm;border-top:.2mm solid var(--line);break-inside:avoid}
.pp.band .pp-head{background:var(--a);color:var(--on)}.pp.band .pp-logo{background:#fff;padding:1.5mm 2mm}
.pp.letterhead .pp-head{padding-bottom:6mm;margin:0;position:relative}.pp.letterhead .pp-head::after{content:"";position:absolute;left:14mm;right:14mm;bottom:0;height:.7mm;background:var(--a)}
.pp.letterhead .pp-title h1,.pp.letterhead .pp-co b{color:var(--at)}
.pp.letterhead .pp-sum{background:none;border-top:.2mm solid var(--line);border-bottom:.2mm solid var(--line);padding-inline:0}
.pp.plain{--a:#14201f;--at:#14201f;--on:#ffffff}.pp.plain .pp-head{padding-bottom:4mm}.pp.plain .pp-title h1{font-size:17pt}.pp.plain .pp-who{padding:4mm 0;border-top:.3mm solid var(--ink)}
.pp.plain .pp-sum{background:none;border:.3mm solid var(--ink);padding:2.5mm 4mm}.pp.plain .pp-sum strong{font-size:13pt}.pp.plain td{padding-block:1.6mm}.pp.plain .late,.pp.plain .late b,.pp.plain .pp-figs b{color:var(--ink)}.pp.plain .pp-bar{display:none}
.pp.cards{border-top:3mm solid var(--a)}
.pp.cards .pp-head{padding:7mm 0 4.5mm;margin:0 14mm;border-bottom:.25mm solid var(--line)}.pp.cards .pp-co b{font-size:16pt;color:var(--at)}.pp.cards .pp-co p{color:var(--mute)}.pp.cards .pp-logo{margin:0;max-height:20mm;max-width:60mm;object-position:right top}
.pp-top{display:flex;justify-content:space-between;align-items:flex-end;gap:10mm;padding:5mm 0 4.5mm}.pp-top h1{font-size:25pt;line-height:1.1;font-weight:600;letter-spacing:-.02em;color:var(--at)}.pp-top h1 [dir=rtl]{font-size:14pt;font-weight:500;letter-spacing:0;padding-left:2mm;color:var(--mute)}
.pp-top>div>p{color:var(--mute);font-size:10.5pt}.pp-ref{text-align:right;flex:none}.pp-ref b{display:block;font-weight:600;color:var(--at);font-size:11pt}.pp-top .pp-ref p{font-size:9pt}
.pp-cards{display:grid;grid-template-columns:1.4fr 1fr;gap:5mm;break-inside:avoid}.pp-cards.one{grid-template-columns:1fr}.pp-card{border-radius:2.5mm;background:var(--wash);padding:4.5mm 5.5mm}.pp-card h2{font-size:13.5pt;line-height:1.3;font-weight:600;color:var(--at);margin:.8mm 0 1.6mm}.pp-card .pp-kv{gap:.3mm 4mm;font-size:9pt}
.pp-due{background:var(--a);color:var(--on);display:flex;flex-direction:column}.pp-due>p{font-weight:500}.pp-due strong{font-size:20pt;line-height:1.3;font-weight:600;white-space:nowrap}.pp-due>span{display:block;border-top:.25mm solid var(--on);margin-top:2.5mm;padding-top:2.5mm}
.pp-strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(32mm,1fr));gap:3mm 5mm;margin:4.5mm 0 0;break-inside:avoid}.pp-strip dt{color:var(--mute);font-size:8.4pt}.pp-strip dd{margin:0;font-weight:500;overflow-wrap:anywhere}
.pp.cards .pp-figs{margin-bottom:0}.pp.cards .pp-figs div{border-radius:2.5mm}.pp.cards .pp-figs b{font-size:13.5pt}
.pp.cards table{border-collapse:separate;border-spacing:0;margin-top:5mm}.pp.cards .pp-h+table{margin-top:0}
.pp.cards th{background:var(--a);color:var(--on);border:0;vertical-align:middle;padding:2.6mm 2.4mm}.pp.cards th [dir=rtl]{color:inherit}.pp.cards th:first-child{border-radius:1.6mm 0 0 0;padding-left:3.5mm}.pp.cards th:last-child{border-radius:0 1.6mm 0 0;padding-right:3.5mm}
.pp.cards td{padding:2.2mm 2.4mm}.pp.cards td:first-child{padding-left:3.5mm}.pp.cards td:last-child{padding-right:3.5mm;font-weight:500}.pp.cards tbody tr:nth-child(odd) td{background:${washOf(a, 0.035)}}
.pp.cards tbody tr.strong td{background:var(--wash2);color:var(--at);font-size:10.4pt;padding-block:2.8mm;border:0;font-weight:600}.pp.cards tbody tr.sec td{background:var(--wash2);color:var(--at)}
.pp.cards .pp-tot .strong{background:var(--wash2);border:0;border-radius:1.6mm;padding:2.6mm 3.5mm;margin-top:2mm}.pp.cards .pp-tot div:not(.strong){padding-inline:3.5mm}
.pp.cards .pp-bar{display:none}.pp.cards .pp-ages div{border-radius:2mm;padding:2.6mm 3mm;background:#f2f5f5}.pp.cards .pp-ages b{color:#7a8685;font-size:11.5pt}
.pp.cards .pp-ages .a0{background:#e8f5ef}.pp.cards .pp-ages .a0 *{color:#0a7a55}.pp.cards .pp-ages .a1{background:#fdf3e3}.pp.cards .pp-ages .a1 *{color:#9a5b05}.pp.cards .pp-ages .a2{background:#fcece3}.pp.cards .pp-ages .a2 *{color:#a8410f}.pp.cards .pp-ages .a3{background:#fbe6e4}.pp.cards .pp-ages .a3 *{color:#a3271f}
.pp-empty{padding:5mm 0 2mm}
.pp.cards .pp-foot h2{font-size:11pt;color:var(--at)}${CONTACT_CSS}
.cq{color:#14201f}.pp-head .cq{background:#fff}.pp-title .cq-side,.cq-row .pp-title{max-width:none}
`
}

/** The page's content, to put in a preview or inside paperHtml. ids: test ids on the figures (the screen's preview only). */
export function paperBody(p: Paper, s: PaperSettings, ids = false): string {
  if (s.layout) return templateBody(p, s, s.layout, ids)
  const on = (k: PartKey) => !s.hide.includes(k)
  const shown = (key: string) => !s.hideCols.includes(`${p.kind}:${key}`)
  const ar = (t?: string) => s.arabic && t ? ` <span dir="rtl" lang="ar">${esc(t)}</span>` : ''
  const id = (t?: string) => ids && t ? ` data-testid="${esc(t)}"` : ''
  const cards = s.look === 'cards'
  const table = (t: PaperTable, testid?: string) => {
    const cols = t.cols.filter(c => !c.optional || shown(c.key))
    return `<table${id(testid)}${cols.length > 9 ? ' class="many"' : ''}><thead><tr>${cols.map(c => `<th${c.num ? ' class="n"' : ''}>${esc(c.label)}${ar(c.ar)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => r.section !== undefined
      ? `<tr class="sec"><td colspan="${cols.length}">${esc(r.section)}</td></tr>`
      : `<tr${r.strong ? ' class="strong"' : ''}${r.line ? ` data-line="${esc(r.line)}"` : ''}>${cols.map(c => { const [top, ...under] = (r.cells[c.key] ?? '').split('\n')
        const notes = c.key === 'item' ? (r.notes ?? []).filter(n => n.text && shown(n.key)).map(n => `<small data-print="${esc(n.key)}">${n.rich && isRich(n.text) ? richHtml(n.text) : esc(n.text)}</small>`).join('') : ''
        return `<td${c.num ? ' class="n"' : c.key === 'doc' || c.key === 'date' || c.key === 'due' ? ' class="k"' : ''}${id(r.ids?.[c.key])}>${c.key === 'item' ? `<b>${esc(top)}</b>` : esc(top)}${under.map(u => `<small>${esc(u)}</small>`).join('')}${notes}</td>` }).join('')}</tr>`).join('')}</tbody></table>`
  }
  const co = p.seller, w = p.party
  const logo = on('logo') && co.logo && IMAGE.test(co.logo) ? `<img class="pp-logo" src="${esc(co.logo)}" alt="">` : ''
  // each detail stands where the company put it; the standard is all of them under the name
  const under = detailsAt(co, s.contact, 'top', p.kind), own = (k: string) => under.find(x => x.key === k)?.value ?? ''
  const seller = `<b>${esc(co.name)}</b><p>${esc(own('address'))}</p><p>${[own('phone'), own('email')].filter(Boolean).map(esc).join('<br>')}</p>${co.trn ? `<p>TRN ${esc(co.trn)}</p>` : ''}`
  const kv = ([[w.label[0] === 'Supplier' ? 'Supplier code' : 'Customer code', w.code ?? ''], ['Attention', w.attn], ['Phone', w.phone], ['Email', w.email], ['Address', w.address.filter(Boolean).join(', ')], ['TRN', w.trn], ...(w.taxNo?.[1] ? [w.taxNo] : [])] as [string, string][]).filter(([, v]) => v)
  const who = `<p class="pp-lab">${esc(w.label[0])}${ar(w.label[1])}</p><h2 data-print="party">${esc(w.name)}</h2><dl class="pp-kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
  const facts = p.facts.filter(f => f.value)
  // beside the title: three when that is all there is, else two and the rest in a row under the customer
  const top = facts.length > 3 ? 2 : 3
  const sum = p.summary && on('summary') ? p.summary : undefined
  const head = cards ? `<header class="pp-head">${withTopQr(`<div class="pp-co">${seller}</div>`, co, s.contact)}${besideHead(logo, co, s.contact, p.kind)}</header>
<div class="pp-main"><section class="pp-top"><div><h1>${esc(p.title[0])}${ar(p.title[1])}</h1>${p.period ? `<p>${esc(p.period)}</p>` : ''}</div><div class="pp-ref"><b>${esc(p.no)}</b>${facts.slice(0, top).map(f => `<p>${esc(f.label)}: ${esc(f.value)}</p>`).join('')}</div></section>
<section class="pp-cards${sum ? '' : ' one'}"><div class="pp-card">${who}</div>${sum ? `<div class="pp-card pp-due"><p>${esc(sum.label)} ${ar(sum.ar)}</p><strong>${esc(sum.value)}</strong>${sum.sub ? `<span>${esc(sum.sub)}</span>` : ''}</div>` : ''}</section>
${facts.length > top ? `<dl class="pp-strip">${facts.slice(top).map(f => `<div><dt>${esc(f.label)}${ar(f.ar)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : ''}`
    : `<header class="pp-head">${withTopQr(`<div class="pp-co">${logo}${seller}</div>`, co, s.contact)}
${besideHead(`<div class="pp-title"><h1>${esc(p.title[0])}</h1>${ar(p.title[1])}<p>${esc(p.no)}</p></div>`, co, s.contact, p.kind)}</header>
<div class="pp-main"><section class="pp-who"><div>${who}</div>
<dl class="pp-kv pp-facts">${[...(p.period ? [{ label: 'Period', ar: 'الفترة', value: p.period }] : []), ...facts].map(f => `<dt>${esc(f.label)}${ar(f.ar)}</dt><dd>${esc(f.value)}</dd>`).join('')}</dl></section>
${sum ? `<section class="pp-sum"><div><p>${esc(sum.label)} ${ar(sum.ar)}</p>${sum.sub ? `<p class="${sum.late ? 'late' : 'pp-lab'}">${esc(sum.sub)}</p>` : ''}</div><strong>${esc(sum.value)}</strong></section>` : ''}`
  const h = (title: string, note = '') => `<h3 class="pp-h"><span>${esc(title)}</span>${note ? `<small>${esc(note)}</small>` : ''}</h3>`
  const note = (title: string, text: string | undefined, mark: string, rich = false) => text?.trim() ? `<div data-print="${mark}"><h2>${title}</h2>${rich && isRich(text) ? `<div class="pp-rich">${richHtml(text.trim())}</div>` : `<p class="pp-pre">${esc(text.trim())}</p>`}</div>` : ''
  const notes = [on('bank') ? note(p.aging || p.letter ? 'Payment instructions' : 'Bank details', co.bank, 'bank') : '', on('message') ? note('Please note', (p.office ? '' : s.message.trim()) || p.message, 'message', !p.office && !!s.message.trim()) : '', on('terms') ? note('Notes and terms', co.terms, 'notes', true) : ''].filter(Boolean)
  const side = `${p.qr && on('qr') ? `<div class="pp-qr" data-qr="${esc(p.qr.text)}">${p.qr.svg}</div>` : ''}${p.words && on('words') ? `<div><p class="pp-lab">Amount in words</p><p>${esc(p.words)}</p></div>` : ''}`
  return `<div class="pp ${s.look}" data-doc="${esc(p.kind)}" dir="ltr">
${head}
${p.figures?.length && on('figures') ? `${h('Account summary')}<section class="pp-figs">${p.figures.map(f => `<div${f.tone ? ` class="${f.tone}"` : ''}><span class="pp-lab">${esc(f.label)}${ar(f.ar)}</span><b>${esc(f.value)}</b></div>`).join('')}</section>` : ''}
${p.letter ? `<section class="pp-letter"><h2>${esc(p.letter.subject)}</h2><p>${esc(p.letter.body)}</p></section>` : `${p.figures ? h('Transaction details') : ''}${p.rows.length ? table(p, p.kind === 'statement' ? 'st-ledger' : p.kind === 'outstanding' ? 'st-outstanding' : 'paper-lines') : `<div${id(p.kind === 'outstanding' ? 'st-outstanding' : undefined)}><p class="pp-empty"${id(p.kind === 'outstanding' ? 'st-none' : 'paper-empty')}>${esc(p.empty)}</p></div>`}`}
${(p.extra ?? []).map(t => `${h(t.title)}${table(t)}`).join('')}
${side || p.totals.length ? `<section class="pp-end"><div class="pp-side">${side}</div>
${p.totals.length ? `<dl class="pp-tot">${p.totals.map(t => `<div${t.strong ? ' class="strong"' : ''}><dt>${esc(t.label)}${ar(t.ar)}</dt><dd><span${id(t.id)}>${esc(t.value)}</span>${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</dd></div>`).join('')}</dl>` : ''}</section>` : ''}
${p.aging && on('aging') ? `<section class="pp-age"${id('st-aging')}>${h('Outstanding ageing', p.agingNote)}<div class="pp-bar">${p.aging.filter(x => x.share > 0).map(x => `<i style="flex:${x.share}"${x.late ? ' class="late"' : ''}></i>`).join('')}</div><div class="pp-ages" style="grid-template-columns:repeat(${p.aging.length > 6 ? Math.ceil(p.aging.length / 2) : p.aging.length},1fr)">${p.aging.map((x, i) => `<div class="${x.share > 0 ? `a${Math.min(i, 3)}${x.late ? ' late' : ''}` : ''}"><span class="pp-lab">${esc(x.label)}${ar(x.ar)}</span><b>${esc(x.value)}</b></div>`).join('')}</div></section>` : ''}
${notes.length ? `<section class="pp-foot">${notes.map((x, i) => i === notes.length - 1 && notes.length % 2 ? x.replace('<div ', '<div class="wide" ') : x).join('')}</section>` : ''}
${picturesPart(p, s, ids)}
${p.signatures?.length && on('signature') ? `<section class="pp-sign">${p.signatures.map(x => `<div>${x.image && co.signature && IMAGE.test(co.signature) ? `<img src="${esc(co.signature)}" alt="" data-print="signature">` : ''}${esc(x.label)} ${ar(x.ar)}</div>`).join('')}</section>` : ''}
${contactFoot(co, s.contact, p.kind)}<div class="pp-thanks foot">${footHtml(co.footer)}${co.tagline ?? ''}</div>
</div></div>`
}

/** The whole page: preview, PDF, HTML file and print all use this one string. `fonts` is @font-face CSS to embed. */
export const paperHtml = (p: Paper, s: PaperSettings, fonts = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(p.title[0])} ${esc(p.no)}</title><style>${fonts}${paperCss(s)}
html,body{margin:0}@media screen{body{background:#e6ebea}.pp{width:210mm;min-height:297mm;margin:0 auto}}</style></head><body>${paperBody(p, s)}</body></html>`
