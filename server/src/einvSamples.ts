import type { Tx } from './db.js'
import { D, Decimal } from './money.js'
import { readPO } from './routes/purchase.js'
import { today } from './stock.js'

/* The suppliers' e-invoices the test connection brings (25 Dec), so that receiving can be tried before a provider is chosen:
   first an invoice for one of the company's own open purchase orders, an expense from a supplier it does not know yet, and a
   credit note; after that one more each time. They are numbered SAMPLE-0001 on, and a bill made from one says it is a test. */

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
interface Sample { no: string; credit?: string; supplier: { name: string; trn: string }; order?: string; currency: string; lines: { code: string; name: string; qty: Decimal; price: Decimal; pct: number }[] }

function ubl(s: Sample, buyer: { name: string; trn: string }): string {
  const root = s.credit ? 'CreditNote' : 'Invoice', day = today(), m = (n: string, v: Decimal) => `<cbc:${n} currencyID="${s.currency}">${v.toFixed(2)}</cbc:${n}>`
  const lines = s.lines.map(l => ({ ...l, net: l.qty.mul(l.price).toDecimalPlaces(2) }))
  const net = lines.reduce((t, l) => t.plus(l.net), D(0)), vat = lines.reduce((t, l) => t.plus(l.net.mul(l.pct).div(100)), D(0)).toDecimalPlaces(2)
  const party = (x: { name: string; trn: string }) => `<cac:Party>${x.trn ? `<cbc:EndpointID schemeID="0235">${esc(x.trn.slice(0, 10))}</cbc:EndpointID>` : ''}<cac:PostalAddress><cbc:CityName>Dubai</cbc:CityName><cac:Country><cbc:IdentificationCode>AE</cbc:IdentificationCode></cac:Country></cac:PostalAddress>${
    x.trn ? `<cac:PartyTaxScheme><cbc:CompanyID>${esc(x.trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}<cac:PartyLegalEntity><cbc:RegistrationName>${esc(x.name)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID><cbc:ID>${s.no}</cbc:ID><cbc:IssueDate>${day}</cbc:IssueDate>
  ${s.credit ? '<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>' : '<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>'}<cbc:DocumentCurrencyCode>${s.currency}</cbc:DocumentCurrencyCode>
  ${s.order ? `<cac:OrderReference><cbc:ID>${esc(s.order)}</cbc:ID></cac:OrderReference>` : ''}${s.credit ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${s.credit}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>` : ''}
  <cac:AccountingSupplierParty>${party(s.supplier)}</cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>${party(buyer)}</cac:AccountingCustomerParty>
  <cac:TaxTotal>${m('TaxAmount', vat)}</cac:TaxTotal>
  <cac:LegalMonetaryTotal>${m('LineExtensionAmount', net)}${m('TaxExclusiveAmount', net)}${m('TaxInclusiveAmount', net.plus(vat))}${m('PayableAmount', net.plus(vat))}</cac:LegalMonetaryTotal>
${lines.map((l, i) => `  <cac:${root}Line><cbc:ID>${i + 1}</cbc:ID><cbc:${s.credit ? 'CreditedQuantity' : 'InvoicedQuantity'} unitCode="C62">${l.qty.toFixed()}</cbc:${s.credit ? 'CreditedQuantity' : 'InvoicedQuantity'}>${m('LineExtensionAmount', l.net)}<cac:Item><cbc:Name>${esc(l.name)}</cbc:Name>${
    l.code ? `<cac:SellersItemIdentification><cbc:ID>${esc(l.code)}</cbc:ID></cac:SellersItemIdentification>` : ''}<cac:ClassifiedTaxCategory><cbc:ID>${l.pct ? 'S' : 'Z'}</cbc:ID><cbc:Percent>${l.pct}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount currencyID="${s.currency}">${l.price.toDecimalPlaces(4).toFixed()}</cbc:PriceAmount></cac:Price></cac:${root}Line>`).join('\n')}
</${root}>`
}

/** An order with something left to bill, and what is left on it. */
async function openOrder(tx: Tx, companyId: string): Promise<Pick<Sample, 'supplier' | 'order' | 'currency' | 'lines'> | null> {
  const ids = (await tx.query<{ id: string; name: string; trn: string | null }>(`SELECT o.id, s.name, s.trn FROM purchase_order o JOIN party s ON s.company_id=o.company_id AND s.id=o.supplier_id
    WHERE o.company_id=$1 AND o.status NOT IN ('draft','cancelled') AND o.currency IS NULL AND EXISTS (SELECT 1 FROM purchase_order_line l WHERE l.company_id=o.company_id AND l.po_id=o.id AND l.received_qty - l.billed_qty + l.transit_qty - l.return_unbilled_qty > 0)
    ORDER BY o.doc_date DESC, o.doc_no DESC LIMIT 1`, [companyId])).rows[0]
  if (!ids) return null
  const doc = (await readPO(tx, companyId, ids.id))!
  const base = (await tx.query<{ b: string | null }>('SELECT base_currency AS b FROM company WHERE id=$1', [companyId])).rows[0]?.b || 'AED'
  return { supplier: { name: ids.name, trn: (ids.trn ?? '').replace(/\D/g, '') }, order: doc.docNo, currency: base,
    lines: doc.lines.filter(l => D(l.toBill).gt(0)).map(l => ({ code: l.sku, name: l.name, qty: D(l.toBill), price: D(l.netUnit ?? l.unitPrice), pct: Number(D(l.vatRate).mul(100)) })) }
}

export async function samples(tx: Tx, companyId: string): Promise<{ id: string; xml: string }[]> {
  const co = (await tx.query<{ name: string; trn: string | null }>('SELECT name, trn FROM company WHERE id=$1', [companyId])).rows[0]!
  const had = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM einv_inbox WHERE company_id=$1 AND provider='test'`, [companyId])).rows[0]!.n
  const buyer = { name: co.name, trn: (co.trn ?? '').replace(/\D/g, '') }, noOf = (n: number) => `SAMPLE-${String(n).padStart(4, '0')}`
  const unknown = { name: 'Gulf Cool Services LLC', trn: '100555666700003' }
  const service = { supplier: unknown, currency: 'AED', lines: [{ code: '', name: 'Air conditioning maintenance, one visit', qty: D(1), price: D(850), pct: 5 }] }
  const one = async (n: number): Promise<Sample> => {
    const kind = (n - 1) % 3
    if (kind === 0) return { no: noOf(n), ...(await openOrder(tx, companyId) ?? service) }
    if (kind === 1) return { no: noOf(n), ...service }
    return { ...service, no: noOf(n), credit: noOf(n - 1), lines: [{ code: '', name: 'Part of the maintenance not done', qty: D(1), price: D(150), pct: 5 }] }
  }
  const out: { id: string; xml: string }[] = []
  for (const n of had ? [had + 1] : [1, 2, 3]) { const s = await one(n); out.push({ id: s.no, xml: ubl(s, buyer) }) }
  return out
}
