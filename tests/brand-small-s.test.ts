import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { smallS } from '../src/lib/brand'
import { lookAlike } from '../src/lib/brandText'

/* The product's name is written with a small "s" on screens and paper (owner's request, 2 Jan 2027). */
test('a printed page shows the small s in its text, and keeps its title, styles, attributes and logo as they are', () => {
  const html = '<html><head><title>PROfixs bill</title><style>/* PROfixs */</style></head><body><p title="PROfixs">Prepared in PROfixs · PROfixs</p><svg aria-label="PROfixs"><text>PROf</text></svg></body></html>'
  const out = smallS(html)
  assert.equal(out.match(/PROfix<span/g)?.length, 2)
  for (const same of ['<title>PROfixs bill</title>', '/* PROfixs */', 'title="PROfixs"', '<svg aria-label="PROfixs">']) assert.ok(out.includes(same), same)
  assert.equal(out.replace(/<span style="font-size:.5em;font-weight:bold">s<\/span>/g, 's'), html, 'the words do not change')
})
test('only a computer\'s own typeface needs a look-alike', () => {
  assert.equal(lookAlike("Calibri, Carlito, sans-serif"), 'calibri')
  assert.equal(lookAlike('"Segoe UI Variable Text", "Segoe UI"'), 'system')
  assert.equal(lookAlike('system-ui, -apple-system'), 'system')
  for (const ours of ['Carlito', '"Plus Jakarta Sans", Calibri', 'Inter', 'ui-monospace, Menlo']) assert.equal(lookAlike(ours), null, ours)
})
test('every typeface the app loads for English has its small-s file', () => {
  const dir = 'src/lib/fonts/brand/', css = readdirSync(dir).filter(f => f.endsWith('.css')).map(f => readFileSync(dir + f, 'utf8')).join('')
  for (const m of css.matchAll(/url\(\.\/([^)]+)\)/g)) assert.ok(existsSync(dir + m[1]), m[1])
  const main = readFileSync('src/main.tsx', 'utf8')
  for (const m of main.matchAll(/@fontsource\/([\w-]+)\/(\d+)(-italic)?\.css/g)) assert.ok(css.includes(`${m[1]}-latin-${m[2]}-${m[3] ? 'italic' : 'normal'}.woff2`), m[0])
  assert.ok(main.indexOf('fonts/brand/main.css') > main.lastIndexOf('@fontsource/'), 'after the originals, so they win')
})
