/* UAT review (11 Dec), money figures: the server side of each fix. */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const fils = (v: string | number) => Math.round(Number(v) * 100)

/** A new item with opening stock in Abu Dhabi at an awkward unit cost. */
async function itemAt(sku: string, qty: string, unitCost: string) {
  const it = await send('POST', '/api/items', { brand: 'Generic', sku, name: `Money check ${sku}`, uom: 'PCS', stdCost: unitCost, salePrice: '20' }, OWN)
  assert.equal(it.statusCode, 200, it.body)
  const o = await send('POST', '/api/adjustments', { wh: 'WH-AUH-MUS', reason: 'opening', lines: [{ sku, qty, unitCost }] }, OWN)
  assert.equal(o.statusCode, 200, o.body)
}

/**
 * Abu Dhabi to Dubai (two branches): dispatch everything, then receive in the steps given (the last one with no lines,
 * which receives the rest). Returns the transfer as the panel reads it and its journals.
 */
async function moveInSteps(sku: string, qty: number, steps: number[]) {
  const t = await send('POST', '/api/transfers', { fromWh: 'WH-AUH-MUS', toWh: 'WH-DXB-MAIN', lines: [{ sku, qty }] }, OWN)
  assert.equal(t.statusCode, 200, t.body)
  const id = t.json().id as string
  assert.equal((await send('POST', `/api/transfers/${id}/dispatch`, {}, OWN)).statusCode, 200)
  for (const q of steps) {
    const r = await send('POST', `/api/transfers/${id}/receive`, { lines: [{ lineNo: 1, qty: q }] }, OWN)
    assert.equal(r.statusCode, 200, r.body)
    assert.equal(r.json().status, 'partly_received')
  }
  const rest = await send('POST', `/api/transfers/${id}/receive`, {}, OWN)
  assert.equal(rest.statusCode, 200, rest.body)
  assert.equal(rest.json().status, 'received')
  const doc = (await get(`/api/transfers/${id}`, OWN)).json() as { lines: Row[] }
  const journals = (await get(`/api/journals?sourceId=${id}`, FIN)).json() as Row[]
  return { doc, journals }
}

function checkAgrees(doc: { lines: Row[] }, journals: Row[], expected: { sent: string; receipts: string[] }) {
  const line = doc.lines[0]!
  // the panel's figures are the posted ones, to the fils
  assert.equal(fils(line.sentValue!), fils(expected.sent), 'value sent')
  assert.equal(fils(line.receivedValue!), fils(expected.sent), 'value received equals value sent once fully received')
  const dispatch = journals.filter(l => l.sourceType === 'transfer_dispatch')
  assert.equal(fils(dispatch.find(l => l.account === '1350')!.debit!), fils(expected.sent), 'dispatch journal = card')
  // the receiving branch's journals debit Inventory, one per receipt, in the expected fils
  const inv = journals.filter(l => l.sourceType === 'transfer_receipt' && l.account === '1300' && Number(l.debit) > 0)
  assert.deepEqual(inv.map(l => fils(l.debit!)).sort((a, b) => a - b), expected.receipts.map(fils).sort((a, b) => a - b))
  assert.equal(inv.reduce((s, l) => s + fils(l.debit!), 0), fils(expected.sent), 'receipts add up to the dispatch')
  // goods in transit clears to exactly zero for the transfer
  const transit = journals.filter(l => l.account === '1350').reduce((s, l) => s + fils(l.debit!) - fils(l.credit!), 0)
  assert.equal(transit, 0, 'nothing is stranded in goods in transit')
  // no journal carries a debit and a credit on the same account (the self-cancelling pair), and each balances in each branch
  const byJv = new Map<string, Row[]>()
  for (const l of journals) byJv.set(l.docNo!, [...(byJv.get(l.docNo!) ?? []), l])
  for (const [no, ls] of byJv) {
    for (const acc of new Set(ls.map(l => l.account)))
      assert.ok(!(ls.some(l => l.account === acc && Number(l.debit) > 0) && ls.some(l => l.account === acc && Number(l.credit) > 0)), `${no} debits and credits ${acc}`)
    for (const br of new Set(ls.map(l => l.branchId)))
      assert.equal(ls.filter(l => l.branchId === br).reduce((s, l) => s + fils(l.debit!) - fils(l.credit!), 0), 0, `${no} balances in ${br}`)
  }
}

test('1: 3 units at 10.00/3, received 1 then 2 (Abu Dhabi to Dubai): card = journal, no cancelling lines', async () => {
  await itemAt('MNY-A', '3', '3.3333')
  const { doc, journals } = await moveInSteps('MNY-A', 3, [1])
  checkAgrees(doc, journals, { sent: '10.00', receipts: ['3.33', '6.67'] })
})

test('1: 3 units at 10.00/3, received one at a time: the last receipt takes the fils left in transit', async () => {
  await itemAt('MNY-B', '3', '3.3333')
  const { doc, journals } = await moveInSteps('MNY-B', 3, [1, 1])
  // 3.33 + 3.33 would leave 0.01 in transit for ever; the closing receipt takes 3.34
  checkAgrees(doc, journals, { sent: '10.00', receipts: ['3.33', '3.33', '3.34'] })
})

test('1: 2 units at 3.335, received 1 then 1: rounding each receipt up would overshoot; the closing receipt takes 3.33', async () => {
  await itemAt('MNY-C', '2', '3.335')
  const { doc, journals } = await moveInSteps('MNY-C', 2, [1])
  checkAgrees(doc, journals, { sent: '6.67', receipts: ['3.34', '3.33'] })
})

test('1: within one branch a receipt is still one journal (Dr Inventory, Cr Goods in transit)', async () => {
  const t = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-DXB-AQZ', lines: [{ sku: 'LED-12', qty: 2 }] }, OWN)).json()
  assert.equal((await send('POST', `/api/transfers/${t.id}/dispatch`, {}, OWN)).statusCode, 200)
  assert.equal((await send('POST', `/api/transfers/${t.id}/receive`, {}, OWN)).statusCode, 200)
  const rec = ((await get(`/api/journals?sourceId=${t.id}`, FIN)).json() as Row[]).filter(l => l.sourceType === 'transfer_receipt')
  assert.equal(new Set(rec.map(l => l.docNo)).size, 1)
  assert.deepEqual(rec.map(l => l.account).sort(), ['1300', '1350'])
})

test('3: VAT box 1 is by emirate and names what each branch in it sold, so it can be matched to Home\'s branch sales', async () => {
  // a second branch in Dubai (Jebel Ali): its sales belong in box 1b Dubai, but are not the Dubai branch's sales on Home
  assert.equal((await send('POST', '/api/branches', { code: 'JAF', name: 'Jafza Branch', city: 'Jebel Ali' }, OWN)).statusCode, 200)
  assert.equal((await send('POST', '/api/warehouses', { code: 'JAF', name: 'Jafza Store', branchId: 'BR-JAF' }, OWN)).statusCode, 200)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-JAF', reason: 'opening', lines: [{ sku: 'LED-12', qty: '2', unitCost: '5' }] }, OWN)).statusCode, 200)
  const inv = await send('POST', '/api/sales-invoices', { customerId: 'c3', wh: 'WH-JAF', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '13' }] }, OWN)
  assert.equal(inv.statusCode, 200, inv.body)
  // the business day in Dubai, as the server dates the invoice (UTC is a day behind from 8 PM to midnight Dubai time)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const v = (await get(`/api/reports/vat-return?from=${today.slice(0, 8)}01&to=${today}`, FIN)).json() as { box1: { emirate: string; amount: string; branches: Row[] }[] }
  const du = v.box1.find(x => x.emirate === 'DU')!
  assert.ok(du.branches.some(b => b.id === 'BR-JAF' && b.amount === '13.00' && b.name === 'Jafza Branch'), JSON.stringify(du))
  // the branches add up to the box, to the fils
  assert.equal(du.branches.reduce((s, b) => s + fils(b.amount!), 0), fils(du.amount))
  for (const e of v.box1) assert.equal(e.branches.reduce((s, b) => s + fils(b.amount!), 0), fils(e.amount), e.emirate)
})
