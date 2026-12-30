import { onDataRefresh } from '../lib/dataRefresh'
import { useEffect, useState } from 'react'
import { Lightbulb, Award } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { cx, fmtAED, fmtDate, fmtQty } from '../lib/util'
import { panelHref } from '../lib/panelLink'
import './ItemInsight.css'

/*
 * Smart item preview (client, 21 Dec: "Smart search suggestions", for the item dropdown and Find items). What to know
 * about an item while adding it to a sales or purchase document, read from the server only when the item is previewed
 * (GET /api/item-insight), never once per line. Sales: stock, latest buy cost, the last 5 rates to this customer, a
 * suggested rate with its reason and the margin; the last 5 suppliers. Purchase: stock, on order, sold in 30 days and
 * days of cover; a suggested quantity for the planning period and the best supplier, each with its reason; the last 5
 * suppliers with lead time and the last 5 sales. Cost, margin and other customers' rates only for roles that may see them
 * (the server leaves them out). Nothing here changes the line: the user decides.
 */

export type InsightMode = 'sales' | 'purchase'
interface Supplier { supplierId: string; supplierName: string; date: string; docType: string; docId: string; docNo: string; qty: string; cost: string; leadDays: number | null; onTime: number | null; receipts: number }
interface Sale { date: string; docId: string; docNo: string; customerId: string; customerName: string; qty: string; gross: string; net: string }
export interface Insight {
  sku: string; mode: InsightMode; name: string; uom: string; stocked: boolean; available: string; suppliers: Supplier[]; latestCost: string | null; sales: Sale[]; mayCost: boolean; mayPurchase: boolean
  suggestedRate?: string; rateReason?: string; costBasis?: string | null; margin?: number | null
  inbound?: string; sold30?: string; coverDays?: number | null; planningDays?: number; suggestQty?: number | null; qtyReason?: string; best?: { supplierId: string; supplierName: string; reason: string } | null
}

const cache = new Map<string, { at: number; p: Promise<Insight> }>()
onDataRefresh(() => cache.clear())
function useInsight(sku: string, mode: InsightMode, party?: string) {
  const key = JSON.stringify([sku, mode, party ?? ''])
  const { refreshTick } = useApp()
  const [res, setRes] = useState<{ key: string; data?: Insight; err?: string } | null>(null)
  useEffect(() => {
    let live = true
    let hit = cache.get(key)
    if (!hit || Date.now() - hit.at > 60_000) {
      const qs = new URLSearchParams({ sku, mode, ...(party ? { party } : {}) })
      hit = { at: Date.now(), p: api<Insight>('GET', `/item-insight?${qs}`) }
      cache.set(key, hit)
      hit.p.catch(() => cache.delete(key))
    }
    hit.p.then(data => { if (live) setRes({ key, data }) }, (e: Error) => { if (live) setRes({ key, err: e.message }) })
    return () => { live = false }
  }, [key, sku, mode, party, refreshTick])
  return res && res.key === key ? res : null
}

const num = (s: string | null | undefined) => Number(s ?? 0)
const href = (kind: 'invoice' | 'po' | 'bill', id: string) => (typeof location === 'undefined' ? null : panelHref({ kind, id }, { href: location.href, hash: location.hash })) ?? '#'
const DocLink = ({ kind, id, no }: { kind: 'invoice' | 'po' | 'bill'; id: string; no: string }) =>
  <a className="link" href={href(kind, id)} target="_blank" rel="noopener" data-testid={`ii-doc-${no}`}>{no}</a>
const Tile = ({ label, value, testid, tone }: { label: string; value: string; testid: string; tone?: 'neg' | 'pos' }) =>
  <div className="ii-tile" data-testid={testid}><b className={tone ? `ii-${tone}` : undefined}>{value}</b><span>{t(label)}</span></div>

/** The preview for one item: in the Find items pane (full) and on the item card in the Add item list (compact). */
export function ItemInsight({ sku, mode, party, compact }: { sku: string; mode: InsightMode; party?: string; compact?: boolean }) {
  const { can, idx } = useApp()
  const may = mode === 'sales' ? can('sales', 'view') || can('finance', 'view') : can('procurement', 'view') || can('finance', 'view')
  const res = useInsight(sku, mode, may ? party : undefined)
  if (!may) return null
  const d = res?.data
  const uom = d?.uom ?? idx.items.get(sku)?.uom ?? ''
  const partyName = party ? (mode === 'sales' ? idx.customers.get(party)?.name : idx.suppliers.get(party)?.name) : undefined
  return <section className={cx('ii', compact && 'ii-compact')} data-testid="item-insight" data-mode={mode} aria-label={t(mode === 'sales' ? 'Selling insight' : 'Buying insight')}>
    {!compact && <div className="ii-name"><b>{d?.name ?? idx.items.get(sku)?.name}</b> <span className="muted small">{sku}</span>{party && partyName && <span className="muted small"> · {t(mode === 'sales' ? 'Customer' : 'Supplier')}: {partyName}</span>}</div>}
    {!res ? <p className="small muted" role="status">{t('Loading…')}</p>
      : res.err || !d ? <p className="small muted" data-testid="ii-error">{t(res.err ?? 'Could not read the item\'s history.')}</p>
        : mode === 'sales' ? <SalesInsight d={d} uom={uom} partyName={partyName} party={party} compact={compact} />
          : <BuyInsight d={d} uom={uom} compact={compact} />}
  </section>
}

function SalesInsight({ d, uom, partyName, party, compact }: { d: Insight; uom: string; partyName?: string; party?: string; compact?: boolean }) {
  const last = d.sales[0]
  return <>
    <div className="ii-tiles">
      {d.stocked && <Tile label="Available" value={`${fmtQty(num(d.available))} ${uom}`} testid="ii-available" tone={num(d.available) <= 0 ? 'neg' : undefined} />}
      {d.latestCost != null && <Tile label="Latest buy cost" value={fmtAED(num(d.latestCost))} testid="ii-latest-cost" />}
      {party && <Tile label="Last rate to this customer" value={last ? fmtAED(num(last.net)) : t('None yet')} testid="ii-last-rate" />}
    </div>
    <div className="ii-suggest" data-testid="ii-suggest">
      <Lightbulb size={15} aria-hidden />
      <div><b>{t('Suggested selling rate')}: <span data-testid="ii-suggested-rate">{fmtAED(num(d.suggestedRate))}</span></b>
        <span className="small"> {t(d.rateReason ?? '')}{d.margin != null && <> {tf('Estimated margin {m}% against average cost.', { m: d.margin.toFixed(1) })}</>}</span></div>
    </div>
    {party ? <>
      <h4>{t('Last 5 selling rates')} · {t('this customer')}{partyName && <span className="muted"> · {partyName}</span>}</h4>
      {d.sales.length ? <table className="ii-table" data-testid="ii-sales"><thead><tr><th>{t('Date')}</th><th>{t('Invoice')}</th><th className="num">{t('Qty')}</th><th className="num">{t('Rate')}</th><th className="num">{t('Net rate')}</th></tr></thead>
        <tbody>{d.sales.map(s => <tr key={s.docId + s.qty}><td className="ii-nw">{fmtDate(s.date)}</td><td className="ii-nw"><DocLink kind="invoice" id={s.docId} no={s.docNo} /></td><td className="num">{fmtQty(num(s.qty))}</td><td className="num">{fmtAED(num(s.gross))}</td><td className="num"><b>{fmtAED(num(s.net))}</b></td></tr>)}</tbody></table>
        : <p className="small muted" data-testid="ii-sales-none">{t('No sales of this item to this customer yet.')}</p>}
    </> : <p className="small muted" data-testid="ii-choose-customer">{t('Choose the customer to see their last rates.')}</p>}
    {d.mayPurchase && !compact && <Suppliers d={d} />}
    {d.mayPurchase && compact && d.suppliers.length > 0 && <Suppliers d={d} short />}
  </>
}

function BuyInsight({ d, uom, compact }: { d: Insight; uom: string; compact?: boolean }) {
  return <>
    <div className="ii-tiles">
      <Tile label="Available" value={`${fmtQty(num(d.available))} ${uom}`} testid="ii-available" tone={num(d.available) <= 0 ? 'neg' : undefined} />
      <Tile label="On order" value={fmtQty(num(d.inbound))} testid="ii-inbound" />
      <Tile label="Sold in 30 days" value={fmtQty(num(d.sold30))} testid="ii-sold30" />
      <Tile label="Days of cover" value={d.coverDays == null ? '—' : String(d.coverDays)} testid="ii-cover" />
    </div>
    <div className="ii-suggest" data-testid="ii-suggest-qty">
      <Lightbulb size={15} aria-hidden />
      <div>{d.suggestQty == null ? <b>{t('No quantity to suggest')}</b> : <b>{t('Suggested quantity')}: <span data-testid="ii-suggested-qty">{fmtQty(d.suggestQty)} {uom}</span></b>}
        <span className="small"> {t(d.qtyReason ?? '')} {tf('Planning period {n} days (Settings).', { n: d.planningDays ?? 14 })}</span></div>
    </div>
    {d.best ? <div className="ii-best" data-testid="ii-best"><Award size={15} aria-hidden /><div><b>{t('Best supplier')}: {d.best.supplierName}</b> <span className="small">{t(d.best.reason)} {t('Your choice of supplier on the order is not changed.')}</span></div></div>
      : <p className="small muted" data-testid="ii-best-none">{t('Bought from fewer than two suppliers: no comparison yet.')}</p>}
    <Suppliers d={d} short={compact} />
    {d.sales.length > 0 && <>
      <h4>{t('Last 5 sales')}</h4>
      <table className="ii-table" data-testid="ii-sales"><thead><tr><th>{t('Date')}</th><th>{t('Customer')}</th><th>{t('Invoice')}</th><th className="num">{t('Qty')}</th><th className="num">{t('Net rate')}</th></tr></thead>
        <tbody>{d.sales.map(s => <tr key={s.docId + s.qty}><td className="ii-nw">{fmtDate(s.date)}</td><td className="nm-cell">{s.customerName}</td><td className="ii-nw"><DocLink kind="invoice" id={s.docId} no={s.docNo} /></td><td className="num">{fmtQty(num(s.qty))}</td><td className="num">{fmtAED(num(s.net))}</td></tr>)}</tbody></table></>}
  </>
}

function Suppliers({ d, short }: { d: Insight; short?: boolean }) {
  if (!d.suppliers.length) return <p className="small muted" data-testid="ii-suppliers-none">{t('Not bought before.')}</p>
  return <>
    <h4>{t('Last 5 suppliers')} · {t('purchase cost')}</h4>
    <table className="ii-table" data-testid="ii-suppliers"><thead><tr><th>{t('Date')}</th><th>{t('Supplier')}</th>{!short && <th>{t('Document')}</th>}<th className="num">{t('Qty')}</th><th className="num">{t('Lead')}</th><th className="num">{t('Cost')}</th></tr></thead>
      <tbody>{d.suppliers.map(s => <tr key={s.supplierId} className={cx(d.best?.supplierId === s.supplierId && 'ii-is-best')} data-testid={`ii-sup-${s.supplierId}`}>
        <td className="ii-nw">{fmtDate(s.date)}</td><td className="nm-cell">{s.supplierName}</td>
        {!short && <td className="ii-nw"><DocLink kind={s.docType === 'purchase_bill' ? 'bill' : 'po'} id={s.docId} no={s.docNo} /></td>}
        <td className="num">{fmtQty(num(s.qty))}</td><td className="num">{s.leadDays == null ? '—' : `${s.leadDays}${t('d')}`}</td><td className="num"><b>{fmtAED(num(s.cost))}</b></td></tr>)}</tbody></table>
  </>
}
