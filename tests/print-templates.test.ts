// 31 Dec (client): print templates. The company lays out its own documents and picks a template for each type.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { DEFAULT_PAPER, paperBody, paperHtml } from '../src/lib/customerPaper'
import { ALL_KINDS, BLOCKS, CELLS_MAX, PRESETS, addBlock, arrange, besideAbove, blocksOf, canBeside, freeOwn, nameProblem, newOrder, newTemplate, placeBlock, readLayout, removeBlock, stepBlock, swapCell, taxGaps, templateFor, usedFor, whereIs, withTemplate, type PaperTemplate, type Row } from '../src/lib/paperTemplate'
import { companyPaper, kindPaper, paperFor, viewHtml } from '../src/lib/paperView'
import { samplePaper } from '../src/lib/samplePaper'
import { purchaseOrderHtml } from '../src/lib/purchasePrint'
import { paperSlices } from '../src/lib/docPdf'
import { docHtml } from '../src/lib/printDoc'

const D = () => seedData()
const tpl = (preset: string, id = `t-${preset}`): PaperTemplate => ({ id, ...newTemplate(preset, preset) })
const shape = (rows: Row[]) => rows.map(r => r.cells.map(c => c.items.map(b => b.id).join('+')).join(' | '))
const R = (...rows: string[]): Row[] => rows.map(r => ({ cells: r.split(' | ').map(c => ({ w: 1, items: c.split('+').map(id => ({ id })) })) }))

test('every document type prints on every ready-made template, with its number, its lines and its total', () => {
  const d = D()
  for (const kind of ALL_KINDS) {
    const p = samplePaper(d, kind)
    assert.equal(p.kind, kind)
    for (const x of PRESETS) {
      const html = paperBody(p, withTemplate(companyPaper(d.company), tpl(x.id)))
      assert.ok(html.includes(`data-doc="${kind}"`) && html.includes(p.no.replace('&', '&amp;')), `${kind} on ${x.id}: number`)
      assert.ok(html.includes(p.title[0]), `${kind} on ${x.id}: title`)
      for (const t of p.totals) assert.ok(html.includes(t.value), `${kind} on ${x.id}: ${t.label}`)
      for (const r of p.rows) if (r.cells.item) assert.ok(html.includes(r.cells.item.split('\n')[0].replace(/&/g, '&amp;')), `${kind} on ${x.id}: ${r.cells.item}`)
      assert.ok(!/undefined|\[object|NaN/.test(html), `${kind} on ${x.id}`)
    }
  }
})

test('a document type without a template prints the standard design; one with a template prints on it, and the others are not touched', () => {
  const d = D(), spec = (kind: 'quotation' | 'tax-invoice') => ({ kind, no: 'X-1', date: '2026-12-31', customerId: d.customers[0].id, meta: [] as [string, string][], lines: [{ sku: d.items[0].sku, qty: 2.5, price: 10 }] })
  const before = { q: docHtml(d, spec('quotation')), i: docHtml(d, spec('tax-invoice')) }
  assert.ok(!before.q.includes('pt-row'))
  d.company.paperTemplates = [tpl('logo-right')]
  assert.deepEqual({ q: docHtml(d, spec('quotation')), i: docHtml(d, spec('tax-invoice')) }, before)
  d.company.paperUse = { quotation: 't-logo-right' }
  assert.match(docHtml(d, spec('quotation')), /data-template="t-logo-right"/)
  assert.equal(docHtml(d, spec('tax-invoice')), before.i)
  // a template that is gone falls back to the standard design
  d.company.paperTemplates = []
  assert.equal(docHtml(d, spec('quotation')), before.q)
})

test('the purchase order keeps its own page until it is given a template', () => {
  const d = D(), po = d.pos[0], was = purchaseOrderHtml(d, po)
  assert.ok(!was.includes('pt-row'))
  d.company.paperTemplates = [tpl('boxed')]; d.company.paperUse = { 'purchase-order': 't-boxed' }
  const now = purchaseOrderHtml(d, po)
  assert.match(now, /data-doc="purchase-order" data-template="t-boxed"/)
  for (const x of was.match(/AED [\d,]+\.\d\d/g) ?? []) assert.ok(now.includes(x), x)
})

test('fields, columns, labels, order, widths and own text are followed', () => {
  const d = D(), p = samplePaper(d, 'tax-invoice'), t = tpl('logo-left')
  const base = paperBody(p, withTemplate(DEFAULT_PAPER, t))
  t.layout = { ...t.layout, off: ['party:email', 'facts:Salesman', 'company:phone'], offCols: ['rate', 'code'], labels: { 'title:tax-invoice': 'TAX INVOICE / VAT', 'col:qty': 'Quantity', 'facts:Due date': 'Pay by', 'party:label': 'Sold to' }, widths: { qty: 33 },
    order: { cols: ['item', 'total', 'qty'], facts: ['Due date', 'Date'] }, texts: { text1: 'Invoice {Number} for {Customer}, total {Total}. {Nothing} <b>x</b>' }, rows: addBlock(t.layout.rows, 'text1') }
  const html = paperBody(p, withTemplate(DEFAULT_PAPER, t))
  assert.ok(base.includes(p.party.email) && !html.includes(p.party.email))
  assert.ok(base.includes('Sample Salesman') && !html.includes('Sample Salesman'))
  // the law asks for the rate on a tax invoice, so it stays there; any other document loses it
  const quote = paperBody(samplePaper(d, 'quotation'), withTemplate(DEFAULT_PAPER, t))
  assert.ok(html.includes('>VAT rate') && !quote.includes('>VAT rate') && !html.includes('data-print="code"') && base.includes('data-print="code"'))
  assert.ok(html.includes('TAX INVOICE / VAT') && html.includes('width:33mm">Quantity') && html.includes('Pay by') && html.includes('Sold to'))
  assert.ok(html.indexOf('Pay by') < html.indexOf('<dt>Date'))
  assert.ok(html.includes(`Invoice INV-0001 for ${p.party.name}, total ${p.totals.find(x => x.strong)!.value}.`))
  assert.ok(!html.includes('<b>x</b>'), 'typed HTML is shown as text')
  // the label chosen for the invoice's title does not change another document
  assert.ok(paperBody(samplePaper(d, 'quotation'), withTemplate(DEFAULT_PAPER, t)).includes('Quotation'))
})

test('a customer whose name holds HTML cannot put it on the page through a text field', () => {
  const p = samplePaper(D(), 'quotation'), t = tpl('logo-left')
  p.party = { ...p.party, name: '<img src=x onerror=alert(1)>' }
  t.layout = { ...t.layout, rows: addBlock(t.layout.rows, 'text1'), texts: { text1: 'For {Customer}' }, labels: { 'col:qty': '<script>' } }
  const html = paperHtml(p, withTemplate(DEFAULT_PAPER, t))
  assert.ok(!html.includes('<img src=x') && !html.includes('<script>'))
})

test('blocks move beside, above and below each other, and the page stays whole', () => {
  const rows = R('logo+company | title+number', 'party | facts', 'lines', 'totals')
  assert.deepEqual(shape(placeBlock(rows, 'logo', 'title', 'right')), ['company | title+number | logo', 'party | facts', 'lines', 'totals'])
  assert.deepEqual(shape(placeBlock(rows, 'logo', 'title', 'above')), ['company | logo+title+number', 'party | facts', 'lines', 'totals'])
  assert.deepEqual(shape(placeBlock(rows, 'totals', 'party', 'row-above')), ['logo+company | title+number', 'totals', 'party | facts', 'lines'])
  assert.deepEqual(shape(placeBlock(rows, 'totals', 'lines', 'right')), ['logo+company | title+number', 'party | facts', 'lines', 'totals'], 'nothing goes beside the items table')
  assert.deepEqual(shape(placeBlock(rows, 'lines', 'party', 'left')), ['logo+company | title+number', 'lines', 'party | facts', 'totals'], 'the items table keeps a row to itself')
  assert.deepEqual(shape(stepBlock(rows, 'facts', -1)), ['logo+company | title+number', 'facts', 'party', 'lines', 'totals'])
  assert.deepEqual(shape(stepBlock(rows, 'lines', 1)), ['logo+company | title+number', 'party | facts', 'totals', 'lines'])
  assert.deepEqual(shape(swapCell(rows, 'party', 1)), ['logo+company | title+number', 'facts | party', 'lines', 'totals'])
  assert.equal(canBeside(rows, 'totals'), false)
  const two = R('party', 'facts', 'lines')
  assert.deepEqual(shape(besideAbove(two, 'facts')), ['party | facts', 'lines'])
  assert.deepEqual(removeBlock(rows, 'lines'), rows)
  assert.deepEqual(shape(removeBlock(rows, 'party')), ['logo+company | title+number', 'facts', 'lines', 'totals'])
  // whatever is done, no block is lost or doubled, and no row holds more than four columns
  let r = rows, seed = 7
  const all = blocksOf(rows).sort(), next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  for (let i = 0; i < 600; i++) {
    const a = all[next(all.length)], b = all[next(all.length)], how = next(4)
    r = how === 0 ? stepBlock(r, a, next(2) ? 1 : -1) : how === 1 ? swapCell(r, a, next(2) ? 1 : -1) : how === 2 && canBeside(r, a) ? besideAbove(r, a) : placeBlock(r, a, b, (['above', 'below', 'left', 'right', 'row-above', 'row-below'] as const)[next(6)])
    assert.deepEqual(blocksOf(r).sort(), all)
    assert.ok(r.every(x => x.cells.length > 0 && x.cells.length <= CELLS_MAX && x.cells.every(c => c.items.length)))
    assert.deepEqual(whereIs(r, 'lines')!.row.cells.flatMap(c => c.items).length, 1)
  }
})

test('a new block has a place, own text and lines have six each, and a damaged page still has its items table', () => {
  let rows = R('title', 'lines', 'signature')
  assert.deepEqual(shape(addBlock(rows, 'logo')), ['logo', 'title', 'lines', 'signature'])
  assert.deepEqual(shape(addBlock(rows, 'bank')), ['title', 'lines', 'bank', 'signature'])
  for (let i = 1; i <= 6; i++) { assert.equal(freeOwn(rows, 'text'), `text${i}`); rows = addBlock(rows, `text${i}`) }
  assert.equal(freeOwn(rows, 'text'), undefined)
  const l = readLayout({ size: 9999, font: 'comic' as never, rows: [{ cells: [{ w: 1, items: [{ id: 'title' }, { id: 'title' }, { id: 'bad' }] }] }] })
  assert.deepEqual(shape(l.rows), ['title', 'lines']); assert.equal(l.size, 130); assert.equal(l.font, 'plex')
  assert.deepEqual(shape(readLayout(undefined).rows), ['lines'])
  for (const p of PRESETS) assert.deepEqual(blocksOf(p.layout().rows).filter(b => !b.startsWith('line') || b === 'lines').filter(b => !BLOCKS.some(([k]) => k === b)), [])
})

test('a tax invoice that lost something the law asks for is told so; a quotation is not', () => {
  const l = PRESETS[0].layout()
  assert.deepEqual(taxGaps(l, ['tax-invoice']), [])
  const less = { ...l, off: ['party:trn', 'company:trn'], rows: removeBlock(l.rows, 'number'), labels: { 'title:tax-invoice': 'Bill' } }
  const said = taxGaps(less, ['tax-invoice']).join()
  for (const w of ['your TRN', 'document number', 'Tax Invoice', "customer's name"]) assert.ok(said.includes(w), w)
  assert.deepEqual(taxGaps(less, ['quotation']), [])
  assert.deepEqual(taxGaps(PRESETS.find(p => p.id === 'printed')!.layout(), ['tax-invoice']), [], 'printed paper carries the company itself')
})

test('order, names and use', () => {
  assert.deepEqual(arrange(['a', 'b', 'c', 'd'], ['d', 'b'], x => x), ['a', 'd', 'c', 'b'])
  assert.deepEqual(newOrder(['b', 'a'], ['a', 'z', 'b']), ['b', 'a', 'z'])
  assert.ok(nameProblem(' ', [])); assert.ok(nameProblem('Invoice', [{ name: 'invoice ' }])); assert.equal(nameProblem('Quote', [{ name: 'invoice' }]), '')
  const c = { paperTemplates: [tpl('band')], paperUse: { quotation: 't-band', 'tax-invoice': 't-band', gone: 't-band' } }
  assert.deepEqual(usedFor(c, 't-band'), ['quotation', 'tax-invoice'])
  assert.equal(templateFor(c, 'receipt'), undefined)
})

test("ageing periods stay the company's own, and a period chosen for one statement stays with it", () => {
  const d = D()
  d.company.paperTemplates = [tpl('centre')]; d.company.paperUse = { statement: 't-centre' }
  d.company.paper = { ...companyPaper(d.company), ageing: [15, 45] }
  assert.deepEqual(kindPaper(d.company, 'statement').ageing, [15, 45])
  const v = { file: 'x', make: (x: typeof d, s: { ageing: number[] }) => samplePaper(x, 'statement', s.ageing), ageing: [10] }
  assert.deepEqual(paperFor(d.company, v, d).ageing, [10])
  assert.match(viewHtml(d, v), /Over 10 days/)
})

test('the blank edge under the last block does not take a page of its own', () => {
  assert.deepEqual(paperSlices([400, 1050], 1058, [], 1055), [{ from: 0, to: 1050 }])
  // a block that does not fit still goes to the next page, and so does anything taller than the edge
  assert.deepEqual(paperSlices([600, 1070], 1078, [], 1055), [{ from: 0, to: 600 }, { from: 600, to: 1078 }])
  assert.deepEqual(paperSlices([600, 1050], 1090, [], 1055), [{ from: 0, to: 1050 }, { from: 1050, to: 1090 }])
})
