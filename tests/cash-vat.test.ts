/* Report step 11, phase A (21 Dec): the cash-payment VAT limit. The rules, every role and company are tested in
   server/tests/cash-vat-limit.test.ts; the forms, the screen, phone sizes and Arabic in e2e-server/…cash-vat.spec.ts.
   Here: the warning words, the methods and the Arabic for every string the screen shows. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang } from '../src/lib/i18n'
import { PAY_METHODS, PAY_METHOD_LABEL, warningText } from '../src/components/CashVat'
import { CASHVAT_AR } from '../src/lib/i18n-cashvat'
import { MODULES } from '../src/lib/store'

test('the ways of paying are the server\'s, each with a label', () => {
  const server = readFileSync('server/src/cashVat.ts', 'utf8')
  const ids = /METHODS = \[([^\]]+)\]/.exec(server)![1]!.split(',').map(x => x.trim().replace(/'/g, ''))
  assert.deepEqual(PAY_METHODS, ids)
  for (const m of PAY_METHODS) assert.ok(PAY_METHOD_LABEL[m])
})

test('the warnings say the amount, the VAT at risk and the date in plain words, without blame', () => {
  setLang('en')
  const w = warningText({ kind: 'over_supply', values: { value: '150000.00', vat: '7500.00', from: '2027-01-01', limit: '100000.00', measure: 'gross' } })
  assert.match(w, /^Paying AED 150,000\.00 in cash\? From .*2027 you may not be able to reclaim the AED 7,500\.00 VAT on this purchase\. Paying by bank transfer protects it\.$/)
  const near = warningText({ kind: 'near_limit_pattern', values: { count: '2', limit: '100000.00' } })
  assert.equal(near, 'Several cash purchases from this supplier are close to the AED 100,000.00 limit. The FTA may ask for payment evidence.')
  assert.match(warningText({ kind: 'rolling', level: 'p80', values: { total: '810000.00', limit: '1000000.00', headroom: '190000.00', on: '2026-09-15', dropsOn: '2026-12-15', from: '2027-01-01' } }), /190,000\.00 is left\. The oldest amount drops out on/)
})

test('every string of the screen and the forms is in Arabic', () => {
  setLang('ar')
  const src = readFileSync('src/components/CashVat.tsx', 'utf8')
  const used = new Set([...src.matchAll(/\bt[f]?\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1]!.replace(/\\'/g, "'")))
  for (const k of used) assert.ok(k in CASHVAT_AR || k === 'Settings' || k === 'Save' || k === 'Close' || k === 'Cancel' || k === 'Clear' || k === 'Bill' || k === 'Supplier' || k === 'Value' || k === 'Bank' || k === 'Date' || k === 'Amount' || k === 'Document' || k === 'Pick' || k === 'VAT', `no Arabic for "${k}"`)
  assert.match(warningText({ kind: 'part_cash', values: { share: '50' } }), /نقدًا/)
  setLang('en')
})

test('Cash Purchases & VAT is a Finance screen', () => {
  assert.ok(MODULES.find(m => m.id === 'finance')!.pages.some(p => p.id === 'cash-vat'))
})
