/* CRM › Forecast & Targets (stage 2b): targets by person, team, branch and company, beside the monthly sales targets. */
import { useMemo, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/store'
import { removeGoalOnServer, saveGoalOnServer } from '../../lib/server'
import { METRICS, PERIODS, goalLines, goalRow, isCurrent, isMoney, periodChoices, periodLabel, periodStart, removeGoal, saveGoal, type Goal, type GoalIn, type GoalMetric, type GoalPace, type GoalPeriod, type GoalScope } from '../../lib/goals'
import { DataTable } from '../../components/DataTable'
import { MasterSelect } from '../../components/MasterSelect'
import { Badge, Btn, Field, Modal, Section } from '../../components/ui'
import { fmtAED, today } from '../../lib/util'
import { t as tr, tf } from '../../lib/i18n'

const PACE: Record<GoalPace, 'green' | 'teal' | 'amber' | 'red' | 'neutral'> = { Achieved: 'green', 'On track': 'teal', Behind: 'amber', Missed: 'red', 'Not started': 'neutral' }
const SCOPES: { id: GoalScope; label: string }[] = [{ id: 'person', label: 'A salesperson' }, { id: 'team', label: 'A team' }, { id: 'branch', label: 'A branch' }, { id: 'company', label: 'The whole company' }]
const metricLabel = (m: GoalMetric) => METRICS.find(x => x.id === m)!.label
const amountText = (g: GoalIn, v: number) => (isMoney(g.metric) ? fmtAED(v) : v.toLocaleString('en-US', { maximumFractionDigits: 2 }))

function GoalPop({ first, onClose, onSave, busy }: { first?: Goal; onClose: () => void; onSave: (g: GoalIn) => void; busy: boolean }) {
  const { idx, branchesAllowed } = useApp(), d = idx.data
  const people = (d.salesmen ?? []).filter(s => s.active || s.id === first?.scopeId), teams = d.salesGoalTeams ?? []
  const allBranches = branchesAllowed === 'all', branches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id) || b.id === first?.scopeId)
  const [g, setG] = useState<GoalIn>(first ?? { scope: 'person', scopeId: people[0]?.id ?? '', metric: 'revenue', period: 'quarter', starts: periodStart('quarter', today().slice(0, 7)), sku: '', category: '', amount: 0 })
  const [amount, setAmount] = useState(first ? String(first.amount) : ''), [by, setBy] = useState<'all' | 'item' | 'category'>(first?.sku ? 'item' : first?.category ? 'category' : 'all')
  // a person's sales for a month is their monthly target, set on this page already
  const noMonth = (x: GoalIn) => x.scope === 'person' && x.metric === 'revenue'
  const put = (x: Partial<GoalIn>) => setG(o => { const n = { ...o, ...x }; if (noMonth(n) && n.period === 'month') { n.period = 'quarter'; n.starts = periodStart('quarter', n.starts) } return n })
  const scope = (s: GoalScope) => put({ scope: s, scopeId: s === 'person' ? people[0]?.id ?? '' : s === 'team' ? teams[0]?.id ?? '' : s === 'branch' ? branches[0]?.id ?? '' : '' })
  const list = g.scope === 'person' ? people : g.scope === 'team' ? teams : branches
  const starts = [...new Set([...(first?.period === g.period ? [first.starts] : []), ...periodChoices(g.period)])].sort()
  const cats = [...new Set(d.items.map(i => i.category).filter(Boolean))].sort(), v = Number(amount)
  const problem = g.scope !== 'company' && !g.scopeId ? tr('Choose who the target is for.') : g.metric === 'quantity' && by === 'item' && !g.sku ? tr('Choose the item.') : g.metric === 'quantity' && by === 'category' && !g.category ? tr('Choose the category.')
    : !(v > 0) ? tr('Enter the target.') : g.metric === 'new_customers' && !Number.isInteger(v) ? tr('New customers is a whole number.') : ''
  const next: GoalIn = { ...g, amount: v, sku: g.metric === 'quantity' && by === 'item' ? g.sku : '', category: g.metric === 'quantity' && by === 'category' ? g.category : '' }
  return <Modal help="crm:forecast#Set the targets" entry title={first ? 'Change the target' : 'New target'} onClose={onClose} testid="goal-form" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !!problem} title={problem || undefined} onClick={() => onSave(next)} data-testid="goal-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Target for" required><select value={g.scope} onChange={e => scope(e.target.value as GoalScope)} data-testid="goal-scope">{SCOPES.filter(s => (s.id !== 'team' || teams.length > 0) && (s.id !== 'company' || allBranches || g.scope === 'company')).map(s => <option key={s.id} value={s.id}>{tr(s.label)}</option>)}</select></Field>
      {g.scope !== 'company' && <Field label={g.scope === 'person' ? 'Salesperson' : g.scope === 'team' ? 'Sales team' : 'Branch'} required><select value={g.scopeId} onChange={e => put({ scopeId: e.target.value })} data-testid="goal-who">{list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      <Field label="Measured on" required><select value={g.metric} onChange={e => put({ metric: e.target.value as GoalMetric })} data-testid="goal-metric">{METRICS.filter(m => m.id !== 'profit' || !d.costRestricted || g.metric === 'profit').map(m => <option key={m.id} value={m.id}>{tr(m.label)}</option>)}</select></Field>
      {g.metric === 'quantity' && <Field label="Which products"><select value={by} onChange={e => setBy(e.target.value as typeof by)} data-testid="goal-products"><option value="all">{tr('Every product')}</option><option value="item">{tr('One item')}</option><option value="category">{tr('One category')}</option></select></Field>}
      {g.metric === 'quantity' && by === 'item' && <Field label="Item" required><MasterSelect kind="item" value={g.sku} onChange={sku => put({ sku })} testid="goal-item"><option value="">{tr('Choose…')}</option>{d.items.map(i => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}</option>)}</MasterSelect></Field>}
      {g.metric === 'quantity' && by === 'category' && <Field label="Category" required><select value={g.category} onChange={e => put({ category: e.target.value })} data-testid="goal-category"><option value="">{tr('Choose…')}</option>{cats.map(c => <option key={c}>{c}</option>)}</select></Field>}
      <Field label="Runs for" required><select value={g.period} onChange={e => put({ period: e.target.value as GoalPeriod, starts: periodStart(e.target.value as GoalPeriod, today().slice(0, 7)) })} data-testid="goal-period">{PERIODS.filter(p => p.id !== 'month' || !noMonth(g)).map(p => <option key={p.id} value={p.id}>{tr(p.label)}</option>)}</select></Field>
      <Field label="Period" required><select value={g.starts} onChange={e => put({ starts: e.target.value })} data-testid="goal-starts">{starts.map(s => <option key={s} value={s}>{periodLabel(g.period, s)}</option>)}</select></Field>
      <Field label={isMoney(g.metric) ? 'Target (AED, before VAT)' : 'Target (number)'} required><input type="number" min={0} step={g.metric === 'new_customers' ? 1 : 'any'} value={amount} onChange={e => setAmount(e.target.value)} data-testid="goal-amount" /></Field>
    </div>
    {noMonth(g) && <p className="small muted" data-testid="goal-month-note">{tr('A salesperson\'s sales for one month is their monthly sales target, set with Set targets on this page.')}</p>}
  </Modal>
}

export function GoalsSection() {
  const { idx, act, user, busy, can, openDrawer, server, serverAct } = useApp(), d = idx.data
  const [pop, setPop] = useState<Goal | 'new' | null>(null), [del, setDel] = useState<Goal | null>(null), [sel, setSel] = useState<string | null>(null), [old, setOld] = useState(false)
  const canEdit = can('sales', 'create') && can('sales', 'post'), goals = d.salesGoals ?? []
  // a role without sales or cost cannot be told what was sold or earned: it says so rather than showing zero
  const seesSales = can('sales', 'view') || can('finance', 'view')
  const rows = useMemo(() => goals.filter(g => old || isCurrent(g)).map(g => goalRow(idx, g)), [idx, goals, old]) // eslint-disable-line react-hooks/exhaustive-deps
  const hidden = (g: Goal) => !seesSales || (g.metric === 'profit' && !!d.costRestricted)
  const nameOf = (g: Goal) => g.scope === 'company' ? tr('The whole company') : g.name
  const what = (g: GoalIn) => `${tr(metricLabel(g.metric))}${g.sku ? ` · ${idx.items.get(g.sku)?.name ?? g.sku}` : g.category ? ` · ${g.category}` : ''}`
  const save = (g: GoalIn) => {
    const id = pop && pop !== 'new' ? pop.id : undefined
    if (server) void serverAct(() => saveGoalOnServer(g, id), 'Target saved.').then(r => { if (r !== undefined) setPop(null) })
    else if (act(dd => saveGoal(dd, g, user.id, id), 'Target saved.')) setPop(null)
  }
  const remove = (g: Goal) => { if (server) void serverAct(() => removeGoalOnServer(g.id), 'Target removed.').then(r => { if (r !== undefined) setDel(null) }); else if (act(dd => removeGoal(dd, g.id, user.id), 'Target removed.')) setDel(null) }
  const chosen = rows.find(r => r.goal.id === sel), past = goals.filter(g => !isCurrent(g)).length
  return <>
    <Section title="Team, branch and longer targets" actions={<>{past > 0 && <label className="check"><input type="checkbox" checked={old} onChange={e => setOld(e.target.checked)} data-testid="goal-past" /> {tr('Show periods that are over')}</label>}
      {canEdit && <Btn variant="primary" icon={<Plus size={15} />} onClick={() => setPop('new')} data-testid="goal-new">New target</Btn>}</>}>
      <p className="small muted">{tr('Sales, gross profit, money collected, products or new customers, for a salesperson, a team, a branch or the company. Achieved is read from the invoices and receipts, before VAT, as in Sales Performance. Click a target to see the documents behind it.')}</p>
      <div data-testid="goal-table"><DataTable tools cols={[
        { key: 'name', label: 'Target for' }, { key: 'what', label: 'Measured on' }, { key: 'period', label: 'Period' }, { key: 'target', label: 'Target', type: 'num', render: r => amountText(r.g as unknown as Goal, Number(r.target)) },
        { key: 'achieved', label: 'Achieved', type: 'num', render: r => r.hide ? <span className="muted">{tr('Not shown to your role')}</span> : amountText(r.g as unknown as Goal, Number(r.achieved)) },
        { key: 'bar', label: 'Progress', noSort: true, noCsv: true, render: r => r.hide ? null : <div className={`fc-bar${Number(r.pct) >= 1 ? ' done' : ''}`} title={tf('{a}% achieved, {b}% of the period gone', { a: Math.round(Number(r.pct) * 100), b: Math.round(Number(r.gone) * 100) })}><i style={{ width: `${Math.max(0, Math.min(100, Number(r.pct) * 100))}%` }} /></div> },
        { key: 'pct', label: '% of target', type: 'pct' }, { key: 'pace', label: 'Status', render: r => r.pace ? <Badge tone={PACE[r.pace as GoalPace]}>{String(r.pace)}</Badge> : null },
      ]} rows={rows.map(({ goal: g, achieved, pct, gone, pace }) => { const hide = hidden(g); return { _id: g.id, g: g as unknown as string, hide: hide ? 1 : 0, name: nameOf(g), what: what(g), period: periodLabel(g.period, g.starts), target: g.amount, achieved: hide ? null : achieved, pct: hide ? null : pct, gone, pace: hide ? '' : pace } })}
        onRowClick={r => setSel(sel === r._id ? null : String(r._id))}
        rowActions={canEdit ? [{ label: 'Change', icon: <Pencil size={15} />, onClick: r => setPop(goals.find(g => g.id === r._id)!) }, { label: 'Remove', icon: <Trash2 size={15} />, onClick: r => setDel(goals.find(g => g.id === r._id)!) }] : undefined}
        empty={goals.length ? 'No target runs now. Tick the box to see the ones that are over.' : canEdit ? 'None yet. New target sets the first one.' : 'None yet. A sales manager sets them here.'} /></div>
    </Section>
    {chosen && !hidden(chosen.goal) && <Section title={`${nameOf(chosen.goal)}: ${what(chosen.goal)}, ${periodLabel(chosen.goal.period, chosen.goal.starts)}`} actions={<Btn onClick={() => setSel(null)}>Close</Btn>}>
      <div data-testid="goal-lines"><DataTable compact tools cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'Document' }, { key: 'customer', label: 'Customer' }, { key: 'amount', label: isMoney(chosen.goal.metric) ? 'Amount' : 'Quantity', type: isMoney(chosen.goal.metric) ? 'aed' : 'num', total: true }]}
        rows={goalLines(idx, chosen.goal).map(l => ({ _id: l.id, inv: l.invoiceId, date: l.date, no: l.no, customer: l.customer, amount: l.amount }))} onRowClick={r => openDrawer({ kind: 'invoice', id: String(r.inv) })} empty="Nothing counts towards it yet." /></div>
    </Section>}
    {pop && <GoalPop first={pop === 'new' ? undefined : pop} busy={busy} onClose={() => setPop(null)} onSave={save} />}
    {del && <Modal ask title="Remove the target?" onClose={() => setDel(null)} actions={<><Btn onClick={() => setDel(null)}>Cancel</Btn><Btn variant="danger" disabled={busy} onClick={() => remove(del)} data-testid="goal-remove-ok">Remove</Btn></>}>
      <p>{nameOf(del)}: {what(del)}, {periodLabel(del.period, del.starts)}, {amountText(del, del.amount)}</p></Modal>}
  </>
}
