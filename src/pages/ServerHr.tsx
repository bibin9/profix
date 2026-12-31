import { inBrackets, useReading } from '../lib/useReading'
import { DocNotes } from '../components/DocNotes'
import { FormHelp } from '../components/FormHelp'
import { ProgressButton, payrollSteps } from '../drawers/ProgressPanel'
import { t as tr, tCount, tf, tAttr } from '../lib/i18n'
import { DateSlicer } from '../components/DateSlicer'
import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'
import { AlertTriangle, Banknote, CalendarDays, Check, Download, FileText, IdCard, Pencil, Plus, RefreshCw, Trash2, UserMinus, Users, Wallet, X } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  employeesOnServer, employeeOnServer, createEmployeeOnServer, updateEmployeeOnServer, advanceOnServer, settlementQuoteOnServer, settleOnServer,
  attendanceOnServer, setAttendanceOnServer, leavesOnServer, decideLeaveOnServer,
  payrollsOnServer, payrollOnServer, createPayrollOnServer, payrollStepOnServer, discardPayrollOnServer, payPayrollOnServer, gratuityOnServer, downloadSif, renewDocOnServer, missionVisasOnServer, startMissionOnServer, renewMissionOnServer,
  type SEmployeeRow, type SEmployeeDetail, type SEmployeeIn, type SSettlementQuote, type SAttendanceRow, type SLeave, type SPayrollRow, type SPayrollRun, type SGratuityRow, type SEmployees, type SEmpLogin, type SEmpSales, type SAgent, stopAccessOnServer,
} from '../lib/server'
import { ProcessBox } from '../components/ProcessBox'
import { DepartmentSelect } from '../components/DepartmentSelect'
import { AgentForm, AgentPopup, MatchPeople, PersonAccess, PersonJob } from './EmployeePerson'
import { countryOf } from '../lib/country'
import { DataTable, type Row } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, StatusBadge, EmptyState, FocusBox, Modal } from '../components/ui'
import { History } from '../components/Approvals'
import { addDays, cx, fmtAED, fmtAEDShort, fmtDate, today, fmtRange } from '../lib/util'
import { blankEmp, empDocsMissing, type DocName, type EmpForm } from '../lib/empform'
import { EmployeePopup, EmployeeSelect } from '../components/EmployeeSelect'
import { MasterSelect } from '../components/MasterSelect'
import { markCreated } from '../lib/masterSave'
import { CustomFieldsSection } from '../components/Customize'
import { RecordDetails } from '../components/RecordDetails'
import { LeaveForm } from '../drawers/LeaveForm'
import { useDraftTab } from '../drawers/PostingDraft'
import { useLoadOnce } from '../lib/useLoadOnce'

/* Functionality list item 7 on the server: employees and their documents, attendance, leave, payroll with the WPS
   salary file, gratuity and the final settlement. Each screen does its job in place (forms and details open as panels
   on the same page); every button shows only when the server lists it as the next step for this user. HR prepares;
   Finance approves and pays. UAE rules, simplified: check current MOHRE rules and the bank's WPS layout before real use. */

const n = (x: string | number | null | undefined) => Number(x ?? 0)
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const prevMonth = (m: string) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7) }
const lastMonths = (k: number) => { const out = [today().slice(0, 7)]; while (out.length < k) out.push(prevMonth(out[out.length - 1]!)); return out }
const useBanks = () => useApp().idx.data.accounts.filter(a => a.bank)
const HrNote = () => <p className="small muted">UAE rules, simplified: check current MOHRE rules and your bank's WPS file layout before real use.</p>
const docText = (d: { doc: string; days: number }) => `${d.doc} ${d.days < 0 ? `expired ${-d.days} days ago` : `in ${d.days} days`}`

/* ---------------- employees ---------------- */
const toIn = (f: EmpForm): SEmployeeIn => ({ ...f, managerId: f.managerId || null, lastDay: f.lastDay || null, costCentre: f.costCentre || null, housing: f.housing || '0', transport: f.transport || '0', other: f.other || '0', leaveBalance: Number(f.leaveBalance) || 0, visaExpiry: f.visaExpiry || null, eidExpiry: f.eidExpiry || null, passportExpiry: f.passportExpiry || null, userId: f.userId || null })

export function EmployeeForm({ initial, id, users, was, onAgent, onClose, onSaved, onAnother }: { initial: EmpForm; id?: string; users: { id: string; name: string }[]; onClose: () => void; onSaved: (id: string) => void
  /** the sign-in and sales setup they have now */ was?: { login: SEmpLogin | null; sales: SEmpSales | null }
  /** Employees page only: the type can be an outside agent, who has no pay, visa or sign-in */ onAgent?: (id: string) => void
  /** Round 7, Masters › Employees only: "Save and add another" saves, says so and opens a blank form again. */
  onAnother?: (id: string) => void }) {
  const { idx, busy, serverAct, branchesAllowed } = useApp()
  const [f, setF] = useState(initial)
  const [agent, setAgent] = useState(false)
  const set = (k: keyof EmpForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const branches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  // 26 Dec: the expiry dates are required. A UAE national has no visa, and a mission visa gets its dates when the mission starts
  const noDate = empDocsMissing(f)
  const held = !!noDate.length && !f.docsLater
  const [tried, setTried] = useState(false)
  const bad = (doc: DocName) => tried && held && noDate.includes(doc) ? 'input-bad' : undefined
  const save = (again = false) => held ? setTried(true) : void serverAct(() => id ? updateEmployeeOnServer(id, toIn(f)).then(() => ({ id, empNo: '' })) : createEmployeeOnServer(toIn(f)), r => id ? tf('{name} saved.', { name: f.name }) : tf('{name} added as {no}.', { name: f.name, no: r.empNo })).then(r => { if (!r) return; if (again && onAnother) { setF(initial); setTried(false); onAnother(r.id) } else onSaved(r.id) })
  return (
    <Section title={id ? `Edit ${initial.name}` : 'New employee'} actions={<><FormHelp title={id ? `Edit ${initial.name}` : 'New employee'} help="hr:employees#Add an employee" /><Btn onClick={onClose}>Cancel</Btn></>}>
      {onAgent && !id && !initial.userId && <div className="seg emp-type" role="tablist" aria-label={tAttr('Type')}>{[false, true].map(a => <button key={String(a)} type="button" role="tab" aria-selected={agent === a} className={agent === a ? 'on' : ''} onClick={() => setAgent(a)} data-testid={a ? 'emp-type-agent' : 'emp-type-staff'}>{tr(a ? 'External agent' : 'Employee')}</button>)}</div>}
      {agent && onAgent ? <AgentForm start={{ name: f.name, phone: f.phone }} onSaved={onAgent} /> : <div data-testid="emp-form">
        <div className="form-grid">
          <Field label="Full name (as on passport)" required><input value={f.name} onChange={set('name')} data-testid="emp-name" /></Field>
          <Field label="Nationality"><input value={f.nationality} onChange={set('nationality')} data-testid="emp-nationality" /></Field>
          <Field label="Department"><DepartmentSelect value={f.department} onChange={department => setF(x => ({ ...x, department }))} testid="emp-department" /></Field>
          <Field label="Designation"><input value={f.designation} onChange={set('designation')} data-testid="emp-designation" /></Field>
          <Field label="Branch" required><MasterSelect kind="branch" value={f.branchId} onChange={v => setF(x => x && ({ ...x, branchId: v }))} testid="emp-branch">{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
          <Field label="Joining date" required><input type="date" value={f.joinDate} max={today()} onChange={set('joinDate')} data-testid="emp-join" /></Field>
          <Field label="Basic salary (AED a month)" required><input value={f.basic} onChange={set('basic')} inputMode="decimal" data-testid="emp-basic" /></Field>
          <Field label="Housing allowance"><input value={f.housing} onChange={set('housing')} inputMode="decimal" data-testid="emp-housing" /></Field>
          <Field label="Transport allowance"><input value={f.transport} onChange={set('transport')} inputMode="decimal" data-testid="emp-transport" /></Field>
          <Field label="Other allowance"><input value={f.other} onChange={set('other')} inputMode="decimal" data-testid="emp-other" /></Field>
          <Field label="Annual leave balance (days)"><input value={f.leaveBalance} onChange={set('leaveBalance')} inputMode="decimal" data-testid="emp-leave" /></Field>
          {!(f.login?.on && !f.userId) && <Field label="Signs in as (for commission)"><select value={f.userId ?? ''} onChange={e => setF({ ...f, userId: e.target.value || null })} data-testid="emp-user"><option value="">{tr('Not a system user')}</option>
            {[...(initial.userId && !users.some(u => u.id === initial.userId) ? [{ id: initial.userId, name: initial.userId }] : []), ...users].map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>}
          <PersonJob f={f} set={p => setF(x => ({ ...x, ...p }))} id={id} />
          <Field label="Visa"><select value={f.visaType} onChange={set('visaType')} data-testid="emp-visa-type">{['Employment', 'Mission', 'Own visa', 'National'].map(v => <option key={v}>{v}</option>)}</select></Field>
          <Field label="Visa expiry" required={f.visaType !== 'National' && f.visaType !== 'Mission' && !f.docsLater} hint={f.visaType === 'National' ? 'A UAE national needs no visa' : f.visaType === 'Mission' ? 'Filled in when the mission visa is started' : undefined}><input type="date" value={f.visaExpiry ?? ''} onChange={set('visaExpiry')} className={bad('Visa')} data-testid="emp-visa" /></Field>
          <Field label="Emirates ID number"><input value={f.eidNo} onChange={set('eidNo')} placeholder="784-…" data-testid="emp-eid" /></Field>
          <Field label="Emirates ID expiry" required={!f.docsLater}><input type="date" value={f.eidExpiry ?? ''} onChange={set('eidExpiry')} className={bad('Emirates ID')} data-testid="emp-eid-expiry" /></Field>
          <Field label="Passport number"><input value={f.passportNo} onChange={set('passportNo')} data-testid="emp-passport" /></Field>
          <Field label="Passport expiry" required={!f.docsLater}><input type="date" value={f.passportExpiry ?? ''} onChange={set('passportExpiry')} className={bad('Passport')} data-testid="emp-passport-expiry" /></Field>
          <Field label="Salary paid by"><select value={f.payMethod} onChange={set('payMethod')} data-testid="emp-pay-method"><option value="bank">Bank account (WPS)</option><option value="card">Payroll card (WPS agent)</option><option value="cash">Cash (not in the WPS file)</option></select></Field>
          {f.payMethod !== 'cash' && <Field label="Labour card (MOHRE person) number" required><input value={f.laborCardNo} onChange={set('laborCardNo')} data-testid="emp-labour" /></Field>}
          {f.payMethod !== 'cash' && <Field label={f.payMethod === 'card' ? 'Card provider' : 'Bank'}><input value={f.bankName} onChange={set('bankName')} data-testid="emp-bank" /></Field>}
          {f.payMethod === 'bank' && <Field label="IBAN" required><input value={f.iban} onChange={set('iban')} placeholder="AE07 0331 2345 6789 0123 456" data-testid="emp-iban" /></Field>}
          {f.payMethod !== 'cash' && <Field label="Routing code"><input value={f.routingCode} onChange={set('routingCode')} data-testid="emp-routing" /></Field>}
          <Field label="Email"><input value={f.email} onChange={set('email')} data-testid="emp-email" /></Field>
          <Field label="Mobile"><input value={f.phone} onChange={set('phone')} data-testid="emp-phone" /></Field>
        </div>
        <PersonAccess f={f} set={p => setF(x => ({ ...x, ...p }))} was={was} linked={!!f.userId && f.userId !== initial.userId} />
        {(noDate.length > 0 || f.docsLater) && <label className="check"><input type="checkbox" checked={!!f.docsLater} onChange={e => setF({ ...f, docsLater: e.target.checked })} data-testid="emp-docs-later" /> {tr('Some documents are not issued yet. Alert me until their dates are filled in.')}</label>}
        {tried && held && <p className="small bad-text" role="alert" data-testid="emp-docs-missing">{tf('Enter the expiry date of: {list}. If one is not issued yet, tick the box above.', { list: noDate.map(d => tr(d)).join(', ') })}</p>}
        <div className="inline-form"><span className="small muted">Monthly pay: <b data-testid="emp-total">{fmtAED(n(f.basic) + n(f.housing) + n(f.transport) + n(f.other))}</b></span>
          {!id && onAnother && <Btn disabled={busy || f.name.trim().length < 2 || !(n(f.basic) > 0)} onClick={() => save(true)} data-testid="emp-save-again">Save and add another</Btn>}
          <Btn variant="primary" disabled={busy || f.name.trim().length < 2 || !(n(f.basic) > 0)} onClick={() => save()} data-testid="emp-save">{id ? 'Save changes' : 'Add employee'}</Btn></div>
      </div>}
    </Section>
  )
}

/** The final settlement: gratuity, unused annual leave and any advance still owed, worked out for the last day chosen. */
function SettlementForm({ empId, name, onDone, onClose }: { empId: string; name: string; onDone: () => void; onClose: () => void }) {
  const { busy, serverAct } = useApp()
  const banks = useBanks()
  const [lastDay, setLastDay] = useState(today())
  const [reason, setReason] = useState('Resignation')
  const [bank, setBank] = useState(banks[0]?.code ?? '')
  const [q, setQ] = useState<SSettlementQuote | null>(null)
  useEffect(() => { settlementQuoteOnServer(empId, lastDay).then(setQ, () => setQ(null)) }, [empId, lastDay])
  return (
    <div className="card inset" data-testid="fs-form">
      <h4>Final settlement for {name}</h4>
      <div className="form-grid">
        <Field label="Last working day"><input type="date" value={lastDay} max={today()} onChange={e => setLastDay(e.target.value)} data-testid="fs-last-day" /></Field>
        <Field label="Reason"><select value={reason} onChange={e => setReason(e.target.value)} data-testid="fs-reason">{['Resignation', 'Termination', 'End of contract', 'Retirement', 'Death'].map(r => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Pay from"><select value={bank} onChange={e => setBank(e.target.value)} data-testid="fs-bank">{banks.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</select></Field>
      </div>
      {q && <table className="dt compact" data-testid="fs-quote"><tbody>
        <tr><td>Gratuity: {q.service} of service, {q.gratuityDays} days of basic</td><td className="num">{fmtAED(n(q.gratuity))}</td></tr>
        <tr><td>Unused annual leave: {q.leaveDays} days</td><td className="num">{fmtAED(n(q.leavePay))}</td></tr>
        {n(q.advance) > 0 && <tr><td>Less salary advance still owed</td><td className="num">−{fmtAED(n(q.advance))}</td></tr>}
        <tr><td><b>Paid to {name}</b></td><td className="num"><b data-testid="fs-net">{fmtAED(n(q.net))}</b></td></tr>
        <tr><td className="muted small" colSpan={2}>Provision built up through payroll: {fmtAED(n(q.accrued))}. Any difference goes to gratuity expense.</td></tr>
      </tbody></table>}
      {q?.signsInAs && <p className="small" data-testid="fs-access">{tf('They sign in as {name}. Settling switches that sign-in off at once, and they can no longer be chosen as a salesman. Their past documents keep their name.', { name: q.signsInAs })}</p>}
      <div className="inline-form">
        <Btn variant="danger" icon={<UserMinus size={15} />} disabled={busy || !bank || !q || n(q.net) < 0} onClick={() => void serverAct(() => settleOnServer(empId, { lastDay, reason, bankAccount: bank }), r => r.accessClosed ? tf('Final settlement {no}: {amount} paid to {name}. Their sign-in is switched off.', { no: r.docNo, amount: fmtAED(n(r.net)), name }) : `Final settlement ${r.docNo}: ${fmtAED(n(r.net))} paid to ${name}.`).then(r => { if (r) onDone() })} data-testid="fs-save">Settle and close the record</Btn>
        <Btn onClick={onClose}>Cancel</Btn>
      </div>
    </div>
  )
}

function EmployeePanel({ id, users, onClose, onChanged, onEdit }: { id: string; users: { id: string; name: string }[]; onClose: () => void; onChanged: () => void; onEdit: (e: SEmployeeDetail) => void }) {
  const { busy, serverAct, idx } = useApp()
  const banks = useBanks()
  const [e, setE] = useState<SEmployeeDetail | null>(null)
  const [step, setStep] = useState<'advance' | 'settle' | null>(null)
  const [adv, setAdv] = useState({ amount: '', bankAccount: banks[0]?.code ?? '', note: '' })
  const load = () => employeeOnServer(id).then(setE, () => setE(null))
  useEffect(() => { void load() }, [id, idx.data])
  // another person opened: their steps start closed. Records read again (Refresh, another tab) leave an open step as typed
  useEffect(() => { setStep(null) }, [id])
  void users
  if (!e) return null
  const done = () => { setStep(null); void load(); onChanged() }
  return (
    <Section del={{ type: 'employee', id: e.id, onDeleted: () => { onChanged(); onClose() } }} edit={e.actions.includes('edit') && <Btn icon={<Pencil size={15} />} onClick={() => onEdit(e)} data-testid="emp-edit">Edit</Btn>} title={<>{e.empNo} · {e.name} <StatusBadge status={e.status} /></>} actions={<Btn onClick={onClose}>Close</Btn>}>
      <div data-testid="emp-panel">
        <p className="small">{[[e.designation, e.department].filter(Boolean).join(', '), e.branchName].filter(Boolean).join(' · ')} · joined {fmtDate(e.joinDate)} ({e.service}){e.leftOn ? ` · left ${fmtDate(e.leftOn)}, ${e.leaveReason?.toLowerCase()}` : ''}</p>
        <PersonLine e={e} />
        <div className="kpis kpis-4">
          <Kpi icon={<Wallet size={18} />} label="Monthly pay" value={fmtAED(n(e.monthlyPay))} sub={`basic ${fmtAED(n(e.basic))}, housing ${fmtAED(n(e.housing))}`} />
          <Kpi icon={<CalendarDays size={18} />} label="Annual leave left" value={`${n(e.leaveBalance)} days`} sub={`${e.leaves.filter(l => l.status === 'Requested').length} requests waiting`} />
          <Kpi icon={<Banknote size={18} />} label="Gratuity to date" value={fmtAED(n(e.gratuity.amount))} sub={`${e.gratuity.days} days of basic; provided ${fmtAED(n(e.gratuity.accrued))}`} testid="emp-gratuity" />
          <Kpi icon={<IdCard size={18} />} label="Advance owed" value={fmtAED(n(e.advance))} sub="recovered at up to AED 1,000 a month" tone={n(e.advance) > 0 ? 'amber' : 'teal'} testid="emp-advance" />
        </div>
        {/* phones (known gap, 14 Dec): the expiry note and the salary line wrap instead of running past the screen edge */}
        <table className="dt compact emp-docs" data-testid="emp-docs"><tbody>
          {e.docs.map(d => <tr key={d.doc}><td>{d.doc}</td><td>{fmtDate(d.date)}</td><td className="wrap">{d.days < 60 ? <Badge tone={d.days < 15 ? 'red' : 'amber'}>{docText(d)}</Badge> : <span className="muted">{docText(d)}</span>}</td></tr>)}
          {e.missingDocs.map(d => <tr key={d} data-testid={`emp-doc-missing-${d.replace(' ', '-')}`}><td>{d}</td><td></td><td className="wrap"><Badge tone="amber">{tr('Date missing')}</Badge></td></tr>)}
          <tr><td>Salary by</td><td colSpan={2} className="wrap">{e.payMethod === 'bank' ? `${e.bankName} ${e.iban}` : e.payMethod === 'card' ? `Payroll card, ${e.bankName}` : 'Cash'}{e.laborCardNo ? ` · labour card ${e.laborCardNo}` : ''}</td></tr>
        </tbody></table>
        {e.settlement && <div className="callout" data-testid="emp-settlement">Final settlement {e.settlement.docNo} on {fmtDate(e.settlement.date)}: gratuity {fmtAED(n(e.settlement.gratuity))}, leave {fmtAED(n(e.settlement.leavePay))}{n(e.settlement.advance) ? `, less advance ${fmtAED(n(e.settlement.advance))}` : ''}; paid {fmtAED(n(e.settlement.net))}.</div>}
        {e.actions.includes('stop_access') && !step && <StopAccess e={e} onDone={done} />}
        {e.actions.some(a => a !== 'edit' && a !== 'stop_access') && !step && <div className="inline-form">
          {e.actions.includes('advance') && <Btn icon={<Banknote size={15} />} onClick={() => setStep('advance')} data-testid="emp-advance-open">Give salary advance</Btn>}
          {e.actions.includes('settle') && <Btn variant="ghost" icon={<UserMinus size={15} />} onClick={() => setStep('settle')} data-testid="emp-settle-open">Final settlement</Btn>}
        </div>}
        {step === 'advance' && <div className="inline-form" data-testid="adv-form">
          <input value={adv.amount} onChange={x => setAdv({ ...adv, amount: x.target.value })} placeholder={tAttr('Amount (AED)')} inputMode="decimal" aria-label={tAttr('Advance amount')} data-testid="adv-amount" />
          <select value={adv.bankAccount} onChange={x => setAdv({ ...adv, bankAccount: x.target.value })} aria-label={tAttr('Pay from')} data-testid="adv-bank">{banks.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</select>
          <input value={adv.note} onChange={x => setAdv({ ...adv, note: x.target.value })} placeholder={tAttr('Reason')} aria-label={tAttr('Reason')} data-testid="adv-note" />
          <Btn variant="primary" disabled={busy || !(n(adv.amount) > 0)} onClick={() => void serverAct(() => advanceOnServer(e.id, adv), r => `Advance ${r.docNo} paid. ${e.name} now owes ${fmtAED(n(r.advance))}.`).then(r => { if (r) { setAdv({ ...adv, amount: '', note: '' }); done() } })} data-testid="adv-save">Pay advance</Btn>
          <Btn onClick={() => setStep(null)}>Cancel</Btn>
        </div>}
        {step === 'settle' && <SettlementForm empId={e.id} name={e.name} onDone={done} onClose={() => setStep(null)} />}
        <CustomFieldsSection doctype="employee" id={e.id} perm={['hr', 'create']} />
        {e.payslips.length > 0 && <><h4>Payroll</h4><DataTable compact cols={[{ key: 'no', label: 'Run' }, { key: 'month', label: 'Month' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }, { key: 'gross', label: 'Gross', type: 'aed' }, { key: 'net', label: 'Net', type: 'aed' }]}
          rows={e.payslips.map(p => ({ _id: p.runId, no: p.docNo, month: monthLabel(p.month), status: p.status, gross: n(p.gross), net: n(p.net) }))} /></>}
        {e.leaves.length > 0 && <><h4>Leave</h4><DataTable compact cols={[{ key: 'no', label: 'Request' }, { key: 'type', label: 'Type' }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }, { key: 'days', label: 'Days', type: 'num' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
          rows={e.leaves.map(l => ({ _id: l.id, no: l.docNo, type: l.type, from: l.from, to: l.to, days: n(l.days), status: l.status }))} /></>}
        {e.advances.length > 0 && <p className="small muted">Advances: {e.advances.map(a => `${a.docNo} ${fmtAED(n(a.amount))} on ${fmtDate(a.date)}`).join(' · ')}</p>}
      </div>
    </Section>
  )
}

/** Who they report to, how they sign in, what they sell and when they leave, in one line under the name. */
function PersonLine({ e }: { e: SEmployeeDetail }) {
  const { idx } = useApp()
  const at = (b: 'all' | string[]) => b === 'all' ? tr('All branches') : b.map(x => idx.data.branches.find(y => y.id === x)?.name ?? x).join(', ')
  const rows: [string, string][] = [
    ...(e.managerName ? [[tr('Reports to'), e.managerName] as [string, string]] : []),
    [tr('Signs in'), !e.login ? tr('No') : `${e.login.on ? '' : `${tr('Switched off')} · `}${[e.login.username, e.login.email].filter(Boolean).join(' / ')} · ${e.login.roleName} · ${at(e.login.branches)}`],
    [tr('Sales representative'), !e.sales?.on ? tr('No') : [e.sales.code, e.sales.area, e.sales.branchId ? at([e.sales.branchId]) : tr('All branches'), n(e.sales.target) ? `${tr('Monthly target')} ${fmtAED(n(e.sales.target))}` : ''].filter(Boolean).join(' · ')],
    ...(e.lastDay && e.status === 'Active' ? [[tr('Last working day'), fmtDate(e.lastDay)] as [string, string]] : []),
  ]
  return <dl className="emp-person" data-testid="emp-person">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
}
/** Switch off the sign-in and sales setup now, asked once. The button goes once it is done. */
function StopAccess({ e, onDone }: { e: SEmployeeDetail; onDone: () => void }) {
  const { busy, serverAct } = useApp()
  const [ask, setAsk] = useState(false)
  return <div className="inline-form"><Btn variant="ghost" icon={<UserMinus size={15} />} onClick={() => setAsk(true)} data-testid="emp-stop">Stop access now</Btn>
    {ask && <Modal ask title={tf('Stop access for {name}?', { name: e.name })} onClose={() => setAsk(false)} actions={<><Btn variant="danger" disabled={busy} data-testid="emp-stop-yes"
      onClick={() => void serverAct(() => stopAccessOnServer(e.id), tf('Access stopped for {name}.', { name: e.name })).then(r => { if (r) { setAsk(false); onDone() } })}>Stop access now</Btn><Btn onClick={() => setAsk(false)}>Cancel</Btn></>}>
      <p>{tr('They are signed out at once and can no longer sign in or be chosen as a salesman. Their record, pay and past documents stay. You can switch both on again with Edit.')}</p></Modal>}
  </div>
}

export function ServerEmployeesPage() {
  const { idx, prefs, branchesAllowed } = useApp()
  const [data, setData] = useState<SEmployees | null>(null)
  useReading(data === null)
  const [status, setStatus] = useState<'Active' | 'Left' | 'agents'>('Active')
  const [matching, setMatching] = useState(false), [agent, setAgent] = useState<SAgent | null>(null)
  const [dept, setDept] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const [form, setForm] = useState<{ initial: EmpForm; id?: string; was?: { login: SEmpLogin | null; sales: SEmpSales | null } } | null>(null)
  const reload = () => employeesOnServer(status === 'agents' ? 'Active' : status).then(setData, () => setData({ rows: [], leaveWaiting: 0, canCreate: false, users: [], roles: [], agents: [], toMatch: 0 }))
  useEffect(() => { void reload() }, [status, idx.data])
  const rows = data?.rows ?? []
  const depts = ['All', ...new Set(rows.map(e => e.department).filter(Boolean))]
  const shown = rows.filter(e => dept === 'All' || e.department === dept)
  const firstBranch = prefs.branch !== 'all' ? prefs.branch : (branchesAllowed === 'all' ? idx.data.branches[0]?.id : branchesAllowed[0]) ?? ''
  const alerts = rows.filter(e => e.docs.length)
  return (
    <div>
      <PageHeader title="Employees" subtitle={<span className="muted">{tf(status !== 'Left' ? '{n} people working. HR adds and edits people; Finance pays advances and final settlements.' : '{n} people who have left. HR adds and edits people; Finance pays advances and final settlements.', { n: data ? rows.length : '…' })}</span>}
        actions={data?.canCreate && !form ? <>{data.toMatch > 0 && <Btn icon={<Users size={16} />} onClick={() => setMatching(true)} data-testid="emp-match">{tf('Match people ({n})', { n: data.toMatch })}</Btn>}<Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setForm({ initial: blankEmp(firstBranch) }); setOpen(null) }} data-testid="emp-new">New employee</Btn></> : undefined} />
      {matching && <MatchPeople onClose={() => setMatching(false)} onChanged={() => void reload()} onRecord={p => { setMatching(false); setForm({ initial: { ...blankEmp(p.branchId || firstBranch), name: p.name, phone: p.phone, email: p.email, userId: p.id } }) }} />}
      {agent && <AgentPopup agent={agent} onClose={() => setAgent(null)} onSaved={() => { setAgent(null); void reload() }} />}
      {status === 'Active' && <div className="kpis kpis-4">
        <Kpi testid="hr-headcount" label="Headcount" value={String(rows.length)} sub={`${new Set(rows.map(e => e.branchId)).size} branches`} icon={<Users size={18} />} onClick={() => setDept('All')} />
        <Kpi testid="hr-payroll" label="Monthly payroll" value={fmtAEDShort(rows.reduce((s, e) => s + n(e.monthlyPay), 0))} sub="basic plus allowances" tone="blue" icon={<Wallet size={18} />} />
        <Kpi testid="hr-docs" label="Documents expiring" value={String(alerts.length)} sub="visa, Emirates ID or passport within 60 days" tone={alerts.some(e => e.docs[0]!.days < 15) ? 'red' : 'amber'} icon={<IdCard size={18} />} />
        <Kpi testid="hr-leave" label="On leave today" value={String(rows.filter(e => e.onLeave).length)} sub={`${data?.leaveWaiting ?? 0} requests waiting`} tone="navy" icon={<CalendarDays size={18} />} />
      </div>}
      {/* the employee form opens as a popup over the list, like every other master form (usability audit UX-025) */}
      {form && createPortal(<div className="drawer-wrap emp-pop" role="presentation" data-testid="emp-pop"><div className="drawer-backdrop" />
        <FocusBox className="drawer drawer-quick drawer-quick-big" label={form.id ? 'Edit employee' : 'New employee'}><div className="drawer-body">
          {/* round 7: a new employee flashes on top of the list behind their panel; an edit goes back to the panel as before */}
          <EmployeeForm key={form.id ?? 'new'} initial={form.initial} id={form.id} was={form.was} onAgent={id => { markCreated(id); setForm(null); setStatus('agents') }} users={data?.users ?? []} onClose={() => setForm(null)} onSaved={id => { if (!form.id) markCreated(id); setForm(null); setOpen(id); void reload() }}
            onAnother={id => { markCreated(id); void reload() }} />
        </div></FocusBox></div>, document.body)}
      {open && !form && <EmployeePanel id={open} users={data?.users ?? []} onClose={() => setOpen(null)} onChanged={() => void reload()}
        onEdit={e => setForm({ id: e.id, initial: { name: e.name, nationality: e.nationality, department: e.department, designation: e.designation, branchId: e.branchId, joinDate: e.joinDate, email: e.email, phone: e.phone,
          basic: String(n(e.basic)), housing: String(n(e.housing)), transport: String(n(e.transport)), other: String(n(e.other)), visaType: e.visaType, visaExpiry: e.visaExpiry, eidNo: e.eidNo, eidExpiry: e.eidExpiry, passportNo: e.passportNo,
          passportExpiry: e.passportExpiry, laborCardNo: e.laborCardNo, payMethod: e.payMethod, bankName: e.bankName, iban: e.iban, routingCode: e.routingCode, leaveBalance: String(n(e.leaveBalance)), userId: e.userId, managerId: e.managerId, lastDay: e.lastDay, costCentre: e.costCentre, version: e.version }, was: { login: e.login, sales: e.sales } })} />}
      <div className="toolbar slim">
        <div className="seg" role="tablist">{(['Active', 'Left', 'agents'] as const).map(s => <button key={s} role="tab" aria-selected={status === s} className={status === s ? 'on' : ''} onClick={() => { setStatus(s); setOpen(null) }} data-testid={`emp-tab-${s}`}>{s === 'Active' ? 'Working' : s === 'Left' ? 'Left' : 'External agents'}</button>)}</div>
        {status !== 'agents' && <div className="seg" role="tablist">{depts.map(d => <button key={d} role="tab" aria-selected={dept === d} className={dept === d ? 'on' : ''} onClick={() => setDept(d)}>{d}</button>)}</div>}
      </div>
      {status === 'agents' ? <div className="card table-card" data-testid="agent-list"><DataTable tools rows={(data?.agents ?? []).map(a => ({ _id: a.id, code: a.code, name: a.name, area: a.area, branch: a.branchName ?? tr('All'), phone: a.phone, target: n(a.target), status: a.active ? 'Active' : 'Inactive' }))}
        onRowClick={data?.canCreate ? r => setAgent(data.agents.find(a => a.id === r._id) ?? null) : undefined} empty={data ? tr('No outside agents. Add one with New employee, type External agent.') : 'Loading…'}
        cols={[{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'area', label: 'Area' }, { key: 'branch', label: 'Branch' }, { key: 'phone', label: 'Phone' }, { key: 'target', label: 'Monthly target', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      : <div className="card table-card" data-testid="emp-list"><DataTable tools rows={shown.map(e => ({ _id: e.id, no: e.empNo, name: e.name, designation: e.designation, department: e.department, access: [e.signsIn ? tr('Signs in') : '', e.sells ? tr('Sales') : ''].filter(Boolean).join(' · '), branch: e.branchName, nationality: e.nationality, joinDate: e.joinDate,
          pay: n(e.monthlyPay), status: e.status === 'Left' ? 'Left' : e.onLeave ? 'On leave' : 'Active', docs: e.docs[0] ? docText(e.docs[0]) : e.missingDocs.length ? tf('{list}: date missing', { list: e.missingDocs.map(d => tr(d)).join(', ') }) : '', urgent: !!e.docs[0] && e.docs[0].days < 15 }))}
        onRowClick={r => { setOpen(String(r._id)); setForm(null) }} empty={data ? 'No employees here.' : 'Loading…'}
        cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Name', render: r => <span data-rec={`employee:${r._id}`}>{String(r.name)}</span> }, { key: 'designation', label: 'Designation' }, { key: 'department', label: 'Department' }, { key: 'branch', label: 'Branch' }, { key: 'access', label: 'Access' }, { key: 'nationality', label: 'Nationality' },
          { key: 'joinDate', label: 'Joined', type: 'date' }, { key: 'pay', label: 'Monthly pay', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> },
          { key: 'docs', label: 'Documents', render: r => r.docs ? <Badge tone={r.urgent ? 'red' : 'amber'}>{String(r.docs)}</Badge> : <span className="muted">OK</span> }]} /></div>}
      <HrNote />
    </div>
  )
}

/* ---------------- visas and documents ---------------- */
export function ServerDocumentsPage() {
  const { idx, navigate, busy, serverAct } = useApp()
  const [within, setWithin] = useState(90)
  const [rows, setRows] = useState<SEmployeeRow[] | null>(null)
  useReading(rows === null)
  const [canEdit, setCanEdit] = useState(false), [again, setAgain] = useState(0)
  // renewing happens here, in a small form above the list: no need to open the whole employee record (full test, 9 Dec)
  const [rn, setRn] = useState<null | { empId: string; name: string; doc: DocName; current: string; expiry: string; number: string }>(null)
  useEffect(() => { employeesOnServer('Active', within).then(r => { setRows(r.rows); setCanEdit(r.canCreate) }, () => setRows([])) }, [within, idx.data, again])
  const list = (rows ?? []).flatMap(e => e.docs.map(d => ({ e, ...d }))).sort((a, b) => a.days - b.days)
  // 26 Dec: a document with no date can never be alerted, so it is listed first, whatever the window
  const undated = (rows ?? []).flatMap(e => e.missingDocs.map(doc => ({ e, doc })))
  return (
    <div>
      <PageHeader title="Visas & Documents" subtitle={<span className="muted">Residence visas, Emirates IDs and passports that expire soon. Start renewals at least 30 days ahead. A document with no expiry date is listed first.</span>} />
      <div className="toolbar slim"><div className="seg" role="tablist">{[30, 60, 90, 180].map(k => <button key={k} role="tab" aria-selected={within === k} className={within === k ? 'on' : ''} onClick={() => setWithin(k)}>Within {k} days</button>)}</div><span className="chips-count">{tCount(list.length + undated.length, 'document', 'documents')}</span></div>
      {rn && <Section title={rn.current ? `Renew ${rn.doc}: ${rn.name}` : tf('{doc} expiry: {name}', { doc: tr(rn.doc), name: rn.name })} className="card pad">
        <div className="form-grid" data-testid="doc-renew">
          {rn.current && <Field label="Current expiry"><input value={fmtDate(rn.current)} readOnly /></Field>}
          <Field label={rn.current ? 'New expiry' : 'Expires on'} required><input type="date" value={rn.expiry} min={addDays(today(), 1)} onChange={e => setRn({ ...rn, expiry: e.target.value })} data-testid="doc-renew-expiry" /></Field>
          {rn.doc !== 'Visa' && rn.current && <Field label={`New ${rn.doc} number`} hint="Only if it changed"><input value={rn.number} onChange={e => setRn({ ...rn, number: e.target.value })} data-testid="doc-renew-number" /></Field>}
          {rn.doc !== 'Visa' && !rn.current && <Field label="Number on the document" hint="Leave blank to keep the number on file"><input value={rn.number} onChange={e => setRn({ ...rn, number: e.target.value })} data-testid="doc-renew-number" /></Field>}
        </div>
        <div className="inline-form">
          {rn.expiry > rn.current && <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => renewDocOnServer(rn.empId, { doc: rn.doc, expiry: rn.expiry, ...(rn.number.trim() ? { number: rn.number.trim() } : {}) }), r => rn.current ? `${r.doc} for ${r.name} renewed to ${fmtDate(r.expiry)}.` : tf('{doc} for {name}: expiry {date} saved.', { doc: tr(r.doc), name: r.name, date: fmtDate(r.expiry) })).then(r => { if (r) setRn(null) })} data-testid="doc-renew-save">{rn.current ? 'Save renewal' : 'Save date'}</Btn>}
          <Btn variant="ghost" onClick={() => setRn(null)}>Cancel</Btn>
        </div>
      </Section>}
      <div className="card table-card" data-testid="doc-list"><DataTable tools rows={[...undated.map(a => ({ _id: `${a.e.id}-${a.doc}`, empId: a.e.id, no: a.e.empNo, name: a.e.name, doc: a.doc, date: null, days: null, branch: a.e.branchName, nationality: a.e.nationality })), ...list.map((a, i) => ({ _id: `${a.e.id}-${i}`, empId: a.e.id, no: a.e.empNo, name: a.e.name, doc: a.doc, date: a.date, days: a.days, branch: a.e.branchName, nationality: a.e.nationality }))]}
        highlight={r => r.days !== null && n(r.days) < 15} onRowClick={() => navigate({ module: 'hr', page: 'employees' })} empty={rows ? 'No document expires in this window.' : 'Loading…'}
        cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'doc', label: 'Document' }, { key: 'date', label: 'Expires', type: 'date' },
          { key: 'days', label: 'Days left', type: 'num', render: r => r.days === null ? <Badge tone="amber">{tr('Date missing')}</Badge> : <b className={n(r.days) < 15 ? 'neg' : ''}>{n(r.days) < 0 ? `Expired (${-n(r.days)})` : n(r.days)}</b> }, { key: 'nationality', label: 'Nationality' }, { key: 'branch', label: 'Branch' },
          ...(canEdit ? [{ key: 'act', label: '', noSort: true, noCsv: true, render: (r: Row) => rn && rn.empId === r.empId && rn.doc === r.doc ? null : <Btn size="sm" onClick={e => { e.stopPropagation(); setRn({ empId: String(r.empId), name: String(r.name), doc: r.doc as DocName, current: r.date ? String(r.date) : '', expiry: '', number: '' }) }} data-testid={`doc-renew-${r.no}-${String(r.doc).replace(' ', '-')}`}>{r.date ? 'Renew' : tr('Add date')}</Btn> }] : [])]} /></div>
      <ServerMissionVisas onDone={() => setAgain(x => x + 1)} />
    </div>
  )
}

/** Under Visas & Documents: workers on a mission visa, renewed for 90 days once, and starting one (QAF-109). */
function ServerMissionVisas({ onDone }: { onDone: () => void }) {
  const { idx, busy, serverAct } = useApp()
  const [d, setD] = useState<Awaited<ReturnType<typeof missionVisasOnServer>> | null>(null)
  const [emps, setEmps] = useState<SEmployeeRow[]>([])
  const [f, setF] = useState<null | { empId: string; projectId: string; start: string }>(null)
  const uae = countryOf(idx.data.company).id === 'ae'
  const load = () => { missionVisasOnServer().then(setD, () => setD(null)) }
  useEffect(() => { if (uae) load() }, [uae, idx.data])
  const open = () => { setF({ empId: '', projectId: d?.projects.length === 1 ? d.projects[0]!.id : '', start: today() }); employeesOnServer('Active').then(r => setEmps(r.rows), () => setEmps([])) }
  if (!uae || !d) return null
  const on = new Set(d.rows.filter(r => r.until).map(r => r.id))
  return <Section title={tr('Mission visas')} actions={d.canEdit ? <Btn icon={<Plus size={16} />} disabled={!d.projects.length} title={d.projects.length ? undefined : tr('Open a project first: a mission visa is for one project.')} onClick={open} data-testid="mv-new">Start mission visa</Btn> : undefined}>
    <p className="small muted">{tr('Workers brought in for one project on a 90-day visa, renewable once.')}</p>
    <div data-testid="mv-list"><DataTable compact rows={d.rows.map(m => ({ _id: m.id, no: m.empNo, name: m.name, project: m.projectNo ? `${m.projectNo} ${m.projectName}` : '—', start: m.start ?? '', until: m.until ?? '', left: m.until ? Math.round((Date.parse(m.until) - Date.parse(today())) / 86400000) : '', renewed: m.renewed }))}
      highlight={r => r.until !== '' && n(r.left as number) < 15} empty={tr('Nobody is on a mission visa.')}
      cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Worker' }, { key: 'project', label: 'Project' }, { key: 'start', label: 'From', type: 'date' }, { key: 'until', label: 'Until', type: 'date' },
        { key: 'left', label: 'Days left', type: 'num', render: r => r.until === '' ? '—' : <b className={n(r.left as number) < 15 ? 'neg' : ''}>{n(r.left as number)}</b> },
        { key: 'x', label: '', noSort: true, noCsv: true, render: r => r.renewed ? <span className="small muted">{tr('Renewed once')}</span> : d.canEdit && r.until !== '' ? <Btn size="sm" disabled={busy} data-testid={`mv-renew-${r.no}`}
          onClick={() => void serverAct(() => renewMissionOnServer(String(r._id)), x => tf('Mission visa for {name} renewed to {date}.', { name: x.name, date: fmtDate(x.until) })).then(x => { if (x) { load(); onDone() } })}>Renew 90 days</Btn> : null }]} /></div>
    {f && <Modal help="hr:documents#Stay ahead" title={tr('Start mission visa')} onClose={() => setF(null)} actions={<><Btn variant="primary" disabled={busy || !f.empId || !f.projectId || !f.start} data-testid="mv-start"
      onClick={() => void serverAct(() => startMissionOnServer(f.empId, { projectId: f.projectId, start: f.start }), x => tf('Mission visa for {name} runs to {date}.', { name: x.name, date: fmtDate(x.until) })).then(x => { if (x) { setF(null); load(); onDone() } })}>Start mission visa</Btn><Btn onClick={() => setF(null)}>Cancel</Btn></>}>
      <div className="form-grid" data-testid="mv-form">
        <Field label="Worker" required><EmployeeSelect value={f.empId} onChange={empId => setF({ ...f, empId })} none={tr('Choose…')} employees={emps.filter(e => !on.has(e.id)).map(e => ({ id: e.id, name: e.name, detail: e.designation || undefined }))} testid="mv-emp" /></Field>
        <Field label="Project" required><select value={f.projectId} onChange={e => setF({ ...f, projectId: e.target.value })} data-testid="mv-project"><option value="">{tr('Choose…')}</option>{d.projects.map(p => <option key={p.id} value={p.id}>{p.no} {p.name}</option>)}</select></Field>
        <Field label="Start date" required hint={f.start ? tf('Runs to {date}.', { date: fmtDate(addDays(f.start, 89)) }) : undefined}><input type="date" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} data-testid="mv-from" /></Field>
      </div>
    </Modal>}
  </Section>
}

/* ---------------- attendance ---------------- */
function AttendanceRow({ r, month, canEdit, onSaved }: { r: SAttendanceRow; month: string; canEdit: boolean; onSaved: () => void }) {
  const { busy, serverAct } = useApp()
  const [v, setV] = useState({ absent: String(r.absent), late: String(r.late), otHours: String(r.otHours) })
  useLoadOnce(() => setV({ absent: String(r.absent), late: String(r.late), otHours: String(r.otHours) }), [r.absent, r.late, r.otHours])
  const dirty = Number(v.absent) !== r.absent || Number(v.late) !== r.late || Number(v.otHours) !== r.otHours
  const cell = (k: keyof typeof v) => canEdit ? <input className="num-input" value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} inputMode="decimal" aria-label={`${k} for ${r.name}`} data-testid={`att-${k}-${r.empNo}`} /> : <span>{v[k]}</span>
  return (
    <tr>
      <td>{r.empNo}</td><td><b>{r.name}</b></td><td>{r.branchName}</td><td className="num">{r.present}</td><td className="num">{r.leave}</td>
      <td className="num">{cell('absent')}</td><td className="num">{cell('late')}</td><td className="num">{cell('otHours')}</td>
      <td>{canEdit && dirty && <Btn size="sm" variant="primary" disabled={busy} onClick={() => void serverAct(() => setAttendanceOnServer(r.empId, month, { absent: Number(v.absent), late: Number(v.late), otHours: Number(v.otHours) }), `Attendance saved for ${r.name}.`).then(x => x && onSaved())} data-testid={`att-save-${r.empNo}`}>Save</Btn>}</td>
    </tr>
  )
}
export function ServerAttendancePage() {
  const { idx } = useApp()
  const months = lastMonths(6)
  const [month, setMonth] = useState(months[0]!)
  const [d, setD] = useState<{ month: string; workDays: number; locked: string | null; canEdit: boolean; rows: SAttendanceRow[] } | null>(null)
  useReading(d === null)
  const reload = () => attendanceOnServer(month).then(setD, () => setD(null))
  useEffect(() => { void reload() }, [month, idx.data])
  const rows = d?.rows ?? []
  return (
    <div>
      <PageHeader title="Attendance" subtitle={<span className="muted">Days absent without leave, late arrivals and overtime for each month. Approved leave comes in from the leave requests. Payroll reads this; once a month's payroll is approved its attendance is locked.</span>}
        actions={<select value={month} onChange={e => setMonth(e.target.value)} aria-label={tAttr('Month')} data-testid="att-month">{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<CalendarDays size={18} />} label="Working days" value={String(d?.workDays ?? 0)} sub="Monday to Friday" />
        <Kpi icon={<X size={18} />} label="Days absent" value={String(rows.reduce((s, r) => s + r.absent, 0))} sub="deducted from pay" tone="amber" />
        <Kpi icon={<CalendarDays size={18} />} label="Leave days" value={String(rows.reduce((s, r) => s + r.leave, 0))} sub="approved leave" tone="navy" />
        <Kpi icon={<RefreshCw size={18} />} label="Overtime hours" value={String(rows.reduce((s, r) => s + r.otHours, 0))} sub="paid at 125% of basic" />
      </div>
      {d?.locked && <div className="callout" data-testid="att-locked">Payroll {d.locked}: attendance for {monthLabel(month)} is locked.</div>}
      <div className="card table-card"><table className="dt" data-testid="att-table"><thead><tr><th>No.</th><th>Employee</th><th>Branch</th><th className="num">Present</th><th className="num">On leave</th><th className="num">Absent</th><th className="num">Late</th><th className="num">Overtime (h)</th><th /></tr></thead>
        <tbody>{rows.map(r => <AttendanceRow key={`${month}-${r.empId}`} r={r} month={month} canEdit={!!d?.canEdit} onSaved={() => void reload()} />)}</tbody></table></div>
      <HrNote />
    </div>
  )
}

/* ---------------- leave ---------------- */
export function ServerLeavePage() {
  const { idx, busy, serverAct } = useApp()
  const [d, setD] = useState<{ rows: SLeave[]; canCreate: boolean } | null>(null)
  useReading(d === null)
  const [tab, setTab] = useState('Requested')
  const [open, setOpen] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  // 22 Dec: requests saved as drafts wait under a Draft tab until they are submitted
  const drafts = useDraftTab(['leave'])
  const [note, setNote] = useState('')
  const reload = () => leavesOnServer().then(setD, () => setD({ rows: [], canCreate: false }))
  useEffect(() => { void reload() }, [idx.data])
  const rows = d?.rows ?? []
  const shown = rows.filter(l => tab === 'All' || l.status === tab)
  const l = rows.find(x => x.id === open)
  const after = (r: SLeave | undefined) => { if (r) { setNote(''); void reload() } }
  return (
    <div>
      <PageHeader title="Leave" subtitle={<span className="muted">Annual leave comes out of the balance when approved; unpaid leave is deducted in payroll; sick leave needs the certificate noted. Nobody approves their own leave.</span>}
        actions={d?.canCreate && !asking ? <Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setAsking(true); setOpen(null) }} data-testid="lv-new">New leave request</Btn> : undefined} />
      {asking && <Section title="New leave request" actions={<Btn onClick={() => setAsking(false)}>Cancel</Btn>}>
        <LeaveForm onCancel={() => setAsking(false)} onSaved={r => { setAsking(false); if (r) { setTab('Requested'); setOpen(r.id); void reload() } }} />
      </Section>}
      {l && !asking && <Section title={<>{l.docNo} · {l.name} <StatusBadge status={l.status} /></>} actions={<Btn onClick={() => setOpen(null)}>Close</Btn>}>
        <div data-testid="lv-panel">
          <p className="small">{l.type} leave, {fmtRange(l.from, l.to)}: <b>{n(l.days)} working days</b>{l.type === 'Annual' ? ` · ${n(l.balance)} days left in the balance` : ''}{l.note ? ` · ${l.note}` : ''}</p>
          <p className="small muted">Requested by {l.requestedByName ?? ''} on {fmtDate(l.requested)}{l.decidedByName ? ` · ${l.status.toLowerCase()} by ${l.decidedByName}${l.decideNote ? `: ${l.decideNote}` : ''}` : ''}</p>
          {l.status === 'Requested' && l.actions.length === 0 && <p className="small muted" data-testid="lv-own">This is your own request: someone else approves it.</p>}
          {l.actions.length > 0 && <div className="inline-form">
            {l.actions.includes('approve') && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={() => void serverAct(() => decideLeaveOnServer(l.id, 'approve'), `${l.docNo} approved.`).then(after)} data-testid="lv-approve">Approve</Btn>}
            {l.actions.includes('reject') && <><input className="inline-reason" value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Reason, needed to reject')} aria-label={tAttr('Reason')} data-testid="lv-reason" />
              <Btn variant="ghost" icon={<X size={15} />} disabled={busy || note.trim().length < 3} onClick={() => void serverAct(() => decideLeaveOnServer(l.id, 'reject', note), `${l.docNo} rejected.`).then(after)} data-testid="lv-reject">Reject</Btn></>}
            {l.actions.includes('cancel') && <Btn variant="ghost" icon={<X size={15} />} disabled={busy} onClick={() => void serverAct(() => decideLeaveOnServer(l.id, 'cancel'), `${l.docNo} cancelled; the days go back to the balance.`).then(after)} data-testid="lv-cancel">Cancel leave</Btn>}
          </div>}
        </div>
      </Section>}
      <div className="toolbar slim"><div className="seg" role="tablist">{['Requested', 'Approved', 'Rejected', 'All'].map(o => <button key={o} role="tab" aria-selected={tab === o && !drafts.on} className={tab === o && !drafts.on ? 'on' : ''} onClick={() => { drafts.off(); setTab(o) }} data-testid={`lv-tab-${o}`}>{tr(o)}{o === 'Requested' ? inBrackets(rows.filter(x => x.status === 'Requested').length, d !== null) : ''}</button>)}{drafts.tab}</div></div>
      {drafts.on ? drafts.table : <div className="card table-card" data-testid="lv-list"><DataTable tools rows={shown.map(x => ({ _id: x.id, no: x.docNo, name: x.name, type: x.type, from: x.from, to: x.to, days: n(x.days), status: x.status, by: x.requestedByName ?? '' }))}
        onRowClick={r => { setOpen(String(r._id)); setAsking(false) }} empty={d ? 'No leave requests here.' : 'Loading…'}
        cols={[{ key: 'no', label: 'Request' }, { key: 'name', label: 'Employee' }, { key: 'type', label: 'Type' }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }, { key: 'days', label: 'Working days', type: 'num' },
          { key: 'by', label: 'Requested by' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>}
    </div>
  )
}

/* ---------------- payroll ---------------- */
export function ServerPayrollPage() {
  const { idx, busy, serverAct, toast, prefs, branchesAllowed, navigate } = useApp()
  const banks = useBanks()
  const [d, setD] = useState<{ rows: SPayrollRow[]; next: string | null; canCreate: boolean; wholeCompanyOnly?: boolean } | null>(null)
  useReading(d === null)
  // with no payroll yet, the empty list says whether employees are on file and lets HR add them here, in a popup (UAT review)
  const [staff, setStaff] = useState<{ count: number; canCreate: boolean } | null>(null)
  const [newEmp, setNewEmp] = useState(false)
  const noRuns = d != null && d.rows.length === 0
  useEffect(() => { if (noRuns) employeesOnServer('Active').then(r => setStaff({ count: r.rows.length, canCreate: r.canCreate }), () => setStaff(null)) }, [noRuns, idx.data])
  const [open, setOpen] = useState<string | null>(null)
  const [run, setRun] = useState<SPayrollRun | null>(null)
  const [bank, setBank] = useState(banks[0]?.code ?? '')
  const reload = () => payrollsOnServer().then(setD, () => setD({ rows: [], next: null, canCreate: false }))
  useEffect(() => { void reload() }, [idx.data])
  useEffect(() => { if (open) payrollOnServer(open).then(setRun, () => setRun(null)); else setRun(null) }, [open, idx.data])
  const step = (r: SPayrollRun | undefined) => { if (r) { setRun(r); void reload() } }
  const latest = d?.rows[0]
  return (
    <div>
      <PageHeader title="Payroll" subtitle={<span className="muted">HR prepares the month from pay, attendance, unpaid leave, advances and approved commission; Finance checks and approves it, then pays salaries by WPS and downloads the salary file for the bank.</span>}
        actions={d?.canCreate && d.next ? <Btn variant="primary" icon={<Plus size={16} />} disabled={busy} onClick={() => void serverAct(() => createPayrollOnServer(d.next!), r => `${r.docNo} prepared for ${monthLabel(r.month)}: ${r.totals.employees} employees, net ${fmtAED(n(r.totals.net))}.`).then(r => { if (r) { setOpen(r.id); setRun(r); void reload() } })} data-testid="pr-new">Prepare {monthLabel(d.next)} payroll</Btn> : undefined} />
      {d?.wholeCompanyOnly && <p className="muted small" data-testid="pr-all-branches-only">Payroll covers every branch, so runs and their totals are shown to HR and Finance with access to all branches.</p>}
      <div className="kpis kpis-4">
        <Kpi icon={<Wallet size={18} />} label="Latest run" value={latest ? latest.docNo : '—'} sub={latest ? `${monthLabel(latest.month)} · ${latest.status.toLowerCase()}` : 'no payroll yet'} tone={latest?.status === 'Paid' ? 'green' : 'amber'} />
        <Kpi icon={<Users size={18} />} label="Employees" value={String(latest?.employees ?? 0)} sub="on the latest run" />
        <Kpi icon={<Banknote size={18} />} label="Net salaries" value={fmtAED(n(latest?.net))} sub="paid by WPS" tone="blue" />
        <Kpi icon={<FileText size={18} />} label="Waiting for Finance" value={String(d?.rows.filter(r => r.status !== 'Paid').length ?? 0)} sub="runs not yet paid" />
      </div>
      {run && <Section remove={run.actions.includes('discard') && <Btn variant="danger" icon={<Trash2 size={15} />} disabled={busy} onClick={() => void serverAct(() => discardPayrollOnServer(run.id), `${run.docNo} discarded.`).then(r => { if (r) { setOpen(null); void reload() } })} data-testid="pr-discard">Discard draft</Btn>} title={<>{run.docNo} · {monthLabel(run.month)} <StatusBadge status={run.status} /></>} actions={<><ProgressButton key={run.id} steps={payrollSteps(run, run.createdByName ?? '', run.approvedByName ?? '')} testid="payroll-progress" /><Btn onClick={() => setOpen(null)}>Close</Btn></>}>
        <div data-testid="pr-panel">
          <p className="small muted">Prepared by {run.createdByName ?? ''}{run.approvedByName ? ` · approved by ${run.approvedByName} on ${fmtDate(run.approvedOn ?? '')}` : ''}{run.paidOn ? ` · paid ${fmtDate(run.paidOn)} from ${run.bankAccount}` : ''}{run.journals.length ? ` · journals ${run.journals.map(j => j.docNo).join(', ')}` : ''}</p>
          <div className="kpis kpis-4">
            <Kpi icon={<Wallet size={18} />} label="Gross" value={fmtAED(n(run.totals.gross))} sub={`overtime ${fmtAED(n(run.totals.overtime))}, commission ${fmtAED(n(run.totals.commission))}`} />
            <Kpi icon={<X size={18} />} label="Deductions" value={fmtAED(n(run.totals.deductions))} sub="unpaid days and advances" tone="amber" />
            <Kpi icon={<Banknote size={18} />} label="Net to pay" value={fmtAED(n(run.totals.net))} sub={`${run.totals.employees} employees`} tone="blue" testid="pr-net" />
            <Kpi icon={<CalendarDays size={18} />} label="Gratuity provided" value={fmtAED(n(run.totals.gratuity))} sub="end-of-service accrued this month" />
          </div>
          <div data-testid="pr-lines"><DataTable tools compact rows={run.lines.map(l => ({ _id: l.empId, no: l.empNo, name: l.name, branch: l.branchName, fixed: n(l.basic) + n(l.housing) + n(l.transport) + n(l.other), ot: n(l.overtime), comm: n(l.commission), unpaid: n(l.unpaidDays),
              ded: n(l.absenceDeduction) + n(l.advanceDeduction), gross: n(l.gross), net: n(l.net), grat: n(l.gratuityAccrual), by: l.payMethod === 'cash' ? 'Cash' : l.payMethod === 'card' ? 'Card' : 'Bank' }))}
            cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'branch', label: 'Branch' }, { key: 'fixed', label: 'Pay and allowances', type: 'aed', total: true }, { key: 'ot', label: 'Overtime', type: 'aed', total: true },
              { key: 'comm', label: 'Commission', type: 'aed', total: true }, { key: 'unpaid', label: 'Unpaid days', type: 'num' }, { key: 'ded', label: 'Deductions', type: 'aed', total: true }, { key: 'gross', label: 'Gross', type: 'aed', total: true },
              { key: 'net', label: 'Net', type: 'aed', total: true }, { key: 'grat', label: 'Gratuity accrued', type: 'aed', total: true }, { key: 'by', label: 'Paid by' }]} /></div>
          {run.approval && <ProcessBox docType="payroll" id={run.id} no={run.docNo} proc={{ approval: run.approval, actions: run.approvalActions ?? [] }} />}
          {run.actions.some(a => a !== 'discard') && <div className="inline-form">
            {run.actions.includes('recalc') && <Btn icon={<RefreshCw size={15} />} disabled={busy} onClick={() => void serverAct(() => payrollStepOnServer(run.id, 'recalc'), `${run.docNo} recalculated from attendance, leave and pay as they are now.`).then(step)} data-testid="pr-recalc">Recalculate</Btn>}
            {run.actions.includes('approve') && <Btn variant="primary" icon={<Check size={15} />} disabled={busy} onClick={() => void serverAct(() => payrollStepOnServer(run.id, 'approve'), `${run.docNo} approved: salaries, commission, advances and gratuity are booked.`).then(step)} data-testid="pr-approve">Approve payroll</Btn>}
            {run.actions.includes('pay') && <><select value={bank} onChange={e => setBank(e.target.value)} aria-label={tAttr('Pay from')} data-testid="pr-bank">{banks.map(b => <option key={b.code} value={b.code}>{b.code} · {b.name}</option>)}</select>
              <Btn variant="primary" icon={<Banknote size={15} />} disabled={busy || !bank} onClick={() => void serverAct(() => payPayrollOnServer(run.id, bank), `${run.docNo} paid: ${fmtAED(n(run.totals.net))} by WPS.`).then(step)} data-testid="pr-pay">Pay salaries by WPS</Btn></>}
            {run.actions.includes('sif') && <Btn icon={<Download size={15} />} disabled={busy} onClick={() => { downloadSif(run.id).then(name => toast('ok', `Salary file ${name} downloaded.`), (e: Error) => toast('err', e.message)) }} data-testid="pr-sif">Download WPS salary file</Btn>}
          </div>}
          {run.status === 'Draft' && !run.actions.includes('approve') && run.actions.length > 0 && (!run.approval || run.approval.status === 'approved') && <p className="small muted" data-testid="pr-waiting">Finance checks and approves this payroll.</p>}
          <DocNotes kind="payroll_run" id={run.id} />
          <RecordDetails ledger={false}><History docId={run.id} kind="payroll_run" /></RecordDetails>
        </div>
      </Section>}
      <div className="card table-card" data-testid="pr-list"><DataTable tools rows={(d?.rows ?? []).map(r => ({ _id: r.id, no: r.docNo, month: monthLabel(r.month), employees: r.employees, gross: n(r.gross), net: n(r.net), status: r.status, by: r.createdByName ?? '', ap: r.approvedByName ?? '' }))}
        onRowClick={r => setOpen(String(r._id))} empty={d ? <div data-testid="pr-empty">{staff?.count === 0
          ? <EmptyState art="payroll" title="No employees yet" action={<span className="empty-actions">{staff.canCreate && <Btn variant="primary" icon={<Plus size={16} />} onClick={() => setNewEmp(true)} data-testid="pr-add-employees">Add employees</Btn>}<Btn variant="ghost" onClick={() => navigate({ module: 'hr', page: 'employees' })} data-testid="pr-open-employees">Open employees</Btn></span>}>{tr('Payroll is worked out from each employee\'s pay. Add your employees first, then prepare the first month here.')}</EmptyState>
          : <EmptyState art="payroll" title="No payroll yet" action={staff?.canCreate ? <span className="empty-actions"><Btn icon={<Plus size={16} />} onClick={() => setNewEmp(true)} data-testid="pr-add-employees">Add employees</Btn></span> : undefined}>{tr('Run the first month from the button above. Finance then approves it and pays salaries through WPS.')}</EmptyState>}</div> : 'No payroll yet.'}
        cols={[{ key: 'no', label: 'Run' }, { key: 'month', label: 'Month' }, { key: 'employees', label: 'Employees', type: 'num' }, { key: 'gross', label: 'Gross', type: 'aed' }, { key: 'net', label: 'Net', type: 'aed' },
          { key: 'by', label: 'Prepared by' }, { key: 'ap', label: 'Approved by' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>
      {newEmp && <EmployeePopup testid="pr-new-emp" branch={prefs.branch !== 'all' ? prefs.branch : (branchesAllowed === 'all' ? idx.data.branches[0]?.id : branchesAllowed[0]) ?? ''} onClose={() => setNewEmp(false)}
        onSaved={() => { setNewEmp(false); toast('ok', tr('Employee added. Add the next one, or prepare the payroll when everyone is on file.')); void reload() }} />}
      <HrNote />
    </div>
  )
}

/* ---------------- gratuity ---------------- */
export function ServerGratuityPage() {
  const { idx } = useApp()
  const [asOf, setAsOf] = useState(today())
  const [d, setD] = useState<{ asOf: string; rows: SGratuityRow[]; total: string; accrued: string; ledger: string | null; settled: { docNo: string; date: string; name: string; empNo: string; lastDay: string; reason: string; gratuity: string; leavePay: string; advance: string; net: string }[] } | null>(null)
  useReading(d === null)
  const [settle, setSettle] = useState<SGratuityRow | null>(null)
  const reload = () => gratuityOnServer(asOf).then(setD, () => setD(null))
  useEffect(() => { void reload() }, [asOf, idx.data])
  const gap = d ? n(d.total) - n(d.accrued) : 0
  return (
    <div>
      <PageHeader title="Gratuity (End of Service)" subtitle={<span className="muted">21 days of basic pay a year for the first five years, 30 days after; nothing under one year; days absent without pay do not count; at most two years of basic. Payroll provides for it every month; the final settlement pays it.</span>}
        actions={<><label className="tf"><span>As of</span><input type="date" value={asOf} max={today()} onChange={e => setAsOf(e.target.value)} data-testid="gr-asof" /></label><DateSlicer from={asOf} onChange={setAsOf} /></>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Banknote size={18} />} label="Gratuity earned" value={fmtAED(n(d?.total))} sub={`${d?.rows.length ?? 0} employees, as of ${fmtDate(asOf)}`} testid="gr-total" />
        <Kpi icon={<Wallet size={18} />} label="Provided through payroll" value={fmtAED(n(d?.accrued))} sub="accrued on approved payrolls" />
        <Kpi icon={<AlertTriangle size={18} />} label="Not yet provided" value={fmtAED(gap)} sub="service before payroll ran here: book it with the opening balances" tone={gap > 0 ? 'amber' : 'green'} testid="gr-gap" />
        <Kpi icon={<FileText size={18} />} label="Provision in the ledger" value={d?.ledger == null ? '—' : fmtAED(n(d.ledger))} sub={d?.ledger == null ? 'Finance sees the ledger' : 'End-of-Service Provision'} />
      </div>
      {settle && <Section title={`Final settlement · ${settle.empNo}`} actions={<Btn onClick={() => setSettle(null)}>Close</Btn>}>
        <SettlementForm empId={settle.empId} name={settle.name} onDone={() => { setSettle(null); void reload() }} onClose={() => setSettle(null)} />
      </Section>}
      <div className="card table-card" data-testid="gr-table"><DataTable tools rows={(d?.rows ?? []).map(r => ({ _id: r.empId, no: r.empNo, name: r.name, branch: r.branchName, joined: r.joinDate, service: r.service, basic: n(r.basic), days: n(r.days), amount: n(r.amount), accrued: n(r.accrued) }))}
        cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'branch', label: 'Branch' }, { key: 'joined', label: 'Joined', type: 'date' }, { key: 'service', label: 'Service' }, { key: 'basic', label: 'Basic', type: 'aed' },
          { key: 'days', label: 'Days earned', type: 'num' }, { key: 'amount', label: 'Gratuity', type: 'aed', total: true }, { key: 'accrued', label: 'Provided', type: 'aed', total: true },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => { const g = d?.rows.find(x => x.empId === r._id); return g?.actions.includes('settle') ? <button className={cx('link', 'small')} onClick={() => setSettle(g)} data-testid={`gr-settle-${g.empNo}`}>Settle</button> : null } }]} empty="No employees." /></div>
      {(d?.settled.length ?? 0) > 0 && <Section title="Final settlements"><div data-testid="gr-settled"><DataTable compact rows={d!.settled.map(s => ({ _id: s.docNo, no: s.docNo, date: s.date, name: `${s.empNo} · ${s.name}`, last: s.lastDay, reason: s.reason, gratuity: n(s.gratuity), leave: n(s.leavePay), adv: n(s.advance), net: n(s.net) }))}
        cols={[{ key: 'no', label: 'Settlement' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'name', label: 'Employee' }, { key: 'last', label: 'Last day', type: 'date' }, { key: 'reason', label: 'Reason' }, { key: 'gratuity', label: 'Gratuity', type: 'aed', total: true },
          { key: 'leave', label: 'Leave pay', type: 'aed', total: true }, { key: 'adv', label: 'Advance', type: 'aed', total: true }, { key: 'net', label: 'Paid', type: 'aed', total: true }]} /></div></Section>}
      <HrNote />
    </div>
  )
}
