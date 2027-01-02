/* UAE e-invoicing (Peppol PINT AE) through an Accredited Service Provider (ASP).
   In the UAE's five-corner model the seller's ERP (corner 1) sends each invoice to its ASP (corner 2). The ASP checks it
   against PINT AE, delivers it over Peppol to the buyer's ASP (corner 3) and buyer (corner 4), and reports the tax data
   to the FTA (corner 5). This module builds the invoice data and the PINT AE UBL XML, checks the fields the Ministry of
   Finance lists as mandatory, and talks to an ASP through one adapter. The adapter shipped here is a demo sandbox that
   answers inside the browser the way a real ASP's API does (JSON in, statuses and an FTA acknowledgement back);
   a production ASP adapter (Wafeq, Flick, Complyance …) runs on the server, where its API key can be kept secret.
   Sources: UAE Electronic Invoicing Guidelines v2.0 (MoF, Oct 2026), Mandatory Fields v1.1, Peppol PINT AE Billing. */
import type { Data, Invoice, Party, SalesReturn } from './types'
import { PostingError, invoiceLines, VAT_RATE } from './engine'
import { audit } from './approvals'
import { createExpenseBill, DEMO_BRANCH_EMIRATE } from './accounting'
import { addDays, round2, today, uid } from './util'

const fail = (m: string): never => { throw new PostingError(m) }

/* ---------------- providers ---------------- */
export type AspId = 'demo' | 'wafeq' | 'flick' | 'complyance' | 'cleartax'
export interface AspInfo { id: AspId; name: string; base: string; price: string; ready: boolean; note: string }
export const ASPS: AspInfo[] = [
  { id: 'demo', name: 'PROfixs Demo ASP (sandbox)', base: 'https://sandbox.asp.profix.example/ae/v1', price: 'Free', ready: true,
    note: 'Built into this demo. It answers like a real ASP, but nothing leaves the browser and nothing reaches Peppol or the FTA.' },
  { id: 'wafeq', name: 'Wafeq E-Invoicing ASP', base: 'https://api.wafeq.com/ae/v1', price: 'From AED 89 per TRN a month, plus AED 0.20 to 0.35 per document', ready: false,
    note: 'Published prices and a free sandbox. Connected from the PROfixs server in production.' },
  { id: 'flick', name: 'Flick Network', base: 'https://api.flick.network', price: 'Quote only', ready: false, note: 'Dedicated e-invoicing layer over an existing ERP. Connected from the PROfixs server in production.' },
  { id: 'complyance', name: 'Complyance', base: 'https://api.complyance.io', price: 'Quote only', ready: false, note: 'API-first ASP. Connected from the PROfixs server in production.' },
  { id: 'cleartax', name: 'ClearTax UAE', base: 'https://api.cleartax.com/ae', price: 'Quote only', ready: false, note: 'Own Peppol access point, for larger ERP setups. Connected from the PROfixs server in production.' },
]
export const aspOf = (id?: AspId) => ASPS.find(a => a.id === id) ?? ASPS[0]

export const EMIRATES = [
  { code: 'DXB', name: 'Dubai' }, { code: 'AUH', name: 'Abu Dhabi' }, { code: 'SHJ', name: 'Sharjah' }, { code: 'AJM', name: 'Ajman' },
  { code: 'UAQ', name: 'Umm Al Quwain' }, { code: 'RAK', name: 'Ras Al Khaimah' }, { code: 'FUJ', name: 'Fujairah' },
] as const
/** The emirate a city or area belongs to (PINT AE needs it as its own field). */
export function emirateOf(city?: string): string | undefined {
  const c = (city ?? '').toLowerCase()
  const hit = EMIRATES.find(e => c.includes(e.name.toLowerCase()))
  if (hit) return hit.code
  if (/jebel ali|deira|al quoz|qusais|jafza|business bay/.test(c)) return 'DXB'
  if (/mussafah|al ain|khalifa|kizad|ruwais/.test(c)) return 'AUH'
  if (/hamriyah|saif|khor fakkan|kalba/.test(c)) return 'SHJ'
  return undefined
}
/** The emirate a branch's sales are reported under in VAT 201 box 1: on the server from the branch's city, as the
 *  server's return works it out; in the demo from its own branch map. */
export function branchEmirate(b: { id: string; city?: string }, server: boolean): string | undefined {
  if (!server) return DEMO_BRANCH_EMIRATE[b.id] ?? 'Dubai'
  const code = emirateOf(b.city)
  return code ? EMIRATES.find(e => e.code === code)?.name : undefined
}

export interface EInvoiceSettings {
  asp: AspId; env: 'sandbox' | 'live'; keyHint: string; connectedOn: string; connectedBy: string
  /** Invoices dated on or after this go to the ASP. */
  goLive: string
  /** Send every new invoice and credit note as soon as it is issued. */
  autoSend: boolean
  /** Seller legal registration (trade licence by default) and emirate: mandatory fields on every e-invoice. */
  licenceNo: string; licenceType: 'TL' | 'EID' | 'PAS' | 'CD'; emirate: string
  /** The company has selected this ASP in EmaraTax. */
  appointed: boolean
}
export type EStatus = 'Rejected' | 'Submitted' | 'Delivered' | 'Reported'
export interface EIssue { field: string; message: string; fix: string }
export interface EEvent { at: string; step: string; note?: string }
export interface EDoc {
  id: string; kind: 'invoice' | 'credit-note'; docId: string; docNo: string; customerId: string; date: string; net: number; vat: number; total: number
  status: EStatus; uuid: string; aspRef?: string; ftaRef?: string; buyerEndpoint: string
  /** The buyer is not on Peppol yet: the e-invoice goes to the FTA only, and the buyer still needs a PDF copy. */
  pdfCopy?: boolean
  submittedAt?: number; attempts: number; by: string; events: EEvent[]; issues: EIssue[]
}
export interface EInbound {
  id: string; no: string; supplierName: string; supplierTrn: string; endpoint: string; date: string; dueDate: string; receivedAt: string
  lines: { description: string; qty: number; price: number }[]; net: number; vat: number; total: number
  status: 'New' | 'Booked' | 'Rejected'; billId?: string; note?: string
}
export interface ELog { id: string; at: string; method: 'POST' | 'GET'; path: string; status: number; request?: unknown; response: unknown }

export const settingsOf = (d: Data) => d.einvoice
const tinOf = (trn: string) => trn.replace(/\D/g, '').slice(0, 10)
const validTrn = (trn?: string) => /^1\d{14}$/.test((trn ?? '').replace(/\s/g, ''))
/** Peppol participant id: scheme 0235 and the 10-digit TIN, the first 10 digits of the TRN. */
export const participantId = (trn: string) => `0235:${tinOf(trn)}`
/** Buyer not on the e-invoicing system yet, and an export buyer with no UAE Peppol id (Guidelines 10.2 and 10.4). */
export const ENDPOINT_NOT_ON_PEPPOL = '0235:9900000098'
export const ENDPOINT_EXPORT = '0235:9900000099'
const isExport = (c?: Party) => !!c && (c.vatTreatment === 'zero' || (!!c.country && c.country !== 'AE'))

/** UN/ECE Rec 20 / 21 unit codes for our units. */
const UNIT_CODES: Record<string, string> = { PCS: 'H87', BOX: 'XBX', CTN: 'XCT', PKT: 'XPA', DZN: 'DZN', SET: 'SET', PLT: 'XPX', ROLL: 'XRO', LEN: 'H87', MTR: 'MTR', KG: 'KGM', LTR: 'LTR', HRS: 'HUR' }
export const unitCode = (u?: string, d?: Data) => d?.units?.find(x => x.code === (u ?? 'PCS').toUpperCase())?.uqc || (UNIT_CODES[(u ?? 'PCS').toUpperCase()] ?? 'C62')

/* ---------------- the e-invoice itself ---------------- */
export interface EPayload {
  kind: 'invoice' | 'credit-note'; invoice_number: string; uuid: string; issue_date: string; due_date?: string; currency: 'AED'
  /** Eight 1/0 flags: free zone, deemed supply, margin scheme, summary invoice, continuous supply, disclosed agent, e-commerce, export. */
  transaction_type: string; billing_reference?: string; payment_means: '30'
  seller: { name: string; trn: string; endpoint: string; registration: { id: string; type: string }; address: string; city: string; emirate: string; country: 'AE' }
  buyer: { name: string; trn?: string; endpoint: string; address: string; city: string; emirate?: string; country: string }
  lines: { id: number; name: string; quantity: number; unit: string; net_price: number; amount: number; vat_category: 'S' | 'Z'; vat_percent: number }[]
  totals: { net: number; vat: number; total: number }
}

function docOf(d: Data, kind: 'invoice' | 'credit-note', docId: string): { inv?: Invoice; srn?: SalesReturn } {
  if (kind === 'invoice') return { inv: d.invoices.find(i => i.id === docId) ?? fail('Invoice not found.') }
  return { srn: (d.salesReturns ?? []).find(r => r.id === docId) ?? fail('Credit note not found.') }
}

/** The data the ASP needs, built from the invoice (or credit note), the company and the customer. */
export function buildPayload(d: Data, kind: 'invoice' | 'credit-note', docId: string, uuid = 'preview'): EPayload {
  const { inv, srn } = docOf(d, kind, docId)
  const s = d.einvoice
  const c = d.company
  const customerId = inv?.customerId ?? srn!.customerId
  const cust = d.customers.find(x => x.id === customerId)
  const exp = isExport(cust)
  const zero = exp || !!inv?.zeroRated
  const rate = zero ? 0 : VAT_RATE * 100
  const raw: { name: string; qty: number; price: number; uom?: string }[] = inv
    ? (inv.serviceLines ? inv.serviceLines.map(l => ({ name: l.description, qty: l.qty, price: l.price, uom: 'C62' }))
      : invoiceLines(d, inv).map(l => { const it = d.items.find(i => i.sku === l.sku); return { name: it ? `${it.name} (${l.sku})` : l.sku, qty: l.qty, price: l.price, uom: it?.uom } }))
    : srn!.lines.map(l => { const it = d.items.find(i => i.sku === l.sku); return { name: it ? `${it.name} (${l.sku})` : l.sku, qty: l.qty, price: l.price, uom: it?.uom } })
  const lines = raw.map((l, i) => ({ id: i + 1, name: l.name, quantity: l.qty, unit: l.uom === 'C62' ? 'C62' : unitCode(l.uom, d), net_price: round2(l.price), amount: round2(l.qty * l.price), vat_category: (zero ? 'Z' : 'S') as 'S' | 'Z', vat_percent: rate }))
  const net = inv?.net ?? srn!.net, vat = inv?.vat ?? srn!.vat, total = inv?.total ?? srn!.total
  const flags = ['0', '0', '0', '0', inv?.recurringId ? '1' : '0', '0', '0', exp ? '1' : '0'].join('')
  const buyerEndpoint = exp ? ENDPOINT_EXPORT : cust?.peppol === 'no' || !validTrn(cust?.trn) ? ENDPOINT_NOT_ON_PEPPOL : participantId(cust!.trn)
  const addr = c.address.split(',').map(x => x.trim())
  return {
    kind, invoice_number: inv?.no ?? srn!.creditNoteNo, uuid, issue_date: inv?.date ?? srn!.date, due_date: inv?.dueDate, currency: 'AED', transaction_type: flags,
    billing_reference: srn ? d.invoices.find(i => i.id === srn.invoiceId)?.no : undefined, payment_means: '30',
    seller: { name: c.legalName || c.name, trn: c.trn, endpoint: validTrn(c.trn) ? participantId(c.trn) : '', registration: { id: s?.licenceNo ?? '', type: s?.licenceType ?? 'TL' },
      address: addr.slice(0, -2).join(', ') || c.address, city: addr.length > 2 ? addr[addr.length - 2] : 'Dubai', emirate: s?.emirate ?? '', country: 'AE' },
    buyer: { name: cust?.name ?? '', trn: exp ? undefined : cust?.trn, endpoint: buyerEndpoint, address: cust?.city ?? '', city: cust?.city ?? '', emirate: exp ? undefined : emirateOf(cust?.city), country: exp ? (cust?.country ?? 'OM') : 'AE' },
    lines, totals: { net: round2(net), vat: round2(vat), total: round2(total) },
  }
}

/** The mandatory-field checks an ASP runs before it accepts a document, with the fix for each problem. */
export function validatePayload(p: EPayload): EIssue[] {
  const out: EIssue[] = []
  const add = (field: string, message: string, fix: string) => out.push({ field, message, fix })
  if (!validTrn(p.seller.trn)) add('BT-31 Seller TRN', `Your TRN "${p.seller.trn}" is not 15 digits starting with 1.`, 'Settings › Company Profile: correct the TRN.')
  if (!p.seller.registration.id.trim()) add('BT-30 Seller legal registration', 'Your trade licence number is missing.', 'E-Invoicing › Connection: enter the trade licence number.')
  if (!p.seller.emirate) add('BTAE-12 Seller emirate', 'The emirate of your registered address is missing.', 'E-Invoicing › Connection: choose the emirate.')
  if (!p.buyer.name.trim()) add('BT-44 Buyer name', 'The customer has no name.', 'Open the customer and add the legal name.')
  if (p.buyer.country === 'AE') {
    if (!validTrn(p.buyer.trn)) add('BT-48 Buyer TRN', `The customer's TRN "${p.buyer.trn ?? ''}" is not 15 digits starting with 1.`, 'Open the customer and correct the TRN, or mark them as an export customer.')
    if (!p.buyer.emirate) add('BTAE-10 Buyer emirate', `"${p.buyer.city || 'blank'}" is not a UAE emirate or a known area.`, 'Open the customer and set the city to the emirate (for example Dubai or Sharjah).')
  }
  if (!p.lines.length) add('BG-25 Invoice lines', 'The document has no lines.', 'Only invoices with lines can be sent.')
  p.lines.forEach(l => { if (!(l.quantity > 0)) add(`BT-129 Line ${l.id} quantity`, 'The quantity must be more than zero.', 'Correct the line.') })
  const sum = round2(p.lines.reduce((t, l) => t + l.amount, 0))
  if (p.lines.length && Math.abs(sum - p.totals.net) > Math.max(0.05, p.lines.length * 0.01)) add('BT-106 Sum of line amounts', `Lines add up to ${sum.toFixed(2)} but the net total is ${p.totals.net.toFixed(2)}.`, 'Correct the lines or the discount so they agree.')
  return out
}

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const amt = (v: number) => `<cbc:__ currencyID="AED">${v.toFixed(2)}</cbc:__>`
const tag = (name: string, v: number) => amt(v).replace(/__/g, name)

/** The PINT AE UBL 2.1 document the ASP exchanges over Peppol (the ASP builds the final one; this is what it receives). */
export function pintAeXml(p: EPayload): string {
  const cn = p.kind === 'credit-note'
  const root = cn ? 'CreditNote' : 'Invoice'
  const party = (x: EPayload['seller'] | EPayload['buyer'], seller: boolean) => {
    const [scheme, id] = x.endpoint.split(':')
    return [
      `    <cac:Party>`,
      `      <cbc:EndpointID schemeID="${esc(scheme)}">${esc(id)}</cbc:EndpointID>`,
      `      <cac:PostalAddress>`,
      `        <cbc:StreetName>${esc(x.address)}</cbc:StreetName>`,
      `        <cbc:CityName>${esc(x.city)}</cbc:CityName>`,
      ...('emirate' in x && x.emirate ? [`        <cbc:CountrySubentity>${esc(x.emirate)}</cbc:CountrySubentity>`] : []),
      `        <cac:Country><cbc:IdentificationCode>${esc(x.country)}</cbc:IdentificationCode></cac:Country>`,
      `      </cac:PostalAddress>`,
      ...(x.trn ? [`      <cac:PartyTaxScheme><cbc:CompanyID>${esc(x.trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`] : []),
      `      <cac:PartyLegalEntity>`,
      `        <cbc:RegistrationName>${esc(x.name)}</cbc:RegistrationName>`,
      ...(seller ? [`        <cbc:CompanyID schemeAgencyName="${esc((x as EPayload['seller']).registration.type)}">${esc((x as EPayload['seller']).registration.id)}</cbc:CompanyID>`] : []),
      `      </cac:PartyLegalEntity>`,
      `    </cac:Party>`,
    ].join('\n')
  }
  const cat = p.lines[0]?.vat_category ?? 'S', pct = p.lines[0]?.vat_percent ?? 5
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    '  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>',
    '  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>',
    `  <cbc:ProfileExecutionID>${p.transaction_type}</cbc:ProfileExecutionID>`,
    `  <cbc:ID>${esc(p.invoice_number)}</cbc:ID>`,
    `  <cbc:UUID>${esc(p.uuid)}</cbc:UUID>`,
    `  <cbc:IssueDate>${p.issue_date}</cbc:IssueDate>`,
    ...(p.due_date && !cn ? [`  <cbc:DueDate>${p.due_date}</cbc:DueDate>`] : []),
    cn ? '  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>' : '  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>',
    '  <cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>',
    '  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>',
    ...(p.billing_reference ? [`  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(p.billing_reference)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`] : []),
    '  <cac:AccountingSupplierParty>', party(p.seller, true), '  </cac:AccountingSupplierParty>',
    '  <cac:AccountingCustomerParty>', party(p.buyer, false), '  </cac:AccountingCustomerParty>',
    `  <cac:PaymentMeans><cbc:PaymentMeansCode>${p.payment_means}</cbc:PaymentMeansCode></cac:PaymentMeans>`,
    '  <cac:TaxTotal>',
    `    ${tag('TaxAmount', p.totals.vat)}`,
    '    <cac:TaxSubtotal>',
    `      ${tag('TaxableAmount', p.totals.net)}`,
    `      ${tag('TaxAmount', p.totals.vat)}`,
    `      <cac:TaxCategory><cbc:ID>${cat}</cbc:ID><cbc:Percent>${pct}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>`,
    '    </cac:TaxSubtotal>',
    '  </cac:TaxTotal>',
    '  <cac:LegalMonetaryTotal>',
    `    ${tag('LineExtensionAmount', p.totals.net)}`,
    `    ${tag('TaxExclusiveAmount', p.totals.net)}`,
    `    ${tag('TaxInclusiveAmount', p.totals.total)}`,
    `    ${tag('PayableAmount', p.totals.total)}`,
    '  </cac:LegalMonetaryTotal>',
    ...p.lines.map(l => [
      `  <cac:${root}Line>`,
      `    <cbc:ID>${l.id}</cbc:ID>`,
      `    <cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'} unitCode="${l.unit}">${l.quantity}</cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'}>`,
      `    ${tag('LineExtensionAmount', l.amount)}`,
      `    <cac:Item><cbc:Name>${esc(l.name)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>${l.vat_category}</cbc:ID><cbc:Percent>${l.vat_percent}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>`,
      `    <cac:Price>${tag('PriceAmount', l.net_price)}<cbc:BaseQuantity unitCode="${l.unit}">1</cbc:BaseQuantity></cac:Price>`,
      `  </cac:${root}Line>`,
    ].join('\n')),
    `</${root}>`,
  ].join('\n')
}

/* ---------------- the ASP adapter ---------------- */
const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
const newUuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
function log(d: Data, e: Omit<ELog, 'id' | 'at'>, at = new Date().toISOString()) {
  d.eLog = [{ id: uid('elog'), at, ...e }, ...(d.eLog ?? [])].slice(0, 40)
}
/** Times (ms after submission) at which the demo ASP reports each later step. */
export const DEMO_DELAYS = { delivered: 1500, reported: 3500 }

/** Connect a company to an ASP. Only the demo sandbox can be reached from the browser. */
export function connectAsp(d: Data, p: Partial<EInvoiceSettings> & { asp: AspId; apiKey?: string }, by: string) {
  const a = aspOf(p.asp)
  if (!a.ready) fail(`${a.name} is connected from the PROfixs server in production, where its API key stays secret. In this demo, use the demo ASP sandbox.`)
  const key = (p.apiKey ?? '').trim()
  const prev = d.einvoice
  const keep = !key && prev && prev.asp === a.id
  if (!keep && key.length < 8) fail('Paste the API key from the ASP portal (at least 8 characters). Any value works in the demo sandbox.')
  if (p.licenceNo !== undefined && !p.licenceNo.trim()) fail('Enter your trade licence number: it goes on every e-invoice.')
  if (p.goLive !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.goLive)) fail('Enter the go-live date.')
  d.einvoice = {
    asp: a.id, env: 'sandbox', keyHint: keep ? prev.keyHint : `••••${key.slice(-4)}`, connectedOn: keep ? prev.connectedOn : today(), connectedBy: keep ? prev.connectedBy : by,
    goLive: p.goLive ?? prev?.goLive ?? today(), autoSend: p.autoSend ?? prev?.autoSend ?? false,
    licenceNo: p.licenceNo ?? prev?.licenceNo ?? '', licenceType: p.licenceType ?? prev?.licenceType ?? 'TL', emirate: p.emirate ?? prev?.emirate ?? emirateOf(d.company.address) ?? 'DXB',
    appointed: p.appointed ?? prev?.appointed ?? false,
  }
  log(d, { method: 'GET', path: '/taxpayers/me', status: 200, response: { trn: d.company.trn, endpoint: validTrn(d.company.trn) ? participantId(d.company.trn) : null, environment: 'sandbox', status: 'active' } })
  audit(d, by, 'einvoice', 'E-invoicing', 'Connected to ASP', `${a.name}, sandbox`)
}
export function updateEInvoiceSettings(d: Data, p: Partial<Pick<EInvoiceSettings, 'goLive' | 'autoSend' | 'licenceNo' | 'licenceType' | 'emirate' | 'appointed'>>, by: string) {
  const s = d.einvoice ?? fail('Connect an ASP first.')
  if (p.goLive !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(p.goLive)) fail('Enter the go-live date.')
  Object.assign(s, p)
  audit(d, by, 'einvoice', 'E-invoicing', 'Settings changed', Object.entries(p).map(([k, v]) => `${k}: ${v}`).join(', '))
}
export function disconnectAsp(d: Data, by: string) {
  const s = d.einvoice ?? fail('Not connected.')
  audit(d, by, 'einvoice', 'E-invoicing', 'Disconnected from ASP', aspOf(s.asp).name)
  d.einvoice = undefined
}
/** Ask the ASP whether the key still works. */
export function testConnection(d: Data, by: string) {
  const s = d.einvoice ?? fail('Connect an ASP first.')
  log(d, { method: 'GET', path: '/health', status: 200, response: { ok: true, asp: aspOf(s.asp).name, environment: s.env, peppol: 'reachable', fta: 'reachable' } })
  audit(d, by, 'einvoice', 'E-invoicing', 'Connection tested', 'OK')
}

export const eDocFor = (d: Data, kind: 'invoice' | 'credit-note', docId: string) => (d.eDocs ?? []).find(e => e.kind === kind && e.docId === docId)

/** Send one invoice or credit note to the ASP. Fails only when it cannot be sent at all; a document the ASP refuses is
 *  kept as Rejected with the reasons, so it can be fixed and sent again. */
export function sendEDoc(d: Data, kind: 'invoice' | 'credit-note', docId: string, by: string, now = Date.now()): EDoc {
  const s = d.einvoice ?? fail('Connect an ASP first: Finance › E-Invoicing › Connection.')
  const prev = eDocFor(d, kind, docId)
  if (prev && prev.status !== 'Rejected') fail(`${prev.docNo} was already sent (${prev.status}). Issue a credit note to change it.`)
  const uuid = newUuid()
  const p = buildPayload(d, kind, docId, uuid)
  const at = new Date(now).toISOString()
  const issues = validatePayload(p)
  const base = aspOf(s.asp)
  const path = kind === 'invoice' ? '/invoices' : '/credit-notes'
  const e: EDoc = prev ?? { id: uid('edoc'), kind, docId, docNo: p.invoice_number, customerId: d.invoices.find(i => i.id === docId)?.customerId ?? (d.salesReturns ?? []).find(r => r.id === docId)!.customerId, date: p.issue_date,
    net: p.totals.net, vat: p.totals.vat, total: p.totals.total, status: 'Submitted', uuid, buyerEndpoint: p.buyer.endpoint, attempts: 0, by, events: [], issues: [] }
  e.attempts += 1; e.uuid = uuid; e.by = by; e.buyerEndpoint = p.buyer.endpoint; e.net = p.totals.net; e.vat = p.totals.vat; e.total = p.totals.total
  e.events.push({ at, step: e.attempts > 1 ? `Sent again to ${base.name}` : `Sent to ${base.name}` })
  if (issues.length) {
    e.status = 'Rejected'; e.issues = issues; e.submittedAt = undefined
    e.events.push({ at, step: 'Rejected by the ASP', note: `${issues.length} mandatory field${issues.length > 1 ? 's' : ''} failed PINT AE validation` })
    log(d, { method: 'POST', path, status: 422, request: p, response: { status: 'rejected', errors: issues.map(i => ({ field: i.field, message: i.message })) } }, at)
    audit(d, by, docId, e.docNo, 'E-invoice rejected by ASP', issues.map(i => i.field).join('; '))
  } else {
    e.status = 'Submitted'; e.issues = []; e.submittedAt = now; e.aspRef = `ASP-${hex(10).toUpperCase()}`
    e.pdfCopy = p.buyer.endpoint === ENDPOINT_NOT_ON_PEPPOL || p.buyer.endpoint === ENDPOINT_EXPORT
    e.events.push({ at, step: 'Validated against PINT AE', note: `Accepted, ASP reference ${e.aspRef}` })
    log(d, { method: 'POST', path, status: 201, request: p, response: { id: e.aspRef, uuid, status: 'accepted', buyer_endpoint: p.buyer.endpoint } }, at)
    audit(d, by, docId, e.docNo, 'E-invoice sent to ASP', `${base.name}, ${e.aspRef}`)
  }
  if (!prev) d.eDocs = [e, ...(d.eDocs ?? [])]
  return e
}

/** Move documents on as the ASP reports back: delivered to the buyer over Peppol, then reported to the FTA.
 *  Returns how many documents changed. In production these steps arrive as ASP webhooks. */
export function advanceEDocs(d: Data, now = Date.now()): number {
  let n = 0
  for (const e of d.eDocs ?? []) {
    if (!e.submittedAt || e.status === 'Rejected' || e.status === 'Reported') continue
    const path = `/${e.kind === 'invoice' ? 'invoices' : 'credit-notes'}/${e.aspRef}`
    if (e.status === 'Submitted' && now - e.submittedAt >= DEMO_DELAYS.delivered) {
      const at = new Date(e.submittedAt + DEMO_DELAYS.delivered).toISOString()
      e.status = 'Delivered'
      e.events.push(e.pdfCopy
        ? { at, step: 'Buyer not on Peppol yet', note: e.buyerEndpoint === ENDPOINT_EXPORT ? 'Export buyer: sent to the FTA only. Give the buyer the printed tax invoice.' : 'Sent to the FTA only. Give the buyer the printed (PDF) tax invoice as well.' }
        : { at, step: 'Delivered to the buyer over Peppol', note: `Buyer endpoint ${e.buyerEndpoint}` })
      log(d, { method: 'GET', path, status: 200, response: { id: e.aspRef, status: 'delivered', buyer_endpoint: e.buyerEndpoint, delivered: !e.pdfCopy } }, at)
      n++
    }
    if (e.status === 'Delivered' && now - e.submittedAt >= DEMO_DELAYS.reported) {
      const at = new Date(e.submittedAt + DEMO_DELAYS.reported).toISOString()
      e.status = 'Reported'; e.ftaRef = `FTA-${e.date.replace(/-/g, '')}-${hex(6).toUpperCase()}`
      e.events.push({ at, step: 'Tax data reported to the FTA', note: `FTA acknowledgement ${e.ftaRef}` })
      log(d, { method: 'GET', path, status: 200, response: { id: e.aspRef, status: 'reported', fta_acknowledgement: e.ftaRef } }, at)
      n++
    }
  }
  return n
}
export const hasPending = (d: Data) => (d.eDocs ?? []).some(e => e.status === 'Submitted' || e.status === 'Delivered')

/** Invoices and credit notes from the go-live date that have not reached the ASP yet. */
export function unsent(d: Data): { kind: 'invoice' | 'credit-note'; id: string; no: string; date: string; customerId: string; total: number }[] {
  const s = d.einvoice
  if (!s) return []
  const done = new Set((d.eDocs ?? []).map(e => `${e.kind}:${e.docId}`))
  return [
    ...d.invoices.filter(i => i.date >= s.goLive && !i.opening && !i.posShiftId && !done.has(`invoice:${i.id}`)).map(i => ({ kind: 'invoice' as const, id: i.id, no: i.no, date: i.date, customerId: i.customerId, total: i.total })),
    ...(d.salesReturns ?? []).filter(r => r.date >= s.goLive && !done.has(`credit-note:${r.id}`)).map(r => ({ kind: 'credit-note' as const, id: r.id, no: r.creditNoteNo, date: r.date, customerId: r.customerId, total: r.total })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
}
/** Send everything waiting. Returns how many were accepted and how many the ASP rejected. */
export function sendAll(d: Data, by: string, now = Date.now()) {
  const list = unsent(d)
  let ok = 0, bad = 0
  list.forEach((x, i) => { const e = sendEDoc(d, x.kind, x.id, by, now + i * 40); if (e.status === 'Rejected') bad++; else ok++ })
  return { ok, bad }
}
/** With automatic sending on, what was just issued goes straight to the ASP. */
export function autoSend(d: Data, by: string) {
  if (!d.einvoice?.autoSend) return 0
  const list = unsent(d).filter(x => x.date >= addDays(today(), -1))
  list.forEach(x => sendEDoc(d, x.kind, x.id, by))
  return list.length
}

/* ---------------- receiving supplier e-invoices ---------------- */
const INBOX_SAMPLES = [
  { supplierName: 'Coralline Cable Industries FZE', supplierTrn: '100000248270003', lines: [{ description: 'Copper Cable 2.5mm² (100m)', qty: 10, price: 165 }, { description: 'Delivery to Al Qusais', qty: 1, price: 120 }] },
  { supplierName: 'Northgate Switchgear Trading LLC', supplierTrn: '100000348270003', lines: [{ description: 'MCB 32A Single Pole', qty: 40, price: 18 }] },
  { supplierName: 'Emirates Facility Services LLC', supplierTrn: '100771234500003', lines: [{ description: 'Warehouse cleaning, monthly contract', qty: 1, price: 2400 }] },
]
/** Ask the ASP for supplier e-invoices that arrived over Peppol. The demo ASP delivers one sample each time. */
export function fetchInbox(d: Data, by: string, now = Date.now()): EInbound | undefined {
  const s = d.einvoice ?? fail('Connect an ASP first.')
  const n = (d.eInbox ?? []).length
  const sm = INBOX_SAMPLES[n % INBOX_SAMPLES.length]
  const at = new Date(now).toISOString()
  const net = round2(sm.lines.reduce((t, l) => t + l.qty * l.price, 0)), vat = round2(net * 0.05)
  const date = today()
  const x: EInbound = { id: uid('einb'), no: `${sm.supplierName.split(' ')[0].slice(0, 3).toUpperCase()}-${String(4100 + n * 7)}`, supplierName: sm.supplierName, supplierTrn: sm.supplierTrn, endpoint: participantId(sm.supplierTrn),
    date, dueDate: addDays(date, 30), receivedAt: at, lines: sm.lines.map(l => ({ ...l })), net, vat, total: round2(net + vat), status: 'New' }
  d.eInbox = [x, ...(d.eInbox ?? [])]
  log(d, { method: 'GET', path: '/inbox?status=new', status: 200, response: { data: [{ id: x.id, number: x.no, seller: { name: x.supplierName, endpoint: x.endpoint }, total: x.total }] } }, at)
  audit(d, by, x.id, x.no, 'Supplier e-invoice received', `${x.supplierName} via ${aspOf(s.asp).name}`)
  return x
}
export const supplierForInbound = (d: Data, x: EInbound) => d.suppliers.find(s => s.trn && s.trn.replace(/\D/g, '') === x.supplierTrn)
/** Book a received e-invoice as a purchase bill, matched to the supplier by TRN. */
export function bookInbound(d: Data, id: string, account: string, by: string) {
  const x = (d.eInbox ?? []).find(i => i.id === id) ?? fail('E-invoice not found.')
  if (x.status !== 'New') fail(`${x.no} is already ${x.status.toLowerCase()}.`)
  const sup = supplierForInbound(d, x) ?? fail(`No supplier has TRN ${x.supplierTrn}. Add ${x.supplierName} as a supplier with that TRN first.`)
  const bill = createExpenseBill(d, { supplierId: sup.id, supplierRef: x.no, account, net: x.net, date: x.date, memo: `E-invoice ${x.no}: ${x.lines.map(l => l.description).join('; ')}` })
  x.status = 'Booked'; x.billId = bill.id
  audit(d, by, x.id, x.no, 'Booked as purchase bill', bill.no)
  return bill
}
export function rejectInbound(d: Data, id: string, reason: string, by: string) {
  const x = (d.eInbox ?? []).find(i => i.id === id) ?? fail('E-invoice not found.')
  if (x.status !== 'New') fail(`${x.no} is already ${x.status.toLowerCase()}.`)
  if (!reason.trim()) fail('Say why, so the supplier can correct it.')
  x.status = 'Rejected'; x.note = reason.trim()
  log(d, { method: 'POST', path: `/inbox/${x.id}/reject`, status: 200, request: { reason: x.note }, response: { status: 'rejected' } })
  audit(d, by, x.id, x.no, 'Supplier e-invoice rejected', x.note)
}

/* ---------------- readiness ---------------- */
export function customerReadiness(d: Data) {
  return d.customers.filter(c => d.invoices.some(i => i.customerId === c.id) || c.stage === 'Customer').map(c => {
    const exp = isExport(c)
    const trnOk = exp || validTrn(c.trn)
    const em = exp ? 'Export' : emirateOf(c.city)
    const endpoint = exp ? ENDPOINT_EXPORT : c.peppol === 'no' || !validTrn(c.trn) ? ENDPOINT_NOT_ON_PEPPOL : participantId(c.trn)
    return { id: c.id, code: c.code, name: c.name, trn: c.trn, trnOk, emirate: em, emirateOk: !!em, peppol: exp ? 'Export' : c.peppol === 'no' ? 'Not yet' : c.peppol === 'yes' ? 'Registered' : 'Not checked', endpoint, ready: trnOk && !!em }
  })
}
export function setCustomerPeppol(d: Data, customerId: string, v: 'yes' | 'no' | undefined, by: string) {
  const c = d.customers.find(x => x.id === customerId) ?? fail('Customer not found.')
  c.peppol = v
  audit(d, by, c.id, c.code, 'Peppol status changed', v === 'yes' ? 'Registered' : v === 'no' ? 'Not on Peppol yet' : 'Not checked')
}
export function eSummary(d: Data) {
  const docs = d.eDocs ?? []
  const by = (s: EStatus) => docs.filter(e => e.status === s).length
  return { sent: docs.length, reported: by('Reported'), inFlight: by('Submitted') + by('Delivered'), rejected: by('Rejected'), pdf: docs.filter(e => e.pdfCopy && e.status !== 'Rejected').length, unsent: unsent(d).length, inboxNew: (d.eInbox ?? []).filter(x => x.status === 'New').length }
}

/* ---------------- sample data ---------------- */
export function seedEInvoice(d: Data, T: string) {
  d.eDocs = []; d.eInbox = []; d.eLog = []
  connectAsp(d, { asp: 'demo', apiKey: 'sbx_live_demo_7Q2m', goLive: addDays(T, -21), licenceNo: '784512', licenceType: 'TL', emirate: 'DXB', appointed: true, autoSend: false }, 'u1')
  d.einvoice!.connectedOn = addDays(T, -30)
  // a customer who has not joined e-invoicing yet: their invoices go to the FTA only, plus a PDF copy
  const c7 = d.customers.find(c => c.id === 'c7'); if (c7) c7.peppol = 'no'
  for (const c of d.customers) if (!c.peppol && c.trn && ['c1', 'c2', 'c3', 'c5'].includes(c.id)) c.peppol = 'yes'
  const list = unsent(d)
  const keep = new Set(list.slice(-2).map(x => x.id))
  const base = Date.parse(`${T}T00:00:00Z`) - 21 * 86400000
  list.filter(x => !keep.has(x.id)).forEach((x, i) => {
    const t = Math.max(base, Date.parse(`${x.date}T09:30:00Z`)) + i * 60000
    sendEDoc(d, x.kind, x.id, 'u3', t)
  })
  advanceEDocs(d, Date.now() + 60000)
  // one the ASP refused on its first try: the customer's TRN had a typo, since corrected in the customer record
  const first = (d.eDocs ?? []).filter(e => e.kind === 'invoice' && e.customerId === 'c4').at(-1)
  if (first) {
    const at = first.events[0].at
    first.status = 'Rejected'; first.submittedAt = undefined; first.aspRef = undefined; first.ftaRef = undefined; first.pdfCopy = false
    first.issues = [{ field: 'BT-48 Buyer TRN', message: 'The customer\'s TRN "10000448270003" is not 15 digits starting with 1.', fix: 'Open the customer and correct the TRN, or mark them as an export customer.' }]
    first.events = [{ at, step: 'Sent to PROfixs Demo ASP (sandbox)' }, { at, step: 'Rejected by the ASP', note: '1 mandatory field failed PINT AE validation' }]
  }
  for (let i = 0; i < 2; i++) { const x = fetchInbox(d, 'u3', Date.now() - (2 - i) * 3600000); if (x) { x.date = addDays(T, -i - 1); x.dueDate = addDays(x.date, 30) } }
  const booked = d.eInbox?.at(-1)
  if (booked) bookInbound(d, booked.id, '6200', 'u3')
}
