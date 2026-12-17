import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', WH = '', SAL = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'yousuf', 'aisha'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; WH = c[2]!; SAL = c[3]!
})
after(async () => teardown?.())

const get = (url: string, cookie: string) => app.inject({ method: 'GET', url, headers: { cookie } })
const post = (url: string, payload: object, cookie: string) => app.inject({ method: 'POST', url, payload, headers: { cookie } })
const jv = (lines: object[], extra: object = {}) => ({ narration: 'DEWA accrual for November', branchId: 'BR-DXB', lines, ...extra })

test('a manual journal: finance posts a balanced entry; it reads back with its lines and moves the trial balance', async () => {
  const tb0 = (await get('/api/trial-balance', OWN)).json().rows.find((r: { code: string }) => r.code === '6300')
  const r = await post('/api/journals', jv([{ account: '6300', debit: '1250.50' }, { account: '1110', credit: '1250.50' }]), FIN)
  assert.equal(r.statusCode, 200, r.body)
  const j = r.json()
  assert.match(j.docNo, /^JV-/); assert.equal(j.total, '1250.50')
  const rows = (await get(`/api/journals?sourceType=manual&limit=500`, FIN)).json().filter((x: { docNo: string }) => x.docNo === j.docNo)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows.map((x: { account: string; debit: string; credit: string }) => [x.account, x.debit, x.credit]).sort(), [['1110', '0.00', '1250.50'], ['6300', '1250.50', '0.00']])
  assert.equal(rows[0].branchId, 'BR-DXB')
  const tb1 = (await get('/api/trial-balance', OWN)).json().rows.find((r: { code: string }) => r.code === '6300')
  assert.equal(Number(tb1.debit) - Number(tb0?.debit ?? 0), 1250.5)
  // documents' own journals are not listed as manual ones
  assert.ok((await get(`/api/journals?sourceType=manual&limit=500`, FIN)).json().every((x: { sourceType: string }) => x.sourceType === 'manual'))
})

test('a manual journal is refused when it does not balance, has one line, mixes sides, uses a kept account, or names no branch', async () => {
  const bad = async (body: object, who = FIN, code = 400) => { const r = await post('/api/journals', body, who); assert.equal(r.statusCode, code, r.body); const e = r.json(); return (e.issues?.[0]?.message ?? e.message) as string }
  assert.match(await bad(jv([{ account: '6300', debit: '100' }, { account: '1110', credit: '90' }])), /must equal credits/)
  assert.match(await bad(jv([{ account: '6300', debit: '100' }])), /at least two lines/)
  assert.match(await bad(jv([{ account: '6300', debit: '100', credit: '100' }, { account: '1110', credit: '0' }])), /debit or a credit/)
  // client notes 17 Dec (6.2): receivables and payables take a journal line now, but only with the customer or supplier it is for
  assert.match(await bad(jv([{ account: '1200', debit: '100' }, { account: '1110', credit: '100' }])), /needs the customer/)
  assert.match(await bad(jv([{ account: '6300', debit: '100' }, { account: '2100', credit: '100' }])), /needs the supplier/)
  assert.match(await bad(jv([{ account: '6300', debit: '100' }, { account: '1300', credit: '100' }])), /kept by its own documents/)
  assert.match(await bad(jv([{ account: '9999', debit: '100' }, { account: '1110', credit: '100' }])), /No account 9999/)
  assert.match(await bad({ narration: 'x', lines: [{ account: '6300', debit: '1' }, { account: '1110', credit: '1' }] }, OWN), /Choose the branch/)
  assert.match(await bad(jv([{ account: '6300', debit: '1' }, { account: '1110', credit: '1' }], { date: '2099-01-01' })), /future/)
  // round 16: a year past 2100 is refused sooner, by the date limits on every entry screen
  assert.match(await bad(jv([{ account: '6300', debit: '1' }, { account: '1110', credit: '1' }], { date: '2999-01-01' })), /between 1900 and 2100/)
})

test('a manual journal needs the finance post right and a branch the user has', async () => {
  const body = jv([{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }])
  assert.equal((await post('/api/journals', body, SAL)).statusCode, 403)
  assert.equal((await post('/api/journals', body, WH)).statusCode, 403)
  // the Sharjah storekeeper cannot read journals either
  assert.equal((await get('/api/journals?sourceType=manual', WH)).statusCode, 403)
})
