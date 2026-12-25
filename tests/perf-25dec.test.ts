import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { seedData } from '../src/lib/seed'
import { buildIndex, key, lowStock, stockAsOf, type Index } from '../src/lib/engine'
import { unbilledReceipts } from '../src/lib/accounting'
import { unpack } from '../src/lib/unpack'
import { addDays, today } from '../src/lib/util'
import type { Data } from '../src/lib/types'

/* Performance report, 25 Dec: figures Home works out many times are now looked up or kept. Each must give exactly what it
   gave before; the functions as they were are kept here. */
function stockAsOfBefore(idx: Index, asOf: string) {
  const out = new Map<string, number>()
  for (const m of idx.sorted) { if (m.date > asOf) break; out.set(key(m.sku, m.wh), (out.get(key(m.sku, m.wh)) ?? 0) + m.qty) }
  return out
}
function unbilledBefore(d: Data, poId: string) {
  const po = d.pos.find(p => p.id === poId)
  if (!po) return []
  const billed = new Set(d.bills.flatMap(b => b.receiptIds))
  return po.receipts.filter(r => !billed.has(r.id) && !r.billed)
}
function lowStockBefore(idx: Index, whIds: Set<string>) {
  const stocked = new Set<string>(), moved = new Set<string>(), rows: string[] = []
  for (const m of idx.sorted) { stocked.add(key(m.sku, m.wh)); moved.add(m.sku) }
  for (const it of idx.data.items) if (moved.has(it.sku)) for (const w of idx.data.warehouses) {
    if (w.subcontractor || !whIds.has(w.id) || !stocked.has(key(it.sku, w.id))) continue
    const available = (idx.balance.get(key(it.sku, w.id)) ?? 0) - (idx.reserved.get(key(it.sku, w.id)) ?? 0)
    if (available < it.reorderLevel) rows.push(`${it.sku} ${w.id} ${available}`)
  }
  return rows
}

test('stock on a day: the same figures, kept for the same books and worked out afresh for new ones', () => {
  const d = seedData(), idx = buildIndex(d), T = today()
  for (const day of [T, addDays(T, -1), addDays(T, -20), addDays(T, -45), addDays(T, -90), '2000-01-01', T]) assert.deepEqual(stockAsOf(idx, day), stockAsOfBefore(idx, day), day)
  assert.equal(stockAsOf(idx, T), stockAsOf(idx, T), 'asked twice, worked out once')
  const m = d.movements[0]!
  const next = buildIndex({ ...d, movements: [...d.movements, { ...m, id: 'mv-new', seq: 999999, date: T, qty: 7 }] })
  assert.equal(stockAsOf(next, T).get(key(m.sku, m.wh)), (stockAsOf(idx, T).get(key(m.sku, m.wh)) ?? 0) + 7)
})

test('low stock: the same items in the same stores, also for one store and for an item that never moved', () => {
  const d = seedData()
  d.items = [...d.items, { ...d.items[0]!, sku: 'NEVER-MOVED', reorderLevel: 50 }]
  const idx = buildIndex(d), every = new Set(d.warehouses.map(w => w.id))
  for (const whs of [every, ...d.warehouses.map(w => new Set([w.id])), new Set<string>()]) assert.deepEqual(lowStock(idx, whs).map(r => `${r.sku} ${r.wh} ${r.available}`), lowStockBefore(idx, whs))
  assert.ok(lowStock(idx, every).length > 0)
})

test('receipts not billed yet: by the bill that names them, and by the mark the server gives', () => {
  const d = seedData()
  const all = () => d.pos.map(p => unbilledReceipts(d, p.id).map(r => r.id))
  assert.deepEqual(all(), d.pos.map(p => unbilledBefore(d, p.id).map(r => r.id)))
  const po = d.pos.find(p => unbilledReceipts(d, p.id).length > 0)!
  assert.ok(po, 'the sample has a receipt without a bill')
  for (const r of po.receipts) r.billed = true
  assert.deepEqual(unbilledReceipts(d, po.id), [])
  assert.deepEqual(all(), d.pos.map(p => unbilledBefore(d, p.id).map(r => r.id)))
  assert.deepEqual(unbilledReceipts(d, 'no such order'), [])
})

test('a packed list opens to the same rows, with empty fields, inner rows and names in any language', () => {
  const plain = [{ id: '9007199254740993', name: 'شركة "النور"', note: null, paid: '12.3400', opening: false, lines: [{ sku: 'A', qty: 1.5 }, { sku: 'B', qty: 0 }] }, { id: '2', name: '', note: 'x', paid: '0', opening: true, lines: [] }]
  const packed = () => ({ pack: 1 as const, cols: ['id', 'name', 'note', 'paid', 'opening', 'lines'], sub: { lines: ['sku', 'qty'] }, rows: plain.map(x => [x.id, x.name, x.note, x.paid, x.opening, x.lines.map(l => [l.sku, l.qty])]) as unknown[][] })
  assert.deepEqual(unpack(packed()), plain)
  assert.deepEqual(unpack({ ...packed(), rows: [] }), [])
  // a server that does not pack yet
  assert.equal(unpack(plain), plain)
  const make = (x: { id: string }, i: number) => `${i} ${x.id}`
  assert.deepEqual(unpack(packed(), make), ['0 9007199254740993', '1 2'])
  assert.deepEqual(unpack(plain, make), ['0 9007199254740993', '1 2'])
})

test('no stylesheet rule ends in "any element" after a :has(): the browser would restyle the whole page at every small change', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.css') ? [p] : [] })
  // splits a selector list, and a selector into its parts, outside of brackets only
  const split = (s: string, at: RegExp) => { const out = ['']; let depth = 0; for (const c of s) { if (c === '(' || c === '[') depth++; if (c === ')' || c === ']') depth--; if (!depth && at.test(c)) out.push(''); else out[out.length - 1] += c } return out.map(x => x.trim()).filter(Boolean) }
  const slow: string[] = []
  for (const f of files('src')) for (const m of readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)) for (const sel of split(m[1]!, /,/)) {
    if (!sel.includes(':has(') || sel.startsWith('@')) continue
    const last = split(sel, /[\s>~+]/).pop()!, outside = last.replace(/:(not|has)\((?:[^()]|\([^()]*\))*\)/g, '')
    if (!last.includes(':has(') && !/^[a-z]|[.#[]|:is\(|:where\(/i.test(outside)) slow.push(`${f}: ${sel}`)
  }
  assert.deepEqual(slow, [])
})
