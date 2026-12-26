import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { licenceExpiryNote, licenceExpiryState, partyMissing, partyShownName, TRN_MAX, CT_MAX } from '../src/lib/partyRules'
import { drCr } from '../src/lib/partyFinance'

// BRD v1.3 stream A: the customer and supplier form on one page (BR-73 to BR-78, BR-80 to BR-83)
test('BR-73: a company is shown as M/s once; an individual and a blank name never get it', () => {
  assert.equal(partyShownName({ name: 'Harbour Lights LLC' }), 'M/s Harbour Lights LLC')
  assert.equal(partyShownName({ name: 'Harbour Lights LLC', partyType: 'company' }), 'M/s Harbour Lights LLC')
  assert.equal(partyShownName({ name: 'M/s Harbour Lights LLC' }), 'M/s Harbour Lights LLC')
  assert.equal(partyShownName({ name: 'm/s. Harbour' }), 'm/s. Harbour')
  assert.equal(partyShownName({ name: 'Mr Ahmed Ali', partyType: 'individual' }), 'Mr Ahmed Ali')
  assert.equal(partyShownName({ name: '  ' }), '')
  assert.equal(partyShownName(undefined), '')
  // a name that only starts with the letters m/s… inside a word is still prefixed
  assert.equal(partyShownName({ name: 'M/Saeed Trading' }), 'M/s M/Saeed Trading')
})

test('BR-74 and BR-80: the TRN and CT boxes take at most 15 characters', () => {
  assert.equal(TRN_MAX, 15); assert.equal(CT_MAX, 15)
  const src = readFileSync('src/drawers/Masters.tsx', 'utf8')
  // every TRN box on the customer and supplier forms carries the limit
  const trnBoxes = src.split('\n').filter(l => /<input value=\{f\.trn\}/.test(l))
  assert.ok(trnBoxes.length >= 4)
  for (const l of trnBoxes) assert.match(l, /maxLength=\{TRN_MAX\}/)
})

test('BR-81: the licence expiry warns from 30 days before, and once past', () => {
  const on = '2026-12-15'
  assert.deepEqual(licenceExpiryState(undefined, on), { state: 'none', days: 0 })
  assert.deepEqual(licenceExpiryState('not a date', on), { state: 'none', days: 0 })
  assert.equal(licenceExpiryState('2027-02-01', on).state, 'ok')
  assert.equal(licenceExpiryState('2027-01-14', on).state, 'soon') // 30 days
  assert.equal(licenceExpiryState('2027-01-15', on).state, 'ok') // 31 days
  assert.equal(licenceExpiryState('2026-12-15', on).state, 'soon')
  assert.equal(licenceExpiryState('2026-12-14', on).state, 'expired')
  assert.equal(licenceExpiryNote('2027-01-04', on), 'The trade licence expires in 20 days.')
  assert.equal(licenceExpiryNote('2026-12-15', on), 'The trade licence expires today.')
  assert.equal(licenceExpiryNote('2026-12-16', on), 'The trade licence expires tomorrow.')
  assert.equal(licenceExpiryNote('2026-12-14', on), 'The trade licence expired yesterday.')
  assert.equal(licenceExpiryNote('2026-12-05', on), 'The trade licence expired 10 days ago.')
  assert.equal(licenceExpiryNote('2027-06-01', on), '')
})

test('BR-75 and BR-77: what is missing is counted in the segment that holds it; tax identifiers in Tax / E-Invoice', () => {
  const m = partyMissing({ name: '', phone: '', city: 'Dubai', country: 'AE', vatStatus: 'registered' }, 'customers')
  assert.deepEqual(m.map(x => [x.key, x.tab]), [['name', 'basic'], ['contact', 'basic'], ['phone', 'basic'], ['email', 'basic'], ['trn', 'tax'], ['address', 'basic'], ['state', 'basic'], ['tradeLicenceExpiry', 'tax']])
  const u = partyMissing({ name: 'X', phone: '1', city: 'Dubai', country: 'AE', vatStatus: 'unregistered' }, 'suppliers')
  assert.deepEqual(u.map(x => [x.key, x.tab]), [['tradeLicenceNo', 'tax'], ['tradeLicenceExpiry', 'tax']])
  const z = partyMissing({ name: 'X', phone: '1', city: 'Dubai', country: 'AE', vatStatus: 'designated_zone', trn: '100000000000003', address: 'a', state: 'Dubai', contact: 'Rana', email: 'rana@x.example' }, 'customers')
  assert.deepEqual(z.map(x => [x.key, x.tab]), [['freeZoneNo', 'tax'], ['tradeLicenceExpiry', 'tax']])
})

test('BR-76: "Type of party" is no longer asked on the server form; it follows the VAT status', () => {
  const src = readFileSync('src/drawers/Masters.tsx', 'utf8')
  const server = src.slice(src.indexOf('BRD v1.3 BR-75: one page with headed segments'), src.indexOf("  if (type === 'customers') return ("))
  assert.ok(server.length > 1000)
  assert.doesNotMatch(server, /data-testid="party-zone"/)
  assert.doesNotMatch(server, /role="tablist"/)
})

test('BR-82: a balance reads Dr or Cr, and a settled one neither', () => {
  assert.equal(drCr(99), 'AED 99.00 Dr')
  assert.equal(drCr(-1250.5), 'AED 1,250.50 Cr')
  assert.equal(drCr(0.001), 'AED 0.00')
})
