/* 27 Dec (client: "tracked by batch, enter batch number and expiry, but couldn't find where to enter"): the batch number, made-on
 * and expiry boxes of a line that brings a batch item into stock. One design on every such form: under the line's quantity, and the
 * form says beside Save what is still to fill in, so a draft is never kept that Submit then refuses. The goods of one line can come
 * in several batches: Add another batch gives each its own quantity and dates. */
import { Plus, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { qtyInPacks } from '../lib/units'
import { PackQty } from './QtyInput'
import { addLot, dropLot, lotQtys, lotSaid, partsOf, takesBatch, type Lot, type LotPart, type SavedLot } from '../lib/lots'

/** The boxes of one line. Nothing is drawn for an item without batches, or where nothing comes in. */
export function BatchBoxes({ sku, qty, lot, onChange, testid, id = sku, label = sku }: {
  sku: string; qty: number; lot?: Lot; onChange: (lot: Lot) => void
  /** the form's own start of each box's test id: po gives po-batch-SKU, po-mfg-SKU and po-exp-SKU; the second batch's end in -2 */
  testid: string; id?: string
  /** what a screen reader calls the line */ label?: string
}) {
  const { idx, server } = useApp()
  const it = idx.items.get(sku)
  if (!server || !(qty > 0) || !takesBatch(idx.data, it)) return null
  const now: Lot = lot ?? { batch: '' }, parts = partsOf(now), qtys = lotQtys(now, qty), many = parts.length > 1
  const set = (i: number, p: Partial<LotPart>) => onChange(i === 0 ? { ...now, ...p } : { ...now, more: now.more!.map((x, k) => k === i - 1 ? { ...x, ...p } : x) })
  const held = Math.round(qtys.reduce((s, n) => s + n, 0) * 10000) / 10000
  return <div className={many ? 'po-lot po-lots' : 'po-lot'} data-testid={`${testid}-lot-${id}`}>
    {parts.map((p, i) => {
      const end = i ? `${id}-${i + 1}` : id, of = many ? `${label}, batch ${i + 1}` : label
      const late = !!p.batch?.trim() && !p.expiry
      const boxes = <>
        <label><span>{tx('Batch no.')} *</span><input value={p.batch ?? ''} placeholder={tx('Batch no.')} aria-label={`Batch for ${of}`} required onChange={e => set(i, { batch: e.target.value })} data-testid={`${testid}-batch-${end}`} /></label>
        {many && <label><span>{tx('Qty')} *</span><PackQty it={it} value={p.qty ?? String(qtys[i])} placeholder={qtys[i]} label={`Quantity for ${of}`} required onChange={qty => set(i, { qty })} testid={`${testid}-lotqty-${end}`} /></label>}
        {it!.hasExpiry && <><label><span>{tx('Made on')}</span><input type="date" value={p.mfg ?? ''} aria-label={`Manufacturing date for ${of}`} title={tx('Made on')} onChange={e => set(i, { mfg: e.target.value })} data-testid={`${testid}-mfg-${end}`} /></label>
          <label><span>{tx('Expiry')} *</span><input type="date" value={p.expiry ?? ''} aria-label={`Expiry for ${of}`} title={tx('Expiry')} required className={late ? 'input-bad' : undefined} onChange={e => set(i, { expiry: e.target.value })} data-testid={`${testid}-exp-${end}`} /></label>
          {late && <span className="field-error-msg" data-testid={`${testid}-exp-missing-${end}`}>{tx('Enter the expiry date of the batch.')}</span>}</>}</>
      return many ? <div key={i} className={it!.uoms?.length ? 'po-lot-part in-packs' : 'po-lot-part'}><div className="po-lot-head"><b>{tf('Batch {n}', { n: i + 1 })}</b>
        <button type="button" className="icon-btn sm" onClick={() => onChange(dropLot(now, i))} aria-label={tf('Remove batch {n} of {sku}', { n: i + 1, sku: label })} title={tx('Remove')} data-testid={`${testid}-lot-drop-${end}`}><X size={15} /></button></div>{boxes}</div> : <div key={i} className="po-lot-one">{boxes}</div>
    })}
    {many && <span className={held === qty ? 'po-lot-sum' : 'po-lot-sum neg'} role="status" data-testid={`${testid}-lot-sum-${id}`}>{tf('{a} of {b} in batches', { a: qtyInPacks(it, held), b: qtyInPacks(it, qty) })}</span>}
    <button type="button" className="link small po-lot-add" onClick={() => onChange(addLot(now, qty))} aria-label={tf('Add another batch of {sku}', { sku: label })} data-testid={`${testid}-lot-add-${id}`}><Plus size={13} /> {tx('Add another batch')}</button>
  </div>
}

/** The batches of a posted document's line, each on a row of its own under the quantity (28 Dec): one design on receipts, bills, returns and transfers. */
export const LotLines = ({ sku, batches, testid }: { sku: string; batches?: readonly SavedLot[] | null; testid: string }) => {
  const { idx } = useApp()
  return <>{batches?.map(b => <div key={b.batchNo} className="muted small lot-said" data-testid={testid}>{lotSaid(b, fmtDate, batches.length > 1, idx.items.get(sku))}</div>)}</>
}

/** What is still missing, beside Save. */
export const LotGapNote = ({ gap, testid = 'lot-gap' }: { gap: string; testid?: string }) => gap ? <p className="field-error-msg" role="status" data-testid={testid}>{gap}</p> : null
