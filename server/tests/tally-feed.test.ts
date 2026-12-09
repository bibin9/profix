import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { parseXml, type XNode } from '../src/tally.js'
import { setup, login } from './helpers.js'

// The Tally voucher feed (9 Dec, "can we make an API for Tally to consume"): Tally is a sending option in the e-invoicing
// setup; Finance creates a feed key; Tally calls the feed with the key and gets the ready invoices and credit notes as
// TallyPrime import XML (balanced, debit negative), and nothing that is not ready. A revoked or replaced key stops working.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = '', WH = '', OWN = ''
let invNo = '', cnNo = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'yousuf', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; WH = c[2]!; OWN = c[3]!
  await owner.query(`UPDATE company SET trn='100111222300003' WHERE id='marwa'`)
  await owner.query(`UPDATE party SET trn='100234567800003', city='Dubai', country='AE', vat_treatment='standard' WHERE company_id='marwa' AND id='c2'`)
  const r = await app.inject({ method: 'POST', url: '/api/sales-invoices', payload: { customerId: 'c2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 4 }] }, headers: { cookie: OWN } })
  assert.equal(r.statusCode, 200, r.body)
  invNo = r.json().docNo ?? r.json().invoice?.docNo
  const id = r.json().id ?? r.json().invoice?.id
  const cn = await app.inject({ method: 'POST', url: `/api/sales-invoices/${id}/credit-note`, payload: { reason: 'One short', lines: [{ lineNo: 1, qty: 1 }] }, headers: { cookie: FIN } })
  assert.equal(cn.statusCode, 200, cn.body)
  cnNo = cn.json().creditNote.docNo
  // a second customer whose TRN is wrong: its invoice is not ready and must stay out of the feed
  await owner.query(`UPDATE party SET trn='123', city='Dubai', country='AE', vat_treatment='standard' WHERE company_id='marwa' AND id='c4'`)
  const bad = await app.inject({ method: 'POST', url: '/api/sales-invoices', payload: { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }] }, headers: { cookie: OWN } })
  assert.equal(bad.statusCode, 200, bad.body)
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const feed = (key?: string, q = '') => app.inject({ method: 'GET', url: `/api/tally/einvoice-vouchers${q}`, headers: key ? { authorization: `Bearer ${key}` } : {} })
const all = (n: XNode, tag: string): XNode[] => [...(n.tag === tag ? [n] : []), ...n.kids.flatMap(k => all(k, tag))]
const one = (n: XNode, tag: string) => all(n, tag)[0]?.text ?? ''

test('Tally is a sending option; it needs the sales and VAT ledgers; only Finance saves it', async () => {
  const g = (await req('GET', '/api/einvoicing', FIN)).json()
  assert.ok(g.asps.some((a: { id: string }) => a.id === 'tally'))
  assert.equal(g.tallyKey, null); assert.equal(g.tallyFeedPath, '/api/tally/einvoice-vouchers')
  assert.equal((await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'tally', tallySalesLedger: '' })).statusCode, 400)
  assert.equal((await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'tally', tallySalesLedger: 'Sales <x>' })).statusCode, 400)
  assert.equal((await req('PUT', '/api/einvoicing/settings', SAL, { asp: 'tally' })).statusCode, 403)
  const s = await req('PUT', '/api/einvoicing/settings', FIN, { asp: 'tally', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3',
    city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01', tallyCompany: 'Marwa Coast Trading LLC', tallySalesLedger: 'Sales - Local', tallyVatLedger: 'Output VAT 5%' })
  assert.equal(s.statusCode, 200, s.body)
  assert.equal(s.json().asp, 'tally'); assert.equal(s.json().tallySalesLedger, 'Sales - Local')
})

test('without a key, or with a wrong one, the feed answers 401; only Finance creates a key, shown once', async () => {
  assert.equal((await feed()).statusCode, 401)
  assert.equal((await feed('x'.repeat(43))).statusCode, 401)
  assert.equal((await app.inject({ method: 'GET', url: '/api/tally/einvoice-vouchers', headers: { cookie: FIN } })).statusCode, 401)
  for (const c of [SAL, WH]) assert.equal((await req('POST', '/api/einvoicing/tally-key', c, {})).statusCode, 403)
  const k = await req('POST', '/api/einvoicing/tally-key', FIN, {})
  assert.equal(k.statusCode, 200, k.body)
  assert.ok(k.json().key.length >= 40); assert.equal(k.json().replaced, false)
  const stored = (await owner.query(`SELECT token_hash FROM tally_feed_key WHERE company_id='marwa' AND revoked_at IS NULL`)).rows
  assert.equal(stored.length, 1); assert.notEqual(stored[0].token_hash, k.json().key)
  const g = (await req('GET', '/api/einvoicing', FIN)).json()
  assert.equal(g.tallyKey.hint, k.json().hint); assert.equal(g.tallyKey.lastUsedAt, null); assert.equal(g.tallyKey.key, undefined)
})

test('the feed gives ready invoices and credit notes as balanced TallyPrime vouchers, and leaves out what is not ready', async () => {
  const key = (await req('POST', '/api/einvoicing/tally-key', FIN, {})).json().key
  const r = await feed(key)
  assert.equal(r.statusCode, 200, r.body); assert.match(r.headers['content-type'] as string, /xml/)
  const doc = parseXml(r.body)
  assert.equal(one(doc, 'TALLYREQUEST'), 'Import Data'); assert.equal(one(doc, 'REPORTNAME'), 'Vouchers'); assert.equal(one(doc, 'SVCURRENTCOMPANY'), 'Marwa Coast Trading LLC')
  const vs = all(doc, 'VOUCHER')
  const byNo = new Map(vs.map(v => [one(v, 'VOUCHERNUMBER'), v]))
  const inv = byNo.get(invNo), cn = byNo.get(cnNo)
  assert.ok(inv, `${invNo} in ${[...byNo.keys()]}`); assert.ok(cn, `${cnNo} in ${[...byNo.keys()]}`)
  assert.equal(inv!.attrs.VCHTYPE, 'Sales'); assert.equal(cn!.attrs.VCHTYPE, 'Credit Note')
  assert.ok(inv!.attrs.REMOTEID)
  // every voucher balances, the party side first
  for (const v of vs) {
    const es = all(v, 'ALLLEDGERENTRIES.LIST')
    const sum = es.reduce((t, e) => t + Number(one(e, 'AMOUNT')), 0)
    assert.ok(Math.abs(sum) < 0.005, `${one(v, 'VOUCHERNUMBER')} balances (${sum})`)
    assert.equal(one(es[0]!, 'ISPARTYLEDGER'), 'Yes')
  }
  const ie = all(inv!, 'ALLLEDGERENTRIES.LIST')
  assert.ok(Number(one(ie[0]!, 'AMOUNT')) < 0); assert.equal(one(ie[0]!, 'ISDEEMEDPOSITIVE'), 'Yes'); assert.equal(one(ie[0]!, 'BILLTYPE'), 'New Ref')
  assert.deepEqual(ie.slice(1).map(e => one(e, 'LEDGERNAME')), ['Sales - Local', 'Output VAT 5%'])
  const ce = all(cn!, 'ALLLEDGERENTRIES.LIST')
  assert.ok(Number(one(ce[0]!, 'AMOUNT')) > 0); assert.equal(one(ce[0]!, 'BILLTYPE'), 'Agst Ref'); assert.equal(one(ce[0]!, 'NAME'), invNo)
  assert.equal(one(inv!, 'PLACEOFSUPPLY'), 'Dubai')
  assert.match(one(inv!, 'NARRATION'), /Buyer TRN 100234567800003/); assert.match(one(inv!, 'NARRATION'), /Peppol 0235:1002345678/)
  // c4's invoice has a bad TRN: left out, named in a comment, and counted in the header
  const c4 = (await owner.query(`SELECT doc_no FROM sales_invoice WHERE company_id='marwa' AND customer_id='c4' ORDER BY doc_no DESC LIMIT 1`)).rows[0].doc_no
  assert.ok(!byNo.has(c4)); assert.match(r.body, new RegExp(`Not ready, left out: ${c4}: BT-48 Buyer TRN`))
  assert.ok(Number(r.headers['x-not-ready']) >= 1); assert.equal(Number(r.headers['x-vouchers']), vs.length)
  // a date range: nothing after today, and the range is checked
  assert.equal(all(parseXml((await feed(key, '?from=2099-01-01&to=2099-01-31')).body), 'VOUCHER').length, 0)
  assert.equal((await feed(key, '?from=2026-02-01&to=2026-01-01')).statusCode, 400)
  assert.equal((await feed(key, '?from=bad')).statusCode, 400)
  // its use is noted
  assert.ok((await req('GET', '/api/einvoicing', FIN)).json().tallyKey.lastUsedAt)
})

test('a signed-in Finance user downloads the same vouchers; Sales and Warehouse cannot', async () => {
  const r = await req('GET', '/api/einvoicing/tally.xml', FIN)
  assert.equal(r.statusCode, 200, r.body); assert.match(r.headers['content-disposition'] as string, /tally-vouchers-/)
  assert.ok(all(parseXml(r.body), 'VOUCHER').some(v => one(v, 'VOUCHERNUMBER') === invNo))
  for (const c of [SAL, WH]) assert.equal((await req('GET', '/api/einvoicing/tally.xml', c)).statusCode, 403)
  const a = (await owner.query(`SELECT 1 FROM audit_log WHERE company_id='marwa' AND entity='tally_vouchers'`)).rows
  assert.ok(a.length >= 1)
})

test('a new key replaces the old one; a revoked key stops working and the revoke is kept', async () => {
  const k1 = (await req('POST', '/api/einvoicing/tally-key', FIN, {})).json()
  const k2 = (await req('POST', '/api/einvoicing/tally-key', FIN, {})).json()
  assert.equal(k2.replaced, true)
  assert.equal((await feed(k1.key)).statusCode, 401)
  assert.equal((await feed(k2.key)).statusCode, 200)
  assert.equal((await req('POST', '/api/einvoicing/tally-key/revoke', SAL, {})).statusCode, 403)
  assert.equal((await req('POST', '/api/einvoicing/tally-key/revoke', FIN, {})).statusCode, 200)
  assert.equal((await feed(k2.key)).statusCode, 401)
  assert.equal((await req('POST', '/api/einvoicing/tally-key/revoke', FIN, {})).statusCode, 404)
  assert.equal((await req('GET', '/api/einvoicing', FIN)).json().tallyKey, null)
  const kept = (await owner.query(`SELECT count(*)::int AS n FROM tally_feed_key WHERE company_id='marwa' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL`)).rows[0].n
  assert.ok(kept >= 3)
})
