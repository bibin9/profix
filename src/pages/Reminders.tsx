import { tAttr } from '../lib/i18n'
import { useState } from 'react'
import { AlertTriangle, BellRing, Ban, Mail, MessageCircle, Send, Users, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { ServerRemindersPage } from './ServerClosing'
import { REMINDER_CHANNELS, REMINDER_GAP, REMINDER_LEVELS, dunning, levelName, liftStop, reminderText, sendAllDue, sendReminder, type ReminderChannel, type ReminderLevel } from '../lib/reminders'
import { paymentRisk } from '../lib/ai'
import { approvalsOn } from '../lib/industry'
import { letterView, printView, printedHtml } from '../lib/printDoc'
import { DataTable } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { AiBadge } from '../components/AiBadge'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { WhatsAppLinkWithPdf, WhatsAppSend } from '../components/WhatsApp'
import { draftForReminder, type WaDraft } from '../lib/whatsapp'
import { FrozenList } from '../drawers/PartyRating'
import { docFile } from '../lib/fileName'

const tone = (l: ReminderLevel) => (l === 1 ? 'blue' : l === 2 ? 'amber' : 'red') as 'blue' | 'amber' | 'red'

/** Finance › Payment Reminders: chase overdue invoices in three steps, friendly, firm and final notice. */
export function RemindersPage() {
  const { server } = useApp()
  return server ? <ServerRemindersPage /> : <DemoRemindersPage />
}

function DemoRemindersPage() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const t = today()
  const rows = dunning(d, t)
  const risk = new Map(paymentRisk(d, t).map(r => [r.id, r]))
  const [pick, setPick] = useState<string | null>(null)
  const [channel, setChannel] = useState<ReminderChannel>('Email')
  const [stop, setStop] = useState(false)
  const [wa, setWa] = useState<WaDraft | null>(null)
  const canPost = can('finance', 'post')
  const due = rows.filter(r => r.due)
  const sel = rows.find(r => r.customer.id === pick)
  const letter = sel?.next ? reminderText(d, sel.customer.id, sel.next, sel.invoices, t) : null
  const history = [...(d.reminders ?? [])].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const stopped = d.customers.filter(c => c.onStop)
  const cust = (id: string) => d.customers.find(c => c.id === id)?.name ?? id

  const printLetter = () => {
    if (!sel || !letter) return
    printView(d, letterView({ kind: 'reminder', title: ['Payment Reminder', 'تذكير بالدفع'], no: levelName(sel.next!), date: t, customerId: sel.customer.id, subject: letter.subject, body: letter.body, file: `Reminder-${sel.customer.code}-${t}` }))
  }
  const record = () => {
    if (!sel?.next) return
    const fin = stop && sel.next === 3
    if (act(dd => sendReminder(dd, sel.customer.id, { channel, stop: fin }, user.id), `${levelName(sel.next)} recorded for ${sel.customer.name}.${fin ? ' The account is on stop.' : ''}`)) { setPick(null); setStop(false) }
  }

  return (
    <div>
      <PageHeader title="Payment Reminders" subtitle={<span className="muted">Chase overdue invoices in three steps that get firmer each time. Each step waits {REMINDER_GAP} days after the one before. A final notice can put the account on stop, so new orders wait for Finance.</span>}
        actions={canPost && due.length ? <Btn variant="primary" icon={<Send size={16} />} disabled={busy} onClick={() => act(dd => sendAllDue(dd, 'Email', user.id), () => `${due.length} reminder${due.length === 1 ? '' : 's'} emailed and recorded. (In the demo no email leaves the browser.)`)} data-testid="rem-send-all">Email all due ({due.length})</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Users size={18} />} label="Customers overdue" value={String(rows.filter(r => r.invoices.length).length)} sub={`${due.length} due a reminder today`} testid="rem-due" />
        <Kpi icon={<AlertTriangle size={18} />} label="Overdue" value={fmtAED(rows.reduce((s, r) => s + r.amount, 0))} sub="past the due date, VAT included" tone="amber" />
        <Kpi icon={<BellRing size={18} />} label="Reminders, 30 days" value={String(history.filter(r => r.date >= addDays(t, -30)).length)} sub={`${history.filter(r => r.date >= addDays(t, -30) && r.level === 3).length} final notices`} />
        <Kpi icon={<Ban size={18} />} label="Accounts on stop" value={String(stopped.length)} sub="new orders wait for Finance" tone={stopped.length ? 'red' : 'teal'} testid="rem-stopped" />
      </div>

      <div className="rem-steps" role="group" aria-label={tAttr('Reminder steps')}>
        {REMINDER_LEVELS.map(l => <div key={l.level} className={`rem-step l${l.level}`}><b>{l.level}. {l.name}</b><small>From {l.from} day{l.from === 1 ? '' : 's'} late, or after the step before goes unanswered</small><span>{l.tone}</span></div>)}
      </div>

      {sel && letter && <Section title={<>{levelName(sel.next!)} to {sel.customer.name}</>} actions={<Btn onClick={() => setPick(null)}>Close</Btn>}>
        <div className="rem-preview" data-testid="rem-preview">
          <div className="rem-letter"><b data-testid="rem-subject">{letter.subject}</b><pre>{letter.body}</pre></div>
          <div className="form-grid">
            <Field label="Send by"><select value={channel} onChange={e => setChannel(e.target.value as ReminderChannel)} data-testid="rem-channel">{REMINDER_CHANNELS.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="To">{channel === 'Email' ? sel.customer.email || 'No email on file' : channel === 'WhatsApp' ? sel.customer.phone || 'No phone on file' : 'Printed letter'}</Field>
            {sel.next === 3 && approvalsOn(d.company) && <Field label="After the final notice" wide><label className="check"><input type="checkbox" checked={stop} onChange={e => setStop(e.target.checked)} data-testid="rem-stop" /> Put the account on stop: new orders are held until Finance releases them</label></Field>}
          </div>
          <div className="inline-form">
            {channel === 'Email' ? <a className="btn" href={letter.mailto} data-testid="rem-open-email"><Mail size={16} /> Open email draft</a>
              : channel === 'WhatsApp' ? <>{d.whatsapp && <Btn variant="primary" icon={<MessageCircle size={16} />} disabled={busy || !sel.due} onClick={() => setWa({ ...draftForReminder(d, sel.customer.id, sel.next!, sel.invoices.map(x => x.inv.no), sel.amount, addDays(t, 7)), attachment: `${docFile(d.company, { no: `Reminder-${sel.customer.code}-${t}`, party: sel.customer.name })}.pdf` })} data-testid="rem-wa-send">Send on WhatsApp and record</Btn>}
                <WhatsAppLinkWithPdf key={`${sel.customer.id}-${sel.next}`} href={letter.whatsapp} pdf={() => printedHtml(printLetter)} name={`${docFile(d.company, { no: `Reminder-${sel.customer.code}-${t}`, party: sel.customer.name })}.pdf`} testid="rem-open-wa"><MessageCircle size={16} /> Open in WhatsApp</WhatsAppLinkWithPdf></>
              : <Btn icon={<Eye size={16} />} onClick={printLetter} data-testid="rem-print">Preview letter</Btn>}
            <Btn variant="primary" icon={<Send size={16} />} disabled={busy || !sel.due} onClick={record} data-testid="rem-send">Record as sent</Btn>
            <span className="small muted">Send it first, then record it, so the next step and the history are right.</span>
          </div>
        </div>
      </Section>}
      {wa && sel && <WhatsAppSend draft={wa} pdf={() => printedHtml(printLetter)} onClose={() => { setWa(null); setPick(null); setStop(false) }}
        onSent={m => { if (m.status !== 'Failed' && sel.next && sel.due) { const fin = stop && sel.next === 3; act(dd => sendReminder(dd, sel.customer.id, { channel: 'WhatsApp', stop: fin }, user.id), `${levelName(sel.next)} sent on WhatsApp and recorded for ${sel.customer.name}.${fin ? ' The account is on stop.' : ''}`) } }} />}

      <Section title="Overdue customers" actions={<span className="small muted">Sorted with reminders due first. <AiBadge label="AI risk" /> is how likely they are to pay late.</span>}>
        <div data-testid="rem-list"><DataTable tools cols={[
          { key: 'name', label: 'Customer' },
          { key: 'amount', label: 'Overdue', type: 'aed', total: true },
          { key: 'n', label: 'Invoices', type: 'num' },
          { key: 'oldest', label: 'Oldest, days late', type: 'num' },
          { key: 'last', label: 'Last reminder', render: r => r.lastLevel ? <span><Badge tone={tone(r.lastLevel as ReminderLevel)}>{levelName(r.lastLevel as ReminderLevel)}</Badge> <span className="small muted">{fmtDate(String(r.lastDate))}</span></span> : <span className="muted small">None yet</span>, value: r => String(r.lastDate ?? '') },
          { key: 'risk', label: 'Risk', render: r => r.risk ? <Badge tone={r.risk === 'High' ? 'red' : r.risk === 'Medium' ? 'amber' : 'green'}>{String(r.risk)}</Badge> : null },
          { key: 'nextName', label: 'Next step', render: r => r.stopped && !r.amount ? <Badge tone="green">Paid up</Badge> : r.next ? (r.due ? <Badge tone={tone(r.next as ReminderLevel)}>{String(r.nextName)}</Badge> : <span className="small muted">{String(r.nextName)} from {fmtDate(String(r.from))}</span>) : <span className="small bad-text">Call them or pass to collections</span> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => <span className="rem-acts">
            {canPost && r.next && r.due ? <button className="link small" onClick={() => { setPick(String(r._id)); setStop(false) }} data-testid={`rem-open-${r._id}`}>Prepare</button> : null}
            {canPost && r.stopped ? <button className="link small" onClick={() => act(dd => liftStop(dd, String(r._id), user.id), 'Stop lifted: new orders go through as normal.')} data-testid={`rem-lift-${r._id}`}>Lift stop</button> : null}
            <button className="link small" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: String(r._id) })}>Customer</button></span> },
        ]} rows={rows.map(r => ({ _id: r.customer.id, name: r.customer.name + (r.customer.onStop ? ' · on stop' : ''), stopped: !!r.customer.onStop, amount: r.amount, n: r.invoices.length, oldest: r.oldest, lastLevel: r.last?.level, lastDate: r.last?.date, risk: risk.get(r.customer.id)?.level, next: r.next, nextName: r.next ? levelName(r.next) : '', due: r.due, from: r.from }))} empty="Nothing is overdue. Every customer is paid up." /></div>
      </Section>

      <FrozenList />
      <Section title="Reminders sent">
        <div data-testid="rem-history"><DataTable compact cols={[
          { key: 'no', label: 'Reminder' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'cust', label: 'Customer' },
          { key: 'level', label: 'Step', render: r => <Badge tone={tone(r.lvl as ReminderLevel)}>{String(r.level)}</Badge> },
          { key: 'channel', label: 'Sent by' }, { key: 'invoices', label: 'Invoices' }, { key: 'amount', label: 'Overdue then', type: 'aed' },
          { key: 'stop', label: 'Account on stop' }, { key: 'by', label: 'By' },
        ]} rows={history.map(r => ({ _id: r.id, no: r.no, date: r.date, cust: cust(r.customerId), lvl: r.level, level: levelName(r.level), channel: r.channel, invoices: r.invoiceIds.map(id => d.invoices.find(i => i.id === id)?.no ?? '').join(', '), amount: r.amount, stop: r.stop ? 'Yes' : '', by: d.users.find(u => u.id === r.by)?.name ?? '' }))} empty="No reminders sent yet." /></div>
      </Section>
    </div>
  )
}
