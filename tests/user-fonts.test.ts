import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { scaled } from '../scripts/scale-text'
import { chartZoom, lineH, LINE_H, setChartZoom } from '../src/reports/charts/WrapTick'
import { DEFAULT_FONT, FONTS, isFont } from '../src/lib/fonts'
import { pickDisplay } from '../src/lib/userSettings'
import { AR, setLang, t } from '../src/lib/i18n'
/* 22 Dec: every user picks their own font and a smaller or larger text size; Calibri is the standard font. */
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')

test('px text follows the text size, stays exact at Normal and never gets unreadable', () => {
  assert.equal(scaled('13px', '.chip'), 'max(11px, calc(13px * var(--fz, 1)))')
  assert.equal(scaled('10.5px', '.notif-count'), 'max(10.5px, calc(10.5px * var(--fz, 1)))')
  assert.equal(scaled('.9rem', '.x'), '.9rem')
  assert.equal(scaled('1em', '.x'), '1em')
  assert.equal(scaled('var(--fs)', ':root'), 'var(--fs)')
  assert.equal(scaled('16px', 'select, textarea'), 'max(16px, calc(16px * var(--fz, 1)))')
  assert.equal(scaled('19px', '.popover.menu .ts-pick button.ts-opt-4'), '19px')
})
test('Calibri is the standard font and every other font has a style of its own', () => {
  assert.equal(DEFAULT_FONT, 'calibri')
  assert.match(src('styles.css'), /font-family: Calibri, 'Carlito'/)
  const css = src('grid-tools.css')
  for (const f of FONTS) { assert.ok(css.includes(`.font-opt-${f.id} `), f.id); if (f.id !== DEFAULT_FONT) assert.ok(css.includes(`html[data-font="${f.id}"]`), f.id) }
  assert.ok(isFont('inter')); assert.ok(!isFont('comic')); assert.ok(!isFont(undefined))
})
test('fonts come with the app, never from another site', () => {
  for (const f of ['inter', 'roboto', 'opensans']) for (const m of src(`lib/fonts/${f}.ts`).matchAll(/'(@fontsource\/[^']+)'/g)) assert.ok(existsSync(new URL(`../node_modules/${m[1]}`, import.meta.url)), m[1])
  assert.ok(!/https?:\/\//.test(src('lib/fonts.ts')))
})
test('the font is kept with the person, and Reset display clears it', () => {
  assert.deepEqual(pickDisplay({ font: 'inter', textSize: 'small', branch: 'b1' }), { textSize: 'small', font: 'inter' })
  assert.ok(src('Shell.tsx').split('\n').some(l => l.includes('Display set back') && l.includes('font: undefined')))
})
test('the new labels read in Arabic', () => {
  setLang('ar')
  try { for (const k of ['Font', 'Small text', 'Smaller text', 'Device font']) { assert.ok(AR[k], k); assert.notEqual(t(k), k) } } finally { setLang('en') }
})

test('the chart labels use the same steps as the style sheet, and Presentation mode keeps its own size', () => {
  const css = src('grid-tools.css')
  for (const s of ['smaller', 'small', 'large', 'larger']) {
    setChartZoom(s)
    assert.equal(chartZoom(), Number(new RegExp(`html\\.ts-${s}:not\\(\\.presentation\\) \\{[^}]*--tz: ([\\d.]+);`).exec(css)?.[1]), s)
    assert.equal(lineH(), LINE_H * chartZoom())
  }
  setChartZoom('larger', true); assert.equal(chartZoom(), 1)
  setChartZoom(undefined); assert.equal(chartZoom(), 1)
})
