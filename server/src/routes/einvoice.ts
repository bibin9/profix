import type { FastifyInstance } from 'fastify'
import { toPlain } from '../../../src/lib/richText.js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { newToken, sha256 } from '../password.js'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, notFound, badRequest, HttpError, type Principal } from '../access.js'
import { me } from '../app.js'
import { checkPintAe } from '../pintCheck.js'
import { today as localToday } from '../stock.js'
import { connectionView, counts, sendRows, sendState, einvUuid } from './einvSend.js'
import { connOf, isTest } from '../einvWork.js'
import { createHash } from 'node:crypto'
const daysBefore = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10)

/* E-invoicing on the server (full test 9 Dec). The owner chose "ready to send, no fake sending": the server keeps the ASP the
   company appointed, the seller details every PINT AE e-invoice needs (trade licence, legal name, address, emirate), the
   go-live date and each customer's Peppol status, and checks every invoice and credit note dated from go-live against the
   mandatory fields, with the fix for each problem. The PINT AE XML of a document can be downloaded. Sending stays off:
   there is no ASP account or API key, so nothing here pretends a document reached Peppol or the FTA.
   Sources: UAE Electronic Invoicing Guidelines v2.0 (MoF), Mandatory Fields v1.1, Peppol PINT AE Billing. */
const ASPS = [
  { id: 'wafeq', name: 'Wafeq E-Invoicing ASP', price: 'From AED 89 per TRN a month, plus AED 0.20 to 0.35 per document' },
  { id: 'flick', name: 'Flick Network', price: 'Quote only' },
  { id: 'complyance', name: 'Complyance', price: 'Quote only' },
  { id: 'cleartax', name: 'ClearTax UAE', price: 'Quote only' },
  // sending from TallyPrime: this server hands Tally the vouchers (feed or file) and Tally's own e-invoicing service sends them
  { id: 'tally', name: 'TallyPrime e-invoicing (Tally sends)', price: 'Under your TallyPrime licence and its e-invoicing terms' },
] as const
const EMIRATES = [['DXB', 'Dubai'], ['AUH', 'Abu Dhabi'], ['SHJ', 'Sharjah'], ['AJM', 'Ajman'], ['UAQ', 'Umm Al Quwain'], ['RAK', 'Ras Al Khaimah'], ['FUJ', 'Fujairah']] as const
const dateRe = /^\d{4}-\d{2}-\d{2}$/
export function emirateOf(city?: string | null): string | undefined {
  const c = (city ?? '').toLowerCase()
  const hit = EMIRATES.find(([, n]) => c.includes(n.toLowerCase()))
  if (hit) return hit[0]
  if (/jebel ali|deira|al quoz|qusais|jafza|business bay/.test(c)) return 'DXB'
  if (/mussafah|al ain|khalifa|kizad|ruwais/.test(c)) return 'AUH'
  if (/hamriyah|saif|khor fakkan|kalba/.test(c)) return 'SHJ'
  return undefined
}
/** The emirate of a UAE customer: the Emirate field on the customer first (a name such as "Dubai", or a code such as "DXB"),
    then the city, then the area. Before 21 Dec only the city was read. */
export function buyerEmirate(c: { state?: string | null; city?: string | null; area?: string | null }): string | undefined {
  const st = (c.state ?? '').trim().toLowerCase()
  if (st) { const hit = EMIRATES.find(([code, n]) => st === code.toLowerCase() || st === n.toLowerCase()); if (hit) return hit[0] }
  return emirateOf(c.city) ?? emirateOf(c.area)
}
const validTrn = (trn?: string | null) => /^1\d{14}$/.test((trn ?? '').replace(/\s/g, ''))
const participantId = (trn: string) => `0235:${trn.replace(/\D/g, '').slice(0, 10)}`
export const NOT_ON_PEPPOL = '0235:9900000098', EXPORT = '0235:9900000099'
/** A Peppol ID typed on the customer: "0235:1234567890", or the ID alone, which takes the UAE scheme 0235. */
const peppolOf = (raw?: string | null) => { const v = (raw ?? '').replace(/\s/g, ''); return v ? (v.includes(':') ? v : `0235:${v}`) : '' }
// the UAE scheme 0235 takes the 10-digit TIN (the first 10 digits of the TRN); another scheme, its own ID
const endpointOk = (e: string) => e.startsWith('0235:') ? /^0235:\d{10}$/.test(e) : /^\d{4}:[A-Za-z0-9._-]{1,50}$/.test(e)
/** PINT AE VAT categories: S standard, Z zero rated, E exempt, AE reverse charge, O outside the scope of VAT. */
export type VatCat = 'S' | 'Z' | 'E' | 'AE' | 'O'
const CAT_OF_KIND: Record<string, VatCat> = { standard: 'S', zero: 'Z', exempt: 'E', reverse: 'AE', out: 'O' }
const EXEMPT_REASON: Partial<Record<VatCat, string>> = { E: 'Exempt from VAT', AE: 'Reverse charge', O: 'Not subject to VAT' }
/** The line's category from its tax code; a line without one keeps the rule used before 21 Dec (VAT above 0 is S, else Z).
    A standard code at 0% (an export customer) is zero rated, as before. */
export function categoryOf(kind: string | null | undefined, pct: number): VatCat {
  const c = kind ? CAT_OF_KIND[kind] : undefined
  if (!c) return pct > 0 ? 'S' : 'Z'
  return c === 'S' && pct <= 0 ? 'Z' : c
}
const UNIT_CODES: Record<string, string> = { PCS: 'H87', BOX: 'XBX', CTN: 'XCT', PKT: 'XPA', DZN: 'DZN', SET: 'SET', PLT: 'XPX', ROLL: 'XRO', LEN: 'H87', MTR: 'MTR', KG: 'KGM', LTR: 'LTR', HRS: 'HUR', REAM: 'RM' }
const unitCode = (u?: string | null) => UNIT_CODES[(u ?? 'PCS').toUpperCase()] ?? 'C62'
// BRD v1.3 BR-88: a UQC set on the unit (Units of Measure, or on the item's Unit & Pack) is used in place of the code above
const r2 = (n: number) => Math.round(n * 100) / 100

export interface Settings { asp: string; appointed: boolean; licenceNo: string; licenceType: string; legalName: string; address: string; city: string; emirate: string; goLive: string | null
  tallyCompany: string; tallySalesLedger: string; tallyVatLedger: string }
export interface Cust { id: string; code: string; name: string; trn: string | null; city: string; country: string; vatTreatment: string; peppol: 'yes' | 'no' | null
  address?: string; address2?: string; area?: string; state?: string; postalCode?: string; peppolId?: string }
interface Issue { field: string; message: string; fix: string }
export interface Payload {
  kind: 'invoice' | 'credit-note'; number: string; date: string; dueDate?: string; billingRef?: string; billingRefDate?: string; transactionType: string
  seller: { name: string; trn: string; endpoint: string; licence: string; licenceType: string; address: string; city: string; emirate: string }
  buyer: { name: string; trn?: string; endpoint: string; city: string; emirate?: string; country: string; address?: string; address2?: string; postalZone?: string }
  /** line amount and vat are in the base currency, as the books keep them */
  lines: { id: number; name: string; quantity: number; unit: string; price: number; amount: number; vat?: number; category: VatCat; percent: number }[]
  /** the base-currency totals, as booked (the Tally vouchers use these) */
  totals: { net: number; vat: number; total: number; /** typed on the document (26 Dec), part of the total: stated as the rounding amount */ roundOff?: number; fxRoundOff?: number }
  /** the document's own currency: the base currency unless the document was raised in another one, at rate (base per unit) */
  currency?: string; baseCurrency?: string; rate?: number; fxTotal?: number | null
}
const isoCcy = /^[A-Z]{3}$/
/** The figures the e-invoice states, in the document's own currency: each line, one VAT breakdown per category and rate,
    and the totals. A base-currency document keeps its booked amounts; a foreign one is converted at its rate, and its own
    total (kept exactly when it was raised) is the amount due, with any rounding difference stated as such. */
export function figures(p: Payload) {
  const base = p.baseCurrency ?? 'AED', ccy = p.currency ?? base
  const k = ccy !== base && p.rate && p.rate > 0 ? p.rate : 1
  const conv = (v: number) => k === 1 ? r2(v) : r2(v / k)
  const lines = p.lines.map(l => { const amount = conv(l.amount); return { ...l, amount, price: l.quantity ? r2(amount / l.quantity) : 0 } })
  const groups = new Map<string, { category: VatCat; percent: number; taxable: number; baseVat: number; lines: number }>()
  p.lines.forEach((l, i) => {
    const key = `${l.category}|${l.percent}`
    const g = groups.get(key) ?? { category: l.category, percent: l.percent, taxable: 0, baseVat: 0, lines: 0 }
    g.taxable = r2(g.taxable + lines[i]!.amount); g.baseVat = r2(g.baseVat + (l.vat ?? (l.category === 'S' ? r2(l.amount * l.percent / 100) : 0))); g.lines++
    groups.set(key, g)
  })
  const subtotals = [...groups.values()].map(g => ({ ...g, tax: conv(g.baseVat) }))
  const net = r2(lines.reduce((t, l) => t + l.amount, 0)), vat = r2(subtotals.reduce((t, g) => t + g.tax, 0)), inclusive = r2(net + vat)
  const payable = k === 1 ? r2(p.totals.total) : r2(p.fxTotal ?? inclusive)
  return { currency: ccy, foreign: ccy !== base, lines, subtotals, net, vat, inclusive, payable, rounding: r2(payable - inclusive),
    // BT-111: the VAT in AED, which a foreign-currency e-invoice also states
    vatAed: base === 'AED' ? r2(p.totals.vat) : null }
}
const isExport = (c: Cust) => c.vatTreatment !== 'standard' || (!!c.country && c.country !== 'AE')
// 21 Dec: a Peppol ID stored on the customer is used before the one worked out from the TRN
const endpointOf = (c: Cust) => isExport(c) ? EXPORT : c.peppol === 'no' ? NOT_ON_PEPPOL : peppolOf(c.peppolId) || (validTrn(c.trn) ? participantId(c.trn!) : NOT_ON_PEPPOL)

export function validate(p: Payload): Issue[] {
  const out: Issue[] = []
  const add = (field: string, message: string, fix: string) => out.push({ field, message, fix })
  if (!validTrn(p.seller.trn)) add('BT-31 Seller TRN', `Your TRN "${p.seller.trn}" is not 15 digits starting with 1.`, 'Settings › Company: correct the TRN.')
  if (!p.seller.licence.trim()) add('BT-30 Seller legal registration', 'Your trade licence number is missing.', 'E-Invoicing › Setup: enter the trade licence number.')
  if (!p.seller.emirate) add('BTAE-12 Seller emirate', 'The emirate of your registered address is missing.', 'E-Invoicing › Setup: choose the emirate.')
  if (!p.seller.address.trim()) add('BT-35 Seller address', 'Your registered address is missing.', 'E-Invoicing › Setup: enter the address.')
  if (!p.buyer.name.trim()) add('BT-44 Buyer name', 'The customer has no name.', 'Open the customer and add the legal name.')
  if (p.buyer.country === 'AE') {
    if (!validTrn(p.buyer.trn)) add('BT-48 Buyer TRN', `The customer's TRN "${p.buyer.trn ?? ''}" is not 15 digits starting with 1.`, 'Open the customer and correct the TRN, or set them as an export customer.')
    if (!p.buyer.emirate) add('BTAE-10 Buyer emirate', `"${p.buyer.city || 'blank'}" is not a UAE emirate or a known area.`, 'Open the customer and set the city to the emirate (for example Dubai or Sharjah).')
    if (!endpointOk(p.buyer.endpoint)) add('BT-49 Buyer electronic address', `The customer's Peppol ID "${p.buyer.endpoint}" is not a scheme and ID such as 0235:1002345678 (in the UAE, the 10-digit TIN).`, 'Open the customer and correct the Peppol ID, or clear it to use the one from the TRN.')
  }
  if (!p.lines.length) add('BG-25 Invoice lines', 'The document has no lines.', 'Only documents with lines can be sent.')
  const sum = r2(p.lines.reduce((t, l) => t + l.amount, 0))
  if (p.lines.length && Math.abs(sum - p.totals.net) > Math.max(0.05, p.lines.length * 0.01)) add('BT-106 Sum of line amounts', `Lines add up to ${sum.toFixed(2)} but the net total is ${p.totals.net.toFixed(2)}.`, 'Correct the lines or the discount so they agree.')
  // 21 Dec: the checks an ASP makes before it accepts a document, so a problem shows here and not as a rejection
  if (p.currency !== undefined && !isoCcy.test(p.currency)) add('BT-5 Invoice currency', `"${p.currency}" is not a three-letter currency code.`, 'Open the document and set its currency.')
  for (const l of p.lines) {
    if (!(l.quantity > 0)) add('BT-129 Invoiced quantity', `Line ${l.id} has a quantity of ${l.quantity}.`, 'Every line needs a quantity above zero.')
    if (!l.name.trim()) add('BT-153 Item name', `Line ${l.id} has no item name.`, 'Give the item a name in Items.')
  }
  const due = r2(p.totals.net + p.totals.vat + (p.totals.roundOff ?? 0))
  if (Math.abs(due - p.totals.total) > 0.01) add('BT-112 Total with VAT', `Net ${p.totals.net.toFixed(2)} plus VAT ${p.totals.vat.toFixed(2)}${p.totals.roundOff ? ` and the round-off ${p.totals.roundOff.toFixed(2)}` : ''} is ${due.toFixed(2)}, but the total is ${p.totals.total.toFixed(2)}.`, 'The document does not add up. Correct it with a credit note and a new invoice.')
  if (p.lines.length) {
    const f = figures(p), lineVat = r2(f.subtotals.reduce((t, g) => t + g.baseVat, 0))
    if (Math.abs(lineVat - p.totals.vat) > Math.max(0.01, p.lines.length * 0.01)) add('BT-110 VAT total', `The VAT on the lines adds up to ${lineVat.toFixed(2)}, but the VAT total is ${p.totals.vat.toFixed(2)}.`, 'The document does not add up. Correct it with a credit note and a new invoice.')
    if (f.foreign && Math.abs(r2(f.rounding - (p.totals.fxRoundOff ?? 0))) > 0.05) add('BT-115 Amount due', `In ${f.currency} the lines and VAT come to ${f.inclusive.toFixed(2)}, but the document's own total is ${f.payable.toFixed(2)}.`, 'Check the exchange rate on the document.')
  }
  if (p.kind === 'credit-note' && p.billingRef && !p.billingRefDate) add('BT-26 Preceding invoice date', `The date of invoice ${p.billingRef} is missing.`, 'Open the credit note and check the invoice it credits.')
  return out
}

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const tagIn = (ccy: string) => (name: string, v: number) => `<cbc:${name} currencyID="${esc(ccy)}">${v.toFixed(2)}</cbc:${name}>`
/** The PINT AE UBL 2.1 document an ASP receives (the ASP adds its own references when it is really sent). */
export function pintAeXml(p: Payload, uuid: string): string {
  const cn = p.kind === 'credit-note', root = cn ? 'CreditNote' : 'Invoice'
  const f = figures(p), tag = tagIn(f.currency)
  const party = (x: { name: string; trn?: string; endpoint: string; city: string; emirate?: string; country?: string; address?: string; address2?: string; postalZone?: string }, seller?: { licence: string; licenceType: string }) => {
    const [scheme, id] = x.endpoint.split(':')
    return [
      '    <cac:Party>', `      <cbc:EndpointID schemeID="${esc(scheme)}">${esc(id)}</cbc:EndpointID>`, '      <cac:PostalAddress>',
      ...(x.address ? [`        <cbc:StreetName>${esc(x.address)}</cbc:StreetName>`] : []), ...(x.address2 ? [`        <cbc:AdditionalStreetName>${esc(x.address2)}</cbc:AdditionalStreetName>`] : []),
      `        <cbc:CityName>${esc(x.city)}</cbc:CityName>`, ...(x.postalZone ? [`        <cbc:PostalZone>${esc(x.postalZone)}</cbc:PostalZone>`] : []),
      ...(x.emirate ? [`        <cbc:CountrySubentity>${esc(x.emirate)}</cbc:CountrySubentity>`] : []),
      `        <cac:Country><cbc:IdentificationCode>${esc(x.country ?? 'AE')}</cbc:IdentificationCode></cac:Country>`, '      </cac:PostalAddress>',
      ...(x.trn ? [`      <cac:PartyTaxScheme><cbc:CompanyID>${esc(x.trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`] : []),
      '      <cac:PartyLegalEntity>', `        <cbc:RegistrationName>${esc(x.name)}</cbc:RegistrationName>`,
      ...(seller ? [`        <cbc:CompanyID schemeAgencyName="${esc(seller.licenceType)}">${esc(seller.licence)}</cbc:CompanyID>`] : []),
      '      </cac:PartyLegalEntity>', '    </cac:Party>',
    ].join('\n')
  }
  // the category on a line or a breakdown; outside the scope of VAT states no rate, and E, AE and O give the reason
  const category = (c: VatCat, pct: number, reason: boolean) => `<cac:${reason ? 'TaxCategory' : 'ClassifiedTaxCategory'}><cbc:ID>${c}</cbc:ID>${c === 'O' ? '' : `<cbc:Percent>${pct}</cbc:Percent>`}${reason && EXEMPT_REASON[c] ? `<cbc:TaxExemptionReason>${EXEMPT_REASON[c]}</cbc:TaxExemptionReason>` : ''}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${reason ? 'TaxCategory' : 'ClassifiedTaxCategory'}>`
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    '  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>', '  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>',
    `  <cbc:ProfileExecutionID>${p.transactionType}</cbc:ProfileExecutionID>`, `  <cbc:ID>${esc(p.number)}</cbc:ID>`, `  <cbc:UUID>${esc(uuid)}</cbc:UUID>`, `  <cbc:IssueDate>${p.date}</cbc:IssueDate>`,
    ...(p.dueDate && !cn ? [`  <cbc:DueDate>${p.dueDate}</cbc:DueDate>`] : []),
    cn ? '  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>' : '  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>',
    `  <cbc:DocumentCurrencyCode>${esc(f.currency)}</cbc:DocumentCurrencyCode>`, '  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>',
    ...(p.billingRef ? [`  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(p.billingRef)}</cbc:ID>${p.billingRefDate ? `<cbc:IssueDate>${p.billingRefDate}</cbc:IssueDate>` : ''}</cac:InvoiceDocumentReference></cac:BillingReference>`] : []),
    '  <cac:AccountingSupplierParty>', party({ ...p.seller, country: 'AE' }, p.seller), '  </cac:AccountingSupplierParty>',
    '  <cac:AccountingCustomerParty>', party(p.buyer), '  </cac:AccountingCustomerParty>',
    '  <cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode></cac:PaymentMeans>',
    // one breakdown for each VAT category and rate (21 Dec: before, the first line's category stood for the whole document)
    '  <cac:TaxTotal>', `    ${tag('TaxAmount', f.vat)}`,
    ...f.subtotals.flatMap(g => ['    <cac:TaxSubtotal>', `      ${tag('TaxableAmount', g.taxable)}`, `      ${tag('TaxAmount', g.tax)}`, `      ${category(g.category, g.percent, true)}`, '    </cac:TaxSubtotal>']),
    '  </cac:TaxTotal>',
    // BT-111: a document in another currency also states its VAT in AED
    ...(f.foreign && f.vatAed !== null ? ['  <cac:TaxTotal>', `    ${tagIn('AED')('TaxAmount', f.vatAed)}`, '  </cac:TaxTotal>'] : []),
    '  <cac:LegalMonetaryTotal>', `    ${tag('LineExtensionAmount', f.net)}`, `    ${tag('TaxExclusiveAmount', f.net)}`, `    ${tag('TaxInclusiveAmount', f.inclusive)}`,
    ...(f.rounding ? [`    ${tag('PayableRoundingAmount', f.rounding)}`] : []), `    ${tag('PayableAmount', f.payable)}`, '  </cac:LegalMonetaryTotal>',
    ...f.lines.map(l => [
      `  <cac:${root}Line>`, `    <cbc:ID>${l.id}</cbc:ID>`,
      `    <cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'} unitCode="${l.unit}">${l.quantity}</cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'}>`, `    ${tag('LineExtensionAmount', l.amount)}`,
      `    <cac:Item><cbc:Name>${esc(l.name)}</cbc:Name>${category(l.category, l.percent, false)}</cac:Item>`,
      `    <cac:Price>${tag('PriceAmount', l.price)}<cbc:BaseQuantity unitCode="${l.unit}">1</cbc:BaseQuantity></cac:Price>`, `  </cac:${root}Line>`,
    ].join('\n')),
    `</${root}>`,
  ].join('\n')
}

const EMIRATE_NAME: Record<string, string> = Object.fromEntries(EMIRATES)
const tallyAmt = (n: number) => n.toFixed(2)
/** One ready document as a TallyPrime accounting voucher. Tally writes a debit as a negative amount with ISDEEMEDPOSITIVE
    Yes and a credit as a positive one. An invoice debits the customer and credits sales and output VAT; a credit note is
    the reverse, against the invoice's bill. REMOTEID makes a second import of the same document update it, not add it. */
export function tallyVoucher(p: Payload, remoteId: string, ledgers: { sales: string; vat: string }): string {
  const cn = p.kind === 'credit-note', type = cn ? 'Credit Note' : 'Sales'
  const net = r2(p.totals.net), vat = r2(p.totals.vat), ro = r2(p.totals.roundOff ?? 0), gross = r2(net + vat + ro)
  const sign = (dr: boolean, v: number) => dr ? `-${tallyAmt(v)}` : tallyAmt(v)
  const entry = (ledger: string, dr: boolean, v: number, party?: { bill: string; type: 'New Ref' | 'Agst Ref' }) => [
    '      <ALLLEDGERENTRIES.LIST>', `       <LEDGERNAME>${esc(ledger)}</LEDGERNAME>`, `       <ISDEEMEDPOSITIVE>${dr ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`,
    `       <ISPARTYLEDGER>${party ? 'Yes' : 'No'}</ISPARTYLEDGER>`, `       <AMOUNT>${sign(dr, v)}</AMOUNT>`,
    ...(party ? ['       <BILLALLOCATIONS.LIST>', `        <NAME>${esc(party.bill)}</NAME>`, `        <BILLTYPE>${party.type}</BILLTYPE>`, `        <AMOUNT>${sign(dr, v)}</AMOUNT>`, '       </BILLALLOCATIONS.LIST>'] : []),
    '      </ALLLEDGERENTRIES.LIST>',
  ].join('\n')
  const b = p.buyer
  const notes = [`PROfixs ${p.number}`, b.trn ? `Buyer TRN ${b.trn}` : 'Export, no buyer TRN', b.emirate ? `Emirate ${EMIRATE_NAME[b.emirate] ?? b.emirate}` : `Country ${b.country}`,
    `Peppol ${b.endpoint}`, `PINT AE type ${p.transactionType}`, ...(p.billingRef ? [`Against ${p.billingRef}`] : [])].join(' | ')
  return [
    `    <VOUCHER REMOTEID="${esc(remoteId)}" VCHTYPE="${type}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
    `     <DATE>${p.date.replace(/-/g, '')}</DATE>`, `     <EFFECTIVEDATE>${p.date.replace(/-/g, '')}</EFFECTIVEDATE>`,
    `     <GUID>${esc(remoteId)}</GUID>`, `     <VOUCHERTYPENAME>${type}</VOUCHERTYPENAME>`, `     <VOUCHERNUMBER>${esc(p.number)}</VOUCHERNUMBER>`,
    `     <REFERENCE>${esc(p.billingRef ?? p.number)}</REFERENCE>`, `     <PARTYLEDGERNAME>${esc(b.name)}</PARTYLEDGERNAME>`, `     <PARTYNAME>${esc(b.name)}</PARTYNAME>`,
    `     <BASICBUYERNAME>${esc(b.name)}</BASICBUYERNAME>`, ...(b.emirate ? [`     <PLACEOFSUPPLY>${esc(EMIRATE_NAME[b.emirate] ?? b.emirate)}</PLACEOFSUPPLY>`] : []),
    `     <COUNTRYOFRESIDENCE>${b.country === 'AE' ? 'United Arab Emirates' : esc(b.country)}</COUNTRYOFRESIDENCE>`,
    `     <NARRATION>${esc(notes)}</NARRATION>`, '     <ISINVOICE>No</ISINVOICE>',
    entry(b.name, !cn, gross, cn ? { bill: p.billingRef ?? p.number, type: 'Agst Ref' } : { bill: p.number, type: 'New Ref' }),
    entry(ledgers.sales, cn, net),
    ...(vat ? [entry(ledgers.vat, cn, vat)] : []),
    // the round-off goes to Tally's own rounding ledger, on the side that balances the voucher
    ...(ro ? [entry('Round Off', cn === ro > 0, Math.abs(ro))] : []),
    '    </VOUCHER>',
  ].join('\n')
}
/** The import envelope TallyPrime reads (Gateway of Tally › Import › Transactions, or posted to Tally's XML port). */
export function tallyEnvelope(company: string, vouchers: string[], skipped: { no: string; why: string }[], range: { from: string; to: string }): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!-- PROfixs e-invoicing vouchers ${range.from} to ${range.to}: ${vouchers.length} ready. Tally's e-invoicing sends them. -->`,
    ...skipped.map(x => `<!-- Not ready, left out: ${esc(x.no)}: ${esc(x.why).replace(/--/g, '-')} -->`),
    '<ENVELOPE>', ' <HEADER>', '  <TALLYREQUEST>Import Data</TALLYREQUEST>', ' </HEADER>', ' <BODY>', '  <IMPORTDATA>', '   <REQUESTDESC>', '    <REPORTNAME>Vouchers</REPORTNAME>',
    ...(company ? ['    <STATICVARIABLES>', `     <SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>`, '    </STATICVARIABLES>'] : []),
    '   </REQUESTDESC>', '   <REQUESTDATA>',
    ...vouchers.map(v => `   <TALLYMESSAGE xmlns:UDF="TallyUDF">\n${v}\n   </TALLYMESSAGE>`),
    '   </REQUESTDATA>', '  </IMPORTDATA>', ' </BODY>', '</ENVELOPE>', '',
  ].join('\n')
}

const SET_SQL = `SELECT asp, appointed, licence_no AS "licenceNo", licence_type AS "licenceType", legal_name AS "legalName", address, city, emirate, to_char(go_live,'YYYY-MM-DD') AS "goLive",
  tally_company AS "tallyCompany", tally_sales_ledger AS "tallySalesLedger", tally_vat_ledger AS "tallyVatLedger" FROM einv_settings WHERE company_id=$1`
const CUST_SQL = `SELECT id, code, name, trn, city, country, vat_treatment AS "vatTreatment", peppol, address, address2, area, state, postal_code AS "postalCode", peppol_id AS "peppolId" FROM party WHERE company_id=$1 AND kind='customer'`
export const settingsOf = async (tx: Tx, companyId: string) => (await tx.query<Settings>(SET_SQL, [companyId])).rows[0] ?? null

export interface Doc { kind: 'invoice' | 'credit-note'; id: string; no: string; date: string; dueDate: string | null; customerId: string; branchId: string; billingRef: string | null; billingRefDate: string | null; net: string; vat: string; total: string
  currency: string | null; fxRate: string | null; fxTotal: string | null; roundOff: string; fxRoundOff: string | null }
export async function docs(tx: Tx, p: Principal, from: string, id?: { kind: string; id: string }) {
  const inv = (!id || id.kind === 'invoice') ? (await tx.query<Doc>(`SELECT 'invoice' AS kind, id, doc_no AS no, to_char(doc_date,'YYYY-MM-DD') AS date, to_char(due_date,'YYYY-MM-DD') AS "dueDate", customer_id AS "customerId", branch_id AS "branchId", NULL AS "billingRef", NULL AS "billingRefDate", subtotal::text AS net, vat::text, total::text,
      currency, fx_rate::text AS "fxRate", fx_total::text AS "fxTotal", round_off::text AS "roundOff", CASE WHEN currency IS NOT NULL THEN COALESCE(fx_round_off, round(round_off / fx_rate, 2))::text END AS "fxRoundOff"
      FROM sales_invoice WHERE company_id=$1 AND doc_date >= $2 AND ($3::text IS NULL OR id=$3) ORDER BY doc_date DESC, doc_no DESC LIMIT 500`, [p.companyId, from, id?.id ?? null])).rows : []
  const cn = (!id || id.kind === 'credit-note') ? (await tx.query<Doc>(`SELECT 'credit-note' AS kind, c.id, c.doc_no AS no, to_char(c.doc_date,'YYYY-MM-DD') AS date, NULL AS "dueDate", c.customer_id AS "customerId", i.branch_id AS "branchId", i.doc_no AS "billingRef", to_char(i.doc_date,'YYYY-MM-DD') AS "billingRefDate", c.subtotal::text AS net, c.vat::text, c.total::text,
      COALESCE(c.currency, i.currency) AS currency, COALESCE(c.fx_rate, i.fx_rate)::text AS "fxRate", c.fx_total::text AS "fxTotal", c.round_off::text AS "roundOff", CASE WHEN COALESCE(c.currency, i.currency) IS NOT NULL THEN round(c.round_off / COALESCE(c.fx_rate, i.fx_rate), 2)::text END AS "fxRoundOff"
      FROM credit_note c JOIN sales_invoice i ON i.company_id=c.company_id AND i.id=c.invoice_id WHERE c.company_id=$1 AND c.doc_date >= $2 AND ($3::text IS NULL OR c.id=$3) ORDER BY c.doc_date DESC LIMIT 500`, [p.companyId, from, id?.id ?? null])).rows : []
  return [...inv, ...cn].filter(d => canBranch(p, d.branchId))
}
export async function payloads(tx: Tx, p: Principal, s: Settings | null, list: Doc[]) {
  const co = (await tx.query<{ name: string; trn: string | null }>('SELECT name, trn FROM company WHERE id=$1', [p.companyId])).rows[0]!
  const custs = new Map((await tx.query<Cust>(CUST_SQL, [p.companyId])).rows.map(c => [c.id, c]))
  const invIds = list.filter(d => d.kind === 'invoice').map(d => d.id), cnIds = list.filter(d => d.kind === 'credit-note').map(d => d.id)
  const base = (await tx.query<{ b: string | null }>('SELECT base_currency AS b FROM company WHERE id=$1', [p.companyId])).rows[0]?.b || 'AED'
  type L = { docId: string; n: number; name: string; qty: string; net: string; vat: string; rate: string; uom: string | null; uqc: string | null; kind: string | null }
  const lines = [
    ...(await tx.query<L>(`SELECT l.invoice_id AS "docId", l.line_no AS n, COALESCE(NULLIF(l.description,''), i.name, l.sku) || ' (' || l.sku || ')' AS name, l.qty::text, l.net::text, l.vat::text, l.vat_rate::text AS rate, i.uom, NULLIF(u.uqc,'') AS uqc, t.kind
        FROM sales_invoice_line l LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
        LEFT JOIN tax_code t ON t.company_id=l.company_id AND t.code=l.tax_code WHERE l.company_id=$1 AND l.invoice_id = ANY($2) ORDER BY l.line_no`, [p.companyId, invIds])).rows.map(l => ({ ...l, name: toPlain(l.name) })), // words only: a tax invoice has no bold
    ...(await tx.query<L>(`SELECT l.credit_id AS "docId", l.invoice_line_no AS n, COALESCE(i.name, l.sku) || ' (' || l.sku || ')' AS name, l.qty::text, l.net::text, l.vat::text, COALESCE(sl.vat_rate, CASE WHEN l.net > 0 THEN round(l.vat / l.net, 2) ELSE 0 END)::text AS rate, i.uom, NULLIF(u.uqc,'') AS uqc, t.kind
        FROM credit_note_line l LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku LEFT JOIN uom u ON u.company_id=i.company_id AND u.code=i.uom
        LEFT JOIN credit_note c ON c.company_id=l.company_id AND c.id=l.credit_id
        LEFT JOIN sales_invoice_line sl ON sl.company_id=l.company_id AND sl.invoice_id=c.invoice_id AND sl.line_no=l.invoice_line_no
        LEFT JOIN tax_code t ON t.company_id=l.company_id AND t.code=sl.tax_code WHERE l.company_id=$1 AND l.credit_id = ANY($2) ORDER BY l.invoice_line_no`, [p.companyId, cnIds])).rows,
  ]
  return list.map(d => {
    const c = custs.get(d.customerId)!
    const exp = isExport(c)
    const ls = lines.filter(l => l.docId === d.id).map((l, i) => {
      const qty = Number(l.qty), amount = r2(Number(l.net)), pct = r2(Number(l.rate) * 100), category = categoryOf(l.kind, pct)
      return { id: i + 1, name: l.name, quantity: qty, unit: l.uqc || unitCode(l.uom), price: qty ? r2(amount / qty) : 0, amount, vat: r2(Number(l.vat)), category,
        percent: category === 'S' ? pct : 0 }
    })
    const payload: Payload = {
      kind: d.kind, number: d.no, date: d.date, ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...(d.billingRef ? { billingRef: d.billingRef } : {}), ...(d.billingRefDate ? { billingRefDate: d.billingRefDate } : {}), transactionType: `0000000${exp ? '1' : '0'}`,
      seller: { name: s?.legalName || co.name, trn: co.trn ?? '', endpoint: validTrn(co.trn) ? participantId(co.trn!) : '', licence: s?.licenceNo ?? '', licenceType: s?.licenceType ?? 'TL', address: s?.address ?? '', city: s?.city ?? '', emirate: s?.emirate ?? '' },
      buyer: { name: c.name, ...(exp ? {} : { trn: c.trn ?? '' }), endpoint: endpointOf(c), city: c.city, ...(exp ? {} : { emirate: buyerEmirate(c) }), country: exp ? (c.country !== 'AE' ? c.country : 'OM') : 'AE',
        // 21 Dec: the customer's own address lines, not the city alone
        ...(c.address?.trim() ? { address: c.address.trim() } : {}), ...([c.address2, c.area].some(x => x?.trim()) ? { address2: [c.address2, c.area].map(x => x?.trim()).filter(Boolean).join(', ') } : {}),
        ...(c.postalCode?.trim() ? { postalZone: c.postalCode.trim() } : {}) } as Payload['buyer'],
      lines: ls, totals: { net: r2(Number(d.net)), vat: r2(Number(d.vat)), total: r2(Number(d.total)), ...(Number(d.roundOff) ? { roundOff: r2(Number(d.roundOff)), ...(d.fxRoundOff !== null ? { fxRoundOff: r2(Number(d.fxRoundOff)) } : {}) } : {}) },
      currency: d.currency || base, baseCurrency: base, rate: d.fxRate ? Number(d.fxRate) : 1, fxTotal: d.fxTotal ? Number(d.fxTotal) : null,
    }
    const issues = validate(payload)
    // 21 Dec: once the data is complete, the XML itself is checked against the PINT AE rules before it can go out
    return { doc: d, customer: c, payload, issues: issues.length ? issues : checkPintAe(pintAeXml(payload, '00000000-0000-0000-0000-000000000000')) }
  })
}

const ledgerName = z.string().trim().max(100).refine(v => !/[<>&"]/.test(v), 'A Tally name cannot hold < > & or ".')
const SettingsIn = z.object({ asp: z.enum(['wafeq', 'flick', 'complyance', 'cleartax', 'tally']), appointed: z.boolean().default(false), licenceNo: z.string().trim().max(40).default(''),
  licenceType: z.enum(['TL', 'EID', 'PAS', 'CD']).default('TL'), legalName: z.string().trim().max(160).default(''), address: z.string().trim().max(200).default(''), city: z.string().trim().max(80).default(''),
  emirate: z.enum(['', 'DXB', 'AUH', 'SHJ', 'AJM', 'UAQ', 'RAK', 'FUJ']).default(''), goLive: z.string().regex(dateRe).nullable().default(null),
  tallyCompany: ledgerName.default(''), tallySalesLedger: ledgerName.default('Sales'), tallyVatLedger: ledgerName.default('Output VAT @ 5%') })

export async function eInvoiceRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/einvoicing', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const from = s?.goLive ?? daysBefore(localToday(), 30)
      const checked = await payloads(tx, p, s, await docs(tx, p, from))
      const used = new Set(checked.map(c => c.customer.id))
      const custs = (await tx.query<Cust>(`${CUST_SQL} AND active ORDER BY name`, [p.companyId])).rows
      // 21 Dec (step 3B): the connection, and where each document stands with it
      const conn = connectionView(await connOf(tx, p.companyId), s), sent = await sendRows(tx, p.companyId), canPost = can(p, 'finance', 'post')
      const stateFor = (c: typeof checked[number]) => sendState(sent.get(`${c.doc.kind}:${c.doc.id}`), { ready: !c.issues.length, beforeGoLive: !s?.goLive || c.doc.date < s.goLive, connection: conn, canPost,
        xmlHash: createHash('sha256').update(pintAeXml(c.payload, einvUuid(p.companyId, c.doc.id))).digest('hex') })
      return {
        connection: conn,
        settings: s, asps: ASPS, emirates: EMIRATES.map(([code, name]) => ({ code, name })), canEdit: can(p, 'finance', 'post'),
        // connected: real e-invoices go out through a provider (not the test connection, nor a provider's test system)
        connected: conn.sending && !conn.test, from,
        tallyKey: (await tx.query<{ hint: string; createdAt: string; createdBy: string; lastUsedAt: string | null }>(`SELECT k.hint, k.created_at AS "createdAt", COALESCE(u.name, k.created_by) AS "createdBy", k.last_used_at AS "lastUsedAt"
          FROM tally_feed_key k LEFT JOIN app_user u ON u.company_id=k.company_id AND u.id=k.created_by WHERE k.company_id=$1 AND k.revoked_at IS NULL`, [p.companyId])).rows[0] ?? null,
        tallyFeedPath: '/api/tally/einvoice-vouchers',
        docs: checked.map(c => ({ kind: c.doc.kind, id: c.doc.id, no: c.doc.no, date: c.doc.date, customerId: c.customer.id, customer: c.customer.name, total: c.payload.totals.total,
          endpoint: c.payload.buyer.endpoint, pdfCopy: c.payload.buyer.endpoint === NOT_ON_PEPPOL || c.payload.buyer.endpoint === EXPORT, ready: !c.issues.length, issues: c.issues, send: stateFor(c) })),
        customers: custs.filter(c => used.has(c.id) || custs.length <= 200).map(c => {
          const exp = isExport(c), em = exp ? 'Export' : buyerEmirate(c)
          return { id: c.id, code: c.code, name: c.name, trn: c.trn ?? '', trnOk: exp || validTrn(c.trn), emirate: em ?? '', emirateOk: !!em, endpoint: endpointOf(c),
            peppol: exp ? 'Export' : c.peppol === 'no' ? 'Not yet' : c.peppol === 'yes' ? 'Registered' : 'Not checked', ready: (exp || validTrn(c.trn)) && !!em }
        }),
      }
    })
  })

  app.put('/einvoicing/settings', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const b = SettingsIn.parse(req.body)
    if (b.licenceNo && !/^[A-Za-z0-9/-]{3,40}$/.test(b.licenceNo)) throw badRequest('Enter the trade licence number as printed, for example 1234567 or CN-1234567.')
    return withCompany(db, p.companyId, async tx => {
      const before = await settingsOf(tx, p.companyId)
      if (b.asp === 'tally' && (!b.tallySalesLedger || !b.tallyVatLedger)) throw badRequest('Enter the Tally sales ledger and output VAT ledger the vouchers post to.')
      await tx.query(`INSERT INTO einv_settings (company_id, asp, appointed, licence_no, licence_type, legal_name, address, city, emirate, go_live, updated_by, tally_company, tally_sales_ledger, tally_vat_ledger)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
        ON CONFLICT (company_id) DO UPDATE SET asp=EXCLUDED.asp, appointed=EXCLUDED.appointed, licence_no=EXCLUDED.licence_no, licence_type=EXCLUDED.licence_type, legal_name=EXCLUDED.legal_name, address=EXCLUDED.address,
          city=EXCLUDED.city, emirate=EXCLUDED.emirate, go_live=EXCLUDED.go_live, updated_by=EXCLUDED.updated_by, updated_at=now(),
          tally_company=EXCLUDED.tally_company, tally_sales_ledger=EXCLUDED.tally_sales_ledger, tally_vat_ledger=EXCLUDED.tally_vat_ledger`,
        [p.companyId, b.asp, b.appointed, b.licenceNo, b.licenceType, b.legalName, b.address, b.city, b.emirate, b.goLive, p.userId, b.tallyCompany, b.tallySalesLedger, b.tallyVatLedger])
      await audit(tx, p, 'settings', 'einvoice', p.companyId, before, b, req.ip)
      return settingsOf(tx, p.companyId)
    })
  })

  app.put('/customers/:id/peppol', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    const { id } = z.object({ id: z.string() }).parse(req.params)
    const b = z.object({ value: z.enum(['yes', 'no']).nullable() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const c = (await tx.query<{ peppol: string | null; name: string }>(`SELECT peppol, name FROM party WHERE company_id=$1 AND kind='customer' AND id=$2`, [p.companyId, id])).rows[0]
      if (!c) throw notFound('Customer')
      await tx.query('UPDATE party SET peppol=$3 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.value])
      await audit(tx, p, 'peppol', 'party', id, { peppol: c.peppol }, { peppol: b.value }, req.ip)
      return { ok: true }
    })
  })

  /** One document's check, for the e-invoice panel on the invoice or credit note. */
  app.get('/einvoicing/:kind/:id', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ kind: z.enum(['invoice', 'credit-note']), id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const list = await docs(tx, p, '0001-01-01', q)
      if (!list.length) throw notFound(q.kind === 'invoice' ? 'Invoice' : 'Credit note')
      const [c] = await payloads(tx, p, s, list)
      const conn = connectionView(await connOf(tx, p.companyId), s)
      const send = sendState((await sendRows(tx, p.companyId, q)).get(`${q.kind}:${q.id}`), { ready: !c!.issues.length, beforeGoLive: !s?.goLive || c!.doc.date < s.goLive, connection: conn, canPost: can(p, 'finance', 'post'),
        xmlHash: createHash('sha256').update(pintAeXml(c!.payload, einvUuid(p.companyId, q.id))).digest('hex') })
      return { send, connection: { sending: conn.sending, test: conn.test, provider: conn.provider, providerName: conn.providerName, blocked: conn.blocked }, configured: !!s, goLive: s?.goLive ?? null, beforeGoLive: !!s?.goLive && c!.doc.date < s.goLive, connected: conn.sending && !conn.test, asp: ASPS.find(a => a.id === s?.asp)?.name ?? null, tally: s?.asp === 'tally',
        ready: !c!.issues.length, issues: c!.issues, endpoint: c!.payload.buyer.endpoint, pdfCopy: c!.payload.buyer.endpoint === NOT_ON_PEPPOL || c!.payload.buyer.endpoint === EXPORT, transactionType: c!.payload.transactionType }
    })
  })

  /** The PINT AE XML of one invoice or credit note, to check or hand to the ASP's own portal. */
  app.get('/einvoicing/:kind/:id/xml', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = z.object({ kind: z.enum(['invoice', 'credit-note']), id: z.string() }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      const list = await docs(tx, p, '0001-01-01', q)
      if (!list.length) throw notFound(q.kind === 'invoice' ? 'Invoice' : 'Credit note')
      const [c] = await payloads(tx, p, await settingsOf(tx, p.companyId), list)
      // the ID it was sent with, once sent; a corrected document can carry a new one
      const via = await connOf(tx, p.companyId), row = (await sendRows(tx, p.companyId, q)).get(`${q.kind}:${q.id}`)
      const uuid = row && counts(row, { provider: via?.provider ?? 'test', test: isTest(via) }) ? row.uuid : einvUuid(p.companyId, q.id)
      const xml = pintAeXml(c!.payload, uuid)
      // the result of the PINT AE check goes with the file, so whoever hands it to an ASP portal knows it passed
      void reply.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${c!.doc.no}.xml"`)
        .header('x-pint-ae-check', checkPintAe(xml).length ? 'failed' : 'passed')
      return xml
    })
  })

  /* ---- The Tally voucher feed: the same ready documents, as TallyPrime import XML ---- */
  const Range = z.object({ from: z.string().regex(dateRe).optional(), to: z.string().regex(dateRe).optional() })
  async function tallyXml(tx: Tx, p: Principal, q: z.infer<typeof Range>) {
    const s = await settingsOf(tx, p.companyId)
    // the company's own date (Dubai), not UTC: from midnight to 4 am the UTC date is still yesterday, and today's invoices were left out
    const today = localToday()
    const goLive = s?.goLive ?? null
    // never before go-live: a document dated earlier is not an e-invoice
    let from = q.from ?? goLive ?? daysBefore(today, 30)
    if (goLive && from < goLive) from = goLive
    const to = q.to ?? today
    if (to < from) throw badRequest('The "to" date is before the "from" date.')
    const checked = (await payloads(tx, p, s, (await docs(tx, p, from)).filter(d => d.date <= to)))
      .sort((a, b) => a.doc.date.localeCompare(b.doc.date) || a.doc.no.localeCompare(b.doc.no))
    const ready = checked.filter(c => !c.issues.length), skipped = checked.filter(c => c.issues.length)
    const ledgers = { sales: s?.tallySalesLedger || 'Sales', vat: s?.tallyVatLedger || 'Output VAT @ 5%' }
    const ids = ready.length ? new Map((await tx.query<{ id: string; u: string }>(`SELECT x AS id, md5($1 || ':' || x)::uuid::text AS u FROM unnest($2::text[]) x`, [p.companyId, ready.map(c => c.doc.id)])).rows.map(r => [r.id, r.u])) : new Map<string, string>()
    return {
      xml: tallyEnvelope(s?.tallyCompany ?? '', ready.map(c => tallyVoucher(c.payload, ids.get(c.doc.id)!, ledgers)), skipped.map(c => ({ no: c.doc.no, why: c.issues.map(i => i.field).join(', ') })), { from, to }),
      from, to, count: ready.length, skipped: skipped.length,
    }
  }
  const sendXml = (reply: import('fastify').FastifyReply, r: Awaited<ReturnType<typeof tallyXml>>, name: string) => {
    void reply.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`)
      .header('x-vouchers', String(r.count)).header('x-not-ready', String(r.skipped))
    return r.xml
  }

  /** For a signed-in Finance user: the vouchers as a file, to import in TallyPrime by hand. */
  app.get('/einvoicing/tally.xml', async (req, reply) => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    const q = Range.parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const r = await tallyXml(tx, p, q)
      await audit(tx, p, 'export', 'tally_vouchers', p.companyId, null, { from: r.from, to: r.to, vouchers: r.count }, req.ip)
      return sendXml(reply, r, `tally-vouchers-${r.from}-to-${r.to}.xml`)
    })
  })

  /** For Tally itself (a TDL, a scheduled script or Tally's own integration): no session, only the company's feed key. */
  app.get('/tally/einvoice-vouchers', async (req, reply) => {
    const auth = String(req.headers.authorization ?? '')
    const key = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(auth)?.[1]
    if (!key) throw new HttpError(401, 'Send the Tally feed key as "Authorization: Bearer <key>".', 'unauthenticated')
    const companyId = (await db.query<{ c: string | null }>('SELECT tally_feed_company($1) AS c', [sha256(key)])).rows[0]?.c
    if (!companyId) throw new HttpError(401, 'This Tally feed key is not valid or was revoked.', 'unauthenticated')
    const q = Range.parse(req.query)
    // the key reads finance documents of every branch and changes nothing
    const p: Principal = { companyId, userId: 'tally-feed', name: 'Tally feed', email: '', roleId: 'tally-feed', perms: { finance: ['view'] }, branches: 'all' }
    return withCompany(db, companyId, async tx => sendXml(reply, await tallyXml(tx, p, q), 'tally-vouchers.xml'))
  })

  /** Finance creates the feed key, or replaces it; the key is shown once and only its hash is kept. */
  app.post('/einvoicing/tally-key', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tally-key:${p.companyId}`])
      const old = (await tx.query<{ id: string }>('UPDATE tally_feed_key SET revoked_at=now(), revoked_by=$2 WHERE company_id=$1 AND revoked_at IS NULL RETURNING id', [p.companyId, p.userId])).rows[0]
      const key = newToken(), id = randomUUID(), hint = `…${key.slice(-4)}`
      await tx.query('INSERT INTO tally_feed_key (company_id, id, token_hash, hint, created_by) VALUES ($1,$2,$3,$4,$5)', [p.companyId, id, sha256(key), hint, p.userId])
      await audit(tx, p, old ? 'rotate' : 'create', 'tally_feed_key', id, old ? { replaced: old.id } : null, { hint }, req.ip)
      return { key, hint, replaced: !!old }
    })
  })

  app.post('/einvoicing/tally-key/revoke', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'post')
    return withCompany(db, p.companyId, async tx => {
      const k = (await tx.query<{ id: string; hint: string }>('UPDATE tally_feed_key SET revoked_at=now(), revoked_by=$2 WHERE company_id=$1 AND revoked_at IS NULL RETURNING id, hint', [p.companyId, p.userId])).rows[0]
      if (!k) throw notFound('Tally feed key')
      await audit(tx, p, 'revoke', 'tally_feed_key', k.id, { hint: k.hint }, null, req.ip)
      return { ok: true }
    })
  })
}
