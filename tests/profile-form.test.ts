import { test } from 'node:test'
import assert from 'node:assert/strict'
import { profileChanges, PROFILE_FIELDS } from '../src/lib/profileForm'

const saved = { name: 'Marwa Coast Trading', legalName: 'Marwa Coast Trading LLC', trn: '100000000000003', phone: '', email: 'a@b.ae', fiscalYearStart: '01-01', address: 'Deira', docFooter: '' }

test('nothing changed: no Save bar at the foot', () => {
  assert.deepEqual(profileChanges(saved, { ...saved }), [])
  // a blank field and a missing one are the same
  assert.deepEqual(profileChanges(saved, { ...saved, printBank: '', logo: undefined }), [])
})

test('each edited field is counted once, and putting it back clears it', () => {
  assert.deepEqual(profileChanges(saved, { ...saved, name: 'Marwa Coast', printNotes: 'Net 30' }), ['name', 'printNotes'])
  assert.deepEqual(profileChanges(saved, { ...saved, logo: 'data:image/png;base64,x' }), ['logo'])
  assert.deepEqual(profileChanges(saved, { ...saved, name: 'Marwa Coast Trading' }), [])
})

test('theme and other fields that save on their own are not form changes', () => {
  assert.ok(!(PROFILE_FIELDS as readonly string[]).includes('theme'))
  assert.deepEqual(profileChanges(saved, { ...saved, theme: 'dark' } as typeof saved), [])
})
