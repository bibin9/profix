import { useReading } from '../lib/useReading'
import { NO } from '../lib/noName'
import { listHelpAt } from '../lib/help/formHelp'
import { t as tx } from '../lib/i18n'
import { CategoryTree } from './ItemCategories'
import { DateSlicer } from '../components/DateSlicer'
import { FieldLabel } from '../components/FieldHelp'
import { DeleteRecord } from '../components/DeleteRecord'
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable } from '../components/DataTable'
import { Actions } from '../drawers/common'
import { Badge, Btn, Drawer, Field, FormCtl, Modal, PageHeader, Section, missingFields } from '../components/ui'
import { ListSelect, listDef, listName } from '../components/ListSelect'
import { bankAccountOnServer, bankAccountUpdateOnServer, costCentreReportOnServer, intercoOnServer, intercoChargeOnServer, intercoNetOnServer, type IntercoPeer, type IntercoCharge, type IntercoNetting, listDefOnServer, listDefUpdateOnServer, listValueOnServer, listValueUpdateOnServer, type BankIn, type CostCentreRow } from '../lib/server'
import type { BankAccountRec, ListValue } from '../lib/types'
import { fmtAED, today, currencyCode } from '../lib/util'
import { fmtFx } from '../lib/currency'
import { MasterSelect } from '../components/MasterSelect'
import { listCreated, markCreated } from '../lib/masterSave'
import { tf, tAttr } from '../lib/i18n'

const tid = (s: string) => s.replace(/\W+/g, '-').toLowerCase()

/**
 * One server value list as a master: every value with its code and parent, add a new one, rename, and switch off or on.
 * Values are never deleted (records keep their code); a switched-off value leaves the dropdowns but stays on old records.
 */
export function ListMaster({ list, title, heading, counts }: { list: string; title?: string; heading?: string; counts?: (code: string) => number }) {
  const { idx, serverAct, can } = useApp()
  const d = idx.data
  const def = listDef(d, list)
  // 15 Dec: a value of a switched-off list of your own can still be deleted by whoever runs Settings (nothing else is offered on it)
  const delOnly = !def?.canCreate && !!def?.custom && can('settings', 'create')
  const parentDef = def?.parent ? listDef(d, def.parent) : undefined
  const rows = (d.lists?.values ?? []).filter(v => v.list === list)
  const [nw, setNw] = useState<{ name: string; code: string; parent: string } | null>(null)
  const [edit, setEdit] = useState<{ v: ListValue; name: string; parent: string } | null>(null)
  const label = (title ?? def?.label ?? list)
  const one = label.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '')
  if (!def) return null
  // round 7: the popup closes onto the list, where the new value flashes on top; "Save and add another" keeps it open, blank, under the same parent
  const add = (again = false) => nw && void serverAct(() => listValueOnServer(list, { name: nw.name, code: def.enterCode ? nw.code : undefined, parent: nw.parent || undefined }), r => listCreated(label, r.name)).then(r => { if (!r) return; markCreated(r.code); setNw(again ? { name: '', code: '', parent: nw.parent } : null) })
  return (
    <Section title={heading ?? label} actions={def.canCreate ? <Btn size="sm" icon={<Plus size={14} />} onClick={() => setNw({ name: '', code: '', parent: '' })} data-testid={`lm-${list}-new`}>New {one}</Btn> : undefined}>
      <div data-testid={`lm-${list}`}><DataTable tools compact cols={[
        { key: 'name', label: 'Name' },
        ...(def.enterCode || rows.some(r => r.code !== r.name) ? [{ key: 'code', label: 'Code' }] : []),
        ...(list === 'cost_centre' ? [{ key: 'made', label: 'Made for' }] : []),
        ...(parentDef ? [{ key: 'parent', label: parentDef.label.replace(/ies$/, 'y').replace(/s$/, '') }] : []),
        ...(counts ? [{ key: 'n', label: 'Used by', type: 'num' as const }] : []),
        { key: 'status', label: 'Status', render: r => r.active ? <Badge tone="green">Active</Badge> : <Badge>Switched off</Badge> },
        { key: 'act', label: '', noSort: true, noCsv: true, render: r => {
          const v = rows.find(x => x.code === r._id)!
          return def.canCreate ? <span className="rem-acts" onClick={e => e.stopPropagation()}>
            <button className="link small" onClick={() => setEdit({ v, name: v.name, parent: v.parent ?? '' })} data-testid={`lm-${list}-${tid(v.code)}-edit`}>Rename</button>
            <button className="link small" onClick={() => void serverAct(() => listValueUpdateOnServer(list, v, { active: !v.active }), `${v.name} ${v.active ? 'switched off' : 'switched on'}.`)} data-testid={`lm-${list}-${tid(v.code)}-toggle`}>{v.active ? 'Switch off' : 'Switch on'}</button>
            {/* one made with a department or a project goes with it */ v.madeFor !== 'department' && v.madeFor !== 'project' && <DeleteRecord lazy type={`list:${list}`} id={v.code} />}
          </span> : delOnly ? <span className="rem-acts" onClick={e => e.stopPropagation()}><DeleteRecord lazy type={`list:${list}`} id={v.code} /></span> : null
        } },
      ]} rows={rows.map(v => ({ _id: v.code, name: v.name, code: v.code, made: v.madeFor ? tx(({ branch: 'Branch', department: 'Department', project: 'Project' } as const)[v.madeFor]) : '', parent: parentDef ? listName(d, parentDef.list, v.parent) : '', n: counts?.(v.code) ?? 0, status: v.active ? 'Active' : 'Switched off', active: v.active }))}
        empty={`No ${label.toLowerCase()} yet.`} /></div>
      {nw && <Modal help={listHelpAt(list)} title={`New ${one}`} onClose={() => setNw(null)} actions={<><Btn onClick={() => setNw(null)}>Cancel</Btn>
        <Btn disabled={!nw.name.trim() || (def.enterCode && !nw.code.trim()) || (!!parentDef && !nw.parent)} onClick={() => add(true)} data-testid={`lm-${list}-save-again`}>Save and add another</Btn>
        <Btn variant="primary" disabled={!nw.name.trim() || (def.enterCode && !nw.code.trim()) || (!!parentDef && !nw.parent)} onClick={() => add()} data-testid={`lm-${list}-save`}>Add</Btn></>}>
        <div className="form-grid flat">
          {def.enterCode && <Field label="Code" required><input autoFocus value={nw.code} onChange={e => setNw({ ...nw, code: e.target.value.toUpperCase() })} data-testid={`lm-${list}-code`} /></Field>}
          <Field label="Name" required><input autoFocus={!def.enterCode} value={nw.name} onChange={e => setNw({ ...nw, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} data-testid={`lm-${list}-name`} /></Field>
          {parentDef && <Field label={parentDef.label.replace(/ies$/, 'y').replace(/s$/, '')} helpId={`list-parent:${parentDef.list}`} help={`The ${parentDef.label.replace(/ies$/, 'y').replace(/s$/, '').toLowerCase()} this value belongs under. Reports can group by it.`}><ListSelect list={parentDef.list} value={nw.parent} onChange={v => setNw({ ...nw, parent: v })} blank="Choose…" testid={`lm-${list}-parent`} /></Field>}
        </div>
      </Modal>}
      {edit && <Modal title={`Rename ${edit.v.name}`} onClose={() => setEdit(null)} actions={<><Btn onClick={() => setEdit(null)}>Cancel</Btn>
        <Btn variant="primary" disabled={!edit.name.trim()} onClick={() => void serverAct(() => listValueUpdateOnServer(list, edit.v, { name: edit.name, parent: parentDef ? edit.parent : null }), 'Saved. Records that use it show the new name.').then(r => { if (r) setEdit(null) })} data-testid={`lm-${list}-rename-save`}>Save</Btn></>}>
        <div className="form-grid flat">
          <Field label="Name" required hint={`Code ${edit.v.code} stays, so every record that uses it follows`}><input autoFocus value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} data-testid={`lm-${list}-rename`} /></Field>
          {parentDef && <Field label={parentDef.label.replace(/ies$/, 'y').replace(/s$/, '')} helpId={`list-parent:${parentDef.list}`} help={`The ${parentDef.label.replace(/ies$/, 'y').replace(/s$/, '').toLowerCase()} this value belongs under. Reports can group by it.`}><ListSelect list={parentDef.list} value={edit.parent} onChange={v => setEdit({ ...edit, parent: v })} blank={false} /></Field>}
        </div>
      </Modal>}
    </Section>
  )
}

/** Masters › Item Categories on the server: stock categories and the groups under them, kept as lists. */
export function StockClassesServer() {
  const { idx } = useApp()
  const items = idx.data.items
  return (
    <div>
      {/* item catalogue (BR-17, BR-18): the nested category tree replaces the two fixed levels on the item form. The first two
          levels still stand for the stock category and group that reports total by, kept below as they were. */}
      <PageHeader title="Item Categories" subtitle={<span className="muted">Items are filed in a tree of categories, as deep as you need (Stationery › Pen › Ball Pen), and each category can ask for its own attributes. The first two levels are also the stock category and stock group that reports, price lists and stock screens filter and total by.</span>} />
      <CategoryTree />
      <details className="more-details" data-testid="cls-legacy">
        <summary>Stock categories and groups, as reports show them</summary>
        <div className="ms-two">
          <ListMaster list="item_category" title="Stock categories" counts={c => items.filter(i => i.category === c).length} />
          <ListMaster list="item_group" title="Stock groups" counts={c => items.filter(i => i.group === c).length} />
        </div>
      </details>
    </div>
  )
}

/** Masters › Brands, Divisions & Item Types. */
export function ItemListsPage() {
  const { idx } = useApp()
  const items = idx.data.items
  return (
    <div>
      <PageHeader title="Brands, Divisions & Item Types" subtitle={<span className="muted">The lists items are reported by, such as Brand Wise or Department Wise sales. Pick them on the item; add new ones here or with "+ New" on the item.</span>} />
      <div className="ms-two">
        <ListMaster list="brand" counts={c => items.filter(i => i.brand === c).length} />
        <ListMaster list="division" counts={c => items.filter(i => i.division === c).length} />
        <ListMaster list="department" counts={c => items.filter(i => i.department === c).length} />
        <ListMaster list="item_type" counts={c => items.filter(i => i.itemType === c).length} />
      </div>
    </div>
  )
}

/** Masters › Customer Types (BRD BR-06): the values picked as Customer type on a customer. */
export function CustomerTypesPage() {
  const { idx } = useApp()
  const cs = idx.data.customers
  return (
    <div>
      <PageHeader title="Customer Types" subtitle={<span className="muted">How customers are classed, such as Trade, Project or Export. Pick one on the customer; add new ones here or with "+ New" on the customer. Renaming keeps every customer on it.</span>} />
      <ListMaster list="customer_type" counts={c => cs.filter(p => p.customerType === c).length} />
    </div>
  )
}

/** Masters › Titles (round 3, 13 Dec): the titles picked for an individual customer or supplier and their contact person. */
export function TitlesPage() {
  const { idx } = useApp()
  const parties = [...idx.data.customers, ...idx.data.suppliers]
  return (
    <div>
      <PageHeader title="Titles" subtitle={<span className="muted">Mr, Mrs, Ms and the rest, picked for an individual customer or supplier and for a contact person. Add new ones here or with "+ New" on the form. Renaming keeps every record on it.</span>} />
      <ListMaster list="title" counts={c => parties.filter(p => p.title === c || p.contactTitle === c).length} />
    </div>
  )
}

/** Masters › Countries & Cities. */
export function PlacesPage() {
  const { idx } = useApp()
  const parties = [...idx.data.customers, ...idx.data.suppliers]
  return (
    <div>
      <PageHeader title="Countries & Cities" subtitle={<span className="muted">Countries and the cities under them, picked on customers and suppliers. Countries use the two-letter ISO code.</span>} />
      <div className="ms-two">
        <ListMaster list="country" counts={c => parties.filter(p => (p.country ?? 'AE') === c).length} />
        <ListMaster list="city" counts={c => parties.filter(p => p.city === c).length} />
      </div>
    </div>
  )
}

/** Masters › Cost Centres: the list, where each is used, and income and expense by cost centre. */
export function CostCentresMaster() {
  const { idx, can } = useApp()
  const d = idx.data
  const [from, setFrom] = useState(today().slice(0, 4) + '-01-01')
  const [to, setTo] = useState(today())
  const [rep, setRep] = useState<CostCentreRow[] | null>(null)
  const fin = can('finance', 'view')
  useEffect(() => { if (fin) costCentreReportOnServer(from, to).then(setRep, () => setRep([])) }, [from, to, fin, d])
  const used = (c: string) => d.items.filter(i => i.costCentre === c).length + d.customers.filter(p => p.costCentre === c).length + d.suppliers.filter(p => p.costCentre === c).length + (d.bankAccounts ?? []).filter(b => b.costCentre === c).length
  return (
    <div>
      <PageHeader title="Cost Centres" subtitle={<span className="muted">Each department and project has its own cost centre, made with it. Add others here, such as a campaign or a vehicle. A branch is not a cost centre: every entry already carries its branch. Set one on items, customers, suppliers, bank accounts and journal lines.</span>} />
      <ListMaster list="cost_centre" counts={used} />
      {fin && <Section title="Income and expense by cost centre" actions={<span className="inline-form"><input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label={tAttr('From')} /><input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" /><DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /></span>}>
        <div data-testid="cc-report"><DataTable tools compact cols={[{ key: 'cc', label: 'Cost centre' }, { key: 'income', label: 'Income', type: 'aed' }, { key: 'expense', label: 'Expense', type: 'aed' }, { key: 'net', label: 'Net', type: 'aed' }]}
          rows={(rep ?? []).map(r => ({ _id: r.costCentre ?? '-', cc: r.costCentre ? `${r.name ?? r.costCentre} (${r.costCentre})` : tx(NO.costCentre), income: Number(r.income), expense: Number(r.expense), net: Number(r.net) }))}
          empty={rep ? 'Nothing posted in this period.' : 'Loading…'} /></div>
      </Section>}
    </div>
  )
}

/** Settings › Your Own Lists (dynamic masters): make a list such as Warranty, show it on items, customers or suppliers, and keep its values. */
export function OwnListsPage() {
  const { idx, serverAct, can } = useApp()
  const defs = (idx.data.lists?.defs ?? []).filter(l => l.custom)
  const [nw, setNw] = useState<{ label: string; appliesTo: string[] } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const admin = can('settings', 'create')
  const cur = defs.find(l => l.list === open) ?? defs[0]
  const ON = [['item', 'Items'], ['customer', 'Customers'], ['supplier', 'Suppliers']] as const
  const add = () => nw && void serverAct(() => listDefOnServer(nw.label, nw.appliesTo), `List ${nw.label} made. Add its values below.`).then(r => { if (r) { setNw(null); setOpen(r.list) } })
  return (
    <div>
      <PageHeader title="Your Own Lists" subtitle={<span className="muted">Lists you need that the system does not have, such as Warranty, Season or Sales region. Show a list on items, customers or suppliers and it appears on their form as a dropdown, with "+ New" to add values there and then.</span>}
        actions={admin ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setNw({ label: '', appliesTo: ['item'] })} data-testid="ol-new">New list</Btn> : undefined} />
      <Section title="Lists">
        <div data-testid="ol-list"><DataTable tools compact cols={[
          { key: 'label', label: 'List' }, { key: 'on', label: 'Shown on' }, { key: 'n', label: 'Values', type: 'num' },
          { key: 'status', label: 'Status', render: r => r.active ? <Badge tone="green">Active</Badge> : <Badge>Switched off</Badge> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => {
            const l = defs.find(x => x.list === r._id)!
            return admin ? <span className="rem-acts" onClick={e => e.stopPropagation()}>
              {ON.map(([k, lbl]) => <label key={k} className="check-row small"><input type="checkbox" checked={l.appliesTo.includes(k)} onChange={e => void serverAct(() => listDefUpdateOnServer(l, { appliesTo: e.target.checked ? [...l.appliesTo, k] : l.appliesTo.filter(x => x !== k) }), `${l.label} ${e.target.checked ? 'shown on' : 'taken off'} ${lbl.toLowerCase()}.`)} data-testid={`ol-${l.list}-on-${k}`} /> {lbl}</label>)}
              <button className="link small" onClick={() => void serverAct(() => listDefUpdateOnServer(l, { active: !l.active }), `${l.label} ${l.active ? 'switched off' : 'switched on'}.`)} data-testid={`ol-${l.list}-toggle`}>{l.active ? 'Switch off' : 'Switch on'}</button>
              {/* 15 Dec: delete a list while no item, customer or supplier holds one of its values; its values go with it */}
              <DeleteRecord lazy type="listdef" id={l.list} onDeleted={() => setOpen(null)} />
            </span> : null
          } },
        ]} rows={defs.map(l => ({ _id: l.list, label: l.label, on: l.appliesTo.map(a => ON.find(o => o[0] === a)?.[1]).join(', ') || 'Not shown on a form yet', n: (idx.data.lists?.values ?? []).filter(v => v.list === l.list && v.active).length, status: l.active ? 'Active' : 'Off', active: l.active }))}
          onRowClick={r => setOpen(String(r._id))} empty="No lists of your own yet." /></div>
      </Section>
      {cur && <ListMaster key={cur.list} list={cur.list} heading={`${cur.label}: its values`} />}
      {nw && <Modal help="settings:lists#Make a list" title="New list" onClose={() => setNw(null)} actions={<><Btn onClick={() => setNw(null)}>Cancel</Btn><Btn variant="primary" disabled={!nw.label.trim()} onClick={add} data-testid="ol-save">Make the list</Btn></>}>
        <div className="form-grid flat">
          <Field label="Name of the list" required hint="For example Warranty, Season, Sales region"><input autoFocus value={nw.label} onChange={e => setNw({ ...nw, label: e.target.value })} data-testid="ol-label" /></Field>
          <div className="field"><FieldLabel text="Show it on" />{ON.map(([k, lbl]) => <label key={k} className="check-row"><input type="checkbox" checked={nw.appliesTo.includes(k)} onChange={e => setNw({ ...nw, appliesTo: e.target.checked ? [...nw.appliesTo, k] : nw.appliesTo.filter(x => x !== k) })} data-testid={`ol-on-${k}`} /> {lbl}</label>)}</div>
        </div>
      </Modal>}
    </div>
  )
}

const blankBank = (): BankIn & { account: string; openingBalance: string; openingDate: string; openingRate: string } => ({ bankName: '', accountName: '', accountNo: '', iban: '', swift: '', bankBranch: '', currency: currencyCode(), branchId: '', costCentre: '', account: '', openingBalance: '', openingDate: today(), openingRate: '' })

/** The bank account fields that must be filled in before it is saved. */
const bankMissing = (f: ReturnType<typeof blankBank>) => missingFields([['Bank', f.bankName], ['Account name', f.accountName], ['Account number', f.accountNo], ['Currency', f.currency]])

/** Masters › Bank Accounts: the bank's details behind each bank ledger account, its balance, and a new one with its opening balance. */
export function BankAccountsPage() {
  const { idx, serverAct, can, toast } = useApp()
  const d = idx.data
  const banks = d.bankAccounts ?? []
  const [form, setForm] = useState<{ cur?: BankAccountRec; f: ReturnType<typeof blankBank>; active: boolean } | null>(null)
  const edit = can('finance', 'create')
  const set = (k: keyof ReturnType<typeof blankBank>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(x => x && ({ ...x, f: { ...x.f, [k]: e.target.value } }))
  const save = (again = false) => {
    if (!form) return
    const miss = bankMissing(form.f)
    if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
    const { account, openingBalance, openingDate, openingRate, ...b } = form.f
    if (form.cur) { void serverAct(() => bankAccountUpdateOnServer(form.cur!, { ...b, active: form.active }), 'Bank account saved.').then(r => { if (r) setForm(null) }); return }
    // round 7: closed onto the list, where the new account flashes on top; "Save and add another" opens a blank one
    void serverAct(() => bankAccountOnServer({ ...b, account, openingBalance: Number(openingBalance) || 0, openingDate, openingRate }), r => r.openingDocNo ? tf('Bank account added as ledger {account}; opening balance posted ({doc}).', { account: r.account, doc: r.openingDocNo }) : tf('Bank account added as ledger {account}.', { account: r.account })).then(r => { if (!r) return; markCreated(r.id); setForm(again ? { f: blankBank(), active: true } : null) })
  }
  const unlinked = d.accounts.filter(a => a.bank && !banks.some(b => b.account === a.code) && !/cash|till/i.test(a.name))
  return (
    <div>
      <PageHeader title="Bank Accounts" subtitle={<span className="muted">Each bank account with its IBAN, SWIFT code, account number and currency. Adding one creates its ledger account in the chart of accounts (or uses one you already have) and can post its opening balance. Receipts, payments and cheques pick from these.</span>}
        actions={edit ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setForm({ f: blankBank(), active: true })} data-testid="bank-new">New bank account</Btn> : undefined} />
      <Section title="Bank accounts">
        <div data-testid="bank-list"><DataTable tools cols={[{ key: 'bank', label: 'Bank' }, { key: 'no', label: 'Account no.' }, { key: 'iban', label: 'IBAN' }, { key: 'cur', label: 'Currency' }, { key: 'ledger', label: 'Ledger account' },
          { key: 'cc', label: 'Cost centre' }, { key: 'bal', label: `Balance (${currencyCode()})`, type: 'aed' }, { key: 'fx', label: 'Balance in its currency' }, { key: 'status', label: 'Status', render: r => r.active ? <Badge tone="green">Active</Badge> : <Badge>Closed</Badge> },
          ...(edit ? [{ key: 'del', label: '', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => <span onClick={e => e.stopPropagation()}><DeleteRecord lazy type="bank_account" id={String(r._id)} /></span> }] : [])]}
          rows={banks.map(b => ({ _id: b.id, bank: `${b.bankName}${b.bankBranch ? `, ${b.bankBranch}` : ''}`, no: b.accountNo, iban: b.iban ?? '', cur: b.currency, ledger: `${b.account} · ${b.ledgerName}`, cc: b.costCentre ? listName(d, 'cost_centre', b.costCentre) : '', bal: Number(b.balance), fx: b.balanceFx != null && b.currency !== currencyCode() ? fmtFx(Number(b.balanceFx), b.currency) : '', status: b.active ? 'Active' : 'Closed', active: b.active }))}
          onRowClick={edit ? r => { const b = banks.find(x => x.id === r._id)!; setForm({ cur: b, active: b.active, f: { ...blankBank(), bankName: b.bankName, accountName: b.accountName, accountNo: b.accountNo, iban: b.iban ?? '', swift: b.swift ?? '', bankBranch: b.bankBranch, currency: b.currency, branchId: b.branchId ?? '', costCentre: b.costCentre ?? '' } }) } : undefined}
          empty="No bank accounts yet." /></div>
        {!banks.length && <p className="small muted">Total {fmtAED(0)}</p>}
      </Section>
      {form && <Modal help="finance:bank-accounts#Add a bank account" entry title={form.cur ? `Edit ${form.cur.bankName}` : 'New bank account'} onClose={() => setForm(null)} actions={<><Btn onClick={() => setForm(null)}>Cancel</Btn>
        {!form.cur && <Btn disabled={!form.f.bankName.trim()} onClick={() => save(true)} data-testid="bank-save-again">Save and add another</Btn>}
        <Btn variant="primary" disabled={!form.f.bankName.trim()} onClick={() => save()} data-testid="bank-save">{form.cur ? 'Save changes' : 'Add bank account'}</Btn></>}>
        <BankFields f={form.f} set={set} setF={p => setForm(x => x && ({ ...x, f: { ...x.f, ...p } }))} isNew={!form.cur} unlinked={unlinked} closed={!form.active} setClosed={c => setForm(x => x && ({ ...x, active: !c }))} />
      </Modal>}
    </div>
  )
}

type BankForm = ReturnType<typeof blankBank>
/** The bank account fields, shared by the master screen's popup and the "+ New bank account" panel on payment screens. */
function BankFields({ f, set, setF, isNew, unlinked, closed, setClosed, required }: { f: BankForm; set: (k: keyof BankForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void; setF: (p: Partial<BankForm>) => void
  isNew: boolean; unlinked: { code: string; name: string }[]; closed?: boolean; setClosed?: (c: boolean) => void
  /** Only the required fields: the popup opened from a document's "+ New bank account…" */
  required?: boolean }) {
  const { idx, can } = useApp()
  const d = idx.data
  if (required) return (
    <div className="form-grid" data-testid="bank-form">
      <Field label="Bank" required><input autoFocus value={f.bankName} onChange={set('bankName')} placeholder={tAttr('e.g. Emirates NBD')} data-testid="bank-name" /></Field>
      <Field label="Account name" required><input value={f.accountName} onChange={set('accountName')} placeholder={tAttr('As the bank has it')} data-testid="bank-acc-name" /></Field>
      <Field label="Account number" required><input value={f.accountNo} onChange={set('accountNo')} data-testid="bank-acc-no" /></Field>
      <Field label="Currency" required><ListSelect list="currency" blank={false} value={f.currency} onChange={v => setF({ currency: v })} testid="bank-currency" /></Field>
    </div>
  )
  return (
    <div className="form-grid" data-testid="bank-form">
      <Field label="Bank" required><input autoFocus value={f.bankName} onChange={set('bankName')} placeholder={tAttr('e.g. Emirates NBD')} data-testid="bank-name" /></Field>
      <Field label="Bank branch"><input value={f.bankBranch} onChange={set('bankBranch')} placeholder={tAttr('e.g. Deira')} data-testid="bank-branch" /></Field>
      <Field label="Account name" required><input value={f.accountName} onChange={set('accountName')} placeholder={tAttr('As the bank has it')} data-testid="bank-acc-name" /></Field>
      <Field label="Account number" required><input value={f.accountNo} onChange={set('accountNo')} data-testid="bank-acc-no" /></Field>
      <Field label="IBAN" hint="UAE: AE and 21 more characters"><input value={f.iban} onChange={set('iban')} placeholder="AE07 0331 2345 6789 0123 456" data-testid="bank-iban" /></Field>
      <Field label="SWIFT (BIC)"><input value={f.swift} onChange={set('swift')} placeholder={tAttr('e.g. EBILAEAD')} data-testid="bank-swift" /></Field>
      <Field label="Currency" required><ListSelect list="currency" blank={false} value={f.currency} onChange={v => setF({ currency: v })} testid="bank-currency" /></Field>
      <Field label="Branch"><MasterSelect kind="branch" value={f.branchId} onChange={v => setF({ branchId: v })} testid="bank-br"><option value="">{tx('Any branch')}</option>{d.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
      <Field label="Cost centre"><ListSelect list="cost_centre" value={f.costCentre} onChange={v => setF({ costCentre: v })} testid="bank-cc" /></Field>
      {isNew && <Field label="Ledger account" hint="Blank: a new one is made"><select value={f.account} onChange={set('account')} data-testid="bank-ledger"><option value="">{tx('New ledger account')}</option>{unlinked.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></Field>}
      {isNew && can('finance', 'post') && <>
        <Field label={f.currency && f.currency !== currencyCode() ? `Opening balance (${f.currency})` : 'Opening balance'} hint="Overdrawn: enter it as minus"><input type="number" step={0.01} value={f.openingBalance} onChange={set('openingBalance')} data-testid="bank-ob" /></Field>
        {Number(f.openingBalance) !== 0 && f.currency && f.currency !== currencyCode() && <Field label={`Rate (${currencyCode()} for 1 ${f.currency})`} required hint={Number(f.openingRate) > 0 ? `Booked as ${fmtAED(Math.round(Number(f.openingBalance) * Number(f.openingRate) * 100) / 100)}` : 'The rate on the opening date'}><input type="number" min={0} step={0.0001} value={f.openingRate} onChange={set('openingRate')} data-testid="bank-ob-rate" /></Field>}
        {Number(f.openingBalance) !== 0 && <Field label="As on"><input type="date" value={f.openingDate} max={today()} onChange={set('openingDate')} data-testid="bank-ob-date" /></Field>}
      </>}
      {!isNew && <label className="check-row"><input type="checkbox" checked={closed} onChange={e => setClosed?.(e.target.checked)} data-testid="bank-closed" /> Account closed</label>}
    </div>
  )
}

/** "+ New bank account" from a payment or receipt screen: the bank is added and picked, without leaving the screen. */
export function BankDrawer({ pick, typed }: { pick?: string; typed?: string }) {
  const { serverAct, closeDrawer, setPicked, toast } = useApp()
  const [f, setFf] = useState(() => ({ ...blankBank(), bankName: typed?.trim() ?? '' }))
  const set = (k: keyof BankForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFf(x => ({ ...x, [k]: e.target.value }))
  const save = () => {
    const miss = bankMissing(f)
    if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
    const { account, openingBalance, openingDate, openingRate, ...b } = f
    void serverAct(() => bankAccountOnServer({ ...b, account, openingBalance: Number(openingBalance) || 0, openingDate, openingRate }), r => `Bank account added as ledger ${r.account}.`)
      .then(r => { if (r) { if (pick) setPicked(pick, r.account); closeDrawer() } })
  }
  // from a document's "+ New bank account…": the required fields first, the rest behind More details
  const [more, setMore] = useState(!pick)
  return (
    <Drawer quick big={more} title="New bank account" subtitle="Its ledger account is made with it" footer={<Actions>{pick && <button className="link small" onClick={() => setMore(m => !m)} data-testid={more ? 'quick-less' : 'quick-more'}>{more ? 'Required fields only' : 'More details'}</button>}<Btn variant="primary" perm={['finance', 'create']} disabled={!f.bankName.trim()} onClick={save} data-testid="bank-save">Add bank account</Btn></Actions>}>
      <BankFields f={f} set={set} setF={p => setFf(x => ({ ...x, ...p }))} isNew unlinked={[]} required={!more} />
      {!more && <p className="small muted quick-note" data-testid="quick-hint">Only the required fields. Bank branch, IBAN, SWIFT, cost centre and opening balance are under More details, or later in Finance › Bank accounts.</p>}
    </Drawer>
  )
}

/** Finance › Group Companies on the server: charges between companies of the group (booked in both), balances and netting. */
export function IntercoServerPage() {
  const { idx, serverAct, can, prefs, branchesAllowed } = useApp()
  // the branch the charge is booked on decides its emirate on the VAT return, so it is chosen on the form:
  // the branch picked in the top bar, else the first the user may post in
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const defBranch = prefs.branch !== 'all' && myBranches.some(b => b.id === prefs.branch) ? prefs.branch : myBranches[0]?.id ?? ''
  const [v, setV] = useState<{ companies: IntercoPeer[]; charges: IntercoCharge[]; nettings: IntercoNetting[] } | null>(null)
  useReading(v === null)
  const [err, setErr] = useState('')
  const [ch, setCh] = useState<{ toCompanyId: string; memo: string; net: string; vat: boolean; date: string; branchId?: string } | null>(null)
  const [nt, setNt] = useState<{ peer: IntercoPeer; amount: string; date: string } | null>(null)
  const load = () => intercoOnServer().then(x => { setV(x); setErr('') }, e => setErr((e as Error).message))
  useEffect(() => { void load() }, [idx.data])
  const peers = v?.companies ?? []
  const postable = peers.filter(p => p.actions.includes('charge'))
  const raise = () => ch && void serverAct(() => intercoChargeOnServer({ toCompanyId: ch.toCompanyId, memo: ch.memo, net: ch.net, vat: ch.vat, date: ch.date, ...((ch.branchId ?? defBranch) ? { branchId: ch.branchId ?? defBranch } : {}) }), r => r.message).then(r => { if (r) { setCh(null); void load() } })
  const net = () => nt && void serverAct(() => intercoNetOnServer({ companyId: nt.peer.companyId, amount: nt.amount, date: nt.date }), r => r.message).then(r => { if (r) { setNt(null); void load() } })
  const vat = ch ? Math.round(Number(ch.net || 0) * 5) / 100 : 0
  return (
    <div>
      <PageHeader title="Group Companies" subtitle={<span className="muted">Charges between companies of your group, such as shared rent, staff or delivery. A charge is booked in both companies at once: income and a receivable here, the expense and a payable there. Netting sets what a sister company owes you against what you owe it, in both books.</span>}
        actions={can('finance', 'post') && postable.length ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setCh({ toCompanyId: postable[0]!.companyId, memo: '', net: '', vat: true, date: today() })} data-testid="icx-new">New charge</Btn> : undefined} />
      {err && <p className="small neg">{err}</p>}
      <Section title="Balances with group companies">
        <div data-testid="icx-peers"><DataTable tools compact cols={[
          { key: 'name', label: 'Company' }, { key: 'from', label: 'Owes us', type: 'aed' }, { key: 'to', label: 'We owe', type: 'aed' },
          { key: 'summary', label: 'Position' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => {
            const p = peers.find(x => x.companyId === r._id)!
            return <span className="rem-acts" onClick={e => e.stopPropagation()}>
              {p.actions.includes('charge') && <Btn onClick={() => setCh({ toCompanyId: p.companyId, memo: '', net: '', vat: true, date: today() })} data-testid={`icx-charge-${p.companyId}`}>Charge</Btn>}
              {p.actions.includes('net') && <Btn variant="primary" onClick={() => setNt({ peer: p, amount: p.canNet, date: today() })} data-testid={`icx-net-${p.companyId}`}>Net AED {fmtAED(Number(p.canNet)).replace(/^AED\s*/, '')}</Btn>}
            </span>
          } },
        ]} rows={peers.map(p => ({ _id: p.companyId, name: p.name, from: Number(p.dueFromThem), to: Number(p.dueToThem), summary: p.summary }))}
          empty={v ? 'No other companies in your group that you can open. Add one from Settings › Companies.' : 'Loading…'} /></div>
      </Section>
      <Section title="Charges">
        <div data-testid="icx-charges"><DataTable tools compact cols={[
          { key: 'no', label: 'Charge' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'dir', label: 'Direction' }, { key: 'peer', label: 'Company' }, { key: 'memo', label: 'For' },
          { key: 'net', label: 'Net', type: 'aed', total: true }, { key: 'vat', label: 'VAT', type: 'aed', total: true }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'open', label: 'Open', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: r => r.open > 0.004 ? <Badge tone="amber">Open</Badge> : <Badge tone="green">Netted</Badge> },
        ]} rows={(v?.charges ?? []).map(c => ({ _id: c.id, no: c.docNo, date: c.date, dir: c.direction === 'out' ? 'We charged' : 'Charged to us', peer: c.peerName, memo: c.memo, net: Number(c.net), vat: Number(c.vat), total: Number(c.total), open: Number(c.open), status: Number(c.open) > 0 ? 'Open' : 'Netted' }))}
          empty="No charges between companies yet." /></div>
      </Section>
      {(v?.nettings.length ?? 0) > 0 && <Section title="Nettings">
        <div data-testid="icx-nettings"><DataTable tools compact cols={[{ key: 'no', label: 'Netting' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'peer', label: 'With' }, { key: 'amount', label: 'Amount', type: 'aed', total: true }]}
          rows={v!.nettings.map(n => ({ _id: n.id, no: n.docNo, date: n.date, peer: n.peerName, amount: Number(n.amount) }))} /></div>
      </Section>}
      {ch && <Modal help="settings:organization" entry title="New inter-company charge" onClose={() => setCh(null)} actions={<><Btn variant="primary" disabled={!ch.memo.trim() || !(Number(ch.net) > 0)} onClick={raise} data-testid="icx-save">Raise charge</Btn><FormCtl dirty={!!(ch.memo || ch.net || !ch.vat || ch.date !== today() || ch.branchId)} onReset={() => setCh({ toCompanyId: ch.toCompanyId, memo: '', net: '', vat: true, date: today() })} onCancel={() => setCh(null)} /></>}>
        <div className="form-grid flat">
          <Field label="Charge to"><select value={ch.toCompanyId} onChange={e => setCh({ ...ch, toCompanyId: e.target.value })} data-testid="icx-to">{postable.map(p => <option key={p.companyId} value={p.companyId}>{p.name}</option>)}</select></Field>
          <Field label="Date"><input type="date" value={ch.date} max={today()} onChange={e => setCh({ ...ch, date: e.target.value })} data-testid="icx-date" /></Field>
          {myBranches.length > 1 && <Field label="Branch" hint="Books the income here; its emirate goes on the VAT return"><MasterSelect kind="branch" value={ch.branchId ?? defBranch} onChange={v => setCh(x => x && ({ ...x, branchId: v }))} testid="icx-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
          <Field label="For" hint="Shown in both companies' books"><input autoFocus value={ch.memo} onChange={e => setCh({ ...ch, memo: e.target.value })} placeholder={tAttr('e.g. Shared warehouse rent, December')} data-testid="icx-memo" /></Field>
          <Field label="Amount before VAT (AED)"><input type="number" min={0} step="0.01" value={ch.net} onChange={e => setCh({ ...ch, net: e.target.value })} data-testid="icx-net" /></Field>
          <label className="check-row"><input type="checkbox" checked={ch.vat} onChange={e => setCh({ ...ch, vat: e.target.checked })} data-testid="icx-vat" /> Add VAT at 5% (separate TRNs; leave off inside one VAT group)</label>
          <p className="small muted">Total AED {(Number(ch.net || 0) + (ch.vat ? vat : 0)).toFixed(2)}{ch.vat ? ` including VAT ${vat.toFixed(2)}` : ''}.</p>
        </div>
      </Modal>}
      {nt && <Modal title={`Net with ${nt.peer.name}`} onClose={() => setNt(null)} actions={<><Btn onClick={() => setNt(null)}>Cancel</Btn><Btn variant="primary" disabled={!(Number(nt.amount) > 0)} onClick={net} data-testid="icx-net-save">Net it</Btn></>}>
        <p className="small">{nt.peer.name} owes us AED {nt.peer.dueFromThem}; we owe it AED {nt.peer.dueToThem}. Up to AED {nt.peer.canNet} can be netted; open charges clear oldest first in both companies.</p>
        <div className="form-grid flat">
          <Field label="Amount (AED)"><input type="number" min={0} max={Number(nt.peer.canNet)} step="0.01" value={nt.amount} onChange={e => setNt({ ...nt, amount: e.target.value })} data-testid="icx-net-amount" /></Field>
          <Field label="Date"><input type="date" value={nt.date} max={today()} onChange={e => setNt({ ...nt, date: e.target.value })} /></Field>
        </div>
      </Modal>}
    </div>
  )
}
