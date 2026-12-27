import { t as tr, tCount, tf, tAttr } from '../lib/i18n'
import { useState } from 'react'
import { Plus, Users, Wallet, IdCard, CalendarDays, Check, X, Play, AlertTriangle, FileUp } from 'lucide-react'
import { openImport } from './DataImport'
import { useApp } from '../lib/store'
import { DataTable, type Row, type Sort } from '../components/DataTable'
import { Btn, PageHeader, Section, StatusBadge, Badge, EmptyState } from '../components/ui'
import { DensityToggle, InlineNumber } from '../components/TableBits'
import { Kpi } from '../components/Kpi'
import { docAlerts, fixedPay, gratuity, monthOf, monthEnd, attendanceFor, setAttendance, decideLeave, createPayroll, runTotals, onLeave, prevMonth, workingDays, monthStart, leaveDaysIn } from '../lib/hr'
import { monthName } from '../lib/accounting'
import { countryOf } from '../lib/country'
import { fmtAED, fmtAEDShort, fmtDate, today, cx } from '../lib/util'
import { DemoScope } from './Finance'
import { FinalSettlement, SalaryAccounts, MissionVisas } from './Workforce'

const HRNote = () => <DemoScope>Demo scope: UAE-style payroll, leave and gratuity rules are simplified for illustration. Check current MOHRE rules and your WPS agent's file format before real use.</DemoScope>

export function Employees() {
  const { idx, openDrawer, navigate, can } = useApp()
  const t = today()
  const [dept, setDept] = useState('All')
  const [sort, setSort] = useState<Sort>(null)
  const [q, setQ] = useState('')
  const emps = idx.data.employees.filter(e => e.status !== 'Left')
  const depts = ['All', ...new Set(emps.map(e => e.department))]
  const alerts = docAlerts(idx.data, t, 60)
  const rows: Row[] = emps.filter(e => (dept === 'All' || e.department === dept) && (!q || `${e.name} ${e.no} ${e.designation}`.toLowerCase().includes(q.toLowerCase())))
    .map(e => {
      const a = alerts.filter(x => x.emp.id === e.id)
      return { _id: e.id, no: e.no, name: e.name, designation: e.designation, department: e.department, branch: idx.branches.get(e.branchId)?.name, nationality: e.nationality, joinDate: e.joinDate, pay: fixedPay(e),
        status: onLeave(idx.data, e.id, t) ? 'On leave' : 'Active', docs: a.length ? `${a[0].doc} ${a[0].days < 0 ? 'expired' : `in ${a[0].days}d`}` : '' }
    })
  const payroll = emps.reduce((s, e) => s + fixedPay(e), 0)
  return (
    <div>
      <PageHeader title="Employees" subtitle={<span className="muted">{tf('{n} people across {b} branches.', { n: emps.length, b: new Set(emps.map(e => e.branchId)).size })}</span>}
        actions={<>{can('settings', 'view') && <Btn perm={['hr', 'create']} icon={<FileUp size={16} />} onClick={() => openImport(navigate, 'employees')} data-testid="emp-import">Import employees</Btn>}
          <Btn perm={['hr', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'leave-new' })}>New leave request</Btn></>} />
      <div className="kpis kpis-4">
        <Kpi testid="hr-headcount" label="Headcount" value={String(emps.length)} sub={`${emps.filter(e => e.joinDate > monthStart(monthOf(t))).length} joined this month`} icon={<Users size={18} />} onClick={() => setDept('All')} />
        <Kpi testid="hr-payroll" label="Monthly payroll" value={fmtAEDShort(payroll)} sub="Basic plus allowances" tone="blue" icon={<Wallet size={18} />} onClick={() => openDrawer({ kind: 'payroll', id: idx.data.payrolls.at(-1)?.id ?? '' })} />
        <Kpi testid="hr-docs" label="Documents expiring" value={String(alerts.length)} sub="Visa, Emirates ID or passport within 60 days" tone={alerts.some(a => a.days < 15) ? 'red' : 'amber'} icon={<IdCard size={18} />} onClick={() => {}} />
        <Kpi testid="hr-leave" label="On leave today" value={String(emps.filter(e => onLeave(idx.data, e.id, t)).length)} sub={`${idx.data.leaves.filter(l => l.status === 'Requested').length} requests waiting`} tone="navy" icon={<CalendarDays size={18} />} onClick={() => {}} />
      </div>
      <div className="toolbar slim">
        <label className="list-search"><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Find by name, number or role…')} aria-label={tAttr('Filter employees')} /></label>
        <div className="seg" role="tablist">{depts.map(d => <button key={d} role="tab" aria-selected={dept === d} className={dept === d ? 'on' : ''} onClick={() => setDept(d)}>{d}</button>)}</div>
        <span className="chips-count">{tCount(rows.length, 'person', 'people')}</span><DensityToggle />
      </div>
      <div className="card table-card"><DataTable rows={rows} sort={sort} onSort={setSort} onRowClick={r => openDrawer({ kind: 'employee', id: r._id })} rowName={r => r.name}
        cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Name', render: r => <span data-rec={`employee:${r._id}`}>{String(r.name)}</span> }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' }, { key: 'branch', label: 'Branch' }, { key: 'nationality', label: 'Nationality' },
          { key: 'joinDate', label: 'Joined', type: 'date' }, { key: 'pay', label: 'Monthly pay', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> },
          { key: 'docs', label: 'Documents', render: r => r.docs ? <Badge tone="amber">{r.docs}</Badge> : <span className="muted">OK</span> }]} /></div>
      <HRNote />
    </div>
  )
}

export function Documents() {
  const { idx, openDrawer } = useApp()
  const t = today()
  const [within, setWithin] = useState(90)
  const list = docAlerts(idx.data, t, within)
  const rows: Row[] = list.map((a, i) => ({ _id: a.emp.id + i, emp: a.emp.id, name: a.emp.name, no: a.emp.no, doc: a.doc, date: a.date, days: a.days, branch: idx.branches.get(a.emp.branchId)?.name, nationality: a.emp.nationality }))
  return (
    <div>
      <PageHeader title="Visas & Documents" subtitle={<span className="muted">Residence visas, Emirates IDs and passports that expire soon. Start renewals at least 30 days ahead.</span>} />
      <div className="toolbar slim"><div className="seg" role="tablist">{[30, 60, 90, 180].map(n => <button key={n} role="tab" aria-selected={within === n} className={within === n ? 'on' : ''} onClick={() => setWithin(n)}>Within {n} days</button>)}</div><span className="chips-count">{tCount(rows.length, 'document', 'documents')}</span></div>
      <div className="doc-alerts" data-testid="doc-alerts">
        {rows.slice(0, 4).map(r => (
          <button key={r._id} className={cx('doc-alert', r.days < 0 ? 'expired' : r.days < 15 ? 'urgent' : 'soon')} onClick={() => openDrawer({ kind: 'employee', id: r.emp })}>
            <AlertTriangle size={18} /><span><b>{r.name}</b><small>{r.doc} {r.days < 0 ? `expired ${-r.days} days ago` : `expires in ${r.days} days`} · {fmtDate(r.date)}</small></span>
          </button>
        ))}
      </div>
      <div className="card table-card"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'employee', id: r.emp })}
        highlight={r => r.days < 15}
        cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'doc', label: 'Document' }, { key: 'date', label: 'Expires', type: 'date' },
          { key: 'days', label: 'Days left', type: 'num', render: r => <b className={r.days < 15 ? 'neg' : ''}>{r.days < 0 ? `Expired (${-r.days})` : r.days}</b> }, { key: 'nationality', label: 'Nationality' }, { key: 'branch', label: 'Branch' }]} /></div>
      <MissionVisas />
    </div>
  )
}

export function AttendancePage() {
  const { idx, act, can } = useApp()
  const cur = monthOf(today())
  const months = [cur, prevMonth(cur), prevMonth(prevMonth(cur)), prevMonth(prevMonth(prevMonth(cur)))]
  const [month, setMonth] = useState(cur)
  const locked = idx.data.payrolls.some(r => r.month === month && r.status !== 'Draft')
  const editable = can('hr', 'create') && !locked
  const rows: Row[] = idx.data.employees.filter(e => e.status !== 'Left' && e.joinDate <= monthEnd(month)).map(e => {
    const a = attendanceFor(idx.data, e.id, month)
    const wd = a?.workDays ?? workingDays(monthStart(month), monthEnd(month))
    const leave = leaveDaysIn(idx.data, e.id, month), absent = a?.absent ?? 0
    return { _id: e.id, name: e.name, department: e.department, workDays: wd, present: Math.max(0, wd - absent - leave), leave, absent, late: a?.late ?? 0, otHours: a?.otHours ?? 0 }
  })
  const save = (empId: string, field: 'absent' | 'late' | 'otHours') => (v: number) => act(d => setAttendance(d, empId, month, { [field]: v }), 'Attendance updated.')
  return (
    <div>
      <PageHeader title="Attendance" subtitle={<span className="muted">Monthly summary per employee. Unpaid absences and overtime flow into payroll. Double-click a number to change it.</span>} />
      <div className="toolbar slim"><label className="tf"><span>Month</span><select value={month} onChange={e => setMonth(e.target.value)} data-testid="att-month">{months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>
        {locked && <Badge tone="green">Payroll approved: locked</Badge>}<span className="chips-count">{tCount(rows.length, 'employee', 'employees')}</span><DensityToggle /></div>
      <div className="card table-card"><DataTable rows={rows}
        cols={[{ key: 'name', label: 'Employee' }, { key: 'department', label: 'Department' }, { key: 'workDays', label: 'Working days', type: 'num' }, { key: 'present', label: 'Present', type: 'num', total: true },
          { key: 'leave', label: 'On leave', type: 'num', total: true },
          { key: 'absent', label: 'Unpaid absence', type: 'num', total: true, render: r => <InlineNumber value={r.absent} disabled={!editable} label={`Unpaid absence for ${r.name}`} onSave={save(r._id, 'absent')} testid={`att-absent-${r._id}`} /> },
          { key: 'late', label: 'Late arrivals', type: 'num', render: r => <InlineNumber value={r.late} disabled={!editable} label={`Late arrivals for ${r.name}`} onSave={save(r._id, 'late')} /> },
          { key: 'otHours', label: 'Overtime hours', type: 'num', total: true, render: r => <InlineNumber value={r.otHours} disabled={!editable} label={`Overtime for ${r.name}`} onSave={save(r._id, 'otHours')} testid={`att-ot-${r._id}`} /> }]} /></div>
    </div>
  )
}

export function LeavePage() {
  const { idx, act, openDrawer, can } = useApp()
  const [tab, setTab] = useState('Requested')
  const rows: Row[] = idx.data.leaves.filter(l => tab === 'All' || l.status === tab).map(l => {
    const e = idx.data.employees.find(x => x.id === l.empId)
    return { _id: l.id, no: l.no, name: e?.name, type: l.type, from: l.from, to: l.to, days: l.days, balance: e?.leaveBalance, status: l.status, note: l.note }
  }).reverse()
  const canDecide = can('hr', 'create')
  return (
    <div>
      <PageHeader title="Leave" subtitle={<span className="muted">Requests, approvals and annual leave balances (30 days a year). Unpaid leave is deducted in payroll.</span>}
        actions={<Btn perm={['hr', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'leave-new' })} data-testid="leave-new">New leave request</Btn>} />
      <div className="toolbar slim"><div className="seg" role="tablist">{['Requested', 'Approved', 'Rejected', 'All'].map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => setTab(o)}>{o}{o === 'Requested' ? ` (${idx.data.leaves.filter(l => l.status === 'Requested').length})` : ''}</button>)}</div><span className="chips-count">{tCount(rows.length, 'request', 'requests')}</span></div>
      <div className="card table-card"><DataTable rows={rows}
        cols={[{ key: 'no', label: 'Request' }, { key: 'name', label: 'Employee' }, { key: 'type', label: 'Type' }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }, { key: 'days', label: 'Working days', type: 'num' },
          { key: 'balance', label: 'Annual balance', type: 'num' }, { key: 'note', label: 'Note' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status} /> },
          { key: 'act', label: '', noSort: true, render: r => r.status === 'Requested' && canDecide ? <span className="row-btns">
            <button className="btn btn-sm btn-primary" onClick={() => act(d => decideLeave(d, r._id, true), `${r.no} approved.`)} data-testid={`approve-${r.no}`}><Check size={14} /> Approve</button>
            <button className="btn btn-sm btn-ghost" onClick={() => act(d => decideLeave(d, r._id, false), `${r.no} rejected.`)}><X size={14} /> Reject</button></span> : null }]} /></div>
      <HRNote />
    </div>
  )
}

export function PayrollPage() {
  const { idx, act, openDrawer, can } = useApp()
  const cur = monthOf(today())
  const runs = [...idx.data.payrolls].sort((a, b) => b.month.localeCompare(a.month))
  const next = runs.some(r => r.month === cur) ? null : cur
  const rows: Row[] = runs.map(r => { const tt = runTotals(r); return { _id: r.id, no: r.no, month: monthName(r.month), people: r.lines.length, gross: tt.gross, deductions: tt.deductions, net: tt.net, gratuity: tt.gratuity, status: r.status, paidOn: r.paidOn ?? '' } })
  return (
    <div>
      <PageHeader title="Payroll" subtitle={<span className="muted">HR prepares the monthly run; Finance approves (posts the payroll journal) and pays through WPS.</span>}
        actions={next && <Btn perm={['hr', 'create']} variant="primary" icon={<Play size={16} />} data-testid="run-payroll"
          onClick={() => { let id = ''; if (act(d => { id = createPayroll(d, next).id }, `Payroll for ${monthName(next)} prepared as a draft.`)) openDrawer({ kind: 'payroll', id }) }}>Run payroll for {monthName(next)}</Btn>} />
      {next && <div className="callout" data-testid="payroll-due"><CalendarDays size={18} /> Payroll for <b>{monthName(next)}</b> has not been run yet. Salaries are due by the end of the month under WPS.</div>}
      <div className="card table-card"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'payroll', id: r._id })} rowName={r => r.no}
        empty={<EmptyState art="payroll" title="No payroll yet">{tr('Run the first month from the button above. Finance then approves it and pays salaries through WPS.')}</EmptyState>}
        cols={[{ key: 'no', label: 'Run' }, { key: 'month', label: 'Month' }, { key: 'people', label: 'Employees', type: 'num' }, { key: 'gross', label: 'Gross pay', type: 'aed', total: true }, { key: 'deductions', label: 'Deductions', type: 'aed', total: true },
          { key: 'net', label: 'Net pay', type: 'aed', total: true }, { key: 'gratuity', label: 'Gratuity accrued', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={r.status === 'Approved' ? 'Confirmed' : r.status === 'Paid' ? 'Paid' : 'Draft'} /> }, { key: 'paidOn', label: 'Paid on', type: 'date' }]} /></div>
      {!can('finance', 'post') && <p className="muted small">Your role can prepare payroll. Approval and payment need a Finance Manager or the Owner.</p>}
      <SalaryAccounts />
      <HRNote />
    </div>
  )
}

export function Gratuity() {
  const { idx, openDrawer } = useApp()
  const t = today()
  const rows: Row[] = idx.data.employees.filter(e => e.status !== 'Left').map(e => { const g = gratuity(e, t); return { _id: e.id, name: e.name, joinDate: e.joinDate, years: g.years, basic: e.basic, days: g.days, amount: g.amount } })
  const total = rows.reduce((s, r) => s + r.amount, 0)
  const provision = idx.data.payrolls.filter(r => r.status !== 'Draft').reduce((s, r) => s + runTotals(r).gratuity, 0)
  return (
    <div>
      <PageHeader title="End of Service" subtitle={<span className="muted">{countryOf(idx.data.company).payroll.eos?.rule ?? 'No statutory end-of-service benefit in this country.'}</span>} />
      <div className="mini-stats fin-stats"><div><small>Estimated liability today</small><b data-testid="eosb-total">{fmtAED(total)}</b></div><div><small>Provision booked through payroll</small><b>{fmtAED(provision)}</b></div><div><small>Gap to book</small><b>{fmtAED(total - provision)}</b></div></div>
      <div className="card table-card"><DataTable rows={rows} onRowClick={r => openDrawer({ kind: 'employee', id: r._id })}
        cols={[{ key: 'name', label: 'Employee' }, { key: 'joinDate', label: 'Joined', type: 'date' }, { key: 'years', label: 'Years of service', type: 'num' }, { key: 'basic', label: 'Basic salary', type: 'aed' }, { key: 'days', label: 'Gratuity days', type: 'num' }, { key: 'amount', label: 'Gratuity estimate', type: 'aed', total: true }]} /></div>
      <FinalSettlement />
      <HRNote />
    </div>
  )
}

export function HRSection({ title, children }: { title: string; children: React.ReactNode }) { return <Section title={title}>{children}</Section> }
