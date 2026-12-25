import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../src/db.js'
import { readTally } from '../src/tally.js'
import { setup, login } from './helpers.js'

// PF8-009 (26 Dec): a UAE TRN is 15 digits starting with 1 wherever a customer or supplier is saved, with or without a VAT
// status (the older screens, imports and the API send none). A refused save leaves nothing behind.
let app: FastifyInstance, owner: Db, teardown: () => Promise<void>, OWN = ''
before(async () => { ({ app, owner, teardown } = await setup()); OWN = await login(app, 'layla@marwacoast.example') })
after(async () => teardown?.())
const send = (method: 'POST' | 'PUT', url: string, payload: object) => app.inject({ method, url, payload, headers: { cookie: OWN } })
const RULE = /A UAE TRN is 15 digits starting with 1/
const count = async () => (await owner.query(`SELECT (SELECT count(*) FROM party) p, (SELECT count(*) FROM journal) j, (SELECT count(*) FROM audit_log) a`)).rows[0]

for (const [path, one] of [['/api/customers', 'customer'], ['/api/suppliers', 'supplier']] as const) {
  test(`${one}: a TRN starting with 2, or of 14 or 16 digits, is refused on create and edit, and nothing is written`, async () => {
    const before = await count()
    for (const trn of ['200234567890123', '10023456789012', '1002345678901234']) {
      const r = await send('POST', path, { name: `Wrong TRN ${trn}`, trn })
      assert.equal(r.statusCode, 400, r.body); assert.match(r.body, /15 digits/)
    }
    assert.match((await send('POST', path, { name: 'Wrong TRN', trn: '200234567890123' })).body, RULE)
    assert.deepEqual(await count(), before)
    const ok = await send('POST', path, { name: `Right TRN ${one}`, trn: '100234567890123' })
    assert.equal(ok.statusCode, 200, ok.body)
    const c = ok.json(), mid = await count()
    const bad = await send('PUT', `${path}/${c.id}`, { name: c.name, trn: '200234567890123', version: c.version })
    assert.equal(bad.statusCode, 400, bad.body); assert.match(bad.body, RULE)
    assert.deepEqual(await count(), mid)
    assert.equal((await owner.query('SELECT trn FROM party WHERE id=$1', [c.id])).rows[0].trn, '100234567890123')
    // the duplicate check still answers for a right number
    assert.equal((await send('POST', path, { name: 'Second one', trn: '100234567890123' })).statusCode, 409)
  })

  test(`${one}: one kept from before the rule still saves other changes, but not another wrong number; a foreign number is left alone`, async () => {
    const c = (await send('POST', path, { name: `Older ${one}` })).json()
    await owner.query('UPDATE party SET trn=$2 WHERE id=$1', [c.id, '212345678900003'])
    const same = await send('PUT', `${path}/${c.id}`, { name: c.name, city: 'Sharjah', trn: '212345678900003', version: c.version })
    assert.equal(same.statusCode, 200, same.body); assert.equal(same.json().city, 'Sharjah')
    assert.equal((await send('PUT', `${path}/${c.id}`, { name: c.name, trn: '312345678900003', version: same.json().version })).statusCode, 400)
    const saudi = await send('POST', path, { name: `Riyadh ${one}`, country: 'SA', trn: '300234567890123' })
    assert.equal(saudi.statusCode, 200, saudi.body)
    // moved to the UAE, the same number is checked as a UAE one
    const moved = await send('PUT', `${path}/${saudi.json().id}`, { name: `Riyadh ${one}`, country: 'AE', trn: '300234567890123', version: saudi.json().version })
    assert.equal(moved.statusCode, 400, moved.body); assert.match(moved.body, RULE)
  })
}

test('an older lead with a wrong TRN does not become a customer with it', async () => {
  const lead = await send('POST', '/api/leads', { name: 'Huda Salem', company: 'Older Lead Trading', email: 'huda@test.example', phone: '0501234567', source: 'Website' })
  assert.equal(lead.statusCode, 200, lead.body)
  await owner.query('UPDATE crm_lead SET trn=$2 WHERE id=$1', [lead.json().id, '212345678900003'])
  const r = await send('POST', `/api/leads/${lead.json().id}/convert`, {})
  assert.equal(r.statusCode, 400, r.body); assert.match(r.body, RULE)
  assert.equal((await owner.query(`SELECT count(*)::int n FROM party WHERE name='Older Lead Trading'`)).rows[0].n, 0)
})

test('Tally: a ledger with a right TRN brings it in; a wrong one is left blank, as any unusable number is', () => {
  const xml = (trn: string) => `<ENVELOPE><BODY><IMPORTDATA><REQUESTDATA><TALLYMESSAGE><LEDGER NAME="Test Party"><PARENT>Sundry Debtors</PARENT><VATTINNUMBER>${trn}</VATTINNUMBER></LEDGER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
  const trnOf = (trn: string) => readTally(xml(trn)).ledgers[0]?.trn
  assert.equal(trnOf('100234567890123'), '100234567890123')
  assert.equal(trnOf('200234567890123'), '')
})
