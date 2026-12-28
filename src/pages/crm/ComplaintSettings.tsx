/* CRM Settings › Complaints (CRM stage 3c): the categories and the team each goes to, the time to resolve, and when the manager is told. */
import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Save } from 'lucide-react'
import { useApp } from '../../lib/store'
import { t as tr, tf } from '../../lib/i18n'
import { ticketSetupOnServer, TICKET_PRIORITIES, type TicketCategory, type TicketSetup } from '../../lib/tickets'
import { WrapSelect } from '../../components/MasterSelect'
import { Btn, Field, Modal, Section } from '../../components/ui'
import { NEW_TEAM, TeamPop } from './TeamPop'

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
function problemOf(s: TicketSetup): string | null {
  const names = s.categories.map(c => c.label.trim().toLowerCase())
  if (names.some(n => !n)) return 'Name every category.'
  if (new Set(names).size !== names.length) return 'Two categories have the same name.'
  if (!s.categories.some(c => c.active)) return 'Keep at least one category in use.'
  if (TICKET_PRIORITIES.some(p => !whole(s.hours[p], 1, 2000))) return 'Enter 1 to 2,000 hours.'
  if (TICKET_PRIORITIES.some((p, i) => i > 0 && s.hours[p] < s.hours[TICKET_PRIORITIES[i - 1]!])) return 'A more urgent complaint cannot have more time than a less urgent one.'
  return s.escalateHours !== null && !whole(s.escalateHours, 0, 720) ? 'Enter 0 to 720 hours.' : null
}
const num = (v: string) => (v === '' ? NaN : Number(v)), shown = (n: number) => (Number.isNaN(n) ? '' : n)

export function ComplaintSettings() {
  const { idx, serverAct, busy } = useApp(), saved = idx.data.crmSetup?.tickets, teams = idx.data.crmSetup?.ticketTeams ?? []
  const [draft, setDraft] = useState<TicketSetup | null>(null), [team, setTeam] = useState<number | null>(null)
  const s = draft ?? saved
  if (!s) return <p className="small muted">{tr('Loading…')}</p>
  const put = (p: Partial<TicketSetup>) => setDraft({ ...s, ...p }), set = (i: number, p: Partial<TicketCategory>) => put({ categories: s.categories.map((c, j) => (j === i ? { ...c, ...p } : c)) })
  const swap = (i: number, k: number) => { const next = [...s.categories]; [next[i], next[k]] = [next[k]!, next[i]!]; put({ categories: next }) }
  const problem = draft ? problemOf(draft) : null
  const save = async () => { if (draft && await serverAct(() => ticketSetupOnServer(draft), 'Complaint settings saved.') !== undefined) setDraft(null) }
  return <>
    <Section title="Categories of complaints" actions={<Btn size="sm" icon={<Plus size={14} />} onClick={() => put({ categories: [...s.categories, { id: '', label: '', teamId: null, active: true }] })} data-testid="tc-add">Add a category</Btn>}>
      <p className="small muted">{tr('A new complaint goes to the team of its category. The manager of the team is told, and anyone in it can take the complaint.')}</p>
      <div className="table-wrap"><table className="dt line-table stage-table" data-testid="tc-table"><thead><tr><th>{tr('Order')}</th><th>{tr('Category')}</th><th>{tr('Team')}</th><th>{tr('In use')}</th></tr></thead>
        <tbody>{s.categories.map((c, i) => <tr key={c.id || `new-${i}`} data-testid={`tc-row-${i}`}>
          <td><span className="row-btns"><Btn size="sm" variant="ghost" icon={<ArrowUp size={14} />} disabled={i === 0} aria-label={tf('Move {name} up', { name: c.label })} onClick={() => swap(i, i - 1)} />
            <Btn size="sm" variant="ghost" icon={<ArrowDown size={14} />} disabled={i === s.categories.length - 1} aria-label={tf('Move {name} down', { name: c.label })} onClick={() => swap(i, i + 1)} data-testid={`tc-down-${i}`} /></span></td>
          <td><input className="cell-in" value={c.label} maxLength={60} aria-label={tr('Category')} onChange={e => set(i, { label: e.target.value })} data-testid={`tc-label-${i}`} /></td>
          <td><WrapSelect className="cell-in" value={c.teamId ?? ''} aria-label={tf('Team for {name}', { name: c.label })} onChange={e => (e.target.value === '__new__' ? setTeam(i) : set(i, { teamId: e.target.value || null }))} data-testid={`tc-team-${i}`}><option value="">{tr('No team')}</option><option value="__new__">{tr('+ New team')}</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</WrapSelect></td>
          <td>{!c.id ? <Btn size="sm" variant="ghost" onClick={() => put({ categories: s.categories.filter((_, j) => j !== i) })} data-testid={`tc-remove-${i}`}>Remove</Btn> : <input type="checkbox" checked={c.active} aria-label={tf('{name} is in use', { name: c.label })} onChange={e => set(i, { active: e.target.checked })} data-testid={`tc-active-${i}`} />}</td></tr>)}</tbody></table></div>
    </Section>
    <Section title="Time to resolve">
      <p className="small muted">{tr('Counted in hours from when the complaint was recorded, day and night. It stands still while you wait for the customer.')}</p>
      <div className="form-grid">{TICKET_PRIORITIES.map(p => <Field key={p} label={`${tr(p)} (${tr('hours')})`}><input type="number" min={1} max={2000} value={shown(s.hours[p])} onChange={e => put({ hours: { ...s.hours, [p]: num(e.target.value) } })} data-testid={`tc-hours-${p}`} /></Field>)}</div>
      <label className="check"><input type="checkbox" checked={s.escalateHours !== null} onChange={e => put({ escalateHours: e.target.checked ? 0 : null })} data-testid="tc-escalate" /> {tr('Tell the manager when a complaint is past its time')}</label>
      {s.escalateHours !== null && <div className="inline-form"><Field label="Hours after its time" hint="0 tells the manager at once"><input type="number" min={0} max={720} value={shown(s.escalateHours)} onChange={e => put({ escalateHours: num(e.target.value) })} data-testid="tc-escalate-hours" /></Field></div>}
    </Section>
    {draft && <div className="save-bar" data-testid="tc-unsaved"><span role={problem ? 'alert' : undefined}>{tr(problem ?? 'Complaints: changes not saved yet.')}</span>
      <Btn size="sm" variant="ghost" onClick={() => setDraft(null)} data-testid="tc-discard">Discard</Btn><Btn size="sm" variant="primary" icon={<Save size={14} />} disabled={busy || !!problem} onClick={() => void save()} data-testid="tc-save">Save settings</Btn></div>}
    {team !== null && <TeamPop team={NEW_TEAM} onClose={() => setTeam(null)} onSaved={id => set(team, { teamId: id })} />}
  </>
}
/** A category made from the complaint that needs it; its team is set here too. */
export function CategoryPop({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { idx, serverAct, busy } = useApp(), s = idx.data.crmSetup!.tickets!, [label, setLabel] = useState(''), [teamId, setTeamId] = useState('')
  const taken = s.categories.some(c => c.label.toLowerCase() === label.trim().toLowerCase())
  const save = async () => { const r = await serverAct(() => ticketSetupOnServer({ ...s, categories: [...s.categories, { id: '', label: label.trim(), teamId: teamId || null, active: true }] }), 'Category added.'); if (r) { onSaved(r.categories.at(-1)!.id); onClose() } }
  return <Modal help="crm:complaints#Record a complaint" title="New category" onClose={onClose} testid="tc-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !label.trim() || taken} onClick={() => void save()} data-testid="tc-pop-save">Save</Btn></>}>
    <div className="form-grid"><Field label="Category *" hint={taken ? <span role="alert" className="neg">{tr('There is one with this name already.')}</span> : undefined}><input value={label} maxLength={60} onChange={e => setLabel(e.target.value)} data-testid="tc-pop-label" /></Field>
      <Field label="Team"><WrapSelect value={teamId} onChange={e => setTeamId(e.target.value)} data-testid="tc-pop-team"><option value="">{tr('No team')}</option>{(idx.data.crmSetup?.ticketTeams ?? []).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</WrapSelect></Field></div>
  </Modal>
}
