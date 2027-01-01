import { noName, totalName } from '../lib/noName'
import { t as tr } from '../lib/i18n'
import { stageLabel } from '../lib/stages'
import { plainOf } from '../lib/richText'
import { ss } from '../lib/tenants'
import { serverMoveDoc } from '../lib/movedoc'
import { insideOf } from '../lib/oneHome'
/* eslint-disable @typescript-eslint/no-explicit-any */
// Report builder: pick a data source, columns, filters, group by and a chart, then save it.
// The idea follows ERPNext's "Report Builder" (any list can become a report); no ERPNext code is used.
import type { Agg, BuilderSpec, Cond, Invoice, ModuleId } from '../lib/types'
export type { BuilderSpec, Cond, Op } from '../lib/types'
import type { DrawerSpec } from '../lib/store'
import { avgCostAsOf, customerExposure, customerPriceList, deliveredQty, invoiceBalance, invoiceLines, key, notBelowZero, stockAsOf, stockTotal, type Index } from '../lib/engine'
import { billBalance, billPoIds, journalFor } from '../lib/accounting'
import { addDays, daysBetween, round2, today } from '../lib/util'
import { costRestricted } from '../lib/costAccess'
import { retApplied, retLeft, retRefunded, retainers } from '../lib/books'
import { advLeft, advRecovered, advances } from '../lib/terms'
import { SALES_REPORTS } from './salesReportRows'
import { addMonths, areaOf, daysInMonth, regionOf, salesFacts, targetOf } from '../lib/salesperf'
import { salesmenOf } from '../lib/trade'
import { poStatusOf } from '../lib/docFacts'

export type FieldType = 'text' | 'date' | 'aed' | 'rate' | 'qty' | 'num' | 'pct'
export interface Field { key: string; label: string; type?: FieldType; /** A rate or size: never added up. */ noSum?: boolean
  /** Its total is worked out from the records in its own way, not by adding them (a stock item's available, netted over its warehouses). */ totalOf?: (rows: Row[]) => number
  /** Stock cost, or worked out from it: left out for a role that may not see cost, as everywhere else (lib/costAccess). */ cost?: boolean
  /** The items or brands on a document, joined in one text: to filter by and to show, not to group by. */ joined?: boolean }
export type Row = Record<string, any>
/** The dates a report was asked for, and the columns it shows. */
export interface ReportDates { from?: string; to?: string; columns?: string[] }
const within = (d: string | undefined, s?: ReportDates) => (!s?.from || (d ?? '') >= s.from) && (!s?.to || (!!d && d <= s.to))
export interface Source {
  id: string; label: string; module: ModuleId; doc: string; dateField?: string
  fields: Field[]; defaults: string[]; rows: (idx: Index, dates?: ReportDates) => Row[]
  /** 31 Dec ("Date range in all report"): records with no date of their own still answer to dates. 'range': their figures, or the
   *  records, are those of the period; 'asOf': they are shown as they stood at the end of one day. `periodNote` says which. */
  period?: 'range' | 'asOf'; periodNote?: string
  /** The list it reads holds only the newest documents (lib/types NewestList): the report says so when there are more. */
  newest?: import('../lib/types').NewestList
}

export const isNumeric = (t?: FieldType) => t === 'aed' || t === 'rate' || t === 'qty' || t === 'num' || t === 'pct'
const month = (d?: string) => (d ? d.slice(0, 7) : '')
/** The Monday of the week a date is in (UAE working week). */
export const weekOf = (d?: string) => { if (!d) return ''; const [y, m, x] = d.split('-').map(Number) as [number, number, number]; return addDays(d, -((new Date(Date.UTC(y, m - 1, x)).getUTCDay() + 6) % 7)) }
const year = (d?: string) => (d ? d.slice(0, 4) : '')
const status = (outstanding: number, total: number, due: string) =>
  outstanding <= 0.005 ? 'Paid' : outstanding < total - 0.005 ? (due < today() ? 'Partly paid, overdue' : 'Partly paid') : due < today() ? 'Overdue' : 'Unpaid'
/** A cost field: hidden with everything worked out from it where the role may not see cost. */
const C = (key: string, label: string, type?: FieldType, noSum?: boolean): Field => ({ ...F(key, label, type, noSum), cost: true })
const F = (key: string, label: string, type?: FieldType, noSum?: boolean): Field => ({ key, label, type, ...(noSum ? { noSum } : {}) })
/** Available or back order over several records of the stock balance: each item netted over its warehouses, as its own page does (client, 26 Dec). */
const nettedStock = (k: 'available' | 'backOrder') => (rows: Row[]) => {
  if (rows.some(r => r[k] === null)) return 0 // stock of a past day: what was reserved then is not kept
  const by = new Map<string, { onHand: number; committed: number }[]>()
  for (const r of rows) { const x = { onHand: Number(r.qty) || 0, committed: Number(r.reserved) || 0 }, a = by.get(r.sku); if (a) a.push(x); else by.set(r.sku, [x]) }
  return [...by.values()].reduce((s, x) => s + stockTotal(x)[k], 0)
}
/** Records by id, the first one kept when an id repeats (as Array.find would pick): looked up per row instead of searched (speed review 9 Dec). */
function byId<T extends { id: string }>(xs: T[]): Map<string, T> { const m = new Map<string, T>(); for (const x of xs) if (!m.has(x.id)) m.set(x.id, x); return m }
/** Point of sale or direct invoice, and how it was paid: cash or card at the till, cash the same day, or on credit. */
export function salesCtx(idx: Index) {
  const d = idx.data
  const pos = new Map((d.posSales ?? []).map(p => [p.invoiceId, p]))
  const cash = new Set(d.accounts.filter(a => a.bank && /cash|till/i.test(a.name)).map(a => a.code))
  const paidCash = new Map<string, number>()
  const invById = byId(d.invoices)
  for (const p of d.payments) if (p.kind === 'receipt' && (p.method ? p.method === 'cash' : cash.has(p.bankAccount))) for (const a of p.allocations) { const inv = invById.get(a.docId); if (inv && p.date === inv.date) paidCash.set(a.docId, (paidCash.get(a.docId) ?? 0) + a.amount) }
  // server invoices: paid on the day into a card account (card terminal, card settlements) is a card sale
  const card = new Set(d.accounts.filter(a => a.bank && /card|terminal|network/i.test(a.name)).map(a => a.code))
  const paidCard = new Map<string, number>()
  for (const p of d.payments) if (p.kind === 'receipt' && (p.method ? p.method === 'card' : card.has(p.bankAccount))) for (const a of p.allocations) { const inv = invById.get(a.docId); if (inv?.saleType && p.date === inv.date) paidCard.set(a.docId, (paidCard.get(a.docId) ?? 0) + a.amount) }
  const sm = new Map((d.salesmen ?? []).map(s => [s.id, s]))
  const head = (inv: Invoice) => {
    const p = pos.get(inv.id); const c = idx.customers.get(inv.customerId); const br = idx.branches.get(inv.branchId)
    const mode = p ? (p.card + p.cash < p.total - 0.005 ? 'Credit' : p.card > 0 && p.cash > p.change ? 'Cash + card' : p.card > 0 ? 'Credit card' : 'Cash') : (paidCard.get(inv.id) ?? 0) >= inv.total - 0.005 ? 'Credit card' : inv.saleType === 'cash' || (paidCash.get(inv.id) ?? 0) >= inv.total - 0.005 ? 'Cash' : 'Credit'
    return { transactionCode: p || inv.posShiftId ? 'POS' : 'SI', transactionMode: mode, customer: c?.name ?? (p || inv.posShiftId ? 'Walk-in customer' : ''), customerCode: c?.code ?? '', customerCity: c?.city ?? '', customerCategory: c?.category ?? '', customerType: c?.customerType ?? '', customerSlab: c?.slab ?? '',
      region: regionOf(c), customerArea: areaOf(c), salesman: sm.get(inv.salesmanId ?? '')?.name ?? '', salesmanArea: sm.get(inv.salesmanId ?? '')?.area ?? '', branchCode: br?.code ?? '', branch: br?.name }
  }
  return { head }
}

/** What the customer decided on a quotation, in the three words a sales manager asks for. A version that was revised is replaced by its next one. */
const QUOTE_DECISION: Record<string, string> = { Accepted: 'Approved', Declined: 'Rejected', Expired: 'Rejected', Revised: 'Replaced by a new version', Draft: 'Pending', 'Awaiting approval': 'Pending', 'Ready to send': 'Pending', Sent: 'Pending' }
/** The day each item last sold, from every invoice held. */
const lastSoldOf = (idx: Index, upTo = '') => { const m = new Map<string, string>(); for (const i of idx.data.invoices) if (!upTo || i.date <= upTo) for (const l of invoiceLines(idx.data, i)) if (i.date > (m.get(l.sku) ?? '')) m.set(l.sku, i.date); return m }

/** The items and brands on a document, so an invoice, bill or quotation can be found by what is on it (29 Dec, Delmon). */
const WITH_ITEMS: Field[] = [{ key: 'items', label: 'Items', joined: true }, { key: 'brands', label: 'Brands', joined: true }]
const withItems = (idx: Index, lines: { sku?: string | null; desc?: string }[]) => {
  const names = new Set<string>(), brands = new Set<string>()
  for (const l of lines) { const it = l.sku ? idx.items.get(l.sku) : undefined, n = it?.name ?? plainOf(l.desc) ?? l.sku; if (n) names.add(n); if (it?.brand) brands.add(it.brand) }
  return { items: [...names].join('; '), brands: [...brands].join('; ') }
}

export const SOURCES: Source[] = [
  {
    id: 'sales-invoices', label: 'Sales invoices', module: 'sales', doc: 'Sales Invoice', dateField: 'date',
    fields: [F('no', 'Invoice'), F('date', 'Date', 'date'), F('week', 'Week starting', 'date'), F('month', 'Month'), F('year', 'Year'), F('dueDate', 'Due date', 'date'), F('transactionCode', 'Transaction code'), F('transactionMode', 'Transaction mode'), F('customerCode', 'Customer code'), F('customer', 'Customer'), F('customerTrn', 'Customer TRN'),
      F('customerCity', 'Customer city'), F('customerCategory', 'Business type'), F('customerType', 'Customer type'), F('customerSlab', 'Customer slab'), F('region', 'Region'), F('customerArea', 'Customer area'),
      F('salesman', 'Salesman'), F('salesmanArea', 'Salesman area'), F('branch', 'Branch'), F('so', 'Sales order'),
      F('net', 'Net', 'aed'), F('vat', 'VAT 5%', 'aed'), F('total', 'Grand total', 'aed'), F('paid', 'Paid', 'aed'), F('outstanding', 'Outstanding', 'aed'), F('status', 'Status'), F('overdueDays', 'Days overdue', 'num', true), ...WITH_ITEMS],
    defaults: ['no', 'date', 'customer', 'branch', 'net', 'vat', 'total', 'outstanding', 'status'],
    rows: idx => { const x = salesCtx(idx); const soById = byId(idx.data.salesOrders); return idx.data.invoices.map(i => {
      const out = invoiceBalance(i); const c = idx.customers.get(i.customerId)
      return { ...x.head(i), ...withItems(idx, invoiceLines(idx.data, i)), _id: i.id, _open: { kind: 'invoice', id: i.id }, no: i.no, date: i.date, week: weekOf(i.date), month: month(i.date), year: year(i.date), dueDate: i.dueDate, customer: c?.name, customerTrn: c?.trn, branch: idx.branches.get(i.branchId)?.name,
        so: [i.soId, ...(i.soIds ?? [])].map(id => (id ? soById.get(id) : undefined)?.no).filter(Boolean).join(', '), net: i.net, vat: i.vat, total: i.total, paid: i.paid, outstanding: out, status: status(out, i.total, i.dueDate), overdueDays: out > 0 ? Math.max(0, daysBetween(i.dueDate, today())) : 0 }
    }) },
  },
  {
    id: 'sales-items', label: 'Sales invoice items', module: 'sales', doc: 'Sales Invoice Item', dateField: 'date',
    fields: [F('invoice', 'Invoice'), F('date', 'Date', 'date'), F('week', 'Week starting', 'date'), F('month', 'Month'), F('year', 'Year'), F('transactionCode', 'Transaction code'), F('transactionMode', 'Transaction mode'),
      F('customerCode', 'Customer code'), F('customer', 'Customer'), F('customerCity', 'Customer city'), F('customerCategory', 'Business type'), F('customerType', 'Customer type'), F('customerSlab', 'Customer slab'),
      F('region', 'Region'), F('customerArea', 'Customer area'), F('salesman', 'Salesman'), F('salesmanArea', 'Salesman area'), F('branchCode', 'Branch code'), F('branch', 'Branch'), F('warehouse', 'Warehouse'),
      F('sku', 'Item code'), F('item', 'Item'), F('brand', 'Brand'), F('division', 'Division'), F('department', 'Department'), F('category', 'Category'), F('group', 'Stock group'), F('itemType', 'Item type'),
      F('color', 'Colour'), F('finish', 'Finish'), F('size', 'Size'), F('width', 'Width (cm)', 'num', true), F('height', 'Height (cm)', 'num', true), F('substance', 'Substance (GSM)', 'num', true), F('unit', 'Unit'), F('factor', 'Pack factor', 'num', true),
      F('qty', 'Qty', 'qty'), F('listRate', 'List price', 'aed', true), F('rate', 'Unit price', 'aed', true), F('discount', 'Discount', 'aed'), F('amount', 'Amount', 'aed'), F('vat', 'VAT', 'aed'), F('totalWithVat', 'Total with VAT', 'aed'),
      C('cost', 'Cost', 'aed'), C('margin', 'Gross profit', 'aed'), C('marginPct', 'Margin %', 'pct')],
    defaults: ['invoice', 'date', 'customer', 'sku', 'item', 'qty', 'rate', 'amount', 'vat'],
    rows: idx => {
      const x = salesCtx(idx); const soById = byId(idx.data.salesOrders)
      return idx.data.invoices.flatMap(inv => {
        const so = inv.soId ? soById.get(inv.soId) : undefined
        const h = x.head(inv)
        return invoiceLines(idx.data, inv).map((l, n) => {
          const it = idx.items.get(l.sku); const amount = round2(l.qty * l.price); const cost = round2(l.qty * avgCostAsOf(idx, l.sku, inv.date))
          const vat = inv.zeroRated || !inv.vat ? 0 : round2(amount * 0.05)
          const sell = it?.sellUom ? it.uoms?.find(u => u.uom === it.sellUom) : undefined
          return { _id: inv.id + l.sku + n, _open: { kind: 'invoice', id: inv.id }, invoice: inv.no, date: inv.date, week: weekOf(inv.date), month: month(inv.date), year: inv.date.slice(0, 4), ...h,
            warehouse: so ? idx.whs.get(so.wh)?.name : '', sku: l.sku, item: it?.name, brand: it?.brand ?? '', division: it?.division ?? '', department: it?.department ?? '', category: it?.category, group: it?.group, itemType: it?.itemType ?? '',
            color: it?.color ?? '', finish: it?.finish ?? '', size: it?.size ?? (it?.paper ? `${it.paper.widthCm} × ${it.paper.lengthCm}` : ''), width: it?.paper?.widthCm ?? 0, height: it?.paper?.lengthCm ?? 0, substance: it?.paper?.gsm ?? 0,
            unit: it?.uom ?? '', factor: sell?.factor ?? 1, qty: l.qty, listRate: l.list ?? l.price, rate: l.price, discount: round2(((l.list ?? l.price) - l.price) * l.qty), amount, vat, totalWithVat: round2(amount + vat),
            cost, margin: round2(amount - cost), marginPct: amount ? (amount - cost) / amount : 0 }
        })
      })
    },
  },
  {
    id: 'purchase-bills', label: 'Purchase bills', module: 'finance', doc: 'Purchase Invoice', dateField: 'date',
    fields: [F('no', 'Bill'), F('supplierRef', 'Supplier invoice no.'), F('date', 'Date', 'date'), F('week', 'Week starting', 'date'), F('month', 'Month'), F('year', 'Year'), F('dueDate', 'Due date', 'date'), F('supplier', 'Supplier'), F('supplierTrn', 'Supplier TRN'), F('branch', 'Branch'), F('po', 'Purchase order'), F('kind', 'Type'),
      F('net', 'Net', 'aed'), F('vat', 'Input VAT', 'aed'), F('total', 'Grand total', 'aed'), F('paid', 'Paid', 'aed'), F('credits', 'Debit notes', 'aed'), F('outstanding', 'Outstanding', 'aed'), F('status', 'Status'), F('hold', 'On hold'), F('overdueDays', 'Days overdue', 'num', true), ...WITH_ITEMS],
    defaults: ['no', 'supplierRef', 'date', 'supplier', 'net', 'vat', 'total', 'outstanding', 'status'],
    rows: idx => { const poById = byId(idx.data.pos); return idx.data.bills.map(b => {
      const out = billBalance(b); const s = idx.suppliers.get(b.supplierId)
      return { ...withItems(idx, b.skus ? b.skus.map(sku => ({ sku })) : billPoIds(b).flatMap(id => poById.get(id)?.lines ?? [])), _id: b.id, _open: { kind: 'bill', id: b.id }, no: b.no, supplierRef: b.supplierRef, date: b.date, week: weekOf(b.date), month: month(b.date), year: year(b.date), overdueDays: out > 0.005 ? Math.max(0, daysBetween(b.dueDate, today())) : 0, dueDate: b.dueDate, supplier: s?.name, supplierTrn: s?.trn, branch: idx.branches.get(b.branchId)?.name,
        po: billPoIds(b).map(id => poById.get(id)?.no).filter(Boolean).join(', '), kind: b.poId ? 'Stock purchase' : 'Expense', net: b.net, vat: b.vat, total: b.total, paid: b.paid, credits: b.credits ?? 0, outstanding: out, status: b.hold && !b.releasedBy ? 'On hold' : status(out, b.total, b.dueDate), hold: b.hold && !b.releasedBy ? 'Yes' : 'No' }
    }) },
  },
  {
    id: 'po-items', label: 'Purchase order items', module: 'procurement', doc: 'Purchase Order Item', dateField: 'date', newest: 'purchaseOrders',
    fields: [F('po', 'Purchase order'), F('date', 'Date', 'date'), F('month', 'Month'), F('expected', 'Expected', 'date'), F('supplier', 'Supplier'), F('warehouse', 'Warehouse'), F('sku', 'SKU'), F('item', 'Item'), F('category', 'Category'),
      F('qty', 'Ordered', 'qty'), F('received', 'Received', 'qty'), F('pending', 'To receive', 'qty'), F('rate', 'Rate', 'aed'), F('amount', 'Amount', 'aed'), F('pendingAmount', 'Amount to receive', 'aed'), F('status', 'Status'), F('late', 'Late'), F('brand', 'Brand'), F('group', 'Stock group')],
    defaults: ['po', 'date', 'supplier', 'sku', 'qty', 'received', 'pending', 'amount', 'status'],
    rows: idx => idx.data.pos.flatMap(p => p.lines.map(l => {
      const it = idx.items.get(l.sku); const pending = p.cancelled || p.closedShort ? 0 : Math.max(0, l.qty - l.received) // nothing more comes in on an order cancelled or closed short
      return { _id: p.id + l.sku, _open: { kind: 'po', id: p.id }, po: p.no, date: p.date, month: month(p.date), expected: p.expected, supplier: idx.suppliers.get(p.supplierId)?.name, warehouse: idx.whs.get(p.wh)?.name, sku: l.sku, item: it?.name, category: it?.category, brand: it?.brand ?? '', group: it?.group ?? '',
        qty: l.qty, received: l.received, pending, rate: l.cost, amount: round2(l.qty * l.cost), pendingAmount: round2(pending * l.cost), status: poStatusOf(idx.data, p), late: pending > 0 && p.expected < today() ? 'Yes' : 'No' }
    })),
  },
  {
    id: 'so-items', label: 'Sales order items', module: 'sales', doc: 'Sales Order Item', dateField: 'date', newest: 'salesOrders',
    fields: [F('so', 'Sales order'), F('date', 'Date', 'date'), F('month', 'Month'), F('customer', 'Customer'), F('warehouse', 'Warehouse'), F('sku', 'SKU'), F('item', 'Item'), F('category', 'Category'),
      F('qty', 'Ordered', 'qty'), F('delivered', 'Delivered', 'qty'), F('pending', 'To deliver', 'qty'), F('rate', 'Rate', 'aed'), F('amount', 'Amount', 'aed'), F('status', 'Status'), F('billed', 'Invoiced'), F('salesman', 'Salesman'), F('brand', 'Brand'), F('branch', 'Branch'), F('pendingAmount', 'Amount to deliver', 'aed')],
    defaults: ['so', 'date', 'customer', 'sku', 'qty', 'delivered', 'pending', 'amount', 'status'],
    rows: idx => { const sm = new Map((idx.data.salesmen ?? []).map(x => [x.id, x.name])); return idx.data.salesOrders.flatMap(s => {
      // what went out of each item is shared over its lines in order: the demo's delivery events, or the server's delivery notes
      const left = new Map<string, number>(); for (const l of s.lines) if (!left.has(l.sku)) left.set(l.sku, deliveredQty(s, l.sku))
      const over = s.status === 'Cancelled' || !!s.closedShort
      return s.lines.map((l, n) => {
        const it = idx.items.get(l.sku), flow = s.serverFlow?.lines.find(x => x.lineNo === l.lineNo && x.sku === l.sku)
        const took = Math.min(l.qty, left.get(l.sku) ?? 0); left.set(l.sku, round2((left.get(l.sku) ?? 0) - took))
        const delivered = flow ? Math.max(flow.delivered, 0) : took
        // a service or other non-stock line is never delivered, so it is never waited for
        const pending = over || (flow ? flow.kind !== 'stock' : !!it?.kind) ? 0 : Math.max(0, round2(l.qty - delivered)), w = idx.whs.get(s.wh)
        const net = l.lineNet ?? round2(l.qty * l.price)
        return { _id: s.id + l.sku + (n || ''), _open: { kind: 'so', id: s.id }, so: s.no, date: s.date, month: month(s.date), customer: idx.customers.get(s.customerId)?.name, warehouse: w?.name, branch: w ? idx.branches.get(w.branchId)?.name : '', sku: l.sku, item: it?.name, category: it?.category, brand: it?.brand ?? '',
          salesman: sm.get(s.salesmanId ?? '') ?? '', qty: l.qty, delivered, pending, rate: l.price, amount: round2(l.qty * l.price), pendingAmount: l.qty ? round2(net * pending / l.qty) : 0, status: s.status, billed: s.invoiceId || (flow?.invoiced ?? 0) > 0 ? 'Yes' : 'No' }
      })
    }) },
  },
  {
    id: 'salesman-targets', label: 'Salesman targets', module: 'sales', doc: 'Sales Person Target', dateField: 'date',
    fields: [F('salesman', 'Salesman'), F('code', 'Salesman code'), F('area', 'Salesman area'), F('month', 'Month'), F('date', 'Month start', 'date'), F('target', 'Target', 'aed'), F('net', 'Net sales', 'aed'), F('gap', 'Short of target', 'aed'),
      F('excess', 'Above target', 'aed'), F('achieved', 'Achieved %', 'pct', true), F('met', 'Target met'), F('invoices', 'Invoices', 'num'), F('customers', 'Customers', 'num'), C('margin', 'Gross profit', 'aed'), C('marginPct', 'Margin %', 'pct', true)],
    defaults: ['salesman', 'area', 'month', 'target', 'net', 'achieved', 'gap', 'met'],
    rows: idx => {
      const facts = salesFacts(idx); if (!facts.length) return []
      const last = today().slice(0, 7); const out: Row[] = []
      for (const s of salesmenOf(idx.data)) {
        // from the first month they sold at least a tenth of their target
        const first = [...new Set(facts.filter(f => f.salesmanId === s.id).map(f => f.month))].sort().find(m => facts.filter(f => f.salesmanId === s.id && f.month === m).reduce((a, f) => a + f.net, 0) >= targetOf(idx.data, s.id, m) * 0.1)
        if (first) for (let m = first; m <= last; m = addMonths(m, 1)) {
        const mine = facts.filter(f => f.salesmanId === s.id && f.month === m); const target = targetOf(idx.data, s.id, m)
        if (!s.active && !mine.length) continue
        const net = round2(mine.reduce((a, f) => a + f.net, 0)), costed = round2(mine.reduce((a, f) => a + f.costedNet, 0)), margin = net && !costed ? null : round2(mine.reduce((a, f) => a + f.margin, 0))
        out.push({ _id: s.id + m, salesman: s.name, code: s.code, area: s.area, month: m, date: `${m}-01`, target, net, gap: round2(Math.max(0, target - net)), excess: round2(Math.max(0, net - target)), achieved: target ? net / target : 0,
          met: m === today().slice(0, 7) && today() < `${m}-${daysInMonth(m)}` ? (net >= target ? 'Yes' : 'In progress') : net >= target ? 'Yes' : 'No', invoices: mine.length, customers: new Set(mine.map(f => f.customerId)).size, margin, marginPct: costed && margin != null ? margin / costed : net ? null : 0 })
        }
      }
      return out
    },
  },
  {
    id: 'quotations', label: 'Quotations', module: 'sales', doc: 'Quotation', dateField: 'date', newest: 'quotations',
    fields: [F('no', 'Quotation'), F('date', 'Date', 'date'), F('month', 'Month'), F('validUntil', 'Valid until', 'date'), F('customer', 'Customer'), F('owner', 'Sales person'), F('lines', 'Lines', 'num'), F('value', 'Value', 'aed'), F('status', 'Status'), F('converted', 'Became an order'), F('decision', 'Approved, pending or rejected'), ...WITH_ITEMS],
    defaults: ['no', 'date', 'customer', 'owner', 'value', 'status'],
    rows: idx => idx.data.quotations.map(q => ({ ...withItems(idx, q.lines), _id: q.id, _open: { kind: 'quote', id: q.id }, no: q.no, date: q.date, month: month(q.date), validUntil: q.validUntil, customer: idx.customers.get(q.customerId)?.name,
      owner: idx.data.users.find(u => u.id === q.owner)?.name ?? q.owner, lines: q.lines.length, value: round2(q.lines.reduce((s, l) => s + l.qty * l.price, 0)), status: q.status, converted: q.soId ? 'Yes' : 'No', decision: QUOTE_DECISION[q.status] ?? 'Pending' })),
  },
  {
    id: 'enquiries', label: 'Enquiries (opportunities)', module: 'sales', doc: 'Opportunity', dateField: 'date',
    fields: [F('no', 'Enquiry'), F('date', 'Date', 'date'), F('month', 'Month'), F('customer', 'Customer'), F('source', 'Source'), F('subject', 'Subject'), F('owner', 'Owner'), F('value', 'Value', 'aed'), F('status', 'Status'), F('lostReason', 'Lost reason'), ...WITH_ITEMS],
    defaults: ['no', 'date', 'customer', 'source', 'value', 'status'],
    rows: idx => idx.data.enquiries.map(e => ({ ...withItems(idx, e.lines), _id: e.id, _open: { kind: 'enquiry', id: e.id }, no: e.no, date: e.date, month: month(e.date), customer: idx.customers.get(e.customerId)?.name, source: e.source, subject: e.subject,
      owner: idx.data.users.find(u => u.id === e.owner)?.name ?? e.owner, value: round2(e.lines.reduce((s, l) => s + l.qty * l.price, 0)), status: e.status, lostReason: e.lostReason ?? '' })),
  },
  {
    id: 'stock-balance', label: 'Stock balance', module: 'inventory', doc: 'Bin', period: 'asOf', periodNote: 'Quantity and value on hand are as they stood at the end of this day. Reserved, available and back order are only known for today.',
    fields: [F('sku', 'SKU'), F('item', 'Item'), F('category', 'Category'), F('group', 'Stock group'), F('uom', 'Unit'), F('branch', 'Branch'), F('warehouse', 'Warehouse'), F('brand', 'Brand'),
      F('qty', 'On hand', 'qty'), F('reserved', 'Reserved', 'qty'), { ...F('available', 'Available', 'qty'), totalOf: nettedStock('available') }, { ...F('backOrder', 'Back order', 'qty'), totalOf: nettedStock('backOrder') }, F('reorder', 'Reorder level', 'qty'), C('avg', 'Valuation rate', 'rate', true), C('value', 'Stock value', 'aed'), F('price', 'Selling price', 'aed'), F('belowReorder', 'Below reorder')],
    defaults: ['sku', 'item', 'warehouse', 'qty', 'reserved', 'available', 'avg', 'value'],
    rows: (idx, dates) => {
      const past = dates?.to && dates.to < today() ? dates.to : '', day = past || today()
      const st = stockAsOf(idx, day); const out: Row[] = []
      for (const w of idx.data.warehouses) for (const it of idx.data.items) {
        const qty = st.get(key(it.sku, w.id)) ?? 0, reserved = past ? 0 : idx.reserved.get(key(it.sku, w.id)) ?? 0
        if (!qty && !reserved) continue // sold out and still waited for is a row too, or an item's total would leave those orders out
        const avg = avgCostAsOf(idx, it.sku, day)
        out.push({ _id: key(it.sku, w.id), _open: { kind: 'item', sku: it.sku }, sku: it.sku, item: it.name, category: it.category, brand: it.brand ?? '', group: it.group, uom: it.uom, branch: idx.branches.get(w.branchId)?.name, warehouse: w.name,
          qty: notBelowZero(qty), ...(past ? { reserved: null, available: null, backOrder: null } : { reserved, available: notBelowZero(qty - reserved), backOrder: notBelowZero(reserved - notBelowZero(qty)) }), reorder: it.reorderLevel, avg, value: round2(qty * avg), price: it.price, belowReorder: past ? '' : qty - reserved < it.reorderLevel ? 'Yes' : 'No' })
      }
      return out
    },
  },
  {
    id: 'stock-ledger', label: 'Stock movements', module: 'inventory', doc: 'Stock Ledger Entry', dateField: 'date',
    fields: [F('date', 'Date', 'date'), F('month', 'Month'), F('docNo', 'Document'), F('kind', 'Type'), F('sku', 'SKU'), F('item', 'Item'), F('category', 'Category'), F('branch', 'Branch'), F('warehouse', 'Warehouse'), F('party', 'Party'), F('brand', 'Brand'),
      F('qtyIn', 'In', 'qty'), F('qtyOut', 'Out', 'qty'), F('qty', 'Net qty', 'qty'), C('rate', 'Rate', 'aed'), C('value', 'Value change', 'aed')],
    defaults: ['date', 'docNo', 'kind', 'sku', 'warehouse', 'qtyIn', 'qtyOut', 'value'],
    rows: idx => {
      const K: Record<string, string> = { OPENING: 'Opening stock', RECEIPT: 'Purchase receipt', ISSUE: 'Sales delivery', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in', RETURN_OUT: 'Purchase return' }
      return idx.sorted.map(m => {
        const it = idx.items.get(m.sku); const w = idx.whs.get(m.wh); const rate = idx.movCost.get(m.id) ?? m.unitCost ?? 0
        const open: DrawerSpec | null = serverMoveDoc(idx.data, m) ?? (m.docType === 'PO' ? { kind: 'po', id: m.docId } : m.docType === 'SO' ? { kind: 'so', id: m.docId } : m.docType === 'TRF' ? { kind: 'transfer', id: m.docId } : m.docType === 'PRN' ? { kind: 'prn', id: m.docId } : { kind: 'item', sku: m.sku })
        return { _id: m.id, _open: open, date: m.date, month: month(m.date), docNo: m.docNo, kind: K[m.kind] ?? m.kind, sku: m.sku, item: it?.name, category: it?.category, brand: it?.brand ?? '', branch: w ? idx.branches.get(w.branchId)?.name : '', warehouse: w?.name, party: m.party ?? '',
          qtyIn: m.qty > 0 ? m.qty : 0, qtyOut: m.qty < 0 ? -m.qty : 0, qty: m.qty, rate, value: round2(m.qty * rate) }
      })
    },
  },
  {
    id: 'gl', label: 'General ledger entries', module: 'finance', doc: 'GL Entry', dateField: 'date',
    fields: [F('date', 'Posting date', 'date'), F('month', 'Month'), F('docNo', 'Voucher'), F('ref', 'Reference'), F('account', 'Account'), F('accountType', 'Account type'), F('memo', 'Remarks'), F('debit', 'Debit', 'aed'), F('credit', 'Credit', 'aed'), F('net', 'Debit − credit', 'aed')],
    defaults: ['date', 'docNo', 'account', 'memo', 'debit', 'credit'],
    rows: idx => {
      const acc = new Map(idx.data.accounts.map(a => [a.code, a]))
      return journalFor(idx).flatMap(e => e.lines.map((l, i) => ({ _id: e.id + i, _open: e.manual ? { kind: 'journal', id: e.id } as DrawerSpec : null, date: e.date, month: month(e.date), docNo: e.docNo, ref: e.ref, memo: e.memo,
        account: `${l.account} ${acc.get(l.account)?.name ?? ''}`, accountType: acc.get(l.account)?.type, debit: l.debit, credit: l.credit, net: round2(l.debit - l.credit) })))
    },
  },
  {
    id: 'cheques', label: 'Post-dated cheques', module: 'finance', doc: 'Payment Entry (cheque)', dateField: 'chequeDate',
    fields: [F('no', 'PDC'), F('direction', 'Direction'), F('party', 'Party'), F('chequeNo', 'Cheque no.'), F('bank', 'Bank'), F('received', 'Received or issued', 'date'), F('chequeDate', 'Cheque date', 'date'), F('month', 'Cheque month'), F('status', 'Status'), F('amount', 'Amount', 'aed'), F('reason', 'Reason')],
    defaults: ['no', 'direction', 'party', 'chequeNo', 'chequeDate', 'status', 'amount'],
    rows: idx => (idx.data.pdcs ?? []).map(c => ({ _id: c.id, _open: { kind: 'pdc', id: c.id }, no: c.no, direction: c.direction === 'in' ? 'Received' : 'Issued', party: (c.direction === 'in' ? idx.customers.get(c.partyId) : idx.suppliers.get(c.partyId))?.name ?? c.partyId,
      chequeNo: c.chequeNo, bank: c.bankName, received: c.receivedOn, chequeDate: c.chequeDate, month: month(c.chequeDate), status: c.status, amount: c.amount, reason: c.reason ?? '' })),
  },
  {
    id: 'timesheets', label: 'Timesheets', module: 'projects', doc: 'Timesheet', dateField: 'date',
    fields: [F('date', 'Date', 'date'), F('month', 'Month'), F('employee', 'Person'), F('project', 'Project'), F('task', 'Task'), F('hours', 'Hours', 'num'), F('billable', 'Billable'), F('cost', 'Cost', 'aed'), F('invoice', 'Invoice')],
    defaults: ['date', 'employee', 'project', 'task', 'hours', 'billable'],
    rows: idx => (idx.data.timesheets ?? []).map(t => { const e = idx.data.employees.find(x => x.id === t.empId)
      return { _id: t.id, _open: { kind: 'project', id: t.projectId }, date: t.date, month: month(t.date), employee: e?.name ?? t.empId, project: (idx.data.projects ?? []).find(p => p.id === t.projectId)?.name ?? t.projectId,
        task: (idx.data.tasks ?? []).find(x => x.id === t.taskId)?.title ?? 'General', hours: t.hours, billable: t.billable ? 'Billable' : 'Internal', cost: e ? round2(t.hours * (e.basic + e.housing + e.transport + e.other) / 208) : 0, invoice: idx.data.invoices.find(i => i.id === t.invoiceId)?.no ?? '' } }),
  },
  {
    id: 'assets', label: 'Fixed assets', module: 'finance', doc: 'Asset', dateField: 'bought',
    fields: [F('no', 'Asset'), F('name', 'Name'), F('category', 'Category'), F('branch', 'Cost centre'), F('bought', 'Bought', 'date'), F('cost', 'Cost', 'aed'), F('monthly', 'Per month', 'aed'), F('accumulated', 'Depreciated', 'aed'), F('bookValue', 'Book value', 'aed'), F('status', 'Status')],
    defaults: ['no', 'name', 'category', 'cost', 'accumulated', 'bookValue', 'status'],
    rows: idx => (idx.data.assets ?? []).map(a => { const acc = round2(a.depreciated.reduce((s, x) => s + x.amount, 0))
      return { _id: a.id, _open: { kind: 'asset', id: a.id }, no: a.no, name: a.name, category: a.category, branch: idx.data.branches.find(b => b.id === a.branchId)?.name ?? a.branchId, bought: a.purchaseDate,
        cost: a.cost, monthly: round2((a.cost - a.salvage) / a.lifeMonths), accumulated: acc, bookValue: a.disposed ? 0 : round2(a.cost - acc), status: a.disposed ? 'Disposed' : a.cost - a.salvage - acc <= 0 ? 'Fully depreciated' : 'Active' } }),
  },
  {
    id: 'claims', label: 'Expense claims', module: 'hr', doc: 'Expense Claim', dateField: 'date',
    fields: [F('no', 'Claim'), F('employee', 'Employee'), F('date', 'Date', 'date'), F('month', 'Month'), F('expenses', 'Expenses'), F('vat', 'VAT', 'aed'), F('total', 'Total', 'aed'), F('status', 'Status')],
    defaults: ['no', 'employee', 'date', 'expenses', 'total', 'status'],
    rows: idx => (idx.data.claims ?? []).map(c => ({ _id: c.id, _open: { kind: 'claim', id: c.id }, no: c.no, employee: idx.data.employees.find(e => e.id === c.empId)?.name ?? c.empId, date: c.date, month: month(c.date),
      expenses: c.lines.map(l => l.description).join('; '), vat: round2(c.lines.reduce((s, l) => s + l.vat, 0)), total: round2(c.lines.reduce((s, l) => s + l.amount + l.vat, 0)), status: c.status })),
  },
  {
    id: 'payments', label: 'Payments and receipts', module: 'finance', doc: 'Payment Entry', dateField: 'date',
    fields: [F('no', 'Payment'), F('date', 'Date', 'date'), F('month', 'Month'), F('kind', 'Type'), F('party', 'Party'), F('bank', 'Bank or cash account'), F('ref', 'Reference'), F('amount', 'Amount', 'aed'), F('docs', 'Documents settled', 'num'), F('settled', 'Settled documents'), F('state', 'Status')],
    defaults: ['no', 'date', 'kind', 'party', 'bank', 'amount'],
    rows: idx => {
      const acc = new Map(idx.data.accounts.map(a => [a.code, a.name])), inv = byId(idx.data.invoices), bill = byId(idx.data.bills)
      return idx.data.payments.map(p => ({ settled: p.allocations.map(a => (p.kind === 'supplier' ? bill.get(a.docId) : inv.get(a.docId))?.no).filter(Boolean).join(', '), state: p.reversed ? 'Reversed' : 'Posted', _id: p.id, _open: { kind: 'payment', id: p.id }, no: p.no, date: p.date, month: month(p.date), kind: p.kind === 'receipt' ? 'Customer receipt' : p.kind === 'supplier' ? 'Supplier payment' : 'Payroll',
        party: idx.customers.get(p.partyId)?.name ?? idx.suppliers.get(p.partyId)?.name ?? p.partyId, bank: acc.get(p.bankAccount) ?? p.bankAccount, ref: p.ref, amount: p.amount, docs: p.allocations.length }))
    },
  },
  {
    id: 'customers', label: 'Customers', module: 'crm', doc: 'Customer', period: 'range', periodNote: 'Only invoices dated in this period are counted, with what has been paid on them so far.',
    fields: [F('code', 'Code'), F('name', 'Customer'), F('city', 'City'), F('businessType', 'Business type'), F('customerType', 'Customer type'), F('trn', 'TRN'), F('stage', 'Stage'), F('creditDays', 'Credit days', 'num'), F('invoiced', 'Invoiced', 'aed'), F('outstanding', 'Outstanding', 'aed'), F('overdue', 'Overdue', 'aed'), F('invoices', 'Invoices', 'num'), F('lastInvoice', 'Last invoice', 'date'), F('creditLimit', 'Credit limit', 'aed'), F('available', 'Credit available', 'aed'), F('priceList', 'Price list')],
    defaults: ['code', 'name', 'city', 'invoiced', 'outstanding', 'overdue'],
    rows: (idx, dates) => idx.data.customers.map(c => {
      const inv = idx.data.invoices.filter(i => i.customerId === c.id && within(i.date, dates))
      return { _id: c.id, _open: { kind: 'party', type: 'customers', id: c.id }, code: c.code, name: c.name, city: c.city, businessType: c.category ?? '', customerType: c.customerType ?? '', trn: c.trn, stage: c.stage ?? 'Customer', creditDays: c.creditDays,
        invoiced: round2(inv.reduce((s, i) => s + i.total, 0)), outstanding: round2(inv.reduce((s, i) => s + invoiceBalance(i), 0)), overdue: round2(inv.filter(i => i.dueDate < today()).reduce((s, i) => s + invoiceBalance(i), 0)),
        invoices: inv.length, lastInvoice: inv.map(i => i.date).sort().pop() ?? '', creditLimit: c.creditLimit ?? 0, available: c.creditLimit ? round2(c.creditLimit - customerExposure(idx.data, c.id)) : 0, priceList: customerPriceList(idx.data, c.id)?.list.name ?? 'Standard selling' }
    }),
  },
  {
    id: 'suppliers', label: 'Suppliers', module: 'crm', doc: 'Supplier', period: 'range', periodNote: 'Only orders and bills dated in this period are counted, with what has been paid on them so far.',
    fields: [F('code', 'Code'), F('name', 'Supplier'), F('city', 'City'), F('trn', 'TRN'), F('creditDays', 'Credit days', 'num'), F('ordered', 'Ordered', 'aed'), F('billed', 'Billed', 'aed'), F('outstanding', 'Outstanding', 'aed'), F('orders', 'Orders', 'num')],
    defaults: ['code', 'name', 'city', 'ordered', 'billed', 'outstanding'],
    rows: (idx, dates) => idx.data.suppliers.map(s => {
      const pos = idx.data.pos.filter(p => p.supplierId === s.id && within(p.date, dates)); const bills = idx.data.bills.filter(b => b.supplierId === s.id && within(b.date, dates))
      return { _id: s.id, _open: { kind: 'party', type: 'suppliers', id: s.id }, code: s.code, name: s.name, city: s.city, trn: s.trn, creditDays: s.creditDays,
        ordered: round2(pos.reduce((t, p) => t + p.lines.reduce((u, l) => u + l.qty * l.cost, 0), 0)), billed: round2(bills.reduce((t, b) => t + b.total, 0)), outstanding: round2(bills.reduce((t, b) => t + billBalance(b), 0)), orders: pos.length }
    }),
  },
  {
    id: 'items', label: 'Items and prices', module: 'inventory', doc: 'Item', period: 'asOf', periodNote: 'Stock, stock value and last sale are as they stood at the end of this day. Prices are today\'s.',
    fields: [F('sku', 'SKU'), F('name', 'Item'), F('barcode', 'Barcode'), F('category', 'Category'), F('group', 'Stock group'), F('uom', 'Unit'), C('cost', 'Standard cost', 'aed'), F('brand', 'Brand'), F('price', 'Selling price', 'aed'), C('markup', 'Margin %', 'pct'), F('reorder', 'Reorder level', 'qty'), F('onHand', 'On hand, all', 'qty'), F('stocked', 'Kept in stock'), F('lastSold', 'Last sold', 'date'), F('idleDays', 'Days without a sale', 'num', true), C('stockValue', 'Stock value', 'aed')],
    defaults: ['sku', 'name', 'category', 'cost', 'price', 'markup', 'onHand'],
    rows: (idx, dates) => {
      const past = dates?.to && dates.to < today() ? dates.to : '', day = past || today()
      const sold = lastSoldOf(idx, past), since = new Map<string, string>(), st = stockAsOf(idx, day)
      for (const m of idx.sorted) if (m.qty > 0 && !since.has(m.sku)) since.set(m.sku, m.date)
      return idx.data.items.map(i => {
        const last = sold.get(i.sku) ?? '', from = last || since.get(i.sku) || '', avg = avgCostAsOf(idx, i.sku, day)
        return { _id: i.sku, _open: { kind: 'item', sku: i.sku }, sku: i.sku, name: i.name, barcode: i.barcode, category: i.category, brand: i.brand ?? '', group: i.group, uom: i.uom, cost: i.costHidden ? null : i.cost, price: i.price,
          markup: i.costHidden ? null : i.price ? (i.price - i.cost) / i.price : 0, reorder: i.reorderLevel, onHand: idx.data.warehouses.reduce((s, w) => s + notBelowZero((past ? st : idx.balance).get(key(i.sku, w.id)) ?? 0), 0),
          stocked: i.kind || i.hasVariants ? 'No' : 'Yes', lastSold: last, idleDays: from ? Math.max(0, daysBetween(from, day)) : 0,
          stockValue: round2(idx.data.warehouses.reduce((s, w) => s + round2((st.get(key(i.sku, w.id)) ?? 0) * avg), 0)) }
      })
    },
  },
  {
    id: 'material-requests', label: 'Material request items', module: 'procurement', doc: 'Material Request Item', dateField: 'date',
    fields: [F('mr', 'Material request'), F('date', 'Date', 'date'), F('neededBy', 'Needed by', 'date'), F('warehouse', 'For warehouse'), F('purpose', 'Purpose'), F('sku', 'SKU'), F('item', 'Item'), F('qty', 'Requested', 'qty'), F('viaTransfer', 'By transfer', 'qty'), F('viaPurchase', 'By purchase', 'qty'), F('pending', 'Still to arrange', 'qty'), F('status', 'Status')],
    defaults: ['mr', 'date', 'warehouse', 'sku', 'qty', 'viaTransfer', 'viaPurchase', 'pending', 'status'],
    rows: idx => idx.data.materialRequests.flatMap(m => m.lines.map(l => ({ _id: m.id + l.sku, _open: { kind: 'mr', id: m.id }, mr: m.no, date: m.date, neededBy: m.neededBy, warehouse: idx.whs.get(m.wh)?.name, purpose: m.purpose,
      sku: l.sku, item: idx.items.get(l.sku)?.name, qty: l.qty, viaTransfer: l.viaTransfer, viaPurchase: l.viaPurchase, pending: l.qty - l.viaTransfer - l.viaPurchase, status: m.status }))),
  },
  {
    id: 'employees', label: 'Employees', module: 'hr', doc: 'Employee', period: 'range', periodNote: 'Employees whose visa or Emirates ID expires in this period, or who joined in it when the report does not show expiry dates.',
    fields: [F('no', 'Employee'), F('name', 'Name'), F('nationality', 'Nationality'), F('department', 'Department'), F('designation', 'Designation'), F('branch', 'Branch'), F('joinDate', 'Joined', 'date'), F('years', 'Years of service', 'num'), F('status', 'Status'),
      F('basic', 'Basic', 'aed'), F('gross', 'Monthly gross', 'aed'), F('leaveBalance', 'Leave balance (days)', 'num'), F('visaExpiry', 'Visa expiry', 'date'), F('eidExpiry', 'Emirates ID expiry', 'date'), F('advance', 'Advance outstanding', 'aed')],
    defaults: ['no', 'name', 'department', 'designation', 'branch', 'gross', 'leaveBalance', 'visaExpiry'],
    rows: (idx, dates) => idx.data.employees.filter(e => !dates?.from && !dates?.to || (dates.columns?.some(k => k === 'visaExpiry' || k === 'eidExpiry') && !dates.columns.includes('joinDate') ? within(e.visaExpiry || undefined, dates) && !!e.visaExpiry || within(e.eidExpiry || undefined, dates) && !!e.eidExpiry : within(e.joinDate, dates))).map(e => ({ _id: e.id, _open: { kind: 'employee', id: e.id }, no: e.no, name: e.name, nationality: e.nationality, department: e.department, designation: e.designation, branch: idx.branches.get(e.branchId)?.name,
      joinDate: e.joinDate, years: round2(daysBetween(e.joinDate, today()) / 365), status: e.status, basic: e.basic, gross: e.basic + e.housing + e.transport + e.other, leaveBalance: e.leaveBalance, visaExpiry: e.visaExpiry, eidExpiry: e.eidExpiry, advance: e.advance })),
  },
  {
    id: 'salary', label: 'Salary register', module: 'hr', doc: 'Salary Slip', dateField: 'monthDate',
    fields: [F('run', 'Payroll run'), F('month', 'Month'), F('employee', 'Employee'), F('department', 'Department'), F('status', 'Run status'), F('basic', 'Basic', 'aed'), F('housing', 'Housing', 'aed'), F('transport', 'Transport', 'aed'), F('other', 'Other', 'aed'), F('overtime', 'Overtime', 'aed'),
      F('deductions', 'Deductions', 'aed'), F('gross', 'Gross', 'aed'), F('net', 'Net pay', 'aed'), F('gratuity', 'Gratuity accrual', 'aed')],
    defaults: ['month', 'employee', 'department', 'basic', 'gross', 'deductions', 'net'],
    rows: idx => idx.data.payrolls.flatMap(r => r.lines.map(l => { const e = idx.data.employees.find(x => x.id === l.empId)
      return { _id: r.id + l.empId, _open: { kind: 'payslip', runId: r.id, empId: l.empId }, run: r.no, month: r.month, monthDate: r.month + '-01', employee: e?.name, department: e?.department, status: r.status, basic: l.basic, housing: l.housing, transport: l.transport, other: l.other, overtime: l.overtime,
        deductions: round2(l.absenceDeduction + l.advanceDeduction), gross: l.gross, net: l.net, gratuity: l.gratuityAccrual } })),
  },
  {
    id: 'attendance', label: 'Monthly attendance', module: 'hr', doc: 'Attendance', dateField: 'monthDate',
    fields: [F('month', 'Month'), F('employee', 'Employee'), F('department', 'Department'), F('workDays', 'Working days', 'num'), F('present', 'Present', 'num'), F('absent', 'Absent', 'num'), F('leave', 'On leave', 'num'), F('late', 'Late', 'num'), F('otHours', 'Overtime hours', 'num'), F('rate', 'Attendance %', 'pct')],
    defaults: ['month', 'employee', 'department', 'workDays', 'present', 'absent', 'leave', 'late', 'rate'],
    rows: idx => idx.data.attendance.map(a => { const e = idx.data.employees.find(x => x.id === a.empId)
      return { _id: a.id, _open: { kind: 'employee', id: a.empId }, month: a.month, monthDate: a.month + '-01', employee: e?.name, department: e?.department, workDays: a.workDays, present: a.present, absent: a.absent, leave: a.leave, late: a.late, otHours: a.otHours, rate: a.workDays ? a.present / a.workDays : 0 } }),
  },
  {
    id: 'deals', label: 'Sales pipeline deals', module: 'crm', doc: 'Opportunity (pipeline)', dateField: 'created',
    fields: [F('no', 'Deal'), F('title', 'Title'), F('created', 'Created', 'date'), F('month', 'Month'), F('expectedClose', 'Expected close', 'date'), F('customer', 'Customer'), F('owner', 'Owner'), F('stage', 'Stage'), F('value', 'Value', 'aed')],
    defaults: ['no', 'title', 'customer', 'stage', 'expectedClose', 'value'],
    rows: idx => idx.data.deals.map(d => ({ _id: d.id, _open: { kind: 'deal', id: d.id }, no: d.no, title: d.title, created: d.created, month: month(d.created), expectedClose: d.expectedClose, customer: idx.customers.get(d.customerId)?.name,
      owner: idx.data.users.find(u => u.id === d.owner)?.name ?? d.owner, stage: stageLabel(idx.data, d.stage), value: round2(d.lines.reduce((s, l) => s + l.qty * l.price, 0)) })),
  },
  // Delmon's required reports (29 Dec): lists no source covered yet
  {
    id: 'credit-notes', label: 'Credit notes (sales returns)', module: 'sales', doc: 'Credit Note', dateField: 'date', newest: 'salesReturns',
    fields: [F('no', 'Credit note'), F('date', 'Date', 'date'), F('month', 'Month'), F('customer', 'Customer'), F('customerTrn', 'Customer TRN'), F('invoice', 'Invoice'), F('salesman', 'Salesman'), F('warehouse', 'Warehouse'), F('reason', 'Reason'), F('items', 'Items'), F('qty', 'Qty returned', 'qty'), F('net', 'Net', 'aed'), F('vat', 'VAT', 'aed'), F('total', 'Total', 'aed'), WITH_ITEMS[1]!],
    defaults: ['no', 'date', 'customer', 'invoice', 'reason', 'net', 'vat', 'total'],
    rows: idx => { const inv = byId(idx.data.invoices), sm = new Map((idx.data.salesmen ?? []).map(x => [x.id, x.name])); return (idx.data.salesReturns ?? []).map(r => { const c = idx.customers.get(r.customerId), i = inv.get(r.invoiceId)
      return { brands: withItems(idx, r.lines).brands, _id: r.id, _open: { kind: 'srn', id: r.id }, no: r.creditNoteNo, date: r.date, month: month(r.date), customer: c?.name, customerTrn: c?.trn, invoice: i?.no ?? '', salesman: sm.get(i?.salesmanId ?? '') ?? '', warehouse: idx.whs.get(r.wh)?.name ?? '', reason: r.reason,
        items: r.lines.map(l => idx.items.get(l.sku)?.name ?? plainOf(l.desc) ?? l.sku).join('; '), qty: round2(r.lines.reduce((s, l) => s + l.qty, 0)), net: r.net, vat: r.vat, total: r.total } }) },
  },
  {
    id: 'debit-notes', label: 'Debit notes (purchase returns)', module: 'procurement', doc: 'Debit Note', dateField: 'date',
    fields: [F('no', 'Debit note'), F('date', 'Date', 'date'), F('month', 'Month'), F('supplier', 'Supplier'), F('supplierTrn', 'Supplier TRN'), F('po', 'Purchase order'), F('warehouse', 'Warehouse'), F('reason', 'Reason'), F('items', 'Items'), F('qty', 'Qty returned', 'qty'), F('net', 'Net', 'aed'), F('vat', 'VAT', 'aed'), F('total', 'Total', 'aed'), F('mode', 'Set against'), WITH_ITEMS[1]!],
    defaults: ['no', 'date', 'supplier', 'po', 'reason', 'net', 'vat', 'total'],
    rows: idx => { const po = byId(idx.data.pos); return idx.data.purchaseReturns.map(r => { const s = idx.suppliers.get(r.supplierId)
      return { brands: withItems(idx, r.lines).brands, _id: r.id, _open: { kind: 'prn', id: r.id }, no: r.debitNoteNo || r.no, date: r.date, month: month(r.date), supplier: s?.name, supplierTrn: s?.trn, po: po.get(r.poId)?.no ?? '', warehouse: idx.whs.get(r.wh)?.name ?? '', reason: r.reason,
        items: r.lines.map(l => idx.items.get(l.sku)?.name ?? plainOf(l.desc) ?? l.sku).join('; '), qty: round2(r.lines.reduce((t, l) => t + l.qty, 0)), net: r.net, vat: r.vat, total: r.total, mode: r.mode === 'before-bill' ? 'Goods not billed yet' : 'A supplier bill' } }) },
  },
  {
    id: 'transfer-items', label: 'Stock transfer items', module: 'inventory', doc: 'Stock Transfer', dateField: 'date', newest: 'transfers',
    fields: [F('no', 'Transfer'), F('date', 'Date', 'date'), F('month', 'Month'), F('from', 'From warehouse'), F('to', 'To warehouse'), F('fromBranch', 'From branch'), F('toBranch', 'To branch'), F('sku', 'SKU'), F('item', 'Item'), F('brand', 'Brand'), F('category', 'Category'), F('qty', 'Qty', 'qty'), F('received', 'Received', 'qty'), F('pending', 'Still to receive', 'qty'), F('status', 'Status')],
    defaults: ['no', 'date', 'from', 'to', 'sku', 'item', 'qty', 'received', 'pending', 'status'],
    rows: idx => idx.data.transfers.flatMap(x => { const a = idx.whs.get(x.fromWh), b = idx.whs.get(x.toWh); return x.lines.map((l, n) => { const it = idx.items.get(l.sku)
      return { _id: `${x.id}|${n}`, _open: { kind: 'transfer', id: x.id }, no: x.no, date: x.date, month: month(x.date), from: a?.name ?? x.fromName, to: b?.name ?? x.toName, fromBranch: (a && idx.branches.get(a.branchId)?.name) ?? x.fromBranchName, toBranch: (b && idx.branches.get(b.branchId)?.name) ?? x.toBranchName,
        sku: l.sku, item: it?.name, brand: it?.brand ?? '', category: it?.category, qty: l.qty, received: l.received, pending: x.status === 'Received' ? 0 : Math.max(0, round2(l.qty - l.received)), status: x.status } }) }),
  },
  {
    id: 'stock-adjustments', label: 'Stock adjustments and damage', module: 'inventory', doc: 'Stock Entry', dateField: 'date', newest: 'stockEntries',
    fields: [F('no', 'Entry'), F('date', 'Date', 'date'), F('month', 'Month'), F('kind', 'Type'), F('damage', 'Damage type'), F('warehouse', 'Warehouse'), F('branch', 'Branch'), F('sku', 'SKU'), F('item', 'Item'), F('brand', 'Brand'), F('category', 'Category'), F('reason', 'Reason'), F('by', 'By'), F('qty', 'Qty change', 'qty'), C('rate', 'Unit cost', 'rate', true), C('value', 'Value change', 'aed')],
    defaults: ['no', 'date', 'kind', 'warehouse', 'sku', 'item', 'qty', 'value', 'reason'],
    rows: idx => { const who = byId(idx.data.users); return (idx.data.stockEntries ?? []).flatMap(e => { const w = idx.whs.get(e.wh); return e.lines.map((l, n) => {
      // a count's line is what it changed; the demo keeps the book and counted figures instead
      const it = idx.items.get(l.sku), qty = e.purpose === 'Stock Count' ? (l.counted != null && l.book != null ? round2(l.counted - l.book) : l.qty) : e.purpose === 'Material Receipt' ? l.qty : -l.qty, rate = l.cost || avgCostAsOf(idx, l.sku, e.date)
      return { _id: `${e.id}|${n}`, _open: { kind: 'ste', id: e.id }, no: e.no, date: e.date, month: month(e.date), kind: e.purpose, damage: e.damageType ?? '', warehouse: w?.name, branch: w ? idx.branches.get(w.branchId)?.name : '', sku: l.sku, item: it?.name ?? l.desc, brand: it?.brand ?? '', category: it?.category,
        reason: e.reason, by: who.get(e.by)?.name ?? e.by, qty, rate, value: round2(qty * rate) } }) }) },
  },
  {
    id: 'advances', label: 'Advance payments', module: 'finance', doc: 'Advance', dateField: 'date',
    fields: [F('no', 'Advance'), F('date', 'Date', 'date'), F('month', 'Month'), F('kind', 'From or to'), F('party', 'Party'), F('bank', 'Bank or cash account'), F('amount', 'Amount', 'aed'), F('used', 'Used', 'aed'), F('refunded', 'Refunded', 'aed'), F('left', 'Left', 'aed')],
    defaults: ['no', 'date', 'kind', 'party', 'amount', 'used', 'refunded', 'left'],
    rows: idx => {
      const acc = new Map(idx.data.accounts.map(a => [a.code, a.name]))
      return [
        ...retainers(idx.data).map(a => ({ _id: a.id, _open: { kind: 'deposit', side: 'customer', id: a.id }, no: a.no, date: a.date, month: month(a.date), kind: 'Customer', party: idx.customers.get(a.customerId)?.name, bank: acc.get(a.bankAccount) ?? a.bankAccount, amount: a.amount, used: retApplied(a), refunded: retRefunded(a), left: retLeft(a) })),
        ...advances(idx.data).map(a => ({ _id: a.id, _open: { kind: 'deposit', side: 'supplier', id: a.id }, no: a.no, date: a.date, month: month(a.date), kind: 'Supplier', party: idx.suppliers.get(a.supplierId)?.name, bank: acc.get(a.bankAccount) ?? a.bankAccount, amount: a.amount, used: advRecovered(a), refunded: 0, left: advLeft(a) })),
      ]
    },
  },
  {
    id: 'cash-book', label: 'Cash and bank book', module: 'finance', doc: 'Cash Book', dateField: 'date',
    fields: [F('account', 'Cash or bank account'), F('date', 'Date', 'date'), F('month', 'Month'), F('docNo', 'Voucher'), F('memo', 'Details'), F('ref', 'Reference'), F('in', 'Money in', 'aed'), F('out', 'Money out', 'aed'), F('balance', 'Balance', 'aed', true)],
    defaults: ['account', 'date', 'docNo', 'memo', 'in', 'out', 'balance'],
    rows: idx => {
      const bank = new Map(idx.data.accounts.filter(a => a.bank).map(a => [a.code, a.name])), run = new Map<string, number>(), out: Row[] = []
      // oldest first, so each line carries the balance after it from the first posting in the books, whatever dates are shown
      const es = journalFor(idx).map((e, n) => ({ e, n })).sort((a, b) => a.e.date.localeCompare(b.e.date) || b.n - a.n)
      for (const { e } of es) e.lines.forEach((l, i) => {
        const name = bank.get(l.account); if (!name) return
        const balance = round2((run.get(l.account) ?? 0) + l.debit - l.credit); run.set(l.account, balance)
        out.push({ _id: `${e.id}|${i}`, _open: OPEN_FROM.has(e.source?.kind ?? '') ? { kind: e.source!.kind, id: e.source!.id } : e.manual ? { kind: 'journal', id: e.id } : null, account: `${l.account} ${name}`, date: e.date, month: month(e.date), docNo: e.docNo, memo: e.memo, ref: e.ref, in: l.debit, out: l.credit, balance })
      })
      return out
    },
  },
  {
    id: 'open-balances', label: 'Receivables and payables', module: 'finance', doc: 'Open Invoice', dateField: 'date',
    fields: [F('side', 'Receivable or payable'), F('no', 'Document'), F('date', 'Date', 'date'), F('dueDate', 'Due date', 'date'), F('dueMonth', 'Due month'), F('party', 'Customer or supplier'), F('age', 'Age'), F('overdueDays', 'Days overdue', 'num', true), F('receivable', 'To receive', 'aed'), F('payable', 'To pay', 'aed'), F('netDue', 'Net', 'aed')],
    defaults: ['side', 'no', 'dueDate', 'party', 'age', 'receivable', 'payable', 'netDue'],
    rows: idx => {
      const row = (side: string, id: string, open: DrawerSpec, no: string, date: string, due: string, party: string | undefined, left: number): Row => { const late = Math.max(0, daysBetween(due, today()))
        return { _id: id, _open: open, side, no, date, dueDate: due, dueMonth: month(due), party, age: late === 0 ? 'Not overdue' : late <= 30 ? '1 to 30 days' : late <= 60 ? '31 to 60 days' : late <= 90 ? '61 to 90 days' : late <= 120 ? '91 to 120 days' : 'Over 120 days', overdueDays: late,
          receivable: side === 'Receivable' ? left : 0, payable: side === 'Payable' ? left : 0, netDue: side === 'Receivable' ? left : -left } }
      return [
        ...idx.data.invoices.flatMap(i => { const left = invoiceBalance(i); return Math.abs(left) > 0.005 ? [row('Receivable', i.id, { kind: 'invoice', id: i.id }, i.no, i.date, i.dueDate, idx.customers.get(i.customerId)?.name, left)] : [] }),
        ...idx.data.bills.flatMap(b => { const left = billBalance(b); return Math.abs(left) > 0.005 ? [row('Payable', b.id, { kind: 'bill', id: b.id }, b.no, b.date, b.dueDate, idx.suppliers.get(b.supplierId)?.name, left)] : [] }),
      ]
    },
  },
  {
    id: 'sales-purchases', label: 'Sales and purchases', module: 'finance', doc: 'Invoice', dateField: 'date',
    fields: [F('month', 'Month'), F('year', 'Year'), F('date', 'Date', 'date'), F('kind', 'Type'), F('no', 'Document'), F('party', 'Customer or supplier'), F('sales', 'Net sales', 'aed'), F('purchases', 'Net purchases', 'aed'), F('diff', 'Sales less purchases', 'aed'), F('outVat', 'VAT on sales', 'aed'), F('inVat', 'VAT on purchases', 'aed')],
    defaults: ['date', 'kind', 'no', 'party', 'sales', 'purchases', 'diff'],
    rows: idx => {
      const row = (kind: string, id: string, open: DrawerSpec, no: string, date: string, party: string | undefined, sales: number, purchases: number, outVat: number, inVat: number): Row => ({ _id: id, _open: open, kind, no, date, month: month(date), year: year(date), party, sales, purchases, diff: round2(sales - purchases), outVat, inVat })
      return [
        // balances brought in from the old system are not sales or purchases of these months
        ...idx.data.invoices.filter(i => !i.opening).map(i => row('Sales invoice', i.id, { kind: 'invoice', id: i.id }, i.no, i.date, idx.customers.get(i.customerId)?.name, i.net, 0, i.vat, 0)),
        ...(idx.data.salesReturns ?? []).map(r => row('Credit note', r.id, { kind: 'srn', id: r.id }, r.creditNoteNo, r.date, idx.customers.get(r.customerId)?.name, -r.net, 0, -r.vat, 0)),
        ...idx.data.bills.filter(b => !b.opening).map(b => row(b.poId ? 'Stock purchase' : 'Expense bill', b.id, { kind: 'bill', id: b.id }, b.no, b.date, idx.suppliers.get(b.supplierId)?.name, 0, b.net, 0, b.vat)),
        ...idx.data.purchaseReturns.filter(r => r.mode === 'debit-note').map(r => row('Debit note', r.id, { kind: 'prn', id: r.id }, r.debitNoteNo || r.no, r.date, idx.suppliers.get(r.supplierId)?.name, 0, -r.net, 0, -r.vat)),
      ]
    },
  },
]
/** The documents a ledger entry's side panel can open. */
const OPEN_FROM = new Set(['po', 'transfer', 'so', 'srn', 'bill', 'payment', 'pdc', 'ste', 'payroll', 'journal', 'invoice', 'prn', 'claim'])
export const sourceById = (id: string) => SOURCES.find(s => s.id === id)
/** The source as this role may see it: without cost, and everything worked out from it, where cost is withheld. */
export const sourceFor = (idx: Pick<Index, 'data'>, id: string): Source | undefined => { const s = sourceById(id); return s && costRestricted(idx.data) && s.fields.some(f => f.cost) ? { ...s, fields: s.fields.filter(f => !f.cost), defaults: s.defaults.filter(k => !s.fields.find(f => f.key === k)?.cost) } : s }

function match(v: any, c: Cond, t?: FieldType) {
  if (c.value === '' && c.op !== '=' && c.op !== '!=') return true
  if (isNumeric(t)) {
    const a = Number(v) || 0, b = Number(c.value)
    if (Number.isNaN(b)) return true
    return c.op === '=' ? a === b : c.op === '!=' ? a !== b : c.op === '>' ? a > b : c.op === '<' ? a < b : c.op === '>=' ? a >= b : c.op === '<=' ? a <= b : String(a).includes(c.value)
  }
  const a = String(v ?? '').toLowerCase(), b = c.value.toLowerCase()
  return c.op === '=' ? a === b : c.op === '!=' ? a !== b : c.op === 'contains' ? a.includes(b) : c.op === '>' ? a > b : c.op === '<' ? a < b : c.op === '>=' ? a >= b : a <= b
}

export interface PivotOut { by: Field | null; measure: Field; months: string[]; rows: Row[]; totals: Record<string, number>; trend: boolean }
export interface BuilderOut { rows: Row[]; fields: Field[]; groups: { name: string; count: number; sums: Record<string, number>; rows: Row[]; /** 29 Dec: its figure in the period compared with, and the records behind it */ before?: number; beforeRows?: Row[] }[] | null
  /** 29 Dec: the period shown and the one it is compared with. */ compare: CompareOut | null; totals: Record<string, number>
  /** Several group levels, or records under their group: one table with group rows, subtotals and the records (detailed) or totals only (summary). */
  levels: Field[]; flat: Row[] | null; sumFields: Field[]
  /** Month-wise view. */
  pivot: PivotOut | null
  /** 20 Dec: a matrix of one field by another. */
  matrix: MatrixOut | null }
/** A matrix (20 Dec): rows by one field, columns by another, a value in each cell, totals both ways. Column keys are
 *  c0, c1…; at most 24 columns, the rest added together under Other. */
export interface MatrixOut { rows: Field; cols: Field; measure: Field | null; agg: Agg; colKeys: { key: string; label: string }[]; data: Row[]; totals: Record<string, number> }
export const MATRIX_MAX_COLS = 24
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
export interface CompareOut { from: string; to: string; /** what the earlier figure is: Same period last year… */ label: string; measure: Field }
/** Groups that read in their own order, not largest first: dates and months, and the age bands from not overdue to oldest. */
const byName = (f: Field) => f.type === 'date' || f.key === 'month' || f.key === 'year' || f.key === 'dueMonth'
const ageAt = (n: string) => (n.startsWith('Over') ? 1000 : Number(n.match(/^\d+/)?.[0] ?? 0))
const isTime = (k: string) => k === 'date' || k === 'week' || k === 'month' || k === 'year'
const timeKey = (k: string, d: string) => (k === 'month' ? month(d) : k === 'year' ? year(d) : k === 'week' ? weekOf(d) : d)
const plusYear = (d: string, n: number) => { const y = `${Number(d.slice(0, 4)) + n}${d.slice(4)}`; return y.endsWith('-02-29') && new Date(Date.UTC(Number(y.slice(0, 4)), 1, 29)).getUTCMonth() !== 1 ? `${y.slice(0, 4)}-02-28` : y }
/** The dates a comparison covers and which earlier records belong to each group. Without dates it is this year so far (every
 *  year when grouped by year). Months, weeks and days are set against their own turn a year before, or the one just before. */
function compareDates(spec: BuilderSpec, rows: Row[], df: string) {
  const g = spec.groupBy, to = spec.to || today(), first = rows.reduce((m, r) => (r[df] && r[df] < m ? String(r[df]) : m), to)
  const from = spec.from || (g === 'year' ? `${first.slice(0, 4)}-01-01` : `${to.slice(0, 4)}-01-01`), time = isTime(g)
  if (spec.compare === 'last-year') return { from, to, label: 'Same period last year', keyOf: (r: Row, k: string) => { const d = plusYear(String(r[df]), 1); return d >= from && d <= to ? (time ? timeKey(k, d) : String(r[k] ?? '')) : null } }
  if (time) {
    const next = (d: string) => (g === 'year' ? plusYear(d, 1) : g === 'month' ? `${addMonths(month(d), 1)}-01` : addDays(d, g === 'week' ? 7 : 1)), lo = timeKey(g, from), hi = timeKey(g, to)
    return { from, to, label: g === 'month' ? 'Month before' : g === 'year' ? 'Year before' : g === 'week' ? 'Week before' : 'Day before', keyOf: (r: Row, k: string) => { const x = timeKey(k, next(String(r[df]))); return x >= lo && x <= hi ? x : null } }
  }
  const last = addDays(from, -1), start = addDays(last, -daysBetween(from, to))
  return { from, to, label: 'Period before', keyOf: (r: Row, k: string) => (r[df] >= start && r[df] <= last ? String(r[k] ?? '') : null) }
}
/** Run a spec: filter, group and total. */
export function runSpec(idx: Index, spec: BuilderSpec): BuilderOut {
  const src = sourceFor(idx, spec.source)!
  const fmap = new Map(src.fields.map(f => [f.key, f]))
  let rows = src.rows(idx, src.period ? { from: spec.from, to: spec.to, columns: spec.columns } : undefined)
  const df = src.dateField
  const every = rows
  const cmp0 = spec.compare && df && fmap.has(spec.groupBy) && !spec.thenBy?.length && !spec.detail && !spec.pivot && !spec.matrix ? compareDates(spec, every, df) : null
  if (cmp0) spec = { ...spec, from: cmp0.from, to: cmp0.to }
  if (df) rows = rows.filter(r => (!spec.from || r[df] >= spec.from) && (!spec.to || r[df] <= spec.to))
  for (const c of spec.conds) if (fmap.has(c.field)) rows = rows.filter(r => match(r[c.field], c, fmap.get(c.field)!.type))
  const cmp = (k: string, dir: 'asc' | 'desc') => (a: Row, b: Row) => { const x = a[k] ?? '', y = b[k] ?? ''; return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'asc' ? 1 : -1) }
  if (spec.sort) { const c1 = cmp(spec.sort.key, spec.sort.dir), c2 = spec.sort2 ? cmp(spec.sort2.key, spec.sort2.dir) : null; rows = [...rows].sort((a, b) => c1(a, b) || (c2 ? c2(a, b) : 0)) }
  const fields = spec.columns.map(k => fmap.get(k)).filter(Boolean) as Field[]
  const allNums = fields.filter(f => isNumeric(f.type) && f.type !== 'pct' && !f.noSum)
  const nums = spec.sumCols?.length ? allNums.filter(f => spec.sumCols!.includes(f.key)) : allNums
  const aggOf = (k: string) => spec.aggs?.[k] ?? 'sum'
  const sum = (rs: Row[]) => Object.fromEntries(nums.map(f => { const a = aggOf(f.key), vs = rs.map(r => Number(r[f.key]) || 0)
    return [f.key, a === 'count' ? rs.length : !vs.length ? 0 : a === 'avg' ? round2(vs.reduce((s, v) => s + v, 0) / vs.length) : a === 'min' ? vs.reduce((m, v) => Math.min(m, v)) : a === 'max' ? vs.reduce((m, v) => Math.max(m, v)) : round2(f.totalOf ? f.totalOf(rs) : vs.reduce((s, v) => s + v, 0))] }))
  let groups: BuilderOut['groups'] = null
  const levels = [spec.groupBy, ...(spec.thenBy ?? [])].filter((k, i, a) => k && fmap.has(k) && a.indexOf(k) === i).map(k => fmap.get(k)!)
  const ordered = (f: Field, m: Map<string, Row[]>) => [...m].sort((a, b) => byName(f) ? a[0].localeCompare(b[0]) : f.key === 'age' ? ageAt(a[0]) - ageAt(b[0]) : nums[0] ? sum(b[1])[nums[0].key] - sum(a[1])[nums[0].key] : b[1].length - a[1].length)
  const bucket = (rs: Row[], f: Field) => { const m = new Map<string, Row[]>(); for (const r of rs) { const g = String(r[f.key] ?? '') || noName(f.label); const a = m.get(g); if (a) a.push(r); else m.set(g, [r]) } return m }
  if (spec.groupBy && fmap.has(spec.groupBy)) {
    groups = ordered(fmap.get(spec.groupBy)!, bucket(rows, fmap.get(spec.groupBy)!)).map(([name, rs]) => ({ name, count: rs.length, sums: sum(rs), rows: rs }))
  }
  let compare: CompareOut | null = null
  if (cmp0 && groups) {
    const f = fmap.get(spec.chartOf ?? '') ?? nums[0], g = fmap.get(spec.groupBy)!
    if (f && isNumeric(f.type) && nums.includes(f)) {
      let old = every
      for (const c of spec.conds) if (fmap.has(c.field)) old = old.filter(r => match(r[c.field], c, fmap.get(c.field)!.type))
      const before = new Map<string, number>(), was = new Map<string, Row[]>()
      for (const r of old) { const k = cmp0.keyOf(r, g.key); if (k == null) continue; const n = k || noName(g.label); before.set(n, round2((before.get(n) ?? 0) + (Number(r[f.key]) || 0))); const a = was.get(n); if (a) a.push(r); else was.set(n, [r]) }
      const have = new Set(groups.map(x => x.name))
      groups = [...groups.map(x => ({ ...x, before: before.get(x.name) ?? 0 })), ...[...before].filter(([k]) => !have.has(k)).map(([k, v]) => ({ name: k, count: 0, sums: sum([]), rows: [], before: v, beforeRows: was.get(k) }))]
      if (isTime(g.key)) groups.sort((a, b) => a.name.localeCompare(b.name))
      compare = { from: cmp0.from, to: cmp0.to, label: cmp0.label, measure: f }
    }
  }
  // 29 Dec: only the first groups or records (Top 20 customers); the totals are then of those shown
  if (spec.top && spec.top > 0) {
    if (groups && !spec.thenBy?.length && !spec.detail) { groups = groups.slice(0, spec.top); rows = groups.flatMap(x => x.rows) }
    else if (!groups) rows = rows.slice(0, spec.top)
  }
  let flat: Row[] | null = null
  if (levels.length && (levels.length > 1 || spec.detail)) {
    flat = []
    const walk = (rs: Row[], depth: number, path: string[]) => {
      const f = levels[depth]
      for (const [name, sub] of ordered(f, bucket(rs, f))) {
        const p = [...path, name]
        const last = depth === levels.length - 1
        if (spec.detail) flat!.push({ _id: 'h' + p.join('|'), _kind: 'head', _level: depth, _path: p, _label: `${f.label}: ${name}` })
        if (!last) walk(sub, depth + 1, p)
        else if (spec.detail) for (const r of sub) flat!.push({ ...r, _kind: 'row', _level: depth + 1 })
        const leaf = last && !spec.detail
        const lab = Object.fromEntries(levels.map((_, i) => [`_g${i}`, leaf ? (p[i] ?? '') : i === depth ? totalName(name) : '']))
        flat!.push({ _id: 's' + p.join('|'), _kind: leaf ? 'leaf' : 'sub', _level: depth, _path: p, ...lab, _label: leaf ? name : totalName(`${tr(f.label)} ${name}`), count: sub.length, ...sum(sub) })
      }
    }
    walk(rows, 0, [])
  }
  let pivot: PivotOut | null = null
  if (spec.pivot && fmap.has(spec.pivot.measure) && df) {
    const pv = spec.pivot
    const by = pv.by && fmap.has(pv.by) ? fmap.get(pv.by)! : null
    const measure = fmap.get(pv.measure)!
    const inRange = rows.filter(r => { const y = Number(String(r[df]).slice(0, 4)), m = Number(String(r[df]).slice(5, 7)); return (!pv.fromYear || y >= pv.fromYear) && (!pv.toYear || y <= pv.toYear) && (!pv.months?.length || pv.months.includes(m)) })
    const months = [...new Set(inRange.map(r => String(r[df]).slice(0, 7)))].sort()
    const m = new Map<string, Row>()
    for (const r of inRange) {
      const k = by ? String(r[by.key] ?? '') || noName(by.label) : 'All sales'
      const row = m.get(k) ?? { _id: k, name: k, total: 0, ...Object.fromEntries(months.map(x => [x, 0])) }
      const ym = String(r[df]).slice(0, 7), v = Number(r[measure.key]) || 0
      row[ym] = round2(row[ym] + v); row.total = round2(row.total + v); m.set(k, row)
    }
    const list = [...m.values()].sort((a, b) => b.total - a.total)
    const last = months.at(-1), prev = months.length > 1 ? months.at(-2) : undefined
    for (const r of list) { r.last = last ? r[last] : 0; r.prev = prev ? r[prev] : 0; r.change = round2(r.last - r.prev); r.changePct = r.prev ? r.change / Math.abs(r.prev) : r.last ? 1 : 0
      r.avg = months.length ? round2(r.total / months.length) : 0; r.trend = r.change > 0.005 ? 'Up' : r.change < -0.005 ? 'Down' : 'Flat' }
    const totals = Object.fromEntries([...months, 'total', 'last', 'prev', 'change', 'avg'].map(k => [k, round2(list.reduce((t, r) => t + (r[k] ?? 0), 0))]))
    pivot = { by, measure, months, rows: list, totals, trend: !!pv.trend }
  }
  let matrix: MatrixOut | null = null
  if (spec.matrix && fmap.has(spec.matrix.rows) && fmap.has(spec.matrix.cols) && spec.matrix.rows !== spec.matrix.cols) {
    const mx = spec.matrix, rf = fmap.get(mx.rows)!, cf = fmap.get(mx.cols)!
    const measure = mx.measure && mx.measure !== 'count' && fmap.has(mx.measure) ? fmap.get(mx.measure)! : null
    const agg: Agg = measure ? mx.agg ?? 'sum' : 'count'
    const val = (rs: Row[]) => {
      if (agg === 'count' || !measure) return rs.length
      const vs = rs.map(r => Number(r[measure.key]) || 0)
      if (!vs.length) return 0
      return agg === 'avg' ? round2(vs.reduce((t, v) => t + v, 0) / vs.length) : agg === 'min' ? Math.min(...vs) : agg === 'max' ? Math.max(...vs) : round2(measure.totalOf ? measure.totalOf(rs) : vs.reduce((t, v) => t + v, 0))
    }
    const order = (f: Field, m: Map<string, Row[]>) => [...m].sort((a, b) => byName(f) ? a[0].localeCompare(b[0]) : f.key === 'age' ? ageAt(a[0]) - ageAt(b[0]) : val(b[1]) - val(a[1]) || a[0].localeCompare(b[0]))
    let colList = order(cf, bucket(rows, cf))
    if (colList.length > MATRIX_MAX_COLS) {
      const rest = colList.slice(MATRIX_MAX_COLS - 1).flatMap(([, rs]) => rs)
      colList = [...colList.slice(0, MATRIX_MAX_COLS - 1), ['Other', rest]]
    }
    const colOf = new Map<Row, number>()
    colList.forEach(([, rs], i) => { for (const r of rs) colOf.set(r, i) })
    const colKeys = colList.map(([name], i) => ({ key: `c${i}`, label: name }))
    const data: Row[] = order(rf, bucket(rows, rf)).map(([name, rs]) => {
      const byCol: Row[][] = colKeys.map(() => [])
      for (const r of rs) byCol[colOf.get(r) ?? 0]!.push(r)
      return { _id: `m|${name}`, name, ...Object.fromEntries(colKeys.map((c, i) => [c.key, byCol[i]!.length ? val(byCol[i]!) : null])), total: val(rs) }
    })
    const totals: Record<string, number> = { ...Object.fromEntries(colKeys.map((c, i) => [c.key, val(colList[i]![1])])), total: val(rows) }
    matrix = { rows: rf, cols: cf, measure, agg, colKeys, data, totals }
  }
  return { rows, fields, groups, totals: sum(rows), levels, flat, sumFields: nums, pivot, matrix, compare }
}

/** ERPNext's standard reports, mapped to a screen here, a builder preset, or the roadmap. */
export type LibTarget = { page: [ModuleId, string] } | { preset: Omit<BuilderSpec, 'id' | 'name'> } | { later: string }
export interface LibEntry { name: string; erp?: string; what: string; target: LibTarget; also?: string[] }
const P = (source: string, columns: string[], o: Partial<BuilderSpec> = {}): LibTarget => ({ preset: { source, columns, conds: [], groupBy: '', chart: 'none', ...o } })
export const LIBRARY: { area: string; module: ModuleId; reports: LibEntry[] }[] = [
  { area: 'Dashboards', module: 'reports', reports: [
    { name: 'My dashboards', what: 'Your own dashboards: pick figures, trends, bar charts, shares and top lists, size and colour them, or start from a template.', target: { page: ['reports', 'my-dashboards'] } },
    { name: 'My dashboard', what: 'Stock, open orders and receivables for your role, branch and warehouse.', target: { page: ['reports', 'overview'] } },
    { name: 'Inventory dashboard', what: 'Stock value, low stock and movements.', target: { page: ['inventory', 'home'] } },
    { name: 'Purchase dashboard', what: 'Open orders, receipts due and supplier spend.', target: { page: ['procurement', 'home'] } },
    { name: 'Sales dashboard', what: 'Orders, invoices and margin this month.', target: { page: ['sales', 'home'] } },
    { name: 'Finance dashboard', what: 'Cash, receivables, payables and VAT.', target: { page: ['finance', 'home'] } },
    { name: 'CRM dashboard', what: 'Leads, pipeline value and follow-ups due.', target: { page: ['crm', 'home'] } },
    { name: 'CRM Reports', what: 'Leads by source and conversion, pipeline by stage and salesperson, lost reasons.', target: { page: ['crm', 'reports'] } },
    { name: 'Sales Forecast vs Target', what: 'Each salesperson\'s monthly target against won, committed, best case and weighted pipeline.', target: { page: ['crm', 'forecast'] } },
    { name: 'HR dashboard', what: 'Headcount, expiring documents and payroll.', target: { page: ['hr', 'home'] } },
    { name: 'Manufacturing dashboard', what: 'Work orders and shortages.', target: { page: ['manufacturing', 'home'] } },
    { name: 'Projects dashboard', what: 'Projects, hours and billing.', target: { page: ['projects', 'home'] } },
  ] },
  { area: 'Accounts', module: 'finance', reports: [
    { name: 'Financial Statements', what: 'Trial balance, profit and loss, balance sheet, cash flow, cost centres and budget on one page, as tabs.', target: { page: ['finance', 'financial-statements'] } },
    { name: 'Customer Balances', what: 'What each customer owes, with credit limit and overdue.', target: { page: ['finance', 'balances'] } },
    { name: 'Monthly Ageing', what: 'Outstanding split by the month it was billed.', target: { page: ['finance', 'monthly-ageing'] } },
    { name: 'Payables Ageing', what: 'What is owed to each supplier on a date, by days past due, with the bills behind it.', target: { page: ['finance', 'payables-ageing'] } },
    { name: 'Payables Due', what: 'Supplier bills due today and overdue, by supplier with subtotals, to print.', target: { page: ['finance', 'payables-due'] } },
    { name: 'Purchase Register with Discounts and Returns', what: 'Each bill with its order and receipt, gross, discounts, net, VAT and status; returns negative.', target: { page: ['finance', 'purchase-register'] } },
    { name: 'General Ledger', what: 'Every posting by account and voucher.', target: { page: ['finance', 'ledger'] } },
    // 13 Dec, one home per report: these statements are tabs of Financial Statements (lib/oneHome.ts). Each keeps its id and
    // address, which opens Financial Statements at its tab; the library and "All finance reports" fold them into its card
    // ("Also listed as …"), so each is listed once and a search for its name still finds it
    { name: 'Trial Balance', what: 'Debit and credit balance of each account.', target: { page: ['finance', 'trial-balance'] } },
    { name: 'Profit and Loss Statement', what: 'Income less expenses for a period.', target: { page: ['finance', 'pnl'] } },
    { name: 'Balance Sheet', what: 'Assets, liabilities and equity on a date.', target: { page: ['finance', 'balance-sheet'] } },
    { name: 'Accounts Receivable', what: 'Unpaid customer invoices by age.', target: { page: ['reports', 'receivables-aging'] } },
    { name: 'Accounts Receivable Summary', what: 'Outstanding and overdue per customer.', target: P('sales-invoices', ['customer', 'total', 'paid', 'outstanding'], { groupBy: 'customer', conds: [{ field: 'outstanding', op: '>', value: '0' }], chart: 'bar', chartOf: 'outstanding' }) },
    { name: 'Accounts Payable', what: 'Unpaid supplier bills.', target: P('purchase-bills', ['no', 'supplierRef', 'date', 'dueDate', 'supplier', 'total', 'outstanding', 'status'], { conds: [{ field: 'outstanding', op: '>', value: '0' }] }) },
    { name: 'Accounts Payable Summary', what: 'Outstanding per supplier.', target: P('purchase-bills', ['supplier', 'total', 'paid', 'outstanding'], { groupBy: 'supplier', conds: [{ field: 'outstanding', op: '>', value: '0' }], chart: 'bar', chartOf: 'outstanding' }) },
    { name: 'Sales Register', what: 'Every sales invoice with net, VAT and total.', target: P('sales-invoices', ['no', 'date', 'customer', 'customerTrn', 'branch', 'net', 'vat', 'total', 'outstanding']) },
    { name: 'Item-wise Sales Register', what: 'Every invoiced line by item.', target: P('sales-items', ['invoice', 'date', 'customer', 'sku', 'item', 'qty', 'rate', 'amount', 'vat']) },
    { name: 'Purchase Register', what: 'Every supplier bill with net, input VAT and total.', target: P('purchase-bills', ['no', 'supplierRef', 'date', 'supplier', 'supplierTrn', 'net', 'vat', 'total', 'outstanding']) },
    { name: 'Item-wise Purchase Register', what: 'Every ordered line by item.', target: P('po-items', ['po', 'date', 'supplier', 'sku', 'item', 'qty', 'received', 'rate', 'amount']) },
    { name: 'Gross Profit', what: 'Revenue, cost of goods and margin per delivered line.', target: { page: ['reports', 'sales-margin'] } },
    { name: 'Payment Entries', erp: 'Payment Period Based On Invoice Date', what: 'Receipts and payments by bank account.', target: P('payments', ['no', 'date', 'kind', 'party', 'bank', 'amount'], { groupBy: 'kind' }) },
    { name: 'Customer Ledger Summary', what: 'Invoiced, paid and outstanding per customer.', target: P('customers', ['name', 'invoiced', 'outstanding', 'overdue', 'invoices', 'lastInvoice'], { sort: { key: 'outstanding', dir: 'desc' } }) },
    { name: 'Supplier Ledger Summary', what: 'Ordered, billed and outstanding per supplier.', target: P('suppliers', ['name', 'ordered', 'billed', 'outstanding'], { sort: { key: 'outstanding', dir: 'desc' } }) },
    { name: 'UAE VAT 201', what: 'All VAT 201 boxes for the return period, with reverse charge and zero-rated exports. File, pay and lock.', target: { page: ['finance', 'vat'] } },
    { name: 'Cash Purchases & VAT', what: 'Cash purchases in the last 12 months against the AED 100,000 and AED 1,000,000 limits from 1 Jan 2027, the VAT at risk, and bills whose way of paying is not known yet.', target: { page: ['finance', 'cash-vat'] } },
    { name: 'E-Invoicing (PINT AE)', what: 'Invoices and credit notes sent to the ASP, their Peppol delivery and FTA acknowledgement, and supplier e-invoices received.', target: { page: ['finance', 'einvoicing'] } },
    { name: 'FTA Audit File', what: 'Company, purchase, supply and ledger listings in the FAF layout, from the VAT 201 screen.', target: { page: ['finance', 'vat'] } },
    { name: 'UAE Corporate Tax', what: 'Taxable income and 9% corporate tax estimate with small business relief.', target: { page: ['finance', 'corporate-tax'] } },
    { name: 'Statement of Account', erp: 'Statement of Accounts', what: 'Running balance and ageing per customer or supplier, to print or email.', target: { page: ['finance', 'statements'] } },
    { name: 'Post-Dated Cheques', erp: 'PDC report', what: 'Cheques received and issued by date and status.', target: P('cheques', ['no', 'direction', 'party', 'chequeNo', 'bank', 'chequeDate', 'status', 'amount']) },
    { name: 'Cheque Maturity by Month', what: 'Cheques landing in or leaving the bank, month by month.', target: P('cheques', ['month', 'direction', 'amount'], { groupBy: 'month', chart: 'bar', conds: [{ field: 'status', op: '!=', value: 'Cleared' }] }) },
    { name: 'Bank Reconciliation Statement', what: 'Book balance against the bank statement.', target: { page: ['finance', 'bank'] } },
    { name: 'Cash Flow', what: 'Operating, investing and financing cash.', target: { page: ['finance', 'cash-flow'] } },
    { name: 'Budget Variance Report', what: 'Actual against budget per cost centre.', target: { page: ['finance', 'budgets'] } },
    { name: 'Profit and Loss by Cost Centre', erp: 'Accounting dimensions', what: 'Income, costs and profit for each branch and Head Office.', target: { page: ['finance', 'cost-centres'] } },
    { name: 'Fixed Asset Register', what: 'Cost, depreciation and book value of every asset.', target: P('assets', ['no', 'name', 'category', 'branch', 'cost', 'accumulated', 'bookValue', 'status']) },
    { name: 'Asset Depreciation Ledger', what: 'Fixed assets and depreciation.', target: P('assets', ['category', 'cost', 'accumulated', 'bookValue'], { groupBy: 'category', chart: 'bar' }) },
    // 29 Dec, Delmon's required reports
    { name: 'Overdue Invoices', erp: 'Overdue invoice report', what: 'Customer invoices past their due date, longest overdue first.', target: P('sales-invoices', ['no', 'date', 'dueDate', 'overdueDays', 'customer', 'salesman', 'total', 'paid', 'outstanding'], { conds: [{ field: 'overdueDays', op: '>', value: '0' }], sort: { key: 'overdueDays', dir: 'desc' } }) },
    { name: 'Salesman Outstanding', erp: 'Outstanding by salesman', what: 'What customers still owe on each salesman\'s invoices, and how much of it is overdue.', target: P('sales-invoices', ['salesman', 'outstanding', 'total', 'paid'], { groupBy: 'salesman', conds: [{ field: 'outstanding', op: '>', value: '0' }], chart: 'bar', chartOf: 'outstanding' }) },
    { name: 'Customer Payment History', erp: 'Receipts by customer, collection', what: 'Every receipt from each customer, with the account it went into and the invoices it paid.', target: P('payments', ['party', 'no', 'date', 'bank', 'ref', 'settled', 'state', 'amount'], { groupBy: 'party', detail: true, conds: [{ field: 'kind', op: '=', value: 'Customer receipt' }], sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Customer Advance Payments', erp: 'Deposits, retainers, advance payment report', what: 'Money customers paid in advance: used against invoices, given back and what is left.', target: P('advances', ['no', 'date', 'party', 'bank', 'amount', 'used', 'refunded', 'left'], { conds: [{ field: 'kind', op: '=', value: 'Customer' }], sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Overdue Purchase Bills', erp: 'Overdue supplier bills', what: 'Supplier bills past their due date, longest overdue first.', target: P('purchase-bills', ['no', 'supplierRef', 'date', 'dueDate', 'overdueDays', 'supplier', 'total', 'paid', 'outstanding'], { conds: [{ field: 'overdueDays', op: '>', value: '0' }], sort: { key: 'overdueDays', dir: 'desc' } }) },
    { name: 'Supplier Payment History', erp: 'Payments by supplier', what: 'Every payment to each supplier, with the account it came from and the bills it paid.', target: P('payments', ['party', 'no', 'date', 'bank', 'ref', 'settled', 'state', 'amount'], { groupBy: 'party', detail: true, conds: [{ field: 'kind', op: '=', value: 'Supplier payment' }], sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Supplier Advance Payments', erp: 'Advance payment to suppliers', what: 'Money paid to suppliers in advance: used against bills and what is left.', target: P('advances', ['no', 'date', 'party', 'bank', 'amount', 'used', 'left'], { conds: [{ field: 'kind', op: '=', value: 'Supplier' }], sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Cash and Bank Book', erp: 'Cash book, bank book', what: 'Money in and out of each cash and bank account, line by line, with the balance after it.', target: P('cash-book', ['account', 'date', 'docNo', 'memo', 'ref', 'in', 'out', 'balance'], { groupBy: 'account', detail: true }) },
    { name: 'VAT Transaction Details', erp: 'VAT transactions, VAT output, VAT input, VAT summary, 5% sales, 5% purchase, tax credit note, tax debit note, VAT transaction details', what: 'Every document in the VAT figures of a period: output, input, 5% sales, 5% purchases, credit and debit notes, with a summary.', target: { page: ['finance', 'vat-transactions'] } },
  ] },
  { area: 'Selling', module: 'sales', reports: [
    // 20 Dec, BR-111: every sales document type on one page, each type a tab (Sales › Sales Register)
    { name: 'Sales Register (all documents)', what: 'Every enquiry, quotation, order, delivery note, invoice, return and receipt in a period, with where each came from and what followed, totalled by type.', target: { page: ['sales', 'register'] } },
    { name: 'Sales Reports', what: 'Every sales report on one screen: all types, cash, card and credit (POS and direct), customer, salesman, item, brand, category, month wise and trend. Detailed or Summary.', target: { page: ['reports', 'sales-reports'] } },
    { name: 'Category & Brand Reports', what: 'Sales, profitability, stock availability, variant valuation, family summary, fast and slow movers and customer purchases by category, brand, family or attribute, with drill-down to the item and its documents.', target: { page: ['reports', 'category-brand'] } },
    { name: 'Sales Performance', what: 'Targets and achievement, salesman leaderboard, revenue by region and area with the top salesman in each, what each customer type buys, and new, returning and slipping customers.', target: { page: ['reports', 'sales-performance'] } },
    { name: 'Salesman Reports', what: 'Sales, margin and collections by salesman.', target: { page: ['sales', 'salesman-reports'] } },
    { name: 'Cash Sales Collection', what: 'Cash sales and how many days their money took to come in: collected on time, collected late, or still unpaid, by salesman.', target: { page: ['sales', 'cash-collection'] } },
    { name: 'Daily Sales & Collection', what: 'The day\'s sales, cash and credit apart, and the money received, by salesman and by the account it went into.', target: { page: ['sales', 'daily-sales'] } },
    { name: 'Pending Deliveries', what: 'Confirmed sales order lines with goods still to go out, oldest first, with the stock on hand to send them.', target: { page: ['sales', 'pending-deliveries'] } },
    { name: 'Customer Last Rates', what: 'Last price each customer paid for each item.', target: { page: ['sales', 'last-rates'] } },
    { name: 'Sales Analytics', what: 'Sales by month.', target: P('sales-invoices', ['month', 'net', 'total'], { groupBy: 'month', chart: 'line' }) },
    { name: 'Customer-wise Sales', erp: 'Sales Analytics (by customer)', what: 'Net sales per customer.', target: P('sales-invoices', ['customer', 'net', 'vat', 'total'], { groupBy: 'customer', chart: 'bar' }) },
    { name: 'Item-wise Sales History', what: 'Quantity and value sold per item.', target: P('sales-items', ['sku', 'item', 'qty', 'amount', 'margin'], { groupBy: 'sku', chart: 'bar' }) },
    { name: 'Territory-wise Sales', erp: 'Territory Target Variance', what: 'Sales per branch.', target: P('sales-invoices', ['branch', 'net', 'total'], { groupBy: 'branch', chart: 'pie' }) },
    { name: 'Sales Order Analysis', what: 'Ordered, delivered and pending per order line.', target: P('so-items', ['so', 'date', 'customer', 'sku', 'qty', 'delivered', 'pending', 'amount', 'status']) },
    // was a builder list of the same open order lines; Pending Deliveries shows them with the stock to send them, so this name now opens it and is one card with it (21 Dec, "remove any duplicated links on reports")
    { name: 'Pending SO Items to Deliver', erp: 'Pending SO Items For Purchase Request', what: 'Order lines not yet delivered.', target: { page: ['sales', 'pending-deliveries'] } },
    { name: 'Quotation Trends', what: 'Quotations by month and status.', target: P('quotations', ['month', 'value'], { groupBy: 'month', chart: 'bar' }) },
    { name: 'Lost Quotations', erp: 'Lost Quotations', what: 'Declined and expired quotations.', target: P('quotations', ['no', 'date', 'customer', 'owner', 'value', 'status'], { conds: [{ field: 'status', op: '!=', value: 'Accepted' }, { field: 'status', op: '!=', value: 'Sent' }, { field: 'status', op: '!=', value: 'Draft' }, { field: 'status', op: '!=', value: 'Ready to send' }] }) },
    { name: 'Lost Opportunity', what: 'Lost enquiries and why.', target: P('enquiries', ['no', 'date', 'customer', 'source', 'value', 'lostReason'], { conds: [{ field: 'status', op: '=', value: 'Lost' }], groupBy: 'lostReason' }) },
    { name: 'Opportunity Summary by Source', erp: 'Opportunity Summary by Sales Stage', what: 'Enquiries per source.', target: P('enquiries', ['source', 'value'], { groupBy: 'source', chart: 'pie' }) },
    { name: 'Sales Person-wise Quotations', erp: 'Sales Person-wise Transaction Summary', what: 'Quotations per sales person.', target: P('quotations', ['owner', 'value'], { groupBy: 'owner', chart: 'bar' }) },
    { name: 'Sales Pipeline Analytics', what: 'Deal value by stage.', target: P('deals', ['stage', 'value'], { groupBy: 'stage', chart: 'bar' }) },
    { name: 'Customer Credit Balance', what: 'Credit limit against what each customer owes and has on order.', target: P('customers', ['name', 'creditLimit', 'outstanding', 'available', 'priceList'], { conds: [{ field: 'creditLimit', op: '>', value: '0' }] }) },
    { name: 'Delivery Note Trends', what: 'Invoiced deliveries by month.', target: P('sales-items', ['month', 'qty', 'amount'], { groupBy: 'month', chart: 'line' }) },
    { name: 'Sales Returns', erp: 'Sales Return (credit notes)', what: 'Credit notes by customer and reason.', target: { page: ['sales', 'returns'] } },
    // 29 Dec, Delmon's required reports
    { name: 'Quotation Report', erp: 'Approved, pending, rejected quotations', what: 'Quotations as approved, pending and rejected, with the value of each.', target: P('quotations', ['decision', 'no', 'date', 'customer', 'owner', 'status', 'value'], { groupBy: 'decision', detail: true, conds: [{ field: 'status', op: '!=', value: 'Revised' }], sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Pending Orders by Salesman', erp: 'Order pending', what: 'What each salesman\'s customers have ordered and not yet received.', target: P('so-items', ['salesman', 'pendingAmount', 'pending', 'qty', 'delivered'], { groupBy: 'salesman', conds: [{ field: 'pending', op: '>', value: '0' }], chart: 'bar', chartOf: 'pendingAmount' }) },
    { name: 'Credit Note Report', erp: 'Tax credit note, sales return report', what: 'Every credit note with its invoice, reason, net, VAT and total.', target: P('credit-notes', ['no', 'date', 'customer', 'invoice', 'salesman', 'reason', 'net', 'vat', 'total'], { sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Cancelled Invoices', erp: 'Cancelled invoice report, deleted invoices', what: 'Sales invoices that were deleted or credited in full, with who did it, when and why.', target: { page: ['finance', 'cancelled-invoices'] } },
    ...SALES_REPORTS.map(r => ({ name: r.name, what: r.what, target: { preset: r.spec } as LibTarget })),
  ] },
  { area: 'CRM', module: 'crm', reports: [
    { name: 'Lead Conversion', what: 'Leads that came in during the period, how many became customers and how long it took.', target: { page: ['reports', 'crm-leads'] } },
    { name: 'Lead Source Effectiveness', what: 'What each lead source led to: leads qualified, quoted and won, and the value won.', target: { page: ['reports', 'crm-sources'] } },
    { name: 'Sales Funnel', what: 'How far leads and deals got: from lead to contacted, qualified, deal, quotation and won.', target: { page: ['reports', 'crm-funnel'] } },
    { name: 'Open Deals Ageing', what: 'How long each open deal has been open, in its stage and without anything happening.', target: { page: ['reports', 'crm-ageing'] } },
    { name: 'Lost Deals', what: 'Deals lost in the period with the reason, the competitor and the stage they were lost from.', target: { page: ['reports', 'crm-lost'] } },
    { name: 'Quotation Conversion', what: 'Quotations sent to customers and how many were accepted, in number and in value.', target: { page: ['reports', 'crm-conversion'] } },
    { name: 'Salesperson Performance', what: 'Each salesperson\'s leads, quotations, deals, visits, follow-ups and sales in the period.', target: { page: ['reports', 'crm-people'] } },
    { name: 'Follow-up Effectiveness', what: 'Planned calls, visits, meetings, emails and tasks: done on time, late or overdue, and what moved after them.', target: { page: ['reports', 'crm-follow-ups'] } },
    { name: 'Campaign Return (ROI)', what: 'What each campaign cost, the leads and enquiries it brought in, and the orders that followed.', target: { page: ['reports', 'crm-campaign-roi'] } },
    { name: 'Inactive Customers', what: 'Customers with no invoice for more than 30 days, and those who never bought.', target: { page: ['reports', 'crm-inactive'] } },
    { name: 'Customer Retention', what: 'Month by month: customers kept from the month before, new, back again, and not kept.', target: { page: ['reports', 'crm-retention'] } },
    { name: 'Customer Lifetime Value', what: 'What each customer has been worth since their first invoice, and their yearly pace.', target: { page: ['reports', 'crm-customer-value'] } },
    { name: 'Complaints and Response', what: 'Complaints of the period, how long they took, whether they were in time, and the customers\' ratings.', target: { page: ['reports', 'crm-complaints'] } },
  ] },
  { area: 'Buying', module: 'procurement', reports: [
    // 20 Dec, BR-111: every purchase document type on one page; the bill register (BR-45) and goods receipt register (BR-46) are its tabs
    { name: 'Purchase Register (all documents)', what: 'Every material request, RFQ, order, goods receipt, bill, return, landed cost and payment in a period, with where each came from and what followed, totalled by type.', target: { page: ['procurement', 'register'] } },
    { name: 'Purchase Reports', erp: 'Purchases by supplier, purchases by item, purchases by buyer', what: 'Purchases by supplier, item and buyer, grouped with a total for each, and split by month, quarter, year or branch. Supplier bills less purchase returns.', target: { page: ['reports', 'purchase-reports'] } },
    { name: 'Supplier Last Rates', what: 'Last price each supplier charged for each item.', target: { page: ['procurement', 'last-rates'] } },
    { name: 'Supplier Scorecards', what: 'On-time, quality and price per supplier.', target: { page: ['procurement', 'scorecards'] } },
    { name: 'Goods Receipt Register', what: 'Each goods receipt with its orders, warehouse, quantities, batches and what is billed.', target: { page: ['procurement', 'grn-register'] } },
    { name: 'Purchase Analytics', what: 'Purchases by month.', target: P('purchase-bills', ['month', 'net', 'total'], { groupBy: 'month', chart: 'line' }) },
    { name: 'Supplier-wise Purchases', what: 'Ordered value per supplier.', target: P('po-items', ['supplier', 'amount', 'pendingAmount'], { groupBy: 'supplier', chart: 'bar' }) },
    { name: 'Purchase Order Analysis', what: 'Ordered, received and pending per order line.', target: P('po-items', ['po', 'date', 'supplier', 'sku', 'qty', 'received', 'pending', 'amount', 'status']) },
    { name: 'Purchase Order Items To Be Received', what: 'Open lines and whether they are late.', target: P('po-items', ['po', 'expected', 'supplier', 'warehouse', 'sku', 'pending', 'pendingAmount', 'late'], { conds: [{ field: 'pending', op: '>', value: '0' }] }) },
    { name: 'Purchase Tracker', what: 'Each purchase order from request to receipt.', target: { page: ['reports', 'procurement-status'] } },
    { name: 'Requested Items To Order and Receive', what: 'Material request lines still to arrange.', target: P('material-requests', ['mr', 'date', 'neededBy', 'warehouse', 'sku', 'qty', 'viaTransfer', 'viaPurchase', 'pending', 'status']) },
    { name: 'Supplier Quotation Comparison', what: 'Offers side by side per item.', target: { page: ['procurement', 'rfqs'] } },
    { name: 'Item-wise Purchase History', what: 'Quantity and value bought per item.', target: P('po-items', ['sku', 'item', 'qty', 'amount'], { groupBy: 'sku', chart: 'bar' }) },
    // 29 Dec, Delmon's required reports
    { name: 'Daily Purchases', erp: 'Daily purchase report', what: 'Supplier bills added up per day.', target: P('purchase-bills', ['date', 'net', 'vat', 'total'], { groupBy: 'date' }) },
    { name: 'Brand-wise Purchases', erp: 'Brand-wise purchase report', what: 'Ordered value and quantity per brand.', target: P('po-items', ['brand', 'amount', 'qty', 'received'], { groupBy: 'brand', chart: 'bar' }) },
    { name: 'Supplier-wise Purchase History', what: 'What was bought from each supplier, item by item.', target: P('po-items', ['supplier', 'item', 'amount', 'qty', 'received'], { groupBy: 'supplier', thenBy: ['item'] }) },
    { name: 'Purchase Price Comparison', what: 'Each item\'s average price from every supplier, side by side.', target: P('po-items', ['supplier', 'item', 'qty', 'rate'], { matrix: { rows: 'item', cols: 'supplier', measure: 'rate', agg: 'avg' } }) },
    { name: 'Purchase Return Report', erp: 'Debit note report, tax debit note', what: 'Every debit note for goods sent back, with its reason, net, VAT and total.', target: P('debit-notes', ['no', 'date', 'supplier', 'po', 'reason', 'net', 'vat', 'total'], { sort: { key: 'date', dir: 'desc' } }) },
  ] },
  { area: 'Stock', module: 'inventory', reports: [
    { name: 'Stock by Location', what: 'Available (on hand less reserved) per item and warehouse, with reorder levels.', target: { page: ['inventory', 'stock'] } },
    { name: 'Stock by Category, Brand and Family', what: 'Stock availability and variant valuation by category, brand, product family or attribute, with fast and slow movers.', target: { page: ['reports', 'category-brand'] } },
    { name: 'Stock Balance', what: 'On hand, reserved and value per item and warehouse.', target: P('stock-balance', ['sku', 'item', 'warehouse', 'qty', 'reserved', 'available', 'avg', 'value']) },
    { name: 'Warehouse-wise Stock Value', erp: 'Warehouse wise Stock Value', what: 'Stock value per warehouse.', target: P('stock-balance', ['warehouse', 'qty', 'value'], { groupBy: 'warehouse', chart: 'pie', chartOf: 'value' }) },
    { name: 'Stock Value by Category', erp: 'Item Group-wise Stock Value', what: 'Stock value per category.', target: P('stock-balance', ['category', 'value'], { groupBy: 'category', chart: 'bar' }) },
    { name: 'Stock Ledger', what: 'Every in and out, with running balance.', target: { page: ['reports', 'ledger'] } },
    { name: 'Stock Ledger Entries', erp: 'Stock Ledger (flat)', what: 'Every movement as rows you can filter and group.', target: P('stock-ledger', ['date', 'docNo', 'kind', 'sku', 'warehouse', 'qtyIn', 'qtyOut', 'value']) },
    // 29 Dec, Delmon's required reports
    { name: 'Out of Stock Items', what: 'Items kept in stock with nothing on hand anywhere.', target: P('items', ['sku', 'name', 'brand', 'category', 'reorder', 'onHand', 'lastSold'], { conds: [{ field: 'stocked', op: '=', value: 'Yes' }, { field: 'onHand', op: '<=', value: '0' }], sort: { key: 'lastSold', dir: 'desc' } }) },
    { name: 'Brand-wise Stock', erp: 'Brand-wise stock report', what: 'Quantity and value on hand per brand.', target: P('stock-balance', ['brand', 'value', 'qty'], { groupBy: 'brand', chart: 'bar', chartOf: 'value' }) },
    { name: 'Stock Transfers', erp: 'Stock transfer report', what: 'Every transfer line with what was sent, received and is still on the way.', target: P('transfer-items', ['no', 'date', 'from', 'to', 'sku', 'item', 'qty', 'received', 'pending', 'status'], { sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Stock Adjustments', erp: 'Stock adjustment report', what: 'Every stock entry and count with its reason, quantity and value.', target: P('stock-adjustments', ['no', 'date', 'kind', 'warehouse', 'sku', 'item', 'qty', 'value', 'reason'], { sort: { key: 'date', dir: 'desc' } }) },
    { name: 'Damaged and Expired Stock', erp: 'Damaged stock, expired stock', what: 'Stock written off as damaged or expired, by type, with its cost.', target: P('stock-adjustments', ['damage', 'no', 'date', 'warehouse', 'sku', 'item', 'qty', 'value', 'reason'], { groupBy: 'damage', detail: true, conds: [{ field: 'damage', op: '!=', value: '' }] }) },
    { name: 'Stock Projected Qty', what: 'On hand less reserved against reorder level.', target: P('stock-balance', ['sku', 'item', 'warehouse', 'qty', 'reserved', 'available', 'reorder', 'belowReorder']) },
    { name: 'Item Shortage Report', what: 'Locations below reorder level.', target: { page: ['reports', 'low-stock'] } },
    { name: 'Stock Ageing', what: 'How long stock has been sitting.', target: { page: ['reports', 'stock-aging'] } },
    { name: 'Stock Value and Valuation', erp: 'Stock and Account Value Comparison', what: 'Quantity and value at a date.', target: { page: ['reports', 'stock-valuation'] } },
    { name: 'Stock in Transit', what: 'Transfers dispatched but not received.', target: { page: ['reports', 'in-transit'] } },
    { name: 'Back Orders', what: 'Sales order lines waiting for stock, and the purchase order or transfer bringing it.', target: { page: ['inventory', 'back-orders'] } },
    { name: 'Item Prices', erp: 'Item Prices', what: 'Cost, selling price and margin per item.', target: P('items', ['sku', 'name', 'category', 'cost', 'price', 'markup']) },
    { name: 'Batch-wise Balance History', what: 'Stock per batch and expiry.', target: { page: ['inventory', 'batches'] } },
    { name: 'Serial No Ledger', what: 'Where each serial number went.', target: { page: ['inventory', 'serials'] } },
    { name: 'Landed Cost Report', what: 'Freight and duty added to item cost.', target: { page: ['procurement', 'landed-costs'] } },
  ] },
  { area: 'HR and payroll', module: 'hr', reports: [
    { name: 'Employee Analytics', what: 'Headcount per department.', target: P('employees', ['department', 'gross'], { groupBy: 'department', chart: 'bar', chartOf: 'count' }) },
    { name: 'Employee Information', what: 'All employees with key details.', target: P('employees', ['no', 'name', 'nationality', 'department', 'designation', 'branch', 'joinDate', 'years', 'status']) },
    { name: 'Visa and ID Expiry', erp: 'Employee documents', what: 'Visas and Emirates IDs by expiry date.', target: P('employees', ['no', 'name', 'visaExpiry', 'eidExpiry'], { sort: { key: 'visaExpiry', dir: 'asc' } }) },
    { name: 'Employee Leave Balance', what: 'Leave days left per employee.', target: P('employees', ['no', 'name', 'department', 'leaveBalance'], { sort: { key: 'leaveBalance', dir: 'desc' } }) },
    { name: 'Monthly Attendance Sheet', what: 'Present, absent, leave and late per month.', target: P('attendance', ['month', 'employee', 'workDays', 'present', 'absent', 'leave', 'late', 'rate']) },
    { name: 'Salary Register', what: 'Pay components per employee per month.', target: P('salary', ['month', 'employee', 'department', 'basic', 'housing', 'transport', 'overtime', 'deductions', 'gross', 'net']) },
    { name: 'Payroll Cost by Department', erp: 'Salary Payments Based On Payment Mode', what: 'Net pay per department.', target: P('salary', ['department', 'gross', 'net'], { groupBy: 'department', chart: 'pie', chartOf: 'net' }) },
    { name: 'End of Service Gratuity', what: 'Accrued gratuity per employee.', target: { page: ['hr', 'gratuity'] } },
    { name: 'Employee Advance Summary', what: 'Advances still to recover.', target: P('employees', ['no', 'name', 'advance'], { conds: [{ field: 'advance', op: '>', value: '0' }] }) },
    { name: 'Expense Claim Summary', what: 'Claims by employee and status.', target: P('claims', ['employee', 'total'], { groupBy: 'employee', chart: 'bar' }) },
    { name: 'Shift Roster', erp: 'Shift Assignment', what: 'Who works which shift each day.', target: { page: ['hr', 'shifts'] } },
  ] },
  { area: 'Manufacturing', module: 'manufacturing', reports: [
    { name: 'BOM Explorer', erp: 'BOM Search', what: 'Components, operations and unit cost of each item made.', target: { page: ['manufacturing', 'boms'] } },
    { name: 'BOM Stock Report', what: 'Can the stock on hand cover each open work order?', target: { page: ['manufacturing', 'plan'] } },
    { name: 'Work Order Summary', what: 'Open, in process and completed orders with what is short.', target: { page: ['manufacturing', 'work-orders'] } },
    { name: 'Production Planning Report', what: 'Material needs of all open work orders against free stock.', target: { page: ['manufacturing', 'plan'] } },
  ] },
  { area: 'Projects', module: 'projects', reports: [
    { name: 'Project Summary', what: 'Hours, cost, billing and margin per project.', target: { page: ['projects', 'list'] } },
    { name: 'Daily Timesheet Summary', what: 'Hours logged per person per day.', target: P('timesheets', ['date', 'employee', 'project', 'task', 'hours', 'billable']) },
    { name: 'Timesheet Billing Summary', what: 'Billable hours per project, billed and not yet billed.', target: P('timesheets', ['project', 'hours', 'cost'], { groupBy: 'project', chart: 'bar', conds: [{ field: 'billable', op: '=', value: 'Billable' }] }) },
    { name: 'Employee Hours Utilisation', erp: 'Employee Hours Utilization Based On Timesheet', what: 'Hours per person, billable against internal.', target: P('timesheets', ['employee', 'hours'], { groupBy: 'employee', chart: 'bar' }) },
    { name: 'Project-wise Stock Tracking', what: 'Materials issued from stock to each project.', target: { page: ['inventory', 'entries'] } },
    { name: 'Service Call Analysis', erp: 'Issue Summary', what: 'Calls by priority and status, with response times.', target: { page: ['projects', 'service'] } },
  ] },
  // 29 Dec, Delmon's required reports: the owner's questions, on one tab (Overview)
  { area: 'Management', module: 'reports', reports: [
    { name: 'Top 20 Customers by Sales', erp: 'Best performing customers', what: 'The 20 customers who bought most this year, beside the same period last year.', target: P('sales-invoices', ['customer', 'net', 'vat', 'total'], { groupBy: 'customer', top: 20, compare: 'last-year', chart: 'bar', chartOf: 'net' }) },
    { name: 'Top 20 Items by Sales', erp: 'Top selling items', what: 'The 20 items that sold most this year, beside the same period last year.', target: P('sales-items', ['item', 'amount', 'qty'], { groupBy: 'item', top: 20, compare: 'last-year', chart: 'bar', chartOf: 'amount' }) },
    { name: 'Best Profit-Making Items', erp: 'Most profitable items', what: 'The 20 items with the most gross profit this year, beside the same period last year.', target: P('sales-items', ['item', 'margin', 'amount', 'cost', 'qty'], { groupBy: 'item', top: 20, compare: 'last-year', chart: 'bar', chartOf: 'margin' }) },
    { name: 'Customer Sales Growth', what: 'Each customer\'s sales this year against the same period last year.', target: P('sales-invoices', ['customer', 'net'], { groupBy: 'customer', compare: 'last-year' }) },
    { name: 'Brand-wise Sales Performance', what: 'Each brand\'s sales this year against the same period last year.', target: P('sales-items', ['brand', 'amount', 'qty'], { groupBy: 'brand', compare: 'last-year', chart: 'bar', chartOf: 'amount' }) },
    { name: 'Monthly Sales Comparison', what: 'Sales of each month this year against the month before.', target: P('sales-invoices', ['month', 'net'], { groupBy: 'month', compare: 'previous', chart: 'bar' }) },
    { name: 'Year-on-Year Comparison', erp: 'Current year against previous year', what: 'Sales of each month this year against the same month last year.', target: P('sales-invoices', ['month', 'net'], { groupBy: 'month', compare: 'last-year', chart: 'bar' }) },
    { name: 'Purchases vs Sales', erp: 'Purchase vs sales analysis', what: 'Net sales, net purchases and the difference, month by month.', target: P('sales-purchases', ['month', 'sales', 'purchases', 'diff'], { groupBy: 'month' }) },
    { name: 'Receivables vs Payables Summary', what: 'What customers owe you against what you owe suppliers, by how late it is.', target: P('open-balances', ['age', 'receivable', 'payable', 'netDue'], { groupBy: 'age' }) },
    { name: 'Total Inventory Investment', what: 'Money held in stock, by branch and warehouse.', target: P('stock-balance', ['branch', 'warehouse', 'value', 'qty'], { groupBy: 'branch', thenBy: ['warehouse'] }) },
    { name: 'Dead Stock Value', erp: 'Non-moving stock', what: 'Items on hand with no sale for 180 days or more, and the money in them.', target: P('items', ['sku', 'name', 'brand', 'category', 'onHand', 'lastSold', 'idleDays', 'stockValue'], { conds: [{ field: 'stocked', op: '=', value: 'Yes' }, { field: 'idleDays', op: '>=', value: '180' }, { field: 'onHand', op: '>', value: '0' }], sort: { key: 'stockValue', dir: 'desc' } }) },
  ] },
]

/** Whether this role can open the list a ready-made report is built on. A report on a list of another module is not offered
 *  (it opened on some other list before), nor one that is only about cost where the role may not see cost. */
export const presetOpens = (t: LibTarget, ok: (m: ModuleId) => boolean, d: Index['data']) => {
  if (!('preset' in t)) return true
  const src = sourceById(t.preset.source), of = src?.fields.find(f => f.key === t.preset.chartOf)
  return !!src && ok(src.module) && !(of?.cost && costRestricted(d))
}
/** Reports are grouped like Transactions. Each library area belongs to one group; a few pipeline reports go under CRM. */
const AREA_GROUP: Record<string, string> = { Dashboards: 'dashboards', Accounts: 'finance', Selling: 'sales', CRM: 'crm', Management: 'dashboards', Buying: 'purchase', Stock: 'inventory', 'HR and payroll': 'hr', Manufacturing: 'production', Projects: 'production' }
const CRM_REPORTS = new Set(['CRM Reports', 'Sales Forecast vs Target', 'Lost Opportunity', 'Opportunity Summary by Source', 'Sales Pipeline Analytics'])
export const reportGroupOf = (area: string, e: LibEntry) => (CRM_REPORTS.has(e.name) ? 'crm' : AREA_GROUP[area] ?? 'dashboards')
/** Every report in a group, in library order, with the area it comes from. */
/** The screen a library target really opens: a statement opens Financial Statements (at its tab), so it counts as that screen. */
export const homeKey = (t: LibTarget) => { if (!('page' in t)) return JSON.stringify(t); const h = insideOf(t.page[0], t.page[1]); return h ? `${h.module}/${h.page}` : t.page.join('/') }
/** An area's reports, each screen once: an entry that opens the same screen as an earlier one (the statements, which are all
 *  tabs of Financial Statements) is folded into it, and its name is kept in `also` so the page's search still finds it (13 Dec). */
export const reportsInGroup = (g: string) => {
  const out: (LibEntry & { area: string; module: ModuleId; also?: string[] })[] = []
  for (const a of LIBRARY) for (const e of a.reports) {
    if (reportGroupOf(a.area, e) !== g) continue
    // a screen listed in two areas is listed in one only (21 Dec, "remove any duplicated links on reports"): see homeAreaOf
    if ('page' in e.target && HOME_AREA.get(homeKey(e.target)) !== a.area) continue
    const kept = 'page' in e.target ? out.find(x => 'page' in x.target && homeKey(x.target) === homeKey(e.target)) : undefined
    if (kept) { kept.also = [...(kept.also ?? []), e.name]; continue }
    const also = [...(e.also ?? []), ...('page' in e.target ? OTHER_NAMES.get(homeKey(e.target)) ?? [] : [])]
    out.push({ ...e, area: a.area, module: a.module, ...(also.length ? { also } : {}) })
  }
  return out
}
/** For each screen the library opens from more than one area: the one area that lists it. The entry in the
 *  area of the screen's own module wins (Purchase Register under Buying, not Accounts); otherwise the first in the library. */
const HOME_AREA = (() => {
  const m = new Map<string, string>(), own = new Set<string>()
  for (const a of LIBRARY) for (const e of a.reports) {
    if (!('page' in e.target)) continue
    const k = homeKey(e.target), first = m.get(k)
    // entries in the same area are folded into the first by reportsInGroup, so only another area competes
    if (first === a.area) continue
    const mine = k.split('/')[0] === a.module
    if (!first || (mine && !own.has(k))) { m.set(k, a.area); if (mine) own.add(k) }
  }
  return m
})()
/** The names of a screen's entries in other areas, so the kept card's search still finds them. */
const OTHER_NAMES = (() => {
  const m = new Map<string, string[]>()
  for (const a of LIBRARY) for (const e of a.reports) {
    if (!('page' in e.target)) continue
    const k = homeKey(e.target), home = HOME_AREA.get(k)!
    if (home !== a.area) m.set(k, [...(m.get(k) ?? []), e.name])
  }
  return m
})()
/** The group each Reports screen is listed under, for the menu. */
export const REPORT_PAGE_GROUP: Record<string, string> = Object.fromEntries(LIBRARY.flatMap(a => a.reports.flatMap(e => 'page' in e.target && e.target.page[0] === 'reports' ? [[e.target.page[1], reportGroupOf(a.area, e)]] : [])))

export const BUILDER_KEY = 'qanat.builder'
/** Set while the report on the builder page was opened to read, not to build. */
export const READY_KEY = 'qanat.builder.ready'
/** The report the builder page shows next, without going there (the Report Explorer draws it in its own page). */
export function holdSpec(spec: Omit<BuilderSpec, 'id' | 'name'> & { id?: string; name?: string }, ready = false) {
  try { if (ready) ss.set(READY_KEY, '1'); else ss.remove(READY_KEY); ss.set(BUILDER_KEY, JSON.stringify({ id: '', name: '', ...spec })) } catch { /* ignore */ }
}
/** Open the builder with a spec (from the library, a saved report, or a list page). */
export function builderLink(spec: Omit<BuilderSpec, 'id' | 'name'> & { id?: string; name?: string }, ready = false) {
  holdSpec(spec, ready)
  location.hash = '#/reports/builder'
  window.dispatchEvent(new Event('qanat-builder'))
}
/** 29 Dec: open a finished report of the library on its figures, with its dates and filters above them.
 *  Its steps are one click away. */
export const openReport = (spec: Parameters<typeof builderLink>[0]) => builderLink(spec, true)
/** Open the builder on its first page, for a new report. */
export function builderStart() {
  ss.remove(READY_KEY)
  ss.remove(BUILDER_KEY)
  location.hash = '#/reports/builder'
  window.dispatchEvent(new Event('qanat-builder'))
}

/* ---- the kinds of report on the builder's first page (24 Dec) ---- */
export type ReportKind = 'list' | 'summary' | 'matrix' | 'month'
export const groupableOf = (src: Source) => src.fields.filter(f => !f.joined && (!isNumeric(f.type) || f.type === 'num'))
export const summable = (f: Field) => isNumeric(f.type) && f.type !== 'pct' && !f.noSum
/** Who or what the records are about (customer, supplier, item…), not each record's own number. */
export const aboutField = (src: Source) => { const g = groupableOf(src); return g.find(f => /^(customer|supplier|party|item|employee|branch)$/i.test(f.key)) ?? g.find(f => /customer|supplier|party|item|employee|branch/i.test(f.key)) ?? g[0] }
export const kindOf = (s: BuilderSpec): ReportKind => (s.matrix ? 'matrix' : s.pivot ? 'month' : s.groupBy ? 'summary' : 'list')
/** The kinds a source can be shown as: months need a date and an amount, a matrix needs two fields to cross. */
export function kindsFor(src?: Source): ReportKind[] {
  if (!src) return ['list']
  const g = groupableOf(src)
  return ['list', ...(g.length ? ['summary' as const] : []), ...(g.length > 1 ? ['matrix' as const] : []), ...(src.dateField && src.fields.some(summable) ? ['month' as const] : [])]
}
/** The report as another kind; the same kind is left exactly as it was set up. */
export function withKind(s: BuilderSpec, kind: ReportKind): BuilderSpec {
  const src = sourceById(s.source)
  if (!src || kind === kindOf(s) || !kindsFor(src).includes(kind)) return s
  const about = aboutField(src)?.key ?? ''
  const plain: BuilderSpec = { ...s, matrix: null, pivot: null, groupBy: '', thenBy: [], detail: false, chart: 'none' }
  if (kind === 'summary') return { ...plain, groupBy: about, chart: 'bar' }
  if (kind === 'month') return { ...plain, pivot: { by: about, measure: (src.fields.find(f => summable(f) && s.columns.includes(f.key)) ?? src.fields.find(summable))!.key } }
  if (kind === 'matrix') { const across = groupableOf(src).filter(f => f.key !== about); return { ...plain, matrix: { rows: about, cols: (across.find(f => f.key === 'month') ?? across[0])!.key, measure: 'count' } } }
  return plain
}
/** List screens that can open as a report in the builder: `module:page` → source. */
export const LIST_SOURCE: Record<string, string> = {
  'sales:invoices': 'sales-invoices', 'sales:price-lists': 'items', 'sales:orders': 'so-items', 'sales:quotations': 'quotations', 'sales:enquiries': 'enquiries',
  'procurement:orders': 'po-items', 'procurement:requests': 'material-requests', 'finance:bills': 'purchase-bills', 'finance:receipts': 'payments', 'finance:supplier-payments': 'payments',
  'finance:journal': 'gl', 'finance:cheques': 'cheques', 'finance:ledger': 'gl', 'inventory:items': 'items', 'inventory:stock': 'stock-balance', 'crm:customers': 'customers', 'crm:suppliers': 'suppliers', 'crm:pipeline': 'deals',
  'hr:employees': 'employees', 'hr:payroll': 'salary', 'hr:attendance': 'attendance', 'hr:documents': 'employees',
}
export function openListAsReport(listKey: string) {
  const s = sourceById(LIST_SOURCE[listKey]); if (!s) return
  builderLink({ source: s.id, columns: s.defaults, conds: [], groupBy: '', chart: 'none' })
}
