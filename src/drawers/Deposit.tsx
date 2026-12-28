import { DocNotes } from '../components/DocNotes'
import { useState } from 'react'
import { Eye, Undo2 } from 'lucide-react'
import { printView } from '../lib/printDoc'
import { advanceView } from '../lib/officePaper'
import { useApp } from '../lib/store'
import { Btn, Drawer, Field, Section, StatusBadge, DocFacts } from '../components/ui'
import { Actions } from './common'
import { ProfileLink } from '../components/ProfileLink'
import { RecordDetails } from '../components/RecordDetails'
import { History } from '../components/Approvals'
import { ServerPostings } from './AnyStage'
import { RelatedDocs } from './Related'
import { invoiceBalance } from '../lib/engine'
import { billBalance } from '../lib/accounting'
import { invoicesForAdvance, retainers, retApplied, retLeft, retRefunded } from '../lib/books'
import { advances, advLeft, advRecovered, recoverableBills } from '../lib/terms'
import { applyPartyAdvanceOnServer, releaseAdvanceOnServer } from '../lib/server'
import { depositStatus, type DepositUse } from '../lib/deposits'
import { t, tf } from '../lib/i18n'
import { fmtAED, fmtDate, round2 } from '../lib/util'

/*
 * Client list 23 Dec (DA-01 to DA-06): one customer deposit (or supplier advance): how much of it is set against which
 * documents and how much is free. Finance sets it against an open document, takes it back, or moves it to another one;
 * each step is a new entry, nothing already posted is changed.
 */
type Side = 'customer' | 'supplier'

/** Take an allocation back, or move it to another open document of the same party. Opens in place, under the row it is for. */
export function ReleaseForm({ side, advanceId, use, docNo, onDone }: { side: Side; advanceId: string; use: { id: string; amount: number; docId: string }; docNo: string; onDone: () => void }) {
  const { idx, serverAct, busy } = useApp()
  const d = idx.data
  const cust = side === 'customer'
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const a = cust ? retainers(d).find(x => x.id === advanceId) : undefined, s = cust ? undefined : advances(d).find(x => x.id === advanceId)
  const targets = cust ? (a ? invoicesForAdvance(d, a) : []).filter(i => i.id !== use.docId).map(i => ({ id: i.id, no: i.no, left: invoiceBalance(i) }))
    : (s ? recoverableBills(d, s) : []).filter(b => b.id !== use.docId).map(b => ({ id: b.id, no: b.no, left: billBalance(b) }))
  const target = targets.find(x => x.id === to)
  const moves = target ? Math.min(use.amount, target.left) : 0
  const save = () => void serverAct(() => releaseAdvanceOnServer(side, advanceId, { useId: use.id, reason, ...(to ? { toDocId: to } : {}) }),
    r => target ? tf('{amt} moved from {from} to {to}.', { amt: fmtAED(Number(r.movedAmount ?? 0)), from: docNo, to: target.no }) : tf('{amt} taken back from {no}. It is free on the deposit again.', { amt: fmtAED(use.amount), no: docNo }))
    .then(r => { if (r) onDone() })
  return <div className="release-form" data-testid="release-form">
    <p className="small"><b>{tf('{amt} set against {no}', { amt: fmtAED(use.amount), no: docNo })}</b></p>
    <div className="form-grid flat">
      <Field label="Then set it against" hint={target && moves < use.amount - 0.004 ? tf('{no} owes {left}: the rest stays free on the deposit.', { no: target.no, left: fmtAED(target.left) }) : undefined}>
        <select value={to} onChange={e => setTo(e.target.value)} data-testid="release-to"><option value="">{t('Nothing: keep it free on the deposit')}</option>{targets.map(x => <option key={x.id} value={x.id}>{x.no} · {fmtAED(x.left)}</option>)}</select></Field>
      <Field label="Reason" required><input value={reason} onChange={e => setReason(e.target.value)} placeholder={t('e.g. Set against the wrong invoice')} maxLength={200} data-testid="release-reason" /></Field>
    </div>
    <div className="inline-form"><Btn perm={['finance', 'post']} variant="primary" disabled={busy || !reason.trim()} onClick={save} data-testid="release-save">{to ? 'Move' : 'Take back'}</Btn><Btn onClick={onDone} data-testid="release-cancel">Cancel</Btn></div>
  </div>
}

/** What a deposit was used for, newest last, each allocation with "Take back or move" while it stands. */
export function DepositUses({ side, id, uses }: { side: Side; id: string; uses: DepositUse[] }) {
  const { idx, openDrawer, can, server } = useApp()
  const [sel, setSel] = useState('')
  const cust = side === 'customer'
  const noOf = (docId: string) => (cust ? idx.data.invoices.find(i => i.id === docId)?.no : idx.data.bills.find(b => b.id === docId)?.no) ?? t('a deleted document')
  const open = uses.find(u => u.id === sel && u.kind === 'apply' && !u.releasedBy)
  return <>
    <table className="dt dt-stack" data-testid="deposit-uses"><thead><tr><th>{t('Date')}</th><th>{t('What')}</th><th className="num">{t('Amount')}</th><th /></tr></thead>
      <tbody>{uses.length ? uses.map(u => <tr key={u.id} data-testid={`deposit-use-${u.kind}`}>
        <td data-stack-label={t('Date')}>{fmtDate(u.date)}</td>
        <td data-stack-label={t('What')}>{u.kind === 'refund' ? <>{t('Refunded')}{u.reason ? `: ${u.reason}` : ''}</> : <>{t(u.kind === 'apply' ? 'Set against' : 'Taken back from')} <button type="button" className="link" onClick={() => openDrawer(cust ? { kind: 'invoice', id: u.docId, keep: true } : { kind: 'bill', id: u.docId, keep: true })}>{noOf(u.docId)}</button>
          {u.auto && <span className="muted small"> · {t('automatically')}</span>}{u.kind === 'release' && u.reason && <span className="muted small"> · {u.reason}</span>}{u.releasedBy && <span className="muted small"> · {t('taken back later')}</span>}</>}</td>
        <td className="num" data-stack-label={t('Amount')}>{fmtAED(u.amount)}</td>
        <td>{server && can('finance', 'post') && u.kind === 'apply' && !u.releasedBy && sel !== u.id && <button type="button" className="link small" onClick={() => setSel(u.id)} data-testid={`deposit-release-${noOf(u.docId)}`}>{t('Take back or move')}</button>}</td>
      </tr>) : <tr><td colSpan={4} className="empty-cell">{t('Not used yet.')}</td></tr>}</tbody></table>
    {open && <ReleaseForm key={open.id} side={side} advanceId={id} use={open} docNo={noOf(open.docId)} onDone={() => setSel('')} />}
  </>
}

/** The advance as a page with the company's heading: a receipt for the customer, a voucher for the supplier. */
export function AdvancePrint({ side, id }: { side: Side; id: string }) {
  const { idx } = useApp(), d = idx.data
  const c = side === 'customer' ? retainers(d).find(x => x.id === id) : undefined, s = side === 'supplier' ? advances(d).find(x => x.id === id) : undefined
  const a = c ?? s
  if (!a) return null
  const uses = a.uses ? a.uses.filter(u => u.kind === 'apply' && !u.releasedBy).map(u => ({ docId: u.docId, date: u.date, amount: u.amount }))
    : c ? c.applied.map(u => ({ docId: u.invoiceId, date: u.date, amount: u.amount })) : s!.recoveries.map(u => ({ docId: u.billId, date: u.date, amount: u.amount }))
  const paper = () => advanceView(side, { ...a, partyId: c ? c.customerId : s!.supplierId, left: c ? retLeft(c) : advLeft(s!), order: c ? d.salesOrders.find(o => o.id === c.soId)?.no : d.pos.find(o => o.id === s!.poId)?.no, vat: c?.vat, ref: c?.ref,
    uses: uses.map(u => ({ doc: (c ? d.invoices : d.bills).find(x => x.id === u.docId)?.no ?? '', date: u.date, amount: u.amount })) })
  return <Btn icon={<Eye size={16} />} onClick={() => printView(d, paper())} data-testid="deposit-print">{t('Preview / PDF')}</Btn>
}

/** A deposit's own panel, opened from its number anywhere (a customer's transactions, a related list, the search). */
export function DepositView({ side, id }: { side: Side; id: string }) {
  const { idx, can, busy, serverAct, navigate, closeAllDrawers, screenOpen } = useApp()
  const d = idx.data
  const [amt, setAmt] = useState<Record<string, string>>({})
  const cust = side === 'customer'
  const c = cust ? retainers(d).find(x => x.id === id) : undefined, s = cust ? undefined : advances(d).find(x => x.id === id)
  const a = c ?? s
  if (!a) return <Drawer title={t(cust ? 'Customer deposit' : 'Supplier advance')}><p>{t('This record is not among those you can see.')}</p></Drawer>
  const used = c ? retApplied(c) : advRecovered(s!), refunded = c ? retRefunded(c) : 0, left = c ? retLeft(c) : advLeft(s!)
  const order = c ? d.salesOrders.find(o => o.id === c.soId)?.no : d.pos.find(o => o.id === s!.poId)?.no
  const openDocs = left > 0.004 ? (c ? invoicesForAdvance(d, c).map(i => ({ id: i.id, no: i.no, date: i.date, left: invoiceBalance(i) })) : recoverableBills(d, s!).map(b => ({ id: b.id, no: b.no, date: b.date, left: billBalance(b) }))) : []
  const page = cust ? ['finance', 'customer-advances'] as const : ['procurement', 'advances'] as const
  const allocate = (docId: string, no: string, amount: number) => void serverAct(() => applyPartyAdvanceOnServer(side, id, docId, amount), tf('{amt} set against {no}.', { amt: fmtAED(amount), no })).then(r => { if (r) setAmt({}) })
  return <Drawer wide del={{ type: cust ? 'customer_advance' : 'supplier_advance', id }} top={<AdvancePrint side={side} id={id} />} title={<>{a.no} <StatusBadge status={depositStatus(a.amount, used, refunded)} /></>} subtitle={<><ProfileLink type={cust ? 'customers' : 'suppliers'} id={c ? c.customerId : s!.supplierId} /> · {t(cust ? 'Customer deposit' : 'Supplier advance')}</>}
    head={<DocFacts items={[['Date', fmtDate(a.date)], ['Amount', <b key="a">{fmtAED(a.amount)}</b>], [cust ? 'Allocated to invoices' : 'Recovered from bills', <span key="u" data-testid="deposit-allocated">{fmtAED(used)}</span>], ...(refunded > 0 ? [['Refunded', fmtAED(refunded)] as [string, string]] : []),
      ['Unallocated', <b key="l" data-testid="deposit-left">{fmtAED(left)}</b>], [cust ? 'Received into' : 'Paid from', d.accounts.find(x => x.code === a.bankAccount)?.name ?? (a.bankAccount || t('No bank: a credit held'))],
      ...(order ? [[cust ? 'Sales order' : 'Purchase order', order] as [string, string]] : []), ...(c?.vat ? [['VAT inside', fmtAED(c.vat)] as [string, string]] : []), ...(c?.ref ? [['Reference', c.ref] as [string, string]] : []), ...(a.note ? [['Note', a.note] as [string, string]] : [])]} />}
    footer={screenOpen(page[0], page[1]) ? <Actions>{cust && left > 0.004 && can('finance', 'post') && <Btn icon={<Undo2 size={16} />} onClick={() => { closeAllDrawers(); navigate({ module: page[0], page: page[1] }) }} data-testid="deposit-refund">Refund on Customer Advances</Btn>}</Actions> : undefined}>
    <Section title="Allocations"><DepositUses side={side} id={id} uses={a.uses ?? []} /></Section>
    {left > 0.004 && can('finance', 'post') && <Section title={cust ? 'Set it against an open invoice' : 'Set it against an open bill'}>
      {openDocs.length ? <table className="dt dt-stack" data-testid="deposit-open"><thead><tr><th>{t(cust ? 'Invoice' : 'Bill')}</th><th>{t('Date')}</th><th className="num">{t('Left to pay')}</th><th className="num">{t('Allocate')}</th></tr></thead>
        <tbody>{openDocs.map(x => { const max = round2(Math.min(left, x.left)), v = amt[x.id] ?? String(max), n = Number(v), bad = !(n > 0) || n > max + 0.004
          return <tr key={x.id}><td>{x.no}</td><td>{fmtDate(x.date)}</td><td className="num">{fmtAED(x.left)}</td><td className="num"><span className="rem-acts"><input className="amt" inputMode="decimal" value={v} onChange={e => setAmt({ ...amt, [x.id]: e.target.value })} aria-label={tf('Allocate to {no}', { no: x.no })} aria-invalid={bad} data-testid={`deposit-amt-${x.no}`} />
            <Btn size="sm" perm={['finance', 'post']} variant="primary" disabled={busy || bad} onClick={() => allocate(x.id, x.no, round2(n))} data-testid={`deposit-apply-${x.no}`}>Allocate</Btn></span></td></tr> })}</tbody></table>
        : <p className="small muted">{t(cust ? 'No open invoices for this customer.' : 'No open bills from this supplier.')}</p>}
    </Section>}
    <RelatedDocs type={cust ? 'deposit' : 'advance'} id={id} />
    <DocNotes kind={cust ? 'customer_advance' : 'supplier_advance'} id={id} />
    <RecordDetails ledger={can('finance', 'view')}>{can('finance', 'view') && <Section title="Finance posting"><ServerPostings sourceId={id} /></Section>}<History docId={id} /></RecordDetails>
  </Drawer>
}
