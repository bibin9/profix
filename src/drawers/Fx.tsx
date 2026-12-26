import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { t as tr, tf, tfParts, tAttr } from '../lib/i18n'
import { MasterSelect } from '../components/MasterSelect'
import { Globe2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { Section, Field, Modal } from '../components/ui'
import { Btn } from './common'
import { DraftsFrom, useDraftsFrom } from './PostingDraft'
import { settleForeign } from '../lib/fx'
import { settleForeignOnServer, fxSettlePreviewOnServer, fxSettleOnServer, reversalsOnServer, reverseSettlementOnServer, type SFxPlan, type SReversal } from '../lib/server'
import { rateOn, fmtFx, currencyDp, currencyChoices, rateDirection } from '../lib/currency'
import type { Data, DocFx, Bill, Invoice, Payment } from '../lib/types'
import { billBalance } from '../lib/accounting'
import { invoiceBalance } from '../lib/engine'
import { fmtAED, round2, today, cx, currencyCode } from '../lib/util'
const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp
import { CurrencySelect } from '../components/CurrencySelect'

/** Foreign-currency block for a bill or an invoice: amounts in the party's currency, and settling at the day's rate.
 *  On the server (MC-005/006): other open documents of the same party in the same currency can be settled with it in
 *  one receipt or payment, the server's own figures (original and settlement rate, exchange difference) are shown
 *  before posting, and a receipt or payment can be reversed with a reason. */
export function ForeignPanel({ kind, id }: { kind: 'bill' | 'invoice'; id: string }) {
  const { idx, act, user, busy, server, serverAct, can } = useApp()
  const doc = kind === 'bill' ? idx.data.bills.find(b => b.id === id) : idx.data.invoices.find(i => i.id === id)
  const t = today()
  const fx = doc?.fx
  const base = currencyCode()
  const [amount, setAmount] = useState('')
  const [rate, setRate] = useState(fx ? String(rateOn(idx.data, fx.currency, t)) : '')
  const [bank, setBank] = useState('1110')
  const [more, setMore] = useState<Record<string, string>>({})
  const [plan, setPlan] = useState<SFxPlan | null>(null)
  const [planErr, setPlanErr] = useState('')
  const [reversals, setReversals] = useState<SReversal[]>([])
  const [reversing, setReversing] = useState<Payment | null>(null)
  const [reason, setReason] = useState('')
  const partyId = doc ? (kind === 'bill' ? (doc as Bill).supplierId : (doc as Invoice).customerId) : ''
  const openOf = (x: Bill | Invoice) => (kind === 'bill' ? billBalance(x as Bill) : invoiceBalance(x as Invoice))
  const fOpen = (x: Bill | Invoice) => { const b = openOf(x); return x.fx?.total != null && x.total > 0 ? round(x.fx.total * b / x.total, currencyDp(x.fx.currency)) : round(b / (x.fx?.rate || 1), currencyDp(x.fx?.currency ?? base)) }
  // other open documents of this party in this currency (server only): settled together in one receipt or payment
  const mayPay = can('finance', 'post')
  const others = !server || !fx || !mayPay ? [] : (kind === 'bill' ? idx.data.bills.filter(b => b.supplierId === partyId) : idx.data.invoices.filter(i => i.customerId === partyId))
    .filter(x => x.id !== id && x.fx?.currency === fx.currency && openOf(x) > 0.005 && (x as { branchId?: string }).branchId === (doc as { branchId?: string } | undefined)?.branchId)
  const extra = others.filter(x => more[x.id] !== undefined)
  // Workflow Studio 1B: a payment of it kept as a draft that waits for approval takes the place of the button
  const waits = useDraftsFrom(doc?.id ?? '').filter(d => d.docType === (kind === 'bill' ? 'supplier_payment' : 'receipt'))
  const bal = doc ? openOf(doc) : 0
  const fBal = doc && fx ? fOpen(doc) : 0
  const amt = Number(amount || fBal), r = Number(rate) || 0
  const dp = fx ? currencyDp(fx.currency) : 2
  const allocs = doc && fx ? [{ docId: doc.id, amount: String(amt) }, ...extra.map(x => ({ docId: x.id, amount: String(Number(more[x.id] || fOpen(x))) }))] : []
  const key = JSON.stringify([allocs, r, bank])
  useEffect(() => {
    if (!server || !mayPay || !fx || bal <= 0.005 || !(r > 0) || allocs.some(a => !(Number(a.amount) > 0))) { setPlan(null); return }
    let live = true
    const h = setTimeout(() => { fxSettlePreviewOnServer({ kind: kind === 'bill' ? 'supplier' : 'customer', partyId, currency: fx.currency, rate: r, date: t, bankAccount: bank, allocations: allocs })
      .then(x => { if (live) { setPlan(x); setPlanErr('') } }, e => { if (live) { setPlan(null); setPlanErr((e as Error).message) } }) }, 250)
    return () => { live = false; clearTimeout(h) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key holds every input of the preview
  }, [server, mayPay, key, idx.data])
  useEffect(() => { if (server && fx && can('finance', 'view')) reversalsOnServer().then(setReversals, () => setReversals([])) }, [server, idx.data, fx, can])
  if (!doc || !fx) return null
  const settle = amt >= fBal - 0.01 ? bal : round2(amt * fx.rate), cash = r === fx.rate ? settle : round2(amt * r)
  const diff = round2(kind === 'bill' ? settle - cash : cash - settle)
  const pays = idx.data.payments.filter(p => p.fx && p.allocations.some(a => a.docId === doc.id))
  const revOf = (p: Payment) => reversals.find(x => x.sourceId === p.id)
  const fxTot = fx.total ?? round2(doc.total / fx.rate)
  const doReverse = () => { const p = reversing; if (!p || reason.trim().length < 3) return
    void serverAct(() => reverseSettlementOnServer(p.kind === 'supplier' ? 'supplier' : 'receipt', p.id, reason.trim()), x => `${x.reversed} reversed by ${x.docNo}${Number(x.exchangeReversed) ? `; exchange difference of ${fmtAED(Math.abs(Number(x.exchangeReversed)))} reversed` : ''}.`)
      .then(x => { if (x) { setReversing(null); setReason('') } }) }
  return (
    <Section title={<span><Globe2 size={15} aria-hidden /> In {fx.currency}</span>}>
      <div className="fx-box" data-testid="fx-box">
        <div><span className="muted small">Total</span><b>{fmtFx(fxTot, fx.currency)}</b><span className="muted small">at {fx.rate} on the {kind} date = {fmtAED(doc.total)}</span></div>
        <div><span className="muted small">Still open</span><b data-testid="fx-open">{fmtFx(Math.max(0, fBal), fx.currency)}</b><span className="muted small">{fmtAED(Math.max(0, bal))} in the books</span></div>
        <div><span className="muted small">Rate today</span><b>{rateOn(idx.data, fx.currency, t)}</b><span className="muted small" data-testid="fx-direction">{rateDirection(fx.currency, rateOn(idx.data, fx.currency, t))}</span></div>
      </div>
      {pays.map(p => { const rv = revOf(p)
        return <div key={p.id} className="wh-row small" data-testid={`fx-pay-${p.no}`}><span><b>{p.no}</b> · {fmtFx(p.fx!.amount, p.fx!.currency)} at {p.fx!.rate}{rv && <> · <span className="neg">reversed by {rv.docNo}</span></>}</span>
          <span><span className={p.fx!.diff < 0 ? 'neg' : 'pos'}>{p.fx!.diff === 0 ? 'no difference' : `${p.fx!.diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(p.fx!.diff))}`}</span>
            {server && !rv && !p.advance && can('finance', 'post') && <> · <button className="link" onClick={() => { setReversing(p); setReason('') }} data-testid={`fx-reverse-${p.no}`}>Reverse</button></>}</span></div> })}
      {kind === 'bill' && <DraftsFrom rows={waits} />}
      {bal > 0.005 && !waits.length && <>
        <div className="form-grid">
          <Field label={`Amount (${fx.currency})`} helpId="amount"><input type="number" min={0} step={dp ? 1 / 10 ** dp : 1} value={amount} placeholder={fBal.toFixed(dp)} onChange={e => setAmount(e.target.value)} data-testid="fx-amount" /></Field>
          <Field label="Rate on the day" hint={r > 0 ? rateDirection(fx.currency, r) : undefined}><input type="number" min={0} step={0.0001} value={rate} onChange={e => setRate(e.target.value)} data-testid="fx-rate" /></Field>
          <Field label={kind === 'bill' ? 'Pay from' : 'Received into'}><MasterSelect kind="bank" newOnServer value={bank} onChange={v => setBank(v)}>{idx.data.accounts.filter(a => a.bank).map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</MasterSelect></Field>
        </div>
        {others.length > 0 && <div className="fx-more" data-testid="fx-more">
          <p className="small muted">{tf('Also settle other open {cur} {what} of this {party} in the same {pay}:', { cur: fx.currency, what: kind === 'bill' ? 'bills' : 'invoices', party: kind === 'bill' ? 'supplier' : 'customer', pay: kind === 'bill' ? 'payment' : 'receipt' })}</p>
          {others.map(x => <label key={x.id} className="wh-row small"><span><input type="checkbox" checked={more[x.id] !== undefined} onChange={e => setMore(m => { const c = { ...m }; if (e.target.checked) c[x.id] = ''; else delete c[x.id]; return c })} data-testid={`fx-more-${x.no}`} /> <b>{x.no}</b> · open {fmtFx(fOpen(x), fx.currency)} at {x.fx!.rate}</span>
            {more[x.id] !== undefined && <input type="number" min={0} step={dp ? 1 / 10 ** dp : 1} value={more[x.id]} placeholder={fOpen(x).toFixed(dp)} onChange={e => setMore(m => ({ ...m, [x.id]: e.target.value }))} aria-label={`Amount for ${x.no} (${fx.currency})`} data-testid={`fx-more-amt-${x.no}`} />}</label>)}
        </div>}
        {!server || !plan ? <p className="small" data-testid="fx-preview">{kind === 'bill' ? 'Bank pays' : 'Bank receives'} <b>{fmtAED(cash)}</b>; the {kind} clears <b>{fmtAED(settle)}</b> at its own rate.{' '}
          <span className={cx(diff < 0 ? 'neg' : diff > 0 ? 'pos' : 'muted')}>{diff === 0 ? 'No exchange difference.' : `Realised exchange ${diff > 0 ? 'gain' : 'loss'} of ${fmtAED(Math.abs(diff))} (4300).`}</span></p>
          : <div data-testid="fx-plan">
            <p className="small" data-testid="fx-preview">{kind === 'bill' ? 'Bank pays' : 'Bank receives'} <b>{fmtAED(Number(plan.totals.baseAtRate))}</b> for {fmtFx(Number(plan.totals.foreign), fx.currency)} at {plan.direction}; the {plan.lines.length > 1 ? `${kind}s clear` : `${kind} clears`} <b>{fmtAED(Number(plan.totals.baseCleared))}</b> at {plan.lines.length > 1 ? 'their' : 'its'} own rate.{' '}
              <span className={cx(Number(plan.totals.diff) < 0 ? 'neg' : Number(plan.totals.diff) > 0 ? 'pos' : 'muted')}>{Number(plan.totals.diff) === 0 ? 'No exchange difference.' : `Realised exchange ${Number(plan.totals.diff) > 0 ? 'gain' : 'loss'} of ${fmtAED(Math.abs(Number(plan.totals.diff)))} (4300).`}</span></p>
            {plan.lines.length > 1 && <table className="dt compact-table small" data-testid="fx-plan-table"><thead><tr><th>Document</th><th>{fx.currency}</th><th>Own rate</th><th>Clears ({base})</th><th>At {plan.rate} ({base})</th><th>Difference</th></tr></thead>
              <tbody>{plan.lines.map(l => <tr key={l.docId}><td>{l.docNo}{l.full ? '' : ' (part)'}</td><td className="num">{fmtFx(Number(l.amount), fx.currency)}</td><td className="num">{l.docRate}</td><td className="num">{fmtAED(Number(l.baseCleared))}</td><td className="num">{fmtAED(Number(l.baseAtRate))}</td>
                <td className={cx('num', Number(l.diff) < 0 ? 'neg' : Number(l.diff) > 0 ? 'pos' : 'muted')}>{Number(l.diff) === 0 ? '–' : `${l.result} ${fmtAED(Math.abs(Number(l.diff)))}`}</td></tr>)}</tbody></table>}
          </div>}
        {planErr && <p className="small neg" data-testid="fx-plan-error">{planErr}</p>}
        <Btn perm={['finance', 'post']} variant="primary" disabled={busy || (kind === 'bill' && !!(doc as { hold?: string }).hold)} onClick={() => { const done = `${kind === 'bill' ? 'Paid' : 'Received'} ${fmtFx(amt, fx.currency)}. ${diff === 0 ? '' : `Exchange ${diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(diff))} booked.`}`
          if (server && extra.length) { void serverAct(() => fxSettleOnServer({ kind: kind === 'bill' ? 'supplier' : 'customer', partyId, currency: fx.currency, rate: r, date: t, bankAccount: bank, allocations: allocs }),
            x => `${x.docNo}: ${kind === 'bill' ? 'paid' : 'received'} ${fmtFx(Number(x.totals.foreign), fx.currency)} for ${x.lines.length} ${kind}s.${Number(x.totals.diff) ? ` Exchange ${Number(x.totals.diff) > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(Number(x.totals.diff)))} booked.` : ''}`)
            .then(x => { if (x) { setAmount(''); setMore({}) } }); return }
          if (server) { void serverAct(() => settleForeignOnServer({ kind, docId: doc.id, amount: amt, rate: r, bankAccount: bank, date: t }), done).then(x => { if (x) setAmount('') }); return }
          if (act(d => settleForeign(d, { kind, docId: doc.id, amount: amt, rate: r, bankAccount: bank }, user.id), `${kind === 'bill' ? 'Paid' : 'Received'} ${fmtFx(amt, fx.currency)}. ${diff === 0 ? '' : `Exchange ${diff > 0 ? 'gain' : 'loss'} ${fmtAED(Math.abs(diff))} booked.`}`)) setAmount('') }} data-testid="fx-settle">
          {kind === 'bill' ? `Pay in ${fx.currency}` : `Receive in ${fx.currency}`}{extra.length ? ` (${extra.length + 1} ${kind}s)` : ''}</Btn>
      </>}
      {reversing && <Modal title={`Reverse ${reversing.no}`} onClose={() => setReversing(null)} actions={<><Btn variant="primary" disabled={busy || reason.trim().length < 3} onClick={doReverse} data-testid="fx-reverse-save">Reverse</Btn><Btn onClick={() => setReversing(null)}>Cancel</Btn></>}>
        <p className="small">{tf('{no} stays as posted. A reversal posts its mirror: the bank, the {party} and the exchange difference of {diff}; the {what} it settled open again.', { no: reversing.no, party: kind === 'bill' ? 'supplier' : 'customer', diff: fmtAED(Math.abs(reversing.fx?.diff ?? 0)), what: kind === 'bill' ? 'bills' : 'invoices' })}</p>
        <Field label="Reason" required><input value={reason} onChange={e => setReason(e.target.value)} autoFocus data-testid="fx-reverse-reason" /></Field>
      </Modal>}
    </Section>
  )
}

/* ---------- currency on a new document ---------- */
/** The currency chosen on a form: AED, or a foreign currency with its rate as typed. */
export interface FxPick { currency: string; rate: string }
/** Start a form in the party's billing currency at the rate of the day (AED when the party has none). */
export const fxPick = (d: Data, currency: string | undefined, date: string): FxPick =>
  !currency || currency === currencyCode() ? { currency: currencyCode(), rate: '' } : { currency, rate: String(rateOn(d, currency, date) || '') }
/** Open a saved document in its own currency and rate, not the party's billing currency (none kept = AED). */
export const fxKept = (fx: DocFx | undefined): FxPick => (fx ? { currency: fx.currency, rate: String(fx.rate) } : { currency: currencyCode(), rate: '' })
/** What to save: nothing for AED, else the currency and rate. */
export const fxOfPick = (p: FxPick): DocFx | undefined => (p.currency === currencyCode() ? undefined : { currency: p.currency, rate: Number(p.rate) })
/** The rate to show amounts with: 1 for AED, or the typed rate when it is above zero. */
export const pickRate = (p: FxPick) => (p.currency === currencyCode() ? 1 : Number(p.rate) > 0 ? Number(p.rate) : 0)

/** Currency and exchange rate on a new transaction. The books stay in AED; amounts typed in the currency are converted at the rate. */
export function CurrencyPicker({ value, onChange, date, partyCurrency, testid = 'doc', compact, allowed, kept, side = 'customers' }: {
  value: FxPick; onChange: (p: FxPick) => void; date: string; partyCurrency?: string; testid?: string; compact?: boolean
  /** The customer's or supplier's (`side`) allowed currencies (undefined = any), and the currency the document already has, which it may keep. */
  allowed?: string[]; kept?: string; side?: 'customers' | 'suppliers'
}) {
  const { idx } = useApp()
  const pick = (c: string) => onChange(fxPick(idx.data, c, date))
  const ok = (c: string) => !allowed || allowed.includes(c) || c === kept
  const sel = <CurrencySelect value={value.currency} onChange={pick} base={ok(currencyCode()) ? { value: currencyCode(), label: currencyCode() === 'AED' ? 'AED · UAE Dirham' : currencyCode() } : undefined}
    choices={allowed && currencyChoices(idx.data, [...allowed, ...(kept ? [kept] : [])])} noNew={!!allowed} aria-label={tAttr('Currency')} testid={`${testid}-currency`} />
  const only = allowed && <span className="field-hint" data-testid={`${testid}-allowed`}>{tf(side === 'suppliers' ? 'Allowed for this supplier: {list}' : 'Allowed for this customer: {list}', { list: allowed.join(', ') })}</span>
  const rate = value.currency !== currencyCode() && <input type="number" min={0} step={0.0001} value={value.rate} onChange={e => onChange({ ...value, rate: e.target.value })} aria-label={`${currencyCode()} for 1 ${value.currency}`} data-testid={`${testid}-rate`} />
  const note = value.currency !== currencyCode() && partyCurrency && partyCurrency !== value.currency ? <span className="field-hint">Party bills in {partyCurrency || currencyCode()}</span> : null
  if (compact) return <span className="fx-pick" data-testid={`${testid}-fx`}>{sel}{rate && <span className="fx-rate">{rate}<small className="muted">{currencyCode()} for 1 {value.currency}</small></span>}{only}</span>
  return <>
    <Field label="Currency" hint={value.currency === currencyCode() ? tf('Books are kept in {cur}', { cur: currencyCode() }) : note ?? tf('Rate on {date}; change it if your bank gave another', { date })}>{sel}{only}</Field>
    {rate && <Field label={`Rate (${currencyCode()} for 1 ${value.currency})`} hint={Number(value.rate) > 0 ? rateDirection(value.currency, value.rate) : undefined}>{rate}</Field>}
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
export function FxLine({ fx, total, own, what = 'document' }: { fx?: DocFx; total: number; /** the total in that currency, where it is kept as typed */ own?: number; what?: string }) {
  if (!fx) return null
  return <div className="banner info fx-line" data-testid="fx-line"><Globe2 size={15} aria-hidden /> {tfParts<ReactNode>(currencyCode() === 'AED' ? 'This {what} is in {cur} at {rate} AED for 1 {cur2}: total {total}' : 'This {what} is in {cur} at {rate} {base} for 1 {cur2}: total {total}', { base: currencyCode(), what: tr(what), cur: <b>{fx.currency}</b>, rate: fx.rate, cur2: fx.currency, total: <b>{fmtFx(own ?? round2(total / fx.rate), fx.currency)}</b> }).map((x, i) => <Fragment key={i}>{x}</Fragment>)} <span className="muted">({tf('{amount} in the books', { amount: fmtAED(total) })})</span></div>
}
/** 16 Dec (client): a line amount in AED with the same amount in the document's currency under it, muted.
 *  Nothing extra when the document is in the home currency. */
export function FxAmt({ aed, fx, testid }: { aed: number; fx?: { currency: string; rate: number } | null; testid?: string }) {
  const r = Number(fx?.rate)
  if (!fx || fx.currency === currencyCode() || !(r > 0)) return <>{fmtAED(aed)}</>
  return <span className="fx-both">{fmtAED(aed)}<span className="muted small fx-amt" data-testid={testid}>{fmtFx(round2(aed / r), fx.currency)}</span></span>
}
