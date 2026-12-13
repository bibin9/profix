import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultVatStatus, followCurrency, foreignTaxLabel, partyMissing, partyProblems, phoneWarning, trnProblem, vatStatusOf, vatTreatmentFor } from '../src/lib/partyRules'
import type { Party } from '../src/lib/types'

// customer and supplier master, round 3 (13 Dec): the VAT status decides what must be filled in
const p = (x: Partial<Party>): Partial<Party> => ({ name: 'Gulf Tide LLC', contact: '', phone: '0501234567', email: '', city: 'Dubai', trn: '', creditDays: 30, ...x })
const labels = (x: Partial<Party>, kind: 'customers' | 'suppliers' = 'customers') => partyMissing(x, kind).map(m => m.label)

test('a record saved before the VAT status gets one from what it already has', () => {
  assert.equal(vatStatusOf(p({ trn: '100987654300003' })), 'registered')
  assert.equal(vatStatusOf(p({ country: 'IN' })), 'outside')
  assert.equal(vatStatusOf(p({ vatTreatment: 'zero' })), 'outside', 'an export customer saved on the UAE')
  assert.equal(vatStatusOf(p({ vatTreatment: 'overseas' })), 'outside')
  assert.equal(vatStatusOf(p({ partyZone: 'designated_zone', trn: '100987654300003' })), 'designated_zone')
  assert.equal(vatStatusOf(p({ partyType: 'individual' })), 'unregistered')
  assert.equal(vatStatusOf(p({})), 'registered', 'a UAE company with no TRN must now give one')
  assert.equal(vatStatusOf(p({ vatStatus: 'unregistered', trn: '' })), 'unregistered', 'a saved status wins')
  assert.equal(defaultVatStatus({ country: 'AE', partyType: 'individual' }), 'unregistered')
  assert.equal(defaultVatStatus({ country: 'SA' }), 'outside')
})

test('the VAT treatment follows the status: zero-rated export customer, reverse-charge overseas supplier', () => {
  assert.equal(vatTreatmentFor('outside', 'customers'), 'zero')
  assert.equal(vatTreatmentFor('outside', 'suppliers'), 'overseas')
  for (const s of ['registered', 'unregistered', 'designated_zone'] as const) assert.equal(vatTreatmentFor(s, 'suppliers'), 'standard')
})

test('UAE VAT registered: TRN, address line 1 and emirate are required', () => {
  assert.deepEqual(labels(p({ vatStatus: 'registered' })), ['TRN', 'Address line 1', 'Emirate'])
  assert.deepEqual(labels(p({ vatStatus: 'registered', trn: '100987654300003', address: 'Bay Square 4', state: 'Dubai' })), [])
  // the same for suppliers
  assert.deepEqual(labels(p({ vatStatus: 'registered' }), 'suppliers'), ['TRN', 'Address line 1', 'Emirate'])
})

test('designated zone also needs the free zone number', () => {
  assert.deepEqual(labels(p({ vatStatus: 'designated_zone', trn: '100987654300003', address: 'JAFZA', state: 'Dubai' })), ['Free Zone Number'])
})

test('UAE not registered: a company gives its trade licence, an individual nothing extra; a TRN is refused', () => {
  assert.deepEqual(labels(p({ vatStatus: 'unregistered' })), ['Trade licence number'])
  assert.deepEqual(labels(p({ vatStatus: 'unregistered', partyType: 'individual', title: 'Mr', firstName: 'Ahmed' })), [])
  assert.match(partyProblems(p({ vatStatus: 'unregistered', trn: '100987654300003' }))[0] ?? '', /has no TRN/)
})

test('outside the UAE: address and city only, every UAE tax field optional; a UAE country is refused', () => {
  assert.deepEqual(labels(p({ vatStatus: 'outside', country: 'IN' })), ['Address line 1'])
  assert.deepEqual(labels(p({ vatStatus: 'outside', country: 'IN', address: 'MG Road 12' })), [])
  assert.deepEqual(labels(p({ vatStatus: 'outside', country: 'AE', address: 'x' })), ['Country'])
})

test('an individual needs a title and a first name; everyone needs a phone and a city', () => {
  assert.deepEqual(labels(p({ partyType: 'individual', vatStatus: 'unregistered', phone: '', city: '' })), ['Title', 'First name', 'Phone', 'City'])
  assert.deepEqual(labels(p({ name: '', vatStatus: 'unregistered', tradeLicenceNo: 'TL-1' })), ['Company name'])
})

test('TRN, email and phone checks', () => {
  assert.equal(trnProblem(''), '')
  assert.equal(trnProblem('100 987 654 300 003'), '')
  assert.match(trnProblem('200987654300003'), /starting with 1/)
  assert.match(trnProblem('10098765430000'), /15 digits/)
  assert.match(partyProblems(p({ vatStatus: 'registered', trn: '12345', email: 'x' })).join(' '), /TRN.*email/)
  assert.equal(phoneWarning('050 123 4567', '+971'), '')
  assert.equal(phoneWarning('04 123 4567', '+971'), '')
  assert.match(phoneWarning('05012345', '+971'), /9 digits/)
  assert.equal(phoneWarning('98450 12345', '+91'), '', 'other countries are not checked for length')
  assert.match(phoneWarning('050-CALL-NOW', '+971'), /digits only/)
})

test('the country suggests the currency on a new party, and a currency chosen by hand stays', () => {
  const offered = ['USD', 'SAR', 'INR', 'EUR']
  assert.equal(followCurrency(undefined, 'AE', 'SA', offered), 'SAR')
  assert.equal(followCurrency('SAR', 'SA', 'IN', offered), 'INR')
  assert.equal(followCurrency('INR', 'IN', 'AE', offered), '')
  assert.equal(followCurrency('USD', 'AE', 'IN', offered), 'USD', 'chosen by hand')
  assert.equal(followCurrency(undefined, 'AE', 'KR', offered), '', 'no currency on offer for it: stays AED')
  assert.equal(foreignTaxLabel('IN'), 'GSTIN')
  assert.equal(foreignTaxLabel('ZZ'), 'Tax number')
})
