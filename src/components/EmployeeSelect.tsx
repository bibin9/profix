import { tAttr } from '../lib/i18n'
import { WrapSelect } from './MasterSelect'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../lib/store'
import { blankEmp } from '../lib/empform'
import { EmployeeForm } from '../pages/ServerHr'
import { useFocusInside } from './ui'

export const NEW_EMPLOYEE = '__new_employee'

/** An employee dropdown on the server screens with "+ New employee…" for a role that may add employees (UI gap audit, 9 Dec).
    The full new-employee form opens in a popup over the document, so nothing typed on it is lost, and the employee just
    added is picked. The popup is drawn outside the field's label, so clicks in it do not reach the dropdown. */
export function EmployeeSelect({ value, onChange, employees, none, testid, branchId, label }: {
  value: string; onChange: (id: string) => void; employees: { id: string; name: string; detail?: string }[]
  /** the first, empty option, such as "Unassigned"; left out when a choice is required and one is already made */
  none?: string; testid: string; branchId?: string; label?: string
}) {
  const { can, server, idx, prefs, branchesAllowed } = useApp()
  const [adding, setAdding] = useState(false)
  const ok = server && can('hr', 'create')
  const branch = branchId || (prefs.branch !== 'all' ? prefs.branch : (branchesAllowed === 'all' ? idx.data.branches[0]?.id : branchesAllowed[0]) ?? '')
  return <>
    <WrapSelect value={value} aria-label={label} onChange={e => { if (e.target.value === NEW_EMPLOYEE) setAdding(true); else onChange(e.target.value) }} data-testid={testid} data-rec-kind="employee">
      {none !== undefined && <option value="">{none}</option>}
      {employees.map(e => <option key={e.id} value={e.id}>{e.name}{e.detail ? ` · ${e.detail}` : ''}</option>)}
      {/* the one just added shows by name until the list reloads */}
      {value && !employees.some(e => e.id === value) && <option value={value}>Just added…</option>}
      {ok && <option value={NEW_EMPLOYEE}>+ New employee…</option>}
    </WrapSelect>
    {adding && <EmployeePopup branch={branch} testid={`${testid}-new-emp`} onClose={() => setAdding(false)} onSaved={id => { setAdding(false); onChange(id) }} />}
  </>
}

/** The full new-employee form as a popup over the document (UI gap audit, 9 Dec): what was typed underneath stays. */
export function EmployeePopup({ branch, testid, onClose, onSaved }: { branch: string; testid: string; onClose: () => void; onSaved: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useFocusInside(box)
  return createPortal(
    <div className="modal-wrap" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="modal emp-modal" role="dialog" aria-modal="true" aria-label={tAttr('New employee')} data-testid={testid} ref={box} tabIndex={-1}>
        <EmployeeForm initial={blankEmp(branch)} users={[]} onClose={onClose} onSaved={onSaved} />
      </div>
    </div>, document.body)
}
