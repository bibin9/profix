// Landed costs on a goods receipt (client, 20 Dec; 26 Dec on every receipt): freight, customs duty and clearing typed while
// receiving, each from its own supplier, and what every item takes of them. One block for the receipt of one order, of
// several orders together, and without an order.
import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { MasterSelect } from '../components/MasterSelect'
import { ItemLink } from '../components/ProfileLink'
import { Btn, Field } from '../components/ui'
import { useMedia } from '../Shell'
import { useApp } from '../lib/store'
import { t as tx, tf } from '../lib/i18n'
import { fmtAED, round2 } from '../lib/util'
import { ChargeTypeForm } from '../pages/LandedChargeTypes'
import { landedChargeTypesOnServer, type LandedChargeType } from '../lib/server'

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

/** The charges typed and how they spread, as a draft keeps them and the server takes them. */
export interface LandedValue { allocateBy: 'value' | 'qty'; charges: ReviewCharge[] }
/** A line of the receipt the charges can go onto: what comes in now, at which cost a unit. */
export interface LandedOn { key: string; sku: string; qty: number; cost: number }

export function useLandedCharges({ on, initial, lines }: { on: boolean; initial?: LandedValue; lines: LandedOn[] }) {
  const { idx, server } = useApp()
  const phone = useMedia('(max-width: 760px)')
  const [charges, setCharges] = useState<ReviewCharge[]>(initial?.charges ?? [])
  const [spreadBy, setSpreadBy] = useState<'value' | 'qty'>(initial?.allocateBy ?? 'value')
  // 21 Dec: the charge types master: each type's account (owed on it, no supplier needed) and VAT default
  const [types, setTypes] = useState<{ canEdit: boolean; rows: LandedChargeType[] } | null>(null)
  const [newType, setNewType] = useState<number | null>(null)
  useEffect(() => { if (on && server) void landedChargeTypesOnServer().then(setTypes).catch(() => setTypes({ canEdit: false, rows: [] })) }, [on, server])
  const setCharge = (i: number, patch: Partial<ReviewCharge>) => setCharges(cs => cs.map((x, j) => j === i ? { ...x, ...patch } : x))
  const typeOf = (x: ReviewCharge) => (x.chargeType ? types?.rows.find(r => r.code === x.chargeType) : undefined)
  const owedOn = (x: ReviewCharge) => typeOf(x)?.payableAccount ?? null
  const pickType = (i: number, code: string) => { const ty = types?.rows.find(r => r.code === code); setCharge(i, ty ? { chargeType: ty.code, label: ty.name, vat: ty.vatDefault } : { chargeType: undefined, label: '' }) }
  const typed = on ? charges.filter(x => Number(x.amount) > 0) : []
  const chargeTotal = round2(typed.reduce((a, x) => a + Number(x.amount), 0))
  // services and non-stock items go straight to cost: the charges go onto the stock items only, as the server spreads them
  const taken = lines.filter(l => l.qty > 0 && !idx.items.get(l.sku)?.kind)
  // a charge with an amount needs its supplier, invoice number and name; the Save button says what is missing
  const chargeGap = !on ? '' : typed.find(x => !x.label.trim()) ? tx('Choose the charge type of each landed cost.') : typed.find(x => !owedOn(x) && !x.supplierId) ? tx('Choose the supplier of each landed cost.') : typed.find(x => !owedOn(x) && !x.supplierInvoiceNo.trim()) ? tx('Enter the invoice number of each landed cost.')
    : charges.find(x => x.amount !== '' && !(Number(x.amount) >= 0)) ? tx('A landed cost amount is not a number.')
      : typed.length && lines.some(l => l.qty > 0) && !taken.length ? tx('Landed costs go into the cost of stock items, and this receipt has none.') : ''
  const spread = spreadCharges(chargeTotal, taken.map(l => spreadBy === 'qty' ? l.qty : l.qty * l.cost))
  const shares = new Map(taken.map((l, i) => [l.key, spread[i]!]))
  /** what one line takes of the charges */
  const share = (key: string) => shares.get(key) ?? 0
  const value: LandedValue | undefined = typed.length ? { allocateBy: spreadBy, charges: typed } : undefined
  /** The block on the form. Where the form's own table shows each line's share, the table of shares is left out. */
  const section = (preview = true) => <section className="review-landed" data-testid="review-landed">
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}><h3 style={{ margin: 0, fontSize: 15 }}>{tx('Landed costs')} <span className="muted small">{tx('if any: freight, customs duty, clearing… each from its own supplier')}</span></h3>
      <Btn size="sm" icon={<Plus size={14} />} onClick={() => setCharges(cs => { const act = (types?.rows ?? []).filter(r => r.active), ty = act[cs.length]; return [...cs, ty ? { supplierId: '', supplierInvoiceNo: '', label: ty.name, chargeType: ty.code, amount: '', vat: ty.vatDefault } : { supplierId: '', supplierInvoiceNo: '', label: types ? '' : CHARGE_NAMES[cs.length] ?? '', amount: '', vat: false }] })} data-testid="landed-add">{tx('Add landed cost')}</Btn></div>
    {charges.length > 0 && <>
      <table className={phone ? 'dt line-table line-cards landed-lines' : 'dt line-table landed-lines'} data-testid="landed-lines"><thead><tr><th>{tx('Charge')}</th><th>{tx('Charges billed by')}</th><th>{tx('Their invoice no.')}</th><th>{tx('VAT 5%')}</th><th className="num">{tx('Amount (AED)')}</th><th /></tr></thead>
        <tbody>{charges.map((x, i) => <tr key={i} data-testid={`landed-row-${i}`}>
          <td className="lc-item">{types ? <select value={x.chargeType ?? ''} onChange={e => { if (e.target.value === '__new') setNewType(i); else pickType(i, e.target.value) }} aria-label={tx('Charge')} data-testid={`landed-label-${i}`}>
              <option value="">{tx('Choose…')}</option>
              {types.canEdit && <option value="__new">{tx('+ New charge type…')}</option>}
              {types.rows.filter(r => r.active || r.code === x.chargeType).map(r => <option key={r.code} value={r.code}>{r.name}</option>)}</select>
            : <input value={x.label} maxLength={80} list="landed-names" onChange={e => setCharge(i, { label: e.target.value })} aria-label={tx('Charge')} data-testid={`landed-label-${i}`} />}</td>
          <td className="lc-info" data-label={tx('Charges billed by')}>{owedOn(x) ? <span className="muted small" data-testid={`landed-owed-${i}`}>{tf('Owed on {account}: no supplier bill', { account: `${owedOn(x)} ${idx.data.accounts.find(a => a.code === owedOn(x))?.name ?? ''}` })}</span>
            : <MasterSelect kind="supplier" value={x.supplierId} onChange={v => setCharge(i, { supplierId: v })} testid={`landed-supplier-${i}`}><option value="">{tx('Choose…')}</option>{idx.data.suppliers.filter(s => !s.internal).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>}</td>
          <td data-label={tx('Their invoice no.')}><input value={x.supplierInvoiceNo} maxLength={60} onChange={e => setCharge(i, { supplierInvoiceNo: e.target.value })} placeholder={owedOn(x) ? tx('Reference, optional') : undefined} aria-label={tx(owedOn(x) ? 'Reference' : 'Their invoice no.')} data-testid={`landed-inv-${i}`} /></td>
          <td className="lc-vat" data-label={tx('VAT 5%')}><input type="checkbox" checked={x.vat} onChange={e => setCharge(i, { vat: e.target.checked })} aria-label={tf('VAT on {what}', { what: x.label || tx('this charge') })} data-testid={`landed-vat-${i}`} /></td>
          <td className="num" data-label={tx('Amount (AED)')}><input type="number" className="amt" min={0} step={0.01} value={x.amount} onChange={e => setCharge(i, { amount: e.target.value })} aria-label={tx('Amount')} data-testid={`landed-amt-${i}`} /></td>
          <td className="lc-remove"><Btn size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label={tx('Remove this charge')} onClick={() => setCharges(cs => cs.filter((_x, j) => j !== i))} data-testid={`landed-remove-${i}`} /></td>
        </tr>)}</tbody></table>
      <datalist id="landed-names">{CHARGE_NAMES.map(n => <option key={n} value={n} />)}</datalist>
      <div className="form-grid"><Field label="Spread the charges by"><select value={spreadBy} onChange={e => setSpreadBy(e.target.value as 'value' | 'qty')} data-testid="landed-spread">
        <option value="value">{tx('Value of each item')}</option><option value="qty">{tx('Quantity of each item')}</option></select></Field></div>
      {preview && chargeTotal > 0 && taken.length > 0 && <table className="dt dt-stack" data-testid="landed-preview"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Goods')}</th><th className="num">{tx('Landed cost')}</th><th className="num">{tx('Cost per unit after')}</th></tr></thead>
        <tbody>{taken.map(l => <tr key={l.key} data-testid={`landed-preview-${l.sku}`}><td><ItemLink sku={l.sku} /></td><td data-stack-label={tx('Goods')} className="num">{fmtAED(round2(l.qty * l.cost))}</td>
          <td data-stack-label={tx('Landed cost')} className="num">{fmtAED(share(l.key))}</td><td data-stack-label={tx('Cost per unit after')} className="num">{fmtAED(round2((l.qty * l.cost + share(l.key)) / l.qty))}</td></tr>)}</tbody></table>}
      <p className="muted small" data-testid="landed-note">{chargeGap || tf('{total} of landed costs go into the cost of these goods. Each supplier invoice becomes its own bill, posted with this receipt.', { total: fmtAED(chargeTotal) })}{!chargeGap && typed.some(x => owedOn(x)) ? ` ${tx('A charge owed on an account is posted to that account, with no bill.')}` : ''}</p>
    </>}
    {newType !== null && <ChargeTypeForm onClose={() => setNewType(null)} onSaved={ty => { const at = newType; setNewType(null); setTypes(t => t ? { ...t, rows: [...t.rows, ty] } : t); setCharge(at, { chargeType: ty.code, label: ty.name, vat: ty.vatDefault }) }} />}
  </section>
  return { value, total: chargeTotal, gap: chargeGap, share, section }
}
