import { DocNotes } from '../components/DocNotes'
import { ProgressStrip, type OwnStep } from './ProgressPanel'
import { tAttr, tf } from '../lib/i18n'
import { useState } from 'react'
import { draftTitle } from '../lib/draftTitle'
import { AlertTriangle, Eye } from 'lucide-react'
import { printView } from '../lib/printDoc'
import { chequeView } from '../lib/officePaper'
import { t as tx } from '../lib/i18n'
import { useApp } from '../lib/store'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow } from '../components/ui'
import { Btn, Postings, Actions } from './common'
import { History } from '../components/Approvals'
import { receivePDC, issuePDC, depositPDC, clearPDC, bouncePDC, cancelPDC, bouncedCount } from '../lib/tax'
import { billBalance } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'
import { issuePdcOnServer, pdcStepOnServer, receivePdcOnServer, asDraft, type DraftEdit } from '../lib/server'
import { RecordDetails } from '../components/RecordDetails'
import { WrapSelect } from '../components/MasterSelect'

export function PDCView({ id }: { id: string }) {
  const { idx, act, user, busy, openDrawer, server, serverAct } = useApp()
  // on the server each step is posted there and the books reload; in the demo it runs in the browser
  const step = (s: 'deposit' | 'clear' | 'bounce' | 'cancel', demo: Parameters<typeof act>[0], ok: string, b: { reason?: string; charge?: number } = {}) =>
    server ? void serverAct(() => pdcStepOnServer(id, s, b), ok) : act(demo, ok)
  const [reason, setReason] = useState('')
  const [charge, setCharge] = useState('105')
  const c = (idx.data.pdcs ?? []).find(x => x.id === id)
  if (!c) return <Drawer title="Cheque not found"><p>This cheque no longer exists.</p></Drawer>
  const inbound = c.direction === 'in'
  const party = inbound ? idx.customers.get(c.partyId) : idx.suppliers.get(c.partyId)
  const t = today(), early = t < c.chequeDate
  const bank = idx.data.accounts.find(a => a.code === c.bankAccount)?.name
  const steps = inbound
    ? [{ label: 'Received', sub: fmtDate(c.receivedOn), state: 'done' as const }, { label: 'Cheque date', sub: fmtDate(c.chequeDate), state: early ? 'current' as const : 'done' as const },
       { label: 'Deposited', sub: c.depositedOn ? fmtDate(c.depositedOn) : '', state: c.depositedOn ? 'done' as const : early ? 'todo' as const : 'current' as const },
       { label: c.status === 'Bounced' ? 'Returned unpaid' : 'Cleared', sub: c.clearedOn ? fmtDate(c.clearedOn) : c.bouncedOn ? fmtDate(c.bouncedOn) : '', state: c.clearedOn || c.bouncedOn ? 'done' as const : c.depositedOn ? 'current' as const : 'todo' as const }]
    : [{ label: 'Issued', sub: fmtDate(c.receivedOn), state: 'done' as const }, { label: 'Cheque date', sub: fmtDate(c.chequeDate), state: early ? 'current' as const : 'done' as const },
       { label: c.status === 'Cancelled' ? 'Cancelled' : 'Paid by bank', sub: c.clearedOn ? fmtDate(c.clearedOn) : c.cancelledOn ? fmtDate(c.cancelledOn) : '', state: c.clearedOn || c.cancelledOn ? 'done' as const : early ? 'todo' as const : 'current' as const }]
  const off = c.status === 'Bounced' ? 'Returned unpaid' : c.status === 'Cancelled' ? 'Cancelled' : '', offOn = c.bouncedOn ?? c.cancelledOn
  const path: OwnStep[] = steps.map((s, i) => off && i === steps.length - 1 ? { label: off, state: 'stopped', sub: offOn ? fmtDate(offOn) : '' } : { ...s, ...(s.label === 'Cheque date' ? {} : { who: 'Finance' }) })
  const docs = c.allocations.map(a => inbound ? { a, doc: idx.data.invoices.find(i => i.id === a.docId), kind: 'invoice' as const } : { a, doc: idx.data.bills.find(b => b.id === a.docId), kind: 'bill' as const })
  const live = ['In hand', 'Deposited', 'Issued'].includes(c.status)
  return (
    <Drawer wide del={{ type: 'pdc', id: c.id }} top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, chequeView(c))} data-testid="pdc-print">{tx('Preview / PDF')}</Btn>} title={<>{c.no} <StatusBadge status={c.status} /></>} subtitle={<>{inbound ? 'Cheque from' : 'Cheque to'} {party?.name}</>}
      head={<ProgressStrip bar={steps} items={[['Received from / paid to', party?.name ?? ''], ['Cheque number', c.chequeNo], ['Drawn on', c.bankName], ['Cheque date', fmtDate(c.chequeDate)], [inbound ? 'Received on' : 'Issued on', fmtDate(c.receivedOn)], ['Amount', fmtAED(c.amount)], !!c.depositedOn && ['Deposited on', fmtDate(c.depositedOn)], !!c.clearedOn && [inbound ? 'Cleared on' : 'Paid by bank on', fmtDate(c.clearedOn)], !!c.bouncedOn && ['Returned on', fmtDate(c.bouncedOn)], !!c.cancelledOn && ['Cancelled on', fmtDate(c.cancelledOn)]]} steps={path} testid="pdc-progress" />}
      aside={<AsideBlock title="Cheque"><AsideRow label={inbound ? 'Deposit to' : 'Drawn on'}>{bank}</AsideRow>{inbound && bouncedCount(idx.data, c.partyId) > 0 ? <AsideRow label="Returned cheques">{bouncedCount(idx.data, c.partyId)}</AsideRow> : null}</AsideBlock>}
      footer={live ? <Actions>
        {c.status === 'In hand' && <Btn perm={['finance', 'post']} variant="primary" disabled={busy || early} title={early ? `Dated ${fmtDate(c.chequeDate)}: the bank will not take it before then` : undefined} onClick={() => step('deposit', d => depositPDC(d, c.id, t, user.id), `${c.no} deposited to ${bank}.`)} data-testid="pdc-deposit">Deposit</Btn>}
        {(c.status === 'Deposited' || c.status === 'Issued') && <Btn perm={['finance', 'post']} variant="primary" disabled={busy || early} onClick={() => step('clear', d => clearPDC(d, c.id, t, user.id), inbound ? `${c.no} cleared. The money is in ${bank}.` : `${c.no} paid by the bank.`)} data-testid="pdc-clear">{inbound ? 'Mark cleared' : 'Mark paid by bank'}</Btn>}
      </Actions> : undefined}>
      {early && live && <p className="banner warn small" data-testid="pdc-early"><AlertTriangle size={15} aria-hidden /> Dated {fmtDate(c.chequeDate)}. It can be {inbound ? 'deposited' : 'presented'} from that day, in {Math.max(0, Math.round((new Date(c.chequeDate).getTime() - new Date(t).getTime()) / 86400000))} days.</p>}
      {c.status === 'Bounced' && <p className="banner warn small" data-testid="pdc-bounced"><AlertTriangle size={15} aria-hidden /> Returned unpaid on {fmtDate(c.bouncedOn!)}: {c.reason}. The invoices it settled are open again.</p>}
      <Section title={inbound ? 'Invoices it settles' : 'Bills it settles'}>
        {docs.map(({ a, doc, kind }) => <div key={a.docId} className="wh-row"><span><button className="link" onClick={() => doc && openDrawer({ kind, id: doc.id })}>{doc ? ('supplierRef' in doc ? `${doc.no} · ${doc.supplierRef}` : doc.no) : a.docId}</button></span><span>{fmtAED(a.amount)}</span></div>)}
      </Section>
      {inbound && live && <Section title="Bank returned it unpaid?">
        <div className="form-grid">
          <Field label="Reason"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Insufficient funds, signature mismatch…')} data-testid="pdc-reason" /></Field>
          <Field label="Bank charge (AED)"><input type="number" min={0} value={charge} onChange={e => setCharge(e.target.value)} data-testid="pdc-charge" /></Field>
        </div>
        <Btn perm={['finance', 'post']} variant="danger" disabled={busy} onClick={() => step('bounce', d => bouncePDC(d, c.id, reason, t, user.id, Number(charge) || 0), `${c.no} marked as returned. The invoices are open again.`, { reason, charge: Number(charge) || 0 })} data-testid="pdc-bounce">Mark returned unpaid</Btn>
      </Section>}
      {!inbound && c.status === 'Issued' && <Section title="Stop this cheque?">
        <Field label="Reason"><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('Replaced by a bank transfer…')} data-testid="pdc-reason" /></Field>
        <Btn perm={['finance', 'post']} variant="danger" disabled={busy} onClick={() => step('cancel', d => cancelPDC(d, c.id, reason, t, user.id), `${c.no} cancelled. The bills are open again.`, { reason })} data-testid="pdc-cancel">Cancel cheque</Btn>
      </Section>}
      <DocNotes kind="pdc" id={c.id} />
      <RecordDetails><Section title="Finance posting"><Postings sourceId={c.id} /></Section>
      <History docId={c.id} kind="pdc" /></RecordDetails>
    </Drawer>
  )
}

export function PDCNew({ direction, partyId, draft, start }: { direction: 'in' | 'out'; partyId?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, act, user, openDrawer, busy, server, serverAct } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ party: string; picked: string[] | null; amount: string; chequeNo: string; bankName: string; chequeDate: string }>
  const inbound = direction === 'in'
  const parties = inbound ? idx.data.customers.filter(c => idx.data.invoices.some(i => i.customerId === c.id && invoiceBalance(i) > 0)) : idx.data.suppliers.filter(s => idx.data.bills.some(b => b.supplierId === s.id && billBalance(b) > 0 && !b.hold))
  const [party, setParty] = useState(df.party ?? partyId ?? '')
  const open = inbound ? idx.data.invoices.filter(i => i.customerId === party && invoiceBalance(i) > 0).map(i => ({ id: i.id, no: i.no, due: i.dueDate, bal: invoiceBalance(i) }))
    : idx.data.bills.filter(b => b.supplierId === party && billBalance(b) > 0 && !b.hold).map(b => ({ id: b.id, no: `${b.no} · ${b.supplierRef}`, due: b.dueDate, bal: billBalance(b) }))
  const [picked, setPicked] = useState<string[] | null>(df.picked ?? null)
  const sel = picked ?? open.map(o => o.id)
  const total = Math.round(open.filter(o => sel.includes(o.id)).reduce((s, o) => s + o.bal, 0) * 100) / 100
  const [amount, setAmount] = useState(df.amount ?? '')
  const [chequeNo, setChequeNo] = useState(df.chequeNo ?? '')
  const [bankName, setBankName] = useState(df.bankName ?? '')
  const [chequeDate, setChequeDate] = useState(df.chequeDate ?? addDays(today(), 30))
  const save = () => {
    if (server) {
      const p = { chequeNo, chequeDate, amount: Number(amount || total) }
      const who = (inbound ? idx.data.customers : idx.data.suppliers).find(x => x.id === party)?.name ?? ''
      // PROfixs save concept (BR-104 stage 3): Save keeps a draft; Submit records the cheque
      void serverAct(() => asDraft({ docType: 'pdc', form: { direction, party, picked: sel, amount, chequeNo, bankName, chequeDate }, summary: { party: who, amount: p.amount, date: chequeDate, text: [inbound ? 'Cheque received' : 'Cheque issued', chequeNo.trim(), bankName.trim()].filter(Boolean).join(' · ') }, edit: draft },
        () => inbound ? receivePdcOnServer({ ...p, customerId: party, bankName, invoiceIds: sel }) : issuePdcOnServer({ ...p, supplierId: party, billIds: sel })),
        r => inbound ? `Cheque ${r.docNo} recorded as in hand. The invoices are settled; the bank sees it when it clears.` : `Cheque ${r.docNo} issued. The bills are settled; the bank pays it when presented.`)
        .then(r => { if (r) openDrawer({ kind: 'pdc', id: r.id }, true) })
      return
    }
    let id = ''
    const ok = act(d => {
      const p = { chequeNo, chequeDate, amount: Number(amount || total), date: today() }
      id = (inbound ? receivePDC(d, { ...p, customerId: party, bankName, invoiceIds: sel }, user.id) : issuePDC(d, { ...p, supplierId: party, billIds: sel }, user.id)).id
    }, inbound ? 'Cheque recorded as in hand. The invoices are settled; the bank sees it when it clears.' : 'Cheque issued. The bills are settled; the bank pays it when presented.')
    if (ok && id) openDrawer({ kind: 'pdc', id }, true)
  }
  return (
    <Drawer title={draftTitle(draft, 'post-dated cheque', inbound ? 'Receive a post-dated cheque' : 'Issue a post-dated cheque')} subtitle={inbound ? 'Customer pays with a cheque dated in the future' : 'Pay a supplier with a cheque dated in the future'}
      footer={<Actions><Btn perm={['finance', 'post']} variant="primary" disabled={busy || !party} onClick={save} data-testid="pdc-save">{tx(server ? 'Save' : inbound ? 'Record cheque' : 'Issue cheque')}</Btn></Actions>}>
      <div className="form-grid">
        <Field label={inbound ? 'Customer' : 'Supplier'}><WrapSelect value={party} onChange={e => { setParty(e.target.value); setPicked(null) }} data-testid="pdc-party" data-rec-kind={inbound ? 'customer' : 'supplier'}><option value="">{tx('Choose…')}</option>{parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</WrapSelect></Field>
        <Field label="Cheque number"><input value={chequeNo} onChange={e => setChequeNo(e.target.value)} data-testid="pdc-no" /></Field>
        {inbound && <Field label="Drawn on (bank)"><input value={bankName} onChange={e => setBankName(e.target.value)} placeholder={tAttr('Emirates NBD, ADCB, FAB…')} data-testid="pdc-bank" /></Field>}
        <Field label="Cheque date"><input type="date" value={chequeDate} onChange={e => setChequeDate(e.target.value)} data-testid="pdc-date" /></Field>
        <Field label="Amount (AED)" hint={tf(inbound ? 'Selected invoices: {amt}' : 'Selected bills: {amt}', { amt: fmtAED(total) })}><input type="number" min={0} step={0.01} value={amount} placeholder={String(total)} onChange={e => setAmount(e.target.value)} data-testid="pdc-amount" /></Field>
      </div>
      <Section title={inbound ? 'Open invoices' : 'Open bills'}>
        {open.length === 0 && <p className="muted small">{tx('Nothing open.')}</p>}
        {open.map(o => <label key={o.id} className="wh-row"><span><input type="checkbox" checked={sel.includes(o.id)} onChange={() => setPicked(sel.includes(o.id) ? sel.filter(x => x !== o.id) : [...sel, o.id])} /> <b>{o.no}</b> · {tx('due')} {fmtDate(o.due)}</span><span>{fmtAED(o.bal)}</span></label>)}
      </Section>
    </Drawer>
  )
}
