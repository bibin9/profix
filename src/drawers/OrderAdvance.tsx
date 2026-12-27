import { useState } from 'react'
import { Banknote } from 'lucide-react'
import { useApp } from '../lib/store'
import { Btn, Drawer, Field, Section } from '../components/ui'
import { Actions } from './common'
import { MasterSelect } from '../components/MasterSelect'
import { fmtAED, fmtDate, round2 } from '../lib/util'
import { fmtFx } from '../lib/currency'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { partyAdvanceOnServer } from '../lib/server'
import { advances, advLeft, advRecovered, payAdvance } from '../lib/terms'
import { receiveAdvance, retainers, retApplied, retLeft, retRefunded } from '../lib/books'
import type { DocFx } from '../lib/types'

/* Client feedback 16 Dec (sheet 4.3 and 4.7): money paid before the goods, from the order itself.
   A purchase order pays an advance to its supplier; a sales order collects a deposit from its customer (with VAT if the
   customer is charged VAT on it, optional). Both are the same advances as on Supplier Advances and Customer Advances:
   set against the order's bills or invoices later, or (a customer's) refunded. Amounts are in AED; an order in another
   currency shows what the amount is in that currency at the order's rate. */

/** VAT inside an amount that includes it, at the standard 5% (the server works it out the same way from its SR rate). */
export const vatInside = (amount: number, rate = 5) => round2(amount * rate / (100 + rate))

/** What has been paid or received against one order so far, and how much of it is still to be set against bills or invoices. */
export function useOrderAdvances(side: 'po' | 'so', orderId: string) {
  const { idx } = useApp()
  if (side === 'po') {
    const list = advances(idx.data).filter(a => a.poId === orderId)
    return { list: list.map(a => ({ id: a.id, no: a.no, date: a.date, amount: a.amount, used: advRecovered(a), left: advLeft(a), vat: 0, note: a.note })), total: round2(list.reduce((s, a) => s + a.amount, 0)) }
  }
  const list = retainers(idx.data).filter(a => a.soId === orderId)
  return { list: list.map(a => ({ id: a.id, no: a.no, date: a.date, amount: a.amount, used: round2(retApplied(a) + retRefunded(a)), left: retLeft(a), vat: a.vat ?? 0, note: a.note })), total: round2(list.reduce((s, a) => s + a.amount, 0)) }
}

/** The popup over the order: Pay advance (purchase order) or Collect deposit (sales order). */
export function OrderAdvanceNew({ side, id }: { side: 'po' | 'so'; id: string }) {
  const { idx, act, user, busy, server, serverAct, closeDrawer } = useApp()
  const d = idx.data
  const po = side === 'po' ? d.pos.find(x => x.id === id) : undefined
  const so = side === 'so' ? d.salesOrders.find(x => x.id === id) : undefined
  const paid = useOrderAdvances(side, id)
  const blank = { amount: '', bankAccount: '1110', recoveryPct: '100', withVat: false, ref: '', note: '' }
  const [f, setF] = useState(blank)
  const order = po ?? so
  if (!order) return <Drawer quick title="Order not found"><p>{tx('This order no longer exists.')}</p></Drawer>
  const partyId = po ? po.supplierId : so!.customerId
  const party = po ? idx.suppliers.get(partyId) : idx.customers.get(partyId)
  const total = orderTotal(side, order)
  const room = round2(total - paid.total)
  const amt = Number(f.amount)
  const fx: DocFx | undefined = order.fx
  const vat = side === 'so' && f.withVat && amt > 0 ? vatInside(amt) : 0
  // a supplier advance may not be more than the order is worth (the server refuses it too); a deposit has no such limit
  const over = side === 'po' && amt > room + 0.004
  const missing = !(amt > 0) ? tx('Enter the amount.') : !f.bankAccount ? tx(side === 'po' ? 'Choose the bank or cash account it is paid from.' : 'Choose the bank or cash account it came into.') : over ? tf('Advances on {no} would be more than the order is worth ({amt} with VAT).', { no: order.no, amt: fmtAED(total) }) : ''
  const save = () => {
    if (missing) return
    if (server) {
      void serverAct(() => partyAdvanceOnServer(side === 'po' ? 'supplier' : 'customer', { partyId, orderId: order.id, amount: amt, bankAccount: f.bankAccount, ...(side === 'po' ? { recoveryPct: Number(f.recoveryPct) } : { withVat: f.withVat }), ref: f.ref, note: f.note }),
        r => side === 'po' ? tf('Advance {no} paid to {party} against {order}. It is recovered from their bill for this order.', { no: r.docNo, party: party?.name ?? '', order: order.no })
          : tf('Deposit {no} received from {party} for {order}{vat}. It is set against their invoice for this order.', { no: r.docNo, party: party?.name ?? '', order: order.no, vat: Number(r.vat ?? 0) > 0 ? ` ${tf('(VAT {amt} included)', { amt: fmtAED(Number(r.vat)) })}` : '' }))
        .then(r => { if (r) closeDrawer() })
      return
    }
    const ok = side === 'po'
      ? act(dd => { payAdvance(dd, { supplierId: partyId, poId: order.id, amount: amt, recoveryPct: Number(f.recoveryPct), bankAccount: f.bankAccount, note: f.note }, user.id) }, tf('Advance paid to {party} against {order}. It is recovered from their bill for this order.', { party: party?.name ?? '', order: order.no }))
      : act(dd => { receiveAdvance(dd, { customerId: partyId, soId: order.id, amount: amt, bankAccount: f.bankAccount, ref: f.ref, note: f.note }, user.id) }, tf('Deposit received from {party} for {order}{vat}. It is set against their invoice for this order.', { party: party?.name ?? '', order: order.no, vat: '' }))
    if (ok) closeDrawer()
  }
  return (
    <Drawer quick big dirty={JSON.stringify(f) !== JSON.stringify(blank)} title={side === 'po' ? tf('Pay advance on {no}', { no: order.no }) : tf('Collect deposit on {no}', { no: order.no })}
      subtitle={<>{party?.name} · {tf('order total {amt} with VAT', { amt: fmtAED(total) })}{paid.total > 0 ? ` · ${tf(side === 'po' ? '{amt} paid in advance so far' : '{amt} received so far', { amt: fmtAED(paid.total) })}` : ''}</>}
      footer={<Actions>
        {missing && f.amount !== '' && <span className="small neg save-missing" role="status" data-testid="order-adv-why">{missing}</span>}
        <Btn perm={['finance', 'post']} variant="primary" icon={<Banknote size={16} />} disabled={busy || !!missing} onClick={save} data-testid="order-adv-save">{side === 'po' ? 'Pay advance' : 'Record deposit'}</Btn>
        <Btn onClick={closeDrawer} data-testid="order-adv-cancel">Cancel</Btn>
      </Actions>}>
      <div className="form-grid flat" data-testid="order-adv-form">
        <Field label={side === 'po' ? 'Advance amount (AED)' : 'Deposit received (AED)'} required hint={side === 'po' ? tf('Up to {amt} more can be paid against this order', { amt: fmtAED(Math.max(0, room)) }) : undefined}>
          <input inputMode="decimal" autoFocus value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} data-testid="order-adv-amount" /></Field>
        {fx && amt > 0 && <p className="small muted field-wide" data-testid="order-adv-fx">{tf('Order in {cur}: this is {fx} at the order rate {rate}.', { cur: fx.currency, fx: fmtFx(round2(amt / fx.rate), fx.currency), rate: String(fx.rate) })}</p>}
        <Field label={side === 'po' ? 'Paid from' : 'Received into'} required>
          <MasterSelect kind="bank" newOnServer value={f.bankAccount} onChange={v => setF({ ...f, bankAccount: v })} testid="order-adv-bank"><option value="">{tx('Choose…')}</option>{d.accounts.filter(x => x.bank).map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</MasterSelect></Field>
        {side === 'po' && <Field label="Recover from each bill" hint="100% recovers it from the next bill; 20% holds back a fifth of each progress bill">
          <select value={f.recoveryPct} onChange={e => setF({ ...f, recoveryPct: e.target.value })} data-testid="order-adv-pct">{[100, 50, 25, 20, 10].map(n => <option key={n} value={n}>{n}%</option>)}</select></Field>}
        {side === 'so' && server && <div className="field-wide" data-testid="order-adv-vat-box">
          <label className="check-row"><input type="checkbox" checked={f.withVat} onChange={e => setF({ ...f, withVat: e.target.checked })} data-testid="order-adv-vat" /> {tx('The deposit includes VAT (5%)')}</label>
          <p className="small muted">{f.withVat && amt > 0 ? <span data-testid="order-adv-vat-amt">{tf('VAT {vat} inside the {amt}: due on this VAT return, and taken back when the deposit is set against the invoice.', { vat: fmtAED(vat), amt: fmtAED(amt) })}</span> : tx('Optional. Tick it when the customer is given a receipt with VAT for the deposit.')}</p>
        </div>}
        {side === 'so' && <Field label="Reference"><input value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} placeholder={tAttr('e.g. TT 88412 or cheque number')} data-testid="order-adv-ref" /></Field>}
        <Field label="Note" wide><input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder={side === 'po' ? 'e.g. 30% advance on the import order' : 'e.g. 30% deposit on the order'} data-testid="order-adv-note" /></Field>
      </div>
    </Drawer>
  )
}

/** On the order: the advances paid or deposits received against it, what is used and what is left. */
export function OrderAdvancesSection({ side, id }: { side: 'po' | 'so'; id: string }) {
  const { openDrawer, server, can } = useApp()
  const a = useOrderAdvances(side, id)
  if (!a.list.length) return null
  const anyVat = a.list.some(x => x.vat > 0)
  return <Section title={side === 'po' ? tf('Advances paid ({n})', { n: a.list.length }) : tf('Deposits received ({n})', { n: a.list.length })}>
    <table className="dt dt-stack" data-testid={`${side}-advances`}><thead><tr><th>{tx(side === 'po' ? 'Advance' : 'Deposit')}</th><th>{tx('Date')}</th><th className="num">{tx('Amount')}</th>{anyVat && <th className="num">{tx('VAT inside')}</th>}<th className="num">{tx(side === 'po' ? 'Recovered' : 'Used or refunded')}</th><th className="num">{tx('Left')}</th><th>{tx('Note')}</th></tr></thead>
      <tbody>{a.list.map(x => <tr key={x.id} data-testid={`${side}-advance-${x.no}`}><td>{server && can('finance', 'view') ? <button type="button" className="link" onClick={() => openDrawer({ kind: 'deposit', side: side === 'po' ? 'supplier' : 'customer', id: x.id, keep: true })}><b>{x.no}</b></button> : <b>{x.no}</b>}</td><td>{fmtDate(x.date)}</td><td className="num">{fmtAED(x.amount)}</td>{anyVat && <td className="num">{x.vat > 0 ? fmtAED(x.vat) : '-'}</td>}<td className="num">{fmtAED(x.used)}</td><td className="num"><b>{fmtAED(x.left)}</b></td><td>{x.note || <span className="muted">-</span>}</td></tr>)}</tbody></table>
    <p className="muted small">{tx(side === 'po' ? 'Recover what is left from the supplier\'s bill for this order (on the bill, or under Supplier Advances).' : 'Set what is left against the customer\'s invoice for this order (Apply advance on the invoice, or under Customer Advances).')}</p>
  </Section>
}

/** The order's total with VAT, as the order view shows it. */
export function orderTotal(side: 'po' | 'so', o: { lines: { qty: number; price?: number; cost?: number; tax?: string }[]; amounts?: { total: number } }) {
  if (o.amounts) return round2(o.amounts.total)
  // standard rated (no code, or SR) at 5%; a zero-rated, exempt or out-of-scope line has none
  return round2(o.lines.reduce((s, l) => s + l.qty * ((side === 'po' ? l.cost : l.price) ?? 0) * (!l.tax || l.tax === 'SR' ? 1.05 : 1), 0))
}
