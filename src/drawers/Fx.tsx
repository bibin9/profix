import { Fragment, useState, type ReactNode } from 'react'
import { t as tr, tf, tfParts } from '../lib/i18n'
import { MasterSelect } from '../components/MasterSelect'
import { Globe2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Section, Field } from '../components/ui'
import { Btn } from './common'
import { settleForeign } from '../lib/fx'
import { settleForeignOnServer } from '../lib/server'
import { rateOn, fmtFx } from '../lib/currency'
import type { Data, DocFx } from '../lib/types'
import { billBalance } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { fmtAED, round2, today, cx, currencyCode } from '../lib/util'
import { CurrencySelect } from '../components/CurrencySelect'

/** Foreign-currency block for a bill or an invoice: amounts in the party's currency, and settling at the day's rate. */
export function ForeignPanel({ kind, id }: { kind: 'bill' | 'invoice'; id: string }) {
  const { idx, act, user, busy, server, serverAct } = useApp()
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
          <Field label={kind === 'bill' ? 'Pay from' : 'Received into'}><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)}>{idx.data.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</MasterSelect></Field>
        </div>
        <p className="small" data-testid="fx-preview">{kind === 'bill' ? 'Bank pays' : 'Bank receives'} <b>{fmtAED(cash)}</b>; the {kind} clears <b>{fmtAED(settle)}</b> at its own rate.{' '}
          <span className={cx(diff < 0 ? 'neg' : diff > 0 ? 'pos' : 'muted')}>{diff === 0 ? 'No exchange difference.' : `Realised exchange ${diff > 0 ? 'gain' : 'loss'} of ${fmtAED(Math.abs(diff))} (4300).`}</span></p>
        <Btn perm={['finance', 'post']} variant="primary" disabled={busy || (kind === 'bill' && !!(doc as { hold?: string }).hold)} onClick={() => { const done = `${kind === 'bill' ? 'Paid' : 'Received'} ${fmtFx(amt, fx.currency)}. ${diff === 0 ? '' : `Exchange ${diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(diff))} booked.`}`
          if (server) { void serverAct(() => settleForeignOnServer({ kind, docId: doc.id, amount: amt, rate: r, bankAccount: bank, date: t }), done).then(x => { if (x) setAmount('') }); return }
          if (act(d => settleForeign(d, { kind, docId: doc.id, amount: amt, rate: r, bankAccount: bank }, user.id), `${kind === 'bill' ? 'Paid' : 'Received'} ${fmtFx(amt, fx.currency)}. ${diff === 0 ? '' : `Exchange ${diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(diff))} booked.`}`)) setAmount('') }} data-testid="fx-settle">
          {kind === 'bill' ? `Pay in ${fx.currency}` : `Receive in ${fx.currency}`}</Btn>
      </>}
    </Section>
  )
}

/* ---------- currency on a new document ---------- */
/** The currency chosen on a form: AED, or a foreign currency with its rate as typed. */
export interface FxPick { currency: string; rate: string }
/** Start a form in the party's billing currency at the rate of the day (AED when the party has none). */
export const fxPick = (d: Data, currency: string | undefined, date: string): FxPick =>
  !currency || currency === currencyCode() ? { currency: currencyCode(), rate: '' } : { currency, rate: String(rateOn(d, currency, date) || '') }
/** What to save: nothing for AED, else the currency and rate. */
export const fxOfPick = (p: FxPick): DocFx | undefined => (p.currency === currencyCode() ? undefined : { currency: p.currency, rate: Number(p.rate) })
/** The rate to show amounts with: 1 for AED, or the typed rate when it is above zero. */
export const pickRate = (p: FxPick) => (p.currency === currencyCode() ? 1 : Number(p.rate) > 0 ? Number(p.rate) : 0)

/** Currency and exchange rate on a new transaction. The books stay in AED; amounts typed in the currency are converted at the rate. */
export function CurrencyPicker({ value, onChange, date, partyCurrency, testid = 'doc', compact }: {
  value: FxPick; onChange: (p: FxPick) => void; date: string; partyCurrency?: string; testid?: string; compact?: boolean
}) {
  const { idx } = useApp()
  const pick = (c: string) => onChange(fxPick(idx.data, c, date))
  const sel = <CurrencySelect value={value.currency} onChange={pick} base={{ value: 'AED', label: 'AED · UAE Dirham' }} aria-label="Currency" testid={`${testid}-currency`} />
  const rate = value.currency !== currencyCode() && <input type="number" min={0} step={0.0001} value={value.rate} onChange={e => onChange({ ...value, rate: e.target.value })} aria-label={`${currencyCode()} for 1 ${value.currency}`} data-testid={`${testid}-rate`} />
  const note = value.currency !== currencyCode() && partyCurrency && partyCurrency !== value.currency ? <span className="field-hint">Party bills in {partyCurrency || currencyCode()}</span> : null
  if (compact) return <span className="fx-pick" data-testid={`${testid}-fx`}>{sel}{rate && <span className="fx-rate">{rate}<small className="muted">AED for 1 {value.currency}</small></span>}</span>
  return <>
    <Field label="Currency" hint={value.currency === currencyCode() ? `Books are kept in ${currencyCode()}` : note ?? `Rate on ${date}; change it if your bank gave another`}>{sel}</Field>
    {rate && <Field label={`Rate (AED for 1 ${value.currency})`}>{rate}</Field>}
  </>
}
/** A total in the document's currency with its AED value, e.g. "USD 1,000.00 = AED 3,672.50". */
export function FxTotal({ fx, aed, label = 'Total', testid = 'fx-total' }: { fx?: DocFx | FxPick; aed: number; label?: string; testid?: string }) {
  if (!fx || fx.currency === currencyCode()) return null
  const r = Number(fx.rate)
  if (!(r > 0)) return <span className="neg small" data-testid={testid}>Enter the rate for {fx.currency}</span>
  return <span className="fx-total" data-testid={testid}>{label} <b>{fmtFx(round2(aed / r), fx.currency)}</b> <span className="muted">= {fmtAED(aed)} at {r}</span></span>
}
/** On a saved document: the currency it was made in, its rate, and the total in that currency. */
export function FxLine({ fx, total, what = 'document' }: { fx?: DocFx; total: number; what?: string }) {
  if (!fx) return null
  return <div className="banner info fx-line" data-testid="fx-line"><Globe2 size={15} aria-hidden /> {tfParts<ReactNode>('This {what} is in {cur} at {rate} AED for 1 {cur2}: total {total}', { what: tr(what), cur: <b>{fx.currency}</b>, rate: fx.rate, cur2: fx.currency, total: <b>{fmtFx(round2(total / fx.rate), fx.currency)}</b> }).map((x, i) => <Fragment key={i}>{x}</Fragment>)} <span className="muted">({tf('{amount} in the books', { amount: fmtAED(total) })})</span></div>
}
