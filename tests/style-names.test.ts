import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/* 28 Dec: the cash VAT screen's bar used the style name .cv-bar, which the process chart's toolbar already had, and its
   8px height cut the chart's toolbar to a thin strip. A style name given its own rule in two places means the later one
   wins over the earlier, wherever the name is used. These names already have two rules on purpose (an override kept
   near the screen it changes); any other name defined twice fails here, so a new screen picks names of its own. */
const KNOWN_TWICE = new Set(['admin-open', 'ai-badge', 'ai-highlights', 'banner', 'callout', 'check-row', 'checklist', 'chips', 'col-empty', 'crumbs', 'crumbs-help', 'cv-card', 'demo-card', 'drawer', 'ed-table', 'kpi', 'kpi-icon', 'kpi-value', 'lines', 'login-top', 'logo', 'modal', 'org-cards', 'pin', 'pins', 'pipe', 'ps-grid', 'ps-pop', 'ps-when', 'qty-in', 'rb-cond', 'rb-hint', 'ready-grid', 'report-top', 'seg', 'tn-logo', 'tn-menu', 'topbar', 'user-pop', 'wordmark', 'ws-count'])

test('no new style name is given its own rule twice in styles.css', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const seen = new Map<string, number>()
  for (const m of css.matchAll(/^\.([a-zA-Z][a-zA-Z0-9_-]*) \{/gm)) seen.set(m[1]!, (seen.get(m[1]!) ?? 0) + 1)
  const twice = [...seen].filter(([k, n]) => n > 1 && !KNOWN_TWICE.has(k)).map(([k]) => k).sort()
  assert.deepEqual(twice, [], 'each of these has two rules of its own: give the newer one a name of its own')
})

test('the cash VAT bar has style names of its own, and the process chart keeps .cv-bar', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const screen = readFileSync(new URL('../src/components/CashVat.tsx', import.meta.url), 'utf8')
  assert.equal(css.match(/^\.cv-bar \{/gm)?.length, 1)
  assert.doesNotMatch(screen, /\bcv-bar/)
  for (const k of ['cashvat-bar', 'cashvat-bar-fill', 'cashvat-bar-mark']) assert.match(css, new RegExp('^\\.' + k + '[ .]', 'm'), k)
})
