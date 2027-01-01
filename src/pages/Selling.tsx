import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { itemWords } from '../lib/itemFacts'
import { NewestNote } from '../components/NewestNote'
import { DeleteRecord } from '../components/DeleteRecord'
import { FieldLabel } from '../components/FieldHelp'
import { useState } from 'react'
import { Plus, Tag } from 'lucide-react'
import { useApp } from '../lib/store'
import { StatusBadge, Btn, Badge, Modal, PageHeader, Section } from '../components/ui'
import { DataTable, type Row } from '../components/DataTable'
import { assignPriceList, createPriceList, setListPrice } from '../lib/selling'
import { fmtAED } from '../lib/util'
import { customerPriceListOnServer, listPriceOnServer, priceListOnServer } from '../lib/server'
import { ReturnRequestList } from '../drawers/ReturnRequest'
import { useDraftTab } from '../drawers/PostingDraft'
import { CustomerPrices } from './CustomerPrices'
import { useEInvStatuses, einvTone } from '../components/EInvSend'
import { CustomerGroups } from './CustomerGroups'
import { customerPriceList } from '../lib/engine'
import { t, tf, tAttr, tfParts } from '../lib/i18n'

export function SalesReturns() {
  const { idx, openDrawer, prefs, server } = useApp()
  // step 3B (21 Dec): the e-invoice status of each credit note, once the company has used sending; no column before
  const einv = useEInvStatuses('credit-note')
  // BR-104 stage 3: returns saved as drafts, under a Draft tab
  const drafts = useDraftTab(['credit_note'])
  const rows: Row[] = [...(idx.data.salesReturns ?? [])].reverse().filter(r => prefs.branch === 'all' || idx.whs.get(r.wh)?.branchId === prefs.branch).map(r => ({
    _id: r.id, no: r.creditNoteNo, srn: r.no, date: r.date, customer: idx.customers.get(r.customerId)?.name, invoice: idx.data.invoices.find(i => i.id === r.invoiceId)?.no, wh: idx.whs.get(r.wh)?.name, reason: r.reason, total: r.total, status: 'Credited',
    ...(einv ? { einv: einv.get(r.id)?.label ?? 'Not sent', einvStatus: einv.get(r.id)?.status ?? '' } : {}),
  }))
  return (
    <div>
      <PageHeader title="Sales Returns" subtitle={<span className="muted">{t('Goods customers sent back. Each return puts the stock back and issues a credit note that reverses the sale and its 5% VAT. Start a return with New sales return, or from the invoice.')}</span>} actions={<>{server && <Btn perm={['finance', 'create']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'ret-direct', for: 'srn' })} data-testid="srn-direct">Return without an invoice</Btn>}
        <Btn perm={server ? ['finance', 'create'] : ['sales', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'doc-pick', for: 'srn' })} data-testid="srn-new">New sales return</Btn></>} />
      {server && <ReturnRequestList kind="sales" />}
      {drafts.bar}
      <NewestNote list="salesReturns" held={(idx.data.salesReturns ?? []).length} />
      {drafts.on ? drafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'srn', id: r._id })} empty={t('No returns yet. Open an invoice and choose Return goods.')}
        cols={[{ key: 'no', label: 'Credit note' }, { key: 'srn', label: 'Return' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer' }, { key: 'invoice', label: 'Invoice' }, { key: 'wh', label: 'Back into' }, { key: 'reason', label: 'Reason' }, { key: 'total', label: 'Credit (incl. VAT)', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> },
          ...(einv ? [{ key: 'einv', label: 'E-invoice', render: (r: Row) => <span data-testid={`einv-list-${String(r.no)}`}><Badge tone={einvTone(String(r.einvStatus))}>{t(String(r.einv))}</Badge></span> }] : [])]} /></div>}
    </div>
  )
}

export function PriceLists() {
  const { idx, act, can, openDrawer, server, serverAct } = useApp()
  const lists = idx.data.priceLists ?? []
  const rateFor = useItemRate('sell')
  const [adding, setAdding] = useState(false)
  const edit = can('sales', 'create')
  const save = (listId: string, sku: string, v: string) => { const n = Number(v); const cur = lists.find(l => l.id === listId)?.prices[sku]; if (n && n !== cur) { if (server) void serverAct(() => listPriceOnServer(listId, sku, n), `${sku} price updated.`); else act(d => setListPrice(d, listId, sku, n), `${sku} price updated.`) } }
  return (
    <div>
      <PageHeader title="Price Lists" subtitle={<span className="muted">{t("Standard selling is the item's list price. Give a customer their own list (wholesale, contractor, VIP) and their quotations and orders start from it. Discount approvals are measured against the customer's list.")}</span>}
        actions={edit && <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-testid="pl-new">New price list</Btn>} />
      {server && edit && lists.length > 0 && <p className="small" data-testid="pl-lists">{tfParts('Lists: {span}', { span: lists.map((l, i) => <span key={l.id}>{i ? ' · ' : ''}<b>{l.name}</b> <DeleteRecord lazy type="price_list" id={l.id} /></span>) })}</p>}
      <Section title="Prices by list">
        {/* search and sort like every other grid (8 Dec): by item, cost, standard price or any list's price */}
        <div data-testid="pl-grid" className="pl-grid"><DataTable tools caption="Prices by list" rows={idx.data.items.map(it => ({ _id: it.sku, sku: it.sku, name: it.name, ...itemWords(it), cost: it.cost, price: it.price, ...Object.fromEntries(lists.map(l => [`pl_${l.id}`, l.prices[it.sku] ?? it.price])) }))}
          cols={[
            { key: 'sku', label: 'Item', render: r => <><button className="link" onClick={() => openDrawer({ kind: 'item', sku: String(r.sku) })}>{r.sku}</button> <span className="muted small">{r.name}</span></>, value: r => `${r.sku} ${r.name}` },
            { key: 'brand', label: 'Brand' }, { key: 'description', label: 'Description' },
            { key: 'cost', label: 'Cost', type: 'aed' },
            { key: 'price', label: 'Standard', type: 'aed' },
            ...lists.map(l => ({ key: `pl_${l.id}`, label: l.name, type: 'aed' as const, render: (r: Row) => { const sku = String(r.sku), p = Number(r[`pl_${l.id}`]), cost = Number(r.cost), m = p ? (p - cost) / p : 0; return <>
              {edit ? <ListPriceInput key={p} list={l.name} sku={sku} price={p} rate={rateFor(sku)} onSave={v => save(l.id, sku, v)} /> : fmtAED(p)}
              <span className={`small ${m < 0.12 ? 'neg' : 'muted'}`}> {(m * 100).toFixed(0)}%</span></> } })),
          ]} /></div>
        <p className="small muted">{t('The percentage is the gross margin at that price. Under 12% shows in red, because quotations below the minimum margin need approval.')}</p>
      </Section>
      {/* 22 Dec: customers priced together: a price list and a discount for everyone in the group */}
      {server && <Section title="Customer groups"><CustomerGroups /></Section>}
      <Section title="Who buys on which list">
        <div data-testid="pl-customers"><DataTable tools caption="Who buys on which list" rows={idx.data.customers.map(c => ({ _id: c.id, id: c.id, customerName: c.name, list: customerPriceList(idx.data, c.id)?.list.name ?? 'Standard selling', fromGroup: customerPriceList(idx.data, c.id)?.group ? customerPriceList(idx.data, c.id)!.list.name : '', priceListId: c.priceListId ?? '', creditLimit: c.creditLimit || null }))}
          cols={[
            { key: 'customerName', label: 'Customer', noProfile: true, render: r => <button className="link" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: String(r.id) })}>{r.customerName}</button> },
            { key: 'list', label: 'Price list', render: r => edit ? <select aria-label={`Price list for ${r.customerName}`} value={String(r.priceListId)} onChange={e => { const v = e.target.value, id = String(r.id), msg = `${r.customerName} now buys on ${lists.find(l => l.id === v)?.name ?? 'Standard selling'}.`; if (server) void serverAct(() => customerPriceListOnServer(id, v || undefined), msg); else act(d => assignPriceList(d, id, v || undefined), msg) }} data-testid={`pl-assign-${r.id}`}>
              <option value="">{r.fromGroup ? tf('{list} (from the group)', { list: String(r.fromGroup) }) : t('Standard selling')}</option>{lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select> : String(r.list) },
            { key: 'creditLimit', label: 'Credit limit', type: 'aed', render: r => r.creditLimit ? fmtAED(Number(r.creditLimit)) : <span className="muted">{t('No limit')}</span> },
          ]} /></div>
      </Section>
      {/* BR-103: one customer's own price for an item, for a period: used on their sales lines before the price list */}
      {server && <Section title="Customer prices"><CustomerPrices /></Section>}
      {adding && <NewList onClose={() => setAdding(false)} />}
    </div>
  )
}
/** The new-price-list popup. Also opened from "+ New price list…" on the customer form, which gets the new list back (onCreated). */
export function NewList({ onClose, onCreated, typed }: { onClose: () => void; onCreated?: (id: string) => void; typed?: string }) {
  const { idx, act, server, serverAct, busy } = useApp()
  const [name, setName] = useState(typed ?? ''), [base, setBase] = useState(''), [pct, setPct] = useState('0')
  const create = () => {
    if (server) { void serverAct(() => priceListOnServer(name, base || undefined, Number(pct) || 0), r => `Price list ${r.name} created with ${r.items} prices.`).then(r => { if (r) { onCreated?.(r.id); onClose() } }); return }
    let id = ''
    if (act(d => { id = createPriceList(d, name, base || undefined, Number(pct) || 0).id }, `Price list ${name} created.`)) { onCreated?.(id); onClose() }
  }
  return (
    <Modal help="sales:price-lists#Set up a list" title="New price list" onClose={onClose} actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" icon={<Tag size={16} />} data-testid="pl-create" disabled={busy} onClick={create}>Create</Btn></>}>
      <label className="field field-required"><FieldLabel text="Name" required /><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder={tAttr('e.g. VIP customers')} data-testid="pl-name" /></label>
      <label className="field"><FieldLabel text="Start from" /><select value={base} onChange={e => setBase(e.target.value)}><option value="">{t('Standard selling')}</option>{(idx.data.priceLists ?? []).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
      <label className="field"><FieldLabel text="Adjust every price by (%)" /><input type="number" step={0.5} value={pct} onChange={e => setPct(e.target.value)} data-testid="pl-pct" /></label>
      <p className="small muted">{t('For example −8 for 8% under. You can change single prices afterwards.')}</p>
    </Modal>
  )
}

/** One item's price on one list, without tax and with tax; saved when the box is left or on Enter. */
function ListPriceInput({ list, sku, price, rate, onSave }: { list: string; sku: string; price: number; rate: number; onSave: (v: string) => void }) {
  const [v, setV] = useState(String(price))
  return <span onBlur={() => { if (Number(v) !== price) onSave(v) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}>
    <input type="number" min={0} step={0.01} value={v} onChange={e => setV(e.target.value)} className="pl-input" aria-label={`${list} price for ${sku}`} data-testid={`pl-${list}-${sku}`} />
    <WithTax row sku={sku} excl={v === '' ? undefined : Number(v)} rate={rate} onExcl={x => setV(String(x))} testid={`pl-tax-${list}-${sku}`} />
  </span>
}
