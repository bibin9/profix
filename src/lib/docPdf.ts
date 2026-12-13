/* A document (invoice, quotation, statement, reminder letter, report) as a real PDF file, made in the browser from the
   same A4 page that Print shows, so it can go into WhatsApp together with the message (13 Dec: "share the PDF with the
   text, today only the text goes"). The page is drawn into a picture with html2canvas, cut into A4 pages between rows
   (never through a line of text), and each page is put in a small PDF of our own. Nothing leaves the browser. */
import { downloadBytes } from './xlsx'

/** A4 in PDF points, and the 14 mm margin the printed page uses. */
const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 39.69
/** The width of the printed content in CSS pixels (A4 is 210 mm; 96 px to the inch), and how many pixels fit on one page. */
const CSS_W = Math.round((210 - 28) / 25.4 * 96), CSS_H = Math.floor((297 - 28) / 25.4 * 96)

export interface PdfPage { jpeg: Uint8Array; w: number; h: number; drawW: number; drawH: number }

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
  obj(3, [`<< /Title ${pdfText(title)} /Producer (PROfix) >>`])
  pages.forEach((p, i) => {
    const n = 4 + i * 3
    const draw = `q ${p.drawW.toFixed(2)} 0 0 ${p.drawH.toFixed(2)} ${MARGIN.toFixed(2)} ${(PAGE_H - MARGIN - p.drawH).toFixed(2)} cm /Im0 Do Q`
    obj(n, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`])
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
    const body = doc.body
    const total = Math.ceil(Math.max(body.scrollHeight, doc.documentElement.scrollHeight))
    f.style.height = `${total}px`
    const bottoms = Array.from(body.querySelectorAll('tr, .box, .note, .grid, .end, .sig, .aging, .top, p, h1, h2, pre, .foot, table'))
      .map(e => (e as HTMLElement).getBoundingClientRect().bottom + 2)
    const scale = 2
    const canvas = await html2canvas(body, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, width: CSS_W, windowWidth: CSS_W, height: total, windowHeight: total })
    const cuts = [...pageBreaks(bottoms, total), total]
    const pages: PdfPage[] = []; let top = 0
    for (const cut of cuts) {
      const hCss = Math.max(1, cut - top)
      const c = document.createElement('canvas'); c.width = Math.round(CSS_W * scale); c.height = Math.round(hCss * scale)
      const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      g.drawImage(canvas, 0, Math.round(top * scale), c.width, c.height, 0, 0, c.width, c.height)
      const jpeg = dataUrlBytes(c.toDataURL('image/jpeg', 0.88))
      const drawW = PAGE_W - 2 * MARGIN
      pages.push({ jpeg, w: c.width, h: c.height, drawW, drawH: drawW * hCss / CSS_W })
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
