import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultVatStatus, followCurrency, foreignTaxLabel, documentMissing, partyMissing, partyProblems, phoneWarning, trnProblem, vatStatusOf, vatTreatmentFor } from '../src/lib/partyRules'
import type { Party } from '../src/lib/types'

// customer and supplier master, round 3 (13 Dec): the VAT status decides what must be filled in
const p = (x: Partial<Party>): Partial<Party> => ({ tradeLicenceExpiry: '2028-06-30', name: 'Gulf Tide LLC', contact: 'Rana Haddad', phone: '0501234567', email: 'rana@gulftide.example', address: 'Bay Square 4', city: 'Dubai', trn: '', creditDays: 30, ...x })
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
  assert.deepEqual(labels(p({ vatStatus: 'registered', address: '' })), ['TRN', 'Address line 1', 'Emirate'])
  assert.deepEqual(labels(p({ vatStatus: 'registered', trn: '100987654300003', address: 'Bay Square 4', state: 'Dubai' })), [])
  // the same for suppliers
  assert.deepEqual(labels(p({ vatStatus: 'registered', address: '' }), 'suppliers'), ['TRN', 'Address line 1', 'Emirate'])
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
  assert.deepEqual(labels(p({ vatStatus: 'outside', country: 'IN', address: '' })), ['Address line 1'])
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

// 25 Dec: a customer's documents print the contact person, phone, email and full address, so all of them are mandatory
test('a customer needs a contact person, email and address; a supplier is as before; an individual is their own contact', () => {
  const bare = p({ contact: ' ', email: '', address: '', vatStatus: 'unregistered', tradeLicenceNo: 'TL-1' })
  assert.deepEqual(labels(bare), ['Contact person', 'Email', 'Address line 1'])
  assert.deepEqual(labels(bare, 'suppliers'), [])
  assert.deepEqual(labels(p({ contact: '', partyType: 'individual', vatStatus: 'unregistered', title: 'Ms', firstName: 'Huda' })), [])
})

test('a document waits only for what it prints: not the trade licence, nor anything on the walk-in or a sister company', () => {
  const m = (x: Partial<Party>) => documentMissing(p(x)).map(f => f.label)
  assert.deepEqual(m({ vatStatus: 'unregistered' }), [])
  assert.deepEqual(m({ vatStatus: 'registered', state: 'Dubai', contact: '', phone: '' }), ['Contact person', 'Phone', 'TRN'])
  assert.deepEqual(m({ id: 'c-walkin', contact: '', phone: '', email: '', address: '' }), [])
  assert.deepEqual(m({ internal: 'co2', contact: '', email: '' }), [])
  assert.deepEqual(documentMissing(undefined), [])
})

test('26 Dec: tax details are required of companies only; an individual needs none, whatever the VAT status', () => {
  const person = { partyType: 'individual' as const, title: 'Mr', firstName: 'Ahmed', trn: '', state: '', freeZoneNo: '', tradeLicenceNo: '' }
  for (const vatStatus of ['registered', 'unregistered', 'designated_zone'] as const) {
    assert.deepEqual(labels(p({ ...person, vatStatus })), [], vatStatus)
    assert.deepEqual(partyMissing(p({ ...person, vatStatus, address: '' }), 'suppliers').map(m => m.label), [], vatStatus)
    // what a customer's documents print about a person is still needed
    assert.deepEqual(partyMissing(p({ ...person, vatStatus, address: '', email: '' }), 'customers').map(m => m.label), ['Email', 'Address line 1'], vatStatus)
  }
  assert.deepEqual(documentMissing(p({ ...person, vatStatus: 'registered', email: 'a@b.example', address: 'Villa 3' })), [])
  // a TRN they do give is still checked, and a company is asked as before
  assert.deepEqual(partyProblems(p({ ...person, vatStatus: 'registered', trn: '123' })), ['A UAE TRN is 15 digits starting with 1.'])
  assert.ok(labels(p({ vatStatus: 'registered', trn: '' })).includes('TRN'))
})

test('26 Dec: a UAE company needs its trade licence expiry, customer or supplier; a person and a company abroad do not', () => {
  const none = { tradeLicenceExpiry: undefined, trn: '100987654300003', state: 'Dubai', address: 'Bay Square 4', freeZoneNo: 'FZ-1', tradeLicenceNo: 'TL-1' }
  for (const vatStatus of ['registered', 'designated_zone', 'unregistered'] as const) for (const kind of ['customers', 'suppliers'] as const)
    assert.deepEqual(partyMissing(p({ ...none, vatStatus }), kind).map(m => [m.label, m.tab]), [['Trade licence expiry', 'tax']], `${vatStatus} ${kind}`)
  assert.deepEqual(labels(p({ ...none, vatStatus: 'outside', country: 'IN' })), [])
  assert.deepEqual(labels(p({ ...none, vatStatus: 'unregistered', partyType: 'individual', title: 'Mr', firstName: 'Ahmed' })), [])
  // it is not printed, so a document to them still goes out
  assert.deepEqual(documentMissing(p({ ...none, vatStatus: 'registered' })), [])
})
