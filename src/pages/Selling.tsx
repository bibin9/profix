import { useState } from 'react'
import { Plus, Tag } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn, Modal, PageHeader, Section } from '../components/ui'
import { DataTable, type Row } from '../components/DataTable'
import { assignPriceList, createPriceList, setListPrice } from '../lib/selling'
import { fmtAED } from '../lib/util'
import { customerPriceListOnServer, listPriceOnServer, priceListOnServer } from '../lib/server'

export function SalesReturns() {
  const { idx, openDrawer, prefs } = useApp()
  const rows: Row[] = [...(idx.data.salesReturns ?? [])].reverse().filter(r => prefs.branch === 'all' || idx.whs.get(r.wh)?.branchId === prefs.branch).map(r => ({
    _id: r.id, no: r.creditNoteNo, srn: r.no, date: r.date, customer: idx.customers.get(r.customerId)?.name, invoice: idx.data.invoices.find(i => i.id === r.invoiceId)?.no, wh: idx.whs.get(r.wh)?.name, reason: r.reason, total: r.total,
  }))
  return (
    <div>
      <PageHeader title="Sales Returns" subtitle={<span className="muted">Goods customers sent back. Each return puts the stock back and issues a credit note that reverses the sale and its 5% VAT. Start a return with New sales return, or from the invoice.</span>} actions={<Btn perm={['sales', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'doc-pick', for: 'srn' })} data-testid="srn-new">New sales return</Btn>} />
      <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'srn', id: r._id })} empty="No returns yet. Open an invoice and choose Return goods."
        cols={[{ key: 'no', label: 'Credit note' }, { key: 'srn', label: 'Return' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'invoice', label: 'Invoice' }, { key: 'wh', label: 'Back into' }, { key: 'reason', label: 'Reason' }, { key: 'total', label: 'Credit (incl. VAT)', type: 'aed', total: true }]} /></div>
    </div>
  )
}

export function PriceLists() {
  const { idx, act, can, openDrawer, server, serverAct } = useApp()
  const lists = idx.data.priceLists ?? []
  const [adding, setAdding] = useState(false)
  const edit = can('sales', 'create')
  const save = (listId: string, sku: string, v: string) => { const n = Number(v); const cur = lists.find(l => l.id === listId)?.prices[sku]; if (n && n !== cur) { if (server) void serverAct(() => listPriceOnServer(listId, sku, n), `${sku} price updated.`); else act(d => setListPrice(d, listId, sku, n), `${sku} price updated.`) } }
  return (
    <div>
      <PageHeader title="Price Lists" subtitle={<span className="muted">Standard selling is the item's list price. Give a customer their own list (wholesale, contractor, VIP) and their quotations and orders start from it. Discount approvals are measured against the customer's list.</span>}
        actions={edit && <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-testid="pl-new">New price list</Btn>} />
      <Section title="Prices by list">
        <div className="table-wrap"><table className="dt pl-grid" data-testid="pl-grid">
          <thead><tr><th>Item</th><th className="num">Cost</th><th className="num">Standard</th>{lists.map(l => <th key={l.id} className="num">{l.name}</th>)}</tr></thead>
          <tbody>{idx.data.items.map(it => (
            <tr key={it.sku}><td><button className="link" onClick={() => openDrawer({ kind: 'item', sku: it.sku })}>{it.sku}</button> <span className="muted small">{it.name}</span></td>
              <td className="num muted">{fmtAED(it.cost)}</td><td className="num">{fmtAED(it.price)}</td>
              {lists.map(l => { const p = l.prices[it.sku] ?? it.price; const m = p ? (p - it.cost) / p : 0; return (
                <td key={l.id} className="num">{edit ? <input key={p} type="number" min={0} step={0.01} defaultValue={p} className="pl-input" aria-label={`${l.name} price for ${it.sku}`} data-testid={`pl-${l.name}-${it.sku}`}
                  onBlur={e => save(l.id, it.sku, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} /> : fmtAED(p)}
                  <span className={`small ${m < 0.12 ? 'neg' : 'muted'}`}> {(m * 100).toFixed(0)}%</span></td>) })}
            </tr>))}</tbody>
        </table></div>
        <p className="small muted">The percentage is the gross margin at that price. Under 12% shows in red, because quotations below the minimum margin need approval.</p>
      </Section>
      <Section title="Who buys on which list">
        <div className="table-wrap"><table className="dt"><thead><tr><th>Customer</th><th>Price list</th><th className="num">Credit limit</th></tr></thead>
          <tbody>{idx.data.customers.map(c => <tr key={c.id}><td><button className="link" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: c.id })}>{c.name}</button></td>
            <td>{edit ? <select value={c.priceListId ?? ''} onChange={e => { const v = e.target.value, msg = `${c.name} now buys on ${lists.find(l => l.id === v)?.name ?? 'Standard selling'}.`; if (server) void serverAct(() => customerPriceListOnServer(c.id, v || undefined), msg); else act(d => assignPriceList(d, c.id, v || undefined), msg) }} data-testid={`pl-assign-${c.id}`}>
              <option value="">Standard selling</option>{lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select> : lists.find(l => l.id === c.priceListId)?.name ?? 'Standard selling'}</td>
            <td className="num">{c.creditLimit ? fmtAED(c.creditLimit) : <span className="muted">No limit</span>}</td></tr>)}</tbody></table></div>
      </Section>
      {adding && <NewList onClose={() => setAdding(false)} />}
    </div>
  )
}
function NewList({ onClose }: { onClose: () => void }) {
  const { idx, act, server, serverAct, busy } = useApp()
  const [name, setName] = useState(''), [base, setBase] = useState(''), [pct, setPct] = useState('0')
  const create = () => {
    if (server) { void serverAct(() => priceListOnServer(name, base || undefined, Number(pct) || 0), r => `Price list ${r.name} created with ${r.items} prices.`).then(r => { if (r) onClose() }); return }
    if (act(d => createPriceList(d, name, base || undefined, Number(pct) || 0), `Price list ${name} created.`)) onClose()
  }
  return (
    <Modal title="New price list" onClose={onClose} actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" icon={<Tag size={16} />} data-testid="pl-create" disabled={busy} onClick={create}>Create</Btn></>}>
      <label className="field"><span className="field-label">Name</span><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. VIP customers" data-testid="pl-name" /></label>
      <label className="field"><span className="field-label">Start from</span><select value={base} onChange={e => setBase(e.target.value)}><option value="">Standard selling</option>{(idx.data.priceLists ?? []).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <label className="field"><span className="field-label">Adjust every price by (%)</span><input type="number" step={0.5} value={pct} onChange={e => setPct(e.target.value)} data-testid="pl-pct" /></label>
      <p className="small muted">For example −8 for 8% under. You can change single prices afterwards.</p>
    </Modal>
  )
}
