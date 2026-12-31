import { docPictures } from '../components/ItemPicture'
import { DocNotes } from '../components/DocNotes'
import { ProgressStrip } from './ProgressPanel'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { useCallback, useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { noteRecent } from '../lib/recentNoted'
import { Drawer, Section, Badge, AsideBlock, AsideRow, Modal, Field, EmptyState } from '../components/ui'
import { Btn, Actions } from './common'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { ProcessBox } from '../components/ProcessBox'
import { Attachments } from '../components/Attachments'
import { History } from '../components/Approvals'
import { RecordDetails } from '../components/RecordDetails'
import { t as tx } from '../lib/i18n'
import { procOf } from '../lib/process'
import { useFindPages } from '../components/PagedRows'
import { nodeText } from '../lib/rowSearch'
import { fmtAED, fmtDate } from '../lib/util'
import { returnRequestOnServer, returnRequestsOnServer, postReturnRequestOnServer, cancelReturnRequestOnServer, type SReturnRequest } from '../lib/server'

/*
 * Return requests (client feedback 16 Dec, 8.2 to 8.5, first part). When Process Setup asks for one, a sales or purchase
 * return is kept as a request: it waits for approval where a rule applies, then Post return posts the goods and the
 * credit or debit note in one step. The request is listed on the Sales Returns or Purchase Returns screen itself.
 */
const WORD = { sales: 'Sales return request', purchase: 'Purchase return request' } as const
const STATUS: Record<string, { tone: 'amber' | 'green' | 'neutral'; label: string }> = { draft: { tone: 'amber', label: 'Not posted yet' }, posted: { tone: 'green', label: 'Posted' }, cancelled: { tone: 'neutral', label: 'Cancelled' } }
const mayPost = (can: (m: 'finance' | 'procurement', a: 'create' | 'post') => boolean, kind: 'sales' | 'purchase') => kind === 'sales' ? can('finance', 'create') : can('procurement', 'post')

/** Where the request stands, in a few words, for the list. */
function stage(r: SReturnRequest): string {
  if (r.status === 'posted') return `Posted: ${r.postedDocs.map(d => d.docNo).join(', ')}`
  if (r.status === 'cancelled') return 'Cancelled'
  const a = r.approval
  if (!a) return 'Ready to post'
  if (a.status === 'pending') return `Waiting for ${a.waitingFor ?? 'approval'}`
  if (a.status === 'approved') return 'Approved, ready to post'
  if (a.status === 'rejected') return 'Rejected'
  if (a.status === 'sent_back') return 'Sent back'
  return 'Needs approval'
}

export function ReturnRequestView({ id }: { id: string }) {
  const { idx, serverAct, busy, openDrawer, can } = useApp()
  const [r, setR] = useState<SReturnRequest | null | undefined>(undefined)
  const [asking, setAsking] = useState(false)
  const [why, setWhy] = useState('')
  const load = useCallback(() => { returnRequestOnServer(id).then(setR, () => setR(null)) }, [id])
  // read again when the books reload (an approval, the posting or a cancel)
  useEffect(() => { load() }, [load, idx.data])
  if (r === undefined) return <Drawer title="Return request"><p className="small muted">Loading…</p></Drawer>
  if (!r) return <Drawer title="Return request not found"><p>This return request does not exist, or your role cannot see it.</p></Drawer>
  noteRecent('retreq', id, `${r.docNo} · ${r.partyName}`, 'Return request')
  const sales = r.kind === 'sales'
  const st = STATUS[r.status] ?? STATUS.draft!
  const post = () => void serverAct(() => postReturnRequestOnServer(r.id),
    x => `${r.docNo} posted: ${x.request.postedDocs.map(d => d.docNo).join(', ')}. ${sales ? 'The goods are back in stock and the credit note is issued.' : 'The goods have left stock and the debit note is raised.'}`)
  const cancel = () => void serverAct(() => cancelReturnRequestOnServer(r.id, why.trim()), `${r.docNo} cancelled. Nothing was posted.`).then(x => { if (x) { setAsking(false); setWhy('') } })
  const openDoc = (d: { type: string; id: string }) => openDrawer(d.type === 'credit_note' ? { kind: 'srn', id: d.id } : { kind: 'prn', id: d.id })
  const lines = r.summary.lines ?? []
  return (
    <Drawer wide title={<>{r.docNo} <Badge tone={st.tone}>{st.label}</Badge>{r.warranty && <> <Badge tone="blue">Warranty case</Badge></>}</>}
      head={<ProgressStrip items={[]} of={!!r.summary.refs?.length && { type: 'return_request', id: r.id }} testid="rr-progress" />}
      subtitle={<>{WORD[r.kind]} · <ProfileLink type={sales ? 'customers' : 'suppliers'} id={r.partyId}>{r.partyName}</ProfileLink> · {fmtDate(r.date)} · {r.reason}</>}
      aside={<><AsideBlock title={sales ? 'Credit note' : 'Debit note'}>
        <AsideRow label="Total (incl. VAT)">{fmtAED(Number(r.amount))}</AsideRow>
        <AsideRow label="Branch">{r.branchName ?? ''}</AsideRow>
        {!!r.summary.refs?.length && <AsideRow label={sales ? 'Invoice' : 'Purchase order'}>{r.summary.refs.join(', ')}</AsideRow>}
        <AsideRow label="Raised by">{r.createdByName ?? ''}</AsideRow>
        {r.status === 'posted' && <AsideRow label="Posted">{r.postedDocs.map((d, i) => <span key={d.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDoc(d)} data-testid={`rr-doc-${d.docNo}`}>{d.docNo}</button></span>)}{r.postedByName ? ` by ${r.postedByName}` : ''}</AsideRow>}
        {r.status === 'cancelled' && <AsideRow label="Why cancelled">{r.cancelReason}</AsideRow>}
      </AsideBlock>{docPictures(idx, lines)}</>}
      footer={<Actions>
        {r.actions.includes('post') && <Btn variant="primary" icon={<Check size={16} />} disabled={busy} onClick={post} data-testid="rr-post">{sales ? 'Post return and credit note' : 'Post return and debit note'}</Btn>}
        {r.actions.includes('cancel') && <Btn variant="danger" icon={<X size={16} />} disabled={busy} onClick={() => { setWhy(''); setAsking(true) }} data-testid="rr-cancel">Cancel request</Btn>}
      </Actions>}>
      {r.status === 'draft' && <ProcessBox docType={sales ? 'sales_return' : 'purchase_return'} id={r.id} no={r.docNo} {...procOf(r)} />}
      {r.status === 'draft' && !r.approval && r.actions.includes('post') && <p className="small muted" data-testid="rr-ready">Nothing waits for approval. Post it when the goods are {sales ? 'back' : 'ready to go back'}; it is dated the day it is posted.</p>}
      <Section title={sales ? 'Goods coming back' : 'Goods going back'}>
        {!lines.length ? <EmptyState title="No lines">This request has no item lines.</EmptyState> :
          <table className="dt dt-stack" data-testid="rr-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads />{!!r.summary.refs?.length && <th>{tx(sales ? 'Invoice' : 'Order')}</th>}<th className="num">{tx(sales ? 'Credit' : 'Return')}</th>{sales && <th className="num">{tx('Back into stock')}</th>}</tr></thead>
            <tbody>{lines.map((l, i) => <tr key={i}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} />{!!r.summary.refs?.length && <td data-stack-label={tx(sales ? 'Invoice' : 'Order')}>{l.ref ?? ''}</td>}<td data-stack-label={tx(sales ? 'Credit' : 'Return')} className="num">{Number(l.qty)}</td>{sales && <td data-stack-label={tx('Back into stock')} className="num">{Number(l.back)}</td>}</tr>)}</tbody></table>}
      </Section>
      <Attachments docType="return_request" docId={r.id} canAdd={mayPost(can, r.kind) || r.createdBy !== null} />
      <DocNotes kind="return_request" id={r.id} />
      <RecordDetails ledger={false}><History docId={r.id} kind="return_request" /></RecordDetails>
      {asking && <Modal title={`Cancel ${r.docNo}`} onClose={() => setAsking(false)} actions={<>
        <Btn variant="danger" disabled={busy || why.trim().length < 3} onClick={cancel} data-testid="rr-cancel-save">Cancel request</Btn>
        <Btn onClick={() => setAsking(false)}>Keep it</Btn></>}>
        <Field label="Why is it cancelled?" required wide hint="Nothing is posted. Raise a new return if the goods still come back.">
          <textarea rows={3} value={why} onChange={e => setWhy(e.target.value)} maxLength={300} data-testid="rr-cancel-reason" />
        </Field>
      </Modal>}
    </Drawer>
  )
}

/**
 * The return requests of one side, on the Sales Returns or Purchase Returns screen: shown only once Process Setup has
 * made some, those not posted yet first. Each opens its request, where it is approved, posted or cancelled.
 */
export function ReturnRequestList({ kind }: { kind: 'sales' | 'purchase' }) {
  const { idx, openDrawer, server, prefs } = useApp()
  const [rows, setRows] = useState<SReturnRequest[]>([])
  const [all, setAll] = useState(false)
  useEffect(() => { if (server) returnRequestsOnServer(kind).then(setRows, () => setRows([])) }, [server, kind, idx.data])
  const shown = rows.filter(r => prefs.branch === 'all' || r.branchId === prefs.branch)
  const open = shown.filter(r => r.status === 'draft')
  const list = all ? shown : open
  const pages = useFindPages(list, r => [r.docNo, r.date, fmtDate(r.date), r.partyName, r.reason, r.warranty ? 'Warranty' : '', fmtAED(Number(r.amount)), Number(r.amount).toFixed(2), nodeText(stage(r))].join(' '), `${WORD[kind]}s`, `rr-${kind}`, String(all))
  if (!shown.length) return null
  return (
    <Section title={`${WORD[kind]}s`} actions={<button className="link small" onClick={() => setAll(!all)} data-testid={`rr-all-${kind}`}>{all ? 'Show only those not posted' : `Show all (${shown.length})`}</button>}>
      <div className="card table-card" data-testid={`rr-list-${kind}`}>
        {!list.length ? <p className="small muted" style={{ padding: 12 }}>No request waits to be posted.</p> : <>
          {pages.box}{pages.none}
          {!pages.none && <table className="dt"><thead><tr><th>Request</th><th>Date</th><th>{kind === 'sales' ? 'Customer' : 'Supplier'}</th><th>Reason</th><th className="num">Total</th><th>Where it is</th></tr></thead>
            <tbody>{pages.rows.map(r => <tr key={r.id} className="clickable" onClick={() => openDrawer({ kind: 'retreq', id: r.id })} data-testid={`rr-row-${r.docNo}`}>
              <td><b>{r.docNo}</b>{r.warranty && <> <Badge tone="blue">Warranty</Badge></>}</td><td>{fmtDate(r.date)}</td><td className="nm-cell">{r.partyName}</td><td>{r.reason}</td><td className="num">{fmtAED(Number(r.amount))}</td><td>{stage(r)}</td></tr>)}</tbody></table>}
          {pages.pager}</>}
      </div>
    </Section>
  )
}

/** The "Warranty case" tick on the return screens (server build): approval rules in Process Setup can look at it. */
export function WarrantyTick({ value, set }: { value: boolean; set: (v: boolean) => void }) {
  const { server } = useApp()
  if (!server) return null
  return <label className="ps-check" style={{ margin: '8px 0' }}><input type="checkbox" checked={value} onChange={e => set(e.target.checked)} data-testid="ret-warranty" /> Warranty case <span className="small muted">(goods back under warranty; Process Setup can hold these for approval)</span></label>
}
