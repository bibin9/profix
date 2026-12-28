/* Opening a customer document: every Preview button goes through showPaper, which opens the one full-screen viewer
   (components/DocumentViewer). While a PDF for email or WhatsApp is being made, the same page is handed over instead. */
import { t as tx, tf } from './i18n'
import type { CompanyProfile, Data } from './types'
import { paperHtml, paperSettings, type Paper, type PaperSettings } from './customerPaper'
import { printHtml } from './printDoc'
import type { WaDraft } from './whatsapp'

export interface PaperView {
  /** The document, made from the data as it is now, so details filled in on the viewer show at once */
  make: (d: Data, s: PaperSettings) => Paper
  /** The customer it goes to: details missing on them are listed above the page */
  customerId?: string
  /** Ageing periods chosen for this statement only; unset, the company's own */
  ageing?: number[]
  /** File name without the extension */
  file: string
  /** WhatsApp from the viewer: the message this document starts with. null: it is sent from its own screen, which records it */
  wa?: ((d: Data) => WaDraft) | null
}
export const companyPaper = (c: CompanyProfile) => paperSettings(c.paper, c.brandColor)
/** The company's design, with the ageing periods chosen for this one document. */
export const paperFor = (c: CompanyProfile, v?: PaperView | null): PaperSettings => ({ ...companyPaper(c), ...(v?.ageing ? { ageing: v.ageing } : {}) })
export const viewHtml = (d: Data, v: PaperView, s = paperFor(d.company, v), fonts = paperFonts()) => paperHtml(v.make(d, s), s, fonts)

let open: ((v: PaperView) => void) | null = null
/** The viewer listens while it is on the screen. */
export const onShowPaper = (fn: ((v: PaperView) => void) | null) => { open = fn }
export function showPaper(d: Data, v: PaperView, capturing: boolean) {
  const s = paperFor(d.company, v)
  if (!capturing && open) open(v)
  else printHtml(viewHtml(d, v, s), v.make(d, s).kind)
}

/** The page's typefaces as @font-face rules with full addresses, read from the app's own stylesheets. */
export function paperFonts(): string {
  if (typeof document === 'undefined') return ''
  const out: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try { rules = sheet.cssRules } catch { continue }
    for (const r of Array.from(rules)) {
      if (!(r instanceof CSSFontFaceRule)) continue
      const css = r.cssText
      if (!/IBM Plex Sans/.test(css) || /font-style:\s*italic/.test(css) || !/font-weight:\s*(400|500|600)/.test(css)) continue
      // English and Arabic only: the other alphabets are not on these pages
      if (/unicode-range/i.test(css) && !/U\+(0{1,4}-|6[0-9a-f]{2}|06)/i.test(css)) continue
      out.push(css.replace(/url\("?([^")]+)"?\)/g, (_, u: string) => `url("${new URL(u, sheet.href ?? document.baseURI).href}")`))
    }
  }
  return out.join('')
}
/** The same rules with the typefaces inside, so an HTML file looks right on any computer, offline too. */
export async function embeddedFonts(): Promise<string> {
  let css = paperFonts()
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
