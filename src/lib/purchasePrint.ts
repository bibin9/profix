// BR-36: the purchase order as the supplier receives it, on the same A4 letterhead as the sales documents. Printed
// through the browser's print dialog, where "Save as PDF" gives the PDF. Sending it by email waits for a mail provider (D7).
import { docColour, letterfoot } from './letterhead'
import { PRINT_TAGLINE } from './brand'
import { footHtml, isRich, richHtml } from './richText'
import { ITEM_DETAILS, STYLE, fact, factsPrint, header, esc, aed, dmy, itemNotes, paperParty, paperSeller, printHtml } from './printDoc'
import { itemPic } from './itemPic'
import type { Paper } from './customerPaper'
import { templateFor } from './paperTemplate'
import { viewHtml } from './paperView'
import { compound, factorOf } from './units'
import type { Data, PurchaseOrder } from './types'
import type { SPOPrint } from './server'
import { VAT_RATE } from './engine'
import { phoneShown } from './phone'
import { partyShownName } from './partyRules'
import { docFile } from './fileName'

interface PLine { sku: string; name: string; description: string; qty: number; uom: string; stockUom: string; factor: number; price: number; gross: number; discPct: number | null; discount: number; net: number; rate: number; vat: number
  /** UAT 14 Dec: entered in mixed units: "2 CTN 10 PKT", printed so with the stock-unit total underneath */
  mixText?: string }

/** The lines and totals: from the server's own order when there is one (its tax codes, discounts and rounding), else from the screen's order. */
function linesOf(d: Data, po: PurchaseOrder, s?: SPOPrint): { lines: PLine[]; docDiscount: number; net: number; vat: number; roundOff: number; total: number } {
  const item = (sku: string) => d.items.find(i => i.sku === sku)
  if (s) {
    const lines = s.lines.map(l => {
      const it = item(l.sku), qty = Number(l.qty), price = Number(l.unitPrice), factor = Number(l.uomFactor) || 1
      return { sku: l.sku, name: l.name, description: l.description, qty, uom: l.uom ?? it?.uom ?? '', stockUom: it?.uom ?? '', factor, price, gross: Math.round(qty * price * 100) / 100,
        discPct: l.discountPct ? Number(l.discountPct) : null, discount: Number(l.lineDiscount), net: Number(l.net), rate: Number(l.vatRate), vat: Number(l.vat), ...(l.uomMix ? { mixText: compound(it, qty) } : {}) }
    })
    return { lines, docDiscount: Number(s.docDiscount ?? 0), net: Number(s.subtotal), vat: Number(s.vat), roundOff: Number(s.roundOff ?? 0), total: Number(s.total) }
  }
  const lines = po.lines.map(l => {
    const it = item(l.sku), gross = Math.round(l.qty * l.cost * 100) / 100, net = l.net ?? gross
    return { sku: l.sku, name: it?.name ?? '', description: l.desc ?? '', qty: l.qty, uom: l.uom ?? it?.uom ?? '', stockUom: it?.uom ?? '', factor: factorOf(it, l.uom), price: l.cost, gross,
      discPct: l.discPct ?? null, discount: l.lineDiscount ?? 0, net, rate: VAT_RATE, vat: Math.round(net * VAT_RATE * 100) / 100, ...(l.mix ? { mixText: compound(it, l.qty) } : {}) }
  })
  const net = po.amounts?.net ?? lines.reduce((t, l) => t + l.net, 0), vat = po.amounts?.vat ?? lines.reduce((t, l) => t + l.vat, 0)
  return { lines, docDiscount: po.docDiscount ?? 0, net, vat, roundOff: po.roundOff ?? 0, total: po.amounts?.total ?? net + vat }
}

/** The order described as every other document is, for a company that prints it on a template of its own (Settings, Print Templates). */
export function purchaseOrderPaper(d: Data, po: PurchaseOrder, s?: SPOPrint): Paper {
  const c = d.company, sup = d.suppliers.find(x => x.id === po.supplierId), wh = d.warehouses.find(w => w.id === po.wh), br = d.branches.find(b => b.id === wh?.branchId)
  const { lines, docDiscount, net, vat, roundOff, total } = linesOf(d, po, s), fx = po.fx && po.fx.rate > 0 ? po.fx : undefined, cur = 'AED'
  const lineDisc = lines.reduce((t, l) => t + l.discount, 0), anyDisc = lineDisc > 0 || docDiscount > 0, notes = s?.notes || po.notes
  const amt = (v: number) => aed(v) + (fx ? `\n${fx.currency} ${aed(Math.round(v / fx.rate * 100) / 100)}` : '')
  const packed = (l: PLine) => l.factor !== 1 && l.uom !== l.stockUom
  const col = (key: string, label: string, ar: string, optional = false) => ({ key, label, ar, num: true, ...(optional ? { optional } : {}) })
  return { kind: 'purchase-order', title: ['Purchase Order', 'أمر شراء'], no: po.no, office: true, seller: { ...paperSeller(d, false) }, party: paperParty(sup, 'Supplier'),
    facts: [fact('Date', dmy(po.date)), { label: 'Delivery by', ar: 'التسليم قبل', value: dmy(po.expected) }, { label: 'Your quotation', value: s?.supplierRef || po.supplierRef || '' }, fact('Payment terms', sup?.creditDays ? `${sup.creditDays} days from the supplier's invoice` : 'As agreed'),
      fact('Currency', fx ? `${fx.currency} (1 ${fx.currency} = AED ${fx.rate})` : cur), fact('Deliver to', [wh?.name, br?.name, c.legalName, c.address].filter(Boolean).join(', '))],
    summary: { label: 'Order total', ar: 'الإجمالي', value: `${cur} ${aed(total)}`, ...(fx ? { sub: `${fx.currency} ${aed(Math.round(total / fx.rate * 100) / 100)}` } : {}) },
    cols: [{ key: 'no', label: '#', optional: true }, { key: 'item', label: 'Item', ar: 'الصنف' }, col('qty', 'Qty', 'الكمية'), col('price', `Unit price (${cur})`, 'سعر الوحدة'), ...(anyDisc ? [col('discount', 'Line discount', 'الخصم')] : []), col('net', 'Net', 'الصافي', true), col('rate', 'VAT rate', 'نسبة الضريبة', true), col('vat', 'VAT', 'الضريبة', true), col('total', `Total (${cur})`, 'الإجمالي')],
    details: ITEM_DETAILS,
    rows: lines.map((l, i) => { const it = d.items.find(x => x.sku === l.sku)
      return { line: l.sku, ...itemPic(it), notes: itemNotes(it, l.sku, l.description && l.description !== l.name ? l.description : undefined), cells: { no: String(i + 1), item: l.name || l.sku,
        qty: l.mixText ? `${l.mixText}\n${l.qty} ${l.stockUom}` : packed(l) ? `${+(l.qty / l.factor).toFixed(4)} ${l.uom}\n${l.qty} ${l.stockUom} · ${l.factor} ${l.stockUom} per ${l.uom}` : `${l.qty} ${l.uom}`,
        price: amt(l.price) + (packed(l) ? `\n${aed(l.price * l.factor)} per ${l.uom}` : ''), discount: l.discount > 0 ? `−${aed(l.discount)}${l.discPct ? `\n${l.discPct}%` : ''}` : '', net: amt(l.net), rate: `${Math.round(l.rate * 10000) / 100}%`, vat: amt(l.vat), total: amt(l.net + l.vat) } } }),
    totals: [...(anyDisc ? [{ label: 'Gross', value: `${cur} ${aed(lines.reduce((t, l) => t + l.gross, 0))}` }, ...(lineDisc > 0 ? [{ label: 'Line discounts', value: `−${cur} ${aed(lineDisc)}` }] : []), ...(docDiscount > 0 ? [{ label: 'Order discount', value: `−${cur} ${aed(docDiscount)}` }] : [])] : []),
      fact('Total excluding VAT', `${cur} ${aed(net)}`), fact('VAT', `${cur} ${aed(vat)}`), ...(roundOff ? [fact('Round off', `${roundOff < 0 ? '−' : '+'}${cur} ${aed(Math.abs(roundOff))}`)] : []),
      { ...fact('Total including VAT', `${cur} ${aed(total)}`), strong: true, id: 'paper-total' }, ...(fx ? [{ label: `Total in ${fx.currency}`, value: `${fx.currency} ${aed(Math.round(total / fx.rate * 100) / 100)}` }] : [])],
    message: `Please quote ${po.no} on your delivery note and invoice. Deliver to ${wh?.name ?? ''} by ${dmy(po.expected)}. Goods are received against this order; anything over the ordered quantity is not accepted.${notes ? `\n${notes}` : ''}`,
    signatures: [fact('Prepared by', ''), { ...fact('Authorised signatory', ''), image: true }] }
}

export function purchaseOrderHtml(d: Data, po: PurchaseOrder, s?: SPOPrint): string {
  if (templateFor(d.company, 'purchase-order')) return viewHtml(d, { file: po.no, make: x => purchaseOrderPaper(x, po, s) })
  const c = d.company, sup = d.suppliers.find(x => x.id === po.supplierId), wh = d.warehouses.find(w => w.id === po.wh), br = d.branches.find(b => b.id === wh?.branchId)
  const { lines, docDiscount, net, vat, roundOff, total } = linesOf(d, po, s)
  const anyDisc = lines.some(l => l.discount > 0) || docDiscount > 0
  const gross = lines.reduce((t, l) => t + l.gross, 0), lineDisc = lines.reduce((t, l) => t + l.discount, 0)
  const fx = po.fx, cur = 'AED'
  const qtyCell = (l: PLine) => l.mixText ? `${esc(l.mixText)}<br><span class="m">${esc(l.qty)} ${esc(l.stockUom)}</span>` : l.factor !== 1 && l.uom !== l.stockUom
    ? `${esc(+(l.qty / l.factor).toFixed(4))} ${esc(l.uom)}<br><span class="m">${esc(l.qty)} ${esc(l.stockUom)} · ${esc(l.factor)} ${esc(l.stockUom)} per ${esc(l.uom)}</span>`
    : `${esc(l.qty)} ${esc(l.uom)}`
  // client feedback 16 Dec (3a): on a foreign-currency order each amount also in that currency, under the AED amount
  const fxu = (v: number) => fx && fx.rate > 0 ? `<br><span class="m" data-print="fx">${esc(fx.currency)} ${aed(Math.round(v / fx.rate * 100) / 100)}</span>` : ''
  const rows = lines.map((l, i) => `<tr data-line="${esc(l.sku)}"><td>${i + 1}</td><td><b>${esc(l.sku)}</b><br><span class="m">${esc(l.name)}</span>${factsPrint(d.items.find(i => i.sku === l.sku), l.description && l.description !== l.name ? l.description : undefined)}</td>
    <td class="n">${qtyCell(l)}</td><td class="n">${aed(l.price)}${fxu(l.price)}${l.factor !== 1 && l.uom !== l.stockUom ? `<br><span class="m">${aed(l.price * l.factor)} per ${esc(l.uom)}</span>` : ''}</td>
    ${anyDisc ? `<td class="n">${l.discount > 0 ? `${l.discPct ? `${esc(l.discPct)}%<br>` : ''}−${aed(l.discount)}` : ''}</td>` : ''}
    <td class="n">${aed(l.net)}${fxu(l.net)}</td><td class="n">${Math.round(l.rate * 10000) / 100}%</td><td class="n">${aed(l.vat)}${fxu(l.vat)}</td><td class="n">${aed(l.net + l.vat)}${fxu(l.net + l.vat)}</td></tr>`).join('')
  const terms = sup?.creditDays ? `${sup.creditDays} days from the supplier's invoice` : 'As agreed'
  const meta: [string, string][] = [['Number', po.no], ['Date', dmy(po.date)], ['Delivery by', dmy(po.expected)], ...(po.supplierRef || s?.supplierRef ? [['Your quotation', s?.supplierRef || po.supplierRef || ''] as [string, string]] : []),
    ['Payment terms', terms], ['Currency', fx ? `${fx.currency} (1 ${fx.currency} = AED ${fx.rate})` : cur]]
  const notes = s?.notes || po.notes
  return `<!doctype html><html><head><meta charset="utf-8"><title>Purchase Order ${esc(po.no)}</title><style>${STYLE(docColour(c))}</style></head><body data-doc="purchase-order">
  ${header(d, ['Purchase Order', 'أمر شراء'])}
  <div class="grid"><div class="box"><h3>Supplier <span class="ar" dir="rtl">المورد</span></h3><b>${esc(partyShownName(sup))}</b>${sup?.code ? ` <span class="m">(${esc(sup.code)})</span>` : ''}<br>${esc(sup?.contact)}${sup?.phone ? ` · ${esc(phoneShown(sup.phone, sup.phoneCode))}` : ''}${sup?.email ? `<br>${esc(sup.email)}` : ''}
    ${sup?.address ? `<br>${esc(sup.address)}` : ''}${sup?.city ? `<br>${esc(sup.city)}` : ''}${sup?.trn ? `<br>TRN ${esc(sup.trn)}` : ''}</div>
  <div class="box"><h3>Order <span class="ar" dir="rtl">الطلب</span></h3><table>${meta.map(([k, v]) => `<tr><td class="m" style="border:0;padding:1px 0">${esc(k)}</td><td style="border:0;padding:1px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table></div></div>
  <div class="box" style="margin-bottom:12px"><h3>Deliver to <span class="ar" dir="rtl">التسليم إلى</span></h3><b>${esc(wh?.name)}</b>${br ? ` · ${esc(br.name)}` : ''}<br>${esc(c.legalName)}${c.address ? `, ${esc(c.address)}` : ''}</div>
  <table><thead><tr><th>#</th><th>Item</th><th class="n">Qty</th><th class="n">Unit price (${cur})</th>${anyDisc ? '<th class="n">Line discount</th>' : ''}<th class="n">Net</th><th class="n">VAT rate</th><th class="n">VAT</th><th class="n">Total (${cur})</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="end"><div></div><table class="tot">
    ${anyDisc ? `<tr><td>Gross</td><td class="n">${cur} ${aed(gross)}</td></tr>${lineDisc > 0 ? `<tr><td>Line discounts</td><td class="n" data-print="line-discount">−${cur} ${aed(lineDisc)}</td></tr>` : ''}${docDiscount > 0 ? `<tr><td>Order discount</td><td class="n" data-print="order-discount">−${cur} ${aed(docDiscount)}</td></tr>` : ''}` : ''}
    <tr><td>Total excluding VAT</td><td class="n">${cur} ${aed(net)}</td></tr><tr><td>VAT</td><td class="n">${cur} ${aed(vat)}</td></tr>${roundOff ? `<tr><td>Round off</td><td class="n" data-print="round-off">${roundOff < 0 ? '−' : '+'}${cur} ${aed(Math.abs(roundOff))}</td></tr>` : ''}<tr><td>Total including VAT</td><td class="n" data-print="total">${cur} ${aed(total)}</td></tr></table></div>
  ${fx ? `<div class="fxp" style="text-align:right;margin-top:4px">Total in ${esc(fx.currency)}: <b>${esc(fx.currency)} ${aed(Math.round(total / fx.rate * 100) / 100)}</b></div>` : ''}
  <div class="note">Please quote ${esc(po.no)} on your delivery note and invoice. Deliver to ${esc(wh?.name)} by ${dmy(po.expected)}. Goods are received against this order; anything over the ordered quantity is not accepted.${notes ? `<br>${esc(notes)}` : ''}</div>
  ${c.printNotes?.trim() ? `<div class="note" data-print="notes">${isRich(c.printNotes) ? richHtml(c.printNotes.trim()) : esc(c.printNotes.trim()).replace(/\n/g, '<br>')}</div>` : ''}
  <div class="sig"><div>Prepared by</div><div>${c.signature && /^(data:image\/(png|jpeg|gif|webp|svg\+xml);base64,|https:\/\/)/.test(c.signature) ? `<img class="sig-img" src="${esc(c.signature)}" alt="" data-print="signature"><br>` : ''}Authorised signatory</div></div>
  ${letterfoot(c)}<div class="foot">${footHtml(c.docFooter)} · Prepared in PROfixs${PRINT_TAGLINE}</div>
  </body></html>`
}

/** Print the order, or save it as PDF from the print dialog. */
export const printPurchaseOrder = (d: Data, po: PurchaseOrder, s?: SPOPrint) => printHtml(purchaseOrderHtml(d, po, s), 'purchase-order', docFile(d.company, { no: po.no, party: d.suppliers.find(x => x.id === po.supplierId)?.name, type: 'Purchase Order', date: po.date }))
