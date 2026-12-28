import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { api, ApiError, amendCheckOnServer, amendFormOnServer, postingDraftOnServer, type AmendCheck } from '../lib/server'
import { t, tf } from '../lib/i18n'
import { fmtDate, fmtQty } from '../lib/util'
import { Btn, Field, Modal } from './ui'
import { InDeleteSlot } from './editDelete'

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

export function PostedDelete({ type, id, fallback }: { type: string; id: string
  /** what to do instead while it cannot be deleted (e.g. Reverse with credit note) */ fallback?: ReactNode }) {
  const { serverAct, closeDrawer, busy, idx } = useApp()
  const edit = useContext(PostedEditState)
  // on a phone the reason folds behind one short line, as on every other record (DeleteRecord)
  const [why, setWhy] = useState(false)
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
  // the same reason may stop Edit too; where only Delete is stopped, Edit stands at the top or says its own reason
  const both = edit?.c && !edit.c.available && !edit.c.own.length
  const said = edit?.c ? `${t(both ? "Can't edit or delete:" : "Can't delete:")} ` : ''
  if (c.problems.length) return <span className={why ? 'del-blocked del-why-open' : 'del-blocked'} data-testid="posted-delete-blocked">
    <button type="button" className="link small del-why-btn" aria-expanded={why} onClick={() => setWhy(w => !w)} data-testid="posted-delete-why-btn">{t(why ? 'Hide' : both ? "Can't edit or delete. Why?" : "Can't delete. Why?")}</button>
    {fallback}
    <span className="small muted" data-testid="posted-delete-why">{said}{c.problems.map(p => p.text).join(' ')}</span>
  </span>
  const go = async () => {
    const r = await serverAct(() => api<{ docNo: string; deleted: { label: string; no: string }[] }>('POST', `/posted-delete/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { reason: reason.trim() }),
      x => tf('{doc} deleted. Its stock and ledger entries are reversed; the record is {no} under Deleted documents.', { doc: `${c.doc.label} ${c.doc.no}`, no: x.docNo }))
    if (r) { setAsk(false); closeDrawer() }
  }
  const im = c.impact
  return <InDeleteSlot>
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
  </InDeleteSlot>
}

/*
 * BR-105 (20 Dec): Edit at the top of a posted document, for the Owner and Finance (Process Setup can narrow it to the
 * Owner or switch it off, per step). It stands in the same place, with the same word and colour, as Edit everywhere else
 * (27 Dec, client: "why i dont have edit option"; it was called Amend, and was left out without a word on a document made
 * from an order). Offered when the server says it can be changed now: nothing was made from it, and its period and VAT
 * return are open. When it cannot, the reason is said at the foot (PostedEditWhy). The reason for the change is asked first;
 * then the same form opens, filled. Its Save reverses the old posting and posts the changed one on the same number and
 * date, in one step. History keeps the old and new values and the reason.
 */
export const AMENDABLE = new Set(['sales_invoice', 'delivery_note', 'customer_receipt', 'goods_receipt', 'purchase_bill', 'supplier_payment'])
interface Editing { c: AmendCheck | null; /** the server's own refusal (Process Setup leaves it to the Owner, or to no one) */ no: string }
/** The same answer for Delete, which says in one line what stops both. */
export const PostedEditState = createContext<Editing | null>(null)
/** Asked once for the heading (Edit) and the foot (why not) of the same document. */
export function usePostedEdit(type?: string, id?: string): Editing {
  const { server, can, role, idx } = useApp()
  const [r, setR] = useState<Editing & { of: string } | null>(null)
  const may = !!type && !!id && AMENDABLE.has(type) && server && (role.id === 'owner' || can('finance', 'post'))
  const books = idx.data, of = `${type}/${id}`
  useEffect(() => {
    if (!may) return
    let live = true
    amendCheckOnServer(type!, id!).then(c => { if (live) setR({ of, c, no: '' }) })
      .catch(e => { if (live) setR({ of, c: null, no: e instanceof ApiError && e.status === 403 ? e.message : '' }) })
    return () => { live = false }
  }, [may, type, id, of, books])
  return may && r?.of === of ? r : { c: null, no: '' }
}
/** Why a posted document has no Edit, where Delete does not already say it (what stops both is said once, by Delete). */
export function PostedEditWhy({ e, own }: { e: Editing; /** a reason the document's own screen gives */ own?: string }) {
  const why = own || e.no || e.c?.own.map(p => p.text).join(' ')
  return why ? <span className="small muted del-blocked" data-testid="posted-edit-why">{t("Can't edit:")} {why}</span> : null
}
export function PostedAmend({ type, id, e: { c } }: { type: string; id: string; e: Editing }) {
  const { openDrawer, toast } = useApp()
  const [ask, setAsk] = useState(false)
  const [reason, setReason] = useState('')
  const [opening, setOpening] = useState(false)
  if (!c?.available) return null
  const go = async () => {
    setOpening(true)
    try {
      const d = await postingDraftOnServer(c.draftId ?? (await amendFormOnServer(type, id)).draftId)
      // loaded on use: the panels' shared header (ui.tsx) must not pull every form in with it
      const { draftFormSpec } = await import('../drawers/PostingDraft')
      const spec = draftFormSpec(d)
      if (!spec) return
      setAsk(false)
      openDrawer({ ...spec, amendPosted: { type, id, no: c.docNo, reason: reason.trim() } } as DrawerSpec)
    } catch (x) { toast('err', (x as Error).message) } finally { setOpening(false) }
  }
  return <>
    <Btn icon={<Pencil size={15} />} onClick={() => setAsk(true)} data-testid="posted-amend">{t('Edit')}</Btn>
    {ask && <Modal title={tf('Edit {no}?', { no: c.docNo })} onClose={() => setAsk(false)} actions={<>
      <Btn variant="primary" disabled={opening || reason.trim().length < 3} onClick={() => void go()} data-testid="posted-amend-go">{t('Open to edit')}</Btn>
      <Btn onClick={() => setAsk(false)} data-testid="posted-amend-cancel">{t('Cancel')}</Btn></>}>
      <div data-testid="posted-amend-dialog">
        <p>{tf('The form opens with what was posted. When you save it, the old entries are reversed and the changed document is posted as {no}, dated {date}, in one step. History keeps both.', { no: c.docNo, date: fmtDate(c.date) })}</p>
        <Field label={t('Reason')} required wide><textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder={t('e.g. The price agreed was lower')} data-testid="posted-amend-reason" /></Field>
      </div>
    </Modal>}
  </>
}
