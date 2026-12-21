import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Section } from './ui'
import { MasterSelect } from './MasterSelect'
import { Btn } from '../drawers/common'
import { customerRateOnServer, removeCustomerRateOnServer } from '../lib/server'
import { fmtAED, fmtDate } from '../lib/util'
import { t as tx } from '../lib/i18n'

/**
 * Special rates on the customer record (21 Dec, stationery checklist 2.2): a price for this customer and one item, which
 * fills their quotation, order and invoice lines ahead of their price list and the item's selling price. Sales staff who
 * price documents add, change or remove them here, without leaving the customer; others only see them.
 */
export function CustomerRatesSection({ id }: { id: string }) {
  const { idx, can, serverAct, busy } = useApp()
  const d = idx.data
  const c = d.customers.find(x => x.id === id)
  const rates = (d.customerRates ?? []).filter(r => r.customerId === id).sort((a, b) => a.sku.localeCompare(b.sku))
  const edit = can('sales', 'create')
  const [sku, setSku] = useState('')
  const [price, setPrice] = useState('')
  const list = c?.priceListId ? d.priceLists?.find(p => p.id === c.priceListId) : undefined
  const usual = (s: string) => list?.prices[s] ?? idx.items.get(s)?.price ?? 0
  const pickable = d.items.filter(i => !i.hasVariants && !i.inactive)
  const save = async () => {
    const v = Number(price)
    if (!sku || !(v > 0)) return
    const r = await serverAct(() => customerRateOnServer(id, sku, v), `${tx('Special rate saved')}: ${sku} ${fmtAED(v)}.`)
    if (r) { setSku(''); setPrice('') }
  }
  const pick = (s: string) => { setSku(s); const cur = rates.find(r => r.sku === s); setPrice(s ? String(cur?.price ?? usual(s)) : '') }
  return (
    <Section title={`${tx('Special rates')} (${rates.length})`}>
      <p className="small muted">{tx('A special rate fills this customer\'s quotation, order and invoice lines ahead of their price list')} ({list ? list.name : tx('Standard selling')}). {tx('It can still be changed on the line.')}</p>
      {rates.length ? <table className="dt" data-testid="cr-table"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Special rate')}</th><th className="num">{list ? list.name : tx('Standard selling')}</th><th>{tx('Changed')}</th>{edit && <th aria-label={tx('Remove')} />}</tr></thead>
        <tbody>{rates.map(r => <tr key={r.sku} data-testid={`cr-row-${r.sku}`}>
          <td><b>{r.sku}</b> <span className="muted">{idx.items.get(r.sku)?.name}</span></td>
          <td className="num"><b>{fmtAED(r.price)}</b></td>
          <td className="num muted">{fmtAED(usual(r.sku))}</td>
          <td className="small muted">{r.updatedAt ? fmtDate(String(r.updatedAt).slice(0, 10)) : ''}{r.updatedBy ? ` · ${r.updatedBy}` : ''}</td>
          {edit && <td><button className="icon-btn" disabled={busy} aria-label={`${tx('Remove special rate for')} ${r.sku}`} data-testid={`cr-remove-${r.sku}`}
            onClick={() => void serverAct(() => removeCustomerRateOnServer(id, r.sku), `${tx('Special rate removed')}: ${r.sku}.`)}><Trash2 size={15} /></button></td>}
        </tr>)}</tbody></table>
        : <p className="muted small" data-testid="cr-empty">{tx('No special rates. This customer buys at their price list or the standard selling price.')}</p>}
      {edit && <div className="toolbar slim" data-testid="cr-add">
        <label className="tf"><span>{tx('Item')}</span><MasterSelect kind="item" value={sku} onChange={pick} testid="cr-item"><option value="">{tx('Choose item…')}</option>{pickable.map(i => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}</option>)}</MasterSelect></label>
        <label className="tf"><span>{tx('Special rate (AED)')}</span><input type="number" min={0} step={0.01} inputMode="decimal" className="amt" value={price} onChange={e => setPrice(e.target.value)} disabled={!sku} data-testid="cr-price" /></label>
        <Btn variant="primary" disabled={busy || !sku || !(Number(price) > 0)} onClick={() => void save()} data-testid="cr-save">{rates.some(r => r.sku === sku) ? tx('Change rate') : tx('Add special rate')}</Btn>
      </div>}
    </Section>
  )
}
