// Printable documents (tax invoice, proforma, credit note, delivery note, statement of account) as a clean bilingual A4 page.
import { itemFactsOf } from './itemFacts'
import { PRINT_TAGLINE } from './brand'
import { compound, factorOf } from './units'
// Printed through a hidden frame so it works offline and without pop-ups; "Save as PDF" in the print dialog gives the PDF.
import qrcode from 'qrcode-generator'
import type { Data, Item } from './types'
import { VAT_RATE } from './engine'
import { phoneShown } from './phone'
import { partyShownName } from './partyRules'
import { statementOfAccount } from './tax'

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
  'Taxable amount': 'المبلغ الخاضع للضريبة', 'VAT rate': 'نسبة الضريبة', VAT: 'الضريبة', Total: 'الإجمالي', 'Total excluding VAT': 'الإجمالي بدون الضريبة',
  'Total including VAT': 'الإجمالي شامل الضريبة', 'Prepared by': 'أعدّه', 'Authorised signatory': 'المفوض بالتوقيع', 'Bank details': 'التفاصيل المصرفية', 'Received by (name, signature, date)': 'استلمه (الاسم والتوقيع والتاريخ)',
  'Statement of Account': 'كشف حساب', 'Opening balance': 'الرصيد الافتتاحي', 'Closing balance': 'الرصيد الختامي', Debit: 'مدين', Credit: 'دائن', Balance: 'الرصيد', Details: 'التفاصيل',
  Customer: 'العميل', 'Not due': 'غير مستحق', 'Over 90': 'أكثر من 90', 'Amount due': 'المبلغ المستحق', 'Zero rated (export)': 'خاضع لنسبة الصفر (تصدير)',
}
const bi = (en: string) => `${esc(en)}${AR[en] ? `<span class="ar" dir="rtl">${AR[en]}</span>` : ''}`
export interface PrintSpec {
  kind: DocKind; no: string; date: string; customerId: string
  meta: [string, string][]; lines: { sku: string; qty: number; price?: number; uom?: string; mix?: boolean; /** the line's own item description */ desc?: string; /** the line's own net and VAT, where the document keeps them (each at its tax code) */ lineNet?: number; lineVat?: number }[]; note?: string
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
  .lh-logo { max-height: 56px; max-width: 200px; object-fit: contain; margin-bottom: 6px }
  body { font: 12px/1.45 system-ui, -apple-system, "Segoe UI", Tahoma, Arial, sans-serif; color: #111827; margin: 0 }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${esc(brand)}; padding-bottom: 10px; gap: 16px }
  .co b { font-size: 16px } .m { color: #6b7280 } h1 { margin: 0; font-size: 20px; text-align: right } h1 span { display: block; font-size: 16px; font-weight: 600; color: #374151 }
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

export const header = (d: Data, title: [string, string]) => {
  const c = d.company
  return `<div class="top"><div class="co">${c.logo && /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/.test(c.logo) ? `<img class="lh-logo" src="${esc(c.logo)}" alt=""><br>` : ''}<b>${esc(c.legalName)}</b><br>${esc(c.address)}<br>${esc(c.phone)} · ${esc(c.email)}<br><b>TRN ${esc(c.trn)}</b> <span class="m" dir="rtl">الرقم الضريبي</span></div>
  <h1>${esc(title[0])}<span dir="rtl">${title[1]}</span></h1></div>`
}

/** "3 BOX" (or mixed units) with the pieces underneath, for lines entered in packs. */
function qtyPrint(it: Item | undefined, l: { qty: number; uom?: string; mix?: boolean }) {
  const f = factorOf(it, l.uom)
  if (!it || (!l.mix && f === 1)) return `${l.qty} ${esc(it?.uom ?? '')}`
  const main = !l.mix && l.qty % f === 0 ? `${l.qty / f} ${l.uom}` : compound(it, l.qty)
  return `${esc(main)}<br><span class="m">${l.qty} ${esc(it.uom)}</span>`
}
/** Client list 23 Dec (CR-07): brand, part number and description under the item name. */
export function factsPrint(it: Item | undefined, description?: string) {
  const f = itemFactsOf(it, description), d = f.description
  const top = [f.brand && `Brand: ${esc(f.brand)}`, f.part && `Part no.: ${esc(f.part)}`].filter(Boolean).join(' · ')
  return `${top ? `<br><span class="m" data-print="facts">${top}</span>` : ''}${d ? `<br><span class="m">${esc(d)}</span>` : ''}`
}
export function docHtml(d: Data, p: PrintSpec): string {
  const c = d.company, cust = d.customers.find(x => x.id === p.customerId)
  const priced = p.kind !== 'delivery-note'
  const rate = p.rate ?? VAT_RATE
  const rows = p.lines.map((l, i) => {
    const it = d.items.find(x => x.sku === l.sku); const net = l.lineNet ?? l.qty * (l.price ?? 0); const vat = l.lineVat ?? net * rate, r = l.lineVat != null && net ? Math.round(vat / net * 200) / 200 : rate
    return `<tr><td>${i + 1}</td><td><b>${esc(l.sku)}</b><br><span class="m">${esc(it?.name)}</span>${factsPrint(it, l.desc)}${it?.hsCode || it?.origin ? `<br><span class="m">${it?.hsCode ? 'HS ' + esc(it.hsCode) : ''}${it?.hsCode && it?.origin ? ' · ' : ''}${it?.origin ? 'Origin ' + esc(it.origin) : ''}</span>` : ''}</td><td class="n">${qtyPrint(it, l)}</td>${priced ? `<td class="n">${aed(l.price ?? 0)}</td><td class="n">${aed(net)}</td><td class="n">${r ? `${Math.round(r * 1000) / 10}%` : '0%'}</td><td class="n">${aed(vat)}</td><td class="n">${aed(net + vat)}</td>` : ''}</tr>`
  }).join('')
  // the document's own lines carry their net and VAT, so the total is their sum; else one rate over the whole document
  const own = p.lines.length > 0 && p.lines.every(l => l.lineVat != null && l.lineNet != null)
  const net = Math.round(p.lines.reduce((s, l) => s + (own ? l.lineNet! : l.qty * (l.price ?? 0)), 0) * 100) / 100
  const vat = own ? Math.round(p.lines.reduce((s, l) => s + l.lineVat!, 0) * 100) / 100 : Math.round(net * rate * 100) / 100
  const oneRate = !own || p.lines.every(l => Math.abs(l.lineVat! - l.lineNet! * rate) < 0.011)
  const sign = p.kind === 'credit-note' ? '−' : ''
  const qr = p.kind === 'tax-invoice' || p.kind === 'credit-note'
    ? `<div class="qr" data-qr="${esc(invoiceQrPayload(c.legalName, c.trn, p.date, net + vat, vat))}">${qrSvg(invoiceQrPayload(c.legalName, c.trn, p.date, net + vat, vat))}<br>Scan: seller, TRN, date, total, VAT</div>` : '<div></div>'
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(TITLE[p.kind][0])} ${esc(p.no)}</title><style>${STYLE(c.brandColor ?? '#0f766e')}</style></head><body>
  ${header(d, TITLE[p.kind])}
  <div class="grid"><div class="box"><h3>${bi(p.kind === 'delivery-note' ? 'Deliver to' : p.kind === 'enquiry' || p.kind === 'quotation' ? 'Customer' : 'Bill to')}</h3><b>${esc(partyShownName(cust))}</b><br>${esc(cust?.contact)} · ${esc(phoneShown(cust?.phone, cust?.phoneCode))}<br>${esc(cust?.city)}${cust?.trn ? `<br>TRN ${esc(cust.trn)}` : ''}${!rate && priced ? `<br><b>${bi('Zero rated (export)')}</b>` : ''}</div>
  <div class="box"><h3>${bi('Document')}</h3><table>${[['Number', p.no], ['Date', dmy(p.date)], ...p.meta].map(([k, v]) => `<tr><td class="m" style="border:0;padding:1px 0">${esc(k)}${AR[k] ? ` <span dir="rtl">${AR[k]}</span>` : ''}</td><td style="border:0;padding:1px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table></div></div>
  <table><thead><tr><th>#</th><th>${bi('Item')}</th><th class="n">${bi('Qty')}</th>${priced ? `<th class="n">${bi('Unit price')}</th><th class="n">${bi('Taxable amount')}</th><th class="n">${bi('VAT rate')}</th><th class="n">${bi('VAT')}</th><th class="n">${bi('Total')} (AED)</th>` : ''}</tr></thead><tbody>${rows}</tbody></table>
  ${priced ? `<div class="end">${qr}<table class="tot"><tr><td>${bi('Total excluding VAT')}</td><td class="n">${sign}AED ${aed(net)}</td></tr><tr><td>${bi('VAT')}${oneRate ? ` ${rate ? Math.round(rate * 100) : 0}%` : ''}</td><td class="n">${sign}AED ${aed(vat)}</td></tr><tr><td>${bi('Total including VAT')}</td><td class="n">${sign}AED ${aed(net + vat)}</td></tr></table></div>${p.fx ? `<div class="fxp" data-fx="${esc(p.fx.currency)}" style="text-align:right;margin-top:4px">Total in ${esc(p.fx.currency)}: <b>${sign}${esc(p.fx.currency)} ${aed(Math.round((net + vat) / p.fx.rate * 100) / 100)}</b> <span class="m">· 1 ${esc(p.fx.currency)} = AED ${p.fx.rate}</span></div>` : ''}` : ''}
  ${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}
  ${priced && p.kind !== 'credit-note' && p.kind !== 'enquiry' && c.printBank?.trim() ? `<div class="note bank" data-print="bank"><b>${bi('Bank details')}</b><br>${esc(c.printBank.trim()).replace(/\n/g, '<br>')}</div>` : ''}
  ${c.printNotes?.trim() ? `<div class="note" data-print="notes">${esc(c.printNotes.trim()).replace(/\n/g, '<br>')}</div>` : ''}
  <div class="sig"><div>${bi('Prepared by')}</div><div>${p.kind !== 'delivery-note' && c.signature && /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/.test(c.signature) ? `<img class="sig-img" src="${esc(c.signature)}" alt="" data-print="signature"><br>` : ''}${bi(p.kind === 'delivery-note' ? 'Received by (name, signature, date)' : 'Authorised signatory')}</div></div>
  <div class="foot">${esc(c.docFooter)} · Prepared in PROfix · demo document · amounts in UAE dirhams${PRINT_TAGLINE}</div>
  </body></html>`
}

export function statementHtml(d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string) {
  const c = d.company, party = (kind === 'customer' ? d.customers : d.suppliers).find(x => x.id === partyId)
  const s = statementOfAccount(d, kind, partyId, from, to)
  const rows = s.lines.map(l => `<tr><td>${dmy(l.date)}</td><td><b>${esc(l.doc)}</b>${l.ref ? `<br><span class="m">${esc(l.ref)}</span>` : ''}</td><td>${esc(l.memo)}</td><td class="n">${l.debit ? aed(l.debit) : ''}</td><td class="n">${l.credit ? aed(l.credit) : ''}</td><td class="n">${aed(l.balance)}</td></tr>`).join('')
  const ag = [['Not due', s.aging.current], ['1–30 days', s.aging.d30], ['31–60 days', s.aging.d60], ['61–90 days', s.aging.d90], ['Over 90', s.aging.over]] as const
  return `<!doctype html><html><head><meta charset="utf-8"><title>Statement ${esc(partyShownName(party))}</title><style>${STYLE(c.brandColor ?? '#0f766e')}</style></head><body>
  ${header(d, ['Statement of Account', 'كشف حساب'])}
  <div class="grid"><div class="box"><h3>${kind === 'customer' ? bi('Bill to') : 'Supplier'}</h3><b>${esc(partyShownName(party))}</b><br>${esc(party?.contact)} · ${esc(phoneShown(party?.phone, party?.phoneCode))}<br>${esc(party?.city)}${party?.trn ? `<br>TRN ${esc(party.trn)}` : ''}</div>
  <div class="box"><h3>${bi('Document')}</h3>Period <b>${dmy(from)}</b> to <b>${dmy(to)}</b><br>${bi('Opening balance')} <b>AED ${aed(s.opening)}</b><br>${bi('Closing balance')} <b>AED ${aed(s.closing)}</b>${s.pdcHeld ? `<br>Post-dated cheques held: <b>AED ${aed(s.pdcHeld)}</b>` : ''}</div></div>
  <table><thead><tr><th>${bi('Date')}</th><th>${bi('Document')}</th><th>${bi('Details')}</th><th class="n">${bi('Debit')}</th><th class="n">${bi('Credit')}</th><th class="n">${bi('Balance')}</th></tr></thead><tbody>
  <tr><td>${dmy(from)}</td><td></td><td>${bi('Opening balance')}</td><td></td><td></td><td class="n">${aed(s.opening)}</td></tr>${rows}
  <tr><td colspan="3"><b>${bi('Closing balance')}</b></td><td class="n"><b>${aed(s.debits)}</b></td><td class="n"><b>${aed(s.credits)}</b></td><td class="n"><b>${aed(s.closing)}</b></td></tr></tbody></table>
  ${kind === 'customer' ? `<div class="aging">${ag.map(([k, v]) => `<div><span class="m">${bi(k)}</span><b>AED ${aed(v)}</b></div>`).join('')}</div>` : ''}
  <div class="note">${kind === 'customer' ? 'Please check this statement against your records and tell us of any difference within 15 days. Pay by bank transfer quoting the invoice numbers.' : 'Please confirm this balance or send us your statement for reconciliation.'}</div>
  <div class="foot">${esc(c.docFooter)} · Prepared in PROfix · demo document · amounts in UAE dirhams${PRINT_TAGLINE}</div></body></html>`
}

/** While set, printHtml hands the page over instead of printing it: the same page becomes the PDF sent on WhatsApp. */
let capture: ((html: string) => void) | null = null
/** The page a Print button would print, without printing it. */
export function printedHtml(print: () => void): string {
  let out = ''
  capture = h => { out = h }
  try { print() } finally { capture = null }
  return out
}
export function printHtml(html: string, kind: string) {
  if (capture) { capture(html); return }
  const f = document.createElement('iframe')
  f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  f.setAttribute('data-testid', 'print-frame'); f.setAttribute('data-doc', kind)
  document.body.appendChild(f)
  const w = f.contentWindow!; w.document.open(); w.document.write(html); w.document.close()
  const back = document.activeElement as HTMLElement | null
  // after the print dialog closes, focus returns to the screen, so the Tally keys (Esc, F-keys, Ctrl+A) keep working
  setTimeout(() => { try { w.focus(); w.print() } catch { /* ignore */ } window.focus(); if (back?.isConnected) back.focus(); setTimeout(() => f.remove(), 60000) }, 250)
}
/** Print a document through a hidden frame. */
export const printDocument = (d: Data, p: PrintSpec) => printHtml(docHtml(d, p), p.kind)
export const printStatement = (d: Data, kind: 'customer' | 'supplier', partyId: string, from: string, to: string) => printHtml(statementHtml(d, kind, partyId, from, to), 'statement')

/** Package slip: what is in the boxes, for the driver or courier and the customer's store keeper. */
export function packageSlipHtml(d: Data, pk: { no: string; date: string; soId: string; customerId: string; lines: { sku: string; qty: number }[]; boxes: number; weightKg: number; dims: string; notes: string; shipment?: { no: string; carrier: string; tracking: string; driver?: string; expected: string } }) {
  const c = d.company, cust = d.customers.find(x => x.id === pk.customerId), so = d.salesOrders.find(x => x.id === pk.soId)
  const rows = pk.lines.map((l, i) => { const it = d.items.find(x => x.sku === l.sku); return `<tr><td>${i + 1}</td><td><b>${esc(l.sku)}</b><br>${esc(it?.name)}${factsPrint(it)}</td><td class="n">${l.qty} ${esc(it?.uom ?? '')}</td></tr>` }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>Package slip ${esc(pk.no)}</title><style>${STYLE(c.brandColor ?? '#0f766e')}</style></head><body>
  ${header(d, ['Package Slip', 'قسيمة الطرد'])}
  <div class="grid"><div class="box"><h3>${bi('Deliver to')}</h3><b>${esc(partyShownName(cust))}</b><br>${esc(cust?.contact)} · ${esc(phoneShown(cust?.phone, cust?.phoneCode))}<br>${esc(cust?.city)}</div>
  <div class="box"><h3>${bi('Document')}</h3>Package <b>${esc(pk.no)}</b> · ${dmy(pk.date)}<br>Sales order <b>${esc(so?.no)}</b><br>${pk.boxes} box${pk.boxes > 1 ? 'es' : ''} · ${pk.weightKg} kg${pk.dims ? ` · ${esc(pk.dims)}` : ''}${pk.shipment ? `<br>${esc(pk.shipment.carrier)} ${esc(pk.shipment.tracking || pk.shipment.driver || '')} · expected ${dmy(pk.shipment.expected)}` : ''}</div></div>
  <table><thead><tr><th>#</th><th>${bi('Item')}</th><th class="n">${bi('Qty')}</th></tr></thead><tbody>${rows}</tbody></table>
  ${pk.notes ? `<div class="note">${esc(pk.notes)}</div>` : ''}
  <div class="grid" style="margin-top:28px"><div class="box"><h3>${bi('Prepared by')}</h3><br><br></div><div class="box"><h3>${bi('Received by (name, signature, date)')}</h3><br><br></div></div>
  <div class="foot">${esc(c.docFooter)} · Prepared in PROfix · demo document · no prices are shown on a package slip${PRINT_TAGLINE}</div></body></html>`
}
