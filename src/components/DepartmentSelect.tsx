import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { departmentNewOnServer, departmentsOnServer, type SDepartment } from '../lib/server'
import { WrapSelect } from './MasterSelect'
import { ListSelect } from './ListSelect'
import { Btn, Field, Modal } from './ui'
import { createPortal } from 'react-dom'

const NEW = '__new_department'
let kept: SDepartment[] = []
/** The department from the one Department master (29 Dec), with "+ New" in a popup so nothing typed on the form is lost. */
export function DepartmentSelect({ value, onChange, testid }: { value: string; onChange: (name: string) => void; testid: string }) {
  const { can } = useApp()
  const [rows, setRows] = useState(kept), [adding, setAdding] = useState<string | null>(null)
  useEffect(() => { let live = true; departmentsOnServer().then(r => { kept = r.departments; if (live) setRows(kept) }, () => undefined); return () => { live = false } }, [])
  const open = rows.filter(d => d.active || d.name === value)
  return <>
    <WrapSelect value={value} onChange={e => { if (e.target.value === NEW) setAdding(e.target.dataset.typed?.trim() ?? ''); else onChange(e.target.value) }} data-testid={testid}>
      <option value="">{tr('Not set')}</option>
      {open.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
      {value && !open.some(d => d.name === value) && <option value={value}>{value}</option>}
      {can('hr', 'create') && <option value={NEW}>{tr('+ New department…')}</option>}
    </WrapSelect>
    {adding !== null && createPortal(<NewDepartment typed={adding} onClose={() => setAdding(null)} onSaved={name => { setAdding(null); onChange(name) }} />, document.body)}
  </>
}

export function NewDepartment({ typed = '', onClose, onSaved }: { typed?: string; onClose: () => void; onSaved: (name: string) => void }) {
  const { busy, serverAct } = useApp()
  const [f, setF] = useState({ name: typed, cc: '' })
  const save = () => { if (f.name.trim()) void serverAct(() => departmentNewOnServer({ name: f.name.trim(), costCentre: f.cc || undefined }), r => tf('Department {name} added.', { name: r.name })).then(r => { if (r) onSaved(r.name) }) }
  return <Modal help="hr:departments#Add a department" title="New department" onClose={onClose} testid="dept-pop" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !f.name.trim()} onClick={save} data-testid="dept-new-save">Save</Btn></>}>
    <div className="form-grid flat">
      <Field label="Name" required><input autoFocus value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') save() }} data-testid="dept-new-name" /></Field>
      <Field label="Cost centre" hint="Blank: a new one with the same name"><ListSelect list="cost_centre" noun="cost centre" blank="Make a new one" value={f.cc} onChange={cc => setF({ ...f, cc })} aria-label={tAttr('Cost centre')} testid="dept-new-cc" /></Field>
    </div>
  </Modal>
}
