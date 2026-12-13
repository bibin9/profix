import { test } from 'node:test'
import assert from 'node:assert/strict'
import { itemChecks, type ItemLike } from '../src/lib/itemChecks'

/* Stream J (BR-69): the item data checks work from a word index instead of comparing every item with every other one.
   The answer must be exactly what the pairwise comparison gave; this is that comparison, as it was. */
const STOP = new Set(['and', 'with', 'for', 'the', 'pcs', 'set', 'pack', 'box', 'new', 'per', 'roll', 'size', 'type', 'mm', 'cm'])
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && /[a-z]/.test(w) && !STOP.has(w)))
function pairwise(items: ItemLike[]) {
  const rows = items.filter(i => !i.inactive).filter(i => (i.category ?? '').trim()).map(i => ({ i, cat: i.category!.trim(), w: words(i.name) }))
  const out: { sku: string; category: string; looksLike: string }[] = []
  for (const r of rows) {
    if (!r.w.size) continue
    const hits = new Map<string, { n: number; w: Set<string> }>()
    for (const o of rows) {
      if (o === r) continue
      const shared = [...o.w].filter(w => r.w.has(w))
      if (!shared.length) continue
      const h = hits.get(o.cat.toLowerCase()) ?? { n: 0, w: new Set<string>() }
      h.n++; shared.forEach(w => h.w.add(w)); hits.set(o.cat.toLowerCase(), h)
    }
    if (hits.get(r.cat.toLowerCase())) continue
    const best = [...hits].filter(([, h]) => h.n >= 2 && h.w.size >= 2).sort((a, b) => b[1].n - a[1].n)[0]
    if (best) out.push({ sku: r.i.sku, category: r.cat, looksLike: rows.find(o => o.cat.toLowerCase() === best[0])!.cat })
  }
  return out
}
// a small random generator, so the run is the same every time
const rng = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }

test('the word index finds exactly the items the pairwise comparison found (2,000 random lists)', () => {
  const r = rng(42)
  const vocab = ['a4', 'paper', 'copy', 'led', 'panel', 'bulb', 'cable', 'pvc', 'pen', 'blue', 'red', 'white', 'switch', 'gang', 'box', 'and', 'x', '80gsm', 'tray', 'double']
  const cats = ['Stationery', 'stationery', 'Lighting', 'Cables', 'Switches', ' Lighting ', '']
  for (let run = 0; run < 2000; run++) {
    const items: ItemLike[] = Array.from({ length: 3 + Math.floor(r() * 25) }, (_, k) => ({
      sku: `S${k}`, name: Array.from({ length: 1 + Math.floor(r() * 4) }, () => vocab[Math.floor(r() * vocab.length)]).join(r() < 0.5 ? ' ' : '-'),
      category: cats[Math.floor(r() * cats.length)], price: r() < 0.2 ? 0 : 5, ...(r() < 0.1 ? { inactive: true } : {}) }))
    assert.deepEqual(itemChecks(items).oddCategory, pairwise(items), `run ${run}`)
  }
})

test('50,000 items are checked in well under 3 seconds, and the same list is not worked out again', () => {
  const brands = ['Lumora', 'Voltex', 'Brightline', 'Cablix', 'Sparko']
  const types = [['LED Panel', 'Lighting'], ['Cable', 'Cables'], ['Ball Pen', 'Stationery'], ['Switch', 'Wiring Accessories']]
  const items: ItemLike[] = Array.from({ length: 50_000 }, (_, g) => { const t = types[g % 4]; return { sku: `SYN-${g}`, name: `${brands[g % 5]} ${t[0]} ${g % 20}W Model ${g % 997}`, category: t[1], price: 5 } })
  items.push({ sku: 'ODD', name: 'Lumora Ball Pen Blue', category: 'Lighting', price: 5 })
  const t0 = performance.now()
  const c = itemChecks(items)
  const ms = performance.now() - t0
  assert.ok(ms < 3000, `took ${ms} ms`)
  const t1 = performance.now()
  assert.equal(itemChecks(items), c)
  assert.ok(performance.now() - t1 < 5)
})
