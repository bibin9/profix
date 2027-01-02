/* The page of a print template (lib/paperTemplate) as HTML and CSS: the same Paper every document is described with, laid out in
   the company's own blocks. It is one self-contained string, like the standard design of lib/customerPaper, so the preview, the
   PDF, the HTML file, the email, WhatsApp and the print are all this one page. */
import { IMAGE, escHtml as esc, inkOn, picturesPart, washOf, type Paper, type PaperSettings, type PaperTable } from './customerPaper'
import { contactQr } from './companyContact'
import { TEMPLATE_FONTS, arrange, mayHide, ownPart, type Block, type PaperLayout } from './paperTemplate'
import { footHtml, isRich, richHtml } from './richText'

/** The standard sheet with every type size made to follow the template's own size, and the template's rules after it. */
export function templateCss(s: PaperSettings, l: PaperLayout, standard: string): string {
  const [page, rest] = [standard.slice(0, standard.indexOf('.pp,.pp *')), standard.slice(standard.indexOf('.pp,.pp *'))]
  const font = TEMPLATE_FONTS.find(f => f.id === l.font) ?? TEMPLATE_FONTS[0], m = l.margin
  const head = l.table === 'colour' || l.table === 'stripes'
  return `${page}${rest.replace(/(\d*\.?\d+)pt\b/g, 'calc($1pt*var(--k,1))')}
.pp.tpl{--k:${l.size / 100};font-family:${font.family},"IBM Plex Sans Arabic","Segoe UI",Tahoma,Arial,sans-serif}
.pt-main{padding:${l.top}mm ${m}mm 2mm}
.pt-row{display:grid;gap:0 9mm;padding-top:3.8mm;align-items:start}.pt-row:first-child{padding-top:${l.top ? 2 : 9}mm}
.pt-cell{min-width:0;display:grid;gap:2.5mm;grid-template-columns:minmax(0,1fr)}
.pt-b{min-width:0;font-size:calc(9.4pt*var(--k));overflow-wrap:anywhere}
.pt-b.center{text-align:center}.pt-b.right{text-align:right}
.pt-b.box{border:.25mm solid var(--line);padding:2.6mm 3.5mm}.pt-b.fill{background:var(--wash);padding:3mm 4mm}.pt-b.colour{background:var(--a);color:var(--on);padding:3mm 4mm}
.pt-b.colour .pp-lab,.pt-b.colour p,.pt-b.colour dt,.pt-b.colour h1,.pt-b.colour h2,.pt-b.colour b,.pt-b.colour strong,.pt-b.colour .late,.pt-b.colour .strong,.pt-b.colour small,.pt-b.colour [dir=rtl]{color:inherit!important}
.pt-band{background:var(--a);color:var(--on);margin:0 -${m}mm;padding:7mm ${m}mm!important}.pt-band+.pt-row{padding-top:6mm}
.pt-band :is(h1,h2,p,b,strong,dt,small,.pp-lab,[dir=rtl]){color:inherit!important}.pt-band .pt-logo img{background:#fff;padding:1.5mm 2mm}
.pt-logo img{display:inline-block;vertical-align:top;height:${l.logo}mm;max-width:100%;object-fit:contain}.pt-logo.left img{object-position:left}.pt-logo.right img{object-position:right}
.pt-company b{display:block;font-size:calc(14pt*var(--k));line-height:1.25;font-weight:600;color:var(--at)}.pt-company p{font-size:calc(8.8pt*var(--k))}
.pt-title h1{font-size:calc(22pt*var(--k));line-height:1.15;font-weight:600;color:var(--at)}.pt-title h1 [dir=rtl]{font-size:calc(13pt*var(--k));font-weight:500;color:var(--mute);margin-inline-start:2mm}.pt-title p{color:var(--mute)}
.pt-number b{font-size:calc(11.5pt*var(--k));font-weight:600}
.pt-party h2{font-size:calc(12.5pt*var(--k));line-height:1.3;font-weight:600;margin:.5mm 0 1.2mm}.pt-kv{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:.6mm 5mm}.pt-kv dt{color:var(--mute)}.pt-kv dd{margin:0;overflow-wrap:anywhere}
.pt-b.center .pt-kv,.pt-b.right .pt-kv{display:block}.pt-b.center .pt-kv>div,.pt-b.right .pt-kv>div{display:block}:is(.pt-b.center,.pt-b.right) .pt-kv :is(dt,dd){display:inline}:is(.pt-b.center,.pt-b.right) .pt-kv dd{margin-inline-start:2mm}
.pt-kv>div{display:contents}.pt-facts .pt-kv dd{font-weight:500}.pt-facts .pt-kv [dir=rtl]{font-size:calc(8pt*var(--k))}
.pt-across{margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(30mm,1fr));gap:2.5mm 5mm}.pt-across dt{color:var(--mute);font-size:calc(8.4pt*var(--k))}.pt-across dd{margin:0;font-weight:500;overflow-wrap:anywhere}
.pt-sum{display:flex;justify-content:space-between;align-items:center;gap:3mm 8mm;flex-wrap:wrap}.pt-sum strong{font-size:calc(17pt*var(--k));line-height:1.15;font-weight:600;color:var(--at);white-space:nowrap}.pt-sum .late{color:#a3271f;font-weight:500}
.pt-b.center .pt-sum,.pt-b.right .pt-sum{display:block}
.pt-line hr{border:0;border-top:.5mm solid var(--a);margin:0}
.pt-b .pp-h:first-child{margin-top:0!important}.pt-b .pp-figs{margin:0}.pt-b .pp-age{padding:0}.pt-b .pp-letter{padding:0}.pt-lines .pp-h:not(:first-child){margin-top:5mm!important}
.pt-b .pp-tot{display:inline-block;text-align:left;width:80mm;max-width:100%}.pt-b h2.pt-h{font-weight:600;margin-bottom:1mm}
.pt-qr svg{display:inline-block;width:25mm;height:25mm}
.pt-contactqr .cq{display:inline-block;max-width:100%;width:calc(27mm*var(--q,1));background:#fff;color:#14201f}.pt-contactqr .cq svg{width:100%;height:auto}.pt-band .cq figcaption{color:#14201f}
.pt-b .pp-sign{padding-top:10mm;gap:12mm}
.tpl th{${head ? 'background:var(--a);color:var(--on);border:0;vertical-align:middle;padding:2.4mm' : 'padding:2.2mm 2mm'}}${head ? '.tpl th [dir=rtl]{color:inherit}.pp.tpl th:first-child,.pp.tpl td:first-child{padding-left:3mm}.pp.tpl th:last-child,.pp.tpl td:last-child{padding-right:3mm}' : ''}
${l.table === 'stripes' ? `.tpl tbody tr:nth-child(even) td{background:${washOf(s.accent, 0.06)}}.pp.tpl td{border:0}.pp.tpl table{border-bottom:.3mm solid var(--a)}` : ''}${l.table === 'grid' ? '.pp.tpl :is(th,td){border:.25mm solid #8b9796;padding:1.5mm 2mm}.pp.tpl th{background:var(--wash2)}.pp.tpl :is(th,td):first-child{padding-left:2mm}.pp.tpl :is(th,td):last-child{padding-right:2mm}' : ''}
.pp.tpl tr.strong td,.pp.tpl tr.sec td{background:var(--wash2)}
.pp.tpl .pp-thanks{margin:5mm ${m}mm 0}
.pt-none{display:none}`
}

/** The page's blocks as they are drawn on this document. ids: marks for the screen (test ids, and data-b on each block for the designer). */
export function templateBody(p: Paper, s: PaperSettings, l: PaperLayout, ids = false): string {
  const co = p.seller, w = p.party
  const shown = (key: string) => !s.hideCols.includes(`${p.kind}:${key}`) && !l.offCols.includes(key)
  const field = (k: string) => !l.off.includes(k)
  const name = (k: string, std: string) => l.labels[k]?.trim() || std
  const ar = (t?: string) => s.arabic && t ? ` <span dir="rtl" lang="ar">${esc(t)}</span>` : ''
  const id = (t?: string) => ids && t ? ` data-testid="${esc(t)}"` : ''
  const h = (title: string, note = '') => `<h3 class="pp-h"><span>${esc(title)}</span>${note ? `<small>${esc(note)}</small>` : ''}</h3>`
  const kv = (list: { label: string; ar?: string; value: string }[], across = false) => list.length ? `<dl class="${across ? 'pt-across' : 'pt-kv'}">${list.map(f => `<div><dt>${esc(f.label)}${ar(f.ar)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : ''
  const table = (t: PaperTable, testid?: string) => {
    const cols = arrange(t.cols.filter(c => !(c.optional && !shown(c.key)) && !(l.offCols.includes(c.key) && mayHide(p.kind, c))), l.order.cols, c => c.key)
    return `<table${id(testid)}${cols.length > 9 ? ' class="many"' : ''}><thead><tr>${cols.map(c => `<th${c.num ? ' class="n"' : ''}${l.widths[c.key] ? ` style="width:${l.widths[c.key]}mm"` : ''}>${esc(name(`col:${c.key}`, c.label))}${ar(c.ar)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => r.section !== undefined
      ? `<tr class="sec"><td colspan="${cols.length}">${esc(r.section)}</td></tr>`
      : `<tr${r.strong ? ' class="strong"' : ''}${r.line ? ` data-line="${esc(r.line)}"` : ''}>${cols.map(c => { const [top, ...under] = (r.cells[c.key] ?? '').split('\n')
        const notes = c.key === 'item' ? (r.notes ?? []).filter(n => n.text && shown(n.key)).map(n => `<small data-print="${esc(n.key)}">${n.rich && isRich(n.text) ? richHtml(n.text) : esc(n.text)}</small>`).join('') : ''
        return `<td${c.num ? ' class="n"' : c.key === 'doc' || c.key === 'date' || c.key === 'due' ? ' class="k"' : ''}${id(r.ids?.[c.key])}>${c.key === 'item' ? `<b>${esc(top)}</b>` : esc(top)}${under.map(u => `<small>${esc(u)}</small>`).join('')}${notes}</td>` }).join('')}</tr>`).join('')}</tbody></table>`
  }
  const words = (title: string, text: string | undefined, mark: string, rich: boolean) => text?.trim() ? `<div data-print="${mark}"><h2 class="pt-h">${esc(title)}</h2>${rich && isRich(text) ? `<div class="pp-rich">${richHtml(text.trim())}</div>` : `<p class="pp-pre">${esc(text.trim())}</p>`}</div>` : ''
  const partyFields = partyList(p).filter(f => f.value && field(`party:${f.key}`))
  const facts = arrange(p.facts.filter(f => f.value && field(`facts:${f.label}`)), l.order.facts, f => f.label).map(f => ({ ...f, label: name(`facts:${f.label}`, f.label) }))
  const inWords = ownWords(p)
  const draw: Record<string, (b: Block) => string> = {
    logo: () => co.logo && IMAGE.test(co.logo) ? `<img src="${esc(co.logo)}" alt="">` : '',
    company: () => arrange(COMPANY_FIELDS, l.order.company, f => f[0]).filter(([k]) => field(`company:${k}`) && !ownPart(l.rows, k) && (co as Record<string, unknown>)[k]).map(([k]) => { const v = esc((co as Record<string, unknown>)[k]), label = name(`company:${k}`, k === 'trn' ? 'TRN' : '')
      return k === 'name' ? `<b>${v}</b>` : `<p>${label ? `${esc(label)} ` : ''}${v}</p>` }).join(''),
    title: () => `<h1>${esc(name(`title:${p.kind}`, p.title[0]))}${ar(p.title[1])}</h1>${p.period ? `<p>${esc(p.period)}</p>` : ''}`,
    number: () => `${l.labels.number?.trim() ? `<span class="pp-lab">${esc(l.labels.number)}</span> ` : ''}<b>${esc(p.no)}</b>`,
    party: () => `${field('party:label') ? `<p class="pp-lab">${esc(name('party:label', w.label[0]))}${ar(w.label[1])}</p>` : ''}<h2 data-print="party">${esc(w.name)}</h2>${kv(arrange(partyFields, l.order.party, f => f.key).map(f => ({ label: name(`party:${f.key}`, f.label), value: f.value })))}`,
    facts: b => kv(facts, b.across),
    summary: () => p.summary ? `<div class="pt-sum"><div><p>${esc(p.summary.label)} ${ar(p.summary.ar)}</p>${p.summary.sub ? `<p class="${p.summary.late ? 'late' : 'pp-lab'}">${esc(p.summary.sub)}</p>` : ''}</div><strong>${esc(p.summary.value)}</strong></div>` : '',
    figures: () => p.figures?.length ? `${h('Account summary')}<section class="pp-figs">${p.figures.map(f => `<div${f.tone ? ` class="${f.tone}"` : ''}><span class="pp-lab">${esc(f.label)}${ar(f.ar)}</span><b>${esc(f.value)}</b></div>`).join('')}</section>` : '',
    lines: () => (p.letter ? `<section class="pp-letter"><h2>${esc(p.letter.subject)}</h2><p>${esc(p.letter.body)}</p></section>` : `${p.figures ? h('Transaction details') : ''}${p.rows.length ? table(p, p.kind === 'statement' ? 'st-ledger' : p.kind === 'outstanding' ? 'st-outstanding' : 'paper-lines')
      : `<div${id(p.kind === 'outstanding' ? 'st-outstanding' : undefined)}><p class="pp-empty"${id(p.kind === 'outstanding' ? 'st-none' : 'paper-empty')}>${esc(p.empty)}</p></div>`}`) + (p.extra ?? []).map(t => `${h(t.title)}${table(t)}`).join(''),
    totals: () => p.totals.length ? `<dl class="pp-tot">${p.totals.map(t => `<div${t.strong ? ' class="strong"' : ''}><dt>${esc(name(`totals:${t.label}`, t.label))}${ar(t.ar)}</dt><dd><span${id(t.id)}>${esc(t.value)}</span>${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</dd></div>`).join('')}</dl>` : '',
    words: () => p.words ? `<p class="pp-lab">${esc(name('words', 'Amount in words'))}</p><p>${esc(p.words)}</p>` : '',
    qr: () => p.qr ? `<div data-qr="${esc(p.qr.text)}">${p.qr.svg}</div>` : '',
    address: () => co.address ? `<p>${esc(co.address)}</p>` : '', phone: () => co.phone ? `<p>${esc(co.phone)}</p>` : '', email: () => co.email ? `<p>${esc(co.email)}</p>` : '',
    contactqr: () => contactQr(co, l.qr ?? s.contact.code),
    aging: () => p.aging ? `<section class="pp-age"${id('st-aging')}>${h('Outstanding ageing', p.agingNote)}<div class="pp-bar">${p.aging.filter(x => x.share > 0).map(x => `<i style="flex:${x.share}"${x.late ? ' class="late"' : ''}></i>`).join('')}</div><div class="pp-ages" style="grid-template-columns:repeat(${p.aging.length > 6 ? Math.ceil(p.aging.length / 2) : p.aging.length},1fr)">${p.aging.map(x => `<div${x.late && x.share > 0 ? ' class="late"' : ''}><span class="pp-lab">${esc(x.label)}${ar(x.ar)}</span><b>${esc(x.value)}</b></div>`).join('')}</div></section>` : '',
    bank: () => words(name('bank', p.aging || p.letter ? 'Payment instructions' : 'Bank details'), co.bank, 'bank', false),
    message: () => words(name('message', 'Please note'), (p.office ? '' : s.message.trim()) || p.message, 'message', !p.office && !!s.message.trim()),
    terms: () => words(name('terms', 'Notes and terms'), co.terms, 'notes', true),
    signature: () => p.signatures?.length ? `<section class="pp-sign">${p.signatures.map(x => `<div>${x.image && co.signature && IMAGE.test(co.signature) ? `<img src="${esc(co.signature)}" alt="" data-print="signature">` : ''}${esc(name(`signature:${x.label}`, x.label))} ${ar(x.ar)}</div>`).join('')}</section>` : '',
  }
  const block = (b: Block) => {
    const kind = b.id.replace(/\d$/, '')
    // switched off on this one document, under Customise
    if ((s.hide as string[]).includes(b.id)) return ''
    // the fields in {brackets} are filled in after the text is made safe, so a customer's name can never be read as HTML
    const html = kind === 'line' ? '<hr>' : kind === 'text' ? fill(l.texts[b.id]?.trim() ? (isRich(l.texts[b.id]) ? `<div class="pp-rich">${richHtml(l.texts[b.id].trim())}</div>` : `<p class="pp-pre">${esc(l.texts[b.id].trim())}</p>`) : '', inWords) : draw[b.id]?.(b) ?? ''
    if (!html && !ids) return ''
    const size = b.id === 'contactqr' ? ` style="--q:${Math.min(250, Math.max(80, b.size ?? 100)) / 100}"` : b.size && b.size !== 100 ? ` style="--k:${Math.round(l.size * Math.min(250, Math.max(50, b.size))) / 10000}"` : ''
    return `<div class="pt-b pt-${kind} ${b.align ?? 'left'}${b.look && b.look !== 'plain' && html ? ` ${b.look}` : ''}${html ? '' : ' pt-none'}"${ids ? ` data-b="${b.id}"` : ''}${size}>${html}</div>`
  }
  // the items' pictures, above the row the signatures stand in, or last on a template without signatures
  const pics = picturesPart(p, s, ids), above = l.rows.findIndex(r => r.cells.some(c => c.items.some(b => b.id === 'signature')))
  const drawn = l.rows.map(r => {
    const cells = r.cells.map(c => c.items.map(block).join(''))
    // a row with nothing on this document takes no room; a column with nothing keeps its place, so the others stay where they were put
    const empty = cells.every(c => !c.replace(/<div class="pt-b [^>]*pt-none"[^>]*><\/div>/g, ''))
    if (empty && !ids) return ''
    return `<div class="pt-row${r.band ? ' pt-band' : ''}${r.cells.some(c => c.items.some(b => b.id === 'lines')) ? '' : ' pt-keep'}${empty ? ' pt-none' : ''}" style="grid-template-columns:${r.cells.map(c => `minmax(0,${c.w}fr)`).join(' ')}">${cells.map(c => `<div class="pt-cell">${c}</div>`).join('')}</div>`
  })
  if (pics) drawn.splice(above < 0 ? drawn.length : above, 0, pics)
  const rows = drawn.join('\n')
  return `<div class="pp tpl" data-doc="${esc(p.kind)}" data-template="${esc(s.template ?? '')}" dir="ltr" style="--on:${inkOn(s.accent)}"><div class="pt-main">
${rows}
</div><div class="pp-thanks foot">${footHtml(co.footer)}${co.tagline ?? ''}</div></div>`
}

export const COMPANY_FIELDS: [string, string][] = [['name', 'Company name'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email'], ['trn', 'TRN']]
/** The customer's (or supplier's) details under the name, as they stand on the standard page. */
export const partyList = (p: Paper) => { const w = p.party; return [{ key: 'code', label: w.label[0] === 'Supplier' ? 'Supplier code' : 'Customer code', value: w.code ?? '' }, { key: 'attn', label: 'Attention', value: w.attn }, { key: 'phone', label: 'Phone', value: w.phone }, { key: 'email', label: 'Email', value: w.email },
  { key: 'address', label: 'Address', value: w.address.filter(Boolean).join(', ') }, { key: 'trn', label: 'TRN', value: w.trn }, { key: 'taxno', label: w.taxNo?.[0] ?? 'Tax number', value: w.taxNo?.[1] ?? '' }] }
/** What {brackets} in the company's own text stand for on this document. */
export function ownWords(p: Paper): Record<string, string> {
  return { ...Object.fromEntries(p.facts.map(f => [f.label, f.value])), Number: p.no, Title: p.title[0], Customer: p.party.name, Contact: p.party.attn, Company: p.seller.name, Total: p.totals.find(t => t.strong)?.value ?? p.summary?.value ?? '' }
}
/** A field the document does not have leaves nothing behind. */
const fill = (html: string, w: Record<string, string>) => { const by = new Map(Object.entries(w).map(([k, v]) => [esc(k).toLowerCase(), v])); return html.replace(/\{([^{}<>]{1,60})\}/g, (_, k: string) => esc(by.get(k.trim().toLowerCase()) ?? '')) }
