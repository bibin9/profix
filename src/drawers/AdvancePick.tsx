// Client 26 Dec: "while receiving, the advance needs to be adjusted automatically; but an advance received on account is
// tagged in the sales screen". On a new sales invoice, the customer's advances that still have something left: the one received
// for the invoice's own order is set off by itself (its amount can be changed, 0 keeps it for later), and one received on
// account is used only when an amount is typed on it here. Nothing is shown for a customer without an advance.
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { Section } from '../components/ui'
import { fmtAED, fmtDate, round2 } from '../lib/util'
import { t as tx, tf } from '../lib/i18n'
import { usableAdvancesOnServer, type AdvanceUse, type SUsableAdvance } from '../lib/server'

/** What a draft keeps of the advances: what was typed on each, and what was shown to be used. */
export interface AdvanceForm { typed: Record<string, string>; shown: { docNo: string; amount: number; auto: boolean }[] }

export function useAdvancePick({ on = true, customerId, soIds = [], branchId, date, total, initial }: {
  on?: boolean; customerId: string; /** the orders the invoice bills */ soIds?: string[]; branchId: string; date: string
  /** the invoice total with VAT (AED) */ total: number; initial?: AdvanceForm
}) {
  const { server, refreshTick, amending } = useApp()
  const [typed, setTyped] = useState<Record<string, string>>(initial?.typed ?? {})
  const ask = on && server && customerId && branchId ? [customerId, branchId, [...soIds].sort().join(',')].join('|') : ''
  const [got, setGot] = useState<{ ask: string; rows: SUsableAdvance[] } | null>(null)
  useEffect(() => {
    if (!ask) return
    const [customer, branch, orders] = ask.split('|')
    let live = true
    usableAdvancesOnServer({ customerId: customer!, branchId: branch!, soIds: orders! }, amending).then(r => { if (live) setGot({ ask, rows: r.rows }) }, () => { if (live) setGot({ ask, rows: [] }) })
    return () => { live = false }
  }, [ask, refreshTick, amending])
  // while the rows of another customer or order are being read, those shown before are not used
  const rows = ask && got?.ask === ask ? got.rows : []
  const left = (r: SUsableAdvance) => Number(r.left)
  const auto = (r: SUsableAdvance) => r.auto && r.date <= date
  const named = (r: SUsableAdvance) => (typed[r.id] ?? '') !== ''
  // as the invoice is posted: what is typed goes first, then the automatic ones take what is still to pay
  let open = round2(total - rows.filter(named).reduce((s, r) => s + (Number(typed[r.id]) || 0), 0))
  const use = new Map<string, number>()
  for (const r of rows) {
    if (named(r)) { use.set(r.id, Number(typed[r.id]) || 0); continue }
    const take = auto(r) ? round2(Math.max(0, Math.min(open, left(r)))) : 0
    use.set(r.id, take); open = round2(open - take)
  }
  const used = round2([...use.values()].reduce((s, x) => s + x, 0))
  const bad = rows.find(r => named(r) && !(Number(typed[r.id]) >= 0))
  const over = rows.find(r => use.get(r.id)! > left(r) + 0.004)
  const gap = bad ? tf('The amount used from {no} is not a number.', { no: bad.docNo })
    : over ? tf('{no} has only {amt} left.', { no: over.docNo, amt: fmtAED(left(over)) })
      : rows.some(named) && used > total + 0.004 ? tf('The advances used are more than this invoice: {amt} is to pay.', { amt: fmtAED(total) }) : ''
  const body: AdvanceUse[] = rows.filter(r => named(r) && (Number(typed[r.id]) > 0 || auto(r))).map(r => ({ id: r.id, amount: Number(typed[r.id]) }))
  const form: AdvanceForm | undefined = rows.length ? { typed: Object.fromEntries(rows.filter(named).map(r => [r.id, typed[r.id]!])), shown: rows.filter(r => use.get(r.id)! > 0).map(r => ({ docNo: r.docNo, amount: use.get(r.id)!, auto: !named(r) })) } : undefined
  const section = rows.length === 0 ? null : <Section title={tx('Advances')}>
    <table className="dt line-table" data-testid="adv-pick"><thead><tr><th>{tx('Advance')}</th><th>{tx('Date')}</th><th>{tx('For')}</th><th className="num">{tx('Left')}</th><th className="num">{tx('Use now')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id} data-testid={`adv-row-${r.docNo}`}><td><b>{r.docNo}</b></td><td>{fmtDate(r.date)}</td>
        <td>{r.orderNo || tx('On account')}{auto(r) && !named(r) && use.get(r.id)! > 0 && <div className="muted small" data-testid={`adv-auto-${r.docNo}`}>{tx('Set off automatically')}</div>}</td>
        <td className="num">{fmtAED(left(r))}</td>
        <td className="num"><input type="number" className="amt" min={0} max={left(r)} step={0.01} value={typed[r.id] ?? (auto(r) && use.get(r.id)! > 0 ? String(use.get(r.id)) : '')} placeholder="0.00"
          onChange={e => setTyped(x => ({ ...x, [r.id]: e.target.value }))} onBlur={() => setTyped(x => { if (x[r.id] !== '') return x; const { [r.id]: _gone, ...rest } = x; return rest })}
          aria-label={tf('Use now from {no}', { no: r.docNo })} data-testid={`adv-use-${r.docNo}`} /></td></tr>)}</tbody></table>
    <div className="totals"><span data-testid="adv-used">{tx('Used from advances')} {fmtAED(used)}</span><b data-testid="adv-left-to-pay">{tx('Left to pay')} {fmtAED(Math.max(0, round2(total - used)))}</b></div>
    {gap ? <p className="field-error" data-testid="adv-gap">{gap}</p>
      : <p className="muted small">{tx('An advance received for this order is set off automatically. To use one received on account, type the amount. Type 0 to keep an advance for later.')}</p>}
  </Section>
  return { rows, used, gap, body, form, section }
}
