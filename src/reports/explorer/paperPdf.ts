/* The Explorer's paper as a PDF file: A4 pages cut between rows, the table's heading again on every page, and a page number.
   It is drawn into a picture and cut the way lib/docPdf does it for documents. */
import { imagesPdf, paperFor, paperSlices, type PdfPage } from '../../lib/docPdf'

/** The rows drawn into a PDF; a longer report goes to the browser's own Save as PDF, which has no limit. */
export const PDF_MAX = 1000
const FOOT = 26, GAP = 6
export async function paperPdf(html: string, title: string, pageWord: (n: number, of: number) => string): Promise<Uint8Array> {
  const { default: html2canvas } = await import('html2canvas-pro')
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true'); f.setAttribute('data-testid', 'pdf-frame'); f.tabIndex = -1
  const start = paperFor(0)
  f.style.cssText = `position:fixed;left:-9000px;top:0;width:${start.w}px;height:${start.h}px;border:0;background:#fff`
  document.body.appendChild(f)
  try {
    const doc = f.contentDocument!
    doc.open(); doc.write(html); doc.close()
    await new Promise(r => setTimeout(r, 30))
    await Promise.all(Array.from(doc.images).map(im => im.complete ? null : new Promise(r => { im.onload = im.onerror = r })))
    const body = doc.body, wide = /size: A4 landscape/.test(html)
    if (wide) f.style.width = `${paperFor(start.w + 2).w}px`
    const need = Math.max(body.scrollWidth, ...Array.from(body.querySelectorAll('table')).map(x => x.getBoundingClientRect().width))
    const paper = paperFor(wide ? Math.max(need, start.w + 2) : need)
    f.style.width = `${paper.w}px`
    const total = Math.ceil(body.scrollHeight); f.style.height = `${total}px`
    const box = (e: Element) => e.getBoundingClientRect()
    const bottoms = Array.from(body.querySelectorAll('tbody tr, .sub, .end, .top, .lh-title')).map(e => box(e).bottom + 1)
    const tables = Array.from(body.querySelectorAll('table')).filter(x => x.tHead).map(x => { const h = box(x.tHead!); return { head: [Math.floor(h.top), Math.ceil(h.bottom)] as [number, number], end: box(x).bottom } })
    const room = paper.h - FOOT
    const slices = paperSlices(bottoms, total, tables, room, room), scale = 2, BAND = 5 * paper.h
    const shoot = (y: number, height: number) => html2canvas(body, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, y, width: paper.w, windowWidth: paper.w, height, windowHeight: total })
    const heads = new Map<number, HTMLCanvasElement>()
    for (const s of slices) if (s.head && !heads.has(s.head[0])) heads.set(s.head[0], await shoot(s.head[0], s.head[1] - s.head[0]))
    let from = 0, sheet = await shoot(0, Math.min(total, BAND))
    const pages: PdfPage[] = []
    for (const [i, s] of slices.entries()) {
      if (s.to > from + BAND) { from = s.from; sheet = await shoot(from, Math.min(total - from, BAND)) }
      const c = document.createElement('canvas'); c.width = Math.round(paper.w * scale); c.height = Math.round(paper.h * scale)
      const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height)
      const head = s.head && heads.get(s.head[0]); if (head) g.drawImage(head, 0, 0)
      const h = Math.round((s.to - s.from) * scale)
      g.drawImage(sheet, 0, Math.round((s.from - from) * scale), c.width, h, 0, head ? head.height : 0, c.width, h)
      g.fillStyle = '#64748b'; g.font = `${10 * scale * paper.w / (paper.side ? 1040 : 720)}px sans-serif`; g.textAlign = 'center'
      g.fillText(pageWord(i + 1, slices.length), c.width / 2, c.height - GAP * scale)
      const url = c.toDataURL('image/jpeg', 0.9), bin = atob(url.slice(url.indexOf(',') + 1)), jpeg = new Uint8Array(bin.length)
      for (let k = 0; k < bin.length; k++) jpeg[k] = bin.charCodeAt(k)
      const drawW = (paper.side ? 841.89 : 595.28) - 2 * 39.69 // the 14 mm margin of lib/docPdf
      pages.push({ jpeg, w: c.width, h: c.height, drawW, drawH: drawW * paper.h / paper.w, side: paper.side })
    }
    return imagesPdf(pages, title)
  } finally { f.remove() }
}
