/* Share any report: PDF (the browser's print to PDF with the report's print header), Excel (every table on the screen,
   numbers kept as numbers) and WhatsApp (a short summary with the totals, and the Excel or PDF file attached where the
   device can share files, otherwise downloaded to attach by hand). Works from what the screen shows, so every report
   gets the same three buttons without each one writing its own export. */
import { writeSheet, type XCell, type XRow } from './xlsx'
import { csvEscape } from './util'
import { logoTag } from './letterhead'
import { fitted, forPage, isBand, leadOf, onPaper } from './reportFit'
import { docFile } from './fileName'

export interface ShareTable { caption: string; /** a summary under the list, not counted in its rows */ aside?: boolean; header: string[]; rows: { cells: string[]; bold?: boolean; /** what a quantity is in cartons and boxes, by column: under the number on the page, never in it */ packs?: Record<number, string>; /** by column, a list of documents as the page shows it: "DN-2026-00004 +1 more"; the cell keeps them all */ short?: Record<number, string> }[] }
export interface ShareReport { title: string; /** the one customer or supplier it is about: in the file's name */ party?: string; /** the name in Arabic beside it, as the company's own papers have it */ titleAr?: string; /** lines under the tables on the page */ notes?: string[]; subtitle: string; company: string; /** the company's logo, on the page and PDF */ logo?: string; tables: ShareTable[] }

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
  lines.push('', 'Sent from PROfixs')
  return lines.join('\n')
}
/** A WhatsApp link: to one number when given (digits only, country code first), otherwise WhatsApp asks who to send to. */
export function whatsAppLink(text: string, phone?: string) {
  const to = (phone ?? '').replace(/[^\d]/g, '').replace(/^00/, '')
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`
}
/** An Arabic title has no letters a file name keeps: it is then report-2026-12-30. */
/** A report's file name: one about a single customer or supplier says whose it is, in the company's own order (2 Jan). */
export const reportStem = (c: Parameters<typeof docFile>[0], r: Pick<ShareReport, 'title' | 'party'>, date: string) => r.party ? docFile(c, { no: fileStem(r.title, date), party: r.party }) : fileStem(r.title, date)
export const fileStem = (title: string, date: string) => `${title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'report'}-${date}`

/** Read the report from the screen: every visible table in the page (not the menus or a side panel). */
export function readReport(root: ParentNode, title: string, subtitle: string, company: string): ShareReport {
  const tables: ShareTable[] = []
  for (const tb of Array.from(root.querySelectorAll('table'))) {
    // a side panel, popup or menu inside the part being read is left out; reading a side panel itself still works
    const skip = (tb as HTMLElement).closest('.drawer-wrap, .modal, nav, .print-only, [data-share-skip]')
    if (skip && (root as Node).contains(skip)) continue
    if (!(tb as HTMLElement).offsetParent && typeof (tb as HTMLElement).offsetParent !== 'undefined') continue
    const text = (el: Element) => {
      const c = el.cloneNode(true) as HTMLElement
      // a list in one cell is read whole, without its "+N more" button
      c.querySelectorAll('.more-btn').forEach(x => x.remove())
      // a tick box to pick a row says nothing in a report (it read as "on")
      c.querySelectorAll('input[type=checkbox], input[type=radio]').forEach(x => x.remove())
      c.querySelectorAll('input, select').forEach(i => { const v = (i as HTMLInputElement).value; i.replaceWith(document.createTextNode(v)) })
      // a quantity keeps its number alone: "324" with "2 CTN 3 BOX" under it read as one text, which Excel could not add up (28 Dec)
      c.querySelectorAll('.packs-said').forEach(x => x.remove())
      c.querySelectorAll('button.row-acts, .row-acts, [aria-hidden="true"]').forEach(x => x.remove())
      // text of each piece with a space between, so "AED 250K" and a share under it do not run together
      const parts: string[] = []; const walk = (n: Node) => { if (n.nodeType === 3) parts.push(n.textContent ?? ''); else n.childNodes.forEach(walk) }; walk(c)
      // the direction marks that keep numbers left to right in Arabic text are for the screen, not the exported cell
      return parts.map(x => x.trim()).filter(Boolean).join(' ').replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').replace(/ ,/g, ',').trim()
    }
    // the row's own buttons and boxes are not columns of the report: Open, the tick box, the phone card's More
    const ofReport = (tr: Element) => Array.from(tr.children).filter(c => !['acts-cell', 'sel-cell', 'card-more-cell'].some(x => c.classList.contains(x)))
    // a cell across several columns takes their places, so what follows it stays under its own heading
    const spread = (cells: Element[]) => cells.flatMap(c => [c, ...Array<null>(Math.max(0, Math.min(60, (c as HTMLTableCellElement).colSpan || 1) - 1)).fill(null)])
    const headRow = Array.from(tb.querySelectorAll('thead tr')).filter(x => !x.classList.contains('dt-filter-row')).at(-1)
    const header = headRow ? spread(ofReport(headRow)).map(c => c ? text(c) : '') : []
    const rows: ShareTable['rows'] = []
    for (const tr of Array.from(tb.querySelectorAll('tbody tr, tfoot tr'))) {
      const all = spread(ofReport(tr))
      // a total across the row's buttons as well is no wider than the report
      const own = header.length && all.length > header.length && all.slice(header.length).every(c => !c || !text(c)) ? all.slice(0, header.length) : all, cells = own.map(c => c ? text(c) : '')
      const short = Object.fromEntries(own.flatMap((c, i) => { const said = c?.querySelector('.more-cell')?.getAttribute('data-short'); return said ? [[i, said]] : [] }))
      const packs = Object.fromEntries(own.flatMap((c, i) => { const said = c?.querySelector('.packs-said')?.textContent?.trim(); return said ? [[i, said]] : [] }))
      if (!cells.some(Boolean) || tr.querySelector('.empty-cell')) continue
      const bold = !!tr.closest('tfoot') || tr.classList.contains('row-hl') || /^total\b/i.test(cells[0] ?? '') || /\btotal$/i.test(cells[0] ?? '')
      rows.push({ cells, bold, ...(Object.keys(packs).length ? { packs } : {}), ...(Object.keys(short).length ? { short } : {}) })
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

/** The report as CSV: the main table with its header, then each further table after a blank line and its caption.
    Cells go through csvEscape, so text a spreadsheet would run as a formula stays text. */
export function reportCsv(r: ShareReport): string {
  const line = (cells: string[]) => cells.map(c => { const v = parseCell(c); return csvEscape(typeof v === 'number' ? v : c) }).join(',')
  const out: string[] = []
  r.tables.forEach((t, i) => {
    if (i > 0) out.push('', csvEscape(t.caption))
    if (t.header.some(Boolean)) out.push(t.header.map(h => csvEscape(h)).join(','))
    for (const x of t.rows) out.push(line(x.cells))
  })
  return '﻿' + out.join('\r\n')
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** The report as one self-contained HTML page: title lines, then each table, numbers right-aligned, totals in bold. No scripts. */
export function reportHtml(all: ShareReport): string {
  const { r, fit } = fitted(forPage(all))
  const num = (c: string) => typeof parseCell(c) === 'number', none = (c = '') => /^[-–—]?$/.test(c.trim())
  // a column of numbers stands on the right as a whole: its heading and its dashes too
  const right = (t: ShareTable) => t.header.map((_, i) => { const own = t.rows.filter(x => !x.bold).map(x => x.cells[i] ?? '').filter(c => !none(c)); return own.length > 0 && own.every(num) })
  const table = (t: ShareTable, first: boolean, at: number) => { const r = right(t); return `${first ? '' : `<h2>${esc(t.caption)}</h2>`}<table>${t.header.some(Boolean) ? `<thead><tr>${t.header.map((h, i) => `<th${r[i] ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${
    t.rows.map(x => `<tr${x.bold ? ' class="b"' : ''}>${isBand(x) ? `<td colspan="${x.cells.length}">${esc(x.cells[0]!)}</td>` : x.cells.map((c, i) => i > 0 && i < leadOf(x) ? '' : `<td${i === 0 && leadOf(x) > 1 ? ` colspan=\"${leadOf(x)}\"` : ''}${num(c) || (r[i] && none(c)) ? ' class="n"' : fit.wrap[at]?.[i] ? ' class="w"' : ''}${x.short?.[i] ? ` title="${esc(c)}"` : ''}>${esc(onPaper(x, i))}${x.packs?.[i] ? `<div class="pk">${esc(x.packs[i]!)}</div>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>` }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f1b2d;margin:24px}h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 6px}
.rh{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:14px}.rh .lh-logo{flex:none;max-height:56px;max-width:200px;object-fit:contain}.sub{color:#555;font-size:13px}@page{size:A4 ${fit.side ? 'landscape' : 'portrait'};margin:10mm}table{border-collapse:collapse;width:100%;font-size:${Math.min(13, Math.round(fit.size * 12) / 10)}px}th,td{border:1px solid #d9dee5;padding:.4em .5em;text-align:left}td{white-space:nowrap}td.w{white-space:normal}
th{background:#f3f5f8}td.n,th.n{text-align:right}td.n{font-variant-numeric:tabular-nums}div.pk{color:#555;font-size:11px;white-space:nowrap}tr.b td{font-weight:700;background:#fafbfc}</style></head><body>
<div class="rh"><div><h1>${esc(r.title)}</h1><div class="sub">${esc([r.company, r.subtitle].filter(Boolean).join(' · '))}</div></div>${logoTag(r.logo)}</div>
${r.tables.map((t, i) => table(t, i === 0, i)).join('\n')}${(r.notes ?? []).map(x => `<p class="sub">${esc(x)}</p>`).join('')}
</body></html>`
}

/** The rows a PDF takes: a longer report is cut there and says so; the Excel file always has every row. */
const PDF_ROWS = 1000
/** The report cut at PDF_ROWS, with a line that says so. */
export function forPdf(r: ShareReport): ShareReport {
  let left = PDF_ROWS
  const all = r.tables.reduce((n, x) => n + x.rows.length, 0)
  const tables = all <= PDF_ROWS ? r.tables : r.tables.map(x => { const rows = x.rows.slice(0, left); left -= rows.length; return { ...x, rows } }).filter(x => x.rows.length)
  return { ...r, tables, ...(all > PDF_ROWS ? { subtitle: [r.subtitle, `first ${PDF_ROWS.toLocaleString('en-US')} of ${all.toLocaleString('en-US')} rows, the Excel file has them all`].filter(Boolean).join(' · ') } : {}) }
}

/** Rows given as arrays (the way a screen builds its own CSV) as a report with one table. */
export function rowsReport(title: string, subtitle: string, company: string, rows: (string | number)[][]): ShareReport {
  const [header = [], ...body] = rows.map(r => r.map(c => String(c ?? '')))
  return { title, subtitle, company, tables: [{ caption: title, header, rows: body.map(cells => ({ cells, bold: /^total\b/i.test(cells[0] ?? '') })) }] }
}
