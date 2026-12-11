// Round 2 (11 Dec): purchase, transfer and item screens. The browser-side rules behind each fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { poReceiptLine } from '../src/lib/postatus'
import { purchaseChain, type PurchaseFacts } from '../src/lib/chain'
import { deleteReasonText, pendingHint } from '../src/lib/docFacts'
import { isStockItem, itemRequired } from '../src/lib/itemChecks'
import { routeAlias } from '../src/lib/routeAlias'
import { MODULES } from '../src/lib/store'
import { AR, setLang } from '../src/lib/i18n'

const lines = (q: number[], r: number[]) => q.map((qty, i) => ({ qty, received: r[i] ?? 0 }))

test('1: the purchase order Receipt line says what came in, never a part count under "Fully received"', () => {
  assert.deepEqual(poReceiptLine({ status: 'Open', lines: lines([20], [0]) }), { kind: 'none', done: 0, all: 20, toCome: 20 })
  assert.deepEqual(poReceiptLine({ status: 'Awaiting approval', lines: lines([20], [0]) }), { kind: 'none', done: 0, all: 20, toCome: 20 })
  assert.deepEqual(poReceiptLine({ status: 'Partially Received', lines: lines([6], [2]) }), { kind: 'part', done: 2, all: 6, toCome: 4 })
  assert.deepEqual(poReceiptLine({ status: 'Received', lines: lines([6, 4], [6, 4]) }), { kind: 'all', done: 10, all: 10, toCome: 0 })
  // closed short (the server's "closed" reads Received): the count is shown as it is, not as fully received
  assert.deepEqual(poReceiptLine({ status: 'Received', lines: lines([6], [2]) }), { kind: 'closed', done: 2, all: 6, toCome: 0 })
  // status lagging the lines: the counts win
  assert.equal(poReceiptLine({ status: 'Partially Received', lines: lines([6], [6]) })!.kind, 'all')
  assert.equal(poReceiptLine({ status: 'Partially Received', lines: lines([6], [0]) })!.kind, 'none')
  assert.equal(poReceiptLine({ status: 'Open', cancelled: true, lines: lines([6], [0]) }), undefined)
})

test('1: the Payment step never reads settled while units are still unbilled', () => {
  const money = (n: number) => `AED ${n.toFixed(2)}`
  const buy = (x: Partial<PurchaseFacts>): PurchaseFacts => ({ order: { no: 'PO-1' }, receipts: ['GRN-1'], toReceive: false, bills: ['BILL-1'], toBill: false, balance: 0, money, ...x })
  for (const f of [buy({ toBill: true, paid: 100, unitsToBill: 8 }), buy({ toReceive: true, toBill: true, paid: 100, unitsToCome: 4, unitsToBill: 4 })]) {
    const p = purchaseChain(f)[3]
    assert.equal(p.state, 'current'); assert.doesNotMatch(p.sub, /Settled|so far|^Paid$/)
  }
  assert.equal(purchaseChain(buy({ paid: 500 }))[3].sub, 'Paid')
})

test('2, 5: a reason with counts is shown from its template, in English and in Arabic', () => {
  const c = { reason: '12 of 20 units were received; 8 units are still on the move. Receive the rest, or send them back with a new transfer.',
    reasonKey: '{got} of {sent} units were received; {left} units are still on the move. Receive the rest, or send them back with a new transfer.', reasonVars: { got: '12', sent: '20', left: '8' } }
  assert.equal(deleteReasonText(c), c.reason)
  try {
    setLang('ar')
    const ar = deleteReasonText(c)
    assert.match(ar, /في الطريق/); assert.match(ar, /12/); assert.match(ar, /8/)
    assert.equal(deleteReasonText({ reason: 'Part of the goods were received on it, so it is kept. Receive the rest when it comes, or send back what came with a purchase return.' }),
      AR['Part of the goods were received on it, so it is kept. Receive the rest when it comes, or send back what came with a purchase return.'])
  } finally { setLang('en') }
  assert.equal(deleteReasonText({ reason: null }), '')
  // every purchase order and transfer reason the server gives has its Arabic
  for (const k of ['Goods were received and billed on it, so it is kept. To undo it, return the goods with a purchase return: it raises a debit note against the bill.',
    'It has been issued to the supplier, so it is kept. Nothing has been received on it yet: correct it with Change order, or receive the goods when they arrive.',
    'The goods were received at the other store. Send them back with a new transfer instead.', c.reasonKey]) assert.ok(AR[k], k)
})

test('4: purchase forms name the supplier\'s quotation or invoice, not the customer\'s LPO', () => {
  assert.doesNotMatch(pendingHint('buy'), /LPO|customer/)
  assert.match(pendingHint('buy'), /supplier's quotation or invoice/)
  assert.match(pendingHint('sell'), /customer's LPO/)
  assert.ok(AR[pendingHint('buy')]); assert.doesNotMatch(AR[pendingHint('buy')], /العميل/)
})

test('6: a service or non-stock item needs no stock category and is not transferred or ordered; a stock item is unchanged', () => {
  const f = { sku: 'INSTALL', name: 'Installation', uom: 'HR', category: '' }
  assert.deepEqual(itemRequired({ ...f, kind: 'service' }).map(x => x[0]), ['SKU', 'Item name', 'Stock unit'])
  assert.deepEqual(itemRequired({ ...f, kind: 'nonstock' }).map(x => x[0]), ['SKU', 'Item name', 'Stock unit'])
  assert.deepEqual(itemRequired(f).map(x => x[0]), ['SKU', 'Item name', 'Stock unit', 'Stock category'])
  assert.equal(isStockItem({ kind: 'service' }), false)
  assert.equal(isStockItem({ kind: 'nonstock' }), false)
  assert.equal(isStockItem({}), true)
  assert.equal(isStockItem(undefined), false)
  assert.ok(AR['Optional for a service or non-stock item'])
})

test('7: #/items opens the items list, like #/finance/bank-cash opens Bank', () => {
  assert.deepEqual(routeAlias('items'), { module: 'inventory', page: 'items' })
  assert.ok(MODULES.some(m => m.id === 'inventory' && m.pages.some(p => p.id === 'items')))
  assert.ok(!MODULES.some(m => m.id === 'items'), 'items is not a module of its own')
  assert.equal(routeAlias('inventory', 'items'), undefined)
  assert.equal(routeAlias('toString'), undefined)
  assert.equal(routeAlias('items', 'x'), undefined)
})
