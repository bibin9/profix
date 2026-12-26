/* 26 Dec: the expiry dates an employee needs, as the form asks for them (the server applies the same rule). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blankEmp, empDocsMissing } from '../src/lib/empform'

test('visa, Emirates ID and passport expiry are needed; a national has no visa and a mission visa comes later', () => {
  const e = blankEmp('dxb')
  assert.deepEqual(empDocsMissing(e), ['Visa', 'Emirates ID', 'Passport'])
  assert.deepEqual(empDocsMissing({ ...e, visaType: 'Own visa', eidExpiry: '2028-01-01' }), ['Visa', 'Passport'])
  assert.deepEqual(empDocsMissing({ ...e, visaType: 'National' }), ['Emirates ID', 'Passport'])
  assert.deepEqual(empDocsMissing({ ...e, visaType: 'Mission', eidExpiry: '2028-01-01', passportExpiry: '2030-01-01' }), [])
  assert.deepEqual(empDocsMissing({ ...e, visaExpiry: '2028-01-01', eidExpiry: '2028-01-01', passportExpiry: '2030-01-01' }), [])
})
