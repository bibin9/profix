import { t as tx, tf, tAttr } from '../lib/i18n'
/* "+ New" for screens whose documents are made from another document: a customer receipt over several invoices,
   and pickers that open the purchase order to receive against, the invoice to return goods on, or the order to return to a supplier. */
import { draftTitle, keptDate } from '../lib/draftTitle'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { useState } from 'react'
import { useApp } from '../lib/store'
import { anyBranch, receivableNow, receivesAlone } from '../lib/docOrder'
import { ForeignPanel } from './Fx'
import { fmtFx } from '../lib/currency'
import { Drawer, Field, Section } from '../components/ui'
import { Btn, Actions, AgainstPick, OverpayBox } from './common'
import { overpaid } from '../lib/payDue'
import { Plus, PackageCheck, Undo2 } from 'lucide-react'
import { ACC, receiveFromCustomer } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { returnable } from '../lib/buying'
import { returnableOnInvoice } from '../lib/selling'
import { fmtAED, fmtDate, round2, today } from '../lib/util'
import { receiptOnServer, asDraft, type DraftEdit } from '../lib/server'
import { usePendingFiles } from '../components/Attachments'
import { planPicks } from '../lib/payPick'

/** invoiceIds: raised from a sales order with an amount due (UAT 11 Dec): its invoices come ticked, with the amount due. */
export function ReceiptNew({ customerId, invoiceIds, draft, start }: { customerId?: string; invoiceIds?: string[]; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, act, openDrawer, busy, server, serverAct, prefs, branchesAllowed } = useApp()
  const d = idx.data
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ cust: string; branchId: string; bank: string; date: string; ref: string; ticked: string[]; amt: string | null; asAdvance: boolean; typed: Record<string, string>; onAccount: boolean }>
  const [cust, setCust] = useState(df.cust ?? customerId ?? '')
  // nothing to allocate (server): the branch the advance is held in, the one in view or the user's first
  const myBranches = d.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(df.branchId ?? (prefs.branch !== 'all' && myBranches.some(b => b.id === prefs.branch) ? prefs.branch : myBranches[0]?.id ?? ''))
  const [bank, setBank] = useState<string>(df.bank ?? ACC.bank)
  const [date, setDate] = useState(df.date ?? today())
  const [ref, setRef] = useState(df.ref ?? '')
  // BRD v1.3, BR-79: the bank slip or cheque copy, attached while the receipt is entered
  const att = usePendingFiles('books')
  const open = d.invoices.filter(i => i.customerId === cust && !i.fx && invoiceBalance(i) > 0.005).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  const [ticked, setTicked] = useState<string[]>(() => df.ticked ?? open.filter(i => invoiceIds?.includes(i.id)).map(i => i.id))
  // UAT 11 Dec: the amount follows what is due (the ticked invoices, or all open ones) until the user types one
  const [amt, setAmt] = useState<string | null>(df.amt ?? null)
  const [asAdvance, setAsAdvance] = useState(df.asAdvance ?? false)
  const owing = round2(open.reduce((s, i) => s + invoiceBalance(i), 0))
  // 17 Dec: an amount can be typed against each invoice; the ticked ones without one are received in full
  const [typed, setTyped] = useState<Record<string, string>>(df.typed ?? {})
  const foreign = d.invoices.filter(i => i.customerId === cust && i.fx && invoiceBalance(i) > 0.005).sort((a, b) => a.date.localeCompare(b.date))
  // 31 Dec (customer feedback, server): money taken on account settles no invoice now; it is set against them later. The only choice when nothing is due
  const [wantAccount, setWantAccount] = useState(df.onAccount ?? false)
  const noneOpen = !open.length && !foreign.length
  const onAccount = server && !!cust && (wantAccount || noneOpen)
  const docs = onAccount ? [] : open.map(i => ({ id: i.id, no: i.no, balance: invoiceBalance(i) }))
  const auto = planPicks(docs, ticked, typed, null).needed
  const shown = amt ?? (auto > 0 ? auto.toFixed(2) : '')
  const amount = Number(shown || auto)
  const plan = planPicks(docs, ticked, typed, amount)
  const typeRow = (id: string, v: string) => { setTyped(t => ({ ...t, [id]: v })); if (Number(v) > 0) setTicked(t => t.includes(id) ? t : [...t, id]); setAmt(null); setAsAdvance(false) }
  // more than is due on the server is kept as the customer's advance: say so and ask first (only when something is due)
  const excess = server && docs.length ? overpaid(amount, auto) : 0
  // one switched off, or merged into another, still pays what it owes
  const withDue = [...d.customers, ...(d.inactiveCustomers ?? [])].filter(c => d.invoices.some(i => i.customerId === c.id && invoiceBalance(i) > 0.005))
  // start at any stage (10 Dec, server): money from a customer with nothing due is kept as their advance, applied to their next invoice
  const noDue = server ? d.customers.filter(c => !c.inactive && !withDue.includes(c)) : []
  const saveOnServer = () => {
    // allocate to the ticked invoices (or all open ones), oldest first, as far as the amount goes
    // the ticked invoices (or all open ones) oldest first as far as the amount goes, or the amounts typed per invoice
    const allocations = plan.rows.map(r => ({ invoiceId: r.id, amount: r.amount }))
    // PROfix save concept (BR-104 stage 3): Save keeps a draft; Submit records the receipt
    void serverAct(() => asDraft({ docType: 'receipt', form: { cust, branchId, bank, date, ref, ticked, amt: shown, asAdvance, typed, onAccount }, summary: { party: idx.customers.get(cust)?.name ?? '', amount, date, text: [ref.trim(), onAccount ? 'On account' : plan.rows.map(r => docs.find(x => x.id === r.id)?.no).filter(Boolean).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
      () => receiptOnServer({ customerId: cust, date, bankAccount: bank, amount, reference: ref, allocations, ...(allocations.length ? {} : { branchId }) })), r => onAccount ? tf('Receipt {no} recorded on account.', { no: r.docNo }) : `Receipt ${r.docNo} recorded against the customer's invoices.`).then(async r => { if (r) { await att.uploadTo('customer_receipt', r.id); openDrawer({ kind: 'payment', id: r.id }, true) } })
  }
  const save = () => { if (server) return saveOnServer(); let id = ''; if (act(x => { id = receiveFromCustomer(x, { customerId: cust, amount, bankAccount: bank, date, ref, invoiceIds: ticked.length ? ticked : undefined, ...(plan.byRow ? { allocations: plan.rows } : {}) }).id }, 'Receipt recorded against the customer\'s invoices.')) openDrawer({ kind: 'payment', id }, true) }
  return (
    <Drawer wide title={draftTitle(draft, 'customer receipt', 'New customer receipt')} subtitle="Money received from a customer, allocated to the invoices you tick, to the oldest first, or kept on account."
      footer={<Actions><Btn perm={draft?.amend ? undefined : ['finance', 'post']} variant="primary" disabled={busy || !cust || (!onAccount && !open.length && foreign.length > 0) || !(amount > 0) || (excess > 0 && !asAdvance) || !!plan.error} onClick={save} data-testid="rcpt-save">{tx(server ? 'Save receipt' : 'Record receipt')}{amount ? ` · ${fmtAED(amount)}` : ''}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer" required={server}><WrapSelect value={cust} onChange={e => { setCust(e.target.value); setTicked([]); setTyped({}); setAmt(null); setAsAdvance(false) }} data-testid="rcpt-customer" data-rec-kind="customer"><option value="">{tx('Choose a customer with invoices due…')}</option>{withDue.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          {noDue.length > 0 && <optgroup label={tAttr('Nothing due: kept as an advance')}>{noDue.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}</WrapSelect></Field>
        <Field label="Received into"><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)} testid="rcpt-bank">{d.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
        <Field label="Date"><input type="date" value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Amount (AED)" hint={cust ? tf('Owes {amt}', { amt: fmtAED(owing) }) : undefined}><input type="number" min={0} step={0.01} value={shown} placeholder={String(auto)} onChange={e => { setAmt(e.target.value); setAsAdvance(false) }} data-testid="rcpt-amount" /></Field>
        <Field label="Reference" hint="Transfer reference or cheque number"><input value={ref} onChange={e => setRef(e.target.value)} data-testid="rcpt-ref" /></Field>
        {onAccount && myBranches.length > 1 && <Field label="Branch"><select value={branchId} onChange={e => setBranchId(e.target.value)} data-testid="rcpt-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
      </div>
      {server && cust && <AgainstPick side="customer" onAccount={onAccount} noneOpen={noneOpen} onChange={v => { setWantAccount(v); setAsAdvance(false) }} testid="rcpt" />}
      {excess > 0 && <OverpayBox excess={excess} due={auto} checked={asAdvance} onChange={setAsAdvance} testid="rcpt" />}
      {onAccount && <Section title="On account">
        <p data-testid={noneOpen ? 'rcpt-nothing-due' : 'rcpt-account-note'}>{noneOpen && <>{tx('Nothing due.')} </>}{tx('The whole amount is kept on the customer\'s account. Set it against their invoices later: open this receipt, or choose it on their next invoice.')}</p>
        {open.length > 0 && <p className="small muted" data-testid="rcpt-left-open">{tf('Their open invoices ({n}, {amt}) stay as they are until then.', { n: open.length, amt: fmtAED(owing) })}</p>}
      </Section>}
      {cust && !onAccount && <Section title={tf('Open invoices ({n})', { n: open.length })}>
        {open.length ? <table className="dt" data-testid="rcpt-invoices"><thead><tr><th aria-label={tAttr('Pick')} /><th>{tx('Invoice')}</th><th>{tx('Date')}</th><th>{tx('Due')}</th><th className="num">{tx('Total')}</th><th className="num">{tx('Balance')}</th><th className="num">{tx('Amount to receive')}</th></tr></thead>
          <tbody>{open.map(i => <tr key={i.id}><td><input type="checkbox" checked={ticked.includes(i.id)} onChange={e => { const on = e.target.checked; setTicked(t => on ? [...t, i.id] : t.filter(x => x !== i.id)); if (!on) setTyped(t => { const n = { ...t }; delete n[i.id]; return n }); setAmt(null); setAsAdvance(false) }} aria-label={tf('Receive against {no}', { no: i.no })} data-testid={`rcpt-tick-${i.no}`} /></td>
            <td>{i.no}</td><td>{fmtDate(i.date)}</td><td className={i.dueDate < today() ? 'neg' : ''}>{fmtDate(i.dueDate)}</td><td className="num">{fmtAED(i.total)}</td><td className="num">{fmtAED(invoiceBalance(i))}</td>
            <td className="num"><input type="number" min={0} step={0.01} max={invoiceBalance(i)} className="pick-amt" value={typed[i.id] ?? ''} placeholder={plan.byRow ? '' : (plan.rows.find(r => r.id === i.id)?.amount.toFixed(2) ?? '')} onChange={e => typeRow(i.id, e.target.value)} aria-label={tf('Amount to receive against {no}', { no: i.no })} data-testid={`rcpt-row-amt-${i.no}`} /></td></tr>)}</tbody></table>
          : <p className="muted" data-testid="rcpt-nothing-due">{tx('Nothing due.')}</p>}
        {plan.error && <p className="small bad-text" role="alert" data-testid="rcpt-pick-error">{plan.error}</p>}
        <p className="small muted">{tx('Tick invoices to receive against them; leave all unticked to settle the oldest first. Type an amount in a row to receive only that much against it; a ticked row left blank is received in full. Foreign-currency invoices are received from the invoice itself.')}</p>
      </Section>}
      {cust && !onAccount && foreign.length > 0 && <Section title={`Invoices in other currencies (${foreign.length})`}>
        <p className="small muted" data-testid="rcpt-fx-note">Receive these in their own currency at today's rate, right here. The exchange gain or loss is posted for you.</p>
        {foreign.map(i => <div key={i.id} data-testid={`rcpt-foreign-${i.no}`}><p className="small"><b>{i.no}</b> · {fmtDate(i.date)} · open {fmtFx(round2(invoiceBalance(i) / i.fx!.rate), i.fx!.currency)} ({fmtAED(invoiceBalance(i))})</p><ForeignPanel kind="invoice" id={i.id} /></div>)}
      </Section>}
      {att.picker}
    </Drawer>
  )
}

/** Pick the document a receipt or return is made against, then open it. */
export function DocPick({ kind }: { kind: 'grn' | 'srn' | 'prn' }) {
  const { idx, openDrawer, server, can, branchesAllowed } = useApp()
  const d = idx.data
  const [q, setQ] = useState('')
  // owner 28 Dec: the customer or supplier first, then only their documents; a number typed in the filter finds its own
  const [party, setParty] = useState(''), buys = kind !== 'srn'
  // Workflow Studio 2A: goods with no order come in only where the receipt may come before the bill
  const alone = kind !== 'grn' || anyBranch(d, branchesAllowed, receivesAlone)
  const s = q.trim().toLowerCase()
  const rows = kind === 'grn' ? d.pos.filter(p => (p.status === 'Open' || p.status === 'Partially Received') && p.lines.some(l => receivableNow(p, l) > 0)).map(p => ({ id: p.id, party: p.supplierId, no: p.no, date: p.date, who: idx.suppliers.get(p.supplierId)?.name ?? '', what: p.lines.filter(l => receivableNow(p, l) > 0).map(l => `${receivableNow(p, l)} × ${l.sku}`).join(', ') }))
    : kind === 'prn' ? d.pos.filter(p => returnable(d, p.id).some(r => r.left > 0)).map(p => ({ id: p.id, party: p.supplierId, no: p.no, date: p.date, who: idx.suppliers.get(p.supplierId)?.name ?? '', what: returnable(d, p.id).filter(r => r.left > 0).map(r => `${r.left} × ${r.sku}`).join(', ') }))
    // newest first, whichever order the books were loaded in (the server lists newest first, the demo oldest first)
    : [...d.invoices].sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)).filter(i => returnableOnInvoice(d, i.id).some(r => r.left > 0)).map(i => ({ id: i.id, party: i.customerId, no: i.no, date: i.date, who: idx.customers.get(i.customerId)?.name ?? '', what: returnableOnInvoice(d, i.id).filter(r => r.left > 0).map(r => `${r.left} × ${r.sku}`).join(', ') }))
  // the filter searches every invoice that can take a return; only the list shown is capped at the 80 newest matches
  const waits = server && !party && !s
  const matched = waits ? [] : rows.filter(r => (!party || r.party === party) && (!s || `${r.no} ${r.who} ${r.what}`.toLowerCase().includes(s)))
  const shown = kind === 'srn' ? matched.slice(0, 80) : matched
  const go = (id: string) => openDrawer(kind === 'grn' ? { kind: 'po', id } : kind === 'prn' ? { kind: 'prn-new', poId: id } : { kind: 'srn-new', invoiceId: id }, true)
  const title = kind === 'grn' ? 'New goods receipt' : kind === 'prn' ? 'New purchase return' : 'New sales return'
  const hint = kind === 'grn' ? 'Choose the purchase order the goods came in on. Its receive form opens with what is still to come.' : kind === 'prn' ? 'Choose the purchase order whose goods go back. The return raises a debit note.' : 'Choose the invoice the goods were sold on. The return puts stock back and issues a credit note.'
  return (
    <Drawer wide title={title} subtitle={hint}>
      {/* start at any stage (9 Dec): the source document is optional */}
      {/* 10 Dec: the way in without a source is a button of its own, first, not a link inside a note */}
      {server && (kind === 'srn' ? can('finance', 'create') : can('procurement', 'post')) && (alone || (kind === 'grn' && rows.length > 1)) && <div className="info-note" data-testid="pick-without">
        {alone && <p style={{ margin: '0 0 8px' }}>{kind === 'grn' ? tx('Goods came with no purchase order? Receive them straight away: choose the supplier and the items.') : kind === 'prn' ? tx('Goods going back that were not bought on a purchase order? Choose the supplier and the items.') : tx('Goods coming back that are not on an invoice here? Choose the customer and the items.')}</p>}
        <div className="drawer-actions">{alone && <Btn variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer(kind === 'grn' ? { kind: 'grn-new' } : { kind: 'ret-direct', for: kind }, true)} data-testid="pick-without-btn">
          {kind === 'grn' ? tx('Receive without a purchase order') : kind === 'prn' ? tx('Return without a purchase order') : tx('Return without an invoice')}</Btn>}
        {/* BR-40: one delivery that brings goods of several open orders of one supplier */}
        {kind === 'grn' && rows.length > 1 && <Btn icon={<PackageCheck size={16} />} onClick={() => openDrawer({ kind: 'grn-multi', ...(party ? { supplierId: party } : {}) }, true)} data-testid="pick-multi-btn">{tx('Receive several orders together')}</Btn>}
        {/* Phase 3: goods back from several invoices of a customer, or on several orders of a supplier, in one step */}
        {kind !== 'grn' && rows.length > 1 && <Btn icon={<Undo2 size={16} />} onClick={() => openDrawer({ kind: 'return-multi', side: kind === 'srn' ? 'customer' : 'supplier', ...(party ? { partyId: party } : {}) }, true)} data-testid="pick-multi-btn">{kind === 'srn' ? tx('Return from several invoices') : tx('Return on several orders')}</Btn>}</div></div>}
      {server && (kind === 'srn' ? can('finance', 'create') : can('procurement', 'post')) && alone && <p className="small muted" data-testid="pick-or">{kind === 'srn' ? tx('Or choose the invoice the goods were sold on (optional):') : kind === 'grn' ? tx('Or choose the purchase order the goods came in on (optional):') : tx('Or choose the purchase order whose goods go back (optional):')}</p>}
      {server && <div className="form-grid"><Field label={buys ? 'Supplier' : 'Customer'}><MasterSelect kind={buys ? 'supplier' : 'customer'} noOpen value={party} onChange={setParty} testid="pick-party"><option value="">{tx('Choose…')}</option>{(buys ? d.suppliers : d.customers).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</MasterSelect></Field></div>}
      <div className="toolbar slim"><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Filter by number, party or item')} aria-label={tAttr('Filter')} data-testid="pick-filter" autoFocus /><span className="chips-count">{!waits && tf('{n} to choose from', { n: matched.length })}{matched.length > shown.length ? ` · ${tf('the newest {n} shown: type to find another', { n: shown.length })}` : ''}</span></div>
      {shown.length ? <table data-qcols="4" className="dt dt-stack" data-testid="pick-list"><thead><tr><th>{tx(kind === 'srn' ? 'Invoice' : 'Purchase order')}</th><th>{tx('Date')}</th><th>{tx(kind === 'srn' ? 'Customer' : 'Supplier')}</th><th>{tx(kind === 'grn' ? 'Still to receive' : 'Can be returned')}</th></tr></thead>
        <tbody>{shown.map(r => <tr key={r.id} className="clickable" onClick={() => go(r.id)} data-testid={`pick-${r.no}`}><td className="link">{r.no}</td><td>{fmtDate(r.date)}</td><td className="nm-cell">{r.who}</td><td className="small nm-cell">{r.what}</td></tr>)}</tbody></table>
        : <p className="muted" data-testid="pick-none">{waits && rows.length ? tx(buys ? 'Choose the supplier to see their orders, or type an order number.' : 'Choose the customer to see their invoices, or type an invoice number.')
          : rows.length ? tx('Nothing here matches. Choose another party or clear the filter.') : kind === 'grn' ? alone ? tx('No purchase order is waiting for goods. Raise a purchase order first.') : tx('No billed purchase order is waiting for goods. An order shows here once its supplier bill is in.') : tx('Nothing that can be returned.')}</p>}
    </Drawer>
  )
}
