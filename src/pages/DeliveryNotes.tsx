import { useReading } from '../lib/useReading'
import { docPictures } from '../components/ItemPicture'
import { DocNotes } from '../components/DocNotes'
import { Packs } from '../components/Packs'
import { DocWhatsApp } from '../components/WhatsApp'
import { ProgressStrip } from '../drawers/ProgressPanel'
import { BatchSaid } from '../components/BatchPick'
import { RelatedDocs } from '../drawers/Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useEffect, useMemo, useState } from 'react'
import { FileText, Plus, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { anyBranch, deliversAlone } from '../lib/docOrder'
import { DraftsFrom, useDraftTab, useDraftsFrom } from '../drawers/PostingDraft'
import { api } from '../lib/server'
import { DataTable, type Row } from '../components/DataTable'
import { Drawer, EmptyState, PageHeader, Section, StatusBadge } from '../components/ui'
import { Btn, Actions } from '../drawers/common'
import { RefreshButton } from '../components/ListTools'
import { ProfileLink, ItemLink } from '../components/ProfileLink'
import { printDocument, printedHtml } from '../lib/printDoc'
import { EmailButton } from '../components/EmailDoc'
import { RecordDetails } from '../components/RecordDetails'
import { History } from '../components/Approvals'
import { ServerPostings, SOInvoiceEdit, type InvEditForm } from '../drawers/AnyStage'
import { fmtDate, fmtQty } from '../lib/util'
import { whInScope } from '../lib/engine'
import { t, tCount } from '../lib/i18n'
import { docFile } from '../lib/fileName'

/* Report step 2 (20 Dec): Sales › Delivery Notes, every delivery note on one list, and its own side panel with what
   each line delivered against its order (ordered, delivered so far, left). Delivering itself stays where it was: the
   order's Deliver, the invoice, and "Deliver without an order" (the New delivery note button opens that same form). */

type Ref = { id: string; docNo: string }
export interface DNRow { id: string; docNo: string; date: string; customerId: string; customerName: string; wh: string; whName: string; branchId: string
  vehicle: string; orders: Ref[] | null; invoices: Ref[] | null; qty: string; lines: number; status: 'To invoice' | 'Partly invoiced' | 'Invoiced'; packed: boolean }
export interface DNDetail extends Omit<DNRow, 'qty' | 'lines' | 'packed'> { packages: Ref[] | null; postedBy: string | null; postedAt: string
  lines: { sku: string; name: string; description?: string; qty: string; soNo: string | null; soId: string | null; soLineNo: number | null; /** on this note and not yet invoiced */ toInvoice: string; ordered: string | null; delivered: string | null; remaining: string | null; /** 27 Dec: the batches that went out */ batches?: { batchNo: string; qty: string; expiryDate?: string | null }[] | null }[] }

const DN_TABS = ['All', 'To invoice', 'Partly invoiced', 'Invoiced'] as const
const nos = (r: Ref[] | null) => (r ?? []).map(x => x.docNo).join(', ')

/** Every delivery note: the server gives 500 at a time, and the list, its tabs and its search cover them all. The first page
    says how many there are; the others are read three at a time, so that years of notes do not wait one page after another. */
async function allNotes(live: () => boolean): Promise<DNRow[]> {
  const page = (n: number) => api<{ total: number; rows: DNRow[] }>('GET', `/delivery-notes?limit=500&offset=${n * 500}`)
  const first = await page(0), pages = [first.rows], count = Math.ceil(first.total / 500)
  let next = 1
  const reader = async () => { while (next < count && live()) { const n = next++; pages[n] = (await page(n)).rows } }
  await Promise.all([reader(), reader(), reader()])
  return [...new Map(pages.flat().map(x => [x.id, x])).values()]
}

/** The Delivery Notes list (server). Branch picker and the person's branches apply, as on every sales list. */
export function DeliveryNotesPage() {
  const { openDrawer, can, idx, prefs, branchesAllowed } = useApp()
  // BR-104 stage 3: delivery notes saved as drafts, under a Draft tab (in the tab style every list uses)
  const dDrafts = useDraftTab(['delivery'])
  const dDraftTab = dDrafts.tab && <button type="button" role="tab" aria-selected={dDrafts.on} className={dDrafts.on ? 'on' : ''} onClick={dDrafts.show} data-testid="dn-tab-draft">{t('Draft')}<span className="tab-count" aria-hidden="true">{dDrafts.count}</span></button>
  const [tab, setTab] = useState<(typeof DN_TABS)[number]>('All')
  const [rows, setRows] = useState<DNRow[] | null>(null)
  useReading(rows === null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  useOnRefresh(() => setTick(n => n + 1))
  // the branch and warehouse picked at the top, as on every sales list
  const scope = useMemo(() => new Set(whInScope(idx, prefs.branch, prefs.warehouse).map(w => w.id)), [idx, prefs.branch, prefs.warehouse])
  useEffect(() => {
    let live = true
    allNotes(() => live).then(r => { if (live) { setRows(r); setErr('') } }, (e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [tick])
  const counts = useMemo(() => Object.fromEntries(DN_TABS.map(x => [x, (rows ?? []).filter(r => scope.has(r.wh) && (x === 'All' || r.status === x)).length])), [rows, scope])
  const shown: Row[] = (rows ?? []).filter(r => scope.has(r.wh) && (tab === 'All' || r.status === tab)).map(r => ({
    _id: r.id, no: r.docNo, date: r.date, customer: r.customerName, wh: r.whName, orders: nos(r.orders), invoices: nos(r.invoices), qty: Number(r.qty), lines: r.lines, status: r.status,
  }))
  return (
    <div>
      <PageHeader title="Delivery Notes" subtitle={<span className="muted">{t('Every delivery to a customer: from an order, from an invoice, or without an order. Part deliveries of one order each have their own note.')}</span>}
        actions={<><RefreshButton testid="dn-refresh" />
          {can('sales', 'post') && anyBranch(idx.data, branchesAllowed, deliversAlone) && <Btn perm={['sales', 'post']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'dn-new' })} data-testid="dn-list-new">{t('Deliver without an order')}</Btn>}</>} />
      <div className="toolbar slim"><div className="seg" role="tablist" data-testid="dn-tabs">{DN_TABS.map(x => <button key={x} type="button" role="tab" aria-selected={tab === x && !dDrafts.on} className={tab === x && !dDrafts.on ? 'on' : ''} onClick={() => { dDrafts.off(); setTab(x) }} data-testid={`dn-tab-${x.replace(/ /g, '-').toLowerCase()}`}>{t(x)}<span className="tab-count" aria-hidden="true">{counts[x] ?? 0}</span></button>)}{dDraftTab}</div></div>
      {err && <div className="notice notice-red" role="alert">{err}</div>}
      {dDrafts.on ? dDrafts.table : <div className="card table-card"><DataTable tools rows={shown} onRowClick={r => openDrawer({ kind: 'dn', id: String(r._id) })} caption="Delivery Notes"
        empty={<EmptyState title={rows === null ? t('Loading…') : t('No delivery notes')}>{rows === null ? null : t('Deliveries made from an order, an invoice or without an order show here.')}</EmptyState>}
        cols={[{ key: 'no', label: 'Delivery note', card: 'title' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer', card: 'party' }, { key: 'orders', label: 'Sales order' },
          { key: 'wh', label: 'From' }, { key: 'qty', label: 'Qty', type: 'qty', card: 'amount' }, { key: 'lines', label: 'Lines', type: 'num', defaultHidden: true }, { key: 'invoices', label: 'Invoice' },
          { key: 'status', label: 'Status', card: 'status', render: r => <StatusBadge status={String(r.status)} /> }]} />
        <p className="muted small card-note" data-testid="dn-count">{tCount(shown.length, 'delivery note', 'delivery notes')}</p></div>}
    </div>
  )
}

/** A delivery note's own panel: lines against their order, the order, invoice and package it belongs to, and Print. */
export function DNView({ id }: { id: string }) {
  const { idx, openDrawer, refreshTick, can } = useApp()
  const [inv, setInv] = useState(false)
  const [d, setD] = useState<DNDetail | null>(null)
  const orderIds = (d?.orders ?? []).map(o => o.id)
  // drafts made from this note, and an invoice draft of its whole order (it bills this note too); not one made from another note
  const waiting = useDraftsFrom([id, ...orderIds]).filter(w => w.sourceIds?.includes(id) || (w.docType === 'invoice' && w.sourceIds?.every(x => orderIds.includes(x))))
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    api<DNDetail>('GET', `/delivery-notes/${encodeURIComponent(id)}`).then(r => { if (live) setD(r) }, (e: Error) => { if (live) setErr(e.message) })
    return () => { live = false }
  }, [id, refreshTick])
  if (err) return <Drawer title={t('Delivery note not found')}><p>{err}</p></Drawer>
  if (!d) return <Drawer title={t('Delivery note')}><p className="muted">{t('Loading…')}</p></Drawer>
  const print = () => printDocument(idx.data, { kind: 'delivery-note', no: d.docNo, date: d.date, customerId: d.customerId, lines: d.lines.map(l => ({ sku: l.sku, qty: Number(l.qty), desc: l.description })),
    meta: [...(d.orders?.length ? [['Sales order', nos(d.orders)] as [string, string]] : []), ...(d.invoices?.length ? [['Tax invoice', nos(d.invoices)] as [string, string]] : []), ['From', d.whName]] })
  // client list 23 Dec (SI-03): what this note delivered and is not yet invoiced goes on an invoice from here, saved as a draft
  // first. It shows only while something is left, the order allows it and no invoice draft waits already.
  const open = d.lines.filter(l => l.soId && l.soLineNo && Number(l.toInvoice) > 0)
  const soIds = [...new Set(open.map(l => l.soId!))]
  const orders = soIds.map(x => idx.data.salesOrders.find(s => s.id === x))
  const mayInvoice = open.length > 0 && can('sales', 'create') && orders.every(o => o?.serverFlow?.actions.includes('invoice')) && !waiting.some(w => w.docType === 'invoice')
  const dn = { id: d.id, no: d.docNo }
  const fromNote = (soId: string) => new Map(open.filter(l => l.soId === soId).map(l => [l.soLineNo!, Number(l.toInvoice)]))
  const start = (): InvEditForm => { const mine = fromNote(soIds[0]!), ls = (orders[0]?.serverFlow?.lines ?? []).filter(l => l.toInvoice > 0)
    return { dn, qty: Object.fromEntries(ls.filter(l => mine.has(l.lineNo)).map(l => [l.lineNo, String(Math.min(mine.get(l.lineNo)!, l.toInvoice))])), gone: Object.fromEntries(ls.filter(l => !mine.has(l.lineNo)).map(l => [l.lineNo, true])) } }
  const createInvoice = () => soIds.length === 1 ? setInv(true)
    : openDrawer({ kind: 'so-multi', mode: 'invoice', customerId: d.customerId, start: { cust: d.customerId, picked: soIds, dn, qty: Object.fromEntries(open.map(l => [`${l.soId}:${l.soLineNo}`, l.toInvoice])),
        offLines: orders.flatMap(o => (o?.serverFlow?.lines ?? []).filter(l => l.toInvoice > 0 && !fromNote(o!.id).has(l.lineNo)).map(l => `${o!.id}:${l.lineNo}`)) } })
  const link = (r: Ref[] | null, kind: 'so' | 'invoice', testid: string) => r?.length ? <span data-testid={testid}>{r.map((x, i) => <span key={x.id}>{i ? ', ' : ''}<button type="button" className="link" onClick={() => openDrawer({ kind, id: x.id })}>{x.docNo}</button></span>)}</span> : <span className="muted">{t(kind === 'invoice' ? 'Not invoiced yet' : 'Not on an order')}</span>
  return (
    <Drawer wide linesWide aside={docPictures(idx, d.lines)} del={{ type: 'delivery_note', id: d.id }} title={<>{d.docNo}</>} subtitle={<><ProfileLink type="customers" id={d.customerId} /></>}
      head={<ProgressStrip items={[['Date', fmtDate(d.date)], ['Warehouse', d.whName], ['Status', <span key="st" data-testid="dn-status"><StatusBadge status={d.status} /></span>], ['Sales order', link(d.orders, 'so', 'dn-orders')], ['Invoice', link(d.invoices, 'invoice', 'dn-invoices')],
        ...(d.packages?.length ? [['Package', nos(d.packages)] as [string, string]] : []), ...(d.vehicle ? [['Vehicle', d.vehicle] as [string, string]] : []), ['Delivered by', d.postedBy ?? '']]} of={{ type: 'delivery_note', id: d.id }} testid="dn-progress" />}
      footer={<Actions>{mayInvoice && !inv && <Btn perm={['sales', 'create']} variant="primary" icon={<FileText size={16} />} onClick={createInvoice} data-testid="dn-invoice">{t('Create invoice')}</Btn>}<Btn icon={<Eye size={16} />} onClick={print} data-testid="dn-print">Preview / PDF</Btn>
        {/* BR-108 (20 Dec): Email with the delivery note's PDF */}
        <EmailButton testid="dn-email" vars={() => { const c = idx.customers.get(d.customerId); return { party: c?.name ?? '', contact: c?.contact ?? '', docNo: d.docNo, date: fmtDate(d.date), company: idx.data.company.name } }} pdf={() => printedHtml(print)} doc={{ type: 'delivery_note', id: d.id }}
          draft={() => { const c = idx.customers.get(d.customerId); return { to: c?.email ?? '', subject: `Delivery note ${d.docNo}`, attachment: `${docFile(idx.data.company, { no: d.docNo, party: c?.name, type: 'Delivery Note', date: d.date })}.pdf`,
            body: `Dear ${c?.contact || c?.name || 'customer'},\n\nPlease find attached delivery note ${d.docNo} dated ${fmtDate(d.date)} for the goods sent from ${d.whName}.\n\nKind regards,\n${idx.data.company.name}` } }} />
        <DocWhatsApp testid="dn-wa" print={print} doc={() => ({ label: 'Delivery note', no: d.docNo, docId: d.id, date: fmtDate(d.date), customerId: d.customerId })} /></Actions>}>
      <DraftsFrom rows={waiting} />
      {inv && mayInvoice && <SOInvoiceEdit soId={soIds[0]!} start={start()} onDone={() => setInv(false)} />}
      <Section title="Lines" className="lines-lead">
        <div className="dt-scroll"><table className="dt dt-stack" data-testid="dn-lines"><thead><tr><th>{t('Item')}</th><ItemHeads /><th>{t('Sales order')}</th><th className="num">{t('On this note')}</th><th className="num">{t('Ordered')}</th><th className="num">{t('Delivered so far')}</th><th className="num">{t('Left to deliver')}</th></tr></thead>
          <tbody>{d.lines.map((l, i) => <tr key={i}><td className="nm-cell" data-stack-label={t('Item')}><span><b><ItemLink sku={l.sku} /></b> <span className="muted">{l.name}</span></span></td><ItemCols sku={l.sku} desc={l.description} /><td data-stack-label={t('Sales order')}>{l.soNo ?? <span className="muted">{t('Invoice line')}</span>}</td>
            <td className="num" data-stack-label={t('On this note')} data-testid={`dn-qty-${i}`}><span>{fmtQty(Number(l.qty))}<Packs sku={l.sku} qty={Number(l.qty)} /></span><BatchSaid sku={l.sku} batches={l.batches} testid={`dn-batch-${i}`} /></td><td className="num" data-stack-label={t('Ordered')}>{l.ordered == null ? '' : fmtQty(Number(l.ordered))}</td>
            <td className="num" data-stack-label={t('Delivered so far')}>{l.delivered == null ? '' : fmtQty(Number(l.delivered))}</td><td className="num" data-stack-label={t('Left to deliver')} data-testid={`dn-left-${i}`}>{l.remaining == null ? '' : fmtQty(Number(l.remaining))}</td></tr>)}</tbody></table></div>
      </Section>
      {/* the note's stock posting, and the history of the order or invoice it was delivered from (deliveries are recorded there) */}
      <RelatedDocs type="dn" id={d.id} />
      <DocNotes kind="delivery_note" id={d.id} />
      <RecordDetails><Section title="Finance posting"><ServerPostings sourceId={d.id} /></Section>
        {d.orders?.[0] ? <History docId={d.orders[0].id} kind="sales_order" /> : d.invoices?.[0] ? <History docId={d.invoices[0].id} kind="sales_invoice" /> : <History docId={d.id} />}</RecordDetails>
    </Drawer>
  )
}
