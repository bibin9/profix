/* The one A4 design behind every document a customer receives (quotation, order, delivery note, invoice, credit note,
   receipt, statement). A document is described as a Paper; the company's own choices (look, colour, what is shown) are
   PaperSettings, so a user can change them from the document itself and every document follows.
   The page is one self-contained HTML string: the same string is the preview, the PDF, the HTML file and the print. */

export type PaperLook = 'band' | 'letterhead' | 'plain'
export interface PaperSettings {
  look: PaperLook
  accent: string
  /** Arabic beside the English titles and column names */
  arabic: boolean
  /** Parts switched off, by PartKey */
  hide: string[]
  /** Columns switched off, by column key */
  hideCols: string[]
  /** The company's own closing message; blank keeps the document's own */
  message: string
}
export const DEFAULT_PAPER: PaperSettings = { look: 'band', accent: '#0f5c63', arabic: true, hide: [], hideCols: [], message: '' }
export const PAPER_PARTS = [
  ['logo', 'Company logo'], ['summary', 'Amount highlight'], ['words', 'Amount in words'], ['bank', 'Bank details'],
  ['qr', 'QR code'], ['aging', 'Ageing summary'], ['message', 'Closing message'], ['signature', 'Signatures'],
] as const
export type PartKey = typeof PAPER_PARTS[number][0]

export interface PaperCol { key: string; label: string; ar?: string; num?: boolean; /** can the user switch it off */ optional?: boolean }
export interface PaperParty { label: [string, string]; name: string; attn: string; phone: string; email: string; address: string[]; trn: string }
export interface Paper {
  title: [string, string]; no: string
  seller: { name: string; address: string; phone: string; email: string; trn: string; logo?: string; signature?: string; bank?: string; footer?: string }
  party: PaperParty
  facts: { label: string; ar?: string; value: string }[]
  /** The one figure the customer looks for first */
  summary?: { label: string; ar?: string; value: string; sub?: string; late?: boolean }
  cols: PaperCol[]
  /** Cell text by column key. `sub` is a second quiet line under the cell. */
  rows: { cells: Record<string, string>; sub?: Record<string, string>; strong?: boolean }[]
  empty?: string
  totals: { label: string; ar?: string; value: string; strong?: boolean }[]
  words?: string
  aging?: { label: string; ar?: string; value: string; share: number; late?: boolean }[]
  /** SVG markup made by qrSvg */
  qr?: string
  message?: string
  signatures?: { label: string; ar?: string; image?: boolean }[]
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const IMAGE = /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/
const COLOUR = /^#[0-9a-f]{6}$/i

/** White or near-black, whichever reads better on the colour (a pale brand colour keeps readable text). */
export function inkOn(hex: string): string {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const l = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0573 ? '#ffffff' : '#14201f'
}

export function paperCss(s: PaperSettings): string {
  const a = COLOUR.test(s.accent) ? s.accent : DEFAULT_PAPER.accent
  // an accent too pale to read as text is only used as a fill
  const text = inkOn(a) === '#ffffff' ? a : '#14201f'
  return `
@page{size:A4;margin:14mm 0 12mm;@bottom-right{content:counter(page) " / " counter(pages);font:8pt "IBM Plex Sans",sans-serif;color:#5d6b6a;padding-right:14mm}}
@page:first{margin-top:0}
.pp,.pp *{box-sizing:border-box}
.pp{--a:${a};--on:${inkOn(a)};--at:${text};--ink:#14201f;--mute:#566463;--line:#d5dddc;--wash:color-mix(in srgb,${a} 7%,#fff);
 font:9.4pt/1.5 "IBM Plex Sans","IBM Plex Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif;color:var(--ink);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
.pp p,.pp h1,.pp h2{margin:0;font-weight:inherit;font-size:inherit}
.pp [dir=rtl]{font-family:"IBM Plex Sans Arabic","IBM Plex Sans",Tahoma,sans-serif;unicode-bidi:isolate}
.pp-head{display:flex;justify-content:space-between;gap:12mm;padding:10mm 14mm 6mm}
.pp-logo{display:block;max-height:15mm;max-width:52mm;object-fit:contain;margin-bottom:3mm}
.pp-co b{display:block;font-size:14pt;line-height:1.2;font-weight:600;margin-bottom:1.5mm}
.pp-co{max-width:95mm;font-size:8.6pt}
.pp-title{text-align:right;flex:none}
.pp-title h1{font-size:23pt;line-height:1.05;font-weight:600;letter-spacing:-.015em}
.pp-title [dir=rtl]{display:block;font-size:13pt;line-height:1.5;font-weight:500}
.pp-title p{margin-top:1.5mm;font-size:11pt;font-weight:500}
.pp-main{padding:0 14mm}
.pp-who{display:grid;grid-template-columns:1.25fr 1fr;gap:12mm;padding:6mm 0 5mm}
.pp-lab{color:var(--mute);font-size:8.4pt}.pp-lab [dir=rtl]{margin-left:2mm}
.pp-who h2{font-size:13pt;line-height:1.3;font-weight:600;margin:.5mm 0 1.5mm}
.pp-kv{display:grid;grid-template-columns:auto 1fr;gap:.6mm 5mm;margin:0}.pp-kv dt{color:var(--mute)}.pp-kv dd{margin:0;overflow-wrap:anywhere}
.pp-facts{align-content:start;grid-template-columns:1fr auto}.pp-facts dd{text-align:right;font-weight:500}
.pp-sum{display:flex;justify-content:space-between;align-items:center;gap:8mm;background:var(--wash);padding:4mm 6mm;margin-bottom:4mm;break-inside:avoid}
.pp-sum strong{font-size:19pt;line-height:1.1;font-weight:600;color:var(--at);white-space:nowrap}.pp-sum .late{color:#a3271f;font-weight:500}
.pp table{width:100%;border-collapse:collapse}
.pp thead{display:table-header-group}.pp tr{break-inside:avoid}
.pp th{text-align:left;vertical-align:bottom;font-weight:500;font-size:8.4pt;line-height:1.35;padding:2.2mm 2mm;border-bottom:.5mm solid var(--at)}
.pp th [dir=rtl]{display:block;color:var(--mute);font-weight:400;text-align:inherit}
.pp td{padding:2.1mm 2mm;vertical-align:top;border-bottom:.2mm solid var(--line)}.pp td small{display:block;color:var(--mute);font-size:8.2pt;line-height:1.4}
.pp .n{text-align:right;white-space:nowrap}.pp th:first-child,.pp td:first-child{padding-left:0}.pp th:last-child,.pp td:last-child{padding-right:0}
.pp tr.strong td{font-weight:600}
.pp-end{display:flex;justify-content:space-between;gap:12mm;padding-top:5mm;break-inside:avoid}
.pp-side{flex:1;display:flex;gap:5mm;align-items:flex-start}.pp-qr{width:25mm;flex:none}.pp-qr svg{display:block;width:25mm;height:25mm}
.pp-tot{width:78mm;flex:none;margin:0}.pp-tot div{display:flex;justify-content:space-between;gap:5mm;padding:1.1mm 0}.pp-tot dd{margin:0;white-space:nowrap}.pp-tot dt [dir=rtl]{color:var(--mute);font-size:8.4pt;margin-left:2mm}
.pp-tot .strong{font-size:12pt;font-weight:600;border-top:.5mm solid var(--at);margin-top:1.5mm;padding-top:2.5mm;color:var(--at)}
.pp-age{padding-top:7mm;break-inside:avoid}.pp-bar{display:flex;height:3mm;gap:.6mm;margin:0 0 2.5mm}.pp-bar i{background:var(--a);min-width:.8mm}.pp-bar .late{background:#a3271f}
.pp-ages{display:grid;grid-template-columns:repeat(5,1fr);gap:4mm}.pp-ages b{display:block;font-weight:600;font-size:10.4pt}.pp-ages .late b{color:#a3271f}
.pp-foot{display:grid;grid-template-columns:1fr 1fr;gap:12mm;padding-top:6mm;break-inside:avoid}.pp-foot h2{font-weight:600;margin-bottom:1mm}.pp-foot .wide{grid-column:1/-1}.pp-pre{white-space:pre-line;overflow-wrap:anywhere}
.pp-sign{display:flex;justify-content:space-between;gap:20mm;padding-top:15mm;break-inside:avoid}.pp-sign div{flex:1;max-width:70mm;border-top:.25mm solid var(--ink);padding-top:1.5mm;position:relative;font-size:8.6pt}.pp-sign img{position:absolute;bottom:100%;left:0;max-height:16mm;max-width:52mm}
.pp-thanks{color:var(--mute);font-size:8.4pt;padding:3mm 0 0}
.pp.band .pp-head{background:var(--a);color:var(--on)}
.pp.letterhead .pp-head{padding-bottom:6mm;margin:0;position:relative}.pp.letterhead .pp-head::after{content:"";position:absolute;left:14mm;right:14mm;bottom:0;height:.7mm;background:var(--a)}
.pp.letterhead .pp-title h1,.pp.letterhead .pp-co b{color:var(--at)}
.pp.letterhead .pp-sum{background:none;border-top:.2mm solid var(--line);border-bottom:.2mm solid var(--line);padding-inline:0}
.pp.plain{--a:#14201f;--at:#14201f}.pp.plain .pp-head{padding-bottom:4mm}.pp.plain .pp-title h1{font-size:17pt}.pp.plain .pp-who{padding:4mm 0;border-top:.3mm solid var(--ink)}
.pp.plain .pp-sum{background:none;border:.3mm solid var(--ink);padding:2.5mm 4mm;margin-bottom:4mm}.pp.plain .pp-sum strong{font-size:13pt}.pp.plain td{padding-block:1.6mm}.pp.plain .late,.pp.plain .late b{color:var(--ink)}.pp.plain .pp-bar{display:none}
`
}

/** The page's content, to put in a preview or inside paperHtml. */
export function paperBody(p: Paper, s: PaperSettings): string {
  const on = (k: PartKey) => !s.hide.includes(k)
  const ar = (t?: string) => s.arabic && t ? `<span dir="rtl" lang="ar">${esc(t)}</span>` : ''
  const cols = p.cols.filter(c => !(c.optional && s.hideCols.includes(c.key)))
  const co = p.seller, w = p.party
  const kv = ([['Attention', w.attn], ['Phone', w.phone], ['Email', w.email], ['Address', w.address.filter(Boolean).join(', ')], ['TRN', w.trn]] as const).filter(([, v]) => v)
  const message = s.message.trim() || p.message || ''
  const bank = on('bank') && co.bank?.trim()
  return `<div class="pp ${s.look}">
<header class="pp-head"><div class="pp-co">${on('logo') && co.logo && IMAGE.test(co.logo) ? `<img class="pp-logo" src="${esc(co.logo)}" alt="">` : ''}<b>${esc(co.name)}</b><p>${esc(co.address)}</p><p>${esc(co.phone)}<br>${esc(co.email)}</p><p>TRN ${esc(co.trn)}</p></div>
<div class="pp-title"><h1>${esc(p.title[0])}</h1>${ar(p.title[1])}<p>${esc(p.no)}</p></div></header>
<div class="pp-main">
<section class="pp-who"><div><p class="pp-lab">${esc(w.label[0])}${ar(w.label[1])}</p><h2>${esc(w.name)}</h2><dl class="pp-kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
<dl class="pp-kv pp-facts">${p.facts.filter(f => f.value).map(f => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd>`).join('')}</dl></section>
${p.summary && on('summary') ? `<section class="pp-sum"><div><p>${esc(p.summary.label)} ${ar(p.summary.ar)}</p>${p.summary.sub ? `<p class="${p.summary.late ? 'late' : 'pp-lab'}">${esc(p.summary.sub)}</p>` : ''}</div><strong>${esc(p.summary.value)}</strong></section>` : ''}
${p.rows.length ? `<table><thead><tr>${cols.map(c => `<th${c.num ? ' class="n"' : ''}>${esc(c.label)}${ar(c.ar)}</th>`).join('')}</tr></thead><tbody>${p.rows.map(r => `<tr${r.strong ? ' class="strong"' : ''}>${cols.map(c => `<td${c.num ? ' class="n"' : ''}>${esc(r.cells[c.key])}${r.sub?.[c.key] ? `<small>${esc(r.sub[c.key])}</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p>${esc(p.empty)}</p>`}
<section class="pp-end"><div class="pp-side">${p.qr && on('qr') ? `<div class="pp-qr">${p.qr}</div>` : ''}${p.words && on('words') ? `<div><p class="pp-lab">Amount in words</p><p>${esc(p.words)}</p></div>` : ''}</div>
${p.totals.length ? `<dl class="pp-tot">${p.totals.map(t => `<div${t.strong ? ' class="strong"' : ''}><dt>${esc(t.label)}${ar(t.ar)}</dt><dd>${esc(t.value)}</dd></div>`).join('')}</dl>` : ''}</section>
${p.aging && on('aging') ? `<section class="pp-age"><div class="pp-bar">${p.aging.filter(x => x.share > 0).map(x => `<i style="flex:${x.share}"${x.late ? ' class="late"' : ''}></i>`).join('')}</div><div class="pp-ages">${p.aging.map(x => `<div${x.late && x.share > 0 ? ' class="late"' : ''}><span class="pp-lab">${esc(x.label)}</span><b>${esc(x.value)}</b></div>`).join('')}</div></section>` : ''}
${bank || (message && on('message')) ? `<section class="pp-foot">${bank ? `<div><h2>Bank details</h2><p class="pp-pre">${esc(co.bank!.trim())}</p></div>` : ''}${message && on('message') ? `<div${bank ? '' : ' class="wide"'}><h2>Please note</h2><p class="pp-pre">${esc(message)}</p></div>` : ''}</section>` : ''}
${p.signatures?.length && on('signature') ? `<section class="pp-sign">${p.signatures.map(x => `<div>${x.image && co.signature && IMAGE.test(co.signature) ? `<img src="${esc(co.signature)}" alt="">` : ''}${esc(x.label)} ${ar(x.ar)}</div>`).join('')}</section>` : ''}
${co.footer ? `<p class="pp-thanks">${esc(co.footer)}</p>` : ''}
</div></div>`
}

/** The whole page: preview, PDF, HTML file and print all use this one string. `fonts` is @font-face CSS to embed. */
export const paperHtml = (p: Paper, s: PaperSettings, fonts = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(p.title[0])} ${esc(p.no)}</title><style>${fonts}${paperCss(s)}
html,body{margin:0}@media screen{body{background:#e6ebea}.pp{width:210mm;min-height:297mm;margin:0 auto}}</style></head><body>${paperBody(p, s)}</body></html>`
