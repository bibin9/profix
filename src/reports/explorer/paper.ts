/* A report of the Explorer as paper: the company's own heading, the report's name and period, then its tables. The preview,
   the HTML file, the PDF and the printed page are all this one page, so what is seen is what is sent. The Excel file has the
   same heading, colours and totals. No scripts, and every text is escaped. */
import { strToU8, zipSync } from 'fflate'
import { docColour, headCss, letterfoot, letterhead } from '../../lib/letterhead'
import { PRINT_TAGLINE } from '../../lib/brand'
import { footHtml } from '../../lib/richText'
import { fitPage, fitted, isBand, leadOf, onPaper } from '../../lib/reportFit'
import { parseCell, type ShareReport, type ShareTable } from '../../lib/share'
import { colRef } from '../../lib/xlsx'
import type { CompanyProfile } from '../../lib/types'

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dash = (c = '') => /^[-–—]?$/.test(c.trim())
const isPct = (c = '') => /^-?[\d,.]+\s*%$/.test(c.trim())
const isNum = (c: string) => typeof parseCell(c) === 'number' || isPct(c)
/** A column of figures stands on the right as a whole: its heading, its dashes and a word among the figures ("New") too. */
export const numberCols = (t: ShareTable) => t.header.map((_, i) => { const own = t.rows.filter(x => !x.bold).map(x => x.cells[i] ?? '').filter(c => !dash(c)); return own.length > 0 && own.filter(isNum).length * 2 >= own.length })
/** More than an upright page holds: the paper lies on its side. */
export const isWide = (r: ShareReport) => fitPage(r).side
export const rowCount = (r: ShareReport) => r.tables.reduce((n, t) => n + (t.aside ? [] : t.rows).filter(x => !isBand(x) && leadOf(x) < 2 && !/^(total|المجموع|الإجمالي)/i.test(x.cells[0] ?? '')).length, 0)

export interface PaperWords { printed: string; none: string; rtl: boolean }
export function paperHtml(whole: ShareReport, company: CompanyProfile, w: PaperWords, bare = false): string {
  const ink = docColour(company), { r, fit } = fitted(whole)
  const table = (t: ShareTable, first: boolean, at: number) => {
    const n = numberCols(t)
    return `${first && t.caption === r.title ? '' : `<h2>${esc(t.caption)}</h2>`}<table>${t.header.some(Boolean) ? `<thead><tr>${t.header.map((h, i) => `<th${n[i] ? ' class="n"' : ''}>${esc(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${
      t.rows.map(x => `<tr${x.bold ? ' class="b"' : ''}>${isBand(x) ? `<td colspan="${x.cells.length}">${esc(x.cells[0]!)}</td>` : x.cells.map((c, i) => i > 0 && i < leadOf(x) ? '' : `<td${i === 0 && leadOf(x) > 1 ? ` colspan=\"${leadOf(x)}\"` : ''}${(t.header.length ? n[i] : typeof parseCell(c) === 'number') ? ` class="n${/^\(|^-\s*[\d]|^-\s*[A-Z]{3}/.test(c) ? ' neg' : ''}"` : fit.wrap[at]?.[i] ? ' class="w"' : ''}${x.short?.[i] ? ` title="${esc(c)}"` : ''}>${esc(onPaper(x, i))}${x.packs?.[i] ? `<small>${esc(x.packs[i])}</small>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  }
  return `<!DOCTYPE html><html lang="${w.rtl ? 'ar' : 'en'}" dir="${w.rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(r.title)}</title><style>
  @page { size: A4 ${fit.side ? 'landscape' : 'portrait'}; margin: 10mm }
  * { box-sizing: border-box } body { margin: 0; ${bare ? '' : 'padding: 28px 32px;'} background: #fff; color: #1e293b; font: 12px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact }
  ${headCss(ink)}
  .top h1, .lh-title h1 { font-size: 20px } .lh-title h1 { text-align: start } .top .co b ~ b { font-size: 12px }
  .sub { margin: 10px 0 14px; padding: 7px 10px; background: #f5f7fa; border-inline-start: 3px solid ${esc(ink)}; color: #475569; font-size: 11.5px }
  h2 { font-size: 13.5px; margin: 18px 0 6px; color: ${esc(ink)} }
  table { border-collapse: collapse; width: 100%; font-size: ${fit.size}px } thead { display: table-header-group } tr { break-inside: avoid }
  th { background: ${esc(ink)}; color: #fff; font-weight: 600; text-align: start; padding: .55em .5em; vertical-align: bottom }
  td { padding: .45em .5em; white-space: nowrap; border-bottom: 1px solid #e2e8f0; text-align: start; vertical-align: top; overflow-wrap: break-word }
  tbody tr:nth-child(even) td { background: #f8fafc }
  td.w { white-space: normal }
  th.n, td.n { text-align: right } td.n { font-variant-numeric: tabular-nums; white-space: nowrap; direction: ltr } td.neg { color: #991b1b }
  tbody tr.b td { font-weight: 700; background: #eef2f6; border-top: 1px solid ${esc(ink)}; border-bottom: 1px solid ${esc(ink)} }
  .note { margin: 10px 0 0; color: #475569; font-size: 10.5px }
  td small { display: block; color: #64748b; font-size: .9em }
  .end { margin-top: 14px; padding-top: 6px; border-top: 1px solid #e2e8f0; color: #64748b; font-size: 10.5px }
  @media print { body { padding: 0 } }
  </style></head><body>${letterhead(company, [r.title, w.rtl ? '' : r.titleAr ?? ''])}${r.subtitle ? `<div class="sub">${esc(r.subtitle)}</div>` : ''}
${r.tables.map((t, i) => table(t, i === 0, i)).join('\n') || `<p>${esc(w.none)}</p>`}${(r.notes ?? []).map(x => `<p class="note">${esc(x)}</p>`).join('')}
${letterfoot(company)}<div class="end"><div class="foot">${company.docFooter ? `${footHtml(company.docFooter)} · ` : ''}${esc(w.printed)} · Prepared in PROfixs${PRINT_TAGLINE}</div></div></body></html>`
}

/** The Excel file: the company, the report and its period on top, a coloured heading row, thin lines, bold totals, amounts
 *  and percentages as real numbers, the heading kept in view, and the page set to print one page wide. */
export function paperXlsx(r: ShareReport, company: CompanyProfile): Uint8Array {
  const ink = /^#[0-9a-f]{6}$/i.test(docColour(company)) ? docColour(company).slice(1).toUpperCase() : '14213D'
  // styles: 1 company, 2 title, 3 note, 4 heading, 5 heading of figures, 6 text, 7 amount, 8 whole number, 9 percent, 10–13 the same in a total, 14 caption
  const xml: string[] = []; let row = 0
  const cell = (c: number, v: string | number, s: number) => `<c r="${colRef(c)}${row}" s="${s}"${typeof v === 'number' ? `><v>${v}</v></c>` : v === '' ? '/>' : ` t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`}`
  const line = (cells: string, ht?: number) => xml.push(`<row r="${row}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`)
  const one = (v: string, s: number, ht?: number) => { row++; line(cell(0, v, s), ht) }
  one([company.legalName || company.name, company.trn ? `TRN ${company.trn}` : ''].filter(Boolean).join(' · '), 1)
  one(r.title, 2, 24)
  if (r.subtitle) one(r.subtitle, 3)
  row++
  let freeze = 0, filter = ''
  const widths: number[] = []
  r.tables.forEach((t, k) => {
    if (k > 0) row++
    if (k > 0 || t.caption !== r.title) one(t.caption, 14)
    const n = numberCols(t)
    if (t.header.some(Boolean)) { row++; line(t.header.map((h, c) => cell(c, h, n[c] ? 5 : 4)).join('')); if (!k) freeze = row }
    const from = row
    for (const x of t.rows) {
      row++
      line(x.cells.map((c, i) => {
        const b = x.bold ? 4 : 0
        if (isPct(c)) return cell(i, Number(c.replace(/[%,\s]/g, '')) / 100, 9 + b)
        const v = parseCell(c)
        return typeof v === 'number' ? cell(i, v, (/\.\d/.test(c) ? 7 : 8) + b) : cell(i, v == null ? '' : String(v), 6 + b)
      }).join(''))
    }
    const body = t.rows.filter(x => !x.bold).length
    if (!k && freeze && body) filter = `<autoFilter ref="A${from}:${colRef(t.header.length - 1)}${from + body}"/>`
    t.header.forEach((h, i) => { widths[i] = Math.max(widths[i] ?? 0, Math.min(46, Math.max(9, h.length + 3, ...t.rows.slice(0, 500).map(x => (x.cells[i] ?? '').length + 2)))) })
  })
  // a filter only fits rows that follow each other: with subtotals between them there is none
  if (r.tables[0]?.rows.slice(0, -1).some(x => x.bold)) filter = ''
  const wide = isWide(r)
  const xf = (font: number, fill: number, border: number, fmt = 0, align = '') => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align ? `<alignment ${align}/>` : ''}</xf>`
  const font = (size: number, b = false, color = '1E293B') => `<font>${b ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`
  const fill = (c: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/></patternFill></fill>`
  const side = (c: string) => ['left', 'right', 'top', 'bottom'].map(s => `<${s} style="thin"><color rgb="FF${c}"/></${s}>`).join('')
  const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="170" formatCode="#,##0.00;[Red]\\-#,##0.00"/><numFmt numFmtId="171" formatCode="#,##0;[Red]\\-#,##0"/><numFmt numFmtId="172" formatCode="0.0%"/></numFmts>
<fonts count="6">${font(11)}${font(11, true, '475569')}${font(16, true, ink)}${font(10, false, '64748B')}${font(11, true, 'FFFFFF')}${font(11, true)}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill(ink)}${fill('EEF2F6')}</fills>
<borders count="2"><border/><border>${side('D5DCE5')}</border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="15">${xf(0, 0, 0)}${xf(1, 0, 0)}${xf(2, 0, 0)}${xf(3, 0, 0)}${xf(4, 2, 1, 0, 'vertical="center" wrapText="1"')}${xf(4, 2, 1, 0, 'horizontal="right" vertical="center" wrapText="1"')}${xf(0, 0, 1)}${xf(0, 0, 1, 170)}${xf(0, 0, 1, 171)}${xf(0, 0, 1, 172)}${xf(5, 3, 1)}${xf(5, 3, 1, 170)}${xf(5, 3, 1, 171)}${xf(5, 3, 1, 172)}${xf(5, 0, 0)}</cellXfs></styleSheet>`
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pkg = 'http://schemas.openxmlformats.org/package/2006', type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const sheet = `${head}<worksheet xmlns="${main}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0">${freeze ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews>${widths.length ? `<cols>${widths.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${x}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${xml.join('')}</sheetData>${filter}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${wide ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;CPage &amp;P of &amp;N</oddFooter></headerFooter></worksheet>`
  const name = esc(r.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Report')
  return zipSync({
    '[Content_Types].xml': strToU8(`${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(head + styles),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  })
}
