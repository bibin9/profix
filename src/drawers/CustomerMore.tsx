/* CRM stage 1, customer 360: the other addresses of a customer or supplier, added and changed in a popup on their own screen;
 * merging a customer entered twice into the one that stays; and the note that says where a merged customer went. */
import { tAttr } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapPin, Merge, Pencil, Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { Badge, Drawer, Field, Modal, Section } from '../components/ui'
import { ListSelect, listValues } from '../components/ListSelect'
import { Actions, Btn } from './common'
import {
  customerMergeCheckOnServer, customerMergeOnServer, partyAddressesOnServer, partyAddressSaveOnServer,
  type CustomerTake, type MergeCounts, type PartyAddress, type PartyAddressIn,
} from '../lib/server'
import { invoiceBalance } from '../lib/engine'
import type { Party } from '../lib/types'
import { t, tCount, tf, tfParts } from '../lib/i18n'
import { fmtAED, fmtDate } from '../lib/util'

type Side = 'customers' | 'suppliers'

/* ---------- addresses ---------- */
const BLANK: PartyAddressIn = { label: '', address: '', address2: '', area: '', city: '', state: '', country: 'AE', poBox: '', postalCode: '', contact: '', phone: '', defaultDelivery: false }

export function PartyAddresses({ side, id }: { side: Side; id: string }) {
  const { idx, server, can } = useApp()
  const [rows, setRows] = useState<PartyAddress[] | null>(null), [failed, setFailed] = useState(false), [edit, setEdit] = useState<PartyAddress | 'new' | null>(null)
  const load = useCallback(() => { partyAddressesOnServer(side, id).then(r => { setRows(r); setFailed(false) }, () => setFailed(true)) }, [side, id])
  useEffect(() => { if (server) load() }, [server, load])
  if (!server) return null
  const p = (side === 'customers' ? idx.customers : idx.suppliers).get(id)
  const may = !p?.inactive && (can('crm', 'create') || can(side === 'customers' ? 'sales' : 'procurement', 'create'))
  const place = (a: PartyAddress) => [a.address, a.address2, a.area, listValues(idx.data, 'city', a.country, a.city).find(c => c.code === a.city)?.name ?? a.city, a.state, a.poBox && `${t('PO Box')} ${a.poBox}`].filter(Boolean).join(', ')
  return <Section title={tf('Other addresses ({n})', { n: rows?.length ?? 0 })} actions={may ? <Btn size="sm" icon={<Plus size={14} />} onClick={() => setEdit('new')} data-testid="addr-new">Add address</Btn> : undefined}>
    <div data-testid="party-addresses">
      {failed ? <p className="small neg">{t('The addresses could not be read.')} <button className="link" onClick={load}>{t('Try again')}</button></p>
        : !rows ? <p className="muted small">{t('Loading…')}</p>
        : !rows.length ? <p className="muted small">{t('No other addresses yet. Add a site, a store or a billing office.')}</p>
        : <ul className="addr-list">{rows.map(a => <li key={a.id} data-testid="party-address-row">
          <MapPin size={15} aria-hidden />
          <div><b>{a.label}</b> {a.defaultDelivery && a.active && <Badge tone="green">Default delivery</Badge>} {!a.active && <Badge tone="amber">Inactive</Badge>}
            <div className="small">{place(a)}</div>{(a.contact || a.phone) && <div className="muted small">{[a.contact, a.phone].filter(Boolean).join(' · ')}</div>}</div>
          {may && <button type="button" className="btn btn-sm btn-edit" onClick={() => setEdit(a)} aria-label={tf('Edit {name}', { name: a.label })} data-testid={`addr-edit-${a.label}`}><Pencil size={13} /> {t('Edit')}</button>}
        </li>)}</ul>}
    </div>
    {/* over the whole window, not only the panel's body */}
    {edit && createPortal(<AddressForm side={side} id={id} was={edit === 'new' ? undefined : edit} first={!rows?.length} onClose={saved => { setEdit(null); if (saved) load() }} />, document.body)}
  </Section>
}

function AddressForm({ side, id, was, first, onClose }: { side: Side; id: string; was?: PartyAddress; first: boolean; onClose: (saved?: boolean) => void }) {
  const { idx, serverAct, busy } = useApp()
  const [f, setF] = useState<PartyAddressIn>(() => { if (!was) return { ...BLANK, defaultDelivery: first }; const { id: _i, active: _a, version: _v, ...x } = was; void _i; void _a; void _v; return x })
  const [active, setActive] = useState(was?.active ?? true)
  const s = (k: keyof PartyAddressIn) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))
  const ready = !!f.label.trim() && !!f.address.trim()
  const save = () => void serverAct(async () => { await partyAddressSaveOnServer(side, id, { ...f, defaultDelivery: f.defaultDelivery && active }, was && { ...was, active }); return true }, tf('Address {name} saved.', { name: f.label.trim() })).then(ok => { if (ok) onClose(true) })
  return <Modal help="crm:customers#Add a customer" entry wide title={was ? 'Edit address' : 'Add address'} onClose={() => onClose()} testid="addr-form" actions={<><Btn onClick={() => onClose()}>Cancel</Btn><Btn variant="primary" disabled={!ready || busy} onClick={save} data-testid="addr-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Address name" required><input value={f.label} maxLength={80} placeholder={tAttr('e.g. Al Quoz store')} onChange={s('label')} data-testid="addr-label" /></Field>
      <Field label="Area"><input value={f.area} maxLength={80} placeholder={tAttr('e.g. Al Quoz')} onChange={s('area')} data-testid="addr-area" /></Field>
      <Field label="Address line 1" required wide><input value={f.address} maxLength={400} placeholder={tAttr('Building, street')} onChange={s('address')} data-testid="addr-line1" /></Field>
      <Field label="Address line 2" wide><input value={f.address2} maxLength={200} placeholder={tAttr('Office, floor')} onChange={s('address2')} /></Field>
      <Field label="Country"><ListSelect list="country" blank={false} value={f.country} onChange={v => setF(x => ({ ...x, country: v, city: x.city && listValues(idx.data, 'city', v, '').some(c => c.code === x.city) ? x.city : '' }))} testid="addr-country" /></Field>
      <Field label="City / emirate"><ListSelect list="city" parent={f.country} value={f.city} onChange={v => setF(x => ({ ...x, city: v }))} testid="addr-city" /></Field>
      <Field label="PO Box"><input value={f.poBox} maxLength={20} onChange={s('poBox')} /></Field>
      <Field label="Contact person"><input value={f.contact} maxLength={120} onChange={s('contact')} data-testid="addr-contact" /></Field>
      <Field label="Phone"><input value={f.phone} maxLength={40} onChange={s('phone')} data-testid="addr-phone" /></Field>
      <div className="field field-wide"><label className="check"><input type="checkbox" checked={f.defaultDelivery && active} disabled={!active} onChange={e => setF(x => ({ ...x, defaultDelivery: e.target.checked }))} data-testid="addr-default" /> {t('Goods usually go to this address')}</label>
        {was && <label className="check"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} data-testid="addr-active" /> {t('In use')}</label>}</div>
    </div>
  </Modal>
}

/* ---------- merging a customer entered twice ---------- */
/** May this person merge customers: a sales manager or the owner, as on the server. */
export const mayMergeCustomers = (can: ReturnType<typeof useApp>['can']) => can('crm', 'post') && can('crm', 'export')

export function MergeButton({ p }: { p: Party }) {
  const { server, can, openDrawer, idx } = useApp()
  if (!server || p.inactive || p.unapproved || p.id === 'c-walkin' || !mayMergeCustomers(can) || idx.customers.size < 2) return null
  return <Btn icon={<Merge size={16} />} onClick={() => openDrawer({ kind: 'customer-merge', id: p.id })} data-testid="party-merge">Merge a double</Btn>
}

/** On a merged customer: where it went. On the one that stayed: who came into it, and what they still owe under their own name. */
export function MergedNote({ p }: { p: Party }) {
  const { idx, openDrawer } = useApp()
  const open = (x: Party) => openDrawer({ kind: 'party', type: 'customers', id: x.id })
  const link = (x: Party) => <button key={x.id} type="button" className="link" onClick={() => open(x)}>{`${x.code} · ${x.name}`}</button>
  const into = p.mergedInto ? idx.customers.get(p.mergedInto) : undefined
  if (into) return <p className="callout" data-testid="merged-into"><span>{tfParts('Merged into {customer} on {date}. Documents made for this customer stay here and are finished here. New ones go to the other.', { customer: link(into), date: p.mergedOn ? fmtDate(p.mergedOn) : '—' })}</span></p>
  const came = [...idx.customers.values()].filter(x => x.mergedInto === p.id)
  if (!came.length) return null
  return <div className="callout" data-testid="merged-from"><div>{t('Merged into this customer. Their earlier documents stay under their own name:')}
    <ul className="plain small">{came.map(x => { const due = idx.data.invoices.reduce((s, i) => s + (i.customerId === x.id ? invoiceBalance(i) : 0), 0)
      return <li key={x.id}>{link(x)}{due > 0.005 ? ` · ${tf('{amount} still due', { amount: fmtAED(due) })}` : ''}</li> })}</ul></div></div>
}

const TAKES: [CustomerTake, string][] = [['contact', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['trn', 'TRN'], ['address', 'Address'], ['licence', 'Trade licence'], ['category', 'Business type'], ['customerType', 'Customer type']]

export function CustomerMerge({ id }: { id: string }) {
  const { idx, serverAct, busy, closeDrawer } = useApp()
  const [other, setOther] = useState(''), [take, setTake] = useState<CustomerTake[]>([]), [look, setLook] = useState<MergeCounts | string | null>(null)
  const keep = idx.customers.get(id), gone = other ? idx.customers.get(other) : undefined
  useEffect(() => {
    if (!other) return
    let live = true
    customerMergeCheckOnServer(id, other).then(r => { if (live) setLook(r) }, e => { if (live) setLook(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [id, other])
  if (!keep) return <Drawer title="Customer not found"><p>This record no longer exists.</p></Drawer>
  const shown = (p: Party, k: CustomerTake) => k === 'address' ? [p.address, p.address2, p.area, p.city].filter(Boolean).join(', ') : k === 'licence' ? p.tradeLicenceNo ?? '' : k === 'phone' ? [p.phoneCode, p.phone].filter(Boolean).join(' ') : p[k] ?? ''
  /** the server fills an address by its first line */
  const has = (p: Party, k: CustomerTake) => k === 'address' ? !!p.address : k === 'phone' ? !!p.phone : !!shown(p, k)
  const list = idx.data.customers.filter(c => c.id !== id && c.id !== 'c-walkin' && !c.internal)
  const due = gone ? idx.data.invoices.reduce((s, i) => s + (i.customerId === gone.id ? invoiceBalance(i) : 0), 0) : 0
  const counts = look && typeof look !== 'string' ? look : null
  const lineOf = (xs: [number, string, string][]) => xs.filter(([n]) => n > 0).map(([n, one, many]) => tCount(n, one, many)).join(', ')
  // a detail that needs approval waits for it, and says so; the merge itself is done
  const merge = () => void serverAct(async () => { const r = await customerMergeOnServer(id, other, take); return r.waiting ? { ...r, waiting: { ...r.waiting, action: 'new' } } : r }, `${gone?.code} merged into ${keep.code}.`).then(r => { if (r !== undefined) closeDrawer() })
  return <Drawer wide title={<>{tf('Merge a double into {name}', { name: keep.name })}</>} subtitle={tf('{code} stays. The other customer is switched off, and its documents stay as they were posted.', { code: keep.code })}
    footer={<Actions>{gone && counts && <Btn variant="primary" disabled={busy} onClick={merge} data-testid="cmerge-save">{tf('Merge {from} into {to}', { from: gone.code, to: keep.code })}</Btn>}</Actions>}>
    <div className="form-grid"><Field label="The other customer" wide><select value={other} onChange={e => { setOther(e.target.value); setTake([]); setLook(null) }} data-testid="cmerge-other"><option value="">{t('Choose…')}</option>
      {list.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}{c.phone ? ` · ${c.phone}` : ''}{c.trn ? ` · TRN ${c.trn}` : ''}</option>)}</select></Field></div>
    {typeof look === 'string' && <p className="callout warn" data-testid="cmerge-refused">{look}</p>}
    {gone && counts && <>
      <Section title="What to keep"><p className="small muted">{t('An empty detail is filled from the other customer. Where both have one, choose which stays. Prices, credit limit and payment terms stay as they are. This cannot be undone.')}</p>
        <div className="table-card"><table className="dt compact-table" data-testid="cmerge-table"><thead><tr><th aria-label={t('Details')} /><th>{keep.code}</th><th>{gone.code}</th></tr></thead><tbody>
          <tr><td>{t('Name')}</td><td className="nm-cell">{keep.name}</td><td><span className="muted">{gone.name}</span></td></tr>
          {TAKES.filter(([k]) => shown(keep, k) || shown(gone, k)).map(([k, label]) => { const a = shown(keep, k), b = shown(gone, k), choice = has(keep, k) && has(gone, k) && a !== b
            const cell = (v: string, theirs: boolean) => { if (!v) return <span className="muted">—</span>
              return choice ? <label className="check"><input type="radio" name={`cm-${k}`} checked={take.includes(k) === theirs} onChange={() => setTake(x => (theirs ? [...x, k] : x.filter(y => y !== k)))} data-testid={`cmerge-${k}-${theirs ? 'other' : 'keep'}`} /> {v}</label>
                : <span className={(theirs ? !has(keep, k) : has(keep, k)) ? '' : 'muted'}>{v}</span> }
            return <tr key={k}><td>{t(label)}</td><td>{cell(a, false)}</td><td>{cell(b, true)}</td></tr> })}
        </tbody></table></div></Section>
      <Section title="What happens"><ul className="plain" data-testid="cmerge-effect">
        <li>{tf('Moves to {code}: {list}', { code: keep.code, list: lineOf([[counts.moves.contacts, 'contact', 'contacts'], [counts.moves.addresses, 'address', 'addresses'], [counts.moves.activities, 'activity', 'activities'], [counts.moves.deals, 'deal', 'deals'], [counts.moves.enquiries, 'enquiry', 'enquiries']]) || t('nothing') })}</li>
        <li>{tf('Stays with {code}: {list}', { code: gone.code, list: lineOf([[counts.stays.quotations, 'open quotation', 'open quotations'], [counts.stays.orders, 'open order', 'open orders'], [counts.stays.invoices, 'invoice', 'invoices']]) || t('nothing') })}{due > 0.005 ? ` · ${tf('{amount} still due', { amount: fmtAED(due) })}` : ''}</li>
        <li>{tf('{code} no longer shows in lists or on new documents. What is still open on it can be delivered, invoiced and paid as usual.', { code: gone.code })}</li>
      </ul></Section></>}
  </Drawer>
}
