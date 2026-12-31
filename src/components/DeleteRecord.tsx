import { listComma, t as tx, tf } from '../lib/i18n'
import { useEffect, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { api } from '../lib/server'
import { deleteReasonText as reasonText, deleteNoteListed } from '../lib/docFacts'
import { usedByCount, usedByLabel, usedBySep } from '../lib/usedBy'
import { Btn, Modal } from './ui'
import { cx } from '../lib/util'
import { PostedDelete } from './PostedDelete'
import { InDeleteSlot } from './editDelete'

/** What the server says about deleting a record (GET /api/records/:type/:id/dependents). */
export interface DeleteCheck { type: string; id: string; name: string; allowed: boolean; deletable: boolean; reason: string | null
  blockers: { label: string; no: string; kind?: string; id?: string; count?: number }[]
  /** a reason with counts in it (a transfer's units still on the move): its English template and values, shown with tf */
  reasonKey?: string; reasonVars?: Record<string, string | number>
  /** BR-105: a posted document the Owner or Finance may delete with a reason */
  withReason?: boolean }

/** Posted documents that never have an Edit (28 Dec): the reason they are kept is said for both buttons, not for Delete alone. */
const NO_EDIT = new Set(['credit_note', 'purchase_return', 'journal', 'stock_adjustment', 'landed_cost', 'pdc', 'customer_advance', 'supplier_advance', 'expense_claim'])
/** Screens that a blocking document opens in. */
const OPENS = new Set(['quote', 'so', 'invoice', 'po', 'bill', 'srn', 'prn', 'mr', 'rfq', 'transfer', 'journal', 'ste', 'deal', 'enquiry', 'payment', 'grn', 'bom', 'wo'])

/**
 * Delete on a master or document (9 Dec). Server mode only: the server decides. Offered only to a role that may delete it.
 * While nothing uses the record, Delete asks once, then deletes it and closes the screen. While something does, no
 * Delete button is shown (UX review 11 Dec, problem 6: only the valid next step is a button): a short note gives the
 * reason and the records that block it, each a link to open it, and what to do instead where the screen says.
 */
export function DeleteRecord({ type, id, onDeleted, lazy, perm, instead, also }: { type: string; id: string; onDeleted?: () => void
  /** a row of a long list: the check runs when Delete is pressed, and a popup then confirms it or says what blocks it */
  lazy?: boolean; perm?: boolean
  /** UX review 11 Dec, problem 6: what to do instead when it can't be deleted, e.g. reverse a posted invoice with a credit note */
  instead?: ReactNode
  /** one more line in the confirmation: what stays when this goes, e.g. a salesman's login */
  also?: ReactNode }) {
  const { server, serverAct, closeDrawer, openDrawer, busy, idx } = useApp()
  // round 2 (11 Dec): the check is asked again whenever the books reload (a receipt, a cancel, a bill posted from the same
  // panel), so the note follows the document's state instead of the one it had when the panel opened ("the stock is on the
  // move" stayed on a transfer after it was fully received)
  const books = idx.data
  const [c, setC] = useState<DeleteCheck | null>(null)
  const [ask, setAsk] = useState(false)
  useEffect(() => {
    if (!server || !id || lazy) return
    let live = true
    api<DeleteCheck>('GET', `/records/${encodeURIComponent(type)}/${encodeURIComponent(id)}/dependents`).then(r => { if (live) setC(r) }).catch(() => { if (live) setC(null) })
    return () => { live = false }
  }, [server, type, id, lazy, books])
  // round 6: the note under a record with many linked records gives the reason and the count; Show list opens all of them here
  const [list, setList] = useState(false)
  // round 9: on a phone the long note folds behind one short line ("Can't delete. Why?"); a computer shows it as before
  const [why, setWhy] = useState(false)
  const noEdit = NO_EDIT.has(type), cant = noEdit ? "Can't edit or delete:" : "Can't delete:"
  const whyBtn = <button type="button" className="link small del-why-btn" aria-expanded={why} onClick={() => setWhy(w => !w)} data-testid="rec-delete-why-btn">{tx(why ? 'Hide' : noEdit ? "Can't edit or delete. Why?" : "Can't delete. Why?")}</button>
  // round 9: a counted blocker reads "1 customer receipt", not "Customer receipt 1 record"
  const blockList = (x: DeleteCheck, all = false) => (all ? x.blockers : x.blockers.slice(0, 8)).map((b, i) => <li key={`${b.label}${b.no}${i}`}>{usedByCount(b) ?? <>{tx(b.label)}{' '}
    {b.kind && b.id && OPENS.has(b.kind) ? <button className="link" onClick={() => { setAsk(false); setList(false); openDrawer({ kind: b.kind, id: b.id } as DrawerSpec) }}>{b.no}</button> : <b>{b.no}</b>}</>}
    {all && b.count && b.count > 1 && /record|line/.test(b.no) === false ? ` (${tf('{n} in all', { n: b.count })})` : ''}</li>)
  if (lazy) {
    if (!server || perm === false) return null
    const check = () => api<DeleteCheck>('GET', `/records/${encodeURIComponent(type)}/${encodeURIComponent(id)}/dependents`).then(r => { setC(r); setAsk(true) }).catch(() => undefined)
    const go = async () => {
      setAsk(false)
      const r = await serverAct(() => api<{ ok: boolean; deleted: string }>('DELETE', `/records/${encodeURIComponent(type)}/${encodeURIComponent(id)}`), x => `${x.deleted} deleted.`)
      if (r) onDeleted?.()
    }
    return <>
      <button className="link small danger" onClick={e => { e.stopPropagation(); void check() }} data-testid={`rec-del-${id}`}>{tx('Delete')}</button>
      {ask && c && <Modal ask title={c.deletable ? tf('Delete {name}?', { name: c.name }) : tf("{name} can't be deleted", { name: c.name })} onClose={() => setAsk(false)} actions={c.deletable ? <>
        <Btn variant="primary" onClick={() => setAsk(false)} data-testid="rec-delete-keep" autoFocus>Keep it</Btn>
        <Btn variant="danger" onClick={() => void go()} data-testid="rec-delete-yes">Delete</Btn></> : <Btn variant="primary" onClick={() => setAsk(false)} data-testid="rec-delete-ok" autoFocus>OK</Btn>}>
        {!c.allowed ? <p>{tx('Your role cannot delete it.')}</p> : c.deletable ? <p>{tf('Nothing uses {name}, so it can be deleted. This cannot be undone; the audit trail keeps a note of it.', { name: c.name })}</p>
          : <div data-testid="rec-delete-why"><p>{reasonText(c)}</p>{c.blockers.length > 0 && <><p className="small">{tx('Used by:')}</p><ul className="small">{blockList(c)}</ul>
            {c.blockers.length > 8 && <p className="small muted">{tf('and {n} more.', { n: c.blockers.length - 8 })}</p>}</>}</div>}
      </Modal>}
    </>
  }
  if (!server || !c || !c.allowed) return null
  // BR-105: a posted document, for the Owner and Finance: Delete with a reason while nothing was made from it
  if (!c.deletable && c.withReason) return <PostedDelete type={type} id={id} fallback={instead ? <span className="small" data-testid="rec-delete-instead">{instead}</span> : null} />
  if (!c.deletable) {
    if (deleteNoteListed(c.blockers.length)) {
      const n = c.blockers.length
      return <span className={cx('del-blocked', why && 'del-why-open')} data-testid="rec-delete-blocked">
        {whyBtn}
        {instead && <span className="small" data-testid="rec-delete-instead">{instead}</span>}
        <span className="small muted" data-testid="rec-delete-why" title={c.blockers.map(b => usedByCount(b) ?? `${tx(b.label)} ${b.no}`).join(listComma())}>{tx(cant)} {reasonText(c)} {tf('It has {n} linked records.', { n })}{' '}
          <button type="button" className="link small" onClick={() => setList(true)} data-testid="rec-delete-list">{tx('Show list')}</button></span>
        {list && <Modal ask title={tf("{name} can't be deleted", { name: c.name })} onClose={() => setList(false)} actions={<Btn variant="primary" onClick={() => setList(false)} data-testid="rec-delete-list-close" autoFocus>OK</Btn>}>
          <div data-testid="rec-delete-list-body"><p>{reasonText(c)}</p><p className="small">{tf('Linked records ({n}):', { n })}</p><ul className="small del-list">{blockList(c, true)}</ul></div>
        </Modal>}
      </span>
    }
    const shown = c.blockers.slice(0, 4)
    const more = c.blockers.length - shown.length
    return <span className={cx('del-blocked', why && 'del-why-open')} data-testid="rec-delete-blocked">
      {whyBtn}
      {instead && <span className="small" data-testid="rec-delete-instead">{instead}</span>}
      <span className="small muted" data-testid="rec-delete-why">{tx(cant)} {reasonText(c)}{shown.length ? ` ${tx('Used by')} ` : ''}
        {/* round 9: one sentence, "Used by sales invoice INV-1 and 1 customer receipt." (lib/usedBy) */}
        {shown.map((b, i) => <span key={`${b.label}${b.no}`}>{usedBySep(i, shown.length, more)}{usedByCount(b) ?? <>{usedByLabel(b.label)}{' '}
          {b.kind && b.id && OPENS.has(b.kind) ? <button className="link" onClick={() => openDrawer({ kind: b.kind, id: b.id } as DrawerSpec)}>{b.no}</button> : <b>{b.no}</b>}</>}
          {b.count && b.count > 1 && /record|line/.test(b.no) === false ? ` (${tf('{n} in all', { n: b.count })})` : ''}</span>)}
        {more > 0 ? ` ${tf('and {n} more', { n: more })}` : ''}{shown.length ? '.' : ''}</span>
    </span>
  }
  const go = async () => {
    setAsk(false)
    const r = await serverAct(() => api<{ ok: boolean; deleted: string }>('DELETE', `/records/${encodeURIComponent(type)}/${encodeURIComponent(id)}`), x => `${x.deleted} deleted.`)
    if (r) { if (onDeleted) onDeleted(); else closeDrawer() }
  }
  return <InDeleteSlot>
    <Btn variant="danger" icon={<Trash2 size={15} />} disabled={busy} onClick={() => setAsk(true)} data-testid="rec-delete">Delete</Btn>
    {ask && <Modal ask title={`Delete ${c.name}?`} onClose={() => setAsk(false)} actions={<>
      <Btn variant="primary" onClick={() => setAsk(false)} data-testid="rec-delete-keep" autoFocus>Keep it</Btn>
      <Btn variant="danger" onClick={() => void go()} data-testid="rec-delete-yes">Delete</Btn></>}>
      <p>Nothing uses {c.name}, so it can be deleted. This cannot be undone; the audit trail keeps a note of it.</p>
      {also && <p>{also}</p>}
    </Modal>}
  </InDeleteSlot>
}
