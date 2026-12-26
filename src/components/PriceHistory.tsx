import { onDataRefresh } from '../lib/dataRefresh'
import { DateSlicer } from './DateSlicer'
import { useEffect, useRef, useState } from 'react'
import { History } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { invoiceLines } from '../lib/engine'
import { cx, fmtAED, fmtDate, fmtQty, currencyCode } from '../lib/util'
import { fmtFx } from '../lib/currency'
import type { Data } from '../lib/types'
import { SidePanel } from './SidePanel'
import { panelHref } from '../lib/panelLink'
import { mouseOver } from '../lib/mouseOver'

/*
 * Price history of an item on a document line (BRD v1.2):
 * - BR-52, quick view: a small icon beside the rate. Hovering or focusing it shows the latest rate and up to three more
 *   to the current customer (sales) or from the current supplier (purchase), with the date, party, unit and currency.
 *   It never changes the line's rate and never makes the row taller.
 * - BR-53, detailed panel: clicking the icon opens a side panel over the document, which stays open with everything typed
 *   in it. Sales or purchase, a date range, this party or all parties (where the role may), every rate gross, discount and
 *   net, and the last, lowest, highest and average net rate. Purchase prices and cost are shown only to roles that may
 *   see them, and the server refuses them to the others.
 * Read on demand (server: GET /api/price-history), never one request per line as a document opens.
 */

export type PriceSide = 'sales' | 'purchase'
export interface PriceRow {
  date: string; docType: 'sales_invoice' | 'purchase_order' | 'purchase_bill' | 'tally_history'; docId: string; docNo: string
  partyId: string; partyName: string; branchId?: string; qty: string; uom: string | null; uomFactor: string
  currency: string; fxRate: string | null; gross: string; discount: string; net: string; netBase: string
}
export interface PriceHistory {
  sku: string; side: PriceSide; scope: 'party' | 'all'; base: string; rows: PriceRow[]
  item: { name: string; uom: string; price: string | null; minPrice: string | null; cost?: string | null } | null
  may: { allParties: boolean; purchase: boolean; sales: boolean; cost: boolean }
}
interface Ask { side: PriceSide; sku: string; party?: string; scope: 'party' | 'all'; from?: string; to?: string; limit?: number; billedOnce?: boolean }

const cache = new Map<string, { at: number; p: Promise<PriceHistory> }>()
onDataRefresh(() => cache.clear())
const keyOf = (a: Ask) => JSON.stringify([a.side, a.sku, a.party ?? '', a.scope, a.from ?? '', a.to ?? '', a.limit ?? 50, !!a.billedOnce])

/** The demo (no server): the same answer worked out from the documents in the browser. */
function localHistory(d: Data, a: Ask, may: PriceHistory['may']): PriceHistory {
  const it = d.items.find(i => i.sku === a.sku)
  const base = currencyCode()
  const inRange = (date: string) => (!a.from || date >= a.from) && (!a.to || date <= a.to)
  const party = a.scope === 'party' ? a.party : undefined
  let rows: PriceRow[] = []
  if (a.side === 'sales') {
    rows = d.invoices.filter(inv => (!party || inv.customerId === party) && inRange(inv.date)).flatMap(inv => invoiceLines(d, inv).filter(l => l.sku === a.sku).map(l => {
      const ln = l as typeof l & { list?: number; disc?: number }
      const gross = ln.list ?? l.price, net = l.price
      return { date: inv.date, docType: 'sales_invoice' as const, docId: inv.id, docNo: inv.no, partyId: inv.customerId, partyName: d.customers.find(c => c.id === inv.customerId)?.name ?? inv.customerId,
        qty: String(l.qty), uom: null, uomFactor: '1', currency: base, fxRate: null, gross: gross.toFixed(4), discount: Math.max(0, gross - net).toFixed(4), net: net.toFixed(4), netBase: net.toFixed(4) }
    }))
  } else {
    rows = d.pos.filter(po => !po.cancelled && (!party || po.supplierId === party) && inRange(po.date)).flatMap(po => po.lines.filter(l => l.sku === a.sku).map(l => {
      const net = l.netUnit ?? l.cost
      return { date: po.date, docType: 'purchase_order' as const, docId: po.id, docNo: po.no, partyId: po.supplierId, partyName: d.suppliers.find(s => s.id === po.supplierId)?.name ?? po.supplierId,
        qty: String(l.qty), uom: l.uom ?? null, uomFactor: '1', currency: base, fxRate: null, gross: l.cost.toFixed(4), discount: Math.max(0, l.cost - net).toFixed(4), net: net.toFixed(4), netBase: net.toFixed(4) }
    }))
  }
  rows.sort((x, y) => y.date.localeCompare(x.date) || y.docNo.localeCompare(x.docNo))
  return { sku: a.sku, side: a.side, scope: a.scope, base, rows: rows.slice(0, a.limit ?? 50),
    item: it ? { name: it.name, uom: it.uom, price: String(it.price ?? 0), minPrice: it.minPrice ? String(it.minPrice) : null, ...(may.cost ? { cost: String(it.cost ?? 0) } : {}) } : null, may }
}

/** One price history question, asked when the icon is hovered or the panel opens; the same question is not asked twice a minute. */
function usePriceHistory(a: Ask | null) {
  const { server, idx, refreshTick, can } = useApp()
  const [res, setRes] = useState<{ key: string; data?: PriceHistory; err?: string } | null>(null)
  const key = a ? keyOf(a) : ''
  useEffect(() => {
    if (!a) return
    let live = true
    const may = { allParties: a.side === 'purchase' || can('sales', 'create') || can('finance', 'view'), purchase: can('procurement', 'view') || can('finance', 'view'),
      sales: can('sales', 'view') || can('finance', 'view'), cost: can('finance', 'view') || can('inventory', 'export') }
    let hit = cache.get(key)
    if (!hit || Date.now() - hit.at > 60_000) {
      const qs = new URLSearchParams({ side: a.side, sku: a.sku, scope: a.scope, limit: String(a.limit ?? 50), ...(a.party ? { party: a.party } : {}), ...(a.from ? { from: a.from } : {}), ...(a.to ? { to: a.to } : {}), ...(a.billedOnce ? { billedOnce: 'true' } : {}) })
      hit = { at: Date.now(), p: server ? api<PriceHistory>('GET', `/price-history?${qs}`) : Promise.resolve(localHistory(idx.data, a, may)) }
      cache.set(key, hit)
      hit.p.catch(() => cache.delete(key))
    }
    hit.p.then(data => { if (live) setRes({ key, data }) }, (e: Error) => { if (live) setRes({ key, err: e.message || 'Price history could not be read.' }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the question is its key
  }, [key, refreshTick])
  return res && res.key === key ? res : null
}

const num = (s: string | null | undefined) => Number(s ?? 0)
/** A rate in the row's own currency: AED as usual, another currency with its code. */
const rateOf = (r: PriceRow, v: string, base: string) => (r.currency === base ? fmtAED(num(v)) : fmtFx(num(v), r.currency))
const docLabel: Record<PriceRow['docType'], string> = { sales_invoice: 'Invoice', purchase_order: 'Purchase order', purchase_bill: 'Supplier bill', tally_history: 'Tally sale (imported)' }
const unitOf = (r: PriceRow, stockUom: string) => r.uom && r.uom !== stockUom && num(r.uomFactor) > 1 ? `${stockUom} (${t('entered in')} ${r.uom} ${t('of')} ${fmtQty(num(r.uomFactor))})` : stockUom

/** Last, lowest, highest and average net rate, in the base currency at each document's own rate, so every row compares. */
function stats(rows: PriceRow[]) {
  if (!rows.length) return null
  const v = rows.map(r => num(r.netBase))
  return { last: v[0]!, min: Math.min(...v), max: Math.max(...v), avg: v.reduce((s, x) => s + x, 0) / v.length, n: v.length }
}

/** The history icon on a line, beside its rate: quick view on hover or focus, the panel on a click or tap. */
export function PriceHistoryButton({ sku, side, partyId, partyKind }: { sku: string; side: PriceSide; partyId?: string; partyKind?: 'customer' | 'supplier' }) {
  const [quick, setQuick] = useState(false)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight?: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = () => {
    window.clearTimeout(timer.current)
    const r = btn.current?.getBoundingClientRect()
    if (r) {
      // below the icon, or above it when there is more room there; never past the window's edge (it scrolls inside)
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12, up = below < 432 && above > below
      const h = Math.min(432, up ? above : below)
      setPos({ left: Math.max(8, Math.min(r.left - 320, window.innerWidth - 668)), top: up ? Math.max(8, r.top - 4 - h) : r.bottom + 4, maxHeight: Math.max(160, h) })
    }
    setQuick(true)
  }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setQuick(false), 150) }
  const party = partyKind ?? (side === 'sales' ? 'customer' : 'supplier')
  return <>
    <span className="ph-wrap" {...mouseOver(show, hide)}>
      <button type="button" ref={btn} className={cx('icon-btn ph-btn tap', panel && 'ph-on')} aria-label={tf('Price history of {sku}', { sku })} aria-haspopup="dialog" aria-expanded={!!panel}
        onFocus={show} onBlur={hide} onClick={e => { setQuick(false); setPanel(e.currentTarget) }} data-testid={`price-hist-${sku}`}>
        <History size={14} aria-hidden /><span className="ph-txt">{t('History')}</span></button>
      {quick && !panel && <QuickView sku={sku} side={side} partyId={partyId} party={party} pos={pos} />}
    </span>
    {panel && <PriceHistoryPanel sku={sku} side={side} partyId={partyId} party={party} anchor={panel} onClose={() => setPanel(null)} />}
  </>
}

/* BR-102 (client, 20 Dec): "Hovering an item should show the last five selling details and the last five purchase details,
   in both sales and purchase screens." One card, two short tables: the last 5 sales (date, document, customer, quantity,
   rate, discount, net) and the last 5 purchases (the bill, or the order while not billed; supplier, quantity, rate,
   net), newest first. The screen's own side starts on this customer or supplier, with a switch to everyone; the other
   side shows everyone. Purchase rates are cost: a role that may not see them gets no purchase table (the server refuses
   them too). Other customers' selling rates only for those who set prices, and finance. Read when hovered, never per line. */
function QuickView({ sku, side, partyId, party, pos }: { sku: string; side: PriceSide; partyId?: string; party: 'customer' | 'supplier'; pos: { left: number; top: number; maxHeight?: number } | null }) {
  const { idx, can } = useApp()
  const maySales = can('sales', 'view') || can('finance', 'view')
  const mayAllCustomers = can('sales', 'create') || can('finance', 'view')
  const mayPurchase = can('procurement', 'view') || can('finance', 'view')
  const stockUom = idx.items.get(sku)?.uom ?? ''
  const order: PriceSide[] = side === 'sales' ? ['sales', 'purchase'] : ['purchase', 'sales']
  const shown = order.filter(s => s === 'sales' ? maySales && (s === side ? !!partyId || mayAllCustomers : mayAllCustomers) : mayPurchase)
  return <div className="ph-quick ph-quick-two" role="tooltip" style={pos ?? undefined} data-testid={`price-quick-${sku}`}>
    <div className="ph-quick-head"><b>{sku}</b> · {idx.items.get(sku)?.name}</div>
    {shown.map(s => <LastFive key={s} sku={sku} side={s} own={s === side} partyId={s === side ? partyId : undefined} party={party} stockUom={stockUom} mayAll={s === 'purchase' || mayAllCustomers} />)}
    {side === 'sales' && !mayPurchase && <p className="small muted" data-testid="price-quick-no-purchase">{t('Purchase prices are not shown to your role.')}</p>}
    <p className="ph-quick-foot small muted">{t('Rates per')} {stockUom || t('unit')}. {t('The line keeps the rate you typed.')} {t('Click the icon for the full history.')}</p>
  </div>
}

function LastFive({ sku, side, own, partyId, party, stockUom, mayAll }: { sku: string; side: PriceSide; own: boolean; partyId?: string; party: 'customer' | 'supplier'; stockUom: string; mayAll: boolean }) {
  const [scope, setScope] = useState<'party' | 'all'>(partyId ? 'party' : 'all')
  const sc = partyId ? scope : 'all'
  const res = usePriceHistory({ side, sku, party: partyId, scope: sc, limit: 5, billedOnce: side === 'purchase' })
  const d = res?.data
  const word = side === 'sales' ? 'customer' : 'supplier'
  const none = side === 'sales' ? 'No sales of this item yet.' : 'No purchases of this item yet.'
  return <section className="ph-five" data-testid={`price-five-${side}`}>
    <div className="ph-five-head">
      <b>{t(side === 'sales' ? 'Last 5 sales' : 'Last 5 purchases')}</b>
      {partyId && mayAll && <span className="seg seg-sm" role="group" aria-label={t('Whose prices')}>
        <button type="button" className={cx(sc === 'party' && 'on')} aria-pressed={sc === 'party'} onClick={() => setScope('party')} data-testid={`price-five-${side}-party`}>{t(`This ${word}`)}</button>
        <button type="button" className={cx(sc === 'all' && 'on')} aria-pressed={sc === 'all'} onClick={() => setScope('all')} data-testid={`price-five-${side}-all`}>{t('All')}</button></span>}
    </div>
    {!res ? <p className="small muted">{t('Loading…')}</p>
      : res.err ? <p className="small muted" data-testid={own ? 'price-quick-none' : undefined}>{t(res.err)}</p>
        : !d?.rows.length ? <p className="small muted" data-testid={own ? 'price-quick-none' : `price-five-${side}-none`}>{sc === 'party' ? tf('No earlier price for {who}.', { who: t(party === 'customer' ? 'this customer' : 'this supplier') }) : t(none)}</p>
          : <table className="ph-quick-table"><thead><tr><th>{t('Date')}</th><th>{t('Document')}</th><th>{t(side === 'sales' ? 'Customer' : 'Supplier')}</th><th className="num">{t('Qty')}</th><th className="num">{t('Rate')}</th>{side === 'sales' && <th className="num">{t('Discount')}</th>}<th className="num">{t('Net rate')}</th></tr></thead>
            <tbody>{d.rows.slice(0, 5).map((r, i) => <tr key={`${r.docId}-${i}`} className={cx(own && i === 0 && 'ph-latest')} data-testid={own && i === 0 ? 'price-quick-latest' : `price-five-${side}-${r.docNo}`}>
              <td>{fmtDate(r.date)}</td>
              <td><a href={docHref(r)} target="_blank" rel="noopener" className="link" data-testid={`price-five-open-${r.docNo}`}>{r.docNo}</a>{side === 'purchase' && <div className="muted">{t(docLabel[r.docType])}</div>}</td>
              <td className="ph-party">{r.partyName}</td>
              <td className="num">{fmtQty(num(r.qty))} {unitOf(r, stockUom)}</td>
              <td className="num">{rateOf(r, r.gross, d.base)}</td>
              {side === 'sales' && <td className="num">{num(r.discount) > 0.00005 ? rateOf(r, r.discount, d.base) : '—'}</td>}
              <td className="num"><b>{rateOf(r, r.net, d.base)}</b></td></tr>)}</tbody></table>}
    {d && d.rows.length > 0 && d.rows.length < 5 && <p className="small muted ph-five-end" data-testid={`price-five-${side}-end`}>{t(side === 'sales' ? 'No more sales' : 'No more purchases')}</p>}
  </section>
}

/** A document's own address, opened in a new tab so the line being typed is not touched. */
function docHref(r: PriceRow): string {
  const kind = r.docType === 'sales_invoice' ? 'invoice' : r.docType === 'purchase_order' ? 'po' : 'bill'
  return (typeof location === 'undefined' ? null : panelHref({ kind, id: r.docId }, { href: location.href, hash: location.hash })) ?? '#'
}

export function PriceHistoryPanel({ sku, side: side0, partyId, party, anchor, onClose }: { sku: string; side: PriceSide; partyId?: string; party: 'customer' | 'supplier'; anchor: HTMLElement; onClose: () => void }) {
  const { idx, openDrawer, can } = useApp()
  const [side, setSide] = useState<PriceSide>(side0)
  const [scope, setScope] = useState<'party' | 'all'>(partyId ? 'party' : 'all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const sideParty = side === side0 ? partyId : undefined
  const sc = sideParty ? scope : 'all'
  const res = usePriceHistory({ side, sku, party: sideParty, scope: sc, from: from || undefined, to: to || undefined, limit: 100 })
  const d = res?.data
  const it = idx.items.get(sku)
  const stockUom = d?.item?.uom ?? it?.uom ?? ''
  const mayPurchase = can('procurement', 'view') || can('finance', 'view')
  const maySales = can('sales', 'view') || can('finance', 'view')
  const mayAll = side === 'purchase' || can('sales', 'create') || can('finance', 'view')
  const s = d ? stats(d.rows) : null
  const partyWord = side === 'sales' ? 'customer' : 'supplier'
  const openDoc = (r: PriceRow) => {
    if (r.docType === 'sales_invoice' && (can('sales', 'view') || can('finance', 'view')) && idx.data.invoices.some(x => x.id === r.docId)) return () => openDrawer({ kind: 'invoice', id: r.docId, keep: true })
    if (r.docType === 'purchase_order' && can('procurement', 'view') && idx.data.pos.some(x => x.id === r.docId)) return () => openDrawer({ kind: 'po', id: r.docId, keep: true })
    if (r.docType === 'purchase_bill' && (can('finance', 'view') || can('procurement', 'view')) && idx.data.bills.some(x => x.id === r.docId)) return () => openDrawer({ kind: 'bill', id: r.docId, keep: true })
    return undefined
  }
  const partyName = sideParty ? (side === 'sales' ? idx.customers.get(sideParty)?.name : idx.suppliers.get(sideParty)?.name) : undefined
  return <SidePanel anchor={anchor} onClose={onClose} testid="price-hist" closeTestid="price-hist-close" title={tf('Price history · {sku}', { sku })}
    sub={<>{d?.item?.name ?? it?.name}{party && partyName ? <> · {t(party === 'customer' ? 'Customer' : 'Supplier')} <b>{partyName}</b></> : null}</>}>
    <div className="ph-controls">
      {maySales && mayPurchase && <div className="seg" role="group" aria-label={t('Sales or purchase')}>
        <button type="button" className={cx(side === 'sales' && 'on')} aria-pressed={side === 'sales'} onClick={() => setSide('sales')} data-testid="ph-side-sales">{t('Sales')}</button>
        <button type="button" className={cx(side === 'purchase' && 'on')} aria-pressed={side === 'purchase'} onClick={() => setSide('purchase')} data-testid="ph-side-purchase">{t('Purchase')}</button></div>}
      {sideParty && mayAll && <div className="seg" role="group" aria-label={t('Whose prices')}>
        <button type="button" className={cx(scope === 'party' && 'on')} aria-pressed={scope === 'party'} onClick={() => setScope('party')} data-testid="ph-scope-party">{t(`This ${partyWord}`)}</button>
        <button type="button" className={cx(scope === 'all' && 'on')} aria-pressed={scope === 'all'} onClick={() => setScope('all')} data-testid="ph-scope-all">{t(`All ${partyWord}s`)}</button></div>}
      <label className="ph-date">{t('From')} <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} data-testid="ph-from" /></label>
      <label className="ph-date">{t('To')} <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} data-testid="ph-to" /></label>
      <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
    </div>
    {d?.item && <p className="small muted ph-item" data-testid="ph-item">{t('List price')} {fmtAED(num(d.item.price))}{num(d.item.minPrice) > 0 ? <> · {t('bottom')} {fmtAED(num(d.item.minPrice))}</> : null}{d.item.cost != null ? <> · {t('average cost')} {fmtAED(num(d.item.cost))}</> : null}</p>}
    {s && <div className="ph-stats" data-testid="ph-stats">
      <div><span>{t('Last')}</span><b data-testid="ph-last">{fmtAED(s.last)}</b></div><div><span>{t('Lowest')}</span><b>{fmtAED(s.min)}</b></div>
      <div><span>{t('Highest')}</span><b>{fmtAED(s.max)}</b></div><div><span>{t('Average')}</span><b>{fmtAED(s.avg)}</b></div>
    </div>}
    <p className="small muted ph-basis" data-testid="ph-basis">{tf('Net rates per {uom} after line and document discounts, compared in {base} at each document\'s own exchange rate.', { uom: stockUom || t('unit'), base: d?.base ?? currencyCode() })}{side === 'purchase' ? ` ${t('Purchase orders show the rate ordered; supplier bills the rate invoiced.')}` : ''}</p>
    {!res ? <p className="muted small">{t('Loading…')}</p>
      : res.err ? <p className="neg small" data-testid="ph-error">{t(res.err)}</p>
        : !d?.rows.length ? <p className="muted small" data-testid="ph-none">{sc === 'party' ? tf('No earlier price for this {party} in these dates.', { party: t(partyWord) }) : t('No earlier price in these dates.')}</p>
          : <div className="ph-table-wrap"><table className="dt compact-table ph-table" data-testid="ph-rows">
            <thead><tr><th>{t('Date')}</th><th>{t('Document')}</th><th>{t(side === 'sales' ? 'Customer' : 'Supplier')}</th><th className="num">{t('Qty')}</th><th className="num">{t('Net rate')}</th></tr></thead>
            <tbody>{d.rows.map((r, i) => { const go = openDoc(r); const mine = !!partyId && side === side0 && r.partyId === partyId
              return <tr key={`${r.docId}-${i}`} className={cx(mine && sc === 'all' && 'ph-mine')} data-testid={`ph-row-${r.docNo}`}>
                <td>{fmtDate(r.date)}</td>
                <td>{go ? <button type="button" className="link" onClick={go} data-testid={`ph-open-${r.docNo}`}>{r.docNo}</button> : <b>{r.docNo}</b>}<div className="muted small">{t(docLabel[r.docType])}</div></td>
                <td className="ph-party">{r.partyName}{mine && sc === 'all' && <span className="pchip ph-this" data-testid="ph-this-party">{t(`this ${partyWord}`)}</span>}</td>
                <td className="num">{fmtQty(num(r.qty))} <span className="muted small">{unitOf(r, stockUom)}</span></td>
                <td className="num"><b data-testid={`ph-net-${r.docNo}`}>{rateOf(r, r.net, d.base)}</b>
                  {num(r.discount) > 0.00005 && <div className="muted small">{rateOf(r, r.gross, d.base)} {t('less')} {rateOf(r, r.discount, d.base)}</div>}
                  {r.currency !== d.base && <div className="muted small">{fmtAED(num(r.netBase))}{r.fxRate ? ` · @ ${num(r.fxRate)}` : ''}</div>}</td></tr> })}</tbody></table></div>}
    {side === 'sales' && !mayPurchase && <p className="small muted" data-testid="ph-no-purchase">{t('Purchase prices are not shown to your role.')}</p>}
  </SidePanel>
}
