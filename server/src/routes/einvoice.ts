import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, requirePerm, notFound, badRequest, type Principal } from '../access.js'
import { me } from '../app.js'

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
const validTrn = (trn?: string | null) => /^1\d{14}$/.test((trn ?? '').replace(/\s/g, ''))
const participantId = (trn: string) => `0235:${trn.replace(/\D/g, '').slice(0, 10)}`
const NOT_ON_PEPPOL = '0235:9900000098', EXPORT = '0235:9900000099'
const UNIT_CODES: Record<string, string> = { PCS: 'H87', BOX: 'XBX', CTN: 'XCT', PKT: 'XPA', DZN: 'DZN', SET: 'SET', PLT: 'XPX', ROLL: 'XRO', LEN: 'H87', MTR: 'MTR', KG: 'KGM', LTR: 'LTR', HRS: 'HUR', REAM: 'RM' }
const unitCode = (u?: string | null) => UNIT_CODES[(u ?? 'PCS').toUpperCase()] ?? 'C62'
const r2 = (n: number) => Math.round(n * 100) / 100

interface Settings { asp: string; appointed: boolean; licenceNo: string; licenceType: string; legalName: string; address: string; city: string; emirate: string; goLive: string | null }
interface Cust { id: string; code: string; name: string; trn: string | null; city: string; country: string; vatTreatment: string; peppol: 'yes' | 'no' | null }
interface Issue { field: string; message: string; fix: string }
interface Payload {
  kind: 'invoice' | 'credit-note'; number: string; date: string; dueDate?: string; billingRef?: string; transactionType: string
  seller: { name: string; trn: string; endpoint: string; licence: string; licenceType: string; address: string; city: string; emirate: string }
  buyer: { name: string; trn?: string; endpoint: string; city: string; emirate?: string; country: string }
  lines: { id: number; name: string; quantity: number; unit: string; price: number; amount: number; category: 'S' | 'Z'; percent: number }[]
  totals: { net: number; vat: number; total: number }
}
const isExport = (c: Cust) => c.vatTreatment !== 'standard' || (!!c.country && c.country !== 'AE')
const endpointOf = (c: Cust) => isExport(c) ? EXPORT : c.peppol === 'no' || !validTrn(c.trn) ? NOT_ON_PEPPOL : participantId(c.trn!)

function validate(p: Payload): Issue[] {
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
  }
  if (!p.lines.length) add('BG-25 Invoice lines', 'The document has no lines.', 'Only documents with lines can be sent.')
  const sum = r2(p.lines.reduce((t, l) => t + l.amount, 0))
  if (p.lines.length && Math.abs(sum - p.totals.net) > Math.max(0.05, p.lines.length * 0.01)) add('BT-106 Sum of line amounts', `Lines add up to ${sum.toFixed(2)} but the net total is ${p.totals.net.toFixed(2)}.`, 'Correct the lines or the discount so they agree.')
  return out
}

const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const tag = (name: string, v: number) => `<cbc:${name} currencyID="AED">${v.toFixed(2)}</cbc:${name}>`
/** The PINT AE UBL 2.1 document an ASP receives (the ASP adds its own references when it is really sent). */
export function pintAeXml(p: Payload, uuid: string): string {
  const cn = p.kind === 'credit-note', root = cn ? 'CreditNote' : 'Invoice'
  const party = (x: { name: string; trn?: string; endpoint: string; city: string; emirate?: string; country?: string; address?: string }, seller?: { licence: string; licenceType: string }) => {
    const [scheme, id] = x.endpoint.split(':')
    return [
      '    <cac:Party>', `      <cbc:EndpointID schemeID="${esc(scheme)}">${esc(id)}</cbc:EndpointID>`, '      <cac:PostalAddress>',
      ...(x.address ? [`        <cbc:StreetName>${esc(x.address)}</cbc:StreetName>`] : []), `        <cbc:CityName>${esc(x.city)}</cbc:CityName>`,
      ...(x.emirate ? [`        <cbc:CountrySubentity>${esc(x.emirate)}</cbc:CountrySubentity>`] : []),
      `        <cac:Country><cbc:IdentificationCode>${esc(x.country ?? 'AE')}</cbc:IdentificationCode></cac:Country>`, '      </cac:PostalAddress>',
      ...(x.trn ? [`      <cac:PartyTaxScheme><cbc:CompanyID>${esc(x.trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`] : []),
      '      <cac:PartyLegalEntity>', `        <cbc:RegistrationName>${esc(x.name)}</cbc:RegistrationName>`,
      ...(seller ? [`        <cbc:CompanyID schemeAgencyName="${esc(seller.licenceType)}">${esc(seller.licence)}</cbc:CompanyID>`] : []),
      '      </cac:PartyLegalEntity>', '    </cac:Party>',
    ].join('\n')
  }
  const cat = p.lines[0]?.category ?? 'S', pct = p.lines[0]?.percent ?? 5
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    '  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>', '  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>',
    `  <cbc:ProfileExecutionID>${p.transactionType}</cbc:ProfileExecutionID>`, `  <cbc:ID>${esc(p.number)}</cbc:ID>`, `  <cbc:UUID>${esc(uuid)}</cbc:UUID>`, `  <cbc:IssueDate>${p.date}</cbc:IssueDate>`,
    ...(p.dueDate && !cn ? [`  <cbc:DueDate>${p.dueDate}</cbc:DueDate>`] : []),
    cn ? '  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>' : '  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>',
    '  <cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>', '  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>',
    ...(p.billingRef ? [`  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(p.billingRef)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`] : []),
    '  <cac:AccountingSupplierParty>', party({ ...p.seller, country: 'AE' }, p.seller), '  </cac:AccountingSupplierParty>',
    '  <cac:AccountingCustomerParty>', party(p.buyer), '  </cac:AccountingCustomerParty>',
    '  <cac:PaymentMeans><cbc:PaymentMeansCode>30</cbc:PaymentMeansCode></cac:PaymentMeans>',
    '  <cac:TaxTotal>', `    ${tag('TaxAmount', p.totals.vat)}`, '    <cac:TaxSubtotal>', `      ${tag('TaxableAmount', p.totals.net)}`, `      ${tag('TaxAmount', p.totals.vat)}`,
    `      <cac:TaxCategory><cbc:ID>${cat}</cbc:ID><cbc:Percent>${pct}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>`, '    </cac:TaxSubtotal>', '  </cac:TaxTotal>',
    '  <cac:LegalMonetaryTotal>', `    ${tag('LineExtensionAmount', p.totals.net)}`, `    ${tag('TaxExclusiveAmount', p.totals.net)}`, `    ${tag('TaxInclusiveAmount', p.totals.total)}`, `    ${tag('PayableAmount', p.totals.total)}`, '  </cac:LegalMonetaryTotal>',
    ...p.lines.map(l => [
      `  <cac:${root}Line>`, `    <cbc:ID>${l.id}</cbc:ID>`,
      `    <cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'} unitCode="${l.unit}">${l.quantity}</cbc:${cn ? 'CreditedQuantity' : 'InvoicedQuantity'}>`, `    ${tag('LineExtensionAmount', l.amount)}`,
      `    <cac:Item><cbc:Name>${esc(l.name)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>${l.category}</cbc:ID><cbc:Percent>${l.percent}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>`,
      `    <cac:Price>${tag('PriceAmount', l.price)}<cbc:BaseQuantity unitCode="${l.unit}">1</cbc:BaseQuantity></cac:Price>`, `  </cac:${root}Line>`,
    ].join('\n')),
    `</${root}>`,
  ].join('\n')
}

const SET_SQL = `SELECT asp, appointed, licence_no AS "licenceNo", licence_type AS "licenceType", legal_name AS "legalName", address, city, emirate, to_char(go_live,'YYYY-MM-DD') AS "goLive" FROM einv_settings WHERE company_id=$1`
const CUST_SQL = `SELECT id, code, name, trn, city, country, vat_treatment AS "vatTreatment", peppol FROM party WHERE company_id=$1 AND kind='customer'`
const settingsOf = async (tx: Tx, companyId: string) => (await tx.query<Settings>(SET_SQL, [companyId])).rows[0] ?? null

interface Doc { kind: 'invoice' | 'credit-note'; id: string; no: string; date: string; dueDate: string | null; customerId: string; branchId: string; billingRef: string | null; net: string; vat: string; total: string }
async function docs(tx: Tx, p: Principal, from: string, id?: { kind: string; id: string }) {
  const inv = (!id || id.kind === 'invoice') ? (await tx.query<Doc>(`SELECT 'invoice' AS kind, id, doc_no AS no, to_char(doc_date,'YYYY-MM-DD') AS date, to_char(due_date,'YYYY-MM-DD') AS "dueDate", customer_id AS "customerId", branch_id AS "branchId", NULL AS "billingRef", subtotal::text AS net, vat::text, total::text
      FROM sales_invoice WHERE company_id=$1 AND doc_date >= $2 AND ($3::text IS NULL OR id=$3) ORDER BY doc_date DESC, doc_no DESC LIMIT 500`, [p.companyId, from, id?.id ?? null])).rows : []
  const cn = (!id || id.kind === 'credit-note') ? (await tx.query<Doc>(`SELECT 'credit-note' AS kind, c.id, c.doc_no AS no, to_char(c.doc_date,'YYYY-MM-DD') AS date, NULL AS "dueDate", c.customer_id AS "customerId", i.branch_id AS "branchId", i.doc_no AS "billingRef", c.subtotal::text AS net, c.vat::text, c.total::text
      FROM credit_note c JOIN sales_invoice i ON i.company_id=c.company_id AND i.id=c.invoice_id WHERE c.company_id=$1 AND c.doc_date >= $2 AND ($3::text IS NULL OR c.id=$3) ORDER BY c.doc_date DESC LIMIT 500`, [p.companyId, from, id?.id ?? null])).rows : []
  return [...inv, ...cn].filter(d => canBranch(p, d.branchId))
}
async function payloads(tx: Tx, p: Principal, s: Settings | null, list: Doc[]) {
  const co = (await tx.query<{ name: string; trn: string | null }>('SELECT name, trn FROM company WHERE id=$1', [p.companyId])).rows[0]!
  const custs = new Map((await tx.query<Cust>(CUST_SQL, [p.companyId])).rows.map(c => [c.id, c]))
  const invIds = list.filter(d => d.kind === 'invoice').map(d => d.id), cnIds = list.filter(d => d.kind === 'credit-note').map(d => d.id)
  type L = { docId: string; n: number; name: string; qty: string; net: string; rate: string; uom: string | null }
  const lines = [
    ...(await tx.query<L>(`SELECT l.invoice_id AS "docId", l.line_no AS n, COALESCE(NULLIF(l.description,''), i.name, l.sku) || ' (' || l.sku || ')' AS name, l.qty::text, l.net::text, l.vat_rate::text AS rate, i.uom
        FROM sales_invoice_line l LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.invoice_id = ANY($2) ORDER BY l.line_no`, [p.companyId, invIds])).rows,
    ...(await tx.query<L>(`SELECT l.credit_id AS "docId", l.invoice_line_no AS n, COALESCE(i.name, l.sku) || ' (' || l.sku || ')' AS name, l.qty::text, l.net::text, CASE WHEN l.net > 0 THEN round(l.vat / l.net, 2) ELSE 0 END::text AS rate, i.uom
        FROM credit_note_line l LEFT JOIN item i ON i.company_id=l.company_id AND i.sku=l.sku WHERE l.company_id=$1 AND l.credit_id = ANY($2) ORDER BY l.invoice_line_no`, [p.companyId, cnIds])).rows,
  ]
  return list.map(d => {
    const c = custs.get(d.customerId)!
    const exp = isExport(c)
    const ls = lines.filter(l => l.docId === d.id).map((l, i) => {
      const qty = Number(l.qty), amount = r2(Number(l.net)), pct = r2(Number(l.rate) * 100)
      return { id: i + 1, name: l.name, quantity: qty, unit: unitCode(l.uom), price: qty ? r2(amount / qty) : 0, amount, category: (pct > 0 ? 'S' : 'Z') as 'S' | 'Z', percent: pct }
    })
    const payload: Payload = {
      kind: d.kind, number: d.no, date: d.date, ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...(d.billingRef ? { billingRef: d.billingRef } : {}), transactionType: `0000000${exp ? '1' : '0'}`,
      seller: { name: s?.legalName || co.name, trn: co.trn ?? '', endpoint: validTrn(co.trn) ? participantId(co.trn!) : '', licence: s?.licenceNo ?? '', licenceType: s?.licenceType ?? 'TL', address: s?.address ?? '', city: s?.city ?? '', emirate: s?.emirate ?? '' },
      buyer: { name: c.name, ...(exp ? {} : { trn: c.trn ?? '' }), endpoint: endpointOf(c), city: c.city, ...(exp ? {} : { emirate: emirateOf(c.city) }), country: exp ? (c.country !== 'AE' ? c.country : 'OM') : 'AE' } as Payload['buyer'],
      lines: ls, totals: { net: r2(Number(d.net)), vat: r2(Number(d.vat)), total: r2(Number(d.total)) },
    }
    return { doc: d, customer: c, payload, issues: validate(payload) }
  })
}

const SettingsIn = z.object({ asp: z.enum(['wafeq', 'flick', 'complyance', 'cleartax']), appointed: z.boolean().default(false), licenceNo: z.string().trim().max(40).default(''),
  licenceType: z.enum(['TL', 'EID', 'PAS', 'CD']).default('TL'), legalName: z.string().trim().max(160).default(''), address: z.string().trim().max(200).default(''), city: z.string().trim().max(80).default(''),
  emirate: z.enum(['', 'DXB', 'AUH', 'SHJ', 'AJM', 'UAQ', 'RAK', 'FUJ']).default(''), goLive: z.string().regex(dateRe).nullable().default(null) })

export async function eInvoiceRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/einvoicing', async req => {
    const p = me(req)
    requirePerm(p, 'finance', 'view')
    return withCompany(db, p.companyId, async tx => {
      const s = await settingsOf(tx, p.companyId)
      const from = s?.goLive ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
      const checked = await payloads(tx, p, s, await docs(tx, p, from))
      const used = new Set(checked.map(c => c.customer.id))
      const custs = (await tx.query<Cust>(`${CUST_SQL} AND active ORDER BY name`, [p.companyId])).rows
      return {
        settings: s, asps: ASPS, emirates: EMIRATES.map(([code, name]) => ({ code, name })), canEdit: can(p, 'finance', 'post'),
        // sending needs a signed ASP account and its API key; none is connected, so the screen shows no Send button
        connected: false, from,
        docs: checked.map(c => ({ kind: c.doc.kind, id: c.doc.id, no: c.doc.no, date: c.doc.date, customerId: c.customer.id, customer: c.customer.name, total: c.payload.totals.total,
          endpoint: c.payload.buyer.endpoint, pdfCopy: c.payload.buyer.endpoint === NOT_ON_PEPPOL || c.payload.buyer.endpoint === EXPORT, ready: !c.issues.length, issues: c.issues })),
        customers: custs.filter(c => used.has(c.id) || custs.length <= 200).map(c => {
          const exp = isExport(c), em = exp ? 'Export' : emirateOf(c.city)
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
      await tx.query(`INSERT INTO einv_settings (company_id, asp, appointed, licence_no, licence_type, legal_name, address, city, emirate, go_live, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (company_id) DO UPDATE SET asp=EXCLUDED.asp, appointed=EXCLUDED.appointed, licence_no=EXCLUDED.licence_no, licence_type=EXCLUDED.licence_type, legal_name=EXCLUDED.legal_name, address=EXCLUDED.address,
          city=EXCLUDED.city, emirate=EXCLUDED.emirate, go_live=EXCLUDED.go_live, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [p.companyId, b.asp, b.appointed, b.licenceNo, b.licenceType, b.legalName, b.address, b.city, b.emirate, b.goLive, p.userId])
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
      return { configured: !!s, goLive: s?.goLive ?? null, beforeGoLive: !!s?.goLive && c!.doc.date < s.goLive, connected: false, asp: ASPS.find(a => a.id === s?.asp)?.name ?? null,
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
      const uuid = (await tx.query<{ u: string }>(`SELECT md5($1 || ':' || $2)::uuid::text AS u`, [p.companyId, q.id])).rows[0]!.u
      void reply.header('content-type', 'application/xml; charset=utf-8').header('content-disposition', `attachment; filename="${c!.doc.no}.xml"`)
      return pintAeXml(c!.payload, uuid)
    })
  })
}
