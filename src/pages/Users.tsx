import { useState } from 'react'
import { Plus, Lock } from 'lucide-react'
import { useApp, MODULES } from '../lib/store'
import { ACTIONS, type AppUser, type PermAction, type Role } from '../lib/types'
import { Btn, PageHeader, Section, Badge, Modal, Field } from '../components/ui'
import { patchUserOnServer, resetUserPasswordOnServer, roleOnServer, SERVER_MODULES, userOnServer } from '../lib/server'
import { uid } from '../lib/util'
import { PLAN_USERS } from '../lib/tenants'
import { editionName, editionOf } from '../lib/industry'

export function UsersRoles() {
  const { data, act, can, user, server, serverAct } = useApp()
  const [roleId, setRoleId] = useState('warehouse')
  // on the server, changing users and roles needs the settings create right (the server checks the same)
  const editable = server ? can('settings', 'create') : can('settings', 'post')
  const role = data.roles.find(r => r.id === roleId) ?? data.roles[0]
  // On the server only an Owner hands out the Owner role, changes an Owner or their own access, or gives rights they lack
  // (security review B20 to B22); the keys follow the same rule, so a refused change is never offered
  const iAmOwner = !server || user.roleId === 'owner'
  const myPerms = data.roles.find(r => r.id === user.roleId)?.perms ?? {}
  const hasRight = (m: string, a: PermAction) => iAmOwner || ((myPerms as Record<string, PermAction[] | undefined>)[m]?.includes(a) ?? false)
  const within = (r: Role) => iAmOwner || (r.id !== 'owner' && Object.entries(r.perms).every(([m, acts]) => (acts ?? []).every(a => hasRight(m, a))))
  const rowEditable = (u: AppUser) => editable && (iAmOwner || (u.id !== user.id && u.roleId !== 'owner'))
  const [adding, setAdding] = useState<{ name: string; email: string; roleId: string; all: boolean; branchId: string; password: string } | null>(null)
  const [roleName, setRoleName] = useState<{ id: string; name: string } | null>(null)
  // a new starting password for someone who forgot theirs (server only): offered only on rows you may change, never your own
  const [resetting, setResetting] = useState<{ user: AppUser; password: string } | null>(null)
  const mayReset = (u: AppUser) => { const r = data.roles.find(x => x.id === u.roleId); return server && rowEditable(u) && u.id !== user.id && u.active && !!r && within(r) }
  const setUser = (id: string, patch: Partial<AppUser>) => server ? void serverAct(() => patchUserOnServer(id, { ...(patch.roleId ? { roleId: patch.roleId } : {}), ...(patch.active !== undefined ? { active: patch.active } : {}), ...(patch.branches ? { branches: patch.branches } : {}) }), 'User saved.') : act(d => {
    const u = d.users.find(x => x.id === id)!
    const next = { ...u, ...patch }
    if (u.roleId === 'owner' && next.roleId !== 'owner' && d.users.filter(x => x.roleId === 'owner' && x.active).length <= 1) throw new Error('Keep at least one active Owner.')
    Object.assign(u, patch)
  })
  const togglePerm = (r: Role, m: typeof MODULES[number]['id'], a: PermAction) => server ? void serverAct(() => {
    const cur = r.perms[m] ?? []
    return roleOnServer({ ...r, perms: { ...r.perms, [m]: cur.includes(a) ? cur.filter(p => p !== a && (a !== 'view')) : [...new Set<PermAction>([...cur, a, 'view'])] } })
  }, `${r.name} saved.`) : act(d => {
    const x = d.roles.find(y => y.id === r.id)!
    const cur = x.perms[m] ?? []
    x.perms[m] = cur.includes(a) ? cur.filter(p => p !== a && (a !== 'view')) : [...new Set<PermAction>([...cur, a, 'view'])]
  })
  return (
    <div className="settings">
      <PageHeader title="Users & Roles" subtitle={<span className="muted">Who can see and do what, and in which branches. Signed in as <b>{user.name}</b>.</span>}
        actions={<Btn perm={['settings', 'create']} icon={<Plus size={16} />} onClick={() => server ? setAdding({ name: '', email: '', roleId: 'sales', all: false, branchId: data.branches[0]?.id ?? '', password: '' }) : act(d => { const lim = PLAN_USERS[editionOf(d.company)]; if (d.users.filter(u => u.active).length >= lim) throw new Error(`The ${editionName(d.company)} plan allows up to ${lim} active users. Move to a bigger plan in Settings › Organization & Plan, or deactivate a user first.`); d.users.push({ id: uid('u'), name: 'New user', email: '', roleId: 'sales', branches: 'all', active: true }) }, 'User added. Set their name, role and branches.')}>Add user</Btn>} />
      <Section title="Users">
        <div className="table-wrap"><table className="dt" data-testid="users-table">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Branch access</th><th>Active</th>{server && <th>Password</th>}</tr></thead>
          <tbody>{data.users.map(u => (
            <tr key={u.id}>
              <td><input className="cell-in" value={u.name} disabled={!editable || server} onChange={e => setUser(u.id, { name: e.target.value })} aria-label="User name" /></td>
              <td><input className="cell-in" value={u.email} disabled={!editable || server} onChange={e => setUser(u.id, { email: e.target.value })} aria-label="Email" /></td>
              <td><select disabled={!rowEditable(u)} value={u.roleId} onChange={e => setUser(u.id, { roleId: e.target.value })} aria-label={`Role for ${u.name}`}>{data.roles.filter(r => r.id === u.roleId || within(r)).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
              <td><div className="branch-checks">
                <label className="check"><input type="checkbox" disabled={!rowEditable(u)} checked={u.branches === 'all'} onChange={e => setUser(u.id, { branches: e.target.checked ? 'all' : [data.branches[0].id] })} /> All</label>
                {u.branches !== 'all' && data.branches.map(b => <label key={b.id} className="check"><input type="checkbox" disabled={!rowEditable(u)} checked={(u.branches as string[]).includes(b.id)}
                  onChange={e => { const cur = u.branches as string[]; const next = e.target.checked ? [...cur, b.id] : cur.filter(x => x !== b.id); if (next.length) setUser(u.id, { branches: next }) }} /> {b.name}</label>)}
              </div></td>
              <td><input type="checkbox" disabled={!rowEditable(u) || u.id === user.id} checked={u.active} onChange={e => setUser(u.id, { active: e.target.checked })} aria-label={`Active ${u.name}`} /></td>
              {server && <td>{mayReset(u) && <Btn size="sm" data-testid={`user-reset-${u.id}`} onClick={() => setResetting({ user: u, password: '' })}>Reset password</Btn>}</td>}
            </tr>))}
          </tbody></table></div>
      </Section>
      <Section title="Role permissions" actions={<Btn size="sm" perm={['settings', 'create']} data-testid="role-add" onClick={() => { const id = uid('role'); if (server) { void serverAct(() => roleOnServer({ id, name: 'New role', description: 'Custom role', locked: false, perms: { reports: ['view'] } as Role['perms'] }), 'Role added. Name it and tick what it may do.').then(r => { if (r) setRoleId(id) }); return } act(d => { d.roles.push({ id, name: 'New role', description: 'Custom role', perms: Object.fromEntries(MODULES.map(m => [m.id, m.id === 'reports' ? ['view'] : []])) as Role['perms'] }) }); setRoleId(id) }}>Add role</Btn>}>
        <div className="seg role-tabs" role="tablist">{data.roles.map(r => <button key={r.id} role="tab" aria-selected={r.id === role.id} className={r.id === role.id ? 'on' : ''} onClick={() => setRoleId(r.id)}>{r.name} <span className="muted small">{data.users.filter(u => u.roleId === r.id).length}</span></button>)}</div>
        <div className="role-head">
          {server ? <input className="cell-in role-name" value={roleName?.id === role.id ? roleName.name : role.name} disabled={!editable || role.locked || !within(role)} onChange={e => setRoleName({ id: role.id, name: e.target.value })}
            onBlur={() => { if (roleName?.id === role.id && roleName.name.trim() && roleName.name !== role.name) void serverAct(() => roleOnServer({ ...role, name: roleName.name }), 'Role renamed.').then(() => setRoleName(null)) }} aria-label="Role name" data-testid="role-name" />
            : <input className="cell-in role-name" value={role.name} disabled={!editable || role.locked} onChange={e => act(d => { d.roles.find(r => r.id === role.id)!.name = e.target.value })} aria-label="Role name" />}
          {role.locked && <Badge tone="navy"><Lock size={11} /> Full access, not editable</Badge>}
          <span className="muted small">{role.description}</span>
        </div>
        <table className="dt perm-matrix" data-testid="perm-matrix">
          <thead><tr><th>Module</th>{ACTIONS.map(a => <th key={a} className="num">{({ view: 'View', create: 'Create', post: 'Post / approve', export: 'Export / print' })[a]}</th>)}</tr></thead>
          <tbody>{MODULES.filter(m => m.id !== 'masters' && m.id !== 'transactions' && (!server || (SERVER_MODULES as readonly string[]).includes(m.id))).map(m => <tr key={m.id}><td>{m.label}</td>{ACTIONS.map(a => (
            <td key={a} className="num"><input type="checkbox" aria-label={`${role.name} ${a} ${m.label}`} disabled={!editable || role.locked || !within(role) || !hasRight(m.id, a)} checked={role.perms[m.id]?.includes(a) ?? false} onChange={() => togglePerm(role, m.id, a)} /></td>))}</tr>)}</tbody>
        </table>
        {server ? <p className="small muted" data-testid="perm-server-note">The server checks these rights on every request and records each change in the audit trail. A change applies the next time the user signs in.</p>
          : <p className="demo-note">Access control here runs in the browser for demonstration. A production version enforces the same rules on the server and records an audit trail.</p>}
      </Section>
      {adding && <Modal title="Add user" onClose={() => setAdding(null)} actions={<>
        <Btn onClick={() => setAdding(null)}>Cancel</Btn>
        <Btn variant="primary" data-testid="user-add-save" onClick={() => void serverAct(() => userOnServer({ name: adding.name, email: adding.email, roleId: adding.roleId, branches: adding.all ? 'all' : [adding.branchId], password: adding.password }),
          r => r.sameSignIn ? `${adding.name} added. They already sign in to ${r.sameSignIn}, so they keep that password and pick this company under Company at the top.` : `User ${adding.name} added. They change the starting password when they first sign in.`).then(r => { if (r) setAdding(null) })}>Add user</Btn></>}>
        <div className="form-grid">
          <Field label="Name"><input value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} data-testid="user-add-name" /></Field>
          <Field label="Email (they sign in with it)"><input type="email" value={adding.email} onChange={e => setAdding({ ...adding, email: e.target.value })} data-testid="user-add-email" /></Field>
          <Field label="Role"><select value={adding.roleId} onChange={e => setAdding({ ...adding, roleId: e.target.value })} data-testid="user-add-role">{data.roles.filter(within).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="Branch access"><select value={adding.all ? 'all' : adding.branchId} onChange={e => setAdding({ ...adding, all: e.target.value === 'all', branchId: e.target.value === 'all' ? adding.branchId : e.target.value })} data-testid="user-add-branch">
            <option value="all">All branches</option>{data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Starting password" hint="At least 10 characters, with letters and a number. They must change it at first sign-in. Someone who already signs in to another company of your group keeps their password: leave this empty."><input type="password" value={adding.password} onChange={e => setAdding({ ...adding, password: e.target.value })} autoComplete="new-password" data-testid="user-add-password" /></Field>
        </div>
      </Modal>}
      {resetting && <Modal title={`New starting password for ${resetting.user.name}`} onClose={() => setResetting(null)} actions={<>
        <Btn onClick={() => setResetting(null)}>Cancel</Btn>
        <Btn variant="primary" data-testid="user-reset-save" disabled={!resetting.password} onClick={() => void serverAct(() => resetUserPasswordOnServer(resetting.user.id, resetting.password),
          `${resetting.user.name} has a new starting password. Give it to them in person or by phone; they change it when they next sign in.`).then(r => { if (r) setResetting(null) })}>Set password</Btn></>}>
        <p className="small muted">For someone who forgot their password. They are signed out everywhere and must choose their own password when they next sign in. It applies in every company of your group they sign in to.</p>
        <Field label="Starting password" hint="At least 10 characters, with letters and a number, and not a common word such as Password or Welcome with numbers added."><input type="password" value={resetting.password} onChange={e => setResetting({ ...resetting, password: e.target.value })} autoComplete="new-password" data-testid="user-reset-password" /></Field>
      </Modal>}
    </div>
  )
}
