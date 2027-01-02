// Printable documents (tax invoice, proforma, credit note, delivery note, statement of account) as a clean bilingual A4 page.
import { itemFactsOf } from './itemFacts'
import { itemPic } from './itemPic'
import { PRINT_TAGLINE, smallS } from './brand'
import { isRich, richHtml } from './richText'
import { compound, factorOf } from './units'
// Printed through a hidden frame so it works offline and without pop-ups; "Save as PDF" in the print dialog gives the PDF.
import qrcode from 'qrcode-generator'
import type { Data, Item, Party } from './types'
import { VAT_RATE, invoiceBalance } from './engine'
import { billBalance } from './accounting'
import { phoneShown } from './phone'
import { partyShownName } from './partyRules'
import { statementOfAccount } from './tax'
import { ORIGINS, amountInWords } from './trade'
import { SERVER } from './server'
import { ageingRows, type Paper, type PaperParty, type PaperRow } from './customerPaper'
import { showPaper, viewHtml, type PaperView } from './paperView'
import { headCss, letterhead } from './letterhead'
import { draftForPartyStatement } from './whatsapp'

export type DocKind = 'tax-invoice' | 'proforma' | 'credit-note' | 'delivery-note' | 'enquiry' | 'quotation' | 'sales-order'
const TITLE: Record<DocKind, [string, string]> = {
  'tax-invoice': ['Tax Invoice', 'فاتورة ضريبية'], proforma: ['Proforma Invoice', 'فاتورة مبدئية'],
  'credit-note': ['Tax Credit Note', 'إشعار دائن ضريبي'], 'delivery-note': ['Delivery Note', 'إذن تسليم'],
  // each stage from enquiry to invoice can be printed (UAT 8 Dec)
  enquiry: ['Customer Enquiry', 'استفسار العميل'], quotation: ['Quotation', 'عرض سعر'], 'sales-order': ['Sales Order', 'أمر بيع'],
}
/** Arabic beside each English label, as UAE tax invoices are usually printed. */
const AR: Record<string, string> = {
  'Bill to': 'فاتورة إلى', 'Customer LPO no.': 'رقم أمر شراء العميل', 'Deliver to': 'التسليم إلى', Document: 'المستند', Number: 'الرقم', Date: 'التاريخ', Item: 'الصنف', Qty: 'الكمية', 'Unit price': 'سعر الوحدة',
  'Taxable amount': 'المبلغ الخاضع للضريبة', 'VAT rate': 'نسبة الضريبة', VAT: 'الضريبة', Total: 'الإجمالي', 'Total excluding VAT': 'الإجمالي بدون الضريبة', 'Total before discount': 'الإجمالي قبل الخصم', 'Total discount': 'إجمالي الخصم', 'Round off': 'التقريب',
  'Total including VAT': 'الإجمالي شامل الضريبة', 'Prepared by': 'أعدّه', 'Authorised signatory': 'المفوض بالتوقيع', 'Bank details': 'التفاصيل المصرفية', 'Received by (name, signature, date)': 'استلمه (الاسم والتوقيع والتاريخ)',
  'Statement of Account': 'كشف حساب', 'Opening balance': 'الرصيد الافتتاحي', 'Closing balance': 'الرصيد الختامي', Debit: 'مدين', Credit: 'دائن', Balance: 'الرصيد', Details: 'التفاصيل',
  Customer: 'العميل', Supplier: 'المورّد', 'Received from': 'استلمنا من', Currency: 'العملة', 'Due date': 'تاريخ الاستحقاق', 'Valid until': 'صالح حتى', 'Sales order': 'أمر البيع', 'Delivery note': 'إذن التسليم', 'Statement date': 'تاريخ الكشف', 'Payment terms': 'شروط الدفع', Salesman: 'مندوب المبيعات', Reference: 'المرجع', 'VAT treatment': 'المعاملة الضريبية', 'Not due': 'غير مستحق', 'Over 90': 'أكثر من 90', 'Amount due': 'المبلغ المستحق', 'Zero rated (export)': 'خاضع لنسبة الصفر (تصدير)',
}
export interface PrintSpec {
  kind: DocKind; no: string; date: string; customerId: string
  meta: [string, string][]; lines: { sku: string; qty: number; price?: number; uom?: string; mix?: boolean; /** the line's own item description */ desc?: string; /** the line's own net and VAT, where the document keeps them (each at its tax code) */ lineNet?: number; lineVat?: number; /** its share of the discount on the whole document, inside price and lineNet (26 Dec) */ docShare?: number }[]; note?: string
  /** The round-off, part of the total (26 Dec). */
  roundOff?: number
  /** VAT rate on the document: 0 for a zero-rated export. Defaults to the standard 5%. */
  rate?: number
  /** Billed in a foreign currency: the total is also shown in that currency at the document's rate (VAT stays in AED). */
  fx?: { currency: string; rate: number }
}
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
export const aed = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const dmy = (iso: string) => iso ? iso.split('-').reverse().join('/') : ''

/** QR payload in the GCC e-invoice style: tag-length-value of seller, TRN, time, total and VAT, base64 encoded. */
export function invoiceQrPayload(seller: string, trn: string, isoDate: string, total: number, vat: number) {
  const enc = new TextEncoder(), parts: number[] = []
  ;[seller, trn, `${isoDate}T12:00:00+04:00`, total.toFixed(2), vat.toFixed(2)].forEach((v, i) => { const b = enc.encode(v); parts.push(i + 1, b.length, ...b) })
  let bin = ''; for (const b of parts) bin += String.fromCharCode(b)
  return btoa(bin)
}
export function qrSvg(text: string, cell = 3) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  return q.createSvgTag({ cellSize: cell, margin: 2, scalable: true })
}

export const STYLE = (brand: string) => `
  @page { size: A4; margin: 14mm }
  body { font: 12px/1.45 system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif; color: #111827; margin: 0 }
  .m { color: #6b7280 }${headCss(brand)}
  .ar { display: block; font-size: 10px; color: #6b7280; font-weight: 500 } th .ar { font-size: 9.5px }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 14px 0 }
  .box { border: 1px solid #e5e7eb; border-radius: 6px; padding: 8px 10px } .box h3 { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; color: #6b7280; letter-spacing: .04em } .box h3 .ar { display: inline; margin-left: 6px; text-transform: none }
  table { width: 100%; border-collapse: collapse } th { text-align: left; font-size: 11px; background: #f3f4f6; padding: 6px; border-bottom: 1px solid #d1d5db; vertical-align: bottom } td { padding: 6px; border-bottom: 1px solid #eef0f3; vertical-align: top }
  .n { text-align: right; white-space: nowrap } th.n .ar { text-align: right }
  .end { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-top: 10px } .qr { width: 118px; text-align: center; font-size: 9px; color: #6b7280 } .qr svg { width: 110px; height: 110px }
  .tot { margin-left: auto; width: 320px } .tot td { border: 0; padding: 3px 6px } .tot tr:last-child td { font-weight: 700; font-size: 14px; border-top: 2px solid #111827 }
  .note { margin-top: 18px; padding: 8px 10px; background: #f9fafb; border-radius: 6px } .sig { display: flex; justify-content: space-between; margin-top: 46px } .sig div { border-top: 1px solid #9ca3af; width: 210px; padding-top: 4px; color: #6b7280 } .sig-img { max-height: 60px; max-width: 200px; object-fit: contain; display: block; margin: -66px 0 6px }
  .aging { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-top: 14px } .aging div { border: 1px solid #e5e7eb; border-radius: 6px; padding: 6px 8px } .aging b { display: block; font-size: 13px }
  .foot { margin-top: 20px; font-size: 10px; color: #9ca3af; text-align: center }`

export const header = (d: Data, title: [string, string]) => letterhead(d.company, title)

/** "3 BOX" (or mixed units) with the pieces underneath, for lines entered in packs. */
export function qtyPrint(it: Item | undefined, l: { qty: number; uom?: string; mix?: boolean }) {
  const f = factorOf(it, l.uom)
  if (!it || (!l.mix && f === 1)) return `${l.qty} ${it?.uom ?? ''}`.trim()
  const main = !l.mix && l.qty % f === 0 ? `${l.qty / f} ${l.uom}` : compound(it, l.qty)
  return `${main}\n${l.qty} ${it.uom}`
}
/** Client list 23 Dec (CR-07): brand, part number and description under the item name. */
export function factsPrint(it: Item | undefined, description?: string) {
  const f = itemFactsOf(it, description), d = f.description
  const top = [f.brand && `Brand: ${esc(f.brand)}`, f.part && `Part no.: ${esc(f.part)}`].filter(Boolean).join(' · ')
  return `${top ? `<br><span class="m" data-print="facts">${top}</span>` : ''}${d ? isRich(f.rich) ? `<div class="m">${richHtml(f.rich)}</div>` : `<br><span class="m">${esc(d)}</span>` : ''}`
}
export const customerOf = (d: Data, id: string) => d.customers.find(x => x.id === id) ?? d.inactiveCustomers?.find(x => x.id === id)
/** The company's side of every customer document. */
export function paperSeller(d: Data, money = true): Paper['seller'] {
  const c = d.company
  return { name: c.legalName || c.name, address: c.address, phone: c.phone, email: c.email, trn: c.trn, logo: c.logo, signature: c.signature, terms: c.printNotes, ...(money ? { bank: c.printBank } : {}),
    footer: [c.docFooter, `Prepared in PROfixs${SERVER ? '' : ' · demo document'}`].filter(Boolean).join(' · '), tagline: PRINT_TAGLINE }
}
/** The customer's (or supplier's) side: the full name, contact person, phone, email, address and TRN. */
export function paperParty(p: Party | undefined, label: string): PaperParty {
  const uae = (p?.country ?? 'AE') === 'AE'
  return { label: [label, AR[label] ?? ''], name: partyShownName(p), code: p?.code, attn: p?.partyType === 'individual' ? '' : [p?.contactTitle, p?.contact].filter(Boolean).join(' '),
    phone: phoneShown(p?.phone, p?.phoneCode), email: p?.email ?? '',
    address: [p?.address, p?.address2, p?.area, p?.city, p?.state && p.state !== p.city ? p.state : '', p?.poBox ? `PO Box ${p.poBox}` : '', p?.postalCode, uae ? 'United Arab Emirates' : ORIGINS.find(o => o[0] === p?.country)?.[1] ?? p?.country].map(x => (x ?? '').trim()).filter(Boolean),
    trn: p?.trn ?? '', ...(p?.foreignTaxNo ? { taxNo: ['Tax number', p.foreignTaxNo] as [string, string] } : {}) }
}
export const fact = (label: string, value: string) => ({ label, ar: AR[label], value })
export const ITEM_DETAILS = [{ key: 'code', label: 'Item code' }, { key: 'facts', label: 'Brand and part number' }, { key: 'description', label: 'Item description' }, { key: 'origin', label: 'HS code and origin' }]
/** `desc` is the line's own description; without one the item master's is used. */
export function itemNotes(it: Item | undefined, sku: string, desc?: string): PaperRow['notes'] {
  const f = itemFactsOf(it, desc)
  return [{ key: 'code', text: it ? sku : '' }, { key: 'facts', text: [f.brand && `Brand: ${f.brand}`, f.part && `Part no.: ${f.part}`].filter(Boolean).join(' · ') }, { key: 'description', text: f.rich, rich: true },
    { key: 'origin', text: [it?.hsCode && `HS ${it.hsCode}`, it?.origin && `Origin ${it.origin}`].filter(Boolean).join(' · ') }]
}
/** What each document says beside its total, or nothing for one without an amount to pay. */
const HIGHLIGHT: Partial<Record<DocKind, string>> = { 'tax-invoice': 'Invoice total', proforma: 'Amount to pay', 'credit-note': 'Credit to your account', quotation: 'Quotation total', 'sales-order': 'Order total', enquiry: 'Total at list price' }

export function docPaper(d: Data, p: PrintSpec): Paper {
  const c = d.company, cust = customerOf(d, p.customerId)
  const priced = p.kind !== 'delivery-note'
  const rate = p.rate ?? VAT_RATE
  // the document's own lines carry their net and VAT, so the total is their sum; else one rate over the whole document
  const own = p.lines.length > 0 && p.lines.every(l => l.lineVat != null && l.lineNet != null)
  const net = Math.round(p.lines.reduce((s, l) => s + (own ? l.lineNet! : l.qty * (l.price ?? 0)), 0) * 100) / 100
  const vat = own ? Math.round(p.lines.reduce((s, l) => s + l.lineVat!, 0) * 100) / 100 : Math.round(net * rate * 100) / 100
  const oneRate = !own || p.lines.every(l => Math.abs(l.lineVat! - l.lineNet! * rate) < 0.011)
  const sign = p.kind === 'credit-note' ? '−' : '', cur = c.currency || 'AED', ro = p.roundOff ?? 0, total = Math.round((net + vat + ro) * 100) / 100
  // client 26 Dec: a discount on the whole document is shown on its own, so the lines keep their price before it
  const docDisc = Math.round(p.lines.reduce((s, l) => s + (l.docShare ?? 0), 0) * 100) / 100, unit = (l: PrintSpec['lines'][number]) => (l.price ?? 0) + (l.docShare && l.qty ? l.docShare / l.qty : 0)
  const taxed = p.kind === 'tax-invoice' || p.kind === 'credit-note'
  const col = (key: string, label: string, optional = false, suffix = '') => ({ key, label: label + suffix, ar: AR[label], num: key !== 'no' && key !== 'item', ...(optional ? { optional } : {}) })
  const qr = taxed ? invoiceQrPayload(c.legalName, c.trn, p.date, total, vat) : ''
  const due = p.meta.find(([k]) => k === 'Due date')?.[1] ?? p.meta.find(([k]) => k === 'Valid until')?.[1]
  return { kind: p.kind, title: TITLE[p.kind], no: p.no, seller: paperSeller(d, priced && p.kind !== 'credit-note' && p.kind !== 'enquiry'),
    party: paperParty(cust, p.kind === 'delivery-note' ? 'Deliver to' : p.kind === 'enquiry' || p.kind === 'quotation' ? 'Customer' : 'Bill to'),
    facts: [fact('Date', dmy(p.date)), ...(priced ? [fact('Currency', cur)] : []), ...p.meta.map(([k, v]) => fact(k, v)), ...(!rate && priced ? [fact('VAT treatment', 'Zero rated (export)')] : [])],
    ...(HIGHLIGHT[p.kind] ? { summary: { label: HIGHLIGHT[p.kind]!, value: `${sign}${cur} ${aed(total)}`, ...(due && p.kind !== 'credit-note' ? { sub: `${p.kind === 'tax-invoice' ? 'Due on' : 'Valid until'} ${due}` } : {}) } } : {}),
    cols: [{ key: 'no', label: '#', optional: true }, col('item', 'Item'), col('qty', 'Qty'), ...(priced ? [col('price', 'Unit price'), col('net', 'Taxable amount', !taxed), col('rate', 'VAT rate', !taxed), col('vat', 'VAT', !taxed), col('total', 'Total', false, ` (${cur})`)] : [])],
    details: ITEM_DETAILS,
    rows: p.lines.map((l, i) => {
      const it = d.items.find(x => x.sku === l.sku) ?? d.inactiveItems?.find(x => x.sku === l.sku); const ln = l.lineNet ?? l.qty * (l.price ?? 0); const lv = l.lineVat ?? ln * rate, r = l.lineVat != null && ln ? Math.round(lv / ln * 200) / 200 : rate
      return { line: l.sku, ...itemPic(it), cells: { no: String(i + 1), item: it?.name ?? l.sku, qty: qtyPrint(it, l), price: aed(unit(l)), net: aed(ln), rate: r ? `${Math.round(r * 1000) / 10}%` : '0%', vat: aed(lv), total: aed(ln + lv) }, notes: itemNotes(it, l.sku, l.desc) }
    }),
    empty: 'No lines on this document.',
    totals: priced ? [...(docDisc ? [{ ...fact('Total before discount', `${sign}${cur} ${aed(net + docDisc)}`), id: 'paper-before' }, { ...fact('Total discount', `${sign ? '' : '−'}${cur} ${aed(docDisc)}`), id: 'paper-discount' }] : []), { ...fact('Total excluding VAT', `${sign}${cur} ${aed(net)}`) }, { label: `VAT${oneRate ? ` ${rate ? Math.round(rate * 100) : 0}%` : ''}`, ar: AR.VAT, value: `${sign}${cur} ${aed(vat)}` },
      ...(ro ? [{ ...fact('Round off', `${(ro < 0) !== !!sign ? '−' : '+'}${cur} ${aed(Math.abs(ro))}`), id: 'paper-round-off' }] : []),
      { ...fact('Total including VAT', `${sign}${cur} ${aed(total)}`), strong: true, id: 'paper-total' },
      ...(p.fx ? [{ label: `Total in ${p.fx.currency}`, value: `${sign}${p.fx.currency} ${aed(Math.round(total / p.fx.rate * 100) / 100)}`, sub: `1 ${p.fx.currency} = ${cur} ${p.fx.rate}`, id: 'paper-fx' }] : [])] : [],
    ...(priced && p.kind !== 'enquiry' && cur === 'AED' ? { words: amountInWords(total) } : {}),
    ...(qr ? { qr: { text: qr, svg: qrSvg(qr) } } : {}),
    message: p.note,
    signatures: [fact('Prepared by', ''), p.kind === 'delivery-note' ? fact('Received by (name, signature, date)', '') : { ...fact('Authorised signatory', ''), image: true }],
  }
}
const docView = (p: PrintSpec): PaperView => ({ make: d => docPaper(d, p), customerId: p.customerId, file: p.no })
export const docHtml = (d: Data, p: PrintSpec): string => viewHtml(d, docView(p))

/** The ageing part of a statement in the company's own periods. */
export function agingPart(open: { days: number; amount: number }[], limits: number[], asOf: string): Pick<Paper, 'aging' | 'agingNote'> {
  const rows = ageingRows(open, limits), all = rows.reduce((t, r) => t + Math.max(0, r.amount), 0)
  return { aging: rows.map(r => ({ label: r.label, ...(r.label === 'Not due' ? { ar: AR['Not due'] } : {}), value: aed(r.amount), share: all > 0 ? Math.round(Math.max(0, r.amount) / all * 1000) : 0, late: r.late })), agingNote: `As of ${dmy(asOf)}, by due date` }
}
/** What was invoiced, paid and credited in the period, as the boxes above the entries. They add up to the closing balance. */
function statementFigures(kind: 'customer' | 'supplier', opening: number, lines: StatementEntry[]): Paper['figures'] {
  const sum = (of: StatementEntry['type'], sign: 1 | -1) => Math.round(lines.filter(l => l.type === of).reduce((t, l) => t + (l.debit - l.credit) * sign, 0) * 100) / 100
  const s = kind === 'customer' ? 1 : -1, other = sum('other', s)
  return [{ label: 'Opening balance', ar: AR['Opening balance'], value: aed(opening) }, { label: kind === 'customer' ? 'Invoices' : 'Bills', ar: 'الفواتير', value: aed(sum('invoice', s)), tone: 'out' }, { label: kind === 'customer' ? 'Payments received' : 'Payments made', ar: 'الدفعات', value: aed(sum('payment', -s as 1 | -1)), tone: 'in' },
    { label: kind === 'customer' ? 'Credit notes' : 'Debit notes', ar: 'الإشعارات', value: aed(sum('credit', -s as 1 | -1)), tone: 'in' }, ...(Math.abs(other) > 0.004 ? [{ label: 'Other entries', value: aed(other) }] : [])]
}
export interface StatementEntry { date: string; doc: string; ref?: string; memo: string; due?: string; debit: number; credit: number; balance: number; type: 'invoice' | 'payment' | 'credit' | 'other' }
export interface StatementData { kind: 'customer' | 'supplier'; partyId: string; from: string; to: string; opening: number; closing: number; debits: number; credits: number; lines: StatementEntry[]; pdcHeld?: number
  /** What is still unpaid at the end of the period, for the ageing and the overdue amount */
  open: { days: number; amount: number }[] }
const partyOf = (d: Data, kind: 'customer' | 'supplier', id: string) => kind === 'customer' ? customerOf(d, id) : d.suppliers.find(x => x.id === id) ?? d.inactiveSuppliers?.find(x => x.id === id)
const statementNote = (kind: 'customer' | 'supplier') => kind === 'customer' ? 'Please check this statement against your records and tell us of any difference within 15 days. Pay by bank transfer quoting the invoice numbers.' : 'Please confirm this balance or send us your statement for reconciliation.'
/** An entry's own words, without the document number and the party's name, which the page already shows. */
const entryWords = (l: StatementEntry, name = '') => { const w = l.memo.replace(` ${l.doc}`, '').replace(name ? new RegExp(` (to|from|for) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= |$)`) : /$^/, '').trim(); return w || l.memo }
/** The ledger statement: every entry in the period with a running balance. */
export function ledgerPaper(d: Data, s: StatementData, limits: number[]): Paper {
  const cur = d.company.currency || 'AED', p = partyOf(d, s.kind, s.partyId), overdue = s.open.filter(o => o.days > 0).reduce((t, o) => t + o.amount, 0)
  const amount = (n: number) => n ? aed(n) : '-'
  return { kind: 'statement', title: ['Statement of Account', AR['Statement of Account']], no: p?.code ? `${p.code} / ${s.to}` : s.to, period: `${dmy(s.from)} to ${dmy(s.to)}`, seller: paperSeller(d, s.kind === 'customer'), party: paperParty(p, s.kind === 'customer' ? 'Bill to' : 'Supplier'),
    facts: [fact('Statement date', dmy(s.to)), fact('Currency', cur), ...(p?.creditDays ? [fact('Payment terms', `${p.creditDays} days`)] : []), ...(s.pdcHeld ? [fact('Post-dated cheques held', `${cur} ${aed(s.pdcHeld)}`)] : [])],
    summary: { label: s.kind === 'customer' ? 'Total outstanding' : 'Balance owed', ar: 'الرصيد المستحق', value: `${cur} ${aed(s.closing)}`, ...(overdue > 0.004 ? { sub: `Overdue ${cur} ${aed(overdue)}`, late: true } : { sub: 'Nothing overdue' }) },
    figures: statementFigures(s.kind, s.opening, s.lines),
    cols: [{ key: 'date', label: 'Date', ar: AR.Date }, { key: 'doc', label: 'Document', ar: AR.Document }, { key: 'memo', label: 'Details', ar: AR.Details, optional: true }, { key: 'due', label: 'Due date', ar: AR['Due date'], optional: true },
      { key: 'debit', label: 'Debit', ar: AR.Debit, num: true }, { key: 'credit', label: 'Credit', ar: AR.Credit, num: true }, { key: 'balance', label: `Balance (${cur})`, ar: AR.Balance, num: true }],
    rows: [{ cells: { date: dmy(s.from), doc: 'Opening balance', memo: 'Brought forward', due: '-', debit: '-', credit: '-', balance: aed(s.opening) }, ids: { balance: 'st-opening' } },
      ...s.lines.map(l => ({ cells: { date: dmy(l.date), doc: l.doc, memo: l.ref && l.ref !== l.doc ? `${entryWords(l, p?.name)}\n${l.ref}` : entryWords(l, p?.name), due: l.due ? dmy(l.due) : '-', debit: amount(l.debit), credit: amount(l.credit), balance: aed(l.balance) } })),
      { strong: true, cells: { date: dmy(s.to), doc: 'Closing balance', debit: aed(s.debits), credit: aed(s.credits), balance: aed(s.closing) }, ids: { balance: 'st-closing' } }],
    totals: [], ...agingPart(s.open, limits, s.to), message: statementNote(s.kind) }
}
export interface OutstandingData { kind: 'customer' | 'supplier'; partyId: string; asOf: string; docs: { no: string; date: string; due: string; days: number; total: number; balance: number }[]; open: number; overdue: number; onAccount: number; ledger: number }
/** The outstanding statement: only what is unpaid on a date. */
export function outstandingPaper(d: Data, s: OutstandingData, limits: number[]): Paper {
  const cur = d.company.currency || 'AED', p = partyOf(d, s.kind, s.partyId), held = Math.abs(s.onAccount) > 0.005
  return { kind: 'outstanding', title: ['Outstanding Statement', 'كشف المبالغ المستحقة'], no: p?.code ? `${p.code} / ${s.asOf}` : s.asOf, period: `Unpaid as of ${dmy(s.asOf)}`, seller: paperSeller(d, s.kind === 'customer'), party: paperParty(p, s.kind === 'customer' ? 'Bill to' : 'Supplier'),
    facts: [fact('Statement date', dmy(s.asOf)), fact('Currency', cur), ...(p?.creditDays ? [fact('Payment terms', `${p.creditDays} days`)] : [])],
    summary: { label: s.kind === 'customer' ? 'Total outstanding' : 'Balance owed', ar: 'الرصيد المستحق', value: `${cur} ${aed(held ? s.ledger : s.open)}`, ...(s.overdue > 0.004 ? { sub: `Overdue ${cur} ${aed(s.overdue)}`, late: true } : { sub: 'Nothing overdue' }) },
    cols: [{ key: 'doc', label: s.kind === 'customer' ? 'Invoice' : 'Bill', ar: 'الفاتورة' }, { key: 'date', label: 'Date', ar: AR.Date }, { key: 'due', label: 'Due date', ar: AR['Due date'], optional: true }, { key: 'days', label: 'Days overdue', ar: 'أيام التأخير', num: true, optional: true },
      { key: 'total', label: 'Document total', ar: AR.Total, num: true, optional: true }, { key: 'balance', label: `Outstanding (${cur})`, ar: 'المتبقي', num: true }],
    rows: s.docs.map(x => ({ cells: { doc: x.no, date: dmy(x.date), due: dmy(x.due), days: x.days > 0 ? String(x.days) : '-', total: aed(x.total), balance: aed(x.balance) } })),
    empty: s.kind === 'customer' ? 'No unpaid invoice: every invoice is settled.' : 'No unpaid bill: every bill is settled.',
    totals: [{ label: 'Outstanding', value: `${cur} ${aed(s.open)}`, strong: !held, id: 'st-open' }, ...(held ? [{ label: 'On account (advances, credits)', value: `${cur} ${aed(s.onAccount)}`, id: 'st-on-account' }, { label: 'Balance', ar: AR.Balance, value: `${cur} ${aed(s.ledger)}`, strong: true, id: 'st-balance' }] : [])],
    ...agingPart(s.docs.map(x => ({ days: x.days, amount: x.balance })), limits, s.asOf), message: statementNote(s.kind) }
}
/** The demo's statement, worked out in the browser. */
export function demoStatement(d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string): StatementData {
  const s = statementOfAccount(d, kind, partyId, from, to), late = (due: string) => Math.round((Date.parse(to) - Date.parse(due)) / 86_400_000)
  const type = (l: { open?: { kind: string }; memo: string; debit: number; credit: number }): StatementEntry['type'] => l.open?.kind === 'invoice' || l.open?.kind === 'bill' ? 'invoice' : l.open?.kind === 'srn' || /^Debit note/.test(l.memo) ? 'credit' : l.open?.kind === 'payment' || l.open?.kind === 'pdc' ? 'payment' : 'other'
  return { kind, partyId, from, to, opening: s.opening, closing: s.closing, debits: s.debits, credits: s.credits, pdcHeld: s.pdcHeld,
    lines: s.lines.map(l => ({ date: l.date, doc: l.doc, ref: l.ref, memo: l.memo, debit: l.debit, credit: l.credit, balance: l.balance, type: type(l), due: l.open?.kind === 'invoice' ? d.invoices.find(i => i.id === l.open!.id)?.dueDate : l.open?.kind === 'bill' ? d.bills.find(b => b.id === l.open!.id)?.dueDate : undefined })),
    open: kind === 'customer' ? d.invoices.filter(i => i.customerId === partyId && invoiceBalance(i) > 0 && i.date <= to).map(i => ({ days: late(i.dueDate), amount: invoiceBalance(i) })) : d.bills.filter(b => b.supplierId === partyId && billBalance(b) > 0 && b.date <= to).map(b => ({ days: late(b.dueDate), amount: billBalance(b) })) }
}
const fileOf = (d: Data, kind: 'customer' | 'supplier', id: string, what: string, day: string) => `${what}-${(partyOf(d, kind, id)?.code ?? id).replace(/[^\w-]+/g, '-')}-${day}`
const statementView = (d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string): PaperView =>
  ({ make: (x, s) => ledgerPaper(x, demoStatement(x, kind, partyId, from, to), s.ageing), ...(kind === 'customer' ? { customerId: partyId } : {}), file: fileOf(d, kind, partyId, 'Statement', to), wa: x => draftForPartyStatement(x, kind, partyId, from, to, statementOfAccount(x, kind, partyId, from, to).closing) })
export const statementHtml = (d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string) => viewHtml(d, statementView(d, kind, partyId, from, to))

/** A letter on the same page: a payment reminder. */
export const letterView = (x: { kind: string; title: [string, string]; no: string; date: string; customerId: string; subject: string; body: string; file: string; amount?: string }): PaperView => ({ customerId: x.customerId, file: x.file, wa: null,
  make: d => ({ kind: x.kind, title: x.title, no: x.no, seller: paperSeller(d), party: paperParty(customerOf(d, x.customerId), 'Customer'), facts: [fact('Date', dmy(x.date))], ...(x.amount ? { summary: { label: 'Overdue amount', value: x.amount, late: true } } : {}),
    letter: { subject: x.subject, body: x.body }, cols: [], rows: [], totals: [] }) })

/** The customer's receipt for a payment: what was received, and the invoices it settles. */
export function receiptPaper(d: Data, id: string): Paper {
  const p = d.payments.find(x => x.id === id)!, cur = d.company.currency || 'AED'
  const settled = p.allocations.map(a => ({ a, inv: d.invoices.find(i => i.id === a.docId) }))
  const used = Math.round(p.allocations.reduce((t, a) => t + a.amount, 0) * 100) / 100, left = Math.round((p.amount - used) * 100) / 100
  return { kind: 'receipt', title: ['Payment Receipt', 'سند قبض'], no: p.no, seller: paperSeller(d, false), party: paperParty(customerOf(d, p.partyId), 'Received from'),
    facts: [fact('Date', dmy(p.date)), fact('Currency', p.fx?.currency ?? cur), fact('Received into', d.accounts.find(a => a.code === p.bankAccount)?.name ?? ''), fact('Reference', p.ref), ...(p.fx && p.fx.currency !== cur ? [fact('Exchange rate', `1 ${p.fx.currency} = ${cur} ${p.fx.rate}`)] : []), ...(p.reversed ? [fact('Status', 'Reversed')] : [])],
    summary: { label: 'Amount received', ar: 'المبلغ المستلم', value: `${cur} ${aed(p.amount)}`, ...(p.fx && p.fx.currency !== cur ? { sub: `${p.fx.currency} ${aed(p.fx.amount)}` } : {}) },
    cols: [{ key: 'doc', label: 'Invoice', ar: 'الفاتورة' }, { key: 'date', label: 'Invoice date', ar: AR.Date, optional: true }, { key: 'total', label: 'Invoice total', ar: AR.Total, num: true, optional: true }, { key: 'paid', label: `Paid now (${cur})`, ar: 'المدفوع', num: true }],
    rows: settled.map(({ a, inv }) => ({ cells: { doc: inv?.no ?? a.docId, date: inv ? dmy(inv.date) : '', total: inv ? aed(inv.total) : '', paid: aed(a.amount) } })),
    empty: 'Kept on your account as an advance, for your next invoice.',
    totals: [...(settled.length ? [{ label: 'Set against invoices', value: `${cur} ${aed(used)}` }] : []), ...(left > 0.005 ? [{ label: 'Kept as an advance', value: `${cur} ${aed(left)}` }] : []), { label: 'Total received', ar: AR.Total, value: `${cur} ${aed(p.amount)}`, strong: true, id: 'paper-total' }],
    ...(cur === 'AED' ? { words: amountInWords(p.amount) } : {}), message: 'Thank you for your payment. Cheques are subject to clearance.',
    signatures: [fact('Prepared by', ''), { ...fact('Authorised signatory', ''), image: true }] }
}
export const printReceipt = (d: Data, id: string) => showPaper(d, { make: x => receiptPaper(x, id), customerId: d.payments.find(p => p.id === id)?.partyId, file: d.payments.find(p => p.id === id)?.no ?? 'Receipt' }, !!capture)

/** While set, printHtml hands the page over instead of printing it: the same page becomes the PDF sent on WhatsApp. */
let capture: ((html: string) => void) | null = null
/** The page a Print button would print, without printing it. */
export function printedHtml(print: () => void): string {
  let out = ''
  capture = h => { out = h }
  try { print() } finally { capture = null }
  return out
}
/** file: the name the print window offers for Save as PDF, without the ending. Some browsers read it from the printed page and
 *  some from the tab, so both carry it while the window is open. */
export function printHtml(html: string, kind: string, file?: string) {
  if (capture) { capture(html); return }
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  f.setAttribute('data-testid', 'print-frame'); f.setAttribute('data-doc', kind)
  document.body.appendChild(f)
  const w = f.contentWindow!; w.document.open(); w.document.write(smallS(html)); w.document.close()
  if (file) w.document.title = file
  const back = document.activeElement as HTMLElement | null
  // after the print dialog closes, focus returns to the screen, so the Tally keys (Esc, F-keys, Ctrl+A) keep working
  const go = () => {
    const tab = document.title, putBack = () => { if (file && document.title === file) document.title = tab }
    if (file) { document.title = file; w.addEventListener('afterprint', putBack, { once: true }); setTimeout(putBack, 60000) }
    try { w.focus(); w.print() } catch { putBack() } window.focus(); if (back?.isConnected) back.focus(); setTimeout(() => f.remove(), 60000)
  }
  // the page's own typefaces and pictures are read first (3 seconds at most), so the paper looks like the preview
  setTimeout(() => { void Promise.race([Promise.all([w.document.fonts?.ready, ...Array.from(w.document.images).map(im => im.complete ? null : new Promise(r => { im.onload = im.onerror = r }))]), new Promise(r => setTimeout(r, 3000))]).then(go, go) }, 250)
}
/** Show a document on the full-screen viewer, where it is saved as PDF or HTML, or printed. */
export const printDocument = (d: Data, p: PrintSpec) => showPaper(d, docView(p), !!capture)
export const printStatement = (d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string, ageing?: number[]) => showPaper(d, { ...statementView(d, kind, partyId, from, to), ...(ageing ? { ageing } : {}) }, !!capture)
/** Any other customer page made as a PaperView. */
export const printView = (d: Data, v: PaperView) => showPaper(d, v, !!capture)
export const statementFile = fileOf

export interface SlipPackage { no: string; date: string; soId: string; customerId: string; lines: { sku: string; qty: number }[]; boxes: number; weightKg: number; dims: string; notes: string; shipment?: { no: string; carrier: string; tracking: string; driver?: string; expected: string } }
/** Package slip: what is in the boxes, for the driver or courier and the customer's store keeper. */
export const packageSlipView = (pk: SlipPackage): PaperView => ({ customerId: pk.customerId, file: pk.no, make: d => ({
  kind: 'package-slip', title: ['Package Slip', 'قسيمة الطرد'], no: pk.no, seller: paperSeller(d, false), party: paperParty(customerOf(d, pk.customerId), 'Deliver to'),
  facts: [fact('Date', dmy(pk.date)), fact('Sales order', d.salesOrders.find(x => x.id === pk.soId)?.no ?? ''), fact('Boxes', `${pk.boxes} box${pk.boxes > 1 ? 'es' : ''}`), fact('Weight', `${pk.weightKg} kg`), fact('Size', pk.dims),
    ...(pk.shipment ? [fact('Carrier', `${pk.shipment.carrier} ${pk.shipment.tracking || pk.shipment.driver || ''}`.trim()), fact('Expected', dmy(pk.shipment.expected))] : [])],
  cols: [{ key: 'no', label: '#', optional: true }, { key: 'item', label: 'Item', ar: AR.Item }, { key: 'qty', label: 'Qty', ar: AR.Qty, num: true }], details: ITEM_DETAILS,
  rows: pk.lines.map((l, i) => { const it = d.items.find(x => x.sku === l.sku); return { line: l.sku, ...itemPic(it), cells: { no: String(i + 1), item: it?.name ?? l.sku, qty: `${l.qty} ${it?.uom ?? ''}` }, notes: itemNotes(it, l.sku, d.salesOrders.find(x => x.id === pk.soId)?.lines.find(x => x.sku === l.sku)?.desc) } }),
  totals: [], message: pk.notes, signatures: [fact('Prepared by', ''), fact('Received by (name, signature, date)', '')] }) })
export const packageSlipHtml = (d: Data, pk: SlipPackage) => viewHtml(d, packageSlipView(pk))
