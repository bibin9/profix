import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { Section } from '../components/ui'
import { Btn } from './common'
import { advancesOnServer, applyAdvanceOnServer } from '../lib/server'
import { fmtAED, round2 } from '../lib/util'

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
    <p className="small" data-testid="adv-held">{kind === 'invoice' ? <>{who} has <b>{fmtAED(held)}</b> paid in advance. Apply it to this invoice instead of asking for payment.</>
      : <>{who} holds <b>{fmtAED(held)}</b> of our advance payments. Set it against this bill instead of paying again.</>}</p>
    <div className="inline-form" data-testid="adv-apply-form">
      <input type="number" min={0} max={max} step={0.01} value={amt} placeholder={max.toFixed(2)} onChange={e => setAmt(e.target.value)} aria-label="Advance to apply" data-testid="adv-amount" />
      <Btn perm={['finance', 'post']} variant="primary" disabled={busy || !(amount > 0) || amount > max + 0.004} onClick={apply} data-testid="adv-apply">Apply advance</Btn>
    </div>
  </Section>
}
