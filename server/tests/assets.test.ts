import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// Fixed assets on the server (full test 9 Dec): straight-line monthly depreciation, each month once; sale with gain or loss.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = '', WH = ''
before(async () => {
  ({ app, owner, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'yousuf'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; WH = c[2]!
})
after(async () => teardown?.())
const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const ym = (back: number) => { const [y, m] = today().split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const lines = async (narr: string) => (await owner.query(`SELECT l.account, l.debit::float AS dr, l.credit::float AS cr FROM journal j JOIN journal_line l ON l.company_id=j.company_id AND l.journal_id=j.id
  WHERE j.company_id='marwa' AND j.narration LIKE $1 ORDER BY l.account`, [narr])).rows as { account: string; dr: number; cr: number }[]

let id = '', no = ''
test('a forklift bought 3 months ago for 12,600 with 600 salvage over 60 months: 200 a month, from the month after purchase', async () => {
  const a = await ok(send('/api/assets', { name: 'Forklift', category: 'Warehouse equipment', account: '1500', branchId: 'BR-SHJ', purchaseDate: `${ym(3)}-10`, cost: '12600', salvage: '600', lifeMonths: 60 }, FIN))
  id = a.id; no = a.no; assert.match(no, /^AST-/)
  assert.equal((await send('/api/assets/depreciate', { month: ym(3) }, FIN)).statusCode, 409) // bought that month: nothing yet
  for (const m of [2, 1]) {
    const r = await ok(send('/api/assets/depreciate', { month: ym(m) }, FIN))
    assert.ok(r.posted.some((x: { no: string }) => x.no === no))
    assert.deepEqual((await lines(`${no} depreciation ${ym(m)}%`)).map(l => [l.account, l.dr, l.cr]), [['1590', 0, 200], ['6950', 200, 0]])
  }
  assert.equal((await send('/api/assets/depreciate', { month: ym(1) }, FIN)).statusCode, 409) // once a month
  const fut = await send('/api/assets/depreciate', { month: ym(-1) }, FIN) /* next month: this month may be booked on its last day */; assert.equal(fut.statusCode, 400); assert.match(fut.body, /has not ended/)
  const got = (await ok(get('/api/assets', FIN)) as { id: string; depreciated: unknown[] }[]).find(x => x.id === id)!
  assert.equal(got.depreciated.length, 2)
})

test('sold for 13,000: accumulated 400 cleared, cost credited, the bank debited and a gain of 800 booked; then it cannot be sold again', async () => {
  const a = await ok(send(`/api/assets/${id}/dispose`, { date: today(), proceeds: '13000', bankAccount: '1110' }, FIN))
  assert.equal(a.disposed.gainLoss, '800.00')
  assert.deepEqual((await lines(`Disposal of ${no}%`)).map(l => [l.account, l.dr, l.cr]), [['1110', 13000, 0], ['1500', 0, 12600], ['1590', 400, 0], ['4200', 0, 800]])
  assert.equal((await send(`/api/assets/${id}/dispose`, { date: today(), proceeds: 0 }, FIN)).statusCode, 409)
  assert.equal((await send('/api/assets/depreciate', { month: ym(0) === ym(0) ? ym(1) : ym(1) }, FIN)).statusCode, 409)
})

test('the journal behind a month and behind the sale is read by its number, with its lines; Sales cannot read it (26 Dec)', async () => {
  const a = (await ok(get('/api/assets', FIN)) as { id: string; depreciated: { journalNo: string }[]; disposed: { journalNo: string } }[]).find(x => x.id === id)!
  const month = await ok(get(`/api/journals?ref=${encodeURIComponent(a.depreciated[0]!.journalNo)}`, FIN)) as { docNo: string; account: string }[]
  assert.deepEqual([...new Set(month.map(l => l.docNo))], [a.depreciated[0]!.journalNo]); assert.deepEqual(month.map(l => l.account).sort(), ['1590', '6950'])
  assert.equal((await ok(get(`/api/journals?ref=${encodeURIComponent(a.disposed.journalNo)}`, FIN)) as unknown[]).length, 4)
  assert.deepEqual(await ok(get('/api/journals?ref=NO-SUCH', FIN)), [])
  assert.equal((await get(`/api/journals?ref=${encodeURIComponent(a.disposed.journalNo)}`, SAL)).statusCode, 403)
})

test('a journal entered by hand is behind its VAT box under the id its page opens with (26 Dec)', async () => {
  const j = await ok(send('/api/journals', { narration: 'Repairs with VAT', branchId: 'BR-DXB', date: today(), lines: [{ account: '6300', debit: '100', taxCode: 'SR' }, { account: '1110', credit: '105' }] }, FIN))
  const d = await ok(get(`/api/reports/vat-return/documents?from=${today()}&to=${today()}&box=9`, FIN)) as { documents: { doc: string; id: string; docNo: string }[] }
  assert.equal(d.documents.find(x => x.doc === 'journal' && x.docNo === j.docNo)?.id, j.sourceId)
  for (const ref of [j.sourceId, j.docNo]) assert.equal((await ok(get(`/api/journals?ref=${encodeURIComponent(ref)}`, FIN)) as unknown[]).length, 3)
})

test('scrapped with nothing back: the book value is a loss', async () => {
  const a = await ok(send('/api/assets', { name: 'Old laptop', category: 'IT equipment', account: '1500', branchId: 'BR-DXB', purchaseDate: today(), cost: 3000, lifeMonths: 36 }, FIN))
  const d = await ok(send(`/api/assets/${a.id}/dispose`, { date: today(), proceeds: 0 }, FIN))
  assert.equal(d.disposed.gainLoss, '-3000.00')
  assert.deepEqual((await lines(`Disposal of ${a.no}%`)).map(l => [l.account, l.dr, l.cr]), [['1500', 0, 3000], ['6960', 3000, 0]])
})

test('checks: a fixed asset account, salvage under cost, no future date, a bank for proceeds; only finance', async () => {
  const b = { name: 'x', account: '1500', branchId: 'BR-DXB', purchaseDate: today(), cost: 100, lifeMonths: 12 }
  assert.equal((await send('/api/assets', { ...b, account: '1110' }, FIN)).statusCode, 400)
  assert.equal((await send('/api/assets', { ...b, account: '6100' }, FIN)).statusCode, 400)
  assert.equal((await send('/api/assets', { ...b, salvage: 100 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/assets', { ...b, cost: 0 }, FIN)).statusCode, 400)
  assert.equal((await send('/api/assets', { ...b, purchaseDate: '2999-01-01' }, FIN)).statusCode, 400)
  const a = await ok(send('/api/assets', b, FIN))
  assert.equal((await send(`/api/assets/${a.id}/dispose`, { date: today(), proceeds: 50 }, FIN)).statusCode, 400)
  for (const c of [SAL, WH]) {
    assert.equal((await get('/api/assets', c)).statusCode, 403)
    assert.equal((await send('/api/assets', b, c)).statusCode, 403)
    assert.equal((await send('/api/assets/depreciate', { month: ym(1) }, c)).statusCode, 403)
  }
})
