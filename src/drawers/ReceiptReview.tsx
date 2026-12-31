import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { mayDeliverShort, numbered, shortForDelivery } from '../lib/noStock'
import { ShortStockNote } from '../components/ShortStock'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ItemLink } from '../components/ProfileLink'
import { useState, type ReactNode } from 'react'
import { PackageCheck, Truck } from 'lucide-react'
import { Actions } from './common'
import { Btn, Drawer, Modal, Field, Section } from '../components/ui'
import { QtyInput } from '../components/QtyInput'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtAED, fmtQty, round2, round4 } from '../lib/util'
import { FxAmt } from './Fx'
import { useAdvancePick, type AdvanceForm } from './AdvancePick'
import { useSalePay, type SalePayForm } from './SalePay'
import type { SaleTerms } from '../lib/server'
import type { AdvanceUse } from '../lib/server'
import { BatchBoxes, LotGapNote } from '../components/BatchBoxes'
import { lotGap, takesBatch, type Lot } from '../lib/lots'
import { BatchPick } from '../components/BatchPick'
import { Packs } from '../components/Packs'
import { fitPick, type OutBatch } from '../lib/batchPick'
import { useLandedCharges, type LandedOn, type LandedValue } from './LandedCharges'

/** One line of the review: what the order has, what is left, and what this receipt or delivery takes. */
export interface ReviewLine {
  /** a delivery: what the store can give this line (held for its order, and free) */
  avail?: number
 
  key: string; sku: string; desc?: string; ordered: number; done: number; left: number; qty: number
  /** the order's cost or price for one unit (AED) */
  price: number
  /** a delivery: the batches chosen on its order or invoice, still to go out (27 Dec) */
  batches?: OutBatch[]
  /** units of an import billed before they arrived: they come in at what was billed (15 Dec 3.1) */
  fromTransit?: number
}

/** What the review holds: each line's quantity and changed cost, the supplier's note and the landed costs. */
/** `sale`: a delivery with its invoice, the sale type and payment as they were typed; `terms` is what is posted (31 Dec). */
export interface ReviewResult { sale?: SalePayForm; terms?: SaleTerms; qty: Record<string, number>; cost: Record<string, number>; note: string; landed?: LandedValue
  /** a delivery with its invoice: the customer's advances used on it (26 Dec) */ advances?: AdvanceUse[]; adv?: AdvanceForm
  /** a delivery: the batches each line goes out from, where they are chosen (27 Dec) */ batches?: Record<string, OutBatch[]> }

/**
 * Client feedback 16 Dec (2.2), built on the client's answer: the goods receipt (and the delivery) no longer posts the
 * moment the button is pressed. A popup over the order, filled from it, shows each line with what was ordered, what came
 * before and what this one takes. Quantities are changed there (less for a part delivery), and Save keeps
 * it as a draft (22 Dec) to submit; with the draft switched off in Process Setup it is posted. The user never leaves the order. On a goods receipt an Admin may also change the cost (2.3, answered
 * 15 Dec 4.9: "Admin with full power"); everyone else sees the order's cost.
 */
export function ReviewPost({ kind, title, intro, lines, costEditable, fx, onClose, onPost, landedOk, initial, from, supplierId, extra, invoice, lots, onLot, extraLots, onExtraLot, page, extraLines, store }: {
  /** opened with Edit (27 Dec, client: "I want it on the full screen"): the form is the whole screen, as every other receipt's, not a popup over the order */
  page?: boolean
  /** with page: the editor of the items that came beside the order's */
  extraLines?: ReactNode
  /** a delivery: the store the batches are chosen in */
  store?: string
  /** a receipt (27 Dec): the batch each item comes in with, by SKU, shared with the order's own boxes behind the popup */
  lots?: Record<string, Lot>; onLot?: (sku: string, lot: Lot) => void
  /** a receipt: the batches of the items that came with the order's goods */
  extraLots?: { sku: string; qty: number; lot?: Lot }[]; onExtraLot?: (sku: string, lot: Lot) => void
  kind: 'receipt' | 'delivery'; title: string; intro: string; lines: ReviewLine[]
  /** the cost column is an input (an Admin on a goods receipt) */
  costEditable?: boolean
  fx?: { currency: string; rate: number } | null
  onClose: () => void
  onPost: (r: ReviewResult) => Promise<boolean>
  /** a receipt: landed costs (freight, duty…) can go with it, if any */
  landedOk?: boolean
  /** a saved draft opened again: what was typed */
  initial?: ReviewResult
  /** a delivery: the store the goods leave, so a shortage is said before saving */
  from?: string
  /** a receipt: whose tax rate its costs are shown at */
  supplierId?: string
  /** a receipt: items that came with the order's goods, typed on the screen behind; they take their share of landed costs too */
  extra?: LandedOn[]
  /** a delivery with its invoice: who it is for, and the invoice total for the quantities on the form */
  invoice?: { customerId: string; soId: string; branchId: string; date: string; total: (qty: Record<string, number>) => number }
}) {
  const { idx, busy } = useApp()
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(lines.map(l => [l.key, initial ? initial.qty[l.key] ?? 0 : l.qty])))
  const [cost, setCost] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial?.cost ?? {}).map(([k, v]) => [k, String(v)])))
  const [note, setNote] = useState(initial?.note ?? '')
  const [picks, setPicks] = useState<Record<string, OutBatch[] | undefined>>(initial?.batches ?? {})
  const [posting, setPosting] = useState(false)
  const q = (l: ReviewLine) => qty[l.key] ?? l.qty
  const pickOn = (l: ReviewLine) => fitPick(picks[l.key] ?? l.batches, q(l), store)
  const rateFor = useItemRate('buy', supplierId)
  const c = (l: ReviewLine) => cost[l.key] !== undefined && cost[l.key] !== '' ? Number(cost[l.key]) : l.price
  const over = lines.find(l => q(l) > l.left + 1e-9)
  const badCost = lines.find(l => cost[l.key] !== undefined && cost[l.key] !== '' && !(Number(cost[l.key]) >= 0))
  const total = round2(lines.reduce((s, l) => s + q(l) * c(l), 0))
  const any = lines.some(l => q(l) > 0)
  // client list 23 Dec (DN-03, DN-04): a delivery says what the store does not hold before it is saved
  const short = from ? shortForDelivery(lines.filter(l => l.avail != null).map(l => ({ sku: l.sku, qty: q(l), avail: l.avail! })), mayDeliverShort(idx.data, idx.whs.get(from)?.branchId), sku => numbered(idx.items.get(sku))) : []
  const receipt = kind === 'receipt'
  // 27 Dec: an item tracked by batch says here which batch came, before a draft is kept that Submit would refuse
  const batches = receipt && !!onLot
  const gap = batches ? lotGap(idx.data, idx.items, [...lines.map(l => ({ sku: l.sku, qty: l.left > 0 ? q(l) : 0, lot: lots?.[l.sku] })), ...(extraLots ?? [])]) : ''
  const alsoBatches = (page ? [] : extraLots ?? []).filter(l => batches && l.qty > 0 && takesBatch(idx.data, idx.items.get(l.sku)))
  // landed costs, if any: none until "Add landed cost" is pressed (26 Dec: the same block on every goods receipt)
  const landed = useLandedCharges({ on: receipt && !!landedOk, initial: initial?.landed, lines: [...lines.map(l => ({ key: l.key, sku: l.sku, qty: q(l), cost: c(l) })), ...(extra ?? [])] })
  const adv = useAdvancePick({ on: !!invoice, customerId: invoice?.customerId ?? '', soIds: invoice ? [invoice.soId] : [], branchId: invoice?.branchId ?? '', date: invoice?.date ?? '', total: invoice?.total(Object.fromEntries(lines.map(l => [l.key, q(l)]))) ?? 0, initial: initial?.adv })
  const sale = useSalePay({ on: !!invoice, withType: true, total: round2((invoice?.total(Object.fromEntries(lines.map(l => [l.key, q(l)]))) ?? 0) - adv.used), foreign: !!fx, initial: initial?.sale })
  const post = async () => {
    setPosting(true)
    try {
      const changed = Object.fromEntries(lines.filter(l => cost[l.key] !== undefined && cost[l.key] !== '' && Number(cost[l.key]) !== l.price).map(l => [l.key, Number(cost[l.key])]))
      if (await onPost({ qty: Object.fromEntries(lines.map(l => [l.key, q(l)])), cost: changed, note: note.trim(), ...(store && lines.some(l => pickOn(l).length) ? { batches: Object.fromEntries(lines.filter(l => pickOn(l).length).map(l => [l.key, pickOn(l)])) } : {}), ...(landed.value ? { landed: landed.value } : {}), ...(invoice ? { advances: adv.body, adv: adv.form, sale: sale.form, terms: { saleType: sale.saleType, payment: sale.body } } : {}) })) onClose()
    } finally { setPosting(false) }
  }
  const also = page ? round2((extra ?? []).reduce((s, l) => s + l.qty * l.cost, 0)) : 0
  const actions = <><Btn variant="primary" icon={receipt ? <PackageCheck size={16} /> : <Truck size={16} />} disabled={busy || posting || !any || !!over || !!badCost || !!landed.gap || !!adv.gap || !!sale.gap || !!gap || short.some(x => x.stops)} title={landed.gap || adv.gap || sale.gap || gap || undefined} onClick={() => void post()} data-testid="review-post">Save</Btn>
      <Btn onClick={onClose} data-testid="review-back">Cancel</Btn></>
  const table = <table data-qcols="4 5 6 7" className="dt dt-stack" data-testid="review-lines">
      <thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Ordered')}</th><th className="num">{tx(receipt ? 'Received before' : 'Delivered before')}</th><th className="num">{tx('Still due')}</th>
        <th className="num">{tx(receipt ? 'Receive now' : 'Deliver now')}</th><th className="num">{tx(receipt ? 'Unit cost' : 'Unit price')}</th>{costEditable && <th className="num">{tx('With tax')}</th>}<th className="num">{tx('Value')}</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.key} data-testid={`review-row-${l.sku}`}>
        <td className="line-item"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span>
          {!!l.fromTransit && q(l) > 0 && <div className="muted small" data-testid={`review-transit-${l.sku}`}>{tf('{n} already billed: they come out of Goods in Transit at the billed cost.', { n: fmtQty(Math.min(q(l), l.fromTransit)) })}</div>}</td><ItemCols sku={l.sku} desc={l.desc} />
        <td className="num"><span>{fmtQty(l.ordered)}<Packs sku={l.sku} qty={l.ordered} /></span></td><td className="num">{fmtQty(l.done)}</td><td className="num"><span><b>{fmtQty(l.left)}</b><Packs sku={l.sku} qty={l.left} /></span></td>
        <td className="num">{l.left > 0 ? <QtyInput it={idx.items.get(l.sku)} max={l.left} value={q(l)} label={tf('{what} quantity for {sku}', { what: tx(receipt ? 'Receive' : 'Deliver'), sku: l.sku })} testid={`review-qty-${l.sku}`} onChange={n => setQty(x => ({ ...x, [l.key]: n }))} /> : <span className="muted">{tx('Done')}</span>}
          {q(l) > l.left + 1e-9 && <div className="neg small" role="status">{tf('Only {n} is still due.', { n: fmtQty(l.left) })}</div>}
          {batches && l.left > 0 && <BatchBoxes sku={l.sku} qty={q(l)} lot={lots?.[l.sku]} onChange={lot => onLot!(l.sku, lot)} testid="review" />}
          {store && l.left > 0 && <BatchPick sku={l.sku} qty={Math.min(q(l), l.left)} wh={store} pick={pickOn(l)} onPick={p => setPicks(x => ({ ...x, [l.key]: p }))} testid="review" explicit />}</td>
        <td className="num">{costEditable && l.left > 0
          ? <><input type="number" className="amt" min={0} step={0.01} value={cost[l.key] ?? ''} placeholder={String(round4(l.price))} onChange={e => setCost(x => ({ ...x, [l.key]: e.target.value }))} aria-label={tf('Unit cost for {sku}', { sku: l.sku })} title={tx('Admin only: the cost these goods come into stock at. The order keeps its own price.')} data-testid={`review-cost-${l.sku}`} /></>
          : <FxAmt aed={l.price} fx={fx} />}</td>{costEditable && <td className="num lc-incl">{l.left > 0 && <WithTax bare sku={l.sku} excl={c(l)} rate={rateFor(l.sku)} onExcl={v => setCost(x => ({ ...x, [l.key]: String(v) }))} testid={`review-cost-tax-${l.sku}`} />}</td>}
        <td className="num" data-line-amount data-testid={`review-value-${l.sku}`}>{fmtAED(round2(q(l) * c(l)))}</td>
      </tr>)}</tbody>
    </table>
  const rest = <>
    {alsoBatches.length > 0 && <div data-testid="review-extra-lots"><p className="small" style={{ margin: '10px 0 4px' }}><b>{tx('Also delivered: items not on the order')}</b></p><table className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Receive now')}</th></tr></thead>
      <tbody>{alsoBatches.map(l => <tr key={l.sku}><td className="line-item"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td>
        <td className="num">{fmtQty(l.qty)}<BatchBoxes sku={l.sku} qty={l.qty} lot={l.lot} onChange={lot => onExtraLot!(l.sku, lot)} testid="review-extra" /></td></tr>)}</tbody></table></div>}
    {from && <ShortStockNote short={short} wh={idx.whs.get(from)?.name ?? from} />}
    <div className="totals"><b data-testid="review-total">{tx('Total')} {fmtAED(round2(total + also))}</b></div>
    <LotGapNote gap={gap} testid="review-lot-gap" />
    {adv.section}
    {sale.section}
    {receipt && <div className="form-grid">
      <Field label="Supplier delivery note"><input value={note} maxLength={60} onChange={e => setNote(e.target.value)} placeholder={tx('Optional')} data-testid="review-dn" /></Field>
    </div>}
    {receipt && landedOk && landed.section()}
    {receipt && costEditable && <p className="muted small" data-testid="review-cost-note">{tx('As Admin you can change the cost a line comes in at. Leave it empty to keep the order\'s cost.')}</p>}
  </>
  const testid = receipt ? 'grn-review' : 'dn-review', said = <p className="muted small" data-testid="review-intro">{intro}</p>
  return page
    ? <Drawer wide formFoot title={title} subtitle={intro} footer={<Actions>{actions}</Actions>}><div data-testid={testid}>
      <Section title={receipt ? 'Items received' : 'Goods going out'}>{table}</Section>
      {extraLines && <Section title="Also delivered: items not on the order">{extraLines}</Section>}
      {rest}</div></Drawer>
    : <Modal entry wide title={title} onClose={onClose} testid={testid} actions={actions}>{said}{table}{rest}</Modal>
}
