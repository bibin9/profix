// Round 2, sales screens: the invoice panel's one next step, and Post on a new invoice while a stock line is short.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { invoiceNextStep, shortStockLines } from '../src/lib/docFacts'

test('invoice panel: the stepper line and the primary button name one next step; the delivery receipt only when it is next', () => {
  assert.equal(invoiceNextStep({ awaitingDelivery: true, canPay: true, receiptDue: true }), 'deliver', 'goods still in the warehouse go out first')
  assert.equal(invoiceNextStep({ awaitingDelivery: false, canPay: true, receiptDue: true }), 'pay', 'money to take: the receipt is not the next step')
  assert.equal(invoiceNextStep({ awaitingDelivery: false, canPay: false, receiptDue: true }), 'receipt', 'paid (or not this user\'s to take): the receipt is next')
  assert.equal(invoiceNextStep({ awaitingDelivery: false, canPay: true, receiptDue: false }), 'pay')
  assert.equal(invoiceNextStep({ awaitingDelivery: false, canPay: false, receiptDue: false }), undefined, 'nothing left: no next step')
})

test('new invoice: Post waits while a stock line asks for more than is free; services and non-stock never count', () => {
  const free: Record<string, number> = { 'LED-12': 5, 'CBL-25': 0 }
  const o = { wh: 'WH-DXB-MAIN', negativeStock: 'block' as const, isStock: (sku: string) => sku !== 'SRV-INSTALL' && sku !== 'NS-FREIGHT', avail: (sku: string) => free[sku] ?? 0 }
  assert.deepEqual(shortStockLines([{ sku: 'LED-12', qty: 5 }], o), [], 'exactly what is free is fine')
  assert.deepEqual(shortStockLines([{ sku: 'LED-12', qty: 6 }], o).map(l => l.sku), ['LED-12'])
  assert.deepEqual(shortStockLines([{ sku: 'SRV-INSTALL', qty: 10 }, { sku: 'NS-FREIGHT', qty: 1 }], o), [], 'a service or non-stock line is never short')
  assert.deepEqual(shortStockLines([{ sku: 'LED-12', qty: 2 }, { sku: 'CBL-25', qty: 1 }, { sku: 'SRV-INSTALL', qty: 3 }], o).map(l => l.sku), ['CBL-25'])
  assert.deepEqual(shortStockLines([{ sku: '', qty: 3 }, { sku: 'CBL-25', qty: 0 }], o), [], 'an empty line or a zero quantity is not short')
  assert.deepEqual(shortStockLines([{ sku: 'CBL-25', qty: 1 }], { ...o, wh: '' }), [], 'no warehouse chosen yet')
  assert.deepEqual(shortStockLines([{ sku: 'CBL-25', qty: 1 }], { ...o, negativeStock: 'allow' }), [], 'negative stock allowed: never refused')
})
