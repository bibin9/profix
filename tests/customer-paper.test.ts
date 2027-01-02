// 25 Dec: the page every customer document and statement uses, and the settings a company keeps for it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { DEFAULT_PAPER, PAPER_LOOKS, ageingProblem, ageingRows, inkOn, paperBody, paperHtml, paperSettings } from '../src/lib/customerPaper'
import { docPaper, docHtml, statementHtml } from '../src/lib/printDoc'
import { documentMissing } from '../src/lib/partyRules'
import { paperSlices } from '../src/lib/docPdf'

const doc = (d = seedData()) => ({ kind: 'tax-invoice' as const, no: 'INV-9', date: '2026-12-25', customerId: d.customers[0].id, lines: [{ sku: d.items[0].sku, qty: 2.5, price: 10 }, { sku: 'Site visit <b>', qty: 1, price: 99 }], meta: [] as [string, string][] })

test('ageing periods: each document falls in one, on the last day of a period and the day after', () => {
  const docs = [-3, 0, 1, 30, 31, 60, 61, 90, 91, 400].map(days => ({ days, amount: 10 }))
  assert.deepEqual(ageingRows(docs, [30, 60, 90]).map(r => [r.label, r.amount]), [['Not due', 20], ['1–30 days', 20], ['31–60 days', 20], ['61–90 days', 20], ['Over 90 days', 20]])
  assert.deepEqual(ageingRows(docs, [15, 45]).map(r => [r.label, r.amount]), [['Not due', 20], ['1–15 days', 10], ['16–45 days', 20], ['Over 45 days', 50]])
  assert.deepEqual(ageingRows(docs, [30, 60, 90, 120]).length, 6)
  assert.deepEqual(ageingRows([], [30]).map(r => r.amount), [0, 0, 0])
})
test('ageing periods must be whole days going up, one to ten of them', () => {
  for (const ok of [[30, 60, 90], [15], [15, 30, 45, 60, 90], [30, 60, 90, 120, 180, 365], [1, 2, 3, 4, 5, 6, 7, 8, 9, 3650]]) assert.equal(ageingProblem(ok), '')
  for (const bad of [[], [30, 30], [60, 30], [0, 30], [10.5], [NaN, 30], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], [30, 3651]]) assert.ok(ageingProblem(bad), String(bad))
})
test('saved settings that are damaged or from an older version fall back to the standard', () => {
  assert.deepEqual(paperSettings(undefined).look, 'cards')
  assert.deepEqual(paperSettings({ look: 'nope', accent: 'red;}', ageing: [9, 3] } as never), { ...DEFAULT_PAPER })
  assert.deepEqual(paperSettings({ ageing: [15, 30] } as never).ageing, [15, 30])
})
test('text on the chosen colour stays readable', () => { assert.equal(inkOn('#0f5c63'), '#ffffff'); assert.notEqual(inkOn('#ffe88a'), '#ffffff') })
test('a customer document names the contact person, phone, email, address and TRN, in every look', () => {
  const d = seedData(), c = d.customers[0]
  for (const [look] of PAPER_LOOKS) {
    const h = paperHtml(docPaper(d, doc(d)), { ...DEFAULT_PAPER, look })
    for (const x of [c.name, c.contact, c.phone, c.email, c.address!, c.trn]) assert.ok(h.includes(x), `${look}: ${x}`)
    assert.ok(h.includes('Site visit &lt;b&gt;'), 'typed text is not read as HTML')
    // the software's name is only in the footer
    assert.ok(h.indexOf('PROfixs') > h.indexOf('pp-thanks foot'))
  }
})
test('hiding a part or a column takes it off the page; test ids are only on the preview', () => {
  const d = seedData(), p = docPaper(d, doc(d))
  assert.ok(paperBody(p, DEFAULT_PAPER).includes('Amount in words'))
  assert.ok(!paperBody(p, { ...DEFAULT_PAPER, hide: ['words'] }).includes('Amount in words'))
  assert.ok(!paperBody(p, { ...DEFAULT_PAPER, hideCols: ['tax-invoice:no'] }).includes('<th>#</th>'))
  assert.ok(!paperBody(p, { ...DEFAULT_PAPER, arabic: false }).includes('dir="rtl"'))
  assert.ok(!docHtml(d, doc(d)).includes('data-testid')); assert.ok(paperBody(p, DEFAULT_PAPER, true).includes('data-testid="paper-total"'))
})
test('the company design is the one its documents and statements use', () => {
  const d = seedData(); d.company.paper = { ...DEFAULT_PAPER, look: 'plain', ageing: [15, 45] }
  assert.ok(docHtml(d, doc(d)).includes('class="pp plain"'))
  assert.ok(statementHtml(d, 'customer', d.customers[0].id, '2026-01-01', '2026-12-31').includes('16–45 days'))
})
test('PDF pages: a break falls between rows, a page starting inside a table repeats its heading, and nothing is lost', () => {
  const rows = Array.from({ length: 60 }, (_, i) => 130 + i * 40), total = 2700
  const s = paperSlices([...rows, total], total, [{ head: [100, 130], end: 2530 }], 1000, 950)
  assert.equal(s[0].from, 0); assert.equal(s[s.length - 1].to, total)
  for (const [i, x] of s.entries()) { if (i) assert.equal(x.from, s[i - 1].to); assert.ok(x.to - x.from + (x.head ? 30 : 0) <= (i ? 950 : 1000)); if (x.to !== total) assert.ok(rows.includes(x.to)) }
  assert.ok(!s[0].head && s[1].head)
  assert.equal(paperSlices([300], 400, []).length, 1)
})
test('every sample customer that has sales is complete, so its documents can go out', () => {
  const d = seedData(), sold = new Set([...d.invoices, ...d.salesOrders].map(x => x.customerId))
  assert.deepEqual(d.customers.filter(c => sold.has(c.id)).flatMap(c => documentMissing(c).map(m => `${c.name}: ${m.label}`)), [])
})
