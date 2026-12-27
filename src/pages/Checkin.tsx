import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { AlarmClock, Clock, LogIn, Timer } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerCheckinPage } from './ServerHrTime'
import { CHECKIN_SOURCES, checkIn, checkOut, checkins, dayFacts, monthFromCheckins, musterTimesheeted, shiftFor, syncAttendance, toTimesheet, type Checkin } from '../lib/checkin'
import { attendanceFor, onLeave, prevMonth } from '../lib/hr'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtDate, today } from '../lib/util'

const nowHHMM = () => { const n = new Date(); return `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}` }

/** HR › Check-in: clock in and out, late arrivals and overtime, feeding attendance, payroll and timesheets. */
export function CheckinPage() { return useApp().server ? <ServerCheckinPage /> : <DemoCheckinPage /> }
function DemoCheckinPage() {
  const { idx, act, user, busy, can } = useApp()
  const d = idx.data
  const t = today()
  const [month, setMonth] = useState(t.slice(0, 7))
  const [time, setTime] = useState<Record<string, string>>({})
  const [src, setSrc] = useState<Checkin['source']>('Manual')
  const canEdit = can('hr', 'create')
  const staff = d.employees.filter(e => e.status !== 'Left' && e.joinDate <= t)
  const todays = (id: string) => checkins(d).find(c => c.empId === id && c.date === t)
  const inNow = staff.filter(e => { const c = todays(e.id); return c && !c.out })
  const users = [...new Set(checkins(d).filter(c => c.date.startsWith(month)).map(c => c.empId))]
  const sums = users.map(id => ({ e: d.employees.find(x => x.id === id)!, m: monthFromCheckins(d, id, month, t), att: attendanceFor(d, id, month) })).filter(x => x.e)
  const site = checkins(d).filter(c => c.projectId && c.out && !c.timesheetId && !musterTimesheeted(d, c.empId, c.date, c.projectId)).sort((a, b) => b.date.localeCompare(a.date))
  const name = (id: string) => d.employees.find(e => e.id === id)?.name ?? id
  const months = [t.slice(0, 7), prevMonth(t.slice(0, 7))]
  const locked = d.payrolls.some(r => r.month === month && r.status !== 'Draft')

  return (
    <div>
      <PageHeader title="Check-in" subtitle={<span className="muted">Staff clock in and out on the warehouse device, the mobile app on site, or here by hand. Each day is measured against their shift: late arrivals, hours and overtime. Update attendance to send the month to payroll, and turn site hours into timesheet entries.</span>} />
      <div className="kpis kpis-4">
        <Kpi icon={<LogIn size={18} />} label="In now" value={String(inNow.length)} sub={`of ${staff.length} staff`} tone="green" testid="chk-in-now" />
        <Kpi icon={<Clock size={18} />} label="Late this month" value={String(sums.reduce((s, x) => s + x.m.late, 0))} sub={`more than ${10} minutes after the shift starts`} tone="amber" />
        <Kpi icon={<Timer size={18} />} label="Overtime this month" value={`${sums.reduce((s, x) => s + x.m.otHours, 0).toFixed(1)} h`} sub="paid at 1.25× in payroll" />
        <Kpi icon={<AlarmClock size={18} />} label="Site hours to log" value={`${site.reduce((s, c) => s + dayFacts(d, c).hours, 0).toFixed(1)} h`} sub={`${site.length} days on projects`} />
      </div>

      <Section title={`Today, ${fmtDate(t)}`} actions={canEdit ? <label className="tf"><span>Recorded by</span><select value={src} onChange={e => setSrc(e.target.value as Checkin['source'])}>{CHECKIN_SOURCES.map(s => <option key={s} value={s}>{s === 'Manual' ? 'HR, by hand' : s}</option>)}</select></label> : undefined}>
        <div data-testid="chk-today"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'dept', label: 'Department' }, { key: 'shift', label: 'Shift' },
          { key: 'in', label: 'In' }, { key: 'out', label: 'Out' }, { key: 'hours', label: 'Hours', type: 'num' },
          { key: 'status', label: 'Status', render: r => <Badge tone={r.status === 'Late' ? 'amber' : r.status === 'In' ? 'green' : r.status === 'Out' ? 'neutral' : r.status === 'On leave' ? 'blue' : 'red'}>{String(r.status)}</Badge> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => canEdit && r.status !== 'On leave' && r.status !== 'Out' ? <span className="rem-acts">
            <input value={time[String(r._id)] ?? nowHHMM()} onChange={e => setTime({ ...time, [String(r._id)]: e.target.value })} aria-label={`Time for ${r.name}`} style={{ width: 70 }} data-testid={`chk-time-${r._id}`} />
            {!r.cid ? <Btn size="sm" variant="primary" disabled={busy} onClick={() => act(dd => { checkIn(dd, { empId: String(r._id), time: time[String(r._id)] ?? nowHHMM(), source: src }, user.id) }, `${r.name} checked in.`)} data-testid={`chk-in-${r._id}`}>Check in</Btn>
              : <Btn size="sm" disabled={busy} onClick={() => act(dd => { const f = checkOut(dd, String(r.cid), time[String(r._id)] ?? nowHHMM(), user.id); return f }, `${r.name} checked out.`)} data-testid={`chk-out-${r._id}`}>Check out</Btn>}
          </span> : null },
        ]} rows={staff.map(e => {
          const c = todays(e.id); const f = c ? dayFacts(d, c) : null; const sh = shiftFor(d, e.id, t)
          const status = onLeave(d, e.id, t) ? 'On leave' : !c ? 'Not in' : c.out ? 'Out' : f!.late ? 'Late' : 'In'
          return { _id: e.id, name: e.name, dept: e.department, shift: `${sh.name} ${sh.start}–${sh.end}`, in: c?.in ?? '', out: c?.out ?? '', hours: f && c?.out ? f.hours : '', status, cid: c?.id ?? '' }
        })} /></div>
      </Section>

      <Section title="Month from check-ins" actions={<span className="rem-acts">
        <select value={month} onChange={e => setMonth(e.target.value)} aria-label={tAttr('Month')} data-testid="chk-month">{months.map(m => <option key={m} value={m}>{m}</option>)}</select>
        {canEdit && !locked && sums.length > 0 && <Btn variant="primary" disabled={busy} onClick={() => { let n = 0; act(dd => { n = syncAttendance(dd, month, user.id) }, () => `Attendance updated for ${n} people. Payroll for ${month} will use it.`) }} data-testid="chk-sync">Update attendance for payroll</Btn>}
        {locked && <Badge tone="green">Payroll approved: locked</Badge>}
      </span>}>
        <div data-testid="chk-month-list"><DataTable compact cols={[
          { key: 'name', label: 'Employee' }, { key: 'work', label: 'Working days so far', type: 'num' }, { key: 'present', label: 'Checked in', type: 'num' },
          { key: 'absent', label: 'Absent', type: 'num' }, { key: 'leave', label: 'On leave', type: 'num' }, { key: 'late', label: 'Late', type: 'num' }, { key: 'ot', label: 'Overtime h', type: 'num' },
          { key: 'att', label: 'In attendance', render: r => r.synced ? <span className="small">{String(r.att)}</span> : <span className="muted small">Not updated yet</span> },
        ]} rows={sums.map(x => ({ _id: x.e.id, name: x.e.name, work: x.m.workDays, present: x.m.present, absent: x.m.absent, leave: x.m.leave, late: x.m.late, ot: x.m.otHours, synced: !!x.att, att: x.att ? `${x.att.absent} absent · ${x.att.late} late · ${x.att.otHours} h OT` : '' }))} empty="Nobody checked in this month." /></div>
      </Section>

      <Section title="Site hours to put on timesheets">
        <div data-testid="chk-site"><DataTable compact cols={[
          { key: 'date', label: 'Date', type: 'date' }, { key: 'name', label: 'Employee' }, { key: 'proj', label: 'Project' }, { key: 'span', label: 'In – out' }, { key: 'hours', label: 'Hours', type: 'num', total: true },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => canEdit ? <Btn size="sm" disabled={busy} onClick={() => act(dd => { toTimesheet(dd, String(r._id), user.id) }, 'Added to the timesheet as billable hours.')} data-testid={`chk-ts-${r._id}`}>Add to timesheet</Btn> : null },
        ]} rows={site.map(c => ({ _id: c.id, date: c.date, name: name(c.empId), proj: (d.projects ?? []).find(p => p.id === c.projectId)?.no ?? '', span: `${c.in} – ${c.out}`, hours: dayFacts(d, c).hours }))} empty="No site hours waiting. Check-ins made on a project appear here once checked out." /></div>
      </Section>
    </div>
  )
}
