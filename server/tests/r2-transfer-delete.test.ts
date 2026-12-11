/* Round 2 (11 Dec, item 5): a transfer's "can't delete" note follows what has arrived: partly received says how many units are
 * still on the move, fully received says the goods arrived (never "the stock is on the move"). */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

let app: FastifyInstance, teardown: () => Promise<void>
let OWN = ''
before(async () => {
  ({ app, teardown } = await setup())
  OWN = await login(app, 'layla@marwacoast.example')
})
after(async () => teardown?.())

const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie: OWN } })
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload, headers: { cookie: OWN } })

test('dispatched, partly received and fully received each give their own reason, with the units still on the move', async () => {
  const t = await post('/api/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 5 }] })
  assert.equal(t.statusCode, 200, t.body)
  const id = t.json().id as string
  const why = async () => (await get(`/api/records/transfer/${id}/dependents`)).json() as { deletable: boolean; reason: string | null; reasonKey?: string; reasonVars?: Record<string, string> }
  assert.equal((await why()).deletable, true) // a draft can go
  assert.equal((await post(`/api/transfers/${id}/dispatch`, {})).statusCode, 200)
  assert.match((await why()).reason!, /dispatched: the stock is on the move/)
  const r1 = await post(`/api/transfers/${id}/receive`, { lines: [{ lineNo: 1, qty: 2 }] })
  assert.equal(r1.statusCode, 200, r1.body)
  const part = await why()
  assert.equal(part.deletable, false)
  assert.equal(part.reason, '2 of 5 units were received; 3 units are still on the move. Receive the rest, or send them back with a new transfer.')
  assert.equal(part.reasonKey, '{got} of {sent} units were received; {left} units are still on the move. Receive the rest, or send them back with a new transfer.')
  assert.deepEqual(part.reasonVars, { got: '2', sent: '5', left: '3' })
  assert.equal((await post(`/api/transfers/${id}/receive`, {})).statusCode, 200)
  const all = await why()
  assert.match(all.reason!, /received at the other store/); assert.match(all.reason!, /new transfer/)
  assert.doesNotMatch(all.reason!, /on the move|dispatched/)
  assert.equal(all.reasonKey, undefined)
})
