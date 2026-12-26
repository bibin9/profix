// Report step 7 (21 Dec): tidy test branches and users out of a company before it is shown to clients.
// Settings › Sample Data, the Owner only, server books only. Nothing is deleted: a branch gets a proper name and a user
// is switched off (an Owner can switch them back on in Users & Roles). Review changes shows exactly what will happen
// first and changes nothing; Apply makes all of it or none of it, and each change goes to the Audit Log.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/server'
import { useApp } from '../lib/store'
import { t, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { Btn, Badge, Modal, Section } from './ui'

type Branch = { id: string; code: string; name: string; city: string; active: boolean; warehouses: number; users: number; looksTest: string | null }
type User = { id: string; name: string; email: string; username: string; roleId: string; roleName: string; active: boolean; lastLoginAt: string | null; you: boolean; looksTest: string | null }
type Step = { kind: 'rename-branch' | 'switch-off-user'; id: string; label: string; from: string; to: string; refused?: string }
type Review = { branches: Branch[]; users: User[] }

/** What the Owner has asked for so far: new branch names by branch id, and users to switch off. */
export function tidyRequest(names: Record<string, string>, branches: Branch[], off: Set<string>) {
  const renames = branches.filter(b => (names[b.id] ?? '').trim() && names[b.id].trim() !== b.name).map(b => ({ branchId: b.id, name: names[b.id].trim() }))
  return { renames, switchOff: [...off] }
}

export function TidyTestData() {
  const { toast, reload } = useApp()
  const [data, setData] = useState<Review | null>(null)
  const [err, setErr] = useState('')
  const [onlyTest, setOnlyTest] = useState(true)
  const [names, setNames] = useState<Record<string, string>>({})
  const [off, setOff] = useState<Set<string>>(new Set())
  const [plan, setPlan] = useState<Step[] | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { api<Review>('GET', '/tidy/review').then(r => { setData(r); setErr('') }, e => setErr((e as Error).message)) }, [])
  useEffect(load, [load])

  const anyTest = !!data && (data.branches.some(b => b.looksTest) || data.users.some(u => u.looksTest))
  const showOnly = onlyTest && anyTest
  const branches = useMemo(() => (data?.branches ?? []).filter(b => !showOnly || b.looksTest || (names[b.id] ?? '').trim()), [data, showOnly, names])
  const users = useMemo(() => (data?.users ?? []).filter(u => !showOnly || u.looksTest || off.has(u.id)), [data, showOnly, off])
  const request = useMemo(() => tidyRequest(names, data?.branches ?? [], off), [names, data, off])
  const chosen = request.renames.length + request.switchOff.length

  const review = async () => {
    setBusy(true)
    try { setPlan((await api<{ steps: Step[] }>('POST', '/tidy/apply', { ...request, dryRun: true })).steps) }
    catch (e) { toast('err', (e as Error).message) } finally { setBusy(false) }
  }
  const apply = async () => {
    if (!plan) return
    const ok = plan.filter(s => !s.refused)
    setBusy(true)
    try {
      const r = await api<{ changes: number }>('POST', '/tidy/apply', {
        renames: ok.filter(s => s.kind === 'rename-branch').map(s => ({ branchId: s.id, name: s.to })),
        switchOff: ok.filter(s => s.kind === 'switch-off-user').map(s => s.id), dryRun: false })
      toast('ok', tf('{n} changes made. Each one is in the Audit Log.', { n: String(r.changes) }))
      setPlan(null); setNames({}); setOff(new Set()); load(); void reload()
    } catch (e) { toast('err', (e as Error).message); setPlan(null) } finally { setBusy(false) }
  }
  const toggleOff = (id: string, on: boolean) => setOff(s => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })

  return (
    <Section title={t('Tidy test branches and users')} className="tidy-wide">
      <div data-testid="tidy">
        <p className="small">{t('Before you show this company to clients, give test branches a proper name and switch off test users. Nothing is deleted, and a switched-off user can be switched back on in Users & Roles. You see every change before it is made.')}</p>
        {err && <p className="hint-note" data-testid="tidy-error">{err}</p>}
        {!data && !err && <div className="skel-rows" aria-busy="true" role="progressbar" aria-label={t('Loading')}><div className="skel" /><div className="skel" /><div className="skel" /></div>}
        {data && <>
          {anyTest
            ? <label className="check" data-testid="tidy-only-test-label"><input type="checkbox" checked={onlyTest} onChange={e => setOnlyTest(e.target.checked)} data-testid="tidy-only-test" /> {t('Show only the ones that look like tests')}</label>
            : <p className="muted small" data-testid="tidy-none-flagged">{t('Nothing here looks like a test. All branches and users are listed, in case you know of one.')}</p>}

          <h3 className="tidy-h">{t('Branches')}</h3>
          {branches.length === 0 ? <p className="muted small">{t('No branch looks like a test.')}</p> :
            <div className="table-wrap dt-cardable"><table className="dt compact-table tidy-table" data-testid="tidy-branches">
              <thead><tr><th>{t('Code')}</th><th>{t('Name now')}</th><th>{t('Stores')}</th><th>{t('Users')}</th><th>{t('Why it is listed')}</th><th>{t('New name')}</th></tr></thead>
              <tbody>{branches.map(b => <tr key={b.id} data-testid={`tidy-branch-${b.code}`}>
                <td data-label={t('Code')}>{b.code}</td><td data-label={t('Name now')}>{b.name}{b.city ? <span className="muted"> · {b.city}</span> : null}</td>
                <td data-label={t('Stores')}>{b.warehouses}</td><td data-label={t('Users')}>{b.users}</td>
                <td data-label={t('Why it is listed')}>{b.looksTest ? <Badge tone="amber">{t('Looks like a test')}</Badge> : <span className="muted">—</span>}{b.looksTest && <span className="muted small"> {b.looksTest}</span>}</td>
                <td data-label={t('New name')}><input className="input" value={names[b.id] ?? ''} placeholder={t('Keep this name')} aria-label={tf('New name for branch {code}', { code: b.code })}
                  maxLength={120} onChange={e => setNames(n => ({ ...n, [b.id]: e.target.value }))} data-testid={`tidy-branch-name-${b.code}`} /></td>
              </tr>)}</tbody>
            </table></div>}

          <h3 className="tidy-h">{t('Users')}</h3>
          {users.length === 0 ? <p className="muted small">{t('No user looks like a test.')}</p> :
            <div className="table-wrap dt-cardable"><table className="dt compact-table tidy-table" data-testid="tidy-users">
              <thead><tr><th>{t('Name')}</th><th>{t('Signs in with')}</th><th>{t('Role')}</th><th>{t('Last sign-in')}</th><th>{t('Why it is listed')}</th><th>{t('Switch off')}</th></tr></thead>
              <tbody>{users.map(u => <tr key={u.id} data-testid={`tidy-user-${u.username || u.email}`}>
                <td data-label={t('Name')}>{u.name}</td><td data-label={t('Signs in with')}>{u.username || u.email}</td><td data-label={t('Role')}>{t(u.roleName)}</td>
                <td data-label={t('Last sign-in')}>{u.lastLoginAt ? fmtDate(u.lastLoginAt.slice(0, 10)) : <span className="muted">{t('Never')}</span>}</td>
                <td data-label={t('Why it is listed')}>{u.looksTest ? <Badge tone="amber">{t('Looks like a test')}</Badge> : <span className="muted">—</span>}{u.looksTest && <span className="muted small"> {u.looksTest}</span>}</td>
                <td data-label={t('Switch off')}>{u.you ? <Badge tone="teal">{t('You')}</Badge> : !u.active ? <Badge>{t('Switched off')}</Badge>
                  : <label className="check"><input type="checkbox" checked={off.has(u.id)} onChange={e => toggleOff(u.id, e.target.checked)} aria-label={tf('Switch off {name}', { name: u.name })} data-testid={`tidy-off-${u.username || u.email}`} /> {t('Switch off')}</label>}</td>
              </tr>)}</tbody>
            </table></div>}

          {/* the next step shows only once something is chosen (valid next step only) */}
          {chosen > 0 && <div className="tidy-bar" data-testid="tidy-bar">
            <span>{tf('{n} changes chosen', { n: String(chosen) })}</span>
            <Btn variant="primary" onClick={() => void review()} disabled={busy} data-testid="tidy-review">{t('Review changes')}</Btn>
            <Btn variant="ghost" onClick={() => { setNames({}); setOff(new Set()) }} data-testid="tidy-clear">{t('Clear')}</Btn>
          </div>}
        </>}
      </div>
      {plan && <Modal title={t('Make these changes?')} onClose={() => setPlan(null)} testid="tidy-confirm"
        actions={<>{plan.some(s => !s.refused) && <Btn variant="primary" onClick={() => void apply()} disabled={busy} data-testid="tidy-apply">{tf('Make {n} changes', { n: String(plan.filter(s => !s.refused).length) })}</Btn>}
          <Btn onClick={() => setPlan(null)} data-testid="tidy-cancel">{t('Cancel')}</Btn></>}>
        <p className="small">{t('Nothing has changed yet. Nothing is deleted, and each change goes to the Audit Log.')}</p>
        <ul className="tidy-plan" data-testid="tidy-plan">{plan.map(s => <li key={s.kind + s.id} className={s.refused ? 'tidy-refused' : ''} data-testid={`tidy-step-${s.refused ? 'refused' : 'ok'}`}>
          {s.kind === 'rename-branch' ? tf('Branch {code}: {from} becomes {to}', { code: s.label, from: s.from, to: s.to }) : tf('{name}: switched off, signed out now', { name: s.label })}
          {s.refused && <span className="tidy-why"> {t('Not done:')} {t(s.refused)}</span>}
        </li>)}</ul>
      </Modal>}
    </Section>
  )
}
