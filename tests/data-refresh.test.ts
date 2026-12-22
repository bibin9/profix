/* The round Refresh button (22 Dec request). How it behaves on real screens, in every role, is in
   e2e-server/…data-refresh.spec.ts. These checks keep the parts that are easy to lose: every screen and panel carries the
   button, it never reloads the page, only a real change tells the other tabs, and every new label has its Arabic. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isNews } from '../src/lib/dataRefresh'
import { AR } from '../src/lib/i18n'
import { GRID_AR } from '../src/lib/i18n-grid'

const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('only a saved change tells the other tabs', () => {
  for (const [m, p] of [['POST', '/customers'], ['PUT', '/items/LED-12'], ['POST', '/sales-orders/1/confirm'], ['DELETE', '/posting-drafts/1'], ['POST', '/quotations/1/convert']] as const) assert.equal(isNews(m, p), true, `${m} ${p}`)
  for (const [m, p] of [['GET', '/customers'], ['POST', '/auth/login'], ['PUT', '/me/settings/density'], ['POST', '/notifications/read'], ['POST', '/journals/preview'], ['POST', '/ai/ask'], ['POST', '/mail-settings/test']] as const) assert.equal(isNews(m, p), false, `${m} ${p}`)
})

test('every breadcrumb row that carries Help carries Refresh, and so does every panel', () => {
  const shell = src('Shell.tsx')
  assert.equal((shell.match(/<RefreshRound testid="screen-refresh" \/>/g) ?? []).length, (shell.match(/<HelpButton \/>/g) ?? []).length)
  assert.match(src('components/ui.tsx'), /<RefreshRound testid="panel-refresh" \/>/)
})

test('Refresh reads the records only: the page is never loaded again', () => {
  const store = src('lib/store.tsx')
  const refresh = store.slice(store.indexOf('const refresh = useCallback'), store.indexOf('const switchCompany = useCallback'))
  assert.ok(refresh.length > 500)
  assert.doesNotMatch(refresh, /location\.(reload|href|replace)/)
  // a success toast would mark the open form as saved, and closing it would no longer ask
  assert.doesNotMatch(refresh, /toast\('ok'/)
})

test('the new labels have their Arabic', () => {
  for (const s of ['Refresh the data', 'shows what was just added elsewhere. The page does not reload and what you typed stays.', 'Latest records loaded', 'The latest records could not be loaded. What you typed is kept. Check the connection and try once more.'])
    assert.ok(GRID_AR[s] || AR[s], s)
})
