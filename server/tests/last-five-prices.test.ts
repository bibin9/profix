import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BR-102 (client, 20 Dec): the hover card's last 5 purchases list each buying once: the supplier bill, or the order while
   it is not billed yet (billedOnce=true). Without it the full history keeps orders and bills both, as before. Sales staff
   are refused purchase rates; a storekeeper is refused selling rates. */
let app: FastifyInstance, teardown: () => Promise<void>
let FIN = '', WH = '', SAL = '', OWN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['arjun', 'yousuf', 'aisha', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; WH = c[1]!; SAL = c[2]!; OWN = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ok = async (p: ReturnType<typeof send>) => { const r = await p; assert.equal(r.statusCode, 200, r.body); return r.json() as R }

test('last 5 purchases: a billed order shows as its bill only; an order not billed yet shows as the order', async () => {
  const sku = 'SWT-1G'
  const billed = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty: 10, unitPrice: '6.10' }] }, FIN))
  await ok(send(`/api/purchase-orders/${billed.id}/confirm`, {}, FIN))
  await ok(send(`/api/purchase-orders/${billed.id}/receive`, { lines: [{ lineNo: 1, qty: 10 }] }, WH))
  const bill = await ok(send('/api/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `L5-${Date.now()}`, poId: billed.id, lines: [{ poLineNo: 1, qty: 10, unitPrice: '6.20' }] }, FIN))
  const open = await ok(send('/api/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty: 4, unitPrice: '6.30' }] }, FIN))
  await ok(send(`/api/purchase-orders/${open.id}/confirm`, {}, FIN))

  const once = (await ok(get(`/api/price-history?side=purchase&sku=${sku}&scope=all&limit=5&billedOnce=true`, OWN))).rows as R[]
  const ids = once.map(r => r.docId)
  assert.ok(ids.includes(bill.id), 'the bill is there')
  assert.ok(ids.includes(open.id), 'the order not billed yet is there')
  assert.ok(!ids.includes(billed.id), 'the billed order is not listed again')
  assert.ok(once.length <= 5)
  for (let i = 1; i < once.length; i++) assert.ok(once[i - 1]!.date >= once[i]!.date, 'newest first')
  // the full history is unchanged: the order and its bill both
  const all = (await ok(get(`/api/price-history?side=purchase&sku=${sku}&scope=all&limit=50`, OWN))).rows as R[]
  assert.ok(all.some(r => r.docId === billed.id) && all.some(r => r.docId === bill.id))
})

test('who sees which table: sales staff no purchase rates, a storekeeper no selling rates', async () => {
  assert.equal((await get('/api/price-history?side=purchase&sku=SWT-1G&scope=all&limit=5&billedOnce=true', SAL)).statusCode, 403)
  assert.equal((await get('/api/price-history?side=sales&sku=SWT-1G&scope=all&limit=5', WH)).statusCode, 403)
  assert.equal((await get('/api/price-history?side=sales&sku=SWT-1G&scope=all&limit=5', SAL)).statusCode, 200)
})
