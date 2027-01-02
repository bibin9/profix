/* Print templates (client, 31 Dec: "they must be able to customise every document: where the logo goes, which field comes where,
   the font, everything"). A template is a page made of blocks (logo, company, title, customer, items, totals and so on) in
   rows and columns; the company makes as many as it wants in Settings, Print Templates, and picks one for each document type.
   A document type without a template keeps the standard design of lib/customerPaper, exactly as before.
   This file is the data and the rules only: the page itself is drawn by lib/templatePage. */
import { DEFAULT_PAPER, type PaperSettings } from './customerPaper'
import { readCode, type ContactQr } from './companyContact'

export const TEMPLATE_FONTS = [
  { id: 'plex', name: 'IBM Plex Sans', family: '"IBM Plex Sans"', face: 'IBM Plex Sans' },
  { id: 'calibri', name: 'Calibri', family: 'Calibri,Carlito', face: 'Carlito' },
  { id: 'inter', name: 'Inter', family: '"Inter"', face: 'Inter' },
  { id: 'roboto', name: 'Roboto', family: '"Roboto"', face: 'Roboto' },
  { id: 'opensans', name: 'Open Sans', family: '"Open Sans"', face: 'Open Sans' },
  { id: 'jakarta', name: 'Plus Jakarta', family: '"Plus Jakarta Sans"', face: 'Plus Jakarta Sans' },
  { id: 'arial', name: 'Arial', family: 'Arial,Helvetica,"Liberation Sans"', face: '' },
  { id: 'times', name: 'Times New Roman', family: '"Times New Roman",Times,"Liberation Serif",serif', face: '' },
  { id: 'georgia', name: 'Georgia', family: 'Georgia,"Times New Roman",serif', face: '' },
] as const
export type TemplateFont = typeof TEMPLATE_FONTS[number]['id']

/** The blocks a page is made of. text1–text6 and line1–line6 are the company's own words and dividing lines. */
export const BLOCKS = [
  ['logo', 'Company logo'], ['company', 'Company details'], ['title', 'Document title'], ['number', 'Document number'], ['party', 'Customer or supplier'], ['facts', 'Document details'],
  ['summary', 'Amount highlight'], ['figures', 'Account summary'], ['lines', 'Items table'], ['totals', 'Totals'], ['words', 'Amount in words'], ['qr', 'QR code'], ['aging', 'Ageing summary'],
  ['bank', 'Bank details'], ['message', 'Closing message'], ['terms', 'Notes and terms'], ['signature', 'Signatures'],
  ['address', 'Your address'], ['phone', 'Your phone'], ['email', 'Your email'], ['contactqr', 'Contact QR code'],
] as const
/** The company's contacts with a part of their own on the page (2 Jan): each then leaves the Company details, so it is printed once. */
export const ownPart = (rows: Row[], field: string) => (field === 'address' || field === 'phone' || field === 'email') && !!whereIs(rows, field)
export const OWN_MAX = 6
export const blockName = (id: string) => BLOCKS.find(([k]) => k === id)?.[1] ?? (id.startsWith('text') ? 'Your own text' : 'Dividing line')
export const isBlock = (id: string) => BLOCKS.some(([k]) => k === id) || /^(text|line)[1-6]$/.test(id)

export type Align = 'left' | 'center' | 'right'
export const BLOCK_LOOKS = [['plain', 'None'], ['box', 'Border'], ['fill', 'Light colour'], ['colour', 'Full colour']] as const
export type BlockLook = typeof BLOCK_LOOKS[number][0]
export interface Block { id: string; align?: Align; /** text size, percent of the page's */ size?: number; look?: BlockLook; /** the document's details in a row across, in place of a list */ across?: boolean }
export interface Cell { /** its share of the row's width */ w: number; items: Block[] }
export interface Row { cells: Cell[]; /** the row on a band of colour that runs to the edges of the paper */ band?: boolean }
export const TABLE_LOOKS = [['colour', 'Coloured heading'], ['lines', 'Lines only'], ['grid', 'Full grid'], ['stripes', 'Striped rows']] as const
export type TableLook = typeof TABLE_LOOKS[number][0]

export interface PaperLayout {
  font: TemplateFont
  /** percent */ size: number
  /** side margins, mm */ margin: number
  /** blank space kept at the top of the first page, mm: for paper with the heading already printed on it */ top: number
  /** the logo's height, mm */ logo: number
  table: TableLook
  rows: Row[]
  /** fields switched off, as "block:field" */ off: string[]
  /** columns switched off, whatever the document */ offCols: string[]
  /** the items' pictures on or off for every document on this template; not set: as the company chose for each type */ pictures?: boolean
  /** the order of the fields inside a block, and of the columns (cols) */ order: Record<string, string[]>
  /** the company's own words for a label: "title:quotation", "col:qty", "facts:Due date", "party:phone" */ labels: Record<string, string>
  /** column widths in mm; a column not here takes what it needs */ widths: Record<string, number>
  /** the company's own text blocks */ texts: Record<string, string>
  /** what the contact QR code opens on this template; not set: as the company chose for its standard design */ qr?: ContactQr
}
export interface PaperTemplate { id: string; name: string; /** counts the saves, so two people do not overwrite each other */ rev?: number; accent: string; arabic: boolean; message: string; layout: PaperLayout }

/* ---------- the documents ---------- */
export const DOC_KINDS: { group: string; kinds: [string, string][] }[] = [
  { group: 'Sales', kinds: [['enquiry', 'Customer Enquiry'], ['quotation', 'Quotation'], ['sales-order', 'Sales Order'], ['proforma', 'Proforma Invoice'], ['delivery-note', 'Delivery Note'], ['package-slip', 'Package Slip'], ['tax-invoice', 'Tax Invoice'], ['credit-note', 'Tax Credit Note'], ['proposal', 'Commercial Proposal']] },
  { group: 'Purchase', kinds: [['material-request', 'Material Request'], ['rfq', 'Request for Quotation'], ['purchase-order', 'Purchase Order'], ['goods-receipt', 'Goods Receipt Note'], ['bill', 'Purchase Bill'], ['debit-note', 'Debit Note']] },
  { group: 'Money', kinds: [['receipt', 'Payment Receipt'], ['advance-receipt', 'Advance Receipt'], ['cheque-received', 'Cheque Receipt'], ['payment-voucher', 'Payment Voucher'], ['advance-payment', 'Advance Payment Voucher'], ['cheque-issued', 'Cheque Payment Voucher'], ['journal', 'Journal Voucher']] },
  { group: 'Statements and letters', kinds: [['statement', 'Statement of Account'], ['outstanding', 'Outstanding Statement'], ['statement-currency', 'Statement by currency'], ['reminder', 'Payment Reminder']] },
  { group: 'Stock and people', kinds: [['transfer-note', 'Stock Transfer Dispatch Note'], ['pick-list', 'Pick List'], ['stock-entry', 'Stock Entry'], ['payslip', 'Payslip']] },
]
export const ALL_KINDS = DOC_KINDS.flatMap(g => g.kinds.map(([k]) => k))
export const kindName = (k: string) => DOC_KINDS.flatMap(g => g.kinds).find(([x]) => x === k)?.[1] ?? k

/* ---------- reading what was saved ---------- */
const clamp = (v: unknown, lo: number, hi: number, std: number) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : std
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
const words = (v: unknown) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter((e): e is [string, string] => typeof e[1] === 'string'))
/** A saved page as it can be drawn: what is damaged or unknown is left out, each block is there once, and the items table always is. */
export function readLayout(raw: Partial<PaperLayout> | undefined): PaperLayout {
  const seen = new Set<string>(), x = raw ?? {}
  const rows = (Array.isArray(x.rows) ? x.rows : []).map((r): Row => ({ ...(r?.band ? { band: true } : {}), cells: (Array.isArray(r?.cells) ? r.cells : []).map(c => ({ w: clamp(c?.w, 1, 12, 1),
    items: (Array.isArray(c?.items) ? c.items : []).filter(b => b && isBlock(b.id) && !seen.has(b.id) && !!seen.add(b.id)) })).filter(c => c.items.length) })).filter(r => r.cells.length)
  if (!seen.has('lines')) rows.push({ cells: [{ w: 1, items: [{ id: 'lines' }] }] })
  return { font: TEMPLATE_FONTS.some(f => f.id === x.font) ? x.font! : 'plex', size: clamp(x.size, 80, 130, 100), margin: clamp(x.margin, 6, 30, 14), top: clamp(x.top, 0, 90, 0), logo: clamp(x.logo, 6, 60, 18),
    table: TABLE_LOOKS.some(([k]) => k === x.table) ? x.table! : 'colour', rows, off: strings(x.off), offCols: strings(x.offCols), ...(typeof x.pictures === 'boolean' ? { pictures: x.pictures } : {}),
    order: Object.fromEntries(Object.entries(x.order ?? {}).map(([k, v]) => [k, strings(v)])), labels: words(x.labels),
    widths: Object.fromEntries(Object.entries(x.widths ?? {}).filter(([, v]) => typeof v === 'number' && v >= 5 && v <= 150)), texts: words(x.texts), ...(x.qr ? { qr: readCode(x.qr) } : {}) }
}

type WithTemplates = { paperTemplates?: PaperTemplate[]; paperUse?: Record<string, string> }
/** The template this company uses for a document type, or none for the standard design. */
export const templateFor = (c: WithTemplates, kind: string) => { const id = c.paperUse?.[kind]; return id ? (c.paperTemplates ?? []).find(t => t.id === id) : undefined }
/** May the company take this column off this document? A tax invoice and a credit note keep what the law asks for; every document keeps what each line is. */
export const mayHide = (kind: string, c: { key: string; optional?: boolean }) => !!c.optional || !(kind === 'tax-invoice' || kind === 'credit-note') && !['item', 'doc', 'account', 'what'].includes(c.key)
/** The document types a template is used for. */
export const usedFor = (c: WithTemplates, id: string) => ALL_KINDS.filter(k => c.paperUse?.[k] === id)
/** A template over the company's own settings: the ageing periods stay the company's, as the ageing screens use the same ones. */
export const withTemplate = (base: PaperSettings, t: PaperTemplate): PaperSettings => ({ ...base, accent: t.accent, arabic: t.arabic, message: t.message, hide: [], hideCols: [], template: t.id, layout: readLayout(t.layout) })

/** The list with the entries named in `order` in that order. An entry `order` does not know keeps its own place. */
export function arrange<T>(list: T[], order: string[] | undefined, keyOf: (x: T) => string): T[] {
  if (!order?.length) return list
  const at = (x: T) => order.indexOf(keyOf(x))
  const known = list.filter(x => at(x) >= 0).sort((a, b) => at(a) - at(b))
  return list.map(x => at(x) >= 0 ? known.shift()! : x)
}
/** The saved order after an entry moved in the list on the screen; names only other documents have are kept behind it. */
export const newOrder = (shown: string[], was: string[] | undefined) => [...shown, ...(was ?? []).filter(k => !shown.includes(k))]

/* ---------- moving blocks ---------- */
export type Side = 'above' | 'below' | 'left' | 'right' | 'row-above' | 'row-below'
export const CELLS_MAX = 4
/** The items table always has a row to itself. */
const alone = (id: string) => id === 'lines'
export const whereIs = (rows: Row[], id: string) => { for (const [r, row] of rows.entries()) for (const [c, cell] of row.cells.entries()) { const i = cell.items.findIndex(b => b.id === id); if (i >= 0) return { r, c, i, block: cell.items[i], cell, row } } return null }
export const blocksOf = (rows: Row[]) => rows.flatMap(r => r.cells.flatMap(c => c.items.map(b => b.id)))
const copy = (rows: Row[]): Row[] => rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, items: c.items.map(b => ({ ...b })) })) }))
const tidy = (rows: Row[]) => rows.map(r => ({ ...r, cells: r.cells.filter(c => c.items.length) })).filter(r => r.cells.length)

/** Puts a block (one on the page, or a new one) beside, above or below another. The page is unchanged when it cannot go there. */
export function placeBlock(rows: Row[], block: string | Block, target: string, side: Side): Row[] {
  const id = typeof block === 'string' ? block : block.id
  if (id === target) return rows
  const next = copy(rows), from = whereIs(next, id)
  const b: Block = from?.block ?? (typeof block === 'string' ? { id } : { ...block })
  if (!whereIs(next, target)) return rows
  const to = whereIs(next, target)!
  let s = side
  if (alone(id) || alone(target)) s = s === 'left' || s === 'above' || s === 'row-above' ? 'row-above' : 'row-below'
  // alone in its row, above and below are the same as a row of its own
  else if ((s === 'above' || s === 'below') && to.row.cells.length === 1 && to.cell.items.length === 1) s = s === 'above' ? 'row-above' : 'row-below'
  if ((s === 'left' || s === 'right') && to.row.cells.length - (from?.r === to.r && from.cell.items.length === 1 && from.c !== to.c ? 1 : 0) >= CELLS_MAX) return rows
  const cell: Cell = { w: from && from.r === to.r && from.cell.items.length === 1 ? from.cell.w : 1, items: [b] }
  // taken out first; the row and cell objects found above stay valid, as only their lists change
  if (from) from.cell.items.splice(from.i, 1)
  if (s === 'row-above' || s === 'row-below') next.splice(next.indexOf(to.row) + (s === 'row-below' ? 1 : 0), 0, { cells: [{ w: 1, items: [b] }] })
  else if (s === 'left' || s === 'right') to.row.cells.splice(to.row.cells.indexOf(to.cell) + (s === 'right' ? 1 : 0), 0, cell)
  else to.cell.items.splice(to.cell.items.findIndex(x => x.id === target) + (s === 'below' ? 1 : 0), 0, b)
  return tidy(next)
}
/** One step up or down: past the block above it in its column, out of a shared row, or past the whole row above. */
export function stepBlock(rows: Row[], id: string, dir: -1 | 1): Row[] {
  const at = whereIs(rows, id)
  if (!at) return rows
  const near = at.cell.items[at.i + dir]
  if (near) return placeBlock(rows, id, near.id, dir < 0 ? 'above' : 'below')
  if (at.row.cells.length > 1 || at.cell.items.length > 1) { const other = at.row.cells.flatMap(c => c.items).find(b => b.id !== id)!; return placeBlock(rows, id, other.id, dir < 0 ? 'row-above' : 'row-below') }
  const next = copy(rows)
  if (!next[at.r + dir]) return rows
  ;[next[at.r], next[at.r + dir]] = [next[at.r + dir], next[at.r]]
  return next
}
/** Changes places with the column beside it. */
export function swapCell(rows: Row[], id: string, dir: -1 | 1): Row[] {
  const at = whereIs(rows, id), next = copy(rows)
  if (!at || !at.row.cells[at.c + dir]) return rows
  const cells = next[at.r].cells;[cells[at.c], cells[at.c + dir]] = [cells[at.c + dir], cells[at.c]]
  return next
}
/** Up into the row above it, as its last column. */
export function besideAbove(rows: Row[], id: string): Row[] {
  const at = whereIs(rows, id), up = at && rows[at.r - 1]
  if (!up) return rows
  const last = up.cells[up.cells.length - 1]
  return placeBlock(rows, id, last.items[last.items.length - 1].id, 'right')
}
export const canBeside = (rows: Row[], id: string) => { const at = whereIs(rows, id), up = at && rows[at.r - 1]; return !!up && !alone(id) && up.cells.length < CELLS_MAX && !up.cells.some(c => c.items.some(b => alone(b.id))) }
export const editBlock = (rows: Row[], id: string, p: Partial<Block>): Row[] => rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, items: c.items.map(b => b.id === id ? { ...b, ...p } : b) })) }))
export const editRow = (rows: Row[], id: string, band: boolean): Row[] => rows.map(r => r.cells.some(c => c.items.some(b => b.id === id)) ? { cells: r.cells, ...(band ? { band } : {}) } : r)
export const removeBlock = (rows: Row[], id: string): Row[] => alone(id) ? rows : tidy(rows.map(r => ({ ...r, cells: r.cells.map(c => ({ ...c, items: c.items.filter(b => b.id !== id) })) })))
/** Where a block goes when it is added from the list: the heading at the top, anything else above the signatures. */
export function addBlock(rows: Row[], id: string): Row[] {
  if (whereIs(rows, id)) return rows
  const first = rows[0]?.cells[0]?.items[0]?.id
  if ((id === 'logo' || id === 'company') && first) return placeBlock(rows, id, first, 'row-above')
  if (whereIs(rows, 'signature')) return placeBlock(rows, id, whereIs(rows, 'signature')!.row.cells[0].items[0].id, 'row-above')
  return [...rows, { cells: [{ w: 1, items: [{ id }] }] }]
}
/** The next free "text" or "line" block, or none when all six are used. */
export const freeOwn = (rows: Row[], what: 'text' | 'line') => Array.from({ length: OWN_MAX }, (_, i) => `${what}${i + 1}`).find(id => !whereIs(rows, id))

/* ---------- a tax invoice must show certain things ---------- */
/** What a UAE tax invoice or credit note needs and this template leaves out (Article 59 of the VAT Executive Regulations). Blank when nothing is missing. */
export function taxGaps(l: PaperLayout, kinds: string[]): string[] {
  const taxed = kinds.filter(k => k === 'tax-invoice' || k === 'credit-note')
  if (!taxed.length) return []
  const on = (b: string) => !!whereIs(l.rows, b), off = (k: string) => l.off.includes(k), out: string[] = []
  // paper with the heading already printed on it carries the company's details itself
  if (l.top < 20) for (const [k, name] of [['name', 'your company name'], ['address', 'your address'], ['trn', 'your TRN']]) if (!(ownPart(l.rows, k) || on('company') && !off(`company:${k}`))) out.push(name)
  if (!on('title')) out.push('the title "Tax Invoice"')
  else for (const k of taxed) { const w = l.labels[`title:${k}`]; if (w?.trim() && !(/tax/i.test(w) && (k === 'tax-invoice' ? /invoice/i : /credit/i).test(w))) out.push(k === 'tax-invoice' ? 'the words "Tax Invoice" in the title' : 'the words "Tax Credit Note" in the title') }
  if (!on('number')) out.push('the document number')
  if (!on('facts') || off('facts:Date')) out.push('the date')
  if (!on('party') || off('party:address') || off('party:trn')) out.push("the customer's name, address and TRN")
  if (!on('totals')) out.push('the totals')
  return out
}

/* ---------- ready-made pages to start from ---------- */
const b = (id: string, p: Omit<Block, 'id'> = {}): Block => ({ id, ...p })
const row = (...cells: (Block | Block[] | [number, ...Block[]])[]): Row => ({ cells: cells.map(c => { const list: (number | Block)[] = Array.isArray(c) ? c : [c]; const w = typeof list[0] === 'number' ? list[0] : 1; return { w, items: list.filter((x): x is Block => typeof x !== 'number') } }) })
const page = (p: Partial<PaperLayout>, rows: Row[]): PaperLayout => ({ ...readLayout({ ...p, rows }) })
/** Everything after the heading, the same on each: what a document does not have takes no room. */
const REST = (sum: Block['look'] = 'fill'): Row[] => [row(b('summary', { look: sum })), row(b('figures')), row(b('lines')), row([1.3, b('qr'), b('words')], b('totals', { align: 'right' })), row(b('aging')), row(b('bank'), b('message')), row(b('terms')), row(b('signature'))]
export const PRESETS: { id: string; name: string; about: string; layout: () => PaperLayout; accent?: string }[] = [
  { id: 'logo-left', name: 'Logo on the left', about: 'Logo and company on the left, title and number on the right.', layout: () => page({}, [row([1.4, b('logo'), b('company')], [b('title', { align: 'right' }), b('number', { align: 'right' })]), row(b('line1')), row([1.3, b('party')], b('facts')), ...REST()]) },
  { id: 'logo-right', name: 'Logo on the right', about: 'Company on the left, logo on the right, the title below.', layout: () => page({}, [row([1.4, b('company')], b('logo', { align: 'right' })), row(b('line1')), row([1.4, b('title')], b('number', { align: 'right' })), row([1.3, b('party', { look: 'fill' })], b('facts')), ...REST('colour')]) },
  { id: 'centre', name: 'Logo in the centre', about: 'Logo, company and title in the middle of the page.', layout: () => page({ logo: 22, table: 'lines' }, [row(b('logo', { align: 'center' })), row(b('company', { align: 'center' })), row(b('line1')), row(b('title', { align: 'center' })), row(b('number', { align: 'center' })), row([1.3, b('party')], b('facts')), ...REST('box')]) },
  { id: 'band', name: 'Colour band', about: 'The heading on a band of your colour across the page.', layout: () => page({ table: 'stripes' }, [{ ...row([1.4, b('logo'), b('company')], [b('title', { align: 'right' }), b('number', { align: 'right' })]), band: true }, row([1.3, b('party')], b('facts')), ...REST()]) },
  { id: 'boxed', name: 'Boxed and compact', about: 'Every part in a box and a full grid, as accounting software prints.', accent: '#14201f', layout: () => page({ size: 90, margin: 10, table: 'grid', font: 'arial', logo: 14 }, [row(b('title', { align: 'center', size: 80 })), row([1.2, b('logo'), b('company', { look: 'box' })], [b('number', { look: 'box' }), b('facts', { look: 'box' })]), row(b('party', { look: 'box' })), row(b('figures')), row(b('lines')), row([1.3, b('words', { look: 'box' }), b('qr')], b('totals', { align: 'right', look: 'box' })), row(b('aging')), row(b('bank', { look: 'box' }), b('message', { look: 'box' })), row(b('terms')), row(b('signature'))]) },
  { id: 'printed', name: 'For printed letterhead', about: 'Leaves the top of the page blank, for paper that already has your heading on it.', layout: () => page({ top: 45, table: 'lines' }, [row([1.4, b('title')], b('number', { align: 'right' })), row([1.3, b('party')], b('facts')), ...REST('box')]) },
]
export const newTemplate = (name: string, preset: string, base: PaperSettings = DEFAULT_PAPER): Omit<PaperTemplate, 'id'> => { const p = PRESETS.find(x => x.id === preset) ?? PRESETS[0]; return { name, accent: p.accent ?? base.accent, arabic: base.arabic, message: base.message, layout: p.layout() } }

/* ---------- checks before saving ---------- */
export const TEMPLATES_MAX = 30
export function nameProblem(name: string, others: { name: string }[]): string {
  if (!name.trim()) return 'Enter a name for the template.'
  if (name.trim().length > 60) return 'Keep the name under 60 letters.'
  return others.some(o => o.name.trim().toLowerCase() === name.trim().toLowerCase()) ? 'Another template has this name.' : ''
}
/** A column's share of its row, percent; the others keep their shares of what is left. A column is never narrower than a tenth. */
export function shareCell(rows: Row[], id: string, pct: number): Row[] {
  const at = whereIs(rows, id)
  if (!at || at.row.cells.length < 2) return rows
  const n = at.row.cells.length, w = Math.min(11 - n, Math.max(1, pct / 10)), others = at.row.cells.filter(c => c !== at.cell), sum = others.reduce((t, c) => t + c.w, 0), room = 10 - w - others.length
  return rows.map(r => r !== at.row ? r : { ...r, cells: r.cells.map(c => ({ ...c, w: Math.round((c === at.cell ? w : 1 + room * c.w / sum) * 100) / 100 })) })
}
export const cellShare = (rows: Row[], id: string) => { const at = whereIs(rows, id); return at ? Math.round(at.cell.w / at.row.cells.reduce((t, c) => t + c.w, 0) * 100) : 100 }
