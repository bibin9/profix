import { t, tf } from '../lib/i18n'
import { DeleteRecord } from '../components/DeleteRecord'
import { useEffect, useState } from 'react'
import { departmentDeleteOnServer, departmentSaveOnServer, departmentsOnServer, renameDeptOnServer, type SDepartment, unitUpdateOnServer, compoundUnitEditOnServer, type SDeptRow } from '../lib/server'
import { Plus } from 'lucide-react'
import { useApp } from '../lib/store'
import { DataTable } from '../components/DataTable'
import { ListSelect } from '../components/ListSelect'
import { NewDepartment } from '../components/DepartmentSelect'
import { Btn, Field, Modal, PageHeader, Section, StatusBadge } from '../components/ui'
import { compoundUnits, nestedLabel, renameEmpClass, renameItemClass, setUnitUqc, simpleUnits, type UnitDef } from '../lib/units'

/** Masters › Units of Measure: the unit codes, and which items are packed in more than one. */
export function UnitsPage() {
  const { idx, openDrawer, server, can, act, serverAct } = useApp()
  // BRD BR-11: a unit's description and UQC are edited in a popup; its code and conversions stay
  const [ed, setEd] = useState<(UnitDef & { uqcIn: string; nameIn: string }) | null>(null)
  // a compound unit: its two units and its conversion (items keep the packs saved on them)
  const [cu, setCu] = useState<{ code: string; first: string; factor: string; second: string } | null>(null)
  const saveCu = () => { if (cu) void serverAct(() => compoundUnitEditOnServer(cu.code, { first: cu.first, factor: Number(cu.factor), second: cu.second }), r => tf('{name} saved.', { name: r.code })).then(r => { if (r) setCu(null) }) }
  const saveEd = () => {
    if (!ed) return
    const done = () => setEd(null)
    if (server) { void serverAct(() => unitUpdateOnServer(ed.code, { name: ed.nameIn, uqc: ed.uqcIn, whole: ed.whole }), `Unit ${ed.code} saved.`).then(r => { if (r) done() }); return }
    if (act(d => setUnitUqc(d, ed.code, { name: ed.nameIn, uqc: ed.uqcIn }), `Unit ${ed.code} saved.`)) done()
  }
  const d = idx.data
  const used = (code: string) => d.items.filter(i => i.uom === code || i.uoms?.some(u => u.uom === code)).length
  const multi = d.items.filter(i => i.uoms?.length)
  return (
    <div>
      <PageHeader title="Units of Measure (UOM)" subtitle={<span className="muted">The units items are counted in: simple units such as PCS or KG, and compound units made of two of them, such as DZN of 12 PCS. Every item keeps its stock in its smallest unit (such as PCS); bigger packs such as BOX of 24 or CTN of 240 are set on the item, each with its own barcode and price. Documents can be entered in any of them, or as mixed units like 2 CTN 3 BOX 5 PCS.</span>}
        actions={<Btn perm={['inventory', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'unit-new' })} data-testid="unit-new">New unit</Btn>} />
      <Section title="Units">
        <div data-testid="unit-list"><DataTable tools compact cols={[{ key: 'code', label: 'Unit' }, { key: 'name', label: 'Description' }, { key: 'uqc', label: 'UQC' }, { key: 'whole', label: 'Whole units only' }, { key: 'items', label: 'Items using it', type: 'num' },
          ...(can('inventory', 'create') ? [{ key: 'edit', label: '', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => { const u = simpleUnits(d).find(x => x.code === r._id)!; return <button className="btn btn-sm btn-edit" onClick={e => { e.stopPropagation(); setEd({ ...u, uqcIn: u.uqc ?? '', nameIn: u.name }) }} data-testid={`unit-edit-${u.code}`}>Edit</button> } }] : []),
          ...(server ? [{ key: 'del', label: '', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => <DeleteRecord lazy perm={can('inventory', 'create')} type="uom" id={String(r._id)} /> }] : [])]}
          rows={simpleUnits(d).map(u => ({ _id: u.code, code: u.code, name: u.name === u.code ? '' : u.name, uqc: u.uqc ?? '', whole: u.whole ? 'Yes' : 'No, can be split', items: used(u.code) }))} /></div>
        {ed && <Modal title={`Unit ${ed.code}`} onClose={() => setEd(null)} actions={<><Btn onClick={() => setEd(null)}>Cancel</Btn><Btn variant="primary" onClick={saveEd} data-testid="unit-edit-save">Save</Btn></>}>
          <div className="form-grid flat" data-testid="unit-edit">
            <Field label="Description"><input value={ed.nameIn} onChange={e => setEd({ ...ed, nameIn: e.target.value })} data-testid="unit-edit-name" /></Field>
            <Field label="UQC (Unit Quantity Code)" hint="For e-invoices, as your provider gives it"><input value={ed.uqcIn} onChange={e => setEd({ ...ed, uqcIn: e.target.value.toUpperCase().slice(0, 10) })} data-testid="unit-edit-uqc" /></Field>
            <p className="small muted">The unit code {ed.code}, whole units only and every conversion stay as they are, as documents already use them.</p>
          </div>
        </Modal>}
      </Section>
      <Section title="Compound units" actions={<Btn perm={['inventory', 'create']} size="sm" icon={<Plus size={14} />} onClick={() => openDrawer({ kind: 'unit-new', compound: true })} data-testid="cu-new">New compound unit</Btn>}>
        <p className="small muted">Two existing units joined by a conversion, such as DZN of 12 PCS. When an item counted in the smaller unit is given the bigger one as a pack, the conversion fills in by itself (chains work too: PLT of 40 CTN and CTN of 10 BOX give a pallet of 400 boxes).</p>
        <div data-testid="cu-list"><DataTable tools compact cols={[{ key: 'code', label: 'Compound unit' }, { key: 'first', label: 'First unit' }, { key: 'factor', label: 'Conversion', type: 'num' }, { key: 'second', label: 'Second unit' },
          ...(server && can('inventory', 'create') ? [{ key: 'edit', label: '', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => <button className="btn btn-sm btn-edit" onClick={e => { e.stopPropagation(); setCu({ code: String(r._id), first: String(r.first), factor: String(r.factor), second: String(r.second) }) }} data-testid={`cu-edit-${r._id}`}>{t('Edit')}</button> }] : [])]}
          rows={compoundUnits(d).map(u => ({ _id: u.code, code: u.code, first: u.compound!.first, factor: u.compound!.factor, second: u.compound!.second }))} empty="No compound units yet." /></div>
        {cu && <Modal title={tf('Edit {name}', { name: cu.code })} onClose={() => setCu(null)} actions={<><Btn onClick={() => setCu(null)}>Cancel</Btn><Btn variant="primary" disabled={!(Number(cu.factor) > 1) || cu.first === cu.second} onClick={saveCu} data-testid="cu-edit-save">Save</Btn></>}>
          <div className="form-grid flat" data-testid="cu-edit">
            <Field label="First unit (bigger)" required><select value={cu.first} onChange={e => setCu({ ...cu, first: e.target.value })} data-testid="cu-edit-first">{simpleUnits(d).filter(u => u.code !== cu.second).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
            <Field label="Holds (conversion)" required><input type="number" min={2} value={cu.factor} onChange={e => setCu({ ...cu, factor: e.target.value })} data-testid="cu-edit-factor" /></Field>
            <Field label="Second unit (smaller)" required><select value={cu.second} onChange={e => setCu({ ...cu, second: e.target.value })} data-testid="cu-edit-second">{simpleUnits(d).filter(u => u.code !== cu.first).map(u => <option key={u.code} value={u.code}>{u.code} · {u.name}</option>)}</select></Field>
            <p className="small muted">{t('Used for the packs added from now on. Items keep the packs already saved on them.')}</p>
          </div>
        </Modal>}
      </Section>
      <Section title="Items packed in more than one unit">
        <div data-testid="unit-items"><DataTable tools compact cols={[{ key: 'sku', label: 'Item' }, { key: 'name', label: 'Name' }, { key: 'base', label: 'Stock unit' }, { key: 'packs', label: 'Packs' }, { key: 'buy', label: 'Buy in' }, { key: 'sell', label: 'Sell in' }]}
          rows={multi.map(i => ({ _id: i.sku, sku: i.sku, name: i.name, base: i.uom, packs: (i.uoms ?? []).map(u => nestedLabel(i, u)).join(' · '), buy: i.buyUom ?? i.uom, sell: i.sellUom ?? i.uom }))}
          onRowClick={r => openDrawer({ kind: 'item', sku: String(r._id) })} empty="No item has packs yet. Edit an item and add a unit such as BOX." /></div>
      </Section>
    </div>
  )
}

function Rename({ what, onSave, testid }: { what: string; onSave: (to: string) => void; testid: string }) {
  const [v, setV] = useState<string | null>(null)
  if (v === null) return <button className="link small" onClick={e => { e.stopPropagation(); setV(what) }} data-testid={`${testid}-rename`}>{t('Rename')}</button>
  return <span className="rem-acts" onClick={e => e.stopPropagation()}><input value={v} onChange={e => setV(e.target.value)} aria-label={`New name for ${what}`} data-testid={`${testid}-to`} style={{ width: 160 }} />
    <Btn size="sm" variant="primary" onClick={() => { onSave(v); setV(null) }} data-testid={`${testid}-save`}>Save</Btn><button className="link small" onClick={() => setV(null)}>Cancel</button></span>
}

/** Masters › Item Categories: the categories and groups items are filed under, with how many items each holds. */
export function ItemClassesPage() {
  const { idx, act, can, navigate } = useApp()
  const d = idx.data
  const pairs = [...new Map(d.items.map(i => [`${i.category}|${i.group}`, { category: i.category, group: i.group }])).values()].sort((a, b) => (a.category + a.group).localeCompare(b.category + b.group))
  const edit = can('inventory', 'create')
  return (
    <div>
      <PageHeader title="Item Categories" subtitle={<span className="muted">Each item sits in a category (such as Lighting) and a group within it (such as Indoor Lighting). Reports, price lists and stock screens filter and total by them. A new category or group is made by typing it on an item; rename one here and every item follows.</span>} />
      <Section title="Categories and groups">
        <div data-testid="cls-list"><DataTable tools compact cols={[
          { key: 'category', label: 'Category' }, { key: 'group', label: 'Group' }, { key: 'n', label: 'Items', type: 'num' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => edit ? <Rename what={String(r.group)} testid={`cls-${String(r.group).replace(/\W+/g, '-')}`} onSave={to => act(dd => { renameItemClass(dd, 'group', String(r.group), to) }, `Group renamed to ${to}.`)} /> : null },
        ]} rows={pairs.map(p => ({ _id: p.category + p.group, category: p.category, group: p.group, n: d.items.filter(i => i.category === p.category && i.group === p.group).length }))} onRowClick={() => navigate({ module: 'inventory', page: 'items' })} /></div>
      </Section>
    </div>
  )
}

/** Masters › Departments: departments and job titles, with headcount. */
export function DepartmentsPage() {
  return useApp().server ? <ServerDepartmentsPage /> : <DemoDepartmentsPage />
}

/** Departments on the server (full test, 9 Dec): read from the employees there; a rename is saved there. Job titles can be renamed too. */
function ServerDepartmentsPage() {
  const { idx, serverAct } = useApp()
  const [d, setD] = useState<{ departments: SDepartment[]; titles: SDeptRow[]; canEdit: boolean } | null>(null)
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<SDepartment | null>(null)
  const load = () => departmentsOnServer().then(setD, () => setD({ departments: [], titles: [], canEdit: false }))
  useEffect(() => { void load() }, [idx.data])
  const edit = !!d?.canEdit
  const rename = (kind: 'department' | 'designation', from: string, to: string) => void serverAct(() => renameDeptOnServer(kind, from, to), r => `${kind === 'department' ? 'Department' : 'Job title'} renamed to ${to}: ${r.moved} ${r.moved === 1 ? 'person' : 'people'} moved.`)
  return (
    <div>
      <PageHeader title="Departments" subtitle={<span className="muted">One list of departments, used by employees, users, approvals and job openings. Rename one here and everything follows. Each has a cost centre, so pay and claims split by department.</span>}
        actions={edit ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setAdding(true)} data-testid="dept-new">New department</Btn> : undefined} />
      <div className="ms-two">
        <Section title="Departments">
          <div data-testid="dept-list"><DataTable tools compact phoneStack cols={[{ key: 'name', label: 'Department' }, { key: 'n', label: 'People', type: 'num' }, { key: 'pay', label: 'Monthly pay', type: 'aed' },
            { key: 'head', label: 'Head' }, { key: 'cc', label: 'Cost centre' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> },
            { key: 'act', label: '', noSort: true, noCsv: true, render: r => r.can ? <button className="link small" onClick={() => setOpen(d!.departments.find(x => x.name === r.name)!)} data-testid={`dept-${String(r.name).replace(/\W+/g, '-')}-edit`}>{t('Edit')}</button> : null }]}
            rows={(d?.departments ?? []).map(x => ({ _id: x.name, name: x.name, n: x.people, pay: Number(x.pay), head: x.head ?? '', cc: x.costCentreName ?? x.costCentre ?? '', status: x.active ? 'Active' : 'Inactive', can: x.actions.includes('edit') }))} empty={d ? 'No departments yet.' : 'Loading…'} /></div>
        </Section>
        <Section title="Job titles">
          <div data-testid="title-list"><DataTable tools compact phoneStack cols={[{ key: 'name', label: 'Job title' }, { key: 'dept', label: 'Department' }, { key: 'n', label: 'People', type: 'num' },
            { key: 'act', label: '', noSort: true, noCsv: true, render: r => edit ? <Rename what={String(r.name)} testid={`title-${String(r.name).replace(/\W+/g, '-')}`} onSave={to => rename('designation', String(r.name), to)} /> : null }]}
            rows={(d?.titles ?? []).map(x => ({ _id: x.name, name: x.name, dept: x.departments.join(', '), n: x.people }))} empty={d ? 'No employees yet.' : 'Loading…'} /></div>
        </Section>
      </div>
      {adding && <NewDepartment onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load() }} />}
      {open && <EditDepartment d={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load() }} />}
    </div>
  )
}

/** Name, cost centre and on or off, in one popup with one Save. Delete shows only while nothing uses the department. */
function EditDepartment({ d, onClose, onSaved }: { d: SDepartment; onClose: () => void; onSaved: () => void }) {
  const { busy, serverAct } = useApp()
  const [f, setF] = useState({ name: d.name, cc: d.costCentre ?? '', active: d.active })
  const save = () => void serverAct(() => departmentSaveOnServer({ was: d.name, name: f.name.trim(), costCentre: f.cc || null, active: f.active, version: d.version }), tf('{name} saved.', { name: f.name.trim() })).then(r => { if (r) onSaved() })
  return <Modal title={tf('Edit {name}', { name: d.name })} onClose={onClose} testid="dept-edit" help="hr:departments#Rename a department" actions={<>
    {d.actions.includes('delete') && <Btn variant="danger" disabled={busy} onClick={() => void serverAct(() => departmentDeleteOnServer(d.name), tf('{name} deleted.', { name: d.name })).then(r => { if (r) onSaved() })} data-testid="dept-delete">Delete</Btn>}
    <Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !f.name.trim()} onClick={save} data-testid="dept-save">Save</Btn></>}>
    <div className="form-grid flat">
      <Field label="Name" required hint="Everyone and everything in it follows the new name"><input value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} data-testid="dept-name" /></Field>
      <Field label="Cost centre"><ListSelect list="cost_centre" noun="cost centre" blank={false} value={f.cc} onChange={cc => setF({ ...f, cc })} testid="dept-cc" /></Field>
      <label className="check-row"><input type="checkbox" checked={f.active} disabled={d.active && d.people > 0} onChange={e => setF({ ...f, active: e.target.checked })} data-testid="dept-active" /> {t('Active')}{d.active && d.people > 0 ? <span className="small muted"> {t('Move its people first to switch it off')}</span> : null}</label>
    </div>
  </Modal>
}

function DemoDepartmentsPage() {
  const { idx, act, can } = useApp()
  const staff = idx.data.employees.filter(e => e.status !== 'Left')
  const depts = [...new Set(staff.map(e => e.department))].sort()
  const titles = [...new Set(staff.map(e => e.designation))].sort()
  const edit = can('hr', 'create')
  return (
    <div>
      <PageHeader title="Departments" subtitle={<span className="muted">The departments and job titles your people are grouped by. Payroll, leave and the HR reports total by department. Set them on each employee; rename one here and everyone in it follows.</span>} />
      <div className="ms-two">
        <Section title="Departments">
          <div data-testid="dept-list"><DataTable tools compact cols={[{ key: 'name', label: 'Department' }, { key: 'n', label: 'People', type: 'num' }, { key: 'pay', label: 'Monthly pay', type: 'aed' },
            { key: 'act', label: '', noSort: true, noCsv: true, render: r => edit ? <Rename what={String(r.name)} testid={`dept-${String(r.name).replace(/\W+/g, '-')}`} onSave={to => act(dd => { renameEmpClass(dd, 'department', String(r.name), to) }, `Department renamed to ${to}.`)} /> : null }]}
            rows={depts.map(x => { const p = staff.filter(e => e.department === x); return { _id: x, name: x, n: p.length, pay: p.reduce((s, e) => s + e.basic + e.housing + e.transport + e.other, 0) } })} /></div>
        </Section>
        <Section title="Job titles">
          <div data-testid="title-list"><DataTable tools compact cols={[{ key: 'name', label: 'Job title' }, { key: 'dept', label: 'Department' }, { key: 'n', label: 'People', type: 'num' }]}
            rows={titles.map(x => { const p = staff.filter(e => e.designation === x); return { _id: x, name: x, dept: [...new Set(p.map(e => e.department))].join(', '), n: p.length } })} /></div>
        </Section>
      </div>
    </div>
  )
}
