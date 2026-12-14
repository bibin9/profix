import { test } from 'node:test'
import assert from 'node:assert/strict'
import { afterMasterSave, createdSnapshot, FRESH_MS, freshCreated, listAfterCreate, markCreated, nextLine, offersAddAnother, pinFirst, subscribeCreated, withNext } from '../src/lib/masterSave'
import { setLang, tf } from '../src/lib/i18n'

// round 7 (owner): "once we created any records in master screen it should close and move to list screen saying record
// created successfully currently it's staying on same screen"

test('a new record saved from its master list closes the form onto the list', () => {
  assert.equal(afterMasterSave({}), 'list')
  assert.equal(afterMasterSave({ again: false }), 'list')
})

test('"Save and add another" keeps a blank form open for the next record', () => {
  assert.equal(afterMasterSave({ again: true }), 'again')
})

test('an edit goes back to where it was opened from (the list or the record panel)', () => {
  assert.equal(afterMasterSave({ editing: true }), 'back')
  // an edit never offers "add another", even if asked
  assert.equal(afterMasterSave({ editing: true, again: true }), 'back')
})

test('a "+ New" opened from inside a document still picks the new record on that document, unchanged', () => {
  assert.equal(afterMasterSave({ pick: 'inv-line-1' }), 'pick')
  assert.equal(afterMasterSave({ pick: 'inv-line-1', again: true }), 'pick')
  assert.equal(afterMasterSave({ pick: 'p', editing: true }), 'pick')
})

test('"Save and add another" shows only on a new record opened from a master list', () => {
  assert.equal(offersAddAnother({}), true)
  assert.equal(offersAddAnother({ editing: true }), false)
  assert.equal(offersAddAnother({ pick: 'x' }), false)
})

test('from All Masters the form goes on to that master\'s own list; elsewhere it just closes', () => {
  assert.deepEqual(listAfterCreate('items', { module: 'masters' }), { module: 'inventory', page: 'items' })
  assert.deepEqual(listAfterCreate('customers', { module: 'masters', page: 'finance' }), { module: 'crm', page: 'customers' })
  assert.deepEqual(listAfterCreate('accounts', { module: 'masters' }), { module: 'finance', page: 'accounts' })
  assert.deepEqual(listAfterCreate('locations', { module: 'masters' }), { module: 'branches', page: 'locations' })
  assert.equal(listAfterCreate('items', { module: 'inventory', page: 'items' }), null)
  assert.equal(listAfterCreate('no-such-master', { module: 'masters' }), null)
})

test('the record just created is fresh for a few seconds, then the list behaves as before', () => {
  const seen: number[] = []
  const off = subscribeCreated(() => seen.push(1))
  markCreated('C-0042', 1_000)
  off()
  assert.equal(seen.length, 1)
  assert.deepEqual(createdSnapshot(), { id: 'C-0042', at: 1_000 })
  assert.equal(freshCreated(1_000), 'C-0042')
  assert.equal(freshCreated(1_000 + FRESH_MS - 1), 'C-0042')
  assert.equal(freshCreated(1_000 + FRESH_MS + 1), null)
  assert.equal(freshCreated(5, null), null)
})

test('the new row is put first in the list; nothing else moves', () => {
  const rows = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }]
  assert.deepEqual(pinFirst(rows, 'c').map(r => r._id), ['c', 'a', 'b'])
  assert.deepEqual(pinFirst(rows, 'a').map(r => r._id), ['a', 'b', 'c'])
  assert.equal(pinFirst(rows, null), rows)
  assert.equal(pinFirst(rows, 'zz'), rows)
})

test('"Enter the next …" is said only after "Save and add another", and in Arabic too', () => {
  setLang('en')
  const msg = tf('Item {code} created.', { code: 'IT-1' })
  assert.equal(msg, 'Item IT-1 created.')
  assert.equal(withNext(msg, 'item', false), 'Item IT-1 created.')
  assert.equal(withNext(msg, 'item', true), 'Item IT-1 created. Enter the next item.')
  assert.equal(nextLine('customer'), ' Enter the next customer.')
  assert.equal(nextLine('nothing-known'), '')
  setLang('ar')
  // in Arabic the values are wrapped in direction isolates so Latin names read the right way round
  const bare = (s: string) => s.replace(/[\u2066-\u2069]/g, '')
  try {
    assert.equal(bare(tf('New customer created: {name}.', { name: 'Gulf Tide LLC' })), 'تم إنشاء عميل جديد: Gulf Tide LLC.')
    assert.equal(nextLine('item'), ' أدخل الصنف التالي.')
    assert.equal(bare(tf('Warehouse {name} created.', { name: 'Main' })), 'تم إنشاء المستودع Main.')
  } finally { setLang('en') }
})
