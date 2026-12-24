import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveTheme } from '../src/lib/theme'
import { AR } from '../src/lib/i18n'

/* 24 Dec: the Classic look. Its rules must never reach another look or a print. */
const css = readFileSync(new URL('../src/classic.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

test('every rule in classic.css belongs to the Classic look only', () => {
  for (const m of css.matchAll(/^ {2}([^\s}][^{]*)\{/gm)) for (const part of m[1]!.split(/,\s*(?=html)/))
    assert.match(part.trim(), /^(html\S*\[data-theme="classic"\]|\.look-classic)/, part)
})
test('classic.css is for the screen, so paper is not changed', () => {
  for (const m of css.matchAll(/@media ([^{]+)\{/g)) assert.match(m[1]!, /^screen/)
  assert.ok(css.trim().startsWith('@media screen'))
})
test('Classic is a theme of its own with an Arabic name', () => {
  assert.equal(resolveTheme('classic').id, 'classic')
  assert.ok(AR.Classic)
})
