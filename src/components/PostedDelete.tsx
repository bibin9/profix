import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { fmtQty } from '../lib/util'
import { Btn, Field, Modal } from './ui'

/*
 * BR-105 (20 Dec): Delete on a posted document (invoice, bill, goods receipt, delivery, receipt, payment), for the Owner and
 * Finance only. The server is asked first: while a later document was made from it, or the books are closed or a VAT
 * return holding it is filed, no Delete button shows and the note says why (the valid next step only). Otherwise Delete
 * opens a popup that says what goes back (stock per item and store, the customer's or supplier's balance, the ledger and
 * VAT), asks for the reason, and reverses the posting. The record is kept under Settings › Deleted documents.
 */
interface Check { allowed: boolean; problems: { text: string; no?: string }[]
  impact: { stock: { sku: string; name: string; whName: string; qty: string }[]; parties: { name: string; kind: 'customer' | 'supplier'; change: string }[]
    ledger: { entries: number; debit: string }; vat: { out: string; in: string } }
  doc: { label: string; no: string } }

const money = (v: string) => `AED ${Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function PostedDelete({ type, id }: { type: string; id: string }) {
  const { serverAct, closeDrawer, busy, idx } = useApp()
  const [c, setC] = useState<Check | null>(null)
  const [ask, setAsk] = useState(false)
  const [reason, setReason] = useState('')
  const books = idx.data
  useEffect(() => {
    let live = true
    api<Check>('GET', `/posted-delete/${encodeURIComponent(type)}/${encodeURIComponent(id)}`).then(r => { if (live) setC(r) }).catch(() => { if (live) setC(null) })
    return () => { live = false }
  }, [type, id, books])
  if (!c) return null
  if (c.problems.length) return <span className="del-blocked" data-testid="posted-delete-blocked">
    <span className="small muted" data-testid="posted-delete-why">{c.problems.map(p => p.text).join(' ')}</span>
  </span>
  const go = async () => {
    const r = await serverAct(() => api<{ docNo: string; deleted: { label: string; no: string }[] }>('POST', `/posted-delete/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { reason: reason.trim() }),
      x => tf('{doc} deleted. Its stock and ledger entries are reversed; the record is {no} under Deleted documents.', { doc: `${c.doc.label} ${c.doc.no}`, no: x.docNo }))
    if (r) { setAsk(false); closeDrawer() }
  }
  const im = c.impact
  return <>
    <Btn variant="danger" icon={<Trash2 size={15} />} disabled={busy} onClick={() => setAsk(true)} data-testid="posted-delete">{t('Delete')}</Btn>
    {ask && <Modal title={tf('Delete {doc}?', { doc: `${c.doc.label} ${c.doc.no}` })} onClose={() => setAsk(false)} actions={<>
      <Btn variant="primary" onClick={() => setAsk(false)} data-testid="posted-delete-keep" autoFocus>{t('Keep it')}</Btn>
      <Btn variant="danger" disabled={busy || reason.trim().length < 3} onClick={() => void go()} data-testid="posted-delete-yes">{t('Delete')}</Btn></>}>
      <div data-testid="posted-delete-dialog">
        <p>{t('It is posted, so its entries are reversed: every report reads as if it had never been posted. Its number is not used again.')}</p>
        {(im.stock.length > 0 || im.parties.length > 0 || im.ledger.entries > 0) && <ul className="small" data-testid="posted-delete-impact">
          {im.stock.map(s => <li key={`${s.sku}${s.whName}`}>{s.name} ({s.sku}), {s.whName}: {Number(s.qty) > 0 ? '+' : ''}{fmtQty(Number(s.qty))}</li>)}
          {im.parties.map(p => <li key={p.name}>{tf(p.kind === 'customer' ? '{name} owes {amt} less' : 'We owe {name} {amt} less', { name: p.name, amt: money(String(Math.abs(Number(p.change)))) })}</li>)}
          {im.ledger.entries > 0 && <li>{tf(im.ledger.entries === 1 ? 'Its ledger entry is reversed, {amt}' : '{n} ledger entries reversed, {amt}', { n: im.ledger.entries, amt: money(im.ledger.debit) })}</li>}
          {Number(im.vat.out) !== 0 && <li>{tf('Output VAT {amt} less', { amt: money(im.vat.out) })}</li>}
          {Number(im.vat.in) !== 0 && <li>{tf('Input VAT {amt} less', { amt: money(im.vat.in) })}</li>}
        </ul>}
        <Field label={t('Reason')} required wide><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder={t('e.g. Raised for the wrong customer')} data-testid="posted-delete-reason" /></Field>
      </div>
    </Modal>}
  </>
}
