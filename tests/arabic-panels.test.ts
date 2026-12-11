// UAT (fourth pass): side panels still showed English in Arabic (stepper, column headings, side cards,
// footer buttons, history lines, badges) and a few list labels. Every panel string now goes through t(),
// with an Arabic entry in MORE_AR. These checks keep the Arabic complete and the templates intact.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { setLang, t, tf, tfParts, tStatus, iso, isoLtr } from '../src/lib/i18n'
import { MORE_AR } from '../src/lib/i18n-more'

after(() => setLang('en'))

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()

test('every Arabic entry has a non-empty value', () => {
  const empty = Object.entries(MORE_AR).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k)
  assert.deepEqual(empty, [])
})

test('every Arabic template keeps the same {placeholders} as its English key', () => {
  const bad = Object.entries(MORE_AR).filter(([k, v]) => holes(k).join() !== holes(v).join()).map(([k]) => k)
  assert.deepEqual(bad, [])
})

// A sample of what the sales order, invoice, purchase order and transfer panels show.
const PANEL = [
  // stepper and badges
  'Order', 'Invoice', 'Delivered', 'Paid', 'Invoiced · delivery note due', 'Delivered · invoice due', 'Document progress',
  // column headings
  'Item', 'Qty', 'Net price', 'Line total', 'Line discounts', 'Total discount', 'Transfer qty', 'Remaining', 'This time', 'Signed for',
  // side cards and rows
  'Credit terms', 'Working in', 'Supply from', 'Reserved for orders', 'On order (open POs)', 'Price history', 'Payment terms', 'Received into',
  // footer and actions
  'Receive now', 'Invoice now', 'Bill now', 'Return now', 'Reverse with credit note', 'Save and continue', "Can't delete:", 'Upload', 'Attach files',
  // hints and empty states
  'Goods have gone out. Next: invoice what was delivered.', 'Next: invoice the service lines.', 'Posted invoices are reversed, not deleted.',
  'No lines yet. Scan a barcode or pick an item above.', 'No finance postings for this document.', 'Nothing recorded yet.', 'Loading…',
  // history lines and delete reasons
  'History · who did what', 'Credit note raised', 'Released from credit hold', 'sales order', 'Posted to the books, so it is kept.',
  'It is confirmed: stock is held for it. Cancel the order first (nothing invoiced), then delete it.',
  // list labels named in the review
  'Deliver without an order', 'All branches', 'All warehouses', 'Total ({n} rows)',
]

test('panel strings translate to Arabic', () => {
  setLang('ar')
  const english = PANEL.filter(s => t(s) === s && tStatus(s) === s)
  assert.deepEqual(english, [])
  for (const s of PANEL) assert.match(t(s) === s ? tStatus(s) : t(s), /[؀-ۿ]/, s)
})

test('templates fill their values in Arabic and stay as before in English', () => {
  setLang('ar')
  assert.match(tf('{n} days', { n: 30 }), /30/)
  assert.match(tf('{n} days', { n: 30 }), /يوم/)
  assert.match(tf('Total ({n} rows)', { n: 12 }), /الإجمالي/)
  setLang('en')
  assert.equal(tf('{n} days', { n: 30 }), '30 days')
  assert.equal(tf('Total ({n} rows)', { n: 12 }), 'Total (12 rows)')
  assert.equal(t('Deliver without an order'), 'Deliver without an order')
})

// UAT: a phone number and "30 days" printed reversed inside Arabic text.
test('values inside a translated sentence keep their own direction in Arabic only', () => {
  setLang('ar')
  assert.equal(tf('{n} days', { n: 30 }), '⁨30⁩ يوماً')
  assert.equal(iso('+971 50 123 4567'), '⁨+971 50 123 4567⁩')
  assert.equal(isoLtr('+971 50 123 4567'), '⁦+971 50 123 4567⁩')
  assert.equal(tf('{amount} due', { amount: 'AED 1,250.00' }), 'مستحق ⁨AED 1,250.00⁩')
  const parts = tfParts<string | object>('{n} days', { n: '7' })
  assert.equal(parts[0], '⁨7⁩')
  setLang('en')
  assert.equal(iso('+971 50 123 4567'), '+971 50 123 4567')
  assert.equal(tf('{amount} due', { amount: 'AED 1,250.00' }), 'AED 1,250.00 due')
  assert.deepEqual(tfParts<string>('{n} days', { n: '7' }), ['7', ' days'])
})
