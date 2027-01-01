/* The lines the grouped reports read (groupRows.ts): sales from the same posted records as Profitability & Margins and the
   Sales Register, purchases from the supplier bills and purchase returns. */
import type { Index } from '../../lib/engine'
import { NO } from '../../lib/noName'
import { countryName } from '../../lib/trade'
import { round2 } from '../../lib/util'
import type { SPurchaseLine } from '../../lib/server'
import { profitLines } from '../mis/profit'
import { areaOf, regionOf } from '../../lib/salesperf'
import { salesCtx } from '../reportBuilder'
import type { Fact } from './groupRows'

/** The name of a country kept by its code. One left blank is the UAE, as the customer and supplier forms show it. */
const land = (idx: Index, code: string | null | undefined) => { const c = code?.trim() || 'AE'; return idx.data.lists?.values.find(v => v.list === 'country' && v.code === c)?.name ?? countryName(c) }

const kept = new WeakMap<Index, Fact[]>()
/** Every invoiced line, and every returned line as a negative one. */
export function salesFacts(idx: Index): Fact[] {
  const had = kept.get(idx); if (had) return had
  const inv = new Map(idx.data.invoices.map(i => [i.id, i])), ret = new Map((idx.data.salesReturns ?? []).map(r => [r.id, r]))
  // how each invoice was paid; a return is under what it brings back
  const ctx = salesCtx(idx), modes = new Map<string, string>(), mode = (id: string) => { const i = inv.get(id); if (i && !modes.has(id)) modes.set(id, ctx.head(i).transactionMode); return modes.get(id) ?? 'Credit' }
  const out = profitLines(idx).map((l): Fact & { n: number } => {
    const [docId, n] = [l.id.slice(0, l.id.lastIndexOf('#')), Number(l.id.slice(l.id.lastIndexOf('#') + 1).replace('s', ''))], c = idx.customers.get(l.customerId)
    return { id: l.id, n, docId, doc: l.doc, open: l.kind === 'sale' ? { kind: 'invoice', id: docId } : { kind: 'srn', id: docId }, ret: l.kind === 'return', kind: l.kind === 'sale' ? 'Sales invoice' : 'Sales return', date: l.date,
      partyId: l.customerId, party: l.customer, partyType: l.customerType, partyDept: c?.department || 'No customer department', country: c ? land(idx, c.country) : 'No country', personId: l.salesmanId, person: l.salesman, branchId: l.branchId, branch: l.branch,
      sku: l.sku, item: l.item, category: l.category, itemDept: l.department, brand: l.brand, uom: idx.items.get(l.sku)?.uom ?? '', channel: l.channel,
      qty: l.qty, discount: l.discount, net: l.net, vat: 0, cost: l.cost,
      x: { segment: c?.category || NO.businessType, slab: c?.slab || NO.slab, region: regionOf(c), area: areaOf(c), sgroup: idx.items.get(l.sku)?.group || NO.group, mode: mode(l.kind === 'sale' ? docId : ret.get(docId)?.invoiceId ?? '') } }
  })
  // each line's own VAT where the books give it; otherwise the document's VAT shared over its lines, to the last fils
  const docs = new Map<string, (Fact & { n: number })[]>()
  for (const f of out) { const d = docs.get(f.docId); if (d) d.push(f); else docs.set(f.docId, [f]) }
  for (const [id, fs] of docs) {
    const i = inv.get(id), own = i?.lines?.every(l => l.lineVat !== undefined) && i.lines.length === fs.length
    if (own) { for (const f of fs) f.vat = i!.lines![f.n]!.lineVat!; continue }
    const vat = i ? i.vat : -(ret.get(id)?.vat ?? 0), net = fs.reduce((a, f) => a + f.net, 0)
    let left = vat
    fs.forEach((f, k) => { f.vat = k === fs.length - 1 ? round2(left) : net ? round2(vat * f.net / net) : 0; left -= f.vat })
  }
  kept.set(idx, out)
  return out
}

const n = (s: string | null | undefined) => Number(s ?? 0)
const clean = (s: string | null | undefined, none: string) => s?.trim() || none
/** Purchases as the server gives them: every line of the supplier bills and purchase returns of the period. */
export const purchaseFacts = (idx: Index, rows: SPurchaseLine[]): Fact[] => rows.map(l => ({
  id: `${l.docId}#${l.lineNo}`, docId: l.docId, doc: l.docNo, open: l.kind === 'return' ? { kind: 'prn', id: l.docId } : { kind: 'bill', id: l.docId }, ret: l.kind === 'return', kind: l.kind === 'return' ? 'Purchase return' : 'Purchase bill', date: l.date,
  partyId: l.supplierId, party: l.supplierName, partyType: clean(l.supplierCategory, 'No supplier category'), partyDept: '', country: land(idx, l.country), personId: l.buyerId ?? '', person: clean(l.buyerName, 'No buyer'), branchId: l.branchId, branch: l.branchName,
  sku: l.sku ?? '', item: l.itemName, category: l.sku ? clean(l.category, NO.category) : 'Expenses and charges', itemDept: '', brand: clean(l.brand, NO.brand), uom: l.uom ?? '', channel: '',
  qty: n(l.qty), discount: n(l.discount), net: n(l.net), vat: n(l.vat), cost: null }))

/** The demo books keep a bill without lines: its order's lines, shared to the bill's own amount. */
export function demoPurchases(idx: Index): Fact[] {
  const pos = new Map(idx.data.pos.map(p => [p.id, p])), out: Fact[] = []
  const who = (id: string) => { const s = idx.suppliers.get(id); return { partyId: id, party: s?.name ?? '', partyType: clean(s?.category, 'No supplier category'), partyDept: '', country: land(idx, s?.country) } }
  const it = (sku: string) => { const i = idx.items.get(sku); return { sku, item: i?.name ?? sku, category: i?.category || NO.category, itemDept: '', brand: i?.brand || NO.brand, uom: i?.uom ?? '', channel: '' } }
  for (const b of idx.data.bills) {
    const po = pos.get(b.poId ?? ''), ls = po?.lines.length ? po.lines.map(l => ({ ...it(l.sku), qty: l.qty, net: l.qty * l.cost })) : [{ sku: '', item: b.memo || 'Expense', category: 'Expenses and charges', itemDept: '', brand: NO.brand, uom: '', channel: '', qty: 1, net: b.net }]
    const tot = ls.reduce((a, l) => a + l.net, 0) || 1
    const person = (po as { by?: string } | undefined)?.by || 'No buyer'
    let net = b.net, vat = b.vat
    ls.forEach((l, k) => { const last = k === ls.length - 1, a = last ? net : round2(b.net * l.net / tot), v = last ? vat : round2(b.vat * l.net / tot); net = round2(net - a); vat = round2(vat - v)
      out.push({ ...l, id: `${b.id}#${k}`, docId: b.id, doc: b.no, open: { kind: 'bill', id: b.id }, ret: false, kind: 'Purchase bill', date: b.date, ...who(b.supplierId), personId: '', person, branchId: b.branchId, branch: idx.branches.get(b.branchId)?.name ?? NO.branch, discount: 0, net: a, vat: v, cost: null }) })
  }
  for (const r of idx.data.purchaseReturns ?? []) {
    const branchId = idx.whs.get(r.wh)?.branchId ?? '', person = (pos.get(r.poId) as { by?: string } | undefined)?.by || 'No buyer'
    let vat = r.vat
    r.lines.forEach((l, k) => { const net = round2(l.qty * l.cost), v = k === r.lines.length - 1 ? vat : round2(r.net ? r.vat * net / r.net : 0); vat = round2(vat - v)
      out.push({ ...it(l.sku), id: `${r.id}#${k}`, docId: r.id, doc: r.debitNoteNo || r.no, open: { kind: 'prn', id: r.id }, ret: true, kind: 'Purchase return', date: r.date, ...who(r.supplierId), personId: '', person, branchId, branch: idx.branches.get(branchId)?.name ?? NO.branch, qty: -l.qty, discount: 0, net: -net, vat: -v, cost: null }) })
  }
  return out
}
