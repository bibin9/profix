import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData, emptyData } from '../src/lib/seed'
import {
  ENDPOINT_EXPORT, ENDPOINT_NOT_ON_PEPPOL, advanceEDocs, bookInbound, buildPayload, connectAsp, eDocFor, eSummary, emirateOf, fetchInbox, participantId, pintAeXml,
  sendAll, sendEDoc, unsent, validatePayload,
} from '../src/lib/einvoice'
import type { Data } from '../src/lib/types'

const lastInvoiceOf = (d: Data, customerId: string) => d.invoices.filter(i => i.customerId === customerId && !i.posShiftId).sort((a, b) => b.date.localeCompare(a.date))[0]

test('sample company is connected to the demo ASP with documents at every stage', () => {
  const d = seedData()
  assert.equal(d.einvoice?.asp, 'demo')
  const s = eSummary(d)
  assert.ok(s.reported > 5, `reported ${s.reported}`)
  assert.equal(s.rejected, 1)
  assert.equal(s.unsent, 2)
  assert.ok(s.pdf >= 1, 'a customer not on Peppol needs a PDF copy')
  assert.equal(d.eInbox?.length, 2)
  assert.equal(d.eInbox?.filter(x => x.status === 'Booked').length, 1)
  for (const e of d.eDocs ?? []) if (e.status === 'Reported') assert.match(e.ftaRef ?? '', /^FTA-\d{8}-/)
})

test('peppol id is 0235 and the first 10 digits of the TRN; emirates resolve from city or area', () => {
  assert.equal(participantId('100458270300003'), '0235:1004582703')
  assert.equal(emirateOf('Jebel Ali'), 'DXB'); assert.equal(emirateOf('Mussafah, Abu Dhabi'), 'AUH'); assert.equal(emirateOf('Sharjah'), 'SHJ'); assert.equal(emirateOf('Muscat'), undefined)
})

test('payload and PINT AE XML carry the mandatory fields', () => {
  const d = seedData()
  const inv = lastInvoiceOf(d, 'c1')
  const p = buildPayload(d, 'invoice', inv.id, 'u-1')
  assert.deepEqual(validatePayload(p), [])
  assert.equal(p.seller.endpoint, '0235:1004582703'); assert.equal(p.seller.emirate, 'DXB'); assert.equal(p.seller.registration.id, '784512')
  assert.equal(p.buyer.endpoint, participantId(d.customers.find(c => c.id === 'c1')!.trn)); assert.equal(p.buyer.emirate, 'DXB')
  assert.equal(p.transaction_type.length, 8)
  assert.equal(p.totals.total, inv.total)
  const xml = pintAeXml(p)
  for (const s of ['urn:peppol:pint:billing-1@ae-1', '<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>', `<cbc:ID>${inv.no}</cbc:ID>`, '<cbc:EndpointID schemeID="0235">1004582703</cbc:EndpointID>', '<cbc:CountrySubentity>DXB</cbc:CountrySubentity>', `<cbc:PayableAmount currencyID="AED">${inv.total.toFixed(2)}</cbc:PayableAmount>`])
    assert.ok(xml.includes(s), s)
})

test('export buyer and buyer not on Peppol get the predefined endpoints', () => {
  const d = seedData()
  const exp = lastInvoiceOf(d, 'c11')
  if (exp) { const p = buildPayload(d, 'invoice', exp.id); assert.equal(p.buyer.endpoint, ENDPOINT_EXPORT); assert.equal(p.transaction_type.at(-1), '1'); assert.deepEqual(validatePayload(p), []) }
  const c7 = lastInvoiceOf(d, 'c7')
  assert.equal(buildPayload(d, 'invoice', c7.id).buyer.endpoint, ENDPOINT_NOT_ON_PEPPOL)
})

test('a bad customer TRN is rejected with the reason; fixing it lets it go through to the FTA', () => {
  const d = seedData()
  const inv = unsent(d).find(x => x.kind === 'invoice')!
  const cust = d.customers.find(c => c.id === inv.customerId)!
  const good = cust.trn
  cust.trn = '12345'
  const t0 = Date.now()
  const e = sendEDoc(d, 'invoice', inv.id, 'u3', t0)
  assert.equal(e.status, 'Rejected'); assert.equal(e.issues[0].field, 'BT-48 Buyer TRN')
  assert.equal(d.eLog?.[0].status, 422)
  cust.trn = good
  const again = sendEDoc(d, 'invoice', inv.id, 'u3', t0 + 1000)
  assert.equal(again.id, e.id); assert.equal(again.attempts, 2); assert.equal(again.status, 'Submitted')
  assert.throws(() => sendEDoc(d, 'invoice', inv.id, 'u3'), /already sent/)
  advanceEDocs(d, t0 + 1000 + 1600); assert.equal(eDocFor(d, 'invoice', inv.id)?.status, 'Delivered')
  advanceEDocs(d, t0 + 1000 + 4000); assert.equal(eDocFor(d, 'invoice', inv.id)?.status, 'Reported')
})

test('send all clears the queue; nothing before go-live is sent', () => {
  const d = seedData()
  const r = sendAll(d, 'u3')
  assert.equal(r.ok + r.bad, 2)
  assert.equal(unsent(d).length, 0)
  const before = d.invoices.find(i => i.date < d.einvoice!.goLive && !i.opening)!
  assert.equal(eDocFor(d, 'invoice', before.id), undefined)
})

test('company setup problems are reported, and a company can connect from blank books', () => {
  const d = emptyData()
  assert.throws(() => connectAsp(d, { asp: 'wafeq', apiKey: 'abcdefgh1234' }, 'u1'), /server/)
  assert.throws(() => connectAsp(d, { asp: 'demo', apiKey: 'x' }, 'u1'), /API key/)
  connectAsp(d, { asp: 'demo', apiKey: 'sbx_12345678', licenceNo: 'TL-1', emirate: 'DXB' }, 'u1')
  assert.equal(d.einvoice?.keyHint, '••••5678')
  connectAsp(d, { asp: 'demo', emirate: 'SHJ' }, 'u1')
  assert.equal(d.einvoice?.keyHint, '••••5678'); assert.equal(d.einvoice?.emirate, 'SHJ')
})

test('supplier e-invoices are received and booked as bills, matched by TRN', () => {
  const d = seedData()
  const x = fetchInbox(d, 'u3')!
  assert.equal(x.status, 'New')
  const third = (d.eInbox ?? []).find(i => i.supplierName.startsWith('Emirates Facility'))!
  assert.throws(() => bookInbound(d, third.id, '6700', 'u3'), /No supplier has TRN/)
  const coral = (d.eInbox ?? []).find(i => i.status === 'New' && i.supplierName.startsWith('Northgate'))!
  const bill = bookInbound(d, coral.id, '6700', 'u3')
  assert.equal(bill.supplierRef, coral.no); assert.equal(bill.total, coral.total)
  assert.throws(() => bookInbound(d, coral.id, '6700', 'u3'), /already booked/)
})
