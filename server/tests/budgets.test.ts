import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

// Budgets on the server (full test 9 Dec): Finance sets yearly figures on income and expense accounts; saving again replaces.
let app: FastifyInstance, teardown: () => Promise<void>
let FIN = '', SAL = '', OWN = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['arjun', 'aisha', 'layla'].map(u => login(app, `${u}@marwacoast.example`)))
  FIN = c[0]!; SAL = c[1]!; OWN = c[2]!
})
after(async () => teardown?.())
const req = (method: 'GET' | 'PUT', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } })

test('Finance sets and changes budgets; balance-sheet accounts and negatives are refused; Sales cannot see them', async () => {
  const exp = (await app.inject({ method: 'GET', url: '/api/accounts', headers: { cookie: FIN } })).json() as { code: string; type: string }[]
  const e = exp.find(a => a.type === 'Expense')!.code, bank = exp.find(a => a.type === 'Asset')!.code
  { const x = await req('PUT', '/api/budgets', FIN, { year: '2026', cc: 'all', lines: [{ account: bank, amount: 100 }] }); assert.equal(x.statusCode, 400, x.body) }
  assert.equal((await req('PUT', '/api/budgets', FIN, { year: '2026', cc: 'all', lines: [{ account: e, amount: -5 }] })).statusCode, 400)
  assert.equal((await req('PUT', '/api/budgets', FIN, { year: '2026', cc: 'nowhere', lines: [{ account: e, amount: 5 }] })).statusCode, 400)
  assert.equal((await req('PUT', '/api/budgets', FIN, { year: '2026', cc: 'all', lines: [{ account: e, amount: 12000 }] })).statusCode, 200)
  assert.equal((await req('PUT', '/api/budgets', OWN, { year: '2026', cc: 'HO', lines: [{ account: e, amount: 3000 }] })).statusCode, 200)
  assert.equal((await req('PUT', '/api/budgets', FIN, { year: '2026', cc: 'all', lines: [{ account: e, amount: 15000 }] })).statusCode, 200)
  const rows = (await req('GET', '/api/budgets', FIN)).json().rows as { account: string; cc: string; amount: string }[]
  assert.equal(rows.find(r => r.account === e && r.cc === 'all')!.amount, '15000.00')
  assert.equal(rows.find(r => r.account === e && r.cc === 'HO')!.amount, '3000.00')
  assert.equal((await req('GET', '/api/budgets', SAL)).statusCode, 403)
  assert.equal((await req('PUT', '/api/budgets', SAL, { year: '2026', cc: 'all', lines: [{ account: e, amount: 1 }] })).statusCode, 403)
})
