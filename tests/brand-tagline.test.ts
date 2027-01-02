// 23 Dec: the PROfixs tagline ends every printed footer that says "Prepared in PROfixs", from one place (src/lib/brand.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { seedData } from '../src/lib/seed'
import { PRINT_TAGLINE, tagline } from '../src/lib/brand'
import { docHtml, packageSlipHtml, statementHtml } from '../src/lib/printDoc'
import { purchaseOrderHtml } from '../src/lib/purchasePrint'
import { editionSheetHtml } from '../src/lib/editions'

const count = (s: string, x: string) => s.split(x).length - 1

test('the wording, in English and Arabic', () => {
  assert.equal(tagline(), 'Your business, professionally fixed.')
  assert.equal(tagline('ar'), 'أعمالك، مُنجزة باحتراف.')
})

test('each printed document carries it once, in the footer, named as PROfixs\'', () => {
  const d = seedData(), c = d.customers[0], lines = [{ sku: d.items[0].sku, qty: 2, price: 10 }]
  const pages = (['tax-invoice', 'credit-note', 'quotation', 'delivery-note', 'enquiry'] as const).map(kind => docHtml(d, { kind, no: 'X-1', date: '2026-12-23', customerId: c.id, lines, meta: [] } as never))
  pages.push(statementHtml(d, 'customer', c.id, '2026-01-01', '2026-12-31'), statementHtml(d, 'supplier', d.suppliers[0].id, '2026-01-01', '2026-12-31'), purchaseOrderHtml(d, d.pos[0]),
    packageSlipHtml(d, { no: 'PK-1', date: '2026-12-23', soId: d.salesOrders[0].id, customerId: c.id, lines, boxes: 1, weightKg: 2, dims: '', notes: '' }))
  for (const h of pages) { assert.equal(count(h, PRINT_TAGLINE), 1); assert.ok(h.indexOf(PRINT_TAGLINE) > h.search(/class="(pp-thanks )?foot"/)) }
  assert.equal(count(editionSheetHtml(), tagline()), 1)
})

test('no footer that says "Prepared in PROfixs" is left without it', () => {
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
  const feet = walk('src').flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => /class="foot">.*Prepared in PROfixs/.test(l)).map(l => [f, l]))
  // the customer documents share one footer (lib/customerPaper.ts), checked in the test above
  // since 31 Dec the registers, payables and category reports print on the reports' one page (explorer/paper.ts) instead of a page each
  assert.ok(feet.some(([f]) => f.endsWith('explorer/paper.ts')))
  assert.ok(feet.length >= 3, String(feet.length))
  for (const [f, l] of feet) assert.ok(l.includes('${PRINT_TAGLINE}</div>'), f)
})
