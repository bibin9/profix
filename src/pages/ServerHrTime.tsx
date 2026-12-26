import { useEffect, useState } from 'react'
import { AlarmClock, Check, ClipboardCheck, Clock, FileText, Fingerprint, HardHat, History, LogIn, Pencil, Plus, Send, Timer, Undo2, Upload, Users, Wallet, X, AlertTriangle } from 'lucide-react'
import { useApp } from '../lib/store'
import { checkinsOnServer, checkInOnServer, checkOutOnServer, checkinTimesheetOnServer, syncAttendanceOnServer, mustersOnServer, startMusterOnServer, musterAddOnServer, musterRemoveOnServer, musterMarkOnServer, musterStepOnServer,
  punchDevicesOnServer, addPunchDeviceOnServer, editPunchDeviceOnServer, movePunchDeviceOnServer, punchIdOnServer, planPunchesOnServer, importPunchesOnServer,
  type SCheckins, type SMusters, type SMusterSheet, type SPunchDevices, type SPunchRow } from '../lib/server'
import { EmployeeSelect } from '../components/EmployeeSelect'
import { DataTable } from '../components/DataTable'
import { InlineNumber } from '../components/TableBits'
import { Btn, PageHeader, Section, StatusBadge, Badge, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { filledWords } from '../lib/muster'
import { monthName } from '../lib/accounting'
import { fmtAED, fmtDate, cx, showForm } from '../lib/util'
import { t as tx, tf, tAttr } from '../lib/i18n'

/* The server versions of HR › Check-in, Site Muster and Punching Machines (full test 9 Dec). Everything is read from and
   saved on the server; each button shows only when it is the next step the role may take. */
const nowHHMM = () => { const n = new Date(); return `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}` }
const SOURCES = ['Manual', 'Device', 'Mobile'] as const
const MARKS = ['P', 'H', 'A'] as const
const MARK_LABEL = { P: 'Present', H: 'Half day', A: 'Absent' } as const

export function ServerCheckinPage() {
  const { idx, busy, serverAct } = useApp()
  const [month, setMonth] = useState('')
  const [d, setD] = useState<SCheckins | null>(null)
  const [time, setTime] = useState<Record<string, string>>({})
  const [src, setSrc] = useState<typeof SOURCES[number]>('Manual')
  useEffect(() => { checkinsOnServer(month || undefined).then(setD, () => setD(null)) }, [idx.data, month])
  if (!d) return <div><PageHeader title="Check-in" /><p className="muted">Loading…</p></div>
  const inNow = d.staff.filter(s => s.status === 'In' || s.status === 'Late')
  const tm = (id: string) => time[id] ?? nowHHMM()
  return (
    <div>
      <PageHeader title="Check-in" subtitle={<span className="muted">Staff clock in and out on the warehouse device, the mobile app on site, or here by hand. Each day is measured against the {d.shift.name.toLowerCase()} day ({d.shift.start} to {d.shift.end}): late arrivals, hours and overtime. Update attendance to send the month to payroll, and turn site hours into timesheet entries.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<LogIn size={18} />} label="In now" value={String(inNow.length)} sub={`of ${d.staff.length} staff`} tone="green" testid="chk-in-now" />
        <Kpi icon={<Clock size={18} />} label="Late this month" value={String(d.sums.reduce((s, x) => s + x.late, 0))} sub={`more than ${d.grace} minutes after the shift starts`} tone="amber" />
        <Kpi icon={<Timer size={18} />} label="Overtime this month" value={`${d.sums.reduce((s, x) => s + x.otHours, 0).toFixed(1)} h`} sub="paid at 1.25× in payroll" />
        <Kpi icon={<AlarmClock size={18} />} label="Site hours to log" value={`${d.site.reduce((s, c) => s + c.hours, 0).toFixed(1)} h`} sub={`${d.site.length} days on projects`} />
      </div>

      <Section title={`Today, ${fmtDate(d.today)}`} actions={d.canEdit ? <label className="tf"><span>Recorded by</span><select value={src} onChange={e => setSrc(e.target.value as typeof src)} data-testid="chk-source">{SOURCES.map(s => <option key={s} value={s}>{s === 'Manual' ? 'HR, by hand' : s}</option>)}</select></label> : undefined}>
        <div data-testid="chk-today"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'branch', label: 'Branch' },
          { key: 'in', label: 'In' }, { key: 'out', label: 'Out' }, { key: 'hours', label: 'Hours', type: 'num' },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Late' ? 'amber' : r.status === 'In' ? 'green' : r.status === 'Out' ? 'neutral' : r.status === 'On leave' ? 'blue' : 'red'}>{String(r.status)}</Badge> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => {
            const s = d.staff.find(x => x.id === r._id)!
            if (!s.actions.length) return null
            return <span className="rem-acts">
              <input value={tm(s.id)} onChange={e => setTime({ ...time, [s.id]: e.target.value })} aria-label={`Time for ${s.name}`} style={{ width: 70 }} data-testid={`chk-time-${s.id}`} />
              {s.actions.includes('in') && <Btn size="sm" variant="primary" disabled={busy} onClick={() => void serverAct(() => checkInOnServer({ empId: s.id, time: tm(s.id), source: src }), x => `${x.name} checked in${x.late ? ', late' : ''}.`)} data-testid={`chk-in-${s.id}`}>Check in</Btn>}
              {s.actions.includes('out') && <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => checkOutOnServer(s.checkinId!, tm(s.id)), x => `${x.name} checked out: ${x.hours} h${x.ot ? `, ${x.ot} h overtime` : ''}.`)} data-testid={`chk-out-${s.id}`}>Check out</Btn>}
            </span>
          } },
        ]} rows={d.staff.map(s => ({ _id: s.id, name: s.name, dept: s.department, branch: s.branchName, in: s.in, out: s.out, hours: s.hours ?? '', status: s.status }))} /></div>
      </Section>

      <Section title="Month from check-ins and site musters" actions={<span className="rem-acts">
        <select value={d.month} onChange={e => setMonth(e.target.value)} aria-label={tAttr('Month')} data-testid="chk-month">{d.months.map(m => <option key={m} value={m}>{m}</option>)}</select>
        {d.canSync && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => syncAttendanceOnServer(d.month), r => `Attendance updated for ${r.people} people. Payroll for ${d.month} will use it.`)} data-testid="chk-sync">Update attendance for payroll</Btn>}
        {d.locked && <Badge tone="green">Payroll approved: locked</Badge>}
      </span>}>
        <div data-testid="chk-month-list"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'work', label: 'Working days so far', type: 'num' }, { key: 'present', label: 'Present', type: 'num' },
          { key: 'absent', label: 'Absent', type: 'num' }, { key: 'leave', label: 'On leave', type: 'num' }, { key: 'late', label: 'Late', type: 'num' }, { key: 'ot', label: 'Overtime h', type: 'num' },
          { key: 'att', label: 'In attendance', render: r => r.att ? <span className="small">{String(r.att)}</span> : <span className="muted small">Not updated yet</span> },
        ]} rows={d.sums.map(x => ({ _id: x.empId, name: x.name, work: x.workDays, present: x.present, absent: x.absent, leave: x.leave, late: x.late, ot: x.otHours, att: x.att ? `${x.att.absent} absent · ${x.att.late} late · ${x.att.otHours} h OT` : '' }))} empty="Nobody checked in or was mustered this month." /></div>
      </Section>

      <Section title="Site hours to put on timesheets">
        <div data-testid="chk-site"><DataTable compact cols={[
          { key: 'date', label: 'Date', type: 'date' }, { key: 'name', label: 'Employee' }, { key: 'proj', label: 'Project' }, { key: 'span', label: 'In – out' }, { key: 'hours', label: 'Hours', type: 'num', total: true },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => r.can ? <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => checkinTimesheetOnServer(String(r._id)), x => `${x.hours} h added to ${x.projectNo}'s timesheet as billable hours.`)} data-testid={`chk-ts-${r._id}`}>Add to timesheet</Btn> : null },
        ]} rows={d.site.map(c => ({ _id: c.id, date: c.date, name: c.name, proj: c.projectNo, span: `${c.in} – ${c.out}`, hours: c.hours, can: c.actions.includes('timesheet') }))} empty="No site hours waiting. Check-ins made on a project appear here once checked out." /></div>
      </Section>
    </div>
  )
}

export function ServerMusterPage() {
  const { idx, busy, serverAct, can, openDrawer } = useApp()
  const [date, setDate] = useState('')
  const [d, setD] = useState<SMusters | null>(null)
  const [pid, setPid] = useState('')
  useEffect(() => { mustersOnServer(date).then(setD, () => setD(null)) }, [idx.data, date])
  if (!d) return <div><PageHeader title="Site Muster" /><p className="muted">Loading…</p></div>
  const chosen = pid && d.free.some(p => p.id === pid) ? pid : d.free[0]?.id ?? ''
  const onSite = d.sheets.reduce((n, s) => n + s.lines.filter(l => l.mark !== 'A').length, 0)
  return (
    <div>
      <PageHeader title="Site Muster" subtitle={<span className="muted">The daily roll call of the crew on each project site. Mark each worker present, half day or absent with overtime, or fill the sheet from the site's punching machine. Once approved, the hours go on the project's timesheet and the marks go to attendance and payroll.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<HardHat size={18} />} label={d.date === d.today ? 'On site today' : `On site ${fmtDate(d.date)}`} value={String(onSite)} sub={`${d.sheets.length} sites mustered`} tone="green" testid="mus-on-site" />
        <Kpi icon={<ClipboardCheck size={18} />} label="Waiting approval" value={String(d.waiting.length)} sub={d.waiting.length ? `oldest ${fmtDate(d.waiting[0])}` : 'all sheets approved'} tone={d.waiting.length ? 'amber' : 'teal'} testid="mus-waiting" onClick={() => d.waiting[0] && setDate(d.waiting[0])} />
        <Kpi icon={<Users size={18} />} label={`Man-days, ${monthName(d.month)}`} value={String(d.sites.reduce((n, s) => n + s.manDays, 0))} sub={`${d.sites.reduce((n, s) => n + s.ot, 0)} h overtime`} tone="blue" />
        {d.seesCost && <Kpi icon={<Wallet size={18} />} label="Site labour cost" value={fmtAED(d.sites.reduce((n, s) => n + (s.cost ?? 0), 0))} sub="from approved sheets, charged to projects" tone="navy" />}
      </div>

      <div className="toolbar slim">
        <label className="tf"><span>Date</span><input type="date" value={d.date} max={d.today} onChange={e => e.target.value && setDate(e.target.value)} data-testid="mus-date" /></label>
        {d.free.length > 0 && <>
          <label className="tf"><span>Site</span><select value={chosen} onChange={e => setPid(e.target.value)} data-testid="mus-site">{d.free.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>)}</select></label>
          <Btn variant="primary" icon={<Plus size={16} />} disabled={busy} onClick={() => void serverAct(() => startMusterOnServer(chosen, d.date), r => r.workers ? `${r.no} started with ${r.workers} of the usual crew, all present. Mark anyone who is not on site.` : `${r.no} started. Add the crew.`)} data-testid="mus-start">Start muster</Btn>
        </>}
        {d.canEdit && !d.locked && can('projects', 'create') && <Btn icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'project-new' })} data-testid="mus-new-project">New project</Btn>}
        {d.locked && <Badge tone="green">Payroll approved: locked</Badge>}
      </div>

      {d.sheets.length ? d.sheets.map(s => <ServerMusterCard key={s.id} s={s} maxOt={d.maxOt} seesCost={d.seesCost} />)
        : <Section><p className="muted small" data-testid="mus-none">No muster taken on {fmtDate(d.date)}.{d.free.length ? ' Choose a site and click Start muster: the crew from the site\'s last muster is filled in, all present.' : d.canEdit && !d.locked ? ' Every open site has a muster for this day, or none is open yet.' : ''}</p></Section>}

      <Section title={`Manpower by site, ${monthName(d.month)}`} actions={d.canSync ? <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => syncAttendanceOnServer(d.month), r => `Attendance updated for ${r.people} people from site musters and check-ins. Payroll for ${d.month} will use it.`)} data-testid="mus-sync">Update attendance for payroll</Btn> : undefined}>
        {d.sites.some(s => s.pending) && <p className="small muted">Sheets waiting approval are not counted until they are approved.</p>}
        <div data-testid="mus-sites"><DataTable compact rows={d.sites.map(s => ({ _id: s.projectId, proj: s.project, sheets: s.sheets, manDays: s.manDays, ot: s.ot, cost: s.cost ?? 0, pending: s.pending, last: s.last }))}
          cols={[{ key: 'proj', label: 'Site' }, { key: 'sheets', label: 'Approved days', type: 'num', total: true }, { key: 'manDays', label: 'Man-days', type: 'num', total: true }, { key: 'ot', label: 'Overtime h', type: 'num', total: true },
            ...(d.seesCost ? [{ key: 'cost', label: 'Labour cost', type: 'aed' as const, total: true }] : []), { key: 'pending', label: 'Waiting approval', type: 'num' }, { key: 'last', label: 'Last muster', type: 'date' }]}
          empty="No musters this month." /></div>
      </Section>

      <Section title="Muster sheets">
        <div data-testid="mus-list"><DataTable compact rows={d.recent.map(s => ({ _id: s.id, date: s.date, no: s.no, proj: s.projectNo, present: s.present, half: s.half, absent: s.absent, ot: s.ot, cost: s.cost ?? 0, status: s.status }))}
          onRowClick={r => setDate(String(r.date))} rowName={r => String(r.no)}
          cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'No.' }, { key: 'proj', label: 'Site' }, { key: 'present', label: 'Present', type: 'num' }, { key: 'half', label: 'Half day', type: 'num' }, { key: 'absent', label: 'Absent', type: 'num' },
            { key: 'ot', label: 'Overtime h', type: 'num' }, ...(d.seesCost ? [{ key: 'cost', label: 'Labour cost', type: 'aed' as const }] : []), { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
          empty="No muster sheets yet." /></div>
      </Section>
    </div>
  )
}

function ServerMusterCard({ s, maxOt, seesCost }: { s: SMusterSheet; maxOt: number; seesCost: boolean }) {
  const { busy, serverAct, can } = useApp()
  const newEmpOk = can('hr', 'create')
  const [add, setAdd] = useState('')
  const has = (a: string) => s.actions.includes(a)
  const edit = has('edit')
  const tid = `mus-${s.projectNo}`
  return (
    <Section className="muster-card" title={<span>{s.no} · {s.projectNo} {s.projectName} <StatusBadge status={s.status} /></span>} actions={<span className="rem-acts" data-testid={`${tid}-acts`}>
      {has('fill') && <Btn size="sm" icon={<Fingerprint size={14} />} disabled={busy} title={`${s.punches} people ${s.otherCheckins ? 'checked in' : 'punched'} at this site`} onClick={() => void serverAct(() => musterStepOnServer(s.id, 'fill'), r => filledWords({ workers: r.workers ?? 0, other: r.other ?? 0 }))} data-testid={`${tid}-fill`}>Fill from punching machine</Btn>}
      {edit && (s.addable.length > 0 || newEmpOk) && <>
        <EmployeeSelect value={add} onChange={setAdd} none="Add a worker…" label="Add a worker" employees={s.addable.map(e => ({ id: e.id, name: e.name, detail: e.designation || undefined }))} testid={`${tid}-add-who`} />
        {add && <Btn size="sm" disabled={busy} onClick={() => void serverAct(() => musterAddOnServer(s.id, add), 'Added to the muster.').then(r => { if (r) setAdd('') })} data-testid={`${tid}-add`}>Add</Btn>}
      </>}
      {has('submit') && <Btn size="sm" variant="primary" icon={<Send size={14} />} disabled={busy} onClick={() => void serverAct(() => musterStepOnServer(s.id, 'submit'), `${s.no} sent for approval.`)} data-testid={`${tid}-submit`}>Submit</Btn>}
      {has('approve') && <Btn size="sm" variant="primary" icon={<Check size={14} />} disabled={busy} onClick={() => void serverAct(() => musterStepOnServer(s.id, 'approve'), r => `${s.no} approved. ${r.logged} timesheet entries on ${s.projectNo}.`)} data-testid={`${tid}-approve`}>Approve</Btn>}
      {has('reopen') && <Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => void serverAct(() => musterStepOnServer(s.id, 'reopen'), `${s.no} is a draft again.`)} data-testid={`${tid}-reopen`}>Reopen</Btn>}
    </span>}>
      <p className="small muted">
        {s.totals.present} present · {s.totals.half} half day · {s.totals.absent} absent · {s.totals.ot} h overtime · {s.totals.hours} h{seesCost && s.totals.cost !== null ? <> · {fmtAED(s.totals.cost)} labour</> : null}
        {s.submittedBy && <> · submitted by {s.submittedBy}</>}{s.approvedBy && <> · approved by {s.approvedBy} on {fmtDate(s.approvedOn ?? '')}</>}
        {s.device && <> · punching machine: {s.device}</>}
      </p>
      <div data-testid={tid}><DataTable compact rows={s.lines.map(l => ({ _id: l.empId, name: l.name, role: l.trade, mark: l.mark, ot: l.ot, punch: l.punch, byHand: /\(by (phone|hand)\)$/.test(l.punch), hours: l.hours, cost: l.cost ?? 0, other: l.other ?? '' }))} cols={[
        { key: 'name', label: 'Worker', render: r => <span>{String(r.name)}{r.other ? <span className="muted small"> · also on {String(r.other)}</span> : null}</span> },
        { key: 'role', label: 'Trade' },
        { key: 'punch', label: 'Device punches', render: r => r.punch ? <span className="small">{r.byHand ? null : <Fingerprint size={12} aria-hidden />} {String(r.punch)}</span> : <span className="muted small">none</span> },
        { key: 'mark', label: 'Attendance', noSort: true, render: r => edit ? <div className="seg seg-sm" role="radiogroup" aria-label={`Attendance for ${r.name}`}>{MARKS.map(m =>
          <button key={m} role="radio" aria-checked={r.mark === m} className={cx(r.mark === m && 'on', `mark-${m}`)} title={MARK_LABEL[m]} disabled={busy}
            onClick={() => r.mark !== m && void serverAct(() => musterMarkOnServer(s.id, { empId: String(r._id), mark: m }))} data-testid={`${tid}-mark-${r._id}-${m}`}>{m}</button>)}</div>
          : <span>{MARK_LABEL[r.mark as typeof MARKS[number]]}</span> },
        { key: 'ot', label: 'Overtime h', type: 'num', render: r => edit && r.mark === 'P' ? <InlineNumber value={Number(r.ot)} label={`Overtime for ${r.name} (0 to ${maxOt})`} onSave={v => { void serverAct(() => musterMarkOnServer(s.id, { empId: String(r._id), ot: v }), 'Overtime saved.') }} testid={`${tid}-ot-${r._id}`} /> : <span>{Number(r.ot)}</span> },
        { key: 'hours', label: 'Hours', type: 'num', total: true },
        ...(seesCost ? [{ key: 'cost', label: 'Labour cost', type: 'aed' as const, total: true }] : []),
        { key: 'x', label: '', noSort: true, noCsv: true, render: r => edit ? <Btn size="sm" variant="ghost" icon={<X size={14} />} aria-label={`Take ${r.name} off this muster`} disabled={busy} onClick={() => void serverAct(() => musterRemoveOnServer(s.id, String(r._id)), 'Taken off the muster.')} /> : null },
      ]} empty="Nobody on this muster yet. Add the crew, or fill it from the punching machine." /></div>
    </Section>
  )
}

const ACTION_TONE: Record<SPunchRow['action'], 'green' | 'blue' | 'neutral' | 'amber' | 'red'> = { New: 'green', 'Out time added': 'blue', 'Already imported': 'neutral', Skipped: 'amber', 'Unknown ID': 'red' }

export function ServerPunchMachinesPage() {
  const { idx, busy, serverAct, can, openDrawer } = useApp()
  // + New project site over the form: the sites listed before it opened, so the one just created is picked (UI gap audit)
  const [sitesBefore, setSitesBefore] = useState<string[] | null>(null)
  const [d, setD] = useState<SPunchDevices | null>(null)
  const [dev, setDev] = useState('')
  const [text, setText] = useState('')
  const [file, setFile] = useState('')
  const [form, setForm] = useState({ name: '', model: 'ZKTeco K40', serial: '', ip: '', where: '' })
  const [showAdd, setShowAdd] = useState(false)
  /** Edit: the device the form was opened on. */
  const [ed, setEd] = useState<SPunchDevices['devices'][number] | null>(null)
  const closeForm = () => { setShowAdd(false); setSitesBefore(null); setForm(f => ({ ...f, name: '', serial: '', ip: '', ...(ed ? { model: 'ZKTeco K40', where: '' } : {}) })); setEd(null) }
  const [q, setQ] = useState('')
  const [plan, setPlan] = useState<{ format: string; errors: string[]; punches: number; rows: SPunchRow[]; err?: string } | null>(null)
  useEffect(() => { punchDevicesOnServer().then(r => { setD(r); setDev(x => x && r.devices.some(v => v.id === x) ? x : r.devices[0]?.id ?? '') }, () => setD(null)) }, [idx.data])
  // the preview is worked out on the server as the log is chosen or pasted, without changing anything
  useEffect(() => {
    if (!text.trim() || !dev) return
    const h = setTimeout(() => { planPunchesOnServer(dev, text).then(setPlan, (e: Error) => setPlan({ format: '', errors: [], punches: 0, rows: [], err: e.message })) }, 250)
    return () => clearTimeout(h)
  }, [text, dev, idx.data])
  if (!d) return <div><PageHeader title="Punching Machines" /><p className="muted">Loading…</p></div>
  const toWhere = (v: string) => v.startsWith('p:') ? { projectId: v.slice(2) } : { branchId: v.slice(2) }
  const fresh = sitesBefore ? d.where.find(o => !sitesBefore.includes(o.v)) : undefined
  const where = (sitesBefore && fresh ? fresh.v : form.where) || d.where[0]?.v || ''
  const shown = text.trim() ? plan : null
  const count = (a: SPunchRow['action']) => shown?.rows.filter(r => r.action === a).length ?? 0
  const toApply = count('New') + count('Out time added')
  const onFile = (f?: File) => { if (!f) return; void f.text().then(t => { setText(t); setFile(f.name) }) }
  const staff = d.staff.filter(e => !q || `${e.name} ${e.no} ${e.punchId}`.toLowerCase().includes(q.toLowerCase()))
  const last = d.imports[0]
  return (
    <div>
      <PageHeader title="Punching Machines" subtitle={<span className="muted">Fingerprint and face attendance devices at the warehouses and on project sites. Import a device's punch log and each person's day becomes a check-in: first punch in, last punch out. A device on a project site tags the day to that project, ready for the site muster.</span>}
        actions={d.canEdit && !showAdd ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setShowAdd(true)} data-testid="dev-add-open">Add device</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Fingerprint size={18} />} label="Devices" value={String(d.devices.length)} sub={`${d.devices.filter(x => x.projectId).length} on project sites`} testid="dev-count" />
        <Kpi icon={<History size={18} />} label="Last import" value={last ? fmtDate(last.at.slice(0, 10)) : 'None yet'} sub={last ? `${last.created} new days from ${d.devices.find(x => x.id === last.deviceId)?.name ?? ''}` : 'import a log below'} tone="blue" />
        <Kpi icon={<Upload size={18} />} label="Days from devices" value={String(d.fromDevice)} sub="check-ins this month" tone="green" />
        <Kpi icon={<AlertTriangle size={18} />} label="IDs to sort out" value={String(d.unknown.length + d.clashes.length)} sub={`${d.unknown.length} unknown on devices · ${d.clashes.length} shared`} tone={d.unknown.length + d.clashes.length ? 'amber' : 'teal'} />
      </div>

      {showAdd && d.canEdit && <Section title={ed ? tf('Edit {name}', { name: ed.name }) : 'Add a punching machine'}>
        <div className="form-grid" data-testid="dev-form">
          <Field label="Name" required><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={tAttr('Jebel Ali site gate')} data-testid="dev-name" /></Field>
          <Field label="Model" required><select value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} data-testid="dev-model">{d.models.map(m => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Serial number" required><input value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} data-testid="dev-serial" /></Field>
          <Field label="IP address" hint="Optional. For devices on the office network."><input value={form.ip} onChange={e => setForm({ ...form, ip: e.target.value })} placeholder="192.168.1.201" data-testid="dev-ip" /></Field>
          <Field label="Where it stands" required><select value={where} onChange={e => { if (e.target.value === '__new_project') { setSitesBefore(d.where.map(o => o.v)); openDrawer({ kind: 'project-new' }) } else { setSitesBefore(null); setForm({ ...form, where: e.target.value }) } }} data-testid="dev-where">
            {ed && !d.where.some(o => o.v === ed.where) && <option value={ed.where}>{ed.whereText}</option>}{d.where.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}{can('projects', 'create') && <option value="__new_project">+ New project site…</option>}</select></Field>
        </div>
        <span className="rem-acts">
          {ed ? <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => editPunchDeviceOnServer(ed.id, { name: form.name, model: form.model, serial: form.serial, ip: form.ip, ...toWhere(where) }), tf('{name} saved.', { name: form.name.trim() })).then(r => { if (r) closeForm() })} data-testid="dev-save">Save changes</Btn>
          : <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => addPunchDeviceOnServer({ name: form.name, model: form.model, serial: form.serial, ip: form.ip, ...toWhere(where) }), 'Device added. Enrol staff on it under their device user ID.').then(r => { if (r) { setDev(r.id); setShowAdd(false); setForm({ ...form, name: '', serial: '', ip: '' }) } })} data-testid="dev-save">Save device</Btn>}
          <Btn onClick={() => ed ? closeForm() : setShowAdd(false)}>Cancel</Btn>
        </span>
      </Section>}

      <Section title="Devices">
        <div data-testid="dev-list"><DataTable compact rows={d.devices.map(x => ({ _id: x.id, name: x.name, model: x.model, serial: x.serial, ip: x.ip ?? '', where: x.where, whereText: x.whereText, last: x.last, days: x.days }))}
          cols={[{ key: 'name', label: 'Device' }, { key: 'model', label: 'Model' }, { key: 'serial', label: 'Serial no.' }, { key: 'ip', label: 'IP address' },
            { key: 'whereText', label: 'Where', render: r => d.canEdit ? <select value={String(r.where)} aria-label={`Where ${r.name} stands`} disabled={busy} onChange={e => void serverAct(() => movePunchDeviceOnServer(String(r._id), toWhere(e.target.value)), `${r.name} moved.`)}>
              {d.where.some(o => o.v === r.where) ? null : <option value={String(r.where)}>{String(r.whereText)}</option>}{d.where.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}</select> : String(r.whereText) },
            { key: 'last', label: 'Last import', type: 'date' }, { key: 'days', label: 'Days imported', type: 'num', total: true },
            ...(d.canEdit ? [{ key: 'edit', label: '', noSort: true, noCsv: true, render: (r: Record<string, unknown>) => { const x = d.devices.find(v => v.id === r._id)!; return <button className="btn btn-sm btn-edit" onClick={() => { setSitesBefore(null); setEd(x); setForm({ name: x.name, model: x.model, serial: x.serial, ip: x.ip ?? '', where: x.where }); setShowAdd(true); showForm('dev-form') }} data-testid={`dev-edit-${x.serial}`}><Pencil size={13} /> {tx('Edit')}</button> } }] : [])]} empty={d.canEdit ? 'No devices yet. Add one with the button above.' : 'No devices yet.'} /></div>
      </Section>

      {d.canEdit && d.devices.length > 0 && <Section title="Import a punch log" actions={<span className="rem-acts">
        <select value={dev} onChange={e => setDev(e.target.value)} aria-label={tAttr('Device the log came from')} data-testid="imp-device">{d.devices.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <label className="btn btn-sm"><FileText size={14} aria-hidden /> Choose file<input type="file" accept=".dat,.txt,.csv,.tsv" hidden onChange={e => onFile(e.target.files?.[0])} data-testid="imp-file" /></label>
      </span>}>
        <p className="small muted">Download the attendance log from the device (USB stick, or the vendor's software) and choose the file, or paste it below. The ZKTeco <code>attlog.dat</code> layout and CSV exports with a user ID column and a date-time column are read. Importing twice is safe: days already on file are left alone.</p>
        <textarea className="punch-file" value={text} onChange={e => { setText(e.target.value); setFile('') }} placeholder={'    3\t2026-12-03 07:58:12\t0\t1\t0\t0\n    3\t2026-12-03 18:04:40\t1\t1\t0\t0'} aria-label={tAttr('Punch log')} data-testid="imp-text" />
        {shown && <p className="small" data-testid="imp-summary">
          {file && <><b>{file}</b> · </>}{shown.format || 'Unknown layout'} · {shown.punches} punches{shown.rows.length ? <> → {shown.rows.length} person-days: <b>{count('New')}</b> new, <b>{count('Out time added')}</b> out times to add, {count('Already imported')} already imported, {count('Skipped')} skipped, {count('Unknown ID')} unknown ID</> : null}
          {shown.errors.length ? <span className="neg"> · {shown.errors.length} lines not read: {shown.errors.slice(0, 2).join(' ')}</span> : null}{shown.err && <span className="neg"> · {shown.err}</span>}
        </p>}
        {shown && shown.rows.length > 0 && <div data-testid="imp-plan"><DataTable compact rows={shown.rows.map(r => ({ _id: r.key, date: r.date, id: r.userId, name: r.name, in: r.in, out: r.out ?? '', punches: r.punches, action: r.action, reason: r.reason ?? '' }))}
          cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'id', label: 'Device ID' }, { key: 'name', label: 'Employee' }, { key: 'in', label: 'In' }, { key: 'out', label: 'Out' }, { key: 'punches', label: 'Punches', type: 'num' },
            { key: 'action', label: 'Import', render: r => <Badge tone={ACTION_TONE[r.action as SPunchRow['action']]}>{String(r.action)}</Badge> }, { key: 'reason', label: 'Why', render: r => <span className="small muted">{String(r.reason)}</span> }]} /></div>}
        {text && <div className="rem-acts" style={{ marginTop: 8 }}>
          {toApply > 0 && <Btn variant="primary" icon={<Upload size={16} />} disabled={busy} onClick={() => void serverAct(() => importPunchesOnServer(dev, text, file), r => `${r.created} new days and ${r.updated} out times imported${r.unknownIds.length ? `. Unknown device IDs: ${r.unknownIds.join(', ')}` : ''}.`).then(r => { if (r) { setText(''); setFile('') } })} data-testid="imp-go">Import {toApply} {toApply === 1 ? 'day' : 'days'}</Btn>}
          <Btn onClick={() => { setText(''); setFile('') }} data-testid="imp-clear">Clear</Btn>
        </div>}
      </Section>}

      <Section title="Device user IDs" actions={<label className="list-search"><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Find a person or ID…')} aria-label={tAttr('Filter staff')} /></label>}>
        <p className="small muted">Each person is enrolled on the devices under a user ID. By default it is the number in their employee number (EMP-008 is 8). Change it here when the device uses another number.{d.clashes.length ? <span className="neg"> Shared IDs: {d.clashes.map(c => `${c.id} (${c.names.join(', ')})`).join('; ')}.</span> : null}</p>
        <div data-testid="dev-ids"><DataTable compact rows={staff.map(e => ({ _id: e.id, no: e.no, name: e.name, dept: e.department, branch: e.branchName, pid: e.punchId, custom: e.custom, last: e.last }))}
          cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'branch', label: 'Branch' },
            { key: 'pid', label: 'Device user ID', render: r => d.canEdit ? <PunchIdInput key={`${r._id}-${r.pid}`} empId={String(r._id)} value={String(r.pid)} custom={!!r.custom} /> : <span>{String(r.pid)}</span> },
            { key: 'last', label: 'Last punch day', type: 'date' }]} /></div>
        {d.unknown.length > 0 && <p className="small" data-testid="dev-unknown"><AlertTriangle size={14} aria-hidden /> Device IDs in imported logs that match nobody: <b>{d.unknown.join(', ')}</b>. Set that ID on the right person, then import the log again.</p>}
      </Section>

      <Section title="Import history">
        <div data-testid="imp-history"><DataTable compact rows={d.imports.map(i => ({ _id: i.id, at: i.at, dev: d.devices.find(x => x.id === i.deviceId)?.name ?? '', file: i.file, punches: i.punches, created: i.created, updated: i.updated, dup: i.duplicates, skipped: i.skipped, unknown: i.unknownIds.join(', '), by: i.by ?? '' }))}
          cols={[{ key: 'at', label: 'Imported' }, { key: 'dev', label: 'Device' }, { key: 'file', label: 'File' }, { key: 'punches', label: 'Punches', type: 'num' }, { key: 'created', label: 'New days', type: 'num' }, { key: 'updated', label: 'Out times', type: 'num' },
            { key: 'dup', label: 'Already in', type: 'num' }, { key: 'skipped', label: 'Skipped', type: 'num' }, { key: 'unknown', label: 'Unknown IDs' }, { key: 'by', label: 'By' }]} empty="No logs imported yet." /></div>
      </Section>
    </div>
  )
}

function PunchIdInput({ empId, value, custom }: { empId: string; value: string; custom: boolean }) {
  const { busy, serverAct } = useApp()
  const [v, setV] = useState(value)
  const save = () => { if (v.trim() !== value) void serverAct(() => punchIdOnServer(empId, v), 'Device user ID saved.').then(r => { if (!r) setV(value) }) }
  return <span className="rem-acts"><input value={v} onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => e.key === 'Enter' && save()} disabled={busy} style={{ width: 80 }} aria-label={tAttr('Device user ID')} data-testid={`dev-pid-${empId}`} />{!custom && <span className="muted small">default</span>}</span>
}
