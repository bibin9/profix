/* UAT review (11 Dec) item 7: "Partly received" showed on a purchase order panel before anything was received. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { poSteps } from '../src/lib/postatus'

const lines = (received: number[]) => received.map(r => ({ qty: 10, received: r }))

test('an open order with nothing received: Partly received is not reached yet, receiving in full is the next step', () => {
  assert.deepEqual(poSteps({ status: 'Open', lines: lines([0, 0]) }, 0), { approved: 'done', partly: 'todo', fully: 'current', oneDelivery: false })
})

test('an order waiting for approval: only the approval is current', () => {
  assert.deepEqual(poSteps({ status: 'Awaiting approval', lines: lines([0]) }, 0), { approved: 'current', partly: 'todo', fully: 'todo', oneDelivery: false })
})

test('a partial delivery: Partly received is done and receiving the rest is current', () => {
  assert.deepEqual(poSteps({ status: 'Partially Received', lines: lines([4, 0]) }, 1), { approved: 'done', partly: 'done', fully: 'current', oneDelivery: false })
})

test('received in full: both steps done; one goods receipt means it came in one delivery', () => {
  assert.deepEqual(poSteps({ status: 'Received', lines: lines([10, 10]) }, 1), { approved: 'done', partly: 'done', fully: 'done', oneDelivery: true })
  assert.deepEqual(poSteps({ status: 'Received', lines: lines([10, 10]) }, 2), { approved: 'done', partly: 'done', fully: 'done', oneDelivery: false })
})

test('a cancelled open order shows no current receiving step', () => {
  assert.deepEqual(poSteps({ status: 'Open', cancelled: true, lines: lines([0]) }, 0), { approved: 'done', partly: 'todo', fully: 'todo', oneDelivery: false })
})
