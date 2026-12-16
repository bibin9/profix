/* 16 Dec: spell check in description boxes. Which boxes are marked: free text yes; codes, numbers, references,
   search and pasted data no. The marking on real screens is checked in e2e-server/…spell-check.spec.ts. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wantsSpellCheck } from '../src/lib/spellCheck'

const box = (labels: string[], tag = 'input', type = '') => wantsSpellCheck({ tag, type, labels })

test('description, notes, remarks, reasons and messages are spell checked', () => {
  for (const l of ['Description', 'Notes', 'Note', 'Remarks', 'Narration', 'Reason', 'Notes and terms', 'Message', 'What for?', 'About the job',
    'Description on the entry', 'Note for the driver (optional)', 'Inspection note', 'Outcome', 'Details', 'Used for', 'Where from', 'For', 'Description (optional)'])
    assert.equal(box([l]), true, l)
  assert.equal(box(['Description'], 'textarea', undefined), true)
  assert.equal(box(['', 'Description for FC-1423-BL', 'so-inv-desc-FC-1423-BL']), true)
  assert.equal(box(['', 'Lost reason', 'quote-lost-reason']), true)
  assert.equal(box(['', '', '', 'Why not the lowest? e.g. faster delivery']), true)
  assert.equal(box(['ملاحظات']), true)
})

test('codes, numbers, references, search and pasted data are not', () => {
  for (const l of ['Item name', 'Code', 'Supplier delivery note', 'TRN', 'Email', 'Phone', 'Bank details', 'Body (JSON)', 'Rows pasted from Excel', 'Punch log', 'Search items', 'Reference'])
    assert.equal(box([l]), false, l)
  assert.equal(box(['Credit terms (days)'], 'input', 'number'), false)
  assert.equal(box(['Notes'], 'input', 'email'), false)
  assert.equal(box(['Notes'], 'input', 'date'), false)
  assert.equal(box(['Notes'], 'select'), false)
  assert.equal(wantsSpellCheck({ tag: 'textarea', readOnly: true, labels: ['Message'] }), false)
  assert.equal(box([]), false)
})

import { autoCorrect } from '../src/lib/spellCheck'
import { AUTO_CORRECT } from '../src/lib/autoCorrectWords'

const typed = (s: string, keep?: Set<string>) => autoCorrect(s, s.length, keep)?.value ?? s

test('a slip is corrected when the word is finished, keeping capitals', () => {
  assert.equal(typed('teh '), 'the ')
  assert.equal(typed('Teh '), 'The ')
  assert.equal(typed('TEH '), 'THE ')
  assert.equal(typed('Goods recieved,'), 'Goods received,')
  assert.equal(typed('Please send the qoutation.'), 'Please send the quotation.')
  assert.equal(typed('i '), 'I ')
  assert.equal(typed('so i '), 'so I ')
  assert.equal(typed('we dont '), "we don't ")
  assert.equal(typed('line one teh\n'), 'line one the\n')
  assert.equal(autoCorrect('teh cable', 4)?.value, 'the cable')
  assert.equal(autoCorrect('teh ', 4)?.caret, 4)
  assert.equal(autoCorrect('recieved ', 9)?.caret, 9)
})

test('nothing is changed in the middle of a word, codes, addresses, or a word put back', () => {
  assert.equal(autoCorrect('teh', 3), null)
  assert.equal(typed('i.'), 'i.')
  assert.equal(typed('FC-TEH '), 'FC-TEH ')
  assert.equal(typed('a@teh.com '), 'a@teh.com ')
  assert.equal(typed('x/teh '), 'x/teh ')
  assert.equal(typed('tEh '), 'tEh ')
  assert.equal(typed('the '), 'the ')
  assert.equal(typed('cable '), 'cable ')
  assert.equal(typed('teh ', new Set(['teh'])), 'teh ')
})

test('the list maps each slip to a different word, all keys lower case', () => {
  for (const [k, v] of Object.entries(AUTO_CORRECT)) {
    assert.equal(k, k.toLowerCase(), k)
    assert.notEqual(k, v, k)
  }
  assert.ok(Object.keys(AUTO_CORRECT).length > 300)
})
