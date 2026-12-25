import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { mayDeliverShort, numbered, shortForDelivery } from '../lib/noStock'
import { ShortStockNote } from '../components/ShortStock'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ItemLink } from '../components/ProfileLink'
import { useEffect, useState } from 'react'
import { PackageCheck, Plus, Trash2, Truck } from 'lucide-react'
import { MasterSelect } from '../components/MasterSelect'
import { Btn, Modal, Field } from '../components/ui'
import { QtyInput } from '../components/QtyInput'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtAED, fmtQty, round2 } from '../lib/util'
import { FxAmt } from './Fx'
import { ChargeTypeForm } from '../pages/LandedChargeTypes'
import { landedChargeTypesOnServer, type LandedChargeType } from '../lib/server'

/** One line of the review: what the order has, what is left, and what this receipt or delivery takes. */
export interface ReviewLine {
  /** a delivery: what the store can give this line (held for its order, and free) */
  avail?: number
 
  key: string; sku: string; desc?: string; ordered: number; done: number; left: number; qty: number
  /** the order's cost or price for one unit (AED) */
  price: number
  /** units of an import billed before they arrived: they come in at what was billed (15 Dec 3.1) */
  fromTransit?: number
}

/** A landed cost line typed on the goods receipt (client, 20 Dec): each charge has its own supplier and their invoice. */
export interface ReviewCharge { supplierId: string; supplierInvoiceNo: string; label: string; amount: string; vat: boolean
  /** 21 Dec: the charge type picked from the Landed Cost Charge Types master */
  chargeType?: string }
const CHARGE_NAMES = ['Freight', 'Customs duty', 'Insurance', 'Clearing and handling', 'Port charges', 'Local transport']
/** How the charges spread over the lines (by value or by quantity), the last line taking the rounding, as the server does. */
export function spreadCharges(total: number, basis: number[]): number[] {
  const base = basis.reduce((a, x) => a + x, 0)
  if (!(base > 0) || !(total > 0)) return basis.map(() => 0)
  let left = round2(total)
  return basis.map((b, i) => { if (i === basis.length - 1) return round2(left); const v = round2(total * b / base); left = round2(left - v); return v })
}

/** What the review holds: each line's quantity and changed cost, the supplier's note and the landed costs. */
export interface ReviewResult { qty: Record<string, number>; cost: Record<string, number>; note: string; landed?: { allocateBy: 'value' | 'qty'; charges: ReviewCharge[] } }

/**
 * Client feedback 16 Dec (2.2), built on the client's answer: the goods receipt (and the delivery) no longer posts the
 * moment the button is pressed. A popup over the order, filled from it, shows each line with what was ordered, what came
 * before and what this one takes. Quantities are changed there (less for a part delivery), and Save keeps
 * it as a draft (22 Dec) to submit; with the draft switched off in Process Setup it is posted. The user never leaves the order. On a goods receipt an Admin may also change the cost (2.3, answered
 * 15 Dec 4.9: "Admin with full power"); everyone else sees the order's cost.
 */
export function ReviewPost({ kind, title, intro, lines, costEditable, fx, onClose, onPost, landedOk, initial, from, supplierId }: {
  kind: 'receipt' | 'delivery'; title: string; intro: string; lines: ReviewLine[]
  /** the cost column is an input (an Admin on a goods receipt) */
  costEditable?: boolean
  fx?: { currency: string; rate: number } | null
  onClose: () => void
  onPost: (r: ReviewResult) => Promise<boolean>
  /** a receipt of one order: landed costs (freight, duty…) can go with it, if any */
  landedOk?: boolean
  /** a saved draft opened again: what was typed */
  initial?: ReviewResult
  /** a delivery: the store the goods leave, so a shortage is said before saving */
  from?: string
  /** a receipt: whose tax rate its costs are shown at */
  supplierId?: string
}) {
  const { idx, busy, server } = useApp()
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(lines.map(l => [l.key, initial ? initial.qty[l.key] ?? 0 : l.qty])))
  const [cost, setCost] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(initial?.cost ?? {}).map(([k, v]) => [k, String(v)])))
  const [note, setNote] = useState(initial?.note ?? '')
  const [posting, setPosting] = useState(false)
  // landed costs, if any: none until "Add landed cost" is pressed
  const [charges, setCharges] = useState<ReviewCharge[]>(initial?.landed?.charges ?? [])
  const [spreadBy, setSpreadBy] = useState<'value' | 'qty'>(initial?.landed?.allocateBy ?? 'value')
  // 21 Dec: the charge types master: each type's account (owed on it, no supplier needed) and VAT default
  const [types, setTypes] = useState<{ canEdit: boolean; rows: LandedChargeType[] } | null>(null)
  const [newType, setNewType] = useState<number | null>(null)
  useEffect(() => { if (kind === 'receipt' && landedOk && server) void landedChargeTypesOnServer().then(setTypes).catch(() => setTypes({ canEdit: false, rows: [] })) }, [kind, landedOk, server])
  const typeOf = (x: ReviewCharge) => (x.chargeType ? types?.rows.find(r => r.code === x.chargeType) : undefined)
  const owedOn = (x: ReviewCharge) => typeOf(x)?.payableAccount ?? null
  const pickType = (i: number, code: string) => { const ty = types?.rows.find(r => r.code === code); setCharge(i, ty ? { chargeType: ty.code, label: ty.name, vat: ty.vatDefault } : { chargeType: undefined, label: '' }) }
  const q = (l: ReviewLine) => qty[l.key] ?? l.qty
  const rateFor = useItemRate('buy', supplierId)
  const c = (l: ReviewLine) => cost[l.key] !== undefined && cost[l.key] !== '' ? Number(cost[l.key]) : l.price
  const over = lines.find(l => q(l) > l.left + 1e-9)
  const badCost = lines.find(l => cost[l.key] !== undefined && cost[l.key] !== '' && !(Number(cost[l.key]) >= 0))
  const total = round2(lines.reduce((s, l) => s + q(l) * c(l), 0))
  const any = lines.some(l => q(l) > 0)
  // client list 23 Dec (DN-03, DN-04): a delivery says what the store does not hold before it is saved
  const short = from ? shortForDelivery(lines.filter(l => l.avail != null).map(l => ({ sku: l.sku, qty: q(l), avail: l.avail! })), mayDeliverShort(idx.data, idx.whs.get(from)?.branchId), sku => numbered(idx.items.get(sku))) : []
  const receipt = kind === 'receipt'
  const typed = charges.filter(x => Number(x.amount) > 0)
  const chargeTotal = round2(typed.reduce((a, x) => a + Number(x.amount), 0))
  // a charge with an amount needs its supplier, invoice number and name; the post button says what is missing
  const chargeGap = typed.find(x => !x.label.trim()) ? tx('Choose the charge type of each landed cost.') : typed.find(x => !owedOn(x) && !x.supplierId) ? tx('Choose the supplier of each landed cost.') : typed.find(x => !owedOn(x) && !x.supplierInvoiceNo.trim()) ? tx('Enter the invoice number of each landed cost.')
    : typed.find(x => !x.label.trim()) ? tx('Name each landed cost.') : charges.find(x => x.amount !== '' && !(Number(x.amount) >= 0)) ? tx('A landed cost amount is not a number.') : ''
  const taken = lines.filter(l => q(l) > 0)
  const spread = spreadCharges(chargeTotal, taken.map(l => spreadBy === 'qty' ? q(l) : q(l) * c(l)))
  const setCharge = (i: number, patch: Partial<ReviewCharge>) => setCharges(cs => cs.map((x, j) => j === i ? { ...x, ...patch } : x))
  const post = async () => {
    setPosting(true)
    try {
      const changed = Object.fromEntries(lines.filter(l => cost[l.key] !== undefined && cost[l.key] !== '' && Number(cost[l.key]) !== l.price).map(l => [l.key, Number(cost[l.key])]))
      if (await onPost({ qty: Object.fromEntries(lines.map(l => [l.key, q(l)])), cost: changed, note: note.trim(), ...(typed.length ? { landed: { allocateBy: spreadBy, charges: typed } } : {}) })) onClose()
    } finally { setPosting(false) }
  }
  return <Modal wide title={title} onClose={onClose} testid={receipt ? 'grn-review' : 'dn-review'}
    actions={<><Btn variant="primary" icon={receipt ? <PackageCheck size={16} /> : <Truck size={16} />} disabled={busy || posting || !any || !!over || !!badCost || !!chargeGap || short.some(x => x.stops)} title={chargeGap || undefined} onClick={() => void post()} data-testid="review-post">Save</Btn>
      <Btn onClick={onClose} data-testid="review-back">Cancel</Btn></>}>
    <p className="muted small" data-testid="review-intro">{intro}</p>
    <table data-qcols="4 5 6 7" className="dt dt-stack" data-testid="review-lines">
      <thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Ordered')}</th><th className="num">{tx(receipt ? 'Received before' : 'Delivered before')}</th><th className="num">{tx('Still due')}</th>
        <th className="num">{tx(receipt ? 'Receive now' : 'Deliver now')}</th><th className="num">{tx(receipt ? 'Unit cost' : 'Unit price')}</th>{costEditable && <th className="num">{tx('With tax')}</th>}<th className="num">{tx('Value')}</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.key} data-testid={`review-row-${l.sku}`}>
        <td className="line-item"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span>
          {!!l.fromTransit && q(l) > 0 && <div className="muted small" data-testid={`review-transit-${l.sku}`}>{tf('{n} already billed: they come out of Goods in Transit at the billed cost.', { n: fmtQty(Math.min(q(l), l.fromTransit)) })}</div>}</td><ItemCols sku={l.sku} desc={l.desc} />
        <td className="num">{fmtQty(l.ordered)}</td><td className="num">{fmtQty(l.done)}</td><td className="num"><b>{fmtQty(l.left)}</b></td>
        <td className="num">{l.left > 0 ? <QtyInput it={idx.items.get(l.sku)} max={l.left} value={q(l)} label={tf('{what} quantity for {sku}', { what: tx(receipt ? 'Receive' : 'Deliver'), sku: l.sku })} testid={`review-qty-${l.sku}`} onChange={n => setQty(x => ({ ...x, [l.key]: n }))} /> : <span className="muted">{tx('Done')}</span>}
          {q(l) > l.left + 1e-9 && <div className="neg small" role="status">{tf('Only {n} is still due.', { n: fmtQty(l.left) })}</div>}</td>
        <td className="num">{costEditable && l.left > 0
          ? <><input type="number" className="amt" min={0} step={0.01} value={cost[l.key] ?? ''} placeholder={String(l.price)} onChange={e => setCost(x => ({ ...x, [l.key]: e.target.value }))} aria-label={tf('Unit cost for {sku}', { sku: l.sku })} title={tx('Admin only: the cost these goods come into stock at. The order keeps its own price.')} data-testid={`review-cost-${l.sku}`} /></>
          : <FxAmt aed={l.price} fx={fx} />}</td>{costEditable && <td className="num lc-incl">{l.left > 0 && <WithTax bare sku={l.sku} excl={c(l)} rate={rateFor(l.sku)} onExcl={v => setCost(x => ({ ...x, [l.key]: String(v) }))} testid={`review-cost-tax-${l.sku}`} />}</td>}
        <td className="num" data-line-amount data-testid={`review-value-${l.sku}`}>{fmtAED(round2(q(l) * c(l)))}</td>
      </tr>)}</tbody>
    </table>
    {from && <ShortStockNote short={short} wh={idx.whs.get(from)?.name ?? from} />}
    <div className="totals"><b data-testid="review-total">{tx('Total')} {fmtAED(total)}</b></div>
    {receipt && <div className="form-grid">
      <Field label="Supplier delivery note"><input value={note} maxLength={60} onChange={e => setNote(e.target.value)} placeholder={tx('Optional')} data-testid="review-dn" /></Field>
    </div>}
    {receipt && landedOk && <section className="review-landed" data-testid="review-landed">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}><h3 style={{ margin: 0, fontSize: 15 }}>{tx('Landed costs')} <span className="muted small">{tx('if any: freight, customs duty, clearing… each from its own supplier')}</span></h3>
        <Btn size="sm" icon={<Plus size={14} />} onClick={() => setCharges(cs => { const act = (types?.rows ?? []).filter(r => r.active), ty = act[cs.length]; return [...cs, ty ? { supplierId: '', supplierInvoiceNo: '', label: ty.name, chargeType: ty.code, amount: '', vat: ty.vatDefault } : { supplierId: '', supplierInvoiceNo: '', label: types ? '' : CHARGE_NAMES[cs.length] ?? '', amount: '', vat: false }] })} data-testid="landed-add">{tx('Add landed cost')}</Btn></div>
      {charges.length > 0 && <>
        <table className="dt line-table" data-testid="landed-lines"><thead><tr><th>{tx('Charge')}</th><th>{tx('Charges billed by')}</th><th>{tx('Their invoice no.')}</th><th>{tx('VAT 5%')}</th><th className="num">{tx('Amount (AED)')}</th><th /></tr></thead>
          <tbody>{charges.map((x, i) => <tr key={i} data-testid={`landed-row-${i}`}>
            <td>{types ? <select value={x.chargeType ?? ''} onChange={e => { if (e.target.value === '__new') setNewType(i); else pickType(i, e.target.value) }} aria-label={tx('Charge')} data-testid={`landed-label-${i}`}>
                <option value="">{tx('Choose…')}</option>
                {types.canEdit && <option value="__new">{tx('+ New charge type…')}</option>}
                {types.rows.filter(r => r.active || r.code === x.chargeType).map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select>
              : <input value={x.label} maxLength={80} list="landed-names" onChange={e => setCharge(i, { label: e.target.value })} aria-label={tx('Charge')} data-testid={`landed-label-${i}`} />}</td>
            <td>{owedOn(x) ? <span className="muted small" data-testid={`landed-owed-${i}`}>{tf('Owed on {account}: no supplier bill', { account: `${owedOn(x)} ${idx.data.accounts.find(a => a.code === owedOn(x))?.name ?? ''}` })}</span>
              : <MasterSelect kind="supplier" value={x.supplierId} onChange={v => setCharge(i, { supplierId: v })} testid={`landed-supplier-${i}`}><option value="">{tx('Choose…')}</option>{idx.data.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>}</td>
            <td><input value={x.supplierInvoiceNo} maxLength={60} onChange={e => setCharge(i, { supplierInvoiceNo: e.target.value })} placeholder={owedOn(x) ? tx('Reference, optional') : undefined} aria-label={tx(owedOn(x) ? 'Reference' : 'Their invoice no.')} data-testid={`landed-inv-${i}`} /></td>
            <td><input type="checkbox" checked={x.vat} onChange={e => setCharge(i, { vat: e.target.checked })} aria-label={tf('VAT on {what}', { what: x.label || tx('this charge') })} data-testid={`landed-vat-${i}`} /></td>
            <td className="num"><input type="number" className="amt" min={0} step={0.01} value={x.amount} onChange={e => setCharge(i, { amount: e.target.value })} aria-label={tx('Amount')} data-testid={`landed-amt-${i}`} /></td>
            <td><Btn size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={tx('Remove this charge')} onClick={() => setCharges(cs => cs.filter((_x, j) => j !== i))} data-testid={`landed-remove-${i}`} /></td>
          </tr>)}</tbody></table>
        <datalist id="landed-names">{CHARGE_NAMES.map(n => <option key={n} value={n} />)}</datalist>
        <div className="form-grid"><Field label="Spread the charges by"><select value={spreadBy} onChange={e => setSpreadBy(e.target.value as 'value' | 'qty')} data-testid="landed-spread">
          <option value="value">{tx('Value of each item')}</option><option value="qty">{tx('Quantity of each item')}</option></select></Field></div>
        {chargeTotal > 0 && <table className="dt" data-testid="landed-preview"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Goods')}</th><th className="num">{tx('Landed cost')}</th><th className="num">{tx('Cost per unit after')}</th></tr></thead>
          <tbody>{taken.map((l, i) => <tr key={l.key} data-testid={`landed-preview-${l.sku}`}><td><ItemLink sku={l.sku} /></td><td className="num">{fmtAED(round2(q(l) * c(l)))}</td>
            <td className="num">{fmtAED(spread[i]!)}</td><td className="num">{fmtAED(round2((q(l) * c(l) + spread[i]!) / q(l)))}</td></tr>)}</tbody></table>}
        <p className="muted small" data-testid="landed-note">{chargeGap || tf('{total} of landed costs go into the cost of these goods. Each supplier invoice becomes its own bill, posted with this receipt.', { total: fmtAED(chargeTotal) })}{!chargeGap && typed.some(x => owedOn(x)) ? ` ${tx('A charge owed on an account is posted to that account, with no bill.')}` : ''}</p>
      </>}
      {newType !== null && <ChargeTypeForm onClose={() => setNewType(null)} onSaved={ty => { const at = newType; setNewType(null); setTypes(t => t ? { ...t, rows: [...t.rows, ty] } : t); setCharge(at, { chargeType: ty.code, label: ty.name, vat: ty.vatDefault }) }} />}
    </section>}
    {receipt && costEditable && <p className="muted small" data-testid="review-cost-note">{tx('As Admin you can change the cost a line comes in at. Leave it empty to keep the order\'s cost.')}</p>}
  </Modal>
}
