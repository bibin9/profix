import { useFindPages } from '../components/PagedRows'
import { Fragment, useState } from 'react'
import { Plus, Lock, Pencil, ChevronDown, ChevronRight } from 'lucide-react'
import { useApp, MODULES } from '../lib/store'
import { ACTIONS, type AppUser, type PermAction, type Perms, type Role } from '../lib/types'
import { screenCan } from '../lib/screens'
import { Btn, PageHeader, Section, Badge, Modal, Field } from '../components/ui'
import { patchUserOnServer, resetUserPasswordOnServer, roleOnServer, SERVER_MODULES, userOnServer } from '../lib/server'
import { uid } from '../lib/util'
import { PLAN_USERS } from '../lib/tenants'
import { editionName, editionOf } from '../lib/industry'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { permGroups, permTally, roleUserCount } from '../lib/roleSummary'
import { mergeUserPatch, serverUserPatch, toggleBranch, type UserPatch } from '../lib/userEdit'

/* a face for each user and a colour per role, so a long list is quick to scan (graphics review 11 Dec) */
const initials = (name: string) => name.trim().split(/\s+/).map(x => x[0] ?? '').join('').slice(0, 2).toUpperCase()
const ROLE_TONE: Record<string, string> = { owner: 'navy', finance: 'blue', sales: 'teal', warehouse: 'amber', hr: 'violet', procurement: 'green' }
const roleTone = (id: string) => ROLE_TONE[id] ?? 'gray'
const fill = (s: string, v: Record<string, string>) => Object.entries(v).reduce((out, [k, x]) => out.split(`{${k}}`).join(x), s)

export function UsersRoles() {
  const { data, act, can, user, server, serverAct, busy } = useApp()
  const [roleId, setRoleId] = useState('warehouse')
  // on the server, changing users and roles needs the settings create right (the server checks the same)
  const editable = server ? can('settings', 'create') : can('settings', 'post')
  const role = data.roles.find(r => r.id === roleId) ?? data.roles[0]
  // On the server only an Owner hands out the Owner role, changes an Owner or their own access, or gives rights they lack
  // (security review B20 to B22); the keys follow the same rule, so a refused change is never offered
  const iAmOwner = !server || user.roleId === 'owner'
  const myPerms = data.roles.find(r => r.id === user.roleId)?.perms ?? {}
  // a module key, or a screen key that its own tick or its module's covers (16 Dec, like WB ERP)
  const hasRight = (m: string, a: PermAction) => iAmOwner || screenCan(myPerms as Perms, m, a)
  const within = (r: Role) => iAmOwner || (r.id !== 'owner' && Object.entries(r.perms).every(([m, acts]) => (acts ?? []).every(a => hasRight(m, a))))
  const rowEditable = (u: AppUser) => editable && (iAmOwner || (u.id !== user.id && u.roleId !== 'owner'))
  const [adding, setAdding] = useState<{ name: string; email: string; username: string; roleId: string; all: boolean; branchId: string; password: string } | null>(null)
  const [roleName, setRoleName] = useState<{ id: string; name: string } | null>(null)
  // a new starting password for someone who forgot theirs (server only): offered only on rows you may change, never your own
  const [resetting, setResetting] = useState<{ user: AppUser; password: string } | null>(null)
  const mayReset = (u: AppUser) => { const r = data.roles.find(x => x.id === u.roleId); return server && rowEditable(u) && u.id !== user.id && u.active && !!r && within(r) }
  const [resetPick, setResetPick] = useState(false)
  // a user is changed in a popup with Save and Cancel (retest review 11 Dec: the rows were edited in place); nothing is saved
  // while a box is being ticked (UX review second pass, problem 25), and the popup names each change before Save (UAT 11 Dec)
  const [editing, setEditing] = useState<{ id: string; patch: UserPatch } | null>(null)
  const editUser = editing ? data.users.find(u => u.id === editing.id) : undefined
  const edit = (patch: UserPatch) => setEditing(e => e && editUser ? { ...e, patch: mergeUserPatch(editUser, e.patch, patch) } : e)
  const saveUser = (u: AppUser, patch: UserPatch) => {
    if (!Object.keys(patch).length) return
    if (server) void serverAct(() => patchUserOnServer(u.id, serverUserPatch(patch)), 'User saved.').then(r => { if (r !== undefined) setEditing(null) })
    else if (setUser(u.id, patch) !== false) setEditing(null) }
  const roleName_ = (id: string) => data.roles.find(r => r.id === id)?.name ?? id
  const branchText = (b: AppUser['branches']) => b === 'all' ? tr('All branches') : b.map(id => data.branches.find(x => x.id === id)?.name ?? id).join(', ')
  const changes = (u: AppUser, p: UserPatch): { key: string; text: string }[] => { const out: { key: string; text: string }[] = []
    if (p.name !== undefined) out.push({ key: 'name', text: fill(tr('Name: {from} to {to}'), { from: u.name, to: p.name }) })
    if (p.email !== undefined) out.push({ key: 'email', text: fill(tr('Email: {from} to {to}'), { from: u.email || '—', to: p.email || '—' }) })
    if (p.roleId !== undefined) out.push({ key: 'role', text: fill(tr('Role: {from} to {to}'), { from: roleName_(u.roleId), to: roleName_(p.roleId) }) })
    if (p.branches !== undefined) out.push({ key: 'branches', text: fill(tr('Branch access: {from} to {to}'), { from: branchText(u.branches), to: branchText(p.branches) }) })
    if (p.active !== undefined) out.push({ key: 'active', text: p.active ? tr('Active again: they can sign in') : tr('Not active: they can no longer sign in') })
    return out }
  const userList = useFindPages(data.users, u => [u.name, u.email ?? '', u.username ?? '', roleName_(u.roleId), branchText(u.branches), tr(u.active ? 'Active' : 'Not active')].join(' '), 'Users', 'users')
  const confirmTitle = (u: AppUser, p: UserPatch) => Object.keys(p).length === 1 && p.roleId !== undefined ? fill(tr("Change {name}'s role from {from} to {to}?"), { name: u.name, from: roleName_(u.roleId), to: roleName_(p.roleId) })
    : fill(tr("Save the changes to {name}'s access?"), { name: u.name })
  const setUser = (id: string, patch: Partial<AppUser>) => server ? void serverAct(() => patchUserOnServer(id, serverUserPatch(patch)), 'User saved.') : act(d => {
    const u = d.users.find(x => x.id === id)!
    const next = { ...u, ...patch }
    if (u.roleId === 'owner' && next.roleId !== 'owner' && d.users.filter(x => x.roleId === 'owner' && x.active).length <= 1) throw new Error('Keep at least one active Owner.')
    Object.assign(u, patch)
  }, 'User saved.')
  // Edit shows on a row only when something on it may be changed: the role, branches and active switch (rowEditable), or,
  // in the demo, the name and email
  const mayEdit = (u: AppUser) => rowEditable(u) || (editable && !server)
  // the ticks of a role wait until Save role, the same way
  const [permDraft, setPermDraft] = useState<Record<string, Role['perms']>>({})
  const permsOf = (r: Role) => permDraft[r.id] ?? r.perms
  const keyActs = (perms: Perms, k: string) => (perms as Record<string, PermAction[] | undefined>)[k] ?? []
  const samePerms = (x: Perms, y: Perms) => [...new Set([...Object.keys(x), ...Object.keys(y)])].every(k => [...keyActs(x, k)].sort().join() === [...keyActs(y, k)].sort().join())
  // one tick of a module ("sales") or of one screen ("sales:invoices"); Create, Post and Export need View, and taking
  // View away takes the rest with it
  const toggleKey = (r: Role, k: string, a: PermAction) => setPermDraft(d => {
    const perms = d[r.id] ?? r.perms
    const cur = keyActs(perms, k)
    const acts = cur.includes(a) ? cur.filter(p => p !== a && (a !== 'view')) : [...new Set<PermAction>([...cur, a, 'view'])]
    const next = { ...perms, [k]: acts } as Perms
    if (k.includes(':') && acts.length === 0) delete (next as Record<string, unknown>)[k]
    const out = { ...d }; if (samePerms(next, r.perms)) delete out[r.id]; else out[r.id] = next
    return out
  })
  const togglePerm = (r: Role, m: typeof MODULES[number]['id'], a: PermAction) => toggleKey(r, m, a)
  // documents by role (16 Dec): every document, or only those posted by users with this role; waits for Save role too
  const [docsDraft, setDocsDraft] = useState<Record<string, boolean>>({})
  const docsOf = (r: Role) => (r.id in docsDraft ? docsDraft[r.id]! : !!r.roleDocsOnly)
  const setDocs = (r: Role, v: boolean) => setDocsDraft(d => { const out = { ...d }; if (v === !!r.roleDocsOnly) delete out[r.id]; else out[r.id] = v; return out })
  const dropPerms = (id: string) => { setPermDraft(d => { const out = { ...d }; delete out[id]; return out }); setDocsDraft(d => { const out = { ...d }; delete out[id]; return out }); setNoStockDraft(d => { const out = { ...d }; delete out[id]; return out }); setCrmDraft(d => { const out = { ...d }; delete out[id]; return out }); setCostDraft(d => { const out = { ...d }; delete out[id]; return out }) }
  // CRM stage 0: which leads, deals, activities and enquiries the role sees; waits for Save role too
  const [crmDraft, setCrmDraft] = useState<Record<string, NonNullable<Role['crmScope']>>>({})
  const crmOf = (r: Role) => crmDraft[r.id] ?? r.crmScope ?? 'all'
  const setCrm = (r: Role, v: NonNullable<Role['crmScope']>) => setCrmDraft(d => { const out = { ...d }; if (v === (r.crmScope ?? 'all')) delete out[r.id]; else out[r.id] = v; return out })
  // client list 23 Dec (DN-04): the right to deliver without stock, saved with the role like its ticks
  const [noStockDraft, setNoStockDraft] = useState<Record<string, boolean>>({})
  const noStockOf = (r: Role) => r.id === 'owner' || (r.id in noStockDraft ? noStockDraft[r.id]! : !!r.deliverNoStock)
  const setNoStock = (r: Role, v: boolean) => setNoStockDraft(d => { const out = { ...d }; if (v === !!r.deliverNoStock) delete out[r.id]; else out[r.id] = v; return out })
  // client, 26 Dec: what items were bought for, in the item dropdown; shown to every role until it is hidden here
  const [costDraft, setCostDraft] = useState<Record<string, boolean>>({})
  const costOf = (r: Role) => r.id === 'owner' || (costDraft[r.id] ?? r.showItemCost !== false)
  const setCost = (r: Role, v: boolean) => setCostDraft(d => { const out = { ...d }; if (v === (r.showItemCost !== false)) delete out[r.id]; else out[r.id] = v; return out })
  const dirty = (r: Role) => !!permDraft[r.id] || r.id in costDraft || r.id in docsDraft || r.id in noStockDraft || r.id in crmDraft
  // screen by screen (16 Dec, like WB ERP): each module opens to its screens, each with its own ticks
  const [openMods, setOpenMods] = useState<ReadonlySet<string>>(new Set())
  const toggleMod = (id: string) => setOpenMods(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const [screenFind, setScreenFind] = useState('')
  const [grantedOnly, setGrantedOnly] = useState(false)
  // round 8: the grid's modules in folding groups, and how many rights each role has (display only)
  const gridModules = MODULES.filter(m => m.id !== 'masters' && m.id !== 'transactions' && (!server || (SERVER_MODULES as readonly string[]).includes(m.id)))
  const gridIds = gridModules.map(m => m.id)
  const groups = permGroups(gridIds)
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const fold = (id: string) => setFolded(f => { const n = new Set(f); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const tallyText = (r: Role) => { const k = permTally(permsOf(r), gridIds, ACTIONS)
    // screen ticks (16 Dec) are counted on their own: how many screens the role has rights on, beside its module ticks
    const scr = Object.entries(permsOf(r)).filter(([key, a]) => key.includes(':') && (a ?? []).length > 0).length
    return scr ? tf('{name}: {on} of {of} module permissions, and rights on {n} single screens', { name: r.name, on: k.on, of: k.of, n: scr }) : tf('{name}: {on} of {of} permissions', { name: r.name, on: k.on, of: k.of }) }
  const saveRole = (r: Role) => { if (!dirty(r)) return
    const perms = permDraft[r.id] ?? r.perms, roleDocsOnly = docsOf(r)
    if (server) void serverAct(() => roleOnServer({ ...r, perms, roleDocsOnly, ...(r.id in noStockDraft ? { deliverNoStock: noStockDraft[r.id] } : {}), ...(r.id in crmDraft ? { crmScope: crmDraft[r.id] } : {}), ...(r.id in costDraft ? { showItemCost: costDraft[r.id] } : {}) }), `${r.name} saved.`).then(x => { if (x !== undefined) dropPerms(r.id) })
    else if (act(d => { const y = d.roles.find(z => z.id === r.id)!; y.perms = perms; y.roleDocsOnly = roleDocsOnly }, `${r.name} saved.`) !== false) dropPerms(r.id) }
  // a module's screens in the grid: Home and Help always open, so they are not listed
  const screensOfModule = (m: typeof MODULES[number]) => m.pages.filter(pg => !(m.id === 'reports' && (pg.id === 'home' || pg.id === 'help')))
  const find = screenFind.trim().toLowerCase()
  const screenRows = (r: Role, m: typeof MODULES[number]) => screensOfModule(m).filter(pg => {
    const k = `${m.id}:${pg.id}`
    if (grantedOnly && !ACTIONS.some(a => screenCan(permsOf(r), k, a))) return false
    return !find || tr(pg.label).toLowerCase().includes(find) || tr(m.label).toLowerCase().includes(find)
  })
  const moduleListed = (r: Role, m: typeof MODULES[number]) => {
    if (grantedOnly && keyActs(permsOf(r), m.id).length === 0 && screenRows(r, m).length === 0) return false
    return !find || tr(m.label).toLowerCase().includes(find) || screenRows(r, m).length > 0
  }
  /** WB ERP's badge: what the module gives the role at a glance. */
  const moduleBadge = (r: Role, m: typeof MODULES[number]) => {
    const perms = permsOf(r)
    if (keyActs(perms, m.id).includes('view')) return { tone: 'green' as const, text: tr('Full module') }
    const pages = screensOfModule(m), on = pages.filter(pg => keyActs(perms, `${m.id}:${pg.id}`).includes('view')).length
    return on ? { tone: 'amber' as const, text: tf('{on} of {of} screens', { on, of: pages.length }) } : { tone: 'neutral' as const, text: tr('No access') }
  }
  return (
    <div className="settings">
      <PageHeader title="Users & Roles" subtitle={<span className="muted">Who can see and do what, and in which branches. Signed in as <b>{user.name}</b>.</span>}
        actions={<Btn perm={['settings', 'create']} icon={<Plus size={16} />} onClick={() => { if (server) { setAdding({ name: '', email: '', username: '', roleId: 'sales', all: false, branchId: data.branches[0]?.id ?? '', password: '' }); return } const id = uid('u'); if (act(d => { const lim = PLAN_USERS[editionOf(d.company)]; if (d.users.filter(u => u.active).length >= lim) throw new Error(`The ${editionName(d.company)} plan allows up to ${lim} active users. Move to a bigger plan in Settings › Organization & Plan, or deactivate a user first.`); d.users.push({ id, name: 'New user', email: '', roleId: 'sales', branches: 'all', active: true }) }, 'User added. Set their name, role and branches.')) setEditing({ id, patch: {} }) }}>Add user</Btn>} />
      <Section title="Users" actions={server && data.users.some(mayReset) ? <Btn size="sm" data-testid="user-reset-open" onClick={() => setResetPick(true)}>Reset a password</Btn> : undefined}>
        {userList.box}{userList.none}
        {!userList.none && <div className="table-wrap"><table className="dt" data-testid="users-table">
          <thead><tr><th>{tr('Name')}</th><th>{tr('Email')}</th><th>{tr('Role')}</th><th>{tr('Branch access')}</th><th>{tr('Active')}</th><th aria-label={tr('Edit')} /></tr></thead>
          <tbody>{userList.rows.map(u => (
            <tr key={u.id}>
              <td><span className="user-cell"><span className={`avatar role-dot role-${roleTone(u.roleId)}`} aria-hidden data-testid={`avatar-${u.id}`}>{initials(u.name)}</span><b data-testid={`user-name-${u.id}`}>{u.name}</b></span></td>
              {/* the whole address shows (it was cut off), and in a tooltip too */}
              <td className="user-email" title={u.email || u.username} data-testid={`user-email-${u.id}`}>{u.email || (u.username ? <span><span className="muted small">{tr('Username')}:</span> {u.username}</span> : <span className="muted">—</span>)}</td>
              <td data-testid={`user-role-${u.id}`}>{roleName_(u.roleId)}</td>
              <td className="small">{branchText(u.branches)}</td>
              <td>{u.active ? <Badge tone="green">{tr('Active')}</Badge> : <Badge>{tr('Not active')}</Badge>}</td>
              <td className="row-save">{mayEdit(u) && <Btn size="sm" icon={<Pencil size={14} />} aria-label={`${tr('Edit')} ${u.name}`} data-testid={`user-edit-${u.id}`} onClick={() => setEditing({ id: u.id, patch: {} })}>Edit</Btn>}</td>
            </tr>))}
          </tbody></table></div>}
        {userList.pager}
      </Section>
      <Section title="Role permissions" actions={<Btn size="sm" perm={['settings', 'create']} data-testid="role-add" onClick={() => { const id = uid('role'); if (server) { void serverAct(() => roleOnServer({ id, name: 'New role', description: 'Custom role', locked: false, perms: { reports: ['view'] } as Role['perms'] }), 'Role added. Name it and tick what it may do.').then(r => { if (r) setRoleId(id) }); return } act(d => { d.roles.push({ id, name: 'New role', description: 'Custom role', perms: Object.fromEntries(MODULES.map(m => [m.id, m.id === 'reports' ? ['view'] : []])) as Role['perms'] }) }); setRoleId(id) }}>Add role</Btn>}>
        <div className="seg role-tabs" role="tablist">{data.roles.map(r => <button key={r.id} role="tab" aria-selected={r.id === role.id} className={r.id === role.id ? 'on' : ''} onClick={() => setRoleId(r.id)} title={tallyText(r)}>{r.name} <span className="muted small">{data.users.filter(u => u.roleId === r.id).length}</span>{roleUserCount(data.users, r.id) === 0 && <span className="role-unused small" data-testid={`role-unused-${r.id}`}>{tr('Not in use')}</span>}{dirty(r) && <span className="unsaved-dot" title={tAttr('Changes not saved yet')} role="img" aria-label={tAttr('not saved')}> •</span>}</button>)}</div>
        <div className="role-head">
          {server ? <input className="cell-in role-name" value={roleName?.id === role.id ? roleName.name : role.name} disabled={!editable || role.locked || !within(role)} onChange={e => setRoleName({ id: role.id, name: e.target.value })}
            onBlur={() => { if (roleName?.id === role.id && roleName.name.trim() && roleName.name !== role.name) void serverAct(() => roleOnServer({ ...role, name: roleName.name }), 'Role renamed.').then(() => setRoleName(null)) }} aria-label={tAttr('Role name')} data-testid="role-name" />
            : <input className="cell-in role-name" value={role.name} disabled={!editable || role.locked} onChange={e => act(d => { d.roles.find(r => r.id === role.id)!.name = e.target.value })} aria-label={tAttr('Role name')} />}
          {role.locked && <Badge tone="navy"><Lock size={11} /> Full access, not editable</Badge>}
          <span className="muted small">{role.description}</span>
        </div>
        <p className="small role-summary" data-testid="role-summary"><b>{tallyText(role)}</b>{roleUserCount(data.users, role.id) === 0 && <> · <span className="muted">{tr('Not in use: no user has this role yet.')}</span></>}</p>
        <div className="role-docs" data-testid="role-docs">
          <Field label="Documents this role sees">
            <select value={docsOf(role) ? 'role' : 'all'} disabled={!editable || role.locked || !within(role)} onChange={e => setDocs(role, e.target.value === 'role')} data-testid="role-docs-scope">
              <option value="all">{tr('Every document in its branches')}</option>
              <option value="role">{tr('Only documents made by users with this role')}</option>
            </select>
          </Field>
          <span className="small muted">{tr('Applies to sales invoices and purchase bills: lists, panels, search and price history.')}</span>
        </div>
        {server && <div className="role-docs" data-testid="role-crm">
          <Field label="CRM records this role sees">
            <select value={crmOf(role)} disabled={!editable || role.locked || !within(role)} onChange={e => setCrm(role, e.target.value as NonNullable<Role['crmScope']>)} data-testid="role-crm-scope">
              <option value="all">{tr('Every record in its branches')}</option>
              <option value="team">{tr('Records of the teams they manage, and their own')}</option>
              <option value="own">{tr('Only their own records')}</option>
            </select>
          </Field>
          <span className="small muted">{tr('Applies to leads, deals, activities and enquiries: lists, panels, search and reports. Teams are set in CRM > CRM Settings.')}</span>
        </div>}
        {server && <div className="role-docs" data-testid="role-no-stock">
          <Field label="Delivery without stock">
            <select value={noStockOf(role) ? 'yes' : 'no'} disabled={!editable || role.locked || !within(role) || user.roleId !== 'owner'} onChange={e => setNoStock(role, e.target.value === 'yes')} data-testid="role-no-stock-pick">
              <option value="no">{tr('Not allowed')}</option>
              <option value="yes">{tr('Allowed')}</option>
            </select>
          </Field>
          <span className="small muted">{tr('Goods may go out before they are received. It works only where Settings > Workflow Studio > Sales allows delivery without stock. Only the Owner gives this right.')}</span>
        </div>}
        {server && <div className="role-docs" data-testid="role-item-cost">
          <Field label="Purchase cost in the item dropdown">
            <select value={costOf(role) ? 'yes' : 'no'} disabled={!editable || role.locked || !within(role)} onChange={e => setCost(role, e.target.value === 'yes')} data-testid="role-item-cost-pick">
              <option value="yes">{tr('Shown')}</option>
              <option value="no">{tr('Hidden')}</option>
            </select>
          </Field>
          <span className="small muted">{tr('What is left of each purchase and what it cost, beside the item while it is picked. Hidden: the role sees the stock in each warehouse only.')}</span>
        </div>}
        <div className="perm-tools" data-testid="perm-tools">
          <input type="search" className="cell-in" placeholder={tr('Find a screen')} value={screenFind} onChange={e => setScreenFind(e.target.value)} aria-label={tr('Find a screen')} data-testid="perm-find" />
          <label className="check"><input type="checkbox" checked={grantedOnly} onChange={e => setGrantedOnly(e.target.checked)} data-testid="perm-granted-only" /> {tr('Granted only')}</label>
          <Btn size="sm" variant="ghost" data-testid="perm-open-all" onClick={() => { setOpenMods(new Set(gridIds)); setFolded(new Set()) }}>Open all</Btn>
          <Btn size="sm" variant="ghost" data-testid="perm-close-all" onClick={() => setOpenMods(new Set())}>Close all</Btn>
          <span className="small muted">{tr('A module tick covers all its screens. Open a module to give single screens instead. Home and Help always open.')}</span>
        </div>
        <table className="dt perm-matrix" data-testid="perm-matrix">
          <thead><tr><th>Module</th>{ACTIONS.map(a => <th key={a} className="num">{({ view: 'View', create: 'Create', post: 'Post / approve', export: 'Export / print' })[a]}</th>)}</tr></thead>
          {groups.map(g => { const k = permTally(permsOf(role), g.modules, ACTIONS), open = !folded.has(g.id)
            return <tbody key={g.id} data-testid={`perm-group-${g.id}`}>
              <tr className="perm-group"><th colSpan={ACTIONS.length + 1}><button type="button" className="perm-group-btn" aria-expanded={open} onClick={() => fold(g.id)} data-testid={`perm-group-toggle-${g.id}`}>
                <ChevronDown size={14} aria-hidden className={open ? 'perm-fold' : 'perm-fold folded'} /> {tr(g.label)} <span className="muted small">{tf('{on} of {of}', { on: k.on, of: k.of })}</span></button></th></tr>
              {open && gridModules.filter(m => g.modules.includes(m.id) && moduleListed(role, m)).map(m => { const mo = openMods.has(m.id) || !!find, b = moduleBadge(role, m), rows = mo ? screenRows(role, m) : []
                return <Fragment key={m.id}><tr className="perm-mod" data-testid={`perm-mod-${m.id}`}><td>
                  <button type="button" className="perm-mod-btn" aria-expanded={mo} onClick={() => toggleMod(m.id)} data-testid={`perm-mod-toggle-${m.id}`} title={tr(mo ? 'Hide its screens' : 'Show its screens')}>
                    <ChevronRight size={13} aria-hidden className={mo ? 'perm-fold open' : 'perm-fold'} /> {tr(m.label)}</button>
                  {' '}<span data-testid={`perm-badge-${m.id}`}><Badge tone={b.tone}>{b.text}</Badge></span></td>{ACTIONS.map(a => (
            <td key={a} className="num"><input type="checkbox" aria-label={`${role.name} ${a} ${m.label}`} disabled={!editable || role.locked || !within(role) || !hasRight(m.id, a)} checked={permsOf(role)[m.id]?.includes(a) ?? false} onChange={() => togglePerm(role, m.id, a)} /></td>))}</tr>
                  {rows.map(pg => { const k = `${m.id}:${pg.id}`
                    return <tr key={k} className="perm-screen" data-testid={`perm-screen-${m.id}-${pg.id}`}><td>{tr(pg.label)}</td>{ACTIONS.map(a => { const byModule = keyActs(permsOf(role), m.id).includes(a)
                      return <td key={a} className="num"><input type="checkbox" aria-label={`${role.name} ${a} ${tr(m.label)} ${tr(pg.label)}`} title={byModule ? tr('Given by the module tick above') : undefined}
                        disabled={byModule || !editable || role.locked || !within(role) || !hasRight(k, a)} checked={byModule || keyActs(permsOf(role), k).includes(a)} onChange={() => toggleKey(role, k, a)} data-testid={`perm-${m.id}-${pg.id}-${a}`} /></td> })}</tr> })}
                  {mo && rows.length === 0 && <tr className="perm-screen"><td colSpan={ACTIONS.length + 1} className="muted small">{tr('No screen matches.')}</td></tr>}</Fragment> })}</tbody> })}
        </table>
        {dirty(role) && <div className="save-bar" data-testid="role-unsaved"><span>{role.name}: changes not saved yet.</span><Btn size="sm" variant="ghost" data-testid="role-discard" onClick={() => dropPerms(role.id)}>Discard</Btn><Btn size="sm" variant="primary" disabled={busy} data-testid="role-save" onClick={() => saveRole(role)}>Save role</Btn></div>}
        {server ? <p className="small muted" data-testid="perm-server-note">The server checks these rights on every request and records each change in the audit trail. A change applies the next time the user signs in.</p>
          : <p className="demo-note">Access control here runs in the browser for demonstration. A production version enforces the same rules on the server and records an audit trail.</p>}
      </Section>
      {adding && <Modal help="settings:users#Add a person" entry title="Add user" onClose={() => setAdding(null)} actions={<>
        <Btn onClick={() => setAdding(null)}>Cancel</Btn>
        <Btn variant="primary" data-testid="user-add-save" onClick={() => void serverAct(() => userOnServer({ name: adding.name, email: adding.email.trim(), username: adding.username.trim(), roleId: adding.roleId, branches: adding.all ? 'all' : [adding.branchId], password: adding.password }),
          r => r.sameSignIn ? `${adding.name} added. They already sign in to ${r.sameSignIn}, so they keep that password and pick this company under Company at the top.` : `User ${adding.name} added. They change the starting password when they first sign in.`).then(r => { if (r) setAdding(null) })}>Add user</Btn></>}>
        <div className="form-grid">
          <Field label="Name"><input value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} data-testid="user-add-name" /></Field>
          <Field label="Username" hint="A short name to sign in with, such as newdelmon. Give a username, an email or both."><input value={adding.username} onChange={e => setAdding({ ...adding, username: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} data-testid="user-add-username" /></Field>
          <Field label="Email (optional with a username)"><input type="email" value={adding.email} onChange={e => setAdding({ ...adding, email: e.target.value })} data-testid="user-add-email" /></Field>
          <Field label="Role"><select value={adding.roleId} onChange={e => setAdding({ ...adding, roleId: e.target.value })} data-testid="user-add-role">{data.roles.filter(within).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          <Field label="Branch access"><select value={adding.all ? 'all' : adding.branchId} onChange={e => setAdding({ ...adding, all: e.target.value === 'all', branchId: e.target.value === 'all' ? adding.branchId : e.target.value })} data-testid="user-add-branch">
            <option value="all">All branches</option>{data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Starting password" hint="At least 10 characters, with letters and a number. They must change it at first sign-in. Someone who already signs in to another company of your group keeps their password: leave this empty."><input type="password" value={adding.password} onChange={e => setAdding({ ...adding, password: e.target.value })} autoComplete="new-password" data-testid="user-add-password" /></Field>
        </div>
      </Modal>}
      {editing && editUser && (() => { const u0 = editUser, p = editing.patch, u: AppUser = { ...u0, ...p }, ch = changes(u0, p)
        return <Modal entry title={fill(tr('Edit {name}'), { name: u0.name })} onClose={() => setEditing(null)} actions={<>
          <Btn variant="primary" disabled={busy || !ch.length} data-testid={`user-save-${u0.id}`} onClick={() => saveUser(u0, p)}>Save</Btn>
          <Btn data-testid={`user-cancel-${u0.id}`} onClick={() => setEditing(null)}>Cancel</Btn></>}>
          <div className="form-grid" data-testid="user-edit">
            <Field label="Name"><input value={u.name} disabled={!editable || server} onChange={e => edit({ name: e.target.value })} aria-label={tAttr('User name')} data-testid="user-edit-name" /></Field>
            <Field label="Email"><input type="email" value={u.email} disabled={!editable || server} onChange={e => edit({ email: e.target.value })} aria-label={tAttr('Email')} data-testid="user-edit-email" /></Field>
            <Field label="Role"><select disabled={!rowEditable(u0)} value={u.roleId} onChange={e => edit({ roleId: e.target.value })} aria-label={`Role for ${u0.name}`} data-testid="user-edit-role">{data.roles.filter(r => r.id === u0.roleId || within(r)).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="Branch access"><div className="branch-checks">
              <label className="check"><input type="checkbox" disabled={!rowEditable(u0)} checked={u.branches === 'all'} onChange={e => edit({ branches: e.target.checked ? 'all' : [data.branches[0].id] })} data-testid="user-edit-all-branches" /> {tr('All')}</label>
              {u.branches !== 'all' && data.branches.map(b => <label key={b.id} className="check"><input type="checkbox" disabled={!rowEditable(u0)} checked={(u.branches as string[]).includes(b.id)}
                onChange={e => edit({ branches: toggleBranch(u.branches, b.id, e.target.checked) })} /> {b.name}</label>)}
            </div></Field>
            <Field label="Active"><label className="check"><input type="checkbox" disabled={!rowEditable(u0) || u0.id === user.id} checked={u.active} onChange={e => edit({ active: e.target.checked })} aria-label={`Active ${u0.name}`} data-testid="user-edit-active" /> {tr('Can sign in')}</label></Field>
          </div>
          {ch.length > 0 ? <div className="user-edit-changes"><p className="small"><b data-testid="user-confirm-title">{confirmTitle(u0, p)}</b></p>
            <ul className="confirm-list" data-testid="user-confirm-changes">{ch.map(c => <li key={c.key} data-testid={`user-confirm-${c.key}`}>{c.text}</li>)}</ul>
            <p className="small muted">{server ? tr('It applies the next time they sign in, and is recorded in the audit trail.') : tr('It applies straight away.')}</p></div>
            : <p className="small muted" data-testid="user-edit-nochange">{tr('Change a field, then Save. Nothing is saved until then.')}</p>}
        </Modal> })()}
      {resetPick && <Modal title="Reset a password" onClose={() => setResetPick(false)} actions={<Btn onClick={() => setResetPick(false)}>Cancel</Btn>}>
        <p className="small muted">For someone who forgot their password. Pick the person; you set a starting password next.</p>
        <div className="pick-list" data-testid="user-reset-list">{data.users.filter(mayReset).map(u => <Btn key={u.id} data-testid={`user-reset-${u.id}`} onClick={() => { setResetPick(false); setResetting({ user: u, password: '' }) }}>{u.name}</Btn>)}</div>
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
