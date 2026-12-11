import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setLang } from '../src/lib/i18n'
import { companyDay, companyTime, companyWhen } from '../src/lib/when'

test('history times are in Dubai time in English, whatever the computer clock', () => {
  setLang('en')
  assert.equal(companyTime('2026-12-11T06:24:00Z'), '10:24')
  assert.equal(companyWhen('2026-12-11T06:24:00Z'), '11 Dec 2026, 10:24')
  assert.equal(companyWhen('2026-12-11T06:24:00Z', { year: false }), '11 Dec, 10:24')
})

test('Arabic shows the same Dubai time, with the Arabic month', () => {
  setLang('ar')
  try {
    assert.equal(companyWhen('2026-12-11T06:24:00Z'), '11 ديسمبر 2026، 10:24')
  } finally { setLang('en') }
})

test('a late UTC moment falls on the next Dubai day', () => {
  assert.equal(companyDay('2026-12-31T21:30:00Z'), '2027-01-01')
  assert.equal(companyTime('2026-12-31T21:30:00Z'), '01:30')
})
