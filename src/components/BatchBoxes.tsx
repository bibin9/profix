/* 27 Dec (client: "tracked by batch, enter batch number and expiry, but couldn't find where to enter"): the batch number, made-on
 * and expiry boxes of a line that brings a batch item into stock. One design on every such form: a button under the line's quantity
 * opens them in the batch panel (29 Dec, BatchPanel), and the form says beside Save what is still to fill in, so a draft is never kept that Submit then refuses. The goods of one line can come
 * in several batches: Add another batch gives each its own quantity and dates. */
import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { qtyInPacks, qtyWithUnit } from '../lib/units'
import { PackQty } from './QtyInput'
import { BatchChip, BatchesShown, BatchPanel, OneBatch, useEnterOn } from './BatchPanel'
import { Btn } from './ui'
import { addLot, dropLot, lotGap, lotQtys, lotSaid, nearestExpiry, partsOf, takesBatch, type Lot, type LotPart, type SavedLot } from '../lib/lots'

/** The batches of one line, behind its button (29 Dec). Nothing is drawn for an item without batches, or where nothing comes in. */
export function BatchBoxes({ sku, qty, lot, onChange, testid, id = sku, label = sku }: {
  sku: string; qty: number; lot?: Lot; onChange: (lot: Lot) => void
  /** the form's own start of each box's test id: po gives po-batch-SKU, po-mfg-SKU and po-exp-SKU; the second batch's end in -2 */
  testid: string; id?: string
  /** what a screen reader calls the line */ label?: string
}) {
  const { idx, server } = useApp()
  const [from, setFrom] = useState<HTMLElement | null>(null)
  const it = idx.items.get(sku)
  const { box, onKeyDown } = useEnterOn(() => setFrom(null))
  if (!server || !(qty > 0) || !takesBatch(idx.data, it)) return null
  const now: Lot = lot ?? { batch: '' }, parts = partsOf(now), qtys = lotQtys(now, qty), many = parts.length > 1
  const set = (i: number, p: Partial<LotPart>) => onChange(i === 0 ? { ...now, ...p } : { ...now, more: now.more!.map((x, k) => k === i - 1 ? { ...x, ...p } : x) })
  const held = Math.round(qtys.reduce((s, n) => s + n, 0) * 10000) / 10000
  const gap = lotGap(idx.data, idx.items, [{ sku, qty, lot }]), blank = !many && !parts[0]!.batch?.trim()
  const first = many ? nearestExpiry(parts.map((p, i) => ({ i, expiryDate: p.expiry })).filter(p => p.expiryDate))[0]?.i : undefined
  const said = parts.map((p, i) => p.batch?.trim() ? lotSaid({ batchNo: p.batch.trim(), expiryDate: p.expiry, qty: qtys[i] }, fmtDate, many, it) : '').filter(Boolean).join('; ')
  const close = () => setFrom(null)
  return <div className="bpick">
    <BatchChip state={blank ? 'todo' : gap ? 'bad' : 'done'} enterOpens={!!gap} onClick={setFrom} testid={`${testid}-lot-open-${id}`} label={tf('Batches of {sku}', { sku: label })} detail={[said, gap].filter(Boolean).join('. ')}>
      {blank ? tx('Enter batch') : many ? tf('{n} batches', { n: parts.length }) : <OneBatch no={parts[0]!.batch.trim()} expiry={parts[0]!.expiry} />}</BatchChip>
    {from && <BatchPanel anchor={from} title={tf('Batches of {sku}', { sku })} onClose={close} testid="batch-enter" actions={<Btn variant="primary" onClick={close} data-testid="batch-enter-done">Done</Btn>}>
      <p className="muted small bpick-intro">{it!.name} · {tf('{n} coming in', { n: qtyWithUnit(it, qty) })}</p>
      <div className={many ? 'po-lot po-lots' : 'po-lot'} data-testid={`${testid}-lot-${id}`} ref={box} onKeyDown={onKeyDown}>
        {parts.map((p, i) => {
          const end = i ? `${id}-${i + 1}` : id, of = many ? `${label}, batch ${i + 1}` : label
          const late = it!.hasExpiry && !!p.batch?.trim() && !p.expiry
          return <div key={i} className={it!.hasExpiry ? 'po-lot-part' : 'po-lot-part no-dates'}>
            {many && <div className="po-lot-head"><b>{tf('Batch {n}', { n: i + 1 })}</b>{i === first && <span className="flag flag-amber">{tx('Expires first')}</span>}
              <button type="button" className="icon-btn sm" onClick={() => onChange(dropLot(now, i))} aria-label={tf('Remove batch {n} of {sku}', { n: i + 1, sku: label })} title={tx('Remove')} data-testid={`${testid}-lot-drop-${end}`}><X size={15} /></button></div>}
            <label><span>{tx('Batch no.')} *</span><input value={p.batch ?? ''} placeholder={tx('Batch no.')} aria-label={`Batch for ${of}`} required onChange={e => set(i, { batch: e.target.value })} data-testid={`${testid}-batch-${end}`} /></label>
            {many && <label><span>{tx('Qty')} *</span><PackQty it={it} value={p.qty ?? String(qtys[i])} placeholder={qtys[i]} label={`Quantity for ${of}`} required onChange={qty => set(i, { qty })} testid={`${testid}-lotqty-${end}`} /></label>}
            {it!.hasExpiry && <><label><span>{tx('Made on')}</span><input type="date" value={p.mfg ?? ''} aria-label={`Manufacturing date for ${of}`} title={tx('Made on')} onChange={e => set(i, { mfg: e.target.value })} data-testid={`${testid}-mfg-${end}`} /></label>
              <label><span>{tx('Expiry')} *</span><input type="date" value={p.expiry ?? ''} aria-label={`Expiry for ${of}`} title={tx('Expiry')} required className={late ? 'input-bad' : undefined} onChange={e => set(i, { expiry: e.target.value })} data-testid={`${testid}-exp-${end}`} /></label></>}
            {late && <span className="field-error-msg" data-testid={`${testid}-exp-missing-${end}`}>{tx('Enter the expiry date of the batch.')}</span>}
          </div>
        })}
        <button type="button" className="link small po-lot-add" onClick={() => onChange(addLot(now, qty))} aria-label={tf('Add another batch of {sku}', { sku: label })} data-testid={`${testid}-lot-add-${id}`}><Plus size={14} /> {tx('Add another batch')}</button>
        {many && <span className={held === qty ? 'po-lot-sum' : 'po-lot-sum neg'} role="status" data-testid={`${testid}-lot-sum-${id}`}>{tf('{a} of {b} in batches', { a: qtyInPacks(it, held), b: qtyInPacks(it, qty) })}</span>}
        {!blank && gap && !parts.some(p => p.batch?.trim() && it!.hasExpiry && !p.expiry) && <p className="field-error-msg" role="status" data-testid="batch-enter-gap">{gap}</p>}
      </div>
    </BatchPanel>}
  </div>
}

/** The batches of a posted document's line: one design on receipts, bills, returns and transfers. */
export const LotLines = ({ sku, batches, testid }: { sku: string; batches?: readonly SavedLot[] | null; testid: string }) => <BatchesShown sku={sku} batches={batches} testid={testid} />

/** What is still missing, beside Save. */
export const LotGapNote = ({ gap, testid = 'lot-gap' }: { gap: string; testid?: string }) => gap ? <p className="field-error-msg" role="status" data-testid={testid}>{gap}</p> : null
