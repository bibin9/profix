import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { packInverted, turnRound, wrongWayRound } from '../src/lib/units'
import { itemChecks } from '../src/lib/itemChecks'
import { lookAlikes, similarAccounts } from '../src/lib/ownAccounts'
import { jumpOfChange, jumpText, priceJump } from '../src/lib/priceJump'
import { partyChecks } from '../src/lib/partyRules'
import { bestHit, byRank, searchRank } from '../src/lib/searchRank'
import { AR, setLang } from '../src/lib/i18n'
import { alertText } from '../src/lib/alertText'
import type { Account, Item } from '../src/lib/types'

/* UAT review of 31 Dec: packs the wrong way round, look-alike accounts, price jumps, details that do not agree, and search order. */

test('one PCS holding 1,000 CTN is the wrong way round; a carton of pieces and a piece of metres are right', () => {
  assert.equal(packInverted('CTN', [{ uom: 'PCS', factor: 1000 }])?.at, 'PCS')
  for (const [stock, uom, factor] of [['PCS', 'CTN', 1000], ['MTR', 'PCS', 6], ['KG', 'PCS', 2.5], ['BOX', 'CTN', 10], ['CTN', 'PCS', 1]] as const) assert.equal(packInverted(stock, [{ uom, factor }]), null, `${stock} ${uom}`)
  // the Units list already says one BOX holds 10 PKT, so an item kept in BOX whose PKT holds 10 BOX is turned too
  assert.equal(packInverted('BOX', [{ uom: 'PKT', factor: 10 }], (a, b) => (a === 'BOX' && b === 'PKT' ? 10 : undefined))?.at, 'PKT')
})

test('turned round, the small unit is the stock unit and the money per carton stays the same', () => {
  const it = turnRound({ uom: 'CTN', price: 120, cost: 80, minPrice: 100, barcode: 'C1', uoms: [{ uom: 'PCS', factor: 1000, barcode: 'P1' }, { uom: 'PLT', factor: 40 }] }, 'PCS')
  assert.deepEqual([it.uom, it.price, it.cost, it.minPrice, it.barcode], ['PCS', 0.12, 0.08, 0.1, 'P1'])
  assert.deepEqual(it.uoms?.map(u => [u.uom, u.factor]), [['CTN', 1000], ['PLT', 40000]])
  assert.equal(it.uoms![0]!.price, 120); assert.equal(it.uoms![0]!.barcode, 'C1')
  assert.equal(packInverted(it.uom, it.uoms), null)
})

test('the item checks list it once, and the server keeps the same two lists of units', () => {
  const c = itemChecks([{ sku: 'CUP', name: 'Cup', uom: 'CTN', price: 120, cost: 1, category: 'x', uoms: [{ uom: 'PCS', factor: 1000 }] }, { sku: 'OK', name: 'Ok', uom: 'PCS', price: 1, cost: 1, category: 'x', uoms: [{ uom: 'CTN', factor: 12 }] }] as unknown as Item[])
  assert.deepEqual(c.packsTurned, ['CUP']); assert.ok(!c.packPrices.includes('CUP'))
  const lists = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').match(/const (PIECE|PACK)_UNITS = .*/g)
  assert.deepEqual(lists('../src/lib/units.ts'), lists('../server/src/packPrices.ts'))
  assert.ok(wrongWayRound('pcs', 'ctn') && !wrongWayRound('CTN', 'PCS'))
})

const acc = (code: string, name: string, own = false, type = 'Expense') => ({ code, name, type, own }) as unknown as Account
test('accounts that may be the same: near names are paired, a more exact account of the company is not', () => {
  const all = [acc('1', 'makka', true), acc('2', 'MAKKARU', true), acc('3', 'PETTY CASH NEW', true, 'Asset'), acc('4', 'Petty Cash', false, 'Asset'), acc('5', 'SALARY', true), acc('6', 'Salaries & Allowances'), acc('7', 'Rent'), acc('8', 'Rent Warehouse', true), acc('9', 'SUDHEESH', true)]
  assert.deepEqual(lookAlikes(all, a => !!a.own).map(p => p.map(a => a.name)), [['makka', 'MAKKARU'], ['PETTY CASH NEW', 'Petty Cash'], ['SALARY', 'Salaries & Allowances']])
  assert.deepEqual(similarAccounts('Petty cash 2', 'Asset', all).map(a => a.code), ['3', '4'])
  assert.deepEqual(similarAccounts('Petty cash', 'Expense', all), [])
})

test('a price is far from the last one from three times up or a third down', () => {
  assert.deepEqual(priceJump(120000, 1625), { up: true, times: 74 }); assert.deepEqual(priceJump(10, 30), { up: false, times: 3 })
  assert.equal(priceJump(29, 10), null); assert.equal(priceJump(0, 10), null); assert.equal(priceJump(10, undefined), null); assert.deepEqual(priceJump(30, 10), { up: true, times: 3 })
  assert.ok(jumpOfChange(7283) && jumpOfChange(-70) && !jumpOfChange(150) && !jumpOfChange(-60) && !jumpOfChange(null))
})

test('details of a party that do not agree are named; those that do are left alone', () => {
  const keys = (p: object, side: 'customers' | 'suppliers' = 'customers') => partyChecks(p, side).map(c => c.key)
  assert.deepEqual(keys({ city: 'Dubai', state: 'Sharjah', country: 'AE', vatStatus: 'registered' }), ['emirate'])
  assert.deepEqual(keys({ city: 'Al Ain', state: 'Abu Dhabi', country: 'AE', vatStatus: 'registered' }), [])
  assert.deepEqual(keys({ city: 'Dubai', country: 'IN', vatStatus: 'outside' }), ['country'])
  assert.deepEqual(keys({ city: 'Jebel Ali', state: 'Dubai', country: 'AE', vatStatus: 'registered', partyZone: 'designated_zone' }), ['zone'])
  assert.deepEqual(keys({ city: 'Jebel Ali', state: 'Dubai', country: 'AE', vatStatus: 'designated_zone', partyZone: 'designated_zone' }, 'suppliers'), ['zone-vat'])
})

test('search: the exact name comes first and is the one highlighted', () => {
  const rows = ['Best Company Consult', 'Company C', 'Company Collective', 'Incompany']
  assert.deepEqual(byRank('company c', rows, x => [x]), ['Company C', 'Company Collective', 'Best Company Consult', 'Incompany'])
  assert.equal(bestHit('company c', rows.map(label => ({ label }))), 1); assert.equal(bestHit('zzz', [{ label: 'a' }]), 0)
  assert.equal(bestHit('led-12', [{ label: 'LED-120 · Lamp' }, { label: 'LED-12 · Panel' }]), 1)
  assert.equal(searchRank('consult', 'Best Company Consult'), 2)
})

test('the new notes have their Arabic, and the alerts of the server are said in Arabic with their figures', () => {
  for (const up of [true, false]) for (const from of ['last', 'cost', 'price'] as const) assert.ok(AR[jumpText(up, from)], jumpText(up, from))
  for (const c of [...partyChecks({ city: 'Dubai', country: 'IN', vatStatus: 'outside' }, 'customers'), ...partyChecks({ vatStatus: 'designated_zone' }, 'customers'), ...partyChecks({ vatStatus: 'designated_zone' }, 'suppliers')]) assert.ok(AR[c.text], c.text)
  assert.equal(alertText('3 customer invoices overdue'), '3 customer invoices overdue')
  setLang('ar')
  try { const x = alertText('3 customer invoices overdue'); assert.match(x, /[\u0600-\u06ff]/); assert.match(x, /3/); assert.doesNotMatch(x, /[a-z]/i) } finally { setLang('en') }
})
