// A deadlock or a serialization failure rolls the whole transaction back, so the work is run again from the start
// (performance review, 30 Dec: under load the database reported the odd deadlock on overlapping postings, which used to
// surface as a 500). A fresh top-level transaction is retried a few times; any other error is not.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from './helpers.js'
import { withTx, isRetryableTxError, type Db } from '../src/db.js'

let owner: Db, teardown: () => Promise<void>
before(async () => { ({ owner, teardown } = await setup()) })
after(async () => teardown?.())

const deadlock = () => { const e = new Error('deadlock detected') as Error & { code: string }; e.code = '40P01'; return e }

test('isRetryableTxError spots a deadlock and a serialization failure, nothing else', () => {
  assert.equal(isRetryableTxError(deadlock()), true)
  assert.equal(isRetryableTxError({ code: '40001' }), true)
  assert.equal(isRetryableTxError({ code: '23505' }), false) // unique violation
  assert.equal(isRetryableTxError(new Error('boom')), false)
  assert.equal(isRetryableTxError(null), false)
})

test('a transaction that deadlocks once is run again and then succeeds', async () => {
  let tries = 0
  const out = await withTx(owner, async () => { if (tries++ === 0) throw deadlock(); return 'done' })
  assert.equal(out, 'done')
  assert.equal(tries, 2) // first attempt deadlocked, second committed
})

test('a non-deadlock error is thrown at once, without a retry', async () => {
  let tries = 0
  await assert.rejects(withTx(owner, async () => { tries++; const e = new Error('nope') as Error & { code: string }; e.code = '23505'; throw e }))
  assert.equal(tries, 1)
})

test('a persistent deadlock gives up after a few attempts rather than forever', async () => {
  let tries = 0
  await assert.rejects(withTx(owner, async () => { tries++; throw deadlock() }), /deadlock/)
  assert.ok(tries >= 2 && tries <= 6, `attempts: ${tries}`) // one try plus a small, bounded number of retries
})
