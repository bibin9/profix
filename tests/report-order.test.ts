/* 29 Dec (Delmon's required reports): the Report Library in a clear order. Every report that can be opened has its own
   place in a section, once; and the new reports, Top N, the comparison and the click-through give the right figures. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { buildIndex, invoiceLines } from '../src/lib/engine'
import { SALES_REPORTS, salesSpec } from '../src/reports/salesReportRows'
import { LIBRARY, SOURCES, homeKey, runSpec, sourceFor, type BuilderSpec } from '../src/reports/reportBuilder'
import { outTable } from '../src/reports/outTable'
import { drillOf } from '../src/reports/DrillPanel'
import { SECTIONS, hubDistinct, hubEntries, hubSections, needsSetup, subjectOf, type CatId } from '../src/reports/mis/catalog'
import { addDays, round2, today } from '../src/lib/util'

const idx = buildIndex(seedData())
const ready = hubDistinct(hubEntries()).filter(e => !needsSetup(e))
const spec = (x: Partial<BuilderSpec>): BuilderSpec => ({ id: '', name: 'T', source: 'sales-invoices', columns: [], conds: [], groupBy: '', chart: 'none', sort: null, ...x })
const sum = (rows: Record<string, unknown>[], k: string) => round2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0))

test('every report has its place in the section list of its area, and the list names no report that is gone', () => {
  const names = new Map<CatId, Set<string>>()
  for (const e of hubEntries()) { if (!names.has(e.cat)) names.set(e.cat, new Set()); names.get(e.cat)!.add(e.name) }
  for (const [cat, secs] of Object.entries(SECTIONS) as [CatId, [string, string[]][]][]) {
    const placed = secs.flatMap(([, l]) => l)
    assert.deepEqual(placed.filter((n, i) => placed.indexOf(n) !== i), [], `${cat}: a report placed twice`)
    assert.deepEqual(ready.filter(e => e.cat === cat && !placed.includes(e.name)).map(e => e.name), [], `${cat}: add these to a section in mis/catalog.ts`)
    assert.deepEqual(placed.filter(n => !names.get(cat)!.has(n)), [], `${cat}: these are in no library`)
  }
})

test('the sections come in their order, with their reports in order, and each report once', () => {
  for (const [cat, secs] of Object.entries(SECTIONS) as [CatId, [string, string[]][]][]) {
    const got = hubSections(ready.filter(e => e.cat === cat))
    assert.deepEqual(got.map(s => s.subject), secs.map(([h]) => h), cat)
    for (const s of got) assert.deepEqual(s.entries.map(e => e.name), secs.find(([h]) => h === s.subject)![1].filter(n => s.entries.some(e => e.name === n)), `${cat} › ${s.subject}`)
  }
  const keys = ready.map(e => `${e.cat}|${subjectOf(e)}|${e.name}`)
  assert.equal(new Set(keys).size, keys.length)
})

test('no two library entries open the same report', () => {
  const by = new Map<string, string[]>()
  for (const r of LIBRARY.flatMap(a => a.reports)) if ('preset' in r.target) { const k = homeKey(r.target); by.set(k, [...(by.get(k) ?? []), r.name]) }
  assert.deepEqual([...by.values()].filter(v => v.length > 1), [])
})

test('every ready-made report runs, and names only fields its source has', () => {
  for (const r of LIBRARY.flatMap(a => a.reports)) {
    if (!('preset' in r.target)) continue
    const p = r.target.preset, src = SOURCES.find(s => s.id === p.source)
    assert.ok(src, `${r.name}: source ${p.source}`)
    const have = new Set(src!.fields.map(f => f.key))
    const used = [...p.columns, ...p.conds.map(c => c.field), p.groupBy, p.sort?.key].filter((k): k is string => !!k && !['name', 'count', 'group'].includes(k))
    assert.deepEqual(used.filter(k => !have.has(k)), [], r.name)
    const sp: BuilderSpec = { ...p, id: '', name: r.name }
    assert.ok(outTable(runSpec(idx, sp), sp).cols.length > 0, r.name)
  }
})

test('Top N keeps the largest, and the totals are of those', () => {
  const all = runSpec(idx, spec({ groupBy: 'customer', columns: ['customer', 'net'], sort: { key: 'net', dir: 'desc' } }))
  const top = runSpec(idx, spec({ groupBy: 'customer', columns: ['customer', 'net'], sort: { key: 'net', dir: 'desc' }, top: 3 }))
  assert.ok(all.groups!.length > 3)
  const want = [...all.groups!].sort((a, b) => b.sums.net! - a.sums.net!).slice(0, 3)
  assert.deepEqual(top.groups!.map(g => g.name), want.map(g => g.name))
  assert.equal(round2(top.totals.net!), round2(want.reduce((s, g) => s + g.sums.net!, 0)))
})

test('Compare with sets each month beside the month before, and last year beside the same dates', () => {
  const inv = runSpec(idx, spec({ columns: ['date', 'net'] })).rows
  const months = [...new Set(inv.map(r => String(r.date).slice(0, 7)))].sort()
  const to = inv.map(r => String(r.date)).sort().at(-1)!
  const m = runSpec(idx, spec({ groupBy: 'month', columns: ['month', 'net'], from: `${months[1]}-01`, to, compare: 'previous' }))
  const at = (ym: string) => sum(inv.filter(r => String(r.date).startsWith(ym)), 'net')
  const g = m.groups!.find(x => x.name.startsWith(months[2]!) || x.rows.some(r => String(r.date).startsWith(months[2]!)))!
  assert.equal(round2(g.sums.net!), at(months[2]!))
  assert.equal(round2(g.before!), at(months[1]!))
  assert.equal(m.compare!.label, 'Month before')
  // the same dates a year earlier: move this year's invoices one year on and the two figures are equal
  const next = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`
  const y = runSpec(idx, spec({ groupBy: 'customer', columns: ['customer', 'net'], from: next(`${months[2]}-01`), to: next(to), compare: 'last-year' }))
  for (const x of y.groups!) assert.equal(round2(x.before!), sum(inv.filter(r => r.customer === x.name && String(r.date) >= `${months[2]}-01` && String(r.date) <= to), 'net'), x.name)
  assert.ok(y.groups!.some(x => x.before! > 0), 'a customer who bought only last year is still listed')
})

test('the documents behind a line add up to the line, and behind the total to the total', () => {
  for (const x of [spec({ groupBy: 'customer', columns: ['customer', 'net'] }), spec({ groupBy: 'customer', groupBy2: 'month', columns: ['customer', 'month', 'net'] } as Partial<BuilderSpec>)]) {
    const out = runSpec(idx, x), tab = outTable(out, x)
    assert.equal(sum(drillOf(out, null, 'All')!.rows, 'net'), round2(out.totals.net!))
    for (const r of tab.rows.slice(0, 12)) { const d = drillOf(out, r, 'T'); assert.ok(d && d.rows.length, String(r.group)); assert.equal(sum(d!.rows, 'net'), round2(Number(r.net)), d!.title) }
  }
})

test('the new record types agree with the lists they come from', () => {
  const rows = (source: string) => { const s = SOURCES.find(x => x.id === source)!; return s.rows(idx) }
  const open = rows('open-balances')
  assert.ok(open.some(r => r.side === 'Receivable') && open.some(r => r.side === 'Payable'), JSON.stringify(open[0]))
  const sp = rows('sales-purchases')
  assert.ok(sp.length > 0)
  for (const id of ['credit-notes', 'debit-notes', 'transfer-items', 'stock-adjustments', 'advances', 'cash-book']) assert.ok(Array.isArray(rows(id)), id)
})

test('a role that may not see cost is offered no cost or profit field, in any record type', () => {
  const hidden = { ...idx, data: { ...idx.data, costRestricted: true } }
  let n = 0
  for (const s of SOURCES) {
    const f = sourceFor(hidden, s.id)!
    n += s.fields.length - f.fields.length
    assert.deepEqual(f.fields.filter(x => /cost|profit|margin|stock value/i.test(x.label) && x.cost).map(x => x.label), [], s.id)
    assert.equal(sourceFor(idx, s.id)!.fields.length, s.fields.length)
  }
  assert.ok(n > 5)
})

test('ages read from not overdue to the oldest, and days overdue are never added up', () => {
  const x = spec({ source: 'open-balances', groupBy: 'age', columns: ['age', 'receivable', 'payable', 'netDue'] })
  const names = runSpec(idx, x).groups!.map(g => g.name), order = ['Not overdue', '1 to 30 days', '31 to 60 days', '61 to 90 days', '91 to 120 days', 'Over 120 days']
  assert.ok(names.length > 2)
  assert.deepEqual(names, order.filter(n => names.includes(n)))
  for (const s of SOURCES) for (const f of s.fields) if (/^days overdue$/i.test(f.label)) assert.equal(f.noSum, true, s.id)
})

/* 29 Dec, found on UAT: Customer + Item Wise, then the total line of a customer, opened a list of 0 documents. Every line of
   every report is clicked here: none may open blank, and what opens adds up to the line. */
const clicks = (name: string, s: BuilderSpec) => {
  const out = runSpec(idx, s), tab = outTable(out, s), src = sourceFor(idx, s.source)!, bad: string[] = []
  let n = 0
  for (const r of tab.rows) {
    if (!r._path && tab.kind !== 'groups' && tab.kind !== 'pivot' && tab.kind !== 'matrix') continue
    const d = drillOf(out, r, name, src.dateField); n++
    const what = `${name}: ${String(r._path ?? r.group ?? r.name)}`
    if (!d?.rows.length) { bad.push(`${what} opens blank`); continue }
    if (tab.kind === 'groups' && !r.count) continue
    if (r._kind === 'head') continue // the heading of a group carries no figure: its total line below is the one checked
    const k = tab.kind === 'pivot' ? s.pivot!.measure : tab.kind === 'matrix' ? '' : out.sumFields.find(f => f.type === 'aed' && !f.totalOf && !s.aggs?.[f.key])?.key
    if (k && Math.abs(sum(d.rows, k) - round2(Number(tab.kind === 'pivot' ? r.total : r[k]) || 0)) > 0.05) bad.push(`${what}: ${sum(d.rows, k)} is not ${tab.kind === 'pivot' ? r.total : r[k]}`)
  }
  return { n, bad }
}
test('no line of any report opens a blank list, and the list adds up to the line', () => {
  const bad: string[] = []; let n = 0
  const run = (name: string, s: BuilderSpec) => { const x = clicks(name, s); n += x.n; bad.push(...x.bad) }
  for (const r of SALES_REPORTS) for (const detail of [false, true]) run(`${r.name}${detail ? ' (Detailed)' : ''}`, { id: '', name: r.name, ...salesSpec(r, { from: '2020-01-01', to: '2030-12-31', code: '', detail }) } as BuilderSpec)
  for (const a of LIBRARY) for (const e of a.reports) if ('preset' in e.target) run(e.name, { id: '', name: e.name, ...e.target.preset } as BuilderSpec)
  assert.deepEqual(bad, [])
  assert.ok(n > 1000, `only ${n} lines were clicked`)
})
test('three levels, and a name left empty, open at every level', () => {
  const s = spec({ source: 'sales-items', columns: ['amount'], groupBy: 'salesman', thenBy: ['customer', 'item'] }), x = clicks('Three levels', s)
  assert.deepEqual(x.bad, [])
  assert.deepEqual([...new Set(outTable(runSpec(idx, s), s).rows.map(r => (r._path as string[]).length))].sort(), [1, 2, 3])
  assert.deepEqual(clicks('Blank', spec({ source: 'sales-items', columns: ['amount'], groupBy: 'finish', thenBy: ['customer'] })).bad, [])
})
test('a group with nothing this year opens the records of last year', () => {
  const s = spec({ columns: ['net'], groupBy: 'customer', compare: 'last-year', from: addDays(today(), 1), to: addDays(today(), 364) }), out = runSpec(idx, s)
  assert.ok(out.groups!.length && out.groups!.every(g => !g.rows.length))
  for (const g of out.groups!) { const d = drillOf(out, { group: g.name }, 'T')!; assert.equal(sum(d.rows, 'net'), g.before); assert.match(d.title, /Same period last year/) }
})
test('invoices, bills, quotations, enquiries and returns are found by item and brand', () => {
  for (const id of ['sales-invoices', 'purchase-bills', 'quotations', 'enquiries', 'credit-notes', 'debit-notes']) {
    const src = sourceFor(idx, id)!, rows = src.rows(idx), withBrand = rows.filter(r => r.brands)
    assert.ok(src.fields.some(f => f.key === 'items') && src.fields.some(f => f.key === 'brands'), id)
    if (id === 'debit-notes' && !rows.length) continue
    assert.ok(withBrand.length, id)
    const b = String(withBrand[0]!.brands).split('; ')[0]!
    const got = runSpec(idx, spec({ source: id, columns: [src.fields[0]!.key], conds: [{ field: 'brands', op: 'contains', value: b.toLowerCase() }] })).rows
    assert.ok(got.length && got.every(r => String(r.brands).includes(b)), id)
  }
  const inv = idx.data.invoices[0]!, skus = new Set(invoiceLines(idx.data, inv).map(l => idx.items.get(l.sku)?.name))
  assert.deepEqual(new Set(String(sourceFor(idx, 'sales-invoices')!.rows(idx).find(r => r._id === inv.id)!.items).split('; ')), skus)
})
