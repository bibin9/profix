import { DocNotes } from '../components/DocNotes'
import { ProgressStrip, payrollSteps } from './ProgressPanel'
import { LeavePanel } from './LeaveForm'
import type { DraftEdit } from '../lib/server'
import { t as tx, tf } from '../lib/i18n'
import { useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { CustomFieldsSection } from '../components/Customize'
import { printView } from '../lib/printDoc'
import { payslipView } from '../lib/officePaper'
import { Download, Printer, CheckCircle2, Send, RefreshCw } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Section, KV, StatusBadge, Field, AsideBlock, AsideRow, Badge } from '../components/ui'
import { Btn, Postings, Actions } from './common'
import { gratuity, fixedPay, requestLeave, approvePayroll, payPayroll, recalcPayroll, runTotals, sifFile, docAlerts, workingDays } from '../lib/hr'
import { ACC, monthName } from '../lib/accounting'
import { downloadText, fmtAED, fmtNum, fmtDate, today, addDays, daysBetween } from '../lib/util'
import type { LeaveType } from '../lib/types'
import { RecordDetails } from '../components/RecordDetails'
import { History } from '../components/Approvals'

export function EmployeeView({ id }: { id: string }) {
  const { idx, openDrawer } = useApp()
  const e = idx.data.employees.find(x => x.id === id)
  if (!e) return <Drawer title="Employee not found"><p>This employee no longer exists.</p></Drawer>
  const g = gratuity(e, today())
  const docs = [['Residence visa', e.visaExpiry], ['Emirates ID', e.eidExpiry], ['Passport', e.passportExpiry]] as const
  const leaves = idx.data.leaves.filter(l => l.empId === e.id).slice().reverse()
  const slips = idx.data.payrolls.filter(r => r.status !== 'Draft' && r.lines.some(l => l.empId === e.id)).sort((a, b) => b.month.localeCompare(a.month))
  return (
    <Drawer wide title={<>{e.name} <Badge tone="navy">{e.no}</Badge></>} subtitle={<>{e.designation} · {e.department} · {idx.branches.get(e.branchId)?.name}</>}
      aside={<>
        <AsideBlock title="Monthly pay"><AsideRow label="Basic">{fmtAED(e.basic)}</AsideRow><AsideRow label="Housing">{fmtAED(e.housing)}</AsideRow><AsideRow label="Transport">{fmtAED(e.transport)}</AsideRow><AsideRow label="Other">{fmtAED(e.other)}</AsideRow><AsideRow label="Total">{fmtAED(fixedPay(e))}</AsideRow></AsideBlock>
        <AsideBlock title="End of service (estimate)"><AsideRow label="Service">{g.years.toFixed(1)} years</AsideRow><AsideRow label="Gratuity days">{g.days}</AsideRow><AsideRow label="Amount today">{fmtAED(g.amount)}</AsideRow></AsideBlock>
        <AsideBlock title="WPS salary account">{e.payMethod === 'card' ? <><AsideRow label="Paid to">Payroll card</AsideRow><AsideRow label="Card">••••{e.cardNo?.slice(-4)}</AsideRow></> : <><AsideRow label="Bank">{e.bank}</AsideRow><AsideRow label="IBAN">{e.iban}</AsideRow></>}<AsideRow label="Personal ID">{e.laborCardNo}</AsideRow><AsideRow label="Visa">{e.visaType ?? 'Employment'}</AsideRow></AsideBlock>
      </>}
      footer={<Actions><Btn perm={['hr', 'create']} onClick={() => openDrawer({ kind: 'leave-new', empId: e.id })}>Request leave</Btn></Actions>}>
      <KV items={[['Nationality', e.nationality], ['Joined', fmtDate(e.joinDate)], ['Email', e.email], ['Phone', e.phone], ['Annual leave left', tf('{n} days', { n: e.leaveBalance })], ['Salary advance outstanding', fmtAED(e.advance)]]} />
      <Section title="Documents">
        <div className="doc-chips">{docs.map(([n, d]) => { const days = daysBetween(today(), d); return (
          <div key={n} className={`doc-chip ${days < 0 ? 'expired' : days < 30 ? 'urgent' : days < 60 ? 'soon' : 'ok'}`}><b>{n}</b><span>{fmtDate(d)}</span><small>{days < 0 ? `Expired ${-days} days ago` : `${days} days left`}</small></div>) })}</div>
      </Section>
      <Section title="Leave history">{leaves.length ? <table className="dt"><thead><tr><th>{tx('Request')}</th><th>{tx('Type')}</th><th>{tx('Dates')}</th><th className="num">{tx('Days')}</th><th>{tx('Status')}</th></tr></thead><tbody>{leaves.map(l => <tr key={l.id}><td>{l.no}</td><td>{l.type}</td><td>{fmtDate(l.from)} – {fmtDate(l.to)}</td><td className="num">{l.days}</td><td><StatusBadge status={l.status} /></td></tr>)}</tbody></table> : <p className="muted">No leave taken yet.</p>}</Section>
      <Section title="Payslips">{slips.length ? slips.map(r => { const l = r.lines.find(x => x.empId === e.id)!; return (
        <div key={r.id} className="wh-row"><span><b>{monthName(r.month)}</b> <span className="muted small">{r.no}</span></span><span>{fmtAED(l.net)} <button className="link small" onClick={() => openDrawer({ kind: 'payslip', runId: r.id, empId: e.id })} data-testid={`slip-${r.month}`}>{tx('View payslip')}</button></span></div>) }) : <p className="muted">No approved payroll yet.</p>}</Section>
      <CustomFieldsSection doctype="employee" id={e.id} perm={['hr', 'create']} />
    </Drawer>
  )
}

export function LeaveNew({ empId, draft }: { empId?: string; draft?: DraftEdit }) {
  const { server } = useApp()
  return server ? <LeavePanel empId={empId} draft={draft} /> : <DemoLeaveNew empId={empId} />
}
function DemoLeaveNew({ empId }: { empId?: string }) {
  const { idx, act, closeDrawer } = useApp()
  const [emp, setEmp] = useState(empId ?? idx.data.employees[0]?.id ?? '')
  const [type, setType] = useState<LeaveType>('Annual')
  const [from, setFrom] = useState(addDays(today(), 7))
  const [to, setTo] = useState(addDays(today(), 10))
  const [note, setNote] = useState('')
  const e = idx.data.employees.find(x => x.id === emp)
  const days = from && to && to >= from ? workingDays(from, to) : 0
  return (
    <Drawer title="New leave request" subtitle="Working days are Monday to Friday." footer={<Actions><Btn perm={['hr', 'create']} variant="primary" onClick={() => { if (act(d => { requestLeave(d, { empId: emp, type, from, to, note }) }, 'Leave request saved. Approve it under HR › Leave.')) closeDrawer() }} data-testid="leave-save">Submit request</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Employee" wide><select value={emp} onChange={e => setEmp(e.target.value)} data-testid="leave-emp">{idx.data.employees.filter(x => x.status !== 'Left').map(x => <option key={x.id} value={x.id}>{x.name} · {x.designation}</option>)}</select></Field>
        <Field label="Leave type"><select value={type} onChange={e => setType(e.target.value as LeaveType)}><option>Annual</option><option>Sick</option><option>Unpaid</option></select></Field>
        <Field label="Balance"><input readOnly value={`${e?.leaveBalance ?? 0} days annual leave`} /></Field>
        <Field label="From"><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="leave-from" /></Field>
        <Field label="To"><input type="date" value={to} onChange={e => setTo(e.target.value)} data-testid="leave-to" /></Field>
        <Field label="Note" wide hint={`${days} working day${days === 1 ? '' : 's'}`}><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      </div>
    </Drawer>
  )
}

export function PayrollView({ id }: { id: string }) {
  const { idx, act, openDrawer, can } = useApp()
  const r = idx.data.payrolls.find(x => x.id === id)
  const [bank, setBank] = useState<string>(ACC.bank)
  if (!r) return <Drawer title="Payroll not found"><p>Run payroll from HR › Payroll.</p></Drawer>
  const t = runTotals(r)
  const emp = new Map(idx.data.employees.map(e => [e.id, e]))
  const expiring = docAlerts(idx.data, today(), 0).filter(a => r.lines.some(l => l.empId === a.emp.id))
  return (
    <Drawer wide title={<>{r.no} · {monthName(r.month)} <StatusBadge status={r.status === 'Approved' ? 'Confirmed' : r.status} /></>} 
      head={<ProgressStrip items={[['Prepared', fmtDate(r.created)], ['Approved', r.approvedOn ? fmtDate(r.approvedOn) : tx('Not yet')], ['Paid via WPS', r.paidOn ? fmtDate(r.paidOn) : tx('Not yet')], ['Employees', r.lines.length], ['Net pay', fmtAED(t.net)]]} bar={[{ label: 'Prepared', sub: fmtDate(r.created), state: 'done' }, { label: 'Approved', sub: r.approvedOn ? fmtDate(r.approvedOn) : 'Finance', state: r.status === 'Draft' ? 'current' : 'done' }, { label: 'Paid via WPS', sub: r.paidOn ? fmtDate(r.paidOn) : 'Salary transfer', state: r.status === 'Paid' ? 'done' : r.status === 'Approved' ? 'current' : 'todo' }]} steps={payrollSteps(r, fmtDate(r.created))} testid="payroll-progress" />}
      aside={<AsideBlock title="Totals"><AsideRow label="Gross pay">{fmtAED(t.gross)}</AsideRow><AsideRow label="Overtime">{fmtAED(t.overtime)}</AsideRow>{t.commission > 0 && <AsideRow label="Sales commission">{fmtAED(t.commission)}</AsideRow>}<AsideRow label="Deductions">{fmtAED(t.deductions)}</AsideRow><AsideRow label="Net pay">{fmtAED(t.net)}</AsideRow><AsideRow label="Gratuity accrued">{fmtAED(t.gratuity)}</AsideRow></AsideBlock>}
      footer={<Actions>
        {r.status === 'Draft' && <Btn perm={['hr', 'create']} icon={<RefreshCw size={15} />} onClick={() => act(d => recalcPayroll(d, r.id), 'Payroll recalculated from attendance and leave.')}>Recalculate</Btn>}
        {r.status === 'Draft' && <Btn perm={['finance', 'post']} variant="primary" icon={<CheckCircle2 size={16} />} onClick={() => act(d => approvePayroll(d, r.id), 'Payroll approved and the payroll journal posted.')} data-testid="payroll-approve">Approve and post journal</Btn>}
        {r.status === 'Approved' && <><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)} aria-label="Pay from">{idx.data.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect>
          <Btn perm={['finance', 'post']} variant="primary" icon={<Send size={15} />} onClick={() => act(d => payPayroll(d, r.id, bank), 'Salaries paid. WPS transfer recorded.')} data-testid="payroll-pay">Pay salaries</Btn></>}
        <Btn icon={<Download size={15} />} perm={['hr', 'export']} onClick={() => downloadText(`WPS-${r.month}-${r.no}.sif`, sifFile(idx.data, r), 'text/plain;charset=utf-8')} data-testid="payroll-sif">WPS SIF file</Btn>
        {!can('finance', 'post') && r.status === 'Draft' && <span className="muted small">Waiting for Finance to approve.</span>}
      </Actions>}>
      {expiring.length > 0 && <div className="callout warn"><b>{expiring.length} employee document{expiring.length === 1 ? '' : 's'} expired.</b> WPS transfers can be rejected for expired labour cards. Check HR › Visas & Documents.</div>}
      <div className="table-wrap"><table className="dt" data-testid="payroll-lines">
        <thead><tr><th>{tx('Employee')}</th><th className="num">{tx('Basic')}</th><th className="num">{tx('Allowances')}</th><th className="num">{tx('Overtime')}</th>{t.commission > 0 && <th className="num">{tx('Commission')}</th>}<th className="num">{tx('Unpaid')}</th><th className="num">{tx('Deductions')}</th><th className="num">{tx('Net pay (AED)')}</th><th /></tr></thead>
        <tbody>{r.lines.map(l => <tr key={l.empId}><td>{emp.get(l.empId)?.name}</td><td className="num">{fmtNum(l.basic)}</td><td className="num">{fmtNum(l.housing + l.transport + l.other)}</td><td className="num">{l.overtime ? fmtNum(l.overtime) : ''}</td>{t.commission > 0 && <td className="num" data-testid={`payroll-comm-${l.empId}`}>{l.commission ? fmtNum(l.commission) : ''}</td>}
          <td className="num">{l.unpaidDays || ''}</td><td className="num">{l.absenceDeduction + l.advanceDeduction ? fmtNum(l.absenceDeduction + l.advanceDeduction) : ''}</td><td className="num"><b>{fmtNum(l.net)}</b></td>
          <td><button className="link small" onClick={() => openDrawer({ kind: 'payslip', runId: r.id, empId: l.empId })}>{tx('Payslip')}</button></td></tr>)}</tbody>
        <tfoot><tr><td>Total ({r.lines.length})</td><td className="num">{fmtNum(r.lines.reduce((s, l) => s + l.basic, 0))}</td><td className="num">{fmtNum(r.lines.reduce((s, l) => s + l.housing + l.transport + l.other, 0))}</td><td className="num">{fmtNum(t.overtime)}</td>{t.commission > 0 && <td className="num">{fmtNum(t.commission)}</td>}<td /><td className="num">{fmtNum(t.deductions)}</td><td className="num">{fmtNum(t.net)}</td><td /></tr></tfoot>
      </table></div>
      {/* 17 Dec: its system information too, as on every document */}
      <DocNotes kind="payroll_run" id={r.id} />
      <RecordDetails ledger={r.status !== 'Draft'}>{r.status !== 'Draft' && <Section title="Finance posting"><Postings sourceId={r.id} /></Section>}<History docId={r.id} kind="payroll_run" /></RecordDetails>
    </Drawer>
  )
}

export function Payslip({ runId, empId }: { runId: string; empId: string }) {
  const { idx, data } = useApp()
  const r = idx.data.payrolls.find(x => x.id === runId)
  const l = r?.lines.find(x => x.empId === empId)
  const e = idx.data.employees.find(x => x.id === empId)
  if (!r || !l || !e) return <Drawer title="Payslip not found"><p>Not available.</p></Drawer>
  const earn: [string, number][] = [['Basic salary', l.basic], ['Housing allowance', l.housing], ['Transport allowance', l.transport], ['Other allowance', l.other], ['Overtime', l.overtime], ...(l.commission ? [['Sales commission', l.commission] as [string, number]] : [])]
  const ded: [string, number][] = [[`Unpaid absence (${l.unpaidDays} days)`, l.absenceDeduction], ['Salary advance recovery', l.advanceDeduction]]
  return (
    <Drawer title={`Payslip · ${monthName(r.month)}`} subtitle={`${e.name} · ${e.no}`} footer={<Actions><Btn icon={<Printer size={16} />} onClick={() => printView(idx.data, payslipView(r, l, monthName(r.month)))} data-testid="payslip-print">Print payslip</Btn></Actions>}>
      <div className="payslip" data-testid="payslip">
        <div className="ps-head"><div><b>{data.company.legalName}</b><small>{data.company.address}</small></div><div className="ps-title">PAYSLIP<small>{monthName(r.month)}</small></div></div>
        <div className="ps-grid"><span>Employee</span><b>{e.name}</b><span>Designation</span><b>{e.designation}</b><span>Employee no.</span><b>{e.no}</b><span>Bank / IBAN</span><b>{e.bank} · {e.iban}</b></div>
        <div className="ps-cols">
          <table><thead><tr><th>{tx('Earnings')}</th><th className="num">{tx('AED')}</th></tr></thead><tbody>{earn.filter(([, v]) => v).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{fmtAED(v).replace('AED ', '')}</td></tr>)}</tbody></table>
          <table><thead><tr><th>{tx('Deductions')}</th><th className="num">{tx('AED')}</th></tr></thead><tbody>{ded.filter(([, v]) => v).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{fmtAED(v).replace('AED ', '')}</td></tr>)}{!ded.some(([, v]) => v) && <tr><td className="muted">None</td><td /></tr>}</tbody></table>
        </div>
        <div className="ps-net"><span>Net pay</span><b data-testid="payslip-net">{fmtAED(l.net)}</b></div>
        <p className="muted small">Paid by WPS salary transfer{r.paidOn ? ` on ${fmtDate(r.paidOn)}` : ''}. Annual leave balance: {e.leaveBalance} days. Demo payslip.</p>
      </div>
    </Drawer>
  )
}
