import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { setup, login } from './helpers.js'
import { today } from '../src/stock.js'

// 26 Dec: a journal entered in dollars came back with AED only. Its currency, rate and typed amounts are kept and returned.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>
let FIN = '', SAL = ''
before(async () => { ({ app, owner, teardown } = await setup()); FIN = await login(app, 'arjun@marwacoast.example'); SAL = await login(app, 'aisha@marwacoast.example') })
after(async () => teardown?.())
const get = (url: string, cookie = FIN) => app.inject({ method: 'GET', url, headers: { cookie } })
const send = (method: 'POST' | 'PUT', url: string, payload: object, cookie = FIN) => app.inject({ method, url, payload, headers: { cookie } })
const ok = async (r: Promise<{ statusCode: number; body: string; json: () => any }>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
type L = { account: string; debit: string; credit: string; currency: string | null; fxRate: string | null; fxAmount: string | null }
const linesOf = async (sourceId: string): Promise<L[]> => ok(get(`/api/journals?sourceId=${sourceId}`))
const post = (lines: object[], fx?: object) => ok(send('POST', '/api/journals', { date: today(), branchId: 'BR-DXB', narration: 'Currency test', lines, ...(fx ? { fx } : {}) }))
const n = (x: unknown) => Number(x)

test('a dollar journal keeps its currency, rate and typed amounts beside the AED', async () => {
  const j = await post([{ account: '6300', debit: '1250.50' }, { account: '1110', credit: '1250.50' }], { currency: 'USD', rate: '3.6725' })
  const ls = await linesOf(j.sourceId)
  assert.deepEqual(ls.map(l => [l.account, l.currency, n(l.fxRate), n(l.fxAmount), n(l.debit), n(l.credit)]), [['6300', 'USD', 3.6725, 1250.5, 4592.46, 0], ['1110', 'USD', 3.6725, 1250.5, 0, 4592.46]])
})

test('a weak currency: the amount typed comes back exactly, not worked back from the fils', async () => {
  const j = await post([{ account: '6300', debit: '10000.37' }, { account: '6700', debit: '0.99' }, { account: '1110', credit: '10001.36' }], { currency: 'PKR', rate: '0.013' })
  const ls = await linesOf(j.sourceId)
  assert.deepEqual(ls.map(l => n(l.fxAmount)), [10000.37, 0.99, 10001.36])
  assert.equal(ls.reduce((s, l) => s + Math.round(n(l.debit) * 100) - Math.round(n(l.credit) * 100), 0), 0, 'the books balance')
})

test('lines on the same account are added up in both currencies; VAT is in both too', async () => {
  const j = await post([{ account: '6300', debit: '100' }, { account: '6300', debit: '50.25' }, { account: '1110', credit: '150.25' }], { currency: 'USD', rate: '3.6725' })
  assert.deepEqual((await linesOf(j.sourceId)).map(l => n(l.fxAmount)), [150.25, 150.25])
  const v = await post([{ account: '6300', debit: '200', taxCode: 'SR' }, { account: '1110', credit: '210' }], { currency: 'USD', rate: '3.6725' })
  const ls = await linesOf(v.sourceId)
  assert.deepEqual(ls.map(l => n(l.fxAmount)).sort((a, b) => a - b), [10, 200, 210])
})

test('an AED journal has no foreign amount, and a journal posted before amounts were kept is worked out from its rate', async () => {
  const j = await post([{ account: '6300', debit: '80' }, { account: '1110', credit: '80' }])
  assert.deepEqual((await linesOf(j.sourceId)).map(l => [l.currency, l.fxAmount]), [[null, null], [null, null]])
  const old = await post([{ account: '6300', debit: '1250.50' }, { account: '1110', credit: '1250.50' }], { currency: 'USD', rate: '3.6725' })
  await owner.query('ALTER TABLE journal_line DISABLE TRIGGER journal_line_append_only')
  await owner.query('UPDATE journal_line SET fx_amount=NULL WHERE journal_id=$1', [old.id])
  await owner.query('ALTER TABLE journal_line ENABLE TRIGGER journal_line_append_only')
  assert.deepEqual((await linesOf(old.sourceId)).map(l => n(l.fxAmount)), [1250.5, 1250.5])
})

test('a repeating dollar journal repeats in dollars, at the rate of its day, and keeps its currency when edited', async () => {
  await ok(send('PUT', '/api/fx-rates', { currency: 'USD', date: today(), rate: '3.70' }))
  const body = { name: 'Software', kind: 'journal', frequency: 'Monthly', start: today(), branchId: 'BR-DXB', memo: 'Software', journal: [{ account: '6300', debit: '100' }, { account: '1110', credit: '100' }] }
  const r = await ok(send('POST', '/api/recurring', { ...body, fx: { currency: 'USD', rate: '3.6725' } }))
  assert.equal(r.currency, 'USD'); assert.equal(n(r.fxRate), 3.6725)
  const e = await ok(send('PUT', `/api/recurring/${r.id}`, { ...body, name: 'Software licence' }))
  assert.equal(e.currency, 'USD', 'a save that does not name the currency keeps it')
  const run = await ok(send('POST', `/api/recurring/${r.id}/run`, { mode: 'due' }))
  assert.equal(run.made[0].total, '370.00')
  assert.deepEqual((await linesOf(run.made[0].docId)).map(l => [l.currency, n(l.fxAmount)]), [['USD', 100], ['USD', 100]])
  const aed = await ok(send('PUT', `/api/recurring/${r.id}`, { ...body, fx: null }))
  assert.equal(aed.currency, null)
})

test('only finance reads journals', async () => { assert.equal((await get('/api/journals', SAL)).statusCode, 403) })
