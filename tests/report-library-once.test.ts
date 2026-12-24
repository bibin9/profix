import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hubDistinct, hubEntries, type HubEntry } from '../src/reports/mis/catalog'
import { homeKey } from '../src/reports/reportBuilder'

/** What an entry opens. A statement that is a tab of Financial Statements opens that page (13 Dec, one home per report). */
const key = (e: HubEntry) => 'mis' in e.target ? JSON.stringify(e.target) : homeKey(e.target)

test('the Report Library lists each report once (retest review 11 Dec)', () => {
  const shown = hubDistinct(hubEntries())
  const opens = shown.filter(e => !('later' in e.target)).map(key)
  assert.equal(new Set(opens).size, opens.length, 'no two listed entries open the same thing')
})

test('nothing becomes unreachable: everything any entry opened is still listed, and every id still exists', () => {
  const all = hubEntries(), shown = hubDistinct(all)
  const listed = new Set(shown.map(key))
  for (const e of all) assert.ok(listed.has(key(e)), e.id)
  // the full list (favourites, recents, links) keeps every id
  assert.equal(all.length, new Set(all.map(e => e.id)).size)
})

test('a second name for the same report is named on the kept card and found by search', () => {
  const shown = hubDistinct(hubEntries())
  const vat = shown.find(e => e.id === 'lib-accounts-uae-vat-201')!
  assert.deepEqual(vat.also, ['FTA Audit File'])
  assert.match(vat.keywords ?? '', /FTA Audit File/)
  assert.ok(!shown.some(e => e.id === 'lib-accounts-fta-audit-file'))
  // the same report listed under two areas stays in its first area only
  assert.equal(shown.filter(e => e.name === 'Cash Sales Collection').length, 1)
  // the statements are tabs of Financial Statements (13 Dec, one home per report): one card, which names them and finds them
  const fs = shown.filter(e => e.name === 'Financial Statements')
  assert.equal(fs.length, 1)
  assert.deepEqual(fs[0].also, ['Trial Balance', 'Profit and Loss Statement', 'Balance Sheet', 'Cash Flow', 'Budget Variance Report', 'Profit and Loss by Cost Centre'])
  for (const n of ['Trial Balance', 'Profit and Loss Statement', 'Balance Sheet', 'Cash Flow', 'Budget Variance Report', 'Profit and Loss by Cost Centre']) {
    assert.ok(!shown.some(e => e.name === n), `${n} is not a card of its own`)
    assert.match(fs[0].keywords ?? '', new RegExp(n))
  }
})

test('folding does not change the entries it was given', () => {
  const all = hubEntries()
  hubDistinct(all)
  assert.equal(all.find(e => e.id === 'lib-accounts-uae-vat-201')!.also, undefined)
})

test('the "All … reports" pages list each screen in one page only, the old names found by search (21 Dec, "remove any duplicated links on reports")', async () => {
  const { reportsInGroup } = await import('../src/reports/reportBuilder')
  const { REPORT_GROUPS } = await import('../src/lib/transactions')
  const where = new Map<string, string[]>()
  for (const g of REPORT_GROUPS) for (const e of reportsInGroup(g.id)) if ('page' in e.target) { const k = homeKey(e.target); where.set(k, [...(where.get(k) ?? []), `${g.id}: ${e.name}`]) }
  for (const [k, v] of where) assert.equal(v.length, 1, `${k} is listed in ${v.join(' and ')}`)
  const card = (g: string, name: string) => reportsInGroup(g).find(e => e.name === name)
  assert.ok(card('purchase', 'Purchase Register (all documents)')?.also?.includes('Purchase Register with Discounts and Returns'))
  assert.ok(!card('finance', 'Purchase Register with Discounts and Returns'))
  assert.ok(card('sales', 'Category & Brand Reports')?.also?.includes('Stock by Category, Brand and Family'))
  assert.ok(!card('inventory', 'Stock by Category, Brand and Family'))
  assert.ok(card('sales', 'Pending Deliveries')?.also?.includes('Pending SO Items to Deliver'))
  assert.ok(!card('sales', 'Pending SO Items to Deliver'))
})
