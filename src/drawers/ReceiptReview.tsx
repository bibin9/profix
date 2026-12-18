import { ItemLink } from '../components/ProfileLink'
import { useState } from 'react'
import { PackageCheck, Truck } from 'lucide-react'
import { Btn, Modal, Field } from '../components/ui'
import { QtyInput } from '../components/QtyInput'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtAED, fmtQty, round2 } from '../lib/util'
import { FxAmt } from './Fx'

/** One line of the review: what the order has, what is left, and what this receipt or delivery takes. */
export interface ReviewLine {
  key: string; sku: string; ordered: number; done: number; left: number; qty: number
  /** the order's cost or price for one unit (AED) */
  price: number
  /** units of an import billed before they arrived: they come in at what was billed (15 Dec 3.1) */
  fromTransit?: number
}

/**
 * Client feedback 16 Dec (2.2), built on the client's answer: the goods receipt (and the delivery) no longer posts the
 * moment the button is pressed. A popup over the order, filled from it, shows each line with what was ordered, what came
 * before and what this one takes. Quantities are changed there (less for a part delivery), and the document is posted
 * from the popup; the user never leaves the order. On a goods receipt an Admin may also change the cost (2.3, answered
 * 15 Dec 4.9: "Admin with full power"); everyone else sees the order's cost.
 */
export function ReviewPost({ kind, title, intro, lines, costEditable, fx, onClose, onPost }: {
  kind: 'receipt' | 'delivery'; title: string; intro: string; lines: ReviewLine[]
  /** the cost column is an input (an Admin on a goods receipt) */
  costEditable?: boolean
  fx?: { currency: string; rate: number } | null
  onClose: () => void
  onPost: (r: { qty: Record<string, number>; cost: Record<string, number>; note: string }) => Promise<boolean>
}) {
  const { idx, busy } = useApp()
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(lines.map(l => [l.key, l.qty])))
  const [cost, setCost] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [posting, setPosting] = useState(false)
  const q = (l: ReviewLine) => qty[l.key] ?? l.qty
  const c = (l: ReviewLine) => cost[l.key] !== undefined && cost[l.key] !== '' ? Number(cost[l.key]) : l.price
  const over = lines.find(l => q(l) > l.left + 1e-9)
  const badCost = lines.find(l => cost[l.key] !== undefined && cost[l.key] !== '' && !(Number(cost[l.key]) >= 0))
  const total = round2(lines.reduce((s, l) => s + q(l) * c(l), 0))
  const any = lines.some(l => q(l) > 0)
  const receipt = kind === 'receipt'
  const post = async () => {
    setPosting(true)
    try {
      const changed = Object.fromEntries(lines.filter(l => cost[l.key] !== undefined && cost[l.key] !== '' && Number(cost[l.key]) !== l.price).map(l => [l.key, Number(cost[l.key])]))
      if (await onPost({ qty: Object.fromEntries(lines.map(l => [l.key, q(l)])), cost: changed, note: note.trim() })) onClose()
    } finally { setPosting(false) }
  }
  return <Modal wide title={title} onClose={onClose} testid={receipt ? 'grn-review' : 'dn-review'}
    actions={<><Btn variant="primary" icon={receipt ? <PackageCheck size={16} /> : <Truck size={16} />} disabled={busy || posting || !any || !!over || !!badCost} onClick={() => void post()} data-testid="review-post">{receipt ? 'Post goods receipt' : 'Post delivery note'}</Btn>
      <Btn onClick={onClose} data-testid="review-back">Cancel</Btn></>}>
    <p className="muted small" data-testid="review-intro">{intro}</p>
    <table data-qcols="2 3 4 5" className="dt dt-stack" data-testid="review-lines">
      <thead><tr><th>{tx('Item')}</th><th className="num">{tx('Ordered')}</th><th className="num">{tx(receipt ? 'Received before' : 'Delivered before')}</th><th className="num">{tx('Still due')}</th>
        <th className="num">{tx(receipt ? 'Receive now' : 'Deliver now')}</th><th className="num">{tx(receipt ? 'Unit cost' : 'Unit price')}</th><th className="num">{tx('Value')}</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.key} data-testid={`review-row-${l.sku}`}>
        <td className="line-item"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span>
          {!!l.fromTransit && q(l) > 0 && <div className="muted small" data-testid={`review-transit-${l.sku}`}>{tf('{n} already billed: they come out of Goods in Transit at the billed cost.', { n: fmtQty(Math.min(q(l), l.fromTransit)) })}</div>}</td>
        <td className="num">{fmtQty(l.ordered)}</td><td className="num">{fmtQty(l.done)}</td><td className="num"><b>{fmtQty(l.left)}</b></td>
        <td className="num">{l.left > 0 ? <QtyInput it={idx.items.get(l.sku)} max={l.left} value={q(l)} label={tf('{what} quantity for {sku}', { what: tx(receipt ? 'Receive' : 'Deliver'), sku: l.sku })} testid={`review-qty-${l.sku}`} onChange={n => setQty(x => ({ ...x, [l.key]: n }))} /> : <span className="muted">{tx('Done')}</span>}
          {q(l) > l.left + 1e-9 && <div className="neg small" role="status">{tf('Only {n} is still due.', { n: fmtQty(l.left) })}</div>}</td>
        <td className="num">{costEditable && l.left > 0
          ? <input type="number" className="amt" min={0} step={0.01} value={cost[l.key] ?? ''} placeholder={String(l.price)} onChange={e => setCost(x => ({ ...x, [l.key]: e.target.value }))} aria-label={tf('Unit cost for {sku}', { sku: l.sku })} title={tx('Admin only: the cost these goods come into stock at. The order keeps its own price.')} data-testid={`review-cost-${l.sku}`} />
          : <FxAmt aed={l.price} fx={fx} />}</td>
        <td className="num" data-line-amount data-testid={`review-value-${l.sku}`}>{fmtAED(round2(q(l) * c(l)))}</td>
      </tr>)}</tbody>
    </table>
    <div className="totals"><b data-testid="review-total">{tx('Total')} {fmtAED(total)}</b></div>
    {receipt && <div className="form-grid">
      <Field label="Supplier delivery note"><input value={note} maxLength={60} onChange={e => setNote(e.target.value)} placeholder={tx('Optional')} data-testid="review-dn" /></Field>
    </div>}
    {receipt && costEditable && <p className="muted small" data-testid="review-cost-note">{tx('As Admin you can change the cost a line comes in at. Leave it empty to keep the order\'s cost.')}</p>}
  </Modal>
}
