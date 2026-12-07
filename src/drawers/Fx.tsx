import { useState } from 'react'
import { Globe2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Section, Field } from '../components/ui'
import { Btn } from './common'
import { settleForeign } from '../lib/fx'
import { rateOn, fmtFx } from '../lib/currency'
import { billBalance } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { fmtAED, round2, today, cx } from '../lib/util'

/** Foreign-currency block for a bill or an invoice: amounts in the party's currency, and settling at the day's rate. */
export function ForeignPanel({ kind, id }: { kind: 'bill' | 'invoice'; id: string }) {
  const { idx, act, user, busy } = useApp()
  const doc = kind === 'bill' ? idx.data.bills.find(b => b.id === id) : idx.data.invoices.find(i => i.id === id)
  const t = today()
  const fx = doc?.fx
  const [amount, setAmount] = useState('')
  const [rate, setRate] = useState(fx ? String(rateOn(idx.data, fx.currency, t)) : '')
  const [bank, setBank] = useState('1110')
  if (!doc || !fx) return null
  const bal = kind === 'bill' ? billBalance(doc as Parameters<typeof billBalance>[0]) : invoiceBalance(doc as Parameters<typeof invoiceBalance>[0])
  const fBal = round2(bal / fx.rate)
  const amt = Number(amount || fBal), r = Number(rate) || 0
  const settle = amt >= fBal - 0.01 ? bal : round2(amt * fx.rate), cash = r === fx.rate ? settle : round2(amt * r)
  const diff = round2(kind === 'bill' ? settle - cash : cash - settle)
  const pays = idx.data.payments.filter(p => p.fx && p.allocations.some(a => a.docId === doc.id))
  return (
    <Section title={<span><Globe2 size={15} aria-hidden /> In {fx.currency}</span>}>
      <div className="fx-box" data-testid="fx-box">
        <div><span className="muted small">Total</span><b>{fmtFx(round2(doc.total / fx.rate), fx.currency)}</b><span className="muted small">at {fx.rate} on the {kind} date = {fmtAED(doc.total)}</span></div>
        <div><span className="muted small">Still open</span><b data-testid="fx-open">{fmtFx(Math.max(0, fBal), fx.currency)}</b><span className="muted small">{fmtAED(Math.max(0, bal))} in the books</span></div>
        <div><span className="muted small">Rate today</span><b>{rateOn(idx.data, fx.currency, t)}</b><span className="muted small">AED per {fx.currency}</span></div>
      </div>
      {pays.map(p => <div key={p.id} className="wh-row small"><span><b>{p.no}</b> · {fmtFx(p.fx!.amount, p.fx!.currency)} at {p.fx!.rate}</span><span className={p.fx!.diff < 0 ? 'neg' : 'pos'}>{p.fx!.diff === 0 ? 'no difference' : `${p.fx!.diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(p.fx!.diff))}`}</span></div>)}
      {bal > 0.005 && <>
        <div className="form-grid">
          <Field label={`Amount (${fx.currency})`}><input type="number" min={0} step={0.01} value={amount} placeholder={fBal.toFixed(2)} onChange={e => setAmount(e.target.value)} data-testid="fx-amount" /></Field>
          <Field label="Rate on the day"><input type="number" min={0} step={0.0001} value={rate} onChange={e => setRate(e.target.value)} data-testid="fx-rate" /></Field>
          <Field label={kind === 'bill' ? 'Pay from' : 'Received into'}><select value={bank} onChange={e => setBank(e.target.value)}>{idx.data.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</select></Field>
        </div>
        <p className="small" data-testid="fx-preview">{kind === 'bill' ? 'Bank pays' : 'Bank receives'} <b>{fmtAED(cash)}</b>; the {kind} clears <b>{fmtAED(settle)}</b> at its own rate.{' '}
          <span className={cx(diff < 0 ? 'neg' : diff > 0 ? 'pos' : 'muted')}>{diff === 0 ? 'No exchange difference.' : `Realised exchange ${diff > 0 ? 'gain' : 'loss'} of ${fmtAED(Math.abs(diff))} (4300).`}</span></p>
        <Btn perm={['finance', 'post']} variant="primary" disabled={busy || (kind === 'bill' && !!(doc as { hold?: string }).hold)} onClick={() => { if (act(d => settleForeign(d, { kind, docId: doc.id, amount: amt, rate: r, bankAccount: bank }, user.id), `${kind === 'bill' ? 'Paid' : 'Received'} ${fmtFx(amt, fx.currency)}. ${diff === 0 ? '' : `Exchange ${diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(diff))} booked.`}`)) setAmount('') }} data-testid="fx-settle">
          {kind === 'bill' ? `Pay in ${fx.currency}` : `Receive in ${fx.currency}`}</Btn>
      </>}
    </Section>
  )
}
