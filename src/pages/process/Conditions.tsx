import { FindTicks } from '../../components/PagedRows'
import { FolderPlus, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { Btn } from '../../components/ui'
import { MasterSelect } from '../../components/MasterSelect'
import { listComma, t as tx, tf } from '../../lib/i18n'
import type { CondField, Setup, Test, TestOp, When } from '../../lib/process'

/* Process Setup: grouped conditions of an approval rule (22 Dec). "All of" or "any of" a few tests, with groups inside,
   chosen from lists. There is nothing to type but numbers. */

const OP: Record<TestOp, string> = { gt: 'is above', gte: 'is at least', lt: 'is below', lte: 'is up to', between: 'is from … to', empty: 'is not known', yes: 'yes', no: 'no', in: 'is one of', notIn: 'is none of' }
const OPS: Record<CondField['type'], TestOp[]> = { number: ['gt', 'gte', 'lt', 'lte', 'between', 'empty'], yesno: ['yes', 'no'], choice: ['in', 'notIn', 'empty'] }
const DEEPEST = 3
const isGroup = (x: Test | When): x is When => 'join' in x

/** The choices of a field that is picked from a list. */
function choices(f: CondField, s: Setup): { id: string; name: string }[] {
  const plain = (l: string[]) => l.map(x => ({ id: x, name: x }))
  switch (f.of) {
    case 'branch': return s.branches
    case 'warehouse': return s.warehouses
    case 'partyGroup': return s.partyGroups
    case 'role': return s.roles
    case 'category': return plain(s.categories)
    case 'currency': return plain(s.currencies)
    case 'department': return plain(s.departments)
    case 'masterWhat': return s.catalog.masterWhat.map(x => ({ id: x.id, name: tx(x.label) }))
    case 'leaveType': return [{ id: 'Annual', name: tx('Annual leave') }, { id: 'Sick', name: tx('Sick leave') }, { id: 'Unpaid', name: tx('Unpaid leave') }]
    default: return []
  }
}

/** Grouped conditions in plain words. */
export function whenWords(w: When, s: Setup, party: (id: string) => string): string {
  return w.items.map(x => {
    if (isGroup(x)) return `(${whenWords(x, s, party)})`
    const f = s.catalog.fields.find(q => q.id === x.field)
    if (!f) return x.field
    const label = f.label.charAt(0).toLowerCase() + f.label.slice(1), n = (v?: number) => (v ?? 0).toLocaleString('en-US')
    const number = (what: string) => x.op === 'between' ? tf('{what} from {from} to {to}', { what, from: n(x.value), to: n(x.to) }) : `${what} ${tx(OP[x.op])} ${n(x.value)}`
    if (f.type === 'yesno') return x.op === 'yes' ? label : tf('not: {what}', { what: label })
    if (x.op === 'empty') return tf('{what} is not known', { what: label })
    if (f.type === 'choice') return `${label} ${tx(OP[x.op])} ${(x.values ?? []).map(v => f.of === 'party' ? party(v) : choices(f, s).find(c => c.id === v)?.name ?? v).join(listComma())}`
    if (x.field === 'recentTotal') { const d = x.days ?? 1, l = d === 1 ? tx('total of today for the same customer, supplier or employee') : tf('total over {n} days for the same customer, supplier or employee', { n: d }); return number(l) }
    return number(label)
  }).join(tx(w.join === 'all' ? ' and ' : ' or '))
}

/** What still has to be filled in, in words; empty when the conditions are complete. */
export function whenProblem(w: When | undefined): string {
  if (!w) return ''
  if (!w.items.length) return tx('A group of conditions is empty: add a condition or remove the group.')
  for (const x of w.items) {
    if (isGroup(x)) { const p = whenProblem(x); if (p) return p; continue }
    if (['gt', 'gte', 'lt', 'lte', 'between'].includes(x.op) && x.value === undefined) return tx('Enter the number of each condition.')
    if (x.field === 'recentTotal' && !(Number.isInteger(x.days) && x.days! >= 1 && x.days! <= 90)) return tx('Enter over how many days the total is counted, from 1 to 90.')
    if (x.op === 'between' && (x.to === undefined || x.to < x.value!)) return tx('A condition’s range ends before it starts.')
    if ((x.op === 'in' || x.op === 'notIn') && !x.values?.length) return tx('Choose at least one value for each condition.')
  }
  return ''
}

/** A total over days starts with a week. */
const DAYS = (id: string) => id === 'recentTotal' ? { days: 7 } : {}
const firstTest = (fields: CondField[]): Test => ({ field: fields[0]!.id, op: OPS[fields[0]!.type][0]! })
export const newGroup = (fields: CondField[]): When => ({ join: 'any', items: [firstTest(fields)] })

export function WhenEditor({ w, onChange, onRemove, fields, setup, docType, path = '0', depth = 1 }: { w: When; onChange: (w: When) => void; onRemove: () => void; fields: CondField[]; setup: Setup; docType: string; path?: string; depth?: number }) {
  const put = (i: number, x: Test | When) => onChange({ ...w, items: w.items.map((o, j) => j === i ? x : o) })
  const drop = (i: number) => onChange({ ...w, items: w.items.filter((_, j) => j !== i) })
  return (
    <div className="ps-when" data-testid={`ps-when-${path}`}>
      <div className="ps-when-head">
        <select value={w.join} onChange={e => onChange({ ...w, join: e.target.value as When['join'] })} aria-label={tx('How these conditions are joined')} data-testid={`ps-when-join-${path}`}><option value="any">{tx('Any of these is enough')}</option><option value="all">{tx('All of these must hold')}</option></select>
        <button type="button" className="link small" onClick={onRemove} data-testid={`ps-when-del-${path}`}>{tx('Remove group')}</button>
      </div>
      {w.items.map((x, i) => isGroup(x)
        ? <WhenEditor key={i} w={x} onChange={g => put(i, g)} onRemove={() => drop(i)} fields={fields} setup={setup} docType={docType} path={`${path}-${i}`} depth={depth + 1} />
        : <TestRow key={i} t={x} onChange={t => put(i, t)} onRemove={() => drop(i)} fields={fields} setup={setup} docType={docType} id={`${path}-${i}`} />)}
      <div className="inline-form">
        <Btn size="sm" icon={<Plus size={14} />} disabled={w.items.length >= 20} onClick={() => onChange({ ...w, items: [...w.items, firstTest(fields)] })} data-testid={`ps-when-add-${path}`}>{tx('Add condition')}</Btn>
        {depth < DEEPEST && <Btn size="sm" icon={<FolderPlus size={14} />} disabled={w.items.length >= 20} onClick={() => onChange({ ...w, items: [...w.items, { join: w.join === 'any' ? 'all' : 'any', items: [firstTest(fields)] }] })} data-testid={`ps-when-group-${path}`}>{tx('Add group')}</Btn>}
      </div>
    </div>
  )
}

function TestRow({ t, onChange, onRemove, fields, setup, docType, id }: { t: Test; onChange: (t: Test) => void; onRemove: () => void; fields: CondField[]; setup: Setup; docType: string; id: string }) {
  const f = fields.find(x => x.id === t.field) ?? fields[0]!
  const amount = (k: 'value' | 'to', label: string) => <input type="number" step="any" value={t[k] ?? ''} aria-label={tx(label)} onChange={e => onChange({ ...t, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} data-testid={`ps-when-${k}-${id}`} />
  const vals = t.values ?? []
  const pick = (v: string) => onChange({ ...t, values: vals.includes(v) ? vals.filter(x => x !== v) : [...vals, v] })
  return (
    <div className="ps-when-row" data-testid={`ps-when-row-${id}`}>
      <select value={t.field} aria-label={tx('Condition')} onChange={e => { const n = fields.find(x => x.id === e.target.value)!; onChange({ field: n.id, op: OPS[n.type][0]!, ...DAYS(n.id) }) }} data-testid={`ps-when-field-${id}`}>{fields.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <select value={t.op} aria-label={tx('Comparison')} onChange={e => { const op = e.target.value as TestOp; onChange({ field: t.field, op, ...(t.days === undefined ? {} : { days: t.days }), ...(f.type === 'number' && op !== 'empty' ? { value: t.value } : {}), ...(f.type === 'choice' && op !== 'empty' ? { values: vals } : {}) }) }} data-testid={`ps-when-op-${id}`}>{OPS[f.type].map(o => <option key={o} value={o}>{tx(OP[o])}</option>)}</select>
      {f.type === 'number' && t.op !== 'empty' && <span className="ps-when-num">{amount('value', 'Number')}{t.op === 'between' && <> {tx('to')} {amount('to', 'Up to')}</>} <span className="small muted">{f.unit}</span></span>}
      {t.field === 'recentTotal' && <span className="ps-when-num ps-when-days">{tx('over')} <input type="number" min={1} max={90} step={1} value={t.days ?? ''} aria-label={tx('Days, today included')} onChange={e => onChange({ ...t, days: e.target.value === '' ? undefined : Number(e.target.value) })} data-testid={`ps-when-days-${id}`} /> <span className="small muted">{tx('days, today included')}</span></span>}
      <button type="button" className="btn btn-ghost" aria-label={tx('Remove condition')} onClick={onRemove} data-testid={`ps-when-rm-${id}`}><Trash2 size={15} /></button>
      {t.field === 'recentTotal' && <p className="small muted ps-when-vals">{tx('Adds up this document and those of the same kind that already went ahead for the same customer, supplier or employee, in every branch. Drafts, cancelled and rejected ones are left out.')}</p>}
      {f.type === 'choice' && t.op !== 'empty' && (f.of === 'party' ? <PartyPick vals={vals} onPick={pick} docType={docType} setup={setup} id={id} />
        : <div className="ps-checks ps-when-vals"><FindTicks items={choices(f, setup)} text={c => c.name} ticked={c => vals.includes(c.id)} label={f.label} testid={`ps-when-val-${id}`} row={c => <label key={c.id} className="ps-check"><input type="checkbox" checked={vals.includes(c.id)} onChange={() => pick(c.id)} data-testid={`ps-when-val-${id}-${c.id}`} /> {c.name}</label>} />
          {!choices(f, setup).length && <span className="small muted">{f.of === 'department' ? tx('No department is set yet: open Approvers to give your users a department.') : tx('There is nothing to choose from yet.')}</span>}</div>)}
    </div>
  )
}

/** Customers (sales) or suppliers (purchases), added one by one from the usual searchable list with "+ New". */
export function PartyPick({ vals, onPick, docType, setup, id }: { vals: string[]; onPick: (v: string) => void; docType: string; setup: Setup; id: string }) {
  const { idx } = useApp()
  const buy = docType === 'purchase_order' || docType === 'purchase_return'
  const list = buy ? idx.data.suppliers : idx.data.customers
  const name = (v: string) => list.find(p => p.id === v)?.name ?? setup.parties.find(p => p.id === v)?.name ?? v
  return <div className="ps-when-vals">
    {vals.map(v => <span key={v} className="chip-lite">{name(v)} <button type="button" className="link small" aria-label={tf('Remove {name}', { name: name(v) })} onClick={() => onPick(v)}>×</button></span>)}
    <MasterSelect kind={buy ? 'supplier' : 'customer'} noOpen value="" onChange={v => { if (v && !vals.includes(v)) onPick(v) }} testid={`ps-when-party-${id}`}>
      <option value="">{buy ? tx('Add a supplier…') : tx('Add a customer…')}</option>{list.filter(p => !vals.includes(p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</MasterSelect>
  </div>
}
