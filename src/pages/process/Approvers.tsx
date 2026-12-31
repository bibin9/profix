import { NameInput } from '../../components/NameInput'
import { onWord } from '../../lib/setupWords'
import { FindTicks, useFindPages } from '../../components/PagedRows'
import { useState } from 'react'
import { Pencil, Plus, Users } from 'lucide-react'
import { useApp } from '../../lib/store'
import { ApiError } from '../../lib/server'
import { Badge, Btn, Field, Modal, Section } from '../../components/ui'
import { listComma, t as tx, tf } from '../../lib/i18n'
import { saveGroupOnServer, savePeopleOnServer, type ApproverGroup, type Setup } from '../../lib/process'

/* Process Setup › Approvers (22 Dec): who the branch managers, department heads and reporting managers are, and the
   approver groups. Rules name the position or the group, so when a person changes, the rules stay as they are. */

const say = (e: unknown) => e instanceof ApiError ? e.message : (e as Error).message

/** Add or change a group: used here and from "New group" in the rule popup. */
export function GroupPop({ group, setup, onClose, onSaved }: { group?: ApproverGroup; setup: Setup; onClose: () => void; onSaved: (id: string) => Promise<void> | void }) {
  const { toast } = useApp()
  const [name, setName] = useState(group?.name ?? '')
  const [members, setMembers] = useState<string[]>(group?.members.filter(m => setup.users.some(u => u.id === m)) ?? [])
  const [active, setActive] = useState(group?.active ?? true)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { const r = await saveGroupOnServer({ ...(group ? { id: group.id, was: { name: group.name, members: group.members, active: group.active } } : {}), name: name.trim(), members, active }); toast('ok', tf('Group {name} saved.', { name: name.trim() })); await onSaved(r.id) } catch (e) { toast('err', say(e)) } finally { setBusy(false) }
  }
  return (
    <Modal title={group ? tf('Approver group: {name}', { name: group.name }) : tx('New approver group')} onClose={onClose} actions={<>
      <Btn variant="primary" disabled={busy || !name.trim() || !members.length} onClick={() => void save()} data-testid="ps-group-save">{tx('Save group')}</Btn><Btn onClick={onClose}>{tx('Cancel')}</Btn></>}>
      <div className="ps-pop" data-testid="ps-group-pop">
        <div className="form-grid">
          <Field label="Group name" required><input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder={tx('e.g. Big deals committee')} data-testid="ps-group-name" /></Field>
          {group && <Field label="Group is"><select value={active ? 'on' : 'off'} onChange={e => setActive(e.target.value === 'on')} data-testid="ps-group-active"><option value="on">{onWord()}</option><option value="off">{tx('Off (kept, not used)')}</option></select></Field>}
        </div>
        <Field label="Members" required wide><div className="ps-checks"><FindTicks items={setup.users} text={u => `${u.name} ${setup.roles.find(r => r.id === u.roleId)?.name ?? ''}`} ticked={u => members.includes(u.id)} label="Members" testid="ps-group-user" row={u => <label key={u.id} className="ps-check"><input type="checkbox" checked={members.includes(u.id)} onChange={() => setMembers(members.includes(u.id) ? members.filter(x => x !== u.id) : [...members, u.id])} data-testid={`ps-group-user-${u.name}`} /> {u.name} <span className="muted small">({setup.roles.find(r => r.id === u.roleId)?.name})</span></label>} /></div></Field>
      </div>
    </Modal>
  )
}

export function ApproversBody({ setup, onSaved }: { setup: Setup; onSaved: () => Promise<unknown> }) {
  const { toast } = useApp()
  const ro = !setup.canEdit
  const [pop, setPop] = useState<ApproverGroup | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  const start = () => ({ branches: Object.fromEntries(setup.branches.map(b => [b.id, b.managerId ?? ''])), heads: Object.fromEntries(setup.heads.map(h => [h.department, h.userId])) as Record<string, string>,
    users: Object.fromEntries(setup.users.map(u => [u.id, { department: u.department, managerId: u.managerId ?? '' }])) })
  const [f, setF] = useState(start)
  const was = start()
  const departments = [...new Map([...setup.departments, ...Object.values(f.users).map(u => u.department.trim())].filter(Boolean).map(d => [d.toLowerCase(), d])).values()].sort()
  const changed = {
    branches: setup.branches.filter(b => (f.branches[b.id] ?? '') !== (was.branches[b.id] ?? '')).map(b => ({ id: b.id, managerId: f.branches[b.id] || null })),
    heads: departments.filter(d => (f.heads[d] ?? '') !== (was.heads[d] ?? '')).map(d => ({ department: d, userId: f.heads[d] || null })),
    users: setup.users.filter(u => f.users[u.id] && (f.users[u.id]!.department.trim() !== u.department || f.users[u.id]!.managerId !== (u.managerId ?? ''))).map(u => ({ id: u.id, department: f.users[u.id]!.department.trim(), managerId: f.users[u.id]!.managerId || null })),
  }
  // what is typed is kept by user, so a search or another page loses none of it
  const people = useFindPages(setup.users, u => `${u.name} ${setup.roles.find(r => r.id === u.roleId)?.name ?? ''} ${f.users[u.id]?.department ?? ''} ${setup.users.find(m => m.id === f.users[u.id]?.managerId)?.name ?? ''}`, 'Users', 'ps-people')
  const dirty = changed.branches.length + changed.heads.length + changed.users.length > 0
  const save = async () => {
    setBusy(true)
    try { await savePeopleOnServer(changed); await onSaved(); toast('ok', tx('Approvers saved. Approvals follow this from now on.')) } catch (e) { toast('err', say(e)) } finally { setBusy(false) }
  }
  const person = (value: string, on: (v: string) => void, label: string, testid: string, not?: string) => <select value={value} disabled={ro} aria-label={label} onChange={e => on(e.target.value)} data-testid={testid}><option value="">{tx('Not set')}</option>{setup.users.filter(u => u.id !== not).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
  return <>
    <p className="small muted">{tx('An approval rule can ask for a position (such as the branch manager) or a group instead of naming a person. Set who they are here once. A position that is not set goes to the Owner, so nothing gets stuck.')}</p>
    <Section title={tx('Branch managers')}><div className="form-grid" data-testid="ps-branch-managers">{setup.branches.map(b => <Field key={b.id} label={b.name}>{person(f.branches[b.id] ?? '', v => setF({ ...f, branches: { ...f.branches, [b.id]: v } }), tf('Manager of {name}', { name: b.name }), `ps-bm-${b.code}`)}</Field>)}</div></Section>
    <Section title={tx('Department heads')}>{!departments.length ? <p className="small muted" data-testid="ps-heads-empty">{tx('Give your users a department below, then choose its head here.')}</p>
      : <div className="form-grid" data-testid="ps-heads">{departments.map(d => <Field key={d} label={d}>{person(f.heads[d] ?? '', v => setF({ ...f, heads: { ...f.heads, [d]: v } }), tf('Head of {name}', { name: d }), `ps-head-${d}`)}</Field>)}</div>}</Section>
    <Section title={tx('Users: department and reporting manager')}>
      <datalist id="ps-people-depts">{departments.map(d => <option key={d} value={d} />)}</datalist>
      {setup.users.length > 12 && people.box}{people.none}
      {!people.none && <div className="table-scroll"><table className="dt" data-testid="ps-people"><thead><tr><th>{tx('User')}</th><th>{tx('Department')}</th><th>{tx('Reports to')}</th></tr></thead><tbody>{people.rows.map(u => <tr key={u.id}>
        <td>{u.name}<div className="small muted">{setup.roles.find(r => r.id === u.roleId)?.name}</div></td>
        <td><NameInput list="ps-people-depts" value={f.users[u.id]?.department ?? ''} disabled={ro} maxLength={80} aria-label={tf('Department of {name}', { name: u.name })} onChange={e => setF({ ...f, users: { ...f.users, [u.id]: { ...f.users[u.id]!, department: e.target.value } } })} data-testid={`ps-dept-${u.name}`} /></td>
        <td>{person(f.users[u.id]?.managerId ?? '', v => setF({ ...f, users: { ...f.users, [u.id]: { ...f.users[u.id]!, managerId: v } } }), tf('{name} reports to', { name: u.name }), `ps-mgr-${u.name}`, u.id)}</td></tr>)}</tbody></table></div>}
      {people.pager}
    </Section>
    {!ro && <div className="inline-form ps-people-save"><Btn variant="primary" disabled={busy || !dirty} onClick={() => void save()} data-testid="ps-people-save">{tx('Save approvers')}</Btn>{dirty && <Btn variant="ghost" onClick={() => setF(start())}>{tx('Undo changes')}</Btn>}</div>}
    <Section title={<><Users size={15} aria-hidden /> {tx('Approver groups')}</>} actions={!ro && <Btn size="sm" icon={<Plus size={14} />} onClick={() => setPop('new')} data-testid="ps-group-new">{tx('New group')}</Btn>}>
      {!setup.groups.length ? <p className="small muted">{tx('No groups yet. A group is a named list of people, for example a committee where any two must agree.')}</p> : <ul className="ps-list" data-testid="ps-group-list">{setup.groups.map(g => <li key={g.id} className={g.active ? '' : 'off'}>
        <div><b>{g.name}</b> {!g.active && <Badge tone="neutral">{tx('Off')}</Badge>}<div className="small">{g.members.map(m => setup.users.find(u => u.id === m)?.name ?? tx('a former user')).join(listComma())}</div></div>
        {!ro && <span className="ps-row-acts"><button className="btn btn-sm btn-edit" aria-label={tf('Edit {name}', { name: g.name })} onClick={() => setPop(g)} data-testid={`ps-group-edit-${g.name}`}><Pencil size={15} /></button></span>}</li>)}</ul>}
    </Section>
    {pop && <GroupPop group={pop === 'new' ? undefined : pop} setup={setup} onClose={() => setPop(null)} onSaved={async () => { setPop(null); await onSaved() }} />}
  </>
}
