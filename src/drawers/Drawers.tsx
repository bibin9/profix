import { ItemLedgersForm } from './ItemLedgers'
import { FamilyExtendForm } from './FamilyExtend'
import { SRNNew, SRNView } from './Selling'
import { TransferRequestNew } from './TransferRequest'
import { StockFigureDocs } from './StockFigure'
import { BankDrawer } from '../pages/ServerMasters'
import { BOMView, BOMNew, WOView, WONew } from './Manufacturing'
import { ProjectView, ProjectNew, TimeNew, ServiceView, ServiceNew } from './Projects'
import { ServerProjectView, ServerProjectNew, ServerTimeNew, ServerServiceView, ServerServiceNew, ServerTaskEdit } from './ServerProjects'
import { SERVER } from '../lib/server'
import { Keep } from '../components/Keep'
import { ServerMRView, ServerMRCopy, ServerRFQView } from '../pages/ServerProcurement'
import { AssetView, AssetNew, ClaimView, ClaimNew } from './Control'
import { PDCView, PDCNew } from './Cheques'
import { STEView, STENew, LCVView, LCVNew } from './StockDocs'
import { useApp, type DrawerSpec } from '../lib/store'
import { DrawerFull, DrawerTop, DrawerTxn } from '../components/ui'
import { DrawerSpecOf } from '../components/drawerSpec'
import { DrawerReset } from '../components/drawerReset'
import { useState } from 'react'
import { ItemDrawer, TransferNew, TransferView, PONew, POView, SONew, SOView, InvoiceView, OpeningView } from './Docs'
import { OlderDoc } from './OlderDoc'
import { DealView, DealNew } from './Deals'
import { PartyPage } from './Profile'
import { LeadView, LeadForm, ActivityForm } from './Crm'
import { LeadImport, LeadMerge } from './CrmLeads'
import { CustomerMerge } from './CustomerMore'
import { CampaignForm } from '../components/CampaignFields'
import { MessageForm } from '../components/Conversation'
import { TicketNew, TicketView } from './Tickets'
import { ContactForm } from '../components/ContactFields'
import { ReceiptNew, DocPick } from './Direct'
import { SOInvoiceAmend, GRNNew, GRNView, GRNMulti, DirectReturnNew, DNNew } from './AnyStage'
import { SalesMulti } from './SalesMulti'
import { DNView } from '../pages/DeliveryNotes'
import { BillMulti, QuoteMulti, ReturnMulti } from './CombinePending'
import { EnquiryView, EnquiryNew, QuoteNew, QuoteView } from './Quotes'
import { MRView, MRNew, RFQView, RFQNew, RFQAddSuppliers, PRNView, PRNNew } from './Buying'
import { ReturnRequestView } from './ReturnRequest'
import { BillView, BillNew, SupplierPay, PaymentView, JournalView, JournalNew, WaitingReceipts } from './Books'
import { VatBox } from './VatBox'
import { EmployeeView, LeaveNew, PayrollView, Payslip } from './People'
import { DepositView } from './Deposit'
import { OrderAdvanceNew } from './OrderAdvance'
import { PostingDraftView, DraftLoader } from './PostingDraft'
import { CountEdit } from './StockCount'
import { ItemForm, PartyForm, WarehouseForm, BranchForm, LocationEdit, AccountForm, AccountEditForm, GroupForm, UnitForm, SalesmanForm } from './Masters'

/** Entry screens with item or amount lines: full screen like a Tally voucher. Views, previews and small forms stay side panels. */
const FULL = new Set<DrawerSpec['kind']>(['so-new', 'invoice-new', 'quote-new', 'quote-edit', 'enquiry-new', 'enquiry-edit', 'po-new', 'journal-new', 'transfer-new', 'transfer-request-new', 'mr-new', 'rfq-new', 'srn-new', 'prn-new', 'pdc-new', 'ste-new', 'lcv-new', 'count-new'])
/** UAT 11 Dec (one screen per task): a purchase bill, a supplier payment and a customer receipt open as a side panel over
 *  the screen they are raised from. The full-screen voucher stays for the Tally keys (F9, F5, F6) and the addresses
 *  #/finance/bills/new, #/finance/supplier-payments/new and #/finance/receipts/new, which ask for it with full. */
const PANEL_FIRST = new Set<DrawerSpec['kind']>(['bill-new', 'receipt-new', 'supplier-pay'])
const isFull = (d: DrawerSpec) => FULL.has(d.kind) || (PANEL_FIRST.has(d.kind) && 'full' in d && !!d.full)
/** BR-90 (client list, 15 Dec): every sales, purchase, stock and finance document opens at the full window width, when it is
 *  made and when it is opened saved, and its line table takes the extra width. Masters, "+ New" popups and other records
 *  (deals, leads, projects, people) keep their sizes. */
const TXN = new Set<DrawerSpec['kind']>([
  // sales
  'enquiry', 'enquiry-new', 'enquiry-edit', 'quote', 'quote-new', 'quote-edit', 'quote-multi', 'so', 'so-new', 'so-multi', 'invoice', 'invoice-new', 'dn-new', 'dn', 'srn', 'srn-new',
  // purchase
  'mr', 'mr-new', 'rfq', 'rfq-new', 'rfq-ask', 'po', 'po-new', 'grn', 'grn-new', 'grn-multi', 'bill', 'bill-new', 'bill-multi', 'prn', 'prn-new', 'ret-direct', 'return-multi',
  // stock
  'transfer', 'transfer-new', 'transfer-request-new', 'ste', 'ste-new', 'count-new', 'lcv', 'lcv-new', 'opening',
  // finance
  'receipt-new', 'supplier-pay', 'payment', 'posting-draft', 'journal', 'journal-new', 'pdc', 'pdc-new', 'claim', 'claim-new',
  // the first step of a goods receipt or a return: pick the order or invoice it comes from
  'doc-pick',
  // client feedback 16 Dec (4d): the item, customer, supplier and employee profiles open at the full window width too
  'item', 'party', 'profile', 'employee',
  // client feedback 16 Dec ("all the screens they want"): every other record and form opens at the full window width as
  // well: masters, CRM, projects, assets, manufacturing, HR. A "+ New" popup over a document stays a popup (quick).
  'item-new', 'item-edit', 'party-new', 'party-edit', 'warehouse-new', 'warehouse-edit', 'unit-new', 'branch-new', 'branch-edit', 'account-new', 'bank-new', 'salesman-new', 'account', 'group',
  'deal', 'deal-new', 'deal-edit', 'lead', 'lead-new', 'lead-import', 'lead-merge', 'customer-merge', 'campaign-new', 'contact-new', 'activity-new', 'message-new', 'ticket', 'ticket-new', 'wo', 'wo-new', 'bom', 'bom-new', 'project', 'project-new', 'project-edit', 'time-new', 'time-edit', 'service', 'service-new', 'service-edit', 'task-edit',
  // client, 27 Dec: a deposit or an advance and a return request open at the full window width, as every other record does
  'deposit', 'retreq',
  // client, 28 Dec: so does adding variants to a family
  'family-extend',
  'asset', 'asset-new', 'asset-edit', 'grni', 'vat-box', 'stock-figure', 'leave-new', 'payroll', 'payslip'])

/** Screens that create a transaction: Reset (start the form again) and Cancel sit beside Save (9 Dec request).
 *  Masters and their "+ New" popups are not in it; nor are views of saved documents. */
const CREATE = new Set<DrawerSpec['kind']>([...FULL, ...PANEL_FIRST, 'rfq-ask', 'invoice-new', 'deal-new', 'deal-edit', 'wo-new', 'bom-new', 'project-new', 'time-new', 'service-new', 'asset-new', 'claim-new', 'leave-new', 'lead-new', 'ticket-new', 'activity-new'])
const isCreate = (d: DrawerSpec) => CREATE.has(d.kind) && !('id' in d && d.id)

/** The open drawers, newest on top. Those underneath stay mounted but hidden, so a half-filled document keeps its
 *  entries while a "+ New …" form or a linked record is open on top of it. */
export function Drawers() {
  const { drawers } = useApp()
  // Reset starts a create form again: its component is mounted afresh, as when it was first opened
  const [resets, setResets] = useState<Record<string, number>>({})
  if (!drawers.length) return null
  // the top drawer, plus each one underneath a drawer opened with keep
  let from = drawers.length - 1
  while (from > 0 && drawers[from].keep) from--
  return <>{drawers.map((d, i) => {
    const top = i === drawers.length - 1
    // a "+ New …" popup or a linked record opened on top (keep) leaves the document underneath in view, dimmed and
    // inert, so the user still sees the invoice or order they are filling in (8 Dec: "new item not coming properly")
    const under = !top && drawers[drawers.length - 1].keep
    const id = i + ':' + JSON.stringify(d)
    const n = resets[id] ?? 0
    const reset = isCreate(d) ? () => setResets(r => ({ ...r, [id]: (r[id] ?? 0) + 1 })) : null
    return <DrawerTop.Provider key={id} value={top}><DrawerFull.Provider value={isFull(d)}><DrawerTxn.Provider value={TXN.has(d.kind)}><DrawerReset.Provider value={reset}><DrawerSpecOf.Provider value={d}><Keep panel shown={i >= from}><div style={{ display: top || under ? 'contents' : 'none' }} inert={!top} aria-hidden={top ? undefined : true} data-under={under || undefined}>{one(d, 'd' + i + (n ? 'r' + n : ''))}</div></Keep></DrawerSpecOf.Provider></DrawerReset.Provider></DrawerTxn.Provider></DrawerFull.Provider></DrawerTop.Provider>
  })}</>
}
function one(d: DrawerSpec, k: string) {
  switch (d.kind) {
    case 'item': return <ItemDrawer key={k} sku={d.sku} />
    case 'item-new': return <ItemForm key={k} pick={d.pick} typed={d.typed} family={d.family} />
    case 'item-edit': return <ItemForm key={k} sku={d.sku} />
    case 'family-extend': return <FamilyExtendForm key={k} sku={d.sku} />
    case 'item-ledgers': return <ItemLedgersForm key={k} sku={d.sku} family={d.family} />
    case 'transfer': return <OlderDoc key={k} kind="transfer" id={d.id}><TransferView id={d.id} /></OlderDoc>
    case 'transfer-new': return <TransferNew key={k} preset={d.preset} edit={d.edit} start={d.copy?.form} />
    case 'transfer-request-new': return <TransferRequestNew key={k} preset={d.preset} edit={d.edit} start={d.copy?.form} />
    case 'po': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <POView id={d.id} draft={x} />}</DraftLoader> : <OlderDoc key={k} kind="po" id={d.id}><POView id={d.id} /></OlderDoc>
    case 'po-new': return <PONew key={k} preset={d.preset} amend={d.amend} start={d.copy?.form} />
    case 'so': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => x.amend?.type === 'sales_invoice' ? <SOInvoiceAmend soId={d.id} draft={x} /> : <SOView id={d.id} draft={x} />}</DraftLoader> : <OlderDoc key={k} kind="so" id={d.id}><SOView id={d.id} /></OlderDoc>
    case 'so-new': return <SONew key={k} fromQuote={d.fromQuote} customerId={d.customerId} amend={d.amend} declines={d.declines} accepted={d.accepted} start={d.copy?.form} />
    case 'deal': return <DealView key={k} id={d.id} />
    case 'deal-edit': return <DealNew key={k} editId={d.id} />
    case 'contact-new': return <ContactForm key={k} pick={d.pick} typed={d.typed} partyId={d.partyId} />
    case 'ticket': return <TicketView key={k} id={d.id} />
    case 'ticket-new': return <TicketNew key={k} id={d.id} preset={d.preset} />
    case 'message-new': return <MessageForm key={k} about={d.about} note={d.note} />
    case 'deal-new': return <DealNew key={k} preset={d.preset} />
    case 'invoice-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <SONew direct postingDraft={x} />}</DraftLoader> : <SONew key={k} direct customerId={d.customerId} start={d.copy?.form} />
    case 'receipt-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <ReceiptNew draft={x} />}</DraftLoader> : <ReceiptNew key={k} customerId={d.customerId} invoiceIds={d.invoiceIds} start={d.copy?.form} />
    case 'doc-pick': return <DocPick key={k} kind={d.for} />
    case 'grn': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <GRNView id={d.id} draft={x} />}</DraftLoader> : <OlderDoc key={k} kind="grn" id={d.id}><GRNView id={d.id} /></OlderDoc>
    case 'grn-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <GRNNew draft={x} />}</DraftLoader> : <GRNNew key={k} supplierId={d.supplierId} start={d.copy?.form} />
    case 'grn-multi': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <GRNMulti draft={x} />}</DraftLoader> : <GRNMulti key={k} supplierId={d.supplierId} poId={d.poId} fromForm={d.fromForm} />
    case 'ret-direct': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <DirectReturnNew kind={d.for} draft={x} />}</DraftLoader> : <DirectReturnNew key={k} kind={d.for} partyId={d.partyId} start={d.copy?.form} />
    case 'dn-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <DNNew draft={x} />}</DraftLoader> : <DNNew key={k} customerId={d.customerId} fromQuote={d.fromQuote} start={d.copy?.form} />
    case 'dn': return <DNView key={k} id={d.id} />
    case 'so-multi': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <SalesMulti mode={d.mode} draft={x} />}</DraftLoader> : <SalesMulti key={k} mode={d.mode} customerId={d.customerId} soId={d.soId} fromForm={d.fromForm} start={d.start} />
    case 'bill-multi': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <BillMulti draft={x} />}</DraftLoader> : <BillMulti key={k} supplierId={d.supplierId} poIds={d.poIds} fromForm={d.fromForm} />
    case 'quote-multi': return <QuoteMulti key={k} customerId={d.customerId} fromForm={d.fromForm} />
    case 'return-multi': return d.draftOf ? <DraftLoader key={k} id={d.draftOf}>{x => <ReturnMulti side={d.side} draft={x} />}</DraftLoader> : <ReturnMulti key={k} side={d.side} partyId={d.partyId} fromForm={d.fromForm} />
    case 'lead': return <LeadView key={k} id={d.id} />
    case 'lead-new': return <LeadForm key={k} id={d.id} />
    case 'lead-import': return <LeadImport key={k} />
    case 'customer-merge': return <CustomerMerge key={k} id={d.id} />
    case 'lead-merge': return <LeadMerge key={k} id={d.id} from={d.from} />
    case 'campaign-new': return <CampaignForm key={k} pick={d.pick} typed={d.typed} />
    case 'activity-new': return <ActivityForm key={k} id={d.id} due={d.due} time={d.time} subject={d.subject} type={d.type} related={d.related} />
    case 'enquiry': return <EnquiryView key={k} id={d.id} />
    case 'enquiry-new': return <EnquiryNew key={k} customerId={d.customerId} start={d.copy?.form} />
    case 'enquiry-edit': return <EnquiryNew key={k} editId={d.id} />
    case 'quote-new': return <QuoteNew key={k} reviseId={d.revise} fromEnquiry={d.fromEnquiry} customerId={d.customerId} items={d.items} start={d.copy?.form} />
    case 'quote-edit': return <QuoteNew key={k} editId={d.id} />
    case 'quote': return <OlderDoc key={k} kind="quote" id={d.id}><QuoteView id={d.id} /></OlderDoc>
    case 'mr': return SERVER ? <ServerMRView key={k} id={d.id} /> : <MRView key={k} id={d.id} />
    case 'mr-new': return SERVER ? <ServerMRCopy key={k} start={d.copy?.form} /> : <MRNew key={k} start={d.copy?.form} />
    case 'rfq': return SERVER ? <ServerRFQView key={k} id={d.id} /> : <RFQView key={k} id={d.id} />
    case 'rfq-new': return <RFQNew key={k} start={d.copy?.form} />
    case 'rfq-ask': return <RFQNew key={k} preset={d.preset} />
    case 'rfq-suppliers': return <RFQAddSuppliers key={k} id={d.id} no={d.no} invited={d.invited} />
    case 'prn': return <PRNView key={k} id={d.id} />
    case 'retreq': return <ReturnRequestView key={k} id={d.id} />
    case 'ste': return <OlderDoc key={k} kind="ste" id={d.id}><STEView id={d.id} /></OlderDoc>
    case 'ste-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <STENew purpose={d.purpose} draft={x} />}</DraftLoader> : <STENew key={k} purpose={d.purpose} projectId={d.projectId} branchId={d.branchId} start={d.copy?.form} />
    case 'lcv': return <LCVView key={k} id={d.id} />
    case 'lcv-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <LCVNew draft={x} />}</DraftLoader> : <LCVNew key={k} receiptNo={d.receiptNo} start={d.copy?.form} />
    case 'pdc': return <PDCView key={k} id={d.id} />
    case 'wo': return <WOView key={k} id={d.id} />
    case 'wo-new': return <WONew key={k} bomId={d.bomId} edit={d.edit} start={d.copy?.form} />
    case 'bom': return <BOMView key={k} id={d.id} />
    case 'bom-new': return <BOMNew key={k} pick={d.pick} start={d.copy?.form} />
    case 'project': return SERVER ? <ServerProjectView key={k} id={d.id} /> : <ProjectView key={k} id={d.id} />
    case 'project-new': return SERVER ? <ServerProjectNew key={k} /> : <ProjectNew key={k} />
    case 'time-new': return SERVER ? <ServerTimeNew key={k} projectId={d.projectId} /> : <TimeNew key={k} projectId={d.projectId} />
    case 'project-edit': return <ServerProjectNew key={k} editId={d.id} />
    case 'time-edit': return <ServerTimeNew key={k} editId={d.id} />
    case 'service': return SERVER ? <ServerServiceView key={k} id={d.id} /> : <ServiceView key={k} id={d.id} />
    case 'service-new': return SERVER ? <ServerServiceNew key={k} /> : <ServiceNew key={k} />
    case 'service-edit': return <ServerServiceNew key={k} editId={d.id} />
    case 'task-edit': return <ServerTaskEdit key={k} id={d.id} />
    case 'asset': return <AssetView key={k} id={d.id} />
    case 'asset-new': return <AssetNew key={k} />
    case 'asset-edit': return <AssetNew key={k} editId={d.id} />
    case 'claim': return <ClaimView key={k} id={d.id} />
    case 'claim-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf}>{x => <ClaimNew draft={x} />}</DraftLoader> : <ClaimNew key={k} start={d.copy?.form} />
    case 'pdc-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <PDCNew direction={d.direction} draft={x} />}</DraftLoader> : <PDCNew key={k} direction={d.direction} partyId={d.partyId} start={d.copy?.form} />
    case 'srn': return <OlderDoc key={k} kind="srn" id={d.id}><SRNView id={d.id} /></OlderDoc>
    case 'srn-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <SRNNew invoiceId={d.invoiceId} draft={x} />}</DraftLoader> : <SRNNew key={k} invoiceId={d.invoiceId} />
    case 'prn-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <PRNNew poId={d.poId} draft={x} />}</DraftLoader> : <PRNNew key={k} poId={d.poId} />
    case 'invoice': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <InvoiceView id={d.id} draft={x} />}</DraftLoader> : <InvoiceView key={k} id={d.id} />
    case 'opening': return <OpeningView key={k} id={d.id} />
    case 'party': return <PartyPage key={k} type={d.type} id={d.id} />
    // a link to a "profile" is turned into the one page when it is opened (lib/recordPage); this keeps one that was not
    case 'profile': return d.of.type === 'items' ? <ItemDrawer key={k} sku={d.of.id} /> : <PartyPage key={k} type={d.of.type} id={d.of.id} />
    case 'party-new': return <PartyForm key={k} type={d.type} pick={d.pick} typed={d.typed} trn={d.trn} />
    case 'party-edit': return <PartyForm key={k} type={d.type} id={d.id} />
    case 'warehouse-new': return <WarehouseForm key={k} pick={d.pick} typed={d.typed} />
    case 'unit-new': return <UnitForm key={k} pick={d.pick} compound={d.compound} typed={d.typed} />
    case 'branch-new': return <BranchForm key={k} pick={d.pick} typed={d.typed} />
    case 'branch-edit': return <LocationEdit key={k} of="branch" id={d.id} />
    case 'warehouse-edit': return <LocationEdit key={k} of="warehouse" id={d.id} />
    case 'account-new': return <AccountForm key={k} pick={d.pick} type={d.type} groupId={d.groupId} typed={d.typed} />
    case 'bank-new': return <BankDrawer key={k} pick={d.pick} typed={d.typed} />
    case 'salesman-new': return <SalesmanForm key={k} pick={d.pick} typed={d.typed} />
    case 'account': return <AccountEditForm key={k} code={d.code} />
    case 'group': return <GroupForm key={k} id={d.id} parentId={d.parentId} />
    case 'bill': return <BillView key={k} id={d.id} />
    case 'bill-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <BillNew draft={x} />}</DraftLoader> : <BillNew key={k} poId={d.poId} supplierId={d.supplierId} einv={d.einv} start={d.copy?.form} />
    case 'grni': return <WaitingReceipts key={k} />
    case 'vat-box': return <VatBox key={k} {...d} />
    case 'stock-figure': return <StockFigureDocs key={k} sku={d.sku} wh={d.wh} figure={d.figure} />
    case 'supplier-pay': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <SupplierPay draft={x} />}</DraftLoader> : <SupplierPay key={k} supplierId={d.supplierId} billId={d.billId} start={d.copy?.form} />
    case 'payment': return <PaymentView key={k} id={d.id} />
    case 'journal': return <JournalView key={k} id={d.id} />
    case 'journal-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf} amend={d.amendPosted}>{x => <JournalNew draft={x} />}</DraftLoader> : <JournalNew key={k} start={d.copy?.form} />
    case 'posting-draft': return <PostingDraftView key={k} id={d.id} />
    case 'employee': return <EmployeeView key={k} id={d.id} />
    case 'leave-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf}>{x => <LeaveNew draft={x} />}</DraftLoader> : <LeaveNew key={k} empId={d.empId} />
    case 'count-new': return d.draftOf ? <DraftLoader key={k} id={d.draftOf}>{x => <CountEdit draft={x} />}</DraftLoader> : null
    case 'payroll': return <PayrollView key={k} id={d.id} />
    case 'payslip': return <Payslip key={k} runId={d.runId} empId={d.empId} />
    case 'deposit': return <DepositView key={k} side={d.side} id={d.id} />
    case 'order-advance': return <OrderAdvanceNew key={k} side={d.side} id={d.id} />
  }
}
