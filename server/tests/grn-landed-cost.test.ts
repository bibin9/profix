import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* Client, 20 Dec: landed costs entered on the goods receipt itself, if any. Each charge line has its own supplier and
   invoice; one save posts the receipt and its landed costs together (one voucher and bill per supplier invoice), or nothing. */

let app: FastifyInstance, teardown: () => Promise<void>
let FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; WH = c[1]!; SAL = c[2]!
})
after(async () => teardown?.())

type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: ReturnType<typeof send>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }
const tag = Date.now()
const order = async (lines: { sku: string; qty: number; unitPrice: string }[]) => {
  const po = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines }, FIN))
  await ok(send(`/api/purchase-orders/${po.id}/confirm`, {}, FIN))
  return po.id as string
}

test('the receipt and two suppliers\' charges are saved together: one bill per supplier invoice, spread over the lines by value', async () => {
  const po = await order([{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }]) // 300 + 200
  const r = await ok(send(`/api/purchase-orders/${po}/receive`, { landed: { allocateBy: 'value', charges: [
    { supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Freight', amount: '60', vat: true },
    { supplierId: 's2', supplierInvoiceNo: `CUS-${tag}`, label: 'Customs duty', amount: '40', vat: false },
    { supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Handling', amount: '0' }, // nothing typed: left out
  ] } }, WH))
  assert.equal(r.landed.length, 2)
  const [frt, cus] = r.landed as [R, R]
  assert.equal(frt.supplierId, 's1'); assert.equal(frt.total, '60.00'); assert.equal(frt.vat, '3.00')
  assert.equal(cus.supplierId, 's2'); assert.equal(cus.total, '40.00'); assert.equal(cus.vat, '0.00')
  // by value: 300 of 500 and 200 of 500
  const share = (v: R, sku: string) => Number(v.alloc.find((a: R) => a.sku === sku).amount)
  assert.equal(share(frt, 'MCB-32') + share(cus, 'MCB-32'), 60)
  assert.equal(share(frt, 'LED-12') + share(cus, 'LED-12'), 40)
  // each charge is a bill owed to its own supplier
  const bills = (await get('/api/purchase-bills', FIN)).json() as R[]
  assert.ok(bills.some(b => b.docNo === frt.chargeBillNo && b.supplierId === 's1'))
  assert.ok(bills.some(b => b.docNo === cus.chargeBillNo && b.supplierId === 's2'))
  // both show on the landed costs list, on the same receipt
  const vs = ((await get('/api/landed-costs', FIN)).json() as R[]).filter(v => v.receiptNo === r.receipt.docNo)
  assert.equal(vs.length, 2)
})

test('without charges the receipt is as before; a charge without its supplier or invoice is refused and nothing is saved', async () => {
  const po = await order([{ sku: 'MCB-32', qty: 2, unitPrice: '30' }])
  const bad = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: '', supplierInvoiceNo: 'X', label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(bad.statusCode, 400)
  const noInv = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: '', label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(noInv.statusCode, 400)
  // the same invoice number again from the same supplier: the whole receipt is refused, the order still waits for its goods
  const used = await send(`/api/purchase-orders/${po}/receive`, { landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: `FRT-${tag}`, label: 'Freight', amount: '10' }] } }, WH)
  assert.equal(used.statusCode, 409)
  const o = (await get(`/api/purchase-orders/${po}`, FIN)).json() as R
  assert.equal(o.status, 'open')
  const plain = await ok(send(`/api/purchase-orders/${po}/receive`, {}, WH))
  assert.deepEqual(plain.landed, [])
})

test('a receipt without an order takes no landed costs here; Sales cannot receive goods', async () => {
  const r = await send('/api/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 1, unitCost: '30' }],
    landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: `X-${tag}`, label: 'Freight', amount: '5' }] } }, WH)
  assert.equal(r.statusCode, 400)
  assert.match(r.json().message, /supplier bill/)
  const po = await order([{ sku: 'MCB-32', qty: 1, unitPrice: '30' }])
  assert.equal((await send(`/api/purchase-orders/${po}/receive`, {}, SAL)).statusCode, 403)
})
