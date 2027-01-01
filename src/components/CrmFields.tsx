/* The owner and the branch of a CRM record (CRM stage 0): the same two fields on every lead, deal, activity and enquiry. */
import { useState } from 'react'
import { NameInput } from './NameInput'
import { useApp } from '../lib/store'
import { t } from '../lib/i18n'
import { CRM_OWNERS } from '../lib/crm'
import { Field } from './ui'
import { MasterSelect, WrapSelect } from './MasterSelect'

/** The store a new sales document starts with: the one picked at the top, the sample company's main store, or the first the user has. */
export const firstStore = (stores: { id: string }[], picked: string) => (picked !== 'all' && stores.some(w => w.id === picked) ? picked : stores.some(w => w.id === 'WH-DXB-MAIN') ? 'WH-DXB-MAIN' : stores[0]?.id ?? '')
/** The same, from the stores of the user's own branches; a user or company with none of its own starts on the first store there is. */
export const ownFirstStore = (stores: { id: string; branchId: string }[], picked: string, branches: 'all' | string[]) => {
  const own = stores.filter(w => branches === 'all' || branches.includes(w.branchId))
  return firstStore(own.length ? own : stores, picked)
}
export interface OwnerPick { owner: string; ownerId?: string }
const firstName = (n: string) => n.split(' ')[0]
/** Who a new record starts with: the user, or nobody when the assignment rules pick. */
export function useMeAsOwner(): OwnerPick {
  const { user, server } = useApp()
  return server ? { owner: user.name, ownerId: user.id } : { owner: firstName(user.name) }
}
/** On the server the owner is a user; a name typed before that stays in the list until someone picks the user. */
export function OwnerField({ value, onChange, testid, auto, label = 'Owner' }: { value: OwnerPick; onChange: (v: OwnerPick) => void; testid: string; /** left empty, the assignment rules pick */ auto?: boolean; label?: string }) {
  const { idx, user, server } = useApp()
  const setup = idx.data.crmSetup
  // 1 Jan: a record that started without an owner can go back to having none after a name was picked
  const [startedNone] = useState(!value.owner || value.owner === 'Unassigned')
  const hint = auto ? 'Leave empty to assign by the lead assignment rules' : undefined
  if (!server || !setup) {
    const owners = [...new Set([firstName(user.name), ...CRM_OWNERS(idx.data)])]
    return <Field label={label} hint={hint}><NameInput list={`${testid}-list`} value={value.owner} placeholder={auto ? 'Auto-assign' : ''} onChange={e => onChange({ owner: e.target.value })} data-testid={testid} /><datalist id={`${testid}-list`}>{owners.map(o => <option key={o} value={o} />)}</datalist></Field>
  }
  const none = !value.owner || value.owner === 'Unassigned'
  const listed = !!value.ownerId && setup.people.some(p => p.id === value.ownerId)
  const v = none ? '' : value.ownerId ?? 'typed'
  const pick = (id: string) => onChange(id === 'typed' ? value : id ? { owner: setup.people.find(p => p.id === id)?.name ?? value.owner, ownerId: id } : { owner: '' })
  const options = [
    ...(setup.scope === 'all' || none || startedNone ? [<option key="" value="">{t(auto ? 'Auto-assign' : 'Unassigned')}</option>] : []),
    ...(!none && !listed ? [<option key={v} value={v}>{value.owner}</option>] : []),
    ...setup.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>),
  ]
  // a role that keeps its own or its team's records picks among those people only: nobody new to add
  return <Field label={label} hint={hint}>{setup.scope === 'all'
    ? <MasterSelect kind="salesman" noOpen value={v} onChange={pick} testid={testid}>{options}</MasterSelect>
    : <WrapSelect value={v} onChange={e => pick(e.target.value)} data-testid={testid}>{options}</WrapSelect>}</Field>
}

/** undefined: worked out from the store, the owner or where the user works. null: every branch sees it. */
export type BranchPick = string | null | undefined
export function BranchField({ value, onChange, testid }: { value: BranchPick; onChange: (v: BranchPick) => void; testid: string }) {
  const { idx, branchesAllowed, server } = useApp()
  // 1 Jan: a record that started on "Set automatically" can go back to it after a branch was picked
  const [startedAuto] = useState(value === undefined)
  const mine = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  if (!server || (mine.length < 2 && branchesAllowed !== 'all')) return null
  const other = value && !mine.some(b => b.id === value) ? idx.data.branches.find(b => b.id === value) : undefined
  return <Field label="Branch" hint={value === undefined ? 'Set from the store, the owner or the branch you work in' : value === null ? 'Users of every branch see this record' : undefined}>
    <MasterSelect kind="branch" noOpen value={value === undefined ? '' : value === null ? 'all' : value} onChange={v => onChange(v === '' ? undefined : v === 'all' ? null : v)} testid={testid}>
      {(value === undefined || startedAuto) && <option value="">{t('Set automatically')}</option>}
      {(branchesAllowed === 'all' || value === null) && <option value="all">{t('All branches')}</option>}
      {other && <option value={other.id}>{other.name}</option>}
      {mine.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
    </MasterSelect>
  </Field>
}
/** The branch's name on a record's page (server); a record with none belongs to every branch. */
export function useBranchName() {
  const { idx } = useApp()
  return (id: string | null | undefined) => (id ? idx.data.branches.find(b => b.id === id)?.name ?? t('Another branch') : t('All branches'))
}
