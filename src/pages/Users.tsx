import { useState } from 'react'
import { Plus, Lock } from 'lucide-react'
import { useApp, MODULES } from '../lib/store'
import { ACTIONS, type AppUser, type PermAction, type Role } from '../lib/types'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import { uid } from '../lib/util'
import { PLAN_USERS } from '../lib/tenants'
import { editionName, editionOf } from '../lib/industry'

export function UsersRoles() {
  const { data, act, can, user } = useApp()
  const [roleId, setRoleId] = useState('warehouse')
  const editable = can('settings', 'post')
  const role = data.roles.find(r => r.id === roleId) ?? data.roles[0]
  const setUser = (id: string, patch: Partial<AppUser>) => act(d => {
    const u = d.users.find(x => x.id === id)!
    const next = { ...u, ...patch }
    if (u.roleId === 'owner' && next.roleId !== 'owner' && d.users.filter(x => x.roleId === 'owner' && x.active).length <= 1) throw new Error('Keep at least one active Owner.')
    Object.assign(u, patch)
  })
  const togglePerm = (r: Role, m: typeof MODULES[number]['id'], a: PermAction) => act(d => {
    const x = d.roles.find(y => y.id === r.id)!
    const cur = x.perms[m] ?? []
    x.perms[m] = cur.includes(a) ? cur.filter(p => p !== a && (a !== 'view')) : [...new Set<PermAction>([...cur, a, 'view'])]
  })
  return (
    <div className="settings">
      <PageHeader title="Users & Roles" subtitle={<span className="muted">Who can see and do what, and in which branches. Signed in as <b>{user.name}</b>.</span>}
        actions={<Btn perm={['settings', 'create']} icon={<Plus size={16} />} onClick={() => act(d => { const lim = PLAN_USERS[editionOf(d.company)]; if (d.users.filter(u => u.active).length >= lim) throw new Error(`The ${editionName(d.company)} plan allows up to ${lim} active users. Move to a bigger plan in Settings › Organization & Plan, or deactivate a user first.`); d.users.push({ id: uid('u'), name: 'New user', email: '', roleId: 'sales', branches: 'all', active: true }) }, 'User added. Set their name, role and branches.')}>Add user</Btn>} />
      <Section title="Users">
        <div className="table-wrap"><table className="dt" data-testid="users-table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Branch access</th><th>Active</th></tr></thead>
          <tbody>{data.users.map(u => (
            <tr key={u.id}>
              <td><input className="cell-in" value={u.name} disabled={!editable} onChange={e => setUser(u.id, { name: e.target.value })} aria-label="User name" /></td>
              <td><input className="cell-in" value={u.email} disabled={!editable} onChange={e => setUser(u.id, { email: e.target.value })} aria-label="Email" /></td>
              <td><select disabled={!editable} value={u.roleId} onChange={e => setUser(u.id, { roleId: e.target.value })} aria-label={`Role for ${u.name}`}>{data.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
              <td><div className="branch-checks">
                <label className="check"><input type="checkbox" disabled={!editable} checked={u.branches === 'all'} onChange={e => setUser(u.id, { branches: e.target.checked ? 'all' : [data.branches[0].id] })} /> All</label>
                {u.branches !== 'all' && data.branches.map(b => <label key={b.id} className="check"><input type="checkbox" disabled={!editable} checked={(u.branches as string[]).includes(b.id)}
                  onChange={e => { const cur = u.branches as string[]; const next = e.target.checked ? [...cur, b.id] : cur.filter(x => x !== b.id); if (next.length) setUser(u.id, { branches: next }) }} /> {b.name}</label>)}
              </div></td>
              <td><input type="checkbox" disabled={!editable || u.id === user.id} checked={u.active} onChange={e => setUser(u.id, { active: e.target.checked })} aria-label={`Active ${u.name}`} /></td>
            </tr>))}
          </tbody></table></div>
      </Section>
      <Section title="Role permissions" actions={<Btn size="sm" perm={['settings', 'create']} onClick={() => { const id = uid('role'); act(d => { d.roles.push({ id, name: 'New role', description: 'Custom role', perms: Object.fromEntries(MODULES.map(m => [m.id, m.id === 'reports' ? ['view'] : []])) as Role['perms'] }) }); setRoleId(id) }}>Add role</Btn>}>
        <div className="seg role-tabs" role="tablist">{data.roles.map(r => <button key={r.id} role="tab" aria-selected={r.id === role.id} className={r.id === role.id ? 'on' : ''} onClick={() => setRoleId(r.id)}>{r.name} <span className="muted small">{data.users.filter(u => u.roleId === r.id).length}</span></button>)}</div>
        <div className="role-head">
          <input className="cell-in role-name" value={role.name} disabled={!editable || role.locked} onChange={e => act(d => { d.roles.find(r => r.id === role.id)!.name = e.target.value })} aria-label="Role name" />
          {role.locked && <Badge tone="navy"><Lock size={11} /> Full access, not editable</Badge>}
          <span className="muted small">{role.description}</span>
        </div>
        <table className="dt perm-matrix" data-testid="perm-matrix">
          <thead><tr><th>Module</th>{ACTIONS.map(a => <th key={a} className="num">{({ view: 'View', create: 'Create', post: 'Post / approve', export: 'Export / print' })[a]}</th>)}</tr></thead>
          <tbody>{MODULES.filter(m => m.id !== 'masters' && m.id !== 'transactions').map(m => <tr key={m.id}><td>{m.label}</td>{ACTIONS.map(a => (
            <td key={a} className="num"><input type="checkbox" aria-label={`${role.name} ${a} ${m.label}`} disabled={!editable || role.locked} checked={role.perms[m.id]?.includes(a) ?? false} onChange={() => togglePerm(role, m.id, a)} /></td>))}</tr>)}</tbody>
        </table>
        <p className="demo-note">Access control here runs in the browser for demonstration. A production version enforces the same rules on the server and records an audit trail.</p>
      </Section>
    </div>
  )
}
