import { useState } from 'react'
import { HardHat, ClipboardCheck, Users, Wallet, Fingerprint, Plus, Check, Undo2, Send, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerMusterPage } from './ServerHrTime'
import { MUSTER_MARKS, MARK_LABEL, MAX_OT, addWorker, approveMuster, devicePunches, fillFromDevice, lineCost, lineHours, manpowerBySite, musterTotals, musters, otherSheetFor, removeWorker, reopenMuster, setMark, startMuster, submitMuster, type MusterSheet } from '../lib/muster'
import { syncAttendance } from '../lib/checkin'
import { monthEnd, monthStart, onLeave } from '../lib/hr'
import { monthName } from '../lib/accounting'
import { DataTable } from '../components/DataTable'
import { InlineNumber } from '../components/TableBits'
import { Btn, PageHeader, Section, StatusBadge, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { fmtAED, fmtDate, today, cx } from '../lib/util'

/** HR › Site Muster: the foreman marks the crew on each site every day; the site engineer approves; hours reach the project and attendance. */
export function MusterPage() { return useApp().server ? <ServerMusterPage /> : <DemoMusterPage /> }
function DemoMusterPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const t = today()
  const [date, setDate] = useState(t)
  const [pid, setPid] = useState('')
  const canEdit = can('hr', 'create')
  const open = (d.projects ?? []).filter(p => p.status === 'Open')
  const sheets = musters(d).filter(s => s.date === date)
  const free = open.filter(p => p.start <= date && !sheets.some(s => s.projectId === p.id))
  const month = date.slice(0, 7)
  const sites = manpowerBySite(d, monthStart(month), monthEnd(month))
  const waiting = musters(d).filter(s => s.status === 'Submitted')
  const onSite = sheets.reduce((n, s) => n + s.lines.filter(l => l.mark !== 'A').length, 0)
  const locked = d.payrolls.some(r => r.month === month && r.status !== 'Draft')
  const recent = [...musters(d)].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)).slice(0, 40)
  const proj = (id: string) => (d.projects ?? []).find(p => p.id === id)
  const chosen = pid && free.some(p => p.id === pid) ? pid : free[0]?.id ?? ''

  return (
    <div>
      <PageHeader title="Site Muster" subtitle={<span className="muted">The daily roll call of the crew on each project site. The foreman marks each worker present, half day or absent with overtime, or fills the sheet from the site's punching machine. Once the site engineer approves, the hours go on the project's timesheet and the marks go to attendance and payroll.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<HardHat size={18} />} label={date === t ? 'On site today' : `On site ${fmtDate(date)}`} value={String(onSite)} sub={`${sheets.length} of ${open.length} open sites mustered`} tone="green" testid="mus-on-site" />
        <Kpi icon={<ClipboardCheck size={18} />} label="Waiting approval" value={String(waiting.length)} sub={waiting.length ? `oldest ${fmtDate(waiting.map(s => s.date).sort()[0])}` : 'all sheets approved'} tone={waiting.length ? 'amber' : 'teal'} testid="mus-waiting" onClick={() => waiting[0] && setDate(waiting[0].date)} />
        <Kpi icon={<Users size={18} />} label={`Man-days, ${monthName(month)}`} value={String(sites.reduce((n, s) => n + s.manDays, 0))} sub={`${sites.reduce((n, s) => n + s.ot, 0)} h overtime`} tone="blue" />
        <Kpi icon={<Wallet size={18} />} label="Site labour cost" value={fmtAED(sites.reduce((n, s) => n + s.cost, 0))} sub="from approved sheets, charged to projects" tone="navy" />
      </div>

      <div className="toolbar slim">
        <label className="tf"><span>Date</span><input type="date" value={date} max={t} onChange={e => e.target.value && setDate(e.target.value)} data-testid="mus-date" /></label>
        {canEdit && <>
          <label className="tf"><span>Site</span><select value={chosen} onChange={e => setPid(e.target.value)} data-testid="mus-site" disabled={!free.length}>
            {free.length ? free.map(p => <option key={p.id} value={p.id}>{p.no} · {p.name}</option>) : <option value="">Every open site has a muster</option>}
          </select></label>
          <Btn variant="primary" icon={<Plus size={16} />} disabled={busy || !chosen || locked} title={locked ? 'Payroll for this month is approved: musters are locked.' : undefined}
            onClick={() => act(dd => { startMuster(dd, { projectId: chosen, date }, user.id) }, 'Muster started with the usual crew. Mark anyone who is not on site.')} data-testid="mus-start">Start muster</Btn>
        </>}
        {locked && <Badge tone="green">Payroll approved: locked</Badge>}
      </div>

      {sheets.length ? sheets.map(s => <MusterCard key={s.id} s={s} />)
        : <Section><p className="muted small" data-testid="mus-none">No muster taken on {fmtDate(date)}. Choose a site and click Start muster: the crew from the site's last muster is filled in, all present.</p></Section>}

      <Section title={`Manpower by site, ${monthName(month)}`} actions={canEdit ? <Btn variant="primary" disabled={busy || locked || !sites.some(s => s.sheets)} title={locked ? 'Payroll for this month is approved: attendance is locked.' : undefined}
        onClick={() => { let n = 0; act(dd => { n = syncAttendance(dd, month, user.id) }, () => `Attendance updated for ${n} people from site musters and check-ins. Payroll for ${month} will use it.`) }} data-testid="mus-sync">Update attendance for payroll</Btn> : undefined}>
        {sites.some(s => s.pending) && <p className="small muted">Sheets waiting approval are not counted until they are approved.</p>}
        <div data-testid="mus-sites"><DataTable compact rows={sites.map(s => ({ _id: s.projectId, proj: `${proj(s.projectId)?.no ?? ''} · ${proj(s.projectId)?.name ?? ''}`, sheets: s.sheets, manDays: s.manDays, ot: s.ot, cost: s.cost, pending: s.pending, last: s.last }))}
          cols={[{ key: 'proj', label: 'Site' }, { key: 'sheets', label: 'Approved days', type: 'num', total: true }, { key: 'manDays', label: 'Man-days', type: 'num', total: true }, { key: 'ot', label: 'Overtime h', type: 'num', total: true },
            { key: 'cost', label: 'Labour cost', type: 'aed', total: true }, { key: 'pending', label: 'Waiting approval', type: 'num' }, { key: 'last', label: 'Last muster', type: 'date' }]}
          empty="No musters this month." /></div>
      </Section>

      <Section title="Muster sheets">
        <div data-testid="mus-list"><DataTable compact rows={recent.map(s => { const x = musterTotals(d, s); return { _id: s.id, date: s.date, no: s.no, proj: proj(s.projectId)?.no ?? '', present: x.present, half: x.half, absent: x.absent, ot: x.ot, cost: x.cost, status: s.status } })}
          onRowClick={r => setDate(String(r.date))} rowName={r => String(r.no)}
          cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'no', label: 'No.' }, { key: 'proj', label: 'Site' }, { key: 'present', label: 'Present', type: 'num' }, { key: 'half', label: 'Half day', type: 'num' }, { key: 'absent', label: 'Absent', type: 'num' },
            { key: 'ot', label: 'Overtime h', type: 'num' }, { key: 'cost', label: 'Labour cost', type: 'aed' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
          empty="No muster sheets yet." /></div>
      </Section>
      <DemoScope>Demo scope: a site day is 8 normal hours, costed at each worker's monthly package over 208 hours. Overtime is paid at 1.25× in payroll. Check your own working-hours and overtime rules before real use.</DemoScope>
    </div>
  )
}

function MusterCard({ s }: { s: MusterSheet }) {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const [add, setAdd] = useState('')
  const pr = (d.projects ?? []).find(p => p.id === s.projectId)
  const draft = s.status === 'Draft'
  const canEdit = can('hr', 'create') && draft, canApprove = can('hr', 'post')
  const tot = musterTotals(d, s)
  const punches = devicePunches(d, s)
  const site = (d.punchDevices ?? []).find(x => x.projectId === s.projectId)
  const emp = new Map(d.employees.map(e => [e.id, e]))
  const addable = d.employees.filter(e => e.status !== 'Left' && e.joinDate <= s.date && !s.lines.some(l => l.empId === e.id) && !onLeave(d, e.id, s.date)).sort((a, b) => a.name.localeCompare(b.name))
  const tid = `mus-${pr?.no ?? s.id}`
  const by = (id?: string) => d.users.find(u => u.id === id)?.name ?? id ?? ''
  return (
    <Section className="muster-card" title={<span>{s.no} · {pr?.no} {pr?.name} <StatusBadge status={s.status} /></span>} actions={<span className="rem-acts" data-testid={`${tid}-acts`}>
      {canEdit && <>
        <Btn size="sm" icon={<Fingerprint size={14} />} disabled={busy || !punches.length} title={punches.length ? `${punches.length} people punched at this site` : site ? `No punches from ${site.name} on this day yet. Import its log under Punching Machines.` : 'No punching machine on this site.'}
          onClick={() => { let n = 0; act(dd => { n = fillFromDevice(dd, s.id, user.id) }, () => `${n} workers marked from the punching machine.`) }} data-testid={`${tid}-fill`}>Fill from punching machine</Btn>
        <select value={add} onChange={e => setAdd(e.target.value)} aria-label="Add a worker" data-testid={`${tid}-add-who`}><option value="">Add a worker…</option>{addable.map(e => <option key={e.id} value={e.id}>{e.name} · {e.designation}</option>)}</select>
        <Btn size="sm" disabled={busy || !add} onClick={() => { if (act(dd => { addWorker(dd, s.id, add, user.id) }, 'Added to the muster.')) setAdd('') }} data-testid={`${tid}-add`}>Add</Btn>
        <Btn size="sm" variant="primary" icon={<Send size={14} />} disabled={busy || !s.lines.length} onClick={() => act(dd => { submitMuster(dd, s.id, user.id) }, `${s.no} sent to the site engineer for approval.`)} data-testid={`${tid}-submit`}>Submit</Btn>
      </>}
      {s.status === 'Submitted' && canApprove && <Btn size="sm" variant="primary" icon={<Check size={14} />} disabled={busy} onClick={() => { let n = 0; act(dd => { n = approveMuster(dd, s.id, user.id) }, () => `${s.no} approved. ${n} timesheet entries on ${pr?.no}.`) }} data-testid={`${tid}-approve`}>Approve</Btn>}
      {!draft && canApprove && <Btn size="sm" icon={<Undo2 size={14} />} disabled={busy} onClick={() => act(dd => { reopenMuster(dd, s.id, user.id) }, `${s.no} is a draft again.`)} data-testid={`${tid}-reopen`}>Reopen</Btn>}
    </span>}>
      <p className="small muted">
        {tot.present} present · {tot.half} half day · {tot.absent} absent · {tot.ot} h overtime · {fmtAED(tot.cost)} labour
        {s.submittedBy && <> · submitted by {by(s.submittedBy)}</>}{s.approvedBy && <> · approved by {by(s.approvedBy)} on {fmtDate(s.approvedOn)}</>}
        {site && <> · punching machine: {site.name}</>}
      </p>
      <div data-testid={tid}><DataTable compact rows={s.lines.map(l => {
        const e = emp.get(l.empId), p = punches.find(x => x.c.empId === l.empId), other = otherSheetFor(d, l.empId, s.date, s.id)
        return { _id: l.empId, name: e?.name ?? l.empId, role: e?.designation ?? '', mark: l.mark, ot: l.ot, punch: p ? `${p.c.in}${p.c.out ? ` – ${p.c.out}` : ''}` : '', hours: lineHours(l), cost: lineCost(e, l), other: other?.no ?? '', dev: !!l.fromDevice }
      })} cols={[
        { key: 'name', label: 'Worker', render: r => <span>{String(r.name)}{r.other ? <span className="muted small"> · also on {String(r.other)}</span> : null}</span> },
        { key: 'role', label: 'Trade' },
        { key: 'punch', label: 'Device punches', render: r => r.punch ? <span className="small"><Fingerprint size={12} aria-hidden /> {String(r.punch)}</span> : <span className="muted small">none</span> },
        { key: 'mark', label: 'Attendance', noSort: true, render: r => <div className="seg seg-sm" role="radiogroup" aria-label={`Attendance for ${r.name}`}>{MUSTER_MARKS.map(m =>
          <button key={m} role="radio" aria-checked={r.mark === m} className={cx(r.mark === m && 'on', `mark-${m}`)} title={MARK_LABEL[m]} disabled={!canEdit || busy}
            onClick={() => r.mark !== m && act(dd => { setMark(dd, s.id, String(r._id), { mark: m }, user.id) }, undefined, { quiet: true })} data-testid={`${tid}-mark-${r._id}-${m}`}>{m}</button>)}</div> },
        { key: 'ot', label: 'Overtime h', type: 'num', render: r => <InlineNumber value={Number(r.ot)} disabled={!canEdit || r.mark !== 'P'} label={`Overtime for ${r.name} (0 to ${MAX_OT})`} onSave={v => act(dd => { setMark(dd, s.id, String(r._id), { ot: v }, user.id) }, 'Overtime saved.')} testid={`${tid}-ot-${r._id}`} /> },
        { key: 'hours', label: 'Hours', type: 'num', total: true },
        { key: 'cost', label: 'Labour cost', type: 'aed', total: true },
        { key: 'x', label: '', noSort: true, noCsv: true, render: r => canEdit ? <Btn size="sm" variant="ghost" icon={<X size={14} />} aria-label={`Take ${r.name} off this muster`} disabled={busy} onClick={() => act(dd => { removeWorker(dd, s.id, String(r._id), user.id) }, 'Taken off the muster.')} /> : null },
      ]} empty="Nobody on this muster yet. Add the crew, or fill it from the punching machine." /></div>
    </Section>
  )
}
