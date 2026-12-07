/* Multi-currency operations: rates, paying or collecting a foreign-currency document at the day's rate with the
   realised difference booked, and month-end revaluation of open foreign balances (reversed the next day).
   Concepts follow ERPNext's Currency Exchange, Payment Entry exchange gain/loss and Exchange Rate Revaluation. */
import type { Data, Payment } from './types'
import { PostingError } from './engine'
import { ACC, addJournal, billBalance, paySupplier, receiveCustomer } from './accounting'
import { invoiceBalance } from './engine'
import { CURRENCIES, rateOn } from './currency'
import { addDays, round2, today, uid } from './util'
import { audit } from './approvals'

export const FX_ACC = { realised: '4300', unrealised: '4310' } as const
const fail = (m: string): never => { throw new PostingError(m) }

export function setRate(d: Data, p: { currency: string; date: string; rate: number }, by: string) {
  if (!CURRENCIES.some(c => c.code === p.currency)) fail('Choose a currency.')
  if (!(p.rate > 0)) fail('Enter the rate: how many AED one unit buys.')
  if (!p.date) fail('Enter the date the rate applies from.')
  const list = d.fxRates ??= []
  const ex = list.find(r => r.currency === p.currency && r.date === p.date)
  if (ex) ex.rate = p.rate; else list.push({ id: uid('fx'), currency: p.currency, date: p.date, rate: p.rate })
  audit(d, by, 'fx', p.currency, 'Exchange rate set', `1 ${p.currency} = AED ${p.rate} from ${p.date}`)
}

/** Settle a foreign-currency bill or invoice with money in that currency. The document is cleared at its own rate;
 *  the bank moves at today's rate; the difference is a realised exchange gain or loss. */
export function settleForeign(d: Data, p: { kind: 'bill' | 'invoice'; docId: string; amount: number; rate: number; bankAccount: string; date?: string }, by: string): Payment {
  const date = p.date ?? today()
  const doc = p.kind === 'bill' ? d.bills.find(b => b.id === p.docId) : d.invoices.find(i => i.id === p.docId)
  if (!doc) return fail('Document not found.')
  if (!doc.fx) fail(`${doc.no} is in AED. Use the normal payment.`)
  const fx = doc.fx!
  if (!(p.rate > 0)) fail('Enter the exchange rate for the day.')
  if (!(p.amount > 0)) fail(`Enter the amount in ${fx.currency}.`)
  const bal = p.kind === 'bill' ? billBalance(d.bills.find(b => b.id === p.docId)!) : invoiceBalance(d.invoices.find(i => i.id === p.docId)!)
  const foreignBal = round2(bal / fx.rate)
  if (p.amount > foreignBal + 0.01) fail(`That is more than the ${fx.currency} ${foreignBal.toFixed(2)} still open.`)
  const settle = p.amount >= foreignBal - 0.01 ? bal : round2(p.amount * fx.rate)
  const cash = p.rate === fx.rate ? settle : round2(p.amount * p.rate) // same rate: no difference, not even rounding
  const pay = p.kind === 'bill'
    ? paySupplier(d, { supplierId: (doc as { supplierId: string }).supplierId, amount: settle, bankAccount: p.bankAccount, date, billIds: [doc.id], ref: `${fx.currency} ${p.amount.toFixed(2)} @ ${p.rate}` })
    : receiveCustomer(d, doc.id, settle, p.bankAccount, date)
  // a bill paid at a higher rate costs more AED (loss); an invoice collected at a higher rate brings more AED (gain)
  const diff = round2(p.kind === 'bill' ? settle - cash : cash - settle)
  pay.fx = { currency: fx.currency, rate: p.rate, amount: round2(p.amount), diff }
  if (Math.abs(diff) >= 0.01) {
    const bankDr = p.kind === 'invoice' ? diff : -diff // the bank gets (or gives) the extra AED
    const lines = bankDr > 0 ? [{ account: p.bankAccount, debit: bankDr, credit: 0 }, { account: FX_ACC.realised, debit: 0, credit: bankDr }]
      : [{ account: FX_ACC.realised, debit: -bankDr, credit: 0 }, { account: p.bankAccount, debit: 0, credit: -bankDr }]
    pay.fx.journalId = addJournal(d, { date, memo: `Exchange ${diff >= 0 ? 'gain' : 'loss'} on ${pay.no} · ${doc.no} at ${p.rate} against ${fx.rate}`, lines }, true).id
  }
  audit(d, by, pay.id, pay.no, p.kind === 'bill' ? 'Paid in foreign currency' : 'Received in foreign currency', `${fx.currency} ${p.amount.toFixed(2)} @ ${p.rate} · exchange ${diff >= 0 ? 'gain' : 'loss'} AED ${Math.abs(diff).toFixed(2)}`)
  return pay
}

/** Open foreign-currency balances revalued at the rate on a date. */
export function revaluation(d: Data, asOf: string) {
  const rows = [
    ...d.invoices.filter(i => i.fx && i.date <= asOf && invoiceBalance(i) > 0.005).map(i => ({ kind: 'invoice' as const, id: i.id, no: i.no, partyId: i.customerId, account: ACC.ar as string, fx: i.fx!, aed: invoiceBalance(i) })),
    ...d.bills.filter(b => b.fx && b.date <= asOf && billBalance(b) > 0.005).map(b => ({ kind: 'bill' as const, id: b.id, no: b.no, partyId: b.supplierId, account: ACC.ap as string, fx: b.fx!, aed: billBalance(b) })),
  ].map(r => {
    const foreign = round2(r.aed / r.fx.rate), now = rateOn(d, r.fx.currency, asOf), revalued = round2(foreign * now)
    const gain = round2(r.kind === 'invoice' ? revalued - r.aed : r.aed - revalued)
    return { ...r, foreign, now, revalued, gain }
  })
  return { rows, total: round2(rows.reduce((s, r) => s + r.gain, 0)) }
}
/** Post the unrealised gain or loss at a date, and its reversal the next day, so documents still settle at their own rate. */
export function postRevaluation(d: Data, asOf: string, by: string) {
  if (asOf > today()) fail('Revalue on today or an earlier day.')
  if ((d.fxRevaluations ?? []).some(r => r.date === asOf)) fail(`Balances were already revalued on ${asOf}.`)
  const { rows, total } = revaluation(d, asOf)
  if (!rows.length) fail('There are no open foreign-currency documents.')
  if (Math.abs(total) < 0.01 && rows.every(r => Math.abs(r.gain) < 0.01)) fail('Rates have not moved: nothing to revalue.')
  const by2 = (acc: string) => round2(rows.filter(r => r.account === acc).reduce((s, r) => s + r.gain, 0)) // a gain raises receivables or lowers payables: debit either way
  const lines: { account: string; debit: number; credit: number }[] = []
  for (const acc of [ACC.ar, ACC.ap]) { const v = by2(acc); if (v > 0) lines.push({ account: acc, debit: v, credit: 0 }); else if (v < 0) lines.push({ account: acc, debit: 0, credit: -v }) }
  if (total > 0) lines.push({ account: FX_ACC.unrealised, debit: 0, credit: total }); else if (total < 0) lines.push({ account: FX_ACC.unrealised, debit: -total, credit: 0 })
  const j = addJournal(d, { date: asOf, memo: `Exchange revaluation at ${asOf} · ${rows.length} open documents`, lines }, true)
  const rev = addJournal(d, { date: addDays(asOf, 1), memo: `Reversal of exchange revaluation at ${asOf}`, lines: lines.map(l => ({ account: l.account, debit: l.credit, credit: l.debit })) }, true)
  const rec = { id: uid('rv'), date: asOf, journalId: j.id, reversalId: rev.id, amount: total, by }
  d.fxRevaluations = [...(d.fxRevaluations ?? []), rec]
  audit(d, by, rec.id, `Revaluation ${asOf}`, 'Exchange revaluation', `${rows.length} documents · ${total >= 0 ? 'gain' : 'loss'} AED ${Math.abs(total).toFixed(2)}`)
  return rec
}

/* ---------------- demo data ---------------- */
export function seedFx(d: Data, T: string) {
  // monthly rates for the last eight months; the dirham is pegged to the dollar, so USD, SAR, OMR and QAR stay put
  const drift: Record<string, [number, number]> = { USD: [3.6725, 0], SAR: [0.9793, 0], OMR: [9.5515, 0], QAR: [1.0089, 0], EUR: [3.96, 0.012], GBP: [4.64, 0.009], CNY: [0.5065, 0.008], INR: [0.0436, -0.004] }
  d.fxRates = []
  for (let k = 8; k >= 0; k--) {
    const date = addDays(`${T.slice(0, 7)}-01`, -k * 30.4 | 0).slice(0, 7) + '-01'
    for (const [cur, [base, step]] of Object.entries(drift)) {
      const wobble = step ? Math.sin(k * 1.7) * Math.abs(step) * 0.6 : 0
      d.fxRates.push({ id: uid('fx'), currency: cur, date, rate: Number((base * (1 - step * k + wobble)).toFixed(cur === 'INR' ? 5 : 4)) })
    }
  }
  // the Shenzhen factory bills in yuan, the Muscat customer pays in rials: tag their documents with the rate of their day
  const s1 = d.suppliers.find(s => s.id === 's1'), c11 = d.customers.find(c => c.id === 'c11')
  if (s1) s1.currency = 'CNY'
  if (c11) c11.currency = 'OMR'
  for (const b of d.bills) if (b.supplierId === 's1') b.fx = { currency: 'CNY', rate: rateOn(d, 'CNY', b.date) }
  for (const i of d.invoices) if (i.customerId === 'c11') i.fx = { currency: 'OMR', rate: rateOn(d, 'OMR', i.date) }
  // pay one open yuan bill at today's rate (a realised difference), then revalue at last month end
  const open = d.bills.filter(b => b.fx && billBalance(b) > 0 && !b.hold && b.date < addDays(T, -20)).sort((a, b) => a.date.localeCompare(b.date))[0]
  if (open) { try { settleForeign(d, { kind: 'bill', docId: open.id, amount: round2(billBalance(open) / open.fx!.rate / 2), rate: rateOn(d, 'CNY', addDays(T, -3)), bankAccount: ACC.bank, date: addDays(T, -3) }, 'u2') } catch { /* nothing open */ } }
  try { postRevaluation(d, addDays(`${T.slice(0, 7)}-01`, -1), 'u2') } catch { /* rates flat or nothing open */ }
}
