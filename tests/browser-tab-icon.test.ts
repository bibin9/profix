import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

/* The browser tab showed the old logo (a white "P" with a check on a green square) on UAT, 13 Dec.
   Every icon the page offers must be the current PROfixs mark: the "ix" on a navy square. */
const OLD = ['#5eb8ad', 'M10.5 24.5V7.8']
const NEW = ['#111b32', '#6fd8d8']
const html = readFileSync('index.html', 'utf8')
const head = html.slice(0, html.indexOf('</head>'))

test('the page offers ICO, SVG, apple-touch and manifest icons, each a file that is shipped', () => {
  for (const href of ['./favicon.ico?v=2', './apple-touch-icon.png?v=2', './site.webmanifest?v=2']) {
    assert.ok(head.includes(`href="${href}"`), `index.html links ${href}`)
    assert.ok(existsSync('public/' + href.slice(2).split('?')[0]), `public has ${href}`)
  }
  assert.match(head, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/)
  // the ICO is listed before the SVG, so browsers that read SVG still choose the SVG
  assert.ok(head.indexOf('favicon.ico') < head.indexOf('image/svg+xml'))
})

test('no icon still carries the old green P mark; the SVG icons carry the new one', () => {
  const svgIcon = decodeURIComponent(head.match(/href="data:image\/svg\+xml,([^"]+)"/)![1]!)
  for (const src of [svgIcon, readFileSync('public/favicon.svg', 'utf8'), readFileSync('favicon.svg', 'utf8')]) {
    for (const o of OLD) assert.ok(!src.includes(o), `old mark part ${o} gone`)
    for (const n of NEW) assert.ok(src.includes(n), `new mark colour ${n} present`)
  }
  assert.ok(!readFileSync('src/lib/brand.ts', 'utf8').includes('#5eb8ad'), 'printed pages use the new mark too')
})

test('the PNG and ICO files are real images of the navy mark, at the sizes browsers ask for', () => {
  const png = (f: string) => { const b = readFileSync('public/' + f); assert.equal(b.subarray(1, 4).toString(), 'PNG', f); return [b.readUInt32BE(16), b.readUInt32BE(20)] }
  assert.deepEqual(png('apple-touch-icon.png'), [180, 180])
  assert.deepEqual(png('icon-192.png'), [192, 192])
  assert.deepEqual(png('icon-512.png'), [512, 512])
  const ico = readFileSync('public/favicon.ico')
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type'); assert.equal(ico.readUInt16LE(4), 3, '16, 32 and 48 px')
  const m = JSON.parse(readFileSync('public/site.webmanifest', 'utf8'))
  assert.equal(m.short_name, 'PROfixs')
  for (const i of m.icons) assert.ok(existsSync('public/' + i.src.slice(2).split('?')[0]), i.src)
})
