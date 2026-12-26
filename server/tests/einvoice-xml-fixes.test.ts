import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { allowCurrencies, setup, login } from './helpers.js'
import { validate, pintAeXml, figures, buyerEmirate, categoryOf, type Payload } from '../src/routes/einvoice.js'
import { checkPintAe } from '../src/pintCheck.js'

/* Report step 3A, PR 1 (21 Dec): the PINT AE XML fixed before anything is sent, and a check of the XML itself.
   Each test names the problem in the design: a VAT breakdown per category and rate, the document's own currency,
   exempt and out-of-scope lines, the credited invoice's date, the customer's address and Emirate field, the stored
   Peppol ID, and totals that must add up. Nothing here sends anything. */
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', LAYLA = ''
before(async () => {
  ({ app, owner, teardown } = await setup()); await allowCurrencies(owner)
  ;[FIN, LAYLA] = await Promise.all(['arjun', 'layla'].map(u => login(app, `${u}@marwacoast.example`))) as [string, string]
  await owner.query(`UPDATE company SET trn='100111222300003' WHERE id='marwa'`)
  await owner.query(`UPDATE party SET trn='100234567800003', city='Dubai', state='', country='AE', vat_treatment='standard', peppol=NULL, peppol_id='', address='', address2='', area='', postal_code='' WHERE company_id='marwa' AND id='c2'`)
  const s = await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' })
  assert.equal(s.statusCode, 200, s.body)
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const invoice = (lines: object[], extra: object = {}) => ok(req('POST', '/api/sales-invoices', LAYLA, { customerId: 'c2', wh: 'WH-DXB-MAIN', lines, ...extra }))
const check = (kind: string, id: string) => ok(req('GET', `/api/einvoicing/${kind}/${id}`, FIN))
const xmlOf = async (kind: string, id: string) => { const x = await req('GET', `/api/einvoicing/${kind}/${id}/xml`, FIN); assert.equal(x.statusCode, 200, x.body); return x }
const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map(m => m[1]!)

test('mixed rates: one VAT breakdown per category, exempt and out of scope lines carry their reason, and the XML passes the check', async () => {
  const inv = await invoice([{ sku: 'LED-06', qty: 2 }, { sku: 'SWT-1G', qty: 3, taxCode: 'ZR' }, { sku: 'CBL-25', qty: 1, taxCode: 'EX' }, { sku: 'MCB-32', qty: 1, taxCode: 'OS' }])
  const c = await check('invoice', inv.id)
  assert.equal(c.ready, true, JSON.stringify(c.issues))
  const x = await xmlOf('invoice', inv.id)
  assert.equal(x.headers['x-pint-ae-check'], 'passed')
  const subs = blocks(x.body, 'cac:TaxSubtotal')
  assert.equal(subs.length, 4, x.body)
  const cats = subs.map(s => /<cac:TaxCategory><cbc:ID>([A-Z]+)<\/cbc:ID>/.exec(s)![1]).sort()
  assert.deepEqual(cats, ['E', 'O', 'S', 'Z'])
  const s = subs.find(b => b.includes('<cbc:ID>S</cbc:ID>'))!
  assert.match(s, /<cbc:Percent>5<\/cbc:Percent>/)
  assert.match(subs.find(b => b.includes('<cbc:ID>E</cbc:ID>'))!, /<cbc:Percent>0<\/cbc:Percent><cbc:TaxExemptionReason>Exempt from VAT<\/cbc:TaxExemptionReason>/)
  const o = subs.find(b => b.includes('<cbc:ID>O</cbc:ID>'))!
  assert.doesNotMatch(o, /<cbc:Percent>/); assert.match(o, /Not subject to VAT/)
  // the VAT is only on the standard line, and the breakdowns add up to the document's VAT
  const vat = Number(/<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="AED">([\d.]+)</.exec(x.body)![1])
  assert.equal(vat.toFixed(2), Number(inv.vat).toFixed(2))
  assert.match(s, new RegExp(`<cbc:TaxAmount currencyID="AED">${Number(inv.vat).toFixed(2)}</cbc:TaxAmount>`))
  // each line names its own category; before 21 Dec the whole document took the first line's
  const lineCats = blocks(x.body, 'cac:InvoiceLine').map(l => /<cac:ClassifiedTaxCategory><cbc:ID>([A-Z]+)</.exec(l)![1])
  assert.deepEqual(lineCats, ['S', 'Z', 'E', 'O'])
  assert.deepEqual(checkPintAe(x.body), [])
})

test('a USD invoice is written in USD, states its VAT in AED too, and pays exactly its own USD total; Tally still gets AED', async () => {
  const inv = await invoice([{ sku: 'LED-06', qty: 3 }], { fx: { currency: 'USD', rate: '3.6725' } })
  const x = await xmlOf('invoice', inv.id)
  assert.equal(x.headers['x-pint-ae-check'], 'passed', JSON.stringify(checkPintAe(x.body)))
  assert.match(x.body, /<cbc:DocumentCurrencyCode>USD<\/cbc:DocumentCurrencyCode>/)
  assert.match(x.body, /<cbc:TaxCurrencyCode>AED<\/cbc:TaxCurrencyCode>/)
  const totals = blocks(x.body, 'cac:TaxTotal')
  assert.equal(totals.length, 2)
  assert.match(totals[1]!, new RegExp(`<cbc:TaxAmount currencyID="AED">${Number(inv.vat).toFixed(2)}</cbc:TaxAmount>`))
  // every other amount is in USD
  const ccys = [...x.body.replace(totals[1]!, '').matchAll(/currencyID="([A-Z]+)"/g)].map(m => m[1])
  assert.ok(ccys.length > 5 && ccys.every(c => c === 'USD'), ccys.join(','))
  const fxTotal = (await owner.query(`SELECT fx_total FROM sales_invoice WHERE company_id='marwa' AND id=$1`, [inv.id])).rows[0].fx_total as string
  assert.match(x.body, new RegExp(`<cbc:PayableAmount currencyID="USD">${Number(fxTotal).toFixed(2)}</cbc:PayableAmount>`))
  // the Tally voucher for the same invoice is booked in AED, as before
  const t = await req('GET', '/api/einvoicing/tally.xml?from=2020-01-01', FIN)
  assert.equal(t.statusCode, 200)
  const v = new RegExp(`<VOUCHERNUMBER>${inv.docNo}</VOUCHERNUMBER>[\\s\\S]*?<AMOUNT>(-?[\\d.]+)</AMOUNT>`).exec(t.body)
  assert.ok(v, 'the USD invoice is in the Tally vouchers')
  assert.equal(Math.abs(Number(v[1])).toFixed(2), Number(inv.total).toFixed(2))
})

test('a credit note names the invoice it credits with that invoice\'s date', async () => {
  const inv = await invoice([{ sku: 'LED-06', qty: 2 }], { deliver: true })
  const crn = await ok(req('POST', `/api/sales-invoices/${inv.id}/credit-note`, FIN, { reason: 'One panel returned', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] }))
  void crn
  // the answer is the updated invoice; its credit note is read from the books
  const id = (await owner.query(`SELECT id FROM credit_note WHERE company_id='marwa' AND invoice_id=$1`, [inv.id])).rows[0]?.id as string
  assert.ok(id)
  const c = await check('credit-note', id)
  assert.equal(c.ready, true, JSON.stringify(c.issues))
  const x = await xmlOf('credit-note', id)
  const date = (await owner.query(`SELECT to_char(doc_date,'YYYY-MM-DD') AS d FROM sales_invoice WHERE company_id='marwa' AND id=$1`, [inv.id])).rows[0].d as string
  assert.match(x.body, new RegExp(`<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${inv.docNo}</cbc:ID><cbc:IssueDate>${date}</cbc:IssueDate>`))
  assert.match(x.body, /<cbc:CreditNoteTypeCode>381<\/cbc:CreditNoteTypeCode>/)
  assert.equal(x.headers['x-pint-ae-check'], 'passed', JSON.stringify(checkPintAe(x.body)))
})

test('the customer\'s address lines and Emirate field are used; a city that names no emirate no longer blocks a customer whose Emirate is set', async () => {
  const inv = await invoice([{ sku: 'LED-06', qty: 1 }])
  await owner.query(`UPDATE party SET city='Al Nahda', state='', address='Shop 4, Al Wahda Street', address2='Block B', area='Al Nahda 2', postal_code='' WHERE company_id='marwa' AND id='c2'`)
  let c = await check('invoice', inv.id)
  assert.equal(c.ready, false); assert.ok(c.issues.some((i: { field: string }) => i.field === 'BTAE-10 Buyer emirate'))
  await owner.query(`UPDATE party SET state='Sharjah' WHERE company_id='marwa' AND id='c2'`)
  c = await check('invoice', inv.id)
  assert.equal(c.ready, true, JSON.stringify(c.issues))
  const buyer = blocks((await xmlOf('invoice', inv.id)).body, 'cac:AccountingCustomerParty')[0]!
  assert.match(buyer, /<cbc:StreetName>Shop 4, Al Wahda Street<\/cbc:StreetName>/)
  assert.match(buyer, /<cbc:AdditionalStreetName>Block B, Al Nahda 2<\/cbc:AdditionalStreetName>/)
  assert.match(buyer, /<cbc:CityName>Al Nahda<\/cbc:CityName>/)
  assert.match(buyer, /<cbc:CountrySubentity>SHJ<\/cbc:CountrySubentity>/)
  const list = await ok(req('GET', '/api/einvoicing', FIN))
  assert.equal(list.customers.find((x: { id: string }) => x.id === 'c2').emirate, 'SHJ')
  await owner.query(`UPDATE party SET city='Dubai', state='', address='', address2='', area='' WHERE company_id='marwa' AND id='c2'`)
})

test('a Peppol ID stored on the customer is used before the one from the TRN; a malformed one is reported with its fix', async () => {
  const inv = await invoice([{ sku: 'LED-06', qty: 1 }])
  assert.equal((await check('invoice', inv.id)).endpoint, '0235:1002345678')
  await owner.query(`UPDATE party SET peppol_id='0235:1999999999' WHERE company_id='marwa' AND id='c2'`)
  assert.equal((await check('invoice', inv.id)).endpoint, '0235:1999999999')
  assert.match((await xmlOf('invoice', inv.id)).body, /<cac:AccountingCustomerParty>\s*<cac:Party>\s*<cbc:EndpointID schemeID="0235">1999999999<\/cbc:EndpointID>/)
  await owner.query(`UPDATE party SET peppol_id='1888888888' WHERE company_id='marwa' AND id='c2'`)
  assert.equal((await check('invoice', inv.id)).endpoint, '0235:1888888888')
  // the UAE scheme takes the 10-digit TIN, so letters are not an ID there
  await owner.query(`UPDATE party SET peppol_id='abcdef' WHERE company_id='marwa' AND id='c2'`)
  assert.ok((await check('invoice', inv.id)).issues.some((i: { field: string }) => i.field === 'BT-49 Buyer electronic address'))
  await owner.query(`UPDATE party SET peppol_id='9930:DE123456789' WHERE company_id='marwa' AND id='c2'`)
  assert.equal((await check('invoice', inv.id)).ready, true)
  await owner.query(`UPDATE party SET peppol_id='abc def!' WHERE company_id='marwa' AND id='c2'`)
  const bad = await check('invoice', inv.id)
  assert.equal(bad.ready, false); assert.ok(bad.issues.some((i: { field: string }) => i.field === 'BT-49 Buyer electronic address'), JSON.stringify(bad.issues))
  // marked not on Peppol still wins, as before
  await ok(req('PUT', '/api/customers/c2/peppol', FIN, { value: 'no' }))
  assert.equal((await check('invoice', inv.id)).endpoint, '0235:9900000098')
  await ok(req('PUT', '/api/customers/c2/peppol', FIN, { value: null }))
  await owner.query(`UPDATE party SET peppol_id='' WHERE company_id='marwa' AND id='c2'`)
})

/* The checks themselves, on documents that the screens cannot make: each problem is named before an ASP would reject it. */
const sample = (over: Partial<Payload> = {}): Payload => ({
  kind: 'invoice', number: 'INV-T-1', date: '2026-12-21', transactionType: '00000000',
  seller: { name: 'Marwa Coast Trading LLC', trn: '100111222300003', endpoint: '0235:1001112223', licence: 'CN-1', licenceType: 'TL', address: 'Office 12', city: 'Dubai', emirate: 'DXB' },
  buyer: { name: 'Gulf Spark', trn: '100234567800003', endpoint: '0235:1002345678', city: 'Dubai', emirate: 'DXB', country: 'AE' },
  lines: [{ id: 1, name: 'LED panel', quantity: 2, unit: 'H87', price: 50, amount: 100, vat: 5, category: 'S', percent: 5 }, { id: 2, name: 'Export crate', quantity: 1, unit: 'H87', price: 20, amount: 20, vat: 0, category: 'Z', percent: 0 }],
  totals: { net: 120, vat: 5, total: 125 }, currency: 'AED', baseCurrency: 'AED', rate: 1, fxTotal: null, ...over,
})

test('the data checks: totals that do not add up, a line with no quantity or name, a credit note without the invoice date', () => {
  assert.deepEqual(validate(sample()), [])
  const fields = (p: Payload) => validate(p).map(i => i.field)
  assert.ok(fields(sample({ totals: { net: 120, vat: 5, total: 126 } })).includes('BT-112 Total with VAT'))
  assert.ok(fields(sample({ totals: { net: 120, vat: 7, total: 127 } })).includes('BT-110 VAT total'))
  const lines = sample().lines
  assert.ok(fields(sample({ lines: [{ ...lines[0]!, quantity: 0 }, lines[1]!] })).includes('BT-129 Invoiced quantity'))
  assert.ok(fields(sample({ lines: [lines[0]!, { ...lines[1]!, name: ' ' }] })).includes('BT-153 Item name'))
  assert.ok(fields(sample({ kind: 'credit-note', billingRef: 'INV-1' })).includes('BT-26 Preceding invoice date'))
  assert.ok(!fields(sample({ kind: 'credit-note', billingRef: 'INV-1', billingRefDate: '2026-12-01' })).includes('BT-26 Preceding invoice date'))
  assert.ok(fields(sample({ currency: 'usd' })).includes('BT-5 Invoice currency'))
  // a foreign document whose own total is far from its converted lines (a wrong rate)
  assert.ok(fields(sample({ currency: 'USD', rate: 3.6725, fxTotal: 40 })).includes('BT-115 Amount due'))
  assert.ok(!fields(sample({ currency: 'USD', rate: 3.6725, fxTotal: 34.04 })).includes('BT-115 Amount due'))
})

test('the XML check catches what a faulty writer would produce', () => {
  const good = pintAeXml(sample(), '00000000-0000-0000-0000-000000000000')
  assert.deepEqual(checkPintAe(good), [])
  const fields = (xml: string) => checkPintAe(xml).map(i => i.field)
  assert.deepEqual(fields(good.replace('</cac:LegalMonetaryTotal>', '')), ['XML'])
  assert.ok(fields(good.replace(/<cbc:PayableAmount currencyID="AED">125.00/, '<cbc:PayableAmount currencyID="AED">124.00')).includes('BR-CO-16 Amount due'))
  assert.ok(fields(good.replace(/<cbc:LineExtensionAmount currencyID="AED">120.00/, '<cbc:LineExtensionAmount currencyID="AED">121.00')).includes('BR-CO-10 Sum of line amounts'))
  assert.ok(fields(good.replace('<cbc:PayableAmount currencyID="AED">', '<cbc:PayableAmount currencyID="USD">')).includes('BT-5 Invoice currency'))
  assert.ok(fields(good.replace('urn:peppol:pint:billing-1@ae-1', 'urn:other')).includes('BT-24 Specification identifier'))
  // the old writer: one breakdown taken from the first line, for a document with two categories
  const old = good.replace(/<cac:TaxSubtotal>(?:(?!<\/cac:TaxSubtotal>)[\s\S])*<cbc:ID>Z<\/cbc:ID>[\s\S]*?<\/cac:TaxSubtotal>\s*/, '')
  assert.ok(fields(old).includes('BR-CO-18 VAT breakdown'), JSON.stringify(fields(old)))
  // a credit note without the credited invoice's date
  const cn = pintAeXml(sample({ kind: 'credit-note', billingRef: 'INV-1', billingRefDate: '2026-12-01' }), 'x')
  assert.deepEqual(checkPintAe(cn), [])
  assert.ok(fields(cn.replace('<cbc:IssueDate>2026-12-01</cbc:IssueDate>', '')).includes('BT-26 Preceding invoice date'))
  // a foreign document without its AED VAT total
  const usd = pintAeXml(sample({ currency: 'USD', rate: 3.6725, fxTotal: 34.04 }), 'x')
  assert.deepEqual(checkPintAe(usd), [])
  assert.ok(fields(usd.replace(/<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="AED">[\d.]+<\/cbc:TaxAmount>\s*<\/cac:TaxTotal>/, '')).includes('BT-111 VAT total in AED'))
})

test('emirate and category rules', () => {
  assert.equal(buyerEmirate({ state: 'Sharjah', city: 'Dubai' }), 'SHJ')
  assert.equal(buyerEmirate({ state: 'rak', city: '' }), 'RAK')
  assert.equal(buyerEmirate({ state: '', city: 'Jebel Ali' }), 'DXB')
  assert.equal(buyerEmirate({ state: '', city: 'Al Nahda', area: 'Mussafah' }), 'AUH')
  assert.equal(buyerEmirate({ state: 'Texas', city: 'Austin' }), undefined)
  assert.equal(categoryOf('standard', 5), 'S'); assert.equal(categoryOf('standard', 0), 'Z'); assert.equal(categoryOf('zero', 0), 'Z')
  assert.equal(categoryOf('exempt', 0), 'E'); assert.equal(categoryOf('out', 0), 'O'); assert.equal(categoryOf('reverse', 5), 'AE')
  assert.equal(categoryOf(null, 5), 'S'); assert.equal(categoryOf(undefined, 0), 'Z')
  const f = figures(sample({ currency: 'USD', rate: 3.6725, fxTotal: 34.04 }))
  assert.equal(f.currency, 'USD'); assert.equal(f.foreign, true); assert.equal(f.vatAed, 5)
  assert.equal(f.net, 32.68); assert.equal(f.payable, 34.04)
})
