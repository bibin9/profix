/* 27 Dec (client): "a customer must be able to choose the batch; the one about to expire comes on top". The batch a line is sold
 * from, on every form that sells or sends goods out: a button under the line's quantity says which batch goes, and opens the
 * store's batches, soonest to expire first. One press sells the line from a batch; a line can also be split over several.
 * Without a choice the nearest expiry goes, as before, and the button says so. */
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Layers } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { cx, fmtDate, fmtQty } from '../lib/util'
import { onDataRefresh } from '../lib/dataRefresh'
import { batchLedgerOnServer, stockBatchesOnServer, type AmendRef, type BatchLedgerRow } from '../lib/server'
import { allFrom, fitPick, nearestFirst, sumOf, type OutBatch, type StockBatch } from '../lib/batchPick'
import { takesBatch } from '../lib/lots'
import { badQty, packText, qtyInPacks, qtyWithUnit } from '../lib/units'
import type { Item } from '../lib/types'
import { PackQty } from './QtyInput'
import { Btn, Modal } from './ui'
import './BatchPick.css'

const cache = new Map<string, { at: number; p: Promise<StockBatch[]> }>()
onDataRefresh(() => cache.clear())
/** The batches of an item in a store, soonest to expire first; null while they are read. */
function useStockBatches(sku: string, wh: string | undefined, on: boolean, amending?: AmendRef): { rows: StockBatch[] | null; err: string } {
  const { refreshTick } = useApp()
  const key = `${sku}|${wh}|${amending?.id ?? ''}`
  const [res, setRes] = useState<{ key: string; rows: StockBatch[] | null; err: string }>({ key: '', rows: null, err: '' })
  useEffect(() => {
    if (!on || !wh) return
    let live = true, hit = cache.get(key)
    if (!hit || Date.now() - hit.at > 30_000) {
      hit = { at: Date.now(), p: stockBatchesOnServer(sku, wh, amending) }
      cache.set(key, hit); hit.p.catch(() => cache.delete(key))
    }
    hit.p.then(rows => { if (live) setRes({ key, rows, err: '' }) }, (e: Error) => { if (live) setRes({ key, rows: null, err: e.message }) })
    return () => { live = false }
  }, [key, on, refreshTick]) // eslint-disable-line react-hooks/exhaustive-deps
  return res.key === key ? res : { rows: null, err: '' }
}

/** Every batch, or one item's, with what came in, what was sold and what is left; null while it is read or when not asked. */
export function useBatchLedger(sku: string | null | undefined): BatchLedgerRow[] | null {
  const { refreshTick } = useApp()
  const [res, setRes] = useState<{ sku?: string; rows: BatchLedgerRow[] } | null>(null)
  useEffect(() => {
    if (sku === null) return
    let live = true
    batchLedgerOnServer(sku).then(rows => { if (live) setRes({ sku, rows }) }, () => { if (live) setRes({ sku, rows: [] }) })
    return () => { live = false }
  }, [sku, refreshTick])
  return sku !== null && res && res.sku === sku ? res.rows : null
}

const daysText = (n: number | null) => n === null ? tx('No expiry date') : n <= 0 ? tx('Expired') : n === 1 ? tx('1 day left') : tf('{n} days left', { n: fmtQty(n) })

export function BatchPick({ sku, qty, wh, pick, onPick, testid, id = sku, label = sku, explicit }: {
  sku: string; qty: number; /** the store the goods leave */ wh: string | undefined
  pick?: OutBatch[]; onPick: (pick: OutBatch[] | undefined) => void
  /** the form's own start of each test id: line gives line-pick-SKU */ testid: string; id?: string
  /** what a screen reader calls the line */ label?: string
  /** the order may have a choice of its own: going back to the nearest expiry then names those batches */ explicit?: boolean
}) {
  const { idx, server, amending } = useApp()
  const it = idx.items.get(sku)
  const on = server && !!wh && qty > 0 && takesBatch(idx.data, it)
  const { rows, err } = useStockBatches(sku, wh, on, amending)
  const [open, setOpen] = useState(false)
  if (!on) return null
  const mine = fitPick(pick, qty, wh), rest = Math.max(0, qty - sumOf(mine))
  const auto = rows ? nearestFirst(rows, rest, mine) : []
  const shown = [...mine, ...auto.filter(a => !mine.some(m => m.batchNo === a.batchNo))].map(b => ({ ...b, qty: b.qty + (mine.some(m => m.batchNo === b.batchNo) ? auto.find(a => a.batchNo === b.batchNo)?.qty ?? 0 : 0) }))
  // a batch chosen before that the store no longer has enough of, or that has expired since
  const gone = rows ? mine.find(m => { const s = rows.find(r => r.batchNo === m.batchNo); return !s || s.expired || s.onHand < m.qty }) : undefined
  const none = rows && !rows.some(r => !r.expired)
  return <div className="bpick">
    <button type="button" className={cx('bpick-btn', mine.length > 0 && 'is-chosen', gone && 'is-gone')} onClick={() => setOpen(true)} disabled={!rows && !err} aria-haspopup="dialog"
      aria-label={tf('Choose the batch for {item}', { item: label })} title={tx('Choose the batch it is sold from')} data-testid={`${testid}-pick-${id}`} data-chosen={mine.length ? '1' : '0'}>
      <Layers size={14} aria-hidden />
      <span className="bpick-said">{!rows && !err ? tx('Loading…') : none ? tx('No batch in stock') : !shown.length ? tx('Choose batch') : shown.map(b => <span key={b.batchNo} className="bpick-one" data-testid={`${testid}-picked-${id}`}>
        <b>{b.batchNo}</b>{shown.length > 1 && <> × {it?.uoms?.length ? packText(it, b.qty) : fmtQty(b.qty)}</>}{b.expiryDate && <small> · {tf('exp. {date}', { date: fmtDate(b.expiryDate) })}</small>}</span>)}
        {!none && !!shown.length && !mine.length && <small className="bpick-auto">{tx('Nearest expiry first')}</small>}</span>
      <ChevronDown size={14} aria-hidden /></button>
    {gone && <span className="field-error-msg" role="status" data-testid={`${testid}-pick-gone-${id}`}>{tf('Batch {no} no longer has enough stock here. Choose another batch.', { no: gone.batchNo })}</span>}
    {open && createPortal(<div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onChange={e => e.stopPropagation()}>
      <PickPopup sku={sku} name={it?.name ?? ''} it={it} qty={qty} store={idx.whs.get(wh)?.name ?? wh} rows={[...rows ?? []].sort((a, b) => Number(a.expired) - Number(b.expired))} err={err} pick={mine} onClose={() => setOpen(false)} onPick={p => { onPick(p ?? (explicit ? nearestFirst(rows ?? [], qty) : undefined)); setOpen(false) }} />
    </div>, document.body)}
  </div>
}

function PickPopup({ sku, name, it, qty, store, rows, err, pick, onClose, onPick }: { sku: string; name: string; it: Item | undefined; qty: number; store: string; rows: StockBatch[]; err: string; pick: OutBatch[]; onClose: () => void; onPick: (p: OutBatch[] | undefined) => void }) {
  const [take, setTake] = useState<Record<string, string>>(() => Object.fromEntries((pick.length ? pick : nearestFirst(rows, qty)).map(b => [b.batchNo, String(b.qty)])))
  const n = (r: StockBatch) => Math.max(0, Number(take[r.batchNo]) || 0)
  const chosen: OutBatch[] = rows.filter(r => !r.expired && n(r) > 0).map(r => ({ batchNo: r.batchNo, qty: n(r), expiryDate: r.expiryDate, has: r.onHand, wh: r.wh }))
  const total = sumOf(chosen), over = rows.find(r => !r.expired && n(r) > r.onHand + 1e-9)
  const first = rows.find(r => !r.expired)
  const inStock = rows.filter(r => !r.expired).reduce((s, r) => s + r.onHand, 0)
  const whole = (r: StockBatch) => {
    const p = allFrom(rows, r.batchNo, qty)
    if (p.length === 1 && p[0]!.qty >= qty) { onPick(p); return }
    setTake(Object.fromEntries(p.map(b => [b.batchNo, String(b.qty)])))
  }
  const q = (x: number) => qtyInPacks(it, x), odd = rows.find(r => !r.expired && badQty(take[r.batchNo]))
  const wrong = odd ? tf('The quantity from batch {no} cannot be read. Write it like {eg}.', { no: odd.batchNo, eg: packText(it, Math.max(...(it?.uoms ?? []).map(u => u.factor), 1) + 5) }) : over ? tf('Batch {no} has only {n} in stock.', { no: over.batchNo, n: q(over.onHand) }) : total > qty + 1e-9 ? tf('That is {n} more than the line.', { n: q(total - qty) }) : ''
  return <Modal title={tf('Choose the batch: {sku}', { sku })} onClose={onClose} testid="batch-pick"
    actions={<><Btn variant="primary" disabled={!chosen.length || !!wrong} onClick={() => onPick(chosen)} data-testid="batch-pick-save">Use these batches</Btn>
      {pick.length > 0 && <Btn onClick={() => onPick(undefined)} data-testid="batch-pick-auto">Nearest expiry first</Btn>}
      <Btn onClick={onClose} data-testid="batch-pick-cancel">Cancel</Btn></>}>
    <p className="muted small bpick-intro">{name} · {tf('{n} from {store}. The batch that expires first is on top.', { n: qtyWithUnit(it, qty), store })}</p>
    {err && <div className="notice notice-red" role="alert">{err}</div>}
    {!err && !rows.length && <p data-testid="batch-pick-none">{tx('This store has no batch of this item in stock.')}</p>}
    <ul className="bpick-list">{rows.map(r => <li key={r.batchNo} className={cx(r.expired && 'is-expired', !r.expired && n(r) > 0 && 'is-on')} data-testid={`batch-row-${r.batchNo}`}>
      <div className="bpick-what"><b>{r.batchNo}</b>{r === first && r.expiryDate && <span className="flag flag-amber" data-testid="batch-first">{tx('Expires first')}</span>}{r.expired && <span className="flag flag-red">{tx('Expired')}</span>}
        <small className={cx(!r.expired && r.daysToExpiry !== null && r.daysToExpiry <= 60 ? 'warn-text' : 'muted')}>{r.expiryDate ? <>{tf('Expires {date}', { date: fmtDate(r.expiryDate) })}{!r.expired && <> · {daysText(r.daysToExpiry)}</>}</> : daysText(null)}</small>
        <small className="muted" data-testid={`batch-has-${r.batchNo}`}>{tf('{n} in stock', { n: qtyWithUnit(it, r.onHand) })}</small></div>
      {r.expired ? <span className="muted small">{tx('Cannot be sold')}</span> : <div className="bpick-take">
        <label><span>{tx('Take')}</span><PackQty it={it} max={r.onHand} value={take[r.batchNo] ?? ''} placeholder={0} onChange={v => setTake(x => ({ ...x, [r.batchNo]: v }))} label={tf('Quantity from batch {no}', { no: r.batchNo })} testid={`batch-qty-${r.batchNo}`} /></label>
        <Btn onClick={() => whole(r)} data-testid={`batch-use-${r.batchNo}`}>{r.onHand >= qty ? 'Sell from this' : 'Take all of it'}</Btn></div>}
    </li>)}</ul>
    {rows.length > 0 && <p className={cx('small', wrong ? 'field-error-msg' : 'muted')} role="status" data-testid="batch-pick-sum">{wrong || (total >= qty - 1e-9 ? tf('{n} of {m} chosen', { n: q(total), m: q(qty) })
      : inStock < qty ? tf('{n} of {m} chosen. Only {k} can be sold from this store now.', { n: q(total), m: q(qty), k: q(inStock) }) : tf('{n} of {m} chosen. The rest goes out nearest expiry first.', { n: q(total), m: q(qty) }))}</p>}
  </Modal>
}

/** "B-1 × 5 · exp. 12 Jan 2027", for the lines of a saved document. */
export function BatchSaid({ sku, batches, testid }: { sku: string; batches?: readonly { batchNo: string; qty: string | number; expiryDate?: string | null }[] | null; testid?: string }) {
  const { idx } = useApp()
  if (!batches?.length) return null
  return <>{batches.map(b => <div key={b.batchNo} className="muted small lot-said" data-testid={testid}>{tx('Batch')} <b>{b.batchNo}</b> × {qtyInPacks(idx.items.get(sku), Number(b.qty))}{b.expiryDate && <> · {tf('exp. {date}', { date: fmtDate(b.expiryDate) })}</>}</div>)}</>
}
