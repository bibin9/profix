import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedData } from '../src/lib/seed'
import { balance, buildIndex, invoiceBalance, avgCostAsOf, soReserves, deliveredQty, type Index } from '../src/lib/engine'
import { demandForecast, paymentRisk } from '../src/lib/ai'
import { demoAllocation } from '../src/lib/backorders'
import { SOURCES } from '../src/reports/reportBuilder'
import { addDays, daysBetween, fmtAED, round2, today } from '../src/lib/util'
import type { Data } from '../src/lib/types'

/* Speed review 9 Dec: the forecast, payment risk, order allocation, average cost and report rows now look records up
   instead of searching the whole books for each one. Each must give exactly what it gave before, on the sample books
   and on books grown to thousands of moves, invoices and receipts. The functions as they were are kept here. */

function demandForecastBefore(d: Data, on = today()) {
  const from = addDays(on, -84)
  const out = d.items.map(it => {
    const weeks = Array(12).fill(0) as number[]
    for (const m of d.movements) if (m.sku === it.sku && m.kind === 'ISSUE' && m.date > from && m.date <= on) weeks[Math.min(11, Math.floor(daysBetween(from, m.date) / 7))] += -m.qty
    const first = weeks.slice(0, 6).reduce((s, x) => s + x, 0) / 6, last = weeks.slice(6).reduce((s, x) => s + x, 0) / 6
    const trend = first ? (last - first) / first : last ? 1 : 0
    const weekly = round2(last * (1 + Math.max(-0.5, Math.min(0.5, trend)) / 2))
    const next4 = Math.ceil(weekly * 4)
    const stock = d.warehouses.reduce((s, w) => s + balance(d, it.sku, w.id), 0)
    const cover = weekly > 0 ? round2(stock / weekly) : Infinity
    const order = Math.max(0, Math.ceil(next4 + it.reorderLevel - stock))
    return { sku: it.sku, name: it.name, weeks, weekly, trend: round2(trend * 100), next4, stock, cover, order, value: round2(order * it.cost) }
  })
  return out.filter(x => x.weeks.some(Boolean)).sort((a, b) => a.cover - b.cover)
}
function paymentRiskBefore(d: Data, on = today()) {
  return d.customers.filter(c => !c.internal).map(c => {
    const invs = d.invoices.filter(i => i.customerId === c.id)
    const lates: number[] = []
    for (const i of invs) {
      const pays = d.payments.filter(p => p.kind === 'receipt' && p.allocations.some(a => a.docId === i.id)).map(p => p.date).sort()
      if (invoiceBalance(i) <= 0.005 && pays.length) lates.push(daysBetween(i.dueDate, pays[pays.length - 1]))
    }
    const open = invs.filter(i => invoiceBalance(i) > 0.005)
    const owed = round2(open.reduce((s, i) => s + invoiceBalance(i), 0))
    const overdue = round2(open.filter(i => i.dueDate < on).reduce((s, i) => s + invoiceBalance(i), 0))
    const avgLate = lates.length ? round2(lates.reduce((s, x) => s + x, 0) / lates.length) : 0
    const oldest = open.length ? Math.max(0, ...open.map(i => daysBetween(i.dueDate, on))) : 0
    const score = Math.round(Math.min(100, Math.max(0, avgLate) * 1.2 + (owed ? overdue / owed * 40 : 0) + Math.min(30, oldest / 3)))
    const why = [avgLate > 5 && `pays ${avgLate} days late on average`, overdue > 0 && `${fmtAED(overdue)} overdue`, oldest > 30 && `oldest ${oldest} days past due`].filter(Boolean) as string[]
    return { id: c.id, name: c.name, invoices: invs.length, avgLate, owed, overdue, score, level: score >= 60 ? 'High' : score >= 30 ? 'Medium' : 'Low', why }
  }).filter(r => r.invoices).sort((a, b) => b.score - a.score)
}
function demoAllocationBefore(d: Data) {
  const stockItem = (sku: string) => { const it = d.items.find(i => i.sku === sku); return !!it && !it.kind }
  const sourceArrived = (s?: { type?: string; id?: string }) => {
    if (!s?.id) return false
    if (s.type === 'po') return (d.pos.find(p => p.id === s.id)?.lines ?? []).some(l => l.received > 0)
    return (d.transfers.find(t => t.id === s.id)?.lines ?? []).some(l => l.received > 0)
  }
  const out = new Map<string, Map<string, { sku: string; ordered: number; delivered: number; allocated: number; backOrdered: number }>>()
  const want: { so: Data['salesOrders'][number]; sku: string; ordered: number; delivered: number; left: number; first: boolean }[] = []
  for (const so of d.salesOrders) {
    if (!soReserves(so)) continue
    for (const l of so.lines) {
      if (!stockItem(l.sku)) continue
      const delivered = deliveredQty(so, l.sku)
      want.push({ so, sku: l.sku, ordered: l.qty, delivered, left: Math.max(0, l.qty - delivered), first: sourceArrived(so.boSources?.[l.sku]) })
    }
  }
  want.sort((a, b) => Number(b.first) - Number(a.first) || a.so.date.localeCompare(b.so.date) || a.so.no.localeCompare(b.so.no))
  const pool = new Map<string, number>()
  for (const w of want) {
    const k = `${w.sku}|${w.so.wh}`
    if (!pool.has(k)) pool.set(k, Math.max(0, balance(d, w.sku, w.so.wh)))
    const allocated = Math.min(w.left, pool.get(k)!)
    pool.set(k, pool.get(k)! - allocated)
    const m = out.get(w.so.id) ?? new Map()
    m.set(w.sku, { sku: w.sku, ordered: w.ordered, delivered: w.delivered, allocated, backOrdered: w.left - allocated })
    out.set(w.so.id, m)
  }
  return out
}
function avgCostAsOfBefore(idx: Index, sku: string, asOf: string) {
  const tl = idx.avgTimeline.get(sku)
  let v = idx.items.get(sku)?.cost ?? 0
  if (!tl) return v
  for (const e of tl) { if (e.date > asOf) break; v = e.avg }
  return v
}

/** The sample books grown to a busy year: thousands of moves, invoices with receipts (some paid late, some in part), and open orders. */
function bigBooks(): Data {
  const d = seedData()
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!
  const skus = d.items.map(i => i.sku), whs = d.warehouses.map(w => w.id), custs = d.customers.map(c => c.id)
  const start = addDays(today(), -200)
  let seq = d.movements.length
  for (let k = 0; k < 6000; k++) {
    const date = addDays(start, Math.floor(rnd() * 200)), sku = pick(skus), wh = pick(whs)
    const issue = rnd() < 0.6
    d.movements.push({ id: `bm-${k}`, seq: ++seq, date, sku, wh, qty: issue ? -(1 + Math.floor(rnd() * 9)) : 5 + Math.floor(rnd() * 40) + rnd() / 3,
      kind: issue ? 'ISSUE' : 'RECEIPT', docType: issue ? 'DN' : 'GRN', docId: `bd-${k}`, docNo: `BD-${k}`, refNo: `BD-${k}`, unitCost: 3 + rnd() * 50 })
  }
  for (let k = 0; k < 1500; k++) {
    const date = addDays(start, Math.floor(rnd() * 200)), total = round2(100 + rnd() * 5000)
    const id = `bi-${k}`, paid = rnd() < 0.7 ? total : rnd() < 0.5 ? round2(total / 2) : 0
    d.invoices.push({ id, no: `BI-${k}`, date, dueDate: addDays(date, 30), customerId: pick(custs), branchId: d.branches[0]!.id, net: round2(total / 1.05), vat: round2(total - total / 1.05), total, paid,
      lines: [{ sku: pick(skus), qty: 1 + Math.floor(rnd() * 5), price: round2(10 + rnd() * 90) }] })
    if (paid) {
      d.payments.push({ id: `bp-${k}`, no: `BP-${k}`, date: addDays(date, Math.floor(rnd() * 70)), kind: 'receipt', partyId: '', bankAccount: '1110', amount: paid, ref: '', allocations: [{ docId: id, amount: paid }] })
      if (rnd() < 0.2) d.payments.push({ id: `bq-${k}`, no: `BQ-${k}`, date: addDays(date, Math.floor(rnd() * 90)), kind: 'receipt', partyId: '', bankAccount: '1120', amount: 1, ref: '', allocations: [{ docId: id, amount: 0.5 }, { docId: id, amount: 0.5 }] })
    }
  }
  const so0 = d.salesOrders[0]
  for (let k = 0; k < 400 && so0; k++) d.salesOrders.push({ ...so0, id: `bs-${k}`, no: `BS-${k}`, date: addDays(start, Math.floor(rnd() * 200)), wh: pick(whs), status: 'Confirmed',
    lines: [{ sku: pick(skus), qty: 1 + Math.floor(rnd() * 30), price: 20 }, { sku: pick(skus), qty: 1 + Math.floor(rnd() * 30), price: 20 }].filter((l, i, a) => a.findIndex(x => x.sku === l.sku) === i) })
  return d
}

for (const [name, make] of [['the sample books', seedData], ['a busy year', bigBooks]] as const) {
  test(`speed fixes give exactly the same figures: ${name}`, () => {
    const d = make()
    assert.ok(demandForecast(d).length > 0 && paymentRisk(d).length > 0, 'the books have something to forecast and score')
    assert.deepStrictEqual(demandForecast(d), demandForecastBefore(d))
    assert.deepStrictEqual(paymentRisk(d), paymentRiskBefore(d))
    assert.deepStrictEqual(demoAllocation(d), demoAllocationBefore(d))
    const idx = buildIndex(d)
    const dates = [addDays(today(), -400), addDays(today(), -150), addDays(today(), -60), addDays(today(), -1), today(), addDays(today(), 30)]
    for (const it of d.items) for (const dt of dates) assert.equal(avgCostAsOf(idx, it.sku, dt), avgCostAsOfBefore(idx, it.sku, dt), `${it.sku} on ${dt}`)
    assert.equal(avgCostAsOf(idx, 'NO-SUCH-SKU', today()), avgCostAsOfBefore(idx, 'NO-SUCH-SKU', today()))
  })
}

test('report rows for sales invoices, invoice items and bills keep the order, warehouse and PO of each document', () => {
  const d = bigBooks()
  const idx = buildIndex(d)
  for (const id of ['sales-invoices', 'sales-items', 'purchase-bills']) {
    const src = SOURCES.find(s => s.id === id)!
    const rows = src.rows(idx)
    assert.ok(rows.length > 0, id)
    if (id === 'sales-invoices') for (const r of rows) { const inv = d.invoices.find(i => i.id === r._open.id)!; assert.equal(r.so, d.salesOrders.find(s => s.id === inv.soId)?.no ?? '') }
    if (id === 'purchase-bills') for (const r of rows) { const b = d.bills.find(x => x.id === r._open.id)!; assert.equal(r.po, d.pos.find(p => p.id === b.poId)?.no ?? '') }
    if (id === 'sales-items') for (const r of rows) {
      const inv = d.invoices.find(i => i.id === r._open.id)!; const so = d.salesOrders.find(s => s.id === inv.soId)
      assert.equal(r.warehouse, so ? idx.whs.get(so.wh)?.name : '')
      assert.equal(r.cost, round2(r.qty * avgCostAsOfBefore(idx, r.sku, inv.date)))
    }
  }
})
