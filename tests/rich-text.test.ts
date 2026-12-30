import test from 'node:test'
import assert from 'node:assert/strict'
import { convertRich, isRich, readRich, richHtml, richInline, safeHref, toPlain, writeRich, type RichLine, type RichRun } from '../src/lib/richText'
import { fromDoc, toDoc } from '../src/lib/richDoc'

// The rich text box (client request, 30 Dec 2026)
const p = (...runs: RichRun[]): RichLine => ({ kind: 'p', runs })

test('an old plain note reads and prints as it did', () => {
  for (const s of ['Deliver before noon\n\nGate 4', 'Size 4*6 or 5 * 7, code A__B', 'a ++ b ++ c', '10**2', 'see a@b.com and FC_TEH_1', '  two spaces  in', 'Rate [net] (AED)', '50 ** nothing']) {
    assert.equal(isRich(s), false, s); assert.equal(toPlain(s), s); assert.equal(writeRich(fromDoc(toDoc(readRich(s)))).replaceAll('\u2060', ''), s)
  }
})
test('marks, headings, lists and links are read', () => {
  assert.deepEqual(readRich('**Pay** by __Sunday__ ++please++'), [p({ text: 'Pay', b: true }, { text: ' by ' }, { text: 'Sunday', i: true }, { text: ' ' }, { text: 'please', u: true })])
  assert.deepEqual(readRich('## Terms\n- one\n- two\n3. three'), [{ kind: 'h', runs: [{ text: 'Terms' }] }, { kind: 'ul', runs: [{ text: 'one' }] }, { kind: 'ul', runs: [{ text: 'two' }] }, { kind: 'ol', n: 3, runs: [{ text: 'three' }] }])
  assert.deepEqual(readRich('See [our terms](https://x.ae/t) or https://x.ae.'), [p({ text: 'See ' }, { text: 'our terms', href: 'https://x.ae/t' }, { text: ' or ' }, { text: 'https://x.ae', href: 'https://x.ae' }, { text: '.' })])
  assert.deepEqual(readRich('**a __b** c__'), [p({ text: 'a ', b: true }, { text: 'b', b: true, i: true }, { text: ' c', i: true })])
})
test('only the words are left for lists, alerts, exports and e-invoices', () => {
  assert.equal(toPlain('## Terms\n- **one**\n2. __two__ [here](https://x.ae)\n[a@b.ae](mailto:a@b.ae)'), 'Terms\n• one\n2. two here (https://x.ae)\na@b.ae')
  assert.equal(toPlain('*Hi* _there_ ~no~', 'whatsapp'), 'Hi there no')
})
test('what the person typed never turns into a mark by itself', () => {
  for (const s of ['**not bold**', '- not a bullet', '1. not a number', '## not a heading', '[a](https://x.ae)', '***', 'a_____b', '++x++', '[see [a]']) {
    const kept = writeRich(fromDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: s }] }] }))
    const back = readRich(kept)
    assert.equal(back[0]!.kind, 'p', s); assert.equal(back[0]!.runs.map(r => r.text).join(''), s); assert.ok(back[0]!.runs.every(r => !r.b && !r.i && !r.u && (!r.href || r.href === r.text)), s)
  }
})
test('no unsafe link and no HTML gets through', () => {
  assert.equal(safeHref('javascript:alert(1)'), null); assert.equal(safeHref('data:text/html,x'), null); assert.equal(safeHref('hello'), null)
  assert.equal(safeHref('www.shop.ae/a (b)'), 'https://www.shop.ae/a%20%28b%29'); assert.equal(safeHref('sales@shop.ae'), 'mailto:sales@shop.ae'); assert.equal(safeHref('+971 4 123 4567'), 'tel:+97141234567')
  assert.equal(isRich('[x](javascript:alert(1))'), false)
  assert.equal(richHtml('<img src=x onerror=alert(1)> **<b>**'), '<p style="margin:0">&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;</strong></p>')
  assert.equal(richInline('**A** & B'), '<strong>A</strong> &amp; B')
  assert.match(richHtml('- a\n- b\n4. c'), /<ul[^>]*><li>a<\/li><li>b<\/li><\/ul><ol[^>]*><li value="4">c<\/li><\/ol>/)
})
test('WhatsApp keeps its own marks, and a message moves between email and WhatsApp', () => {
  assert.deepEqual(readRich('*Hi* 5*3*2 snake_case_x _ok_', 'whatsapp'), [p({ text: 'Hi', b: true }, { text: ' 5*3*2 snake_case_x ' }, { text: 'ok', i: true })])
  assert.equal(convertRich('## Offer\n**10%** off ++now++\n- [Shop](https://x.ae)', 'doc', 'whatsapp'), '*Offer*\n*10%* off now\n- Shop (https://x.ae)')
  assert.equal(convertRich('*Dear* {contact}, _due_ {{1}}', 'whatsapp', 'doc'), '**Dear** {contact}, __due__ {{1}}')
  assert.equal(writeRich([p({ text: 'hal' }, { text: 'f wo', b: true }, { text: 'rd' })], 'whatsapp'), '*half word*')
  for (const s of ['*Dear {{1}}*, invoice _{{2}}_ is due.', '1. one\n2. two', 'a * b * c']) assert.equal(writeRich(fromDoc(toDoc(readRich(s, 'whatsapp'), false)), 'whatsapp'), s)
})
test('any text and marks come back as they were saved', () => {
  let seed = 7
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  const bits = ['a', 'b ', ' ', '*', '**', '_', '__', '+', '++', '[', ']', '(', ')', '- ', '1. ', '## ', 'https://x.ae/a__b', '.', 'م', '#', '~']
  const same = (lines: RichLine[]) => writeRich(lines)
  for (let k = 0; k < 20000; k++) {
    const lines: RichLine[] = Array.from({ length: 1 + rnd(3) }, () => ({ kind: (['p', 'p', 'h', 'ul', 'ol'] as const)[rnd(5)]!, runs: Array.from({ length: 1 + rnd(5) }, () => {
      const r: RichRun = { text: Array.from({ length: 1 + rnd(3) }, () => bits[rnd(bits.length)]).join('') }
      if (rnd(3) === 0) r.b = true
      if (rnd(3) === 0) r.i = true
      if (rnd(3) === 0) r.u = true
      if (rnd(6) === 0) r.href = 'https://x.ae/a__b'
      return r
    }) })).map((l, i) => l.kind === 'ol' ? { ...l, n: i + 1 } : l) as RichLine[]
    const once = same(lines), read = readRich(once)
    assert.equal(same(read), once, JSON.stringify(lines))
    assert.equal(same(fromDoc(toDoc(read))), once, JSON.stringify(lines))
    const words = (all: RichLine[]) => all.map(l => l.runs.map(r => r.text).join('')).join('\n')
    assert.ok(words(lines).startsWith(words(read)), JSON.stringify([lines, once, read]))
    // each letter that is not a space keeps its marks
    const marked = (l: RichLine) => l.runs.flatMap(r => [...r.text].filter(c => c.trim()).map(c => `${c}${r.b ? 'b' : ''}${r.i ? 'i' : ''}${r.u ? 'u' : ''}`)).join('|')
    read.forEach((l, i) => assert.equal(marked(l), marked(lines[i]!), JSON.stringify([lines, once, read])))
  }
})
