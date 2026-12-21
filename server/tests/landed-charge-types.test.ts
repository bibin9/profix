import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'

/* Landed cost charge types with their own payable account (client, 21 Dec). A type may name the account it is owed on
   (Customs duty payable) and whether it carries VAT by default. On a goods receipt, a charge of such a type needs no
   supplier: it raises no bill, and its voucher credits that account; the stock takes the cost as before. A type with no
   account is billed to its supplier on Accounts Payable, unchanged. Only liability accounts of the company's own. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Db
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown, owner } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof req>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const status = async (r: ReturnType<typeof req>) => (await r).statusCode
const tag = Date.now() % 100000
let DUTY = ''

test('the master: a liability account of your own may be set; a control account, an expense or an unknown one is refused', async () => {
  DUTY = String(2600 + (tag % 300))
  await ok(req('POST', '/api/accounts', FIN, { code: DUTY, name: `Customs duty payable ${tag}`, type: 'Liability' }))
  const list = await ok(req('GET', '/api/landed-charge-types', WH))
  assert.ok(list.rows.some((t: R) => t.code === 'Freight' && t.payableAccount === null && t.vatDefault === false), 'the standard types are there, billed to their supplier')
  const t = await ok(req('POST', '/api/landed-charge-types', FIN, { name: `Duty ${tag}`, payableAccount: DUTY, vatDefault: false }))
  assert.equal(t.payableAccount, DUTY); assert.equal(t.payableAccountName, `Customs duty payable ${tag}`)
  for (const bad of ['2100', '2200', '5000', '9999999']) {
    const r = await req('POST', '/api/landed-charge-types', FIN, { name: `Bad ${bad} ${tag}`, payableAccount: bad })
    assert.equal(r.statusCode, 400, `${bad}: ${r.body}`)
  }
  assert.equal(await status(req('POST', '/api/landed-charge-types', FIN, { name: `duty ${tag}` })), 409, 'the same name twice')
  // a VAT default and a rename; an old copy is refused
  const fr = await ok(req('POST', '/api/landed-charge-types', OWN, { name: `Sea freight ${tag}`, vatDefault: true }))
  const ren = await ok(req('PUT', `/api/landed-charge-types/${encodeURIComponent(fr.code)}`, OWN, { name: `Sea freight FCL ${tag}`, vatDefault: true, payableAccount: null, version: fr.version }))
  assert.equal(ren.name, `Sea freight FCL ${tag}`); assert.equal(ren.code, fr.code); assert.equal(ren.vatDefault, true)
  assert.equal(await status(req('PUT', `/api/landed-charge-types/${encodeURIComponent(fr.code)}`, OWN, { name: 'x', version: fr.version })), 409)
  // who: Sales and HR neither see nor change them; the storekeeper sees them, may not add
  assert.equal(await status(req('GET', '/api/landed-charge-types', HR)), 403)
  assert.equal(await status(req('POST', '/api/landed-charge-types', SAL, { name: `S ${tag}` })), 403)
})

test('a receipt with freight billed to the forwarder and duty owed on its own account: one bill, one account voucher, stock takes both', async () => {
  const po = await ok(req('POST', '/api/purchase-orders', FIN, { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] }))
  await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, FIN, {}))
  const billsBefore = (await ok(req('GET', '/api/purchase-bills', FIN))).length
  const r = await ok(req('POST', `/api/purchase-orders/${po.id}/receive`, WH, { lines: [{ lineNo: 1, qty: '10' }], landed: { allocateBy: 'value', charges: [
    { supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, chargeType: 'Freight', label: 'Freight', amount: '40', vat: true },
    { chargeType: `Duty ${tag}`, label: `Duty ${tag}`, amount: '15', vat: false, supplierInvoiceNo: `BOE-${tag}` },
  ] } }))
  assert.equal(r.landed.length, 2)
  const bill = r.landed.find((v: R) => v.chargeBillNo)!, acct = r.landed.find((v: R) => v.payableAccount)!
  assert.equal(bill.supplierId, 's1'); assert.equal(bill.total, '40.00'); assert.equal(bill.vat, '2.00')
  assert.equal(acct.payableAccount, DUTY); assert.equal(acct.supplierId, null); assert.equal(acct.chargeBillId, null); assert.equal(acct.total, '15.00'); assert.equal(acct.supplierInvoiceNo, `BOE-${tag}`)
  assert.equal((await ok(req('GET', '/api/purchase-bills', FIN))).length, billsBefore + 1, 'only the freight is a supplier bill')
  // the duty's journal: stock debited 15, the duty account credited 15, nothing on payables
  const j = (await owner.query<{ account: string; debit: string; credit: string; party_id: string | null }>(
    `SELECT l.account, l.debit::text, l.credit::text, l.party_id FROM journal_line l JOIN journal h ON h.company_id=l.company_id AND h.id=l.journal_id
      WHERE h.source_type='landed_voucher' AND h.source_id=$1 ORDER BY l.account`, [acct.id])).rows
  const sum = (k: 'debit' | 'credit') => j.reduce((s, x) => s + Number(x[k]), 0)
  assert.equal(sum('debit'), 15); assert.equal(sum('credit'), 15)
  assert.deepEqual(j.filter(x => Number(x.credit) > 0).map(x => [x.account, Number(x.credit), x.party_id]), [[DUTY, 15, null]])
  assert.ok(!j.some(x => x.account === '2100'))
  // both spread onto the item: 40 + 15 over 10 units
  const alloc = [...bill.alloc, ...acct.alloc].filter((a: R) => a.sku === 'MCB-32').reduce((s: number, a: R) => s + Number(a.amount), 0)
  assert.equal(alloc, 55)
  // the voucher list shows the account voucher, with no bill
  const list = await ok(req('GET', '/api/landed-costs', FIN))
  const row = list.find((v: R) => v.id === acct.id)
  assert.equal(row.payableAccount, DUTY); assert.equal(row.chargeBillNo, null); assert.equal(row.charges[0].label, `Duty ${tag}`)
})

test('a charge of a type with no account still needs its supplier and invoice; one with an account does not', async () => {
  const po = await ok(req('POST', '/api/purchase-orders', FIN, { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5, unitPrice: '10' }] }))
  await ok(req('POST', `/api/purchase-orders/${po.id}/confirm`, FIN, {}))
  const noSup = await req('POST', `/api/purchase-orders/${po.id}/receive`, WH, { lines: [{ lineNo: 1, qty: '5' }], landed: { allocateBy: 'qty', charges: [{ chargeType: 'Freight', label: 'Freight', amount: '10' }] } })
  assert.equal(noSup.statusCode, 400); assert.match(noSup.body, /supplier/)
  const noInv = await req('POST', `/api/purchase-orders/${po.id}/receive`, WH, { lines: [{ lineNo: 1, qty: '5' }], landed: { allocateBy: 'qty', charges: [{ supplierId: 's1', chargeType: 'Freight', label: 'Freight', amount: '10' }] } })
  assert.equal(noInv.statusCode, 400); assert.match(noInv.body, /invoice number/)
  // nothing was received by the refused saves
  const okr = await ok(req('POST', `/api/purchase-orders/${po.id}/receive`, WH, { lines: [{ lineNo: 1, qty: '5' }], landed: { allocateBy: 'qty', charges: [{ chargeType: `Duty ${tag}`, label: `Duty ${tag}`, amount: '5', vat: true }] } }))
  assert.equal(okr.landed.length, 1); assert.equal(okr.landed[0].payableAccount, DUTY); assert.equal(okr.landed[0].vat, '0.25'); assert.equal(okr.landed[0].payable, '5.25')
  assert.equal(okr.landed[0].supplierInvoiceNo, '')
})
