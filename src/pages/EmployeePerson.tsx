import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { t as tr, tf, tAttr, tCount } from '../lib/i18n'
import { employeesOnServer, matchPersonOnServer, salesmanNewOnServer, salesmanOnServer, unmatchedOnServer, type SAgent, type SEmpLogin, type SEmpSales, type SEmployees, type SUnmatchedPeople } from '../lib/server'
import type { EmpForm } from '../lib/empform'
import { Badge, Btn, EmptyState, Field, Modal } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import { ListSelect } from '../components/ListSelect'
import { EmployeeSelect } from '../components/EmployeeSelect'

/* 29 Dec, one Employee master: the parts of the employee form about the person rather than their pay (who they report to,
   their sign-in, their sales setup), outside agents, and matching the salesmen and users there already are to employees. */
type Set = (p: Partial<EmpForm>) => void
let kept: SEmployees | null = null
const useStaff = () => {
  const [d, setD] = useState<SEmployees | null>(kept)
  useEffect(() => { let live = true; employeesOnServer('Active').then(r => { kept = r; if (live) setD(r) }, () => undefined); return () => { live = false } }, [])
  return d
}

export function PersonJob({ f, set, id }: { f: EmpForm; set: Set; id?: string }) {
  const d = useStaff()
  return <>
    <Field label="Reports to"><EmployeeSelect value={f.managerId ?? ''} onChange={managerId => set({ managerId: managerId || null })} none={tr('Nobody')} branchId={f.branchId} label={tAttr('Reports to')} testid="emp-manager"
      employees={(d?.rows ?? []).filter(e => e.id !== id).map(e => ({ id: e.id, name: e.name, detail: e.designation || undefined }))} /></Field>
    <Field label="Cost centre" hint="Blank: the one of the department"><ListSelect list="cost_centre" noun="cost centre" blank="The department's" value={f.costCentre ?? ''} onChange={costCentre => set({ costCentre: costCentre || null })} testid="emp-cost-centre" /></Field>
    {id && <Field label="Last working day" hint="Their access stops at the end of this day"><input type="date" value={f.lastDay ?? ''} min={f.joinDate} onChange={e => set({ lastDay: e.target.value || null })} data-testid="emp-last-day" /></Field>}
  </>
}

const noLogin: SEmpLogin = { on: false, email: '', username: '', roleId: '', branches: [], password: '' }
const noSales: SEmpSales = { on: false, code: '', area: '', branchId: null, target: '0' }
export function PersonAccess({ f, set, was, linked }: { f: EmpForm; set: Set; was?: { login: SEmpLogin | null; sales: SEmpSales | null }; /** another user was just picked: their own sign-in and setup stay */ linked: boolean }) {
  const { idx, branchesAllowed } = useApp()
  const d = useStaff()
  if (linked) return null
  const l = f.login ?? was?.login ?? noLogin, s = f.sales ?? was?.sales ?? noSales
  const login = (p: Partial<SEmpLogin>) => set({ login: { ...l, password: l.password ?? '', ...p } }), sales = (p: Partial<SEmpSales>) => set({ sales: { ...s, ...p } })
  const roles = d?.roles ?? [], mine = !l.roleId || roles.some(r => r.id === l.roleId)
  const branches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id) || (l.branches !== 'all' && l.branches.includes(b.id)))
  const has = !!was?.login
  return <div className="emp-access">
    <fieldset className="emp-block" data-testid="emp-login">
      <label className="check"><input type="checkbox" checked={l.on} disabled={has && !mine} onChange={e => login({ on: e.target.checked, ...(e.target.checked && !has ? { email: l.email || f.email, branches: l.branches.length ? l.branches : [f.branchId] } : {}) })} data-testid="emp-login-on" /> <b>{tr('Can sign in to PROfixs')}</b></label>
      {has && !mine && <p className="small muted">{tf('They sign in as {role}. Only an Owner changes this sign-in.', { role: was.login!.roleName ?? '' })}</p>}
      {l.on && mine && <div className="form-grid">
        <Field label="Username" hint="A username, an email or both"><input value={l.username} onChange={e => login({ username: e.target.value.trim() })} autoComplete="off" data-testid="emp-login-username" /></Field>
        <Field label="Sign-in email"><input type="email" value={l.email} onChange={e => login({ email: e.target.value.trim() })} autoComplete="off" data-testid="emp-login-email" /></Field>
        <Field label="Role" required><select value={l.roleId} onChange={e => login({ roleId: e.target.value })} data-testid="emp-login-role"><option value="">{tr('Choose…')}</option>{roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Field label={has ? 'New password' : 'Starting password'} required={!has} hint={has ? 'Leave blank to keep the one they have' : 'They change it when they first sign in'}><input type="password" value={l.password ?? ''} onChange={e => login({ password: e.target.value })} autoComplete="new-password" data-testid="emp-login-password" /></Field>
        <div className="field emp-branches" role="group" aria-label={tAttr('Works in')}><span className="label">{tr('Works in')}</span>
          <div className="emp-branch-row">
            {(branchesAllowed === 'all' || l.branches === 'all') && <label className="check"><input type="checkbox" checked={l.branches === 'all'} onChange={e => login({ branches: e.target.checked ? 'all' : [f.branchId] })} data-testid="emp-login-all" /> {tr('All branches')}</label>}
            {l.branches !== 'all' && branches.map(b => <label key={b.id} className="check"><input type="checkbox" checked={l.branches.includes(b.id)} onChange={e => login({ branches: e.target.checked ? [...l.branches as string[], b.id] : (l.branches as string[]).filter(x => x !== b.id) })} data-testid={`emp-login-br-${b.id}`} /> {b.name}</label>)}
          </div></div>
      </div>}
    </fieldset>
    <fieldset className="emp-block" data-testid="emp-sales">
      <label className="check"><input type="checkbox" checked={s.on} onChange={e => sales({ on: e.target.checked, ...(e.target.checked && !was?.sales ? { branchId: f.branchId } : {}) })} data-testid="emp-sales-on" /> <b>{tr('Sales representative')}</b> <span className="small muted">{tr('Can be chosen as the salesman on every sale')}</span></label>
      {s.on && <div className="form-grid"><SalesFields s={s} set={sales} testid="emp-sales" /></div>}
    </fieldset>
  </div>
}

function SalesFields({ s, set, testid }: { s: SEmpSales; set: (p: Partial<SEmpSales>) => void; testid: string }) {
  const { idx } = useApp()
  return <>
    <Field label="Code" hint="Blank: the next number"><input value={s.code} onChange={e => set({ code: e.target.value.toUpperCase() })} placeholder="SM-001" data-testid={`${testid}-code`} /></Field>
    <Field label="Area / route"><input value={s.area} onChange={e => set({ area: e.target.value })} data-testid={`${testid}-area`} /></Field>
    <Field label="Sales branch"><MasterSelect kind="branch" newOnServer value={s.branchId ?? ''} onChange={v => set({ branchId: v || null })} testid={`${testid}-branch`}><option value="">{tr('All branches')}</option>{idx.data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
    <Field label="Monthly target (AED, before VAT)"><input value={s.target} onChange={e => set({ target: e.target.value })} inputMode="decimal" data-testid={`${testid}-target`} /></Field>
  </>
}

/** An outside agent: sells for the company, with no pay, visa or sign-in. Not on the payroll. */
export function AgentForm({ start, agent, onSaved }: { start: { name: string; phone: string }; agent?: SAgent; onSaved: (id: string) => void }) {
  const { busy, serverAct } = useApp()
  const [f, setF] = useState({ name: agent?.name ?? start.name, phone: agent?.phone ?? start.phone, active: agent?.active ?? true, sales: { ...noSales, ...(agent ? { code: agent.code, area: agent.area, branchId: agent.branchId, target: String(Number(agent.target)) } : {}), on: true } as SEmpSales })
  const body = { code: f.sales.code, area: f.sales.area, branchId: f.sales.branchId ?? undefined, phone: f.phone, target: Number(f.sales.target) || 0 }
  const save = () => void serverAct(() => agent ? salesmanOnServer(agent.id, { ...body, active: f.active }).then(() => ({ id: agent.id })) : salesmanNewOnServer({ ...body, name: f.name }), tf('{name} saved.', { name: f.name })).then(r => { if (r) onSaved(r.id) })
  return <div data-testid="agent-form">
    <p className="small muted">{tr('An outside agent sells for you but is not on the payroll and does not sign in.')}</p>
    <div className="form-grid">
      <Field label="Name" required><input value={f.name} readOnly={!!agent} onChange={e => setF({ ...f, name: e.target.value })} data-testid="agent-name" /></Field>
      <Field label="Phone"><input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} data-testid="agent-phone" /></Field>
      <SalesFields s={f.sales} set={p => setF(x => ({ ...x, sales: { ...x.sales, ...p } }))} testid="agent" />
      {agent && <label className="check-row"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="agent-active" /> {tr('Active')}</label>}
    </div>
    <div className="inline-form"><Btn variant="primary" disabled={busy || !f.name.trim() || !(Number(f.sales.target || 0) >= 0)} onClick={save} data-testid="agent-save">Save</Btn></div>
  </div>
}
export const AgentPopup = ({ agent, onClose, onSaved }: { agent: SAgent; onClose: () => void; onSaved: () => void }) =>
  <Modal title={agent.name} wide onClose={onClose} actions={<Btn onClick={onClose}>Cancel</Btn>} help="hr:employees#Add an outside agent"><AgentForm start={{ name: '', phone: '' }} agent={agent} onSaved={onSaved} /></Modal>

const WHY: Record<string, string> = { email: 'same email', phone: 'same phone', name: 'same or similar name' }
/** The salesmen and users with no employee record. Each is decided by a person: nothing is linked by itself. */
export function MatchPeople({ onClose, onChanged, onRecord }: { onClose: () => void; onChanged: () => void; onRecord: (p: SUnmatchedPeople['people'][number]) => void }) {
  const { busy, serverAct } = useApp()
  const [d, setD] = useState<SUnmatchedPeople | null>(null)
  const [pick, setPick] = useState<Record<string, string>>({})
  const load = () => unmatchedOnServer().then(setD, () => setD({ people: [], employees: [] }))
  useEffect(() => { void load() }, [])
  const done = (p: SUnmatchedPeople['people'][number], b: Parameters<typeof matchPersonOnServer>[1]) => void serverAct(() => matchPersonOnServer(p.id, b), r => r.policies.length ? tf('{name} is linked. The commission policies {list} still name the old salesman: add {name} to them.', { name: r.name, list: r.policies.join(', ') })
    : b.as === 'employee' ? tf('{name} is linked.', { name: r.name }) : tf('{name} saved.', { name: r.name })).then(r => { if (r) { void load(); onChanged() } })
  return <Modal wide title={tr('Match people to employees')} onClose={onClose} testid="match" help="hr:employees#Match existing salesmen and users" actions={<Btn onClick={onClose} data-testid="match-close">Close</Btn>}>
    <p className="small muted">{tr('These salesmen and users have no employee record. Say who each one is. Nothing is linked until you click, and posted invoices never change.')}</p>
    {d && !d.people.length && <EmptyState title={tr('Everyone is matched')}>{tr('Every salesman and user is an employee, an outside agent or marked as not an employee.')}</EmptyState>}
    {d && d.people.length > 0 && <p className="small">{tCount(d.people.length, 'person', 'people')}</p>}
    <div className="match-list">{d?.people.map(p => {
      const emp = pick[p.id] ?? p.suggestions[0]?.empId ?? '', why = p.suggestions.find(s => s.empId === emp)?.why ?? [], e = d.employees.find(x => x.id === emp)
      const options = d.employees.filter(x => p.agent || !x.signsInAs)
      return <div key={p.id} className="match-row" data-testid={`match-${p.id}`}>
        <div className="match-who"><b>{p.name}</b>{p.kind === 'staff' && <Badge tone="amber">{tr('Added by Sales')}</Badge>}
          <div className="small muted">{[p.agent ? tr('Salesman, no sign-in') : `${tr('Signs in')}: ${p.roleName}`, p.code, p.email, p.phone, p.invoices ? tCount(p.invoices, 'invoice', 'invoices') : ''].filter(Boolean).join(' · ')}</div></div>
        <div className="match-pick"><select value={emp} onChange={x => setPick({ ...pick, [p.id]: x.target.value })} aria-label={tf('Employee for {name}', { name: p.name })} data-testid={`match-emp-${p.id}`}><option value="">{tr('Choose the employee…')}</option>
          {options.map(x => <option key={x.id} value={x.id}>{x.empNo} · {x.name}{x.status === 'Left' ? ` (${tr('Left')})` : ''}</option>)}</select>
          <div className="small muted">{why.length ? `${tr('Suggested')}: ${why.map(w => tr(WHY[w]!)).join(', ')}` : ''}{e?.signsInAs && p.agent ? ` ${tf('Signs in as {name}: customers and open orders move there, and this salesman is switched off.', { name: e.signsInAs })}` : ''}</div></div>
        <div className="match-acts">
          {emp && <Btn size="sm" variant="primary" disabled={busy} onClick={() => done(p, { as: 'employee', empId: emp })} data-testid={`match-link-${p.id}`}>Same person</Btn>}
          <Btn size="sm" onClick={() => onRecord(p)} data-testid={`match-new-${p.id}`}>New employee record</Btn>
          {p.agent && <Btn size="sm" variant="ghost" disabled={busy} onClick={() => done(p, { as: 'agent' })} data-testid={`match-agent-${p.id}`}>External agent</Btn>}
          {!p.agent && <Btn size="sm" variant="ghost" disabled={busy} onClick={() => done(p, { as: 'other' })} data-testid={`match-other-${p.id}`}>Not an employee</Btn>}
        </div></div>
    })}</div>
  </Modal>
}
