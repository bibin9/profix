/* A document (invoice, quotation, statement, reminder letter, report) as a real PDF file, made in the browser from the
   same A4 page that Print shows, so it can go into WhatsApp together with the message (13 Dec: "share the PDF with the
   text, today only the text goes"). The page is drawn into a picture with html2canvas, cut into A4 pages between rows
   (never through a line of text), and each page is put in a small PDF of our own. Nothing leaves the browser. */
import { downloadBytes } from './xlsx'

/** A4 in PDF points, and the 14 mm margin the printed page uses. */
const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 39.69
/** The width of the printed content in CSS pixels (A4 is 210 mm; 96 px to the inch), and how many pixels fit on one page. */
const CSS_W = Math.round((210 - 28) / 25.4 * 96), CSS_H = Math.floor((297 - 28) / 25.4 * 96)

export interface PdfPage { jpeg: Uint8Array; w: number; h: number; drawW: number; drawH: number; /** the picture is the whole page, edge to edge (a customer document) */ full?: boolean; /** the paper lies on its side, for a report with many columns */ side?: boolean }

/** A PDF of picture pages (each a JPEG placed at the top-left margin). Small and valid: header, objects, cross-reference table, trailer. */
export function imagesPdf(pages: PdfPage[], title = ''): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []; const offsets: number[] = []; let size = 0
  const put = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length }
  const obj = (n: number, body: (string | Uint8Array)[]) => { offsets[n] = size; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n') }
  const pdfText = (s: string) => `(${s.replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, m => '\\' + m)})`
  put('%PDF-1.4\n'); put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  // 1 catalog, 2 pages, 3 info, then three objects a page: the page, its picture and its drawing instructions
  const kids = pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  obj(2, [`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`])
  obj(3, [`<< /Title ${pdfText(title)} /Producer (PROfixs) >>`])
  pages.forEach((p, i) => {
    const n = 4 + i * 3
    const edge = p.full ? 0 : MARGIN, [pw, ph] = p.side ? [PAGE_H, PAGE_W] : [PAGE_W, PAGE_H]
    const draw = `q ${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${edge.toFixed(2)} ${(ph - edge - p.drawH).toFixed(2)} cm /Im0 Do Q`
    obj(n, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`])
    obj(n + 1, [`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream'])
    obj(n + 2, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`])
  })
  const count = 4 + pages.length * 3
  const xref = size
  put(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`)
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size); let at = 0
  for (const b of parts) { out.set(b, at); at += b.length }
  return out
}

/** How a report of this content width goes on paper: upright as it is; with more columns than fit, on its side; and wider than
 *  that, drawn smaller until the last column is on the page (28 Dec: the last columns of Batches & Expiry were cut off). */
export function paperFor(content: number): { w: number; h: number; side: boolean } {
  if (content <= CSS_W + 1) return { w: CSS_W, h: CSS_H, side: false }
  const w = Math.max(CSS_H, Math.ceil(content))
  return { w, h: Math.floor(CSS_W * w / CSS_H), side: true }
}

/** Where a page may end: under a table row, a box or a paragraph. Takes the lowest one that still fits on the page. */
export function pageBreaks(bottoms: number[], total: number, pageH = CSS_H): number[] {
  const cuts: number[] = []; let top = 0
  const ends = [...new Set(bottoms.map(Math.round))].sort((a, b) => a - b)
  while (total - top > pageH) {
    const fit = ends.filter(y => y > top + pageH * 0.5 && y <= top + pageH)
    const cut = fit.length ? fit[fit.length - 1] : top + pageH
    cuts.push(cut); top = cut
  }
  return cuts
}

/** Millimetres in CSS pixels. */
const mm = (v: number) => v / 25.4 * 96
/** A customer document (lib/customerPaper.ts) runs to the edges of the paper: 17 mm at the foot of each page, for the
 *  closing line and the page number, and 14 mm above every page but the first. */
const FULL_W = Math.round(mm(210)), FULL_H = Math.round(mm(297)), FOOT = Math.round(mm(17)), TOP = Math.round(mm(14))
export interface TableSpan { head: [number, number]; end: number }
/** The slices of a customer document, one a page. A page that starts inside a table repeats the table's heading (head). */
export function paperSlices(bottoms: number[], total: number, tables: TableSpan[], first = FULL_H - FOOT, later = FULL_H - FOOT - TOP): { from: number; to: number; head?: [number, number] }[] {
  const out: { from: number; to: number; head?: [number, number] }[] = []
  const ends = [...new Set(bottoms.map(Math.round))].sort((a, b) => a - b)
  let top = 0
  do {
    const t = top ? tables.find(x => top >= x.head[1] && top < x.end - 1) : undefined
    const room = (top ? later : first) - (t ? t.head[1] - t.head[0] : 0)
    let to = total
    if (total - top > room) { const fit = ends.filter(y => y > top + room * 0.5 && y <= top + room); to = fit.length ? fit[fit.length - 1] : top + room }
    out.push({ from: top, to, ...(t ? { head: t.head } : {}) }); top = to
    // what is left is only the blank edge under the last block: it does not take a page of its own
    if (total - top <= 12 && !ends.some(y => y > top)) break
  } while (top < total)
  return out
}
async function paperPdf(doc: Document, f: HTMLIFrameElement, title: string): Promise<Uint8Array> {
  const { default: html2canvas } = await import('html2canvas-pro')
  const page = doc.querySelector<HTMLElement>('.pp')!
  // the page starts at its own top edge and is only as tall as what is on it
  // the page's typeface goes up to 600: plain bold (700) would be measured in one weight and painted in another
  const fix = doc.createElement('style'); fix.textContent = ':where(b,strong,h1,h2,h3,th){font-weight:600}body{background:#fff!important}.pp{min-height:0!important;margin:0!important;width:794px!important}.pp-main{padding-left:53px!important;padding-right:53px!important}'
  doc.head.appendChild(fix)
  // whole-pixel columns: a fraction of a pixel between two filled cells shows as a line
  for (const t of Array.from(page.querySelectorAll('table'))) {
    const cells = Array.from(t.tHead!.rows[0].cells), at = cells.map(c => c.getBoundingClientRect().right)
    const from = t.getBoundingClientRect().left
    const w = at.map((x, i) => Math.round(x - from) - Math.round(i ? at[i - 1] - from : 0))
    t.style.tableLayout = 'fixed'; cells.forEach((c, i) => { c.style.width = `${w[i]}px` })
  }
  // the closing line goes at the foot of every page, so it never takes a page of its own
  const line = page.querySelector<HTMLElement>('.pp-thanks'), foot = line && await html2canvas(line, { scale: 2, backgroundColor: '#ffffff', logging: false })
  const footAt = line ? Math.round(line.getBoundingClientRect().left) : 0
  if (line) line.style.display = 'none'
  const total = Math.ceil(page.getBoundingClientRect().height)
  f.style.height = `${total}px`
  const box = (e: Element) => e.getBoundingClientRect()
  // a page never ends just under a heading, or inside a block that is kept together
  const keep = Array.from(page.querySelectorAll('.pp-end,.pp-age,.pp-foot,.pp-sign,.pp-figs,.pp-cards,.pp-sum,.pp-head,.pp-pics-row,.pt-keep')).map(box)
  const bottoms = [...Array.from(page.querySelectorAll('tbody tr, .pp-letter p')).filter(e => !e.nextElementSibling?.classList.contains('strong')).map(e => box(e).bottom), ...keep.map(b => b.bottom)].filter(y => !keep.some(k => y > k.top + 1 && y < k.bottom - 1)).map(y => y + 1)
  const tables = Array.from(page.querySelectorAll('table')).map(t => { const h = box(t.tHead!); return { head: [Math.floor(h.top), Math.ceil(h.bottom)] as [number, number], end: box(t).bottom } })
  const scale = 2, slices = paperSlices(bottoms, total, tables)
  const shoot = (y: number, h: number) => html2canvas(page, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, y, height: h, width: FULL_W, windowWidth: FULL_W, windowHeight: total })
  // one picture for a short document; a long one is taken page by page, as a browser limits how tall a picture may be
  const whole = total <= 5000 ? await shoot(0, total) : null
  const heads = new Map<number, HTMLCanvasElement>()
  const pages: PdfPage[] = []
  for (const [i, s] of slices.entries()) {
    const c = document.createElement('canvas'); c.width = FULL_W * scale; c.height = FULL_H * scale
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
    let at = i ? TOP : 0
    const put = async (from: number, to: number, again: boolean) => {
      const h = to - from
      let src = whole, sy = from
      if (!src) { src = again ? heads.get(from) ?? null : null; if (!src) { src = await shoot(from, h); if (again) heads.set(from, src) } sy = 0 }
      g.drawImage(src, 0, Math.round(sy * scale), c.width, Math.round(h * scale), 0, Math.round(at * scale), c.width, Math.round(h * scale)); at += h
    }
    if (s.head) await put(s.head[0], s.head[1], true)
    await put(s.from, s.to, false)
    if (foot) g.drawImage(foot, footAt * scale, c.height - Math.round(mm(4) * scale) - foot.height)
    g.fillStyle = '#566463'; g.font = `${10.5 * scale}px "IBM Plex Sans", sans-serif`; g.textAlign = 'right'
    g.fillText(`${i + 1} / ${slices.length}`, (FULL_W - mm(14)) * scale, (FULL_H - mm(5.5)) * scale)
    pages.push({ jpeg: dataUrlBytes(c.toDataURL('image/jpeg', 0.9)), w: c.width, h: c.height, drawW: PAGE_W, drawH: PAGE_H, full: true })
  }
  return imagesPdf(pages, title)
}

/** The picture is painted with the fonts of the app's own page, while the words are placed with the fonts of the document. A
 *  weight the app has not shown yet (the first PDF after signing in) would be painted in another typeface, with the spaces
 *  between words lost: so every weight the document uses is loaded in the app first. */
async function sameFonts(doc: Document) {
  const text = doc.body.textContent || ' '
  try { await Promise.all(Array.from(doc.fonts).filter(f => f.status === 'loaded').map(f => document.fonts.load(`${f.style} ${f.weight} 16px ${f.family}`, text))) } catch { /* no font loading API */ }
}
/** The document's printable HTML as a PDF file. */
export async function htmlToPdf(html: string, title = ''): Promise<Uint8Array> {
  const { default: html2canvas } = await import('html2canvas-pro')
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true'); f.setAttribute('data-testid', 'pdf-frame'); f.tabIndex = -1
  f.style.cssText = `position:fixed;left:-${CSS_W + 4000}px;top:0;width:${CSS_W}px;height:${CSS_H}px;border:0;background:#fff;visibility:visible`
  document.body.appendChild(f)
  try {
    const doc = f.contentDocument!
    doc.open(); doc.write(html); doc.close()
    // letter spacing makes the picture draw Arabic letter by letter, which breaks the joined letters: none in the PDF
    const fix = doc.createElement('style'); fix.textContent = '.ar, [dir="rtl"], [dir="rtl"] * { letter-spacing: 0 !important }'
    doc.head?.appendChild(fix)
    await new Promise(r => setTimeout(r, 30))
    await Promise.all(Array.from(doc.images).map(im => im.complete ? null : new Promise(r => { im.onload = im.onerror = r })))
    try { await (doc as Document & { fonts?: FontFaceSet }).fonts?.ready } catch { /* no font loading API */ }
    await sameFonts(doc)
    if (doc.querySelector('.pp')) { f.style.width = `${FULL_W}px`; return await paperPdf(doc, f, title) }
    const body = doc.body
    const paper = paperFor(Math.max(body.scrollWidth, doc.documentElement.scrollWidth, ...Array.from(body.querySelectorAll('table')).map(x => x.getBoundingClientRect().right + parseFloat(getComputedStyle(body).marginRight || '0'))))
    if (paper.side) f.style.width = `${paper.w}px`
    const total = Math.ceil(Math.max(body.scrollHeight, doc.documentElement.scrollHeight))
    f.style.height = `${total}px`
    const bottoms = Array.from(body.querySelectorAll('tr, .box, .note, .grid, .end, .sig, .aging, .top, p, h1, h2, pre, .foot, table'))
      .map(e => (e as HTMLElement).getBoundingClientRect().bottom + 2)
    const scale = 2
    // one picture for a short report; a long one is taken a few pages at a time, as a browser limits how tall a picture may be
    const shoot = (y: number, height: number) => html2canvas(body, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, y, width: paper.w, windowWidth: paper.w, height, windowHeight: total })
    const BAND = 5 * paper.h
    let canvas = await shoot(0, Math.min(total, BAND)), from = 0
    const cuts = [...pageBreaks(bottoms, total, paper.h), total]
    const pages: PdfPage[] = []; let top = 0
    for (const cut of cuts) {
      const hCss = Math.max(1, cut - top)
      const c = document.createElement('canvas'); c.width = Math.round(paper.w * scale); c.height = Math.round(hCss * scale)
      const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      if (cut > from + BAND) { from = top; canvas = await shoot(from, Math.min(total - from, BAND)) }
      g.drawImage(canvas, 0, Math.round((top - from) * scale), c.width, c.height, 0, 0, c.width, c.height)
      const jpeg = dataUrlBytes(c.toDataURL('image/jpeg', 0.88))
      const drawW = (paper.side ? PAGE_H : PAGE_W) - 2 * MARGIN
      pages.push({ jpeg, w: c.width, h: c.height, drawW, drawH: drawW * hCss / paper.w, side: paper.side })
      top = cut
    }
    return imagesPdf(pages, title)
  } finally { f.remove() }
}
const dataUrlBytes = (u: string) => { const bin = atob(u.slice(u.indexOf(',') + 1)); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b }

/** A phone or tablet, where the share sheet puts the file and the message into WhatsApp together. On a computer
 *  WhatsApp opens on the customer's chat instead and the PDF is downloaded beside it. */
export const touchDevice = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches && typeof navigator !== 'undefined' && 'share' in navigator
export const pdfFile = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name, { type: 'application/pdf' })
export const canShareFile = (file: File) => { try { return touchDevice() && !!navigator.canShare?.({ files: [file] }) } catch { return false } }

export const canShareFiles = (files: File[]) => { try { return touchDevice() && !!navigator.canShare?.({ files }) } catch { return false } }
/** On a computer whose browser can hand files to its apps (Chrome and Edge on Windows, Safari on a Mac): the share window,
 *  where the WhatsApp app can be picked, gets the PDF itself. */
export const canShareFromComputer = (file: File) => { try { return !touchDevice() && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files: [file] }) } catch { return false } }
export async function sharePdf(x: { bytes: Uint8Array; name: string; text: string }): Promise<'shared' | 'cancelled' | 'failed'> {
  try { await navigator.share({ files: [pdfFile(x.bytes, x.name)], text: x.text, title: x.name }); return 'shared' }
  catch (e) { return (e as Error)?.name === 'AbortError' ? 'cancelled' : 'failed' }
}

/** Send the PDF with the message: the share sheet on a phone (file and text together), otherwise download the PDF and
 *  open WhatsApp with the text. Must be called straight from the click, with the PDF already made, so the browser lets
 *  WhatsApp open. Returns 'shared', 'opened', or 'cancelled' when the person closed the share sheet. */
export async function sendPdfAndText(x: { bytes: Uint8Array; name: string; text: string; link: string; title?: string }): Promise<'shared' | 'opened' | 'cancelled'> {
  const file = pdfFile(x.bytes, x.name)
  if (canShareFile(file)) {
    try { await navigator.share({ files: [file], text: x.text, title: x.title }); return 'shared' }
    catch (e) { if ((e as Error)?.name === 'AbortError') return 'cancelled' /* otherwise fall back to the link */ }
  }
  window.open(x.link, '_blank', 'noopener')
  downloadBytes(x.name, x.bytes, 'application/pdf')
  return 'opened'
}
/** Open the PDF in a new tab to look at it before sending. */
export function viewPdf(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000)
}
