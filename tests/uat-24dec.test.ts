/* UAT report of 24 Dec 2026: the causes of the issues found, kept fixed. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isWrongPage } from '../src/lib/notFound'
import { isAmount, parseShown } from '../src/lib/motion'
import { itemChecks, namedLikeDiscount } from '../src/lib/itemChecks'
import { DEC24_AR } from '../src/lib/i18n-dec24'

const page = (m: string, p: string) => ({ reports: ['home', 'low-stock'], settings: ['company'], masters: ['home', 'finance'], transactions: ['home', 'sales'] } as Record<string, string[]>)[m]?.includes(p) ?? false
const alias = (m: string, p: string) => m === 'settings' && p === 'workflow-studio'

test('an unknown page of Reports, Settings, Masters or Transactions is a wrong address, not another screen', () => {
  for (const m of ['reports', 'settings', 'masters', 'transactions']) assert.equal(isWrongPage(m, 'no-such-page', page, alias), true, m)
  // real pages, addresses that lead elsewhere and a module on its own open as before
  assert.equal(isWrongPage('settings', 'company', page, alias), false)
  assert.equal(isWrongPage('settings', 'workflow-studio', page, alias), false)
  assert.equal(isWrongPage('masters', 'finance', page, alias), false)
  assert.equal(isWrongPage('reports', undefined, page, alias), false)
  // the other modules say Page not found by themselves, after their own "No access" and "Switched off" messages
  assert.equal(isWrongPage('sales', 'no-such-page', page, alias), false)
})

test('an amount of money never counts through totals the books do not have; a plain count still counts', () => {
  for (const v of ['AED 5,250', 'AED 5.3K', '5,250.00', '−AED 1,200.00', '5.3K']) assert.equal(isAmount(parseShown(v)!), true, v)
  for (const v of ['12', '1,204', '3 of 5', '12 documents']) assert.equal(isAmount(parseShown(v)!), false, v)
})

test('the solid headline tile keeps its own fill in Daylight and Midnight', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const tint = css.split('\n').filter(l => /^html\[data-theme="daylight"\] \.kpi\b.*background: linear-gradient/.test(l))
  assert.equal(tint.length, 2)
  for (const l of tint) assert.equal(l.split('{')[0].split(',').every(s => s.includes(':where(:not(.kpi-rich))')), true, l)
})

test('the item data banner counts stock items only, and says so', () => {
  const c = itemChecks([{ sku: 'AP-100', name: 'Paper', price: 0 }, { sku: 'DISCOUNT', name: 'DISCOUNT', price: 0, kind: 'service' }])
  assert.deepEqual(c.noPrice, ['AP-100'])
  const src = readFileSync(new URL('../src/pages/Modules.tsx', import.meta.url), 'utf8')
  assert.match(src, /'stock item has list price 0' : 'stock items have list price 0'/)
})

test('an item named like a discount is recognised in English and Arabic; ordinary names are not', () => {
  for (const name of ['DISCOUNT', 'Trade discount', 'Year-end Rebate', 'خصم', 'خصم خاص']) assert.equal(namedLikeDiscount({ name }), true, name)
  for (const name of ['A4 paper', 'Discovery lamp', 'Rebated door frame', 'Discounted stock bin']) assert.equal(namedLikeDiscount({ name }), false, name)
  assert.equal(namedLikeDiscount({ sku: 'DISCOUNT', name: 'Adjustment' }), true)
  assert.equal(namedLikeDiscount(undefined), false)
})

test('every new sentence has its Arabic, with the same values in it', () => {
  for (const [en, ar] of Object.entries(DEC24_AR)) { assert.match(ar, /[\u0600-\u06ff]/, en); assert.deepEqual(ar.match(/\{\w+\}/g), en.match(/\{\w+\}/g), en) }
})
