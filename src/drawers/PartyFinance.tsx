/* BRD v1.3 BR-82: the Finance block on a customer's or supplier's panel and profile. Three figures, each opening what is
 * behind it: the current balance with Dr or Cr, the open sales orders (open purchase orders for a supplier) by count and
 * value, and the advance money held (paid, for a supplier). BR-81: the trade licence warning sits above it. */
import { useState } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Modal } from '../components/ui'
import { Btn } from './common'
import { t as tx, tf } from '../lib/i18n'
import { licenceExpiryNote, licenceExpiryState, partyChecks, phoneWarning } from '../lib/partyRules'
import type { Party } from '../lib/types'

import { invoiceBalance } from '../lib/engine'
import { billBalance } from '../lib/accounting'
import { rowKey } from '../lib/party360'
import { cx, fmtAED, fmtDate, today } from '../lib/util'
import { drCr, partyFinance, type PartySide } from '../lib/partyFinance'

/** BR-81: the trade licence warning, from 30 days before it ends; nothing when it is fine or not on file. */
export function LicenceWarning({ expiry }: { expiry?: string }) {
  const note = licenceExpiryNote(expiry, today())
  if (!note) return null
  const st = licenceExpiryState(expiry, today()).state
  return <p className={cx('small party-licence-warn', st === 'expired' ? 'bad-text' : 'warn-text')} role="note" data-testid="party-licence-warn">{tx(note)} {tf('Expiry date: {date}.', { date: fmtDate(expiry!) })}</p>
}

/** UAT 31 Dec: details that do not agree (city and emirate, zone and VAT status) and, on a saved record, a phone number that cannot be right. */
export function PartyChecks({ p, side, phone }: { p: Partial<Party>; side: PartySide; phone?: boolean }) {
  const bad = phone ? phoneWarning(p.phone, p.phoneCode) : ''
  const notes = partyChecks(p, side)
  if (!bad && !notes.length) return null
  return <div className="party-checks" data-testid="party-checks">
    {bad && <p className="small warn-text" role="note" data-testid="party-check-phone">{tf('Check the phone number {phone}.', { phone: `\u2066${p.phone}\u2069` })} {tx(bad)}</p>}
    {notes.map(n => <p key={n.key} className={cx('small', n.key === 'zone-vat' ? 'muted' : 'warn-text')} role="note" data-testid={`party-check-${n.key}`}>{tf(n.text, Object.fromEntries(Object.entries(n.vars ?? {}).map(([k, v]) => [k, tx(v)])))}</p>)}
  </div>
}

/**
 * The block itself. onFilter narrows the profile's Transactions list to the documents behind a figure; on the side panel,
 * where there is no list, the figure opens the profile instead.
 */
export function PartyFinance({ side, id, onFilter }: { side: PartySide; id: string; onFilter?: (label: string, keys: Set<string>) => void }) {
  const { idx, openDrawer, navigate, server, can } = useApp()
  const d = idx.data
  const [advOpen, setAdvOpen] = useState(false)
  const f = partyFinance(d, side, id, server)
  // advances are Finance records: a role that cannot see them gets the balance of open documents, and says so
  const seesAdv = can('finance', 'view')
  const bal = seesAdv ? f.balance : (side === 'customers' ? f.owed : -f.owed)
  const cust = side === 'customers'
  const profile: DrawerSpec = { kind: 'profile', of: { type: side, id } }
  const openDocs = () => {
    if (!onFilter) { openDrawer(profile); return }
    const keys = cust ? d.invoices.filter(i => i.customerId === id && invoiceBalance(i) > 0.004).map(i => rowKey('Invoice', i.no)) : d.bills.filter(b => b.supplierId === id && billBalance(b) > 0.004).map(b => rowKey('Bill', b.no))
    onFilter(tx(cust ? 'Open invoices' : 'Open bills'), new Set(keys))
  }
  const openOrders = () => {
    if (f.openOrders.length === 1) { openDrawer({ kind: cust ? 'so' : 'po', id: f.openOrders[0].id }); return }
    if (!onFilter) { openDrawer(profile); return }
    onFilter(tx(cust ? 'Open sales orders' : 'Open purchase orders'), new Set(f.openOrders.map(o => o.key)))
  }
  const balHint = !seesAdv ? tx(cust ? 'Open invoices; advances are seen by Finance' : 'Open bills; advances are seen by Finance')
    : Math.abs(bal) < 0.005 ? tx('Settled') : cust ? (bal > 0 ? tx('They owe you') : tx('You owe them (advance held)')) : (bal < 0 ? tx('You owe them') : tx('They owe you (advance paid)'))
  return <>
    <div className="party-fin" data-testid="party-finance">
      <button type="button" className="party-fin-tile" onClick={openDocs} data-testid="party-fin-balance" title={tx(cust ? 'Open invoices less advance held' : 'Open bills less advance paid')}>
        <span>{tx('Current balance')}</span><b className={cx(bal > 0.004 && cust && 'neg')} data-testid="party-fin-balance-value">{drCr(bal)}</b><small>{balHint}</small>
      </button>
      <button type="button" className="party-fin-tile" onClick={openOrders} disabled={!f.openOrders.length} data-testid="party-fin-orders">
        <span>{tx(cust ? 'Open sales orders' : 'Open purchase orders')}</span><b data-testid="party-fin-orders-value">{fmtAED(f.openValue)}</b><small>{tf(f.openOrders.length === 1 ? '{n} order' : '{n} orders', { n: f.openOrders.length })}</small>
      </button>
      {seesAdv && <button type="button" className="party-fin-tile" onClick={() => setAdvOpen(true)} disabled={!f.allRows.length} data-testid="party-fin-advance">
        <span>{tx(cust ? 'Advance held' : 'Advance paid')}</span><b data-testid="party-fin-advance-value">{fmtAED(f.advance)}</b><small>{tf(f.advRows.length === 1 ? '{n} advance' : '{n} advances', { n: f.advRows.length })}{f.allocated > 0.004 && <> · <span data-testid="party-fin-allocated">{tf('{amt} allocated', { amt: fmtAED(f.allocated) })}</span></>}</small>
      </button>}
    </div>
    {advOpen && <Modal title={tx(cust ? 'Advance held' : 'Advance paid')} onClose={() => setAdvOpen(false)} actions={<>
      <Btn onClick={() => { setAdvOpen(false); navigate(cust ? { module: 'finance', page: 'customer-advances' } : { module: 'procurement', page: 'advances' }) }} data-testid="party-fin-advance-page">{tx(cust ? 'Open Customer Advances' : 'Open Supplier Advances')}</Btn>
      <Btn variant="primary" onClick={() => setAdvOpen(false)}>{tx('Close')}</Btn></>}>
      <table className="dt dt-stack" data-testid="party-fin-advance-list"><thead><tr><th>{tx('Advance')}</th><th>{tx('Date')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('Allocated')}</th><th className="num">{tx('Left')}</th></tr></thead>
        <tbody>{f.allRows.map(a => <tr key={a.id}><td>{server ? <button type="button" className="link" onClick={() => { setAdvOpen(false); openDrawer({ kind: 'deposit', side: cust ? 'customer' : 'supplier', id: a.id, keep: true }) }}>{a.no}</button> : a.no}</td><td>{fmtDate(a.date)}</td><td className="num">{fmtAED(a.amount)}</td><td className="num">{fmtAED(a.allocated)}</td><td className="num"><b>{fmtAED(a.left)}</b></td></tr>)}</tbody></table>
      <p className="small muted">{tx(cust ? 'Apply an advance to an invoice, or refund it, from Customer Advances.' : 'An advance paid is recovered from the supplier\'s next bills, from Supplier Advances.')}</p>
    </Modal>}
  </>
}
