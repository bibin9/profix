import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { Section } from '../components/ui'
import { Btn } from './common'
import { advancesOnServer, applyAdvanceOnServer, type BillAdvanceOut } from '../lib/server'
import { fmtAED, fmtDate, round2 } from '../lib/util'
import { advances, planAdvances } from '../lib/terms'
import { t, tf, tfParts, tAttr } from '../lib/i18n'

/**
 * On the server: a customer's advance (an overpayment or a refund kept on account) applied to this open invoice, or our
 * advance to a supplier applied to this open bill. Shown only while the document is open and the party holds an advance.
 */
export function ApplyAdvancePanel({ kind, id, partyId, bal }: { kind: 'invoice' | 'bill'; id: string; partyId: string; bal: number }) {
  const { server, serverAct, busy, can, idx } = useApp()
  const [held, setHeld] = useState<number | null>(null)
  const [amt, setAmt] = useState('')
  useEffect(() => {
    if (!server || bal <= 0.004) return
    let live = true
    advancesOnServer(partyId).then(r => { if (live) setHeld(Number(kind === 'invoice' ? r.customer : r.supplier)) }, () => { if (live) setHeld(0) })
    return () => { live = false }
  }, [server, partyId, bal, kind, idx])
  if (!server || bal <= 0.004 || !held || held <= 0.004 || !can('finance', 'post')) return null
  const max = round2(Math.min(bal, held))
  const amount = amt ? round2(Number(amt)) : max
  const who = kind === 'invoice' ? idx.customers.get(partyId)?.name ?? 'The customer' : idx.suppliers.get(partyId)?.name ?? 'The supplier'
  const apply = () => void serverAct(() => applyAdvanceOnServer(kind, id, amt ? amount : undefined),
    r => `Advance ${r.docNo} of ${fmtAED(Number(r.amount))} applied. ${Number(r.outstanding) > 0 ? `${fmtAED(Number(r.outstanding))} is still open.` : `The ${kind} is settled.`}`).then(r => { if (r) setAmt('') })
  return <Section title="Apply advance">
    <p className="small" data-testid="adv-held">{tfParts(kind === 'invoice' ? '{who} has {amt} paid in advance. Apply it to this invoice instead of asking for payment.' : '{who} holds {amt} of our advance payments. Set it against this bill instead of paying again.', { who: <span key="who">{who}</span>, amt: <b key="amt">{fmtAED(held)}</b> })}</p>
    <div className="inline-form" data-testid="adv-apply-form">
      <input type="number" min={0} max={max} step={0.01} value={amt} placeholder={max.toFixed(2)} onChange={e => setAmt(e.target.value)} aria-label={tAttr('Advance to apply')} data-testid="adv-amount" />
      <Btn perm={['finance', 'post']} variant="primary" disabled={busy || !(amount > 0) || amount > max + 0.004} onClick={apply} data-testid="adv-apply">Apply advance</Btn>
    </div>
  </Section>
}

/** What a posted bill took from the supplier's advances, for its confirmation message. */
export const advancesTaken = (list?: BillAdvanceOut[]) => (list ?? []).map(a => ` ${tf('{amt} of advance {no} is set off.', { amt: fmtAED(Number(a.amount)), no: a.no })}`).join('')

/**
 * Client, 26 Dec: the Advances section of a supplier bill form. An advance paid on the bill's own order is set off by
 * itself and can be changed; an advance on account is tagged here by typing how much of it the bill uses. The same
 * section stands on the sales invoice forms. total: the bill with VAT, in AED.
 */
export function useBillAdvances({ supplierId, poIds, total, saved }: { supplierId: string; poIds: string[]; total: number; saved?: Record<string, string> }) {
  const { idx, server, can } = useApp()
  const [typed, setTyped] = useState<Record<string, string>>(saved ?? {})
  const plan = planAdvances(server && supplierId ? advances(idx.data) : [], { supplierId, poIds, total }, typed)
  const may = can('finance', 'post')
  const problem = plan.over ? t('An advance has less left than the amount typed.') : plan.tooMuch ? t('The advances used are more than the bill.') : ''
  const panel = plan.rows.length === 0 ? null : <Section title="Advances">
    <div data-testid="bill-advances">
      <table className="dt line-table" data-phone="stack"><thead><tr><th>{t('Advance')}</th><th>{t('Date')}</th><th>{t('For')}</th><th className="num">{t('Left')}</th><th className="num">{t('Use now')}</th></tr></thead>
        <tbody>{plan.rows.map(r => <tr key={r.adv.id} data-testid={`bill-adv-${r.adv.no}`}>
          <td data-label={t('Advance')}><b>{r.adv.no}</b></td><td data-label={t('Date')}>{fmtDate(r.adv.date)}</td><td data-label={t('For')}>{r.adv.poId ? idx.data.pos.find(p => p.id === r.adv.poId)?.no ?? '' : t('On account')}{r.auto && <div className="muted small">{t('Set off automatically')}</div>}</td><td className="num" data-label={t('Left')}>{fmtAED(r.left)}</td>
          <td className="num pl-two" data-label={t('Use now')}><input type="number" className="amt" min={0} max={r.left} step="0.01" disabled={!may} placeholder="0.00" value={r.auto ? r.now.toFixed(2) : typed[r.adv.id] ?? ''} aria-label={`${t('Use now')} ${r.adv.no}`} aria-invalid={r.over || undefined}
            onChange={e => setTyped(x => ({ ...x, [r.adv.id]: e.target.value }))} data-testid={`bill-adv-use-${r.adv.no}`} />
            {!r.auto && r.own && <button type="button" className="link small" onClick={() => setTyped(x => { const n = { ...x }; delete n[r.adv.id]; return n })} data-testid={`bill-adv-auto-${r.adv.no}`}>{t('Back to automatic')}</button>}</td></tr>)}</tbody></table>
      <div className="totals"><span>{t('Used from advances')} <b data-testid="bill-adv-used">{fmtAED(plan.used)}</b></span><span>{t('Left to pay')} <b data-testid="bill-adv-topay">{fmtAED(plan.toPay)}</b></span></div>
      {problem && <p className="field-error" data-testid="bill-adv-error">{problem}</p>}
      {!problem && <p className="muted small" data-testid={may ? 'bill-adv-hint' : 'bill-adv-readonly'}>{may ? t('An advance paid for this order is set off automatically. To use one paid on account, type the amount. Type 0 to keep an advance for later.') : t('Only a user who can post in Finance can change these amounts.')}</p>}
    </div>
  </Section>
  return { panel, problem, typed, body: may ? plan.body : [] }
}
