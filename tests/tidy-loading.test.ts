import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tidyRequest } from '../src/components/TidyTestData'
import { slowAfterMs } from '../src/components/SlowNote'
import { AR } from '../src/lib/i18n'

/* Report step 7 (21 Dec): tidy test branches and users, loading boxes that explain a long wait, figures never faint. */
const br = (id: string, name: string) => ({ id, code: id.replace('BR-', ''), name, city: '', active: true, warehouses: 0, users: 0, looksTest: null })

test('only a branch given a different, non-blank name is renamed; chosen users are switched off', () => {
  const branches = [br('BR-A', 'QA Branch'), br('BR-B', 'Dubai'), br('BR-C', 'NEWDELMON')]
  const r = tidyRequest({ 'BR-A': '  Sharjah Branch ', 'BR-B': 'Dubai', 'BR-C': '   ' }, branches, new Set(['u1', 'u2']))
  assert.deepEqual(r.renames, [{ branchId: 'BR-A', name: 'Sharjah Branch' }])
  assert.deepEqual(r.switchOff, ['u1', 'u2'])
  assert.deepEqual(tidyRequest({}, branches, new Set()), { renames: [], switchOff: [] })
})

test('a loading box explains itself after 10 seconds unless a test shortens it', () => {
  assert.equal(slowAfterMs(), 10000)
})

test('every word on the tidy screen has Arabic', () => {
  const src = readFileSync(new URL('../src/components/TidyTestData.tsx', import.meta.url), 'utf8')
  const words = [...src.matchAll(/\bt\('([^']+)'\)|\btf\('([^']+)'/g)].map(m => m[1] ?? m[2])
  for (const w of words) assert.ok(AR[w], `Arabic for "${w}"`)
  const slow = readFileSync(new URL('../src/components/SlowNote.tsx', import.meta.url), 'utf8')
  for (const m of slow.matchAll(/\bt\('([^']+)'\)/g)) assert.ok(AR[m[1]], `Arabic for "${m[1]}"`)
  for (const f of ['../src/App.tsx', '../src/reports/Home.tsx']) for (const m of readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/<SlowNote what="([^"]+)"/g)) assert.ok(AR[m[1]], `Arabic for "${m[1]}"`)
  const server = readFileSync(new URL('../server/src/routes/tidy.ts', import.meta.url), 'utf8')
  for (const m of server.matchAll(/refused = '([^']+)'/g)) assert.ok(AR[m[1]], `Arabic for the reason "${m[1]}"`)
})

test('card figures rise into place without fading, so a figure is never faint; reduced motion still has none', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  // the earlier rule (a fade until UAT's 26 Dec fix, a rise since): ours comes after it either way
  const fade = css.indexOf('.kpi-value, .ws-card-value { animation: ')
  const rise = css.indexOf('.kpi-value, .ws-card-value { animation-name: value-rise; }')
  assert.ok(fade > 0 && rise > fade, 'the steady rule comes after the old fade, so it wins')
  assert.match(css.slice(rise), /prefers-reduced-motion: reduce\) \{ \.kpi-value, \.ws-card-value \{ animation: none; \}/)
  assert.doesNotMatch(css.match(/@keyframes value-rise \{[^}]*\}[^}]*\}/)?.[0] ?? '', /opacity/)
})
