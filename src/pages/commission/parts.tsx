/* What the Sales Commission Management screens share: choosing several records (none chosen: all of them), the statuses, the table of
   commission by sale and what is behind one row. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useApp } from '../../lib/store'
import { catNodes, catPath } from '../../lib/catalogue'
import { type Choices, type Earning, type EarnedLine, type EarnedPart, overheadWords, PERIOD_CHOICES, periodName, rangeOf, type PeriodChoice, type Scope } from '../../lib/commission'
import { fmtAED, fmtDate, fmtQty } from '../../lib/util'
import { t, tAttr, tCount, tf } from '../../lib/i18n'
import { CategorySelect } from '../../components/CategorySelect'
import { DataTable, type Col, type Row } from '../../components/DataTable'
import { FieldLabel } from '../../components/FieldHelp'
import { ItemOptions } from '../../components/LazyOptions'
import { ListSelect, listName } from '../../components/ListSelect'
import { MasterSelect } from '../../components/MasterSelect'
import { Badge, Btn, Field, KV, Modal } from '../../components/ui'
import { CustomerGroupForm } from '../CustomerGroups'
import { LogicSteps } from './LogicBuilder'
import { NEW_TEAM, TeamPop } from '../crm/TeamPop'

export const n = (v: string | number | null | undefined) => Number(v ?? 0)
export const aed = (v: string | number | null | undefined) => fmtAED(n(v))

/** Read something from the server; undefined while it loads, null when it could not be read. */
export function useRead<T>(read: () => Promise<T>, deps: unknown[]): [T | null | undefined, () => Promise<void>] {
  const [v, setV] = useState<T | null | undefined>(undefined), turn = useRef(0)
  const go = useCallback(() => { const mine = ++turn.current; return read().then(x => { if (mine === turn.current) setV(x) }, () => { if (mine === turn.current) setV(null) }) }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void go() }, [go])
  return [v, go]
}
export const waitText = (v: unknown, empty: string) => v === undefined ? 'Loading…' : v === null ? 'This could not be loaded. Check your connection and open the screen again.' : empty

type Tone = 'neutral' | 'teal' | 'amber' | 'red' | 'blue' | 'green' | 'navy'
const TONES: Record<string, Tone> = { Active: 'green', Draft: 'neutral', Inactive: 'amber', Submitted: 'blue', Approved: 'green', Rejected: 'red', Paid: 'green', Cancelled: 'red', Released: 'green', 'Part released': 'blue', 'Waiting for payment': 'amber', 'Waiting for target': 'amber', 'Held by the rule': 'amber', 'Waiting for the period to end': 'amber', 'Waiting for the calculation day': 'amber', 'Released on approval': 'blue',
  'Ready for approval': 'teal', 'Change to approve': 'teal', 'On a draft sheet': 'neutral', Settled: 'green', 'In payroll': 'blue', 'Part settled': 'blue', 'To recover': 'red', 'Not settled': 'amber', Reversed: 'red', 'Adjusted by hand': 'navy' }
export const Status = ({ is }: { is: string }) => <Badge tone={TONES[is] ?? 'neutral'}>{is}</Badge>

/* ---------------- choosing several ---------------- */
/** Records chosen one after another from a dropdown, each as a chip. None chosen means all of them, and it says so. */
function Picks({ label, all, values, nameOf, onChange, testid, children }: { label: string; all: string; values: string[]; nameOf: (id: string) => string; onChange: (v: string[]) => void; testid: string; children: (add: (id: string) => void) => ReactNode }) {
  return <div className="field cm-picks" role="group" aria-label={tAttr(label)} data-testid={testid}><FieldLabel text={label} />
    <div className="chips">{values.length ? values.map(v => <span key={v} className="chip"><span className="cm-chip-text">{nameOf(v)}</span><button type="button" onClick={() => onChange(values.filter(x => x !== v))} aria-label={tf('Remove {name}', { name: nameOf(v) })} data-testid={`${testid}-x-${v}`}><X size={13} /></button></span>)
      : <span className="chip chip-teal" data-testid={`${testid}-all`}>{t(all)}</span>}{values.length > 1 && <button type="button" className="link small" onClick={() => onChange([])} data-testid={`${testid}-clear`}>{t(all)}</button>}</div>
    {children(id => { if (id && !values.includes(id)) onChange([...values, id]) })}</div>
}
const NEW = '__new__'
/** Items, categories and brands by the name people know them by. */
export function useNames(c: Choices | null | undefined) {
  const { idx } = useApp(), d = idx.data
  const of = (list: { id: string; name: string }[] | undefined, id: string) => list?.find(x => x.id === id)?.name
  return {
    salesman: (id: string) => id === 'seller' ? t('The salesman who sold') : of(c?.everyone, id) ?? of(d.salesmen, id) ?? d.users.find(u => u.id === id)?.name ?? id,
    branch: (id: string) => of(c?.branches, id) ?? of(d.branches, id) ?? id, team: (id: string) => of(c?.teams, id) ?? of(d.crmSetup?.teams, id) ?? id,
    customer: (id: string) => idx.customers.get(id)?.name ?? id, group: (id: string) => of(d.customerGroups, id) ?? of(c?.customerGroups, id) ?? id,
    item: (id: string) => { const i = idx.items.get(id); return i ? `${i.sku} · ${i.name}` : id }, category: (id: string) => catPath(d, id) || id, brand: (id: string) => listName(d, 'brand', id) || id,
  }
}
export function SalesmanSelect({ value, onChange, list, testid, blank = 'Choose…', disabled }: { value: string; onChange: (id: string) => void; list: { id: string; name: string }[]; testid: string; blank?: string | false; disabled?: boolean }) {
  const { idx } = useApp(), own = (idx.data.salesmen ?? []).filter(s => s.active !== false && !list.some(x => x.id === s.id))
  return <MasterSelect kind="salesman" newOnServer noOpen value={value} onChange={onChange} testid={testid} disabled={disabled}>{blank !== false && <option value="">{t(blank)}</option>}{[...list, ...own].sort((a, b) => a.name.localeCompare(b.name)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>
}
export function BranchSelect({ value, onChange, list, testid, blank = 'Choose…' }: { value: string; onChange: (id: string) => void; list: { id: string; name: string }[]; testid: string; blank?: string }) {
  const { idx } = useApp(), fresh = idx.data.branches.filter(b => !list.some(x => x.id === b.id))
  return <MasterSelect kind="branch" newOnServer noOpen value={value} onChange={onChange} testid={testid}><option value="">{t(blank)}</option>{[...list, ...fresh].map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect>
}
export function CustomerSelect({ value, onChange, testid, blank = 'Choose…' }: { value: string; onChange: (id: string) => void; testid: string; blank?: string }) {
  const { idx } = useApp()
  return <MasterSelect kind="customer" newOnServer allowNew noOpen value={value} onChange={onChange} testid={testid}><option value="">{t(blank)}</option>{idx.data.customers.filter(c => !c.inactive || c.id === value).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>
}
export function ItemSelect({ value, onChange, testid, blank = 'Choose…' }: { value: string; onChange: (id: string) => void; testid: string; blank?: string }) {
  const { idx } = useApp()
  return <MasterSelect kind="item" newOnServer noOpen value={value} onChange={onChange} testid={testid}><option value="">{t(blank)}</option><ItemOptions items={idx.data.items} value={value} /></MasterSelect>
}
/** Who and what a policy covers. Every list left empty covers all of them. */
export function ScopePicks({ scope, onChange, choices }: { scope: Scope; onChange: (s: Scope) => void; choices: Choices | null }) {
  const { idx, can } = useApp(), d = idx.data, names = useNames(choices)
  const [pop, setPop] = useState<'team' | 'group' | null>(null), [typed, setTyped] = useState('')
  const put = (k: keyof Scope) => (v: string[]) => onChange({ ...scope, [k]: v })
  const teams = [...(choices?.teams ?? []), ...(d.crmSetup?.teams ?? []).filter(x => x.active && !choices?.teams.some(y => y.id === x.id))], groups = d.customerGroups ?? choices?.customerGroups ?? []
  const plain = (add: (id: string) => void, list: { id: string; name: string }[], testid: string, make?: { label: string; go: () => void }) => <select value="" onChange={e => { if (e.target.value === NEW) { setTyped(e.target.dataset.typed?.trim() ?? ''); make!.go() } else add(e.target.value) }} data-testid={`${testid}-add`}>
    <option value="">{t('Add…')}</option>{make && <option value={NEW}>{t(make.label)}</option>}{list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
  const hasCats = catNodes(d).length > 0
  return <><div className="form-grid cm-scope">
    <Picks label="Salesmen covered" all="All salesmen" values={scope.salesmen} nameOf={names.salesman} onChange={put('salesmen')} testid="cp-salesmen">{add => <SalesmanSelect value="" onChange={add} list={choices?.salesmen ?? []} testid="cp-salesmen-add" blank="Add…" />}</Picks>
    <Picks label="Sales teams covered" all="All teams" values={scope.teams} nameOf={names.team} onChange={put('teams')} testid="cp-teams">{add => plain(add, teams, 'cp-teams', can('crm', 'post') ? { label: '+ New sales team…', go: () => setPop('team') } : undefined)}</Picks>
    <Picks label="Branches covered" all="All branches" values={scope.branches} nameOf={names.branch} onChange={put('branches')} testid="cp-branches">{add => <BranchSelect value="" onChange={add} list={choices?.branches ?? []} testid="cp-branches-add" blank="Add…" />}</Picks>
    <Picks label="Customers covered" all="All customers" values={scope.customers} nameOf={names.customer} onChange={put('customers')} testid="cp-customers">{add => <CustomerSelect value="" onChange={add} testid="cp-customers-add" blank="Add…" />}</Picks>
    <Picks label="Customer groups covered" all="All customer groups" values={scope.customerGroups} nameOf={names.group} onChange={put('customerGroups')} testid="cp-groups">{add => plain(add, groups, 'cp-groups', can('sales', 'create') ? { label: '+ New customer group…', go: () => setPop('group') } : undefined)}</Picks>
    <Picks label="Items covered" all="All items" values={scope.items} nameOf={names.item} onChange={put('items')} testid="cp-items">{add => <ItemSelect value="" onChange={add} testid="cp-items-add" blank="Add…" />}</Picks>
    <Picks label="Categories covered" all="All categories" values={scope.categories} nameOf={names.category} onChange={put('categories')} testid="cp-categories">{add => hasCats || d.catalogue?.canEdit ? <CategorySelect value="" onChange={add} blank="Add…" testid="cp-categories-add" /> : plain(add, [...new Set(d.items.map(i => i.category).filter(Boolean))].sort().map(x => ({ id: x, name: x })), 'cp-categories')}</Picks>
    <Picks label="Brands covered" all="All brands" values={scope.brands} nameOf={names.brand} onChange={put('brands')} testid="cp-brands">{add => <ListSelect list="brand" value="" onChange={v => add(v)} blank="Add…" testid="cp-brands-add" />}</Picks>
  </div>
    {pop === 'team' && <TeamPop team={{ ...NEW_TEAM, name: typed }} onClose={() => setPop(null)} onSaved={id => put('teams')([...scope.teams, id])} />}
    {pop === 'group' && <CustomerGroupForm typed={typed} onClose={() => setPop(null)} onSaved={id => { setPop(null); put('customerGroups')([...scope.customerGroups, id]) }} />}</>
}

/* ---------------- period ---------------- */
export interface Span { choice: PeriodChoice; from: string; to: string }
export const spanOf = (choice: PeriodChoice): Span => ({ choice, ...rangeOf(choice) })
export function PeriodPick({ span, onChange, testid = 'cm-period' }: { span: Span; onChange: (s: Span) => void; testid?: string }) {
  return <span className="cm-period"><select value={span.choice} onChange={e => { const c = e.target.value as PeriodChoice; onChange(c === 'Custom' ? { ...span, choice: c } : spanOf(c)) }} aria-label={tAttr('Period')} data-testid={testid}>{PERIOD_CHOICES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select>
    {span.choice === 'Custom' && <><input type="date" value={span.from} max={span.to || undefined} onChange={e => e.target.value && onChange({ ...span, from: e.target.value })} aria-label={tAttr('From')} data-testid={`${testid}-from`} />
      <input type="date" value={span.to} min={span.from || undefined} onChange={e => e.target.value && onChange({ ...span, to: e.target.value })} aria-label={tAttr('To')} data-testid={`${testid}-to`} /></>}</span>
}

/* ---------------- a reason ---------------- */
export function ReasonPop({ title, text, button, danger, optional, onClose, onOk, busy, testid = 'cm-reason' }: { title: string; text?: string; button: string; danger?: boolean; optional?: boolean; onClose: () => void; onOk: (reason: string) => void; busy: boolean; testid?: string }) {
  const [why, setWhy] = useState('')
  return <Modal title={title} onClose={onClose} testid={testid} actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant={danger ? 'danger' : 'primary'} disabled={busy || (!optional && why.trim().length < 3)} onClick={() => onOk(why.trim())} data-testid={`${testid}-ok`}>{button}</Btn></>}>
    {text && <p>{text}</p>}<Field label="Reason" required={!optional}><textarea rows={2} autoFocus maxLength={500} value={why} onChange={e => setWhy(e.target.value)} data-testid={`${testid}-text`} /></Field></Modal>
}

/* ---------------- commission by sale ---------------- */
export const earningRow = (e: Earning): Row => ({ _id: e.id, _e: e, no: e.docNo, date: e.date, salesman: e.salesman, customer: e.customer ?? '', policy: e.policy ?? t('Adjustment'), period: periodName(e.periodStart, e.periodEnd), branch: e.branch, sales: n(e.sales), profit: n(e.profit), collected: n(e.collected),
  calculated: n(e.calculated), released: n(e.released), approved: n(e.approved), settled: n(e.settled) - n(e.inPayroll), amount: n(e.amount), eligibility: e.eligibility, approval: e.approval, settlement: e.settlement, calculation: e.calculation })
const say = (key: string) => (r: Row) => <Status is={String(r[key])} />
export const EARNING_COLS = {
  no: { key: 'no', label: 'Document', card: 'title' }, date: { key: 'date', label: 'Date', type: 'date' }, salesman: { key: 'salesman', label: 'Salesman', card: 'party' }, customer: { key: 'customer', label: 'Customer', wrap: true, noProfile: true }, policy: { key: 'policy', label: 'Policy', wrap: true },
  period: { key: 'period', label: 'Period' }, branch: { key: 'branch', label: 'Branch' }, sales: { key: 'sales', label: 'Sales', type: 'aed', total: true }, profit: { key: 'profit', label: 'Gross profit', type: 'aed', total: true, defaultHidden: true }, collected: { key: 'collected', label: 'Collected', type: 'aed', total: true, defaultHidden: true },
  calculated: { key: 'calculated', label: 'Commission', type: 'aed', total: true, card: 'amount' }, released: { key: 'released', label: 'Released', type: 'aed', total: true }, approved: { key: 'approved', label: 'Approved', type: 'aed', total: true }, settled: { key: 'settled', label: 'Paid', type: 'aed', total: true }, amount: { key: 'amount', label: 'On this sheet', type: 'aed', total: true, card: 'amount' },
  calculation: { key: 'calculation', label: 'Calculation', render: say('calculation') }, eligibility: { key: 'eligibility', label: 'Release', render: say('eligibility') }, approval: { key: 'approval', label: 'Approval', render: say('approval'), card: 'status' }, settlement: { key: 'settlement', label: 'Payment', render: say('settlement') },
} satisfies Record<string, Col>

/** How one amount came about, step by step. */
export function Parts({ parts, lines, total, released, paidPct, share, credit }: { parts: EarnedPart[]; lines: EarnedLine[]; total: string; released: string; paidPct?: string; share?: string; credit?: string }) {
  return <>
    {parts.length > 0 && <div data-testid="cm-parts"><DataTable compact cols={[{ key: 'label', label: 'How it is worked out', wrap: true }, { key: 'base', label: 'Worked out on', type: 'num' }, { key: 'amount', label: 'Commission', type: 'aed', total: true }]} rows={parts.map((x, i) => ({ _id: String(i), label: x.label, base: n(x.base), amount: n(x.amount) }))} /></div>}
    {lines.length > 0 && <div data-testid="cm-lines"><DataTable compact cols={[{ key: 'item', label: 'Item', wrap: true, noProfile: true }, { key: 'qty', label: 'Quantity', type: 'num' }, { key: 'sales', label: 'Sales', type: 'aed', total: true }, { key: 'profit', label: 'Gross profit', type: 'aed', total: true }, { key: 'amount', label: 'Commission', type: 'aed', total: true }]}
      rows={lines.map(l => ({ _id: String(l.no), item: `${l.sku} · ${l.name}`, qty: n(l.qty), sales: n(l.sales), profit: n(l.profit), amount: n(l.amount) }))} /></div>}
    <p className="small muted">{tf('Commission {total}, of which {released} is released.', { total: aed(total), released: aed(released) })} {paidPct !== undefined && tf('The invoice is {n}% paid.', { n: String(n(paidPct)) })} {share && n(share) !== 100 ? tf('This person gets {n}% of it.', { n: String(n(share)) }) : ''} {credit && n(credit) !== 100 ? tf('{n}% of the sale is theirs.', { n: String(n(credit)) }) : ''}</p>
  </>
}
export function EarningPop({ e, onClose, actions, remove }: { e: Earning; onClose: () => void; actions?: ReactNode; remove?: ReactNode }) {
  const { openDrawer } = useApp(), d = e.detail
  return <Modal entry title={`${e.docNo} · ${e.salesman}`} onClose={onClose} testid="cm-earning" remove={remove} actions={<>{actions}{e.kind === 'invoice' && <Btn onClick={() => openDrawer({ kind: 'invoice', id: e.refId })} data-testid="cm-open-invoice">Open the invoice</Btn>}<Btn onClick={onClose}>Close</Btn></>}>
    <KV items={[['Policy', e.policy ? `${e.policy} (${tf('version {n}', { n: e.versionNo ?? 1 })})` : t('Adjustment')], ['Period', periodName(e.periodStart, e.periodEnd)], ['Date', fmtDate(e.date)], ['Customer', e.customer ?? '—'], ['Branch', e.branch], ...(e.sellerId !== e.userId ? [['Sold by', e.seller] as [string, ReactNode]] : []),
      ['Calculation', <Status is={e.calculation} />], ['Release', <Status is={e.eligibility} />], ['Approval', <>{<Status is={e.approval} />} {e.sheet?.no}</>], ['Payment', <Status is={e.settlement} />],
      ...(d?.calcOn ? [['Worked out on', fmtDate(d.calcOn)] as [string, ReactNode]] : []), ...(d?.payOn ? [['Pay on', fmtDate(d.payOn)] as [string, ReactNode]] : []), ['Commission', aed(e.calculated)], ['Released', aed(e.released)], ['Approved', aed(e.approved)], ['Paid', aed(n(e.settled) - n(e.inPayroll))], ...(d?.currency && n(d.rate) !== 1 ? [['Currency', tf('{currency} at {rate}', { currency: d.currency, rate: String(n(d.rate)) })] as [string, ReactNode]] : []), ...(e.reason ? [['Reason', e.reason] as [string, ReactNode]] : []), ...(d?.refNo ? [['Reference', d.refNo] as [string, ReactNode]] : [])]} />
    {d && e.kind !== 'adjustment' && <Parts parts={d.parts} lines={d.lines} total={e.calculated} released={e.released} paidPct={e.kind === 'invoice' && !d.logic?.share ? d.paidPct : undefined} share={d.share} credit={d.credit} />}
    {d?.overhead && <p className="small muted" data-testid="cm-overhead">{tf('Gross profit {profit}, less overhead {overhead} ({how}): {left}.', { profit: aed(e.profit), overhead: aed(d.overhead.amount), how: overheadWords(d.overhead), left: aed(n(e.profit) - n(d.overhead.amount)) })}</p>}
    {d?.logic && <LogicSteps d={d.logic} />}
  </Modal>
}
export function EarningsTable({ rows, cols, empty, testid, onOpen, extra }: { rows: Earning[]; cols: (keyof typeof EARNING_COLS)[]; empty: string; testid: string; onOpen?: (e: Earning) => void; extra?: Col[] }) {
  const [open, setOpen] = useState<Earning | null>(null)
  // one amount on a phone's card: what is on this sheet, where that is a column of its own
  return <div data-testid={testid}><DataTable tools cols={[...cols.map((c): Col => c === 'calculated' && cols.includes('amount') ? { ...EARNING_COLS.calculated, card: undefined } : EARNING_COLS[c]), ...(extra ?? [])]} rows={rows.map(earningRow)} onRowClick={r => (onOpen ?? setOpen)(r._e as Earning)} rowName={r => String(r.no)} empty={empty} />
    {open && <EarningPop e={open} onClose={() => setOpen(null)} />}</div>
}
export const salesCount = (k: number) => tCount(k, 'sale', 'sales')
export const qtyText = (v: string) => fmtQty(n(v))
