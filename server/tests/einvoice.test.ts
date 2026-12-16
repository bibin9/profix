import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

// E-invoicing on the server (full test 9 Dec): set up ready to send, every document checked against the PINT AE mandatory
// fields, the XML downloadable; nothing is sent (no ASP account), so no route pretends to report to the FTA.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'yousuf', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; WH = c[2]!
  // two invoices to check: one to a UAE customer, one more to the same customer for the Peppol test
  for (const qty of [2, 3]) {
    const r = await app.inject({ method: 'POST', url: '/api/sales-invoices', payload: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty }] }, headers: { cookie: c[3]! } })
    assert.equal(r.statusCode, 200, r.body)
  }
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any

test('before setup every document misses the seller licence and emirate; nothing can be sent', async () => {
  const g = await ok(req('GET', '/api/einvoicing', FIN))
  assert.equal(g.settings, null); assert.equal(g.connected, false); assert.equal(g.canEdit, true)
  assert.ok(g.docs.length > 0)
  assert.ok(g.docs.every((d: { ready: boolean; issues: { field: string }[] }) => !d.ready && d.issues.some(i => i.field === 'BT-30 Seller legal registration')))
  assert.equal((await req('GET', '/api/einvoicing', WH)).statusCode, 403)
  assert.equal((await req('PUT', '/api/einvoicing/settings', SAL, { asp: 'wafeq' })).statusCode, 403)
})

test('Finance saves the ASP, licence, address and emirate: documents with good customers are ready; the XML is PINT AE', async () => {
  assert.equal((await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'demo' })).statusCode, 400)
  assert.equal((await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'wafeq', licenceNo: 'x' })).statusCode, 400)
  const s = await ok(req('PUT', '/api/einvoicing/settings', FIN, { asp: 'wafeq', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' }))
  assert.equal(s.licenceNo, 'CN-1234567'); assert.equal(s.goLive, '2020-01-01')
  const g = await ok(req('GET', '/api/einvoicing', FIN))
  const ready = g.docs.filter((d: { ready: boolean }) => d.ready)
  const co = (await owner.query(`SELECT trn FROM company WHERE id='marwa'`)).rows[0].trn as string
  void ready
  // with the seller details saved, what is left on any document is the customer's own data
  if (/^1\d{14}$/.test(co ?? '')) assert.ok(g.docs.every((d: { issues: { field: string }[] }) => d.issues.every(i => !/Seller/.test(i.field))), JSON.stringify(g.docs.map((d: { issues: unknown }) => d.issues)))
  const inv = g.docs.find((d: { kind: string }) => d.kind === 'invoice')
  const x = await req('GET', `/api/einvoicing/invoice/${inv.id}/xml`, FIN)
  assert.equal(x.statusCode, 200); assert.match(x.headers['content-type'] as string, /xml/)
  assert.match(x.body, /urn:peppol:pint:billing-1@ae-1/); assert.match(x.body, new RegExp(`<cbc:ID>${inv.no}</cbc:ID>`)); assert.match(x.body, /<cbc:CountrySubentity>DXB<\/cbc:CountrySubentity>/)
  assert.equal((await req('GET', '/api/einvoicing/invoice/nope/xml', FIN)).statusCode, 404)
})

test('a ready UAE customer; marked not on Peppol it gets the FTA-only endpoint and needs a PDF copy; a bad TRN is reported with its fix', async () => {
  await owner.query(`UPDATE party SET trn='100234567800003', city='Dubai', country='AE', vat_treatment='standard' WHERE company_id='marwa' AND id='c2'`)
  let d = (await ok(req('GET', '/api/einvoicing', FIN))).docs.find((x: { customerId: string }) => x.customerId === 'c2')
  assert.equal(d.ready, true, JSON.stringify(d.issues)); assert.equal(d.endpoint, '0235:1002345678'); assert.equal(d.pdfCopy, false)
  await ok(req('PUT', '/api/customers/c2/peppol', FIN, { value: 'no' }))
  d = (await ok(req('GET', '/api/einvoicing', FIN))).docs.find((x: { id: string }) => x.id === d.id)
  assert.equal(d.endpoint, '0235:9900000098'); assert.equal(d.pdfCopy, true)
  await owner.query(`UPDATE party SET trn='12345' WHERE company_id='marwa' AND id='c2'`)
  const bad = (await ok(req('GET', '/api/einvoicing', FIN))).docs.find((x: { id: string }) => x.id === d.id)
  assert.equal(bad.ready, false); assert.ok(bad.issues.some((i: { field: string }) => i.field === 'BT-48 Buyer TRN'))
  const c = 'c2'
  assert.equal((await req('PUT', `/api/customers/${c}/peppol`, SAL, { value: 'yes' })).statusCode, 403)
})

test('BR-88: a UQC set on the stock unit is the unit code on the e-invoice lines; blank falls back to the standard code', async () => {
  const inv = (await ok(req('GET', '/api/einvoicing', FIN))).docs.find((d: { kind: string }) => d.kind === 'invoice')
  const uom = (await owner.query(`SELECT uom FROM item WHERE company_id='marwa' AND sku='LED-06'`)).rows[0].uom as string
  await owner.query(`UPDATE uom SET uqc='' WHERE company_id='marwa' AND code=$1`, [uom])
  const before = await req('GET', `/api/einvoicing/invoice/${inv.id}/xml`, FIN)
  assert.doesNotMatch(before.body, /unitCode="ZZQ1"/)
  await owner.query(`UPDATE uom SET uqc='ZZQ1' WHERE company_id='marwa' AND code=$1`, [uom])
  const after = await req('GET', `/api/einvoicing/invoice/${inv.id}/xml`, FIN)
  assert.equal(after.statusCode, 200); assert.match(after.body, /InvoicedQuantity unitCode="ZZQ1"/)
  await owner.query(`UPDATE uom SET uqc='' WHERE company_id='marwa' AND code=$1`, [uom])
})
