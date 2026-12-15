/* Round 13 (15 Dec): order screens on a phone. − and + beside a line's quantity, + Add and − / + in Find items, Find items
   first on a phone, the order strip as one short row, Help kept on a phone, Esc closing Help, and Arabic for the new
   words and for the workflow names the help panel shows. The layout itself is checked in the browser at iPhone and
   Android sizes (e2e-server/…r13-phone-orders.spec.ts). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setLang, t, AR } from '../src/lib/i18n'
import { R13_AR } from '../src/lib/i18n-r13'
import { WORKFLOWS } from '../src/lib/help/workflows'

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const pickerCss = readFileSync(new URL('../src/components/ItemPicker.css', import.meta.url), 'utf8')
const common = readFileSync(new URL('../src/drawers/common.tsx', import.meta.url), 'utf8')
const picker = readFileSync(new URL('../src/components/ItemPicker.tsx', import.meta.url), 'utf8')
const help = readFileSync(new URL('../src/components/Help.tsx', import.meta.url), 'utf8')
const r13 = css.slice(css.indexOf('round 13 (15 Dec): order screens on a phone'))

test('a line has − and + beside its quantity, with − off at one', () => {
  assert.match(common, /data-testid=\{`qty-dec-\$\{l\.sku\}`\}/)
  assert.match(common, /data-testid=\{`qty-inc-\$\{l\.sku\}`\}/)
  // round 7: a locked line (a purchase order changed after receipt) also turns − off, so the test allows more conditions after it
  assert.match(common, /disabled=\{[^}]*l\.qty \/ f <= 1[ |}]/)
  assert.match(common, /inputMode=\{whole \|\| f > 1 \? 'numeric' : 'decimal'\}/)
})

test('the − and + show on a phone only; a computer keeps its layout', () => {
  assert.ok(r13.includes('.qty-step { display: none; }'))
  const phone = r13.slice(r13.indexOf('@media (max-width: 760px)'))
  assert.match(phone, /\.line-cards \.qty-step \{ display: inline-flex/)
  assert.match(phone, /\.lines > \.scan-row > \.ip-open \{ order: -1/)
  assert.match(phone, /\.flow-strip ol \{ display: flex !important/)
  assert.match(phone, /\.crumbs:has\(\.page-back\) > \.crumbs-help \{ display: inline-flex/)
  assert.match(phone, /td\.lc-info \* \{ white-space: normal/)
})

test('Find items: + Add on a row, − and + once it is in, − at one takes it out; phone only', () => {
  assert.match(picker, /data-testid=\{`ip-add1-\$\{it\.sku\}`\}/)
  assert.match(picker, /data-testid=\{`ip-inc-\$\{it\.sku\}`\}/)
  assert.match(picker, /b\.qty <= 1 \? toggle\(it\) : setB\(it\.sku, \{ qty: b\.qty - 1 \}\)/)
  assert.ok(pickerCss.includes('.ip-add1, .ip-step { display: none; }'))
})

test('Esc closes the help panel', () => {
  assert.match(help, /e\.key === 'Escape'/)
  assert.match(help, /addEventListener\('keydown', k, true\)/)
})

test('Arabic for the new words and for every workflow and step name in the help panel', () => {
  for (const k of ['One less', 'One more', 'Take out', 'Add']) assert.ok(AR[k], k)
  const missing: string[] = []
  for (const w of WORKFLOWS) { if (!AR[w.title]) missing.push(w.title); for (const s of w.steps) if (!AR[s.title]) missing.push(s.title) }
  assert.deepEqual(missing, [])
  for (const v of Object.values(R13_AR)) assert.match(v, /[؀-ۿ]/)
  setLang('ar')
  assert.equal(t('Low stock: top up before you run out'), 'مخزون منخفض: أعد التعبئة قبل النفاد')
  setLang('en')
  assert.equal(t('Low stock: top up before you run out'), 'Low stock: top up before you run out')
})
