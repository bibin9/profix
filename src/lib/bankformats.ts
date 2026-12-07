/* Bank statement formats. Every format is turned into the same plain lines (date, narrative, signed amount) and fed
   into the same AI matching:
   - CSV exported from online banking (date, description, amount or debit and credit)
   - SWIFT MT940 (customer statement) and MT950 (statement message, no :86: narrative)
   - ISO 20022 "MX": camt.053 (end-of-day statement), camt.052 (intraday report), camt.054 (debit/credit notification)
   - Excel statements (.xlsx), with title rows above the table
   - PDF statements with real text in them. Scanned PDFs are pictures and need the AI reader in production. */
import { strFromU8, unzipSync, zipSync, strToU8 } from 'fflate'
import { round2 } from './util'

export type StatementFormat = 'CSV' | 'MT940' | 'MT950' | 'camt.053' | 'camt.052' | 'camt.054' | 'Excel' | 'PDF'
export interface StatementLine { date: string; narrative: string; amount: number }
export interface ParsedStatement { format: StatementFormat; lines: StatementLine[]; account?: string; opening?: number; closing?: number; skipped: number }
export const STATEMENT_FORMATS: { id: StatementFormat; label: string; ext: string }[] = [
  { id: 'MT940', label: 'SWIFT MT940', ext: 'sta' }, { id: 'MT950', label: 'SWIFT MT950', ext: 'sta' },
  { id: 'camt.053', label: 'ISO 20022 camt.053 (statement)', ext: 'xml' }, { id: 'camt.052', label: 'ISO 20022 camt.052 (intraday)', ext: 'xml' }, { id: 'camt.054', label: 'ISO 20022 camt.054 (notification)', ext: 'xml' },
  { id: 'Excel', label: 'Excel statement (.xlsx)', ext: 'xlsx' }, { id: 'PDF', label: 'PDF statement', ext: 'pdf' }, { id: 'CSV', label: 'CSV', ext: 'csv' },
]
export const ACCEPT = '.csv,.txt,.sta,.mt940,.940,.950,.xml,.xlsx,.pdf'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** A date in any of the shapes banks print: 2026-11-29, 29/11/2026, 29-11-26, 29 Nov 2026, 29-NOV-2026. */
export function isoDate(s: string): string | null {
  const t = s.trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{2,4})$/); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = t.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/)
  if (m) { const mo = MONTHS.indexOf(m[2].toLowerCase()); if (mo >= 0) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(mo + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  return null
}
const money = (s?: string) => { if (!s) return 0; const t = s.trim(); const neg = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t) || /\bdr\b/i.test(t); const n = Number(t.replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? (neg ? -n : n) : 0 }
const clean = (s: string) => s.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 140)

/* ---------- table-shaped statements: CSV, Excel and PDF all end up as rows of cells ---------- */
const HEAD = /date|description|narrative|details|particulars|amount|debit|credit|withdraw|deposit/i
/** Rows of cells into lines. Finds the header row (banks put titles above it), then date, description and either one amount or debit and credit. */
export function rowsToLines(rows: string[][], wrap = false): { lines: StatementLine[]; skipped: number } {
  const hi = rows.findIndex(r => r.filter(c => HEAD.test(c)).length >= 2)
  const head = hi >= 0 ? rows[hi].map(h => h.toLowerCase()) : []
  const col = (re: RegExp) => head.findIndex(h => re.test(h))
  const iDate = hi >= 0 ? Math.max(0, col(/date/)) : 0, iDesc = hi >= 0 ? Math.max(1, col(/desc|narr|detail|particular|remark|transaction/)) : 1
  const iAmt = hi >= 0 ? col(/^amount|amount$|amount \(/) : 2, iDr = hi >= 0 ? col(/debit|withdraw/) : -1, iCr = hi >= 0 ? col(/credit|deposit/) : -1
  const lines: StatementLine[] = []; let skipped = 0
  for (const c of rows.slice(hi + 1)) {
    const date = isoDate(c[iDate] ?? '')
    if (!date) { if (wrap && lines.length && c.some(x => x.trim()) && !c.some(x => /balance|total/i.test(x))) { const extra = c.filter((_, j) => j !== iDr && j !== iCr && j !== iAmt).join(' ').trim(); if (extra && !/\d+\.\d{2}$/.test(extra)) lines[lines.length - 1].narrative = clean(lines[lines.length - 1].narrative + ' ' + extra) } else skipped++; continue }
    const amount = round2(iAmt >= 0 ? money(c[iAmt]) : money(c[iCr]) - Math.abs(money(c[iDr])))
    if (!amount) { skipped++; continue }
    lines.push({ date, narrative: clean(c[iDesc] ?? ''), amount })
  }
  return { lines, skipped }
}
export function parseCsv(text: string): string[][] {
  const split = (l: string) => { const out: string[] = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if ((ch === ',' || ch === ';' || ch === '\t') && !q) { out.push(cur.trim()); cur = '' } else cur += ch } out.push(cur.trim()); return out }
  return text.replace(/\r/g, '').split('\n').filter(l => l.trim()).map(split)
}

/* ---------- SWIFT MT940 / MT950 ---------- */
const swDate = (s: string) => `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`
const swAmt = (s: string) => Number(s.replace(',', '.'))
export function parseMt94x(text: string): ParsedStatement {
  const body = text.replace(/\r/g, '')
  const fmt: StatementFormat = /\{2:[IO]950/.test(body) || (!/:86:/.test(body) && /\{2:/.test(body)) ? 'MT950' : 'MT940'
  // split into tags: ":61:..." up to the next line that starts with ":NN:" or "-}"
  const tags: { tag: string; val: string }[] = []
  for (const line of body.split('\n')) {
    const m = line.match(/^:(\d{2}[A-Z]?):(.*)$/)
    if (m) tags.push({ tag: m[1], val: m[2] })
    else if (tags.length && !/^-\}?$/.test(line.trim()) && !/^\{/.test(line)) tags[tags.length - 1].val += '\n' + line
  }
  const lines: StatementLine[] = []; let skipped = 0
  const bal = (v?: string) => { if (!v) return undefined; const m = v.match(/^([CD])(\d{6})[A-Z]{3}([\d,]+)/); return m ? (m[1] === 'D' ? -1 : 1) * swAmt(m[3]) : undefined }
  for (let i = 0; i < tags.length; i++) {
    if (tags[i].tag !== '61') continue
    const [first, ...more] = tags[i].val.split('\n')
    const m = first.match(/^(\d{6})(\d{4})?(R?[CD])([A-Z])?([\d,]+)([A-Z]\w{3})?(.*)$/)
    if (!m) { skipped++; continue }
    const sign = m[3].endsWith('D') !== m[3].startsWith('R') ? -1 : 1
    const ref = (m[7] ?? '').replace('//', ' ')
    const n86 = tags[i + 1]?.tag === '86' ? tags[i + 1].val.replace(/\n/g, ' ').replace(/\?\d{2}/g, ' ') : ''
    lines.push({ date: swDate(m[1]), amount: round2(sign * swAmt(m[5])), narrative: clean(n86 || `${more.join(' ')} ${ref}`) })
  }
  const acct = tags.find(t => t.tag === '25')?.val.trim()
  if (!lines.length && !tags.length) throw new Error('This does not look like an MT940 or MT950 statement.')
  return { format: fmt, lines, account: acct, opening: bal(tags.find(t => /^60[FM]$/.test(t.tag))?.val), closing: bal(tags.find(t => /^62[FM]$/.test(t.tag))?.val), skipped }
}

/* ---------- ISO 20022 camt.052 / 053 / 054 ---------- */
export function parseCamt(xml: string): ParsedStatement {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('The XML file could not be read.')
  const ns = doc.documentElement.namespaceURI ?? ''
  const all = (el: Element | Document, name: string) => [...el.getElementsByTagNameNS('*', name)]
  const one = (el: Element, path: string) => { let cur: Element | undefined = el; for (const p of path.split('/')) { cur = cur && [...cur.children].find(c => c.localName === p); if (!cur) return undefined } return cur }
  const txt = (el: Element, path: string) => one(el, path)?.textContent?.trim() ?? ''
  const format: StatementFormat = /camt\.052/.test(ns) || all(doc, 'BkToCstmrAcctRpt').length ? 'camt.052' : /camt\.054/.test(ns) || all(doc, 'BkToCstmrDbtCdtNtfctn').length ? 'camt.054' : 'camt.053'
  const lines: StatementLine[] = []; let skipped = 0
  for (const e of all(doc, 'Ntry')) {
    const amt = Number(txt(e, 'Amt')), sign = txt(e, 'CdtDbtInd') === 'DBIT' ? -1 : 1
    const date = (txt(e, 'BookgDt/Dt') || txt(e, 'BookgDt/DtTm') || txt(e, 'ValDt/Dt') || txt(e, 'ValDt/DtTm')).slice(0, 10)
    if (!amt || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { skipped++; continue }
    const tx = all(e, 'TxDtls')[0]
    const party = tx ? (sign > 0 ? txt(tx, 'RltdPties/Dbtr/Nm') || txt(tx, 'RltdPties/Dbtr/Pty/Nm') : txt(tx, 'RltdPties/Cdtr/Nm') || txt(tx, 'RltdPties/Cdtr/Pty/Nm')) : ''
    const ustrd = all(e, 'Ustrd').map(x => x.textContent ?? '').join(' ')
    const narrative = clean([txt(e, 'AddtlNtryInf'), party, ustrd].filter(Boolean).join(' ') || txt(e, 'NtryRef'))
    lines.push({ date, amount: round2(sign * amt), narrative })
  }
  const bal = (code: string) => { const b = all(doc, 'Bal').find(x => txt(x, 'Tp/CdOrPrtry/Cd') === code); return b ? (txt(b, 'CdtDbtInd') === 'DBIT' ? -1 : 1) * Number(txt(b, 'Amt')) : undefined }
  const acct = all(doc, 'Acct')[0]; const iban = acct ? txt(acct, 'Id/IBAN') || txt(acct, 'Id/Othr/Id') : undefined
  return { format, lines, account: iban, opening: bal('OPBD') ?? bal('PRCD'), closing: bal('CLBD') ?? bal('ITBD'), skipped }
}

/* ---------- Excel (.xlsx) ---------- */
const xlsxDate = (n: number) => new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10)
export function xlsxRows(bytes: Uint8Array): string[][] {
  const files = unzipSync(bytes)
  const read = (p: string) => files[p] ? strFromU8(files[p]) : ''
  const dp = new DOMParser()
  const shared = [...dp.parseFromString(read('xl/sharedStrings.xml') || '<sst/>', 'application/xml').getElementsByTagNameNS('*', 'si')].map(si => si.textContent ?? '')
  const sheet = Object.keys(files).filter(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0]
  if (!sheet) throw new Error('No worksheet found in this Excel file.')
  const dateStyles = new Set<number>()
  const styles = dp.parseFromString(read('xl/styles.xml') || '<styleSheet/>', 'application/xml')
  ;[...styles.getElementsByTagNameNS('*', 'cellXfs')].flatMap(x => [...x.children]).forEach((xf, i) => { const id = Number(xf.getAttribute('numFmtId')); if ((id >= 14 && id <= 22) || (id >= 164 && /[dmy]/i.test([...styles.getElementsByTagNameNS('*', 'numFmt')].find(f => Number(f.getAttribute('numFmtId')) === id)?.getAttribute('formatCode') ?? ''))) dateStyles.add(i) })
  const colNo = (ref: string) => { const m = ref.match(/^([A-Z]+)/)![1]; let n = 0; for (const ch of m) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }
  const rows: string[][] = []
  for (const r of dp.parseFromString(read(sheet), 'application/xml').getElementsByTagNameNS('*', 'row')) {
    const out: string[] = []
    for (const c of r.getElementsByTagNameNS('*', 'c')) {
      const t = c.getAttribute('t'), v = c.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? '', s = Number(c.getAttribute('s') ?? -1)
      const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? c.textContent ?? '' : dateStyles.has(s) && v ? xlsxDate(Number(v)) : v
      out[colNo(c.getAttribute('r') ?? 'A1')] = val
    }
    rows.push([...out].map(x => x ?? ''))
  }
  return rows
}

/* ---------- PDF with real text ---------- */
export async function pdfRows(bytes: Uint8Array): Promise<string[][]> {
  const pdfjs = await import('pdfjs-dist')
  const { default: workerSrc } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc
  const doc = await pdfjs.getDocument({ data: bytes }).promise
  const rows: string[][] = []
  let cols: { name: string; x: number }[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const items = (await page.getTextContent()).items.filter((i): i is { str: string; transform: number[]; width: number } & typeof i => 'str' in i && !!i.str.trim())
    const byY = new Map<number, { x: number; w: number; s: string }[]>()
    for (const it of items) { const y = Math.round(it.transform[5] / 3) * 3; byY.set(y, [...(byY.get(y) ?? []), { x: it.transform[4], w: it.width, s: it.str.trim() }]) }
    for (const y of [...byY.keys()].sort((a, b) => b - a)) {
      const parts = byY.get(y)!.sort((a, b) => a.x - b.x)
      if (parts.filter(x => HEAD.test(x.s)).length >= 2) { cols = parts.map(x => ({ name: x.s, x: x.x + x.w / 2 })); rows.push(cols.map(c => c.name)); continue }
      if (!cols.length) { rows.push([parts.map(x => x.s).join(' ')]); continue }
      // put each piece of text under the header it sits nearest to
      const row = cols.map(() => '')
      for (const x of parts) { const mid = x.x + x.w / 2; let best = 0; cols.forEach((c, i) => { if (Math.abs(c.x - mid) < Math.abs(cols[best].x - mid)) best = i }); if (/^[\d,]+\.\d{2}(\s?(CR|DR))?$/i.test(x.s) || /date/i.test(cols[best].name)) row[best] = (row[best] + ' ' + x.s).trim(); else { const d = cols.findIndex(c => /desc|narr|detail|particular|transaction/i.test(c.name)); row[d >= 0 ? d : best] = (row[d >= 0 ? d : best] + ' ' + x.s).trim() } }
      rows.push(row)
    }
  }
  if (!rows.some(r => r.some(c => isoDate(c)))) throw new Error('No text found in this PDF. It is probably a scan: in production the AI document reader reads scanned statements.')
  return rows
}

/** Work out the format from the file itself, not its name, and read it. */
export async function readStatement(name: string, bytes: Uint8Array): Promise<ParsedStatement> {
  const head = strFromU8(bytes.slice(0, 2000), true)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) { const r = rowsToLines(xlsxRows(bytes), true); return { format: 'Excel', ...r } }
  if (head.startsWith('%PDF')) { const r = rowsToLines(await pdfRows(bytes), true); return { format: 'PDF', ...r } }
  const text = strFromU8(bytes)
  if (/<\?xml|<Document/i.test(head) && /camt\.05[234]|BkToCstmr/.test(text)) return parseCamt(text)
  if (/:20:/.test(text) && /:61:/.test(text) && /:6[02][FM]:/.test(text)) return parseMt94x(text)
  if (/\.(xls)$/i.test(name)) throw new Error('Old .xls files are not supported. Save it as .xlsx or CSV.')
  const r = rowsToLines(parseCsv(text)); return { format: 'CSV', ...r }
}

/* ---------- sample files for the demo, written from lines ---------- */
const sw = (iso: string) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10)
const swa = (n: number) => Math.abs(n).toFixed(2).replace('.', ',')
export function writeMt94x(fmt: 'MT940' | 'MT950', lines: StatementLine[], iban: string, opening: number) {
  const close = round2(opening + lines.reduce((s, l) => s + l.amount, 0)), last = lines.at(-1)?.date ?? '2026-01-01'
  const body = lines.map((l, i) => `:61:${sw(l.date)}${sw(l.date).slice(2)}${l.amount < 0 ? 'D' : 'C'}${swa(l.amount)}NTRF${fmt === 'MT950' ? l.narrative.slice(0, 16).replace(/\s/g, '') : 'REF' + (1001 + i)}//BNK${(7700 + i)}${fmt === 'MT950' ? '\n' + l.narrative.slice(0, 34) : '\n:86:' + l.narrative.match(/.{1,65}/g)!.join('\n')}`).join('\n')
  return `{1:F01QNATAEADAXXX0000000000}{2:O${fmt.slice(2)}1200${sw(last)}QNATBANKXXXX00000000000000000000N}{4:\n:20:STMT${sw(last)}\n:25:${iban}\n:28C:00334/001\n:60F:${opening < 0 ? 'D' : 'C'}${sw(lines[0]?.date ?? last)}AED${swa(opening)}\n${body}\n:62F:${close < 0 ? 'D' : 'C'}${sw(last)}AED${swa(close)}\n-}`
}
const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
export function writeCamt(fmt: 'camt.053' | 'camt.052' | 'camt.054', lines: StatementLine[], iban: string, opening: number) {
  const v = { 'camt.053': ['053.001.08', 'BkToCstmrStmt', 'Stmt'], 'camt.052': ['052.001.08', 'BkToCstmrAcctRpt', 'Rpt'], 'camt.054': ['054.001.08', 'BkToCstmrDbtCdtNtfctn', 'Ntfctn'] }[fmt]
  const close = round2(opening + lines.reduce((s, l) => s + l.amount, 0)), last = lines.at(-1)?.date ?? '2026-01-01'
  const bal = fmt === 'camt.054' ? '' : `<Bal><Tp><CdOrPrtry><Cd>${fmt === 'camt.052' ? 'PRCD' : 'OPBD'}</Cd></CdOrPrtry></Tp><Amt Ccy="AED">${Math.abs(opening).toFixed(2)}</Amt><CdtDbtInd>${opening < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd><Dt><Dt>${lines[0]?.date ?? last}</Dt></Dt></Bal><Bal><Tp><CdOrPrtry><Cd>${fmt === 'camt.052' ? 'ITBD' : 'CLBD'}</Cd></CdOrPrtry></Tp><Amt Ccy="AED">${Math.abs(close).toFixed(2)}</Amt><CdtDbtInd>${close < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd><Dt><Dt>${last}</Dt></Dt></Bal>`
  const ntry = lines.map((l, i) => `<Ntry><NtryRef>${1001 + i}</NtryRef><Amt Ccy="AED">${Math.abs(l.amount).toFixed(2)}</Amt><CdtDbtInd>${l.amount < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>${l.date}</Dt></BookgDt><ValDt><Dt>${l.date}</Dt></ValDt><BkTxCd><Prtry><Cd>${l.amount < 0 ? 'NDDT' : 'NTRF'}</Cd></Prtry></BkTxCd><NtryDtls><TxDtls><RmtInf><Ustrd>${x(l.narrative)}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.${v[0]}"><${v[1]}><GrpHdr><MsgId>QNAT${sw(last)}</MsgId><CreDtTm>${last}T18:00:00</CreDtTm></GrpHdr><${v[2]}><Id>${fmt}-${sw(last)}</Id><CreDtTm>${last}T18:00:00</CreDtTm><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>AED</Ccy></Acct>${bal}${ntry}</${v[2]}></${v[1]}></Document>`
}
const tableRows = (lines: StatementLine[], opening: number) => { let b = opening; return lines.map(l => { b = round2(b + l.amount); return [l.date.split('-').reverse().join('/'), l.narrative, l.amount < 0 ? Math.abs(l.amount).toFixed(2) : '', l.amount > 0 ? l.amount.toFixed(2) : '', b.toFixed(2)] }) }
export function writeXlsx(lines: StatementLine[], iban: string, opening: number): Uint8Array {
  const cell = (r: number, c: number, v: string) => `<c r="${String.fromCharCode(65 + c)}${r}" t="inlineStr"><is><t>${x(v)}</t></is></c>`
  const data = [['Statement of account'], [`Account ${iban} · AED`], [], ['Date', 'Description', 'Debit', 'Credit', 'Balance'], ...tableRows(lines, opening)]
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => v ? cell(i + 1, j, v) : '').join('')}</row>`).join('')}</sheetData></worksheet>`
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Statement" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  })
}
/** A small text PDF laid out like a bank statement: title, account, then Date, Description, Debit, Credit, Balance columns. */
export function writePdf(lines: StatementLine[], iban: string, opening: number): Uint8Array {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const X = [40, 110, 390, 460, 525]
  const txt = (xx: number, y: number, s: string, size = 9) => `BT /F1 ${size} Tf ${xx} ${y} Td (${esc(s)}) Tj ET`
  let y = 790
  const ops = [txt(40, y, 'Statement of account', 15), txt(40, (y -= 20), `Account ${iban}   Currency AED   Opening balance ${opening.toFixed(2)}`)]
  y -= 30; ['Date', 'Description', 'Debit', 'Credit', 'Balance'].forEach((h, i) => ops.push(txt(X[i], y, h, 9)))
  for (const r of tableRows(lines, opening)) { y -= 16; const desc = r[1].length > 52 ? [r[1].slice(0, 52), r[1].slice(52)] : [r[1]]; r.forEach((v, i) => { if (v && i !== 1) ops.push(txt(X[i], y, v)) }); ops.push(txt(X[1], y, desc[0])); if (desc[1]) { y -= 11; ops.push(txt(X[1], y, desc[1])) } }
  const stream = ops.join('\n')
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let out = '%PDF-1.4\n'; const offs: number[] = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return strToU8(out)
}
export function writeCsv(lines: StatementLine[], opening: number) { return ['Date,Description,Debit,Credit,Balance', ...tableRows(lines, opening).map(r => r.map(v => /,/.test(v) ? `"${v}"` : v).join(','))].join('\n') }
