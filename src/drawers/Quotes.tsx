import { t as tx, tf, tStatus } from '../lib/i18n'
import { CurrencyPicker, FxLine, FxTotal, fxPick, pickRate, type FxPick } from './Fx'
import { ProfileLink } from '../components/ProfileLink'
import { useState } from 'react'
import { VAT_LABEL } from '../lib/server'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { MasterSelect } from '../components/MasterSelect'
import { FileText, Send, X, CheckCircle2, MessageSquareText, Printer } from 'lucide-react'
import { useApp } from '../lib/store'
import { convertQuoteOnServer, lostQuoteOnServer, quotationOnServer, enquiryOnServer, loseEnquiryOnServer, quoteEnquiryOnServer } from '../lib/server'
import { createEnquiry, quoteEnquiry, loseEnquiry, acceptQuote, declineQuote, quoteExpired, docValue, VAT_RATE, deliveriesOf } from '../lib/engine'
import { printEnquiry, printQuote } from '../lib/salesPrint'
import { priceFor } from '../lib/engine'
import { ENQUIRY_SOURCES, type EnquirySource, type Quotation } from '../lib/types'
import { Drawer, Field, Section, StatusBadge, DocStepper, AsideBlock, AsideRow } from '../components/ui'
import { ProcessBox } from '../components/ProcessBox'
import { Btn, LineEditor, Actions, type EditLine, lineUnit, QtyShown } from './common'
import { PartyBlock, PartyBalance } from './Docs'
import { ApprovalBox, History } from '../components/Approvals'
import { InlineNumber } from '../components/TableBits'
import { audit, quoteChecks, sendQuote, setQuotePrice, rulesOf } from '../lib/approvals'
import type { Data, LineUnit } from '../lib/types'
const rulesMin = (d: Data) => rulesOf(d).minMarginPct / 100
import { fmtAED, fmtDate, today, currencyCode } from '../lib/util'
import { fail } from '../lib/engine'
import { WhatsAppButton } from '../components/WhatsApp'
import { draftForQuote } from '../lib/whatsapp'
import { round2 } from '../lib/util'

export const quoteStatus = (q: Quotation) => (quoteExpired(q) ? 'Expired' : q.status)

function Lines({ lines }: { lines: ({ sku: string; qty: number; price: number } & LineUnit)[] }) {
  const { idx, openDrawer } = useApp()
  const net = docValue(lines)
  return <>
    <table className="dt"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Line total')}</th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.sku}><td><button className="link" onClick={() => openDrawer({ kind: 'item', sku: l.sku })}>{l.sku}</button> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td></tr>)}</tbody></table>
    <div className="totals"><span>{tx('Net')} {fmtAED(net)}</span><span>{VAT_LABEL} {fmtAED(net * VAT_RATE)}</span><b>{tx('Total')} {fmtAED(net * (1 + VAT_RATE))}</b></div>
  </>
}

/**
 * The sale from enquiry to invoice, as one line of steps on each of its documents (UAT 8 Dec: "enquiry to invoice
 * stages not clear"): Enquiry, Quotation, Sales order, Delivery, Invoice. Each step that has a document names it and
 * opens it; the document on screen is marked. Works from any of them: an invoice finds its order, the order its
 * quotation, the quotation its enquiry.
 */
export function SalesJourney({ enquiryId, quoteId, soId, invoiceId, here }: { enquiryId?: string; quoteId?: string; soId?: string; invoiceId?: string; here: 'enquiry' | 'quote' | 'so' | 'invoice' }) {
  const { idx, openDrawer, server } = useApp()
  const d = idx.data
  const inv0 = invoiceId ? d.invoices.find(i => i.id === invoiceId) : undefined
  const so = d.salesOrders.find(x => x.id === (soId ?? inv0?.soId)) ?? (quoteId ? d.salesOrders.find(x => x.quoteId === quoteId) : undefined)
  const q = d.quotations.find(x => x.id === (quoteId ?? so?.quoteId)) ?? (so ? d.quotations.find(x => x.soId === so.id) : undefined)
    ?? (enquiryId ? d.quotations.find(x => x.id === d.enquiries.find(e => e.id === enquiryId)?.quoteId || (x.enquiryId === enquiryId)) : undefined)
  const e = d.enquiries.find(x => x.id === (enquiryId ?? q?.enquiryId))
  const so2 = so ?? (q?.soId ? d.salesOrders.find(x => x.id === q.soId) : undefined)
  const invs = so2 ? d.invoices.filter(i => i.soId === so2.id || i.id === so2.invoiceId) : inv0 ? [inv0] : []
  const dels = so2 ? so2.serverDeliveries ?? deliveriesOf(so2) : []
  const delNo = dels.length ? dels.map(x => x.event.no).join(', ') : inv0?.deliveryNo ?? ''
  const lost = e?.status === 'Lost' || (q && ['Declined', 'Expired'].includes(quoteStatus(q)))
  const open = (spec: Parameters<typeof openDrawer>[0]) => () => openDrawer({ ...spec, keep: true } as Parameters<typeof openDrawer>[0])
  const delivered = so2?.status === 'Delivered' || (!!inv0 && !inv0.deliverLater) || (!!invs.length && invs.every(i => !i.deliverLater))
  // the steps in the order the sales order panel shows them (UAT check 11 Dec: the quotation and the order disagreed):
  // on the server the delivery note goes out from the order and the invoice follows for what went out;
  // in the demo the tax invoice comes first and the delivery note follows from it
  const invNext = server ? dels.length > 0 : !!so2
  const del = { label: 'Delivery', sub: delNo || (invs.length || so2 ? 'To send' : '—'), state: delivered ? 'done' as const : (so2 || inv0) ? 'current' as const : 'todo' as const, testid: 'journey-delivery' }
  const invStep = { label: 'Invoice', sub: invs.length ? invs.map(i => i.no).join(', ') : invNext ? 'Next step' : so2 ? 'After delivery' : '—', state: invs.length ? 'done' as const : invNext ? 'current' as const : 'todo' as const, here: here === 'invoice', testid: 'journey-invoice', ...(invs.length ? { onClick: open({ kind: 'invoice', id: (inv0 ?? invs[0]).id }) } : {}) }
  return <DocStepper steps={[
    { label: 'Enquiry', sub: e ? e.no : 'Direct', state: 'done', here: here === 'enquiry', testid: 'journey-enquiry', ...(e ? { onClick: open({ kind: 'enquiry', id: e.id }) } : {}) },
    { label: 'Quotation', sub: q ? (quoteStatus(q) === 'Accepted' ? q.no : `${q.no} · ${tStatus(quoteStatus(q))}`) : e?.status === 'Lost' ? 'Lost' : so2 || inv0 ? 'Direct' : 'To prepare', state: (q && q.status === 'Accepted') || (!q && (so2 || inv0)) ? 'done' : lost ? 'todo' : 'current', here: here === 'quote', testid: 'journey-quote', ...(q ? { onClick: open({ kind: 'quote', id: q.id }) } : {}) },
    { label: 'Sales order', sub: so2 ? so2.no : inv0 ? 'Direct invoice' : lost ? '—' : 'On acceptance', state: so2 || inv0 ? 'done' : q?.status === 'Accepted' ? 'current' : 'todo', here: here === 'so', testid: 'journey-so', ...(so2 ? { onClick: open({ kind: 'so', id: so2.id }) } : {}) },
    ...(server ? [del, invStep] : [invStep, del]),
  ]} />
}
function FlowSteps({ enquiryId, quoteId, soId, here }: { enquiryId?: string; quoteId?: string; soId?: string; here: 'enquiry' | 'quote' }) {
  return <SalesJourney enquiryId={enquiryId} quoteId={quoteId} soId={soId} here={here} />
}

export function EnquiryView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user, server, serverAct } = useApp()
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
    <Drawer wide del={{ type: 'enquiry', id: e.id }} title={<>{e.no} <StatusBadge status={e.status} /></>} subtitle={<>{e.subject} · <ProfileLink type="customers" id={e.customerId} /> · {tf('via {source}', { source: tx(e.source) })}</>}
      head={<FlowSteps enquiryId={e.id} here="enquiry" />}
      aside={<><PartyBlock title="Customer" id={e.customerId} type="customers" />
        <AsideBlock title="Enquiry"><AsideRow label="Received">{fmtDate(e.date)}</AsideRow><AsideRow label="Source">{tx(e.source)}</AsideRow><AsideRow label="Owner">{e.owner}</AsideRow><AsideRow label="Ship from">{idx.whs.get(e.wh)?.name}</AsideRow>
          {e.lostReason && <AsideRow label="Lost reason">{e.lostReason}</AsideRow>}</AsideBlock></>}
      footer={<Actions>
        {e.status === 'Open' && <Btn perm={['sales', 'create']} variant="primary" icon={<FileText size={16} />} disabled={busy} onClick={quote} data-testid="enq-quote">Prepare quotation</Btn>}
        {e.status === 'Open' && <><input className="inline-reason" value={reason} onChange={ev => setReason(ev.target.value)} placeholder={tx('Reason, e.g. bought elsewhere')} aria-label={tx('Lost reason')} />
          <Btn perm={['sales', 'create']} variant="ghost" icon={<X size={15} />} onClick={() => server ? void serverAct(() => loseEnquiryOnServer(e.id, reason), `${e.no} closed as lost.`) : act(d => { loseEnquiry(d, e.id, reason); audit(d, user.id, e.id, e.no, 'Closed as lost', reason) }, `${e.no} closed as lost.`)} data-testid="enq-lost">Mark lost</Btn></>}
        {q && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'quote', id: q.id })}>{tf('Open quotation {no}', { no: q.no })}</Btn>}
        <Btn variant="ghost" icon={<Printer size={15} />} onClick={() => printEnquiry(idx.data, e)} data-testid="enq-print">Print enquiry</Btn>
      </Actions>}>
      <Section title="Requested items (list prices)"><Lines lines={e.lines} /></Section>
      <History docId={e.id} kind="enquiry" />
    </Drawer>
  )
}

export function EnquiryNew({ customerId }: { customerId?: string } = {}) {
  const { idx, act, openDrawer, prefs, user, server, serverAct } = useApp()
  const owners = [...new Set(idx.data.enquiries.map(x => x.owner))].sort()
  const [f, setF] = useState<{ customerId: string; source: EnquirySource; subject: string; owner: string; wh: string; campaignId?: string }>({ customerId: customerId ?? '', source: 'Phone' as EnquirySource, subject: '', owner: owners.includes(user.name.split(' ')[0]) ? user.name.split(' ')[0] : owners[0] ?? '', wh: prefs.warehouse !== 'all' ? prefs.warehouse : 'WH-DXB-MAIN' })
  const [lines, setLines] = useState<EditLine[]>([])
  const save = () => {
    if (server) return void serverAct(() => enquiryOnServer({ customerId: f.customerId, source: f.source, subject: f.subject, owner: f.owner, wh: f.wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0 })) }), r => `Enquiry ${r.docNo} recorded.`)
      .then(r => { if (r) openDrawer({ kind: 'enquiry', id: r.id }, true) })
    let id = ''; if (act(d => { const e = createEnquiry(d, { ...f, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })) }); if (f.campaignId) e.campaignId = f.campaignId; id = e.id; audit(d, user.id, e.id, e.no, 'Recorded', `via ${e.source}`) }, 'Enquiry recorded.')) openDrawer({ kind: 'enquiry', id }, true) }
  return (
    <Drawer wide title="New enquiry" subtitle="Record what the customer asked for. Prepare the quotation from it in one click." footer={<Actions><Btn perm={['sales', 'create']} variant="primary" onClick={save} data-testid="enq-save">Save enquiry</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer or lead"><MasterSelect kind="customer" value={f.customerId} onChange={v => setF({ ...f, customerId: v })} testid="enq-customer"><option value="">Choose…</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}{c.stage !== 'Customer' ? ` (${c.stage})` : ''}</option>)}</MasterSelect>{f.customerId && <PartyBalance type="customers" id={f.customerId} />}</Field>
        <Field label="Received via"><select value={f.source} onChange={e => setF({ ...f, source: e.target.value as EnquirySource })}>{ENQUIRY_SOURCES.map(s => <option key={s}>{s}</option>)}</select></Field>
        <Field label="What do they need?" wide><input value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} placeholder="e.g. LED panels for a new office floor" data-testid="enq-subject" /></Field>
        {(idx.data.campaigns ?? []).some(c => c.start <= today()) && <Field label="From campaign"><select value={f.campaignId ?? ''} onChange={e => setF({ ...f, campaignId: e.target.value || undefined })} data-testid="enq-campaign"><option value="">None</option>{(idx.data.campaigns ?? []).filter(c => c.start <= today()).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Owner"><input list="enq-owners" value={f.owner} onChange={e => setF({ ...f, owner: e.target.value })} /><datalist id="enq-owners">{owners.map(o => <option key={o} value={o} />)}</datalist></Field>
        <Field label="Ship from"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })}>{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
      </div>
      <LineEditor side="sell" lines={lines} onChange={setLines} amountLabel="List price" defaultAmount={i => priceFor(idx.data, f.customerId, i.sku)} />
    </Drawer>
  )
}

/** New quotation: start from an open enquiry, or quote straight away (an enquiry is recorded behind it so the sales funnel stays whole). */
/** Live net, VAT and total while a quotation is being made, as on the new purchase order form (review 11 Dec, batch 6).
 *  A line discount, where one is set, comes off the line first. */
function QuoteTotals({ lines }: { lines: { qty: number; amount?: number; price?: number; disc?: number }[] }) {
  const net = round2(lines.reduce((s, l) => s + l.qty * (l.amount ?? l.price ?? 0) * (1 - (l.disc ?? 0) / 100), 0))
  return <div className="totals" data-testid="qn-totals"><span>Net {fmtAED(net)}</span><span>{VAT_LABEL} {fmtAED(net * VAT_RATE)}</span><b>Total {fmtAED(net * (1 + VAT_RATE))}</b></div>
}

export function QuoteNew({ fromEnquiry, customerId }: { fromEnquiry?: string; customerId?: string } = {}) {
  const { idx, act, openDrawer, prefs, user, server, serverAct } = useApp()
  const att = usePendingFiles()
  // open enquiries can be quoted from here too, on the server as well (UAT 8 Dec); there a quotation still starts direct
  const open = [...idx.data.enquiries].reverse().filter(e => e.status === 'Open' && !e.quoteId)
  const [mode, setMode] = useState<'enquiry' | 'direct'>(fromEnquiry || (open.length && !server && !customerId) ? 'enquiry' : 'direct')
  const [enq, setEnqState] = useState(fromEnquiry ?? open[0]?.id ?? '')
  // on the server the enquiry's lines are a starting point (9 Dec): change quantities and prices, add items or remove
  // lines before the quotation is issued; the enquiry itself stays as it was
  const seed = (id: string): EditLine[] => (open.find(x => x.id === id)?.lines ?? []).map(l => ({ sku: l.sku, qty: l.qty, amount: l.price, ...(l.uom ? { uom: l.uom } : {}) }))
  const [elines, setElines] = useState<EditLine[]>(() => seed(fromEnquiry ?? open[0]?.id ?? ''))
  const setEnq = (id: string) => { setEnqState(id); setElines(seed(id)) }
  const [f, setF] = useState({ customerId: customerId ?? '', source: 'Email' as EnquirySource, wh: prefs.warehouse !== 'all' ? prefs.warehouse : 'WH-DXB-MAIN' })
  const [lines, setLines] = useState<EditLine[]>([])
  const owner = user.name.split(' ')[0]
  const custOf = (m: 'enquiry' | 'direct', enqId: string, custId: string) => m === 'enquiry' ? idx.data.enquiries.find(x => x.id === enqId)?.customerId : custId
  const [fxp, setFxp] = useState<FxPick>(() => fxPick(idx.data, idx.data.customers.find(c => c.id === custOf(mode, enq, f.customerId))?.currency, today()))
  const resetFx = (custId?: string) => setFxp(fxPick(idx.data, idx.data.customers.find(c => c.id === custId)?.currency, today()))
  const lineFx = fxp.currency === currencyCode() ? undefined : { currency: fxp.currency, rate: pickRate(fxp) }
  const save = () => {
    if (server && mode === 'enquiry') {
      const e = open.find(x => x.id === enq)
      if (!e) return
      void serverAct(() => quoteEnquiryOnServer({ id: e.id, customerId: e.customerId, branchId: idx.whs.get(e.wh)?.branchId ?? idx.data.branches[0]?.id ?? '', ...(idx.whs.get(e.wh) ? { wh: e.wh } : {}),
        lines: elines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}) })) }),
        r => `Quotation ${r.docNo} issued from ${e.no}, valid until ${fmtDate(String(r.validUntil).slice(0, 10))}.`).then(async r => { if (r) { await att.uploadTo('quotation', r.id); openDrawer({ kind: 'quote', id: r.id }, true) } })
      return
    }
    if (server) {
      const branchId = idx.whs.get(f.wh)?.branchId ?? ''
      void serverAct(() => quotationOnServer({ customerId: f.customerId, branchId, wh: f.wh, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount, ...(l.disc ? { disc: l.disc } : {}) })), fx: lineFx }),
        r => `Quotation ${r.docNo} issued, valid until ${fmtDate(String(r.validUntil).slice(0, 10))}.`).then(async r => { if (r) { await att.uploadTo('quotation', r.id); openDrawer({ kind: 'quote', id: r.id }, true) } })
      return
    }
    let qid = ''
    const ok = act(d => {
      const e = mode === 'enquiry' ? d.enquiries.find(x => x.id === enq) ?? fail('Choose an enquiry.')
        : (() => { if (!f.customerId) fail('Choose a customer.'); const e = createEnquiry(d, { ...f, subject: 'Direct quotation', owner, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...lineUnit(l) })) }); audit(d, user.id, e.id, e.no, 'Recorded', `direct quotation via ${e.source}`); return e })()
      const q = quoteEnquiry(d, e.id, { draft: true, by: user.id, fx: { currency: fxp.currency, rate: Number(fxp.rate) } }); qid = q.id
      audit(d, user.id, q.id, q.no, 'Created from ' + e.no); audit(d, user.id, e.id, e.no, 'Quotation prepared', q.no)
    }, 'Draft quotation prepared. Check the prices, then send it.')
    if (ok) openDrawer({ kind: 'quote', id: qid }, true)
  }
  const pick = open.find(e => e.id === enq)
  return (
    <Drawer wide dirty={server && (mode === 'direct' ? lines.length > 0 : !!fromEnquiry)} title="New quotation" subtitle="Quote from a customer's enquiry, or start a direct quote." footer={<Actions><Btn perm={['sales', 'create']} variant="primary" onClick={save} data-testid="qn-save">Prepare quotation</Btn></Actions>}>
      <div className="seg" role="radiogroup" aria-label="Start from">
        <button role="radio" aria-checked={mode === 'enquiry'} className={`seg-btn${mode === 'enquiry' ? ' on' : ''}`} disabled={!open.length} onClick={() => { setMode('enquiry'); resetFx(custOf('enquiry', enq, f.customerId)) }} data-testid="qn-mode-enquiry">{open.length ? `From an enquiry (${open.length} waiting for a quote)` : 'From an enquiry (none waiting for a quote)'}</button>
        <button role="radio" aria-checked={mode === 'direct'} className={`seg-btn${mode === 'direct' ? ' on' : ''}`} onClick={() => { setMode('direct'); resetFx(f.customerId) }} data-testid="qn-mode-direct">{tx('Direct quote')}</button>
      </div>
      {mode === 'enquiry' ? <>
        <div className="form-grid" style={{ marginTop: 12 }}>
          <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.customers.find(c => c.id === custOf(mode, enq, f.customerId))?.currency} testid="qn" />
          <Field label="Enquiry" wide><select value={enq} onChange={e => { setEnq(e.target.value); resetFx(custOf('enquiry', e.target.value, f.customerId)) }} data-testid="qn-enquiry">{open.map(e => <option key={e.id} value={e.id}>{e.no} · {idx.customers.get(e.customerId)?.name} · {e.subject}</option>)}</select></Field>
        </div>
        {pick && server && <><p className="info-note" data-testid="qn-from-enquiry">From enquiry <b>{pick.no}</b>: change any quantity or price, add items or remove lines. The enquiry stays as it was.</p>
          <LineEditor side="sell" lines={elines} onChange={setElines} amountLabel="Unit price" defaultAmount={i => priceFor(idx.data, pick.customerId, i.sku)} fx={lineFx} />
          {elines.length > 0 && <QuoteTotals lines={elines} />}</>}
        {pick && !server && <Section title="Lines from the enquiry"><table className="dt"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Price')}</th></tr></thead>
          <tbody>{pick.lines.map(l => <tr key={l.sku}><td>{l.sku} <span className="muted">{idx.items.get(l.sku)?.name}</span></td><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(l.price)}</td></tr>)}</tbody></table>
          <QuoteTotals lines={pick.lines} />
          {fxp.currency !== currencyCode() && <p className="small"><FxTotal fx={fxp} aed={round2(docValue(pick.lines) * (1 + VAT_RATE))} label={`Quotation total in ${fxp.currency}`} testid="qn-fx-total" /></p>}
          <p className="small muted">You can change prices on the draft before sending it.</p></Section>}
      </> : <>
        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="Customer"><MasterSelect kind="customer" value={f.customerId} onChange={v => { setF({ ...f, customerId: v }); resetFx(v) }} testid="qn-customer"><option value="">Choose…</option>{idx.data.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{f.customerId && <PartyBalance type="customers" id={f.customerId} />}</Field>
          <Field label="Customer asked by"><select value={f.source} onChange={e => setF({ ...f, source: e.target.value as EnquirySource })}>{ENQUIRY_SOURCES.map(s => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Ship from"><MasterSelect kind="warehouse" value={f.wh} onChange={v => setF({ ...f, wh: v })} testid="qn-wh">{idx.data.warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.customers.find(c => c.id === f.customerId)?.currency} testid="qn" />
        </div>
        <LineEditor side="sell" lines={lines} onChange={setLines} amountLabel="Unit price" defaultAmount={i => priceFor(idx.data, f.customerId, i.sku)} fx={lineFx} />
        {lines.length > 0 && <QuoteTotals lines={lines} />}
        {fxp.currency !== currencyCode() && lines.length > 0 && <p className="small"><FxTotal fx={fxp} aed={round2(docValue(lines.map(l => ({ qty: l.qty, price: l.amount ?? 0 }))) * (1 + VAT_RATE))} label={`Quotation total in ${fxp.currency}`} testid="qn-fx-total" /></p>}
      </>}
      {att.picker}
    </Drawer>
  )
}

export function QuoteView({ id }: { id: string }) {
  const { idx, act, openDrawer, busy, user, server, serverAct, can } = useApp()
  const [note, setNote] = useState('')
  const q = idx.data.quotations.find(x => x.id === id)
  if (!q) return <Drawer title="Quotation not found"><p>This quotation no longer exists.</p></Drawer>
  const st = quoteStatus(q)
  const e = idx.data.enquiries.find(x => x.id === q.enquiryId)
  const so = idx.data.salesOrders.find(x => x.id === q.soId)
  // server mode: only the steps the server offers this user
  const may = (a: string) => !server || !!q.actions?.includes(a)
  const accept = () => {
    // the order opens as a copy of the quotation to check and change before it is confirmed (9 Dec)
    if (server) return openDrawer({ kind: 'so-new', fromQuote: q.id })
    if (server) { void serverAct(() => convertQuoteOnServer(q.id, q.wh), r => r.held ? `${q.no} accepted. Sales order ${r.docNo} saved on credit hold: ${r.held} Finance or the Owner can release it from the order.` : `${q.no} accepted. Sales order ${r.docNo} confirmed with the quoted lines.`).then(r => { if (r) openDrawer({ kind: 'so', id: r.id }, true) }); return }
    let soId = ''; if (act(d => { const so = acceptQuote(d, q.id); soId = so.id; audit(d, user.id, q.id, q.no, 'Accepted by customer', so.no); audit(d, user.id, so.id, so.no, 'Created from ' + q.no) }, `${q.no} accepted. Sales order created with the quoted lines.`)) openDrawer({ kind: 'so', id: soId }, true) }
  const checks = quoteChecks(idx.data, q, q.createdBy ?? user.id)
  const mine = quoteChecks(idx.data, q, user.id)
  const send = () => { let needed = false; if (act(d => { needed = !!sendQuote(d, q.id, user.id, note) }, mine.reasons.length ? `${q.no} sent for approval.` : `${q.no} sent to the customer.`)) setNote(''); void needed }
  const net = docValue(q.lines)
  return (
    <Drawer wide del={{ type: 'quotation', id: q.id }} title={<>{q.no} <StatusBadge status={st} /></>} subtitle={<><ProfileLink type="customers" id={q.customerId} /> · {tf('valid until {date}', { date: fmtDate(q.validUntil) })} · {q.owner}</>}
      head={<FlowSteps enquiryId={q.enquiryId} quoteId={q.id} here="quote" />}
      aside={<><PartyBlock title="Customer" id={q.customerId} type="customers" />
        <AsideBlock title="Quotation"><AsideRow label="Issued">{fmtDate(q.date)}</AsideRow><AsideRow label="Valid until">{fmtDate(q.validUntil)}</AsideRow>
          <AsideRow label="Total incl. VAT">{fmtAED(net * (1 + VAT_RATE))}</AsideRow>
          {e && <AsideRow label="Enquiry"><button className="link" onClick={() => openDrawer({ kind: 'enquiry', id: e.id })}>{e.no}</button></AsideRow>}
          {so && <AsideRow label="Sales order"><button className="link" onClick={() => openDrawer({ kind: 'so', id: so.id })}>{so.no}</button></AsideRow>}
          {q.decidedOn && <AsideRow label="Decided">{fmtDate(q.decidedOn)}</AsideRow>}</AsideBlock></>}
      footer={<Actions>
        {st === 'Draft' && <><input className="inline-reason" value={note} onChange={ev => setNote(ev.target.value)} placeholder={tx(mine.reasons.length ? 'Why this price? (for the approver)' : 'Note (optional)')} aria-label={tx('Note')} />
          <Btn perm={['sales', 'create']} variant="primary" icon={<Send size={15} />} disabled={busy} onClick={send} data-testid="quote-send">{mine.reasons.length ? 'Send for approval' : 'Send to customer'}</Btn></>}
        {st === 'Sent' && may('convert') && <Btn perm={['sales', 'create']} variant="primary" icon={<CheckCircle2 size={16} />} disabled={busy} onClick={accept} data-testid="quote-accept"
          // the button says what it does (review 11 Dec, batch 6): on the server it opens the order form with the quoted lines,
          // and the quotation is marked accepted when that order is saved; the demo accepts and makes the order at once
          title={server ? tx('Opens the sales order form with the quoted lines. The quotation is marked accepted when you save the order.') : undefined}>{server ? 'Make sales order' : 'Accept and create sales order'}</Btn>}
        {st === 'Sent' && may('lost') && <Btn perm={['sales', 'create']} variant="ghost" icon={<X size={15} />} onClick={() => server
          ? void serverAct(() => lostQuoteOnServer(q.id, note.trim() || 'Customer declined'), `${q.no} marked as declined.`)
          : act(d => { declineQuote(d, q.id); audit(d, user.id, q.id, q.no, 'Declined by customer') }, `${q.no} marked as declined.`)} data-testid="quote-decline">Customer declined</Btn>}
        {st === 'Sent' && <Btn variant="ghost" icon={<Send size={15} />} onClick={() => printQuote(idx.data, q)} data-testid="quote-print">Print / PDF</Btn>}
        {st === 'Sent' && <WhatsAppButton perm={['sales', 'create']} testid="quote-wa" draft={() => draftForQuote(idx.data, q.id, round2(net * (1 + VAT_RATE)))} />}
        {so && <Btn icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'so', id: so.id })}>{tf('Open {no}', { no: so.no })}</Btn>}
        {st !== 'Sent' && <Btn variant="ghost" icon={<Printer size={15} />} onClick={() => printQuote(idx.data, q)} data-testid="quote-print">Print quotation</Btn>}
        {st === 'Expired' && <span className="muted small"><MessageSquareText size={14} /> {tf('Expired on {date}. Record a new enquiry to quote again.', { date: fmtDate(q.validUntil) })}</span>}
      </Actions>}>
      {q.approvalId && <ApprovalBox approvalId={q.approvalId} />}
      {server && st === 'Sent' && <ProcessBox docType="quotation" id={q.id} no={q.no} proc={q.proc} />}
      <FxLine fx={q.fx} total={round2(net * (1 + VAT_RATE))} what="quotation" />
      {st === 'Draft' || st === 'Awaiting approval' ? <Section title="Quoted lines">
        <table className="dt"><thead><tr><th>{tx('Item')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('List')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Discount')}</th><th className="num">{tx('Margin')}</th><th className="num">{tx('Line total')}</th></tr></thead>
          <tbody>{q.lines.map(l => { const c = checks.lines.find(x => x.sku === l.sku)!; const lim = mine.limit; return <tr key={l.sku}><td><b><ProfileLink type="items" id={l.sku}>{l.sku}</ProfileLink></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtAED(c.list)}</td>
            <td className="num">{st === 'Draft' ? <InlineNumber value={l.price} money label={`Unit price for ${l.sku}`} testid={`qprice-${l.sku}`} onSave={v => act(d => setQuotePrice(d, q.id, l.sku, v, user.id))} /> : fmtAED(l.price)}</td>
            <td className="num"><span className={`q-disc ${c.disc > lim + 1e-9 ? 'over' : ''}`}>{(c.disc * 100).toFixed(1)}%</span></td><td className="num"><span className={`q-disc ${c.margin < rulesMin(idx.data) ? 'over' : ''}`}>{(c.margin * 100).toFixed(1)}%</span></td><td className="num">{fmtAED(l.qty * l.price)}</td></tr> })}</tbody></table>
        <div className="totals"><span>{tx('Net')} {fmtAED(net)}</span><span>{VAT_LABEL} {fmtAED(net * VAT_RATE)}</span><b>{tx('Total')} {fmtAED(net * (1 + VAT_RATE))}</b></div>
        {st === 'Draft' && <p className="small muted">{tf('Your discount limit is {pct}%.', { pct: (mine.limit * 100).toFixed(0) })} {mine.reasons.length ? <b>{mine.reasons.join('. ')}. {tx('Sending will ask for approval.')}</b> : tx('Within your limits: it goes straight to the customer.')}</p>}
      </Section> : <Section title="Quoted lines"><Lines lines={q.lines} /></Section>}
      <Attachments docType="quotation" docId={q.id} canAdd={can('sales', 'create')} />
      <History docId={q.id} kind="quotation" />
      {q.validUntil < today() && q.status === 'Sent' && <p className="muted small">{tx('This quotation has passed its validity date.')}</p>}
    </Drawer>
  )
}
