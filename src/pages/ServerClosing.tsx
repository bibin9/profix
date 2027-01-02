import { useReading } from '../lib/useReading'
import { SlideSide } from '../components/Slide'
import { FiltersBtn, ReportFilters, useReportList } from '../components/ReportFilters'
import { DateSlicer } from '../components/DateSlicer'
import { useEffect, useState } from 'react'
import { AlertTriangle, Ban, BellRing, CalendarCheck, CheckCircle2, Lock, Mail, MessageCircle, Send, Unlock, Users, Wallet, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import {
  statementsOnServer, statementOnServer, outstandingOnServer, type SOutstanding, currencyStatementOnServer, type SCurStatement, monthlyAgeingOnServer, remindersOnServer, sendReminderOnServer, sendDueRemindersOnServer, liftStopOnServer,
  periodCloseOnServer, closeBooksOnServer, reopenBooksOnServer,
  type SStatementRow, type SStatement, type SMonthlyAgeing, type SDunningRow, type SReminderSent, type SPeriodClose,
} from '../lib/server'
import { REMINDER_GAP, REMINDER_LEVELS, REMINDER_CHANNELS, levelName, reminderText, type ReminderChannel, type ReminderLevel } from '../lib/reminders'
import { letterView, printView, printedHtml } from '../lib/printDoc'
import { currencyView, ledgerView } from '../lib/statementPaper'
import { ageingLabel, companyPaper } from '../lib/paperView'
import { ageingRows } from '../lib/customerPaper'
import { AgeBucketPicker } from '../components/AgeBucketPicker'
import { boundsKey, boundsOf } from '../lib/ageBuckets'
import { currencyDp } from '../lib/currency'
import { useExcelBar } from '../components/ReportShare'
import { WhatsAppButton, WhatsAppLinkWithPdf, WhatsAppSend } from '../components/WhatsApp'
import { draftForReminder, draftForPartyStatement, type WaDraft } from '../lib/whatsapp'
import { useOwnWhatsApp } from '../lib/exportActions'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { fiscalYear } from '../lib/tax'
import type { Invoice } from '../lib/types'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Badge, Field, EmptyState } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { addDays, cx, fmtAED, fmtAEDShort, fmtDate, letterDate, today } from '../lib/util'
import { WrapSelect } from '../components/MasterSelect'
import { FrozenList } from '../drawers/PartyRating'
import { docFile } from '../lib/fileName'
import { usePartyOnPage } from '../lib/exportActions'

/* Functionality list item 4 on the server: statements of account and monthly ageing read from the server's books,
   payment reminders and period close save there. The screens keep the demo's layout and test ids; each action
   button shows only when the server says it is the next step for this user. */

const n = (x: string | null | undefined) => Number(x ?? 0)
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
const lastMonth = () => addDays(`${today().slice(0, 7)}-01`, -1).slice(0, 7)

/* ---------------- statements of account ---------------- */
export function ServerStatementsPage() {
  const accounts = useReportList()
  const { idx, can } = useApp()
  const t = today()
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer')
  const [pid, setPid] = useState('')
  const [from, setFrom] = useState(fiscalYear(idx.data, t).from)
  const [to, setTo] = useState(t)
  const [list, setList] = useState<SStatementRow[]>([])
  const [s, setS] = useState<SStatement | null>(null)
  // what is unpaid at the end of the period, for the ageing in the company's own periods
  const [open, setOpen] = useState<SOutstanding | null>(null)
  const [err, setErr] = useState('')
  // MC-07: the same statement with each entry's currency, what is open in each currency and the consolidated balance
  const [view, setView] = useState<'base' | 'currency'>('base')
  const [curF, setCurF] = useState('')
  const [cs, setCs] = useState<SCurStatement | null>(null)
  useEffect(() => { statementsOnServer(kind).then(r => { setList(r); setErr('') }, e => { setList([]); setErr((e as Error).message) }) }, [kind, idx.data])
  const parties = kind === 'customer' ? idx.data.customers : idx.data.suppliers
  // BRD v1.3 BR-73: a company prints as M/s <name> on its statement
  const cur = pid || list[0]?.partyId || ''
  useEffect(() => { if (cur && from <= to) Promise.all([statementOnServer(kind, cur, from, to), outstandingOnServer(kind, cur, to)]).then(([a, b]) => { setS(a); setOpen(b) }, () => setS(null)); else setS(null) }, [kind, cur, from, to, idx.data])
  const st = s && s.party.id === cur ? s : null, os = open && open.party.id === cur ? open : null
  // 26 Dec: the periods for this statement, on the screen and on its preview, PDF and WhatsApp; the company's own until changed
  const [picked, setPicked] = useState<string | null>(null)
  const ages = picked ? boundsOf(picked) : companyPaper(idx.data.company).ageing
  const aging = ageingRows((os?.docs ?? []).map(x => ({ days: x.days, amount: n(x.balance) })), ages)
  useEffect(() => { if (cur && from <= to) currencyStatementOnServer(kind, cur, from, to, curF || undefined).then(setCs, () => setCs(null)); else setCs(null) }, [kind, cur, from, to, curF, idx.data])
  const cst = cs && cs.party.id === cur ? cs : null
  const foreign = !!cst && (cst.outstandingByCurrency.some(o => o.currency !== cst.base) || cst.entries.some(e => e.currency !== cst.base) || !!curF)
  const printCur = () => { if (st && cst) printView(idx.data, { ...currencyView(idx.data, kind, st, os, cst, curF), ageing: ages }) }
  const body = st ? [`Dear ${st.party.contact || 'Sir or Madam'},`, '', `Please find your statement of account from ${letterDate(from)} to ${letterDate(to)}.`, `Balance ${kind === 'customer' ? 'due' : 'owed to you'}: ${fmtAED(n(st.closing))}.`, '',
    ...st.lines.map(l => `${letterDate(l.date)}  ${l.doc}  ${l.memo}  ${n(l.debit) ? fmtAED(n(l.debit)) : ''}${n(l.credit) ? ` (${fmtAED(n(l.credit))})` : ''}`), '', `Accounts team, ${idx.data.company.name}`].join('\n') : ''
  // on WhatsApp: a short message with the balance to the customer's number, and the statement as a PDF
  const [wa, setWa] = useState(false)
  const mayWa = !!st && can('finance', 'export') && parties.some(c => c.id === cur)
  useOwnWhatsApp(mayWa ? () => setWa(true) : null)
  usePartyOnPage(st?.party.name)
  // 26 Dec: one WhatsApp button. The one beside Export above the page sends this statement; without that bar the page has its own
  const bar = useExcelBar()
  const waDraft = () => draftForPartyStatement(idx.data, kind, cur, from, to, n(st!.closing)), waPdf = () => printedHtml(view === 'currency' ? printCur : print)
  const print = () => { if (st) printView(idx.data, { ...ledgerView(idx.data, kind, st, os), ageing: ages }) }
  return (
    <div>
      <PageHeader title="Statements of Account" subtitle={<span className="muted">{tr('Everything in the books with one customer or supplier in date order, with a running balance and ageing. Print it or email it.')}</span>}
        actions={st ? <><Btn icon={<Eye size={16} />} onClick={view === 'currency' ? printCur : print} data-testid="soa-print">Preview / PDF</Btn>
          {kind === 'customer' && <a className={cx('btn btn-primary', (!st.party.email || !can('finance', 'export')) && 'btn-denied')} href={`mailto:${encodeURIComponent(st.party.email)}?subject=${encodeURIComponent(`Statement of account · ${idx.data.company.name}`)}&body=${encodeURIComponent(body)}`} data-testid="soa-email" onClick={e => { if (!can('finance', 'export')) e.preventDefault() }}><Mail size={16} /> {tf('Email to {contact}', { contact: st.party.contact || st.party.name })}</a>}
          {mayWa && !bar && <WhatsAppButton perm={['finance', 'export']} testid="soa-wa" draft={waDraft} pdf={waPdf} />}</> : undefined} />
      {wa && mayWa && <WhatsAppSend draft={waDraft()} pdf={waPdf} onClose={() => setWa(false)} />}
      {err && <p className="banner warn small">{err}</p>}
      <ReportFilters testid="soa-filters" clear={{ to: [fiscalYear(idx.data, t).from, t], on: !!picked && picked !== boundsKey(companyPaper(idx.data.company).ageing), go: () => { setPicked(null); setFrom(fiscalYear(idx.data, t).from); setTo(t); setView('base'); setCurF('') } }} side={accounts} sideLabel="Open balances" sideTestid="soa-list"><div className="toolbar slim">
        <label className="tf"><span>{tr(kind === 'customer' ? 'Customer' : 'Supplier')}</span><WrapSelect value={cur} onChange={e => setPid(e.target.value)} data-testid="soa-party" data-rec-kind={kind}>{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></label>
        <label className="tf"><span>{tr('From')}</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="soa-from" /></label>
        <label className="tf"><span>{tr('To')}</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} /><FiltersBtn />
        <div className="seg" role="tablist" data-rf="0">{(['customer', 'supplier'] as const).map(o => <button key={o} role="tab" aria-selected={kind === o} className={kind === o ? 'on' : ''} onClick={() => { setKind(o); setPid('') }}>{tr(o === 'customer' ? 'Customers' : 'Suppliers')}</button>)}</div>
        {foreign && <div className="seg" role="tablist" data-testid="soa-view">{(['base', 'currency'] as const).map(o => <button key={o} role="tab" aria-selected={view === o} className={view === o ? 'on' : ''} onClick={() => setView(o)} data-testid={`soa-view-${o}`}>{o === 'base' ? `In ${cst?.base ?? 'base'}` : 'By currency'}</button>)}</div>}
        {foreign && view === 'currency' && <label className="tf"><span>{tr('Currency')}</span><select value={curF} onChange={e => setCurF(e.target.value)} data-testid="soa-currency"><option value="">{tr('All currencies')}</option>{[...new Set([cst!.base, ...cst!.outstandingByCurrency.map(o => o.currency), ...cst!.entries.map(e => e.currency), ...(curF ? [curF] : [])])].map(c => <option key={c} value={c}>{c}</option>)}</select></label>}
        <AgeBucketPicker key={boundsKey(ages)} value={boundsKey(ages)} onChange={setPicked} testid="soa-age-buckets" />
      </div></ReportFilters>
      <div className={cx('soa-layout', accounts.off && 'list-away')}>
        <SlideSide s={accounts} stack={900} label="Open balances" away="Slide the open balances away" back="Slide the open balances back" testid="soa-list" bare><Section title={`Open balances (${list.length})`} className="soa-list">
          {list.map(x => <button key={x.partyId} className={cx('soa-pick', x.partyId === cur && 'on')} onClick={() => { setPid(x.partyId); accounts.picked() }} data-testid={`soa-pick-${x.partyId}`}><span>{x.name}</span><b>{fmtAED(n(x.open))}</b>{n(x.overdue) > 0 && <small className="bad-text">{tf('{overdue} overdue', { overdue: fmtAED(n(x.overdue)) })}</small>}</button>)}
        </Section></SlideSide>
        {st ? <div>
          <div className="soa-head card">
            <div><small>{tf('Opening {from}', { from: fmtDate(from) })}</small><b>{fmtAED(n(st.opening))}</b></div>
            <div><small>{tr('Debits')}</small><b>{fmtAED(n(st.debits))}</b></div>
            <div><small>{tr('Credits')}</small><b>{fmtAED(n(st.credits))}</b></div>
            <div className="soa-close"><small>{tf('Balance {to}', { to: fmtDate(to) })}</small><b data-testid="soa-closing">{fmtAED(n(st.closing))}</b></div>
            {n(st.pdcHeld) > 0 && <div><small>{tr('Post-dated cheques')}</small><b>{fmtAED(n(st.pdcHeld))}</b></div>}
          </div>
          {foreign && cst && <div className="aging-strip" data-testid="soa-by-currency">{cst.outstandingByCurrency.map(o => <div key={o.currency} className={cx(n(o.overdue) > 0 && 'late')}><small>{tf('Open in {currency}{overdue}', { currency: o.currency, overdue: n(o.overdue) > 0 ? ` · ${tf('{overdue} overdue', { overdue: o.overdue })}` : '' })}</small><b>{o.currency} {Number(o.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}</b><small className="muted">= {fmtAED(n(o.baseEquivalent))}</small></div>)}
            <div className="soa-close"><small>{tf('Consolidated ({base})', { base: cst.base })}</small><b data-testid="soa-consolidated">{fmtAED(n(cst.consolidatedBase))}</b>{n(cst.reconciliation.onAccount) !== 0 && <small className="muted">{tf('incl. {onAccount} on account', { onAccount: fmtAED(n(cst.reconciliation.onAccount)) })}</small>}</div></div>}
          <div className="aging-strip" data-testid="soa-aging" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>{aging.map(a => <div key={a.label} className={cx(a.amount > 0 && a.late && 'late')}><small>{ageingLabel(a.label)}</small><b>{fmtAED(a.amount)}</b></div>)}</div>
          {view === 'currency' && foreign && cst ? <div className="card table-card" data-testid="soa-currency-table"><DataTable tools rows={[{ _id: 'open', date: from, doc: '', currency: '', foreign: '', rate: '', memo: 'Opening balance', debit: null, credit: null, xd: '', due: '', late: null, balance: n(cst.opening) }, ...cst.entries.map((e, i) => ({ _id: String(i), date: e.date, doc: e.docNo, currency: e.currency, foreign: e.foreignAmount ?? '', rate: e.rate, memo: e.memo, debit: n(e.debit) || null, credit: n(e.credit) || null, xd: e.exchangeAdjustment ? 'Revaluation' : e.exchangeDifference ?? '', due: e.dueDate ?? '', late: e.overdueDays || null, balance: n(e.balance) }))]}
            cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'currency', label: 'Currency' }, { key: 'foreign', label: 'Amount in currency', cls: 'num', render: r => r.foreign === '' ? <span className="muted">—</span> : Number(r.foreign).toLocaleString('en-US', { minimumFractionDigits: currencyDp(String(r.currency)), maximumFractionDigits: 3 }) }, { key: 'rate', label: 'Rate' }, { key: 'memo', label: 'Details' }, { key: 'debit', label: `Debit (${cst.base})`, type: 'aed', total: true }, { key: 'credit', label: `Credit (${cst.base})`, type: 'aed', total: true }, { key: 'xd', label: 'Exchange difference' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'late', label: 'Days overdue', type: 'num' }, { key: 'balance', label: `Balance (${cst.base})`, type: 'aed' }]} /></div>
          : <div className="card table-card"><DataTable tools rows={[{ _id: 'open', date: from, doc: '', ref: '', memo: 'Opening balance', debit: null, credit: null, balance: n(st.opening) }, ...st.lines.map((l, i) => ({ _id: String(i), date: l.date, doc: l.doc, ref: l.ref, memo: l.memo, debit: n(l.debit) || null, credit: n(l.credit) || null, balance: n(l.balance) }))]}
            cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'ref', label: 'Journal' }, { key: 'memo', label: 'Details', wrap: true }, { key: 'debit', label: 'Debit', type: 'aed', total: true }, { key: 'credit', label: 'Credit', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed' }]} /></div>}
        </div> : <EmptyState title="Nothing open">Every account is settled.</EmptyState>}
      </div>
    </div>
  )
}

/* ---------------- monthly ageing ---------------- */
export function ServerMonthlyAgeingPage() {
  const { idx, openDrawer } = useApp()
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer')
  const [asOf, setAsOf] = useState(today())
  const [months, setMonths] = useState(6)
  const [r, setR] = useState<SMonthlyAgeing | null | undefined>(undefined)
  useReading(r === undefined)
  useEffect(() => { monthlyAgeingOnServer(kind, asOf, months).then(setR, () => setR(null)) }, [kind, asOf, months, idx.data])
  const label = (ym: string) => new Date(ym + '-01T00:00:00Z').toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  const cols = r?.cols ?? []
  const rows: Row[] = (r?.rows ?? []).map(x => ({ _id: x.partyId, name: x.name, terms: `${x.creditDays} days`, ...Object.fromEntries(cols.map((c, i) => [c, n(x.byMonth[i])])), older: n(x.older), total: n(x.total), overdue: n(x.overdue), docs: x.docs }))
  const tot = r?.totals
  return (
    <div>
      <PageHeader title="Monthly Ageing" subtitle={<span className="muted">{tf("What is still open, split by the month each {kind} was raised, with the overdue part. Click a row for the {kind2}'s details and statement.", { kind: tr(kind === 'customer' ? 'invoice' : 'bill'), kind2: tr(kind) })}</span>} />
      <ReportFilters testid="ma-bar" clear={{ to: [today()], go: () => { setAsOf(today()); setMonths(6) } }}><div className="toolbar slim">
        <div className="seg" role="tablist">{(['customer', 'supplier'] as const).map(o => <button key={o} role="tab" aria-selected={kind === o} className={kind === o ? 'on' : ''} onClick={() => setKind(o)} data-testid={`ma-${o}`}>{tr(o === 'customer' ? 'Receivables' : 'Payables')}</button>)}</div>
        <label className="tf"><span>{tr('As of')}</span><input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} /></label>
        <DateSlicer from={asOf} onChange={setAsOf} /><FiltersBtn />
        <label className="tf"><span>{tr('Months')}</span><select value={months} onChange={e => setMonths(Number(e.target.value))} data-dflt="6" data-testid="ma-months">{[3, 6, 12].map(x => <option key={x} value={x}>{x}</option>)}</select></label>
      </div></ReportFilters>
      {tot && cols.length > 0 && <div className="kpis kpis-4">
        <Kpi label={kind === 'customer' ? 'Receivable' : 'Payable'} value={fmtAEDShort(n(tot.total))} sub={`${rows.length} ${kind}s with a balance`} icon={<Wallet size={18} />} />
        <Kpi label="Overdue" value={fmtAEDShort(n(tot.overdue))} sub={n(tot.total) ? `${(n(tot.overdue) / n(tot.total) * 100).toFixed(0)}% of the balance` : ''} tone={n(tot.overdue) ? 'amber' : 'green'} icon={<AlertTriangle size={18} />} />
        <Kpi label={`From ${label(cols[0]!)}`} value={fmtAEDShort(n(tot.byMonth[0]))} sub="This month's documents" tone="blue" icon={<CalendarCheck size={18} />} />
        <Kpi label={`Older than ${label(cols[cols.length - 1]!)}`} value={fmtAEDShort(n(tot.older))} sub="Chase or provide for these" tone={n(tot.older) ? 'red' : 'green'} icon={<AlertTriangle size={18} />} />
      </div>}
      <div className="card table-card" data-testid="ma-table"><DataTable tools searchScope caption="Monthly Ageing" rows={rows} onRowClick={x => openDrawer({ kind: 'party', type: kind === 'customer' ? 'customers' : 'suppliers', id: String(x._id) })} empty={r === undefined ? 'Loading…' : <EmptyState title="Nothing open">{tf('Every {kind} is settled.', { kind: tr(kind === 'customer' ? 'invoice' : 'bill') })}</EmptyState>}
        cols={[{ key: 'name', label: kind === 'customer' ? 'Customer' : 'Supplier', sticky: true }, { key: 'terms', label: 'Terms' }, ...cols.map(c => ({ key: c, label: label(c), type: 'aed' as const, total: true })), { key: 'older', label: 'Older', type: 'aed', total: true }, { key: 'total', label: 'Total', type: 'aed', total: true }, { key: 'overdue', label: 'Of which overdue', type: 'aed', total: true }, { key: 'docs', label: 'Documents', type: 'num' }]} /></div>
    </div>
  )
}

/* ---------------- payment reminders ---------------- */
const tone = (l: number) => (l === 1 ? 'blue' : l === 2 ? 'amber' : 'red') as 'blue' | 'amber' | 'red'
export function ServerRemindersPage() {
  const { idx, busy, serverAct, openDrawer, can, toast, reload } = useApp()
  const d = idx.data
  const t = today()
  // the reminder open in the WhatsApp popup, with its letter as it was when it opened
  const [wa, setWa] = useState<{ draft: WaDraft; pdf: () => string; stop: boolean } | null>(null)
  const [data, setData] = useState<{ rows: SDunningRow[]; history: SReminderSent[] } | null>(null)
  useReading(data === null)
  useEffect(() => { remindersOnServer().then(setData, () => setData({ rows: [], history: [] })) }, [idx.data])
  const [pick, setPick] = useState<string | null>(null)
  const [channel, setChannel] = useState<ReminderChannel>('Email')
  const [stop, setStop] = useState(false)
  const rows = data?.rows ?? [], history = data?.history ?? []
  const due = rows.filter(r => r.due)
  const sel = rows.find(r => r.customerId === pick)
  const letter = sel?.next ? reminderText(d, sel.customerId, sel.next as ReminderLevel, sel.invoices.map(x => ({ inv: { no: x.docNo, dueDate: x.due } as Invoice, days: x.days, balance: n(x.balance) })), t) : null
  const canPost = can('finance', 'post')
  // the customer's code, as the name itself is added to every file
  const remNo = sel ? `Reminder-${d.customers.find(c => c.id === sel.customerId)?.code ?? sel.customerId}-${t}` : '', remFile = `${docFile(d.company, { no: remNo, party: sel?.name })}.pdf`
  const printLetter = () => { if (sel && letter) printView(d, letterView({ kind: 'reminder', title: ['Payment Reminder', 'تذكير بالدفع'], no: levelName(sel.next as ReminderLevel), date: t, customerId: sel.customerId, subject: letter.subject, body: letter.body, amount: fmtAED(n(sel.amount)), file: remNo })) }
  const record = () => { if (sel?.next) { const fin = stop && sel.next === 3
    void serverAct(() => sendReminderOnServer(sel.customerId, channel, fin), r => `${levelName(r.level as ReminderLevel)} ${r.docNo} recorded for ${r.name}.${fin ? ' The account is on stop.' : ''}`).then(r => { if (r) { setPick(null); setStop(false) } }) } }
  const sendAll = () => void serverAct(() => sendDueRemindersOnServer('Email'), r => `${r.sent.length} reminder${r.sent.length === 1 ? '' : 's'} recorded as emailed.`)
  const lift = (id: string) => void serverAct(() => liftStopOnServer(id), 'Stop lifted: new orders go through as normal.')
  return (
    <div>
      <PageHeader title="Payment Reminders" subtitle={<span className="muted">{tf('Chase overdue invoices in three steps that get firmer each time. Each step waits {n} days after the one before. A final notice can put the account on stop, so new orders wait for Finance.', { n: REMINDER_GAP })}</span>}
        actions={canPost && due.length ? <Btn variant="primary" icon={<Send size={16} />} disabled={busy} onClick={sendAll} data-testid="rem-send-all">{tf('Email all due ({n})', { n: due.length })}</Btn> : undefined} />
      <div className="kpis kpis-4">
        <Kpi icon={<Users size={18} />} label="Customers overdue" value={String(rows.filter(r => r.invoices.length).length)} sub={`${due.length} due a reminder today`} testid="rem-due" />
        <Kpi icon={<AlertTriangle size={18} />} label="Overdue" value={fmtAED(rows.reduce((s, r) => s + n(r.amount), 0))} sub="past the due date, VAT included" tone="amber" />
        <Kpi icon={<BellRing size={18} />} label="Reminders, 30 days" value={String(history.filter(r => r.date >= addDays(t, -30)).length)} sub={`${history.filter(r => r.date >= addDays(t, -30) && r.level === 3).length} final notices`} />
        <Kpi icon={<Ban size={18} />} label="Accounts on stop" value={String(rows.filter(r => r.onStop).length)} sub="new orders wait for Finance" tone={rows.some(r => r.onStop) ? 'red' : 'teal'} testid="rem-stopped" />
      </div>
      <div className="rem-steps" role="group" aria-label={tAttr('Reminder steps')}>
        {REMINDER_LEVELS.map(l => <div key={l.level} className={`rem-step l${l.level}`}><b>{l.level}. {tr(l.name)}</b><small>{tf(l.from === 1 ? 'From {from} day late, or after the step before goes unanswered' : 'From {from} days late, or after the step before goes unanswered', { from: l.from })}</small><span>{tr(l.tone)}</span></div>)}
      </div>
      {sel && letter && <Section title={<>{tf('{ReminderLevel} to {name}', { ReminderLevel: tr(levelName(sel.next as ReminderLevel)), name: sel.name })}</>} actions={<Btn onClick={() => setPick(null)}>Close</Btn>}>
        <div className="rem-preview" data-testid="rem-preview">
          <div className="rem-letter"><b data-testid="rem-subject">{letter.subject}</b><pre>{letter.body}</pre></div>
          <div className="form-grid">
            <Field label="Send by"><select value={channel} onChange={e => setChannel(e.target.value as ReminderChannel)} data-testid="rem-channel">{REMINDER_CHANNELS.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="To">{channel === 'Email' ? sel.email || 'No email on file' : channel === 'WhatsApp' ? sel.phone || 'No phone on file' : 'Printed letter'}</Field>
            {sel.next === 3 && <Field label="After the final notice" wide><label className="check"><input type="checkbox" checked={stop} onChange={e => setStop(e.target.checked)} data-testid="rem-stop" /> {tr('Put the account on stop: new orders are held until Finance releases them')}</label></Field>}
          </div>
          <div className="inline-form">
            {channel === 'Email' ? <a className="btn" href={letter.mailto} data-testid="rem-open-email"><Mail size={16} /> {tr('Open email draft')}</a>
              : channel === 'WhatsApp' ? <><Btn variant="primary" icon={<MessageCircle size={16} />} disabled={busy || !sel.due} data-testid="rem-wa-send"
                  onClick={() => setWa({ draft: { ...draftForReminder(d, sel.customerId, sel.next as ReminderLevel, sel.invoices.map(x => x.docNo), n(sel.amount), addDays(t, 7)), attachment: remFile }, pdf: () => printedHtml(printLetter), stop: stop && sel.next === 3 })}>Send on WhatsApp and record</Btn>
                <WhatsAppLinkWithPdf key={`${sel.customerId}-${sel.next}`} href={letter.whatsapp} pdf={() => printedHtml(printLetter)} name={remFile} testid="rem-open-wa">Open in WhatsApp</WhatsAppLinkWithPdf></>
              : <Btn icon={<Eye size={16} />} onClick={printLetter} data-testid="rem-print">Preview letter</Btn>}
            <Btn variant={channel === 'WhatsApp' ? undefined : 'primary'} icon={<Send size={16} />} disabled={busy} onClick={record} data-testid="rem-send">Record as sent</Btn>
            <span className="small muted">{channel === 'WhatsApp' ? tr('Send on WhatsApp and record does both in one step. If you already sent it some other way, record it here.') : 'Send it first, then record it, so the next step and the history are right.'}</span>
          </div>
        </div>
      </Section>}
      {wa && <WhatsAppSend draft={wa.draft} pdf={wa.pdf} onClose={() => { setWa(null); setPick(null); setStop(false) }}
        record={{ stop: wa.stop, done: r => { if (r.reminder) toast('ok', `${tf('{step} {no} recorded for {name}.', { step: levelName(r.reminder.level as ReminderLevel), no: r.reminder.docNo, name: r.reminder.name })}${wa.stop ? ' The account is on stop.' : ''}`); void reload() } }} />}
      <Section title="Overdue customers" actions={<span className="small muted">{tr('Sorted with reminders due first.')}</span>}>
        <div data-testid="rem-list"><DataTable tools cols={[
          { key: 'name', label: 'Customer' },
          { key: 'amount', label: 'Overdue', type: 'aed', total: true },
          { key: 'n', label: 'Invoices', type: 'num' },
          { key: 'oldest', label: 'Oldest, days late', type: 'num' },
          { key: 'last', label: 'Last reminder', render: r => r.lastLevel ? <span><Badge tone={tone(Number(r.lastLevel))}>{tr(levelName(Number(r.lastLevel) as ReminderLevel))}</Badge> <span className="small muted">{fmtDate(String(r.lastDate))}</span></span> : <span className="muted small">{tr('None yet')}</span>, value: r => String(r.lastDate ?? '') },
          { key: 'nextName', label: 'Next step', render: r => r.stopped && !r.amount ? <Badge tone="green">Paid up</Badge> : r.next ? (r.due ? <Badge tone={tone(Number(r.next))}>{String(r.nextName)}</Badge> : <span className="small muted">{tf('{nextName} from {from}', { nextName: tr(String(r.nextName)), from: fmtDate(String(r.from)) })}</span>) : <span className="small bad-text">{tr('Call them or pass to collections')}</span> },
          { key: 'act', label: '', noSort: true, noCsv: true, render: r => { const x = rows.find(y => y.customerId === r._id); return <span className="rem-acts">
            {x?.actions.includes('send') ? <button className="link small" onClick={() => { setPick(x.customerId); setStop(false) }} data-testid={`rem-open-${r._id}`}>{tr('Prepare')}</button> : null}
            {x?.actions.includes('lift') ? <button className="link small" disabled={busy} onClick={() => lift(x.customerId)} data-testid={`rem-lift-${r._id}`}>{tr('Lift stop')}</button> : null}
            <button className="link small" onClick={() => openDrawer({ kind: 'party', type: 'customers', id: String(r._id) })}>{tr('Customer')}</button></span> } },
        ]} rows={rows.map(r => ({ _id: r.customerId, name: r.name + (r.onStop ? ' · on stop' : ''), stopped: r.onStop, amount: n(r.amount), n: r.invoices.length, oldest: r.oldest, lastLevel: r.last?.level, lastDate: r.last?.date, next: r.next, nextName: r.next ? levelName(r.next) : '', due: r.due, from: r.from }))} empty={data ? 'Nothing is overdue. Every customer is paid up.' : 'Loading…'} /></div>
      </Section>
      <FrozenList />
      <Section title="Reminders sent">
        <div data-testid="rem-history"><DataTable compact cols={[
          { key: 'no', label: 'Reminder' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'cust', label: 'Customer' },
          { key: 'level', label: 'Step', render: r => <Badge tone={tone(Number(r.lvl))}>{String(r.level)}</Badge> },
          { key: 'channel', label: 'Sent by' }, { key: 'amount', label: 'Overdue then', type: 'aed' }, { key: 'stop', label: 'Account on stop' }, { key: 'by', label: 'By' },
        ]} rows={history.map(r => ({ _id: r.id, no: r.docNo, date: r.date, cust: r.name, lvl: r.level, level: levelName(r.level as ReminderLevel), channel: r.channel, amount: n(r.amount), stop: r.stop ? 'Yes' : '', by: r.by ?? '' }))} empty={data ? 'No reminders sent yet.' : 'Loading…'} /></div>
      </Section>
    </div>
  )
}

/* ---------------- period close ---------------- */
const ACTION: Record<string, string> = { close: 'Period closed', reopen: 'Period reopened' }
export function ServerPeriodClosePage() {
  const { idx, busy, navigate, serverAct } = useApp()
  const [through, setThrough] = useState(monthEnd(lastMonth()))
  const [reason, setReason] = useState('')
  const [pc, setPc] = useState<SPeriodClose | null>(null)
  useReading(!!through && pc === null)
  useEffect(() => { if (through) periodCloseOnServer(through).then(setPc, () => setPc(null)) }, [through, idx.data])
  const checks = pc?.checks ?? []
  const hard = checks.filter(c => !c.ok && !c.soft)
  const lock = pc?.closedThrough ?? null
  const close = () => void serverAct(() => closeBooksOnServer(through), r => `Books closed through ${fmtDate(r.closedThrough)}.`)
  const reopen = () => void serverAct(() => reopenBooksOnServer(reason), r => `Reopened one month: the books are now closed through ${fmtDate(r.closedThrough)}.`).then(r => { if (r) setReason('') })
  return (
    <div>
      <PageHeader title="Period Close" subtitle={<span className="muted">{tr('Work through the checklist, then lock the books so nothing can be posted on or before that day.')}</span>} />
      <div className="kpis kpis-4">
        <Kpi testid="close-lock" label="Books closed through" value={lock ? fmtDate(lock) : 'Open'} sub={lock ? 'Nothing can be dated on or before this' : 'No period is locked'} tone={lock ? 'navy' : 'amber'} icon={<Lock size={18} />} />
        <Kpi label="Checks passed" value={`${checks.filter(c => c.ok).length} of ${checks.length}`} sub={hard.length ? `${hard.length} must be fixed first` : 'Ready to close'} tone={hard.length ? 'amber' : 'green'} icon={<CalendarCheck size={18} />} />
      </div>
      <div className="two-col">
        <Section title={`Checklist to ${fmtDate(through)}`}>
          <Field label="Close the books through"><input type="date" value={through} onChange={e => setThrough(e.target.value)} data-testid="close-through" /></Field>
          <ul className="checklist" data-testid="close-checks">
            {checks.map(c => <li key={c.id} className={cx('check-row', c.ok ? 'ok' : c.soft ? 'soft' : 'bad')} data-testid={`close-${c.id}`}>
              {c.ok ? <CheckCircle2 size={16} className="ok-text" aria-hidden /> : <AlertTriangle size={16} className={c.soft ? 'warn-text' : 'neg'} aria-hidden />}
              <span><b>{c.label}</b><br /><span className="muted small">{c.detail}{!c.ok && c.soft ? ' · can be left for next month' : ''}</span></span>
              {!c.ok && <button className="link small" onClick={() => navigate({ module: c.go[0], page: c.go[1] } as never)}>{tr('Open')}</button>}
            </li>)}
          </ul>
          {lock && through <= lock && <p className="muted small" data-testid="close-already">{tf('The books are already closed through {lock}.', { lock: fmtDate(lock) })}</p>}
          {pc && !pc.actions.includes('close') && <p className="muted small" data-testid="close-all-branches-only">{tr('Closing locks every branch, so it is done by Finance with access to all branches.')}</p>}
          {pc?.actions.includes('close') && !(lock && through <= lock) && <Btn variant="primary" icon={<Lock size={16} />} disabled={busy || hard.length > 0} title={hard.length ? 'Fix the red items first' : undefined} onClick={close} data-testid="close-lock-btn">{tf('Close the books through {through}', { through: fmtDate(through) })}</Btn>}
        </Section>
        <Section title="Reopen">
          <p className="muted small">{tr('Reopening lets people post into a closed period again, for example to correct a missed bill. The reason is kept in the audit log.')}</p>
          {pc?.actions.includes('reopen') ? <>
            <Field label="Reason"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Supplier bill for October arrived late')} data-testid="close-reason" /></Field>
            <Btn icon={<Unlock size={16} />} disabled={busy || reason.trim().length < 5} onClick={reopen} data-testid="close-reopen">Reopen the last month</Btn>
          </> : <p className="muted small" data-testid="close-nothing-to-reopen">{lock ? 'Only Finance with access to all branches can reopen.' : 'No period is closed.'}</p>}
          <h4 className="mt">{tr('History')}</h4>
          {!pc?.history.length ? <p className="muted small">{tr('No closes yet.')}</p> : pc.history.map((h, i) => <div key={i} className="wh-row small" data-testid="close-history-row"><span>{tf('{action} · through {closedThrough}{reason}{by}', { action: ACTION[h.action] ?? h.action, closedThrough: h.after?.closedThrough ?? '', reason: h.after?.reason ? ` · ${h.after.reason}` : '', by: h.by ? ` · ${h.by}` : '' })}</span><span className="muted">{fmtDate(String(h.at).slice(0, 10))}</span></div>)}
        </Section>
      </div>
    </div>
  )
}
