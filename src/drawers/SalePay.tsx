// Client 31 Dec: "Need one option for cash sale, with payment options". A cash sale is paid on the invoice screen itself: how
// it was paid, where the money went and how much. It is kept with the draft, and Submit records the receipt together with the
// invoice (and its delivery note). "Not paid yet" leaves the sale to Cash Sales Collection, as a cash sale always was before.
import { useState } from 'react'
import { useApp } from '../lib/store'
import { Field, Section } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import { PAY_METHOD_LABEL, type PayMethod } from '../components/CashVat'
import { currencyCode, fmtAED, round2 } from '../lib/util'
import { t as tx, tAttr, tf } from '../lib/i18n'
import type { Account } from '../lib/types'
import type { SalePayment } from '../lib/server'

export type SaleType = 'credit' | 'cash'
/** The ways a cash sale is paid at the counter; '' is not paid yet. */
export const SALE_METHODS = ['cash', 'card', 'bank_transfer', 'cheque'] as const satisfies readonly PayMethod[]
/** What a draft keeps: the sale type and, for a cash sale, its payment. `amt` is only kept when it was typed. */
export interface SalePayForm { saleType: SaleType; method?: PayMethod | ''; bank?: string; amt?: string; ref?: string; /** what was to be received when it was saved, for the draft's own view */ shown?: number }

const isCash = (a: Account) => a.purpose === 'cash' || a.purpose === 'till' || /\b(cash|till)\b/i.test(a.name)
const isCard = (a: Account) => /\b(card|terminal|network)\b/i.test(a.name)
/** Where money paid this way usually goes: cash to the cash account, a card to its card account when there is one, the rest to the bank. */
export function accountForMethod(banks: Account[], m: PayMethod | ''): string {
  const bank = banks.find(a => a.purpose === 'bank') ?? banks.find(a => !isCash(a) && !isCard(a)) ?? banks[0]
  const at = m === 'cash' ? banks.find(a => a.purpose === 'cash') ?? banks.find(isCash) ?? bank : m === 'card' ? banks.find(isCard) ?? bank : bank
  return at?.code ?? ''
}

export function useSalePay({ on = true, withType = false, total, foreign = false, initial }: {
  on?: boolean; /** the form has no Sale type of its own (an invoice raised from an order): it is asked here */ withType?: boolean
  /** what is left to pay on the invoice, its advances taken off (AED) */ total: number
  /** an invoice in another currency: its money is received in that currency, from the invoice */ foreign?: boolean; initial?: SalePayForm
}) {
  const { idx } = useApp()
  const other = new Set((idx.data.bankAccounts ?? []).filter(b => b.currency && b.currency !== currencyCode()).map(b => b.account))
  const banks = idx.data.accounts.filter(a => a.bank && !other.has(a.code))
  const [saleType, setType] = useState<SaleType>(initial?.saleType ?? 'credit')
  const [method, setMethod] = useState<PayMethod | ''>(initial?.method ?? '')
  const [picked, setBank] = useState(initial?.bank ?? '')
  const [amt, setAmt] = useState<string | null>(initial?.amt ?? null)
  const [ref, setRef] = useState(initial?.ref ?? '')
  // Cash is paid in cash unless said otherwise; "Not paid yet" is one choice away
  const setSaleType = (v: SaleType) => { setType(v); if (v === 'cash' && saleType !== 'cash' && !method) setMethod('cash') }
  const cash = on && saleType === 'cash'
  const paying = cash && !foreign && method !== ''
  const bank = picked || accountForMethod(banks, method)
  const due = round2(Math.max(0, total))
  const amount = amt === null || amt === '' ? due : Number(amt)
  const over = paying && round2(amount - due) > 0.004
  const gap = !paying || due <= 0 ? '' : !bank ? tx('Choose where the money was received.') : !(amount > 0) ? tx('Enter the amount received, or choose Not paid yet.')
    : over ? tf('The amount received is more than the {amt} to pay on this invoice.', { amt: fmtAED(due) }) : ''
  const body: SalePayment | undefined = paying && due > 0 ? { method: method as PayMethod, bankAccount: bank, amount: round2(amount), reference: ref.trim() } : undefined
  const form: SalePayForm = { saleType, ...(cash ? { method: foreign ? '' : method, ...(paying ? { bank, ...(amt ? { amt } : {}), ref: ref.trim(), shown: body?.amount ?? 0 } : {}) } : {}) }
  const left = round2(due - (body?.amount ?? 0))
  const refHint = method === 'cheque' ? 'Cheque number' : method === 'card' ? 'Card slip or approval number' : method === 'bank_transfer' ? 'Transfer reference' : 'Optional'
  const section = !on || (!withType && !cash) ? null : <Section title="Payment">
    <div className="form-grid sale-pay" data-testid="sale-pay">
      {withType && <Field label="Sale type"><select value={saleType} onChange={e => setSaleType(e.target.value === 'cash' ? 'cash' : 'credit')} data-testid="sale-type"><option value="credit">{tx('Credit sale')}</option><option value="cash">{tx('Cash sale (due today)')}</option></select></Field>}
      {cash && !foreign && <Field label="Paid by" helpId="sale-paid-by"><select value={method} onChange={e => { setMethod(e.target.value as PayMethod | ''); setBank('') }} data-testid="sale-pay-method">
        {SALE_METHODS.map(m => <option key={m} value={m}>{tx(PAY_METHOD_LABEL[m])}</option>)}<option value="">{tx('Not paid yet')}</option></select></Field>}
      {paying && <>
        <Field label="Received into" helpId="sale-received-into" required><MasterSelect kind="bank" newOnServer noOpen value={bank} onChange={setBank} testid="sale-pay-bank">{!bank && <option value="">{tx('Choose…')}</option>}{banks.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
        <Field label="Amount received" required><input type="number" min={0} step={0.01} value={amt ?? due.toFixed(2)} onChange={e => setAmt(e.target.value)} onBlur={() => { if (amt === '' || Number(amt) === due) setAmt(null) }} data-testid="sale-pay-amount" /></Field>
        <Field label="Payment reference"><input value={ref} maxLength={60} onChange={e => setRef(e.target.value)} placeholder={tAttr(refHint)} data-testid="sale-pay-ref" /></Field></>}
    </div>
    {gap ? <p className="field-error" data-testid="sale-pay-gap">{gap}</p>
      : cash && foreign ? <p className="muted small" data-testid="sale-pay-note">{tx('This invoice is in another currency. Save it, then record its payment in Customer Receipts.')}</p>
        : cash && !paying ? <p className="muted small" data-testid="sale-pay-note">{tx('The invoice stays unpaid and is followed up on Cash Sales Collection.')}</p>
          : paying && <p className="muted small" data-testid="sale-pay-note">{left > 0.004 ? tf('{left} stays to be paid on the invoice.', { left: fmtAED(left) }) : tx('The receipt is recorded with the invoice, which is then fully paid.')}</p>}
  </Section>
  return { saleType, setSaleType, paying, gap, body, form, section }
}

/** The payment a sales invoice draft keeps, read back on the draft. */
export function DraftSalePay({ payload }: { payload?: { saleType?: unknown; payment?: unknown } | null }) {
  const { idx } = useApp()
  if (payload?.saleType !== 'cash') return null
  const p = payload.payment as { method?: PayMethod; bankAccount?: string; amount?: string; reference?: string } | undefined
  const acc = idx.data.accounts.find(a => a.code === p?.bankAccount)
  return <Section title="Payment" className="doc-lines">
    <table className="dt line-cards" data-testid="pdraft-salepay"><thead><tr><th>{tx('Sale type')}</th><th>{tx('Paid by')}</th><th>{tx('Received into')}</th><th>{tx('Payment reference')}</th><th className="num">{tx('Amount received')}</th></tr></thead>
      <tbody><tr><td data-label={tx('Sale type')}>{tx('Cash sale')}</td><td data-label={tx('Paid by')}>{p?.method ? tx(PAY_METHOD_LABEL[p.method]) : tx('Not paid yet')}</td><td data-label={tx('Received into')}>{p ? `${p.bankAccount}${acc ? ` · ${acc.name}` : ''}` : '-'}</td><td data-label={tx('Payment reference')}>{p?.reference || '-'}</td><td className="num" data-label={tx('Amount received')}>{fmtAED(Number(p?.amount ?? 0))}</td></tr></tbody></table>
    <p className="muted small">{p ? tx('The receipt is recorded together with the invoice when this is submitted.') : tx('The invoice stays unpaid and is followed up on Cash Sales Collection.')}</p>
  </Section>
}
