/* A sales team in a popup: made or changed on CRM Settings, and made from the category or the complaint that needs it. */
import { useState } from 'react'
import { useApp } from '../../lib/store'
import { t as tr } from '../../lib/i18n'
import { crmTeamOnServer } from '../../lib/server'
import { saveTeam, type CrmTeam } from '../../lib/stages'
import { WrapSelect } from '../../components/MasterSelect'
import { Btn, Field, Modal } from '../../components/ui'

export type TeamDraft = Omit<CrmTeam, 'id'> & { id?: string }
export const NEW_TEAM: TeamDraft = { name: '', managerId: '', members: [], active: true }
export function TeamPop({ team, onClose, onSaved }: { team: TeamDraft; onClose: () => void; onSaved?: (id: string) => void }) {
  const { idx, act, server, serverAct, user, busy } = useApp(), d = idx.data
  const people = d.crmSetup?.people ?? d.users.filter(u => u.active).map(u => ({ id: u.id, name: u.name }))
  const name = (id: string) => people.find(p => p.id === id)?.name ?? d.users.find(u => u.id === id)?.name ?? tr('Another user')
  const [f, setF] = useState(team)
  const listed = [...people, ...[f.managerId, ...f.members].filter(id => id && !people.some(p => p.id === id)).map(id => ({ id, name: name(id) }))]
  const save = async () => {
    const msg = `${f.name.trim()} saved.`
    if (server) { const r = await serverAct(() => crmTeamOnServer(f), msg); if (r !== undefined) { onSaved?.(r.id); onClose() } }
    else if (act(x => saveTeam(x, f, user.id), msg) !== false) onClose()
  }
  return <Modal help="crm:settings#Set up a sales team" title={f.id ? 'Edit sales team' : 'New sales team'} onClose={onClose} testid="team-form" actions={<>
      <Btn onClick={onClose}>Cancel</Btn>
      <Btn variant="primary" disabled={busy || !f.name.trim() || !f.managerId} onClick={() => void save()} data-testid="team-save">Save</Btn></>}>
      <div className="form-grid">
        <Field label="Team name"><input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} data-testid="team-name" /></Field>
        <Field label="Manager"><WrapSelect value={f.managerId} onChange={e => setF({ ...f, managerId: e.target.value, members: f.members.filter(m => m !== e.target.value) })} data-testid="team-manager"><option value="">{tr('Choose a person')}</option>{listed.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></Field>
        <div className="field field-wide" role="group" aria-label={tr('Members')}><span className="field-label">{tr('Members')}</span><div className="chips" data-testid="team-members">{listed.filter(p => p.id !== f.managerId).map(p => <label key={p.id} className="check"><input type="checkbox" checked={f.members.includes(p.id)} onChange={e => setF({ ...f, members: e.target.checked ? [...f.members, p.id] : f.members.filter(m => m !== p.id) })} /> {p.name}</label>)}</div></div>
        <label className="check"><input type="checkbox" checked={f.active} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="team-active" /> {tr('Active')}</label>
      </div>
  </Modal>
}
