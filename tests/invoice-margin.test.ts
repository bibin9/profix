/* 30 Dec: Salesman Reports showed a 100% margin on the server books, because an invoice there carries no delivery number and its
   cost was looked up by that number alone. Every salesman, area and segment margin now uses the Sales Profitability lines. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex } from '../src/lib/engine'
import { invoiceProfit, salesmanSummary } from '../src/lib/trade'
import { byArea, bySegment, leaderboard, stars } from '../src/lib/salesperf'
import { salesFromLines } from '../src/lib/metrics'
import { filterLines, profitLines, total } from '../src/reports/mis/profit'
import { round2 } from '../src/lib/util'
import type { Data } from '../src/lib/types'

const FROM = '2000-01-01', TO = '2100-01-01'
const near = (a: number, b: number, m?: string) => assert.ok(Math.abs(a - b) < 0.05, `${m ?? ''} ${a} vs ${b}`)
const sum = <T,>(xs: T[], f: (x: T) => number) => round2(xs.reduce((s, x) => s + f(x), 0))
/** The books as the server sends them: no delivery number on the invoice; the documents that took the goods out instead. */
const asServer = (d: Data): Data => { for (const i of d.invoices) if (i.deliveryNo) { i.issueDocs = [i.deliveryNo]; delete i.deliveryNo } return d }

test('cost comes off every invoice, with or without a delivery number', () => {
  const demo = salesmanSummary(buildIndex(seedData()), FROM, TO), idx = buildIndex(asServer(seedData())), srv = salesmanSummary(idx, FROM, TO)
  assert.ok(srv.some(r => r.cost > 0))
  assert.deepEqual(srv.map(r => [r.id, r.net, r.cost, r.margin, r.marginPct]), demo.map(r => [r.id, r.net, r.cost, r.margin, r.marginPct]))
  for (const r of srv) if (r.costedNet) { near(r.margin!, r.costedNet - r.cost, r.name); assert.ok(r.marginPct! < 100, `${r.name} ${r.marginPct}%`) }
  const inter = new Set(idx.data.invoices.filter(i => i.interco).map(i => i.id))
  near(sum(srv, r => r.cost), sum(profitLines(idx).filter(l => l.kind === 'sale' && !inter.has(l.invoiceId)), l => l.cost ?? 0), 'the same cost as Sales Profitability')
})

test('leaderboard, areas and segments carry the same margin', () => {
  const idx = buildIndex(asServer(seedData())), lb = leaderboard(idx, FROM, TO), gp = sum(lb, r => r.margin ?? 0)
  assert.ok(gp > 0 && gp < sum(lb, r => r.net))
  near(sum(byArea(idx, FROM, TO), r => r.margin ?? 0), gp)
  for (const r of bySegment(idx, FROM, TO, 'category')) assert.ok(r.marginPct == null || r.marginPct < 1, r.key)
  assert.ok(stars(lb).margin!.marginPct! < 1)
})

test('goods not gone out: no margin instead of 100%, and one costed sale is not diluted', () => {
  const d = asServer(seedData()), sm = d.salesmen![0]!.id, mine = d.invoices.filter(i => i.salesmanId === sm && !i.interco && i.issueDocs)
  assert.ok(mine.length > 1)
  d.invoices = d.invoices.filter(i => i.salesmanId !== sm || mine.includes(i))
  const keep = mine[0]!, gone = new Set(mine.slice(1).flatMap(i => i.issueDocs!))
  d.movements = d.movements.filter(m => !(m.kind === 'ISSUE' && gone.has(m.refNo)))
  for (const so of d.salesOrders) if (mine.slice(1).some(i => i.soId === so.id)) (so as { delivery?: unknown }).delivery = undefined
  const idx = buildIndex(d), p = invoiceProfit(idx), row = salesmanSummary(idx, FROM, TO).find(r => r.id === sm)!
  assert.equal(p(mine[1]!).costedNet, 0); assert.equal(p(mine[1]!).margin, 0); assert.equal(p(mine[1]!).uncostedNet, mine[1]!.net)
  near(row.margin!, p(keep).margin); assert.ok(row.uncostedNet > 0); assert.ok(row.marginPct! < 100)
  d.movements = d.movements.filter(m => !(m.kind === 'ISSUE' && keep.issueDocs!.includes(m.refNo)))
  const none = salesmanSummary(buildIndex(d), FROM, TO).find(r => r.id === sm)!
  assert.ok(none.net > 0); assert.equal(none.margin, null); assert.equal(none.marginPct, null)
  const lead = leaderboard(buildIndex(d), FROM, TO); assert.equal(lead.find(r => r.id === sm)!.marginPct, null); assert.notEqual(stars(lead).margin?.id, sm)
})

test('a role that may not see cost gets no margin at all', () => {
  const d = asServer(seedData()); d.costRestricted = true
  const idx = buildIndex(d)
  for (const r of salesmanSummary(idx, FROM, TO)) if (r.net) { assert.equal(r.margin, null); assert.equal(r.marginPct, null); assert.equal(r.cost, 0) }
  assert.equal(stars(leaderboard(idx, FROM, TO)).margin, undefined)
})

test('dashboard sales and margin agree with Sales Profitability, by branch and category', () => {
  const idx = buildIndex(asServer(seedData()))
  for (const branch of ['all', ...idx.data.branches.map(b => b.id)]) {
    const s = salesFromLines(idx, FROM, TO, branch), t = total(filterLines(profitLines(idx), { from: FROM, to: TO, branch }).filter(l => l.sku))
    near(s.revenue, t.net); near(s.cogs, t.cost); near(s.margin, t.gp); near(s.pct * 100, t.costedNet ? t.gp / t.costedNet * 100 : 0)
    near(sum([...s.byCat.values()], c => c.margin), s.margin); near(sum([...s.byCat.values()], c => c.revenue), s.revenue)
  }
})
