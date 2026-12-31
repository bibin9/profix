// 31 Dec (client): the items' pictures on quotations and sales orders, in a part of their own and never in the item lines.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { paperBody, paperSettings } from '../src/lib/customerPaper'
import { ALL_KINDS, PRESETS, newTemplate, readLayout, removeBlock, withTemplate } from '../src/lib/paperTemplate'
import { companyPaper } from '../src/lib/paperView'
import { samplePaper } from '../src/lib/samplePaper'
import { docPaper } from '../src/lib/printDoc'

const figures = (html: string) => html.match(/<figcaption>.*?<\/figcaption>/g)?.map(x => x.replace(/<[^>]+>/g, '')) ?? []
const table = (html: string) => html.slice(html.indexOf('<table'), html.lastIndexOf('</table>'))
const quote = (skus: string[], pics: Record<string, { pictureId?: string; familyPictureId?: string }>, kind: 'quotation' | 'tax-invoice' = 'quotation') => {
  const d = seedData(); for (const [i, p] of Object.entries(pics)) Object.assign(d.items[Number(i)], p)
  return { d, p: docPaper(d, { kind, no: 'QT-1', date: '2026-12-31', customerId: d.customers[0].id, meta: [], lines: skus.map(i => ({ sku: d.items[Number(i)].sku, qty: 2.5, price: 10 })) }) }
}

test('quotations and sales orders print the pictures above the signatures, not in the lines; other documents only when chosen', () => {
  const d = seedData(), std = companyPaper(d.company)
  for (const kind of ALL_KINDS) {
    const p = samplePaper(d, kind), off = paperBody(p, std), on = paperBody(p, { ...std, pictures: [kind] })
    assert.equal(off.includes('pp-pics'), kind === 'quotation' || kind === 'sales-order', kind)
    assert.equal(on.includes('pp-pics'), p.rows.some(r => r.pic), kind)
    if (on.includes('<table')) assert.ok(!table(on).includes('<img'), `${kind}: nothing in the lines`)
    if (on.includes('pp-pics') && on.includes('pp-sign')) assert.ok(on.indexOf('pp-pics') < on.indexOf('pp-sign'), kind)
  }
})
test('an item is there once with its line numbers; one without a picture is left out, and with none there is no heading', () => {
  const { d, p } = quote(['0', '1', '2', '0'], { 0: { pictureId: 'a' }, 2: { familyPictureId: 'f' } }), html = paperBody(p, companyPaper(d.company))
  assert.deepEqual(figures(html).map(x => x.split('.')[0]), ['1, 4', '3'])
  assert.ok(html.includes('/api/item-pictures/a?size=thumb') && html.includes('/api/item-pictures/f?size=thumb'))
  const none = quote(['1'], {}); assert.ok(!paperBody(none.p, companyPaper(none.d.company)).includes('Item pictures'))
})
test('many pictures go five across, and each row is kept whole on its page', () => {
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, { pictureId: `p${i}` }])), { d, p } = quote(Object.keys(many), many), html = paperBody(p, companyPaper(d.company))
  assert.equal(html.match(/class="pp-pics-row"/g)?.length, 3); assert.equal(html.match(/Item pictures/g)?.length, 1)
})
test('a print template: above the signatures on each ready-made page, last without them, and it can say yes or no for itself', () => {
  const d = seedData(), std = companyPaper(d.company), q = samplePaper(d, 'quotation'), inv = samplePaper(d, 'tax-invoice')
  for (const x of PRESETS) {
    const t = { id: 't-1', ...newTemplate(x.id, x.id) }, html = paperBody(q, withTemplate(std, t))
    assert.equal(figures(html).length, 2, x.id); assert.ok(html.indexOf('pp-pics') < html.indexOf('pt-signature'), x.id)
    assert.equal(figures(paperBody(q, withTemplate(std, { ...t, layout: { ...t.layout, rows: removeBlock(t.layout.rows, 'signature') } }))).length, 2, x.id)
    assert.equal(figures(paperBody(q, withTemplate(std, { ...t, layout: { ...t.layout, pictures: false } }))).length, 0)
    assert.equal(figures(paperBody(inv, withTemplate(std, t))).length, 0)
    assert.equal(figures(paperBody(inv, withTemplate(std, { ...t, layout: { ...t.layout, pictures: true } }))).length, 2)
    assert.equal(readLayout({ ...t.layout, pictures: true }).pictures, true); assert.equal(readLayout(t.layout).pictures, undefined)
  }
})
test('a design saved before this keeps the standard: quotations and sales orders', () => {
  assert.deepEqual(paperSettings({ look: 'band' }).pictures, ['quotation', 'sales-order']); assert.deepEqual(paperSettings({ pictures: [] }).pictures, [])
})
