import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { onDataRefresh } from '../lib/dataRefresh'
import { t, tf } from '../lib/i18n'
import { stockShown, stockTotal } from '../lib/engine'
import { SEES } from '../lib/preview/records'
import { cx, currencyCode, fmtDate, fmtQty, fmtRateNum } from '../lib/util'
import { batchSlot, stockReader, type RowStock, type StockReader } from '../lib/ssStock'
import { Packs } from './Packs'
import './ItemBatches.css'

/*
 * What is left of each purchase of an item, and what it cost (client, 26 Dec), in the item dropdown itself and in Find items.
 * Read from the server for the highlighted item only (GET /api/item-batches). A role whose purchase cost is hidden (Users &
 * Permissions) gets the item's stock by warehouse instead.
 */
interface Batch { kind: string; date: string; docNo: string | null; supplier: string | null; batchNo: string | null; qty: string; cost: string }
interface Batches { sku: string; uom: string; mayCost: boolean; batches: Batch[]; older: { count: number; qty: string; cost: string } | null; qty: string; average: string | null }

const cache = new Map<string, { at: number; p: Promise<Batches> }>()
onDataRefresh(() => cache.clear())
function useBatches(sku: string, ask: boolean) {
  const { refreshTick } = useApp()
  const [res, setRes] = useState<{ sku: string; data?: Batches; err?: string } | null>(null)
  useEffect(() => {
    if (!ask) return
    let live = true
    const read = () => {
      let hit = cache.get(sku)
      if (!hit || Date.now() - hit.at > 60_000) {
        hit = { at: Date.now(), p: api<Batches>('GET', `/item-batches?${new URLSearchParams({ sku })}`) }
        cache.set(sku, hit)
        hit.p.catch(() => cache.delete(sku))
      }
      hit.p.then(data => { if (live) setRes({ sku, data }) }, (e: Error) => { if (live) setRes({ sku, err: e.message }) })
    }
    // running down the list with the arrows does not ask for every item passed on the way
    const held = cache.has(sku) ? 0 : window.setTimeout(read, 120)
    if (!held) read()
    return () => { live = false; window.clearTimeout(held) }
  }, [sku, ask, refreshTick])
  return res && res.sku === sku ? res : null
}

/** The stock of an item for its row, by the same rules as its preview card: the user's own warehouses, on hand less committed. */
function useStockReader(): StockReader {
  const { idx, can, branchesAllowed } = useApp()
  return useMemo(() => {
    const sees = SEES.stock({ can } as Parameters<typeof SEES.stock>[0])
    const whs = idx.data.warehouses.filter(w => !w.subcontractor).filter(w => branchesAllowed === 'all' || !w.branchId || branchesAllowed.includes(w.branchId))
    return (sku, wh) => {
      const it = idx.items.get(sku)
      if (!it || !sees) return null
      if (it.kind === 'service' || it.kind === 'nonstock') return { stocked: false, uom: it.uom, onHand: 0, avail: 0, stores: [] }
      const rows = whs.map(w => ({ w, s: stockShown(idx, sku, w.id) }))
      const total = stockTotal(rows.map(r => ({ onHand: r.s.onHand, committed: r.s.committed })))
      return { stocked: true, uom: it.uom, onHand: total.onHand, avail: total.available,
        stores: rows.filter(r => r.s.onHand > 0 || r.w.id === wh).map(r => ({ wh: r.w.id, name: r.w.name, onHand: r.s.onHand, avail: r.s.available })).sort((a, b) => b.avail - a.avail) }
    }
  }, [idx, can, branchesAllowed])
}

const KIND: Record<string, string> = { opening: 'Opening stock', adjust_in: 'Stock entry', return_in: 'Customer return', other: 'Earlier stock' }

/** The small table: one row per purchase, then the average. */
export function ItemBatches({ sku, wh }: { sku: string; wh?: string }) {
  const { can, idx, server } = useApp()
  const read = useStockReader()
  const stock = read(sku, wh)
  const it = idx.items.get(sku)
  const stocked = !!it && it.kind !== 'service' && it.kind !== 'nonstock'
  const ask = server && stocked && (['inventory', 'sales', 'procurement', 'finance'] as const).some(m => can(m, 'view'))
  const res = useBatches(sku, ask)
  if (!it) return null
  if (!stocked) return <Box title={tf('{sku} stock', { sku })} sku={sku}><p className="ib-note" data-testid="ib-nonstock">{t('Not kept in stock')}</p></Box>
  if (ask && !res) return <Box title={tf('{sku} purchase batches', { sku })} sku={sku}><p className="ib-note" role="status">{t('Loading…')}</p></Box>
  const d = res?.data
  if (res?.err) return <Box title={tf('{sku} purchase batches', { sku })} sku={sku}><p className="ib-note" data-testid="ib-error">{t('The purchase costs could not be read. Try again.')}</p></Box>
  if (!d?.mayCost) return stock ? <ByStore sku={sku} stock={stock} wh={wh} /> : null
  const held = stock ? Math.round((stock.onHand - stock.avail) * 10000) / 10000 : 0
  const none = !d.batches.length && !d.older
  return <Box title={tf('{sku} purchase batches', { sku })} sku={sku}>
    {none ? <p className="ib-note" data-testid="ib-none">{t('No stock left from any purchase.')}</p> : <table className="ib-table" data-testid="ib-table">
      <thead><tr><th>{t('Bill and date')}</th><th className="num">{t('Qty left')}</th><th className="num">{t('Cost')}</th></tr></thead>
      <tbody>
        {d.older && <tr data-testid="ib-older"><td>{tf(d.older.count === 1 ? '{n} earlier purchase' : '{n} earlier purchases', { n: d.older.count })}</td><td className="num">{fmtQty(Number(d.older.qty))}</td><td className="num">{fmtRateNum(Number(d.older.cost))}</td></tr>}
        {d.batches.map((b, i) => <tr key={i} data-testid={`ib-row-${i}`}>
          <td><span className="ib-doc">{b.docNo ?? t(KIND[b.kind] ?? 'Purchase')}</span>{b.supplier && <span className="ib-sup" data-testid={`ib-supplier-${i}`}>{b.supplier}</span>}{(b.date || b.batchNo) && <span className="ib-sub">{[b.date && fmtDate(b.date), b.docNo && KIND[b.kind] && t(KIND[b.kind]!), b.batchNo && tf('Batch {no}', { no: b.batchNo })].filter(Boolean).join(' · ')}</span>}</td>
          <td className="num"><span>{fmtQty(Number(b.qty))}<Packs sku={sku} qty={Number(b.qty)} /></span></td><td className="num"><b>{fmtRateNum(Number(b.cost))}</b></td></tr>)}
      </tbody>
      <tfoot><tr data-testid="ib-average"><td>{t('Average')}</td><td className="num">{fmtQty(Number(d.qty))}</td><td className="num">{fmtRateNum(Number(d.average))}</td></tr></tfoot>
    </table>}
    {!none && <p className="ib-note">{tf('{cur} per {uom}, before VAT. Oldest stock is counted as sold first.', { cur: currencyCode(), uom: d.uom })}</p>}
    {!none && held > 0 && <p className="ib-note" data-testid="ib-held">{tf('{n} of these are held for sales orders.', { n: fmtQty(held) })}</p>}
  </Box>
}

function ByStore({ sku, stock, wh }: { sku: string; stock: RowStock; wh?: string }) {
  return <Box title={tf('{sku} stock by warehouse', { sku })} sku={sku}>
    {!stock.stores.length ? <p className="ib-note">{t('No stock at the locations you work in.')}</p> : <table className="ib-table" data-testid="ib-stores">
      <thead><tr><th>{t('Warehouse')}</th><th className="num">{t('On hand')}</th><th className="num">{t('Available')}</th></tr></thead>
      <tbody>{stock.stores.map(s => <tr key={s.wh} className={cx(s.wh === wh && 'ib-here')}><td>{s.name}</td><td className="num">{fmtQty(s.onHand)}</td><td className="num"><b>{fmtQty(s.avail)}</b></td></tr>)}</tbody>
      <tfoot><tr><td>{t('Total')}</td><td className="num">{fmtQty(stock.onHand)}</td><td className="num">{fmtQty(stock.avail)}</td></tr></tfoot>
    </table>}
  </Box>
}

function Box({ title, sku, children }: { title: string; sku: string; children: React.ReactNode }) {
  return <section className="ib" aria-label={title} data-testid="item-batches" data-sku={sku}><h4>{title}</h4>{children}</section>
}

/** Drawn inside the app (it needs the user, the books and permissions): gives the dropdown each row's stock, and fills the box
 *  it marks with the highlighted item's purchases. */
export function SelectSearchBatchesHost() {
  const read = useStockReader()
  useEffect(() => { stockReader.set(read); return () => stockReader.set(null) }, [read])
  const slot = useSyncExternalStore(batchSlot.subscribe, batchSlot.get, batchSlot.get)
  if (!slot || !slot.el.isConnected) return null
  return createPortal(<ItemBatches sku={slot.sku} wh={slot.wh} />, slot.el)
}
