import { docPictures } from '../components/ItemPicture'
import { DocNotes } from '../components/DocNotes'
import { RelatedDocs } from './Related'
import { BranchField, firstStore, OwnerField, useBranchName, useMeAsOwner, type BranchPick } from '../components/CrmFields'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { t as tx, tf, tStatus, tAttr } from '../lib/i18n'
import { customerStage, stageNote, stagesOf } from '../lib/partyStage'
import { quoteSalesman } from '../lib/salesmanShown'
import { salesmanForCustomer, salesmanName } from '../lib/trade'
import { CurrencyPicker, FxLine, FxTotal, fxKept, fxPick, pickRate, type FxPick } from './Fx'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { useState } from 'react'
import { VAT_LABEL } from '../lib/server'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { FileText, Send, X, CheckCircle2, MessageSquareText, CopyPlus, Pencil, Truck, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { deliversAlone } from '../lib/docOrder'
import { RoundOff, RoundOffShown, TotalDiscount, roundShown, typed } from '../components/Adjust'
import { serverPreview, convertQuoteOnServer, lostQuoteOnServer, submitQuoteOnServer, updateQuoteOnServer, markQuoteSentOnServer, quotationOnServer, enquiryOnServer, updateEnquiryOnServer, draftSaved, submitEnquiryOnServer, loseEnquiryOnServer, quoteEnquiryOnServer } from '../lib/server'
import { isLastSold } from '../lib/lastPrices'
import { createEnquiry, quoteEnquiry, loseEnquiry, acceptQuote, declineQuote, reviseQuote, canReviseQuote, quoteExpired, docValue, VAT_RATE, customerDiscount, priceFor, customerPriceOn } from '../lib/engine'
import { printEnquiry, printQuote } from '../lib/salesPrint'
import { printedHtml } from '../lib/printDoc'
import { ENQUIRY_SOURCES, type EnquirySource, type Quotation } from '../lib/types'
import { Drawer, Field, Section, StatusBadge, Modal, Badge } from '../components/ui'
import { ProcessBox } from '../components/ProcessBox'
import { Btn, LineEditor, Actions, SaveNeeds, type EditLine, lineUnit, QtyShown, lineDesc } from './common'
import { lineInclVat, lineVatOf, rateOf, saleTaxDefault, taxChoices, taxNameOf, useTaxCodes } from '../lib/taxCodes'
import { daysBetween, expiryProblem, quoteApproval } from '../lib/quoteStatus'
import { PriceHistoryButton } from '../components/PriceHistory'
import { PartyBlock, PartyBalance } from './Docs'
import { PartyDetails } from './PartyDetails'
import { SalesChain, type Facts } from './Chain'
import { ApprovalBox, History } from '../components/Approvals'
import { InlineNumber } from '../components/TableBits'
import { audit, quoteChecks, sendQuote, setQuotePrice, rulesOf } from '../lib/approvals'
import type { Data, LineUnit } from '../lib/types'
const rulesMin = (d: Data) => rulesOf(d).minMarginPct / 100
import { addDays, fmtAED, fmtDate, fmtQty, today, currencyCode } from '../lib/util'
import { allowedCurrencies } from '../lib/currency'
import { fail } from '../lib/engine'
import { WhatsAppButton } from '../components/WhatsApp'
import { EmailButton } from '../components/EmailDoc'
import { draftForQuote } from '../lib/whatsapp'
import { round2 } from '../lib/util'
import { RecordDetails } from '../components/RecordDetails'
import { frozen } from '../lib/freeze'
import { FrozenBanner } from './PartyRating'
import { docFile } from '../lib/fileName'

export const quoteStatus = (q: Quotation) => (quoteExpired(q) ? 'Expired' : q.status)
/** Client list 23 Dec (QT-01): Pending Approval, Approved, Rejected or Expired (lib/quoteStatus.ts). */
export const quoteApprovalOf = (q: Quotation) => quoteApproval(q, quoteExpired(q))
/** A quotation's VAT and total: from the server line by line (its own tax codes), else at the standard rate. */
export const quoteVat = (q: Pick<Quotation, 'lines' | 'vat'>) => q.vat ?? round2(docValue(q.lines) * VAT_RATE)

function Lines({ lines, vat, discount, roundOff }: { vat?: number; /** server, 26 Dec: the whole quotation's */ discount?: number; roundOff?: number; lines: ({ sku: string; qty: number; price: number; tax?: string; lineNet?: number; lineVat?: number } & LineUnit)[] }) {
  const { idx } = useApp()
  const net = docValue(lines)
  // client answer 15 Dec (4.2): the tax code quoted on each line (server quotations)
  const codes = useTaxCodes()
  const withTax = lines.some(l => l.tax)
  return <>
    <table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Line total')}</th>{withTax && <th>{tx('Tax code')}</th>}<th className="num">{tx('Amount incl. VAT')}</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.sku}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td>{withTax && <td data-testid={`quote-tax-${l.sku}`}>{taxNameOf(codes, l.tax)}</td>}<td className="num" data-testid={`line-incl-${l.sku}`}>{fmtAED(l.lineVat != null ? round2((l.lineNet ?? l.qty * l.price) + l.lineVat) : lineInclVat(l.qty * l.price, rateOf(codes, l.tax)))}</td></tr>)}</tbody></table>
    <div className="totals">{discount ? <><span>{tx('Before discount')} {fmtAED(net + discount)}</span><span data-testid="quote-view-discount">{tx('Total discount')} −{fmtAED(discount)}</span></> : null}<span>{tx('Net')} {fmtAED(net)}</span><span>{vat != null ? tx('VAT') : VAT_LABEL} {fmtAED(vat ?? net * VAT_RATE)}</span><RoundOffShown value={roundOff} testid="quote-view-round-off" /><b>{tx('Total')} {fmtAED(net + (vat ?? net * VAT_RATE) + (roundOff ?? 0))}</b></div>
  </>
}

/**
 * The sale from enquiry to payment, as one line of steps on each of its documents (UAT 8 Dec: "enquiry to invoice stages
 * not clear"). UAT 11 Dec: the same five steps on the quotation, the sales order and the invoice (Quotation, Order,
 * Delivery, Invoice, Payment), drawn by the shared SalesChain; the enquiry a quotation came from shows under its step.
 */
export function SalesJourney({ enquiryId, quoteId, soId, invoiceId, here, facts }: { facts?: Facts; enquiryId?: string; quoteId?: string; soId?: string; invoiceId?: string; here: 'enquiry' | 'quote' | 'so' | 'invoice' }) {
  return <SalesChain facts={facts} enquiryId={enquiryId} quoteId={quoteId} soId={soId} invoiceId={invoiceId} here={here} testid={here === 'enquiry' ? 'enq-steps' : here === 'quote' ? 'quote-steps' : here === 'so' ? 'so-steps' : 'inv-steps'} />
}
function FlowSteps({ enquiryId, quoteId, soId, here, facts }: { facts: Facts; enquiryId?: string; quoteId?: string; soId?: string; here: 'enquiry' | 'quote' }) {
  return <SalesJourney enquiryId={enquiryId} quoteId={quoteId} soId={soId} here={here} facts={facts} />
}

export function EnquiryView({ id }: { id: string }) {
  const branchName = useBranchName()
  const { idx, act, openDrawer, busy, user, server, serverAct, can } = useApp()
  const e = idx.data.enquiries.find(x => x.id === id)
  const [reason, setReason] = useState('')
  if (!e) return <Drawer title="Enquiry not found"><p>This enquiry no longer exists.</p></Drawer>
  const q = idx.data.quotations.find(x => x.id === e.quoteId)
  const quote = () => {
    // the quotation opens as a copy of the enquiry to change before it is issued (9 Dec)
    if (server) return openDrawer({ kind: 'quote-new', fromEnquiry: e.id })
    if (server) return void serverAct(() => quoteEnquiryOnServer({ id: e.id, customerId: e.customerId, branchId: idx.whs.get(e.wh)?.branchId ?? idx.data.branches[0]?.id ?? '', ...(idx.whs.get(e.wh) ? { wh: e.wh } : {}), lines: e.lines }),
      r => `Quotation ${r.docNo} issued from ${e.no}, valid until ${fmtDate(String(r.validUntil).slice(0, 10))}.`).then(r => { if (r) openDrawer({ kind: 'quote', id: r.id }, true) })
    let qid = ''; if (act(d => { const q = quoteEnquiry(d, e.id, { draft: true, by: user.id }); qid = q.id; audit(d, user.id, q.id, q.no, 'Created from ' + e.no); audit(d, user.id, e.id, e.no, 'Quotation prepared', q.no) }, `Draft quotation prepared from ${e.no}. Check the prices, then send it.`)) openDrawer({ kind: 'quote', id: qid }, true) }
  return (
    <Drawer wide del={{ type: 'enquiry', id: e.id }} edit={server && (e.status === 'Draft' || (e.status === 'Open' && !e.quoteId)) && <Btn perm={['sales', 'create']} icon={<Pencil size={15} />} disabled={busy} onClick={() => openDrawer({ kind: 'enquiry-edit', id: e.id })} data-testid="enq-edit">Edit</Btn>} top={<Btn icon={<Eye size={16} />} onClick={() => printEnquiry(idx.data, e)} data-testid="enq-print">Preview / PDF</Btn>} title={<>{e.no} <StatusBadge status={e.status} /></>} subtitle={<>{e.subject} · <ProfileLink type="customers" id={e.customerId} /></>}
      head={<FlowSteps enquiryId={e.id} here="enquiry" facts={[['Received', fmtDate(e.date)], ['Source', tx(e.source)], ['Owner', e.owner], server && ['Branch', branchName(e.branchId)], ['Ship from', idx.whs.get(e.wh)?.name],
        !!e.campaignId && ['From campaign', (idx.data.campaigns ?? []).find(c => c.id === e.campaignId)?.name], !!e.lostReason && ['Lost reason', e.lostReason]]} />}
      aside={<><PartyBlock title="Customer" id={e.customerId} type="customers" />{docPictures(idx, e.lines)}</>}
      footer={<Actions>
        {/* BRD 20 Dec (BR-104, BR-105): a draft is changed and submitted; an open enquiry not yet quoted can still be changed */}
        {server && e.status === 'Draft' && <Btn perm={['sales', 'create']} variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => void serverAct(() => submitEnquiryOnServer(e.id), `Enquiry ${e.no} submitted. It is open, ready to quote.`)} data-testid="enq-submit">Submit</Btn>}
        {e.status === 'Open' && <Btn perm={['sales', 'create']} variant="primary" icon={<FileText size={16} />} disabled={busy} onClick={quote} data-testid="enq-quote">Prepare quotation</Btn>}
        {e.status === 'Open' && <><input className="inline-reason" value={reason} onChange={ev => setReason(ev.target.value)} placeholder={tx('Reason, e.g. bought elsewhere')} aria-label={tx('Lost reason')} />
          <Btn perm={['sales', 'create']} variant="ghost" icon={<X size={15} />} onClick={() => server ? void serverAct(() => loseEnquiryOnServer(e.id, reason), `${e.no} closed as lost.`) : act(d => { loseEnquiry(d, e.id, reason); audit(d, user.id, e.id, e.no, 'Closed as lost', reason) }, `${e.no} closed as lost.`)} data-testid="enq-lost">Mark lost</Btn></>}
        {q && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'quote', id: q.id })}>{tf('Open quotation {no}', { no: q.no })}</Btn>}
      </Actions>}>
      <Section title="Requested items (list prices)"><Lines lines={e.lines} /></Section>
      {/* BRD v1.3, BR-79: the documents dropbox on the enquiry too (the customer's request, drawings, an LPO) */}
      <Attachments docType="enquiry" docId={e.id} canAdd={can('sales', 'create')} />
      <RelatedDocs type="enquiry" id={e.id} />
      <DocNotes kind="enquiry" id={e.id} />
      <RecordDetails ledger={false}><History docId={e.id} kind="enquiry" /></RecordDetails>
    </Drawer>
  )
}

export function EnquiryNew({ customerId, editId, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; customerId?: string; editId?: string } = {}) {
  const { idx, act, openDrawer, prefs, user, server, serverAct } = useApp()
  // BRD 20 Dec (BR-105): the same form changes a draft or open enquiry (server); the customer stays
  const editing = editId ? idx.data.enquiries.find(x => x.id === editId) : undefined
  // an entry the copy could not take (undefined) stays as on a new enquiry
  const { lines: copied, ...rest } = (start ?? {}) as Partial<{ customerId: string; source: EnquirySource; subject: string; wh: string; lines: EditLine[] }>, cf = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as typeof rest
  const owners = [...new Set(idx.data.enquiries.map(x => x.owner))].sort(), me = useMeAsOwner()
  const [f, setF] = useState<{ customerId: string; source: EnquirySource; subject: string; owner: string; ownerId?: string; branchId?: BranchPick; wh: string; campaignId?: string }>(editing ? { ownerId: editing.ownerId, branchId: editing.branchId ?? null, campaignId: editing.campaignId, customerId: editing.customerId, source: editing.source, subject: editing.subject, owner: editing.owner, wh: editing.wh } : { customerId: customerId ?? '', source: 'Phone' as EnquirySource, subject: '', ...(server ? me : { owner: owners.includes(user.name.split(' ')[0]) ? user.name.split(' ')[0] : owners[0] ?? '' }), wh: firstStore(idx.data.warehouses, prefs.warehouse), ...cf })
  const [lines, setLines] = useState<EditLine[]>(() => copied ?? (editing?.lines ?? []).map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...lineUnit(l) })))
  const [first] = useState(() => JSON.stringify([f, lines]))
  // BR-79: files chosen while the enquiry is entered go up when it is saved
  const att = usePendingFiles()
  const save = (draft = false) => {
    const body = { customerId: f.customerId, source: f.source, subject: f.subject, owner: f.owner, ownerId: f.ownerId, branchId: f.branchId, wh: f.wh, campaignId: f.campaignId, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })) }
    if (server && editing) return void serverAct(() => updateEnquiryOnServer(editing.id, body), `${editing.no} changed.`).then(r => { if (r) openDrawer({ kind: 'enquiry', id: editing.id }, true) })
    if (server) return void serverAct(() => enquiryOnServer({ ...body, draft }), r => draft ? draftSaved(r, `Enquiry ${r.docNo}`, `Enquiry ${r.docNo} saved as a draft. Submit it when it is ready.`, `Enquiry ${r.docNo} saved and submitted. It is open, ready to quote.`) : `Enquiry ${r.docNo} recorded.`)
      .then(async r => { if (r) { await att.uploadTo('enquiry', r.id); openDrawer({ kind: 'enquiry', id: r.id }, true) } })
    let id = ''; if (act(d => { const e = createEnquiry(d, { customerId: f.customerId, source: f.source, subject: f.subject, owner: f.owner, wh: f.wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })) }); if (f.campaignId) e.campaignId = f.campaignId; id = e.id; audit(d, user.id, e.id, e.no, 'Recorded', `via ${e.source}`) }, 'Enquiry recorded.')) openDrawer({ kind: 'enquiry', id }, true) }
  // UAT 28 Dec: on the server an enquiry may be taken down before its items are known, so only the customer and the need are asked
  const needs = [!f.customerId && 'a customer', !f.subject.trim() && 'what they need', !server && !lines.some(l => l.sku && l.qty > 0) && 'an item line'], gap = needs.some(Boolean)
  return (
    <Drawer wide cancel={!!editing} dirty={!!editing && JSON.stringify([f, lines]) !== first} title={editing ? tf('Change enquiry {no}', { no: editing.no }) : 'New enquiry'} subtitle={editing ? tx('Change what the customer asked for. The customer stays the same.') : 'Record what the customer asked for. Prepare the quotation from it in one click.'}
      footer={<Actions><SaveNeeds needs={needs} />{editing ? <Btn perm={['sales', 'create']} variant="primary" disabled={gap} onClick={() => save()} data-testid="enq-save-changes">Save changes</Btn>
        : <Btn perm={['sales', 'create']} variant="primary" disabled={gap} onClick={() => save(server)} data-testid="enq-save" title={server ? tx('Saves the enquiry as a draft. Submit it from the enquiry when it is ready.') : undefined}>{server ? 'Save' : 'Save enquiry'}</Btn>}</Actions>}>
      <div className="form-grid">
        <Field label="Customer or lead"><MasterSelect kind="customer" disabled={!!editing} value={f.customerId} onChange={v => setF({ ...f, customerId: v })} testid="enq-customer"><option value="">{tx('Choose…')}</option>{(() => { const st = stagesOf(idx.data); return idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}{stageNote(st.get(c.id) ?? customerStage(c), tStatus)}</option>) })()}</MasterSelect>{f.customerId && <PartyBalance type="customers" id={f.customerId} />}</Field>
        {f.customerId && <div className="wide"><FrozenBanner id={f.customerId} quote /></div>}
        <Field label="Received via"><select value={f.source} onChange={e => setF({ ...f, source: e.target.value as EnquirySource })}>{ENQUIRY_SOURCES.map(s => <option key={s}>{s}</option>)}</select></Field>
        <Field label="What do they need?" wide><input value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} placeholder={tAttr('e.g. LED panels for a new office floor')} data-testid="enq-subject" /></Field>
        {(idx.data.campaigns ?? []).some(c => c.start <= today()) && <Field label="From campaign"><select value={f.campaignId ?? ''} onChange={e => setF({ ...f, campaignId: e.target.value || undefined })} data-testid="enq-campaign"><option value="">{tx('None')}</option>{(idx.data.campaigns ?? []).filter(c => c.start <= today()).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <OwnerField value={f} onChange={o => setF(x => ({ ...x, owner: o.owner, ownerId: o.ownerId }))} testid="enq-owner" />
        <BranchField value={f.branchId} onChange={v => setF(x => ({ ...x, branchId: v }))} testid="enq-branch" />
        <Field label="Ship from"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })}>{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
      </div>
      <LineEditor wh={f.wh} side="sell" lines={lines} onChange={setLines} amountLabel="Unit price" defaultAmount={(i, u) => priceFor(idx.data, f.customerId, i.sku, undefined, u)} priceOf={{ customerId: f.customerId }} />
      {att.picker}
    </Drawer>
  )
}

/** New quotation: start from an open enquiry, or quote straight away (an enquiry is recorded behind it so the sales funnel stays whole). */
/** Live net, VAT and total while a quotation is being made, as on the new purchase order form (review 11 Dec, batch 6).
 *  A line discount, where one is set, comes off the line first. */
function QuoteTotals({ lines, rate, adjust }: { /** server, 26 Dec: the discount on the whole quotation and the round-off, typed here */ adjust?: { disc: string; setDisc: (v: string) => void; ro: string; setRo: (v: string) => void; fx?: { currency: string; rate: number } }; lines: { sku: string; qty: number; amount?: number; price?: number; disc?: number; tax?: string }[]
  /** client list 23 Dec (QT-04): each line's own VAT rate, so the total is the sum of the lines' amounts with VAT */ rate?: (l: { sku: string; tax?: string }) => number | undefined }) {
  const netOf = (l: (typeof lines)[number]) => l.qty * (l.amount ?? l.price ?? 0) * (1 - (l.disc ?? 0) / 100)
  const net = round2(lines.reduce((s, l) => s + netOf(l), 0))
  const vat = rate ? round2(lines.reduce((s, l) => s + lineVatOf(netOf(l), rate(l)), 0)) : net * VAT_RATE
  const own = !!rate && lines.some(l => (rate(l) ?? VAT_RATE) !== VAT_RATE)
  if (adjust) {
    const p = serverPreview(lines.map(l => ({ sku: l.sku, qty: l.qty, list: l.amount ?? l.price ?? 0, disc: l.disc, rate: rate?.(l) })), typed(adjust.disc), VAT_RATE), ro = typed(adjust.ro)
    return <div className="paper-totals totals so-totals bill-totals" data-testid="qn-totals">
      <TotalDiscount value={adjust.disc} onChange={adjust.setDisc} base={net} testid="qn-discount" />
      <div className="pt-row"><span>{tx('Net')}</span><span>{fmtAED(p.net)}</span></div>
      <div className="pt-row"><span>{own ? tx('VAT') : VAT_LABEL}</span><span>{fmtAED(p.vat)}</span></div>
      <RoundOff value={adjust.ro} onChange={adjust.setRo} before={round2(p.net + p.vat)} testid="qn-round-off" rate={adjust.fx?.rate} currency={adjust.fx?.currency} />
      <div className="pt-row pt-grand"><span>{tx('Total')}</span><b data-testid="qn-total">{fmtAED(round2(p.net + p.vat + ro))}</b></div>
      {adjust.fx && <div className="pt-row"><FxTotal fx={{ currency: adjust.fx.currency, rate: String(adjust.fx.rate) } as FxPick} aed={round2(p.net + p.vat + ro)} label={`Quotation total in ${adjust.fx.currency}`} testid="qn-fx-total" /></div>}
    </div>
  }
  return <div className="totals" data-testid="qn-totals"><span>{tx('Net')} {fmtAED(net)}</span><span>{own ? tx('VAT') : VAT_LABEL} {fmtAED(vat)}</span><b>{tx('Total')} {fmtAED(net + vat)}</b></div>
}

export function QuoteNew({ fromEnquiry, customerId, items, editId, reviseId, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; fromEnquiry?: string; customerId?: string; /** what a suggestion starts it with */ items?: { sku: string; qty: number }[]; editId?: string; /** a new version of this quotation (server) */ reviseId?: string } = {}) {
  const { idx, act, openDrawer, prefs, user, server, serverAct } = useApp()
  // BRD 20 Dec (BR-105): the same form changes a saved quotation (server): its lines, prices and store; the customer stays
  const editing = editId ? idx.data.quotations.find(x => x.id === editId) : undefined
  // CRM stage 1: a new version starts as a copy of the last one, dated today; saving it closes the old one
  const revising = reviseId ? idx.data.quotations.find(x => x.id === reviseId) : undefined, from = editing ?? revising
  const cf = (start ?? {}) as Partial<{ customerId: string; wh: string; lines: EditLine[]; discount: string; roundOff: string; fxp: FxPick }>
  const att = usePendingFiles()
  // open enquiries can be quoted from here too, on the server as well (UAT 8 Dec); there a quotation still starts direct
  const open = [...idx.data.enquiries].reverse().filter(e => e.status === 'Open' && !e.quoteId)
  const [mode, setMode] = useState<'enquiry' | 'direct'>(!from && !start && (fromEnquiry || (open.length && !server && !customerId)) ? 'enquiry' : 'direct')
  // owner 28 Dec: on the server the customer comes first, then only their enquiries are listed
  const [enq, setEnqState] = useState(fromEnquiry ?? (server ? '' : open[0]?.id ?? ''))
  // on the server the enquiry's lines are a starting point (9 Dec): change quantities and prices, add items or remove
  // lines before the quotation is issued; the enquiry itself stays as it was
  // each line starts at the customer's standing discount, as a new line does; not one at their own fixed price (22 Dec)
  const seed = (id: string): EditLine[] => {
    const e = open.find(x => x.id === id), disc = customerDiscount(idx.data, e?.customerId)
    return (e?.lines ?? []).map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...(disc && !customerPriceOn(idx.data, e?.customerId, l.sku, undefined, l.uom) && !isLastSold(idx.data, e?.customerId, idx.items.get(l.sku), l.price, l.uom) ? { disc } : {}), ...(l.uom ? { uom: l.uom } : {}), ...lineDesc(l) }))
  }
  const [elines, setElines] = useState<EditLine[]>(() => seed(enq))
  const setEnq = (id: string) => { setEnqState(id); setElines(seed(id)) }
  const [f, setF] = useState({ customerId: from?.customerId ?? cf.customerId ?? customerId ?? open.find(e => e.id === fromEnquiry)?.customerId ?? '', source: 'Email' as EnquirySource, wh: from?.wh || cf.wh || (firstStore(idx.data.warehouses, prefs.warehouse)) })
  const [lines, setLines] = useState<EditLine[]>(() => cf.lines ? cf.lines : !from && items && customerId ? items.filter(i => idx.items.get(i.sku)).map(i => { const disc = customerDiscount(idx.data, customerId); return { sku: i.sku, qty: i.qty, amount: priceFor(idx.data, customerId, i.sku), ...(disc && !customerPriceOn(idx.data, customerId, i.sku) ? { disc } : {}) } }) : (from?.lines ?? []).map(l => { const x = l as typeof l & { list?: number; disc?: number }; return { sku: l.sku, qty: l.qty, amount: x.list ?? l.price, ...(x.disc ? { disc: x.disc } : {}), ...(l.uom ? { uom: l.uom } : {}), ...(l.mix ? { mix: l.mix } : {}), ...lineDesc(l), ...(l.tax ? { tax: l.tax } : {}) } }))
  // client 26 Dec: a discount on the whole quotation and a round-off, carried to the order made from it
  const [disc, setDisc] = useState(cf.discount ?? String(from?.discount || '')), [roundOff, setRoundOff] = useState(cf.roundOff ?? String(from?.roundOff || ''))
  const adj = { docDisc: typed(disc), roundOff: typed(roundOff) }
  const adjChanged = adj.docDisc !== (from?.discount ?? typed(cf.discount ?? '')) || adj.roundOff !== (from?.roundOff ?? typed(cf.roundOff ?? ''))
  // what the Edit form opened with, so leaving it unchanged asks nothing
  const [first] = useState(() => JSON.stringify(lines))
  const owner = user.name.split(' ')[0]
  const custOf = (m: 'enquiry' | 'direct', enqId: string, custId: string) => m === 'enquiry' ? idx.data.enquiries.find(x => x.id === enqId)?.customerId : custId
  const [fxp, setFxp] = useState<FxPick>(() => from ? fxKept(from.fx) : cf.fxp ?? fxPick(idx.data, idx.data.customers.find(c => c.id === custOf(mode, enq, f.customerId))?.currency, today()))
  const resetFx = (custId?: string) => setFxp(fxPick(idx.data, idx.data.customers.find(c => c.id === custId)?.currency, today()))
  const lineFx = fxp.currency === currencyCode() ? undefined : { currency: fxp.currency, rate: pickRate(fxp) }
  // what is saved: the currency picked, the home one included (the server would put the billing currency on it otherwise)
  const saveFx = lineFx ?? { currency: currencyCode(), rate: 1 }
  // client answer 15 Dec (4.2): the tax code is chosen on each quoted line, to quote the right VAT; it goes on to the order
  const taxCodes = useTaxCodes()
  const custVat = (cid?: string) => idx.data.customers.find(c => c.id === cid)?.vatTreatment
  const taxColFor = (cid?: string) => server && taxCodes?.length ? { all: taxCodes, choices: taxChoices(taxCodes, 'sell', custVat(cid)), defaultFor: (it: import('../lib/types').Item | undefined, sku: string) => saleTaxDefault((it ?? idx.items.get(sku))?.taxCode, custVat(cid)) } : undefined
  const taxOf = (l: EditLine) => l.tax ? { tax: l.tax } : {}
  const rateFor = (cid?: string) => (l: { sku: string; tax?: string }) => rateOf(taxCodes, l.tax ?? (server ? saleTaxDefault(idx.items.get(l.sku)?.taxCode, custVat(cid)) : undefined))
  // client list 23 Dec (QT-06): the expiry date, 30 days ahead until it is changed; kept as days from the quotation's date
  const qDate = editing?.date ?? today()
  const [expiry, setExpiry] = useState(() => editing?.validUntil ?? addDays(qDate, server ? 30 : 14))
  const badExpiry = expiryProblem(qDate, expiry), validDays = daysBetween(qDate, expiry)
  const expiryField = <Field label="Expiry date" required><input type="date" value={expiry} min={addDays(qDate, 1)} max={addDays(qDate, 365)} onChange={e => setExpiry(e.target.value)} data-testid="qn-expiry" />
    {badExpiry ? <span className="small neg" role="status" data-testid="qn-expiry-why">{tx(badExpiry)}</span> : expiry < today() ? <span className="small warn-text" role="status" data-testid="qn-expiry-past">{tx('This date has passed: the quotation is Expired until a later date is set.')}</span> : null}</Field>
  const save = (draft = false) => {
    if (server && editing) {
      const branchId = idx.whs.get(f.wh)?.branchId ?? ''
      void serverAct(() => updateQuoteOnServer(editing.id, { customerId: editing.customerId, branchId, wh: f.wh, date: editing.date, validDays, version: editing.version ?? 1,
        lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...taxOf(l) })), ...adj, fx: saveFx }),
        r => r.status === 'draft' ? `${editing.no} changed. It is still a draft.` : `${editing.no} changed. Send it to the customer again.`).then(r => { if (r) openDrawer({ kind: 'quote', id: editing.id }, true) })
      return
    }
    if (server && mode === 'enquiry') {
      const e = open.find(x => x.id === enq)
      if (!e) return
      void serverAct(() => quoteEnquiryOnServer({ id: e.id, customerId: e.customerId, branchId: idx.whs.get(e.wh)?.branchId ?? idx.data.branches[0]?.id ?? '', ...(idx.whs.get(e.wh) ? { wh: e.wh } : {}),
        lines: elines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...taxOf(l) })), ...adj, draft, validDays, fx: saveFx }),
        r => draft ? draftSaved(r, `Quotation ${r.docNo}`, `Quotation ${r.docNo} saved as a draft from ${e.no}. Submit it when it is ready.`, `Quotation ${r.docNo} saved and submitted from ${e.no}. It is ready to send to the customer.`) : `Quotation ${r.docNo} issued from ${e.no}, valid until ${fmtDate(String(r.validUntil).slice(0, 10))}.`).then(async r => { if (r) { await att.uploadTo('quotation', r.id); openDrawer({ kind: 'quote', id: r.id }, true) } })
      return
    }
    if (server) {
      const branchId = idx.whs.get(f.wh)?.branchId ?? ''
      void serverAct(() => quotationOnServer({ customerId: f.customerId, branchId, wh: f.wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...taxOf(l) })), ...adj, fx: saveFx, draft, validDays, ...(revising ? { revises: revising.id } : {}) }),
        r => draft ? draftSaved(r, `Quotation ${r.docNo}`, `Quotation ${r.docNo} saved as a draft. Submit it when it is ready.`, `Quotation ${r.docNo} saved and submitted. It is ready to send to the customer.`) : `Quotation ${r.docNo} issued, valid until ${fmtDate(String(r.validUntil).slice(0, 10))}.`).then(async r => { if (r) { await att.uploadTo('quotation', r.id); openDrawer({ kind: 'quote', id: r.id }, true) } })
      return
    }
    let qid = ''
    const ok = act(d => {
      const e = mode === 'enquiry' ? d.enquiries.find(x => x.id === enq) ?? fail('Choose an enquiry.')
        : (() => { if (!f.customerId) fail('Choose a customer.'); const e = createEnquiry(d, { ...f, subject: 'Direct quotation', owner, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })) }); audit(d, user.id, e.id, e.no, 'Recorded', `direct quotation via ${e.source}`); return e })()
      const q = quoteEnquiry(d, e.id, { draft: true, validDays, by: user.id, fx: { currency: fxp.currency, rate: Number(fxp.rate) } }); qid = q.id
      audit(d, user.id, q.id, q.no, 'Created from ' + e.no); audit(d, user.id, e.id, e.no, 'Quotation prepared', q.no)
    }, 'Draft quotation prepared. Check the prices, then send it.')
    if (ok) openDrawer({ kind: 'quote', id: qid }, true)
  }
  const pick = open.find(e => e.id === enq)
  const theirs = server ? open.filter(e => e.customerId === f.customerId) : open
  const pickEnqCustomer = (v: string) => {
    const mine = open.filter(e => e.customerId === v), next = mine.length === 1 ? mine[0]!.id : ''
    setF({ ...f, customerId: v }); setEnq(next); resetFx(v)
  }
  // UAT 28 Dec: Save waits for a customer and an item line, and says which is missing (as on a sales order)
  const entered = mode === 'enquiry' ? (server ? elines : pick?.lines ?? []) : lines
  const needs = [mode === 'enquiry' ? !pick && 'an enquiry' : !f.customerId && 'a customer', !entered.some(l => l.sku && l.qty > 0) && 'an item line'], gap = needs.some(Boolean)
  return (
    <Drawer wide cancel={!!from} dirty={server && (adjChanged || (editing ? JSON.stringify(lines) !== first || f.wh !== editing.wh || expiry !== editing.validUntil : revising || start ? JSON.stringify(lines) !== first : mode === 'direct' ? lines.length > 0 : !!fromEnquiry))} title={editing ? tf('Change quotation {no}', { no: editing.no }) : revising ? tf('New version of {no}', { no: revising.no }) : 'New quotation'} subtitle={editing ? tx('Change lines, prices or the store. The customer stays the same.') : revising ? tx('Change what is different and save. The version the customer has stays readable but can no longer be accepted.') : 'Quote from a customer\'s enquiry, or start a direct quote.'}
      footer={<Actions><SaveNeeds needs={needs} />{editing ? <Btn perm={['sales', 'create']} variant="primary" disabled={!!badExpiry || gap} title={badExpiry ? tx(badExpiry) : undefined} onClick={() => save()} data-testid="qn-save-changes">Save changes</Btn>
        // 20 Dec (client): one Save, always a draft; Submit on the saved quotation moves it on
        : <Btn perm={['sales', 'create']} variant="primary" disabled={!!badExpiry || gap} onClick={() => save(server)} data-testid="qn-save" title={badExpiry ? tx(badExpiry) : server ? tx('Saves the quotation as a draft. Submit it from the quotation when it is ready.') : undefined}>{server ? 'Save' : 'Prepare quotation'}</Btn>}</Actions>}>
      {!from && <div className="seg" role="radiogroup" aria-label={tAttr('Start from')}>
        <button role="radio" aria-checked={mode === 'enquiry'} className={`seg-btn${mode === 'enquiry' ? ' on' : ''}`} disabled={!open.length} onClick={() => { setMode('enquiry'); if (server && pick?.customerId !== f.customerId) pickEnqCustomer(f.customerId); else resetFx(custOf('enquiry', enq, f.customerId)) }} data-testid="qn-mode-enquiry">{open.length ? tf('From an enquiry ({n} waiting for a quote)', { n: open.length }) : tx('From an enquiry (none waiting for a quote)')}</button>
        <button role="radio" aria-checked={mode === 'direct'} className={`seg-btn${mode === 'direct' ? ' on' : ''}`} onClick={() => { setMode('direct'); resetFx(f.customerId) }} data-testid="qn-mode-direct">{tx('Direct quote')}</button>
      </div>}
      {mode === 'enquiry' ? <>
        <div className="form-grid" style={{ marginTop: 12 }}>
          {server && <Field label="Customer"><MasterSelect kind="customer" value={f.customerId} onChange={pickEnqCustomer} testid="qn-enq-customer"><option value="">{tx('Choose…')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <><PartyDetails type="customers" id={f.customerId} /><PartyBalance type="customers" id={f.customerId} /></>}</Field>}
          <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.customers.find(c => c.id === custOf(mode, enq, f.customerId))?.currency} allowed={allowedCurrencies(idx.data.customers.find(c => c.id === custOf(mode, enq, f.customerId)))} testid="qn" />
          {expiryField}
          <Field label="Enquiry" wide hint={server && f.customerId && !theirs.length ? tx('This customer has no enquiry waiting for a quote.') : undefined}><WrapSelect value={enq} disabled={server && !f.customerId} onChange={e => { setEnq(e.target.value); resetFx(custOf('enquiry', e.target.value, f.customerId)) }} data-testid="qn-enquiry" data-long-name="">{server && <option value="">{tx(f.customerId ? 'Choose…' : 'Choose the customer first')}</option>}{theirs.map(e => <option key={e.id} value={e.id}>{server ? `${e.no} · ${fmtDate(e.date)}` : `${e.no} · ${idx.customers.get(e.customerId)?.name}`} · {e.subject}</option>)}</WrapSelect></Field>
        </div>
        {pick && server && <><p className="info-note" data-testid="qn-from-enquiry">From enquiry <b>{pick.no}</b>: change any quantity or price, add items or remove lines. The enquiry stays as it was.</p>
          <LineEditor wh={pick.wh} key={enq} side="sell" withDisc withVat defaultDisc={customerDiscount(idx.data, pick.customerId)} lines={elines} onChange={setElines} party={pick.customerId || undefined} amountLabel="Unit price" defaultAmount={(i, u) => priceFor(idx.data, pick.customerId, i.sku, undefined, u)} priceOf={{ customerId: pick.customerId }} fx={lineFx} taxCol={taxColFor(pick.customerId)} rateTools={sku => <PriceHistoryButton sku={sku} side="sales" partyId={pick.customerId || undefined} />} />
          {elines.length > 0 && <QuoteTotals lines={elines} rate={rateFor(pick.customerId)} adjust={{ disc, setDisc, ro: roundOff, setRo: setRoundOff, fx: lineFx }} />}</>}
        {pick && !server && <Section title="Lines from the enquiry"><table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Price')}</th></tr></thead>
          <tbody>{pick.lines.map(l => <tr key={l.sku}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(l.price)}</td></tr>)}</tbody></table>
          <QuoteTotals lines={pick.lines} />
          {fxp.currency !== currencyCode() && <p className="small"><FxTotal fx={fxp} aed={round2(docValue(pick.lines) * (1 + VAT_RATE))} label={`Quotation total in ${fxp.currency}`} testid="qn-fx-total" /></p>}
          <p className="small muted">You can change prices on the draft before sending it.</p></Section>}
      </> : <>
        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="Customer"><MasterSelect kind="customer" value={f.customerId} onChange={v => { setF({ ...f, customerId: v }); resetFx(v) }} testid="qn-customer" disabled={!!from}><option value="">{tx('Choose…')}</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <><PartyDetails type="customers" id={f.customerId} /><PartyBalance type="customers" id={f.customerId} /></>}</Field>
        {f.customerId && <div className="wide"><FrozenBanner id={f.customerId} quote /></div>}
          <Field label="Customer asked by"><select value={f.source} onChange={e => setF({ ...f, source: e.target.value as EnquirySource })}>{ENQUIRY_SOURCES.map(s => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Ship from"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })} testid="qn-wh">{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.customers.find(c => c.id === f.customerId)?.currency} allowed={allowedCurrencies(idx.data.customers.find(c => c.id === f.customerId))} kept={from ? from.fx?.currency ?? currencyCode() : undefined} testid="qn" />
          {expiryField}
        </div>
        <LineEditor startsFilled={!from && !!items} wh={f.wh} side="sell" withDisc withVat defaultDisc={customerDiscount(idx.data, f.customerId)} lines={lines} onChange={setLines} party={f.customerId || undefined} amountLabel="Unit price" defaultAmount={(i, u) => priceFor(idx.data, f.customerId, i.sku, undefined, u)} priceOf={{ customerId: f.customerId }} fx={lineFx} taxCol={taxColFor(f.customerId)} rateTools={sku => <PriceHistoryButton sku={sku} side="sales" partyId={f.customerId || undefined} />} />
        {lines.length > 0 && <QuoteTotals lines={lines} rate={rateFor(f.customerId)} adjust={server ? { disc, setDisc, ro: roundOff, setRo: setRoundOff, fx: lineFx } : undefined} />}
        {!server && fxp.currency !== currencyCode() && lines.length > 0 && <p className="small"><FxTotal fx={fxp} aed={round2(docValue(lines.map(l => ({ qty: l.qty, price: l.amount ?? 0 }))) * (1 + VAT_RATE))} label={`Quotation total in ${fxp.currency}`} testid="qn-fx-total" /></p>}
      </>}
      {/* round 8: the salesman is said in words, Not tagged when there is none */}
      {(() => { const cid = custOf(mode, enq, f.customerId), sm = quoteSalesman(cid ? salesmanName(idx.data, salesmanForCustomer(idx.data, cid)) || undefined : undefined, !!cid)
        return <p className="small" data-testid="qn-salesman"><span className="muted">{tx('Salesman')}:</span> {tf(sm.key, sm.vars ?? {})}</p> })()}
      {att.picker}
    </Drawer>
  )
}

export function QuoteView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user, server, serverAct, can } = useApp()
  const [note, setNote] = useState('')
  const [via, setVia] = useState<'hand' | 'phone' | 'email' | 'whatsapp' | 'other'>('hand')
  // 21 Dec (client): accepting asks which lines the customer took; every line starts accepted
  const [accepting, setAccepting] = useState(false)
  const q = idx.data.quotations.find(x => x.id === id)
  if (!q) return <Drawer title="Quotation not found"><p>This quotation no longer exists.</p></Drawer>
  const st = quoteStatus(q), approvalSt = quoteApprovalOf(q)
  const so = idx.data.salesOrders.find(x => x.id === q.soId)
  // server mode: only the steps the server offers this user
  const may = (a: string) => !server || !!q.actions?.includes(a)
  const accept = () => {
    // the order opens as a copy of the quotation to check and change before it is confirmed (9 Dec)
    // 21 Dec (client): first which lines the customer accepted; some can be declined, in full or in part, with the reason
    if (server) return setAccepting(true)
    if (server) { void serverAct(() => convertQuoteOnServer(q.id, q.wh), r => r.held ? `${q.no} accepted. Sales order ${r.docNo} saved on credit hold: ${r.held} Finance or the Owner can release it from the order.` : `${q.no} accepted. Sales order ${r.docNo} confirmed with the quoted lines.`).then(r => { if (r) openDrawer({ kind: 'so', id: r.id }, true) }); return }
    let soId = ''; if (act(d => { const so = acceptQuote(d, q.id); soId = so.id; audit(d, user.id, q.id, q.no, 'Accepted by customer', so.no); audit(d, user.id, so.id, so.no, 'Created from ' + q.no) }, `${q.no} accepted. Sales order created with the quoted lines.`)) openDrawer({ kind: 'so', id: soId }, true) }
  const checks = quoteChecks(idx.data, q, q.createdBy ?? user.id)
  const mine = quoteChecks(idx.data, q, user.id)
  const send = () => { let needed = false; if (act(d => { needed = !!sendQuote(d, q.id, user.id, note) }, mine.reasons.length ? `${q.no} sent for approval.` : `${q.no} sent to the customer.`)) setNote(''); void needed }
  const revise = () => {
    if (server) return openDrawer({ kind: 'quote-new', revise: q.id })
    let nid = ''; if (act(d => { const n = reviseQuote(d, q.id, user.id); nid = n.id; audit(d, user.id, q.id, q.no, 'Revised', n.no); audit(d, user.id, n.id, n.no, 'New version of ' + q.no) }, 'New version made. Check the prices, then send it.')) openDrawer({ kind: 'quote', id: nid }, true)
  }
  const latest = q.versions?.at(-1)
  const net = docValue(q.lines)
  // BRD 20 Dec (BR-104, BR-107, BR-108): on the server a quotation is saved as a draft, submitted (Ready to send), and is Sent
  // only once it goes out: by Email, by WhatsApp, or marked as sent by hand
  const live = server && (st === 'Ready to send' || st === 'Sent')
  const cust = idx.customers.get(q.customerId)
  // 26 Dec: no sales order or delivery from it while the customer is frozen for not paying
  const stopped = frozen(idx.data, q.customerId)
  const total = round2(net + quoteVat(q) + (q.roundOff ?? 0))
  const pdf = () => printedHtml(() => printQuote(idx.data, q))
  const markSent = (how: 'email' | 'whatsapp' | 'hand' | 'phone' | 'other', to = '') => { if (q.status === 'Ready to send') void serverAct(() => markQuoteSentOnServer(q.id, how, to), `${q.no} marked as sent to the customer.`) }
  const viaLabel: Record<string, string> = { email: 'Email', whatsapp: 'WhatsApp', hand: 'By hand', phone: 'Phone', other: 'Other' }
  return (
    <Drawer wide del={{ type: 'quotation', id: q.id }} edit={server && (st === 'Draft' || live || st === 'Expired') && may('edit') && <Btn perm={['sales', 'create']} icon={<Pencil size={15} />} disabled={busy} onClick={() => openDrawer({ kind: 'quote-edit', id: q.id })} data-testid="quote-edit">{st === 'Expired' ? 'Change expiry date' : 'Edit'}</Btn>} top={<Btn icon={<Eye size={16} />} onClick={() => printQuote(idx.data, q)} data-testid="quote-print">Preview / PDF</Btn>} title={<>{q.no} {approvalSt !== st && <span data-testid="quote-approval"><StatusBadge status={approvalSt} /></span>} <StatusBadge status={st} /></>} subtitle={<><ProfileLink type="customers" id={q.customerId} /></>}
      head={<FlowSteps enquiryId={q.enquiryId} quoteId={q.id} here="quote" facts={[['Issued', fmtDate(q.date)], ['Expiry date', fmtDate(q.validUntil)], !!q.owner && ['Owner', q.owner],
        !!q.roundOff && ['Round off', roundShown(q.roundOff)], ['Total incl. VAT', fmtAED(total)],
        !!so && ['Sales order', <button key="so" className="link" onClick={() => openDrawer({ kind: 'so', id: so.id })}>{so.no}</button>],
        !!q.sent && ['Sent', <span key="s" data-testid="quote-sent-on">{fmtDate(q.sent.on)} · {tx(viaLabel[q.sent.via] ?? q.sent.via)}{q.sent.to ? ` · ${q.sent.to}` : ''}</span>],
        !!q.accepted?.by && ['Accepted by', <span key="a" data-testid="quote-accepted-by">{q.accepted.by}</span>], !!q.accepted?.on && ['Accepted on', fmtDate(q.accepted.on)], !!q.decidedOn && ['Decided', fmtDate(q.decidedOn)]]} />}
      aside={<><PartyBlock title="Customer" id={q.customerId} type="customers" />{docPictures(idx, q.lines)}</>}
      footer={<Actions>
        {server && st === 'Draft' && may('submit') && <Btn perm={['sales', 'create']} variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => void serverAct(() => submitQuoteOnServer(q.id), `Quotation ${q.no} submitted, valid until ${fmtDate(q.validUntil)}. It is ready to send to the customer.`)} data-testid="quote-submit">Submit</Btn>}
        {/* CRM stage 1: a new version of one the customer has, or that expired; the old one stays readable */}
        {(server ? may('revise') : canReviseQuote(q)) && <Btn perm={['sales', 'create']} icon={<CopyPlus size={15} />} disabled={busy} onClick={revise} data-testid="quote-revise" title={tx('Makes a new version to send. This one stays readable but can no longer be accepted.')}>Revise</Btn>}
        {live && may('send') && <EmailButton perm={['sales', 'create']} testid="quote-email" vars={() => ({ party: cust?.name ?? '', contact: cust?.contact ?? '', docNo: q.no, date: fmtDate(q.date), amount: fmtAED(total), dueDate: fmtDate(q.validUntil), company: idx.data.company.name, user: user.name })} pdf={pdf} onSent={to => markSent('email', to)} doc={server ? { type: 'quotation', id: q.id } : undefined}
          draft={() => ({ to: cust?.email ?? '', subject: `Quotation ${q.no}`, attachment: `${docFile(idx.data.company, { no: q.no, party: cust?.name, type: 'Quotation', date: q.date })}.pdf`,
            body: `Dear ${cust?.name ?? 'customer'},\n\nPlease find attached our quotation ${q.no} for ${fmtAED(total)}, valid until ${fmtDate(q.validUntil)}.\n\nKind regards,\n${user.name}` })} />}
        {live && may('send') && <WhatsAppButton perm={['sales', 'create']} testid="quote-wa" draft={() => draftForQuote(idx.data, q.id, total)} pdf={pdf} onSent={m => markSent('whatsapp', m.to ?? '')} />}
        {server && st === 'Ready to send' && may('send') && <span className="inline-pick"><select value={via} onChange={ev => setVia(ev.target.value as typeof via)} aria-label={tx('Sent how')} data-testid="quote-sent-via">
            {(['hand', 'phone', 'email', 'whatsapp', 'other'] as const).map(v => <option key={v} value={v}>{tx(viaLabel[v])}</option>)}</select>
          <Btn perm={['sales', 'create']} icon={<CheckCircle2 size={15} />} disabled={busy} onClick={() => markSent(via)} data-testid="quote-mark-sent">Mark as sent</Btn></span>}
        {!server && st === 'Draft' && <><input className="inline-reason" value={note} onChange={ev => setNote(ev.target.value)} placeholder={tx(mine.reasons.length ? 'Why this price? (for the approver)' : 'Note (optional)')} aria-label={tx('Note')} />
          <Btn perm={['sales', 'create']} variant="primary" icon={<Send size={15} />} disabled={busy} onClick={send} data-testid="quote-send">{mine.reasons.length ? 'Send for approval' : 'Send to customer'}</Btn></>}
        {(st === 'Sent' || live) && may('convert') && !stopped && <Btn perm={['sales', 'create']} variant="primary" icon={<CheckCircle2 size={16} />} disabled={busy} onClick={accept} data-testid="quote-accept"
          // the button says what it does (review 11 Dec, batch 6): on the server it opens the order form with the quoted lines,
          // and the quotation is marked accepted when that order is saved; the demo accepts and makes the order at once
          title={server ? tx('Opens the sales order form with the quoted lines. The quotation is marked accepted when you save the order.') : undefined}>{server ? 'Make sales order' : 'Accept and create sales order'}</Btn>}
        {/* 21 Dec (stationery checklist 1.1): the quoted goods go out straight away, without a separate sales order step.
            Shown only where the quotation could be accepted and the user may deliver goods; the quotation is accepted with the note */}
        {server && live && may('convert') && !stopped && can('sales', 'post') && deliversAlone(idx.data, q.wh ? idx.whs.get(q.wh)?.branchId : undefined) && q.lines.some(l => !idx.items.get(l.sku)?.kind) && <Btn perm={['sales', 'post']} icon={<Truck size={16} />} disabled={busy} onClick={() => openDrawer({ kind: 'dn-new', customerId: q.customerId, fromQuote: q.id })} data-testid="quote-deliver"
          title={tx('Opens a delivery note with the quoted goods. The quotation is accepted when the goods go out, and an order is kept behind the note to invoice from.')}>Deliver now</Btn>}
        {(st === 'Sent' || live) && may('lost') && <Btn perm={['sales', 'create']} variant="ghost" icon={<X size={15} />} onClick={() => server
          ? void serverAct(() => lostQuoteOnServer(q.id, note.trim() || 'Customer declined'), `${q.no} marked as declined.`)
          : act(d => { declineQuote(d, q.id); audit(d, user.id, q.id, q.no, 'Declined by customer') }, `${q.no} marked as declined.`)} data-testid="quote-decline">Customer declined</Btn>}
        {!server && st === 'Sent' && <WhatsAppButton perm={['sales', 'create']} testid="quote-wa" draft={() => draftForQuote(idx.data, q.id, round2(net * (1 + VAT_RATE)))} pdf={() => printedHtml(() => printQuote(idx.data, q))} />}
        {so && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'so', id: so.id })}>{tf('Open {no}', { no: so.no })}</Btn>}
        {st === 'Expired' && <span className="muted small"><MessageSquareText size={14} /> {tf(server && may('edit') ? 'Expired on {date}. Set a later expiry date to use it again, or make a new quotation.' : 'Expired on {date}. Record a new enquiry to quote again.', { date: fmtDate(q.validUntil) })}</span>}
      </Actions>}>
      {q.status === 'Revised' && latest && latest.id !== q.id && <p className="info-note" data-testid="quote-newer">{tx('A newer version of this quotation was made, so this one can no longer be accepted.')} <button type="button" className="link" onClick={() => openDrawer({ kind: 'quote', id: latest.id }, true)}>{tf('Open {no}', { no: latest.no })}</button></p>}
      {(st === 'Draft' || st === 'Sent' || live) && <FrozenBanner id={q.customerId} quote />}
      {accepting && <QuoteAccept q={q} onClose={() => setAccepting(false)} onContinue={(declines, accepted) => { setAccepting(false); openDrawer({ kind: 'so-new', fromQuote: q.id, ...(accepted ? { accepted } : {}), ...(declines.length ? { declines } : {}) }) }} />}
      {q.approvalId && <ApprovalBox approvalId={q.approvalId} />}
      {live && <ProcessBox docType="quotation" id={q.id} no={q.no} proc={q.proc} />}
      <FxLine fx={q.fx} total={total} what="quotation" />
      {!server && (st === 'Draft' || st === 'Awaiting approval') ? <Section title="Quoted lines" className="lines-lead">
        <table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('List')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Discount')}</th><th className="num">{tx('Margin')}</th><th className="num">{tx('Line total')}</th></tr></thead>
          <tbody>{q.lines.map(l => { const c = checks.lines.find(x => x.sku === l.sku)!; const lim = mine.limit; return <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(c.list)}</td>
            <td className="num">{st === 'Draft' ? <InlineNumber value={l.price} money label={`Unit price for ${l.sku}`} testid={`qprice-${l.sku}`} onSave={v => act(d => setQuotePrice(d, q.id, l.sku, v, user.id))} /> : fmtAED(l.price)}</td>
            <td className="num"><span className={`q-disc ${c.disc > lim + 1e-9 ? 'over' : ''}`}>{(c.disc * 100).toFixed(1)}%</span></td><td className="num"><span className={`q-disc ${c.margin < rulesMin(idx.data) ? 'over' : ''}`}>{(c.margin * 100).toFixed(1)}%</span></td><td className="num">{fmtAED(l.qty * l.price)}</td></tr> })}</tbody></table>
        <div className="totals"><span>{tx('Net')} {fmtAED(net)}</span><span>{VAT_LABEL} {fmtAED(net * VAT_RATE)}</span><b>{tx('Total')} {fmtAED(net * (1 + VAT_RATE))}</b></div>
        {st === 'Draft' && <p className="small muted">{tf('Your discount limit is {pct}%.', { pct: (mine.limit * 100).toFixed(0) })} {mine.reasons.length ? <b>{mine.reasons.join('. ')}. {tx('Sending will ask for approval.')}</b> : tx('Within your limits: it goes straight to the customer.')}</p>}
      </Section> : <Section title="Quoted lines" className="lines-lead"><Lines lines={q.lines} vat={q.vat} discount={q.discount} roundOff={q.roundOff} /></Section>}
      {/* 21 Dec (client): what the customer declined on accepting, line by line with the reason */}
      {!!q.declines?.length && <Section title="Declined by the customer"><div data-testid="quote-declines">
        <p className="small"><Badge tone="amber">{tx('Partly accepted')}</Badge> <span className="muted">{tx('These quantities were left out of the sales order.')}</span></p>
        <table data-qcols="4 5" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Declined qty')}</th><th className="num">{tx('Value')}</th><th>{tx('Reason')}</th></tr></thead>
          <tbody>{q.declines.map(x => <tr key={x.lineNo} data-testid={`quote-decline-${x.lineNo}`}><td className="line-item"><ItemLink sku={x.sku} /> <span className="muted">{idx.items.get(x.sku)?.name}</span></td><ItemCols sku={x.sku} desc={x.desc} />
            <td className="num">{fmtQty(x.qty)}</td><td className="num">{fmtAED(x.value)}</td><td>{x.reason}</td></tr>)}</tbody></table></div></Section>}
      {!!q.versions && q.versions.length > 1 && <Section title="Versions"><table className="dt compact-table dt-stack" data-testid="quote-versions"><thead><tr><th>{tx('Quotation')}</th><th>{tx('Date')}</th><th className="num">{tx('Total')}</th><th>{tx('Status')}</th></tr></thead>
        <tbody>{q.versions.map(v => { const own = v.id === q.id; return <tr key={v.id}><td>{own ? <b>{v.no}</b> : <button type="button" className="link" onClick={() => openDrawer({ kind: 'quote', id: v.id })} data-testid={`quote-version-${v.no}`}>{v.no}</button>}</td><td data-stack-label={tx('Date')}>{fmtDate(v.date)}</td><td data-stack-label={tx('Total')} className="num">{fmtAED(own ? total : v.total)}</td><td data-stack-label={tx('Status')}><StatusBadge status={own ? st : idx.data.quotations.find(x => x.id === v.id)?.status ?? v.status} /></td></tr> })}</tbody></table></Section>}
      <Attachments docType="quotation" docId={q.id} canAdd={can('sales', 'create')} />
      <RelatedDocs type="quote" id={q.id} />
      <DocNotes kind="quotation" id={q.id} />
      <RecordDetails ledger={false}><History docId={q.id} kind="quotation" /></RecordDetails>
      {q.validUntil < today() && q.status === 'Sent' && <p className="muted small">{tx('This quotation has passed its validity date.')}</p>}
    </Drawer>
  )
}

/**
 * 21 Dec (client): accepting a quotation. Every line starts accepted; lines can be ticked and declined or accepted
 * together, and a line can be declined in part (10 accepted, 5 declined). Each declined line says why. Continue opens the
 * sales order with the accepted quantities; the declines are recorded on the quotation when that order is saved.
 */
export function QuoteAccept({ q, onClose, onContinue }: { q: Quotation; onClose: () => void; onContinue: (declines: { lineNo: number; qty: number; reason: string }[], accepted?: { by?: string; on?: string }) => void }) {
  const { idx } = useApp()
  const rows = q.lines.map((l, i) => ({ lineNo: l.lineNo ?? i + 1, sku: l.sku, qty: l.qty, price: l.price, uom: l.uom, mix: l.mix, desc: l.desc }))
  const [dec, setDec] = useState<Record<number, { qty: number; reason: string }>>({})
  const [by, setBy] = useState(''), [on, setOn] = useState('')
  const lateOn = on > today()
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [bulkReason, setBulkReason] = useState('')
  const declinedQty = (n: number) => dec[n]?.qty ?? 0
  const setLine = (n: number, x: Partial<{ qty: number; reason: string }>) => setDec(m => ({ ...m, [n]: { qty: m[n]?.qty ?? 0, reason: m[n]?.reason ?? '', ...x } }))
  const togglePick = (n: number) => setPicked(p => { const s = new Set(p); if (s.has(n)) s.delete(n); else s.add(n); return s })
  const allPicked = rows.length > 0 && rows.every(r => picked.has(r.lineNo))
  const declineSel = () => { setDec(m => { const o = { ...m }; for (const r of rows) if (picked.has(r.lineNo)) o[r.lineNo] = { qty: r.qty, reason: (bulkReason.trim() || o[r.lineNo]?.reason) ?? '' }; return o }); setPicked(new Set()) }
  const acceptSel = () => { setDec(m => { const o = { ...m }; for (const r of rows) if (picked.has(r.lineNo)) delete o[r.lineNo]; return o }); setPicked(new Set()) }
  const out = rows.filter(r => declinedQty(r.lineNo) > 0).map(r => ({ lineNo: r.lineNo, qty: Math.min(r.qty, declinedQty(r.lineNo)), reason: (dec[r.lineNo]?.reason ?? '').trim() }))
  const noReason = out.filter(x => x.reason.length < 3)
  const allDeclined = rows.every(r => declinedQty(r.lineNo) >= r.qty - 1e-9)
  const acceptedValue = rows.reduce((s, r) => s + Math.max(0, r.qty - declinedQty(r.lineNo)) * r.price, 0)
  const declinedValue = rows.reduce((s, r) => s + Math.min(r.qty, declinedQty(r.lineNo)) * r.price, 0)
  const why = allDeclined ? tx('Every line is declined. Close this and use Customer declined instead.') : noReason.length ? tx('Say why the customer declined each declined line (at least 3 characters).') : lateOn ? tx('The date the customer accepted cannot be in the future.') : ''
  return <Modal entry wide title={tf('Accept quotation {no}', { no: q.no })} onClose={onClose} testid="quote-accept-popup"
    actions={<><Btn variant="primary" icon={<CheckCircle2 size={16} />} disabled={!!why} title={why || undefined} onClick={() => onContinue(out, by.trim() || on ? { ...(by.trim() ? { by: by.trim() } : {}), ...(on ? { on } : {}) } : undefined)} data-testid="qa-continue">{out.length ? 'Continue with the accepted lines' : 'Continue: all accepted'}</Btn>
      <Btn onClick={onClose} data-testid="qa-cancel">Cancel</Btn></>}>
    <p className="muted small">{tx('Every line is accepted. If the customer declined some lines or part of a quantity, tick them and decline them, or change the declined quantity on a line. The sales order opens next with the accepted quantities.')}</p>
    <div className="qa-bulk" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '8px 0' }}>
      <input value={bulkReason} maxLength={300} onChange={e => setBulkReason(e.target.value)} placeholder={tx('Reason for the ticked lines, e.g. price too high')} aria-label={tx('Reason for the ticked lines')} style={{ flex: '1 1 220px' }} data-testid="qa-bulk-reason" />
      <Btn size="sm" icon={<X size={14} />} disabled={!picked.size} onClick={declineSel} data-testid="qa-decline-sel">{tf('Decline ticked ({n})', { n: String(picked.size) })}</Btn>
      <Btn size="sm" icon={<CheckCircle2 size={14} />} disabled={!picked.size} onClick={acceptSel} data-testid="qa-accept-sel">{tf('Accept ticked ({n})', { n: String(picked.size) })}</Btn>
    </div>
    <table data-qcols="5 6 7" className="dt dt-stack" data-testid="qa-lines">
      <thead><tr><th><input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map(r => r.lineNo)))} aria-label={tx('Tick every line')} data-testid="qa-pick-all" /></th>
        <th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Quoted')}</th><th className="num">{tx('Accepted')}</th><th className="num">{tx('Declined')}</th><th>{tx('Reason')}</th><th>{tx('Status')}</th></tr></thead>
      <tbody>{rows.map(r => { const dq = Math.min(r.qty, declinedQty(r.lineNo)), acc = r.qty - dq
        return <tr key={r.lineNo} data-testid={`qa-row-${r.lineNo}`} className={dq > 0 ? 'row-muted' : undefined}>
          <td><input type="checkbox" checked={picked.has(r.lineNo)} onChange={() => togglePick(r.lineNo)} aria-label={tf('Tick {sku}', { sku: r.sku })} data-testid={`qa-pick-${r.lineNo}`} /></td>
          <td className="line-item"><ItemLink sku={r.sku} bold /> <span className="muted">{idx.items.get(r.sku)?.name}</span></td><ItemCols sku={r.sku} desc={r.desc} />
          <td className="num"><QtyShown sku={r.sku} qty={r.qty} uom={r.uom} mix={r.mix} /></td>
          <td className="num" data-testid={`qa-acc-${r.lineNo}`}><b>{fmtQty(acc)}</b></td>
          <td className="num"><input type="number" className="amt" min={0} max={r.qty} step="any" value={dq || ''} placeholder="0" onChange={e => setLine(r.lineNo, { qty: Math.min(r.qty, Math.max(0, Number(e.target.value) || 0)) })} aria-label={tf('Declined quantity for {sku}', { sku: r.sku })} data-testid={`qa-dec-${r.lineNo}`} /></td>
          <td>{dq > 0 ? <input value={dec[r.lineNo]?.reason ?? ''} maxLength={300} onChange={e => setLine(r.lineNo, { reason: e.target.value })} placeholder={tx('Why declined')} aria-label={tf('Reason {sku} was declined', { sku: r.sku })} data-testid={`qa-reason-${r.lineNo}`} /> : <span className="muted">-</span>}</td>
          <td data-testid={`qa-status-${r.lineNo}`}>{dq <= 0 ? <Badge tone="teal">{tx('Accepted')}</Badge> : acc > 0 ? <Badge tone="amber">{tx('Part declined')}</Badge> : <Badge tone="red">{tx('Declined')}</Badge>}</td>
        </tr> })}</tbody>
    </table>
    <div className="totals"><span data-testid="qa-declined-value">{tx('Declined')} {fmtAED(declinedValue)}</span><b data-testid="qa-accepted-value">{tx('Accepted, before VAT')} {fmtAED(acceptedValue)}</b></div>
    <div className="form-grid">
      <Field label="Accepted by" hint={tx('Optional: who at the customer said yes')}><input value={by} maxLength={120} onChange={e => setBy(e.target.value)} placeholder={idx.customers.get(q.customerId)?.contact || undefined} data-testid="qa-by" /></Field>
      <Field label="Accepted on" hint={tx('Optional. Their purchase order number goes on the sales order next.')}><input type="date" value={on} max={today()} onChange={e => setOn(e.target.value)} data-testid="qa-on" /></Field>
    </div>
    {why && <p className="small neg" role="status" data-testid="qa-why">{why}</p>}
  </Modal>
}
