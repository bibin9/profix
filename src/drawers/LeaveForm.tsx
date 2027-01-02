/* Leave request on the server (22 Dec, moved out of the Leave page): the same form opens on the page and in the panel that changes
 * a request saved as a draft. PROfixs save concept: Save keeps a draft; Submit sends it for a decision. */
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { asDraft, createLeaveOnServer, employeesOnServer, isDraftSaved, type DraftEdit, type SEmployeeRow, type SLeave } from '../lib/server'
import { Drawer, Field, FormCtl } from '../components/ui'
import { Btn, Actions } from './common'
import { EmployeePopup } from '../components/EmployeeSelect'
import { draftTitle } from '../lib/draftTitle'
import { fmtRange, today } from '../lib/util'
import { t as tx, tf } from '../lib/i18n'

const n = (x: string | number | null | undefined) => Number(x ?? 0)
interface LeaveIn { empId: string; type: string; from: string; to: string; note: string }

function useLeave(draft: DraftEdit | undefined, empId: string | undefined, onSaved: (r?: SLeave) => void) {
  const { serverAct, refreshTick } = useApp()
  const [emps, setEmps] = useState<SEmployeeRow[]>([])
  const blank = (): LeaveIn => ({ empId: empId ?? emps[0]?.id ?? '', type: 'Annual', from: today(), to: today(), note: '' })
  const [form, setForm] = useState<LeaveIn>(() => ({ ...blank(), ...(draft?.form ?? {}) as Partial<LeaveIn> }))
  useEffect(() => { let live = true; employeesOnServer().then(r => { if (live) { setEmps(r.rows); setForm(f => f.empId ? f : { ...f, empId: r.rows[0]?.id ?? '' }) } }, () => { if (live) setEmps([]) }); return () => { live = false } }, [refreshTick])
  const missing = !form.empId || (form.type === 'Sick' && !form.note.trim())
  const save = () => {
    let kept = false
    const who = emps.find(e => e.id === form.empId)?.name ?? ''
    void serverAct(async () => {
      const r = await asDraft({ docType: 'leave', edit: draft, form: { ...form }, summary: { party: who, date: form.from, text: [`${tx(form.type)} · ${fmtRange(form.from, form.to)}`, form.note.trim()].filter(Boolean).join(' · ') } }, () => createLeaveOnServer(form))
      kept = isDraftSaved(r)
      return r
    }, r => `${r.docNo}: ${n(r.days)} working days of ${r.type.toLowerCase()} leave requested for ${r.name}.`).then(r => { if (kept || r) onSaved(r) })
  }
  return { emps, setEmps, form, setForm, blank, missing, save }
}

function LeaveFields({ l: { emps, setEmps, form, setForm } }: { l: ReturnType<typeof useLeave> }) {
  const { idx, can, prefs, branchesAllowed } = useApp()
  // + New employee on the request, over it: what was typed stays and the new employee is picked (full test, 9 Dec)
  const [newEmp, setNewEmp] = useState(false)
  const newEmpOk = can('hr', 'create')
  const emp = emps.find(e => e.id === form.empId)
  return <>
        <div className="form-grid">
          <Field label="Employee"><select value={form.empId} onChange={e => { if (e.target.value === '__new_employee') setNewEmp(true); else setForm({ ...form, empId: e.target.value }) }} data-testid="lv-emp">{emps.map(e => <option key={e.id} value={e.id}>{e.empNo} · {e.name}</option>)}{newEmpOk && <option value="__new_employee">+ New employee…</option>}</select></Field>
          <Field label="Type" hint={emp && form.type === 'Annual' ? tf('{n} days of annual leave left', { n: n(emp.leaveBalance) }) : undefined}><select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} data-testid="lv-type">{['Annual', 'Sick', 'Unpaid'].map(t => <option key={t} value={t}>{tx(t)}</option>)}</select></Field>
          <Field label="First day"><input type="date" value={form.from} onChange={e => setForm({ ...form, from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })} data-testid="lv-from" /></Field>
          <Field label="Last day"><input type="date" value={form.to} min={form.from} onChange={e => setForm({ ...form, to: e.target.value })} data-testid="lv-to" /></Field>
          <Field label={form.type === 'Sick' ? 'Medical certificate' : 'Note'} wide required={form.type === 'Sick'}><input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} data-testid="lv-note" /></Field>
        </div>
        {newEmp && <EmployeePopup testid="lv-new-emp" branch={prefs.branch !== 'all' ? prefs.branch : (branchesAllowed === 'all' ? idx.data.branches[0]?.id : branchesAllowed[0]) ?? ''} onClose={() => setNewEmp(false)}
          onSaved={id => { setNewEmp(false); void employeesOnServer().then(r => { setEmps(r.rows); setForm(f => ({ ...f, empId: id })) }, () => setForm(f => ({ ...f, empId: id }))) }} />}
  </>
}

/** On the Leave page. onSaved gets the request when it was sent at once (the draft switched off in Process Setup). */
export function LeaveForm({ onSaved, onCancel }: { onSaved: (r?: SLeave) => void; onCancel: () => void }) {
  const { busy } = useApp()
  const l = useLeave(undefined, undefined, onSaved)
  return <>
    <LeaveFields l={l} />
    <div className="inline-form"><Btn variant="primary" disabled={busy || l.missing} onClick={l.save} data-testid="lv-save">Save</Btn><FormCtl dirty={JSON.stringify(l.form) !== JSON.stringify(l.blank())} onReset={() => l.setForm(l.blank())} onCancel={onCancel} /></div>
  </>
}

/** As a panel: Edit on a saved draft, or a request started from another screen. */
export function LeavePanel({ draft, empId }: { draft?: DraftEdit; empId?: string }) {
  const { busy, closeDrawer } = useApp()
  // a kept draft opens its own panel in place of this one
  const l = useLeave(draft, empId, r => { if (r) closeDrawer() })
  return (
    <Drawer title={draftTitle(draft, 'leave request', 'New leave request')} footer={<Actions><Btn perm={['hr', 'create']} variant="primary" disabled={busy || l.missing} onClick={l.save} data-testid="lv-save">Save</Btn></Actions>}>
      <LeaveFields l={l} />
    </Drawer>
  )
}
