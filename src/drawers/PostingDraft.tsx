import { DocNotes } from '../components/DocNotes'
/* BR-104 stage 3 (20 Dec BRD; PROfixs save concept): a posting document saved as a draft.
 * Save on an invoice, delivery note, return, goods receipt, bill, receipt, payment, journal, cheque, stock entry, landed
 * cost, stock count, expense claim or leave request keeps it here; nothing moves in stock or the ledger. This panel opens in place of the form, with the next step:
 * Submit (posts it once, through all the document's checks), Edit (the maker or the Owner, back in the same form) and
 * Delete (the maker or the Owner). The lists show the drafts under a Draft tab, and Home lists the user's own drafts. */
import { Packs } from '../components/Packs'
import { BatchesShown } from '../components/BatchPanel'
import { ProgressStrip, type OwnStep } from './ProgressPanel'
import { useAdvancePick } from './AdvancePick'
import { DraftSalePay } from './SalePay'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { useOnRefresh } from '../lib/useOnRefresh'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Send, Pencil, Trash2, FileClock, Check } from 'lucide-react'
import { useApp, WithBooks, type DrawerSpec } from '../lib/store'
import { asReversed } from '../lib/asReversed'
import type { Data, DocFx } from '../lib/types'
import { t as tx, tf } from '../lib/i18n'
import { Drawer, Modal, Badge, Section } from '../components/ui'
import { Btn, Actions } from './common'
import { Attachments } from '../components/Attachments'
import { RecordDetails } from '../components/RecordDetails'
import { History } from '../components/Approvals'
import { ProcessBox } from '../components/ProcessBox'
import { procOf, type ProcDocType } from '../lib/process'
import { useFindPages } from '../components/PagedRows'
import { currencyCode, fmtAED, fmtDate, fmtQty, round2 } from '../lib/util'
import { countSheet } from '../lib/stock'
import { booksWithoutOnServer, postingDraftOnServer, postingDraftsOnServer, deletePostingDraftOnServer, submitPostingDraftOnServer, type SPostingDraft, type PostingDocType, type BooksWithout, type DraftEdit, type PostingSubmitted } from '../lib/server'
import { draftCopyPerm } from '../lib/copyDoc'
import { frozen } from '../lib/freeze'
import { FrozenBanner } from './PartyRating'
import { FxLine } from './Fx'
import { FxJournalLines } from './JournalLines'
import { inBooks } from '../lib/currency'

/** The open drafts of one or more document types, read again whenever a draft is saved, submitted or deleted. */
export function usePostingDrafts(types: PostingDocType[] | null, mine = false): SPostingDraft[] | null {
  const { server } = useApp()
  const [rows, setRows] = useState<SPostingDraft[] | null>(null)
  const want = types?.join(',') ?? ''
  useEffect(() => {
    if (!server || !types) return
    let live = true
    const load = () => Promise.all(types.length === 1 ? [postingDraftsOnServer({ type: types[0], mine })] : [postingDraftsOnServer({ mine })])
      .then(([r]) => { if (live) setRows(r!.drafts.filter(d => !types.length || types.includes(d.docType))) }).catch(() => { if (live) setRows([]) })
    void load()
    window.addEventListener('profix-drafts', load)
    return () => { live = false; window.removeEventListener('profix-drafts', load) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, want, mine])
  return rows
}

/** The open drafts made from one order, invoice or receipt (22 Dec). */
export function useDraftsFrom(id: string | string[], except?: string): SPostingDraft[] {
  const rows = usePostingDrafts(ALL_TYPES)
  return (rows ?? []).filter(d => d.id !== except && !!d.sourceIds?.some(x => x === id || (Array.isArray(id) && id.includes(x))))
}
const ALL_TYPES: PostingDocType[] = []
/** On that document: its waiting drafts, each opening where it can be submitted. They take the place of the button that made them. */
export function DraftsFrom({ rows }: { rows: SPostingDraft[] }) {
  const { openDrawer } = useApp()
  if (!rows.length) return null
  return <div className="callout" data-testid="drafts-from">
    {rows.map(d => <div key={d.id} className="wh-row drafts-from-row"><span><b>{tf('{type} draft {no}', { type: tx(d.typeLabel), no: d.draftNo })}</b>{d.amount != null ? ` · ${fmtAED(Number(d.amount))}` : ''}{d.createdByName ? ` · ${d.createdByName}` : ''} · <span className="muted">{tx('Not posted yet.')}</span></span>
      <Btn size="sm" onClick={() => openDrawer({ kind: 'posting-draft', id: d.id })} data-testid={`draft-from-${d.docType}`}>{d.approval?.status === 'approved' && d.actions.includes('submit') ? 'Open to post' : d.actions.includes('submit') ? 'Open to submit' : 'Open draft'}</Btn></div>)}
  </div>
}

/** The form a draft of this type is edited in. */
export function draftFormSpec(d: Pick<SPostingDraft, 'docType' | 'id'> & { form?: Record<string, unknown> }): DrawerSpec | null {
  const f = d.form ?? {}
  const of = { draftOf: d.id }
  // saved from a button on its order, invoice or receipt: Edit opens that document again, with what was typed
  if (typeof f.from === 'string' && typeof f.fromId === 'string') return { kind: f.from as 'so' | 'po' | 'grn' | 'invoice', id: f.fromId, ...of }
  switch (d.docType) {
    case 'journal': return { kind: 'journal-new', ...of }
    case 'supplier_payment': return { kind: 'supplier-pay', ...of }
    case 'receipt': return { kind: 'receipt-new', ...of }
    case 'bill': return f.multi ? { kind: 'bill-multi', ...of } : { kind: 'bill-new', ...of }
    case 'invoice': return f.multi ? { kind: 'so-multi', mode: 'invoice', ...of } : { kind: 'invoice-new', ...of }
    case 'delivery': return f.multi ? { kind: 'so-multi', mode: 'deliver', ...of } : { kind: 'dn-new', ...of }
    case 'grn': return f.multi ? { kind: 'grn-multi', ...of } : { kind: 'grn-new', ...of }
    case 'credit_note': return f.multi ? { kind: 'return-multi', side: 'customer', ...of } : typeof f.invoiceId === 'string' ? { kind: 'srn-new', invoiceId: f.invoiceId, ...of } : { kind: 'ret-direct', for: 'srn', ...of }
    case 'purchase_return': return f.multi ? { kind: 'return-multi', side: 'supplier', ...of } : typeof f.poId === 'string' ? { kind: 'prn-new', poId: f.poId, ...of } : { kind: 'ret-direct', for: 'prn', ...of }
    case 'stock_entry': return { kind: 'ste-new', purpose: (f.purpose as 'Material Issue' | 'Material Receipt' | 'Damage') ?? 'Material Issue', ...of }
    case 'pdc': return { kind: 'pdc-new', direction: f.direction === 'out' ? 'out' : 'in', ...of }
    case 'landed_cost': return { kind: 'lcv-new', ...of }
    case 'stock_count': return { kind: 'count-new', ...of }
    case 'expense_claim': return { kind: 'claim-new', ...of }
    case 'leave': return { kind: 'leave-new', ...of }
  }
  return null
}

/** The posted document's own panel, after Submit. */
export function postedSpec(s: Pick<PostingSubmitted, 'view' | 'docId' | 'result'>): DrawerSpec | null {
  const id = s.docId
  if (!id) return null
  // Process Setup asks for approval of returns first: Submit made a return request, not the return
  if (s.result?.returnRequest) return { kind: 'retreq', id }
  switch (s.view) {
    case 'invoice': return { kind: 'invoice', id }
    case 'delivery': return { kind: 'dn', id }
    case 'srn': return { kind: 'srn', id }
    case 'receipt': case 'payment': return { kind: 'payment', id }
    case 'grn': return { kind: 'grn', id }
    case 'bill': return { kind: 'bill', id }
    case 'prn': return { kind: 'prn', id }
    case 'journal': return { kind: 'journal', id: String(s.result?.sourceId ?? id) }
    case 'pdc': return { kind: 'pdc', id }
    case 'ste': return { kind: 'ste', id }
    case 'landed': return { kind: 'lcv', id }
    case 'claim': return { kind: 'claim', id }
  }
  return null
}

/** Who the document is for, in its own words: a count has a warehouse, a claim and a leave request an employee (22 Dec). */
const PARTY_WORDS: Partial<Record<PostingDocType, string>> = { stock_count: 'Warehouse', expense_claim: 'Employee', leave: 'Employee' }
/** A claim or a leave request is sent for a decision when it is submitted; nothing is posted by it yet. */
const STAFF_DOCS: PostingDocType[] = ['expense_claim', 'leave']
/** What Submit did, in the document's own words. */
function submittedWords(d: SPostingDraft, r: PostingSubmitted): string {
  if (!r.submitted && STAFF_DOCS.includes(d.docType)) return tf('{no} sent for approval. {why}.', { no: r.draftNo, why: r.waiting ?? '' })
  if (!r.submitted) return tf('{no} sent for approval. {why}. Nothing is posted yet.', { no: r.draftNo, why: r.waiting ?? '' })
  if (STAFF_DOCS.includes(d.docType)) return tf('{type} {no} submitted from draft {draft}. It now waits for approval.', { type: tx(d.typeLabel), no: r.docNo ?? '', draft: r.draftNo })
  if (d.docType === 'stock_count' && !r.docNo) return tf('Count {draft} submitted: everything counted matches the stock, so there is nothing to post.', { draft: r.draftNo })
  return tf('{type} {no} posted from draft {draft}.', { type: tx(d.typeLabel), no: r.docNo ?? '', draft: r.draftNo }) + goodsToFollow(d, r)
}
/** An invoice posted by someone who does not deliver, or before its goods go out: say that they still have to be delivered. */
function goodsToFollow(d: SPostingDraft, r: PostingSubmitted): string {
  const inv = r.result as { lines?: { stock?: boolean; toDeliver?: string }[]; payFirst?: boolean; outstanding?: string } | null
  if (d.docType !== 'invoice' || !inv?.lines?.some(l => l.stock && Number(l.toDeliver) > 0)) return ''
  return ' ' + (inv.payFirst && Number(inv.outstanding) > 0 ? tf('The goods go out once this invoice is paid: {amt} is still to pay.', { amt: fmtAED(Number(inv.outstanding)) })
    : tx('The goods are still in the warehouse: the warehouse sends the delivery note when they go out.'))
}

/** A count's lines: what was counted, what the system holds now, and the difference Submit would post. */
function CountLines({ payload, system }: { payload: Record<string, unknown>; system: Record<string, number> }) {
  const { idx } = useApp()
  const wh = String(payload.wh ?? '')
  const now = useMemo(() => new Map(countSheet(idx.data, wh).map(s => [s.sku, s.book])), [idx, wh])
  const rows = (payload.counts as { sku: string; qty: string }[]).map(c => { const sys = now.get(c.sku) ?? 0; return { sku: c.sku, lots: lotsOf(c), counted: Number(c.qty), sys, diff: Number(c.qty) - sys, moved: c.sku in system && Math.abs(system[c.sku]! - sys) > 0.0001 } })
  const moved = rows.filter(r => r.moved).map(r => r.sku)
  return <>
    {moved.length > 0 && <div className="callout warn" data-testid="pdraft-count-moved">{tf('Stock of {skus} has moved since this count was saved. Count them again and edit the draft before you submit it, or the movement is undone by the count.', { skus: moved.join(', ') })}</div>}
    <Section title={tx('Lines')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('System')}</th><th className="num">{tx('Counted')}</th><th className="num">{tx('Difference')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.sku} className={r.diff ? 'row-warn' : undefined}><td className="lc-item">{r.sku} · {idx.items.get(r.sku)?.name ?? ''}</td><ItemCols sku={r.sku} /><td className="num" data-label={tx('System')}>{fmtQty(r.sys)}</td><td className="num" data-label={tx('Counted')}>{fmtQty(r.counted)}<BatchesShown sku={r.sku} batches={r.lots} testid={`pdraft-lot-${r.sku}`} /></td><td className="num" data-label={tx('Difference')}>{r.diff > 0 ? '+' : ''}{fmtQty(r.diff)}</td></tr>)}</tbody></table></Section>
  </>
}

const STATUS_WORDS: Record<SPostingDraft['status'], string> = { draft: 'Draft', submitting: 'Submitting', submitted: 'Submitted' }
/** Workflow Studio 1B: where a draft stands with its approval, in one word. */
const APPROVAL_WORDS: Record<string, [string, 'amber' | 'green' | 'red' | 'blue']> = { pending: ['Waiting for approval', 'blue'], approved: ['Approved, to post', 'green'], rejected: ['Rejected', 'red'], sent_back: ['Sent back', 'red'] }
function DraftStatus({ d }: { d: SPostingDraft }) {
  const a = d.status === 'draft' && d.approval ? APPROVAL_WORDS[d.approval.status] : undefined
  if (d.lastError && d.status === 'draft' && d.approval?.status !== 'pending') return <Badge tone="red">{tx('Submit refused')}</Badge>
  if (a) return <Badge tone={a[1]}>{tx(d.approval!.status === 'approved' && STAFF_DOCS.includes(d.docType) ? 'Approved' : a[0])}</Badge>
  return <Badge tone={d.status === 'submitted' ? 'green' : 'amber'}>{tx(STATUS_WORDS[d.status])}</Badge>
}

/** Loads a draft for Edit, then draws its form with it. */
export function DraftLoader({ id, children, amend }: { id: string; children: (d: DraftEdit) => ReactNode; amend?: DraftEdit['amend'] }) {
  const { closeDrawer, toast } = useApp()
  const [d, setD] = useState<DraftEdit | null>(null)
  // 27 Dec: the orders and receipts it was made from, as they stand without it (a receipt or payment settles documents only)
  const [without, setWithout] = useState<BooksWithout | null>(null)
  useEffect(() => {
    let live = true
    postingDraftOnServer(id).then(r => {
      if (!live) return
      // BR-105: the draft a posted document was submitted from, reopened to amend it (the server checks who may)
      if (amend) {
        const edit = { id: r.id, version: r.version, form: r.form ?? {}, payload: r.payload, amend }
        if (amend.type === 'customer_receipt' || amend.type === 'supplier_payment') { setD(edit); return }
        return booksWithoutOnServer(amend).then(b => { if (live) { setWithout(b); setD(edit) } })
      }
      if (!r.actions.includes('edit')) { toast('err', r.status === 'submitted' ? tf('This draft was already submitted as {no}.', { no: r.submittedDocNo ?? '' }) : tx('Only the person who made this draft, or the Owner, can change it.')); closeDrawer(); return }
      setD({ id: r.id, version: r.version, form: r.form ?? {} })
    }).catch(e => { if (live) { toast('err', (e as Error).message); closeDrawer() } })
    return () => { live = false }
  }, [id, closeDrawer, toast, amend])
  // the amended document is reversed when it is saved: its form shows what is then free to pick again
  const reversed = useCallback((books: Data) => d?.amend ? asReversed(books, d.amend, d.payload ?? {}, without) : books, [d, without])
  if (!d) return <Drawer title={tx('Opening the draft…')}><p className="muted">{tx('Opening the draft…')}</p></Drawer>
  return d.amend ? <WithBooks change={reversed} amending={d.amend}>{children(d)}</WithBooks> : <>{children(d)}</>
}

/** The batches a line brings in, so whoever submits the draft can check them against the goods (27 Dec). */
const lotsOf = (l: Record<string, unknown>) => (l.batches ?? l.returnBatches ?? (l.batch ? [l.batch] : [])) as { batchNo?: string; qty?: string | number; expiryDate?: string | null }[]

/** What a draft holds, as its lines: items with quantity and price, or accounts with debit and credit. */
function DraftLines({ payload, path = '', shown }: { payload: Record<string, unknown>; path?: string; shown?: unknown }) {
  const { idx } = useApp()
  const rowsOf = (v: unknown) => (Array.isArray(v) ? v : []) as Record<string, unknown>[]
  // a document made from orders or invoices names their lines by number: found here, so each row says which item it is
  const from = /^\/(purchase-orders|sales-orders|sales-invoices)\/([^/]+)\//.exec(path)
  const sourceOf = (l: Record<string, unknown>): { no: string; line?: { sku: string } } | null => {
    const at = Number(l.poLineNo ?? l.lineNo) - 1
    const id = String(l.poId ?? l.soId ?? l.invoiceId ?? payload.poId ?? payload.soId ?? payload.invoiceId ?? from?.[2] ?? '')
    const x = idx.data.pos.find(p => p.id === id) ?? idx.data.salesOrders.find(o => o.id === id) ?? idx.data.invoices.find(i => i.id === id)
    return x ? { no: x.no, line: x.lines?.[at] } : null
  }
  // several orders (or invoices) on one document: every order's lines, in one table
  const nested = [...rowsOf(payload.orders), ...rowsOf(payload.invoices)].flatMap(o => rowsOf(o.lines).map(l => ({ ...l, poId: o.poId, soId: o.soId, invoiceId: o.invoiceId }) as Record<string, unknown>))
  // everything left on the order, sent without naming its lines: the lines as they were on the screen
  const lines = Array.isArray(shown) ? rowsOf(shown) : Array.isArray(payload.lines) ? rowsOf(payload.lines) : Array.isArray(payload.charges) ? rowsOf(payload.charges) : nested
  const allocs = (Array.isArray(payload.allocations) ? payload.allocations : []) as Record<string, unknown>[]
  // a receipt or payment that settles nothing yet: whoever submits it is told where the money goes
  if (!lines.length && !allocs.length) return path === '/customer-receipts' || path === '/supplier-payments' ? <Section title={tx('Against')} className="doc-lines"><p data-testid="pdraft-on-account">{tx(path === '/customer-receipts' ? 'On account: kept for the customer and set against their invoices later.' : 'On account: kept with the supplier and set against their bills later.')}</p></Section> : null
  const n = (v: unknown) => Number(v ?? 0)
  const fx = payload.fx as { currency?: string; rate?: string | number } | null | undefined
  if (fx?.currency && fx.currency !== currencyCode() && Number(fx.rate) > 0 && lines.some(l => 'account' in l && ('debit' in l || 'credit' in l))) {
    // a journal typed in a foreign currency: what was typed, and what it comes to in the books
    const books = inBooks(lines.map(l => ({ debit: n(l.debit), credit: n(l.credit) })), Number(fx.rate))
    return <Section title={tx('Lines')} className="doc-lines"><FxJournalLines currency={fx.currency} testid="pdraft-lines" lines={lines.map((l, i) => ({ account: String(l.account), ...books[i]!, fxDebit: n(l.debit), fxCredit: n(l.credit), note: String(l.narration ?? '') }))} notes /></Section>
  }
  if (lines.some(l => 'account' in l && ('debit' in l || 'credit' in l))) {
    return <Section title={tx('Lines')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Account')}</th><th>{tx('Narration')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}><td>{String(l.account)} · {idx.data.accounts.find(a => a.code === l.account)?.name ?? ''}</td><td>{String(l.narration ?? '')}</td><td className="num">{n(l.debit) ? fmtAED(n(l.debit)) : ''}</td><td className="num">{n(l.credit) ? fmtAED(n(l.credit)) : ''}</td></tr>)}</tbody></table></Section>
  }
  if (lines.some(l => 'account' in l && 'description' in l && 'amount' in l && 'withVat' in l)) {
    return <Section title={tx('Lines')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Expense')}</th><th>{tx('Account')}</th><th className="num">{tx('Amount')}</th><th className="num">{tx('VAT')}</th></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}><td>{String(l.description)}</td><td>{String(l.account)} · {idx.data.accounts.find(a => a.code === l.account)?.name ?? ''}</td><td className="num">{fmtAED(n(l.amount))}</td><td className="num">{l.withVat ? fmtAED(round2(n(l.amount) * 0.05)) : '—'}</td></tr>)}</tbody></table></Section>
  }
  // landed costs whose charges name their own supplier are shown with them, below (DraftLanded)
  if (lines.some(l => 'label' in l && 'supplierId' in l)) return null
  if (lines.some(l => 'label' in l && 'amount' in l)) {
    return <Section title={tx('Charges')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Charge')}</th><th className="num">{tx('Amount')}</th></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}><td>{String(l.label)}</td><td className="num">{fmtAED(n(l.amount))}</td></tr>)}</tbody></table></Section>
  }
  if (lines.length) {
    const price = (l: Record<string, unknown>) => l.unitPrice ?? l.unitCost ?? l.price
    return <Section title={tx('Lines')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Quantity')}</th><th className="num">{tx('Price')}</th></tr></thead>
      <tbody>{lines.map((l, i) => { const src = l.sku ? null : sourceOf(l); const sku = String(l.sku ?? src?.line?.sku ?? ''); const it = sku ? idx.items.get(sku) : undefined
        const no = l.poLineNo ?? l.lineNo, account = l.account ? idx.data.accounts.find(a => a.code === l.account)?.name : undefined
        return <tr key={i}><td className="lc-item">{sku ? <>{`${sku} · ${it?.name ?? ''}`}{src && <span className="muted small"> {src.no}</span>}</> : l.account ? `${String(l.account)} · ${account ?? ''}` : no != null ? tf('Line {n} of the order', { n: String(no) }) : String(l.description ?? '')}</td>{sku ? <ItemCols sku={sku} desc={String(l.description ?? '') || (src?.line as { desc?: string } | undefined)?.desc} /> : <><td className="lc-brand" /><td className="lc-desc" /></>}<td className="num" data-label={tx('Quantity')}>{fmtQty(n(l.qty))}{it?.uom ? ` ${it.uom}` : ''}{sku && <Packs sku={sku} qty={n(l.qty)} />}<BatchesShown sku={sku} batches={lotsOf(l)} testid={`pdraft-lot-${sku}`} /></td><td className="num" data-label={tx('Price')}>{price(l) != null ? fmtAED(n(price(l))) : ''}</td></tr> })}</tbody></table></Section>
  }
  return <Section title={tx('Against')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-lines"><thead><tr><th>{tx('Document')}</th><th className="num">{tx('Amount')}</th></tr></thead>
    <tbody>{allocs.map((a, i) => { const id = String(a.invoiceId ?? a.billId ?? ''); const no = idx.data.invoices.find(x => x.id === id)?.no ?? idx.data.bills.find(x => x.id === id)?.no ?? id
      return <tr key={i}><td>{no}</td><td className="num">{fmtAED(n(a.amount))}</td></tr> })}</tbody></table></Section>
}

/** The landed costs a goods receipt draft brings with it (26 Dec): seen by whoever submits it, as they were typed. */
function DraftLanded({ landed }: { landed?: unknown }) {
  const { idx } = useApp()
  const l = landed as { allocateBy?: string; charges?: { supplierId?: string; supplierInvoiceNo?: string; label: string; amount: string; vat?: boolean }[] } | undefined
  if (!l?.charges?.length) return null
  return <Section title={tx('Landed costs')} className="doc-lines"><table className="dt line-cards" data-testid="pdraft-landed"><thead><tr><th>{tx('Charge')}</th><th>{tx('Charges billed by')}</th><th>{tx('Their invoice no.')}</th><th>{tx('VAT')}</th><th className="num">{tx('Amount')}</th></tr></thead>
    <tbody>{l.charges.map((c, i) => <tr key={i}><td className="lc-item">{c.label}</td><td className="lc-info" data-label={tx('Charges billed by')}>{idx.suppliers.get(c.supplierId ?? '')?.name ?? '—'}</td><td data-label={tx('Their invoice no.')}>{c.supplierInvoiceNo || '—'}</td><td data-label={tx('VAT')}>{c.vat ? '5%' : tx('None')}</td><td className="num" data-label={tx('Amount')}>{fmtAED(Number(c.amount))}</td></tr>)}</tbody></table>
    <p className="muted small">{tx(l.allocateBy === 'qty' ? 'Spread over the items by quantity.' : 'Spread over the items by value.')}</p></Section>
}

/** The customer's advances a sales invoice draft uses (26 Dec): those typed, and the ones set off by themselves when it is posted.
 *  A draft saved straight from the order has not asked about them: they are read here, and one on account is pointed out. */
function DraftAdvances({ d, mayEdit }: { d: SPostingDraft; mayEdit: boolean }) {
  const { idx } = useApp()
  type Kept = { adv?: { shown?: { docNo: string; amount: number; auto: boolean }[] }; customerId?: string; cust?: string }
  const f = (d.form ?? {}) as Kept & { inv?: Kept; review?: Kept }
  const kept = f.adv ?? f.inv?.adv ?? f.review?.adv
  const orders = (d.sourceIds ?? []).filter(id => idx.data.salesOrders.some(o => o.id === id))
  const customerId = f.customerId ?? f.cust ?? idx.data.salesOrders.find(o => o.id === orders[0])?.customerId ?? ''
  const now = useAdvancePick({ on: d.status === 'draft' && !kept, customerId, soIds: orders, branchId: d.branchId ?? '', date: d.date ?? '', total: Number(d.amount ?? 0) })
  const rows = kept?.shown ?? now.form?.shown ?? []
  const spare = now.rows.filter(r => !rows.some(x => x.docNo === r.docNo))
  const toPay = round2(Number(d.amount ?? 0) - rows.reduce((t, r) => t + r.amount, 0))
  if (!rows.length && !spare.length) return null
  return <Section title={tx('Advances')} className="doc-lines">
    {rows.length > 0 && <><table className="dt line-cards" data-testid="pdraft-advances"><thead><tr><th>{tx('Advance')}</th><th className="num">{tx('Used on this invoice')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.docNo}><td>{r.docNo}{r.auto && <span className="muted small"> · {tx('Set off automatically')}</span>}</td><td className="num">{fmtAED(r.amount)}</td></tr>)}</tbody></table>
      {d.amount != null && <div className="totals"><b>{tx('Left to pay')} {fmtAED(Math.max(0, toPay))}</b></div>}</>}
    {spare.length > 0 && toPay > 0.004 && <p className="small" data-testid="pdraft-adv-spare">{tf(mayEdit ? 'Also held on account: {list}. Click Edit to use it on this invoice.' : 'Also held on account: {list}.', { list: spare.map(r => `${r.docNo} ${fmtAED(Number(r.left))}`).join(', ') })}</p>}
  </Section>
}

/** A draft on the way of a sale or a purchase: from the document it is made from, or one that starts a sale or a purchase itself. A payment or return on nothing has no steps. */
const draftHasSteps = (d: SPostingDraft) => ['invoice', 'delivery', 'grn', 'bill'].includes(d.docType) || ['receipt', 'credit_note', 'supplier_payment', 'purchase_return'].includes(d.docType) && !!d.sourceIds?.length
/** A cheque or an expense claim not submitted yet: the steps it will take. */
const draftSteps = (d: SPostingDraft): OwnStep[] | undefined => {
  const ahead = d.status === 'submitted' ? undefined : d.docType === 'expense_claim' ? ['Submitted', 'Approved', 'Reimbursed'] : d.docType === 'pdc' ? /receive/.test(d.path ?? '') ? ['Received', 'Deposited', 'Cleared'] : ['Issued', 'Paid by bank'] : undefined
  return ahead && [{ label: 'Draft', state: 'current', sub: d.approval?.status === 'pending' ? tx('Waiting for approval') : '' }, ...ahead.map(label => ({ label, state: 'todo' as const }))]
}

/** The foreign currency a draft is in: its own, else that of the order, bill or invoice it is made from (all in one currency). */
function draftFx(data: Data, d: SPostingDraft): DocFx | undefined {
  const own = d.payload?.fx as { currency?: string; rate?: string | number } | null | undefined
  if (own?.currency) return own.currency !== currencyCode() && Number(own.rate) > 0 ? { currency: own.currency, rate: Number(own.rate) } : undefined
  if (!['invoice', 'bill', 'credit_note', 'purchase_return'].includes(d.docType) || !d.sourceIds?.length) return undefined
  const from = d.sourceIds.map(id => data.salesOrders.find(x => x.id === id) ?? data.invoices.find(x => x.id === id) ?? data.pos.find(x => x.id === id) ?? data.bills.find(x => x.id === id)).filter(x => !!x)
  const fx = from[0]?.fx
  return fx && from.every(x => x.fx?.currency === fx.currency && x.fx.rate === fx.rate) ? { currency: fx.currency, rate: fx.rate } : undefined
}

/** A draft kept before its form asked for the batch (27 Dec): the server's refusal says what is missing, this says where to enter it. */
const NO_BATCH = /is tracked by batch|enter the expiry date of batch/

/** A saved draft: what it holds, and Submit, Edit and Delete for whoever may take them. */
export function PostingDraftView({ id }: { id: string }) {
  const { idx, openDrawer, closeDrawer, serverAct, toast, busy } = useApp()
  const [d, setD] = useState<SPostingDraft | null>(null)
  const [ask, setAsk] = useState(false)
  const load = () => postingDraftOnServer(id).then(setD).catch(e => toast('err', (e as Error).message))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [id])
  useOnRefresh(() => void load())
  // decided or taken back here: read again, here and in the lists that show it
  const seen = useRef(idx.data)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (seen.current === idx.data) return; seen.current = idx.data; void load(); window.dispatchEvent(new Event('profix-drafts')) }, [idx.data])
  if (!d) return <Drawer copy={null} title={tx('Draft')}><p className="muted">{tx('Opening the draft…')}</p></Drawer>
  const may = (a: string) => d.actions.includes(a)
  const staff = STAFF_DOCS.includes(d.docType)
  const submit = () => void serverAct(() => submitPostingDraftOnServer(d.id), r => submittedWords(d, r))
    .then(r => { window.dispatchEvent(new Event('profix-drafts')); if (!r || !r.submitted) { void load(); return } const to = postedSpec(r); if (to) openDrawer(to, true); else closeDrawer() })
  const del = () => void serverAct(() => deletePostingDraftOnServer(d.id), r => tf('Draft {no} deleted. Nothing had been posted.', { no: r.draftNo }))
    .then(r => { setAsk(false); if (r) { window.dispatchEvent(new Event('profix-drafts')); closeDrawer() } })
  const edit = () => { const to = draftFormSpec(d); if (to) openDrawer(to, true) }
  const branch = d.branchId ? idx.branches.get(d.branchId)?.name ?? d.branchId : ''
  const status = <DraftStatus d={d} />
  const approved = d.approval?.status === 'approved'
  // 26 Dec: a new invoice or delivery note with no order behind it waits while its customer is frozen for not paying
  const custId = /^\/(sales-invoices|delivery-notes)$/.test(d.path ?? '') && may('submit') ? String(d.payload?.customerId ?? '') : ''
  const stopped = !!custId && frozen(idx.data, custId)
  const fx = d.amount != null ? draftFx(idx.data, d) : undefined
  // a journal's total as it was typed: the debits of its lines, with the VAT the server adds left to the rate
  const jl = d.docType === 'journal' ? (d.payload?.lines ?? []) as { debit?: string; taxCode?: string }[] : []
  const typed = jl.length && !jl.some(l => l.taxCode) ? round2(jl.reduce((s, l) => s + Number(l.debit ?? 0), 0)) : undefined
  return (
    <Drawer wide copy={draftCopyPerm(d)} title={tf('{type} draft {no}', { type: tx(d.typeLabel), no: d.draftNo })} subtitle={<>{status} {d.status === 'draft' && <span className="muted">{tx(staff ? d.approval?.status === 'pending' ? 'It goes on by itself once it is approved.' : 'It is not sent for approval until it is submitted.' : d.approval ? 'Nothing is posted to stock or the books yet.' : 'Nothing is posted to stock or the books until it is submitted.')}</span>}</>}
      edit={may('edit') ? <Btn icon={<Pencil size={15} />} onClick={edit} data-testid="pdraft-edit">Edit</Btn> : undefined}
      remove={may('delete') && <Btn variant="danger" icon={<Trash2 size={15} />} disabled={busy} onClick={() => setAsk(true)} data-testid="pdraft-delete">Delete</Btn>}
      head={<ProgressStrip items={[['Document', tx(d.typeLabel)], !!d.party && [PARTY_WORDS[d.docType] ?? 'Customer or supplier', <span key="p" data-testid="pdraft-party">{d.party}</span>], !!d.date && ['Date', fmtDate(d.date)],
        d.amount != null && ['Amount', <b key="a" data-testid="pdraft-amount">{fmtAED(Number(d.amount))}</b>], !!branch && ['Branch', branch],
        ['Saved by', d.createdByName || '—'], ['Saved on', fmtDate(d.createdAt.slice(0, 10))], !!d.updatedByName && d.updatedAt !== d.createdAt && ['Last changed by', d.updatedByName], ['Age', tf('{n} days', { n: d.ageDays })],
        !!d.submittedDocNo && [staff ? 'Submitted as' : 'Posted as', d.submittedDocNo], !!d.summary && ['Details', d.summary]]} of={draftHasSteps(d) && { type: 'draft', id: d.id }} steps={draftSteps(d)} testid="pdraft-progress" />}
      footer={<Actions>
        {may('submit') && !stopped && <Btn variant="primary" icon={approved ? <Check size={15} /> : <Send size={15} />} disabled={busy} onClick={submit} data-testid="pdraft-submit">{approved && !staff ? 'Post' : 'Submit'}</Btn>}
      </Actions>}>
      <div data-testid="pdraft-view" data-status={d.status} data-no={d.draftNo}>
        {d.status === 'draft' && <ProcessBox docType={d.docType as ProcDocType} id={d.id} no={d.draftNo} {...procOf(d)} />}
        <FrozenBanner id={custId || undefined} />
        {d.lastError && d.status === 'draft' && <div className="callout warn" data-testid="pdraft-error"><b>{tx('The last Submit was refused:')}</b> {d.lastError}{may('edit') && NO_BATCH.test(d.lastError) && <div data-testid="pdraft-batch-hint">{tx('Click Edit to enter the batch with the button under the quantity, then save and submit again.')}</div>}</div>}
        {!!d.toCheck && <div className="callout warn" data-testid="pdraft-to-check">{d.toCheck === 1 ? tx('1 point read from the bill is still to check. Click Edit, check it and save. Submit then appears.') : tf('{n} points read from the bill are still to check. Click Edit, check them and save. Submit then appears.', { n: d.toCheck })}</div>}
        {d.docType === 'stock_count' && Array.isArray(d.payload?.counts) && <CountLines payload={d.payload} system={(d.form?.system ?? {}) as Record<string, number>} />}
        {fx && <FxLine fx={fx} total={Number(d.amount)} own={typed} what={d.docType === 'journal' ? 'journal' : 'document'} />}
        {d.payload && <DraftLines payload={d.payload} path={d.path} shown={d.form?.shown} />}
        {d.docType === 'invoice' && <DraftAdvances d={d} mayEdit={may('edit')} />}
        {d.docType === 'invoice' && <DraftSalePay payload={d.payload} />}
        {d.docType === 'grn' && <DraftLanded landed={d.payload?.landed} />}
        {d.docType === 'landed_cost' && ((d.payload?.charges ?? []) as object[]).some(c => 'supplierId' in c) && <DraftLanded landed={d.payload} />}
        {/* a claim and a leave request hold no files of their own to carry them to, so none are asked for on the draft */}
        {!staff && <Attachments docType="posting_draft" docId={d.id} canAdd={may('edit')} />}
        {/* the same last section as every saved document: nothing is posted yet, so only who saved and changed it */}
        <DocNotes kind="posting_draft" id={d.id} />
        <RecordDetails ledger={false}><History docId={d.id} kind="posting_draft" /></RecordDetails>
      </div>
      {ask && <Modal ask title={tf('Delete draft {no}?', { no: d.draftNo })} onClose={() => setAsk(false)} testid="pdraft-delete-ask"
        actions={<><Btn onClick={() => setAsk(false)}>Keep it</Btn><Btn variant="danger" onClick={del} disabled={busy} data-testid="pdraft-delete-yes">Delete draft</Btn></>}>
        <p>{tx('The draft goes. Nothing was posted from it, so there is nothing to reverse.')}</p>
      </Modal>}
    </Drawer>
  )
}

/** What the search of the drafts looks at: all that the row shows. */
const draftText = (d: SPostingDraft) => { const a = d.status === 'draft' && d.approval ? APPROVAL_WORDS[d.approval.status]?.[0] : d.lastError ? 'Submit refused' : STATUS_WORDS[d.status]
  return [d.draftNo, d.date ?? '', d.date ? fmtDate(d.date) : '', d.party, d.summary, d.createdByName, tx(d.typeLabel), a ? `${a} ${tx(a)}` : '', ...(d.amount == null ? [] : [fmtAED(Number(d.amount)), Number(d.amount).toFixed(2)])].join(' ') }

/** The Draft tab of a posting list: the open drafts of its document type. */
export function PostingDraftTable({ rows }: { rows: SPostingDraft[] | null }) {
  const { openDrawer } = useApp()
  const list = useFindPages(rows ?? [], draftText, 'Drafts', 'pdraft')
  if (!rows) return <p className="muted" style={{ padding: 14 }}>{tx('Loading drafts…')}</p>
  const party = tx(rows.length && rows.every(d => PARTY_WORDS[d.docType] === PARTY_WORDS[rows[0]!.docType]) ? PARTY_WORDS[rows[0]!.docType] ?? 'Customer or supplier' : 'For')
  if (!rows.length) return <p className="muted" style={{ padding: 14 }} data-testid="pdraft-none">{tx('No drafts. Save keeps a document here until it is submitted.')}</p>
  return (<>
    {list.box}{list.none}
    {!list.none && <table className="dt line-cards" data-testid="pdraft-table"><thead><tr><th>{tx('Draft')}</th><th>{tx('Date')}</th><th>{party}</th><th>{tx('Details')}</th><th className="num">{tx('Amount')}</th><th>{tx('Saved by')}</th><th>{tx('Age')}</th><th>{tx('Status')}</th></tr></thead>
      <tbody>{list.rows.map(d => <tr key={d.id} className="clickable" onClick={() => openDrawer({ kind: 'posting-draft', id: d.id })} data-testid={`pdraft-row-${d.draftNo}`}>
        <td data-label={tx('Draft')}><button type="button" className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'posting-draft', id: d.id }) }}><b>{d.draftNo}</b></button></td>
        <td data-label={tx('Date')}>{d.date ? fmtDate(d.date) : ''}</td><td data-label={party}>{d.party}</td><td data-label={tx('Details')}>{d.summary}</td>
        <td className="num" data-label={tx('Amount')}>{d.amount != null ? fmtAED(Number(d.amount)) : ''}</td><td data-label={tx('Saved by')}>{d.createdByName}</td>
        <td data-label={tx('Age')}>{d.ageDays > 30 ? <Badge tone="red">{tf('{n} days', { n: d.ageDays })}</Badge> : tf('{n} days', { n: d.ageDays })}</td>
        <td data-label={tx('Status')}><DraftStatus d={d} /></td>
      </tr>)}</tbody></table>}
    {list.pager}</>
  )
}

/** Home: the signed-in person's own drafts of posting documents, oldest first flagged after 30 days. */
export function MyPostingDrafts() {
  const { openDrawer, server } = useApp()
  const rows = usePostingDrafts(server ? [] as PostingDocType[] : null, true)
  // all types: an empty list of types asks for every type (filtered below)
  if (!server || !rows || !rows.length) return null
  const old = rows.filter(d => d.ageDays > 30).length
  // sent and waiting for someone else: not one of those still to submit
  const waits = rows.filter(d => d.approval?.status === 'pending').length
  return (
    <div className="callout" style={{ margin: '12px 0' }} data-testid="home-my-drafts">
      <b><FileClock size={15} aria-hidden /> {tf('My drafts: {n} not yet submitted', { n: rows.length - waits })}</b>{waits > 0 && <> <Badge tone="blue">{tf('{n} waiting for approval', { n: waits })}</Badge></>}{old > 0 && <> <Badge tone="red">{tf('{n} older than 30 days', { n: old })}</Badge></>}
      <ul className="small" style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
        {rows.slice(0, 5).map(d => <li key={d.id}>
          <button type="button" className="link" onClick={() => openDrawer({ kind: 'posting-draft', id: d.id })} data-testid={`home-draft-${d.draftNo}`}><b>{d.draftNo}</b></button>
          {' · '}{tx(d.typeLabel)}{d.party ? ` · ${d.party}` : ''}{d.amount != null ? ` · ${fmtAED(Number(d.amount))}` : ''}{` · ${tf('{n} days', { n: d.ageDays })}`}{d.approval && d.approval.status in APPROVAL_WORDS ? ` · ${tx(APPROVAL_WORDS[d.approval.status]![0])}` : d.lastError ? ` · ${tx('Submit refused')}` : ''}
        </li>)}
      </ul>
    </div>
  )
}

/**
 * The Draft tab of a list page that draws its own tabs (BR-104 stage 3): the tab button, with its count, to put in the page's
 * tab bar, and the drafts table to show in place of the list while it is on. The page's own tabs call off() when pressed.
 */
export function useDraftTab(types: PostingDocType[]) {
  const { server } = useApp()
  const rows = usePostingDrafts(server ? types : null)
  const [on, setOn] = useState(false)
  const n = rows?.length ?? 0
  const tab = server ? <button key="__draft" role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => setOn(true)} title={tf('{n} drafts', { n })} data-testid="tab-draft">{tx('Draft')}<span className="tab-count" aria-hidden="true" data-testid="tab-count-Draft">{rows ? n : '…'}</span></button> : null
  const table = <div className="card table-card" data-testid="list-drafts"><PostingDraftTable rows={rows} /></div>
  // a page with no tabs of its own: All and Draft
  const bar = server ? <div className="toolbar slim" data-testid="draft-tabbar"><div className="seg" role="tablist">
    <button role="tab" aria-selected={!on} className={on ? '' : 'on'} onClick={() => setOn(false)} data-testid="tab-all">{tx('All')}</button>{tab}</div></div> : null
  return { on: server && on, off: () => setOn(false), show: () => setOn(true), tab, table, bar, count: rows ? n : '…' }
}
