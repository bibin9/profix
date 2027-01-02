/* Opening a customer document: every Preview button goes through showPaper, which opens the one full-screen viewer
   (components/DocumentViewer). While a PDF for email or WhatsApp is being made, the same page is handed over instead. */
import { t as tx, tf } from './i18n'
import type { CompanyProfile, Data } from './types'
import { paperHtml, paperSettings, type Paper, type PaperSettings } from './customerPaper'
import { TEMPLATE_FONTS, templateFor, withTemplate, type TemplateFont } from './paperTemplate'
import { printHtml } from './printDoc'
import type { WaDraft } from './whatsapp'
import { docFile, safeName } from './fileName'

export interface PaperView {
  /** The document, made from the data as it is now, so details filled in on the viewer show at once */
  make: (d: Data, s: PaperSettings) => Paper
  /** The customer it goes to: details missing on them are listed above the page */
  customerId?: string
  /** Ageing periods chosen for this statement only; unset, the company's own */
  ageing?: number[]
  /** What its file name starts from: its number, or words of its own (viewFile adds the party) */
  file: string
  /** WhatsApp from the viewer: the message this document starts with. null: it is sent from its own screen, which records it */
  wa?: ((d: Data) => WaDraft) | null
}
export const companyPaper = (c: CompanyProfile) => paperSettings(c.paper, c.brandColor)
/** How a document type is drawn: the print template the company chose for it, or else the company's one design. */
export const kindPaper = (c: CompanyProfile, kind: string): PaperSettings => { const s = companyPaper(c), t = templateFor(c, kind); return t ? withTemplate(s, t) : s }
/** The design this document opens with, with the ageing periods chosen for it alone. */
export function paperFor(c: CompanyProfile, v?: PaperView | null, d?: Data): PaperSettings {
  const ageing = v?.ageing ? { ageing: v.ageing } : {}, s = { ...companyPaper(c), ...ageing }
  return v && d && Object.keys(c.paperUse ?? {}).length ? { ...kindPaper(c, v.make(d, s).kind), ...ageing } : s
}
export const viewHtml = (d: Data, v: PaperView, s = paperFor(d.company, v, d), fonts = paperFonts(s.layout?.font)) => paperHtml(v.make(d, s), s, fonts)

/** The name this document is saved, printed and sent under, without the ending. */
export function viewFile(d: Data, v: PaperView, p: Paper): string {
  // a statement, a reminder or a payslip already says what it is and its date in its own words
  const plain = safeName(v.file) === safeName(p.no)
  return docFile(d.company, { no: v.file, party: p.party.own ? '' : p.party.name, ...(plain ? { type: p.title[0], date: p.facts.find(f => f.label === 'Date')?.value } : {}) })
}

let open: ((v: PaperView) => void) | null = null
/** The viewer listens while it is on the screen. */
export const onShowPaper = (fn: ((v: PaperView) => void) | null) => { open = fn }
export function showPaper(d: Data, v: PaperView, capturing: boolean) {
  const s = paperFor(d.company, v, d)
  if (!capturing && open) open(v)
  else { const p = v.make(d, s); printHtml(viewHtml(d, v, s), p.kind, viewFile(d, v, p)) }
}

/** The page's typefaces as @font-face rules with full addresses, read from the app's own stylesheets. font: the template's own. */
export function paperFonts(font: TemplateFont = 'plex'): string {
  if (typeof document === 'undefined') return ''
  const face = TEMPLATE_FONTS.find(f => f.id === font)?.face, mine = new RegExp(`IBM Plex Sans${face && face !== 'IBM Plex Sans' ? `|${face}` : ''}`)
  const out: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try { rules = sheet.cssRules } catch { continue }
    for (const r of Array.from(rules)) {
      if (!(r instanceof CSSFontFaceRule)) continue
      const css = r.cssText
      if (!mine.test(css) || /font-style:\s*italic/.test(css) || !(/font-weight:\s*(400|500|600)/.test(css) || (face === 'Carlito' && /Carlito/.test(css)))) continue
      // English and Arabic only: the other alphabets are not on these pages
      if (/unicode-range/i.test(css) && !/U\+(0{1,4}-|6[0-9a-f]{2}|06)/i.test(css)) continue
      out.push(css.replace(/url\("?([^")]+)"?\)/g, (_, u: string) => `url("${new URL(u, sheet.href ?? document.baseURI).href}")`))
    }
  }
  return out.join('')
}
/** The same rules with the typefaces inside, so an HTML file looks right on any computer, offline too. */
export async function embeddedFonts(font?: TemplateFont): Promise<string> {
  let css = paperFonts(font)
  for (const u of new Set([...css.matchAll(/url\("(https?:[^"]+\.woff2[^"]*)"\)/g)].map(m => m[1]))) {
    try {
      const b = new Uint8Array(await (await fetch(u)).arrayBuffer())
      let bin = ''
      for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192))
      css = css.split(u).join(`data:font/woff2;base64,${btoa(bin)}`)
    } catch { /* the page falls back to the computer's own typeface */ }
  }
  // the older .woff beside each .woff2 is not needed once the typeface is inside
  return css.replace(/,\s*url\("[^"]+\.woff"\)\s*format\("woff"\)/g, '')
}

/** An ageing period's name on the screen ("31–60 days"), in the reader's language. The printed page keeps English. */
export function ageingLabel(l: string): string {
  const over = /^Over (\d+) days$/.exec(l), span = /^(\d+)–(\d+) days$/.exec(l)
  return over ? tf('Over {n} days', { n: over[1] }) : span ? tf('{a}–{b} days', { a: span[1], b: span[2] }) : tx(l)
}
