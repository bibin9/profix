import { usePages } from '../components/PagedRows'
import { useMemo, useRef, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable } from '../components/DataTable'
import { DeleteRecord } from '../components/DeleteRecord'
import { SelCheck } from '../components/Selection'
import { Btn, Field, Modal } from '../components/ui'
import { customerGroupSaveOnServer } from '../lib/server'
import { t, tf } from '../lib/i18n'
import type { CustomerGroup } from '../lib/types'
import { NewList } from './Selling'
import '../components/CustomerPrices.css'

/*
 * 22 Dec: customer groups for pricing. Customers priced together: a discount % and a price list for everyone in the group.
 * What a customer has of their own comes first (their fixed price, their price list, their default discount). Kept in the
 * Customer groups section of Sales › Price Lists; the customer form picks the group and opens the same popup to add one.
 */
export function CustomerGroups() {
  const { idx, can } = useApp()
  const edit = can('sales', 'create')
  const [form, setForm] = useState<{ cur?: CustomerGroup } | null>(null)
  const groups = idx.data.customerGroups ?? []
  const members = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const c of idx.data.customers) if (c.customerGroupId) m.set(c.customerGroupId, [...(m.get(c.customerGroupId) ?? []), c.name])
    return m
  }, [idx.data.customers])
  return (
    <div data-testid="cg-all">
      <div className="cp-tools cg-tools">
        <p className="small muted">{t('Everyone in a group gets its price list and discount on new quotations, orders, deliveries and invoices. A customer\'s own fixed price, price list or discount comes first.')}</p>
        {edit && <Btn variant="primary" icon={<Plus size={15} />} onClick={() => setForm({})} data-testid="cg-new">{t('New customer group')}</Btn>}
      </div>
      <DataTable tools caption={t('Customer groups')} rows={groups.map(g => { const who = members.get(g.id) ?? []
        return { _id: g.id, name: g.name, discount: g.discount, list: idx.data.priceLists?.find(p => p.id === g.priceListId)?.name ?? t('Standard selling'), count: who.length, who: who.join(', '), note: g.note ?? '' } })}
        empty={<span data-testid="cg-empty">{t('No customer groups yet. Add one to give several customers the same prices and discount.')}</span>}
        cols={[
          { key: 'name', label: 'Customer group', render: r => <b>{String(r.name)}</b> },
          { key: 'discount', label: 'Discount %', render: r => <span data-testid={`cg-disc-${r.name}`}>{Number(r.discount) ? `${Number(r.discount)}%` : t('None')}</span> },
          { key: 'list', label: 'Price list' },
          { key: 'count', label: 'Customers', render: r => <span data-testid={`cg-count-${r.name}`}>{String(r.count)}</span> },
          { key: 'who', label: 'Who is in it', render: r => <span className="cg-who" title={String(r.who)}>{String(r.who) || <span className="muted">{t('No customers yet')}</span>}</span> },
          { key: 'note', label: 'Note' },
          ...(edit ? [{ key: '_del', label: '', noSort: true, noCsv: true, render: (r: { _id?: unknown; count?: unknown }) => Number(r.count) ? null : <DeleteRecord lazy type="customer_group" id={String(r._id)} /> }] : []),
        ]}
        rowName={r => String(r.name)}
        rowActions={edit ? [{ label: t('Edit'), icon: <Pencil size={14} />, onClick: r => setForm({ cur: groups.find(g => g.id === r._id) }) }] : []} />
      {form && <CustomerGroupForm cur={form.cur} onClose={() => setForm(null)} onSaved={() => setForm(null)} />}
    </div>
  )
}

/** The full customer group form, as a popup: name, discount, price list, note and every customer in it, ticked from a searched list. */
export function CustomerGroupForm({ cur, typed, exclude, onClose, onSaved }: { cur?: CustomerGroup; typed?: string
  /** a customer whose own form this popup is opened over: their group is chosen there */
  exclude?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const { idx, serverAct, can } = useApp()
  const [f, setF] = useState({ name: cur?.name ?? typed ?? '', discount: cur?.discount ? String(cur.discount) : '', priceListId: cur?.priceListId ?? '', note: cur?.note ?? '' })
  const was = useMemo(() => new Set(cur ? idx.data.customers.filter(c => c.customerGroupId === cur.id).map(c => c.id) : []), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState<ReadonlySet<string>>(was)
  const [find, setFind] = useState('')
  const [only, setOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [newPl, setNewPl] = useState<{ typed?: string } | null>(null)
  const plRef = useRef<HTMLSelectElement>(null)
  const groupName = (id?: string) => id && id !== cur?.id ? idx.data.customerGroups?.find(g => g.id === id)?.name : undefined
  const all = useMemo(() => idx.data.customers.filter(c => c.id !== exclude && (!c.inactive || was.has(c.id))).sort((a, b) => a.name.localeCompare(b.name)), [idx.data.customers, exclude, was])
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = all.filter(c => (!only || picked.has(c.id)) && words.every(w => `${c.name} ${c.code} ${c.city} ${c.area ?? ''} ${c.category ?? ''} ${c.customerType ?? ''}`.toLowerCase().includes(w)))
  const on = shown.filter(c => picked.has(c.id)).length
  const pages = usePages(shown, 'Customers in this group', `${find}|${only}`)
  const disc = f.discount.trim() === '' ? 0 : Number(f.discount)
  const discOk = Number.isFinite(disc) && disc >= 0 && disc < 100
  const set = (ids: string[], yes: boolean) => setPicked(p => { const n = new Set(p); for (const id of ids) { if (yes) n.add(id); else n.delete(id) } return n })
  const save = async () => {
    setBusy(true)
    const r = await serverAct(() => customerGroupSaveOnServer({ name: f.name.trim(), note: f.note.trim(), discount: String(disc), priceListId: f.priceListId || null, customerIds: [...picked] }, cur),
      x => tf('Customer group {name} saved with {n} customers.', { name: x.name, n: x.customers }))
    setBusy(false)
    if (r) onSaved(r.id)
  }
  return (
    <Modal help="sales:price-lists#Give a customer or a group a price with dates" entry wide title={cur ? tf('Customer group: {name}', { name: cur.name }) : t('New customer group')} onClose={onClose} testid="cg-form"
      actions={<><Btn onClick={onClose}>{t('Cancel')}</Btn><Btn variant="primary" disabled={busy || !f.name.trim() || !discOk} onClick={() => void save()} data-testid="cg-save">{t('Save')}</Btn></>}>
      <div className="form-grid">
        <Field label="Name" required><input autoFocus value={f.name} maxLength={60} onChange={e => setF({ ...f, name: e.target.value })} placeholder={t('e.g. Schools')} data-testid="cg-name" /></Field>
        <Field label="Discount %" hint={t('Filled on each new sales line; still changeable on the line')}><input type="number" min={0} max={99} step={0.5} inputMode="decimal" value={f.discount} placeholder="0" onChange={e => setF({ ...f, discount: e.target.value })} data-testid="cg-discount" /></Field>
        <Field label="Price list"><span className="ms-pick"><select ref={plRef} value={f.priceListId} onChange={e => {
          if (e.target.value === '__new__') { setNewPl({ typed: e.target.dataset.typed?.trim() }); return }
          setF({ ...f, priceListId: e.target.value })
        }} data-testid="cg-list"><option value="">{t('Standard selling')}</option>{can('sales', 'create') && <option value="__new__">{t('+ New price list…')}</option>}{(idx.data.priceLists ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></span></Field>
        <Field label="Note"><input value={f.note} maxLength={200} onChange={e => setF({ ...f, note: e.target.value })} data-testid="cg-note" /></Field>
      </div>
      {!discOk && <p className="error small" data-testid="cg-discount-wrong">{t('The discount is a percentage from 0 to 99.99.')}</p>}
      <h3 className="form-sub">{t('Customers in this group')} <span className="muted small" data-testid="cg-picked">{tf('{n} chosen', { n: picked.size })}</span></h3>
      <div className="cg-find">
        <input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder={t('Search by name, code, city or type')} aria-label={t('Search customers')} data-testid="cg-search" />
        <label className="check small"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} data-testid="cg-only" /> {t('Show chosen only')}</label>
      </div>
      <div className="cg-list">
        <label className="cg-row cg-all"><SelCheck state={!shown.length || !on ? 'none' : on === shown.length ? 'all' : 'some'} onChange={() => set(shown.map(c => c.id), on !== shown.length)} label={t('Choose every customer shown')} testid="cg-tick-all" disabled={!shown.length} />
          <b>{tf('All {n} shown', { n: shown.length })}</b></label>
        {pages.rows.map(c => <label key={c.id} className="cg-row" data-testid={`cg-row-${c.id}`}><SelCheck state={picked.has(c.id)} onChange={() => set([c.id], !picked.has(c.id))} label={c.name} testid={`cg-tick-${c.id}`} />
          <span className="cg-name">{c.name} <span className="muted small">{c.code} · {c.city}</span></span>
          {groupName(c.customerGroupId) && <span className="small cg-moves" data-testid={`cg-moves-${c.id}`}>{picked.has(c.id) ? tf('Moves here from {group}', { group: groupName(c.customerGroupId)! }) : tf('In {group}', { group: groupName(c.customerGroupId)! })}</span>}
          {(c.priceListId || c.defaultDiscount) && <span className="small muted">{t('Has own terms')}</span>}</label>)}
        {!shown.length && <p className="muted small cg-none">{t('No customer matches.')}</p>}
      </div>
      {pages.pager}
      {newPl && <NewList typed={newPl.typed} onClose={() => { setNewPl(null); setTimeout(() => plRef.current?.focus(), 0) }} onCreated={id => setF(x => ({ ...x, priceListId: id }))} />}
    </Modal>
  )
}
