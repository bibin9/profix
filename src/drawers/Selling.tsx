import { CostCentreShown } from '../components/CostCentreField'
import { DocNotes } from '../components/DocNotes'
import { LotLines } from '../components/BatchBoxes'
import { ProgressStrip } from './ProgressPanel'
import { DocWhatsApp } from '../components/WhatsApp'
import { AdjustTotals, adjustSum, roundShown, useAdjust, type AdjustForm } from '../components/Adjust'
import { creditRoundLeft } from '../lib/docTotals'
import { useItemRate } from '../lib/priceTax'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { ReturnedTogether } from './CombinePending'
import { draftTitle } from '../lib/draftTitle'
import { t as tx, tf, tAttr } from '../lib/i18n'
import { ServerPostings } from './AnyStage'
import { FxLine } from './Fx'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { useState } from 'react'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { Undo2, Eye } from 'lucide-react'
import { useApp } from '../lib/store'
import { creditNoteOnServer, productWording, isReturnRequest, asDraft, type DraftEdit } from '../lib/server'
import { WarrantyTick } from './ReturnRequest'
import { Drawer, Field, Section, StatusBadge } from '../components/ui'
import { Actions, Btn, Postings, SaveNeeds } from './common'
import { History } from '../components/Approvals'
import { createSalesReturn, returnableOnInvoice } from '../lib/selling'
import { printDocument, printedHtml } from '../lib/printDoc'
import { EmailButton } from '../components/EmailDoc'
import { fmtAED, fmtDate, fmtQty, round2 } from '../lib/util'
import { VAT_RATE } from '../lib/engine'
import { EInvoicePanel } from '../pages/EInvoicing'
import { RecordDetails } from '../components/RecordDetails'
import { docFile } from '../lib/fileName'

export function SRNNew({ invoiceId, draft }: { invoiceId: string; draft?: DraftEdit }) {
  const { idx, act, openDrawer, user, server, serverAct } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? {}) as Partial<{ invoiceId: string; qty: Record<string, string>; reason: string; warranty: boolean; adj: AdjustForm }>
  const inv = idx.data.invoices.find(i => i.id === (df.invoiceId ?? invoiceId))
  const can = inv ? returnableOnInvoice(idx.data, inv.id) : []
  const [qty, setQty] = useState<Record<string, string>>(df.qty ?? {})
  const [reason, setReason] = useState(df.reason ?? '')
  const [warranty, setWarranty] = useState(df.warranty ?? false)
  // BRD v1.3, BR-79: the customer's return note or photos, attached while the return is entered
  const att = usePendingFiles('sell')
  // client 26 Dec: the round-off of the credit note, typed freely; until then the credit of everything left gives back what is left of the invoice's
  const rateFor = useItemRate('sell', inv?.customerId)
  const nq = (l: { sku: string }) => Number(qty[l.sku]) || 0
  const adj = useAdjust(df.adj, { roundOff: inv && can.length > 0 && can.every(l => Math.abs(nq(l) - l.left) < 1e-9) ? creditRoundLeft(idx.data, inv.id) : 0 })
  const lineOf = (sku: string) => inv?.lines?.find(x => x.sku === sku)
  const sum = adjustSum(can.map(l => { const x = lineOf(l.sku), s = x?.qty ? round2((x.docShare ?? 0) * nq(l) / x.qty) : 0; return { net: round2(round2(nq(l) * l.price) + s), share: s, rate: inv?.zeroRated ? 0 : x?.lineNet && x.lineVat != null ? Math.round(x.lineVat / x.lineNet * 1000) / 1000 : rateFor(l.sku) } }), adj)
  if (!inv) return <Drawer title="Invoice not found"><p>This invoice no longer exists.</p></Drawer>
  const net = can.reduce((s, l) => s + (Number(qty[l.sku]) || 0) * l.price, 0)
  const save = () => {
    if (server) {
      // PROfixs save concept (BR-104 stage 3): Save keeps the return as a draft; Submit takes the goods back and issues the credit note
      void serverAct(() => asDraft({ docType: 'credit_note', form: { invoiceId: inv.id, qty, reason, warranty, adj: adj.form }, summary: { party: idx.customers.get(inv.customerId)?.name ?? '', amount: sum.total, date: new Date().toISOString().slice(0, 10), text: [inv.no, reason.trim(), can.filter(l => Number(qty[l.sku]) > 0).map(l => `${qty[l.sku]} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
        () => creditNoteOnServer(inv.id, can.map(l => ({ sku: l.sku, qty: Number(qty[l.sku]) || 0 })), reason.trim(), warranty, adj.sent.roundOff)), r => Number(r.creditNote.refundDue ?? 0) > 0 ? `Goods received back. Credit note ${r.creditNote.docNo} issued. ${fmtAED(Number(r.creditNote.refundDue))} more than the invoice still owed is held as the customer's credit: Apply advance on their next invoice uses it.` : `Goods received back. Credit note ${r.creditNote.docNo} issued and set off against the invoice.`)
        .then(async r => { if (r && isReturnRequest(r)) { await att.uploadTo('return_request', r.returnRequest.id); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, true); return } if (r) { await att.uploadTo('credit_note', r.creditNote.id); openDrawer({ kind: 'srn', id: r.creditNote.id }, true) } })
      return
    }
    let id = ''; if (act(d => { id = createSalesReturn(d, { invoiceId: inv.id, lines: can.map(l => ({ sku: l.sku, qty: Number(qty[l.sku]) || 0 })), reason }, user.id).id }, () => 'Goods received back. Credit note issued and set off against the invoice.')) openDrawer({ kind: 'srn', id }, true) }
  return (
    <Drawer wide title={draftTitle(draft, 'sales return', `Return goods on ${inv.no}`)} subtitle={<><ProfileLink type="customers" id={inv.customerId} /> · the stock goes back into the warehouse and a credit note reverses the sale and its VAT</>}
      footer={<Actions><SaveNeeds needs={[!can.some(l => nq(l) > 0) && 'a quantity to return']} /><Btn perm={server ? ['finance', 'create'] : ['sales', 'post']} variant="primary" icon={<Undo2 size={16} />} disabled={!can.some(l => nq(l) > 0)} onClick={save} data-testid="srn-save">{server ? 'Save' : 'Receive return and issue credit note'}</Btn></Actions>}>
      <Section title="What came back">
        <table data-qcols="4 5 7" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Invoiced')}</th><th className="num">{tx('Already returned')}</th><th className="num">{tx('Unit price')}</th><th className="num">{tx('Return now')}</th></tr></thead>
          <tbody>{can.map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="num">{fmtQty(l.invoiced)}</td><td className="num">{fmtQty(l.returned)}</td><td className="num">{fmtAED(l.price)}</td>
            <td className="num"><input type="number" min={0} max={l.left} value={qty[l.sku] ?? ''} placeholder="0" style={{ width: 80 }} disabled={!l.left} onChange={e => setQty({ ...qty, [l.sku]: e.target.value })} data-testid={`srn-qty-${l.sku}`} aria-label={`Return quantity for ${l.sku}`} /></td></tr>)}</tbody></table>
        {server ? <AdjustTotals sum={sum} a={adj} id="srn" testid="srn-totals" grand="Credit note" noDiscount fx={inv.fx} />
          : <div className="totals"><span>{tx('Net')} {fmtAED(net)}</span><span>VAT 5% {fmtAED(net * VAT_RATE)}</span><b>{tx('Credit note')} {fmtAED(net * (1 + VAT_RATE))}</b></div>}
      </Section>
      <div className="form-grid"><Field label="Reason" wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('e.g. damaged in delivery, wrong item, surplus')} data-testid="srn-reason" /></Field></div>
      <WarrantyTick value={warranty} set={setWarranty} />
      {att.picker}
    </Drawer>
  )
}

export function SRNView({ id }: { id: string }) {
  const { idx, openDrawer, can, server } = useApp()
  const r = (idx.data.salesReturns ?? []).find(x => x.id === id)
  if (!r) return <Drawer title="Return not found"><p>This return no longer exists.</p></Drawer>
  const inv = idx.data.invoices.find(i => i.id === r.invoiceId)
  const print = () => printDocument(idx.data, { kind: 'credit-note', no: r.creditNoteNo, date: r.date, customerId: r.customerId, lines: r.lines, roundOff: r.roundOff, meta: [['Against invoice', inv?.no ?? ''], ['Invoice date', inv ? fmtDate(inv.date) : ''], ['Return note', r.no]], note: inv ? `Reason: ${r.reason}. This credit note reduces the amount due on ${inv.no}.` : `Reason: ${r.reason}. This credit is held on the customer's account against future invoices or for refund.`, rate: inv?.zeroRated ? 0 : undefined, ...(inv?.fx ? { fx: inv.fx } : {}) })
  return (
    <Drawer wide del={{ type: 'credit_note', id: r.id }} title={<>{r.creditNoteNo} <StatusBadge status="Credited" /></>} subtitle={<>{r.no} · <ProfileLink type="customers" id={r.customerId} /></>}
      head={<ProgressStrip items={[['Date', fmtDate(r.date)], ['Received into', idx.whs.get(r.wh)?.name], ['Reason', r.reason], ...(r.costCentre ? [['Cost centre', <CostCentreShown key="cc" cc={r.costCentre} testid="srn-cc-view" />] as [string, React.ReactNode]] : []), ['Net', fmtAED(r.net)], ['VAT 5%', fmtAED(r.vat)], ...(r.docDiscount ? [['Discount given back', <span key="d" data-testid="srn-view-discount">{fmtAED(r.docDiscount)}</span>] as [string, React.ReactNode]] : []), ...(r.roundOff ? [['Round off', <span key="r" data-testid="srn-view-round-off">{roundShown(r.roundOff)}</span>] as [string, React.ReactNode]] : []), ['Credit note total', <b key="t">{fmtAED(r.total)}</b>], ['Against invoice', inv?.no ?? 'None: returned without an invoice']]} of={!!r.invoiceId && { type: 'credit_note', id: r.id }} testid="srn-progress" />}
      top={<><Btn icon={<Eye size={16} />} onClick={print} data-testid="srn-print">Preview / PDF</Btn>
        {/* BR-108 (20 Dec): Email with the credit note's PDF */}
        <EmailButton perm={['sales', 'view']} testid="srn-email" vars={() => { const c = idx.customers.get(r.customerId); return { party: c?.name ?? '', contact: c?.contact ?? '', docNo: r.creditNoteNo, date: fmtDate(r.date), amount: fmtAED(r.total), company: idx.data.company.name } }} pdf={() => printedHtml(print)} doc={server ? { type: 'credit_note', id: r.id } : undefined}
          draft={() => { const c = idx.customers.get(r.customerId); return { to: c?.email ?? '', subject: `Credit note ${r.creditNoteNo}`, attachment: `${docFile(idx.data.company, { no: r.creditNoteNo, party: c?.name, type: 'Tax Credit Note', date: r.date })}.pdf`,
            body: `Dear ${c?.contact || c?.name || 'customer'},\n\nPlease find attached our credit note ${r.creditNoteNo} dated ${fmtDate(r.date)} for ${fmtAED(r.total)}${inv ? `, against invoice ${inv.no}` : ''}.\n\nKind regards,\n${idx.data.company.name}` } }} />
        <DocWhatsApp perm={['sales', 'view']} testid="srn-wa" print={print} doc={() => ({ label: 'Credit note', fileType: 'Tax Credit Note', no: r.creditNoteNo, docId: r.id, date: fmtDate(r.date), amount: fmtAED(r.total), customerId: r.customerId })} /></>}
      footer={<Actions>{inv && <Btn onClick={() => openDrawer({ kind: 'invoice', id: inv.id })}>{tf('Open invoice {no}', { no: inv.no })}</Btn>}</Actions>}>
      <FxLine fx={inv?.fx} total={r.total} what="credit note" />
      <ReturnedTogether side="customer" id={r.id} />
      <Section title="Goods back in stock">
        <div className="dt-scroll lines-scroll"><table data-qcols="4" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Qty')}</th><th className="num">{tx('Price')}</th><th className="num">{tx('Back at cost')}</th></tr></thead>
          <tbody>{r.lines.map(l => <tr key={l.sku}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td data-stack-label={tx('Qty')} className="num"><span>{fmtQty(l.qty)}</span><LotLines sku={l.sku} batches={l.batches} testid={`srn-lot-${l.sku}`} /></td><td data-stack-label={tx('Price')} className="num">{fmtAED(l.price)}</td><td data-stack-label={tx('Back at cost')} className="num">{fmtAED(l.cost)}</td></tr>)}</tbody></table></div>
      </Section>
      <EInvoicePanel kind="credit-note" docId={r.id} date={r.date} />
      <Attachments docType="credit_note" docId={r.id} canAdd={can('sales', 'create') || can('finance', 'create')} />
      <RelatedDocs type="credit" id={r.id} />
      <DocNotes kind="credit_note" id={r.id} />
      <RecordDetails><Section title={productWording('Finance posting (illustrative)')}>{server ? <ServerPostings sourceId={r.id} /> : <Postings sourceId={r.id} />}</Section>
      <History docId={r.id} kind="credit_note" /></RecordDetails>
    </Drawer>
  )
}
