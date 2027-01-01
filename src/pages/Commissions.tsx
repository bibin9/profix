import { tAttr, t as tr, tf } from '../lib/i18n'
import { useState } from 'react'
import { BadgePercent, CheckCircle2, Target, Wallet } from 'lucide-react'
import { useApp } from '../lib/store'
import { approveCommissions, commissionsFor, monthLabel, payMonthFor, plans, runFor, setPlan } from '../lib/commissions'
import { monthOf, prevMonth } from '../lib/hr'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { fmtAED, monthInFull, round2, today } from '../lib/util'

/** Sales › Sales Commissions: what each salesperson earned on money collected, approved once a month into payroll. */
export function CommissionsPage() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const cur = monthOf(today())
  const months = [cur]; for (let i = 0; i < 5; i++) months.push(prevMonth(months[months.length - 1]))
  const [month, setMonth] = useState(prevMonth(cur))
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ empId: string; rate: string; target: string; bonusRate: string } | null>(null)
  const run = runFor(d, month)
  const lines = run ? run.lines : commissionsFor(d, month)
  const total = round2(lines.reduce((s, l) => s + l.commission, 0)), collected = round2(lines.reduce((s, l) => s + l.collected, 0))
  const payMonth = run?.payMonth ?? payMonthFor(d, month)
  const payroll = d.payrolls.find(r => r.month === payMonth)
  const emp = (id: string) => d.employees.find(e => e.id === id)?.name ?? id
  const canApprove = can('finance', 'post')
  const sel = lines.find(l => l.empId === open)

  return (
    <div>
      <PageHeader title="Sales Commissions" subtitle={<span className="muted">{tr('Each salesperson earns a share of what their customers actually pay, VAT taken out, with a higher rate above their monthly target. Approve a month once and it is paid with the next payroll.')}</span>}
        actions={<select value={month} onChange={e => { setMonth(e.target.value); setOpen(null) }} aria-label={tAttr('Month')} data-testid="com-month">{months.map(m => <option key={m} value={m}>{monthLabel(m)}{m === cur ? ' (so far)' : ''}</option>)}</select>} />
      <div className="kpis kpis-4">
        <Kpi icon={<Wallet size={18} />} label="Collected" value={fmtAED(collected)} sub={tf("on salespeople's invoices, {month}", { month: monthInFull(month) })} />
        <Kpi icon={<BadgePercent size={18} />} label="Commission" value={fmtAED(total)} sub={`${lines.filter(l => l.commission > 0).length} salespeople`} testid="com-total" />
        <Kpi icon={<Target size={18} />} label="On target" value={`${lines.filter(l => { const p = plans(d).find(x => x.empId === l.empId); return p && p.target && l.collected >= p.target }).length} of ${plans(d).length}`} sub="collected at least the target" />
        <Kpi icon={<CheckCircle2 size={18} />} label={run ? 'Approved' : 'Not approved yet'} value={run ? run.no : '—'} sub={`Paid with ${monthLabel(payMonth)} payroll${payroll ? ` (${payroll.no}, ${payroll.status.toLowerCase()})` : ''}`} tone={run ? 'green' : 'amber'} testid="com-status" />
      </div>

      <Section title={tf('Commission for {month}', { month: monthInFull(month) })} actions={!run && canApprove ? <Btn variant="primary" disabled={busy || total <= 0} onClick={() => act(dd => approveCommissions(dd, month, user.id), `Commissions approved: ${fmtAED(total)} goes into the ${monthLabel(payMonth)} payroll.`)} data-testid="com-approve">Approve and send to payroll</Btn> : run ? <Badge tone="green">{tf('Approved {no}', { no: run.no })}</Badge> : undefined}>
        <div data-testid="com-table"><DataTable tools cols={[
          { key: 'name', label: 'Salesperson' },
          { key: 'plan', label: 'Plan' },
          { key: 'collected', label: 'Collected (before VAT)', type: 'aed', total: true },
          { key: 'progress', label: 'Of target', type: 'pct' },
          { key: 'n', label: 'Payments', type: 'num' },
          { key: 'commission', label: 'Commission', type: 'aed', total: true },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => <button className="link small" onClick={() => setOpen(open === r._id ? null : String(r._id))} data-testid={`com-open-${r._id}`}>{open === r._id ? 'Hide' : 'Details'}</button> },
        ]} rows={lines.map(l => { const p = plans(d).find(x => x.empId === l.empId); return { _id: l.empId, name: emp(l.empId), plan: p ? `${p.rate}%${p.target ? `, ${p.bonusRate}% above ${fmtAED(p.target)}` : ''}` : 'No plan', collected: l.collected, progress: p?.target ? l.collected / p.target : null, n: l.invoices.length, commission: l.commission } })} empty="No salespeople have a commission plan yet." /></div>
        {sel && <div data-testid="com-detail"><h4>{tf('{name}: payments that earned commission', { name: emp(sel.empId) })}</h4><DataTable compact cols={[
          { key: 'date', label: 'Paid on', type: 'date' }, { key: 'pay', label: 'Receipt' }, { key: 'inv', label: 'Invoice' }, { key: 'cust', label: 'Customer' }, { key: 'net', label: 'Collected (before VAT)', type: 'aed', total: true },
        ]} rows={sel.invoices.map((x, i) => { const inv = d.invoices.find(v => v.id === x.invoiceId); return { _id: String(i), invId: x.invoiceId, date: x.date, pay: x.paymentNo, inv: inv?.no ?? '', cust: d.customers.find(c => c.id === inv?.customerId)?.name ?? '', net: x.net } })} onRowClick={r => openDrawer({ kind: 'invoice', id: String(r.invId) })} empty="Nothing collected for this salesperson this month." /></div>}
        <p className="small muted">{tr("Who earns it: the owner of the quotation the order came from, otherwise the customer's salesperson (set on the customer). Till sales and group companies earn none. Only money received counts, so an unpaid invoice earns nothing until it is paid.")}</p>
      </Section>

      <Section title="Commission plans">
        {edit && <div className="inline-form" data-testid="com-plan-edit">
          <b>{emp(edit.empId)}</b>
          <label className="tf"><span>{tr('Rate %')}</span><input value={edit.rate} onChange={e => setEdit({ ...edit, rate: e.target.value })} inputMode="decimal" data-testid="com-rate" /></label>
          <label className="tf"><span>{tr('Monthly target')}</span><input value={edit.target} onChange={e => setEdit({ ...edit, target: e.target.value })} inputMode="decimal" data-testid="com-target" /></label>
          <label className="tf"><span>{tr('Rate above target %')}</span><input value={edit.bonusRate} onChange={e => setEdit({ ...edit, bonusRate: e.target.value })} inputMode="decimal" data-testid="com-bonus" /></label>
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => setPlan(dd, { empId: edit.empId, rate: Number(edit.rate), target: Number(edit.target) || 0, bonusRate: Number(edit.bonusRate) || Number(edit.rate) }), 'Commission plan saved.')) setEdit(null) }} data-testid="com-plan-save">Save plan</Btn>
          <Btn onClick={() => setEdit(null)}>Cancel</Btn>
        </div>}
        <DataTable compact cols={[
          { key: 'name', label: 'Salesperson' }, { key: 'rate', label: 'Rate', render: r => `${r.rate}%` }, { key: 'target', label: 'Monthly target', type: 'aed' }, { key: 'bonus', label: 'Rate above target', render: r => `${r.bonus}%` },
          { key: 'customers', label: 'Customers', type: 'num' },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => canApprove ? <button className="link small" onClick={() => setEdit({ empId: String(r._id), rate: String(r.rate), target: String(r.target), bonusRate: String(r.bonus) })} data-testid={`com-edit-${r._id}`}>{tr('Change')}</button> : null },
        ]} rows={plans(d).map(p => ({ _id: p.empId, name: emp(p.empId), rate: p.rate, target: p.target, bonus: p.bonusRate, customers: d.customers.filter(c => c.salesRep === p.empId).length }))} />
        <p className="small muted">{tr('Example: at 2% up to AED 120,000 and 3% above, collecting AED 150,000 earns 2,400 + 900 = AED 3,300.')}</p>
      </Section>
    </div>
  )
}
