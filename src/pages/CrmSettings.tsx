/* CRM › CRM Settings (CRM stage 0): the pipeline stages, the sales teams, and, on the server, giving records whose owner
   was typed as a name to the right user. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Pencil, Plus, Save, Workflow } from 'lucide-react'
import { useApp } from '../lib/store'
import type { Route } from '../lib/store'
import { showFlow } from '../lib/process'
import { t as tr, tf } from '../lib/i18n'
import { crmLimitsOnServer, crmMatchOwnerOnServer, crmOutcomesOnServer, crmStagesOnServer, crmTeamOnServer, crmUnmatchedOnServer, type SUnmatched } from '../lib/server'
import { saveInactiveDays, saveStages, saveTeam, setupOf, stageDefs, stagesProblem, type CrmTeam, type DealStageDef } from '../lib/stages'
import { ACTIVITY_TYPES } from '../lib/crm'
import { allOutcomes, outcomesProblem, saveOutcomes, type Outcome } from '../lib/outcomes'
import { WrapSelect } from '../components/MasterSelect'
import { MessageTemplates } from './crm/MessageTemplates'
import { Badge, Btn, EmptyState, Field, Modal, PageHeader, Section } from '../components/ui'

type Tab = 'templates' | 'stages' | 'outcomes' | 'teams' | 'owners'
export function CrmSettingsPage() {
  const { idx, server, can, branchesAllowed, navigate } = useApp()
  const setup = idx.data.crmSetup
  const canEdit = server ? !!setup?.canEdit : can('crm', 'post') && can('crm', 'export')
  const mayMatch = server && canEdit && branchesAllowed === 'all' && setup?.scope === 'all'
  const [tab, setTab] = useState<Tab>('stages')
  return (
    <div className="settings">
      <PageHeader title="CRM Settings" subtitle={<span className="muted">{tr('The stages of your sales pipeline and the sales teams. The CRM screens and figures use them.')}</span>} />
      {canEdit && <div className="seg role-tabs" role="tablist" data-testid="crm-set-tabs">
        {([['stages', 'Pipeline stages'], ['outcomes', 'Activity outcomes'], ['teams', 'Sales teams'], ...(server ? [['templates', 'Message templates']] : []), ...(mayMatch ? [['owners', 'Match owners']] : [])] as [Tab, string][]).map(([k, label]) =>
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`crm-tab-${k}`}>{tr(label)}</button>)}
      </div>}
      {tab === 'stages' ? <><Stages canEdit={canEdit} /><Limits canEdit={canEdit} />{server && can('settings', 'create') && <Section title="Automatic actions" actions={<Btn size="sm" icon={<Workflow size={14} />} onClick={() => { showFlow('crm'); navigate({ module: 'settings', page: 'process' } as Route) }} data-testid="crm-auto-open">Open Workflow Studio</Btn>}>
        <p className="small muted">{tr('What PROfix does by itself for leads, deals and customers, such as a follow-up before a quotation expires or a message when a new lead waits too long, is set in Workflow Studio, under CRM.')}</p></Section>}</> : tab === 'templates' ? <MessageTemplates /> : tab === 'outcomes' ? <Outcomes /> : tab === 'teams' ? <Teams /> : <Owners />}
    </div>
  )
}

/* ================= the stages ================= */
function Stages({ canEdit }: { canEdit: boolean }) {
  const { idx, act, server, serverAct, user, busy } = useApp()
  const saved = stageDefs(idx.data)
  const [draft, setDraft] = useState<DealStageDef[] | null>(null)
  const rows = draft ?? saved
  const deals = (key: string) => (key ? idx.data.deals.filter(d => d.stage === key).length : 0)
  const set = (i: number, patch: Partial<DealStageDef>) => setDraft(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const swap = (i: number, k: number) => { const next = [...rows]; [next[i], next[k]] = [next[k], next[i]]; setDraft(next) }
  const problem = draft ? stagesProblem(draft) : null
  const save = async () => {
    if (!draft) return
    if (server) { if (await serverAct(() => crmStagesOnServer(draft), 'Pipeline stages saved.') !== undefined) setDraft(null) }
    else if (act(d => saveStages(d, draft, user.id), 'Pipeline stages saved.') !== false) setDraft(null)
  }
  return <Section title="Pipeline stages" actions={canEdit ? <Btn size="sm" icon={<Plus size={14} />} onClick={() => setDraft([...rows, { key: '', label: '', probability: 50, committed: false, active: true }])} data-testid="stage-add">Add a stage</Btn> : undefined}>
    <p className="small muted">{tr('A deal moves through the open stages in this order, then to Won or Lost, which are always there. The chance of winning weights the pipeline and the forecast.')}</p>
    <div className="table-wrap"><table className="dt line-table stage-table" data-testid="stage-table">
      <thead><tr>{canEdit && <th>{tr('Order')}</th>}<th>{tr('Stage')}</th><th className="num">{tr('Chance of winning %')}</th><th>{tr('Committed in the forecast')}</th><th className="num">{tr('Deals now')}</th><th>{tr('In use')}</th></tr></thead>
      <tbody>{rows.map((s, i) => <tr key={s.key || `new-${i}`} data-testid={`stage-row-${i}`}>
        {canEdit && <td><span className="row-btns">
          <Btn size="sm" variant="ghost" icon={<ArrowUp size={14} />} disabled={i === 0} aria-label={tf('Move {name} up', { name: s.label })} onClick={() => swap(i, i - 1)} data-testid={`stage-up-${i}`} />
          <Btn size="sm" variant="ghost" icon={<ArrowDown size={14} />} disabled={i === rows.length - 1} aria-label={tf('Move {name} down', { name: s.label })} onClick={() => swap(i, i + 1)} data-testid={`stage-down-${i}`} /></span></td>}
        <td>{canEdit ? <input className="cell-in" value={s.label} maxLength={40} aria-label={tr('Stage name')} onChange={e => set(i, { label: e.target.value })} data-testid={`stage-name-${i}`} /> : s.label}</td>
        <td className="num">{canEdit ? <input className="cell-in num" type="number" min={0} max={100} step={1} value={Number.isNaN(s.probability) ? '' : s.probability} aria-label={tf('Chance of winning at {name}', { name: s.label })} onChange={e => set(i, { probability: e.target.value === '' ? NaN : Number(e.target.value) })} data-testid={`stage-prob-${i}`} /> : `${s.probability}%`}</td>
        <td><input type="checkbox" checked={s.committed} disabled={!canEdit} aria-label={tf('{name} counts as committed', { name: s.label })} onChange={e => set(i, { committed: e.target.checked })} data-testid={`stage-commit-${i}`} /></td>
        <td className="num">{deals(s.key)}</td>
        {/* a stage with deals in it stays in use; an unsaved one is taken out again */}
        <td>{!s.key ? <Btn size="sm" variant="ghost" onClick={() => setDraft(rows.filter((_, j) => j !== i))} data-testid={`stage-remove-${i}`}>Remove</Btn>
          : <input type="checkbox" checked={s.active} disabled={!canEdit || (s.active && deals(s.key) > 0)} title={s.active && deals(s.key) > 0 ? tr('Move its deals to another stage first') : undefined} aria-label={tf('{name} is in use', { name: s.label })} onChange={e => set(i, { active: e.target.checked })} data-testid={`stage-active-${i}`} />}</td>
      </tr>)}
      {['Won', 'Lost'].map(k => <tr key={k} className="muted">{canEdit && <td />}<td>{tr(k)}</td><td className="num">{k === 'Won' ? '100%' : '0%'}</td><td>{tr('Always there')}</td><td className="num">{deals(k)}</td><td /></tr>)}</tbody>
    </table></div>
    {draft && <div className="save-bar" data-testid="stage-unsaved"><span role={problem ? 'alert' : undefined}>{problem ? tr(problem) : tr('Stages: changes not saved yet.')}</span>
      <Btn size="sm" variant="ghost" onClick={() => setDraft(null)} data-testid="stage-discard">Discard</Btn>
      <Btn size="sm" variant="primary" icon={<Save size={14} />} disabled={busy || !!problem} onClick={() => void save()} data-testid="stage-save">Save stages</Btn></div>}
  </Section>
}

/* ================= what may come of an activity ================= */
function Outcomes() {
  const { idx, act, server, serverAct, busy } = useApp()
  const [draft, setDraft] = useState<Outcome[] | null>(null)
  const rows = draft ?? allOutcomes(idx.data), problem = draft ? outcomesProblem(draft) : null
  const set = (i: number, patch: Partial<Outcome>) => setDraft(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const swap = (i: number, k: number) => { const next = [...rows]; [next[i], next[k]] = [next[k], next[i]]; setDraft(next) }
  const save = async () => {
    if (!draft) return
    if (server) { if (await serverAct(() => crmOutcomesOnServer(draft), 'Activity outcomes saved.') !== undefined) setDraft(null) }
    else if (act(d => saveOutcomes(setupOf(d), draft), 'Activity outcomes saved.') !== false) setDraft(null)
  }
  return <Section title="Activity outcomes" actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => setDraft([...rows, { id: '', label: '', next: 'Call', days: 1, subject: '', active: true }])} data-testid="out-add">Add an outcome</Btn>}>
    <p className="small muted">{tr('When someone marks a call, meeting, visit or task as done, they pick what came of it. The follow-up set here is then booked for the same person, who can still change or remove it before saving.')}</p>
    <div className="table-wrap"><table className="dt line-table stage-table" data-testid="out-table">
      <thead><tr><th>{tr('Order')}</th><th>{tr('Outcome')}</th><th>{tr('Next follow-up')}</th><th className="num">{tr('After days')}</th><th>{tr('Subject')}</th><th>{tr('In use')}</th></tr></thead>
      <tbody>{rows.map((o, i) => <tr key={o.id || `new-${i}`} data-testid={`out-row-${i}`}>
        <td><span className="row-btns">
          <Btn size="sm" variant="ghost" icon={<ArrowUp size={14} />} disabled={i === 0} aria-label={tf('Move {name} up', { name: o.label })} onClick={() => swap(i, i - 1)} data-testid={`out-up-${i}`} />
          <Btn size="sm" variant="ghost" icon={<ArrowDown size={14} />} disabled={i === rows.length - 1} aria-label={tf('Move {name} down', { name: o.label })} onClick={() => swap(i, i + 1)} data-testid={`out-down-${i}`} /></span></td>
        <td><input className="cell-in" value={o.label} maxLength={60} aria-label={tr('Outcome')} onChange={e => set(i, { label: e.target.value })} data-testid={`out-label-${i}`} /></td>
        <td><select className="cell-in" value={o.next ?? ''} aria-label={tf('Follow-up after {name}', { name: o.label })} onChange={e => set(i, { next: (e.target.value || null) as Outcome['next'] })} data-testid={`out-next-${i}`}><option value="">{tr('None')}</option>{ACTIVITY_TYPES.map(x => <option key={x} value={x}>{tr(x === 'Call' ? 'Phone call' : x)}</option>)}</select></td>
        <td className="num">{o.next && <input className="cell-in num" type="number" min={0} max={365} step={1} value={Number.isNaN(o.days) ? '' : o.days} aria-label={tf('Days after {name}', { name: o.label })} onChange={e => set(i, { days: e.target.value === '' ? NaN : Number(e.target.value) })} data-testid={`out-days-${i}`} />}</td>
        <td>{o.next && <input className="cell-in" value={o.subject} maxLength={200} aria-label={tf('Subject after {name}', { name: o.label })} onChange={e => set(i, { subject: e.target.value })} data-testid={`out-subject-${i}`} />}</td>
        <td>{!o.id ? <Btn size="sm" variant="ghost" onClick={() => setDraft(rows.filter((_, j) => j !== i))} data-testid={`out-remove-${i}`}>Remove</Btn>
          : <input type="checkbox" checked={o.active} aria-label={tf('{name} is in use', { name: o.label })} onChange={e => set(i, { active: e.target.checked })} data-testid={`out-active-${i}`} />}</td>
      </tr>)}</tbody></table></div>
    {draft && <div className="save-bar" data-testid="out-unsaved"><span role={problem ? 'alert' : undefined}>{problem ? tr(problem) : tr('Outcomes: changes not saved yet.')}</span>
      <Btn size="sm" variant="ghost" onClick={() => setDraft(null)} data-testid="out-discard">Discard</Btn>
      <Btn size="sm" variant="primary" icon={<Save size={14} />} disabled={busy || !!problem} onClick={() => void save()} data-testid="out-save">Save outcomes</Btn></div>}
  </Section>
}

/* ================= when something has been left too long ================= */
function Limits({ canEdit }: { canEdit: boolean }) {
  const { idx, server } = useApp()
  const setup = idx.data.crmSetup
  return <Section title="Left too long">
    <p className="small muted">{tr('An open deal with no change, stage move or activity for this many days is marked inactive on the pipeline.')}{server ? ` ${tr('An activity still open this many days after its date is reported to the manager of its owner\'s team; 0 switches that off.')}` : ''}</p>
    <div className="inline-form">
      <Limit field={(input, hint) => <Field label="Inactive after (days)" hint={hint}>{input}</Field>} saved={setup?.inactiveDays ?? 14} min={1} max={365} what="inactive" canEdit={canEdit} />
      {server && <Limit field={(input, hint) => <Field label="Tell the manager after (days)" hint={hint}>{input}</Field>} saved={setup?.escalateDays ?? 2} min={0} max={90} what="escalate" canEdit={canEdit} />}
    </div>
  </Section>
}
function Limit({ field, saved, min, max, what, canEdit }: { field: (input: ReactNode, hint: ReactNode) => ReactNode; saved: number; min: number; max: number; what: 'inactive' | 'escalate'; canEdit: boolean }) {
  const { act, server, serverAct, busy } = useApp()
  const [v, setV] = useState<string | null>(null)
  const days = Number(v ?? saved), bad = v?.trim() === '' || !Number.isInteger(days) || days < min || days > max
  const save = async () => {
    const done = server ? await serverAct(() => crmLimitsOnServer(what === 'inactive' ? { inactiveDays: days } : { escalateDays: days }), 'Saved.') !== undefined : act(d => saveInactiveDays(d, days), 'Saved.') !== false
    if (done) setV(null)
  }
  return <>
    {field(<input type="number" min={min} max={max} step={1} disabled={!canEdit} value={v ?? saved} onChange={e => setV(e.target.value)} data-testid={`${what}-days`} />,
      bad ? <span role="alert" className="neg">{tf('Enter {a} to {b} days.', { a: min, b: max })}</span> : undefined)}
    {canEdit && v !== null && v !== String(saved) && <Btn variant="primary" size="sm" icon={<Save size={14} />} disabled={busy || bad} onClick={() => void save()} data-testid={`${what}-save`}>Save</Btn>}</>
}

/* ================= the teams ================= */
type TeamDraft = Omit<CrmTeam, 'id'> & { id?: string }
function Teams() {
  const { idx, act, server, serverAct, user, busy } = useApp()
  const d = idx.data
  const teams = d.crmSetup?.teams ?? []
  const people = d.crmSetup?.people ?? d.users.filter(u => u.active).map(u => ({ id: u.id, name: u.name }))
  const name = (id: string) => people.find(p => p.id === id)?.name ?? d.users.find(u => u.id === id)?.name ?? tr('Another user')
  const [f, setF] = useState<TeamDraft | null>(null)
  const listed = f ? [...people, ...[f.managerId, ...f.members].filter(id => id && !people.some(p => p.id === id)).map(id => ({ id, name: name(id) }))] : []
  const save = async () => {
    if (!f) return
    const msg = `${f.name.trim()} saved.`
    if (server) { if (await serverAct(() => crmTeamOnServer(f), msg) !== undefined) setF(null) }
    else if (act(x => saveTeam(x, f, user.id), msg) !== false) setF(null)
  }
  return <Section title="Sales teams" actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => setF({ name: '', managerId: '', members: [], active: true })} data-testid="team-add">New team</Btn>}>
    <p className="small muted">{tr('A role set to see "its teams" under Users & Roles sees the CRM records of the people in the teams that user manages, and their own.')}</p>
    {!teams.length ? <EmptyState title="No sales teams yet">{tr('Add a team, choose its manager and tick its members.')}</EmptyState>
      : <div className="table-wrap"><table className="dt" data-testid="team-table"><thead><tr><th>{tr('Team')}</th><th>{tr('Manager')}</th><th>{tr('Members')}</th><th>{tr('Active')}</th><th aria-label={tr('Edit')} /></tr></thead>
        <tbody>{teams.map(t => <tr key={t.id}><td><b>{t.name}</b></td><td>{name(t.managerId)}</td><td>{t.members.map(name).join(', ') || <span className="muted">{tr('Nobody yet')}</span>}</td>
          <td>{t.active ? <Badge tone="green">{tr('Active')}</Badge> : <Badge>{tr('Not active')}</Badge>}</td>
          <td className="row-save"><Btn size="sm" icon={<Pencil size={14} />} aria-label={`${tr('Edit')} ${t.name}`} onClick={() => setF({ ...t })} data-testid={`team-edit-${t.name}`}>Edit</Btn></td></tr>)}</tbody></table></div>}
    {f && <Modal title={f.id ? 'Edit sales team' : 'New sales team'} onClose={() => setF(null)} testid="team-form" actions={<>
      <Btn onClick={() => setF(null)}>Cancel</Btn>
      <Btn variant="primary" disabled={busy || !f.name.trim() || !f.managerId} onClick={() => void save()} data-testid="team-save">Save</Btn></>}>
      <div className="form-grid">
        <Field label="Team name"><input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} data-testid="team-name" /></Field>
        <Field label="Manager"><WrapSelect value={f.managerId} onChange={e => setF({ ...f, managerId: e.target.value, members: f.members.filter(m => m !== e.target.value) })} data-testid="team-manager"><option value="">{tr('Choose a person')}</option>{listed.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></Field>
        <div className="field field-wide" role="group" aria-label={tr('Members')}><span className="field-label">{tr('Members')}</span><div className="chips" data-testid="team-members">{listed.filter(p => p.id !== f.managerId).map(p => <label key={p.id} className="check"><input type="checkbox" checked={f.members.includes(p.id)} onChange={e => setF({ ...f, members: e.target.checked ? [...f.members, p.id] : f.members.filter(m => m !== p.id) })} /> {p.name}</label>)}</div></div>
        <label className="check"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="team-active" /> {tr('Active')}</label>
      </div>
    </Modal>}
  </Section>
}

/* ================= owners typed as names ================= */
function Owners() {
  const { idx, serverAct, busy, toast } = useApp()
  const [rows, setRows] = useState<SUnmatched[] | null>(null)
  const [pick, setPick] = useState<Record<string, string>>({})
  const load = useCallback(() => crmUnmatchedOnServer().then(setRows, e => { setRows([]); toast('err', e instanceof Error ? e.message : 'The list could not be loaded.') }), [toast])
  useEffect(() => { void load() }, [load])
  const people = idx.data.crmSetup?.people ?? []
  const match = async (owner: string) => {
    const to = people.find(p => p.id === pick[owner]); if (!to) return
    const r = await serverAct(() => crmMatchOwnerOnServer(owner, to.id), x => `${x.records} record${x.records === 1 ? '' : 's'} of ${owner} now belong${x.records === 1 ? 's' : ''} to ${to.name}.`)
    if (r !== undefined) void load()
  }
  return <Section title="Match owners">
    <p className="small muted">{tr('Records added before owners were users keep the name that was typed. Choose the user each name stands for, so team and own-record access work for them too.')}</p>
    {!rows ? <p className="muted">{tr('Loading…')}</p> : !rows.length ? <EmptyState title="Every record has an owner who is a user">{tr('There is nothing to match.')}</EmptyState>
      : <div className="table-wrap"><table className="dt line-table stage-table" data-testid="match-table"><thead><tr><th>{tr('Name typed')}</th><th className="num">{tr('Leads')}</th><th className="num">{tr('Deals')}</th><th className="num">{tr('Activities')}</th><th className="num">{tr('Enquiries')}</th><th>{tr('Belongs to')}</th><th aria-label={tr('Match')} /></tr></thead>
        <tbody>{rows.map(r => <tr key={r.owner}><td><b>{r.owner}</b></td><td className="num">{r.leads}</td><td className="num">{r.deals}</td><td className="num">{r.activities}</td><td className="num">{r.enquiries}</td>
          <td><WrapSelect value={pick[r.owner] ?? ''} aria-label={tf('User for {name}', { name: r.owner })} onChange={e => setPick({ ...pick, [r.owner]: e.target.value })} data-testid={`match-user-${r.owner}`}><option value="">{tr('Choose a person')}</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></td>
          <td>{pick[r.owner] && <Btn size="sm" variant="primary" disabled={busy} onClick={() => void match(r.owner)} data-testid={`match-save-${r.owner}`}>Match</Btn>}</td></tr>)}</tbody></table></div>}
  </Section>
}
