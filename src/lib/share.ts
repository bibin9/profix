/* Share any report: PDF (the browser's print to PDF with the report's print header), Excel (every table on the screen,
   numbers kept as numbers) and WhatsApp (a short summary with the totals, and the Excel or PDF file attached where the
   device can share files, otherwise downloaded to attach by hand). Works from what the screen shows, so every report
   gets the same three buttons without each one writing its own export. */
import { writeSheet, type XCell, type XRow } from './xlsx'

export interface ShareTable { caption: string; header: string[]; rows: { cells: string[]; bold?: boolean }[] }
export interface ShareReport { title: string; subtitle: string; company: string; tables: ShareTable[] }

/** "AED 1,234.50", "-1,200", "(350.00)", "12 PCS" → a number; "36.3%", dates, names and dashes stay text. */
export function parseCell(s: string): XCell {
  const t = s.replace(/ /g, ' ').trim()
  if (!t || t === '—' || t === '-') return ''
  if (/%$/.test(t) || /\d{1,2} [A-Z][a-z]{2} \d{4}/.test(t) || /^\d{4}-\d{2}(-\d{2})?$/.test(t)) return t
  const m = t.match(/^(-|\()?\s*(?:[A-Z]{3}\s+)?(-)?([\d,]+(?:\.\d+)?)\)?(?:\s*[A-Z]{2,5})?$/)
  if (!m) return t
  const n = Number(m[3].replace(/,/g, ''))
  if (!Number.isFinite(n) || (m[3].replace(/,/g, '').length > 15)) return t
  return m[1] || m[2] ? -n : n
}

/** One workbook: the report's title lines, then each table (its caption, header and rows, totals in bold). */
export function reportXlsx(r: ShareReport): Uint8Array {
  const [first, ...more] = r.tables
  const toRows = (t: ShareTable): XRow[] => t.rows.map(x => ({ cells: x.cells.map(parseCell), bold: x.bold }))
  const rows: XRow[] = first ? toRows(first) : []
  for (const t of more) rows.push({ cells: [] }, { cells: [t.caption], bold: true }, { cells: t.header, bold: true }, ...toRows(t))
  return writeSheet(r.title, [`${r.company} · ${r.title}`, r.subtitle].filter(Boolean), first?.header ?? [], rows)
}

/** The WhatsApp message: title, period, the totals line of the main table and its first few rows. */
export function whatsAppText(r: ShareReport, maxRows = 5): string {
  const t = r.tables[0]
  const lines = [`*${r.title}*`, r.company + (r.subtitle ? ` · ${r.subtitle}` : '')]
  if (t) {
    const body = t.rows.filter(x => !x.bold && x.cells.some(Boolean))
    const total = t.rows.find(x => x.bold && /^total/i.test(x.cells[0] ?? ''))
    const pick = (cells: string[]) => cells.map((c, i) => c && t.header[i] ? `${t.header[i]}: ${c}` : '').filter(Boolean).slice(0, 4).join(' · ')
    if (body.length) { lines.push(''); for (const x of body.slice(0, maxRows)) lines.push(`• ${pick(x.cells)}`); if (body.length > maxRows) lines.push(`…and ${body.length - maxRows} more`) }
    if (total) lines.push('', `*${total.cells[0]}*: ${total.cells.slice(1).map((c, i) => c && t.header[i + 1] ? `${t.header[i + 1]} ${c}` : '').filter(Boolean).join(' · ')}`)
  }
  lines.push('', 'Sent from PROfix')
  return lines.join('\n')
}
/** A WhatsApp link: to one number when given (digits only, country code first), otherwise WhatsApp asks who to send to. */
export function whatsAppLink(text: string, phone?: string) {
  const to = (phone ?? '').replace(/[^\d]/g, '').replace(/^00/, '')
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`
}
export const fileStem = (title: string, date: string) => `${title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}-${date}`

/** Read the report from the screen: every visible table in the page (not the menus or a side panel). */
export function readReport(root: ParentNode, title: string, subtitle: string, company: string): ShareReport {
  const tables: ShareTable[] = []
  for (const tb of Array.from(root.querySelectorAll('table'))) {
    if ((tb as HTMLElement).closest('.drawer-wrap, .modal, nav, .print-only, [data-share-skip]')) continue
    if (!(tb as HTMLElement).offsetParent && typeof (tb as HTMLElement).offsetParent !== 'undefined') continue
    const text = (el: Element) => {
      const c = el.cloneNode(true) as HTMLElement
      c.querySelectorAll('input, select').forEach(i => { const v = (i as HTMLInputElement).value; i.replaceWith(document.createTextNode(v)) })
      c.querySelectorAll('button.row-acts, .row-acts, [aria-hidden="true"]').forEach(x => x.remove())
      // text of each piece with a space between, so "AED 250K" and a share under it do not run together
      const parts: string[] = []; const walk = (n: Node) => { if (n.nodeType === 3) parts.push(n.textContent ?? ''); else n.childNodes.forEach(walk) }; walk(c)
      return parts.map(x => x.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
    }
    const headRow = tb.querySelector('thead tr:last-child')
    const header = headRow ? Array.from(headRow.children).filter(c => !c.classList.contains('acts-cell')).map(text) : []
    const rows: ShareTable['rows'] = []
    for (const tr of Array.from(tb.querySelectorAll('tbody tr, tfoot tr'))) {
      const cells = Array.from(tr.children).filter(c => !c.classList.contains('acts-cell')).map(text)
      if (!cells.some(Boolean) || tr.querySelector('.empty-cell')) continue
      const bold = !!tr.closest('tfoot') || tr.classList.contains('row-hl') || /^total\b/i.test(cells[0] ?? '') || /\btotal$/i.test(cells[0] ?? '')
      rows.push({ cells, bold })
    }
    if (!header.length && !rows.length) continue
    const card = tb.closest('.card')
    const caption = tb.querySelector('caption')?.textContent?.trim() || card?.querySelector('h3, h2')?.textContent?.trim() || title
    tables.push({ caption, header: header.length ? header : rows[0].cells.map(() => ''), rows, main: !!tb.closest('.table-card') } as ShareTable)
  }
  // the report's own table first (in a table card), then the largest
  const main = (t: ShareTable) => ((t as ShareTable & { main?: boolean }).main ? 1 : 0)
  tables.sort((a, b) => main(b) - main(a) || b.rows.length - a.rows.length)
  return { title, subtitle, company, tables: tables.map(({ caption, header, rows }) => ({ caption, header, rows })) }
}
