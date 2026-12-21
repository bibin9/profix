import { useEffect, useMemo, useState } from 'react'
import { Link2Off } from 'lucide-react'
import { useApp } from '../lib/store'
import { api } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { cx, fmtDate, fmtQty } from '../lib/util'
import { Btn, Field, Modal } from './ui'

/*
 * BRD 20 Dec, BR-106: Delete with linked documents. Owner only, on every sales and purchase document. The popup shows the
 * whole chain in order (number, date, amount, status); the Owner ticks what goes, and every later document made from a
 * ticked one is ticked with it (and cannot be unticked on its own). It says what changes (stock per item and store,
 * customer and supplier balances, the ledger, VAT) and what stops it, then asks for a reason and the password.
 */
export const CHAIN_TYPES = new Set(['enquiry', 'quotation', 'deal', 'sales_order', 'delivery_note', 'sales_invoice', 'delivery_receipt', 'customer_receipt', 'credit_note',
  'material_request', 'rfq', 'purchase_order', 'goods_receipt', 'purchase_bill', 'supplier_payment', 'purchase_return'])

interface Doc { type: string; id: string; label: string; no: string; date: string; amount: string | null; currency: string | null; status: string; party: string | null; posted: boolean; supported: boolean; children: string[] }
interface Preview { selected: string[]; problems: { text: string; no?: string }[]
  impact: { stock: { sku: string; name: string; wh: string; whName: string; qty: string }[]; parties: { id: string; name: string; kind: 'customer' | 'supplier'; change: string }[]
    ledger: { entries: number; debit: string }; vat: { out: string; in: string } } }

const money = (v: string | null, cur?: string | null) => v == null ? '' : `${cur ?? 'AED'} ${Number(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const statusText = (s: string) => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** Every later document made from these (the chain's own links). */
function later(docs: Doc[], ids: string[]) {
  const by = new Map(docs.map(d => [d.id, d]))
  const out = new Set<string>()
  const walk = (x: string) => { if (out.has(x)) return; out.add(x); for (const c of by.get(x)?.children ?? []) walk(c) }
  ids.forEach(walk)
  return out
}

export function ChainDelete({ type, id }: { type: string; id: string }) {
  const { server, role } = useApp()
  const [open, setOpen] = useState(false)
  if (!server || role.id !== 'owner' || !CHAIN_TYPES.has(type)) return null
  return <>
    <button type="button" className="link small danger chain-del-open" onClick={() => setOpen(true)} data-testid="chain-delete">
      <Link2Off size={14} aria-hidden /> {t('Delete with linked documents')}</button>
    {open && <ChainDeleteModal type={type} id={id} onClose={() => setOpen(false)} />}
  </>
}

function ChainDeleteModal({ type, id, onClose }: { type: string; id: string; onClose: () => void }) {
  const { serverAct, closeDrawer, busy } = useApp()
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [err, setErr] = useState('')
  const [ticked, setTicked] = useState<string[]>([id])
  const [pv0, setPv] = useState<Preview | null>(null)
  const pv = ticked.length ? pv0 : null
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  useEffect(() => {
    let live = true
    api<{ docs: Doc[] }>('GET', `/chain-delete/${type}/${encodeURIComponent(id)}`).then(r => { if (live) setDocs(r.docs) }).catch(e => { if (live) setErr((e as Error).message) })
    return () => { live = false }
  }, [type, id])
  const sel = useMemo(() => docs ? later(docs, ticked) : new Set<string>(), [docs, ticked])
  // forced: ticked because an earlier ticked document was made into it
  const forced = useMemo(() => docs ? later(docs, ticked.flatMap(x => docs.find(d => d.id === x)?.children ?? [])) : new Set<string>(), [docs, ticked])
  useEffect(() => {
    if (!docs || !ticked.length) return
    let live = true
    api<Preview>('POST', `/chain-delete/${type}/${encodeURIComponent(id)}/preview`, { ids: ticked }).then(r => { if (live) setPv(r) }).catch(e => { if (live) setErr((e as Error).message) })
    return () => { live = false }
  }, [docs, ticked, type, id])
  const toggle = (d: Doc) => setTicked(x => x.includes(d.id) ? x.filter(y => y !== d.id) : [...x, d.id])
  const blocked = !pv || pv.problems.length > 0
  const ready = !blocked && sel.size > 0 && reason.trim().length >= 3 && password.length > 0
  const go = async () => {
    const r = await serverAct(() => api<{ docNo: string; deleted: { label: string; no: string }[] }>('POST', `/chain-delete/${type}/${encodeURIComponent(id)}`, { ids: ticked, reason: reason.trim(), password }),
      x => tf('{n} documents deleted ({no}). The record is under Settings, Deleted Documents.', { n: x.deleted.length, no: x.docNo }))
    if (r) { onClose(); if (sel.has(id)) closeDrawer() }
  }
  return <Modal wide testid="chain-delete-modal" title="Delete with linked documents" onClose={onClose} actions={<>
    <Btn variant="danger" disabled={!ready || busy} onClick={() => void go()} data-testid="cd-delete">{tf('Delete {n} documents', { n: sel.size })}</Btn>
    <Btn onClick={onClose} data-testid="cd-cancel">Cancel</Btn></>}>
    {err && <p className="neg" role="alert" data-testid="cd-error">{err}</p>}
    {!docs && !err && <p className="muted">{t('Loading the chain…')}</p>}
    {docs && <>
      <p className="small">{t('Tick what to delete. Every later document made from a ticked one goes with it. Deleted documents leave every list and report; stock and the ledger go back as if they were never posted. Numbers are not used again.')}</p>
      <ol className="cd-chain" data-testid="cd-chain">
        {docs.map(d => {
          const on = sel.has(d.id), lock = forced.has(d.id) && !ticked.includes(d.id)
          return <li key={d.id} className={cx('cd-doc', on && 'cd-on')} data-testid={`cd-doc-${d.no}`}>
            <label>
              <input type="checkbox" checked={on} disabled={forced.has(d.id)} onChange={() => toggle(d)} data-testid={`cd-tick-${d.no}`} />
              <span className="cd-what"><b>{t(d.label)} {d.no}</b>{!d.supported && <span className="cd-tag">{t('Return')}</span>}
                <span className="small muted"> · {fmtDate(d.date)}{d.party ? ` · ${d.party}` : ''}</span></span>
              <span className="cd-amt">{money(d.amount, d.currency)}</span>
              <span className="cd-st small">{t(statusText(d.status))}</span>
            </label>
            {lock && <span className="small muted cd-why">{t('Goes with the document it was made from.')}</span>}
          </li>
        })}
      </ol>
      {pv && pv.problems.length > 0 && <div className="cd-problems" role="alert" data-testid="cd-problems">
        <p><b>{t('These documents cannot be deleted:')}</b></p>
        <ul className="small">{pv.problems.map(x => <li key={x.text}>{x.text}</li>)}</ul></div>}
      {pv && !pv.problems.length && <div className="cd-impact" data-testid="cd-impact">
        <p><b>{t('What changes')}</b></p>
        <ul className="small">
          {pv.impact.stock.map(s => <li key={`${s.sku}${s.wh}`} data-testid={`cd-stock-${s.sku}`}>{Number(s.qty) > 0
            ? tf('{qty} {sku} {name} come back into {wh}', { qty: fmtQty(Number(s.qty)), sku: s.sku, name: s.name, wh: s.whName })
            : tf('{qty} {sku} {name} go out of {wh}', { qty: fmtQty(-Number(s.qty)), sku: s.sku, name: s.name, wh: s.whName })}</li>)}
          {pv.impact.parties.map(x => <li key={x.id} data-testid={`cd-party-${x.id}`}>{x.kind === 'customer'
            ? tf('{name} owes {amount} less', { name: x.name, amount: money(String(-Number(x.change))) })
            : tf('{name} is owed {amount} less', { name: x.name, amount: money(String(-Number(x.change))) })}</li>)}
          <li data-testid="cd-ledger">{pv.impact.ledger.entries
            ? tf('{n} ledger entries, {amount} in all, leave the books', { n: pv.impact.ledger.entries, amount: money(pv.impact.ledger.debit) })
            : t('Nothing was posted to the ledger.')}</li>
          {(Number(pv.impact.vat.out) !== 0 || Number(pv.impact.vat.in) !== 0) && <li data-testid="cd-vat">{tf('VAT on sales {out} and VAT on purchases {in} leave the VAT report', { out: money(pv.impact.vat.out), in: money(pv.impact.vat.in) })}</li>}
        </ul></div>}
      {pv && !pv.problems.length && <div className="cd-confirm">
        <Field label="Reason" required wide><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} data-testid="cd-reason" /></Field>
        <Field label="Your password" required wide><input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} data-testid="cd-password" /></Field>
      </div>}
    </>}
  </Modal>
}
