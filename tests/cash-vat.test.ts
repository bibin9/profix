/* Report step 11, phase A (21 Dec): the cash-payment VAT limit. The rules, every role and company are tested in
   server/tests/cash-vat-limit.test.ts; the forms, the screen, phone sizes and Arabic in e2e-server/…cash-vat.spec.ts.
   Here: the warning words, the methods and the Arabic for every string the screen shows. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang } from '../src/lib/i18n'
import { PAY_METHODS, PAY_METHOD_LABEL, warningText } from '../src/components/CashVat'
import { CASHVAT_AR } from '../src/lib/i18n-cashvat'
import { MODULES } from '../src/lib/store'

test('the ways of paying are the server\'s, each with a label', () => {
  const server = readFileSync('server/src/cashVat.ts', 'utf8')
  const ids = /METHODS = \[([^\]]+)\]/.exec(server)![1]!.split(',').map(x => x.trim().replace(/'/g, ''))
  assert.deepEqual(PAY_METHODS, ids)
  for (const m of PAY_METHODS) assert.ok(PAY_METHOD_LABEL[m])
})

test('the warnings say the amount, the VAT at risk and the date in plain words, without blame', () => {
  setLang('en')
  const w = warningText({ kind: 'over_supply', values: { value: '150000.00', vat: '7500.00', from: '2027-01-01', limit: '100000.00', measure: 'gross' } })
  assert.match(w, /^Paying AED 150,000\.00 in cash\? From .*2027 you may not be able to reclaim the AED 7,500\.00 VAT on this purchase\. Paying by bank transfer protects it\.$/)
  const near = warningText({ kind: 'near_limit_pattern', values: { count: '2', limit: '100000.00' } })
  assert.equal(near, 'Several cash purchases from this supplier are close to the AED 100,000.00 limit. The FTA may ask for payment evidence.')
  assert.match(warningText({ kind: 'rolling', level: 'p80', values: { total: '810000.00', limit: '1000000.00', headroom: '190000.00', on: '2026-09-15', dropsOn: '2026-12-15', from: '2027-01-01' } }), /190,000\.00 is left\. The oldest amount drops out on/)
})

test('every string of the screen and the forms is in Arabic', () => {
  setLang('ar')
  const src = readFileSync('src/components/CashVat.tsx', 'utf8')
  const used = new Set([...src.matchAll(/\bt[f]?\('((?:[^'\\]|\\.)*)'/g)].map(m => m[1]!.replace(/\\'/g, "'")))
  for (const k of used) assert.ok(k in CASHVAT_AR || k === 'Settings' || k === 'Save' || k === 'Close' || k === 'Cancel' || k === 'Clear' || k === 'Bill' || k === 'Supplier' || k === 'Value' || k === 'Bank' || k === 'Date' || k === 'Amount' || k === 'Document' || k === 'Pick' || k === 'VAT', `no Arabic for "${k}"`)
  assert.match(warningText({ kind: 'part_cash', values: { share: '50' } }), /نقدًا/)
  setLang('en')
})

test('Cash Purchases & VAT is a Finance screen', () => {
  assert.ok(MODULES.find(m => m.id === 'finance')!.pages.some(p => p.id === 'cash-vat'))
})

// 28 Dec: a browser test found that "How will you pay?" was kept on the form but no longer sent with the bill (lost in a
// merge with UAT's bill form), so the bill posted with no method. These two checks need no browser.
test('the bill sends how it will be paid: items and expense bills carry it to the server', async () => {
  const { itemBillOnServer, expenseBillOnServer } = await import('../src/lib/server')
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const was = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({ path: String(url), body: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(JSON.stringify({ id: 'b1', docNo: 'BILL-1' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    await itemBillOnServer({ supplierId: 's1', supplierRef: 'INV-1', wh: 'WH-DXB', date: '2027-01-05', memo: '', lines: [{ sku: 'A', qty: 1, price: 120000 }], payIntent: 'cash' })
    await expenseBillOnServer({ supplierId: 's1', supplierRef: 'INV-2', account: '6200', net: 120000, date: '2027-01-05', memo: 'Rent', payIntent: 'cash', docDisc: 0, roundOff: 0 })
    await expenseBillOnServer({ supplierId: 's1', supplierRef: 'INV-3', account: '6200', net: 500, date: '2027-01-05', memo: 'Rent', docDisc: 0, roundOff: 0 })
  } finally { globalThis.fetch = was }
  assert.deepEqual(sent.map(s => [s.path, s.body.payIntent]), [['/api/purchase-bills', 'cash'], ['/api/purchase-bills', 'cash'], ['/api/purchase-bills', undefined]])
})

test('the bill form passes "How will you pay?" to every kind of bill it posts: from an order, items and expense', () => {
  const src = readFileSync(new URL('../src/drawers/Books.tsx', import.meta.url), 'utf8')
  const post = src.slice(src.indexOf("asDraft({ docType: 'bill'"))
  const line = post.slice(0, post.indexOf('\n'))
  for (const call of ['itemBillOnServer({', 'billFromPOOnServer(po, {', 'expenseBillOnServer({']) {
    const at = line.indexOf(call)
    assert.ok(at > 0, `${call} is on the bill's Save`)
    const args = line.slice(at, line.indexOf('})', at))
    assert.match(args, /payIntent: payIntent \|\| undefined/, `${call} sends how the bill will be paid`)
  }
})

// 28 Dec browser test findings: one bill reads "1 bill", and a bill with nothing left to pay asks nothing about the rest
test('counts of bills read right for one bill, in English and Arabic', () => {
  const src = readFileSync(new URL('../src/components/CashVat.tsx', import.meta.url), 'utf8')
  for (const many of ['{n} bills need a look', '{n} bills picked', '{n} bills updated.', 'How are these {n} bills paid?']) {
    const at = src.indexOf(`tf('${many}'`)
    assert.ok(at > 0, many)
    assert.match(src.slice(Math.max(0, at - 90), at), /=== 1 \? t\('[^']+'\) : $/, `${many} has its own wording for one bill`)
  }
  for (const k of ['1 bill needs a look', '1 bill picked', '1 bill updated.', 'How is this bill paid?']) assert.ok(k in CASHVAT_AR, k)
})

test('the bill popup asks how the rest will be paid only when part is paid, and asks nothing once it is paid in full', () => {
  const src = readFileSync(new URL('../src/components/CashVat.tsx', import.meta.url), 'utf8')
  const panel = src.slice(src.indexOf('function BillPanel'), src.indexOf('function BulkSet'))
  assert.match(panel, /left > 0\.005\s*\n\s*\? <Field label=\{paidSoFar > 0\.005 \? 'How will the rest be paid\?' : 'How will it be paid\?'\}/)
  assert.match(panel, /: <Field label="How it was paid"><span data-testid="cv-bill-paid-in-full">/)
  for (const k of ['How will the rest be paid?', 'How will it be paid?', 'How it was paid', 'Paid in full, as listed below']) assert.ok(k in CASHVAT_AR, k)
})
