import { t as tx } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { CreditCard, Plane, FileSignature } from 'lucide-react'
import { useApp } from '../lib/store'
import { SEPARATIONS, CARD_PROVIDERS, computeSettlement, postSettlement, paySettlement, issuePayrollCard, payToBank, wpsAccount, startMission, renewMission, missionWorkers, type Separation, type SettlementInput, type CardProvider } from '../lib/eos'
import { countryOf } from '../lib/country'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, Section, Field, Badge } from '../components/ui'
import { fmtAED, fmtDate, today, cx } from '../lib/util'

/** End of Service page: work out and post a final settlement. */
export function FinalSettlement() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const active = d.employees.filter(e => e.status !== 'Left')
  const [empId, setEmp] = useState('')
  const [p, setP] = useState<SettlementInput>({ lastDay: today(), reason: 'Resignation', noticeDays: 30, noticeServed: 30, unpaidDays: 0, daysUnpaidThisMonth: Number(today().slice(8, 10)), airTicket: 0, otherDeductions: 0 })
  let preview: ReturnType<typeof computeSettlement> | null = null, err = ''
  if (empId) { try { preview = computeSettlement(d, empId, p) } catch (e) { err = (e as Error).message } }
  const set = <K extends keyof SettlementInput>(k: K, v: SettlementInput[K]) => setP({ ...p, [k]: v })
  const num = (k: keyof SettlementInput, label: string, hint?: string) => <Field label={label} hint={hint}><input type="number" min={0} value={p[k] as number} onChange={x => set(k, Number(x.target.value) as never)} data-testid={`fs-${k}`} /></Field>
  const list = [...(d.settlements ?? [])].reverse()
  if (countryOf(d.company).id !== 'ae') return null
  return (
    <>
      <Section title={<span><FileSignature size={16} aria-hidden /> Final settlement</span>}>
        <p className="small muted">Under the 2021 UAE labour law, resignation and termination earn the same gratuity; dismissal under Article 44 forfeits it. Leave is encashed on basic pay; whoever cuts the notice short pays the other for the days not worked.</p>
        <div className="form-grid" data-testid="fs-form">
          <Field label="Employee"><select value={empId} onChange={x => setEmp(x.target.value)} data-testid="fs-emp"><option value="">{tx('Choose…')}</option>{active.map(e => <option key={e.id} value={e.id}>{e.name} · {e.designation}</option>)}</select></Field>
          <Field label="Reason"><select value={p.reason} onChange={x => set('reason', x.target.value as Separation)} data-testid="fs-reason">{SEPARATIONS.map(s => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Last working day"><input type="date" value={p.lastDay} onChange={x => set('lastDay', x.target.value)} /></Field>
          {num('noticeDays', 'Notice period (days)', '30 to 90')}
          {num('noticeServed', 'Notice days worked')}
          {num('daysUnpaidThisMonth', 'Days worked, not yet paid')}
          {num('unpaidDays', 'Unpaid leave in service', 'Taken off the service period')}
          {num('airTicket', 'Air ticket (AED)')}
          {num('otherDeductions', 'Other deductions (AED)')}
        </div>
        {err && <p className="warn-text small">{err}</p>}
        {preview && <div className="fs-preview" data-testid="fs-preview">
          <table className="dt compact"><tbody>
            {preview.lines.map(l => <tr key={l.label}><td><b>{l.label}</b><br /><span className="small muted">{l.basis}</span></td><td className={cx('num', l.amount < 0 && 'neg')}>{fmtAED(l.amount)}</td></tr>)}
            <tr className="fs-net"><td><b>Net payable</b> <span className="small muted">· service {preview.service.text}</span></td><td className="num" data-testid="fs-net"><b>{fmtAED(preview.net)}</b></td></tr>
          </tbody></table>
          {can('hr', 'post') && <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => postSettlement(dd, empId, p, user.id), 'Final settlement posted; the employee is marked as left.')) setEmp('') }} data-testid="fs-post">Post final settlement</Btn>}
        </div>}
      </Section>
      {list.length > 0 && <Section title="Settlements">
        <DataTable compact cols={[{ key: 'no', label: 'No.' }, { key: 'name', label: 'Employee' }, { key: 'reason', label: 'Reason' }, { key: 'last', label: 'Last day', type: 'date' }, { key: 'service', label: 'Service' }, { key: 'net', label: 'Net', type: 'aed' },
          { key: 'paid', label: 'Paid', render: r => r.paid ? <span>{fmtDate(String(r.paid))}</span> : can('finance', 'post') ? <button className="link small" onClick={e => { e.stopPropagation(); act(dd => paySettlement(dd, String(r._id), '1110', user.id), 'Paid from the bank.') }} data-testid={`fs-pay-${r.no}`}>Pay from bank</button> : <Badge tone="amber">Due</Badge> }]}
          rows={list.map(s => ({ _id: s.id, no: s.no, name: d.employees.find(e => e.id === s.empId)?.name ?? s.empId, empId: s.empId, reason: s.reason, last: s.lastDay, service: s.service, net: s.net, paid: s.paidOn ?? '' }))}
          onRowClick={r => openDrawer({ kind: 'employee', id: String(r.empId) })} />
      </Section>}
    </>
  )
}

/** Payroll page: how each person is paid through WPS, bank account or payroll card. */
export function SalaryAccounts() {
  const { idx, act, user, can } = useApp()
  const d = idx.data
  const [iban, setIban] = useState<{ id: string; v: string } | null>(null)
  const active = d.employees.filter(e => e.status !== 'Left')
  const cards = active.filter(e => e.payMethod === 'card').length
  if (!countryOf(d.company).payroll.payrollCards) return null
  return (
    <Section title={<span><CreditCard size={16} aria-hidden /> Salary accounts for WPS</span>}>
      <p className="small muted">{active.length - cards} paid to bank accounts, {cards} on payroll cards. Staff without a bank account get a prepaid card from a WPS agent; the card account and the agent's routing code go into the same salary file.</p>
      {iban && <div className="inline-form"><input value={iban.v} onChange={x => setIban({ ...iban, v: x.target.value })} placeholder="AE07 0331 2345 6789 0123 456" aria-label="IBAN" data-testid="sa-iban" /><Btn variant="primary" onClick={() => { if (act(dd => payToBank(dd, iban.id, iban.v, user.id), 'Salary moved to the bank account.')) setIban(null) }} data-testid="sa-iban-save">Save</Btn><Btn onClick={() => setIban(null)}>Cancel</Btn></div>}
      <DataTable compact cols={[{ key: 'name', label: 'Employee' }, { key: 'designation', label: 'Role' }, { key: 'method', label: 'Paid to', render: r => r.method === 'card' ? <Badge tone="blue">Payroll card</Badge> : <Badge>Bank</Badge> }, { key: 'via', label: 'Bank / agent' }, { key: 'acct', label: 'Account' }, { key: 'routing', label: 'Routing' },
        ...(can('hr', 'create') ? [{ key: 'x', label: '', noSort: true, noCsv: true, render: (r: Row) => r.method === 'card'
          ? <button className="link small" onClick={() => setIban({ id: String(r._id), v: '' })}>Move to bank</button>
          : <select value="" onChange={x => x.target.value && act(dd => issuePayrollCard(dd, String(r._id), x.target.value as CardProvider, user.id), 'Payroll card issued.')} aria-label={`Issue a payroll card to ${r.name}`} data-testid={`sa-card-${r._id}`}><option value="">{tx('Issue card…')}</option>{CARD_PROVIDERS.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select> }] : [])]}
        rows={active.map(e => { const a = wpsAccount(e); return { _id: e.id, name: e.name, designation: e.designation, method: e.payMethod ?? 'bank', via: a.via, acct: a.account ? `••••${a.account.slice(-4)}` : '—', routing: a.routing } })} />
    </Section>
  )
}

/** Visas page: mission (project) visa workers. */
export function MissionVisas() {
  const { idx, act, user, can, openDrawer } = useApp()
  const d = idx.data
  const list = missionWorkers(d)
  const projects = (d.projects ?? []).filter(p => p.status === 'Open')
  const [f, setF] = useState({ empId: '', projectId: projects[0]?.id ?? '', start: today() })
  if (countryOf(d.company).id !== 'ae') return null
  return (
    <Section title={<span><Plane size={16} aria-hidden /> Mission visas</span>}>
      <p className="small muted">Temporary workers brought in for a project on a 90-day mission permit, renewable once. Each is tied to the project they work on.</p>
      <DataTable compact cols={[{ key: 'name', label: 'Worker' }, { key: 'project', label: 'Project' }, { key: 'start', label: 'From', type: 'date' }, { key: 'until', label: 'Until', type: 'date' },
        { key: 'left', label: 'Days left', type: 'num', render: r => <b className={Number(r.left) < 15 ? 'neg' : ''}>{String(r.left)}</b> },
        { key: 'x', label: '', noSort: true, noCsv: true, render: r => r.renewed ? <span className="small muted">Renewed once</span> : can('hr', 'create') ? <button className="link small" onClick={e => { e.stopPropagation(); act(dd => renewMission(dd, String(r._id), user.id), 'Mission visa renewed for 90 days.') }} data-testid={`mv-renew-${r._id}`}>Renew 90 days</button> : null }]}
        rows={list.map(m => ({ _id: m.e.id, name: m.e.name, project: m.project ? `${m.project.no} ${m.project.name}` : '—', start: m.e.missionStart ?? '', until: m.e.visaExpiry, left: m.daysLeft, renewed: !!m.e.missionRenewed }))}
        onRowClick={r => openDrawer({ kind: 'employee', id: String(r._id) })} highlight={r => Number(r.left) < 15} empty="No mission visa workers." />
      {can('hr', 'create') && projects.length > 0 && <div className="inline-form mv-form" data-testid="mv-form">
        <select value={f.empId} onChange={x => setF({ ...f, empId: x.target.value })} aria-label={tAttr('Worker')} data-testid="mv-emp"><option value="">{tx('Worker…')}</option>{d.employees.filter(e => e.status !== 'Left' && e.visaType !== 'Mission' && e.visaType !== 'National').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
        <select value={f.projectId} onChange={x => setF({ ...f, projectId: x.target.value })} aria-label={tAttr('Project')}>{projects.map(p => <option key={p.id} value={p.id}>{p.no} {p.name}</option>)}</select>
        <input type="date" value={f.start} onChange={x => setF({ ...f, start: x.target.value })} aria-label={tAttr('Start')} />
        <Btn variant="primary" onClick={() => act(dd => startMission(dd, f.empId, { projectId: f.projectId, start: f.start }, user.id), 'Mission visa recorded for 90 days.')} data-testid="mv-start">Start mission visa</Btn>
      </div>}
    </Section>
  )
}
