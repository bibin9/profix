/* One page per customer, supplier and item (client, 25 Dec): every link opens it, Recent lists the record once, and the page
   holds the whole master, with phone, email, address and salesman right under the name. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { onePage } from '../src/lib/recordPage'
import { loadRecent } from '../src/components/Recent'
import { ls } from '../src/lib/tenants'
import { AR } from '../src/lib/i18n'

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const page = src('src/drawers/Profile.tsx'), docs = src('src/drawers/Docs.tsx'), drawers = src('src/drawers/Drawers.tsx')

test('a link to a profile opens the one page; every other panel is left as it is', () => {
  assert.deepEqual(onePage({ kind: 'profile', of: { type: 'customers', id: 'c1' } }), { kind: 'party', type: 'customers', id: 'c1' })
  assert.deepEqual(onePage({ kind: 'profile', of: { type: 'suppliers', id: 's1' } }), { kind: 'party', type: 'suppliers', id: 's1' })
  assert.deepEqual(onePage({ kind: 'profile', of: { type: 'items', id: 'LED-12' } }), { kind: 'item', sku: 'LED-12' })
  const kept = { kind: 'profile', of: { type: 'items', id: 'LED-12' }, keep: true } as Parameters<typeof onePage>[0]
  assert.deepEqual(onePage(kept), { kind: 'item', sku: 'LED-12', keep: true }, 'the document under it stays open')
  const so = { kind: 'so', id: 'so1' } as const
  assert.equal(onePage(so), so)
  assert.match(src('src/lib/store.tsx'), /const d = onePage\(spec\)/)
})

test('there is no second page and no button to one', () => {
  for (const f of ['src/drawers/Profile.tsx', 'src/drawers/Docs.tsx', 'src/drawers/Masters.tsx', 'src/drawers/Drawers.tsx']) assert.doesNotMatch(src(f), /party-profile|item-profile|PartyView|ProfileView/, f)
  assert.match(drawers, /case 'party': return <PartyPage /)
  assert.match(drawers, /case 'profile': return d\.of\.type === 'items' \? <ItemDrawer [^:]+: <PartyPage /)
})

test('Recent kept from before lists a record once, newest first, under its plain kind', () => {
  const e = (spec: unknown, type: string, at: string) => ({ spec, title: 'Gulf Spark', type, at })
  ls.set('qanat.recent.u9', JSON.stringify([e({ kind: 'profile', of: { type: 'customers', id: 'c1' } }, 'Customer profile', '3'), e({ kind: 'so', id: 'x' }, 'Sales order', '2'), e({ kind: 'party', type: 'customers', id: 'c1' }, 'Customer', '1')]))
  const got = loadRecent('u9')
  assert.deepEqual(got.map(x => [x.type, x.at]), [['Customer', '3'], ['Sales order', '2']])
  assert.deepEqual(got[0]!.spec, { kind: 'party', type: 'customers', id: 'c1' })
})

test('phone, email, contact person, salesman, TRN and address are under the name', () => {
  assert.match(page, /head=\{<ContactStrip /)
  for (const id of ['contact-phone', 'contact-email', 'contact-person', 'contact-salesman', 'contact-trn', 'contact-address']) assert.ok(page.includes(`'${id}'`), id)
  for (const k of ['address', 'address2', 'area', 'state', 'poBox', 'postalCode', 'country']) assert.match(src('src/drawers/PartyDetails.tsx'), new RegExp(`p\\.${k}\\b`), k) // the address line, shared with the documents
  assert.match(page, /side === 'customers' && \(salesmanOf\(d, p\) \|\| !p\.salesmanId\) \? \[\['Salesman'/, 'a supplier has no salesman')
})

test('the page holds every field of the customer and supplier master, and a customer\'s bank details stay off it', () => {
  for (const k of ['legalName', 'partyType', 'category', 'customerType', 'slab', 'costCentre', 'salesRep', 'vatStatus', 'ctNo', 'tradeLicenceNo', 'tradeLicenceExpiry', 'freeZoneNo', 'foreignTaxNo', 'idNo', 'tin', 'peppolId', 'dln', 'din', 'agencyId',
    'agencyName', 'legalAgencyId', 'creditDays', 'paymentTermsId', 'creditLimit', 'currency', 'defaultDiscount', 'fields', 'bankName', 'iban', 'swift'].filter(k => k !== 'vatStatus')) assert.match(page, new RegExp(`p\\.${k}\\b`), k)
  assert.match(page, /vatStatusOf\(p\)/)
  assert.match(page, /const bank: .* = !cust && /)
  assert.match(page, /mayEdit && p\.idNo/, 'an ID or passport number is for those who keep the record')
})

test('the item page holds every field of the item master', () => {
  const facts = docs.slice(docs.indexOf('function itemFacts'), docs.indexOf('export function ItemDrawer'))
  for (const k of ['sku', 'name', 'description', 'kind', 'brand', 'variantOf', 'division', 'department', 'itemType', 'color', 'finish', 'size', 'costCentre', 'fields', 'barcode', 'partNumber', 'oldCode', 'hsCode', 'origin', 'taxCode', 'price', 'minPrice', 'uom',
    'buyUom', 'sellUom', 'reorderLevel', 'bin', 'batchTracked', 'hasExpiry', 'shelfLifeDays', 'serialTracked']) assert.match(facts, new RegExp(`it\\.${k}\\b`), k)
})

test('every action of a customer or supplier is in the bottom bar, once (client, 25 Dec: "keep buttons down")', () => {
  const foot = page.slice(page.indexOf('footer={<Actions>')), strip = (s: string) => s.slice(0, s.indexOf('</Actions>'))
  assert.match(strip(foot), /<PartyStart type=\{type\}/)
  assert.equal(page.split('<PartyStart ').length, 2, 'the document buttons are drawn once')
  assert.doesNotMatch(src('src/drawers/Party360.tsx'), /p360-add-(act|contact|deal)/, 'the 360 card has no copies')
  assert.match(page, /latestFacts\(/); assert.match(docs, /item-head-backorder/)
})

test('the new words have Arabic', () => {
  for (const k of ['Tax and licence', 'Terms and pricing', 'Deals and contacts', 'Contact person', 'Salesman', '{amount} available', 'Codes and tax', 'Prices and units', 'Stock rules', 'Movements', 'Not set']) assert.ok(AR[k], k)
})
