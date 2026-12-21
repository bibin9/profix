import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'
import { withCompany, type Db } from '../src/db.js'

let app: FastifyInstance, db: Db, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = '', HR = ''
before(async () => {
  ({ app, db, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!; HR = c[4]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie: string) => app.inject({ method, url, payload, headers: { cookie } })
type Row = Record<string, string>
const onHand = async (sku: string, wh: string) => ((await get(`/api/stock?sku=${sku}&wh=${wh}`, OWN)).json() as Row[])[0]?.onHand ?? '0'
const transitOf = async (sku: string) => ((await get(`/api/in-transit?sku=${sku}`, OWN)).json() as Row[]).reduce((s, r) => s + Number(r.outstanding), 0)
const balance = async (code: string) => {
  const tb = (await get('/api/trial-balance', FIN)).json()
  const r = tb.rows.find((x: Row) => x.code === code)
  return r ? Number(r.debit) - Number(r.credit) : 0
}

test('demo story, step 1: Sharjah is low on LED-12, with 84 available at Dubai Main', async () => {
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '84.0000')
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '6.0000')
  assert.equal(await transitOf('LED-12'), 0)
  const low = (await get('/api/low-stock?branch=BR-SHJ', WH)).json() as (Row & { elsewhere: Row[] })[]
  const led = low.find(x => x.sku === 'LED-12')!
  assert.ok(led, 'LED-12 is on the Sharjah low-stock list')
  assert.equal(led.available, '6.0000'); assert.equal(led.reorderLevel, '10.0000'); assert.equal(led.suggestedQty, '20')
  assert.equal(led.elsewhere[0]!.wh, 'WH-DXB-MAIN'); assert.equal(Number(led.elsewhere[0]!.available), 84)
})

let trf = ''
test('demo story, step 2: the Sharjah supervisor drafts a transfer of 20 from Dubai Main, but cannot dispatch Dubai stock', async () => {
  const r = await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'led-12', qty: 20 }] }, WH)
  assert.equal(r.statusCode, 200, r.body)
  trf = r.json().id
  assert.equal(r.json().status, 'draft'); assert.match(r.json().docNo, /^TRF-\d{4}-00001$/)
  assert.ok(!r.json().actions.includes('dispatch'), 'no Dispatch button for someone without Dubai access')
  assert.equal((await send('POST', `/api/transfers/${trf}/dispatch`, {}, WH)).statusCode, 403)
  // A draft moves no stock.
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '84.0000')
  assert.deepEqual((await get(`/api/transfers/${trf}`, OWN)).json().actions, ['edit', 'cancel', 'dispatch'])
})

test('demo story, step 3: dispatch: Dubai 64, Sharjah still 6, 20 in transit, booked to goods in transit', async () => {
  const r = await send('POST', `/api/transfers/${trf}/dispatch`, {}, OWN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().status, 'dispatched'); assert.ok(r.json().journal)
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '64.0000')
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '6.0000')
  assert.equal(await transitOf('LED-12'), 20)
  assert.equal(await balance('1350'), 440) // 20 × AED 22
  // Dispatching again (double click, or a second person) is refused and moves nothing.
  assert.equal((await send('POST', `/api/transfers/${trf}/dispatch`, {}, OWN)).statusCode, 409)
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '64.0000')
  // Owner sees no Receive button for... owner has all branches, so Receive is the next step.
  assert.deepEqual((await get(`/api/transfers/${trf}`, OWN)).json().actions, ['receive'])
  // BR-109 (Q5): the receiving branch may also refuse a transfer it did not ask for while none of it is received
  assert.deepEqual((await get(`/api/transfers/${trf}`, WH)).json().actions, ['receive', 'refuse'])
  // A dispatched transfer can be neither edited nor cancelled.
  assert.equal((await send('POST', `/api/transfers/${trf}/cancel`, {}, OWN)).statusCode, 409)
})

test('demo story, step 4: partial receipt, excess refused, then the rest: Sharjah 26, nothing in transit, off the low-stock list', async () => {
  const part = await send('POST', `/api/transfers/${trf}/receive`, { lines: [{ lineNo: 1, qty: 15 }] }, WH)
  assert.equal(part.statusCode, 200, part.body)
  assert.equal(part.json().status, 'partly_received')
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '21.0000')
  assert.equal(await transitOf('LED-12'), 5)
  const tooMuch = await send('POST', `/api/transfers/${trf}/receive`, { lines: [{ lineNo: 1, qty: 6 }] }, WH)
  assert.equal(tooMuch.statusCode, 409); assert.match(tooMuch.json().message, /only 5 is still in transit/)
  assert.equal((await send('POST', `/api/transfers/${trf}/receive`, { lines: [{ lineNo: 2, qty: 1 }] }, WH)).statusCode, 400)
  const rest = await send('POST', `/api/transfers/${trf}/receive`, {}, WH)
  assert.equal(rest.statusCode, 200); assert.equal(rest.json().status, 'received')
  assert.deepEqual(rest.json().actions, [])
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '26.0000')
  assert.equal(await transitOf('LED-12'), 0)
  assert.equal(await balance('1350'), 0)
  assert.equal((await send('POST', `/api/transfers/${trf}/receive`, {}, WH)).statusCode, 409)
  const low = (await get('/api/low-stock?branch=BR-SHJ', WH)).json() as Row[]
  assert.ok(!low.some(x => x.sku === 'LED-12'))
})

test('demo story, step 4b: the movement ledger shows the matching dispatch and receipts for the same transfer', async () => {
  const led = (await get(`/api/stock-moves?sku=LED-12&docId=${trf}`, OWN)).json()
  const kinds = led.rows.map((r: Row) => `${r.kind}:${r.wh}:${Number(r.qtyIn) || -Number(r.qtyOut)}`)
  assert.deepEqual(kinds, ['transfer_out:WH-DXB-MAIN:-20', 'transfer_in:WH-SHJ:15', 'transfer_in:WH-SHJ:5'])
  assert.ok(led.rows.every((r: Row) => r.docNo === led.rows[0].docNo))
  // The Sharjah supervisor's ledger shows only Sharjah movements.
  const shj = (await get('/api/stock-moves?sku=LED-12', WH)).json()
  assert.ok(shj.rows.every((r: Row) => r.wh === 'WH-SHJ'))
  assert.equal(shj.opening, '0'); assert.equal(shj.closing, '26')
})

test('not enough stock: dispatch is refused and nothing moves', async () => {
  const t = (await send('POST', '/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }, { sku: 'LED-12', qty: 100 }] }, OWN)).json()
  const r = await send('POST', `/api/transfers/${t.id}/dispatch`, {}, OWN)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /Not enough stock of LED-12 in Sharjah Branch Warehouse: 26 available/)
  assert.equal((await get(`/api/transfers/${t.id}`, OWN)).json().status, 'draft')
  assert.equal(await onHand('LED-06', 'WH-SHJ'), '45.0000') // the first line was rolled back too
  assert.equal((await send('POST', `/api/transfers/${t.id}/cancel`, {}, OWN)).statusCode, 200)
  assert.equal((await send('POST', `/api/transfers/${t.id}/dispatch`, {}, OWN)).statusCode, 409)
})

test('create and dispatch in one step with not enough stock: refused, and no draft or transfer number is left behind (UAT retest 1)', async () => {
  const list = async () => ((await get('/api/transfers', OWN)).json() as Row[])
  const before = await list()
  const r = await send('POST', '/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }, { sku: 'LED-12', qty: 100 }], dispatch: true }, OWN)
  assert.equal(r.statusCode, 409); assert.match(r.json().message, /Not enough stock of LED-12 in Sharjah Branch Warehouse: 26 available/)
  const after = await list()
  assert.equal(after.length, before.length, 'no draft transfer is left behind')
  assert.equal(await onHand('LED-06', 'WH-SHJ'), '45.0000')
  // the number was not used up: the next transfer takes the one after the last saved
  const last = Math.max(...before.map(x => Number(String(x.docNo).slice(-5))))
  const d = await send('POST', '/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-06', qty: 1 }] }, OWN)
  assert.equal(d.statusCode, 200, d.body); assert.equal(Number(String(d.json().docNo).slice(-5)), last + 1)
  assert.equal((await send('POST', `/api/transfers/${d.json().id}/cancel`, {}, OWN)).statusCode, 200)
})

test('two dispatches racing for the same stock: only the one that fits goes through', async () => {
  const a = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-AUH-MUS', lines: [{ sku: 'LED-12', qty: 40 }] }, OWN)).json()
  const b = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 40 }] }, OWN)).json()
  const [ra, rb] = await Promise.all([send('POST', `/api/transfers/${a.id}/dispatch`, {}, OWN), send('POST', `/api/transfers/${b.id}/dispatch`, {}, OWN)])
  assert.deepEqual([ra.statusCode, rb.statusCode].sort(), [200, 409])
  assert.equal(await onHand('LED-12', 'WH-DXB-MAIN'), '24.0000')
  // Same transfer dispatched twice at once: one wins.
  const c = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-06', qty: 5 }] }, OWN)).json()
  const r = await Promise.all([1, 2, 3].map(() => send('POST', `/api/transfers/${c.id}/dispatch`, {}, OWN)))
  assert.deepEqual(r.map(x => x.statusCode).sort(), [200, 409, 409])
  assert.equal(await onHand('LED-06', 'WH-DXB-MAIN'), '85.0000')
})

test('editing a draft uses its version; units counted in whole numbers refuse decimals', async () => {
  const t = (await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 2 }] }, WH)).json()
  const ok = await send('PUT', `/api/transfers/${t.id}`, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 3 }, { sku: 'BLB-09', qty: 10 }], version: t.version }, WH)
  assert.equal(ok.statusCode, 200, ok.body); assert.equal(ok.json().lines.length, 2)
  assert.equal((await send('PUT', `/api/transfers/${t.id}`, { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 1 }], version: t.version }, WH)).statusCode, 409)
  assert.equal((await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 1.5 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 1 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 1 }, { sku: 'LED-18', qty: 1 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: -1 }] }, OWN)).statusCode, 400)
})

test('a Dubai and Abu Dhabi salesperson cannot touch a Sharjah-only stock move, and HR sees no stock', async () => {
  assert.equal((await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-18', qty: 1 }] }, SAL)).statusCode, 403)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'count', lines: [{ sku: 'LED-18', qty: -1 }] }, SAL)).statusCode, 403)
  assert.equal((await get('/api/stock', HR)).statusCode, 403)
  // Sales sees quantities but not cost or value.
  const s = (await get('/api/stock?sku=LED-12', SAL)).json() as Row[]
  assert.ok(s.length > 0 && s.every(r => r.value === null && r.avgCost === null))
  assert.ok(((await get('/api/stock?sku=LED-12', FIN)).json() as Row[]).every(r => r.value !== null))
  // The Sharjah supervisor cannot adjust Dubai stock.
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'count', lines: [{ sku: 'LED-18', qty: -1 }] }, WH)).statusCode, 403)
})

test('stock count and damage at the current average cost, posted to Stock Adjustments', async () => {
  const before5100 = await balance('5100'), before1300 = await balance('1300')
  const r = await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'count', notes: 'Monthly count', lines: [{ sku: 'LED-12', qty: -2 }, { sku: 'LED-06', qty: 3 }] }, WH)
  assert.equal(r.statusCode, 200, r.body); assert.match(r.json().docNo, /^ADJ-/)
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '24.0000')
  assert.equal(await onHand('LED-06', 'WH-SHJ'), '48.0000')
  // -2 × 22 + 3 × 14 = -2: Stock Adjustments up by 2, inventory down by 2.
  assert.equal(await balance('5100') - before5100, 2)
  assert.equal(await balance('1300') - before1300, -2)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'damage', lines: [{ sku: 'LED-12', qty: 1 }] }, WH)).statusCode, 400)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'damage', lines: [{ sku: 'LED-12', qty: -100 }] }, WH)).statusCode, 409)
  assert.equal(await onHand('LED-12', 'WH-SHJ'), '24.0000')
})

test('opening stock and stock found are averaged in; metres take two decimals', async () => {
  assert.equal((await send('POST', '/api/items', { brand: 'Generic', sku: 'CBL-FLX', name: 'Flexible cable 1.5mm', uom: 'MTR', stdCost: '2' }, OWN)).statusCode, 200)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'opening', lines: [{ sku: 'CBL-FLX', qty: '100.5' }] }, OWN)).statusCode, 400) // needs a cost
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'opening', lines: [{ sku: 'CBL-FLX', qty: '100.555', unitCost: '2.5' }] }, OWN)).statusCode, 400)
  const o = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'opening', lines: [{ sku: 'CBL-FLX', qty: '100.50', unitCost: '2.5' }] }, OWN)
  assert.equal(o.statusCode, 200, o.body); assert.match(o.json().docNo, /^OPN-/)
  await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'CBL-FLX', qty: '99.50', unitCost: '3.5' }] }, OWN)
  const s = (await get('/api/stock?sku=CBL-FLX', FIN)).json() as Row[]
  assert.ok(s.every(r => r.avgCost === '2.9975')) // (100.5 × 2.5 + 99.5 × 3.5) ÷ 200
  // A service item does not move stock.
  await send('POST', '/api/items', { brand: 'Generic', sku: 'SVC-DEL', name: 'Delivery', uom: 'PCS', kind: 'service' }, OWN)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'SVC-DEL', qty: 1, unitCost: 1 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'count', date: '2999-01-01', lines: [{ sku: 'LED-06', qty: 1 }] }, OWN)).statusCode, 400)
})

test('the books stay balanced and the inventory account matches the stock value', async () => {
  const tb = (await get('/api/trial-balance', FIN)).json()
  assert.equal(tb.totals.debit, tb.totals.credit)
  const stockValue = ((await get('/api/stock', FIN)).json() as Row[]).reduce((s, r) => s + Number(r.value), 0)
  assert.ok(Math.abs(await balance('1300') - stockValue) < 0.05, `inventory ${await balance('1300')} vs stock ${stockValue}`)
  assert.equal((await get('/api/trial-balance', WH)).statusCode, 403)
})

test('posted stock and journals cannot be changed, and an unbalanced journal is refused by the database', async () => {
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query('UPDATE stock_move SET qty_in = 1000')), /permission denied/)
  await assert.rejects(withCompany(db, 'marwa', tx => tx.query('DELETE FROM journal_line')), /permission denied/)
  await assert.rejects(withCompany(db, 'marwa', async tx => {
    await tx.query(`INSERT INTO journal (company_id, id, doc_no, journal_date, branch_id, source_type, source_id) VALUES ('marwa','bad','BAD-1',current_date,'BR-DXB','test','x')`)
    await tx.query(`INSERT INTO journal_line (company_id, journal_id, account, branch_id, debit) VALUES ('marwa','bad','1300','BR-DXB',100)`)
  }), /does not balance/)
  await assert.rejects(withCompany(db, 'marwa', async tx => {
    const t = await tx.query(`SELECT transfer_id FROM transfer_line l JOIN transfer t ON t.id=l.transfer_id WHERE t.status='received' LIMIT 1`)
    await tx.query('DELETE FROM transfer_line WHERE transfer_id=$1', [t.rows[0].transfer_id])
  }), /cannot be removed/)
})

test('screens: material issue to a chosen expense account, receipt from an income account, damage with its kind; listed with lines; wrong accounts refused', async () => {
  const office0 = await balance('6700'), other0 = await balance('4100'), adj0 = await balance('5100')
  const issue = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'other', purpose: 'issue', account: '6700', notes: 'Showroom display', lines: [{ sku: 'LED-12', qty: -2 }] }, OWN)
  assert.equal(issue.statusCode, 200, issue.body)
  assert.ok(await balance('6700') > office0, 'the cost goes to the account chosen')
  assert.equal(await balance('5100'), adj0, 'not to Stock Adjustments')
  const rec = await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', purpose: 'receipt', account: '4100', notes: 'Free samples', lines: [{ sku: 'LED-12', qty: 3, unitCost: '30' }] }, OWN)
  assert.equal(rec.statusCode, 200, rec.body)
  assert.equal(await balance('4100'), other0 - 90)
  const dmg = await send('POST', '/api/adjustments', { wh: 'WH-SHJ', reason: 'damage', purpose: 'damage', damageType: 'Breakage', notes: 'Dropped from rack', lines: [{ sku: 'LED-12', qty: -1 }] }, WH)
  assert.equal(dmg.statusCode, 200, dmg.body)
  // the wrong kind of account, an unknown one, and a role without the right
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'other', account: '1300', lines: [{ sku: 'LED-12', qty: -1 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'other', account: '9999', lines: [{ sku: 'LED-12', qty: -1 }] }, OWN)).statusCode, 400)
  assert.equal((await send('POST', '/api/adjustments', { wh: 'WH-DXB-MAIN', reason: 'other', lines: [{ sku: 'LED-12', qty: -1 }] }, SAL)).statusCode, 403)
  // listed with their lines; the Sharjah storekeeper sees only Sharjah
  const all = (await get('/api/adjustments', OWN)).json() as (Row & { lines: Row[] })[]
  const i = all.find(a => a.id === issue.json().id)!
  assert.equal(i.account, '6700'); assert.equal(i.purpose, 'issue'); assert.equal(Number(i.lines[0]!.qty), -2)
  assert.equal(all.find(a => a.id === dmg.json().id)!.damageType, 'Breakage')
  const shj = (await get('/api/adjustments', WH)).json() as Row[]
  assert.ok(shj.length > 0 && shj.every(a => a.wh === 'WH-SHJ'))
})

test('create and dispatch in one step: the transfer comes back dispatched, with its journal, and the stock is in transit', async () => {
  const was = Number(await onHand('LED-06', 'WH-DXB-MAIN'))
  const r = await send('POST', '/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-06', qty: 1 }], dispatch: true }, OWN)
  assert.equal(r.statusCode, 200, r.body)
  assert.equal(r.json().status, 'dispatched'); assert.ok(r.json().journal)
  assert.equal(Number(await onHand('LED-06', 'WH-DXB-MAIN')), was - 1)
})
