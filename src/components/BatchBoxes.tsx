/* 27 Dec (client: "tracked by batch, enter batch number and expiry, but couldn't find where to enter"): the batch number, made-on
 * and expiry boxes of a line that brings a batch item into stock. One design on every such form: under the line's quantity, and the
 * form says beside Save what is still to fill in, so a draft is never kept that Submit then refuses. */
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import type { Data, Item } from '../lib/types'

/** The batch a line comes in with: one batch a line. */
export interface Lot { batch: string; mfg?: string; expiry?: string }
/** A line coming into stock, with its batch if one was typed. */
export interface LotLine { sku: string; qty: number; lot?: Lot; /** the document it is on, where several are received together */ on?: string }

/** Whether the server asks for a batch when this item comes in: tracked by batch, with tracking on for the company. */
export const takesBatch = (data: Data, it: Item | undefined): boolean => !!it?.batchTracked && data.company.batchTracking !== false

/** What the lines coming in still need before they can be saved, in words, or '' when nothing is missing. */
export function lotGap(data: Data, items: ReadonlyMap<string, Item>, lines: LotLine[]): string {
  for (const l of lines) {
    const it = items.get(l.sku)
    if (!(l.qty > 0) || !takesBatch(data, it)) continue
    const sku = l.on ? tf('{sku} on {no}', { sku: l.sku, no: l.on }) : l.sku
    const batch = !!l.lot?.batch?.trim(), expiry = !it!.hasExpiry || !!l.lot?.expiry
    if (!batch) return tf(expiry ? '{sku} is tracked by batch: enter its batch number.' : '{sku} is tracked by batch: enter its batch number and expiry date.', { sku })
    if (!expiry) return tf('{sku}: enter the expiry date of its batch.', { sku })
    if (it!.hasExpiry && l.lot!.mfg && l.lot!.expiry! <= l.lot!.mfg) return tf('{sku}: the expiry date must be after the made-on date.', { sku })
  }
  return ''
}

/** The boxes of one line. Nothing is drawn for an item without batches, or where nothing comes in. */
export function BatchBoxes({ sku, qty, lot, onChange, testid, id = sku, label = sku }: {
  sku: string; qty: number; lot?: Lot; onChange: (lot: Lot) => void
  /** the form's own start of each box's test id: po gives po-batch-SKU, po-mfg-SKU and po-exp-SKU */
  testid: string; id?: string
  /** what a screen reader calls the line */ label?: string
}) {
  const { idx, server } = useApp()
  const it = idx.items.get(sku)
  if (!server || !(qty > 0) || !takesBatch(idx.data, it)) return null
  const set = (p: Partial<Lot>) => onChange({ ...(lot ?? { batch: '' }), ...p })
  const late = !!lot?.batch?.trim() && !lot.expiry
  return <div className="po-lot" data-testid={`${testid}-lot-${id}`}>
    <label><span>{tx('Batch no.')} *</span><input value={lot?.batch ?? ''} placeholder={tx('Batch no.')} aria-label={`Batch for ${label}`} required onChange={e => set({ batch: e.target.value })} data-testid={`${testid}-batch-${id}`} /></label>
    {it!.hasExpiry && <><label><span>{tx('Made on')}</span><input type="date" value={lot?.mfg ?? ''} aria-label={`Manufacturing date for ${label}`} title={tx('Made on')} onChange={e => set({ mfg: e.target.value })} data-testid={`${testid}-mfg-${id}`} /></label>
      <label><span>{tx('Expiry')} *</span><input type="date" value={lot?.expiry ?? ''} aria-label={`Expiry for ${label}`} title={tx('Expiry')} required className={late ? 'input-bad' : undefined} onChange={e => set({ expiry: e.target.value })} data-testid={`${testid}-exp-${id}`} /></label>
      {late && <span className="field-error-msg" data-testid={`${testid}-exp-missing-${id}`}>{tx('Enter the expiry date of the batch.')}</span>}</>}
  </div>
}

/** What is still missing, beside Save. */
export const LotGapNote = ({ gap, testid = 'lot-gap' }: { gap: string; testid?: string }) => gap ? <p className="field-error-msg" role="status" data-testid={testid}>{gap}</p> : null

/** "Batch B-1 · expires 12 Jan 2027", for a saved draft's lines. */
export const lotSaid = (b: { batchNo?: string; expiryDate?: string | null }, day: (d: string) => string) =>
  b.batchNo ? b.expiryDate ? tf('Batch {no}, expires {date}', { no: b.batchNo, date: day(b.expiryDate) }) : tf('Batch {no}', { no: b.batchNo }) : ''
