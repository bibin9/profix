/* eslint-disable @typescript-eslint/no-explicit-any */
import { NO } from '../lib/noName'
import { tAttr } from '../lib/i18n'
import { serverMoveDoc } from '../lib/movedoc'
import { displayCase } from '../lib/itemChecks'
import { t as tAria, tf, getLang, isoLtr } from '../lib/i18n'
import { chartFrom, rw } from './reportBits'
import { ACC, balances, journalFor } from '../lib/accounting'
import { compound } from '../lib/units'
import type { ReactNode } from 'react'
import type { Filters, Item } from '../lib/types'
import { onOrderQty, openPOLines } from '../lib/onorder'
import { AheadNote } from '../components/StockNotes'
import { avgCostAsOf, deliveredLines, invoiceBalance, key, lowStock, notBelowZero, stockAsOf, stockTotal, suggestQty, transitLines, whInScope, type Index } from '../lib/engine'
import type { DrawerSpec } from '../lib/store'
import type { Col, Row } from '../components/DataTable'
import { addDays, cx, daysBetween, fmtAED, fmtQty, round2 } from '../lib/util'
import { backOrderedByLocation } from '../lib/backorders'
import { stockStatus, type StockFigure } from '../lib/stockstatus'
import { CRM_REPORT_DEFS } from './crmDefs'
import { profitLines, type ProfitLine } from './mis/profit'
import { poStatusOf } from '../lib/docFacts'
import { boundsOf, lastBounds, overdueIndex, overdueLabels } from '../lib/ageBuckets'

export { rw }

export type FilterKey = 'asOf' | 'range' | 'branch' | 'warehouse' | 'category' | 'brand' | 'group' | 'sku' | 'customer' | 'buckets' | 'person' | 'city'
export interface ChartSpec { title: string; kind: 'bar' | 'pie'; segmentKey: string; valueType: 'aed' | 'qty' | 'count'; data: { name: string; value: number }[]
  /** Every group, not just the top ten the bars show: the share pie needs the whole. */ whole?: { name: string; value: number }[]
  /** A group that can be left out of the bars when it dwarfs the rest, e.g. opening stock (round 12). */ outlier?: string }
export interface BuildCtx { idx: Index; f: Filters; open: (d: DrawerSpec) => void; can?: (m: 'inventory' | 'procurement', a: 'create') => boolean
  /** Low Stock: set when this user may ask suppliers for quotes; open holds the requests still waiting for prices. */
  rfq?: { open: { no: string; wh: string; skus: string[] }[] }
  /** Round 12: set when the user sees only some branches, so "no stock elsewhere" is said of their branches only. */
  scoped?: boolean
  /** Item Stock Status (BR-89): the server's figures (null while they are read); left out, they are worked out from the books. */
  stock?: Map<string, import('../lib/stockstatus').StockStatus> | null
  /** Opens another report narrowed the same way, or a screen, so a counted figure leads to the records it counts (CRM stage 2c). */
  go?: (report: string, patch: Partial<Filters>) => void; openCampaign?: (id: string) => void }
export interface ReportOut { rows: Row[]; cols: Col[]; chart?: ChartSpec; groupable: string[]; extra?: ReactNode; extraTitle?: string; empty?: string
  /** Columns made from stock cost (unit cost, value, COGS, margin). A role the server withholds cost from never sees them:
      the screen drops them and says why, so a withheld cost is never shown as 0 (SME review, P1). */
  costCols?: string[]
  /** The chart is drawn from stock cost, so it is dropped with the cost columns. */
  costChart?: boolean
  /** The ledger check under the table compares stock value, so it is dropped with the cost columns. */
  costExtra?: boolean
  /** Figures shown first among the key figures that are not a column's total, such as a conversion rate (CRM stage 2c). */
  facts?: (rows: Row[]) => { id: string; label: string; value: string; note?: string }[] }
export interface ReportDef {
  id: string; title: string; short: string; description: string; method?: string
  filters: FilterKey[]; build: (c: BuildCtx) => ReportOut; rowOpen?: (r: Row) => DrawerSpec | null
  /** Grouping the report opens with, until the user picks another (BR-89: Item Stock Status opens grouped by item, so each item has its total). */
  defaultGroupBy?: string
  /** On a phone each row, group and total is a block with every figure named (DataTable phoneStack), so nothing is off screen. */
  phoneStack?: boolean
  /** Days back the report opens with instead of the last 30, for figures that need a longer look (CRM stage 2c). */
  defaultDays?: number
  /** Its records are not kept by warehouse, so no warehouse is offered or named. */
  noWarehouse?: boolean
}

/** An item with no brand set shows, groups and filters as "No brand" on the stock reports (12 Dec). */
export const NO_BRAND = NO.brand
export const brandOf = (it: Item | undefined) => it?.brand?.trim() || NO_BRAND
const brandOk = (it: Item, f: Filters) => !f.brand || f.brand === 'all' || brandOf(it) === f.brand
const itemOk = (it: Item | undefined, f: Filters) => !!it && (f.category === 'all' || it.category === f.category) && brandOk(it, f) && (f.group === 'all' || it.group === f.group) && (f.sku === 'all' || it.sku === f.sku)
const KIND_LABEL: Record<string, string> = { OPENING: 'Opening stock', RECEIPT: 'Purchase receipt', ISSUE: 'Sales delivery', TRANSFER_OUT: 'Transfer dispatch', TRANSFER_IN: 'Transfer receipt', RETURN_OUT: 'Purchase return', RETURN_IN: 'Sales return', ADJUST_IN: 'Stock entry in', ADJUST_OUT: 'Stock entry out' }
const sumBy = <T,>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0)
const docOpen = (docType: string, docId: string): DrawerSpec | null =>
  docType === 'TRF' ? { kind: 'transfer', id: docId } : docType === 'SRN' ? { kind: 'srn', id: docId } : docType === 'PO' ? { kind: 'po', id: docId } : docType === 'SO' ? { kind: 'so', id: docId } : docType === 'OPEN' ? { kind: 'opening', id: docId } : docType === 'STE' ? { kind: 'ste', id: docId } : null
const skuCol = (open: BuildCtx['open']): Col => ({ key: 'sku', label: 'SKU', locked: true, render: r => <button className="link" onClick={e => { e.stopPropagation(); open({ kind: 'item', sku: r.sku }) }}>{r.sku}</button> })

/* ---------- Stock on Hand & Valuation ---------- */
const valuation: ReportDef = {
  id: 'stock-valuation', title: 'Stock on Hand & Valuation', short: 'Stock Valuation',
  description: 'Quantity and value on hand at each location on the as-of date.',
  method: 'Valuation: moving weighted average cost per SKU (company-wide), or first in, first out when set in Company Profile. Landed costs (freight, duty, clearing) are added to the receipt they belong to. Transfers move stock at the current cost.',
  filters: ['asOf', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open }) => {
    const st = stockAsOf(idx, f.asOf)
    const rows: Row[] = []
    for (const w of whInScope(idx, f.branch, f.warehouse)) for (const it of idx.data.items) {
      if (!itemOk(it, f)) continue
      const qty = st.get(key(it.sku, w.id)) ?? 0
      if (qty === 0) continue
      const avg = avgCostAsOf(idx, it.sku, f.asOf)
      rows.push({ _id: key(it.sku, w.id), _uom: it.uom, sku: it.sku, name: it.name, category: it.category, brand: brandOf(it), group: it.group, branch: idx.branches.get(w.branchId)?.name, warehouse: w.name, uom: it.uom, qty: notBelowZero(qty), _ahead: notBelowZero(-qty), packs: it.uoms?.length && qty > 0 ? compound(it, qty) : '', avg, value: round2(qty * avg), reorder: it.reorderLevel, barcode: it.barcode })
    }
    return {
      rows, groupable: ['branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
      chart: { title: 'Value by category', kind: 'bar', segmentKey: 'category', valueType: 'aed', data: chartFrom(rows, 'category', r => r.value), whole: chartFrom(rows, 'category', r => r.value, 500) },
      cols: [skuCol(open), { key: 'name', label: 'Item' }, { key: 'barcode', label: 'Barcode', defaultHidden: true }, { key: 'category', label: 'Category', render: r => displayCase(r.category as string) }, { key: 'brand', label: 'Brand', render: r => rw(r.brand) }, { key: 'group', label: 'Stock group' },
        { key: 'branch', label: 'Branch' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'uom', label: 'Unit', defaultHidden: true },
        { key: 'qty', label: 'On hand', type: 'qty', total: true, render: r => <>{isoLtr(`${fmtQty(r.qty)} ${r.uom}`)}<AheadNote qty={r._ahead} testid={`val-ahead-${r.sku}`} /></> }, { key: 'packs', label: 'In packs' }, { key: 'reorder', label: 'Reorder level', type: 'num', defaultHidden: true },
        { key: 'avg', label: 'Avg cost', type: 'rate' }, { key: 'value', label: 'Value', type: 'aed', total: true }],
      empty: 'No stock on hand for this selection on the as-of date.',
      costCols: ['avg', 'value'], costChart: true, costExtra: true,
      // round 10: with nothing filtered, the total should equal Inventory (1300) on the same date; each row rounds its own
      // value, so the two can differ by a few fils. Say so and show the difference, instead of leaving two numbers that disagree.
      extra: inventoryRounding(idx, f, rows), extraTitle: 'Check against the ledger',
    }
  },
  rowOpen: r => ({ kind: 'item', sku: r.sku }),
}
const unfiltered = (f: Filters) => ['branch', 'warehouse', 'category', 'brand', 'group', 'sku'].every(k => { const v = (f as unknown as Record<string, unknown>)[k]; return !v || v === 'all' })
export function inventoryRoundingDiff(idx: Index, f: Filters, rows: Row[]): number | null {
  if (!unfiltered(f)) return null
  // the stock is on Inventory, and on the accounts items keep theirs on (26 Dec)
  const b = balances(idx, journalFor(idx), null, f.asOf)
  const gl = idx.data.accounts.filter(a => a.code === ACC.inventory || a.itemUse?.includes('inventory')).reduce((s, a) => s + (b.get(a.code)?.net ?? 0), 0)
  return round2(gl - rows.reduce((s, r) => s + (r.value as number), 0))
}
function inventoryRounding(idx: Index, f: Filters, rows: Row[]): ReactNode {
  const d = inventoryRoundingDiff(idx, f, rows)
  // round 15: how a value is worked out, said on the page (not only in a tip), so 300,000 × 0.024 = 7,200 can be checked
  const how = rows.length > 0 && <p className="muted small rep-about" data-testid="stock-rate-note">{rw('Avg cost shows up to 4 decimals. Each Value is the quantity on hand × the full average cost, rounded to the fils once.')}</p>
  // the ledger posts each receipt and issue rounded to the fils, the valuation rounds each location's value: a few fils
  // apart is rounding. One dirham or more is not rounding and is shown as a difference to check, never hidden (round 15).
  const diff = d === null || Math.abs(d) < 0.005 ? null
    : Math.abs(d) < 1 ? <p className="muted small" data-testid="stock-rounding">{tf('Rounding difference to Inventory (1300): {amount}', { amount: fmtAED(d) })}</p>
    : <p className="small warn-text" role="note" data-testid="stock-gl-diff">{tf('Difference to Inventory (1300): {amount}. This is more than rounding: check the postings to the inventory account.', { amount: fmtAED(d) })}</p>
  return how || diff ? <>{how}{diff}</> : undefined
}

/* ---------- Stock Movement Ledger ---------- */
export interface LedgerSummary { sku: string; name: string; wh: string; warehouse: string; uom: string; opening: number; receipts: number; issues: number; tin: number; tout: number; closing: number }
const ledger: ReportDef = {
  id: 'ledger', title: 'Stock Movement Ledger', short: 'Movement Ledger',
  description: 'Every posted stock movement in the date range, with opening and closing quantity per SKU and location.',
  method: 'Movements are valued at moving weighted average cost at the time of posting. Click a row to open the source document.',
  filters: ['range', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    const sums = new Map<string, LedgerSummary>()
    const rows: Row[] = []
    const run = new Map<string, number>()
    for (const m of idx.sorted) {
      if (m.date > f.to) break
      const it = idx.items.get(m.sku)
      if (!whs.has(m.wh) || !itemOk(it, f)) continue
      const k = key(m.sku, m.wh)
      const bal = (run.get(k) ?? 0) + m.qty; run.set(k, bal)
      let s = sums.get(k)
      if (!s) { s = { sku: m.sku, name: it!.name, wh: m.wh, warehouse: idx.whs.get(m.wh)!.name, uom: it!.uom, opening: 0, receipts: 0, issues: 0, tin: 0, tout: 0, closing: 0 }; sums.set(k, s) }
      s.closing = bal
      if (m.date < f.from) { s.opening = bal; continue }
      if (m.kind === 'RECEIPT' || m.kind === 'OPENING' || m.kind === 'RETURN_OUT' || m.kind === 'RETURN_IN' || m.kind === 'ADJUST_IN') s.receipts += m.qty
      else if (m.kind === 'ISSUE' || m.kind === 'ADJUST_OUT') s.issues += -m.qty
      else if (m.kind === 'TRANSFER_IN') s.tin += m.qty
      else s.tout += -m.qty
      const cost = idx.movCost.get(m.id) ?? 0
      rows.push({ _id: m.id, _uom: it!.uom, _doc: serverMoveDoc(idx.data, m) ?? docOpen(m.docType, m.docId), date: m.date, seq: m.seq, docNo: m.docNo, refNo: m.refNo, type: KIND_LABEL[m.kind], sku: m.sku, name: it!.name, category: it!.category, brand: brandOf(it),
        branch: idx.branches.get(idx.whs.get(m.wh)!.branchId)?.name, warehouse: idx.whs.get(m.wh)!.name, party: m.party ?? '', qtyIn: m.qty > 0 ? m.qty : 0, qtyOut: m.qty < 0 ? -m.qty : 0, balance: bal, cost, value: round2(m.qty * cost), uom: it!.uom })
    }
    const summary = [...sums.values()].filter(s => s.opening || s.receipts || s.issues || s.tin || s.tout || s.closing)
    rows.reverse()
    return {
      rows, groupable: ['sku', 'warehouse', 'type', 'docNo', 'branch'],
      chart: { title: 'Quantity moved by type', kind: 'bar', segmentKey: 'type', valueType: 'qty', outlier: 'Opening stock', data: chartFrom(rows, 'type', r => r.qtyIn + r.qtyOut), whole: chartFrom(rows, 'type', r => r.qtyIn + r.qtyOut, 500) },
      extra: <LedgerSummaryTable rows={summary} open={open} />,
      cols: [{ key: 'date', label: 'Date', type: 'date', value: r => `${r.date}#${String(r.seq).padStart(6, '0')}` , render: r => <span className="nowrap">{r.date.split('-').reverse().join('/')}</span> },
        { key: 'docNo', label: 'Document', render: r => <button className="link" onClick={e => { e.stopPropagation(); if (r._doc) open(r._doc) }}>{r.docNo}</button> },
        { key: 'refNo', label: 'Posting ref' }, { key: 'type', label: 'Movement', render: r => rw(r.type) }, skuCol(open), { key: 'name', label: 'Item', defaultHidden: true },
        { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'warehouse', label: 'Warehouse' }, { key: 'party', label: 'Counterparty / route' },
        { key: 'qtyIn', label: 'In', type: 'qty', total: true }, { key: 'qtyOut', label: 'Out', type: 'qty', total: true }, { key: 'balance', label: 'Balance', type: 'qty', title: 'Running balance at this SKU and warehouse' },
        { key: 'cost', label: 'Unit cost', type: 'rate', defaultHidden: true }, { key: 'value', label: 'Value', type: 'aed', total: true, defaultHidden: true }],
      empty: 'No stock movements in this date range for the selected filters.',
      costCols: ['cost', 'value'],
    }
  },
  rowOpen: r => r._doc,
}
function LedgerSummaryTable({ rows, open }: { rows: LedgerSummary[]; open: BuildCtx['open'] }) {
  if (!rows.length) return null
  const show = rows.slice(0, 6)
  // stock receipts and issues: the plain Arabic dictionary word for Receipts means receipt vouchers, so this table says it here
  const ar = getLang() === 'ar'
  return (
    <div className="ledger-summary">
      <table className="dt compact-table" aria-label={tAria('Opening and closing quantities')}>
        <thead><tr><th>{tAria('SKU')}</th><th>{tAria('Warehouse')}</th><th className="num">{tAria('Opening')}</th><th className="num">{ar ? 'الوارد' : 'Receipts'}</th><th className="num">{ar ? 'الصادر' : 'Issues'}</th><th className="num">{tAria('Transfer in')}</th><th className="num">{tAria('Transfer out')}</th><th className="num">{tAria('Closing')}</th></tr></thead>
        <tbody>{show.map(s => (
          <tr key={s.sku + s.wh}>
            <td title={s.name}><button className="link" onClick={() => open({ kind: 'item', sku: s.sku })}>{s.sku}</button></td><td className="wrap">{s.warehouse}</td>
            <td className="num">{fmtQty(s.opening)}</td><td className="num">{fmtQty(s.receipts)}</td><td className="num">{fmtQty(s.issues)}</td><td className="num">{fmtQty(s.tin)}</td><td className="num">{fmtQty(s.tout)}</td><td className="num"><b>{isoLtr(`${fmtQty(s.closing)} ${s.uom}`)}</b></td>
          </tr>))}
        </tbody>
      </table>
      {rows.length > show.length && <div className="muted small pad-s">{tf('Showing 6 of {n} SKU–warehouse balances. Filter by SKU to focus the summary.', { n: rows.length })}</div>}
    </div>
  )
}

/* ---------- Stock in Transit ---------- */
const inTransit: ReportDef = {
  id: 'in-transit', title: 'Stock in Transit', short: 'In Transit',
  description: 'Dispatched transfers not yet fully received, plus transfers completed in the last 14 days, and imports billed by the supplier but not yet received.',
  method: 'Outstanding = dispatched − received as of the selected date. Value at the cost the goods left the sender with, as on the Transfers list and in the ledger. A branch filter matches the origin or destination.',
  filters: ['asOf', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    const rows: Row[] = transitLines(idx, f.asOf).filter(l => (whs.has(l.transfer.fromWh) || whs.has(l.transfer.toWh)) && itemOk(idx.items.get(l.sku), f) &&
      (l.outstanding > 0 || (l.lastReceipt && daysBetween(l.lastReceipt, f.asOf) <= 14))).map(l => {
      const it = idx.items.get(l.sku)!
      return { _id: l.transfer.id + l.sku, _uom: it.uom, _tid: l.transfer.id, transfer: l.transfer.no, status: l.outstanding > 0 ? (l.received > 0 ? 'Partially Received' : 'In Transit') : 'Received', from: idx.whs.get(l.transfer.fromWh)?.name ?? l.transfer.fromName ?? l.transfer.fromWh, to: idx.whs.get(l.transfer.toWh)?.name ?? l.transfer.toName ?? l.transfer.toWh,
        dispatched_on: l.dispatchDate, days: daysBetween(l.dispatchDate, f.asOf), sku: l.sku, name: it.name, dispatched: l.dispatched, received: l.received, outstanding: l.outstanding, value: l.value, uom: it.uom }
    })
    // Client answer 15 Dec (3.1): imports billed by the overseas supplier and not yet received are Goods in Transit too.
    // Live figures from the order (transit = billed ahead, not yet received); value at what the bill charged for them.
    for (const po of idx.data.pos) {
      if (po.cancelled || !whs.has(po.wh)) continue
      const billed = idx.data.bills.filter(b => b.poId === po.id || b.poIds?.includes(po.id)).map(b => b.date).sort()
      for (const l of po.lines) {
        const q = l.transitQty ?? 0, it = idx.items.get(l.sku)
        if (q <= 0.00001 || !it || !itemOk(it, f)) continue
        const since = billed[0] ?? po.date
        rows.push({ _id: po.id + l.sku, _uom: it.uom, _po: po.id, transfer: po.no, status: 'Billed, not received', from: idx.suppliers.get(po.supplierId)?.name ?? po.supplierId,
          to: idx.whs.get(po.wh)?.name ?? po.wh, dispatched_on: since, days: daysBetween(since, f.asOf), sku: l.sku, name: it.name, dispatched: q, received: 0, outstanding: q, value: round2(l.transitValue ?? 0), uom: it.uom })
      }
    }
    return {
      rows, groupable: ['transfer', 'from', 'to', 'sku', 'status'],
      chart: { title: 'Outstanding quantity by destination', kind: 'bar', segmentKey: 'to', valueType: 'qty', data: chartFrom(rows, 'to', r => r.outstanding), whole: chartFrom(rows, 'to', r => r.outstanding, 500) },
      cols: [{ key: 'transfer', label: 'Transfer', render: r => <button className="link" data-testid={r._po ? `transit-po-${r.transfer}` : undefined} onClick={e => { e.stopPropagation(); open(r._po ? { kind: 'po', id: r._po } : { kind: 'transfer', id: r._tid }) }}>{r.transfer}</button> },
        { key: 'status', label: 'Status', render: r => <span className={`pill pill-${r.status === 'Received' ? 'green' : r.status === 'In Transit' || r._po ? 'blue' : 'amber'}`}>{rw(r.status)}</span> },
        { key: 'from', label: 'Origin' }, { key: 'to', label: 'Destination' }, { key: 'dispatched_on', label: 'Dispatched', type: 'date' }, { key: 'days', label: 'Days', type: 'num', title: 'Days since dispatch' },
        skuCol(open), { key: 'name', label: 'Item' }, { key: 'dispatched', label: 'Dispatched qty', type: 'qty', total: true }, { key: 'received', label: 'Received qty', type: 'qty', total: true },
        { key: 'outstanding', label: 'Outstanding', type: 'qty', total: true }, { key: 'value', label: 'Value in transit', type: 'aed', total: true }],
      empty: 'Nothing in transit for this selection.',
      costCols: ['value'],
    }
  },
  rowOpen: r => r._po ? { kind: 'po', id: r._po } : { kind: 'transfer', id: r._tid },
}

/* ---------- Low Stock ---------- */
const low: ReportDef = {
  id: 'low-stock', title: 'Low Stock', short: 'Low Stock',
  description: 'Locations where available stock is below the reorder level, with stock at other locations to transfer from.',
  method: 'Available = on hand − reserved for confirmed sales orders, never below 0; what orders need beyond it is shown as back-ordered. Suggested quantity brings available to 2× reorder level, rounded up to a carton of 10. Current stock (live).',
  filters: ['branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open, can, rfq, scoped }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    // an open request for quotation already asking for this item at this warehouse: shown instead of "Get quotes"
    const asked = (sku: string, wh: string) => rfq?.open.find(q => q.wh === wh && q.skus.includes(sku))?.no ?? ''
    const canT = can ? can('inventory', 'create') : true, canP = can ? can('procurement', 'create') : true
    const waiting = backOrderedByLocation(idx.data)
    const rows: Row[] = lowStock(idx, whs).filter(r => itemOk(idx.items.get(r.sku), f)).map(r => {
      const it = idx.items.get(r.sku)!; const w = idx.whs.get(r.wh)!
      return { _id: key(r.sku, r.wh), _uom: it.uom, _wh: r.wh, sku: r.sku, name: it.name, category: it.category, brand: brandOf(it), group: it.group, branch: idx.branches.get(w.branchId)?.name, warehouse: w.name,
        onHand: r.onHand, reserved: r.reserved, available: r.available, _ahead: r.ahead, reorder: r.reorder, shortfall: r.shortfall, suggested: suggestQty(r.net, r.reorder), _bo: waiting.get(key(r.sku, r.wh)) ?? 0, _others: r.others, _held: r.held, _bestFrom: r.others[0]?.wh,
        others: r.others.map(o => `${idx.whs.get(o.wh)!.name}: ${o.qty}`).join('; '), uom: it.uom,
        onOrder: onOrderQty(idx.data, r.sku, r.wh), _onOrderPOs: openPOLines(idx.data, r.sku, r.wh).map(o => o.no).join(', ') }
    })
    return {
      rows, groupable: ['branch', 'warehouse', 'category', 'brand', 'group'],
      cols: [skuCol(open), { key: 'name', label: 'Item' }, { key: 'category', label: 'Category', defaultHidden: true }, { key: 'brand', label: 'Brand', defaultHidden: true }, { key: 'group', label: 'Stock group', defaultHidden: true }, { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'warehouse', label: 'Warehouse', render: r => <span title={r.warehouse}>{r.warehouse.replace(/ Warehouse$/, '')}</span> },
        { key: 'onHand', label: 'On hand', type: 'qty', render: r => <>{isoLtr(`${fmtQty(r.onHand)} ${r.uom}`)}<AheadNote qty={r._ahead} testid={`low-ahead-${r.sku}-${r._wh}`} /></> }, { key: 'reserved', label: 'Reserved', type: 'qty', defaultHidden: true },
        { key: 'available', label: 'Available', type: 'qty', total: true, render: r => <><b className="neg">{isoLtr(`${fmtQty(r.available)} ${r.uom}`)}</b>{r._bo > 0 && <div className="muted small" data-testid={`low-bo-${r.sku}`}>{fmtQty(r._bo)} back-ordered</div>}</> }, { key: 'reorder', label: 'Reorder level', type: 'qty' },
        { key: 'onOrder', label: 'On order', type: 'qty', title: 'Still to come into this warehouse on open purchase orders', render: r => r.onOrder ? <span title={r._onOrderPOs} data-testid={`low-on-order-${r.sku}-${r._wh}`}><b>{fmtQty(r.onOrder)}</b> <span className="muted small">{r._onOrderPOs}</span></span> : <span className="muted">{rw('None')}</span> },
        { key: 'shortfall', label: 'Shortfall', type: 'qty', total: true, defaultHidden: true },
        { key: 'others', label: 'Stock at other locations', noSort: true, render: r => r._others.length ? <span className="others">{r._others.slice(0, 1).map((o: any) => <span key={o.wh} className="chip-lite">{idx.whs.get(o.wh)!.name.replace(' Warehouse', '')} <b>{o.qty}</b></span>)}{r._others.length > 1 && <span className="muted small" title={r.others}>+{r._others.length - 1} {rw('more')}</span>}</span> : r._held.length ? <span className="muted small" data-testid="low-held">None free: {r._held.slice(0, 1).map((o: any) => `${idx.whs.get(o.wh)!.name.replace(' Warehouse', '')} has ${o.onHand}, all reserved`)}{r._held.length > 1 ? ` (+${r._held.length - 1} more)` : ''}</span> : <span className="muted">{rw('None available')}</span> },
        { key: 'suggested', label: 'Suggested qty', type: 'qty', defaultHidden: true, title: 'Brings available stock to 2× reorder level' },
        { key: 'actions', label: 'Actions', noSort: true, noCsv: true, sticky: true, render: r => (
          <span className="row-actions">
            {/* round 12: the Transfer button shows only when a transfer can start; otherwise a short note says why (15 Dec) */}
            {r._bestFrom && canT ? <button className="btn btn-sm btn-primary" title={tAria('Start a transfer to this warehouse')} onClick={e => { e.stopPropagation(); open({ kind: 'transfer-new', preset: { sku: r.sku, toWh: r._wh, fromWh: r._bestFrom, qty: r.suggested, reason: 'From Low Stock report' } }) }} aria-label={getLang() === 'ar' ? tf('Transfer {qty} {sku} to {wh}', { qty: r.suggested, sku: r.sku, wh: rw(r.warehouse) }) : `Transfer ${r.suggested} ${r.sku} to ${r.warehouse}`}>{rw('Transfer')} {r.suggested}</button>
              : canT && <span className="muted small low-no-transfer" data-testid={`low-no-transfer-${r.sku}-${r._wh}`} title={tAria(r._held.length ? 'Other locations hold this item, but all of it is reserved for orders' : scoped ? 'No other location in your branches has stock. Another branch may have some: ask them or the Owner.' : 'No other location has stock')}>{rw(r._held.length ? 'Reserved elsewhere' : scoped ? 'None in your branches' : 'No stock elsewhere')}</span>}
            {/* round 14: a role without purchasing sees no Purchase button at all, instead of a greyed one (15 Dec role review) */}
            {canP && <button className="btn btn-sm" data-testid={`low-purchase-${r.sku}-${r._wh}`} onClick={e => { e.stopPropagation(); open({ kind: 'po-new', preset: { sku: r.sku, wh: r._wh, qty: r.suggested } }) }}>{rw('Purchase')}</button>}
            {rfq && (asked(r.sku, r._wh) ? <span className="muted small" title={tAttr('Quotes already asked for')} data-testid={`low-rfq-asked-${r.sku}-${r._wh}`}>{asked(r.sku, r._wh)}</span>
              : <button className="btn btn-sm" data-testid={`low-rfq-${r.sku}-${r._wh}`} title={tAttr('Ask two or more suppliers to price this and the other low items at this warehouse')} aria-label={`${rw('Get quotes')}: ${r.sku}, ${rw(r.warehouse)}`}
                onClick={e => { e.stopPropagation(); const same = rows.filter(x => x._wh === r._wh && x.sku !== r.sku && !asked(x.sku, x._wh)); open({ kind: 'rfq-ask', preset: { wh: r._wh, from: 'low-stock', lines: [r, ...same].map(x => ({ sku: x.sku, qty: x.suggested })) } }) }}>{rw('Get quotes')}</button>)}
          </span>) }],
      empty: 'No low-stock items here. Every location in this selection is at or above its reorder level.',
    }
  },
  rowOpen: r => ({ kind: 'item', sku: r.sku }),
}

/* ---------- Item Stock Status (BRD v1.3, BR-89) ---------- */
const FIGURE_TIP: Record<string, string> = {
  onHand: 'In the warehouse now (stock ledger). Click to open the item.',
  committed: 'Sold on open sales orders and not yet delivered, in stock or not',
  available: 'On hand less Committed. Never below 0',
  backOrder: 'The part of Committed that stock does not cover',
  inTransit: 'Dispatched on transfers to this warehouse and not yet received',
  onOrder: 'Still to come into this warehouse on purchase orders not cancelled or fully received',
}
const stockStatusReport: ReportDef = {
  id: 'stock-status', title: 'Item Stock Status', short: 'Stock Status',
  description: 'Six stock figures per item and warehouse: on hand, committed, available, back order, in transit and on order, with totals per item.',
  method: 'Current stock (live). Committed = sold on open sales orders and not yet delivered, in stock or not. Available = on hand − committed, never below 0. Back order = the part of committed that stock does not cover. In transit = dispatched on transfers to this warehouse, not yet received. On order = still to come on purchase orders not cancelled or fully received. Click a figure to see the documents behind it. A total sets free stock in one warehouse against orders for the same item in another.',
  filters: ['branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  defaultGroupBy: 'sku', phoneStack: true,
  build: ({ idx, f, open, stock }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    const rows: Row[] = []
    for (const s of (stock === null ? new Map() : stock ?? stockStatus(idx)).values()) {
      const it = idx.items.get(s.sku), w = idx.whs.get(s.wh)
      if (!w || !whs.has(s.wh) || !itemOk(it, f)) continue
      if (!s.onHand && !s.ahead && !s.committed && !s.backOrder && !s.inTransit && !s.onOrder) continue
      rows.push({ _id: key(s.sku, s.wh), _uom: it!.uom, _wh: s.wh, sku: s.sku, name: it!.name, category: it!.category, brand: brandOf(it), group: it!.group, branch: idx.branches.get(w.branchId)?.name, warehouse: w.name, uom: it!.uom,
        onHand: s.onHand, _ahead: s.ahead, committed: s.committed, available: s.available, backOrder: s.backOrder, inTransit: s.inTransit, onOrder: s.onOrder })
    }
    // a total nets each item over its warehouses, as its own page does; different items never cover each other
    const netted = (k: 'available' | 'backOrder') => (rs: Row[]) => {
      const by = new Map<string, { onHand: number; committed: number }[]>()
      for (const r of rs) by.set(r.sku, [...(by.get(r.sku) ?? []), { onHand: r.onHand, committed: r.committed }])
      return [...by.values()].reduce((s, x) => s + stockTotal(x)[k], 0)
    }
    const fig = (k: StockFigure | 'onHand' | 'available', label: string): Col => ({ key: k, label, type: 'qty', total: true, ...(k === 'available' || k === 'backOrder' ? { totalFn: netted(k), totalByUnit: true } : {}), title: FIGURE_TIP[k],
      render: r => {
        const v = r[k] as number
        const shown = isoLtr(`${fmtQty(v)} ${r.uom}`)
        const ahead = k === 'onHand' && <AheadNote qty={r._ahead} testid={`ss-ahead-${r.sku}-${r._wh}`} />
        if (!v || k === 'available') return <><span className={v ? undefined : 'muted'} data-testid={`ss-${k}-${r.sku}-${r._wh}`}>{shown}</span>{ahead}</>
        return <button type="button" className={cx('link', k === 'backOrder' && 'neg')} data-testid={`ss-${k}-${r.sku}-${r._wh}`} title={tAria(k === 'onHand' ? 'Open the item' : 'Show the documents behind this figure')}
          onClick={e => { e.stopPropagation(); open(k === 'onHand' ? { kind: 'item', sku: r.sku } : { kind: 'stock-figure', sku: r.sku, wh: r._wh, figure: k }) }}>{shown}</button>
      } })
    return {
      rows, groupable: ['sku', 'branch', 'warehouse', 'category', 'brand', 'group'],
      cols: [skuCol(open), { key: 'name', label: 'Item' }, { key: 'category', label: 'Category', defaultHidden: true, render: r => displayCase(r.category as string) }, { key: 'brand', label: 'Brand', defaultHidden: true, render: r => rw(r.brand) }, { key: 'group', label: 'Stock group', defaultHidden: true },
        { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'warehouse', label: 'Warehouse' },
        fig('onHand', 'On hand'), fig('committed', 'Committed'), fig('available', 'Available'), fig('backOrder', 'Back order'), fig('inTransit', 'In transit'), fig('onOrder', 'On order')],
      empty: stock === null ? 'Loading…' : 'No stock, orders or transfers for this selection.',
    }
  },
  rowOpen: r => ({ kind: 'item', sku: r.sku }),
}

/* ---------- Purchase Status (id kept: procurement-status) ---------- */
const procurement: ReportDef = {
  id: 'procurement-status', title: 'Purchase Status', short: 'Purchase',
  description: 'Purchase order lines with ordered, received and outstanding quantities. Includes every open order plus orders raised in the date range.',
  method: 'Outstanding value at PO unit cost, excluding VAT. Overdue when the expected date has passed with quantity outstanding.',
  filters: ['range', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    const rows: Row[] = []
    for (const po of idx.data.pos) {
      if (!whs.has(po.wh)) continue
      if (po.status === 'Received' && (po.date < f.from || po.date > f.to)) continue
      for (const l of po.lines) {
        const it = idx.items.get(l.sku); if (!itemOk(it, f)) continue
        const outstanding = l.qty - l.received
        const overdue = outstanding > 0 && !po.draft && po.expected < f.to ? daysBetween(po.expected, f.to) : 0
        rows.push({ _id: po.id + l.sku, _uom: it!.uom, _po: po.id, po: po.no, date: po.date, expected: po.expected, supplier: idx.suppliers.get(po.supplierId)?.name, warehouse: idx.whs.get(po.wh)!.name, status: overdue ? 'Overdue' : poStatusOf(idx.data, po),
          sku: l.sku, name: it!.name, ordered: l.qty, received: l.received, outstanding, cost: l.cost, value: round2(l.qty * l.cost), outValue: round2(outstanding * l.cost), overdue })
      }
    }
    return {
      rows, groupable: ['po', 'supplier', 'warehouse', 'status', 'sku'],
      chart: { title: 'Outstanding value by status', kind: 'bar', segmentKey: 'status', valueType: 'aed', data: chartFrom(rows, 'status', r => r.outValue || 0), whole: chartFrom(rows, 'status', r => r.outValue || 0, 500) },
      cols: [{ key: 'po', label: 'PO', render: r => <button className="link" onClick={e => { e.stopPropagation(); open({ kind: 'po', id: r._po }) }}>{r.po}</button> }, { key: 'date', label: 'Ordered', type: 'date' }, { key: 'expected', label: 'Expected', type: 'date' },
        { key: 'supplier', label: 'Supplier' }, { key: 'warehouse', label: 'Warehouse' }, { key: 'status', label: 'Status', render: r => <span className={`pill pill-${r.status === 'Received' ? 'green' : r.status === 'Overdue' ? 'red' : r.status === 'Open' ? 'blue' : 'amber'}`}>{rw(r.status)}{r.overdue ? ` · ${r.overdue}d` : ''}</span> },
        skuCol(open), { key: 'name', label: 'Item', defaultHidden: true }, { key: 'ordered', label: 'Ordered qty', type: 'qty', total: true }, { key: 'received', label: 'Received qty', type: 'qty', total: true }, { key: 'outstanding', label: 'Outstanding', type: 'qty', total: true },
        { key: 'cost', label: 'Unit cost', type: 'rate', defaultHidden: true }, { key: 'value', label: 'Order value', type: 'aed', total: true, defaultHidden: true }, { key: 'outValue', label: 'Outstanding value', type: 'aed', total: true }],
      empty: 'No purchase orders for this selection.',
    }
  },
  rowOpen: r => ({ kind: 'po', id: r._po }),
}

/* ---------- Receivables Ageing ---------- */
export const AR_BUCKETS = ['Current', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days']
export const arBucket = (late: number) => late <= 0 ? AR_BUCKETS[0] : late <= 30 ? AR_BUCKETS[1] : late <= 60 ? AR_BUCKETS[2] : late <= 90 ? AR_BUCKETS[3] : AR_BUCKETS[4]
/** Client notes 17 Dec (4.1): the buckets for the day limits the user chose; 30, 60, 90 gives exactly AR_BUCKETS. */
export const arBucketsFor = (bounds: number[]) => ['Current', ...overdueLabels(bounds)]
export const arBucketBy = (late: number, bounds: number[]) => { const b = arBucketsFor(bounds); return late <= 0 ? b[0] : b[1 + overdueIndex(late, bounds)] }
const receivables: ReportDef = {
  id: 'receivables-aging', title: 'Receivables Ageing', short: 'Receivables',
  description: 'Unpaid customer invoices grouped by how far past their due date they are.',
  method: 'Ageing by days past invoice due date (invoice date + customer credit days) on the as-of date. Balances include 5% VAT (demo scope). Payments are applied in full to the invoice they were recorded against.',
  filters: ['asOf', 'branch', 'customer', 'buckets'],
  build: ({ idx, f, open }) => {
    const bounds = boundsOf(f.ageing ?? lastBounds('ar'))
    const BUCKETS = arBucketsFor(bounds), firstOver = bounds[0], redOver = bounds[Math.min(1, bounds.length - 1)]
    const rows: Row[] = idx.data.invoices.filter(i => i.date <= f.asOf && invoiceBalance(i) > 0.005 && (f.branch === 'all' || i.branchId === f.branch) && (f.customer === 'all' || i.customerId === f.customer)).map(i => {
      const late = daysBetween(i.dueDate, f.asOf)
      return { _id: i.id, _inv: i.id, invoice: i.no, date: i.date, due: i.dueDate, customer: idx.customers.get(i.customerId)?.name, _cid: i.customerId, branch: idx.branches.get(i.branchId)?.name, total: i.total, paid: i.paid, balance: invoiceBalance(i), late: Math.max(0, late), bucket: arBucketBy(late, bounds) }
    })
    const order = (n: string) => BUCKETS.indexOf(n)
    return {
      rows, groupable: ['customer', 'bucket', 'branch'],
      chart: { title: 'Outstanding by age', kind: 'bar', segmentKey: 'bucket', valueType: 'aed', data: chartFrom(rows, 'bucket', r => r.balance).sort((a, b) => order(a.name) - order(b.name)) },
      cols: [{ key: 'invoice', label: 'Invoice', render: r => <button className="link" onClick={e => { e.stopPropagation(); open({ kind: 'invoice', id: r._inv }) }}>{r.invoice}</button> }, { key: 'date', label: 'Invoice date', type: 'date' }, { key: 'due', label: 'Due date', type: 'date' },
        { key: 'customer', label: 'Customer', render: r => <button className="link" onClick={e => { e.stopPropagation(); open({ kind: 'party', type: 'customers', id: r._cid }) }}>{r.customer}</button> }, { key: 'branch', label: 'Branch' },
        { key: 'total', label: 'Invoice total', type: 'aed', total: true, defaultHidden: true }, { key: 'paid', label: 'Paid', type: 'aed', total: true, defaultHidden: true },
        { key: 'late', label: 'Days overdue', type: 'num' }, { key: 'bucket', label: 'Age bucket', value: r => `${order(r.bucket)} ${r.bucket}`, render: r => <span className={`pill pill-${r.late > (bounds.length > 1 ? redOver : firstOver) ? 'red' : r.late > 0 ? 'amber' : 'green'}`}>{tAria(r.bucket)}</span> },
        { key: 'balance', label: 'Balance due', type: 'aed', total: true }],
      empty: 'No unpaid invoices for this selection.',
    }
  },
  rowOpen: r => ({ kind: 'invoice', id: r._inv }),
}

/* ---------- Stock Ageing ---------- */
const AGE = ['0–30 days', '31–60 days', '61–90 days', 'Over 90 days']
const ageBand = (d: number) => d <= 30 ? AGE[0] : d <= 60 ? AGE[1] : d <= 90 ? AGE[2] : AGE[3]
const stockAging: ReportDef = {
  id: 'stock-aging', title: 'Stock Ageing', short: 'Stock Ageing',
  description: 'How long current stock has been held at each location, split into age bands.',
  method: 'FIFO layers per warehouse: on-hand quantity is matched to the most recent inbound movements (opening, purchase receipts, transfers in), and each layer is aged from its inbound date. Valued at moving average cost.',
  filters: ['asOf', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku'],
  build: ({ idx, f, open }) => {
    const st = stockAsOf(idx, f.asOf)
    const inbound = new Map<string, { date: string; qty: number }[]>()
    for (const m of idx.sorted) { if (m.date > f.asOf) break; if (m.qty > 0) { const k = key(m.sku, m.wh); const a = inbound.get(k) ?? []; a.push({ date: m.date, qty: m.qty }); inbound.set(k, a) } }
    const rows: Row[] = []
    for (const w of whInScope(idx, f.branch, f.warehouse)) for (const it of idx.data.items) {
      if (!itemOk(it, f)) continue
      let left = st.get(key(it.sku, w.id)) ?? 0
      if (left <= 0) continue
      const avg = avgCostAsOf(idx, it.sku, f.asOf)
      const bands = new Map<string, { qty: number; oldest: number }>()
      const layers = [...(inbound.get(key(it.sku, w.id)) ?? [])].reverse()
      for (const l of layers) {
        if (left <= 0) break
        const q = Math.min(left, l.qty); left -= q
        const age = daysBetween(l.date, f.asOf); const b = ageBand(age)
        const cur = bands.get(b) ?? { qty: 0, oldest: 0 }; cur.qty += q; cur.oldest = Math.max(cur.oldest, age); bands.set(b, cur)
      }
      for (const [b, v] of bands) rows.push({ _id: key(it.sku, w.id) + b, _uom: it.uom, sku: it.sku, name: it.name, category: it.category, brand: brandOf(it), group: it.group, branch: idx.branches.get(w.branchId)?.name, warehouse: w.name, band: b, qty: v.qty, oldest: v.oldest, value: round2(v.qty * avg) })
    }
    return {
      rows, groupable: ['band', 'warehouse', 'category', 'brand', 'sku', 'branch'],
      chart: { title: 'Stock value by age', kind: 'bar', segmentKey: 'band', valueType: 'aed', data: AGE.map(a => ({ name: a, value: round2(sumBy(rows.filter(r => r.band === a), r => r.value)) })).filter(x => x.value) },
      cols: [skuCol(open), { key: 'name', label: 'Item' }, { key: 'category', label: 'Category', defaultHidden: true }, { key: 'brand', label: 'Brand', defaultHidden: true }, { key: 'branch', label: 'Branch', defaultHidden: true }, { key: 'warehouse', label: 'Warehouse' },
        { key: 'band', label: 'Age band', value: r => `${AGE.indexOf(r.band)} ${r.band}`, render: r => rw(r.band) }, { key: 'oldest', label: 'Oldest (days)', type: 'num' }, { key: 'qty', label: 'Quantity', type: 'qty', total: true }, { key: 'value', label: 'Value', type: 'aed', total: true }],
      empty: 'No stock on hand for this selection.',
      costCols: ['value'], costChart: true,
    }
  },
  rowOpen: r => ({ kind: 'item', sku: r.sku }),
}

/* ---------- Sales & Gross Margin ---------- */
/* On the server books a sale is the tax invoice (a direct invoice has no sales order) and its cost is what its delivery
   took out of stock, the same facts Home and Profitability use. The demo books keep reading their sales order deliveries.
   Before 12 Dec the report read only sales order deliveries, so on the server it showed no rows at all (ninth pass, R1). */
const ON_SERVER = (import.meta as { env?: { VITE_SERVER?: string } }).env?.VITE_SERVER === '1'
let invoiceBasis = ON_SERVER
/** Tests: build the report the way the server books do (true) or the demo books (false). */
export const setMarginInvoiceBasis = (on: boolean) => { invoiceBasis = on }
/** Whether Sales & Gross Margin reads tax invoices (the server books) or deliveries (the demo); the help follows it. */
export const marginOnInvoices = () => invoiceBasis
const factCache = new WeakMap<Index, ProfitLine[]>()
const factsOf = (idx: Index) => { let f = factCache.get(idx); if (!f) { f = profitLines(idx); factCache.set(idx, f) } return f }
const NOT_COSTED = 'Not costed yet: goods not issued'
/** What Sales & Gross Margin says it reads: tax invoices on the server books, sales order deliveries in the demo. */
export const MARGIN_WORDS = {
  invoice: {
    description: 'Invoiced sales lines (tax invoices, less credit notes) in the date range with revenue, cost of goods sold and gross margin.',
    method: "Revenue is the tax invoice line excluding VAT; credit notes reduce it. Cost of goods sold is the cost posted when the goods left the warehouse on the invoice's delivery, at the cost the books used at that moment. A line whose goods have not gone out yet shows as not costed and is kept out of the margin.",
  },
  delivery: {
    description: 'Delivered sales lines in the date range with revenue, cost of goods sold and gross margin.',
    method: 'Revenue excludes VAT. Cost of goods sold uses the moving weighted average cost at the moment of delivery.',
  },
}
const salesMargin: ReportDef = {
  id: 'sales-margin', title: 'Sales & Gross Margin', short: 'Sales & Margin',
  // round 6: the words say what the report reads, invoices on the server books and deliveries in the demo (UAT 14 Dec)
  get description() { return invoiceBasis ? MARGIN_WORDS.invoice.description : MARGIN_WORDS.delivery.description },
  get method() { return invoiceBasis ? MARGIN_WORDS.invoice.method : MARGIN_WORDS.delivery.method },
  filters: ['range', 'branch', 'warehouse', 'category', 'brand', 'group', 'sku', 'customer'],
  build: ({ idx, f, open }) => {
    const whs = new Set(whInScope(idx, f.branch, f.warehouse).map(w => w.id))
    const rows: Row[] = []
    if (invoiceBasis) {
      const whName = f.warehouse && f.warehouse !== 'all' ? idx.whs.get(f.warehouse)?.name : undefined
      for (const l of factsOf(idx)) {
        if (l.date < f.from || l.date > f.to || !l.sku) continue
        if (f.branch && f.branch !== 'all' && l.branchId !== f.branch) continue
        if (whName && l.warehouse !== whName) continue
        if (f.customer !== 'all' && l.customerId !== f.customer) continue
        const it = idx.items.get(l.sku); if (!itemOk(it, f)) continue
        const costed = l.cost != null
        rows.push({ _id: l.id, _uom: it!.uom, _inv: l.invoiceId, _srn: l.kind === 'return' ? (idx.data.salesReturns ?? []).find(r => r.creditNoteNo === l.doc)?.id : undefined,
          date: l.date, so: l.doc, customer: l.customer, branch: l.branch, warehouse: l.warehouse === NO.warehouse ? '' : l.warehouse,
          sku: l.sku, name: it!.name, category: it!.category, brand: brandOf(it), qty: l.qty, price: l.qty ? round2(l.net / l.qty) : 0,
          revenue: l.net, cogs: costed ? l.cost : null, margin: costed ? l.gp : null, pct: costed && l.net ? l.gp! / l.net : null })
      }
    } else {
      const costByRef = new Map<string, number>()
      for (const m of idx.sorted) if (m.kind === 'ISSUE') costByRef.set(m.refNo + '|' + m.sku, idx.movCost.get(m.id) ?? 0)
      for (const so of idx.data.salesOrders) {
        if (!whs.has(so.wh)) continue
        if (f.customer !== 'all' && so.customerId !== f.customer) continue
        for (const l of deliveredLines(so)) {
          if (l.date < f.from || l.date > f.to) continue
          const it = idx.items.get(l.sku); if (!itemOk(it, f)) continue
          const revenue = round2(l.qty * l.price); const cogs = round2(l.qty * (costByRef.get(l.no + '|' + l.sku) ?? 0))
          rows.push({ _id: so.id + l.no + l.sku, _uom: it!.uom, _so: so.id, date: l.date, so: so.no, customer: idx.customers.get(so.customerId)?.name, branch: idx.branches.get(idx.whs.get(so.wh)!.branchId)?.name, warehouse: idx.whs.get(so.wh)!.name,
            sku: l.sku, name: it!.name, category: it!.category, brand: brandOf(it), qty: l.qty, price: l.price, revenue, cogs, margin: round2(revenue - cogs), pct: revenue ? (revenue - cogs) / revenue : 0 })
        }
      }
      // sales returns show as negative lines under their credit note
      for (const r of idx.data.salesReturns ?? []) {
        if (r.date < f.from || r.date > f.to || !whs.has(r.wh) || (f.customer !== 'all' && r.customerId !== f.customer)) continue
        for (const l of r.lines) {
          const it = idx.items.get(l.sku); if (!itemOk(it, f)) continue
          const revenue = round2(-l.qty * l.price), cogs = round2(-l.qty * l.cost)
          rows.push({ _id: r.id + l.sku, _uom: it!.uom, _so: r.soId, _srn: r.id, date: r.date, so: r.creditNoteNo, customer: idx.customers.get(r.customerId)?.name, branch: idx.branches.get(idx.whs.get(r.wh)!.branchId)?.name, warehouse: idx.whs.get(r.wh)!.name,
            sku: l.sku, name: it!.name, category: it!.category, brand: brandOf(it), qty: -l.qty, price: l.price, revenue, cogs, margin: round2(revenue - cogs), pct: revenue ? (revenue - cogs) / revenue : 0 })
        }
      }
    }
    // the margin % total weighs only the lines that carry a cost, so a line not costed yet never shows as pure profit
    const pctTotal = (rs: Row[]) => { const c = rs.filter(x => x.cogs != null); const r = sumBy(c, x => x.revenue); return r ? sumBy(c, x => x.margin) / r : 0 }
    const docCol = invoiceBasis
      ? { key: 'so', label: 'Invoice', render: (r: Row) => <button className="link" onClick={e => { e.stopPropagation(); open(r._srn ? { kind: 'srn', id: r._srn } : { kind: 'invoice', id: r._inv }) }}>{r.so}</button> }
      : { key: 'so', label: 'Sales order', render: (r: Row) => <button className="link" onClick={e => { e.stopPropagation(); open({ kind: 'so', id: r._so }) }}>{r.so}</button> }
    const notCosted = (v: number | null, type: 'aed' | 'pct') => v == null ? <span className="muted" title={tAria(NOT_COSTED)}>{rw('Not costed yet')}</span> : type === 'pct' ? `${(v * 100).toFixed(1)}%` : fmtAED(v)
    return {
      rows, groupable: ['customer', 'category', 'brand', 'sku', 'branch', 'warehouse'],
      chart: { title: 'Gross margin by category', kind: 'bar', segmentKey: 'category', valueType: 'aed', data: chartFrom(rows, 'category', r => r.margin ?? 0), whole: chartFrom(rows, 'category', r => r.margin ?? 0, 500) },
      cols: [{ key: 'date', label: invoiceBasis ? 'Date' : 'Delivered', type: 'date' }, docCol,
        { key: 'customer', label: 'Customer' }, { key: 'branch', label: 'Branch' }, { key: 'warehouse', label: 'Warehouse', defaultHidden: true }, skuCol(open), { key: 'name', label: 'Item', defaultHidden: true }, { key: 'category', label: 'Category', defaultHidden: true }, { key: 'brand', label: 'Brand', defaultHidden: true },
        { key: 'qty', label: 'Qty', type: 'qty', total: true }, { key: 'price', label: 'Unit price', type: 'aed', defaultHidden: true }, { key: 'revenue', label: 'Revenue', type: 'aed', total: true },
        { key: 'cogs', label: 'COGS', type: 'aed', total: true, ...(invoiceBasis ? { render: (r: Row) => notCosted(r.cogs, 'aed') } : {}) },
        { key: 'margin', label: 'Gross margin', type: 'aed', total: true, ...(invoiceBasis ? { render: (r: Row) => notCosted(r.margin, 'aed') } : {}) },
        { key: 'pct', label: 'Margin %', type: 'pct', total: true, totalFn: pctTotal, ...(invoiceBasis ? { render: (r: Row) => notCosted(r.pct, 'pct') } : {}) }],
      empty: invoiceBasis ? 'No invoices in this date range for the selected filters.' : 'No deliveries in this date range for the selected filters.',
      costCols: ['cogs', 'margin', 'pct'], costChart: true,
    }
  },
  rowOpen: r => (r._srn ? { kind: 'srn', id: r._srn } : r._inv ? { kind: 'invoice', id: r._inv } : { kind: 'so', id: r._so }),
}

export const REPORTS: ReportDef[] = [valuation, ledger, inTransit, low, stockStatusReport, procurement, receivables, stockAging, salesMargin, ...CRM_REPORT_DEFS]
export const reportById = (id: string) => REPORTS.find(r => r.id === id)
export const rangePresets = (t: string) => [
  { label: 'Last 7 days', from: addDays(t, -6), to: t }, { label: 'Last 30 days', from: addDays(t, -29), to: t },
  { label: 'Last 90 days', from: addDays(t, -89), to: t }, { label: 'This month', from: t.slice(0, 8) + '01', to: t },
]
