/* PROfixs Assist: forecasting, risk scoring, anomaly checks, estimate memory and plain-language questions, chosen
   by industry. Everything here runs on the company's own records inside the browser (moving averages with trend,
   payment-history scoring, statistical outliers, nearest-match search) so the demo works offline; in production
   the "Ask" box and the explanations would call a language model on top of the same functions. */
import type { Data } from './types'
import type { Index } from './engine'
import { invoiceBalance, createEnquiry, quoteEnquiry, createPO, PostingError } from './engine'
import { projectSummary } from './projects'
import { industriesOf, type IndustryId } from './industry'
import { onOrderQty } from './onorder'
import { addDays, daysBetween, fmtAED, round2, today } from './util'

/* ---------------- demand forecast and reorder ---------------- */
/** Weekly issues for the last 12 weeks, a trend-adjusted forecast for the next 4, and what to order. */
export function demandForecast(d: Data, on = today()) {
  const from = addDays(on, -84)
  // one pass over the stock moves instead of one per item and warehouse (speed review 9 Dec: 5 s for 2,000 items and a
  // year of moves); sums are added in the same order as before, so every figure is the same
  const weeksOf = new Map<string, number[]>(), qtyAt = new Map<string, number>()
  for (const m of d.movements) {
    if (m.kind === 'ISSUE' && m.date > from && m.date <= on) {
      let w = weeksOf.get(m.sku); if (!w) weeksOf.set(m.sku, w = Array(12).fill(0) as number[])
      w[Math.min(11, Math.floor(daysBetween(from, m.date) / 7))] += -m.qty
    }
    const k = `${m.sku}\u0000${m.wh}`; qtyAt.set(k, (qtyAt.get(k) ?? 0) + m.qty)
  }
  const out = d.items.map(it => {
    const weeks = weeksOf.get(it.sku) ?? Array(12).fill(0) as number[]
    const first = weeks.slice(0, 6).reduce((s, x) => s + x, 0) / 6, last = weeks.slice(6).reduce((s, x) => s + x, 0) / 6
    const trend = first ? (last - first) / first : last ? 1 : 0
    const weekly = round2(last * (1 + Math.max(-0.5, Math.min(0.5, trend)) / 2))
    const next4 = Math.ceil(weekly * 4)
    const stock = d.warehouses.reduce((s, w) => s + (qtyAt.get(`${it.sku}\u0000${w.id}`) ?? 0), 0)
    const cover = weekly > 0 ? round2(stock / weekly) : Infinity
    const order = Math.max(0, Math.ceil(next4 + it.reorderLevel - stock))
    return { sku: it.sku, name: it.name, weeks, weekly, trend: round2(trend * 100), next4, stock, cover, order, value: round2(order * it.cost) }
  })
  return out.filter(x => x.weeks.some(Boolean)).sort((a, b) => a.cover - b.cover)
}

/** Items a store holds, or has held, that can now fill less than their reorder level: the list the smart alert names, whether
 *  they sold lately or not. What is already on order for the store comes off what to order. */
export function underReorder(idx: Index) {
  const d = idx.data, moved = new Set(d.movements.map(m => `${m.sku}|${m.wh}`))
  return d.warehouses.flatMap(w => d.items.filter(i => i.reorderLevel > 0 && !i.hasVariants && moved.has(`${i.sku}|${w.id}`)).map(i => {
    const free = round2((idx.balance.get(`${i.sku}|${w.id}`) ?? 0) - (idx.reserved.get(`${i.sku}|${w.id}`) ?? 0)), coming = onOrderQty(d, i.sku, w.id)
    return { sku: i.sku, wh: w.id, free, level: i.reorderLevel, coming, order: Math.max(0, Math.ceil(i.reorderLevel - free - coming)) }
  }).filter(x => x.free < x.level))
}

/* ---------------- late-payment risk ---------------- */
/** Each customer's habit (average days paid after due), open balance and a 0–100 risk score. */
export function paymentRisk(d: Data, on = today()) {
  // invoices by customer and receipt dates by invoice, looked up instead of searched for each one (speed review 9 Dec),
  // in the same order as before
  const invsOf = new Map<string, typeof d.invoices>()
  for (const i of d.invoices) { const a = invsOf.get(i.customerId); if (a) a.push(i); else invsOf.set(i.customerId, [i]) }
  const paidOn = new Map<string, string[]>()
  for (const p of d.payments) {
    if (p.kind !== 'receipt') continue
    for (const id of new Set(p.allocations.map(a => a.docId))) { const a = paidOn.get(id); if (a) a.push(p.date); else paidOn.set(id, [p.date]) }
  }
  return d.customers.filter(c => !c.internal).map(c => {
    const invs = invsOf.get(c.id) ?? []
    const lates: number[] = []
    for (const i of invs) {
      const pays = [...(paidOn.get(i.id) ?? [])].sort()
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

/* ---------------- anomalies ---------------- */
/** Bills far above the supplier's usual amount, likely duplicates, and journals on weekends or round sums. */
export function anomalies(d: Data) {
  const out: { kind: string; ref: string; detail: string; severity: 'High' | 'Medium' }[] = []
  const bySup = new Map<string, number[]>()
  for (const b of d.bills) bySup.set(b.supplierId, [...(bySup.get(b.supplierId) ?? []), b.net])
  for (const b of d.bills) {
    const xs = bySup.get(b.supplierId)!
    if (xs.length >= 4) {
      const mean = xs.reduce((s, x) => s + x, 0) / xs.length, sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length)
      if (sd && (b.net - mean) / sd > 2.5) out.push({ kind: 'Unusual amount', ref: b.no, detail: `${round2(b.net)} against a usual ${round2(mean)} from ${d.suppliers.find(s => s.id === b.supplierId)?.name}`, severity: 'Medium' })
    }
    const twin = d.bills.find(o => o.id < b.id && o.supplierId === b.supplierId && Math.abs(o.net - b.net) < 0.01 && Math.abs(daysBetween(o.date, b.date)) <= 7)
    if (twin) out.push({ kind: 'Possible duplicate', ref: b.no, detail: `Same supplier and amount as ${twin.no} within a week`, severity: 'High' })
  }
  for (const j of d.journals.filter(x => !x.auto)) {
    const wd = new Date(j.date + 'T00:00:00Z').getUTCDay()
    const amt = j.lines.reduce((s, l) => s + l.debit, 0)
    if (wd === 6) out.push({ kind: 'Weekend posting', ref: j.no, detail: `Manual journal on a Saturday: ${j.memo}`, severity: 'Medium' })
    if (amt >= 10000 && amt % 1000 === 0) out.push({ kind: 'Round-sum journal', ref: j.no, detail: `${amt} posted by hand: ${j.memo}`, severity: 'Medium' })
  }
  return out
}

/* ---------------- projects: cost to complete ---------------- */
/** Earned value: progress against cost gives a cost performance index and the estimate at completion. */
export function projectForecast(idx: Index) {
  return (idx.data.projects ?? []).filter(p => p.status === 'Open' && p.budgetCost > 0).map(p => {
    const s = projectSummary(idx, p.id)
    const earned = p.budgetCost * s.progress
    const cpi = s.cost > 0 && earned > 0 ? earned / s.cost : null
    const eac = cpi ? round2(p.budgetCost / cpi) : null
    const overrun = eac ? round2(eac - p.budgetCost) : null
    return { id: p.id, no: p.no, name: p.name, budget: p.budgetCost, spent: s.cost, progress: Math.round(s.progress * 100), cpi: cpi ? round2(cpi) : null, eac, overrun, risk: cpi !== null && cpi < 0.9 ? 'Over budget' : cpi !== null && cpi < 1 ? 'Watch' : 'On track' }
  })
}

/* ---------------- estimate memory ---------------- */
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9² ]/g, ' ').split(/\s+/).filter(w => w.length > 2))
/** Past BOQ lines most like a new description, with their rates, so an estimator starts from experience. */
export function suggestRates(d: Data, description: string, unit?: string) {
  const want = words(description)
  if (!want.size) return []
  const seen: { est: string; description: string; unit: string; matRate: number; labourHrs: number; crew: string; score: number }[] = []
  for (const e of d.estimates ?? []) for (const l of e.lines) {
    const w = words(l.description); const common = [...want].filter(x => w.has(x)).length
    const score = common / Math.max(want.size, w.size) + (unit && unit === l.unit ? 0.2 : 0)
    if (common) seen.push({ est: `${e.no} rev ${e.rev}`, description: l.description, unit: l.unit, matRate: l.matRate * l.matPer, labourHrs: l.labourHrs, crew: l.crew, score: round2(score) })
  }
  return seen.sort((a, b) => b.score - a.score).slice(0, 3)
}

/* ---------------- ask in plain language ---------------- */
export interface Action { label: string; kind: 'quote' | 'po'; customerId?: string; supplierId?: string; wh: string; lines: { sku: string; qty: number; price: number }[]; groups?: { supplierId: string; /** its own store, where not the one above */ wh?: string; lines: { sku: string; qty: number; price: number }[] }[] }
export interface Answer { text: string; go?: { module: string; page: string }; action?: Action }

/** Find the customer or supplier a sentence names: the most name words in common, ignoring company suffixes. */
const nameWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !['llc', 'fze', 'fzco', 'co', 'the', 'and', 'for', 'with', 'from', 'of', 'trading', 'llc.', 'company', 'spc'].includes(w))
function findParty<T extends { id: string; name: string; code?: string }>(list: T[], phrase: string): T | undefined {
  const want = nameWords(phrase)
  if (!want.length) return undefined
  const scored = list.map(p => { const w = nameWords(p.name); const hit = want.filter(x => w.some(y => y === x || (x.length >= 4 && y.startsWith(x)))).length + (p.code && phrase.toUpperCase().includes(p.code.toUpperCase()) ? 2 : 0) + (w.map(x => x[0]).join('') === want.join('') ? 2 : 0); return { p, hit } }).filter(x => x.hit > 0).sort((a, b) => b.hit - a.hit)
  return scored[0]?.p
}
/** Lines for a repeat quote: what the customer bought last month (or the last 90 days), at the price they paid. */
export function repeatLines(d: Data, customerId: string, on = today()) {
  const m = addDays(`${on.slice(0, 7)}-01`, -1).slice(0, 7)
  const pick = (f: (dt: string) => boolean) => {
    const agg = new Map<string, { qty: number; price: number; date: string }>()
    for (const i of d.invoices.filter(x => x.customerId === customerId && f(x.date)).sort((a, b) => a.date.localeCompare(b.date))) for (const l of i.lines ?? []) {
      const x = agg.get(l.sku) ?? { qty: 0, price: l.price, date: i.date }; x.qty += l.qty; x.price = l.price; x.date = i.date; agg.set(l.sku, x)
    }
    return [...agg].filter(([sku]) => !d.items.find(i => i.sku === sku)?.hasVariants).sort((a, b) => b[1].qty * b[1].price - a[1].qty * a[1].price).slice(0, 8).map(([sku, x]) => ({ sku, qty: x.qty, price: x.price }))
  }
  const last = pick(dt => dt.startsWith(m))
  return last.length ? { lines: last, basis: 'last month' } : { lines: pick(dt => dt > addDays(on, -90)), basis: 'the last 90 days' }
}
/** Carry out an action the assistant proposed, after the person presses the button. Creates drafts only. */
export function runAction(d: Data, a: Action, by: string, owner: string): { docNo: string; module: string; page: string } {
  if (a.kind === 'quote') {
    const e = createEnquiry(d, { customerId: a.customerId!, source: 'Email', subject: 'Repeat order, prepared by PROfixs Assist', owner, wh: a.wh, lines: a.lines })
    const q = quoteEnquiry(d, e.id, { lines: a.lines, draft: true, by })
    return { docNo: q.no, module: 'sales', page: 'quotations' }
  }
  const nos: string[] = []
  for (const g of a.groups ?? []) nos.push(createPO(d, { supplierId: g.supplierId, wh: g.wh ?? a.wh, lines: g.lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.price })), note: 'Reorder proposed by PROfixs Assist from the demand forecast' }).no)
  if (!nos.length) throw new PostingError('Nothing to order.')
  return { docNo: nos.join(', '), module: 'procurement', page: 'orders' }
}
/** Understands common questions and answers them from the books, pointing to the screen with the detail. */
export function ask(idx: Index, q: string, on = today()): Answer {
  const d = idx.data, s = q.toLowerCase()
  const inds = industriesOf(d.company)
  const quote = s.match(/(?:create|make|draft|prepare|raise|send|new)\s+(?:a\s+|an\s+)?(?:repeat\s+)?(?:quote|quotation)\s+(?:for|to)\s+(.+?)(?:\s+(?:with|using|at|based)\b.*)?$/)
  if (quote) {
    const c = findParty(d.customers.filter(x => !x.internal && x.id !== 'c-walkin'), quote[1])
    if (!c) return { text: `I could not find a customer called "${quote[1]}". Try part of the name as it is in Customers.` }
    const r = repeatLines(d, c.id, on)
    if (!r.lines.length) return { text: `${c.name} has bought nothing in the last 90 days, so there is nothing to repeat. Start the quotation from an enquiry.`, go: { module: 'sales', page: 'enquiries' } }
    const net = r.lines.reduce((t, l) => t + l.qty * l.price, 0)
    return { text: `Draft quotation for ${c.name} with what they bought ${r.basis} at the prices they paid: ${r.lines.map(l => `${l.qty} × ${l.sku} @ ${l.price}`).join(', ')}. Net ${fmtAED(net)}. It stays a draft until you send it.`, action: { label: 'Create the draft quotation', kind: 'quote', customerId: c.id, wh: d.warehouses[0].id, lines: r.lines } }
  }
  if (/(order|reorder|restock|raise|create|make).*(low stock|purchase order|\bpos?\b|reorder|restock|running low)|reorder/.test(s) && inds.some(i => i !== 'services')) {
    const from = s.match(/from\s+(.+)$/)
    const sup = from ? findParty(d.suppliers.filter(x => !x.internal), from[1]) : undefined
    const lastSup = (sku: string) => [...d.pos].filter(p => p.lines.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date))[0]
    const main = d.warehouses[0]?.id ?? '', cost = (sku: string) => d.items.find(i => i.sku === sku)!.cost
    const row = (sku: string, qty: number, wh: string) => { const po = lastSup(sku); return { sku, qty, wh, supplierId: po?.supplierId ?? '', price: po?.lines.find(l => l.sku === sku)?.cost ?? cost(sku) } }
    // what the forecast asks for, then what is under its reorder level without having sold lately, for the store it is short in
    const fc = demandForecast(d, on).filter(x => x.order > 0 && !d.items.find(i => i.sku === x.sku)?.hasVariants).map(x => row(x.sku, x.order, main))
    const under = underReorder(idx).filter(x => !fc.some(f => f.sku === x.sku)), all = [...fc, ...under.filter(x => x.order > 0).map(x => row(x.sku, x.order, x.wh))]
    const need = all.filter(x => x.supplierId && (!sup || x.supplierId === sup.id)), orphan = sup ? [] : all.filter(x => !x.supplierId)
    const noSup = orphan.length ? ` ${orphan.map(x => `${x.qty} × ${x.sku}`).join(', ')}: never bought before, so there is no supplier to order from yet. Raise a purchase order and choose one.` : ''
    const coming = sup ? [] : under.filter(x => x.order === 0)
    const onWay = coming.length ? ` ${coming.map(x => x.sku).join(', ')}: under the reorder level, and what is already on order covers it.` : ''
    if (!need.length) return { text: sup ? `Nothing from ${sup.name} needs ordering: stock covers the next four weeks.` : noSup || onWay ? `Under the reorder level:${noSup}${onWay}` : 'Stock covers the next four weeks of demand. Nothing to order.', ...(noSup || onWay ? { go: { module: 'reports', page: 'low-stock' } } : {}) }
    const groups = [...new Set(need.map(n => `${n.supplierId}|${n.wh}`))].map(k => { const [supplierId, wh] = k.split('|') as [string, string]; return { supplierId, wh, lines: need.filter(n => n.supplierId === supplierId && n.wh === wh).map(n => ({ sku: n.sku, qty: n.qty, price: n.price })) } })
    const val = need.reduce((t, n) => t + n.qty * n.price, 0), whName = (id: string) => d.warehouses.find(w => w.id === id)?.name ?? id, stores = [...new Set(groups.map(g => g.wh))]
    return { text: `Reorder from the demand forecast${under.length ? ' and the reorder levels' : ''}: ${groups.map(g => `${d.suppliers.find(x => x.id === g.supplierId)?.name}${stores.length > 1 ? ` (${whName(g.wh)})` : ''}: ${g.lines.map(l => `${l.qty} × ${l.sku}`).join(', ')}`).join('; ')}.${d.costRestricted ? '' : ` About ${fmtAED(val)} at the last prices paid`}${stores.length > 1 ? '' : `${d.costRestricted ? ' Into' : ', into'} ${whName(stores[0]!)}`}.${noSup}${onWay}`, action: { label: groups.length > 1 ? `Raise ${groups.length} purchase orders` : 'Raise the purchase order', kind: 'po', wh: main, lines: need.map(n => ({ sku: n.sku, qty: n.qty, price: n.price })), groups } }
  }
  if (/(who|which).*(owe|overdue|late)|overdue|receivable/.test(s)) {
    const r = paymentRisk(d, on).filter(x => x.owed > 0).slice(0, 3)
    return { text: r.length ? `Most at risk: ${r.map(x => `${x.name} owes ${fmtAED(x.owed)}${x.overdue ? ` (${fmtAED(x.overdue)} overdue)` : ''}`).join('; ')}.` : 'Nobody owes you anything right now.', go: { module: 'finance', page: 'receivables' } }
  }
  if (/(low|out of|run out|reorder|stock)/.test(s)) {
    const f = demandForecast(d, on).filter(x => x.order > 0).slice(0, 3)
    const u = underReorder(idx).filter(x => !f.some(y => y.sku === x.sku)).slice(0, 5)
    const low = u.length ? `Under the reorder level: ${u.map(x => `${x.sku} (${x.free} free in ${d.warehouses.find(w => w.id === x.wh)?.name}, reorder level ${x.level})`).join('; ')}.` : ''
    return { text: f.length ? `Order soon: ${f.map(x => `${x.sku} (${x.stock} left, about ${x.cover === Infinity ? 'no' : x.cover} weeks of cover; order ${x.order})`).join('; ')}.${low ? ` ${low}` : ''}` : low || 'Stock covers the next four weeks of demand.', go: { module: 'reports', page: 'low-stock' } }
  }
  if (/(sales|revenue|sold).*(month|week|year)|this month|last month/.test(s)) {
    const last = /last month/.test(s), m = last ? addDays(`${on.slice(0, 7)}-01`, -1).slice(0, 7) : on.slice(0, 7)
    const inv = d.invoices.filter(i => i.date.startsWith(m))
    const top = new Map<string, number>(); for (const i of inv) top.set(i.customerId, (top.get(i.customerId) ?? 0) + i.net)
    const best = [...top].sort((a, b) => b[1] - a[1])[0]
    return { text: `Sales ${last ? 'last month' : 'this month'}: ${fmtAED(inv.reduce((t, i) => t + i.net, 0))} over ${inv.length} invoices${best ? `; biggest customer ${d.customers.find(c => c.id === best[0])?.name} at ${fmtAED(best[1])}` : ''}.`, go: { module: 'reports', page: 'insights' } }
  }
  if (/(project|job).*(budget|over|cost)|overrun/.test(s)) {
    const p = projectForecast(idx).sort((a, b) => (a.cpi ?? 9) - (b.cpi ?? 9))[0]
    return { text: p ? `${p.no} ${p.name} is ${p.progress}% done with ${fmtAED(p.spent)} spent of ${fmtAED(p.budget)}; ${p.eac ? `at this rate it finishes at ${fmtAED(p.eac)} (${p.risk.toLowerCase()})` : 'too early to forecast'}.` : 'No open projects with a budget.', go: { module: 'projects', page: 'list' } }
  }
  if (/(visa|emirates id|passport|expir)/.test(s)) {
    const soon = d.employees.filter(e => e.status !== 'Left' && daysBetween(on, e.visaExpiry) <= 60).sort((a, b) => a.visaExpiry.localeCompare(b.visaExpiry))
    return { text: soon.length ? `${soon.length} visas expire within 60 days; first ${soon[0].name} on ${soon[0].visaExpiry}.` : 'No visas expire in the next 60 days.', go: { module: 'hr', page: 'documents' } }
  }
  if (/(cash|bank|money)/.test(s)) {
    const bank = d.accounts.filter(a => a.bank).map(a => a.code)
    return { text: `Cash in bank and petty cash is on the Cash Flow and Bank screens; ${d.invoices.filter(i => invoiceBalance(i) > 0).length} customer invoices are still open.`, go: { module: 'finance', page: bank.length ? 'cash-flow' : 'bank' } }
  }
  return { text: 'Try: "who owes us the most?", "what will run out of stock?", "sales last month", "which project is over budget?" or "visas expiring".' }
}

/** Which assistants a company sees, by its industries. */
export function assistantsFor(inds: IndustryId[]) {
  const has = (...x: IndustryId[]) => x.some(i => inds.includes(i))
  return { forecast: has('trading', 'retail', 'manufacturing', 'contracting'), risk: has('trading', 'services', 'manufacturing', 'contracting'), projects: has('services', 'contracting'), estimates: has('contracting'), anomalies: true }
}
export const companyAssistants = (d: Data) => assistantsFor(industriesOf(d.company))

/* ---------------- demo data ---------------- */
/** A freight bill keyed in twice under two invoice numbers, for the checks to catch. */
export function seedAssist(T: string, bill: (p: { supplierId: string; supplierRef: string; account: string; net: number; date: string; memo: string }) => void) {
  try {
    bill({ supplierId: 's5', supplierRef: 'GFC-24811', account: '6200', net: 1850, date: addDays(T, -6), memo: 'Container clearing, Jebel Ali' })
    bill({ supplierId: 's5', supplierRef: 'GFC-24811A', account: '6200', net: 1850, date: addDays(T, -3), memo: 'Container clearing, Jebel Ali' })
  } catch { /* period closed */ }
}
