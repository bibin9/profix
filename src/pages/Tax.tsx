import { useLineUndo } from '../lib/lineUndo'
import { ageingRows } from '../lib/customerPaper'
import { AgeBucketPicker } from '../components/AgeBucketPicker'
import { boundsKey, boundsOf } from '../lib/ageBuckets'
import { DateSlicer } from '../components/DateSlicer'
import { ageingLabel, companyPaper } from '../lib/paperView'
import { SlideBar, SlideSide, useSlide } from '../components/Slide'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fileVatReturnOnServer, payVatReturnOnServer, vatReturnOnServer, openingBatchesOnServer, openingBalancesOnServer, type SVatReturn, type SOpeningBatch, corporateTaxOnServer, ctSettingsOnServer, bookCtOnServer, type SCorpTax, type SCtSettings, type SCtNoteKey } from '../lib/server'
import { CtSbrWhy, CtLossRegister, CtChecks, CtProfileModal, CtPackModal, CtFinalModal, CtReopenModal } from './CorporateTaxDepth'
import { t } from '../lib/i18n'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Plus, Printer, Download, Mail, CheckCircle2, Lock, Landmark, Wallet, AlertTriangle, CalendarClock, FileText, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { useDraftTab } from '../drawers/PostingDraft'
import { ServerStatementsPage } from './ServerClosing'
import { t as tr, tf, tAttr } from '../lib/i18n'
import { tIssue } from '../lib/einvWords'
import { journalFor, vatSummary, vatPeriods, ACC } from '../lib/accounting'
import { pdcMaturity, statementOfAccount, statementEmail, fileVatReturn, payVatReturn, vatReturnFor, ftaAuditFile, corporateTax, fiscalYear, bookCorporateTax, ctDefaults, CT_THRESHOLD, SBR_REVENUE, postOpeningBalances, openingCheck, parseOpeningRows, bouncedCount, type OpeningInput } from '../lib/tax'
import { invoiceBalance } from '../lib/engine'
import { billBalance } from '../lib/accounting'
import { branchEmirate } from '../lib/einvoice'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, StatusBadge, EmptyState, Field } from '../components/ui'
import { Kpi } from '../components/Kpi'
import { DemoScope } from './Finance'
import { printStatement, demoStatement, printedHtml } from '../lib/printDoc'
import { WhatsAppButton, WhatsAppSend } from '../components/WhatsApp'
import { useExcelBar } from '../components/ReportShare'
import { useOwnWhatsApp } from '../lib/exportActions'
import { draftForPartyStatement } from '../lib/whatsapp'
import { addDays, daysBetween, downloadText, fmtAED, fmtAEDShort, fmtDate, today, round2, cx, fmtRange } from '../lib/util'

/* ---------------- post-dated cheques ---------------- */
export function ChequesPage() {
  const { idx, openDrawer } = useApp()
  // BR-104 stage 3: cheques saved as drafts, under a Draft tab
  const cDrafts = useDraftTab(['pdc'])
  const t = today()
  const [tab, setTab] = useState<'Received' | 'Issued'>('Received')
  const [status, setStatus] = useState('Live')
  const m = pdcMaturity(idx.data, t)
  const all = (idx.data.pdcs ?? []).filter(c => c.direction === (tab === 'Received' ? 'in' : 'out'))
  const shown = all.filter(c => status === 'All' || (status === 'Live' ? ['In hand', 'Deposited', 'Issued'].includes(c.status) : c.status === status))
  const rows: Row[] = shown.map(c => ({ _id: c.id, no: c.no, party: tab === 'Received' ? idx.customers.get(c.partyId)?.name : idx.suppliers.get(c.partyId)?.name, chequeNo: c.chequeNo, bank: c.bankName,
    received: c.receivedOn, chequeDate: c.chequeDate, days: ['In hand', 'Deposited', 'Issued'].includes(c.status) ? daysBetween(t, c.chequeDate) : null, amount: c.amount, status: c.status })).sort((a, b) => String(a.chequeDate).localeCompare(String(b.chequeDate)))
  const statuses = tab === 'Received' ? ['Live', 'In hand', 'Deposited', 'Cleared', 'Bounced', 'All'] : ['Live', 'Issued', 'Cleared', 'Cancelled', 'All']
  return (
    <div>
      <PageHeader title="Post-Dated Cheques (PDC)" subtitle={<span className="muted">Cheques dated in the future, from customers and to suppliers. They settle invoices when received and reach the bank on their date.</span>}
        actions={<><Btn perm={['finance', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'pdc-new', direction: 'in' })} data-testid="pdc-new-in">Receive cheque</Btn>
          <Btn perm={['finance', 'post']} icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'pdc-new', direction: 'out' })} data-testid="pdc-new-out">Issue cheque</Btn></>} />
      <div className="kpis kpis-4">
        <Kpi testid="pdc-in-hand" label="Cheques in hand" value={fmtAEDShort(m.inTotal)} sub={`${m.readyToDeposit} ready to deposit today`} icon={<Wallet size={18} />} onClick={() => { setTab('Received'); setStatus('In hand') }} />
        <Kpi testid="pdc-week" label="Landing this week" value={fmtAEDShort(m.inDue + m.inWeek)} sub={`${fmtAEDShort(m.inLater)} later`} tone="blue" icon={<CalendarClock size={18} />} onClick={() => { setTab('Received'); setStatus('Live') }} />
        <Kpi testid="pdc-issued" label="Cheques issued" value={fmtAEDShort(m.outTotal)} sub={`${fmtAEDShort(m.outDue + m.outWeek)} presented within 7 days`} tone="amber" icon={<Landmark size={18} />} onClick={() => { setTab('Issued'); setStatus('Live') }} />
        <Kpi testid="pdc-bounced" label="Returned unpaid" value={String((idx.data.pdcs ?? []).filter(c => c.status === 'Bounced').length)} sub="Follow up with the customer" tone="red" icon={<AlertTriangle size={18} />} onClick={() => { setTab('Received'); setStatus('Bounced') }} />
      </div>
      <div className="toolbar slim">
        <div className="seg" role="tablist">{(['Received', 'Issued'] as const).map(o => <button key={o} role="tab" aria-selected={tab === o} className={tab === o ? 'on' : ''} onClick={() => { setTab(o); setStatus('Live') }} data-testid={`pdc-tab-${o}`}>{o} ({(idx.data.pdcs ?? []).filter(c => c.direction === (o === 'Received' ? 'in' : 'out')).length})</button>)}</div>
        <div className="seg" role="tablist">{statuses.map(o => <button key={o} role="tab" aria-selected={status === o && !cDrafts.on} className={status === o && !cDrafts.on ? 'on' : ''} onClick={() => { cDrafts.off(); setStatus(o) }}>{o === 'Live' ? 'Not yet cleared' : o}</button>)}{cDrafts.tab}</div>
      </div>
      {cDrafts.on ? cDrafts.table : <div className="card table-card"><DataTable tools rows={rows} onRowClick={r => openDrawer({ kind: 'pdc', id: r._id })} empty={<EmptyState title="No cheques here">Record a cheque with the button above.</EmptyState>}
        cols={[{ key: 'no', label: 'PDC' }, { key: 'party', label: tab === 'Received' ? 'Customer' : 'Supplier' }, { key: 'chequeNo', label: 'Cheque no.' }, { key: 'bank', label: 'Bank' }, { key: 'received', label: tab === 'Received' ? 'Received' : 'Issued', type: 'date' },
          { key: 'chequeDate', label: 'Cheque date', type: 'date' }, { key: 'days', label: 'Days to go', render: r => r.days === null ? '' : Number(r.days) <= 0 ? <b className="ok-text">Due</b> : `${r.days} days` }, { key: 'amount', label: 'Amount', type: 'aed', total: true }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]} /></div>}
      <DemoScope>Received cheques move from receivables to "Post-Dated Cheques Received" until they clear; issued cheques sit in "Post-Dated Cheques Issued" until the bank pays them. A cheque in hand still counts against the customer's credit limit.</DemoScope>
    </div>
  )
}

/* ---------------- statements of account ---------------- */
export function StatementsPage() {
  const { server } = useApp()
  return server ? <ServerStatementsPage /> : <DemoStatementsPage />
}

function DemoStatementsPage() {
  const accounts = useSlide('profix.soa.list')
  const { idx, openDrawer, can } = useApp()
  const t = today()
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer')
  const parties = kind === 'customer' ? idx.data.customers : idx.data.suppliers
  const [pid, setPid] = useState('')
  const [from, setFrom] = useState(fiscalYear(idx.data, t).from)
  const [to, setTo] = useState(t)
  const summary = parties.map(p => {
    const open = kind === 'customer' ? idx.data.invoices.filter(i => i.customerId === p.id).reduce((s, i) => s + invoiceBalance(i), 0) : idx.data.bills.filter(b => b.supplierId === p.id).reduce((s, b) => s + billBalance(b), 0)
    const overdue = kind === 'customer' ? idx.data.invoices.filter(i => i.customerId === p.id && i.dueDate < t).reduce((s, i) => s + invoiceBalance(i), 0) : idx.data.bills.filter(b => b.supplierId === p.id && b.dueDate < t).reduce((s, b) => s + billBalance(b), 0)
    return { p, open: round2(open), overdue: round2(overdue) }
  }).filter(x => x.open > 0 || x.p.id === pid).sort((a, b) => b.open - a.open)
  const cur = pid || summary[0]?.p.id || ''
  const party = parties.find(p => p.id === cur)
  const s = cur ? statementOfAccount(idx.data, kind, cur, from, to) : null
  const [picked, setPicked] = useState<string | null>(null)
  const ages = picked ? boundsOf(picked) : companyPaper(idx.data.company).ageing
  const mail = kind === 'customer' && cur ? statementEmail(idx.data, cur, from, to) : null
  // 26 Dec: one WhatsApp button. The one beside Export above the page sends this statement; without that bar the page has its own
  const [wa, setWa] = useState(false), bar = useExcelBar(), mayWa = !!s && !!party && can('finance', 'export')
  useOwnWhatsApp(mayWa ? () => setWa(true) : null)
  const waDraft = () => draftForPartyStatement(idx.data, kind, cur, from, to, s!.closing), waPdf = () => printedHtml(() => printStatement(idx.data, kind, cur, from, to, ages))
  return (
    <div>
      <PageHeader title="Statements of Account" subtitle={<span className="muted">Everything with one customer or supplier in date order, with a running balance and ageing. Print it or email it.</span>}
        actions={s && party ? <><Btn icon={<Eye size={16} />} onClick={() => printStatement(idx.data, kind, cur, from, to, ages)} data-testid="soa-print">Preview / PDF</Btn>
          {mail && <a className={cx('btn btn-primary', !party.email && 'btn-denied')} href={mail.href} data-testid="soa-email" onClick={e => { if (!can('finance', 'export')) e.preventDefault() }}><Mail size={16} /> Email to {party.contact}</a>}
          {mayWa && !bar && <WhatsAppButton perm={['finance', 'export']} testid="soa-wa" draft={waDraft} pdf={waPdf} />}</> : undefined} />
      {wa && mayWa && <WhatsAppSend draft={waDraft()} pdf={waPdf} onClose={() => setWa(false)} />}
      <SlideBar testid="soa-filters"><div className="toolbar slim">
        <div className="seg" role="tablist">{(['customer', 'supplier'] as const).map(o => <button key={o} role="tab" aria-selected={kind === o} className={kind === o ? 'on' : ''} onClick={() => { setKind(o); setPid('') }}>{o === 'customer' ? 'Customers' : 'Suppliers'}</button>)}</div>
        <label className="tf"><span>{kind === 'customer' ? 'Customer' : 'Supplier'}</span><WrapSelect value={cur} onChange={e => setPid(e.target.value)} data-testid="soa-party" data-rec-kind={kind}>{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></label>
        <label className="tf"><span>From</span><input type="date" value={from} onChange={e => setFrom(e.target.value)} data-testid="soa-from" /></label>
        <label className="tf"><span>To</span><input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
        <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
        <AgeBucketPicker key={boundsKey(ages)} value={boundsKey(ages)} onChange={setPicked} testid="soa-age-buckets" />
      </div></SlideBar>
      <div className={cx('soa-layout', accounts.off && 'soa-list-off')}>
        <SlideSide s={accounts} stack={900} label="Open balances" away="Slide the open balances away" back="Slide the open balances back" testid="soa-list"><Section title={`Open balances (${summary.length})`} className="soa-list">
          {summary.map(x => <button key={x.p.id} className={cx('soa-pick', x.p.id === cur && 'on')} onClick={() => setPid(x.p.id)} data-testid={`soa-pick-${x.p.id}`}><span>{x.p.name}{kind === 'customer' && bouncedCount(idx.data, x.p.id) > 0 ? <small className="bad-text"> · returned cheque</small> : null}</span><b>{fmtAED(x.open)}</b>{x.overdue > 0 && <small className="bad-text">{fmtAED(x.overdue)} overdue</small>}</button>)}
        </Section></SlideSide>
        {s && party ? <div>
          <div className="soa-head card">
            <div><small>Opening {fmtDate(from)}</small><b>{fmtAED(s.opening)}</b></div>
            <div><small>{kind === 'customer' ? 'Invoiced' : 'Paid and returned'}</small><b>{fmtAED(kind === 'customer' ? s.debits : s.debits)}</b></div>
            <div><small>{kind === 'customer' ? 'Paid and credited' : 'Billed'}</small><b>{fmtAED(s.credits)}</b></div>
            <div className="soa-close"><small>Balance {fmtDate(to)}</small><b data-testid="soa-closing">{fmtAED(s.closing)}</b></div>
            {s.pdcHeld > 0 && <div><small>Post-dated cheques</small><b>{fmtAED(s.pdcHeld)}</b></div>}
          </div>
          <div className="aging-strip" data-testid="soa-aging" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>{ageingRows(demoStatement(idx.data, kind, cur, from, to).open, ages).map(a => <div key={a.label} className={cx(a.amount > 0 && a.late && 'late')}><small>{ageingLabel(a.label)}</small><b>{fmtAED(a.amount)}</b></div>)}</div>
          <div className="card table-card"><DataTable tools rows={[{ _id: 'open', date: from, doc: '', ref: '', memo: 'Opening balance', debit: null, credit: null, balance: s.opening }, ...s.lines.map((l, i) => ({ _id: String(i), ...l, debit: l.debit || null, credit: l.credit || null }))]}
            onRowClick={r => { const l = s.lines[Number(r._id)]; if (l?.open) openDrawer({ kind: l.open.kind, id: l.open.id } as never) }}
            cols={[{ key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Document' }, { key: 'ref', label: 'Reference' }, { key: 'memo', label: 'Details' }, { key: 'debit', label: 'Debit', type: 'aed', total: true }, { key: 'credit', label: 'Credit', type: 'aed', total: true }, { key: 'balance', label: 'Balance', type: 'aed' }]} /></div>
        </div> : <EmptyState title="Nothing open">Every account is settled.</EmptyState>}
      </div>
    </div>
  )
}

/* ---------------- VAT 201 ---------------- */
export function Vat201Page() {
  const { idx, act, user, busy, toast, server, serverAct, openDrawer } = useApp()
  const t = today()
  const periods = vatPeriods(t, 4)
  const [pid, setPid] = useState(periods[0].id)
  const p = periods.find(x => x.id === pid) ?? periods[0]
  // On the server the boxes come from the server's posted documents (reverse charge from the bill's own VAT code);
  // the demo works them out from its own records as before.
  const [sv, setSv] = useState<{ id: string; r?: SVatReturn; err?: string } | null>(null)
  useEffect(() => { if (server) vatReturnOnServer(p.from, p.to).then(r => setSv({ id: p.id, r }), e => setSv({ id: p.id, err: (e as Error).message })) }, [server, p.id, p.from, p.to, idx.data])
  const srv = server && sv?.id === p.id ? sv.r : undefined
  const N = (x: string | undefined) => Number(x ?? 0)
  const v = srv ? {
    emirates: srv.box1.map(e => ({ code: e.emirate, emirate: e.name, net: N(e.amount), vat: N(e.vat), branches: e.branches?.map(b => ({ name: b.name, net: N(b.amount) })) })),
    box3: { net: N(srv.box3.amount), vat: N(srv.box3.vat) }, box4: N(srv.box4.amount), box5: N(srv.box5.amount), box6: { net: N(srv.box6.amount), vat: N(srv.box6.vat) },
    box9: { net: N(srv.box9.amount), vat: N(srv.box9.vat) }, box10: { net: N(srv.box10.amount), vat: N(srv.box10.vat) },
    outNet: N(srv.box8.amount), outVat: N(srv.box8.vat), inNet: N(srv.box11.amount), inVat: N(srv.box11.vat), payable: N(srv.box14),
  } : vatSummary(idx, p.from, p.to)
  const filed = vatReturnFor(idx.data, p.id)
  const due = addDays(p.to, 28)
  const ended = p.to < t
  const state = filed ? 'Filed' : ended ? (due < t ? 'Due to file' : 'Not filed') : 'Open'
  const banks = idx.data.accounts.filter(a => a.bank)
  const [bank, setBank] = useState(banks[0]?.code ?? ACC.bank)
  const faf = () => { const f = ftaAuditFile(idx, p.from, p.to); downloadText(`FAF_${idx.data.company.trn}_${p.id}.csv`, f.csv); toast('ok', `FTA audit file downloaded: ${f.counts.supplies} supply lines, ${f.counts.purchases} purchase lines, ${f.counts.gl} ledger lines.`) }
  // 26 Dec (UAT: no way from a box to its documents): the figures of a box that has any open its documents in a side panel
  const docsOf = (box: string, label: string, emirate?: string) => () => openDrawer({ kind: 'vat-box', from: p.from, to: p.to, box, emirate, label })
  const fig = (n: number | null, open: (() => void) | null, label: string, testid?: string) => <td className="num" data-testid={testid}>{n === null ? '' : open ? <button type="button" className="link vat-fig" onClick={open} title={tr('See the documents in this box')} aria-label={`${label}: ${fmtAED(n)}. ${tr('See the documents in this box')}`}>{fmtAED(n)}</button> : fmtAED(n)}</td>
  const row = (box: string, name: string, net: number | null, vat: number | null, testid?: string) => {
    const label = `${box}. ${tr(name)}`, open = net || vat ? docsOf(box, label) : null
    return <tr data-testid={`vat-row-${box}`}><td>{label}</td>{fig(net, open, label)}{fig(vat, open, label, testid)}</tr>
  }
  const total = (box: string, name: string, net: number, vat: number, testid: string) => { const label = `${box}. ${tr(name)}`, open = net || vat ? docsOf(box, label) : null
    return <tr className="st-total" data-testid={`vat-row-${box}`}><td>{label}</td>{fig(net, open, label)}{fig(vat, open, label, testid)}</tr> }
  return (
    <div>
      <PageHeader title="VAT Return (VAT 201)" subtitle={<span className="muted">{tr("The FTA's VAT 201 boxes, filled from posted invoices, credit notes and bills. Click a figure to see its documents. File it here to lock the period.")}</span>}
        actions={<><Btn icon={<Download size={16} />} onClick={faf} data-testid="vat-faf">{tr('FTA audit file')}</Btn><Btn icon={<Printer size={16} />} onClick={() => window.print()}>{tr('Print')}</Btn></>} />
      <div className="toolbar slim"><label className="tf"><span>{tr('Tax period')}</span><select value={pid} onChange={e => setPid(e.target.value)} data-testid="vat-period">{periods.map(x => <option key={x.id} value={x.id}>{x.label}{vatReturnFor(idx.data, x.id) ? ` · ${tr('filed')}` : ''}</option>)}</select></label>
        <StatusBadge status={state} /><span className="muted small">{filed ? filed.paidOn ? tf('Filed {date} as {no}, paid {paid}', { date: fmtDate(filed.filedOn), no: filed.no, paid: fmtDate(filed.paidOn) }) : tf('Filed {date} as {no}', { date: fmtDate(filed.filedOn), no: filed.no })
          : daysBetween(t, due) >= 0 ? tf('Filing and payment due {date} (in {n} days)', { date: fmtDate(due), n: daysBetween(t, due) }) : tf('Filing and payment due {date} ({n} days ago)', { date: fmtDate(due), n: -daysBetween(t, due) })}</span></div>
      {server && sv?.id === p.id && sv.err && <p className="banner warn small" data-testid="vat-server-err">{sv.err}</p>}
      {srv && <p className={cx('banner small', srv.ledger.agrees ? '' : 'warn')} data-testid="vat-ledger">{tr(srv.ledger.agrees ? 'From the posted documents on the server; the VAT accounts in the ledger agree.' : 'From the posted documents on the server.')}{srv.warnings.map(w => <span key={w}> {tIssue(w)}</span>)}</p>}
      {filed && <p className="banner small" data-testid="vat-locked"><Lock size={15} aria-hidden /> {tf('{period} is filed and locked. Invoices, credit notes and bills can no longer be dated inside it.', { period: p.label })}</p>}
      <div className="two-col">
        <Section title="VAT on sales and all other outputs">
          <table className="dt statement"><thead><tr><th>{tr('Box')}</th><th className="num">{tr('Amount (AED)')}</th><th className="num">{tr('VAT (AED)')}</th></tr></thead><tbody>
            {v.emirates.map((e, i) => {
              // the server says what each branch in the emirate sold (before VAT, less credit notes), so box 1 can be matched
              // to a branch's sales on Home figure by figure; the demo names the branches only
              const sold = (e as { branches?: { name: string; net: number }[] }).branches
              const brs = sold?.length ? sold.map(b => `${b.name} ${fmtAED(b.net)}`) : idx.data.branches.filter(b => branchEmirate(b, !!server) === e.emirate).map(b => b.name)
              const label = `1${String.fromCharCode(97 + i)}. ${tf('Standard rated supplies in {emirate}', { emirate: tr(e.emirate) })}`
              const open = e.net || e.vat ? docsOf('1', label, (e as { code?: string }).code ?? e.emirate) : null
              return <tr key={e.emirate} data-testid={`vat-row-1${String.fromCharCode(97 + i)}`}><td>{label}{brs.length > 0 && <div className="muted small" data-testid={`vat-box1-branches-${i}`}>{tr(brs.length === 1 ? 'Branch' : 'Branches')}: {brs.join(', ')}</div>}</td>{fig(e.net, open, label)}{fig(e.vat, open, label)}</tr> })}
            {row('2', 'Tax refunds provided to tourists', 0, 0)}
            {row('3', 'Supplies subject to the reverse charge', v.box3.net, v.box3.vat, 'vat-box3')}
            {row('4', 'Zero rated supplies (exports)', v.box4, null, 'vat-box4')}
            {row('5', 'Exempt supplies', v.box5, null)}
            {row('6', 'Goods imported into the UAE', v.box6.net, v.box6.vat, 'vat-box6')}
            {row('7', 'Adjustments to goods imported', 0, 0)}
            {total('8', 'Totals', v.outNet, v.outVat, 'vat-out')}
          </tbody></table>
          <p className="muted small" data-testid="vat-basis">{tf('Box 1 adds up every branch in the same emirate, before VAT, for the whole tax period {range}, less credit notes dated in it. Sales on Home are per branch for the period chosen there, so the two differ unless both cover the same branches and dates.', { range: fmtRange(p.from, p.to) })}</p>
        </Section>
        <Section title="VAT on expenses and all other inputs">
          <table className="dt statement"><thead><tr><th>{tr('Box')}</th><th className="num">{tr('Amount (AED)')}</th><th className="num">{tr('Recoverable VAT')}</th></tr></thead><tbody>
            {row('9', 'Standard rated expenses', v.box9.net, v.box9.vat)}
            {row('10', 'Supplies subject to the reverse charge', v.box10.net, v.box10.vat, 'vat-box10')}
            {total('11', 'Totals', v.inNet, v.inVat, 'vat-in')}
          </tbody></table>
          <div className="vat-net">
            <div><span>12. {tr('Total value of due tax for the period')}</span><b>{fmtAED(v.outVat)}</b></div>
            <div><span>13. {tr('Total value of recoverable tax for the period')}</span><b>{fmtAED(v.inVat)}</b></div>
            <div className="vat-pay"><span>14. {tr(v.payable >= 0 ? 'Payable tax for the period' : 'Refundable tax for the period')}</span><b data-testid="vat-payable">{fmtAED(Math.abs(v.payable))}</b></div>
          </div>
          <div className="vat-actions">
            {!filed && <Btn perm={['finance', 'post']} variant="primary" disabled={busy || !ended} title={!ended ? tr('The period has not ended yet') : undefined} icon={<FileText size={16} />} onClick={() => { const msg = `${p.label} filed. The period is locked and AED ${fmtAED(v.payable)} moved to VAT due to the FTA.`; if (server) void serverAct(() => fileVatReturnOnServer({ periodId: p.id, label: p.label, from: p.from, to: p.to }), msg); else act(d => fileVatReturn(d, p.id, user.id), msg) }} data-testid="vat-file">{tr(ended ? 'Mark as filed with the FTA' : 'File after the period ends')}</Btn>}
            {filed && !filed.paidOn && filed.payable > 0 && <><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)} aria-label="Pay from">{banks.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}</MasterSelect>
              <Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={() => server ? void serverAct(() => payVatReturnOnServer(filed.id, bank), `VAT for ${p.label} paid to the FTA.`) : act(d => payVatReturn(d, filed.id, bank, user.id), `VAT for ${p.label} paid to the FTA.`)} data-testid="vat-pay">{tf('Pay {amt} to the FTA', { amt: fmtAED(filed.payable) })}</Btn></>}
            {filed?.paidOn && <span className="ok-text"><CheckCircle2 size={15} /> {tr('Paid')} {fmtDate(filed.paidOn)}</span>}
          </div>
        </Section>
      </div>
      <Section title="Filed returns">
        <table className="dt"><thead><tr><th>{tr('Return')}</th><th>{tr('Period')}</th><th>{tr('Filed')}</th><th className="num">{tr('Output VAT')}</th><th className="num">{tr('Input VAT')}</th><th className="num">{tr('Payable')}</th><th>{tr('Paid')}</th></tr></thead><tbody>
          {(idx.data.vatReturns ?? []).length === 0 && <tr><td colSpan={7} className="empty-cell">{tr('No returns filed yet.')}</td></tr>}
          {[...(idx.data.vatReturns ?? [])].reverse().map(r => <tr key={r.id}><td><b>{r.no}</b></td><td>{r.label}</td><td>{fmtDate(r.filedOn)}</td><td className="num">{fmtAED(r.outVat)}</td><td className="num">{fmtAED(r.inVat)}</td><td className="num">{fmtAED(r.payable)}</td><td>{r.paidOn ? fmtDate(r.paidOn) : <StatusBadge status="Unpaid" />}</td></tr>)}
        </tbody></table>
      </Section>
      <DemoScope>Demo scope: standard rated (5%), zero rated exports and reverse charge on imports from overseas suppliers are modelled. Tourist refunds, exempt supplies, profit margin scheme and voluntary disclosures are not. The FTA audit file follows the FAF layout as CSV. Check every figure with your tax agent before filing on EmaraTax.</DemoScope>
    </div>
  )
}

/* ---------------- corporate tax ---------------- */
export function CorporateTaxPage() {
  return useApp().server ? <ServerCorporateTaxPage /> : <DemoCorporateTaxPage />
}

/** Corporate tax on the server (full test, 9 Dec): worked out by the server from its ledger for the tax period;
 *  Finance's adjustments are saved there and the provision is booked there. The same layout as the demo.
 *  Report step 8 (21 Dec): the tax profile, Small Business Relief with its reasons, more adjustment lines with notes,
 *  the loss register, checks for the accountant, final and reopen, and the pack for the accountant, all on this screen. */
type CtNum = 'entertainment' | 'fines' | 'exemptIncome' | 'lossBroughtForward' | 'donations' | 'nonBusiness' | 'otherNd' | 'exemptUaeDiv' | 'exemptParticipation' | 'exemptOther'
  | 'netInterest' | 'rpTotal' | 'rpMaxCategory' | 'cpMax'
const CT_NOTE: Partial<Record<CtNum, SCtNoteKey>> = { entertainment: 'entertainment', fines: 'fines', exemptIncome: 'exemptIncome', donations: 'donations', nonBusiness: 'nonBusiness', otherNd: 'otherNd', exemptUaeDiv: 'exemptUaeDiv', exemptParticipation: 'exemptParticipation', exemptOther: 'exemptOther' }
const CT_CHECKS: CtNum[] = ['netInterest', 'rpTotal', 'rpMaxCategory', 'cpMax']
function ServerCorporateTaxPage() {
  const { idx, busy, serverAct } = useApp()
  const t0 = today()
  const [to, setTo] = useState(t0)
  const [c, setC] = useState<SCorpTax | null>(null)
  const [form, setForm] = useState<SCtSettings | null>(null)
  const [pop, setPop] = useState<'' | 'profile' | 'pack' | 'final' | 'reopen'>('')
  // the adjustments follow the server until one is typed; read again (Refresh, another tab), typed ones stay for Save
  const lastRead = useRef<{ to: string; settings: string } | null>(null)
  useEffect(() => { corporateTaxOnServer(to).then(r => {
    const was = lastRead.current
    lastRead.current = { to, settings: JSON.stringify(r.settings) }
    setC(r); setForm(f => f && was && was.to === to && JSON.stringify(f) !== was.settings ? f : r.settings)
  }, () => setC(null)) }, [to, idx.data])
  if (!c || !form) return <div><PageHeader title="Corporate Tax" /><p className="muted">{t('Loading…')}</p></div>
  const n = (v: string | null | undefined) => Number(v ?? 0)
  const final = !!c.final
  const editable = c.canEdit && !final
  const dirty = JSON.stringify(form) !== JSON.stringify(c.settings)
  const computed = c.taxComputed !== false
  const note = (k: CtNum, label: string) => { const nk = CT_NOTE[k]; return nk && <input className="ct-note" value={form.notes?.[nk] ?? ''} maxLength={200} placeholder={t('Note (optional)')} aria-label={tf('Note for {line}', { line: t(label) })} disabled={!editable}
    onChange={e => setForm({ ...form, notes: { ...(form.notes ?? {}), [nk]: e.target.value } })} data-testid={`ct-note-${k}`} /> }
  // a check for the accountant may be left empty (not known); an adjustment line is 0 when empty
  const num = (k: CtNum, label: string, hint: string) => { const chk = CT_CHECKS.includes(k), v = form[k as keyof SCtSettings] as string | null | undefined
    return <Field label={label} hint={t(hint)}><input type="number" min={0} value={chk ? v ?? '' : n(v) ? v! : ''} placeholder={chk ? '' : '0'} disabled={!editable}
      onChange={e => setForm({ ...form, [k]: chk ? (e.target.value === '' ? null : e.target.value) : e.target.value || '0' })} data-testid={`ct-${k}`} />{note(k, label)}</Field> }
  const toBook = n(c.toBook)
  const periodText = c.period?.first ? tf('first tax period {range}', { range: fmtRange(c.from, c.end) }) : fmtRange(c.from, c.end)
  return (
    <div>
      <PageHeader title="Corporate Tax" subtitle={<span className="muted">{tf('UAE corporate tax estimate for FY {year}: 0% on the first AED 375,000 of taxable income and 9% above it.', { year: c.year })}</span>}
        actions={<><Btn onClick={() => setPop('profile')} data-testid="ct-profile-open">{t('Tax profile')}</Btn>
          <Btn icon={<FileText size={16} />} onClick={() => setPop('pack')} data-testid="ct-pack-open">{t('Pack for the accountant')}</Btn>
          <Btn icon={<Printer size={16} />} onClick={() => window.print()}>{t('Print')}</Btn></>} />
      <div className="toolbar slim ct-toolbar">
        {(c.periods?.length ?? 0) > 1 && <label className="tf"><span>{t('Tax period')}</span><select value={c.year} onChange={e => { const p = c.periods!.find(x => x.key === e.target.value); if (p) setTo(p.end < t0 ? p.end : t0) }} data-testid="ct-period">
          {c.periods!.map(p => <option key={p.key} value={p.key}>{fmtRange(p.from, p.end)}</option>)}</select></label>}
        <label className="tf"><span>{t('Profit up to')}</span><input type="date" value={to} min={c.from} max={c.end < t0 ? c.end : t0} onChange={e => e.target.value && setTo(e.target.value)} data-testid="ct-to" /></label>
        <DateSlicer from={to} onChange={setTo} min={c.from} max={c.end < t0 ? c.end : t0} />
        <span className="muted small" data-testid="ct-period-text">{tf('Tax period {range} · return and payment due {due}', { range: periodText, due: fmtDate(c.due) })}{c.profile?.ctTrn ? ` · ${tf('CT TRN {trn}', { trn: c.profile.ctTrn })}` : ''}</span></div>
      {final && <div className="banner info ct-final" data-testid="ct-final"><Lock size={16} /><span>{tf('Marked final: filed on {date}{by}. The adjustments are read only and no provision is booked for this period.', { date: fmtDate(c.final!.on), by: c.final!.byName ? ` (${c.final!.byName})` : '' })}
        {c.canReopen ? ` ${t('As the Owner you can reopen it.')}` : ` ${t('Only the Owner can reopen it.')}`}</span>
        {c.canReopen && <Btn size="sm" onClick={() => setPop('reopen')} data-testid="ct-reopen">{t('Reopen')}</Btn>}</div>}
      {final && c.changedSinceFinal && <p className="banner warn" data-testid="ct-changed">{t('The figures changed after the period was marked final: something was posted in the period since. Tell your accountant.')}</p>}
      {c.qfzp && <p className="callout warn" data-testid="ct-qfzp">{t('This company is a Qualifying Free Zone Person. PROfix does not work out its corporate tax yet (0% on qualifying income, 9% on the rest, no AED 375,000 band). Your accountant works it out; the figures below are the accounting side only.')}</p>}
      <div className="kpis kpis-4">
        <Kpi testid="ct-revenue" label="Revenue" value={fmtAEDShort(n(c.revenue))} sub={t(n(c.revenue) <= SBR_REVENUE ? 'Under AED 3m: small business relief possible' : 'Over AED 3m: no small business relief')} icon={<Landmark size={18} />} />
        <Kpi testid="ct-profit" label="Accounting profit" value={fmtAEDShort(n(c.profit))} sub={t('Before corporate tax')} tone="blue" icon={<Wallet size={18} />} />
        <Kpi testid="ct-taxable" label="Taxable income" value={fmtAEDShort(n(c.taxable))} sub={tf('{amount} left in the 0% band', { amount: fmtAEDShort(Math.max(0, CT_THRESHOLD - n(c.taxable))) })} tone="navy" icon={<FileText size={18} />} />
        <Kpi testid="ct-tax" label="Corporate tax" value={computed ? fmtAED(n(c.tax)) : '—'} sub={!computed ? t('Your accountant works it out') : c.sbr ? t('Small business relief elected') : n(c.taxBooked) ? tf('{amount} already provided', { amount: fmtAED(n(c.taxBooked)) }) : t('No provision booked yet')} tone={n(c.tax) > 0 ? 'amber' : 'green'} icon={<CheckCircle2 size={18} />} />
      </div>
      <div className="two-col">
        <Section title="Computation">
          <table className="dt statement"><tbody>
            <tr><td>{t('Accounting profit before tax')}</td><td className="num">{fmtAED(n(c.profit))}</td></tr>
            <tr><td>{t('Add: 50% of entertainment of customers, shareholders, suppliers and partners')}</td><td className="num">{fmtAED(n(c.entertainment))}</td></tr>
            <tr><td>{t('Add: fines and penalties')}</td><td className="num">{fmtAED(n(c.fines))}</td></tr>
            <tr><td>{t('Add: donations to bodies that are not approved')}</td><td className="num" data-testid="ct-donations-amt">{fmtAED(n(c.donations))}</td></tr>
            <tr><td>{t('Add: expenses not wholly for the business')}</td><td className="num">{fmtAED(n(c.nonBusiness))}</td></tr>
            <tr><td>{t('Add: other non-deductible expenses')}</td><td className="num">{fmtAED(n(c.otherNd))}</td></tr>
            <tr><td>{t('Less: exempt income (dividends, qualifying gains)')}</td><td className="num">({fmtAED(n(c.exempt))})</td></tr>
            <tr className="st-total"><td>{t('Adjusted profit')}</td><td className="num" data-testid="ct-adjusted-amt">{fmtAED(n(c.adjusted))}</td></tr>
            <tr><td>{t('Less: tax losses brought forward (up to 75%)')}</td><td className="num" data-testid="ct-loss-used">({fmtAED(n(c.lossUsed))})</td></tr>
            <tr className="st-total"><td>{t('Taxable income')}</td><td className="num" data-testid="ct-taxable-amt">{fmtAED(n(c.taxable))}</td></tr>
            {computed ? <>
              <tr><td>{t('At 0% (first AED 375,000)')}</td><td className="num">{fmtAED(n(c.zeroBand))}</td></tr>
              <tr><td>{t('At 9%')}</td><td className="num">{fmtAED(n(c.ninePct))}</td></tr>
              <tr className="st-total"><td>{t('Corporate tax')} {c.sbr ? t('(small business relief: nil)') : ''}</td><td className="num" data-testid="ct-tax-amt">{fmtAED(n(c.tax))}</td></tr>
            </> : <tr className="st-total"><td>{t('Corporate tax')}</td><td className="num" data-testid="ct-tax-amt">{t('Your accountant works it out')}</td></tr>}
          </tbody></table>
          <div className="vat-actions">{editable && computed && Math.abs(toBook) >= 0.01 && !dirty
            ? <Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => bookCtOnServer(to), r => tf('Corporate tax provision of {amount} booked{journal}.', { amount: fmtAED(n(r.booked)), journal: r.journal ? ` (${r.journal})` : '' }))} data-testid="ct-book">{tf('Book provision of {amount}', { amount: fmtAED(toBook) })}</Btn>
            : <span className="small muted" data-testid="ct-book-state">{final ? t('Final: no provision is booked for this period.') : !computed ? t('No provision is booked here for a free zone person.') : dirty ? t('Save the adjustments first.') : Math.abs(toBook) < 0.01 ? t('The provision is up to date.') : ''}</span>}
            {c.canFinal && !dirty && <Btn icon={<Lock size={16} />} onClick={() => setPop('final')} data-testid="ct-final-open">{t('Mark as final (filed)')}</Btn>}</div>
        </Section>
        <Section title="Adjustments">
          <div className="form-grid">
            {num('entertainment', 'Entertainment of customers, shareholders, suppliers and partners (AED)', 'Half of it is not deductible')}
            {num('fines', 'Fines and penalties (AED)', 'Not deductible. Leave out compensation for damages or breach of contract.')}
            {num('donations', 'Donations to bodies that are not approved (AED)', 'Not deductible unless the body is a Qualifying Public Benefit Entity')}
            {num('nonBusiness', 'Expenses not wholly for the business (AED)', 'The private or non-business part is not deductible')}
            {num('otherNd', 'Other non-deductible expenses (AED)', 'Describe them below')}
            {n(form.otherNd) > 0 && <Field label="What the other non-deductible expenses are"><input value={form.otherNdDesc ?? ''} maxLength={200} disabled={!editable} onChange={e => setForm({ ...form, otherNdDesc: e.target.value })} data-testid="ct-otherNdDesc" /></Field>}
            {num('exemptIncome', 'Exempt income (AED)', 'Dividends, qualifying participation gains')}
            {num('exemptUaeDiv', 'Exempt income: dividends from UAE companies (AED)', 'Taken out of taxable income')}
            {num('exemptParticipation', 'Exempt income: participation exemption (AED)', 'Foreign dividends and gains that meet the conditions')}
            {num('exemptOther', 'Exempt income: other (AED)', 'Taken out of taxable income')}
            {/* 21 Dec review: the field stays in every period, as before; left at 0 in a later period, the register's figure is used */}
            {num('lossBroughtForward', 'Tax losses brought forward (AED)', 'Losses from before PROfix. Offset up to 75% of taxable income')}
            {c.lossTypedUsed === false && <p className="small muted ct-bf" data-testid="ct-bf-register">{tf('Losses brought forward from the register: {amount}.', { amount: fmtAED(n(c.lossBf)) })} {t('Leave the field above at 0 to use it, or type your own figure.')}</p>}
          </div>
          <label className={cx('check-row', !c.sbrEligible && 'muted')}><input type="checkbox" checked={form.sbr} disabled={!editable || !c.sbrEligible} onChange={e => setForm({ ...form, sbr: e.target.checked })} data-testid="ct-sbr" /> {t('Elect small business relief')} {c.sbrEligible ? t('(revenue AED 3m or less in this and every earlier period, periods ending by 31 Dec 2029)') : t('(not available: see why below)')}</label>
          <CtSbrWhy c={c} />
          {c.sbr && <p className="small muted ct-pad">{t('Under Small Business Relief no loss is used or added this period; earlier losses carry on to the next period.')}</p>}
          <h4 className="ct-sub">{t('Checks for your accountant')}</h4>
          <p className="small muted ct-pad">{t('PROfix shows these against the thresholds and does not work them out.')}</p>
          <div className="form-grid">
            {num('netInterest', 'Net interest expense (AED)', 'Interest paid less interest received in the period')}
            {num('rpTotal', 'Related-party transactions in all (AED)', 'With related parties in the period, dividends left out')}
            {num('rpMaxCategory', 'Largest related-party category (AED)', 'For example all purchases from related parties')}
            {num('cpMax', 'Largest payment to one connected person (AED)', 'An owner, director or officer, with their related parties')}
          </div>
          <CtChecks c={c} />
          {editable && dirty && <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => void serverAct(() => ctSettingsOnServer({ ...form, year: c.year }), t('Corporate tax adjustments saved.')).then(r => {
            // saved: the form takes the settings as the server keeps them (amounts to the fils, notes trimmed), so Save goes away
            // at once and the read that follows does not take the typed copy for an unsaved change
            if (r) { lastRead.current = { to, settings: JSON.stringify(r.settings) }; setForm(r.settings); setC(x => x ? { ...x, settings: r.settings } : x) } })} data-testid="ct-save">{t('Save adjustments')}</Btn><Btn variant="ghost" onClick={() => setForm(c.settings)}>{t('Undo')}</Btn></div>}
        </Section>
      </div>
      <CtLossRegister c={c} />
      <DemoScope>{t('Estimate only. Transfer pricing, related-party payments, interest limits, free zone qualifying income, groups and withholding tax are not modelled. Check with your tax agent before filing on EmaraTax.')}</DemoScope>
      {pop === 'profile' && <CtProfileModal c={c} onClose={() => setPop('')} onSaved={pf => setC(x => x ? { ...x, profile: pf } : x)} />}
      {pop === 'pack' && <CtPackModal to={to} onClose={() => setPop('')} />}
      {pop === 'final' && <CtFinalModal c={c} onClose={() => setPop('')} />}
      {pop === 'reopen' && <CtReopenModal c={c} onClose={() => setPop('')} />}
    </div>
  )
}

function DemoCorporateTaxPage() {
  const { idx, act, user, busy, can } = useApp()
  const entries = useMemo(() => journalFor(idx), [idx])
  const t = today(), fy = fiscalYear(idx.data, t)
  const [to, setTo] = useState(t)
  const s = idx.data.ct ?? ctDefaults()
  const ct = corporateTax(idx, entries, fy.from, to, s)
  const set = (patch: Partial<typeof s>) => act(d => { d.ct = { ...(d.ct ?? ctDefaults()), ...patch } })
  const editable = can('finance', 'post')
  const num = (k: 'entertainment' | 'fines' | 'exemptIncome' | 'lossBroughtForward', label: string, hint: string) =>
    <Field label={label} hint={hint}><input type="number" min={0} value={s[k] || ''} placeholder="0" disabled={!editable} onChange={e => set({ [k]: Number(e.target.value) || 0 })} data-testid={`ct-${k}`} /></Field>
  return (
    <div>
      <PageHeader title="Corporate Tax" subtitle={<span className="muted">UAE corporate tax estimate for {fy.label}: 0% on the first AED 375,000 of taxable income and 9% above it.</span>} actions={<Btn icon={<Printer size={16} />} onClick={() => window.print()}>Print</Btn>} />
      <div className="toolbar slim"><label className="tf"><span>Profit up to</span><input type="date" value={to} min={fy.from} max={fy.to} onChange={e => setTo(e.target.value)} /></label>
      <DateSlicer from={to} onChange={setTo} min={fy.from} max={fy.to} />
        <span className="muted small">Tax period {fmtRange(fy.from, fy.to)} · return and payment due {fmtDate(ct.due)}</span></div>
      <div className="kpis kpis-4">
        <Kpi testid="ct-revenue" label="Revenue" value={fmtAEDShort(ct.revenue)} sub={ct.revenue <= SBR_REVENUE ? 'Under AED 3m: small business relief possible' : 'Over AED 3m: no small business relief'} icon={<Landmark size={18} />} onClick={() => {}} />
        <Kpi testid="ct-profit" label="Accounting profit" value={fmtAEDShort(ct.profit)} sub="Before corporate tax" tone="blue" icon={<Wallet size={18} />} onClick={() => {}} />
        <Kpi testid="ct-taxable" label="Taxable income" value={fmtAEDShort(ct.taxable)} sub={`${fmtAEDShort(Math.max(0, CT_THRESHOLD - ct.taxable))} left in the 0% band`} tone="navy" icon={<FileText size={18} />} onClick={() => {}} />
        <Kpi testid="ct-tax" label="Corporate tax" value={fmtAED(ct.tax)} sub={ct.sbr ? 'Small business relief elected' : ct.taxBooked ? `${fmtAED(ct.taxBooked)} already provided` : 'No provision booked yet'} tone={ct.tax > 0 ? 'amber' : 'green'} icon={<CheckCircle2 size={18} />} onClick={() => {}} />
      </div>
      <div className="two-col">
        <Section title="Computation">
          <table className="dt statement"><tbody>
            <tr><td>Accounting profit before tax</td><td className="num">{fmtAED(ct.profit)}</td></tr>
            <tr><td>Add: 50% of client entertainment</td><td className="num">{fmtAED(ct.entertainment)}</td></tr>
            <tr><td>Add: fines and penalties</td><td className="num">{fmtAED(ct.fines)}</td></tr>
            <tr><td>Less: exempt income (dividends, qualifying gains)</td><td className="num">({fmtAED(ct.exempt)})</td></tr>
            <tr className="st-total"><td>Adjusted profit</td><td className="num">{fmtAED(ct.adjusted)}</td></tr>
            <tr><td>Less: tax losses brought forward (up to 75%)</td><td className="num">({fmtAED(ct.lossUsed)})</td></tr>
            <tr className="st-total"><td>Taxable income</td><td className="num" data-testid="ct-taxable-amt">{fmtAED(ct.taxable)}</td></tr>
            <tr><td>At 0% (first AED 375,000)</td><td className="num">{fmtAED(ct.zeroBand)}</td></tr>
            <tr><td>At 9%</td><td className="num">{fmtAED(ct.ninePct)}</td></tr>
            <tr className="st-total"><td>Corporate tax {ct.sbr ? '(small business relief: nil)' : ''}</td><td className="num" data-testid="ct-tax-amt">{fmtAED(ct.tax)}</td></tr>
          </tbody></table>
          <div className="vat-actions"><Btn perm={['finance', 'post']} variant="primary" disabled={busy || Math.abs(ct.toBook) < 0.01} onClick={() => act(d => bookCorporateTax(d, user.id, to), 'Corporate tax provision booked to the ledger.')} data-testid="ct-book">{Math.abs(ct.toBook) < 0.01 ? 'Provision is up to date' : `Book provision of ${fmtAED(ct.toBook)}`}</Btn></div>
        </Section>
        <Section title="Adjustments">
          <div className="form-grid">
            {num('entertainment', 'Client entertainment (AED)', 'Taken from account 6800 if higher')}
            {num('fines', 'Fines and penalties (AED)', 'Not deductible')}
            {num('exemptIncome', 'Exempt income (AED)', 'Dividends, qualifying participation gains')}
            {num('lossBroughtForward', 'Tax losses brought forward (AED)', 'Offset up to 75% of taxable income')}
          </div>
          <label className={cx('check-row', !ct.sbrEligible && 'muted')}><input type="checkbox" checked={s.sbr} disabled={!editable || !ct.sbrEligible} onChange={e => set({ sbr: e.target.checked })} data-testid="ct-sbr" /> Elect small business relief {ct.sbrEligible ? '(revenue AED 3m or less, periods ending by 31 Dec 2029)' : '(not available: revenue over AED 3m or period ends after 2029)'}</label>
        </Section>
      </div>
      <DemoScope>Estimate only. Transfer pricing, related-party payments, interest limits, free zone qualifying income, groups and withholding tax are not modelled. Check with your tax agent before filing on EmaraTax.</DemoScope>
    </div>
  )
}

/* ---------------- opening balances ---------------- */
const blank = (): OpeningInput => ({ date: today(), accounts: [], invoices: [], bills: [] })
export function OpeningBalancesPage() {
  const { idx, act, user, busy, toast, server, serverAct, prefs, branchesAllowed } = useApp()
  const [p, setP] = useState<OpeningInput>(blank)
  // the server keeps what was posted; the batches are read from it (full test, 9 Dec)
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(() => prefs.branch !== 'all' ? prefs.branch : myBranches[0]?.id ?? '')
  const [srvBatches, setSrvBatches] = useState<SOpeningBatch[]>([])
  useEffect(() => { if (server) openingBatchesOnServer().then(setSrvBatches, () => setSrvBatches([])) }, [server, idx.data])
  const [paste, setPaste] = useState<{ kind: 'customer' | 'supplier'; text: string } | null>(null)
  const accounts = idx.data.accounts.filter(a => ![ACC.ar, ACC.ap, ACC.inventory, ACC.opening, ACC.grni, ACC.transit].includes(a.code as '1200') && !a.itemUse?.includes('inventory'))
  const chk = openingCheck(p)
  const amt = (code: string, side: 'debit' | 'credit') => p.accounts.find(l => l.account === code)?.[side] ?? 0
  const setAmt = (code: string, side: 'debit' | 'credit', v: number) => setP(x => {
    const ex = x.accounts.find(l => l.account === code)
    const line = { account: code, debit: side === 'debit' ? v : 0, credit: side === 'credit' ? v : 0 }
    return { ...x, accounts: ex ? x.accounts.map(l => l.account === code ? line : l) : [...x.accounts, line] }
  })
  const apply = () => {
    if (!paste) return
    const rows = parseOpeningRows(idx.data, paste.kind, paste.text)
    if (!rows.length) { toast('err', 'No rows found. Use one line per document: code or name, number, date, due date, amount.'); return }
    setP(x => paste.kind === 'customer' ? { ...x, invoices: [...x.invoices, ...rows as OpeningInput['invoices']] } : { ...x, bills: [...x.bills, ...rows as OpeningInput['bills']] })
    toast('ok', `${rows.length} rows added. Check the ones without a ${paste.kind}.`); setPaste(null)
  }
  const custGrid = useRef<HTMLTableElement>(null), suppGrid = useRef<HTMLTableElement>(null)
  useLineUndo(p.invoices, invoices => setP(x => ({ ...x, invoices })), custGrid); useLineUndo(p.bills, bills => setP(x => ({ ...x, bills })), suppGrid)
  const docRows = (kind: 'customer' | 'supplier') => {
    const list = kind === 'customer' ? p.invoices : p.bills
    const parties = kind === 'customer' ? idx.data.customers : idx.data.suppliers
    const upd = (i: number, patch: Record<string, unknown>) => setP(x => kind === 'customer' ? { ...x, invoices: x.invoices.map((r, j) => j === i ? { ...r, ...patch } : r) } : { ...x, bills: x.bills.map((r, j) => j === i ? { ...r, ...patch } : r) })
    return (
      <table className="dt line-table" data-grid-keys="" data-grid={`ob-${kind}`} ref={kind === 'customer' ? custGrid : suppGrid}><thead><tr><th>{kind === 'customer' ? 'Customer' : 'Supplier'}</th><th>{kind === 'customer' ? 'Invoice no.' : 'Supplier invoice no.'} <span className="muted small">(optional)</span></th><th>Date</th><th>Due</th><th className="num">{kind === 'customer' ? 'Receivable, Dr (AED)' : 'Payable, Cr (AED)'}</th><th aria-label={tAttr('Remove')} /></tr></thead><tbody>
        {list.length === 0 && <tr><td colSpan={6} className="empty-cell">None yet. Add a row, add every {kind} at once, or paste from a spreadsheet.</td></tr>}
        {list.map((r, i) => { const pid = 'customerId' in r ? r.customerId : (r as { supplierId: string }).supplierId; return <tr key={i}>
          <td><MasterSelect kind={kind} newOnServer noOpen value={pid} onChange={v => upd(i, kind === 'customer' ? { customerId: v } : { supplierId: v })} testid={`ob-${kind}-party-${i}`} className={cx(!pid && 'bad')}><option value="">{tr('Choose…')}</option>{parties.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</MasterSelect></td>
          <td><input value={r.ref} onChange={e => upd(i, { ref: e.target.value })} data-testid={`ob-${kind}-ref-${i}`} /></td>
          <td><input type="date" value={r.date} onChange={e => upd(i, { date: e.target.value })} /></td>
          <td><input type="date" value={r.dueDate} onChange={e => upd(i, { dueDate: e.target.value })} /></td>
          <td className="num"><input type="number" className="amt" value={r.amount || ''} onChange={e => upd(i, { amount: Number(e.target.value) })} data-testid={`ob-${kind}-amt-${i}`} /></td>
          <td className="lc-remove"><button className="link small" aria-label={tAttr('Remove row')} onClick={() => setP(x => kind === 'customer' ? { ...x, invoices: x.invoices.filter((_, j) => j !== i) } : { ...x, bills: x.bills.filter((_, j) => j !== i) })}>Remove</button></td></tr> })}
      </tbody></table>
    )
  }
  const post = () => {
    if (server) { void serverAct(() => openingBalancesOnServer({ ...p, branchId }), r => `${r.no} posted. Customers and suppliers now show their opening balances.`).then(r => { if (r) { setP(blank()); void openingBatchesOnServer().then(setSrvBatches, () => {}) } }); return }
    let no = ''; if (act(d => { no = postOpeningBalances(d, p, user.id).no }, () => `${no} posted. Customers and suppliers now show their opening balances.`)) setP(blank())
  }
  return (
    <div>
      <PageHeader title="Opening Balances" subtitle={<span className="muted">Moving from another system? Enter balances on your go-live date: bank, assets, loans and equity by account, and what each customer owes you and you owe each supplier (party-wise, or invoice by invoice).</span>}
        actions={<Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={post} data-testid="ob-post">Post opening balances</Btn>} />
      <div className="toolbar slim"><label className="tf"><span>Go-live date</span><input type="date" value={p.date} max={server ? today() : undefined} onChange={e => setP(x => ({ ...x, date: e.target.value }))} data-testid="ob-date" /></label>
        {server && myBranches.length > 1 && <label className="tf"><span>Branch</span><MasterSelect kind="branch" newOnServer value={branchId} onChange={v => setBranchId(v)} testid="ob-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></label>}
        <div className={cx('ob-check', chk.toEquity === 0 ? 'ok' : 'warn')} data-testid="ob-check"><span>Debits {fmtAED(chk.dr)}</span><span>Credits {fmtAED(chk.cr)}</span><b>{chk.toEquity === 0 ? 'Balanced' : `${fmtAED(Math.abs(chk.toEquity))} goes to Opening Balance Equity`}</b></div></div>
      <div className="two-col">
        <Section title="Account balances" className="ob-accounts">
          <table className="dt line-table" data-grid-keys=""><thead><tr><th>Account</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead><tbody>
            {accounts.map(a => <tr key={a.code}><td>{a.code} {a.name} <small className="muted">{a.type}</small></td>
              <td className="num"><input type="number" className="amt" value={amt(a.code, 'debit') || ''} onChange={e => setAmt(a.code, 'debit', Number(e.target.value))} aria-label={`Debit ${a.name}`} data-testid={`ob-dr-${a.code}`} /></td>
              <td className="num"><input type="number" className="amt" value={amt(a.code, 'credit') || ''} onChange={e => setAmt(a.code, 'credit', Number(e.target.value))} aria-label={`Credit ${a.name}`} data-testid={`ob-cr-${a.code}`} /></td></tr>)}
          </tbody></table>
          <p className="muted small">Receivables and payables come from the open documents on the right. Stock comes from Opening Stock, so every item has a quantity and cost.</p>
        </Section>
        <div>
          <p className="small muted">Customer and supplier opening balances: enter one line per party with its total, or one line per old invoice or bill so each can be collected or paid on its own. Lines with no number get OB-code. Rows left at zero are skipped. A balance can also be entered when creating the customer or supplier.</p>
          {(['customer', 'supplier'] as const).map(k => <Section key={k} title={k === 'customer' ? `Customer opening balances (receivable) · ${fmtAED(chk.ar)}` : `Supplier opening balances (payable) · ${fmtAED(chk.ap)}`}
            actions={<><Btn size="sm" onClick={() => setP(x => k === 'customer' ? { ...x, invoices: [...x.invoices, { customerId: '', ref: '', date: x.date, dueDate: x.date, amount: 0 }] } : { ...x, bills: [...x.bills, { supplierId: '', ref: '', date: x.date, dueDate: x.date, amount: 0 }] })} data-testid={`ob-add-${k}`} data-grid-add={`ob-${k}`}>Add row</Btn>
              <Btn size="sm" onClick={() => setP(x => { const have = new Set(k === 'customer' ? x.invoices.map(r => r.customerId) : x.bills.map(r => r.supplierId)); const all = (k === 'customer' ? idx.data.customers : idx.data.suppliers).filter(c => !c.internal && c.id !== 'c-walkin' && !have.has(c.id))
                return k === 'customer' ? { ...x, invoices: [...x.invoices, ...all.map(c => ({ customerId: c.id, ref: '', date: x.date, dueDate: x.date, amount: 0 }))] } : { ...x, bills: [...x.bills, ...all.map(c => ({ supplierId: c.id, ref: '', date: x.date, dueDate: x.date, amount: 0 }))] } })} data-testid={`ob-all-${k}`}>Add every {k}</Btn>
              <Btn size="sm" onClick={() => setPaste({ kind: k, text: '' })} data-testid={`ob-paste-${k}`}>Paste from spreadsheet</Btn></>}>
            {paste?.kind === k && <div className="ob-paste"><textarea rows={4} value={paste.text} onChange={e => setPaste({ kind: k, text: e.target.value })} placeholder={k === 'customer' ? 'C-001, OLD-1042, 2026-10-12, 2026-11-11, 12500' : 'S-002, CC-88812, 2026-10-20, 2026-12-04, 8400'} data-testid="ob-paste-text" />
              <Btn size="sm" variant="primary" onClick={apply} data-testid="ob-paste-apply">Add rows</Btn></div>}
            {docRows(k)}
          </Section>)}
        </div>
      </div>
      {server && srvBatches.length > 0 && <Section title="Posted"><div data-testid="ob-posted">{srvBatches.map(b => <div key={b.id} className="wh-row"><span><b>{b.no}</b> · go-live {fmtDate(b.date)} · {b.accounts} accounts, {b.invoices} invoices, {b.bills} bills{b.journalNo ? ` · ${b.journalNo}` : ''}</span><span>{b.postedByName}</span></div>)}</div></Section>}
      {!server && (idx.data.openingBatches ?? []).length > 0 && <Section title="Posted">{idx.data.openingBatches!.map(b => <div key={b.id} className="wh-row"><span><b>{b.no}</b> · go-live {fmtDate(b.date)} · {b.invoiceIds.length} invoices, {b.billIds.length} bills</span><span>{idx.data.users.find(u => u.id === b.by)?.name}</span></div>)}</Section>}
    </div>
  )
}
