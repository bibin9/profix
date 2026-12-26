import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { Fingerprint, Upload, AlertTriangle, History, Plus, FileText } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerPunchMachinesPage } from './ServerHrTime'
import { DEVICE_MODELS, addDevice, deviceWhere, devices, importPunches, moveDevice, parsePunchLog, planImport, punchIdClashes, punchIdOf, punchImports, sampleLog, setPunchId, type PlanRow } from '../lib/punch'
import { checkins } from '../lib/checkin'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { fmtDate, today } from '../lib/util'

const ACTION_TONE: Record<PlanRow['action'], 'green' | 'blue' | 'neutral' | 'amber' | 'red'> = { New: 'green', 'Out time added': 'blue', 'Already imported': 'neutral', Skipped: 'amber', 'Unknown ID': 'red' }

/** HR › Punching Machines: biometric devices, who is enrolled under which user ID, and importing their punch logs into check-ins. */
export function PunchMachinesPage() { return useApp().server ? <ServerPunchMachinesPage /> : <DemoPunchMachinesPage /> }
function DemoPunchMachinesPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const canEdit = can('hr', 'create')
  const list = devices(d)
  const [dev, setDev] = useState(list[0]?.id ?? '')
  const [text, setText] = useState('')
  const [file, setFile] = useState('')
  const [form, setForm] = useState({ name: '', model: DEVICE_MODELS[0] as string, serial: '', ip: '', where: d.branches[0] ? `b:${d.branches[0].id}` : '' })
  const [showAdd, setShowAdd] = useState(false)
  const [q, setQ] = useState('')
  const month = today().slice(0, 7)
  const imports = [...punchImports(d)].reverse()
  const fromDevice = checkins(d).filter(c => c.source === 'Device' && c.date.startsWith(month)).length
  const clashes = punchIdClashes(d)
  const unknown = [...new Set(imports.flatMap(i => i.unknownIds))]
  const open = (d.projects ?? []).filter(p => p.status === 'Open')
  const whereOpts = [...d.branches.map(b => ({ v: `b:${b.id}`, l: `Branch: ${b.name}` })), ...open.map(p => ({ v: `p:${p.id}`, l: `Site: ${p.no} · ${p.name}` }))]
  const toWhere = (v: string) => v.startsWith('p:') ? { projectId: v.slice(2) } : { branchId: v.slice(2) }

  const parsed = text.trim() ? parsePunchLog(text) : null
  let plan: PlanRow[] = [], planErr = ''
  if (parsed?.punches.length && dev) { try { plan = planImport(d, dev, parsed.punches) } catch (e) { planErr = (e as Error).message } }
  const count = (a: PlanRow['action']) => plan.filter(r => r.action === a).length
  const toApply = count('New') + count('Out time added')

  const onFile = (f?: File) => { if (!f) return; f.text().then(t => { setText(t); setFile(f.name) }) }
  const staff = d.employees.filter(e => e.status !== 'Left' && (!q || `${e.name} ${e.no} ${punchIdOf(e)}`.toLowerCase().includes(q.toLowerCase())))

  return (
    <div>
      <PageHeader title="Punching Machines" subtitle={<span className="muted">Fingerprint and face attendance devices at the warehouses and on project sites. Import a device's punch log and each person's day becomes a check-in: first punch in, last punch out. A device on a project site tags the day to that project, ready for the site muster.</span>}
        actions={canEdit ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setShowAdd(!showAdd)} data-testid="dev-add-open">Add device</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Fingerprint size={18} />} label="Devices" value={String(list.length)} sub={`${list.filter(x => x.projectId).length} on project sites`} testid="dev-count" />
        <Kpi icon={<History size={18} />} label="Last import" value={imports[0] ? fmtDate(imports[0].at.slice(0, 10)) : 'None yet'} sub={imports[0] ? `${imports[0].created} new days from ${list.find(x => x.id === imports[0].deviceId)?.name ?? ''}` : 'import a log below'} tone="blue" />
        <Kpi icon={<Upload size={18} />} label="Days from devices" value={String(fromDevice)} sub="check-ins this month" tone="green" />
        <Kpi icon={<AlertTriangle size={18} />} label="IDs to sort out" value={String(unknown.length + clashes.length)} sub={`${unknown.length} unknown on devices · ${clashes.length} shared`} tone={unknown.length + clashes.length ? 'amber' : 'teal'} />
      </div>

      {showAdd && canEdit && <Section title="Add a punching machine">
        <div className="form-grid" data-testid="dev-form">
          <Field label="Name"><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tAttr('Jebel Ali site gate')} data-testid="dev-name" /></Field>
          <Field label="Model"><select value={form.model} onChange={e => setForm({ ...form, model: e.target.value })}>{DEVICE_MODELS.map(m => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Serial number"><input value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} data-testid="dev-serial" /></Field>
          <Field label="IP address" hint="Optional. For devices on the office network."><input value={form.ip} onChange={e => setForm({ ...form, ip: e.target.value })} placeholder="192.168.1.201" /></Field>
          <Field label="Where it stands"><select value={form.where} onChange={e => setForm({ ...form, where: e.target.value })} data-testid="dev-where">{whereOpts.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select></Field>
        </div>
        <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => { const x = addDevice(dd, { name: form.name, model: form.model, serial: form.serial, ip: form.ip, ...toWhere(form.where) }, user.id); setDev(x.id) }, 'Device added. Enrol staff on it under their device user ID.')) { setShowAdd(false); setForm({ ...form, name: '', serial: '', ip: '' }) } }} data-testid="dev-save">Save device</Btn>
      </Section>}

      <Section title="Devices">
        <div data-testid="dev-list"><DataTable compact rows={list.map(x => ({ _id: x.id, name: x.name, model: x.model, serial: x.serial, ip: x.ip ?? '', where: x.projectId ? `p:${x.projectId}` : `b:${x.branchId}`, whereText: deviceWhere(d, x),
          last: punchImports(d).filter(i => i.deviceId === x.id).map(i => i.at.slice(0, 10)).sort().at(-1) ?? '', days: checkins(d).filter(c => c.deviceId === x.id).length }))}
          cols={[{ key: 'name', label: 'Device' }, { key: 'model', label: 'Model' }, { key: 'serial', label: 'Serial no.' }, { key: 'ip', label: 'IP address' },
            { key: 'whereText', label: 'Where', render: r => canEdit ? <select value={String(r.where)} aria-label={`Where ${r.name} stands`} disabled={busy} onChange={e => act(dd => { moveDevice(dd, String(r._id), toWhere(e.target.value), user.id) }, `${r.name} moved.`)}>
              {whereOpts.some(o => o.v === r.where) ? null : <option value={String(r.where)}>{String(r.whereText)}</option>}{whereOpts.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select> : String(r.whereText) },
            { key: 'last', label: 'Last import', type: 'date' }, { key: 'days', label: 'Days imported', type: 'num', total: true }]} empty="No devices yet. Add one." /></div>
      </Section>

      {canEdit && <Section title="Import a punch log" actions={<span className="rem-acts">
        <select value={dev} onChange={e => setDev(e.target.value)} aria-label={tAttr('Device the log came from')} data-testid="imp-device">{list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <label className="btn btn-sm"><FileText size={14} aria-hidden /> Choose file<input type="file" accept=".dat,.txt,.csv,.tsv" hidden onChange={e => onFile(e.target.files?.[0])} data-testid="imp-file" /></label>
        <Btn size="sm" disabled={!dev} onClick={() => { const s = sampleLog(d, dev); setText(s.text); setFile(s.file) }} data-testid="imp-sample">Load sample log</Btn>
      </span>}>
        <p className="small muted">Download the attendance log from the device (USB stick, or the vendor's software) and choose the file, or paste it below. The ZKTeco <code>attlog.dat</code> layout and CSV exports with a user ID column and a date-time column are read. Importing twice is safe: days already on file are left alone.</p>
        <textarea className="punch-file" value={text} onChange={e => { setText(e.target.value); setFile('') }} placeholder={'    3\t2026-12-03 07:58:12\t0\t1\t0\t0\n    3\t2026-12-03 18:04:40\t1\t1\t0\t0'} aria-label={tAttr('Punch log')} data-testid="imp-text" />
        {parsed && <p className="small" data-testid="imp-summary">
          {file && <><b>{file}</b> · </>}{parsed.format || 'Unknown layout'} · {parsed.punches.length} punches{plan.length ? <> → {plan.length} person-days: <b>{count('New')}</b> new, <b>{count('Out time added')}</b> out times to add, {count('Already imported')} already imported, {count('Skipped')} skipped, {count('Unknown ID')} unknown ID</> : null}
          {parsed.errors.length ? <span className="neg"> · {parsed.errors.length} lines not read: {parsed.errors.slice(0, 2).join(' ')}</span> : null}{planErr && <span className="neg"> · {planErr}</span>}
        </p>}
        {plan.length > 0 && <div data-testid="imp-plan"><DataTable compact rows={plan.map(r => ({ _id: r.key, date: r.date, id: r.userId, name: r.name, in: r.in, out: r.out ?? '', punches: r.punches, action: r.action, reason: r.reason ?? '' }))}
          cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'id', label: 'Device ID' }, { key: 'name', label: 'Employee' }, { key: 'in', label: 'In' }, { key: 'out', label: 'Out' }, { key: 'punches', label: 'Punches', type: 'num' },
            { key: 'action', label: 'Import', render: r => <Badge tone={ACTION_TONE[r.action as PlanRow['action']]}>{String(r.action)}</Badge> }, { key: 'reason', label: 'Why', render: r => <span className="small muted">{String(r.reason)}</span> }]} /></div>}
        <div className="rem-acts" style={{ marginTop: 8 }}>
          <Btn variant="primary" icon={<Upload size={16} />} disabled={busy || !toApply} onClick={() => { let n = ''; if (act(dd => { const r = importPunches(dd, dev, text, file, user.id); n = `${r.created} new days and ${r.updated} out times imported${r.unknownIds.length ? `. Unknown device IDs: ${r.unknownIds.join(', ')}` : ''}.` }, () => n)) { setText(''); setFile('') } }} data-testid="imp-go">Import {toApply || ''} {toApply === 1 ? 'day' : 'days'}</Btn>
          {text && <Btn onClick={() => { setText(''); setFile('') }}>Clear</Btn>}
        </div>
      </Section>}

      <Section title="Device user IDs" actions={<label className="list-search"><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Find a person or ID…')} aria-label={tAttr('Filter staff')} /></label>}>
        <p className="small muted">Each person is enrolled on the devices under a user ID. By default it is the number in their employee number (EMP-008 is 8). Change it here when the device uses another number.{clashes.length ? <span className="neg"> Shared IDs: {clashes.map(c => `${c.id} (${c.list.map(e => e.name).join(', ')})`).join('; ')}.</span> : null}</p>
        <div data-testid="dev-ids"><DataTable compact rows={staff.map(e => ({ _id: e.id, no: e.no, name: e.name, dept: e.department, branch: idx.branches.get(e.branchId)?.name ?? '', pid: punchIdOf(e), custom: !!e.punchId,
          last: checkins(d).filter(c => c.empId === e.id && c.source === 'Device').map(c => c.date).sort().at(-1) ?? '' }))}
          cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'branch', label: 'Branch' },
            { key: 'pid', label: 'Device user ID', render: r => canEdit ? <PunchIdInput empId={String(r._id)} value={String(r.pid)} custom={!!r.custom} /> : <span>{String(r.pid)}</span> },
            { key: 'last', label: 'Last punch day', type: 'date' }]} /></div>
        {unknown.length > 0 && <p className="small" data-testid="dev-unknown"><AlertTriangle size={14} aria-hidden /> Device IDs in imported logs that match nobody: <b>{unknown.join(', ')}</b>. Set that ID on the right person, then import the log again.</p>}
      </Section>

      <Section title="Import history">
        <div data-testid="imp-history"><DataTable compact rows={imports.map(i => ({ _id: i.id, at: i.at.slice(0, 16).replace('T', ' '), dev: list.find(x => x.id === i.deviceId)?.name ?? i.deviceId, file: i.file, punches: i.punches, created: i.created, updated: i.updated, dup: i.duplicates, skipped: i.skipped, unknown: i.unknownIds.join(', '), by: d.users.find(u => u.id === i.by)?.name ?? i.by }))}
          cols={[{ key: 'at', label: 'Imported' }, { key: 'dev', label: 'Device' }, { key: 'file', label: 'File' }, { key: 'punches', label: 'Punches', type: 'num' }, { key: 'created', label: 'New days', type: 'num' }, { key: 'updated', label: 'Out times', type: 'num' },
            { key: 'dup', label: 'Already in', type: 'num' }, { key: 'skipped', label: 'Skipped', type: 'num' }, { key: 'unknown', label: 'Unknown IDs' }, { key: 'by', label: 'By' }]} empty="No logs imported yet." /></div>
      </Section>
      <DemoScope>Demo scope: the prototype imports log files. A live link (the device pushing punches over the network, for example ZKTeco's push protocol, or a pull through the vendor's SDK) would feed the same import on a schedule.</DemoScope>
    </div>
  )
}

function PunchIdInput({ empId, value, custom }: { empId: string; value: string; custom: boolean }) {
  const { act, user, busy } = useApp()
  const [v, setV] = useState(value)
  const save = () => { if (v.trim() !== value && !act(dd => { setPunchId(dd, empId, v, user.id) }, 'Device user ID saved.')) setV(value) }
  return <span className="rem-acts"><input value={v} onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => e.key === 'Enter' && save()} disabled={busy} style={{ width: 80 }} aria-label={tAttr('Device user ID')} data-testid={`dev-pid-${empId}`} />{!custom && <span className="muted small">default</span>}</span>
}
