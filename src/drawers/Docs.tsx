import { docPictures } from '../components/ItemPicture'
import { unitBarcodes } from '../lib/barcodes'
import { DocNotes } from '../components/DocNotes'
import { Packs } from '../components/Packs'
import { BatchBoxes, LotLines } from '../components/BatchBoxes'
import { takesBatch, type Lot } from '../lib/lots'
import { fitPick, pickOf } from '../lib/batchPick'
import { BatchSaid, useBatchLedger } from '../components/BatchPick'
import type { OutLine } from '../lib/server'
import { lineDescs } from '../lib/itemFacts'
import { ownFirstStore } from '../components/CrmFields'
import { InvoiceSettled } from './InvoiceSettled'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { t as tx, tCount, tf, tStatus, tAttr } from '../lib/i18n'
import { draftTitle, keptDate } from '../lib/draftTitle'
import { PendingForParty } from './CombinePending'
import { PartyDetails, PartyLines } from './PartyDetails'
import { customerStage, stageNote, stagesOf } from '../lib/partyStage'
import { linesEntered } from '../lib/unsavedDrafts'
import { tGoods } from '../lib/goodsWords'
import { phoneShown } from '../lib/phone'
import { printSalesOrder } from '../lib/salesPrint'
import { printPurchaseOrder } from '../lib/purchasePrint'
import { returnable } from '../lib/buying'
import { serverMoveDoc } from '../lib/movedoc'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { ApplyAdvancePanel } from './Advance'
import { riskPolicyOf, supplierOptions } from '../lib/ratings'
import { frozen } from '../lib/freeze'
import { BestSupplier, FrozenBanner, GradeChip, PartyRating, useCustomerRating } from './PartyRating'
import { Attachments, usePendingFiles, DeliveryNoteDocs } from '../components/Attachments'
import { ActiveToggle } from '../components/ActiveState'
import { MasterApproval } from '../components/MasterApproval'
import { ItemLedgerSection } from './ItemLedgers'
import { deliverSOOnServer, invoiceDetailOnServer, deliveryReceiptOnServer, poForPrintOnServer, type AmendRef, type SInvDetail } from '../lib/server'
import { VAT_LABEL, amendSOOnServer, amendPOOnServer, goodsReceiptOnServer, convertQuoteOnServer, submitPOOnServer, submitTransferOnServer, updateTransferOnServer, productWording, cancelPOOnServer, serverPreview, receiptOnServer, deliverInvoiceOnServer, invoiceSOOnServer, releaseCreditHoldOnServer, cancelTransferOnServer, directInvoiceOnServer, asDraft, type DraftEdit, purchaseOrderOnServer, receivePOOnServer, receiveTransferOnServer, salesOrderOnServer, transferOnServer } from '../lib/server'
import { useEffect, useState } from 'react'
import { paperFacts, weightKg } from '../lib/paper'
import { QtyInput } from '../components/QtyInput'
import { compound, compoundHint, factorOf, nestedLabel, unitDef, unitPrice, unitsOf } from '../lib/units'
import { MasterSelect } from '../components/MasterSelect'
import { itemAttrRows, itemCatPath } from '../lib/catalogue'
import { CustomFieldsSection, WorkflowBar } from '../components/Customize'
import { ForeignPanel, CurrencyPicker, FxTotal, FxLine, FxAmt, fxKept, fxPick, pickRate, type FxPick } from './Fx'
import { allowedCurrencies, fmtFx } from '../lib/currency'
import { Pencil, ArrowRight, Truck, PackageCheck, FileText, BookOpen, Send, Undo2, Printer, Banknote, Package, Clock, Award, Eye } from 'lucide-react'
import { txDetails } from '../lib/txSearch'
import { FactGroups, PageOutput, TxFilter, TxPager, TxSearch, TxTable, filled, noneWords, pageOf, useTransactions, type FactGroup, type TxRow } from './ProfileParts'
import { listName } from '../components/ListSelect'
import { CostCentreField, CostCentreShown, saleCc } from '../components/CostCentreField'
import type { Data, Item, LineDisc, Movement } from '../lib/types'
import { useApp, useScope, defaultFilters } from '../lib/store'
import { recordPayment, receiveFromCustomer, unbilledReceipts, billBalance, billStatus } from '../lib/accounting'
import { dueOnInvoices, overpaid } from '../lib/payDue'
import { transferValue } from '../lib/moneyfigures'
import { costRestricted, RESTRICTED } from '../lib/costAccess'
import { poSteps, poReceiptLine, poNextStep } from '../lib/postatus'
import { defaultTransferTo, transferLeft, deliversGoods, soPrimaryStep, invoiceNextStep, poUnitsLeft, poStatusOf, proformaOffered, receiptStillDue, shortStockLines, soInvoiceInFooter, transferShortLines, uniqueById, zeroPriceLines, zeroPriceWarning } from '../lib/docFacts'
import { createTransfer, dispatchTransfer, receiveTransfer, receivePO, createSO, deliverSO, invoiceSO, deliverInvoice, soToInvoice, awaitingDelivery, heldForPayment, key, stockShown, stockTotal, suggestQty, avgCostAsOf, invoiceBalance, VAT_RATE, deliveriesOf, soOutstanding, invoiceLines, priceFor, customerDiscount } from '../lib/engine'
import { customerStore, invoiceStatus, proformaFor, refundCustomer, returnableOnInvoice } from '../lib/selling'
import { printDocument, printedHtml } from '../lib/printDoc'
import { Drawer, StatusBadge, Field, Section, Badge, AsideBlock, AsideRow, Modal, Ltr, type DocNav, DocFacts, stepBarOn } from '../components/ui'
import { ItemThumb, pictureOf } from '../components/ItemPicture'
import { ProcessBox } from '../components/ProcessBox'
import { TransferRequestAside, TransferRequestButtons, TransferRequestPopups, useTransferAsk } from './TransferRequest'
import { heldForApproval } from '../lib/process'
import { confirmSOOnServer, submitSOOnServer, ApiError, draftSaved, transferSourcesOnServer, type TransferSource } from '../lib/server'
import { DraftsFrom, useDraftsFrom } from './PostingDraft'
import type { DrawerSpec } from '../lib/store'
import { Btn, LineEditor, Postings, Actions, SaveNeeds, type EditLine, type LineLock, lineUnit, QtyShown, OverpayBox, ItemCell, lineDesc } from './common'
import { aheadOf, canBillAhead } from '../lib/imports'
import { billsFirst, billsOnlyFirst, invoicesFirst, receivableNow, saleStandard } from '../lib/docOrder'
import { ReviewPost, type ReviewResult } from './ReceiptReview'
import { useSalePay, type SalePayForm } from './SalePay'
import { useAdvancePick, type AdvanceForm } from './AdvancePick'
import { isFullAdmin } from '../lib/access'
import { SOInvoiceEdit, type InvEditForm, ServerPostings, LinkedPostings, type LinkedDoc } from './AnyStage'
import { mayDeliverShort, numbered } from '../lib/noStock'
import { soProgress } from '../lib/soProgress'
import { invoiceVariance, lineVariance, linesNet, quotedLines } from '../lib/lineVariance'
import { VarianceNote } from '../components/VarianceNote'
import { chainPostingDocs, soPanelStatus, invoicedMessage, type ChainDoc } from '../lib/chain'
import { ApprovalBox, History } from '../components/Approvals'
import { audit, createPOWithApproval } from '../lib/approvals'
import { RoundOff, RoundOffShown, TotalDiscount, roundShown, typed } from '../components/Adjust'
import { addDays, cx, daysBetween, fmtAED, fmtDate, fmtQty, round2, today, currencyCode } from '../lib/util'
import { tracking } from '../lib/stock'
import { lastPriceIn, useLastPrices } from '../lib/lastPrices'
import { belowBottom, controlsOf, discountSummary, lastSaleRate, overdueInvoices, retagInvoice, salesmanForCustomer, salesmanName, salesmenOf } from '../lib/trade'
import { customerExposure, billsOrder, soReserves, deliveredQty } from '../lib/engine'
import { countryName } from '../lib/trade'
import { EInvoicePanel } from '../pages/EInvoicing'
import { SOBackOrderPanel } from '../pages/BackOrders'
import { SOSupplierQuotes, SOFootActions } from './Buying'
import { OrderAdvancesSection, orderTotal, useOrderAdvances } from './OrderAdvance'
import { SalesChain, PurchaseChain, TransferChain } from './Chain'
import { DocWhatsApp, WhatsAppButton } from '../components/WhatsApp'
import { EmailButton } from '../components/EmailDoc'
import { draftForInvoice } from '../lib/whatsapp'
import { BuyWarning, BuyConfirmBody } from './BuyWarning'
import { ShortageBox, SOSources, ForOrders, boughtText, useShortage } from './BuyShort'
import { LineFlag, LineFlags, LineBlock, jumpToLine } from '../components/LineFlag'
import { useSeesMargin, useLineCosts, lineMargin, orderMargin, pctText } from '../components/LineMargin'
import { lineInclVat, buyTaxDefault, rateOf, saleTaxDefault, taxChoices, useTaxCodes, taxNameOf } from '../lib/taxCodes'
import { MarginShown, OrderMarginShown } from '../components/LineMarginShown'
import { useStockOutlook } from '../components/StockOutlook'
import { PriceHistoryButton } from '../components/PriceHistory'
import { useBuyChecks } from '../lib/useBuyChecks'
import { hasWarning, onOrderQty, openPOLines, type BuyCheck } from '../lib/onorder'
import { itemAttention, transferable } from '../lib/itemChecks'
import { RecordInfo } from '../components/RecordPreview'
import { AheadNote } from '../components/StockNotes'
import { lineStockBadges } from '../lib/stockstatus'
import { useStockStatusData } from '../components/StockStatusData'
import { orderAllocation } from '../lib/backorders'
import { RecordDetails } from '../components/RecordDetails'
import { docFile } from '../lib/fileName'

function useStock() {
  const { idx } = useApp()
  return {
    onHand: (sku: string, wh: string) => stockShown(idx, sku, wh).onHand,
    /** free to sell or move, never below zero; `net` is the same figure as it is, for working out what is short */
    avail: (sku: string, wh: string) => stockShown(idx, sku, wh).available,
    net: (sku: string, wh: string) => stockShown(idx, sku, wh).net,
    transitTo: (sku: string, wh: string) => idx.data.transfers.filter(t => t.toWh === wh && t.dispatch).reduce((s, t) => s + t.lines.filter(l => l.sku === sku).reduce((a, l) => a + transferLeft(l), 0), 0),
  }
}
/** Previous / next within a document list, ordered by document number. */
function useDocNav(label: string, docs: { id: string; no: string }[], id: string, kind: 'transfer' | 'po' | 'so' | 'invoice'): DocNav {
  const { openDrawer } = useApp()
  const sorted = [...docs].sort((a, b) => a.no.localeCompare(b.no))
  const i = sorted.findIndex(x => x.id === id)
  const go = (j: number) => () => openDrawer({ kind, id: sorted[j].id } as DrawerSpec, true)
  return { label, pos: i + 1, total: sorted.length, prev: i > 0 ? go(i - 1) : undefined, next: i >= 0 && i < sorted.length - 1 ? go(i + 1) : undefined }
}
export function PartyBlock({ title, id, type }: { title: string; id: string; type: 'customers' | 'suppliers' }) {
  const { idx, openDrawer } = useApp()
  const p = (type === 'customers' ? idx.customers : idx.suppliers).get(id)
  if (!p) return null
  return (
    <AsideBlock title={title}>
      <span><button className="link" data-rec={`${type === 'customers' ? 'customer' : 'supplier'}:${id}`} onClick={() => openDrawer({ kind: 'party', type, id })}>{p.name}</button><RecordInfo kind={type === 'customers' ? 'customer' : 'supplier'} id={id} name={p.name} testid="party-block-preview" /></span>
      <AsideRow label="Contact">{p.contact}</AsideRow>
      <AsideRow label="Phone">{p.phone ? <Ltr testid="party-phone">{phoneShown(p.phone, p.phoneCode)}</Ltr> : p.phone}</AsideRow>
      <AsideRow label="Credit terms"><span data-testid="party-credit-terms">{tf('{n} days', { n: p.creditDays })}</span></AsideRow>
      {p.trn && <AsideRow label="TRN"><Ltr>{p.trn}</Ltr></AsideRow>}
      <PartyBalance type={type} id={id} />
    </AsideBlock>
  )
}
/** A customer's or supplier's balance beside where they are picked on a document: what is open, how much is overdue,
 *  and the credit limit (UAT 8 Dec: "party balance"). */
export function PartyBalance({ type, id }: { type: 'customers' | 'suppliers'; id: string }) {
  const { idx } = useApp()
  const d = idx.data
  const p = (type === 'customers' ? idx.customers : idx.suppliers).get(id)
  if (!p) return null
  const now = today()
  const open = type === 'customers'
    ? d.invoices.filter(i => i.customerId === id).map(i => ({ bal: invoiceBalance(i), due: i.dueDate }))
    : d.bills.filter(b => b.supplierId === id).map(b => ({ bal: billBalance(b), due: b.dueDate }))
  const bal = round2(open.reduce((t, x) => t + x.bal, 0))
  const overdue = round2(open.filter(x => x.bal > 0.005 && x.due && x.due < now).reduce((t, x) => t + x.bal, 0))
  const limit = type === 'customers' ? p.creditLimit ?? 0 : 0
  return <><div className="party-bal small" data-testid={`party-balance-${type}`}>
    <span>{tx(type === 'customers' ? (bal < 0 ? 'In credit' : 'Owes you') : (bal < 0 ? 'Owes you' : 'You owe'))} <b data-testid="party-balance-amt">{fmtAED(Math.abs(bal))}</b></span>
    {overdue > 0 && <span className="warn-text">{tStatus('Overdue')} <b>{fmtAED(overdue)}</b></span>}
    {limit > 0 && <span>{tx('Credit limit')} <b>{fmtAED(limit)}</b></span>}
    <span className="muted">{tf('{n} days credit', { n: p.creditDays })}</span>
  </div><PartyRating type={type} id={id} /></>
}
function ScopeLine() { const s = useScope(); return <span className="muted small scope-line">{tx('Working in')} <b>{tx(s.branch)}</b> · {tx(s.warehouse)}</span> }
const WhSelect = ({ value, onChange, label, exclude, testid, disabled, others = [] }: { value: string; onChange: (v: string) => void; label: string; exclude?: string; testid?: string; disabled?: boolean; /** warehouses of branches this user does not work in, where the choice reaches them */ others?: TransferSource[] }) => {
  const { idx } = useApp()
  return (
    <Field label={label}>
      <MasterSelect kind="warehouse" value={value} onChange={onChange} testid={testid} disabled={disabled}>
        <option value="">{tx('Choose warehouse…')}</option>
        {idx.data.branches.map(b => <optgroup key={b.id} label={b.name}>{idx.data.warehouses.filter(w => w.branchId === b.id && w.id !== exclude).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</optgroup>)}
        {[...new Map(others.map(o => [o.branchId, o.branchName]))].map(([id, name]) => <optgroup key={id} label={name}>{others.filter(o => o.branchId === id && o.id !== exclude).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>)}
      </MasterSelect>
    </Field>
  )
}

/* =================== ITEM =================== */
const MOVE_LABEL: Record<string, string> = { OPENING: 'Opening', RECEIPT: 'Purchase receipt', ISSUE: 'Sales delivery', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in', RETURN_OUT: 'Purchase return', RETURN_IN: 'Sales return', ADJUST_IN: 'Stock entry in', ADJUST_OUT: 'Stock entry out' }
/** Everything on an item's record, in groups; what is empty is left out, but a tax code and a reorder level always show. */
function itemFacts(d: Data, it: Item, taxName?: string): FactGroup[] {
  const pct = it.taxCode ? [it.taxCode, taxName].filter(Boolean).join(' · ') : ''
  const kind = it.kind === 'service' ? 'Service' : it.kind === 'nonstock' ? 'Non-stock item' : 'Stock item'
  const parent = it.variantOf ? d.items.find(x => x.sku === it.variantOf) : undefined
  return [
    // 14 Dec (owner's ask): the item's description, wherever the item is viewed
    ['Item', filled([['SKU', it.sku], ['Name', it.name], ['Description', it.description], ['What it is', kind], ['Category', itemCatPath(d, it)], ['Stock group', it.catId ? '' : it.group], ['Brand', it.brand], ['Variant of', parent ? `${parent.sku} · ${parent.name}` : it.variantOf],
      ...Object.entries(it.attrs ?? {}).map(([k, v]): [string, string] => [k, v]),
      ['Division', it.division], ['Department', it.department], ['Item type', it.itemType], ['Colour', it.color], ['Finish', it.finish], ['Size', it.size], ['Cost centre', listName(d, 'cost_centre', it.costCentre)],
      ...(d.lists?.defs ?? []).filter(l => l.custom && l.active && l.appliesTo.includes('item')).map((l): [string, string] => [l.label, listName(d, l.list, it.fields?.[l.list])])])],
    ['Codes and tax', filled([['Barcode', it.barcode && unitBarcodes(it, it.uom).join(', ')], ["Maker's code (alias)", it.partNumber], ['Old code (alias)', it.oldCode], ['HS code', it.hsCode], ['Country of origin', it.origin && tx(countryName(it.origin))], ['Tax code', pct]])],
    ['Prices and units', filled([['List price', fmtAED(it.price)], ['Bottom price', it.minPrice ? fmtAED(it.minPrice) : ''], ['Stock unit', it.uom], ['Buy in', it.buyUom ?? it.uom], ['Sell in', it.sellUom ?? it.uom]])],
    ['Stock rules', it.kind ? [] : filled([['Reorder level', `${it.reorderLevel} ${it.uom}`], ['Shelf / bin', it.bin], ['Batches', it.batchTracked ? 'Yes' : 'No'], ['Expiry dates', it.hasExpiry ? 'Yes' : ''], ['Shelf life', it.shelfLifeDays ? tf('{n} days', { n: it.shelfLifeDays }) : ''], ['Serial numbers', it.serialTracked ? ['Yes', it.serialPrefix].filter(Boolean).join(' · ') : 'No']])],
  ]
}
/** The one page of an item: what it is with its stock and prices under the name, every detail on file, stock by location, and
 *  every movement and order (client, 25 Dec: "keep only one and add complete details"). */
export function ItemDrawer({ sku }: { sku: string }) {
  const { idx, openDrawer, navigate, setReportState, prefs, setPrefs, markDemo, can, server } = useApp()
  const st = useStock()
  const it = idx.items.get(sku)
  const d = idx.data
  // every movement of the item, each opening its own document
  const moveDoc = (m: Movement): DrawerSpec => serverMoveDoc(d, m) ?? (m.docType === 'TRF' ? { kind: 'transfer', id: m.docId } : m.docType === 'PO' ? { kind: 'po', id: m.docId } : m.docType === 'SO' ? { kind: 'so', id: m.docId } : { kind: 'opening', id: m.docId })
  // the same search as on a customer's and a supplier's page, over the movements and over each list of orders (26 Dec)
  const more = txDetails(d)
  const moves = useTransactions(idx.sorted.filter(m => m.sku === sku).reverse().map((m): TxRow => { const open = moveDoc(m); return { date: m.date, kind: MOVE_LABEL[m.kind] ?? m.kind, no: m.docNo, ref: m.refNo, party: idx.whs.get(m.wh)?.name, qty: m.qty, find: () => more.movement(m.docId, 'id' in open ? open.id : undefined), open } }), 'party')
  const sales = useTransactions(d.salesOrders.flatMap((o): TxRow[] => { const l = o.lines.find(x => x.sku === sku); return l ? [{ date: o.date, kind: 'Sales order', no: o.no, party: idx.customers.get(o.customerId)?.name, qty: l.qty, amount: l.price, status: o.status, find: () => more.salesOrder({ ...o, lines: [] }), open: { kind: 'so', id: o.id } }] : [] }))
  const buys = useTransactions(d.pos.flatMap((o): TxRow[] => { const l = o.lines.find(x => x.sku === sku); return l ? [{ date: o.date, kind: 'Purchase order', no: o.no, party: idx.suppliers.get(o.supplierId)?.name, qty: l.qty, amount: l.cost, status: o.status, find: () => more.purchaseOrder({ ...o, lines: [] }), open: { kind: 'po', id: o.id } }] : [] }))
  const orderOf = <T extends { id: string }>(list: T[], r: TxRow) => list.find(o => 'id' in r.open && o.id === r.open.id)!
  const taxCodes = useTaxCodes()
  const status = useStockStatusData(!!it && !it.kind, sku)
  const [tab, setTab] = useState<'moves' | 'sales' | 'buys'>('moves')
  useEffect(() => { if (sku === 'LED-12') markDemo('item') }, [sku, markDemo])
  // 27 Dec: on the server each batch as the books keep it: what came in, what was sold and what is left
  const ledger = useBatchLedger(server && it?.batchTracked ? sku : null)?.filter(b => b.onHand > 0)
  if (!it) return <Drawer title="Item not found"><p>This SKU no longer exists.</p></Drawer>
  // client, 26 Dec: the six stock figures (Available, On hand, Committed, Back order, In transit, On order) at each location, the
  // same ones the Item Stock Status report shows, so the page adds up: on hand + back order = committed + available. Until they are read, or
  // for a role that may not read them, they are worked out from the books on screen.
  const figures = status?.size ? status : undefined
  const rows = idx.data.warehouses.map(w => {
    const s = stockShown(idx, sku, w.id)
    if (!figures) return { w, ...s, transit: st.transitTo(sku, w.id), onOrder: onOrderQty(d, sku, w.id) }
    const f = figures.get(key(sku, w.id)), committed = f?.committed ?? 0, available = f?.available ?? 0, backOrder = f?.backOrder ?? 0, ahead = f?.ahead ?? 0
    return { w, onHand: f?.onHand ?? 0, reserved: committed, committed, available, backOrder, ahead, net: (f?.onHand ?? 0) - committed - ahead, transit: f?.inTransit ?? 0, onOrder: f?.onOrder ?? 0 }
  })
  const stocked = new Set(idx.sorted.filter(m => m.sku === sku).map(m => m.wh))
  const low = rows.filter(r => stocked.has(r.w.id) && r.net < it.reorderLevel)
  const inScope = (wid: string) => (prefs.branch === 'all' || idx.whs.get(wid)!.branchId === prefs.branch) && (prefs.warehouse === 'all' || prefs.warehouse === wid)
  const target = low.find(r => inScope(r.w.id)) ?? low[0]
  const best = (to?: string) => rows.filter(r => r.w.id !== to).sort((a, b) => b.available - a.available)[0]
  // a transfer is the next step only when another location has stock that is not reserved for orders
  const freeFrom = target ? best(target.w.id) : undefined
  const canMove = !target || (freeFrom?.available ?? 0) > 0
  const avg = avgCostAsOf(idx, sku, today())
  const openLedger = () => {
    setReportState('ledger', s => ({ ...s, filters: { ...defaultFilters(), ...s.filters, sku, category: 'all', group: 'all', brand: 'all', segment: null }, viewId: null }))
    setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' }))
    navigate({ module: 'reports', page: 'ledger' })
  }
  const tr = it.batchTracked || it.serialTracked ? tracking(idx) : null
  const lots = tr?.lots.filter(l => l.sku === sku) ?? []
  const units = tr?.units.filter(u => u.sku === sku && u.wh) ?? []
  const { onHand: totOn, committed: totCommitted, available: totAvail, backOrder: totBack } = stockTotal(rows)
  // orders wait at one warehouse while another has stock free: the total sets one against the other, and a line under the table says so
  const netted = rows.reduce((s, r) => s + r.backOrder, 0) - totBack
  const totOnOrder = rows.reduce((s, r) => s + r.onOrder, 0), totAhead = rows.reduce((s, r) => s + r.ahead, 0), totTransit = rows.reduce((s, r) => s + r.transit, 0)
  const maxOn = Math.max(1, ...rows.map(r => r.onHand))
  const margin = it.price ? (it.price - avg) / it.price : 0
  const noCost = costRestricted(idx.data)
  const tabLabel = { moves: 'Movements', sales: 'Sales orders', buys: 'Purchase orders' } as const
  const coming = openPOLines(idx.data, sku)
  const cost = noCost ? tx(RESTRICTED) : fmtAED(avg)
  const tiles: [string, string][] = [...(it.kind ? [] : [['Available', `${fmtQty(totAvail)} ${it.uom}`], ['On hand', `${fmtQty(totOn)} ${it.uom}`], ['Committed', `${fmtQty(totCommitted)} ${it.uom}`], ['Back order', `${fmtQty(totBack)} ${it.uom}`], ['On order', `${fmtQty(totOnOrder)} ${it.uom}`]] as [string, string][]), ['Average cost', cost], ['List price', fmtAED(it.price)], ...(it.kind ? [] : [['Value at cost', noCost ? tx(RESTRICTED) : fmtAED((totOn - totAhead) * avg)] as [string, string]])]
  // what open orders still wait for; nothing is shown while it is read, or to a role that may not see it
  const back = status?.size ? totBack : undefined
  const lastSold = d.invoices.filter(i => i.lines?.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))[0]
  const lastBought = d.pos.filter(o => !['Draft', 'Cancelled'].includes(String(o.status)) && o.lines.some(l => l.sku === sku)).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))[0]
  const lastMove = moves.rows[0]
  const facts: FactGroup[] = [...itemFacts(d, it, taxCodes?.find(c => c.code === it.taxCode)?.name), ['Latest activity', filled([
    ['Last sold', lastSold && [lastSold.no, fmtDate(lastSold.date), idx.customers.get(lastSold.customerId)?.name].filter(Boolean).join(' · '), lastSold && { kind: 'invoice', id: lastSold.id }],
    ['Last ordered from', lastBought && [idx.suppliers.get(lastBought.supplierId)?.name, lastBought.no, fmtDate(lastBought.date)].filter(Boolean).join(' · '), lastBought && { kind: 'po', id: lastBought.id }],
    ['Last movement', lastMove && [tx(lastMove.kind), lastMove.no, fmtDate(lastMove.date)].filter(Boolean).join(' · '), lastMove?.open]])]]
  return (
    <Drawer edit={<Btn icon={<Pencil size={16} />} perm={['inventory', 'create']} onClick={() => openDrawer({ kind: 'item-edit', sku })} data-testid="item-edit-btn">Edit item</Btn>} full del={{ type: 'item', id: it.sku }} title={<>{it.sku} · {it.name}</>} subtitle={[it.barcode && tf('Barcode {b}', { b: it.barcode }), itemCatPath(d, it), it.brand, tf('Unit {u}', { u: it.uom }), it.hsCode && `HS ${it.hsCode}`, it.origin && tf('Origin {c}', { c: countryName(it.origin) })].filter(Boolean).join(' · ')}
      head={<div className="item-head" data-testid="item-head">
        {!it.kind && <><div><span>{tx('Available')}</span><b data-testid="item-head-available">{fmtQty(totAvail)} {it.uom}</b></div>
        <div><span>{tx('On hand')}</span><b data-testid="item-head-onhand">{fmtQty(totOn)} {it.uom}</b></div>
        <div><span>{tx('Committed')}</span><b data-testid="item-head-reserved">{fmtQty(totCommitted)} {it.uom}</b></div>
        {back !== undefined && <div><span>{tx('Back order')}</span><b className={back > 0 ? 'neg' : ''} data-testid="item-head-backorder">{fmtQty(back)} {it.uom}</b></div>}
        <div><span>{tx('In transit')}</span><b data-testid="item-head-transit">{fmtQty(totTransit)} {it.uom}</b></div>
        <div><span>{tx('On order')}</span><b data-testid="item-head-onorder">{fmtQty(totOnOrder)} {it.uom}</b></div></>}
        {/* a withheld cost is not a zero cost: no average cost, margin or value worked out from it (costAccess.ts) */}
        <div><span>{tx('Average cost')}</span>{noCost ? <b className="muted" data-testid="item-avg-restricted">{tx(RESTRICTED)}</b> : <b>{fmtAED(avg)}</b>}</div>
        <div><span>{tx('List price')}</span><b>{fmtAED(it.price)}</b></div>
        <div><span>{tx('Margin at list')}</span>{noCost ? <b className="muted" data-testid="item-margin-restricted">{tx(RESTRICTED)}</b> : it.price ? <b className={margin < 0.15 ? 'neg' : ''}>{(margin * 100).toFixed(1)}%</b> : <b className="muted" title={tAttr('Set a list price to see the margin')} data-testid="item-margin-none">{tx('No price')}</b>}</div>
        {!it.kind && <div><span>{tx('Reorder level')}</span><b>{it.reorderLevel} {it.uom}</b></div>}
        {it.minPrice ? <div><span>{tx('Bottom price')}</span><b data-testid="item-bottom">{fmtAED(it.minPrice)}</b></div> : null}
        <div className="item-flags">{it.kind ? <span className="flag">{tx(it.kind === 'service' ? 'Service' : 'Non-stock item')}</span> : <>
          {/* healthy only when there is stock and nothing waits for it; an item kept as sizes or colours holds none of its own */}
          {!!back && <span className="flag flag-red" data-testid="item-flag-back">{tf('Back order {n}', { n: `${fmtQty(back)} ${it.uom}` })}</span>}
          {low.length > 0 ? <span className="flag flag-red" data-testid="item-flag-low">{low.length === 1 ? tx('Low at 1 location') : tf('Low at {n} locations', { n: low.length })}</span>
            : back || it.hasVariants ? null : totOn <= 0 ? <span className="flag flag-red" data-testid="item-flag-none">{tx('No stock')}</span>
              : totAvail <= 0 ? <span className="flag flag-red" data-testid="item-flag-none">{tx('All reserved')}</span> : <span className="flag flag-green" data-testid="item-flag-ok">{tx('Stock healthy')}</span>}</>}<span className="flag">{tx('Sold')}</span><span className="flag">{tx('Purchased')}</span>{!it.kind && <span className="flag">{tx('Stock tracked')}</span>}{it.batchTracked && <span className="flag">Batch{it.shelfLifeDays ? `, ${it.shelfLifeDays}-day shelf life` : ''}</span>}{it.serialTracked && <span className="flag">Serial numbers</span>}{it.paper && <span className="flag" data-testid="item-paper-flag">{it.paper.gsm} gsm · {it.paper.widthCm} × {it.paper.lengthCm} cm · {paperFacts(it.paper).reamKg} kg a ream</span>}{it.uoms?.map(u => <span key={u.uom} className="flag">{nestedLabel(it, u)}</span>)}</div>
      </div>}
      aside={(!it.kind || itemAttrRows(d, it).length > 0 || (server && !!pictureOf(it))) && <>
        {/* BR-59: the item's picture (or its family's), with a larger preview on click */}
        {server && pictureOf(it) && <AsideBlock title="Picture"><div className="item-pic-aside" data-testid="item-view-picture"><ItemThumb sku={sku} size={150} />{!it.pictureId && <p className="small muted">{tx('Product family picture')}</p>}</div></AsideBlock>}
        {/* the values its category asks for (GSM 80, Size A3), so they are seen without opening Edit */}
        {itemAttrRows(idx.data, it).length > 0 && <AsideBlock title="Attributes"><div data-testid="item-view-attrs">{itemAttrRows(idx.data, it).map(([k, v]) => <AsideRow key={k} label={k}>{v}</AsideRow>)}</div></AsideBlock>}
        {/* a service or non-stock item is never counted: no stock position, and no table of zeros below (25 Dec) */}
        {!it.kind && <>
        <AsideBlock title="Stock position">
          <AsideRow label="Available"><span data-testid="item-available">{fmtQty(totAvail)}</span></AsideRow>
          <AsideRow label="On hand">{fmtQty(totOn)} {it.uom}{compoundHint(it, totOn) && <div className="muted small" data-testid="item-onhand-packs">{compoundHint(it, totOn)}</div>}<AheadNote qty={totAhead} testid="item-ahead" /></AsideRow>
          <AsideRow label="Committed"><span data-testid="item-committed">{fmtQty(totCommitted)}</span></AsideRow>
          <AsideRow label="Back order"><span className={totBack > 0 ? 'neg' : ''} data-testid="item-back-order">{fmtQty(totBack)}</span></AsideRow>
          <AsideRow label="Inbound in transit">{fmtQty(totTransit)}</AsideRow>
          <AsideRow label="On order (open POs)"><span data-testid="item-on-order">{fmtQty(totOnOrder)}</span></AsideRow>
          {it.paper && <AsideRow label="Weight on hand"><span data-testid="item-weight">{fmtQty(weightKg(it, totOn) ?? 0)} kg</span></AsideRow>}
          <AsideRow label="Value at cost">{noCost ? <span className="muted" data-testid="item-value-restricted">{tx(RESTRICTED)}</span> : fmtAED((totOn - totAhead) * avg)}</AsideRow>
        </AsideBlock>
        <AsideBlock title="Stocked at">
          <div className="aside-chips">{rows.filter(r => stocked.has(r.w.id)).map(r => <span key={r.w.id}>{r.w.name.replace(' Warehouse', '')}</span>)}</div>
        </AsideBlock>
        </>}
      </>}
      footer={<Actions>
        {/* an inactive item takes no new documents: only its history, and switching it back on; a service or non-stock item
            (round 2, item 6) is never in stock, so it has no transfer and no purchase order */}
        {!it.inactive && !it.kind && <Btn perm={['inventory', 'create']} variant={canMove ? 'primary' : undefined} icon={<Truck size={16} />} data-testid="item-start-transfer" title={canMove ? undefined : tx('No other location has free stock: what it holds is reserved for orders')} onClick={() => {
          const to = target?.w.id ?? (prefs.warehouse !== 'all' ? prefs.warehouse : '')
          const from = best(to)
          openDrawer({ kind: 'transfer-new', preset: { sku, toWh: to, fromWh: from?.w.id, qty: target ? suggestQty(target.net, it.reorderLevel) : 10, reason: target ? `${target.w.name} is below reorder level` : undefined } })
        }}>{target && canMove ? tf('Transfer to {wh}', { wh: target.w.name.replace(' Warehouse', '') }) : tx('Start transfer')}</Btn>}
        {!it.inactive && !it.kind && <Btn perm={['procurement', 'create']} variant={canMove ? undefined : 'primary'} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'po-new', preset: { sku, wh: target?.w.id, qty: target ? suggestQty(target.net, it.reorderLevel) : undefined } })}>{tx('Create purchase order')}</Btn>}
        <Btn icon={<BookOpen size={16} />} onClick={openLedger} data-testid="item-open-ledger">Movement ledger (all locations)</Btn>
        <PageOutput item title={`${it.sku} · ${it.name}`} sub={[itemCatPath(d, it), `Unit ${it.uom}`, it.barcode && `Barcode ${it.barcode}`].filter(Boolean).join(' · ')} tiles={tiles} groups={[...facts, ['Attributes', itemAttrRows(d, it)]]} rows={moves.shown} note={moves.note} />
        <ActiveToggle kind="items" id={it.sku} name={it.sku} inactive={it.inactive} />
      </Actions>}>
      <div className="profile" data-testid="profile">
      {server && <MasterApproval kind="item" id={it.sku} />}
      {(() => { const att = it.inactive ? [] : itemAttention(it, idx.data.items); return att.length > 0 && <div className="banner info" data-testid="item-attention"><b>Needs attention</b><ul className="item-checks-list">{att.map(a => <li key={a}>{a}</li>)}</ul>{can('inventory', 'create') && <button type="button" className="btn btn-sm btn-edit" onClick={() => openDrawer({ kind: 'item-edit', sku })}>{tx('Edit item')}</button>}</div> })()}
      <Section title="Details"><FactGroups groups={facts} testid="item-details" /></Section>
      <ItemLedgerSection it={it} />
      {!it.kind && <Section title="Stock by location" actions={<span className="legend-mini"><i className="lg-avail" />{tx('Available')} <i className="lg-res" />{tx('Committed')}</span>}>
        <table className="dt" data-testid="item-stock-table" data-phone="stack">
          <thead><tr><th>{tx('Warehouse')}</th><th className="num">{tx('Available')}</th><th className="num">{tx('On hand')}</th><th className="num">{tx('Committed')}</th><th className="num">{tx('Back order')}</th><th className="num">{tx('In transit')}</th><th className="num">{tx('On order')}</th>{!!it.uoms?.length && <th className="num">{tx('In packs')}</th>}<th style={{ width: '16%' }}>{tx('Level')}</th><th>{tx('Status')}</th></tr></thead>
          <tbody>{rows.map(r => {
            const isLow = stocked.has(r.w.id) && r.net < it.reorderLevel
            // the bar is the stock here: what orders take of it, and what is free
            const res = Math.min(r.onHand, r.committed)
            return (
              <tr key={r.w.id} className={isLow ? 'row-low' : ''} data-wh={r.w.id}>
                <td className="isl-wh">{r.w.name}<div className="muted small">{idx.branches.get(r.w.branchId)?.name}</div></td>
                <td className="num" data-label={tx('Available')} data-testid={`available-${r.w.id}`}>{fmtQty(r.available)}</td><td className="num" data-label={tx('On hand')} data-testid={`onhand-${r.w.id}`}>{fmtQty(r.onHand)}<AheadNote qty={r.ahead} testid={`ahead-${r.w.id}`} /></td>
                <td className="num" data-label={tx('Committed')} data-testid={`committed-${r.w.id}`}>{r.committed ? fmtQty(r.committed) : '—'}</td><td className={cx('num', r.backOrder > 0 && 'neg')} data-label={tx('Back order')} data-testid={`backorder-${r.w.id}`}>{r.backOrder ? fmtQty(r.backOrder) : '—'}</td>
                <td className="num" data-label={tx('In transit')} data-testid={`transit-${r.w.id}`}>{r.transit ? fmtQty(r.transit) : '—'}</td><td className="num" data-label={tx('On order')} data-testid={`onorder-${r.w.id}`}>{r.onOrder ? fmtQty(r.onOrder) : '—'}</td>{!!it.uoms?.length && <td className="num small" data-label={tx('In packs')} data-testid={`packs-${r.w.id}`}>{r.onHand ? compound(it, r.onHand) : '—'}</td>}
                <td className="isl-bar"><span className="stock-bar" title={tf('{a} available, {b} committed', { a: fmtQty(r.available), b: fmtQty(r.committed) })}><span className="sb-avail" style={{ width: `${(r.available / maxOn) * 100}%` }} /><span className="sb-res" style={{ width: `${(res / maxOn) * 100}%` }} />{stocked.has(r.w.id) && <span className="sb-reorder" style={{ left: `${Math.min(100, (it.reorderLevel / maxOn) * 100)}%` }} title={tf('Reorder level {n}', { n: it.reorderLevel })} />}</span></td>
                <td className="isl-status">{!stocked.has(r.w.id) ? <span className="muted small">{tx('Not stocked')}</span> : isLow ? <StatusBadge status="Low" /> : <StatusBadge status="OK" />}</td>
              </tr>)
          })}</tbody>
          {/* the same totals as at the top of the page: available and back order are worked out on the total, not added up */}
          <tfoot><tr data-testid="item-stock-total"><td className="isl-wh"><b>{tx('Total')}</b></td><td className="num" data-label={tx('Available')}><b>{fmtQty(totAvail)}</b></td><td className="num" data-label={tx('On hand')}><b>{fmtQty(totOn)}</b></td><td className="num" data-label={tx('Committed')}><b>{fmtQty(totCommitted)}</b></td><td className="num" data-label={tx('Back order')}><b>{fmtQty(totBack)}</b></td><td className="num" data-label={tx('In transit')}><b>{fmtQty(totTransit)}</b></td><td className="num" data-label={tx('On order')}><b>{fmtQty(totOnOrder)}</b></td>{!!it.uoms?.length && <td className="isl-none" />}<td className="isl-none" /><td className="isl-none" /></tr></tfoot>
        </table>
        {netted > 0 && <p className="small muted item-stock-note" data-testid="item-stock-netted">{tf('The total sets free stock in one warehouse against orders in another. {n} still needs a transfer to the warehouse that is short.', { n: `${fmtQty(netted)} ${it.uom}` })}</p>}
      </Section>}
      {/* client notes 17 Dec (3.1): no stock-by-branch graph on the item profile; the warehouse table above has the figures */}
      {coming.length > 0 && <Section title={`On order (${coming.length} open purchase order${coming.length === 1 ? '' : 's'})`}>
        <table className="dt compact-table on-order-table" data-testid="item-on-order-table"><thead><tr><th>{tx('Order')}</th><th>{tx('Supplier')}</th><th>{tx('Deliver to')}</th><th>{tx('Raised')}</th><th>{tx('Expected')}</th><th className="num">{tx('Still to come')}</th></tr></thead>
          <tbody>{coming.map(o => <tr key={o.poId}><td><button className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId })}>{o.no}</button><div><StatusBadge status={o.status} /></div></td><td className="wrap">{idx.suppliers.get(o.supplierId)?.name}</td><td className="wrap">{idx.whs.get(o.wh)?.name.replace(/ Warehouse$/, '')}</td>
            <td className="wrap">{fmtDate(o.date)}{o.createdBy && idx.data.users.some(u => u.id === o.createdBy) ? <span className="muted small"> · {idx.data.users.find(u => u.id === o.createdBy)!.name}</span> : null}</td><td>{fmtDate(o.expected)}</td><td className="num"><b>{fmtQty(o.toCome)}</b> {it.uom}</td></tr>)}</tbody></table>
      </Section>}
      {!!it.uoms?.length && <Section title="Units and packs">
        <table className="dt compact-table" data-testid="item-units-table"><thead><tr><th>{tx('Unit')}</th><th>{tx('Holds')}</th><th>{tx('Barcode')}</th><th className="num">{tx('Price')}</th><th>{tx('Used for')}</th></tr></thead>
          <tbody>{unitsOf(it).map(u => <tr key={u.uom}><td><b>{u.uom}</b> <span className="muted small">{unitDef(idx.data, u.uom)?.name}</span></td><td>{u.factor === 1 ? tx('Stock unit') : nestedLabel(it, u)}</td><td>{unitBarcodes(it, u.uom).join(', ') || '—'}</td><td className="num">{fmtAED(u.factor === 1 ? it.price : unitPrice(it, u.uom))}</td>
            <td className="small">{[(it.buyUom ?? it.uom) === u.uom && tx('Buying'), (it.sellUom ?? it.uom) === u.uom && tx('Selling'), u.factor === 1 && tx('Stock')].filter(Boolean).join(tx(', ')) || '—'}</td></tr>)}</tbody></table>
      </Section>}
      {!!ledger?.length && <Section title={tf('Batches in stock ({n})', { n: ledger.length })}><table className="dt compact-table dt-stack" data-testid="item-lots"><thead><tr><th>{tx('Batch')}</th><th>{tx('Warehouse')}</th><th>{tx('Expires')}</th><th className="num">{tx('Came in')}</th><th className="num">{tx('Sold to customers')}</th><th className="num">{tx('Left')}</th></tr></thead>
        <tbody>{ledger.map(b => <tr key={b.batchNo + b.wh} data-testid={`item-lot-${b.batchNo}`}><td data-stack-label={tx('Batch')}><b>{b.batchNo}</b></td><td data-stack-label={tx('Warehouse')}>{b.whName}</td><td data-stack-label={tx('Expires')}><span>{b.expiryDate ? <>{fmtDate(b.expiryDate)}{b.expired ? <span className="bad-text"> · {tx('Expired')}</span> : b.daysToExpiry !== null && b.daysToExpiry <= 60 && <span className="bad-text"> · {tf('{n} days left', { n: b.daysToExpiry })}</span>}</> : tx('No expiry')}</span></td>
          <td className="num" data-stack-label={tx('Came in')}><span>{fmtQty(b.cameIn)}<Packs sku={it.sku} qty={b.cameIn} /></span></td><td className="num" data-stack-label={tx('Sold to customers')}><span>{fmtQty(b.sold)}<Packs sku={it.sku} qty={b.sold} /></span></td><td className="num" data-stack-label={tx('Left')}><span><b>{fmtQty(b.onHand)}</b><Packs sku={it.sku} qty={b.onHand} /></span></td></tr>)}</tbody></table></Section>}
      {!server && lots.length > 0 && <Section title={`Batches in stock (${lots.length})`}><table className="dt compact-table" data-testid="item-lots"><thead><tr><th>{tx('Batch')}</th><th>{tx('Warehouse')}</th><th className="num">{tx('Qty')}</th><th>{tx('Expires')}</th></tr></thead>
        <tbody>{lots.sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999')).map(l => <tr key={l.batch + l.wh}><td>{l.batch}</td><td>{idx.whs.get(l.wh)?.name}</td><td className="num"><span>{fmtQty(l.qty)}<Packs sku={it.sku} qty={l.qty} /></span></td><td>{l.expiry ? <>{fmtDate(l.expiry)}{l.expiry < today() ? <span className="bad-text"> · expired</span> : daysBetween(today(), l.expiry) <= 60 ? <span className="bad-text"> · {daysBetween(today(), l.expiry)} days left</span> : null}</> : 'No expiry'}</td></tr>)}</tbody></table></Section>}
      {units.length > 0 && <Section title={`Serial numbers in stock (${units.length})`}><p className="small serial-list" data-testid="item-serials">{units.slice(0, 24).map(u => <span key={u.serial} className="chip">{u.serial} <span className="muted">· {idx.whs.get(u.wh!)?.name}</span></span>)}{units.length > 24 ? <span className="muted"> and {units.length - 24} more</span> : null}</p></Section>}
      <Section title={tab === 'moves' ? `${tx('Movements')} (${moves.rows.length})` : tabLabel[tab]} actions={<>{tab === 'moves' && <TxFilter of={moves} />}<div className="seg item-acts" role="tablist" aria-label={tAttr('Item activity')}>{(['moves', 'sales', 'buys'] as const).map(k => <button key={k} role="tab" aria-selected={tab === k} className={cx('seg-btn', tab === k && 'on')} onClick={() => setTab(k)} data-testid={`item-tab-${k}`}>{tx(tabLabel[k])}</button>)}</div></>}>
        {tab === 'moves' && <><TxSearch of={moves} hint="Number, customer, supplier or quantity" /><TxTable of={moves} item /></>}
        {tab === 'sales' && <><TxSearch of={sales} hint="Number, customer, reference or price" /><div className="dt-scroll"><table className="dt dt-stack" data-testid="item-sales">
          <thead><tr><th>{tx('Date')}</th><th>{tx('Order')}</th><th>{tx('Customer')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Price')}</th><th>{tx('Status')}</th></tr></thead>
          <tbody>{pageOf(sales).length ? pageOf(sales).map(r => { const so = orderOf(d.salesOrders, r), l = so.lines.find(x => x.sku === sku)!; return (
            <tr key={so.id} className="clickable" onClick={() => openDrawer({ kind: 'so', id: so.id })}><td>{fmtDate(so.date)}</td><td><span className="link">{so.no}</span>{sales.why.has(r) && <span className="tx-why muted small" data-testid="tx-why">{sales.why.get(r)}</span>}</td><td><ProfileLink type="customers" id={so.customerId} /></td><td className="num">{fmtQty(l.qty)}</td><td className="num">{fmtAED(l.price)}</td><td><StatusBadge status={so.status} /></td></tr>) })
            : <tr><td colSpan={6} className="empty-cell">{noneWords(sales, 'No sales orders for this item yet.')}</td></tr>}</tbody>
        </table></div><TxPager of={sales} /></>}
        {tab === 'buys' && <><TxSearch of={buys} hint="Number, supplier, reference or cost" /><div className="dt-scroll"><table className="dt dt-stack" data-testid="item-buys">
          <thead><tr><th>{tx('Date')}</th><th>{tx('Order')}</th><th>{tx('Supplier')}</th><th className="num">{tx('Ordered')}</th><th className="num">{tx('Received')}</th><th className="num">{tx('Cost')}</th><th>{tx('Status')}</th></tr></thead>
          <tbody>{pageOf(buys).length ? pageOf(buys).map(r => { const po = orderOf(d.pos, r), l = po.lines.find(x => x.sku === sku)!; return (
            <tr key={po.id} className="clickable" onClick={() => openDrawer({ kind: 'po', id: po.id })}><td>{fmtDate(po.date)}</td><td><span className="link">{po.no}</span>{buys.why.has(r) && <span className="tx-why muted small" data-testid="tx-why">{buys.why.get(r)}</span>}</td><td><ProfileLink type="suppliers" id={po.supplierId} /></td><td className="num">{fmtQty(l.qty)}</td><td className="num">{fmtQty(l.received)}</td><td className="num">{fmtAED(l.cost)}</td><td><StatusBadge status={po.status} /></td></tr>) })
            : <tr><td colSpan={7} className="empty-cell">{noneWords(buys, 'No purchase orders for this item yet.')}</td></tr>}</tbody>
        </table></div><TxPager of={buys} /></>}
      </Section>
      <Attachments docType="item" docId={it.sku} canAdd={can('inventory', 'create')} />
      <CustomFieldsSection doctype="item" id={it.sku} perm={['inventory', 'create']} />
      <DocNotes kind="item" id={it.sku} />
      </div>
    </Drawer>
  )
}

/* =================== TRANSFER =================== */
export function TransferNew({ preset, edit, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; preset?: { sku?: string; toWh?: string; fromWh?: string; qty?: number; reason?: string }; /** Server mode: change this transfer while it is a draft (22 Dec) */ edit?: string }) {
  const { idx, prefs, act, openDrawer, server, serverAct, branchesAllowed } = useApp()
  const st = useStock()
  const old = edit ? idx.data.transfers.find(x => x.id === edit) : undefined
  const cf = (start ?? {}) as Partial<{ fromWh: string; toWh: string; lines: EditLine[] }>
  const [fromWh, setFromWh] = useState(old?.fromWh ?? cf.fromWh ?? preset?.fromWh ?? ownFirstStore(idx.data.warehouses, prefs.warehouse, branchesAllowed))
  // round 3: with only one other warehouse in the company (or in the branch in the top bar) To starts on it; never on From
  const [toWh, setToWh] = useState(() => old?.toWh ?? cf.toWh ?? preset?.toWh ?? defaultTransferTo(idx.data.warehouses, fromWh, prefs.branch))
  const [toChosen, setToChosen] = useState(!!old || !!cf.toWh || !!preset?.toWh)
  // stock may be sent to any branch, which receives or refuses it: a storekeeper of one branch needs the others in To (25 Dec)
  const [sources, setSources] = useState<TransferSource[]>([])
  useEffect(() => { if (server) transferSourcesOnServer().then(setSources, () => setSources([])) }, [server])
  const others = sources.filter(s => !idx.whs.has(s.id))
  const setTo = (v: string) => { setToWh(v); setToChosen(true) }
  const setFrom = (v: string) => { setFromWh(v); if (!toChosen || toWh === v) setToWh(defaultTransferTo(idx.data.warehouses, v, prefs.branch)) }
  const [note, setNote] = useState(old?.note ?? preset?.reason ?? '')
  const [lines, setLines] = useState<EditLine[]>(old ? old.lines.map(l => ({ sku: l.sku, qty: l.qty, ...lineDesc(l) })) : cf.lines ?? (preset?.sku ? [{ sku: preset.sku, qty: preset.qty ?? 1 }] : []))
  // BRD v1.3, BR-79: the transfer's papers, attached while it is entered
  const att = usePendingFiles('stock')
  // round 3: dispatch takes the stock out of From at once and never below zero, so it waits until every line fits; a draft can still be saved
  const short = transferShortLines(lines, fromWh, { isStock: sku => transferable(idx.items.get(sku)), avail: sku => st.avail(sku, fromWh) })
  // round 10 (UAT retest): a transfer with no lines has nothing to send, so Save and dispatch waits for a line
  const noLines = !lines.some(l => l.sku && Number(l.qty) > 0)
  const shortWhy = short.length ? tf(server ? 'Not enough stock in {wh}: {lines}. You can save the draft now; submit it once the stock is there.' : 'Not enough stock in {wh}: {lines}. Lower the quantity or choose another source warehouse to dispatch; you can still save a draft.', { wh: idx.whs.get(fromWh)?.name ?? fromWh, lines: short.map(l => tf('{sku} needs {qty}, {avail} available', { sku: l.sku, qty: fmtQty(l.qty), avail: fmtQty(l.avail) })).join('; ') }) : ''
  const save = (dispatch: boolean) => {
    if (server) {
      // PROfixs save concept (22 Dec): one Save, always a draft; Submit on it dispatches. Process Setup can switch the draft off.
      void serverAct(() => old ? updateTransferOnServer(old.id, { fromWh, toWh, note, lines }) : transferOnServer({ fromWh, toWh, note, lines }),
        r => old ? `Transfer ${r.docNo} changed. It is still a draft: submit it to dispatch the stock.` : draftSaved(r, `Transfer ${r.docNo}`, `Transfer ${r.docNo} saved as draft. Submit it to dispatch the stock.`, `Transfer ${r.docNo} saved and dispatched. Stock is now in transit.`))
        .then(async r => { if (r) { await att.uploadTo('transfer', r.id); openDrawer({ kind: 'transfer', id: r.id }, true) } })
      return
    }
    let id = ''
    const ok = act(d => { const t = createTransfer(d, { fromWh, toWh, lines, note }); id = t.id; if (dispatch) dispatchTransfer(d, t.id) },
      dispatch ? 'Transfer created and dispatched. Stock is now in transit.' : 'Transfer saved as draft.')
    if (ok) openDrawer({ kind: 'transfer', id }, true)
  }
  const it = preset?.sku ? idx.items.get(preset.sku) : undefined
  return (
    <Drawer wide title={old ? tf('Edit transfer {no}', { no: old.no }) : 'New stock transfer'} subtitle={<ScopeLine />}
      footer={server ? <Actions><Btn perm={['inventory', 'create']} variant="primary" disabled={noLines} title={noLines ? tx('Add at least one item with a quantity.') : undefined} onClick={() => save(false)} data-testid="transfer-save-draft">Save</Btn></Actions>
        : <Actions><Btn perm={['inventory', 'post']} variant="primary" icon={<Send size={16} />} disabled={short.length > 0 || noLines} title={shortWhy || (noLines ? tx('Add at least one item with a quantity to dispatch.') : undefined)} onClick={() => save(true)} data-testid="transfer-save-dispatch">Save and dispatch</Btn><Btn perm={['inventory', 'create']} onClick={() => save(false)} data-testid="transfer-save-draft">Save draft</Btn></Actions>}>
      {preset?.reason && it && preset.toWh && (
        <div className="callout" data-testid="transfer-context">
          <b>{it.sku} {it.name}</b> · {idx.whs.get(preset.toWh)?.name} has {st.avail(it.sku, preset.toWh)} available against a reorder level of {it.reorderLevel}. {preset.reason}.
        </div>
      )}
      <div className="form-grid">
        <WhSelect label="From (source)" value={fromWh} onChange={setFrom} exclude={toWh} testid="transfer-from" />
        <WhSelect label="To (destination)" value={toWh} onChange={setTo} exclude={fromWh} testid="transfer-to" others={others} />
        <Field label="Note" wide><input value={note} onChange={e => setNote(e.target.value)} placeholder={tx('Optional reason or reference')} /></Field>
      </div>
      <LineEditor wh={fromWh} lines={lines} onChange={setLines} pick={transferable} pickRefused={i => tf('{sku} is a service or non-stock item: it is never in a warehouse, so it cannot be transferred.', { sku: i.sku })} info={(sku, qty) => {
        if (!fromWh) return null
        const a = st.avail(sku, fromWh)
        return <span className={qty > a ? 'neg' : ''}>{idx.whs.get(fromWh)?.name.replace(' Warehouse', '')}: <b>{a}</b> available{toWh && idx.whs.has(toWh) ? <> · {idx.whs.get(toWh)?.name.replace(' Warehouse', '')}: {st.onHand(sku, toWh)} on hand</> : null}{qty > a ? ' · not enough stock' : ''}</span>
      }} />
      {/* round 8 item 12: the short-stock reason on its own line above the footer, so the footer's buttons stay on one line */}
      {att.picker}
      {shortWhy && <p className="small neg above-foot" role="status" data-testid="transfer-short">{shortWhy}</p>}
    </Drawer>
  )
}

/** The transfer as a picture (graphics, 11 Dec): two warehouses joined by a road, with the van at the stage it has reached. */
function TransferRoute({ from, to, stage, qty }: { from: string; to: string; stage: 0 | 1 | 2; qty?: { units: number; sent: number; got: number } }) {
  const x = [62, 200, 338][stage]
  return (
    <div className="tr-route" data-testid="tr-route" data-stage={stage}>
      <svg viewBox="0 0 400 70" role="img" aria-label={`${from} → ${to}`}>
        <line x1="62" y1="34" x2="338" y2="34" className="tr-road" />
        <line x1="62" y1="34" x2={x} y2="34" className="tr-road-done" />
        {[62, 338].map((cx0, i) => <g key={i} className={stage === 2 || i === 0 ? 'tr-wh on' : 'tr-wh'} transform={`translate(${cx0 - 16} 18)`}>
          <path d="M0 12 L16 2 L32 12 V30 H0 Z" /><rect x="11" y="18" width="10" height="12" className="tr-door" />
        </g>)}
        <g className="tr-van" transform={`translate(${x - 14} ${stage === 1 ? 22 : 40})`}>
          <rect x="0" y="0" width="18" height="11" rx="2" /><path d="M18 3 H24 L28 7 V11 H18 Z" />
          <circle cx="6" cy="13" r="2.6" className="tr-wheel" /><circle cx="22" cy="13" r="2.6" className="tr-wheel" />
        </g>
      </svg>
      <div className="tr-route-names"><span>{from}</span><span>{to}</span></div>
      {qty && <div className="tr-route-qty" data-testid="tr-route-qty"><span>{tCount(qty.units, 'unit', 'units')} · {tx('sent')} {fmtQty(qty.sent)}</span><span>{tx('received')} {fmtQty(qty.got)}</span></div>}
    </div>
  )
}

/** The panel a linked document opens in, if it has one (UAT 11 Dec, 5c). */
const linkOpen = (x: ChainDoc): LinkedDoc => ({ id: x.id, no: x.no, open: x.kind === 'delivery' ? undefined : { kind: x.kind, id: x.id } as DrawerSpec })

export function TransferView({ id }: { id: string }) {
  const { idx, act, navigate, setReportState, setPrefs, busy, server, serverAct, openDrawer, closeDrawer, can } = useApp()
  const st = useStock()
  const t = idx.data.transfers.find(x => x.id === id)
  const nav = useDocNav('Transfer', idx.data.transfers, id, 'transfer')
  const [rec, setRec] = useState<Record<string, number>>({})
  // BR-109: what arrived short or damaged on each line, and why (it stays in transit until returned or written off)
  const [shortQ, setShortQ] = useState<Record<string, number>>({})
  const trqAsk = useTransferAsk()
  const [shortWhy, setShortWhy] = useState<Record<string, string>>({})
  if (!t) return <Drawer title="Transfer not found"><p>This transfer no longer exists.</p></Drawer>
  // a warehouse of a branch this user does not have is known only by name (server mode)
  const from = idx.whs.get(t.fromWh) ?? { id: t.fromWh, code: t.fromWh, name: t.fromName ?? t.fromWh, branchId: '' }, to = idx.whs.get(t.toWh) ?? { id: t.toWh, code: t.toWh, name: t.toName ?? t.toWh, branchId: '' }
  // server mode: only the steps the server says this user may take (it knows the branch rules)
  const may = (a: string) => !server || !!t.actions?.includes(a)
  const canReceive = (t.status === 'In Transit' || t.status === 'Partially Received') && may('receive')
  const units = t.lines.reduce((a, l) => a + l.qty, 0), outUnits = t.dispatch ? t.lines.reduce((a, l) => a + transferLeft(l), 0) : 0
  const posted = transferValue(t, idx.data.movements)
  const recQty = (sku: string, out: number) => rec[sku] ?? Math.max(0, out - (shortQ[sku] ?? 0))
  // BR-109: a request shows what was asked and why less was approved; a short shows what is still to settle
  const asRequest = t.lines.some(l => l.requested != null) && t.kind === 'request'
  const anyShort = t.lines.some(l => (l.short ?? 0) > 0)
  const shortsBad = canReceive && t.lines.some(l => (shortQ[l.sku] ?? 0) > 0 && (shortWhy[l.sku] ?? '').trim().length < 3)
  const openLedger = () => {
    setReportState('ledger', s => ({ ...s, filters: { ...defaultFilters(), from: addDays(t.date, -1) < addDays(today(), -29) ? addDays(t.date, -1) : addDays(today(), -29), sku: t.lines.length === 1 ? t.lines[0].sku : 'all' }, viewId: null }))
    setPrefs(p => ({ ...p, branch: 'all', warehouse: 'all' }))
    navigate({ module: 'reports', page: 'ledger' })
  }
  return (
    <Drawer wide linesWide nav={nav} del={{ type: 'transfer', id: t.id }}
      edit={server && t.status === 'Draft' && may('edit') && <Btn icon={<Pencil size={16} />} disabled={busy} data-testid="transfer-edit" onClick={() => openDrawer(t.kind === 'request' ? { kind: 'transfer-request-new', edit: t.id } : { kind: 'transfer-new', edit: t.id })}>Edit</Btn>}
      title={<>{t.no} <StatusBadge status={t.status} /></>} subtitle={<>{from.name} <ArrowRight size={14} aria-hidden className="rtl-flip" /> {to.name}</>}
      head={<><TransferRoute from={from.name} to={to.name} stage={t.status === 'Received' ? 2 : t.dispatch ? 1 : 0} qty={{ units, sent: t.dispatch ? units : 0, got: t.lines.reduce((a, l) => a + l.received, 0) }} /><TransferChain t={t} testid="transfer-steps" hint={<ForOrders type="transfer" id={t.id} />} facts={[['Created', fmtDate(t.date)], ['Lines', t.lines.length], ['Units', fmtQty(units)], !!t.dispatch && ['Still in transit', fmtQty(outUnits)], !!t.dispatch && ['Dispatched', fmtDate(t.dispatch.date)], t.receipts.length > 0 && ['Received', fmtDate(t.receipts.at(-1)!.date)], !!t.note && ['Reason', t.note]]} /></>}
      aside={<>
        <AsideBlock title="Route">
          <AsideRow label="From">{from.name}</AsideRow><AsideRow label="Branch">{idx.branches.get(from.branchId)?.name ?? t.fromBranchName}</AsideRow>
          <AsideRow label="To">{to.name}</AsideRow><AsideRow label="Branch">{idx.branches.get(to.branchId)?.name ?? t.toBranchName}</AsideRow>
        </AsideBlock>
        <AsideBlock title="Summary">
          {/* the posted figures, so the card agrees with the journals to the fils (UAT 11 Dec); a draft has posted nothing yet */}
          {costRestricted(idx.data) ? <AsideRow label={tx('Value at cost')}><span className="muted" data-testid="transfer-value-restricted">{tx('Restricted')}</span></AsideRow> : posted ? <>
            <AsideRow label={tx('Value sent')}><span data-testid="transfer-value-sent">{fmtAED(posted.sent)}</span></AsideRow>
            {t.status !== 'In Transit' && <AsideRow label={t.status === 'Received' ? tx('Value received') : tx('Received so far')}><span data-testid="transfer-value-received">{fmtAED(posted.received)}</span></AsideRow>}
          </> : <AsideRow label={tx('Value at cost (estimate)')}>{fmtAED(t.lines.reduce((a, l) => a + l.qty * avgCostAsOf(idx, l.sku, today()), 0))}</AsideRow>}
        </AsideBlock>
        {server && <TransferRequestAside t={t} />}
        {/* the document's own steps; the History section below is the audit trail, so the two no longer share a name (problem 29) */}
        <AsideBlock title="Timeline">
          <ul className="aside-hist">
            <li>{tx('Drafted')}<small>{fmtDate(t.date)}</small></li>
            {t.dispatch && <li>{tx('Dispatched')} · {t.dispatch.no}<small>{fmtDate(t.dispatch.date)}</small></li>}
            {t.receipts.map(r => <li key={r.id}>{tx('Received')} · {r.no}<small>{fmtDate(r.date)} · {r.lines.map(l => `${l.qty} ${l.sku}`).join(', ')}</small></li>)}
          </ul>
        </AsideBlock>
      {docPictures(idx, t.lines)}</>}
      footer={<Actions>
        {t.status === 'Draft' && may('dispatch') && <Btn perm={['inventory', 'post']} variant="primary" icon={<Send size={16} />} disabled={busy} data-testid="transfer-dispatch" onClick={() => server
          ? void serverAct(() => submitTransferOnServer(t.id), r => r.waiting ? `${t.no}: ${r.waiting}` : `${t.no} dispatched. ${from.name} reduced; stock is in transit to ${to.name}.`)
          : act(d => dispatchTransfer(d, t.id), `${t.no} dispatched. ${from.name} reduced; stock is in transit to ${to.name}.`)}>{server ? 'Submit' : 'Dispatch now'}</Btn>}
        {server && t.status === 'Draft' && may('cancel') && <Btn variant="ghost" disabled={busy} data-testid="transfer-cancel" onClick={() => void serverAct(() => cancelTransferOnServer(t.id), `${t.no} cancelled. No stock moved.`).then(r => { if (r) closeDrawer() })}>Cancel draft</Btn>}
        {canReceive && <Btn perm={['inventory', 'post']} variant="primary" icon={<PackageCheck size={16} />} disabled={busy || shortsBad} title={shortsBad ? tx('Say why each short or damaged quantity is short.') : undefined} data-testid="transfer-receive" onClick={() => {
          const lines = t.lines.map(l => ({ sku: l.sku, qty: recQty(l.sku, transferLeft(l)) }))
          const shorts = t.lines.filter(l => (shortQ[l.sku] ?? 0) > 0).map(l => ({ sku: l.sku, qty: shortQ[l.sku]!, reason: (shortWhy[l.sku] ?? '').trim() }))
          if (server) { void serverAct(() => receiveTransferOnServer(t.id, lines, shorts), shorts.length ? tf('Received at {wh}. What is short or damaged stays in transit until {from} takes it back or it is written off.', { wh: to.name, from: from.name }) : `Received at ${to.name}.`).then(r => { if (r) { setRec({}); setShortQ({}); setShortWhy({}) } }); return }
          if (act(d => receiveTransfer(d, t.id, lines), `Received at ${to.name}.`)) setRec({})
        }}>Receive quantities</Btn>}
        {server && <TransferRequestButtons t={t} fromName={from.name} toName={to.name} ask={trqAsk} />}
        <Btn icon={<BookOpen size={16} />} onClick={openLedger} data-testid="transfer-open-ledger">View in movement ledger</Btn>
      </Actions>}>
      {server && <TransferRequestPopups t={t} fromName={from.name} toName={to.name} ask={trqAsk} />}
      {server && t.status === 'Draft' && <ProcessBox docType="transfer" id={t.id} no={t.no} proc={t.proc} />}
      <Section title="Lines and live stock" className="doc-lines">
        {/* the table takes the panel's whole width (the side cards follow it), so Receive now is never cut off (problem 29, UAT 11 Dec) */}
        <div className="dt-scroll"><table data-qcols="4 5 6 7 8 9" className="dt dt-stack" data-testid="transfer-lines">
          <thead><tr><th>{tx('Item')}</th><ItemHeads />{asRequest && <th className="num">{tx('Asked')}</th>}<th className="num">{tx('Transfer qty')}</th><th className="num">{tx('Received')}</th><th className="num">{tx('In transit')}</th><th className="num">{tf('{wh} on hand', { wh: from.name.replace(' Warehouse', '') })}</th><th className="num">{tf('{wh} on hand', { wh: to.name.replace(' Warehouse', '') })}</th>{anyShort && <th>{tx('Short or damaged')}</th>}{canReceive && <th className="num">{tx('Receive now')}</th>}{canReceive && server && <th>{tx('Short or damaged now')}</th>}</tr></thead>
          <tbody>{t.lines.map(l => {
            const out = t.dispatch ? transferLeft(l) : 0
            const settledShort = (l.returned ?? 0) + (l.writtenOff ?? 0)
            const it = idx.items.get(l.sku)
            return (
              <tr key={l.sku}>
                <td className="line-item"><ItemCell sku={l.sku} name={it?.name} /></td><ItemCols sku={l.sku} desc={l.desc} />
                {asRequest && <td className="num" data-testid={`asked-${l.sku}`}>{fmtQty(l.requested ?? l.qty)}{l.approveReason && <div className="small muted" data-testid={`cut-why-${l.sku}`}>{tf('{n} approved: {why}', { n: fmtQty(l.qty), why: l.approveReason })}</div>}</td>}
                <td className="num"><span><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} unit /></span><LotLines sku={l.sku} batches={l.batches} testid={`transfer-lot-${l.sku}`} /></td><td className="num">{fmtQty(l.received)}</td>
                <td className="num" data-testid={`transit-${l.sku}`}><b>{fmtQty(out)}</b></td>
                <td className="num" data-testid={`src-${l.sku}`}>{idx.whs.has(t.fromWh) ? fmtQty(st.onHand(l.sku, t.fromWh)) : <span className="muted" title={tx('Another branch: its stock is not shown here')}>—</span>}</td><td className="num" data-testid={`dst-${l.sku}`}>{idx.whs.has(t.toWh) ? fmtQty(st.onHand(l.sku, t.toWh)) : <span className="muted" title={tx('Another branch: its stock is not shown here')}>—</span>}</td>
                {anyShort && <td data-testid={`short-${l.sku}`}>{(l.short ?? 0) > 0 ? <>{fmtQty(l.short ?? 0)} · <span className="small">{l.shortReason}</span>{settledShort > 0 && <div className="small muted">{[(l.returned ?? 0) > 0 ? tf('{n} back at the sender', { n: fmtQty(l.returned ?? 0) }) : '', (l.writtenOff ?? 0) > 0 ? tf('{n} written off', { n: fmtQty(l.writtenOff ?? 0) }) : ''].filter(Boolean).join(' · ')}</div>}</> : <span className="muted">—</span>}</td>}
                {canReceive && <td className="num">{out > 0 ? <QtyInput it={it} max={Math.max(0, out - (shortQ[l.sku] ?? 0))} value={recQty(l.sku, out)} label={`Receive quantity for ${l.sku}`} testid={`receive-${l.sku}`} onChange={n => setRec(r => ({ ...r, [l.sku]: n }))} /> : <span className="muted">{tx('Done')}</span>}</td>}
                {canReceive && server && <td>{out > 0 ? <div className="short-cell"><QtyInput it={it} max={out} value={shortQ[l.sku] ?? 0} label={tf('Short or damaged quantity for {sku}', { sku: l.sku })} testid={`short-qty-${l.sku}`} onChange={n => { setShortQ(s => ({ ...s, [l.sku]: n })); setRec(r => { const x = { ...r }; delete x[l.sku]; return x }) }} />{(shortQ[l.sku] ?? 0) > 0 && <input value={shortWhy[l.sku] ?? ''} maxLength={200} placeholder={tx('Why: damaged, missing…')} aria-label={tf('Why {sku} is short', { sku: l.sku })} onChange={e => setShortWhy(w => ({ ...w, [l.sku]: e.target.value }))} data-testid={`short-why-${l.sku}`} />}</div> : null}</td>}
              </tr>)
          })}</tbody>
        </table></div>
        {t.status === 'Draft' && <p className="muted small" data-testid="transfer-draft-note">{tf(!server ? 'Dispatch reduces stock at {wh} and creates stock in transit. Nothing has been posted yet.' : t.kind === 'request' ? 'Submit asks {wh} to approve and send the stock. Nothing moves until then.' : 'Submit reduces stock at {wh} and creates stock in transit. Nothing has been posted yet.', { wh: from.name })}</p>}
        {canReceive && <p className="muted small">{tx('Enter a lower quantity for a partial receipt. The remainder stays in transit.')}</p>}
        {canReceive && server && <p className="muted small">{tx('Short or damaged: enter the quantity and why. It stays in transit until the sender takes it back or Owner or Finance writes it off.')}</p>}
        {t.status === 'Requested' && <p className="muted small" data-testid="trq-waiting">{tf('Waiting for {wh} to approve. Nothing moves until it is approved and dispatched.', { wh: from.name })}</p>}
      </Section>
      <Attachments docType="transfer" docId={t.id} canAdd={can('inventory', 'create')} />
      <RelatedDocs type="transfer" id={t.id} />
      <DocNotes kind="transfer" id={t.id} />
      <RecordDetails><Section title={productWording('Finance posting (illustrative)')}>{server && can('finance', 'view') ? <ServerPostings sourceId={t.id} empty={tx(t.dispatch ? 'No finance postings for this transfer.' : 'Nothing posts until the transfer is dispatched: then its value moves from stock to goods in transit.')} />
        : server ? <p className="muted small" data-testid="postings-where">{tx(t.dispatch ? (t.status === 'In Transit' ? 'Its dispatch is posted to the ledger: the value moved from stock to goods in transit. The receipt posts when the goods arrive. The ledger itself is open to Finance.' : 'Its dispatch and receipt are posted to the ledger under this transfer\'s number. The ledger itself is open to Finance.') : 'Nothing posts until the transfer is dispatched: then its value moves from stock to goods in transit.')}</p>
        : <Postings sourceId={t.id} empty={t.dispatch ? undefined : 'Nothing posts until the transfer is dispatched: then its value moves from stock to goods in transit.'} />}</Section>
<History docId={t.id} kind="transfer" /></RecordDetails>
    </Drawer>
  )
}

/* =================== PURCHASE ORDER =================== */
export function PONew({ preset, amend, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; preset?: { sku?: string; wh?: string; qty?: number; supplierId?: string }; amend?: string }) {
  const att = usePendingFiles('buy')
  const { idx, prefs, act, openDrawer, user, server, serverAct, branchesAllowed } = useApp()
  const st = useStock()
  const cf = (start ?? {}) as Partial<{ supplierId: string; wh: string; lines: EditLine[]; docDisc: string; roundOff: string; fxp: FxPick; cc: string }>
  const supFor = (sku?: string) => idx.data.pos.slice().reverse().find(p => p.lines.some(l => l.sku === sku))?.supplierId
  // changing an order (10 Dec, server): it opens with its own lines to change, add to or remove
  const amendPo = amend ? idx.data.pos.find(x => x.id === amend) : undefined
  // BRD v1.3, BR-98: an order with goods received on it is changed within rules (the server checks them again): its lines stay,
  // a received line keeps its price, discount and unit and never goes below what came in, a billed line does not change, and the
  // supplier, store and currency stay. Lines can be added.
  const afterReceipt = !!amendPo && amendPo.lines.some(l => l.received > 0)
  const lockOf = (sku: string): LineLock | undefined => {
    const l = afterReceipt ? amendPo!.lines.find(x => x.sku === sku) : undefined
    if (!l) return undefined
    if ((l.billed ?? 0) > 0) return { keep: true, all: true, note: tf('{n} on a supplier bill: this line cannot change', { n: fmtQty(l.billed ?? 0) }) }
    if (l.received > 0) return { keep: true, price: true, unit: true, minQty: l.received, note: tf(taxCodes && showTax ? '{n} received: not below that; price, unit and tax code stay' : '{n} received: not below that; price and unit stay', { n: fmtQty(l.received) }) }
    return { keep: true, note: tx('Nothing received yet: can change, stays on the order') }
  }
  const [supplierId, setSup] = useState(amendPo?.supplierId ?? cf.supplierId ?? preset?.supplierId ?? (preset?.sku ? supFor(preset.sku) : undefined) ?? '')
  const [wh, setWh] = useState(amendPo?.wh ?? cf.wh ?? preset?.wh ?? ownFirstStore(idx.data.warehouses, prefs.warehouse, branchesAllowed))
  const [expected, setExp] = useState(amendPo?.expected && amendPo.expected >= today() ? amendPo.expected : addDays(today(), 7))
  const cost = (sku: string) => round2(avgCostAsOf(idx, sku, today()))
  // round 8: the lines it opened with, so Cancel asks first once any are added or changed
  const [startLines] = useState<EditLine[]>(() => amendPo ? amendPo.lines.map(l => ({ sku: l.sku, qty: l.qty, amount: l.cost, ...lineUnit(l), ...(l.discPct ? { disc: l.discPct } : {}), ...(l.tax && l.tax !== 'RC' ? { tax: l.tax } : {}), ...(l.cc ? { cc: l.cc } : {}) })) : cf.lines ?? (preset?.sku ? [{ sku: preset.sku, qty: preset.qty ?? 10, amount: cost(preset.sku) }] : []))
  const [lines, setLines] = useState<EditLine[]>(startLines)
  // 29 Dec: the cost centre of the whole order; a line can have its own
  const [cc, setCc] = useState(amendPo?.costCentre ?? cf.cc ?? '')
  // BR-42 (server): a discount % on each line, then a discount on the whole order spread over the lines by net; VAT on what is left
  const [docDisc, setDocDisc] = useState<string>(amendPo?.docDiscount ? String(amendPo.docDiscount) : cf.docDisc ?? '')
  const orderDisc = server ? Math.max(0, Number(docDisc) || 0) : 0
  // client 26 Dec: the round-off, typed up or down, part of the order's total
  const [roundOff, setRoundOff] = useState<string>(amendPo?.roundOff ? String(amendPo.roundOff) : cf.roundOff ?? '')
  const ro = server ? typed(roundOff) : 0
  const gross = lines.reduce((s, l) => s + l.qty * (l.amount ?? 0), 0)
  const lineDisc = server ? lines.reduce((s, l) => s + round2(l.qty * (l.amount ?? 0) * (l.disc ?? 0) / 100), 0) : 0
  const net = gross - lineDisc - orderDisc
  // an overseas supplier is reverse charge on the server whatever the line says, so no code is sent for it
  const sendLines = () => lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...(l.tax && taxOk(l.tax) ? { tax: l.tax } : {}), ...(amendPo || l.cc ? { cc: l.cc ?? '' } : {}) }))
  // BRD v1.3, stream E (BR-97): each line's tax code from the Tax Codes master. It starts as the item's; an overseas supplier
  // is always reverse charge (shown, not offered). VAT below follows each line's code.
  const taxCodes = useTaxCodes()
  const supVat = idx.data.suppliers.find(s => s.id === supplierId)?.vatTreatment
  const showTax = server && !!taxCodes?.length
  const buyTax = (it: import('../lib/types').Item | undefined, sku: string) => buyTaxDefault((it ?? idx.items.get(sku))?.taxCode, supVat)
  // client answer 15 Dec (4.8): an import may be VAT-RCM IMPORT, VAT 0% or UNREG; a code this supplier cannot take (one
  // chosen before the supplier changed) falls back to the supplier's default
  const taxOk = (code: string) => taxCodes ? taxChoices(taxCodes, 'buy', supVat).some(c => c.code === code) : supVat !== 'overseas'
  const lineTax = (l: { tax?: string; sku: string }) => l.tax && taxOk(l.tax) ? l.tax : buyTax(undefined, l.sku)
  // VAT the order adds: reverse charge is not added to what is owed; without the codes it is the flat rate, as before
  const poVat = showTax ? round2(lines.reduce((t, l) => {
    const code = lineTax(l)
    if (code === 'RC' || taxCodes?.find(c => c.code === code)?.kind === 'reverse') return t
    const g = l.qty * (l.amount ?? 0), ln = g - round2(g * (l.disc ?? 0) / 100)
    const share = gross - lineDisc > 0 ? ln * orderDisc / (gross - lineDisc) : 0
    return t + round2((ln - share) * (rateOf(taxCodes, code) ?? VAT_RATE))
  }, 0)) : net * VAT_RATE
  const [fxp, setFxp] = useState<FxPick>(() => amendPo ? fxKept(amendPo.fx) : cf.fxp ?? fxPick(idx.data, idx.data.suppliers.find(s => s.id === supplierId)?.currency, today()))
  const pickSupplier = (v: string) => { setSup(v); setFxp(fxPick(idx.data, idx.data.suppliers.find(s => s.id === v)?.currency, today())) }
  // 26 Dec: taking the suggested supplier also takes their last price, on lines still at the price filled in for the one before.
  // 27 Dec: so does choosing any supplier, on every purchase form (LineEditor)
  const lastBuys = useLastPrices('buy', supplierId || undefined).book
  // stock already on order or free in another warehouse: shown under each line, and asked about before the order is issued
  const buy = useBuyChecks(wh, lines.map(l => l.sku))
  // round 7: an order being changed is not "already on order" for itself (it warned about its own lines before)
  const notSelf = (cs: Record<string, BuyCheck>): Record<string, BuyCheck> => amendPo ? Object.fromEntries(Object.entries(cs).map(([k, c]) => [k, { ...c, openPOs: c.openPOs.filter(o => o.poId !== amendPo.id) }])) : cs
  const checks = notSelf(buy.checks)
  const latest = async () => notSelf(await buy.latest())
  const [confirming, setConfirming] = useState(false)
  // round 9 (UAT retest): the server takes stock items only on a purchase order (a service or non-stock item is refused on
  // save), so the form says so first: Find items shows them as not available, the Add item list and the scanner leave them
  // out, and a line already on the form names the reason and holds Issue back. Sales documents still take service lines.
  const notOnPO = (sku: string) => tf("{sku} is a service or non-stock item. A purchase order takes stock items only: put it on the supplier's bill.", { sku })
  const badLines = server ? lines.filter(l => { const it = idx.items.get(l.sku); return !!it && !transferable(it) }).map(l => l.sku) : []
  // BR-98: a received line below what came in holds the save back, with the reason
  const belowReceived = afterReceipt ? lines.filter(l => { const was = amendPo!.lines.find(x => x.sku === l.sku); return !!was && l.qty < was.received - 0.0001 }).map(l => l.sku) : []
  const badWhy = badLines.length ? tf("Remove {skus} to save this purchase order: it takes stock items only. Put services and non-stock items on the supplier's bill.", { skus: badLines.join(', ') })
    : belowReceived.length ? tf('{skus}: the quantity cannot go below what was already received.', { skus: belowReceived.join(', ') }) : ''
  // round 9: the stock check before the save counts as the save, so Issue shows Saving… and the footer waits from the press
  const [checking, setChecking] = useState(false)
  // UAT 28 Dec: Save waits for a supplier and an item line, and says which is missing
  const poNeeds = [!supplierId && 'a supplier', !lines.some(l => l.sku && l.qty > 0) && 'an item line']
  const issue = async () => {
    if (badLines.length || belowReceived.length) return
    setChecking(true)
    try { const c = await latest(); if (lines.some(l => hasWarning(c[l.sku]))) { setConfirming(true); return } save() } finally { setChecking(false) }
  }
  const save = () => {
    setConfirming(false)
    if (server && amendPo) {
      void serverAct(() => amendPOOnServer(amendPo.id, { costCentre: cc, supplierId, wh, expected, lines: sendLines(), docDiscount: orderDisc, roundOff: ro, fx: fxp.currency === currencyCode() ? undefined : { currency: fxp.currency, rate: pickRate(fxp) } }),
        r => r.status === 'partly_received' || r.status === 'received' ? `Purchase order ${r.docNo} changed. ${r.status === 'partly_received' ? 'It is waiting for the rest of the goods.' : 'Everything on it has been received.'}` : r.approvalNeeded ? `Purchase order ${r.docNo} changed. It is a draft again: ${r.approvalNeeded}. Send it for approval from the order.` : r.status === 'open' ? `Purchase order ${r.docNo} changed and issued again.` : `Purchase order ${r.docNo} changed. It is still a draft: submit it to issue it.`)
        .then(async r => { if (r) { await att.uploadTo('purchase_order', r.id); openDrawer({ kind: 'po', id: r.id }, true) } })
      return
    }
    if (server) {
      void serverAct(() => purchaseOrderOnServer({ costCentre: cc || undefined, supplierId, wh, date: today(), expected, lines: sendLines(), docDiscount: orderDisc, roundOff: ro, fx: { currency: fxp.currency, rate: pickRate(fxp) } }), r => r.waiting ? `Purchase order ${r.docNo} saved as draft. ${r.waiting}` : r.status === 'open' && !r.autoSubmit ? `Purchase order ${r.docNo} issued.` : draftSaved(r, `Purchase order ${r.docNo}`, `Purchase order ${r.docNo} saved as draft. Submit it to issue it to the supplier.`, `Purchase order ${r.docNo} saved and issued.`))
        .then(async r => { if (r) { await att.uploadTo('purchase_order', r.id); openDrawer({ kind: 'po', id: r.id }, true) } })
      return
    }
    let id = ''
    let waiting = false
    if (act(d => { const po = createPOWithApproval(d, { supplierId, wh, expected, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount ?? 0, ...lineUnit(l) })), fx: { currency: fxp.currency, rate: Number(fxp.rate) } }, user.id); id = po.id; waiting = po.status === 'Awaiting approval' }, () => waiting ? 'Purchase order sent for approval.' : 'Purchase order issued.')) openDrawer({ kind: 'po', id }, true)
  }
  return (
    <Drawer wide dirty={linesEntered(startLines, lines) || orderDisc !== (amendPo?.docDiscount ?? typed(cf.docDisc ?? '')) || ro !== (amendPo?.roundOff ?? typed(cf.roundOff ?? '')) || cc !== (amendPo?.costCentre ?? cf.cc ?? '') || lines.some((l, i) => (l.cc ?? '') !== (startLines[i]?.cc ?? ''))} title={amendPo ? `Change purchase order ${amendPo.no}` : 'New purchase order'} subtitle={<ScopeLine />} footer={<Actions saving={checking}>{badWhy && <span className="small neg save-missing foot-reason" role="status" data-testid="po-nonstock-why">{badWhy}</span>}{!badWhy && <SaveNeeds needs={poNeeds} />}<Btn perm={['procurement', 'create']} variant="primary" disabled={badLines.length > 0 || belowReceived.length > 0 || poNeeds.some(Boolean)} title={badWhy || undefined} onClick={() => void issue()} data-testid={amendPo ? 'po-amend-save' : 'po-issue'}>{amendPo ? 'Save changes' : server ? 'Save' : 'Issue purchase order'}</Btn></Actions>}>
      {amendPo && !afterReceipt && <p className="info-note" data-testid="po-amend-note">Changing <b>{amendPo.no}</b>: change any quantity or cost, add items or remove lines. Nothing has been received on it yet.</p>}
      {amendPo && afterReceipt && <p className="info-note" data-testid="po-amend-note">Changing <b>{amendPo.no}</b> after goods came in: add items, raise quantities, change the expected date, and change lines with nothing received yet. A received line keeps its price, unit{showTax ? <> and tax code</> : null} and cannot go below what came in; a line on a supplier bill is locked. The supplier, warehouse and currency stay.</p>}
      <div className="form-grid">
        <Field label="Supplier"><MasterSelect kind="supplier" value={supplierId} onChange={pickSupplier} testid="po-supplier" disabled={afterReceipt}><option value="">{tx('Choose supplier…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{supplierId && <><PartyDetails type="suppliers" id={supplierId} /><PartyBalance type="suppliers" id={supplierId} /></>}{!afterReceipt && <BestSupplier skus={lines.map(l => l.sku)} current={supplierId} onUse={pickSupplier} testid="po-best" />}</Field>
        <WhSelect label="Deliver to" value={wh} onChange={setWh} disabled={afterReceipt} />
        <Field label="Expected delivery"><input type="date" value={expected} min={today()} onChange={e => setExp(e.target.value)} /></Field>
        {afterReceipt ? <Field label="Currency"><div className="muted" data-testid="po-currency-kept">{amendPo!.fx ? `${amendPo!.fx.currency} · ${tx('rate kept from the order')}` : currencyCode()}</div></Field>
          : <CurrencyPicker value={fxp} onChange={setFxp} date={today()} partyCurrency={idx.data.suppliers.find(s => s.id === supplierId)?.currency} side="suppliers" allowed={allowedCurrencies(idx.data.suppliers.find(s => s.id === supplierId))} kept={amendPo && amendPo.supplierId === supplierId ? amendPo.fx?.currency ?? currencyCode() : undefined} testid="po" />}
        {server && <Field label="Cost centre"><CostCentreField value={cc} onChange={setCc} fallback={idx.data.suppliers.find(s => s.id === supplierId)?.costCentre} testid="po-cc" items={lines} onItems={setLines} /></Field>}
      </div>
      <LineEditor side="buy" withDisc={server} pick={server ? transferable : undefined} pickRefused={i => notOnPO(i.sku)} wh={wh} party={supplierId || undefined} locks={afterReceipt ? lockOf : undefined} fx={fxp.currency === currencyCode() ? undefined : { currency: fxp.currency, rate: pickRate(fxp) }} lines={lines} onChange={setLines} amountLabel="Unit cost" startsFilled={!amendPo && !start} defaultAmount={i => cost(i.sku)} taxCol={showTax && taxCodes ? { all: taxCodes, choices: taxChoices(taxCodes, 'buy', supVat), defaultFor: buyTax } : undefined}
        info={sku => { const it = idx.items.get(sku), last = lastPriceIn(lastBuys, it, lines.find(l => l.sku === sku)?.uom)
        // BRD v1.2, BR-49: one compact row of flags per line; each flag's detail opens over the line on hover, focus or tap
        return <>{badLines.includes(sku) && <span className="neg" role="status" data-testid={`po-nonstock-${sku}`}>{notOnPO(sku)}</span>}<LineFlags className="so-checks" testid={`line-flags-${sku}`}>
          {wh && !it?.kind && <LineFlag icon={<Package size={12} aria-hidden />} label={<>{fmtQty(st.onHand(sku, wh))} {tx('here')}</>} testid={`onhand-${sku}`}><span>On hand here: <b>{st.onHand(sku, wh)}</b> {it?.uom}</span></LineFlag>}
          {supplierId && <LineFlag icon={<Clock size={12} aria-hidden />} label={last ? <>{tx('Last')} {fmtAED(last.price)}</> : tx('First from them')} testid={`last-cost-flag-${sku}`}>
            <span data-testid={`last-cost-${sku}`}>{last ? <>Last rate from this supplier: <b>{fmtAED(last.price)}</b> on {fmtDate(last.date)} ({last.doc})</> : 'Not bought from them before'}</span></LineFlag>}
          <SupplierPick sku={sku} current={supplierId} onUse={pickSupplier} /><BuyWarning check={checks[sku]} wh={wh} qty={lines.find(l => l.sku === sku)?.qty ?? 0} /></LineFlags></> }}
        rateTools={sku => <PriceHistoryButton sku={sku} side="purchase" partyId={supplierId || undefined} />} />
      {server && <div className="form-grid" data-testid="po-discounts"><Field label="Discount on the whole order (AED)" hint="Spread over the lines by their net, after any line discount. VAT is on what is left."><input type="number" min={0} step={0.01} value={docDisc} placeholder="0.00" disabled={afterReceipt} title={afterReceipt ? tx('Goods came in at the discounted cost, so the order discount stays.') : undefined} onChange={e => setDocDisc(e.target.value)} data-testid="po-doc-discount" /></Field></div>}
      {server && <div className="totals"><RoundOff value={roundOff} onChange={setRoundOff} before={round2(net + poVat)} testid="po-round-off" {...(fxp.currency === currencyCode() ? {} : { rate: pickRate(fxp), currency: fxp.currency })} /></div>}
      <div className="totals">{server && (lineDisc > 0 || orderDisc > 0) && <><span data-testid="po-gross">{tx('Gross')} {fmtAED(gross)}</span>{lineDisc > 0 && <span data-testid="po-line-disc">{tx('Line discounts')} −{fmtAED(lineDisc)}</span>}{orderDisc > 0 && <span data-testid="po-order-disc">{tx('Order discount')} −{fmtAED(orderDisc)}</span>}</>}<span>{tx('Net')} {fmtAED(net)}</span><span data-testid="po-vat">{showTax && lines.some(l => lineTax(l) !== 'SR') ? tx('VAT') : tx(VAT_LABEL)} {fmtAED(poVat)}</span><RoundOffShown value={ro} testid="po-round-off-shown" /><b data-testid="po-total">{tx('Total')} {fmtAED(net + poVat + ro)}</b>{fxp.currency !== currencyCode() && <FxTotal fx={fxp} aed={round2(net + poVat + ro)} label={`Total in ${fxp.currency}`} testid="po-fx-total" />}</div>
      {att.picker}
      {confirming && <Modal ask title="This stock may already be covered" onClose={() => setConfirming(false)}
        actions={<><Btn onClick={() => setConfirming(false)} data-testid="buy-confirm-back">Go back</Btn><Btn variant="primary" onClick={save} data-testid="buy-confirm-issue">{amendPo ? tx('Save the changes anyway') : server ? 'Save anyway' : 'Issue purchase order anyway'}</Btn></>}>
        <BuyConfirmBody checks={checks} skus={lines.map(l => l.sku)} change={!!amendPo} />
      </Modal>}
    </Drawer>
  )
}

export function POView({ id, draft }: { id: string; draft?: DraftEdit }) {
  const { idx, act, openDrawer, closeDrawer, busy, user, server, serverAct, can } = useApp()
  const po = idx.data.pos.find(x => x.id === id)
  const nav = useDocNav('Purchase order', idx.data.pos, id, 'po')
  // 22 Dec: Receive goods saves a goods receipt draft; Edit on that draft opens the order's review again, with what was typed
  const df = (draft?.form ?? {}) as Partial<{ review: ReviewResult; lots: Record<string, Lot>; extra: EditLine[] }>
  const waiting = useDraftsFrom(id, draft?.id)
  const [rec, setRec] = useState<Record<string, number>>({})
  const [lots, setLots] = useState<Record<string, Lot>>(df.lots ?? {})
  // items that came with this delivery but are not on the order (server): received on the same goods receipt
  const [extra, setExtra] = useState<EditLine[]>(df.extra ?? [])
  const advPaid = useOrderAdvances('po', id)
  // 16 Dec 2.2: Receive goods opens a review of the receipt, filled from the order, before anything is posted
  const [reviewing, setReviewing] = useState(!!draft)
  // 15 Dec 4.8: a line's tax code is shown by the client's name for it (VAT 5%, VAT-RCM IMPORT, ...)
  const viewCodes = useTaxCodes()
  if (!po) return <Drawer title="Purchase order not found"><p>This order no longer exists.</p></Drawer>
  // a goods receipt draft of this order waits to be submitted: it takes the place of Receive goods
  // (Workflow Studio 2A: where the bill comes first, only goods already billed can come in)
  const canReceive = !po.cancelled && po.status !== 'Received' && po.status !== 'Awaiting approval' && !waiting.some(d => d.docType === 'grn') && (!billsOnlyFirst(po) || po.lines.some(l => receivableNow(po, l) > 0.00001))
  // BRD v1.3, BR-98: goods have come in and the order is not closed (closed short, or everything received and billed): it can still be changed
  const changeAfterReceipt = !po.cancelled && !po.closedShort && (po.status === 'Partially Received' || po.status === 'Received') && poStatusOf(idx.data, po) !== 'Closed (Billed)'
  // a draft on the server with no approval request behind it (awarded quote, back order): confirm it or cancel it here
  const isDraft = server && !po.cancelled && po.status === 'Awaiting approval' && !po.approvalId
  const q = (sku: string, rem: number) => rec[sku] ?? rem
  // BR-42 (server): with discounts the order's own net is used; without, the figures are as before
  const anyDisc = !!po.docDiscount || po.lines.some(l => (l.lineDiscount ?? 0) + (l.docShare ?? 0) > 0)
  // 15 Dec (compared with Business Central): how much of each line is billed, for those who buy or pay (not the warehouse,
  // which sees no bills); server orders only, where the server counts it
  const showBilled = server && po.lines.some(l => l.billed !== undefined) && (can('procurement', 'create') || can('finance', 'view'))
  const net = anyDisc && po.amounts ? po.amounts.net : po.lines.reduce((s, l) => s + l.qty * l.cost, 0)
  // an order closed short gave up what did not come in: what came in is all there is to bill
  const poDue = (l: (typeof po.lines)[number]) => (po.closedShort ? Math.max(l.received, l.billed ?? 0) : l.qty)
  const poAll = round2(po.lines.reduce((s, l) => s + poDue(l) * l.cost, 0)), poBilled = round2(po.lines.reduce((s, l) => s + Math.min(l.billed ?? 0, poDue(l)) * l.cost, 0))
  // BRD v1.3, stream E: each line's tax code is shown, and once any line is not standard rated (or the supplier is reverse
  // charge) the VAT is the order's own, worked out line by line on the server
  const taxShown = server && po.lines.some(l => l.tax)
  const ownTax = server && po.lines.some(l => l.tax && l.tax !== 'SR')
  const poVatShown = (anyDisc || ownTax) && po.amounts ? po.amounts.vat : net * VAT_RATE
  const overdue = canReceive && po.expected < today()
  // BR-40: other open orders of this supplier for the same store and currency, which can come in on one receipt with this one
  const combinable = server && canReceive && !po.cancelled ? idx.data.pos.filter(x => x.id !== po.id && !x.cancelled && x.supplierId === po.supplierId && x.wh === po.wh && (x.status === 'Open' || x.status === 'Partially Received')
    && (x.fx?.currency ?? '') === (po.fx?.currency ?? '') && x.lines.some(l => receivableNow(x, l) > 0)) : []
  // goods received and not all sent back yet: only then can more go back
  const canReturn = returnable(idx.data, po.id).some(r => r.left > 0)
  // on the server each goods receipt is shown as posted, with its own number and date (UAT retest R02)
  const grns = po.grns ?? po.receipts
  // the steps follow what has come in, so Partly received is not shown before any goods arrive (review 11 Dec)
  const steps = poSteps(po, grns.length)
  // review 11 Dec, item 7, kept inside the one purchase stepper: under its Receipt step, how far the goods have come in
  // UAT retest (3c): before anything comes in, the line says so ("Not received yet"), not "Partly received · 0 of 20"
  // round 2 (item 1): the words follow the counts: "2 of 6 units received" and "4 units to come", "All 6 units received", or
  // closed short; never "Fully received: 2 of 6" nor "Partly received · In one delivery"
  const rl = poReceiptLine(po)
  // round 10 follow-up: "1 unit to come", not "1 units to come" (whole counts take the noun's own forms; a part quantity reads as units)
  const unitsToCome = (q: number) => Number.isInteger(q) ? tf('{n} to come', { n: tCount(q, 'unit', 'units') }) : tf('{n} units to come', { n: fmtQty(q) })
  // round 3: one next step for the stepper and the primary button, so the two never disagree (as on the invoice)
  const left = poUnitsLeft(idx.data, po)
  const aheadLeft = server && billsFirst(po) ? [...aheadOf(idx.data, po).values()].reduce((s, n) => s + n, 0) : 0
  const next = poNextStep({ canReceive, toCome: left.toCome, unbilled: left.unbilled + aheadLeft, ...(po.buyOrder?.[0] === 'bill_first' ? { billFirst: { onTheWay: po.lines.reduce((s, l) => s + (l.transitQty ?? 0), 0) } } : {}) })
  const lastIn = grns.length ? fmtDate(grns.at(-1)!.date) : ''
  // received goods not yet billed: the order's next step can be its supplier bill (for those who record bills)
  const billNow = !po.cancelled && (unbilledReceipts(idx.data, po.id).length > 0 || (server && canBillAhead(idx.data, po))) && can('finance', 'create') && !waiting.some(d => d.docType === 'bill')
  // client feedback 16 Dec (sheet 4.7): an advance to the supplier from the order, while it is issued, not yet fully billed
  // and not fully paid in advance, for those who pay suppliers
  const advRoom = round2(orderTotal('po', po) - advPaid.total)
  const payAdvanceNow = !po.cancelled && !isDraft && po.status !== 'Awaiting approval' && poStatusOf(idx.data, po) !== 'Closed (Billed)' && advRoom > 0.004 && can('finance', 'post')
    && !waiting.some(d => d.docType === 'supplier_payment') // an advance already waits on this order: it is posted from its draft
  const receiptProgress = !rl ? undefined : <span className="ds-from po-progress" data-testid="po-receipt-progress">
    {rl.kind === 'none' ? <span className={`ds-${steps.fully}`} data-testid="po-step-none">{tx('Not received yet')} · {unitsToCome(rl.toCome)}</span>
      : rl.kind === 'part' ? <><span className="ds-done" data-testid="po-step-partly">✓ {tf('{done} of {all} units received', { done: fmtQty(rl.done), all: fmtQty(rl.all) })}{lastIn ? ` · ${lastIn}` : ''}</span>
        {' · '}<span className={`ds-${steps.fully}`} data-testid="po-step-fully">{unitsToCome(rl.toCome)}</span></>
        : rl.kind === 'all' ? <span className="ds-done" data-testid="po-step-fully">✓ {tf('All {n} units received', { n: fmtQty(rl.all) })}{lastIn ? ` · ${steps.oneDelivery ? `${tx('In one delivery')}, ${lastIn}` : lastIn}` : ''}</span>
          : <span className="ds-done" data-testid="po-step-fully">{tf('{done} of {all} units received', { done: fmtQty(rl.done), all: fmtQty(rl.all) })} · {tx('Order closed, nothing more to come')}</span>}
  </span>
  const extraEditor = <LineEditor lots wh={po.wh} side="buy" party={po.supplierId} lines={extra} onChange={setExtra} amountLabel="Cost" defaultAmount={it => it.cost} />
  const review = reviewing && server && <ReviewPost page={!!draft} kind="receipt" title={draftTitle(draft, 'goods receipt', tf('Review goods receipt for {no}', { no: po.no }))} fx={po.fx}
        extraLines={draft && !billsOnlyFirst(po) ? extraEditor : undefined}
        intro={tf('Filled from {no}: change any quantity (less for a part delivery), then save the receipt into {wh}.', { no: po.no, wh: idx.whs.get(po.wh)?.name ?? '' })}
        costEditable={isFullAdmin(idx.data, user.id)} initial={df.review} onClose={() => draft?.amend ? closeDrawer() : draft ? openDrawer({ kind: 'posting-draft', id: draft.id }, true) : setReviewing(false)} landedOk extra={extra.filter(l => l.sku && l.qty > 0).map((l, i) => ({ key: `x${i}`, sku: l.sku, qty: l.qty, cost: l.amount ?? 0 }))}
        lots={lots} onLot={(sku, lot) => setLots(x => ({ ...x, [sku]: lot }))} extraLots={extra} onExtraLot={(sku, lot) => setExtra(x => x.map(l => l.sku === sku ? { ...l, lot } : l))}
        supplierId={po.supplierId} lines={po.lines.map((l, i) => ({ key: String(i + 1), sku: l.sku, desc: l.desc, ordered: l.qty, done: l.received, left: receivableNow(po, l), qty: Math.max(0, q(l.sku, receivableNow(po, l))), price: l.netUnit ?? l.cost, fromTransit: l.transitQty }))}
        onPost={async r => {
          const more = extra.filter(l => l.sku && l.qty > 0)
          const qtys = po.lines.map((_l, i) => r.qty[String(i + 1)] ?? 0), costs = po.lines.map((_l, i) => r.cost[String(i + 1)])
          const value = round2(po.lines.reduce((s, l, i) => s + qtys[i]! * (costs[i] ?? l.netUnit ?? l.cost), 0) + more.reduce((s, l) => s + l.qty * (l.amount ?? 0), 0))
          const res = await serverAct(() => asDraft<{ docNo: string }>({ docType: 'grn', form: { from: 'po', fromId: po.id, review: r, lots, extra: more }, over: !draft, edit: draft,
            summary: { party: idx.suppliers.get(po.supplierId)?.name ?? '', amount: value, date: today(), text: [po.no, r.note, po.lines.filter((_l, i) => qtys[i]! > 0).map((l) => `${qtys[po.lines.indexOf(l)]} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') } }, () => more.length
            ? goodsReceiptOnServer({ poId: po.id, deliveryNote: r.note, orderLines: po.lines.map((l, i) => ({ lineNo: i + 1, qty: qtys[i]!, ...(costs[i] !== undefined ? { cost: costs[i] } : {}), batch: lots[l.sku] })), extra: more.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount ?? 0, lot: l.lot, ...lineDesc(l) })), landed: r.landed })
            : receivePOOnServer(po.id, today(), qtys, po.lines.map(l => lots[l.sku]), { deliveryNote: r.note, costs, landed: r.landed })) as Promise<{ docNo: string; receipt?: { docNo: string }; landed?: { docNo: string; chargeBillNo: string | null; payableAccount?: string | null }[] }>,
          x => `Goods received into ${idx.whs.get(po.wh)?.name} (${x.receipt?.docNo ?? x.docNo}).${more.length ? ` ${more.length} item(s) not on the order came in on the same receipt; the order itself is unchanged.` : ''}${'landed' in x && x.landed?.length ? ` Landed costs added: ${x.landed.map(v => v.chargeBillNo ? `${v.docNo} (bill ${v.chargeBillNo})` : `${v.docNo} (owed on ${v.payableAccount})`).join(', ')}.` : ''}`)
          // opened with Edit from the posted receipt: the changed one takes its place (onClose would close it again)
          if (res && draft?.amend) { openDrawer({ kind: 'grn', id: String((res as { receipt?: { id?: string } }).receipt?.id ?? (res as { id?: string }).id) }, true); return false }
          if (res) { setRec({}); setExtra([]); setLots({}) }
          return !!res
        }} />
  // Edit on a receipt: its own form on the whole screen, not a popup over the order
  if (draft && review) return review
  return (
    <Drawer wide linesWide nav={nav} del={{ type: 'purchase_order', id: po.id }}
      edit={server && !po.cancelled && (((isDraft || po.status === 'Open') && !po.lines.some(l => l.received > 0) && !(po.grns ?? []).length) || (changeAfterReceipt && isFullAdmin(idx.data, user.id))) && can('procurement', 'create') && <Btn icon={<Pencil size={16} />} disabled={busy} data-testid="po-amend" onClick={() => openDrawer({ kind: 'po-new', amend: po.id })}>Edit</Btn>}
      // BR-93 uniformity: Edit and Print side by side at the top, as on the sales order. Edit only before anything is received.
      top={<>{!po.cancelled && <Btn icon={<Printer size={16} />} data-testid="po-print" onClick={() => void (server ? poForPrintOnServer(po.id).then(x => printPurchaseOrder(idx.data, po, x), () => printPurchaseOrder(idx.data, po)) : Promise.resolve(printPurchaseOrder(idx.data, po)))}>Print or PDF</Btn>}{!po.cancelled && <PoEmail po={po} />}</>} title={<>{po.no} <StatusBadge status={poStatusOf(idx.data, po)} />{overdue && <Badge tone="red">Overdue</Badge>}</>}
      // UAT 11 Dec: the purchase chain's one stepper (Order, Receipt, Bill, Payment), the same on the order, its receipts and its bills
      head={<PurchaseChain here="po" poId={po.id} hint={<ForOrders type="po" id={po.id} />} testid="po-steps" facts={[['Order date', fmtDate(po.date)], ['Expected', <>{fmtDate(po.expected)}{overdue ? ` · ${tx('overdue')}` : ''}</>], ['Warehouse', idx.whs.get(po.wh)?.name], ['Branch', idx.branches.get(idx.whs.get(po.wh)!.branchId)?.name], server && ['Cost centre', <CostCentreShown key="cc" cc={po.costCentre} items={po.lines} testid="po-cc-view" />], ['Total incl. VAT', fmtAED(net + poVatShown + (po.roundOff ?? 0))]]} receiptExtra={receiptProgress} next={next} />}
      aside={<>
        <PartyBlock title="Supplier" id={po.supplierId} type="suppliers" />
        <AsideBlock title="Amounts">
          <AsideRow label="Net (before VAT)">{fmtAED(net)}</AsideRow><AsideRow label={ownTax ? 'VAT' : tx(VAT_LABEL)}>{fmtAED(poVatShown)}</AsideRow>
          {po.roundOff ? <AsideRow label="Round off">{roundShown(po.roundOff)}</AsideRow> : null}<AsideRow label="Total incl. VAT">{fmtAED(net + poVatShown + (po.roundOff ?? 0))}</AsideRow>
          <AsideRow label="Still to receive">{fmtAED(po.lines.reduce((a, l) => a + (l.qty - l.received) * l.cost, 0))}</AsideRow>
          {/* UAT 28 Dec: as on the sales order, how much of it is billed, and what is left */}
          {showBilled && !po.cancelled && poAll > 0 && <AsideRow label="Billed so far"><span data-testid="po-billed-pct">{Math.round(poBilled / poAll * 100)}%</span></AsideRow>}
          {showBilled && !po.cancelled && poAll > 0 && <AsideRow label="Left to bill (before VAT)"><span data-testid="po-left-to-bill">{fmtAED(round2(poAll - poBilled))}</span></AsideRow>}
        </AsideBlock>
      {docPictures(idx, po.lines)}</>} subtitle={<><ProfileLink type="suppliers" id={po.supplierId} /></>}
      footer={canReceive || canReturn || isDraft || combinable.length > 0 || billNow || payAdvanceNow ? <Actions>{payAdvanceNow && <Btn perm={['finance', 'post']} icon={<Banknote size={16} />} disabled={busy} onClick={() => openDrawer({ kind: 'order-advance', side: 'po', id: po.id, keep: true })} data-testid="po-pay-advance">Pay advance</Btn>}{billNow && <Btn perm={['finance', 'create']} variant={next === 'bill' ? 'primary' : undefined} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'bill-new', poId: po.id })} data-testid="po-bill">Record supplier bill</Btn>}{combinable.length > 0 && can('procurement', 'post') && <Btn icon={<PackageCheck size={16} />} disabled={busy} data-testid="po-receive-multi" onClick={() => openDrawer({ kind: 'grn-multi', poId: po.id })}>{tf('Receive with {n} other order(s)', { n: combinable.length })}</Btn>}{isDraft && <>{!heldForApproval(po.proc, 'confirm') && <Btn perm={['procurement', 'create']} variant="primary" icon={<Send size={16} />} disabled={busy} data-testid="po-confirm" onClick={() => void serverAct(() => submitPOOnServer(po.id), r => r.waiting ? `${po.no}: ${r.waiting}` : `Purchase order ${po.no} submitted and issued. Receive the goods when they arrive.`)}>Submit</Btn>}<Btn perm={['procurement', 'create']} variant="ghost" disabled={busy} data-testid="po-cancel" onClick={() => void serverAct(() => cancelPOOnServer(po.id), r => `Purchase order ${r.docNo} cancelled.`)}>Cancel order</Btn></>}{canReceive && <Btn perm={['procurement', 'post']} variant={next === 'receive' ? 'primary' : undefined} icon={<PackageCheck size={16} />} disabled={busy} data-testid="po-receive" onClick={() => { if (server) { setReviewing(true); return } if (act(d => { receivePO(d, po.id, po.lines.map(l => ({ sku: l.sku, qty: q(l.sku, l.qty - l.received) }))); audit(d, user.id, po.id, po.no, 'Goods received', po.receipts.at(-1)?.no) }, `Goods received into ${idx.whs.get(po.wh)?.name}.`)) setRec({}) }}>Receive goods</Btn>}
        {canReturn && <Btn perm={['procurement', 'post']} variant="ghost" icon={<Undo2 size={16} />} onClick={() => openDrawer({ kind: 'prn-new', poId: po.id })} data-testid="po-return">Return goods</Btn>}</Actions> : undefined}>
      <WorkflowBar doctype="po" id={po.id} />
      {!draft && <DraftsFrom rows={waiting} />}
      {review}
      {server && isDraft && !po.cancelled && <ProcessBox docType="purchase_order" id={po.id} no={po.no} proc={po.proc} />}
      <FxLine fx={po.fx} total={round2(net + poVatShown + (po.roundOff ?? 0))} what="purchase order" />
      {po.approvalId && <ApprovalBox approvalId={po.approvalId} />}
      <Section title="Lines" className="doc-lines">
        <table data-qcols="4 5 6" className="dt dt-stack" data-testid="po-lines">
          <thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Ordered')}</th><th className="num">{tx('Received')}</th><th className="num">{tx('Remaining')}</th>{showBilled && <th className="num qty-col" title={tx('Received and put on a supplier bill')}>{tx('Billed')}</th>}<th className="num">{tx('Unit cost')}</th>{anyDisc && <th className="num">{tx('Discount')}</th>}{taxShown && <th>{tx('Tax code')}</th>}<th className="num">{tx('Line value')}</th>{canReceive && <th className="num qty-col">{tx('Receive now')}</th>}</tr></thead>
          <tbody>{po.lines.map(l => {
            const rem = l.qty - l.received, now = billsOnlyFirst(po) ? receivableNow(po, l) : rem
            return (
              <tr key={l.sku}>
                <td className="line-item"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span>{compoundHint(idx.items.get(l.sku), l.qty) && <div className="muted small">{l.uom || l.mix ? '' : `= ${compoundHint(idx.items.get(l.sku), l.qty)}`}{factorOf(idx.items.get(l.sku), idx.items.get(l.sku)?.buyUom) > 1 ? ` · ${fmtAED(l.cost * factorOf(idx.items.get(l.sku), idx.items.get(l.sku)?.buyUom))} per ${idx.items.get(l.sku)?.buyUom}` : ''}</div>}</td><ItemCols sku={l.sku} desc={l.desc} />
                <td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /></td><td className="num">{fmtQty(l.received)}</td><td className="num"><b>{fmtQty(rem)}</b></td>{showBilled && <td className="num qty-col" data-testid={`po-billed-${l.sku}`}>{(() => { const b = l.billed ?? 0, wait = Math.max(0, l.toBill ?? l.received - b); return <>{fmtQty(b)}{wait > 0.0001 && <div className="muted small warn-text">{tf('{n} to bill', { n: fmtQty(wait) })}</div>}</> })()}</td>}<td className="num"><FxAmt aed={l.cost} fx={po.fx} testid={`po-fx-cost-${l.sku}`} />{anyDisc && l.netUnit !== undefined && l.netUnit !== l.cost && <div className="muted small" data-testid={`po-net-unit-${l.sku}`}>{tf('net {amt}', { amt: fmtAED(l.netUnit) })}</div>}</td>
                {anyDisc && <td className="num" data-testid={`po-disc-${l.sku}`}>{(l.lineDiscount ?? 0) + (l.docShare ?? 0) > 0 ? <>{l.discPct ? `${l.discPct}% · ` : ''}−{fmtAED((l.lineDiscount ?? 0) + (l.docShare ?? 0))}</> : '-'}</td>}
                {taxShown && <td data-testid={`po-tax-${l.sku}`}>{taxNameOf(viewCodes, l.tax)}</td>}
                <td className="num"><FxAmt aed={anyDisc && l.net !== undefined ? l.net : l.qty * l.cost} fx={po.fx} testid={`po-fx-value-${l.sku}`} /></td>
                {canReceive && <td className="num qty-col">{now > 0 ? <QtyInput it={idx.items.get(l.sku)} max={now} value={q(l.sku, now)} label={`Receive quantity for ${l.sku}`} testid={`po-receive-${l.sku}`} onChange={n => setRec(r => ({ ...r, [l.sku]: n }))} /> : <span className="muted">{tx(rem > 0 ? 'After its bill' : 'Done')}</span>}
                  <BatchBoxes sku={l.sku} qty={now > 0 ? q(l.sku, now) : 0} lot={lots[l.sku]} onChange={lot => setLots(x => ({ ...x, [l.sku]: lot }))} testid="po" /></td>}
              </tr>)
          })}</tbody>
        </table>
        <div className="totals">{anyDisc && <>{po.docDiscount ? <span data-testid="po-view-order-disc">{tx('Order discount')} −{fmtAED(po.docDiscount)}</span> : null}</>}<span>{tx('Net')} {fmtAED(net)}</span><span data-testid="po-view-vat">{ownTax ? tx('VAT') : tx(VAT_LABEL)} {fmtAED(poVatShown)}</span><RoundOffShown value={po.roundOff} testid="po-view-round-off" /><b data-testid="po-view-total">{tx('Total')} {fmtAED((anyDisc || ownTax || po.roundOff) && po.amounts ? po.amounts.total : net * (1 + VAT_RATE))}</b></div>
        {canReceive && <p className="muted small">{tx(billsOnlyFirst(po) ? 'Receive what is billed, or enter less for a partial delivery. The rest comes in after its bill.' : 'Receive the full remaining quantity or enter less for a partial delivery.')}</p>}
      </Section>
      {server && canReceive && !billsOnlyFirst(po) && can('procurement', 'post') && <Section title="Also delivered: items not on the order">
        <p className="muted small" data-testid="po-extra-note">{tx('Add anything the supplier sent that this order does not have. It comes in on the same goods receipt at the cost you enter; the order stays as it is. Bill it from the goods receipt.')}</p>
        {extraEditor}
      </Section>}
      {po.grns?.length ? <Section title={tf('Goods receipts ({n})', { n: po.grns.length })}>
        <table className="dt dt-stack" data-testid="po-grns"><thead><tr><th>{tx('Goods receipt')}</th><th>{tx('Date')}</th><th>{tx('Received into')}</th><th>{tx('Items')}</th><th>{tx('Supplier delivery note')}</th></tr></thead>
          <tbody>{po.grns.map(r => <tr key={r.id} data-testid={`po-grn-${r.no}`}><td>{server && idx.data.grns?.some(g => g.id === r.id) ? <button className="link" onClick={() => openDrawer({ kind: 'grn', id: r.id })}>{r.no}</button> : <b>{r.no}</b>}</td><td>{fmtDate(r.date)}</td><td>{idx.whs.get(r.wh ?? po.wh)?.name ?? r.wh}</td><td>{r.lines.map(l => `${fmtQty(l.qty)} × ${l.sku}`).join(', ')}</td><td>{r.deliveryNote || <span className="muted">-</span>}</td></tr>)}</tbody></table>
        <p className="muted small">{tx('Bills against this order are listed under Supplier bills below.')}</p>
      </Section> : po.receipts.length > 0 && <Section title="Goods receipts">
        <ul className="plain">{po.receipts.map(r => <li key={r.id}><b>{r.no}</b> · {fmtDate(r.date)} · {r.lines.map(l => `${l.qty} × ${l.sku}`).join(', ')}</li>)}</ul>
      </Section>}
      {idx.data.purchaseReturns.some(r => r.poId === po.id) && <Section title="Returns and debit notes">
        {idx.data.purchaseReturns.filter(r => r.poId === po.id).map(r => <div key={r.id} className="wh-row"><button className="link" onClick={() => openDrawer({ kind: 'prn', id: r.id })}>{r.no} · {r.debitNoteNo}</button><span>{r.lines.map(l => `${l.qty} × ${l.sku}`).join(', ')} · {fmtAED(r.total)}</span></div>)}
      </Section>}
      <OrderAdvancesSection side="po" id={po.id} />
      <Section title="Supplier bills">
        {idx.data.bills.filter(b => b.poId === po.id || !!b.poIds?.includes(po.id)).map(b => <div key={b.id} className="wh-row"><button className="link" onClick={() => openDrawer({ kind: 'bill', id: b.id })}>{b.no} · {b.supplierRef}</button><span>{fmtAED(b.total)} · <span data-testid="po-bill-status">{tStatus(b.hold ? 'On hold' : billStatus(b, today()))}</span></span></div>)}
        {/* client feedback 16 Dec (4a): Record supplier bill is with the order's other next steps at the top */}
        {unbilledReceipts(idx.data, po.id).length > 0 ? <p className="muted small" data-testid="po-unbilled-note">{tf('{n} goods receipt(s) not yet billed.', { n: unbilledReceipts(idx.data, po.id).length })} {can('finance', 'create') ? tx('Record the supplier bill from the top of this order.') : ''}</p>
          : !idx.data.bills.some(b => b.poId === po.id || !!b.poIds?.includes(po.id)) && <p className="muted small">{!billsFirst(po) ? tx('Bills can be recorded once goods are received.') : po.lines.some(l => (l.billed ?? 0) > 0) ? tf('{n} units billed. Finance keeps the bill.', { n: fmtQty(po.lines.reduce((s, l) => s + (l.billed ?? 0), 0)) }) : tx('No bill yet. It comes before the goods on this order.')}</p>}
      </Section>
      <CustomFieldsSection doctype="po" id={po.id} perm={['procurement', 'create']} />
      <Attachments docType="purchase_order" docId={po.id} canAdd={can('procurement', 'create')} />
      <RelatedDocs type="po" id={po.id} />
      <DocNotes kind="purchase_order" id={po.id} />
      <RecordDetails><Section title={productWording('Finance posting (illustrative)')}>{(() => {
        // UAT 11 Dec (5c): the order posts nothing itself; its goods receipts, bills and the payments of those bills do
        const poBills = idx.data.bills.filter(b => b.poId === po.id || !!b.poIds?.includes(po.id))
        const docs = chainPostingDocs({ grns: (po.grns ?? []).map(g => ({ id: g.id, no: g.no })), bills: poBills, payments: idx.data.payments.filter(x => x.kind === 'supplier') }).map(linkOpen)
        return <LinkedPostings ownId={po.id} docs={docs} what="purchase order" none="Nothing posts for an order itself: its goods receipts and bills post when they are made." />
      })()}</Section>
<History docId={po.id} kind="purchase_order" /></RecordDetails>
    </Drawer>
  )
}

/* =================== SALES ORDER =================== */
/** Order → invoice → delivery note, as a strip of three linked papers, so the salesperson always sees where the sale is and what comes next. */
type FlowStep = { label: string; doc: string; done: boolean; onOpen?: () => void; testid?: string }
function FlowStrip({ steps, hint }: { steps: FlowStep[]; hint?: string }) {
  const cur = steps.findIndex(x => !x.done)
  return <div className="flow-strip" data-testid="flow-strip">
    <ol style={steps.length !== 3 ? { gridTemplateColumns: `repeat(${steps.length}, 1fr)` } : undefined}>{steps.map((x, i) => <li key={x.label} className={cx(x.done && 'done', i === cur && 'now')} data-testid={x.testid}>
      <span className="fs-dot" aria-hidden>{x.done ? '✓' : i + 1}</span>
      <span className="fs-txt"><b>{tx(x.label)}</b>{x.onOpen && x.doc ? <button className="link small" onClick={x.onOpen}>{x.doc}</button> : <span className="small muted">{tx(x.doc || (x.done ? 'Done' : i === cur ? 'Next' : 'Not yet'))}</span>}</span>
    </li>)}</ol>
    {hint && <p className="fs-hint small">{hint}</p>}
  </div>
}
/** BR-108 (20 Dec): Email (and, 28 Dec, WhatsApp) on a purchase order, with the same PDF as Print; on the server the order's print details are
 *  read first, so the PDF matches what Print gives. */
function PoEmail({ po }: { po: import('../lib/types').PurchaseOrder }) {
  const { idx, server, user, refreshTick } = useApp()
  const [x, setX] = useState<import('../lib/server').SPOPrint | null | undefined>(server ? undefined : null)
  useEffect(() => { if (!server) return; let live = true; poForPrintOnServer(po.id).then(r => { if (live) setX(r) }, () => { if (live) setX(null) }); return () => { live = false } }, [po.id, server, refreshTick])
  if (x === undefined) return null
  const print = () => x ? printPurchaseOrder(idx.data, po, x) : printPurchaseOrder(idx.data, po)
  return <><EmailButton perm={['procurement', 'view']} testid="po-email" vars={() => { const s = idx.suppliers.get(po.supplierId); return { party: s?.name ?? '', contact: s?.contact ?? '', docNo: po.no, date: fmtDate(po.date), company: idx.data.company.name, user: user.name } }} pdf={() => printedHtml(print)} doc={server ? { type: 'purchase_order', id: po.id } : undefined}
    draft={() => { const s = idx.suppliers.get(po.supplierId); return { to: s?.email ?? '', subject: `Purchase order ${po.no}`, attachment: `${docFile(idx.data.company, { no: po.no, party: s?.name, type: 'Purchase Order', date: po.date })}.pdf`,
      body: `Dear ${s?.contact || s?.name || 'supplier'},\n\nPlease find attached our purchase order ${po.no} dated ${fmtDate(po.date)}. Kindly confirm the delivery date.\n\nKind regards,\n${user.name}\n${idx.data.company.name}` } }} />
    <DocWhatsApp perm={['procurement', 'view']} testid="po-wa" print={print} doc={() => ({ label: 'Purchase order', no: po.no, docId: po.id, date: fmtDate(po.date), party: idx.suppliers.get(po.supplierId) })} /></>
}
/** A sales order, or (direct) a sales invoice: the order is confirmed and delivered in one step, so stock is issued and the tax invoice raised at once. */
export function SONew({ direct, customerId: preCust0, fromQuote, amend, declines = [], accepted, postingDraft, start }: { /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown>; /** who at the customer accepted the quotation, and when */ accepted?: { by?: string; on?: string }; direct?: boolean; customerId?: string; fromQuote?: string; amend?: string; declines?: import('../lib/server').QuoteDeclineIn[]
  /** BR-104 stage 3: a direct sales invoice opened again from its saved draft */ postingDraft?: DraftEdit } = {}) {
  const att = usePendingFiles()
  const pdf = (postingDraft?.form ?? start ?? {}) as Partial<{ customerId: string; salesmanId: string; invDate: string; saleType: 'credit' | 'cash'; wh: string; lines: EditLine[]; discount: string; roundOff: string; riskReason: string; fxp: FxPick; adv: AdvanceForm; cc: string; pay: SalePayForm }>
  const { idx, prefs, act, openDrawer, user, can, server, serverAct } = useApp()
  const st = useStock()
  const d = idx.data
  const ctl = controlsOf(d)
  // accepting a quotation (server): the order starts as a copy of it, every line can be changed, added or removed, and
  // the quotation itself stays as it was (9 Dec)
  const quote0 = fromQuote ? d.quotations.find(x => x.id === fromQuote) : undefined
  // 21 Dec (client): the lines the customer declined on accepting (in full or in part) are left out of the order; the
  // order starts with what was accepted
  const declinedOf = (l: { lineNo?: number }, i: number) => declines.find(x => x.lineNo === (l.lineNo ?? i + 1))?.qty ?? 0
  const quote = quote0 && declines.length ? { ...quote0, lines: quote0.lines.map((l, i) => ({ ...l, qty: l.qty - declinedOf(l, i) })).filter(l => l.qty > 0) } : quote0
  // the order differs from the quotation it came from (a line changed, added or removed)
  const changedFromQuote = () => !!quote && (lines.length !== quote.lines.length || lines.some(l => { const x = quote.lines.find(y => y.sku === l.sku); return !x || x.qty !== l.qty || Math.abs(((x as LineDisc).list ?? x.price) * (1 - ((x as LineDisc).disc ?? 0) / 100) - (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100)) > 0.001 }) || typed(discount) !== typed(startDisc) || typed(roundOff) !== typed(startRo))
  // changing a confirmed order (10 Dec, server): it opens with its own lines to change, add to or remove
  const amendSo = amend ? d.salesOrders.find(x => x.id === amend) : undefined
  const preCust = quote?.customerId ?? amendSo?.customerId ?? preCust0
  const [customerId, setCust] = useState(pdf.customerId ?? preCust ?? '')
  // the chosen customer's orders that can be invoiced now; one whose invoice already waits as a draft is not offered again
  const theirOrders = server && direct && customerId ? d.salesOrders.filter(o => o.customerId === customerId && o.serverFlow?.actions.includes('invoice')) : []
  const orderDrafts = useDraftsFrom(theirOrders.map(o => o.id))
  // round 8: a changed order starts with its own salesman
  const [salesmanId, setSalesman] = useState(pdf.salesmanId ?? amendSo?.salesmanId ?? (preCust ? salesmanForCustomer(d, preCust) ?? '' : ''))
  const [invDate, setInvDate] = useState(pdf.invDate ?? today())
  // client feedback 16 Dec (5b): the customer's own purchase order (LPO) number, optional
  const [lpo, setLpo] = useState(amendSo?.customerRef ?? '')
  // round 8: posting with a line at a price of 0 asks to confirm in a popup (free items are allowed, never blocked); the
  // popup says which press it answers: Post sales invoice, or Confirm and create invoice on an order
  const [zeroAsk, setZeroAsk] = useState<'' | 'post' | 'invoice'>('')
  // with "All branches": the store this user shipped from last time, else their default branch's main store, else the
  // company's main store, never just the first store in the alphabet (usability audit UX-021)
  const lastKey = `profix.shipFrom.${prefs.currentUser}`
  const lastWh = (() => { try { return localStorage.getItem(lastKey) ?? '' } catch { return '' } })()
  const homeBr = prefs.branch !== 'all' ? prefs.branch : prefs.defaultBranch && prefs.defaultBranch !== 'all' ? prefs.defaultBranch : ''
  const pool = d.warehouses.filter(w => (!homeBr || w.branchId === homeBr) && !w.subcontractor)
  const isMain = (w: { id: string; name: string }) => /MAIN/i.test(w.id) || /\bmain\b/i.test(w.name)
  const [wh, setWhState] = useState(pdf.wh ? pdf.wh : amendSo ? amendSo.wh : quote?.wh && d.warehouses.some(w => w.id === quote.wh) ? quote.wh : prefs.warehouse !== 'all' ? prefs.warehouse
    : (pool.find(w => w.id === lastWh) ?? pool.find(isMain) ?? pool[0] ?? d.warehouses.find(w => prefs.branch === 'all' || w.branchId === prefs.branch))?.id ?? '')
  // where Ship from came from, said under it: '' (picked by hand, or the form's own default) or 'customer'
  const [whFrom, setWhFrom] = useState<'' | 'customer'>('')
  const [whTouched, setWhTouched] = useState(false)
  const setWh = (v: string) => { setWhState(v); setWhFrom(''); setWhTouched(true); try { if (v) localStorage.setItem(lastKey, v) } catch { /* private mode */ } }
  // round 8: the lines it opened with, so Cancel asks first once any are added or changed
  const [startLines] = useState<EditLine[]>(() => start && pdf.lines ? pdf.lines : amendSo ? amendSo.lines.map(l => ({ sku: l.sku, qty: l.qty, amount: l.list ?? l.price, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...(l.tax ? { tax: l.tax } : {}), ...(l.batches ? { batches: l.batches } : {}), ...(l.cc ? { cc: l.cc } : {}) })) : quote ? quote.lines.map((l: import('../lib/types').Quotation['lines'][number] & { list?: number; disc?: number }) => ({ sku: l.sku, qty: l.qty, amount: l.list ?? l.price, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...(l.tax ? { tax: l.tax } : {}) })) : [])
  const [lines, setLines] = useState<EditLine[]>(() => pdf.lines ?? startLines)
  // 29 Dec: the cost centre of the whole document; a line can have its own
  const startCc = pdf.cc ?? amendSo?.costCentre ?? ''
  const [cc, setCc] = useState(startCc)
  // client 26 Dec: a changed order opens with its own discount on the whole order and round-off; one made from a quotation with
  // the quotation's (for the quantities accepted; its round-off only when all of it was)
  const startDisc = amendSo ? String(amendSo.discount || '') : quote0 ? String(round2(quote0.lines.reduce((s, l, i) => s + ((l as LineDisc).docShare ?? 0) * (l.qty ? (l.qty - declinedOf(l, i)) / l.qty : 0), 0)) || '') : ''
  const startRo = String((amendSo ? amendSo.roundOff : quote0 && !declines.length ? quote0.roundOff : 0) || '')
  const [discount, setDiscount] = useState(pdf.discount ?? startDisc)
  const [roundOff, setRoundOff] = useState(pdf.roundOff ?? startRo)
  const ro = server ? typed(roundOff) : 0
  const [riskReason, setRiskReason] = useState(pdf.riskReason ?? '')
  // 15 Dec (compared with Business Central): margin per line and for the order, for roles that see finance only
  const seesMargin = useSeesMargin()
  const costs = useLineCosts(seesMargin ? lines.map(l => l.sku) : [])
  const outlook = useStockOutlook(wh, lines.filter(l => !idx.items.get(l.sku)?.kind).map(l => l.sku))
  // an order being changed, or made from a quotation, opens in its own currency and rate (25 Dec: it opened in the customer's
  // billing currency). Only a new or draft order can take another: a confirmed one, and an accepted quotation, keep theirs
  const madeFrom = amendSo ?? quote
  const fxFixed = server && (amendSo ? amendSo.status === 'Confirmed' : !!quote)
  const [fxp, setFxp] = useState<FxPick>(() => pdf.fxp ?? (madeFrom ? fxKept(madeFrom.fx) : undefined) ?? fxPick(d, preCust ? d.customers.find(c => c.id === preCust)?.currency : undefined, today()))
  const lineFx = fxp.currency === currencyCode() ? undefined : { currency: fxp.currency, rate: pickRate(fxp) }
  // what is saved: the currency picked, the home one included (the server would put the billing currency on it otherwise)
  const saveFx = lineFx ?? { currency: currencyCode(), rate: 1 }
  // with All branches and no store picked by hand, the customer's usual store replaces the company default (problem 11)
  const followCustomer = !amendSo && !quote && prefs.warehouse === 'all' && prefs.branch === 'all'
  const pickCustomer = (v: string) => {
    if (followCustomer && !whTouched) { const usual = customerStore(d, v); if (usual) { setWhState(usual); setWhFrom('customer') } else setWhFrom('') }
    setCust(v); setSalesman(salesmanForCustomer(d, v) ?? ''); setFxp(fxPick(d, d.customers.find(c => c.id === v)?.currency, direct ? invDate : today()))
  }
  const afterLine = lines.reduce((s, l) => s + l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100), 0)
  const docDisc = Math.max(0, Number(discount) || 0)
  const sum = discountSummary(lines.map(l => ({ qty: l.qty, list: l.amount ?? 0, disc: l.disc, price: (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100) * (afterLine ? (afterLine - docDisc) / afterLine : 1) })), docDisc)
  // BRD v1.3, stream E (BR-91): a sales line's tax code can be chosen. Until it is, the line shows the code the server
  // gives it: the item's, zero rated for an export customer. Client 17 Dec: on the direct Sales Invoice too, as on purchases
  const taxCodes = useTaxCodes()
  const custVat = d.customers.find(c => c.id === customerId)?.vatTreatment
  const showTax = server && !!taxCodes?.length
  const saleTax = (it: import('../lib/types').Item | undefined, sku: string) => saleTaxDefault((it ?? idx.items.get(sku))?.taxCode, custVat)
  const lineRate = (l: EditLine) => showTax ? rateOf(taxCodes, l.tax ?? saleTax(undefined, l.sku)) : undefined
  // in the server version the totals are the server's own sum (whole fils, half up), so what is shown is what is saved
  const preview = server ? serverPreview(lines.map(l => ({ sku: l.sku, qty: l.qty, list: l.amount ?? 0, disc: l.disc, rate: lineRate(l) })), docDisc, VAT_RATE) : undefined
  const net = preview ? preview.net : sum.net
  const factor = afterLine ? (afterLine - docDisc) / afterLine : 1
  // VAT as it will be saved: on the server each line's VAT is rounded on its own, so the preview adds them up the same way
  const vatAmt = preview ? preview.vat : net * VAT_RATE
  /** the invoice total as a draft shows it in lists (BR-104 stage 3) */
  const invTotalForDraft = () => Math.round((net + vatAmt + ro) * 100) / 100
  // client 26 Dec: an advance received on account is tagged on the invoice it is for
  const adv = useAdvancePick({ on: !!direct, customerId, branchId: idx.whs.get(wh)?.branchId ?? '', date: invDate, total: invTotalForDraft(), initial: pdf.adv })
  // a cash sale is due the day it is made, and is paid here (31 Dec); one not paid yet waits on Cash Sales Collection
  const sale = useSalePay({ on: !!direct, total: round2(invTotalForDraft() - adv.used), foreign: fxp.currency !== currencyCode(), initial: pdf.pay ?? (pdf.saleType ? { saleType: pdf.saleType } : undefined) })
  const saleType = sale.saleType
  const lastSold = useLastPrices('sell', customerId || undefined).book
  const cust = d.customers.find(c => c.id === customerId)
  // a cash sale paid in full here owes nothing, so the credit limit and credit days have no say in it (as the server posts it)
  const paidNow = !!sale.body && round2(invTotalForDraft() - sale.body.amount) <= 0
  const late = customerId && !paidNow && ctl.creditDays !== 'off' ? overdueInvoices(d, customerId) : []
  const exposure = customerId ? customerExposure(d, customerId) : 0
  const limit = cust?.creditLimit ?? 0
  const over = !paidNow && ctl.creditLimit !== 'off' && limit > 0 && exposure + (net + vatAmt + ro) > limit + 0.005
  const policy = riskPolicyOf(d)
  const rated = useCustomerRating(policy !== 'off' ? cust?.id : undefined), rating = cust ? rated : undefined
  // 26 Dec: a customer frozen for not paying gets no new order or invoice; a confirmed order may still be changed to the same or less
  const stopped = !!customerId && !amendSo && !postingDraft?.amend && frozen(d, customerId)
  const risk = { canOverride: can('finance', 'post'), reason: riskReason }
  const orderedNow = lines.map(l => { const price = (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100); return { sku: l.sku, qty: l.qty, price: price * factor, docShare: l.qty * price * (1 - factor) } })
  const save = () => {
    let id = '', held = false, invId = '', invNo = ''
    const ok = act(dd => {
      const so = createSO(dd, { customerId, wh, salesmanId: salesmanId || null, discount: docDisc || undefined, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l) })), by: user.id, risk, ...(direct ? { date: invDate } : { customerRef: lpo }), fx: { currency: fxp.currency, rate: Number(fxp.rate) } }); id = so.id; held = so.status === 'On credit hold'
      audit(dd, user.id, so.id, so.no, direct ? 'Created for a direct invoice' : 'Created', salesmanName(dd, so.salesmanId) ? `Salesman ${salesmanName(dd, so.salesmanId)}` : undefined)
      if (direct && !held) { const inv = deliverSO(dd, so.id, invDate); invId = inv.id; invNo = inv.no; if (saleType === 'cash') { inv.saleType = 'cash'; inv.dueDate = inv.date; if (sale.body) receiveFromCustomer(dd, { customerId, amount: Math.min(sale.body.amount, invoiceBalance(inv)), bankAccount: sale.body.bankAccount, date: invDate, ref: sale.body.reference, invoiceIds: [inv.id], method: sale.body.method }) } audit(dd, user.id, inv.id, inv.no, 'Direct sales invoice', `${so.no} delivered in the same step`) }
    }, () => held ? (direct ? 'Over the credit controls: saved as a sales order on credit hold. Deliver it once Finance releases it.' : 'Sales order saved on credit hold. Finance has been asked to release it.') : direct ? `Sales invoice ${invNo} raised. Stock issued and the sale posted.` : 'Sales order confirmed. Stock is reserved until delivery.')
    if (ok) openDrawer(invId ? { kind: 'invoice', id: invId } : { kind: 'so', id }, true)
  }
  const checks = (sku: string, qty: number) => {
    const l = lines.find(x => x.sku === sku), it = idx.items.get(sku)
    const unitNet = (l?.amount ?? 0) * (1 - (l?.disc ?? 0) / 100) * factor
    const last = customerId ? lastPriceIn(lastSold, idx.items.get(sku), lines.find(l => l.sku === sku)?.uom) ?? lastSaleRate(d, customerId, sku) : undefined // the same figure the line starts at
    // round 7: an order being changed holds stock for itself; that stock is free for its own lines (it showed as Backordered)
    const own = amendSo && amendSo.wh === wh && soReserves(amendSo) ? (() => { const ol0 = amendSo.lines.find(x => x.sku === sku); return ol0 ? Math.max(0, ol0.qty - deliveredQty(amendSo, sku)) : 0 })() : 0
    const free = wh && !it?.kind ? st.net(sku, wh) + own : 0
    const short = wh && !it?.kind ? qty > free : false
    // BRD v1.2, BR-49: the line's information as compact flags on one row. What blocks posting (short for delivery, below a
    // bottom price that is refused) stays written on the line, and the reason beside Post can jump to it.
    // 15 Dec: what other open orders already hold here, and what is coming in on open purchase orders (as Business Central shows)
    const held = wh && !it?.kind ? Math.max(0, (idx.reserved.get(key(sku, wh)) ?? 0) - own) : 0
    const ol = wh && !it?.kind ? outlook?.[sku] : undefined
    const comingQty = ol?.coming ?? 0
    const bdg = lineStockBadges(free, qty, ol)
    const more = <>{held > 0 && <div data-testid={`held-${sku}`}>{tx('Held for open sales orders')}: <b>{fmtQty(held)}</b></div>}
      {comingQty > 0 && <div data-testid={`coming-${sku}`}>{tx('Coming in on purchase orders')}: <b>{fmtQty(comingQty)}</b>{ol?.firstExpected ? <> · {tf('first expected {date}', { date: fmtDate(ol.firstExpected) })}</> : null}{ol?.orders?.length ? <> ({ol.orders.map(x => x.docNo).join(', ')})</> : null}</div>}</>
    const lm = seesMargin && costs ? lineMargin({ sku, qty, net: qty * unitNet }, costs) : null
    const blockBottom = !!it?.minPrice && belowBottom(it, unitNet) && ctl.bottomPrice === 'block'
    const warnBottom = !!it?.minPrice && belowBottom(it, unitNet) && ctl.bottomPrice !== 'off' && !blockBottom
    return <LineFlags className="so-checks" testid={`line-flags-${sku}`}>
      {wh && it?.kind && <span className="lflag-note muted" data-testid={`nostock-${sku}`}>{it.kind === 'service' ? 'Service: not kept in stock' : 'Non-stock item: not counted in stock'}</span>}
      {/* BRD v1.3, BR-94: an order line stock cannot fill says Backordered with the short quantity, never a negative
          Available, and On order with the purchase order quantity and first expected date when one is bringing it in */}
      {wh && !it?.kind && !direct && bdg.backordered > 0 && <LineFlag tone="warn" label={<>{tx('Backordered')} {fmtQty(bdg.backordered)}</>} testid={`backordered-${sku}`}>
        <span data-testid={`backordered-detail-${sku}`}>{tf('{n} of this line is not covered by stock in {wh}. The order is saved; this part waits on Back Orders and is filled first when stock arrives.', { n: `${fmtQty(bdg.backordered)} ${it?.uom ?? ''}`.trim(), wh: idx.whs.get(wh)?.name ?? wh })}</span></LineFlag>}
      {wh && !it?.kind && !direct && bdg.onOrder > 0 && <LineFlag icon={<Truck size={12} aria-hidden />} label={<>{tx('On order')} {fmtQty(bdg.onOrder)}{bdg.expected ? <> · {fmtDate(bdg.expected)}</> : null}</>} testid={`onorder-${sku}`}>
        <span data-testid={`onorder-detail-${sku}`}>{tx('Coming in on purchase orders')}: <b>{fmtQty(bdg.onOrder)}</b>{bdg.expected ? <> · {tf('first expected {date}', { date: fmtDate(bdg.expected) })}</> : null}{ol?.orders?.length ? <> ({ol.orders.map(x => x.docNo).join(', ')})</> : null}</span></LineFlag>}
      {wh && !it?.kind && (short && direct
        ? <LineBlock testid={`avail-${sku}`}>Available: <b>{bdg.available}</b>{(server ? mayDeliverShort(d, idx.whs.get(wh)?.branchId) && !numbered(it) : ctl.negativeStock === 'allow') ? ' · will go negative on delivery' : ' · short for delivery'}{held > 0 && <span data-testid={`held-${sku}`}> · {tf('{n} held for open sales orders', { n: fmtQty(held) })}</span>}{comingQty > 0 && <span data-testid={`coming-${sku}`}> · {tf('{n} coming on purchase orders', { n: fmtQty(comingQty) })}</span>}</LineBlock>
        : <LineFlag icon={<Package size={12} aria-hidden />} label={<>{fmtQty(bdg.available)} {tx('available')}</>} testid={`avail-${sku}`}><span>Available: <b>{bdg.available}</b> {it?.uom} {tx('in')} {idx.whs.get(wh)?.name ?? wh}{more}</span></LineFlag>)}
      {customerId && <LineFlag icon={<Clock size={12} aria-hidden />} label={last ? <>{tx('Last')} {fmtAED(last.price)}</> : tx('First sale to them')} testid={`last-rate-flag-${sku}`}>
        <span data-testid={`last-rate-${sku}`}>{last ? <>Last sold to them: <b>{fmtAED(last.price)}</b> on {fmtDate(last.date)} ({last.doc})</> : 'Not sold to them before'}</span></LineFlag>}
      {it?.minPrice ? (blockBottom ? <LineBlock testid={`bottom-${sku}`}>Bottom price {fmtAED(it.minPrice)} · below it: will be refused</LineBlock>
        : <LineFlag tone={warnBottom ? 'warn' : 'info'} label={<>{tx('Bottom')} {fmtAED(it.minPrice)}</>} testid={`bottom-flag-${sku}`}><span className={warnBottom ? 'neg' : 'muted'} data-testid={`bottom-${sku}`}>Bottom price {fmtAED(it.minPrice)}{warnBottom ? ' · below it' : ''}</span></LineFlag>) : null}
      {lm && <LineFlag tone={lm.pct != null && lm.pct < 0 ? 'warn' : 'info'} label={lm.cost == null ? tx('No cost') : lm.pct == null ? tx('Margin -') : tf('Margin {pct}', { pct: pctText(lm.pct) })} testid={`margin-flag-${sku}`}>
        <span data-testid={`margin-${sku}`}>{lm.cost == null ? tx('This item has no cost yet: no receipt and no standard cost. Its margin cannot be worked out.') : <>{tx('Cost')} <b>{fmtAED(lm.cost)}</b> · {tx('sells for')} <b>{fmtAED(qty * unitNet)}</b>{lm.pct != null && <> · {tx('margin')} <b className={lm.pct < 0 ? 'neg' : undefined}>{pctText(lm.pct)}</b></>}</>}</span></LineFlag>}
    </LineFlags>
  }
  // 26 Dec: what the store cannot cover can be bought in the same save, for a user who raises purchase orders (server)
  const buying = useShortage({ on: server && !direct && !amendSo && can('procurement', 'create'), wh,
    rows: wh ? lines.filter(l => l.sku && l.qty > 0 && !idx.items.get(l.sku)?.kind).map(l => ({ sku: l.sku, short: Math.max(0, round2(l.qty - Math.max(0, st.net(l.sku, wh)))) })).filter(l => l.short > 0) : [] })
  const owes = customerId ? d.invoices.filter(i => i.customerId === customerId).reduce((s, i) => s + invoiceBalance(i), 0) : 0
  const nextDoc = (p: string) => `${p}-${String((d.counters[p] ?? 0) + 1).padStart(4, '0')}`
  // the list price and line discount % as entered; the document discount goes with them and is spread over the lines on the way to the server
  const serverLines = () => lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l), ...(l.tax ? { tax: l.tax } : {}), ...(amendSo || l.cc ? { cc: l.cc ?? '' } : {}), batches: fitPick(l.batches, l.qty, wh) }))
  const saveOnServer = (thenInvoice: boolean, draft = false) => {
    const reason = riskReason.trim() || undefined
    if (amendSo) return void serverAct(() => amendSOOnServer(amendSo.id, { lines: serverLines(), docDisc, roundOff: ro, riskReason: reason, salesmanId, customerRef: lpo, costCentre: cc, fx: saveFx }),
      r => 'stillDraft' in r && r.stillDraft ? `Sales order ${r.docNo} changed. It is still a draft: Submit it from the order when it is ready.` : r.approvalNeeded ? `Sales order ${r.docNo} changed. It is a draft again: ${r.approvalNeeded}. Send it for approval from the order.` : `Sales order ${r.docNo} changed and confirmed again.${r.shortages?.length ? ` Waiting for stock: ${r.shortages.join(', ')}.` : ''}`)
      .then(async r => { if (r) { await att.uploadTo('sales_order', r.id); openDrawer({ kind: 'so', id: r.id }, true) } })
    if (quote && draft) return void serverAct(() => convertQuoteOnServer(quote.id, wh, { lines: serverLines(), docDisc, roundOff: ro }, { salesmanId, customerRef: lpo, costCentre: cc }, true, declines, accepted, buying.body),
      r => boughtText(r.bought, r.waiting ? `${quote.no} is not accepted yet. ${r.waiting}` : draftSaved(r, `Sales order ${r.docNo}`, `${quote.no} ${declines.length ? 'partly accepted' : 'accepted'}. Sales order ${r.docNo} saved as a draft with the ${declines.length ? 'accepted' : 'quoted'} lines${changedFromQuote() ? ', as you changed them' : ''}. The quotation itself is unchanged. Submit it from the order.`, `${quote.no} accepted. Sales order ${r.docNo} saved and confirmed.`)))
      .then(async r => { if (r && !r.id) openDrawer({ kind: 'quote', id: quote.id }, true); else if (r) { await att.uploadTo('sales_order', r.id); openDrawer({ kind: 'so', id: r.id }, true) } })
    if (quote) return void serverAct(() => convertQuoteOnServer(quote.id, wh, { lines: serverLines(), docDisc, roundOff: ro }, { salesmanId, customerRef: lpo, costCentre: cc }, false, declines, accepted),
      r => r.waiting ? (r.id ? `${quote.no} accepted. Sales order ${r.docNo} saved as draft. ${r.waiting}` : `${quote.no} is not accepted yet. ${r.waiting}`) : r.held ? `${quote.no} accepted. Sales order ${r.docNo} saved on credit hold: ${r.held} Finance or the Owner can release it from the order.` : `${quote.no} accepted. Sales order ${r.docNo} confirmed with the quoted lines${changedFromQuote() ? ', as you changed them' : ''}. The quotation itself is unchanged.`)
      .then(async r => { if (r && !r.id) openDrawer({ kind: 'quote', id: quote.id }, true); else if (r) { await att.uploadTo('sales_order', r.id); openDrawer({ kind: 'so', id: r.id }, true) } })
    // PROfixs save concept (BR-104 stage 3): Save keeps the invoice as a draft; Submit posts it (and issues the stock)
    if (direct) return void serverAct(() => asDraft({ docType: 'invoice', form: { customerId, salesmanId, invDate, saleType, wh, lines, discount, roundOff, riskReason, fxp, cc, adv: adv.form, pay: sale.form }, summary: { party: d.customers.find(c => c.id === customerId)?.name ?? '', amount: invTotalForDraft(), date: invDate, text: lines.filter(l => l.sku).map(l => `${l.qty} × ${l.sku}`).join(', ') }, edit: postingDraft, files: id => att.uploadTo('posting_draft', id) },
      () => directInvoiceOnServer({ customerId, wh, date: invDate, lines: serverLines(), docDisc, roundOff: ro, riskReason: reason, salesmanId: salesmanId || undefined, fx: saveFx, saleType, payment: sale.body, costCentre: cc || undefined, advances: adv.body })), r => r.delivery || !lines.some(l => { const k = idx.items.get(l.sku)?.kind; return k !== 'service' && k !== 'nonstock' }) ? `Sales invoice ${r.docNo} raised. ${r.delivery ? 'Stock issued and the sale posted.' : 'The sale is posted.'}` : `Sales invoice ${r.docNo} raised and the sale posted. The goods are still in the warehouse: the warehouse sends the delivery note when they go out.`)
      .then(async r => { if (r) { await att.uploadTo('sales_invoice', r.id); openDrawer({ kind: 'invoice', id: r.id }, true) } })
    if (draft) return void serverAct(() => salesOrderOnServer({ customerId, wh, date: today(), lines: serverLines(), docDisc, roundOff: ro, salesmanId: salesmanId || undefined, fx: saveFx, customerRef: lpo, costCentre: cc || undefined, draft: true, buyShort: buying.body }),
      r => boughtText(r.bought, draftSaved(r, `Sales order ${r.so.docNo}`, `Sales order ${r.so.docNo} saved as a draft. Submit it from the order when it is ready.`, `Sales order ${r.so.docNo} saved and confirmed.`))).then(async r => { if (r) { if (reason) sessionStorage.setItem(`so-risk-${r.so.id}`, reason); await att.uploadTo('sales_order', r.so.id); openDrawer({ kind: 'so', id: r.so.id }, true) } })
    void serverAct(() => salesOrderOnServer({ customerId, wh, date: today(), lines: serverLines(), docDisc, roundOff: ro, riskReason: reason, invoice: thenInvoice, salesmanId: salesmanId || undefined, fx: saveFx, customerRef: lpo, costCentre: cc || undefined }),
      r => r.waiting ? `Sales order ${r.so.docNo} saved as draft. ${r.waiting}` : r.held ? `Sales order ${r.so.docNo} saved on credit hold: ${r.held} Finance or the Owner can release it from the order.` : r.so.status !== 'confirmed' ? `Sales order ${r.so.docNo} saved and waiting for Finance to release it.` : r.invWaiting ? `Sales order ${r.so.docNo} confirmed. ${r.invWaiting}` : r.inv ? `Sales order ${r.so.docNo} confirmed${server ? ', delivered' : ''} and invoice ${r.inv.docNo} raised.` : `Sales order ${r.so.docNo} confirmed. Stock is reserved until delivery.`)
      .then(async r => { if (r) { await att.uploadTo('sales_order', r.so.id); openDrawer(r.inv ? { kind: 'invoice', id: r.inv.id } : { kind: 'so', id: r.so.id }, true) } })
  }
  // UX review 11 Dec, problem 6: the post button is live only once there is something to post, and says what is missing
  const missing = [...(customerId ? [] : ['a customer']), ...(lines.some(l => l.sku && l.qty > 0) ? [] : ['an item line'])]
  const missingText = tx(missing.join(' and '))
  // Round 2: an invoice issues its stock as it posts, so a stock line short at the warehouse (the "short for delivery" note
  // under it) would be refused; Post waits until the quantity fits or another warehouse is chosen. Services and non-stock
  // items never count. On the server only a user who delivers issues the stock with the invoice, and stock never goes negative there.
  const shortLines = direct && (!server || can('sales', 'post'))
    ? shortStockLines(lines, { wh, negativeStock: server ? 'block' : ctl.negativeStock, isStock: sku => !idx.items.get(sku)?.kind, avail: sku => st.avail(sku, wh) })
      // client list 23 Dec (DN-04): a user who may deliver without stock may invoice and deliver it too
      .filter(l => !server || !mayDeliverShort(d, idx.whs.get(wh)?.branchId) || numbered(idx.items.get(l.sku))) : []
  const shortWhy = shortLines.length ? tf('Not enough stock in {wh} for {items}. Lower the quantity or ship from another warehouse to post.', { wh: idx.whs.get(wh)?.name ?? wh, items: [...new Set(shortLines.map(l => l.sku))].join(', ') }) : ''
  // round 3: a line at a unit price of 0 is named beside Post, a warning, never a block; round 8: it shows as soon as such a
  // line is there, and posting asks to confirm in a popup. An order is asked the same when it is invoiced in the same step.
  const zeroAll = zeroPriceLines(lines)
  const zeroLines = direct ? zeroAll : []
  const zeroWarn = zeroPriceWarning(zeroLines)
  const zeroInvWarn = zeroPriceWarning(zeroAll)
  const zeroAsking = zeroAsk !== '' && !!zeroInvWarn
  const post = () => { if (zeroWarn) { setZeroAsk('post'); return } save2(false) }
  const postAndInvoice = () => { if (zeroInvWarn) { setZeroAsk('invoice'); return } save2(true) }
  // 27 Dec: a posted invoice or a saved order opened to be changed keeps its number
  const keptNo = postingDraft?.amend?.no ?? amendSo?.no
  const save2 = (thenInvoice: boolean) => {
    // 20 Dec (client): on the server a new order (also one from a quotation) is saved as a draft; Confirm on the order submits it
    if (server) return saveOnServer(thenInvoice, !direct && !amendSo)
    if (!thenInvoice) return save()
    let id = '', invId = '', held = false
    const ok = act(dd => {
      const so = createSO(dd, { customerId, wh, salesmanId: salesmanId || null, discount: docDisc || undefined, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineUnit(l) })), by: user.id, risk, customerRef: lpo, fx: { currency: fxp.currency, rate: Number(fxp.rate) } }); id = so.id; held = so.status === 'On credit hold'
      audit(dd, user.id, so.id, so.no, 'Created', salesmanName(dd, so.salesmanId) ? `Salesman ${salesmanName(dd, so.salesmanId)}` : undefined)
      if (!held) { const inv = invoiceSO(dd, so.id); invId = inv.id; audit(dd, user.id, so.id, so.no, 'Invoiced', inv.no); audit(dd, user.id, inv.id, inv.no, 'Invoice raised from the sales order', `${so.no} · goods to follow on a delivery note`) }
    }, () => held ? 'Sales order saved on credit hold. Finance has been asked to release it; invoice it once released.' : 'Sales order confirmed and its tax invoice raised. Send the delivery note when the goods go out.')
    if (ok) openDrawer(invId ? { kind: 'invoice', id: invId } : { kind: 'so', id }, true)
  }
  return (
    <Drawer wide xwide dirty={linesEntered(startLines, lines) || typed(discount) !== typed(pdf.discount ?? startDisc) || typed(roundOff) !== typed(pdf.roundOff ?? startRo) || cc !== startCc || lines.some((l, i) => (l.cc ?? '') !== (startLines[i]?.cc ?? ''))} title={direct ? draftTitle(postingDraft, 'sales invoice', 'New sales invoice') : amendSo ? `Change sales order ${amendSo.no}` : 'New sales order'} subtitle={direct ? <><span className="sub-explain" data-testid="inv-explain">{tx(!server || can('sales', 'post') ? 'Bill and deliver in one step: stock leaves the warehouse and the tax invoice is posted.' : 'The tax invoice is posted. The goods stay in the warehouse until the warehouse sends the delivery note.')}</span> <ScopeLine /></> : <ScopeLine />}
      footer={<Actions>
        {missing.length > 0 && !stopped && <span className="small muted save-missing save-needs foot-reason" data-testid="save-missing">{tf(direct ? 'Add {what} to post the invoice.' : 'Add {what} to confirm the order.', { what: missingText })}</span>}
        {/* round 3: the reason sits on its own line above the buttons (styles.css), so the buttons stay on one row */}
        {stopped && <span className="small neg save-missing foot-reason" role="status" data-testid="save-frozen">{tx('This customer is frozen. Unlock them first.')}</span>}
        {!missing.length && !stopped && shortWhy && <span className="small neg save-missing foot-reason" title={shortWhy} data-testid="save-short">{shortWhy} <button type="button" className="link small" onClick={() => jumpToLine(shortLines[0]!.sku)} data-testid="save-short-jump">{tx('Go to the line')}</button></span>}
        {!missing.length && !stopped && !shortWhy && zeroWarn && <span className="small warn-text save-missing foot-reason" role="status" data-testid="save-zero-price">{tf(zeroWarn.key, zeroWarn.vars)}</span>}
        {!missing.length && !stopped && !shortWhy && buying.gap && <span className="small neg save-missing foot-reason" role="status" data-testid="save-buy-gap">{buying.gap}</span>}
        <Btn perm={postingDraft?.amend ? undefined : ['sales', 'create']} variant="primary" disabled={missing.length > 0 || shortLines.length > 0 || !!adv.gap || !!sale.gap || !!buying.gap || stopped} title={missing.length ? tf('Add {what} first', { what: missingText }) : stopped ? tx('This customer is frozen. Unlock them first.') : shortWhy || adv.gap || sale.gap || buying.gap || undefined} onClick={post} data-testid={direct ? 'inv-save' : amendSo ? 'so-amend-save' : 'so-save'}>{direct ? (server ? 'Save' : 'Post sales invoice') : amendSo ? (amendSo.status === 'Draft' ? 'Save changes' : 'Save changes and confirm') : server ? 'Save' : 'Confirm sales order'}</Btn>
        {!server && !direct && !quote && !amendSo && <Btn perm={['sales', 'post']} icon={<FileText size={16} />} disabled={missing.length > 0} onClick={postAndInvoice} data-testid="so-save-invoice">{server ? 'Confirm, deliver and invoice' : 'Confirm and create invoice'}</Btn>}
        <span className="paper-foot-total" aria-hidden>{lines.length ? <>{tx('Total')} <b>{fmtAED((net + vatAmt + ro))}</b></> : null}</span>
      </Actions>}>
      {zeroAsking && zeroInvWarn && <Modal ask title="Post with a price of 0?" onClose={() => setZeroAsk('')}
        actions={<><Btn variant="primary" onClick={() => { const k = zeroAsk; setZeroAsk(''); save2(k === 'invoice') }} data-testid="zero-price-confirm">Post anyway</Btn>
          <Btn onClick={() => { const sku = zeroAll[0]?.sku; setZeroAsk(''); if (sku) jumpToLine(sku) }} data-testid="zero-price-back">Check the price</Btn></>}>
        <p data-testid="zero-price-ask">{tf(zeroInvWarn.key, zeroInvWarn.vars)}</p>
        <p className="small muted">{tx('Free items are allowed. Check the price if this is a mistake.')}</p>
      </Modal>}
      {/* 26 Dec: hidden with the step bar of the saved documents */}
      {!direct && stepBarOn() && <FlowStrip steps={server ? [{ label: 'Sales order', doc: 'Being written', done: false }, { label: 'Delivery note', doc: 'From this order', done: false }, { label: 'Tax invoice', doc: 'For what was delivered', done: false }, { label: 'Delivery receipt', doc: 'Signed by the customer', done: false }]
        : [{ label: 'Sales order', doc: `${nextDoc('SO')} · being written`, done: false }, { label: 'Tax invoice', doc: 'From this order', done: false }, { label: 'Delivery note', doc: 'From the invoice', done: false }]} />}
      {/* 10 Dec: a new order can start from a quotation here too (optional): the order opens as an editable copy of it */}
      {/* 27 Dec: never while a posted invoice is changed with Edit: that form is this invoice, not a new one */}
      {/* owner 28 Dec: only once the customer is chosen, and only their orders; never every waiting order up front */}
      {server && direct && !postingDraft?.amend && !!customerId && (() => {
        // 10 Dec: an invoice can be raised from a sales order instead (optional): the order opens at Invoice with changes
        const toBill = theirOrders.filter(o => !orderDrafts.some(x => x.docType === 'invoice' && x.sourceIds?.includes(o.id)))
        return toBill.length > 0 && <div className="info-note" data-testid="inv-copy-so">{tx('Invoice a sales order instead (optional):')}{' '}
          <select value="" onChange={e => { if (e.target.value) openDrawer({ kind: 'so', id: e.target.value }, true) }} aria-label={tAttr('Invoice from sales order')} data-testid="inv-copy-so-pick">
            <option value="">{tx('Choose an order…')}</option>{toBill.map(o => <option key={o.id} value={o.id}>{o.no} · {fmtDate(o.date)}{o.amounts ? ` · ${fmtAED(o.amounts.total)}` : ''}</option>)}</select>
          <span className="small muted"> {tx('It opens with Invoice with changes: change rates, leave lines out or add items.')}</span></div>
      })()}
      {amendSo && <p className="info-note" data-testid="so-amend-note">Changing <b>{amendSo.no}</b>: change any quantity or price, add items or remove lines. Nothing has gone out or been invoiced yet, so the order is confirmed again with the credit check and stock held afresh.</p>}
      {server && !direct && !quote && !amendSo && !!customerId && can('sales', 'create') && (() => {
        const sent = d.quotations.filter(x => (x.status === 'Sent' || x.status === 'Ready to send') && x.customerId === customerId)
        return sent.length > 0 && <div className="info-note" data-testid="so-copy-quote">{tx('Copy from a quotation (optional):')}{' '}
          <select value="" onChange={e => { if (e.target.value) openDrawer({ kind: 'so-new', fromQuote: e.target.value }, true) }} aria-label={tAttr('Copy from quotation')} data-testid="so-copy-quote-pick">
            <option value="">{tx('Choose a quotation…')}</option>{sent.map(x => <option key={x.id} value={x.id}>{x.no} · {fmtDate(x.date)}</option>)}</select>
          <span className="small muted"> {tx('The order opens with its lines; change, add or remove any of them before you confirm.')}</span></div>
      })()}
      {quote && <p className="info-note" data-testid="so-from-quote">From quotation <b>{quote.no}</b>: change any quantity, price or description, add items or remove lines. The quotation stays as it was.</p>}
      {/* UAT 28 Dec: a price raised or a line added on the way from the quotation is said, before and after the save */}
      {quote && <VarianceNote testid="so-variance" title={tf('This order differs from quotation {no}', { no: quote.no })} list={lineVariance(quote.lines, orderedNow)} was={linesNet(quote.lines)} now={net} />}
      {quote && declines.length > 0 && <div className="info-note" data-testid="so-declined">{tx('Declined by the customer, left out of this order')}:
        <ul className="plain small">{declines.map(x => { const l = quote0?.lines.find((y, i) => (y.lineNo ?? i + 1) === x.lineNo); return <li key={x.lineNo} data-testid={`so-declined-${x.lineNo}`}><b>{l?.sku}</b> {idx.items.get(l?.sku ?? '')?.name} · {tf('{n} of {q} declined', { n: fmtQty(x.qty), q: fmtQty(l?.qty ?? 0) })} · <span className="muted">{x.reason}</span></li> })}</ul>
        <span className="small muted">{tx('They are recorded on the quotation with the reason when you save the order.')}</span></div>}
      {/* 14 Dec (combine pending documents): the customer's pending orders (invoice) or open quotations (order) on one document */}
      {!quote && !amendSo && !postingDraft?.amend && customerId && <PendingForParty kind={direct ? 'invoice' : 'quotes'} partyId={customerId} />}
      <div className="paper" data-testid="so-paper">
        <div className="paper-head">
          <div className="paper-bill">
            <span className="paper-lbl">{tx('Bill to')}</span>
            <MasterSelect kind="customer" value={customerId} onChange={pickCustomer} testid="so-customer" disabled={!!quote || !!amendSo}><option value="">{tx('Choose customer…')}</option>{(() => { const st = stagesOf(d); return d.customers.map(c => <option key={c.id} value={c.id}>{c.name}{stageNote(st.get(c.id) ?? customerStage(c), tStatus)}</option>) })()}</MasterSelect>
            {cust ? <div className="paper-cust" data-testid="so-cust-card">
              <b>{cust.name}</b>
              <PartyLines p={cust} />
              <span className="paper-chips"><span className="pchip">{tf('{n} days credit', { n: cust.creditDays })}</span>{limit > 0 && <span className={cx('pchip', over && 'warn')}>{tx('Limit')} {fmtAED(limit)}</span>}<span className={cx('pchip', owes > 0 && late.length > 0 && 'warn')}>{tx('Owes')} {fmtAED(owes)}</span>{rating && <GradeChip r={rating} />}</span>
            </div> : <p className="muted small paper-empty">{tx('Pick the customer. Their price list, salesman and credit terms come with them.')}</p>}
          </div>
          <div className="paper-meta">
            <div className="paper-title">{tx(direct ? 'Tax invoice' : 'Sales order')}</div>
            <dl>
              <dt>{tx('Number')}</dt><dd>{keptNo ? <b data-testid="so-kept-no">{keptNo}</b> : server ? <span className="muted small">{tx('Given on saving')}</span> : <>{direct ? nextDoc('INV') : nextDoc('SO')} <span className="muted small">on saving</span></>}</dd>
              {direct ? <><dt>{tx('Date')}</dt><dd><input type="date" value={invDate} {...keptDate(postingDraft)} onChange={e => setInvDate(e.target.value)} data-testid="inv-date" aria-label={tAttr('Invoice date')} /></dd></> : <><dt>{tx('Date')}</dt><dd>{fmtDate(today())}</dd></>}
              <dt>{tx('Ship from')}</dt><dd><MasterSelect kind="warehouse" value={wh} onChange={setWh} testid="so-wh" aria-label={tAttr('Ship from')} disabled={!!amendSo}><option value="">{tx('Choose warehouse…')}</option>{d.branches.map(b => <optgroup key={b.id} label={b.name}>{d.warehouses.filter(w => w.branchId === b.id).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</optgroup>)}</MasterSelect>{whFrom === 'customer' && cust && <div className="small muted" data-testid="so-wh-from">Usual store for {cust.name}</div>}</dd>
              <dt>{tx('Currency')}</dt><dd>{fxFixed ? <span className="muted" data-testid="so-currency-kept">{lineFx ? <>{lineFx.currency} {lineFx.rate} · {tx(amendSo ? 'rate kept from the order' : 'rate kept from the quotation')}</> : currencyCode()}</span>
                : <CurrencyPicker compact value={fxp} onChange={setFxp} date={direct ? invDate : today()} partyCurrency={cust?.currency} allowed={allowedCurrencies(cust)} kept={madeFrom ? madeFrom.fx?.currency ?? currencyCode() : postingDraft?.amend && pdf.customerId === customerId ? pdf.fxp?.currency : undefined} testid="so" />}</dd>
              {!direct && <><dt>{tx('Customer LPO no.')}</dt><dd><input value={lpo} maxLength={60} onChange={e => setLpo(e.target.value)} placeholder={tx('Optional')} aria-label={tAttr('Customer LPO number')} title={tAttr("The customer's own purchase order number. It prints on the order and goes on its invoices.")} data-testid="so-lpo" /></dd></>}
              <dt>{tx('Salesman')}</dt><dd><MasterSelect kind="salesman" noOpen value={salesmanId} onChange={setSalesman} testid="so-salesman" aria-label={tAttr('Salesman')} title={tAttr('From the customer; change it if someone else made the sale')}><option value="">{tx('Not tagged')}</option>{salesmenOf(d).filter(s => s.active || s.id === salesmanId).map(s => <option key={s.id} value={s.id}>{s.name}{s.area ? ` · ${s.area}` : ''}</option>)}</MasterSelect></dd>
              {server && <><dt>{tx('Cost centre')}</dt><dd><CostCentreField value={cc} onChange={setCc} fallback={saleCc(d, customerId, salesmanId)} testid="so-cc" items={lines} onItems={setLines} /></dd></>}
              {direct && <><dt>{tx('Sale type')}</dt><dd><select value={saleType} onChange={e => sale.setSaleType(e.target.value === 'cash' ? 'cash' : 'credit')} data-testid="inv-sale-type" aria-label={tAttr('Sale type')} title={tAttr("Cash: due today and paid on this screen. Not paid yet: tracked on Cash Sales Collection until the money is in. Credit: due after the customer's credit days.")}><option value="credit">{cust ? tf('Credit sale ({n} days)', { n: cust.creditDays }) : tx('Credit sale')}</option><option value="cash">{tx('Cash sale (due today)')}</option></select></dd></>}
            </dl>
          </div>
        </div>
        {!amendSo && <FrozenBanner id={customerId} />}
        {cust && (late.length > 0 || over) && <div className={cx('banner', (over && ctl.creditLimit !== 'warn') || (late.length && (ctl.creditDays === 'hold' || ctl.creditDays === 'block')) ? 'warn' : 'info')} data-testid="so-credit-check">
          {over && <div><b>Over credit limit.</b> Owes and has on order {fmtAED(exposure)}; with this order {fmtAED(exposure + (net + vatAmt + ro))} against a limit of {fmtAED(limit)}. {ctl.creditLimit === 'block' ? 'The order will be refused.' : ctl.creditLimit === 'hold' ? 'The order will wait for Finance to release it.' : 'Warning only.'}</div>}
          {late.length > 0 && <div><b>Past credit days.</b> {late.length} invoice{late.length > 1 ? 's' : ''} unpaid beyond {cust.creditDays} days{ctl.graceDays ? ` + ${ctl.graceDays} grace` : ''}: {late.slice(0, 3).map(x => `${x.inv.no} (${x.late} days, ${fmtAED(x.balance)})`).join(', ')}{late.length > 3 ? '…' : ''}. {ctl.creditDays === 'block' ? 'The order will be refused.' : ctl.creditDays === 'hold' ? 'The order will wait for Finance to release it.' : 'Warning only.'}</div>}
        </div>}
        {rating && (rating.grade === 'C' || rating.grade === 'D') && <div className={cx('banner', rating.grade === 'D' ? 'warn' : 'info')} data-testid="so-risk">
          <div><b>{tx(rating.grade === 'D' ? 'High-risk customer (rated D).' : 'Watch this customer (rated C).')}</b> {rating.reasons.join(' ')} {tx(rating.advice)}</div>
          {rating.grade === 'D' && policy === 'block' && (risk.canOverride
            ? <label className="field" style={{ marginTop: 8 }}><span className="field-label">{tx('Reason to sell on credit anyway (kept in the audit trail)')}</span><input value={riskReason} onChange={e => setRiskReason(e.target.value)} placeholder={tAttr('e.g. Advance cheque received; MD approved')} data-testid="so-risk-reason" /></label>
            : <div style={{ marginTop: 6 }}>{tx('Only Finance can sell to this customer on credit. Take cash at the counter, or ask Finance.')}</div>)}
        </div>}
        <LineEditor picks wh={wh} side="sell" withDisc withVat defaultDisc={customerDiscount(d, customerId)} lines={lines} onChange={setLines} party={customerId || undefined} amountLabel="Unit price" defaultAmount={(i, u) => priceFor(d, customerId, i.sku, direct ? invDate : today(), u)} priceOf={{ customerId, date: direct ? invDate : today() }} info={checks}
          taxCol={showTax && taxCodes ? { all: taxCodes, choices: taxChoices(taxCodes, 'sell', custVat), defaultFor: saleTax } : undefined} fx={lineFx} stockAt={wh ? sku => st.avail(sku, wh) : undefined} rateTools={sku => <PriceHistoryButton sku={sku} side="sales" partyId={customerId || undefined} />} />
        <ShortageBox s={buying} />
        <div className="paper-foot">
          <div className="paper-notes small muted">
            {ctl.maxLineDiscount < 100 && <p>Line discounts up to {ctl.maxLineDiscount}% are allowed{ctl.bottomPrice !== 'off' ? `; prices below an item's bottom price are ${ctl.bottomPrice === 'block' ? 'refused' : 'flagged'}` : ''}. Set in Settings › Sales & Stock Controls.</p>}
            {!direct && <p>{tx(server ? 'Confirming reserves the stock. Then send the delivery note from the order when the goods go out, invoice what was delivered, and record the customer\'s delivery receipt.' : 'Confirming reserves the stock. Then create the tax invoice from the order, and the delivery note from the invoice when the goods go out.')}</p>}
            {att.picker}
          </div>
          <div className="paper-totals totals so-totals" data-testid="so-totals">
            <div className="pt-row"><span>{tx('Gross')}</span><span>{fmtAED(sum.gross)}</span></div>
            {sum.lineDisc > 0 && <div className="pt-row"><span>{tx('Line discounts')}</span><span>−{fmtAED(sum.lineDisc)}</span></div>}
            <TotalDiscount value={discount} onChange={setDiscount} base={afterLine} testid="so-discount" />
            <div className="pt-row"><span>{tx('Net')}</span><span>{fmtAED(net)}</span></div>
            <div className="pt-row"><span>{showTax && lines.some(l => (l.tax ?? saleTax(undefined, l.sku)) !== 'SR') ? tx('VAT') : tx(VAT_LABEL)}</span><span>{fmtAED(vatAmt)}</span></div>
            {server && <RoundOff value={roundOff} onChange={setRoundOff} before={round2(net + vatAmt)} testid="so-round-off" rate={lineFx?.rate} currency={lineFx?.currency} />}
            <div className="pt-row pt-grand"><span>{tx('Total')}</span><b>{fmtAED((net + vatAmt + ro))}</b></div>
            {fxp.currency !== currencyCode() && <div className="pt-row"><FxTotal fx={fxp} aed={round2((net + vatAmt + ro))} label={`Total in ${fxp.currency}`} testid="so-fx-total" /></div>}
            {seesMargin && costs && lines.length > 0 && <div className="pt-row small"><OrderMarginShown m={orderMargin(lines.map(l => ({ sku: l.sku, qty: l.qty, net: l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100) * factor })), costs)} testid="so-form-margin" /></div>}
          </div>
        </div>
        {adv.section}
        {sale.section}
      </div>
    </Drawer>
  )
}
export function SOView({ id, draft }: { id: string; draft?: DraftEdit }) {
  const { idx, act, openDrawer, closeDrawer, busy, user, can, server, serverAct, toast } = useApp()
  const [relReason, setRelReason] = useState('')
  const so = idx.data.salesOrders.find(x => x.id === id)
  // BRD v1.3, stream E: each line's tax code, and VAT line by line once any line is not standard rated
  const taxCodes = useTaxCodes()
  const nav = useDocNav('Sales order', idx.data.salesOrders, id, 'so')
  const [part, setPart] = useState<Record<string, string>>({})
  // 16 Dec 2.2 (same for the sales order): a delivery is reviewed in a popup filled from the order before it is posted
  // 22 Dec: the order's delivery and invoice buttons save a draft; Edit on that draft opens the order's own review (or Invoice
  // with changes) again, with what was typed
  const df = (draft?.form ?? {}) as Partial<{ mode: 'dn' | 'both' | 'inv'; review: ReviewResult; inv: InvEditForm }>
  const waitingDrafts = useDraftsFrom([id, ...idx.data.invoices.filter(i => billsOrder(i, id)).map(i => i.id)], draft?.id)
  const toDraft = () => { if (draft?.amend) closeDrawer(); else if (draft) openDrawer({ kind: 'posting-draft', id: draft.id }, true) }
  const [dnReview, setDnReview] = useState<{ mode: 'dn' | 'both'; lines?: { sku: string; qty: number }[] } | null>(df.mode === 'dn' || df.mode === 'both' ? { mode: df.mode } : null)
  const viewCodes = useTaxCodes()
  const [invEdit, setInvEdit] = useState(df.mode === 'inv')
  const [riskAsk, setRiskAsk] = useState<{ why: string; reason: string } | null>(null)
  // 15 Dec (compared with Business Central): margin per line and for the order, for roles that see finance only
  const seesMargin = useSeesMargin()
  const costs = useLineCosts(seesMargin && so ? so.lines.map(l => l.sku) : [])
  // BRD v1.3, BR-94: on an open order, a line stock cannot fill says Backordered with the short quantity, and On order with
  // what purchase orders are bringing into the order's warehouse and when the first is expected
  const boLines = so && (so.status === 'Confirmed' || so.status === 'Partly delivered') ? orderAllocation(idx.data, so).filter(a => a.backOrdered > 0) : []
  const boOutlook = useStockOutlook(so?.wh ?? '', boLines.map(a => a.sku))
  const [dnOf, setDnOf] = useState('')
  if (!so) return <Drawer title="Sales order not found"><p>This order no longer exists.</p></Drawer>
  const dels = so.serverDeliveries ?? deliveriesOf(so)
  const shipped = (sku: string) => dels.reduce((s, x) => s + x.event.lines.filter(l => l.sku === sku).reduce((a, l) => a + l.qty, 0), 0)
  const invs = uniqueById(idx.data.invoices.filter(i => billsOrder(i, so.id) || dels.some(x => x.invoiceId === i.id)))
  const bal = invs.reduce((s, i) => s + invoiceBalance(i), 0)
  const net = so.amounts ? so.amounts.net : so.lines.reduce((s, l) => s + l.qty * l.price, 0)
  const taxShown = server && so.lines.some(l => l.tax)
  const ownTax = server && !!taxCodes && so.lines.some(l => l.tax && l.tax !== 'SR')
  const soVat = so.amounts ? so.amounts.vat : ownTax ? round2(so.lines.reduce((s, l) => s + round2(l.qty * l.price * (rateOf(taxCodes, l.tax) ?? VAT_RATE)), 0)) : net * VAT_RATE
  const out = so.serverDeliveries ? so.lines.map(l => ({ sku: l.sku, qty: l.qty - shipped(l.sku), price: l.price })).filter(l => l.qty > 0) : soOutstanding(so)
  const hasDisc = !!so.discount || so.lines.some(l => l.disc || (l.list != null && l.list !== l.price))
  const ds = discountSummary(so.lines, so.discount)
  const hold = so.status === 'On credit hold'
  // 26 Dec: an order not confirmed yet waits while its customer is frozen for not paying
  const stopped = (hold || so.status === 'Draft' || so.status === 'Awaiting approval') && frozen(idx.data, so.customerId)
  // Process Setup: a draft the company holds for approval (not yet confirmed, nothing reserved)
  const procDraft = so.status === 'Draft' || so.status === 'Awaiting approval'
  const allInvs = idx.data.invoices.filter(i => billsOrder(i, so.id))
  const toInv = soToInvoice(idx.data, so)
  // Workflow Studio 2A: an invoice whose goods wait for its payment is not ready for its delivery note yet
  const payHeld = allInvs.filter(heldForPayment)
  const pendingDn = allInvs.filter(i => awaitingDelivery(i) && !heldForPayment(i))
  const live = so.status === 'Confirmed' || so.status === 'Partly delivered'
  // on the server only the steps this role may take are offered: the sales role invoices, the warehouse sends delivery notes,
  // and Deliver and invoice together needs both (UAT retest R01)
  const sellOk = !server || can('sales', 'create') || can('finance', 'create'), dnOk = !server || can('sales', 'post')
  // server mode (9 Dec): the order goes order → delivery note → invoice. The server says which step is next for this user
  // and, per line, what is still to go out and what went out but is not invoiced yet.
  const flow = server ? so.serverFlow : undefined
  // 20 Dec (PROfixs concept): Submit on a draft. A customer rated D needs a reason to sell on credit: the box shows on the order
  const submitSo = () => void serverAct(async () => {
    try { return await submitSOOnServer(so.id, riskAsk?.reason.trim() || sessionStorage.getItem(`so-risk-${so.id}`) || undefined) }
    catch (e) { if (e instanceof ApiError && e.code === 'customer_risk' && /give a reason/.test(e.message)) setRiskAsk({ why: e.message, reason: riskAsk?.reason ?? '' }); throw e }
  }, r => { sessionStorage.removeItem(`so-risk-${so.id}`); return r.waiting ? `Sales order ${so.no} submitted. ${r.waiting}` : r.held ? `Sales order ${so.no} saved on credit hold: ${r.held} Finance or the Owner can release it from the order.` : r.status !== 'confirmed' ? `Sales order ${so.no} submitted and waiting for Finance to release it.` : `Sales order ${so.no} confirmed. Stock is reserved until delivery.` }).then(r => { if (r) setRiskAsk(null) })
  const fl = (sku: string) => flow?.lines.find(x => x.sku === sku)
  // free in the order's store, beside what is held for this order (client list 23 Dec, DN-03)
  const freeAt = (sku: string) => (idx.balance.get(key(sku, so.wh)) ?? 0) - (idx.reserved.get(key(sku, so.wh)) ?? 0)
  // 22 Dec: a draft of the step waits to be submitted: it is shown on the order in place of the button that made it
  const ofOrder = waitingDrafts.filter(d => d.sourceIds?.includes(so.id))
  const invWaits = ofOrder.some(d => d.docType === 'invoice'), dnWaits = ofOrder.some(d => d.docType === 'delivery' || (d.docType === 'invoice' && d.delivers))
  const dnNext = !!flow?.actions.includes('deliver') && !dnWaits
  const canInvoice = (flow ? !!flow.actions.includes('invoice') : live && toInv.length > 0 && sellOk) && !invWaits
  // Workflow Studio 2A: where the company chose its own order of documents, the server says if both may go together
  const canDeliver = flow ? (so.saleOrder ? flow.actions.includes('deliver_invoice') && !dnWaits : dnNext) && sellOk && !invWaits : canInvoice && dnOk
  const ahead = !!flow && invoicesFirst(so)
  const partOk = flow ? dnNext || canInvoice || canDeliver : canInvoice
  // the order can still be changed: nothing delivered or invoiced. A service or non-stock line is always ready to invoice, so
  // only a stock line says by it that goods went out (25 Dec: an order with a service line had no Edit button)
  const nothingGone = !!flow && flow.lines.every(l => !l.delivered && !l.invoiced && (l.kind !== 'stock' || !(l.toInvoice - (l.ahead ?? 0))))
  const toInvoiceDelivered = flow ? flow.lines.some(l => l.kind === 'stock' && l.toInvoice - (l.ahead ?? 0) > 0.00001) : false
  // round 6: on the server the invoice follows the delivery: before goods go out, Create invoice is not offered in the footer
  // (Create delivery note and Deliver and invoice together are); a service-only order still invoices straight away
  const invInFoot = flow ? soInvoiceInFooter(flow) : true
  // UAT 11 Dec (5a): the badge says what went out: part of the goods out is Partly delivered, never Delivered; the amber note
  // only says that delivered goods wait for their invoice
  const panelStatus = soPanelStatus(so.status, flow)
  // client list 23 Dec (SO-04): the status from deliveries and billing, with how far each has come
  const prog = soProgress(so, flow)
  // UAT 28 Dec: how the order differs from the quotation (or quotations) it was made from
  const quoted = quotedLines(idx.data, so), changes = quoted.nos.length ? lineVariance(quoted.lines, so.lines) : []
  const pp = (x: ['sales', 'post']) => (server ? undefined : x)
  const leftToInv = (sku: string) => toInv.find(x => x.sku === sku)?.qty ?? 0
  const partMax = (sku: string) => flow ? Math.max(fl(sku)?.toDeliver ?? 0, fl(sku)?.toInvoice ?? 0) : leftToInv(sku)
  const partLines = () => Object.entries(part).map(([sku, v]) => ({ sku, qty: Number(v) || 0 })).filter(x => x.qty > 0)
  const byLineNo = (lines: { sku: string; qty: number }[]) => lines.map(x => ({ lineNo: so.lines.find(l => l.sku === x.sku)?.lineNo ?? fl(x.sku)?.lineNo ?? 0, qty: x.qty })).filter(x => x.lineNo > 0 && x.qty > 0)
  // the delivery note alone, from the order: stock leaves the warehouse; the invoice follows for what went out
  // 22 Dec (PROfixs save concept): it is kept as a draft, with its lines named; Submit sends the goods out
  const named = (lines: OutLine[]) => lines.map(x => { const l = so.lines.find(y => y.lineNo === x.lineNo) ?? so.lines.find(y => y.sku === fl(flow?.lines.find(z => z.lineNo === x.lineNo)?.sku ?? '')?.sku); // after the order's discount, as the invoice is posted
    const net = l?.lineNet != null && l.qty ? round2(l.lineNet * x.qty / l.qty) : round2(x.qty * (l?.price ?? 0))
    return { ...x, sku: l?.sku ?? '', price: x.qty ? round2(net / x.qty) : 0, net, rate: rateOf(taxCodes, l?.tax) ?? VAT_RATE } })
  const sumOf = (lines: ReturnType<typeof named>, vat: boolean) => ({ party: idx.customers.get(so.customerId)?.name ?? '', date: today(), text: [so.no, lines.map(l => `${l.qty} × ${l.sku}`).join(', ')].join(' · '),
    amount: round2(lines.reduce((s, l) => { return s + l.net + (vat ? round2(l.net * l.rate) : 0) }, 0)) })
  const keepSo = { from: 'so', fromId: so.id }
  // 27 Dec: the batches chosen on the review go with their lines
  const fromBatches = (lines: OutLine[], review?: ReviewResult): OutLine[] => lines.map(l => { const batches = review?.batches?.[String(l.lineNo)]; return batches?.length ? { ...l, batches } : l })
  const sendOrderDnNow = (lines?: { sku: string; qty: number }[], review?: ReviewResult) => serverAct(() => { const going = fromBatches((lines ? byLineNo(lines) : (flow?.lines ?? []).map(l => ({ lineNo: l.lineNo, qty: l.toDeliver }))).filter(x => x.qty > 0 && flow?.lines.find(l => l.lineNo === x.lineNo)?.kind === 'stock'), review)
    return asDraft({ docType: 'delivery', form: { ...keepSo, mode: 'dn', review }, summary: sumOf(named(going), false), edit: draft, over: !draft }, () => deliverSOOnServer(so.id, today(), going)) },
    r => `Delivery note ${r.delivery.docNo} created. Stock issued from ${idx.whs.get(so.wh)?.name}. Next: invoice what went out.`).then(r => { if (r && draft?.amend) { openDrawer({ kind: 'dn', id: r.delivery.id }, true); return false } if (r && lines) setPart({}); return !!r })
  // server mode: the delivery note is reviewed first (16 Dec 2.2); it posts from the review
  const sendOrderDn = (lines?: { sku: string; qty: number }[]) => { if (server) setDnReview({ mode: 'dn', lines }); else void sendOrderDnNow(lines) }
  // server mode: the order is invoiced (and delivered) on the server, by order line; one call, so nothing is left half done (UAT retest R01)
  // UAT 11 Dec (5d): the message after invoicing says what the invoice billed, whether its goods went out already, and what is
  // left on the order (it said "Stock stays reserved; send the delivery note" also for goods already delivered)
  const invoicedToast = (r: { docNo: string; total?: string; lines?: { soLineNo?: number | null; stock: boolean; qty: string; toDeliver?: string }[] }) => {
    const ls = r.lines ?? []
    const on = (lineNo: number, f: (l: typeof ls[number]) => number) => ls.filter(l => l.soLineNo === lineNo).reduce((s, l) => s + f(l), 0)
    return invoicedMessage({ invNo: r.docNo, soNo: so.no, total: r.total != null ? Number(r.total) : undefined, money: fmtAED,
      goodsToGo: ls.filter(l => l.stock).reduce((s, l) => s + Number(l.toDeliver ?? 0), 0), hasGoods: ls.some(l => l.stock),
      deliverLeft: !!flow?.lines.some(l => l.kind === 'stock' && l.toDeliver - on(l.lineNo, x => Number(x.toDeliver ?? 0)) > 0.0001),
      // what the invoice billed of delivered goods is its quantity less what it still has to send
      invoiceLeft: !!flow?.lines.some(l => l.toInvoice - on(l.lineNo, x => Number(x.qty) - Number(x.toDeliver ?? 0)) > 0.0001) }, tx)
  }
  const onServer = (lines: { sku: string; qty: number }[] | undefined, withDelivery: boolean, review?: ReviewResult) => {
    // Deliver and invoice with everything left goes without naming its lines (it also bills what went out before); the draft shows them
    const byLine = lines?.map(x => ({ lineNo: so.lines.find(l => l.sku === x.sku)?.lineNo ?? 0, qty: x.qty })).filter(x => x.lineNo > 0 && x.qty > 0)
      ?? (withDelivery ? undefined : (flow?.lines ?? []).filter(l => l.toInvoice > 0).map(l => ({ lineNo: l.lineNo, qty: l.toInvoice })))
    const over = withDelivery ? undefined : byLine?.find(x => x.qty > (flow?.lines.find(l => l.lineNo === x.lineNo)?.toInvoice ?? 0) + 1e-9)
    if (over) { const l = flow?.lines.find(x => x.lineNo === over.lineNo); toast('err', tf(ahead ? '{sku}: only {n} is left to invoice.' : '{sku}: only {n} is delivered and not yet invoiced.', { sku: l?.sku ?? '', n: fmtQty(l?.toInvoice ?? 0) })); return Promise.resolve(false) }
    const shown = named(fromBatches(byLine ?? (flow?.lines ?? []).map(l => ({ lineNo: l.lineNo, qty: l.toInvoice - (l.ahead ?? 0) + (l.kind === 'stock' ? l.toDeliver : 0) })).filter(l => l.qty > 0), review))
    // everything left goes with its lines named once a batch is chosen, billing what went out before too
    const all = withDelivery && !byLine && !!review?.batches
    const going = all ? shown.map(l => ({ lineNo: l.lineNo, qty: l.qty, ...(l.batches ? { batches: l.batches } : {}) })) : byLine && fromBatches(byLine, review)
    const inv: InvEditForm | undefined = withDelivery ? undefined : { qty: Object.fromEntries((flow?.lines ?? []).filter(l => l.toInvoice > 0).map(l => [l.lineNo, String(byLine?.find(x => x.lineNo === l.lineNo)?.qty ?? 0)])) }
    return serverAct(() => asDraft({ docType: 'invoice', form: { ...keepSo, mode: withDelivery ? 'both' : 'inv', review, inv, shown }, summary: sumOf(shown, true), edit: draft, over: !draft },
      () => invoiceSOOnServer(so.id, today(), going, withDelivery, review?.advances, all, review?.terms)), r => withDelivery
      ? (r.delivery ? `Delivered and invoiced: ${r.docNo} with delivery note ${r.delivery.docNo}. Stock issued from ${idx.whs.get(so.wh)?.name}.` : `Tax invoice ${r.docNo} raised.`)
      : invoicedToast(r))
      .then(r => { if (r && !withDelivery) openDrawer({ kind: 'invoice', id: r.id }); return !!r })
  }
  const raise = (lines?: { sku: string; qty: number }[]) => { if (server) { void onServer(lines, false).then(ok => { if (ok && lines) setPart({}) }); return false } let invId = '', invNo = ''; const ok = act(d => { const inv = invoiceSO(d, so.id, today(), lines); invId = inv.id; invNo = inv.no; audit(d, user.id, so.id, so.no, lines ? 'Part invoiced' : 'Invoiced', inv.no); audit(d, user.id, inv.id, inv.no, 'Invoice raised from the sales order', `${so.no} · goods to follow on a delivery note`) }, () => `${tx('Tax invoice {inv} raised from {so}.').replace('{inv}', invNo).replace('{so}', so.no)} ${tx('Stock stays reserved; send the delivery note when the goods go out.')}`); if (ok && invId) openDrawer({ kind: 'invoice', id: invId }); return ok }
  const sendDn = (invId: string) => server ? pickedAtDelivery(idx, invId) ? setDnOf(invId) : void sendInvoiceDn(serverAct, idx, invId) : act(d => { const dl = deliverInvoice(d, invId); const inv = d.invoices.find(i => i.id === invId)!; audit(d, user.id, so.id, so.no, 'Delivery note sent', `${dl.event.no} for ${inv.no}`); audit(d, user.id, inv.id, inv.no, 'Delivered', dl.event.no) }, () => 'Delivery note created. Stock issued from the warehouse.')
  const deliverNow = (lines?: { sku: string; qty: number }[], review?: ReviewResult) => onServer(lines, true, review).then(ok => { if (ok && lines) setPart({}); return ok })
  const deliver = (lines?: { sku: string; qty: number }[]) => server ? (setDnReview({ mode: 'both', lines }), false) : act(d => { const inv = deliverSO(d, so.id, today(), lines); audit(d, user.id, so.id, so.no, lines ? 'Part delivered and invoiced' : 'Delivered and invoiced', inv.no) }, () => lines ? 'Part delivery confirmed. Stock issued and an invoice raised for what went out.' : 'Delivery confirmed. Stock issued and invoice raised.')
  const proforma = () => { const p = proformaFor(idx.data, so.id); printDocument(idx.data, { kind: 'proforma', no: `PF-${so.no}`, date: today(), customerId: so.customerId, lines: p.lines, roundOff: p.roundOff, meta: [['Sales order', so.no], ['Order date', fmtDate(so.date)], ['Valid until', fmtDate(p.validUntil)]], note: 'Proforma invoice for advance payment. This is not a tax invoice; a tax invoice is issued on delivery.', ...(so.fx ? { fx: so.fx } : {}) }) }
  const showJourney = !hold && !procDraft && so.status !== 'Cancelled'
  // UAT check 11 Dec: one set of delivery buttons at a time. With quantities typed in This time, the buttons for those quantities show
  // and the whole-order ones step aside; with none typed, only the whole-order ones show
  const partOn = Object.values(part).some(v => Number(v) > 0)
  // UAT 11 Dec (one screen per task): money due on the order's invoices is received from the order itself, while any is due
  const owed = dueOnInvoices(invs)
  // client feedback 16 Dec (sheet 4.3, 5a): Finance collects a deposit from the order itself, until all of it is invoiced
  const depositNow = so.status !== 'Cancelled' && !(invs.length > 0 && !toInv.length) && can('finance', 'post') && !ofOrder.some(d => d.docType === 'receipt')
  const canTakePay = !waitingDrafts.some(d => d.docType === 'receipt') && owed.total > 0 && so.status !== 'Cancelled' && can('finance', 'post')
  const otherNext = pendingDn.length > 0 || (!!flow && dnNext && dnOk) || canInvoice || (!!so.saleOrder && canDeliver)
  // round 9 (UAT retest): the primary footer step is the stepper's next step: delivered goods not yet invoiced are invoiced first
  const primary = soPrimaryStep({ pendingDn: pendingDn.length > 0, deliver: !!flow && dnNext && dnOk, invoice: canInvoice && invInFoot, deliveredNotInvoiced: toInvoiceDelivered, ...(so.saleOrder ? { together: canDeliver, standard: saleStandard(so) } : {}) })
  const dnForm = dnReview && flow && (() => {
        // the lines the step takes: goods still to go out; delivering and invoicing together also takes the services left to invoice
        const rows = flow.lines.filter(l => l.kind === 'stock' ? l.toDeliver > 0 : dnReview.mode === 'both' && l.toInvoice > 0).map(l => {
          const ol = so.lines.find(x => x.lineNo === l.lineNo) ?? so.lines.find(x => x.sku === l.sku)
          const left = l.kind === 'stock' ? l.toDeliver : l.toInvoice
          const given = dnReview.lines?.find(x => x.sku === l.sku)
          // QA 21 Dec: a back-ordered line is filled with what is held for it, not all that is due. Filling the whole due quantity
          // made Post delivery note fail with "Not enough stock" until the line was cut by hand.
          const held = l.kind === 'stock' && (ol?.backOrdered ?? 0) > 0 && ol?.allocated != null ? Math.max(0, Math.min(ol.allocated, left)) : left
          return { key: String(l.lineNo), sku: l.sku, desc: ol?.desc, ordered: ol?.qty ?? left, done: l.delivered, left, qty: dnReview.lines ? Math.min(given?.qty ?? 0, left) : held, price: ol?.price ?? 0, ...(l.batches ? { batches: l.batches } : {}),
            ...(l.kind === 'stock' ? { avail: Math.min(ol?.allocated ?? 0, left) + Math.max(0, freeAt(l.sku)) } : {}) }
        })
        const shortHeld = !dnReview.lines && rows.some(x => x.qty < x.left)
        return <ReviewPost page={!!draft} kind="delivery" title={draftTitle(draft, 'delivery note', tf(dnReview.mode === 'both' ? 'Review delivery and invoice for {no}' : 'Review delivery note for {no}', { no: so.no }))} fx={so.fx}
          intro={tf(dnReview.mode === 'both' ? 'Filled from {no}: change any quantity (less for a part delivery). The delivery note and its tax invoice go together.' : 'Filled from {no}: change any quantity (less for a part delivery). The goods leave {wh}; the invoice follows for what went out.', { no: so.no, wh: idx.whs.get(so.wh)?.name ?? '' }) + (shortHeld && !df.review ? ' ' + tx('Back-ordered lines are filled with what is held for them; the rest goes out when stock arrives.') : '')}
          from={so.wh} store={so.wh} lines={rows} invoice={dnReview.mode === 'both' ? { customerId: so.customerId, soId: so.id, branchId: idx.whs.get(so.wh)?.branchId ?? '', date: today(),
            // everything left also bills what went out before, as the step itself does
            total: qty => sumOf(named(rows.map(x => { const f = flow.lines.find(l => String(l.lineNo) === x.key)!; return { lineNo: f.lineNo, qty: qty[x.key] ?? 0 } }).concat(!dnReview.lines && rows.every(x => (qty[x.key] ?? 0) === x.left) ? flow.lines.filter(l => l.kind === 'stock' && l.toInvoice - (l.ahead ?? 0) > 0).map(l => ({ lineNo: l.lineNo, qty: l.toInvoice - (l.ahead ?? 0) })) : []).filter(x => x.qty > 0)), true).amount } : undefined} initial={df.review} onClose={() => draft ? toDraft() : setDnReview(null)}
          onPost={async r => {
            const picked = rows.map(x => ({ sku: x.sku, qty: r.qty[x.key] ?? 0 }))
            // all of what is left, as the order has it: the whole-order step, exactly as before
            const whole = !dnReview.lines && rows.every(x => (r.qty[x.key] ?? 0) === x.left)
            const lines = whole ? undefined : picked.filter(x => x.qty > 0)
            return dnReview.mode === 'both' ? deliverNow(lines, r) : sendOrderDnNow(lines, r)
          }} />
  })()
  // Edit on a delivery: its own form on the whole screen, not a popup over the order (27 Dec, as on the goods receipt)
  if (draft && dnReview) return dnForm || <Drawer wide title={draftTitle(draft, 'delivery note', '')}><p className="muted" aria-busy="true">{tx('Loading…')}</p></Drawer>
  return (
    <Drawer wide linesWide nav={nav} del={{ type: 'sales_order', id: so.id }}
      edit={server && (so.status === 'Confirmed' || so.status === 'Draft') && !dels.length && !invs.length && nothingGone && can('sales', 'create') && <Btn icon={<Pencil size={16} />} disabled={busy} data-testid="so-amend" onClick={() => openDrawer({ kind: 'so-new', amend: so.id })}>Edit</Btn>}
      // BR-93 (client list, 15 Dec): Edit and Print side by side at the top. Edit only while the order can still be changed
      // (nothing delivered or invoiced, 10 Dec rule); Print while the order is not cancelled.
      top={<>
        {so.status !== 'Cancelled' && <Btn icon={<Eye size={16} />} onClick={() => printSalesOrder(idx.data, so)} data-testid="so-print">Preview / PDF</Btn>}
        {/* BR-108 (20 Dec): Email with the order's PDF, sent from PROfixs once the company's mail account is set up */}
        {so.status !== 'Cancelled' && <EmailButton perm={['sales', 'view']} testid="so-email" vars={() => { const c = idx.customers.get(so.customerId); return { party: c?.name ?? '', contact: c?.contact ?? '', docNo: so.no, date: fmtDate(so.date), company: idx.data.company.name, user: user.name } }} pdf={() => printedHtml(() => printSalesOrder(idx.data, so))} doc={server ? { type: 'sales_order', id: so.id } : undefined}
          draft={() => { const c = idx.customers.get(so.customerId); return { to: c?.email ?? '', subject: `Sales order ${so.no}`, attachment: `${docFile(idx.data.company, { no: so.no, party: c?.name, type: 'Sales Order', date: so.date })}.pdf`,
            body: `Dear ${c?.contact || c?.name || 'customer'},\n\nPlease find attached our sales order confirmation ${so.no} dated ${fmtDate(so.date)}.\n\nKind regards,\n${user.name}\n${idx.data.company.name}` } }} />}
        {so.status !== 'Cancelled' && <DocWhatsApp perm={['sales', 'view']} testid="so-wa" print={() => printSalesOrder(idx.data, so)} doc={() => ({ label: 'Sales order', no: so.no, docId: so.id, date: fmtDate(so.date), customerId: so.customerId })} />}
      </>}
      title={<>{so.no} {prog && <span data-testid="so-status"><StatusBadge status={prog.status} /></span>} {!(prog?.status === 'Partially Delivered' && panelStatus.status === 'Partly delivered') && <StatusBadge status={panelStatus.status} />}{pendingDn.length > 0 && <Badge tone="amber">{tx('Invoiced · delivery note due')}</Badge>}{payHeld.length > 0 && <Badge tone="amber"><span data-testid="so-pay-first">{tx('Invoiced · payment due before delivery')}</span></Badge>}{toInvoiceDelivered && <Badge tone="amber"><span data-testid="so-invoice-due">{tx('Invoice due for delivered goods')}</span></Badge>}</>}
      // UAT 11 Dec: one stepper, the same five steps as the quotation and the invoice (Quotation, Order, Delivery, Invoice, Payment)
      head={<SalesChain here="so" facts={[['Order date', fmtDate(so.date)], ['Warehouse', idx.whs.get(so.wh)?.name], ['Branch', idx.branches.get(idx.whs.get(so.wh)!.branchId)?.name],
        ['Salesman', <span key="sm" data-testid="so-salesman-view">{salesmanName(idx.data, so.salesmanId) || tx('Not tagged')}</span>],
        server && ['Cost centre', <CostCentreShown key="cc" cc={so.costCentre} items={so.lines} testid="so-cc-view" />],
        // client feedback 16 Dec (5b): the customer's own purchase order number
        ['Customer LPO no.', <span key="lpo" data-testid="so-lpo-view">{so.customerRef || <span className="muted">-</span>}</span>],
        ['Delivery notes', dels.length ? dels.map(x => x.event.no).join(', ') : tx('Not yet')],
        !!prog && ['Delivery', <span key="dp" data-testid="so-delivery-progress">{prog.delivery ? <StatusBadge status={prog.delivery} /> : tx('Not applicable')}</span>],
        !!prog && ['Billing', <span key="bp" data-testid="so-billing-progress"><StatusBadge status={prog.billing} /></span>],
        ['Total incl. VAT', fmtAED(net + soVat + (so.roundOff ?? 0))]]} soId={so.id} testid={showJourney ? 'so-journey' : 'so-steps'} hintTestid="so-journey-hint" hint={!showJourney ? undefined : flow
        ? (payHeld.length && !pendingDn.length ? tf('Invoice {no} is raised. The goods leave {wh} once it is paid: {amt} is still to pay.', { no: payHeld.map(i => i.no).join(', '), wh: idx.whs.get(so.wh)?.name ?? '', amt: fmtAED(round2(payHeld.reduce((s, i) => s + invoiceBalance(i), 0))) }) : pendingDn.length ? tf('Invoice {no} is raised. Send the delivery note when the goods leave {wh}.', { no: pendingDn.map(i => i.no).join(', '), wh: idx.whs.get(so.wh)?.name ?? '' }) : toInvoiceDelivered ? tx('Goods have gone out. Next: invoice what was delivered.') : so.saleOrder && saleStandard(so) !== 'delivery_first' && flow.lines.some(l => l.kind === 'stock' && l.toDeliver > 0) ? tf(saleStandard(so) === 'together' ? 'Next: deliver and invoice together when the goods leave {wh}.' : saleStandard(so) === 'pay_first' ? 'Next: the tax invoice. The goods leave {wh} once it is paid.' : 'Next: the tax invoice. The delivery note follows from it when the goods leave {wh}.', { wh: idx.whs.get(so.wh)?.name ?? '' }) : dnNext || flow.lines.some(l => l.toDeliver > 0) ? tf('Next: the delivery note from this order when the goods leave {wh}. The invoice follows for what went out.', { wh: idx.whs.get(so.wh)?.name ?? '' }) : canInvoice ? tx('Next: invoice the service lines.') : '')
        : (pendingDn.length ? tf('Invoice {no} is raised. Send the delivery note when the goods leave {wh}.', { no: pendingDn.map(i => i.no).join(', '), wh: idx.whs.get(so.wh)?.name ?? '' }) : canInvoice && !invs.length ? tx('Next: create the tax invoice from this order. The delivery note follows from the invoice.') : canInvoice ? tx('Part of the order is invoiced. Invoice the rest when ready.') : '')} />}
      aside={<>
        <PartyBlock title="Customer" id={so.customerId} type="customers" />
        <AsideBlock title="Amounts">
          {so.roundOff ? <AsideRow label="Round off">{roundShown(so.roundOff)}</AsideRow> : null}<AsideRow label="Total incl. VAT">{fmtAED(net + soVat + (so.roundOff ?? 0))}</AsideRow>
          {(so.discount || so.lines.some(l => l.disc)) ? <AsideRow label="Discount given">{fmtAED(discountSummary(so.lines, so.discount).lineDisc + discountSummary(so.lines, so.discount).docDisc)}</AsideRow> : null}
          {quoted.ids.length > 0 && <AsideRow label="From quotation"><span>{quoted.ids.map((q, i) => <span key={q}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'quote', id: q })}>{quoted.nos[i]}</button></span>)}</span></AsideRow>}
          {/* UAT 28 Dec: how much of the order is invoiced, and what is left */}
          {prog && <AsideRow label="Invoiced so far"><span data-testid="so-invoiced-pct">{Math.round(prog.billedShare * 100)}%</span></AsideRow>}
          {prog && <AsideRow label="Left to invoice (before VAT)"><span data-testid="so-left-to-invoice">{fmtAED(prog.toBill)}</span></AsideRow>}
          {/* UAT retest (5b): one row for the order's invoices, each listed once */}
          {invs.length > 0 && <AsideRow label={invs.length > 1 ? 'Invoices' : 'Invoice'}><span data-testid="so-amounts-invoices">{invs.map((inv, i) => <span key={inv.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'invoice', id: inv.id })}>{inv.no}</button></span>)}</span></AsideRow>}
          {invs.length > 0 && <AsideRow label="Balance due">{fmtAED(bal)}</AsideRow>}
        </AsideBlock>
      {docPictures(idx, so.lines)}</>} subtitle={<><ProfileLink type="customers" id={so.customerId} /></>}
      // UAT 11 Dec: at most three steps in view; the delivery and invoice steps stay in view, the rest go under More
      footer={<SOFootActions so={so} first={[
        // 20 Dec (client): a saved order is a draft; Submit confirms it (stock held, credit check), through the approval flow where one applies
        server && so.status === 'Draft' && !!flow?.actions.includes('confirm') && !stopped && !so.proc?.actions.includes('submit_approval') && <Btn key="submit" perm={['sales', 'create']} variant="primary" icon={<Send size={16} />} data-testid="so-submit"
          disabled={busy || (!!riskAsk && riskAsk.reason.trim().length < 3)} onClick={submitSo}>Submit</Btn>,
        ...(dnOk ? pendingDn.filter(i => !waitingDrafts.some(d => d.docType === 'delivery' && d.sourceIds?.includes(i.id))).map(i => <Btn key={i.id} perm={pp(['sales', 'post'])} variant="primary" icon={<Truck size={16} />} disabled={busy} data-testid={`so-send-dn-${i.no}`} onClick={() => sendDn(i.id)}>{tf('Send delivery note for {no}', { no: i.no })}</Btn>) : []),
        flow && dnNext && dnOk && !partOn && <Btn key="dn" variant={primary === 'deliver' ? 'primary' : undefined} icon={<Truck size={16} />} disabled={busy} data-testid="so-send-dn" onClick={() => sendOrderDn()}>{dels.length ? 'Deliver the rest' : 'Create delivery note'}</Btn>,
        canInvoice && invInFoot && !partOn && <Btn key="inv" perm={pp(['sales', 'post'])} variant={primary === 'invoice' ? 'primary' : undefined} icon={<FileText size={16} />} disabled={busy} data-testid="so-invoice" onClick={() => raise()}>{flow ? (toInvoiceDelivered && !ahead ? 'Invoice delivered goods' : 'Create invoice') : invs.length ? 'Invoice the rest' : 'Create invoice'}</Btn>,
        canDeliver && !partOn && <Btn key="del" perm={pp(['sales', 'post'])} variant={primary === 'together' ? 'primary' : undefined} icon={<Truck size={16} />} disabled={busy} data-testid="so-deliver" onClick={() => deliver()}>{dels.length ? 'Deliver and invoice the rest' : 'Deliver and invoice together'}</Btn>,
        // UAT 11 Dec (one screen per task): Finance receives what is due on the order's invoices from the order itself; a valid next step, so it stays in view
        canTakePay && <Btn key="receive" perm={['finance', 'post']} variant={otherNext ? undefined : 'primary'} icon={<Banknote size={16} />} disabled={busy} data-testid="so-receive"
          onClick={() => openDrawer({ kind: 'receipt-new', customerId: so.customerId, invoiceIds: owed.due.map(i => i.id) })}>{`${tx('Receive payment')} · ${fmtAED(owed.total)}`}</Btn>,
        depositNow && <Btn key="deposit" perm={['finance', 'post']} icon={<Banknote size={16} />} disabled={busy} data-testid="so-deposit" onClick={() => openDrawer({ kind: 'order-advance', side: 'so', id: so.id, keep: true })}>Collect deposit</Btn>,
      ]} rest={[
        /* 10 Dec: a confirmed order can still be changed (items added, changed or removed) until something goes out or is invoiced */
        flow && (toInvoiceDelivered || ahead) && canInvoice && !invEdit && <Btn key="inv-edit" icon={<FileText size={16} />} disabled={busy} data-testid="so-invoice-edit" onClick={() => setInvEdit(true)}>Invoice with changes</Btn>,
        invs.length === 1 && !canInvoice && <Btn key="open-inv" icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'invoice', id: invs[0].id })} data-testid="so-open-invoice">{tf('Open invoice {no}', { no: invs[0].no })}</Btn>,
      ]} after={[
        // UAT retest (3a): offered only while something on the order is still to be invoiced
        proformaOffered({ cancelled: so.status === 'Cancelled', undelivered: out.length, flow, leftToInvoice: toInv.reduce((s, l) => s + l.qty, 0) }) && <Btn key="pf" icon={<Printer size={16} />} onClick={proforma} data-testid="so-proforma">Proforma invoice</Btn>,
      ]} />}>
      <WorkflowBar doctype="so" id={so.id} />
      {!draft && <DraftsFrom rows={waitingDrafts} />}
      {dnOf && <InvoiceDnReview invId={dnOf} onClose={() => setDnOf('')} />}
      {dnForm}
      {server && riskAsk && so.status === 'Draft' && <div className="banner warn" data-testid="so-submit-risk">{riskAsk.why}
        <label className="field" style={{ marginTop: 8 }}><span className="field-label">{tx('Reason to sell on credit anyway (kept in the audit trail)')}</span>
          <input value={riskAsk.reason} onChange={e => setRiskAsk({ ...riskAsk, reason: e.target.value })} placeholder={tAttr('e.g. Advance cheque received; MD approved')} data-testid="so-submit-risk-reason" /></label></div>}
      {server && procDraft && <ProcessBox docType="sales_order" id={so.id} no={so.no} proc={so.proc} next={so.proc?.actions.includes('confirm') ? { label: 'Confirm sales order', run: () => confirmSOOnServer(so.id), done: `Sales order ${so.no} confirmed. Stock is reserved until delivery.` } : undefined} />}
      <FxLine fx={so.fx} total={round2(net + soVat + (so.roundOff ?? 0))} what="sales order" />
      <VarianceNote testid="so-variance" title={tf('This order differs from quotation {no}', { no: quoted.nos.join(', ') })} list={changes} was={linesNet(quoted.lines)} now={net} />
      {invEdit && flow && <SOInvoiceEdit soId={so.id} draft={draft} start={df.inv} onDone={() => draft ? toDraft() : setInvEdit(false)} />}
      {stopped && <FrozenBanner id={so.customerId} />}
      {hold && <div className="banner warn" data-testid="so-hold"><b>{tx('On credit hold.')}</b> {tx('This order takes the customer over their credit limit. The Owner or Finance Manager can release it below; until then it cannot be delivered.')}</div>}
      {hold && !server && <ApprovalBox approvalId={so.approvalId} />}
      {hold && server && !stopped && (can('finance', 'post') ? <div className="inline-form" data-testid="so-release-box">
        <input value={relReason} onChange={e => setRelReason(e.target.value)} placeholder={tx('Why release it, e.g. cheque received, owner approved')} aria-label={tx('Reason to release the credit hold')} data-testid="so-release-reason" style={{ minWidth: 320 }} />
        <Btn variant="primary" disabled={relReason.trim().length < 5} onClick={() => void serverAct(() => releaseCreditHoldOnServer(so.id, relReason), `Credit hold released on ${so.no}. Stock is reserved until delivery.`).then(r => { if (r) setRelReason('') })} data-testid="so-release">Release credit hold</Btn>
      </div> : <p className="small muted" data-testid="so-hold-wait">{tx('Waiting for Finance or the Owner to release it.')}</p>)}
      <Section title="Lines" className="doc-lines">
        <table data-qcols="4 5 6 7" className="dt dt-stack" data-testid="so-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Ordered')}</th><th className="num">{tx('Delivered')}</th><th className="num" title={tx('Ordered, less what has gone out')}>{tx('To deliver')}</th><th className="num">{tx('Invoiced')}</th>{hasDisc && <th className="num">{tx('List price')}</th>}{hasDisc && <th className="num">{tx('Disc %')}</th>}<th className="num">{tx(hasDisc ? 'Net price' : 'Unit price')}</th><th className="num">{tx('Line total')}</th>{taxShown && <th>{tx('Tax code')}</th>}<th className="num">{tx('Amount incl. VAT')}</th>{seesMargin && <th className="num" title={tx('After every discount, against the item\'s current average cost. Seen by Owner, Finance and Branch Manager only.')}>{tx('Margin %')}</th>}{partOk && <th className="num qty-col">{tx('This time')}</th>}</tr></thead>
          <tbody>{so.lines.map(l => { const left = flow ? l.qty - (fl(l.sku)?.delivered ?? 0) : l.qty - shipped(l.sku); return <tr key={l.sku}><td className="line-item"><ItemLink sku={l.sku} /> <span className="muted">{idx.items.get(l.sku)?.name}</span>{!l.uom && !l.mix && compoundHint(idx.items.get(l.sku), l.qty) && <div className="muted small">= {compoundHint(idx.items.get(l.sku), l.qty)}</div>}{(() => { const a = boLines.find(x => x.sku === l.sku); if (!a) return null; const ol = boOutlook?.[l.sku]; return <div className="so-line-badges" data-testid={`so-line-badges-${l.sku}`}><Badge tone="amber"><span data-testid={`so-backordered-${l.sku}`}>{tx('Backordered')} {fmtQty(a.backOrdered)}</span></Badge>{ol && ol.coming > 0 && <> <Badge tone="blue"><span data-testid={`so-onorder-${l.sku}`}>{tx('On order')} {fmtQty(ol.coming)}{ol.firstExpected ? ` · ${fmtDate(ol.firstExpected)}` : ''}</span></Badge></>}</div> })()}</td><ItemCols sku={l.sku} desc={l.desc} /><td className="num"><QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /><BatchSaid sku={l.sku} batches={l.batches} testid={`so-batch-${l.sku}`} /></td><td className="num so-delivered">{deliversGoods(fl(l.sku)?.kind, idx.items.get(l.sku)?.kind) ? fmtQty(l.qty - left) : <span className="muted" title={tx('Not delivered on a delivery note: a service or non-stock item')} data-testid={`so-delivered-na-${l.sku}`}>{tx('Not applicable')}</span>}</td><td className="num" data-testid={`so-to-deliver-${l.sku}`}>{deliversGoods(fl(l.sku)?.kind, idx.items.get(l.sku)?.kind) ? (() => { const onInv = fl(l.sku)?.onInvoice ?? 0, toGo = Math.max(0, flow ? (fl(l.sku)?.toDeliver ?? left) + onInv : left); return toGo > 0.0001 ? <><b>{fmtQty(toGo)}</b>{onInv > 0 && onInv < toGo && <div className="small muted">{tf('{n} already invoiced', { n: fmtQty(onInv) })}</div>}</> : fmtQty(0) })() : <span className="muted">-</span>}</td><td className="num">{fmtQty(l.qty - leftToInv(l.sku))}</td>{hasDisc && <td className="num">{fmtAED(l.list ?? l.price)}</td>}{hasDisc && <td className="num">{l.disc ? `${l.disc}%` : ''}</td>}<td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td>{taxShown && <td data-testid={`so-tax-${l.sku}`}>{taxNameOf(viewCodes, l.tax)}</td>}<td className="num" data-testid={`so-incl-${l.sku}`}>{fmtAED(l.lineVat != null && l.lineNet != null ? round2(l.lineNet + l.lineVat) : lineInclVat(l.qty * l.price, rateOf(taxCodes, l.tax)))}</td>
            {seesMargin && <td className="num" data-testid={`so-margin-${l.sku}`}>{costs ? <MarginShown m={lineMargin({ sku: l.sku, qty: l.qty, net: l.lineNet ?? l.qty * l.price }, costs)} /> : <span className="muted">…</span>}</td>}
            {partOk && <td className="num qty-col"><input type="number" min={0} max={partMax(l.sku)} disabled={!partMax(l.sku)} value={part[l.sku] ?? ''} placeholder={String(partMax(l.sku))} className="qty-now" onChange={e => setPart({ ...part, [l.sku]: e.target.value })} aria-label={tf('Deliver now {sku}', { sku: l.sku })} data-testid={`so-part-${l.sku}`} /></td>}</tr> })}</tbody></table>
        <div className="totals">{hasDisc && <><span>{tx('Gross')} {fmtAED(ds.gross)}</span>{ds.lineDisc > 0 && <span>{tx('Line discounts')} −{fmtAED(ds.lineDisc)}</span>}{ds.docDisc > 0.004 && <span data-testid="so-view-discount">{tx('Total discount')} −{fmtAED(ds.docDisc)}</span>}</>}<span>{tx('Net')} {fmtAED(net)}</span><span data-testid="so-view-vat">{ownTax ? tx('VAT') : tx(VAT_LABEL)} {fmtAED(soVat)}</span><RoundOffShown value={so.roundOff} testid="so-view-round-off" /><b data-testid="so-view-total">{tx('Total')} {fmtAED(net + soVat + (so.roundOff ?? 0))}</b>{seesMargin && costs && <OrderMarginShown m={orderMargin(so.lines.map(l => ({ sku: l.sku, qty: l.qty, net: l.lineNet ?? l.qty * l.price })), costs)} testid="so-order-margin" />}</div>
        {flow && partOk && <p className="muted small" data-testid="so-part-hint">{tx(so.saleOrder && (ahead || canDeliver) ? 'Only part of the order this time? Enter the quantities, then use the button for this step.' : dnNext && dnOk ? 'Only part of the order this time? Enter the quantities, then send them on a delivery note. Invoice what went out after.' : 'Only part this time? Enter the quantities to invoice: up to what was delivered and not yet invoiced (services: what is left).')}</p>}
        {flow && partOk && partOn && <div className="inline-form">
          {dnNext && dnOk && <Btn variant="primary" disabled={busy || !partLines().some(x => (fl(x.sku)?.toDeliver ?? 0) > 0)} data-testid="so-dn-part" onClick={() => sendOrderDn(partLines())}>Deliver these quantities</Btn>}
          {canInvoice && <Btn disabled={busy || !Object.values(part).some(v => Number(v) > 0)} data-testid="so-invoice-part" onClick={() => raise(partLines())}>Invoice these quantities</Btn>}
          {canDeliver && <Btn disabled={busy || !Object.values(part).some(v => Number(v) > 0)} data-testid="so-deliver-part" onClick={() => deliver(partLines())}>Deliver and invoice these</Btn>}</div>}
        {!flow && canInvoice && <div className="inline-form"><span className="muted small" data-testid="so-part-hint">{tx(canDeliver ? 'Only part of the order this time? Enter the quantities, then invoice them (delivery note follows) or deliver and invoice them together.' : 'Only part of the order this time? Enter the quantities, then invoice them. The warehouse sends the delivery note.')}</span>
          {partOn && <>
          <Btn perm={pp(['sales', 'post'])} disabled={busy || !Object.values(part).some(v => Number(v) > 0)} data-testid="so-invoice-part" onClick={() => { if (raise(Object.entries(part).map(([sku, v]) => ({ sku, qty: Number(v) || 0 })).filter(x => x.qty > 0))) setPart({}) }}>Invoice these quantities</Btn>
          {canDeliver && <Btn perm={pp(['sales', 'post'])} disabled={busy || !Object.values(part).some(v => Number(v) > 0)} data-testid="so-deliver-part" onClick={() => { if (deliver(Object.entries(part).map(([sku, v]) => ({ sku, qty: Number(v) || 0 })).filter(x => x.qty > 0))) setPart({}) }}>Deliver these quantities</Btn>}</>}</div>}
        {!dels.length && !hold && !procDraft && <p className="muted small">{tx('Confirmed orders reserve stock, reducing available quantity until delivery.')}</p>}
      </Section>
      <OrderAdvancesSection side="so" id={so.id} />
      <SOBackOrderPanel so={so} />
      {server && <SOSources so={so} />}
      <SOSupplierQuotes so={so} />
      {dels.length > 0 && <Section title={tf('Deliveries ({n})', { n: dels.length })}>
        <table className="dt dt-stack" data-testid="so-deliveries"><thead><tr><th>{tx('Delivery note')}</th><th>{tx('Date')}</th><th>{tx('Items')}</th><th>{tx('Invoice')}</th><th /></tr></thead>
          <tbody>{dels.map(x => { const inv = idx.data.invoices.find(i => i.id === x.invoiceId); return <tr key={x.event.id}><td>{x.event.no}</td><td>{fmtDate(x.event.date)}</td><td>{x.event.lines.map(l => `${l.sku} × ${l.qty}`).join(', ')}</td>
            <td>{inv && <button className="link" onClick={() => openDrawer({ kind: 'invoice', id: inv.id })}>{inv.no}</button>}</td>
            <td><button className="link small" onClick={() => printDocument(idx.data, { kind: 'delivery-note', no: x.event.no, date: x.event.date, customerId: so.customerId, lines: lineDescs(x.event.lines, so.lines), meta: [['Sales order', so.no], ['From', idx.whs.get(so.wh)?.name ?? '']] })}>{tx('Preview / PDF')}</button></td></tr> })}</tbody></table>
      </Section>}
      <CustomFieldsSection doctype="so" id={so.id} perm={['sales', 'create']} />
      <Attachments docType="sales_order" docId={so.id} canAdd={can('sales', 'create')} />
      {/* BRD v1.3, BR-79: the signed delivery note and other papers, on each delivery note of the order */}
      {server && <DeliveryNoteDocs notes={dels.map(x => ({ id: x.event.id, no: x.event.no }))} />}
      <RelatedDocs type="so" id={so.id} />
      <DocNotes kind="sales_order" id={so.id} />
      <RecordDetails><Section title={productWording('Finance posting (illustrative)')}>{(() => {
        // UAT 11 Dec (5c): the order posts nothing itself; its delivery notes, invoices and the receipts against them do
        const docs = chainPostingDocs({ deliveries: dels.map(x => ({ id: x.event.id, no: x.event.no })), invoices: invs, payments: idx.data.payments.filter(x => x.kind === 'receipt') }).map(linkOpen)
        return <LinkedPostings ownId={so.id} docs={docs} what="sales order" none="Nothing posts for a sales order itself: its delivery notes and invoices post when they are made." />
      })()}</Section>
<History docId={so.id} kind="sales_order" /></RecordDetails>
    </Drawer>
  )
}

/* =================== INVOICE / OPENING =================== */
/** 27 Dec: an invoice with an item sold by batch opens the review first, where the batch is chosen; any other goes straight to its draft. */
const pickedAtDelivery = (idx: ReturnType<typeof useApp>['idx'], invId: string) => { const inv = idx.data.invoices.find(i => i.id === invId); return !!inv && invoiceLines(idx.data, inv).some(l => takesBatch(idx.data, idx.items.get(l.sku))) }
/** The review of an invoice's delivery note: its lines still to go out, with the quantity and the batch of each. */
function InvoiceDnReview({ invId, draft, onClose }: { invId: string; draft?: DraftEdit; onClose: () => void }) {
  const { idx, serverAct, openDrawer, amending } = useApp()
  const { detail } = useInvoiceDetail(invId)
  const inv = idx.data.invoices.find(i => i.id === invId)
  // Edit on it fills the screen, as on every other delivery (27 Dec)
  if (!detail || !inv) return draft ? <Drawer wide title={draftTitle(draft, 'delivery note', '')}><p className="muted" aria-busy="true">{tx('Loading…')}</p></Drawer> : null
  const lines = invoiceLines(idx.data, inv)
  return <ReviewPost page={!!draft} kind="delivery" title={draftTitle(draft, 'delivery note', tf('Review delivery note for {no}', { no: inv.no }))} intro={tf('Filled from {no}: change any quantity (less for a part delivery).', { no: inv.no })} initial={(draft?.form as { review?: ReviewResult } | undefined)?.review} store={detail.wh}
    lines={detail.lines.filter(l => l.stock && Number(l.toDeliver) > 0).map(l => ({ key: String(l.lineNo), sku: l.sku, desc: lines.find(x => x.sku === l.sku)?.desc, ordered: Number(l.qty), done: Number(l.delivered), left: Number(l.toDeliver), qty: Number(l.toDeliver), price: lines.find(x => x.sku === l.sku)?.price ?? 0, batches: pickOf(l.batchLeft) }))}
    onClose={onClose} onPost={async r => { const x = await sendInvoiceDn(serverAct, idx, inv.id, draft, r, amending); if (x && draft?.amend) { openDrawer({ kind: 'dn', id: x.delivery.id }, true); return false } return !!x }} />
}
/** The delivery note of an invoice whose goods follow, from the invoice or its order: kept as a draft with its lines named (22 Dec). */
function sendInvoiceDn(serverAct: ReturnType<typeof useApp>['serverAct'], idx: ReturnType<typeof useApp>['idx'], invId: string, draft?: DraftEdit, review?: ReviewResult, amending?: AmendRef) {
  return serverAct(async () => {
    const inv = idx.data.invoices.find(i => i.id === invId), d = await invoiceDetailOnServer(invId, amending)
    const lines = d.lines.filter(l => l.stock && Number(l.toDeliver) > 0).map(l => ({ lineNo: l.lineNo, sku: l.sku, qty: review ? review.qty[String(l.lineNo)] ?? 0 : Number(l.toDeliver), batches: review ? review.batches?.[String(l.lineNo)] : pickOf(l.batchLeft) })).filter(l => l.qty > 0)
    return asDraft({ docType: 'delivery', form: { from: 'invoice', fromId: invId, review, shown: lines }, edit: draft, over: !draft,
      summary: { party: idx.customers.get(inv?.customerId ?? '')?.name ?? '', amount: null, date: today(), text: [d.docNo, lines.map(l => `${l.qty} × ${l.sku}`).join(', ')].join(' · ') } }, () => deliverInvoiceOnServer(invId, today(), lines))
  }, r => `Delivery note ${r.delivery.docNo} created. Stock issued from the warehouse.`)
}
export function InvoiceView({ id, draft }: { id: string; draft?: DraftEdit }) {
  const { idx, act, openDrawer, closeDrawer, user, can, navigate, server, serverAct, screenOpen } = useApp()
  const inv = idx.data.invoices.find(i => i.id === id)
  const nav = useDocNav('Invoice', idx.data.invoices, id, 'invoice')
  const [amt, setAmt] = useState('')
  // server mode (9 Dec): the invoice's own delivery notes and the customer's delivery receipts, read fresh from the server
  const { detail, put: putDetail } = useInvoiceDetail(server && (inv?.soId || draft) ? id : null)
  // an invoice without an order is read only for its cost centre: nothing else on it changes
  const { detail: alone } = useInvoiceDetail(server && inv && !inv.soId && !inv.opening && !draft ? id : null), ccOf = detail ?? alone
  // 22 Dec: its delivery note and payment buttons save drafts; one that waits is shown in place of its button
  const waits = useDraftsFrom(id, draft?.id)
  const [drcOpen, setDrcOpen] = useState(false)
  const [dnOpen, setDnOpen] = useState(false)
  // UAT check 11 Dec: the payment form opens from the one Receive payment button, so the step shows once
  const [payOpen, setPayOpen] = useState(false)
  useEffect(() => { if (!payOpen) return; const el = document.getElementById(`inv-pay-${id}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector<HTMLInputElement>('input[type=number]')?.focus({ preventScroll: true }) }, [payOpen, id])
  if (!inv) return <Drawer title="Invoice not found"><p>This invoice no longer exists.</p></Drawer>
  const bal = invoiceBalance(inv)
  const late = Math.max(0, Math.round((Date.parse(today()) - Date.parse(inv.dueDate)) / 86400000))
  const lines = invoiceLines(idx.data, inv)
  // UAT 14 Dec: the unit each line was entered in: the invoice line's own (server), else its order line's (as before)
  const unitShown = (l: { sku: string; uom?: string; mix?: boolean }) => { const ol = so?.lines.find(x => x.sku === l.sku); return l.mix || l.uom ? { uom: l.uom, mix: l.mix } : { uom: ol?.uom, mix: ol?.mix } }
  const returns = (idx.data.salesReturns ?? []).filter(r => r.invoiceId === inv.id)
  // server mode: any delivered invoice can take a return (a direct invoice has no sales order there)
  const canReturn = returnableOnInvoice(idx.data, inv.id).some(l => l.left > 0) && (server || !!inv.soId) && !awaitingDelivery(inv)
    && screenOpen('sales', 'returns') // a role given screens one by one (16 Dec) sees only steps it may take
  const so = idx.data.salesOrders.find(s => s.id === inv.soId)
  const invDisc = (lines as ({ price: number } & import('../lib/types').LineDisc)[]).some(l => l.disc || (l.list != null && l.list !== l.price))
  const waiting = awaitingDelivery(inv)
  const sendDn = () => server ? pickedAtDelivery(idx, inv.id) ? setDnOpen(true) : void sendInvoiceDn(serverAct, idx, inv.id) : act(d => { const dl = deliverInvoice(d, inv.id); audit(d, user.id, inv.id, inv.no, 'Delivered', dl.event.no); if (so) audit(d, user.id, so.id, so.no, 'Delivery note sent', `${dl.event.no} for ${inv.no}`) }, () => 'Delivery note created. Stock issued from the warehouse.')
  const dlEvent = so ? deliveriesOf(so).find(x => x.invoiceId === inv.id)?.event : undefined
  const printDn = () => { if (so && dlEvent) printDocument(idx.data, { kind: 'delivery-note', no: dlEvent.no, date: dlEvent.date, customerId: so.customerId, lines: lineDescs(dlEvent.lines, so.lines), meta: [['Sales order', so.no], ['Tax invoice', inv.no], ['From', idx.whs.get(so.wh)?.name ?? '']] }) }
  const journey = !!so && !inv.posShiftId

  // UX review 11 Dec, problem 7: Receive payment sits in the footer with the other next steps and takes you to the payment form
  const canPay = !waits.some(d => d.docType === 'receipt') && bal > 0 && !inv.fx && (!server || can('finance', 'post')) && screenOpen('finance', 'receipts')
  // UAT 11 Dec: the amount starts at the balance due
  const toPay = () => { setPayOpen(true); setAmt(bal.toFixed(2)) }
  // Round 2: one next step for the stepper's "Next:" line and the footer's primary button, so the two never disagree
  const receiptDue = receiptStillDue(detail)
  const payHold = heldForPayment(inv)
  const next = invoiceNextStep({ awaitingDelivery: waiting, canPay, receiptDue, payHold })
  const print = () => printDocument(idx.data, { kind: 'tax-invoice', no: inv.no, date: inv.date, customerId: inv.customerId, lines: inv.serviceLines ? inv.serviceLines.map(l => ({ sku: l.description, qty: l.qty, price: l.price })) : lines.map(l => ({ ...l, ...unitShown(l) })), roundOff: inv.roundOff, meta: [...(inv.fx ? [[`Total in ${inv.fx.currency}`, `${fmtFx(Math.round(inv.total / inv.fx.rate * 100) / 100, inv.fx.currency)} at ${inv.fx.rate}`] as [string, string]] : []), ['Due date', fmtDate(inv.dueDate)], ['Sales order', so?.no ?? ''], ...(so?.customerRef ? [['Customer LPO no.', so.customerRef] as [string, string]] : []), ['Delivery note', inv.deliveryNo ?? so?.delivery?.no ?? ''], ['Supply from', idx.branches.get(inv.branchId)?.name ?? ''], ...(inv.salesmanId ? [['Salesman', salesmanName(idx.data, inv.salesmanId)] as [string, string]] : [])], note: `Payment terms: ${idx.customers.get(inv.customerId)?.creditDays ?? 30} days. Please quote ${inv.no} with your payment.${inv.zeroRated ? ' Zero-rated export: goods exported outside the UAE.' : ''}`, rate: inv.zeroRated ? 0 : undefined })
  // Edit on this invoice's delivery note: its own form on the whole screen
  if (draft) return <InvoiceDnReview invId={inv.id} draft={draft} onClose={() => draft.amend ? closeDrawer() : openDrawer({ kind: 'posting-draft', id: draft.id }, true)} />
  return (
    <Drawer wide nav={nav} top={<Btn icon={<Eye size={16} />} onClick={print} data-testid="inv-print">Preview / PDF</Btn>} del={inv.opening ? undefined : { type: 'sales_invoice', id: inv.id,
      // UX review 11 Dec, problem 6: a posted invoice is reversed, not deleted, so point to the credit note instead of a greyed Delete
      instead: canReturn && (server ? can('finance', 'create') : can('sales', 'post'))
        ? <>{tx('Posted invoices are reversed, not deleted.')} <button className="link" onClick={() => openDrawer({ kind: 'srn-new', invoiceId: inv.id })} data-testid="inv-reverse">{tx('Reverse with credit note')}</button></>
        : undefined }} title={<>{inv.no} <StatusBadge status={invoiceStatus(inv)} /></>}
      // UAT 11 Dec: one stepper, the same five steps as the quotation and the sales order (Quotation, Order, Delivery, Invoice, Payment)
      head={<SalesChain here="invoice" facts={[['Branch', idx.branches.get(inv.branchId)?.name], ['Invoice date', fmtDate(inv.date)], ['Due date', `${fmtDate(inv.dueDate)}${late && bal > 0 ? ` (${tf('{n} days overdue', { n: late })})` : ''}`], ['Net', fmtAED(inv.net)], [VAT_LABEL, fmtAED(inv.vat)], ...(inv.roundOff ? [['Round off', <span key="r" data-testid="inv-round-off">{roundShown(inv.roundOff)}</span>] as [string, React.ReactNode]] : []), ['Total incl. VAT', fmtAED(inv.total)], ['Paid', fmtAED(inv.paid)],
        ...(inv.credits ? [['Credit notes', fmtAED(inv.credits)] as [string, React.ReactNode]] : []), [bal < 0 ? 'Credit due to customer' : 'Balance due', <b key="b" data-testid="inv-balance">{fmtAED(Math.abs(bal))}</b>]]} invoiceId={inv.id} testid={journey ? 'inv-journey' : 'inv-steps'} hintTestid="inv-journey-hint"
        invoiceDelivery={detail ? { deliveries: detail.deliveries.map(x => x.docNo), toDeliver: detail.lines.some(l => Number(l.toDeliver) > 0), receipts: detail.receipts.map(x => x.docNo), toReceive: detail.lines.some(l => Number(l.toReceive) > 0), receiptNext: next === 'receipt', receiptDue } : undefined}
        hint={payHold ? <span data-testid="inv-pay-first">{tf('The goods go out once this invoice is paid: {amt} is still to pay.', { amt: fmtAED(bal) })}</span> : !journey || !so ? undefined : waiting ? tf('Goods have not left {wh} yet. Create the delivery note when they go out; stock is reserved for this order until then.', { wh: idx.whs.get(so.wh)?.name ?? '' }) : next === 'receipt' ? tx('Next: record what the customer signed for. Part of it is fine; the rest stays open until it is signed for or credited.') : ''} />}
      aside={<><PartyBlock title="Customer" id={inv.customerId} type="customers" />
        {!inv.posShiftId && !inv.interco && <AsideBlock title="Salesman">
          {!server && can('sales', 'post') ? <select value={inv.salesmanId ?? ''} onChange={e => act(d => retagInvoice(d, inv.id, e.target.value || undefined, user.id), 'Salesman changed on the invoice.')} aria-label={tx('Salesman')} data-testid="inv-salesman"><option value="">{tx('Not tagged')}</option>{salesmenOf(idx.data).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            : <span data-testid="inv-salesman-view">{salesmanName(idx.data, inv.salesmanId) || tx('Not tagged')}</span>}
          <p className="muted small">{tx('Credits the sale in Salesman Reports.')}</p>
        </AsideBlock>}
        {server && ccOf && <AsideBlock title="Cost centre"><CostCentreShown cc={ccOf.costCentre} items={ccOf.lines.map(l => ({ sku: l.sku, qty: Number(l.qty), ...(l.costCentre ? { cc: l.costCentre } : {}) }))} testid="inv-cc-view" /></AsideBlock>}
        {inv.saleType === 'cash' && <AsideBlock title="Sale type"><span data-testid="inv-sale-type-view"><b>{tx('Cash sale')}</b>, {tf('due {date}', { date: fmtDate(inv.dueDate) })}</span><p className="muted small">{tx('Followed up on Sales › Cash Sales Collection until the money is in.')}</p></AsideBlock>}{docPictures(idx, lines)}</>} subtitle={<><ProfileLink type="customers" id={inv.customerId} /></>}
      footer={<Actions>
        {waiting && !payHold && !waits.some(d => d.docType === 'delivery') && <Btn perm={['sales', 'post']} variant={next === 'deliver' ? 'primary' : undefined} icon={<Truck size={16} />} onClick={sendDn} data-testid="inv-deliver">Create delivery note</Btn>}
        {canPay && !payOpen && <Btn perm={['finance', 'post']} variant={next === 'pay' ? 'primary' : undefined} icon={<Banknote size={16} />} onClick={toPay} data-testid="inv-receive">Receive payment</Btn>}
        {/* Round 2: the one Record delivery receipt button (the Delivery receipt card no longer repeats it), while something waits to be signed for */}
        {receiptDue && !drcOpen && <Btn variant={next === 'receipt' ? 'primary' : undefined} icon={<PackageCheck size={16} />} onClick={() => setDrcOpen(true)} data-testid="inv-drc">Record delivery receipt</Btn>}
        {!inv.opening && <WhatsAppButton perm={['sales', 'view']} testid="inv-wa" draft={() => draftForInvoice(idx.data, inv.id)} pdf={() => printedHtml(print)} />}
        {/* 21 Dec (stationery checklist 8.8): Email with the invoice PDF; sent from PROfixs once the company's mail account is set up */}
        {!inv.opening && <EmailButton perm={['sales', 'view']} testid="inv-email" vars={() => { const c = idx.customers.get(inv.customerId); return { party: c?.name ?? '', contact: c?.contact ?? '', docNo: inv.no, date: fmtDate(inv.date), amount: fmtAED(inv.total), dueDate: fmtDate(inv.dueDate), company: idx.data.company.name, user: user.name } }} pdf={() => printedHtml(print)} doc={server ? { type: 'invoice', id: inv.id } : undefined}
          draft={() => { const c = idx.data.customers.find(x => x.id === inv.customerId); return { to: c?.email ?? '', subject: `Tax invoice ${inv.no}`, attachment: `${docFile(idx.data.company, { no: inv.no, party: c?.name, type: 'Tax Invoice', date: inv.date })}.pdf`,
            body: `Dear ${c?.contact || c?.name || 'customer'},\n\nPlease find attached our tax invoice ${inv.no} dated ${fmtDate(inv.date)} for ${fmtAED(inv.total)}, due on ${fmtDate(inv.dueDate)}.\n\nKind regards,\n${user.name}\n${idx.data.company.name}` } }} />}
        {inv.deliverLater && dlEvent && <Btn icon={<Eye size={16} />} onClick={printDn} data-testid="inv-print-dn">Preview delivery note</Btn>}
        {canReturn && (server ? can('finance', 'create') : can('sales', 'post')) && <Btn icon={<Undo2 size={16} />} onClick={() => openDrawer({ kind: 'srn-new', invoiceId: inv.id })} data-testid="inv-return">Return goods</Btn>}
      </Actions>}>
      {!draft && <DraftsFrom rows={waits} />}
      {dnOpen && <InvoiceDnReview invId={inv.id} onClose={() => setDnOpen(false)} />}
      {inv.serviceLines && <Section title="Lines" className="lines-lead">
        <table data-qcols="2" className="dt dt-stack" data-testid="inv-service-lines"><thead><tr><th>{tx('Description')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Rate')}</th><th className="num">{tx('Net')}</th></tr></thead>
          <tbody>{inv.serviceLines.map((l, i) => <tr key={i}><td>{l.description}</td><td className="num">{l.qty}</td><td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td></tr>)}</tbody></table>
        {inv.interco && <p className="small" data-testid="inv-interco">{tf('Inter-company charge {no}: the other company holds the matching bill.', { no: inv.interco })} <button className="link" onClick={() => navigate({ module: 'finance', page: 'group' })}>{tx('Group companies')}</button></p>}
        {inv.projectId && <p className="small"><button className="link" onClick={() => openDrawer({ kind: 'project', id: inv.projectId! })}>{tx('Open the project')}</button></p>}
        {inv.serviceId && <p className="small"><button className="link" onClick={() => openDrawer({ kind: 'service', id: inv.serviceId! })}>{tx('Open the service call')}</button></p>}
      </Section>}
      {/* UAT 28 Dec: a price changed or an item added between the order and its invoice is said too; a part invoiced is not a change */}
      {so && !inv.soIds?.length && <VarianceNote testid="inv-variance" title={tf('This invoice differs from sales order {no}', { no: so.no })} list={invoiceVariance(so.lines, lines)} />}
      {lines.length > 0 && <Section title="Lines" className="lines-lead">
        <table data-qcols="5" className="dt dt-stack" data-testid="inv-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th>{tx('HS code · origin')}</th><th className="num">{tx('Qty')}</th>{invDisc && <th className="num">{tx('List price')}</th>}{invDisc && <th className="num">{tx('Disc %')}</th>}<th className="num">{tx(invDisc ? 'Net price' : 'Unit price')}</th><th className="num">{tx('Net')}</th><th className="num">{tx('Amount incl. VAT')}</th></tr></thead>
          <tbody>{(lines as ({ sku: string; qty: number; price: number } & import('../lib/types').LineDisc & import('../lib/types').LineUnit & { lineNet?: number; lineVat?: number })[]).map(l => <tr key={l.sku}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.desc} /><td className="small muted">{[idx.items.get(l.sku)?.hsCode, idx.items.get(l.sku)?.origin].filter(Boolean).join(' · ')}</td><td className="num"><QtyShown sku={l.sku} qty={l.qty} {...unitShown(l)} /></td>{invDisc && <td className="num">{fmtAED(l.list ?? l.price)}</td>}{invDisc && <td className="num">{l.disc ? `${l.disc}%` : ''}</td>}<td className="num">{fmtAED(l.price)}</td><td className="num">{fmtAED(l.qty * l.price)}</td><td className="num" data-testid={`inv-incl-${l.sku}`}>{fmtAED(l.lineVat != null && l.lineNet != null ? round2(l.lineNet + l.lineVat) : lineInclVat(l.qty * l.price, undefined))}</td></tr>)}</tbody></table>
        {invDisc && (() => { const x = discountSummary(lines as ({ qty: number; price: number } & import('../lib/types').LineDisc)[]); return <div className="totals" data-testid="inv-discounts"><span>{tx('Gross')} {fmtAED(x.gross)}</span>{inv.docDiscount ? <>{x.gross - x.net - inv.docDiscount > 0.004 && <span>{tx('Line discounts')} −{fmtAED(round2(x.gross - x.net - inv.docDiscount))}</span>}<span data-testid="inv-doc-discount">{tx('Total discount')} −{fmtAED(inv.docDiscount)}</span></> : <span>Discount −{fmtAED(round2(x.gross - x.net))}</span>}<span>{tx('Net')} {fmtAED(x.net)}</span></div> })()}
      </Section>}
      {server && <InvoiceSettled inv={inv} bal={bal} />}
      {returns.length > 0 && <Section title="Returns and credit notes">
        <table className="dt dt-stack" data-testid="inv-returns"><tbody>{returns.map(r => <tr key={r.id} className="clickable" onClick={() => openDrawer({ kind: 'srn', id: r.id })}><td className="link">{r.creditNoteNo}</td><td data-stack-label={tx('Date')}>{fmtDate(r.date)}</td><td data-stack-label={tx('Reason')}>{r.reason}</td><td className="num" data-stack-label={tx('Total')}>{fmtAED(r.total)}</td></tr>)}</tbody></table>
      </Section>}
      {detail && <DeliveryReceiptPanel inv={detail} open={drcOpen} setOpen={setDrcOpen} onSaved={putDetail} />}
      {inv.soId && <p><button className="link" onClick={() => openDrawer({ kind: 'so', id: inv.soId! })}>{tx('Open source sales order')}</button>{inv.soIds?.map(id => <span key={id}> · <button className="link" data-testid={`inv-also-so-${id}`} onClick={() => openDrawer({ kind: 'so', id })}>{idx.data.salesOrders.find(s => s.id === id)?.no ?? id}</button></span>)}</p>}
      <ForeignPanel kind="invoice" id={inv.id} />
      <ApplyAdvancePanel kind="invoice" id={inv.id} partyId={inv.customerId} bal={bal} />
      {canPay && payOpen && <div id={`inv-pay-${inv.id}`}><Section title="Record customer payment" actions={<Btn size="sm" variant="ghost" onClick={() => { setPayOpen(false); setAmt('') }} data-testid="inv-pay-cancel">Cancel</Btn>}>
        {server ? <InvoicePayOnServer inv={inv} bal={bal} onDone={() => setPayOpen(false)} />
          : <div className="inline-form pay-form"><input type="number" min={0} step={0.01} value={amt} placeholder={bal.toFixed(2)} onChange={e => setAmt(e.target.value)} aria-label={tx('Payment amount')} />
          <Btn perm={['finance', 'post']} variant="primary" onClick={() => { if (act(d => recordPayment(d, inv.id, Number(amt || bal)), 'Payment recorded. Receivables aging updated.')) { setAmt(''); setPayOpen(false) } }}>Record payment</Btn></div>}
      </Section></div>}
      {bal < 0 && <Section title="Refund the customer">
        <p className="small muted">{tx('The customer paid more than they now owe after the credit note. Pay it back, or keep it against their next invoice.')}</p>
        <div className="inline-form"><input type="number" min={0} step={0.01} value={amt} placeholder={(-bal).toFixed(2)} onChange={e => setAmt(e.target.value)} aria-label={tAttr('Refund amount')} data-testid="refund-amount" />
          <Btn perm={['finance', 'post']} variant="primary" data-testid="refund-save" onClick={() => { if (act(d => refundCustomer(d, inv.id, Number(amt || -bal), undefined, user.id), 'Refund recorded from the bank account.')) setAmt('') }}>Record refund</Btn></div>
      </Section>}
      {!inv.opening && !inv.posShiftId && <EInvoicePanel kind="invoice" docId={inv.id} date={inv.date} />}
      <CustomFieldsSection doctype="invoice" id={inv.id} perm={['sales', 'create']} />
      <Attachments docType="sales_invoice" docId={inv.id} canAdd={can('sales', 'create') || can('finance', 'create')} />
      {/* BR-79: the invoice's own delivery notes (an invoice with goods to follow has no order to show them on) */}
      {server && detail && <DeliveryNoteDocs notes={detail.deliveries.map(x => ({ id: x.id, no: x.docNo }))} />}
      <RelatedDocs type="invoice" id={inv.id} />
      {/* 17 Dec: the invoice shows its own ledger entries too, as every posted document does (16 Dec, 7.1); for a user who may see the ledger */}
      <DocNotes kind="sales_invoice" id={inv.id} />
      {(() => { const ledger = !server || can('finance', 'view'); return <RecordDetails ledger={ledger}>{ledger && <Section title={productWording('Finance posting (illustrative)')}>{server ? <ServerPostings sourceId={inv.id} /> : <Postings sourceId={inv.id} />}</Section>}
        <History docId={inv.id} kind="sales_invoice" /></RecordDetails> })()}
    </Drawer>
  )
}
/** Server mode: one invoice as the server has it (lines delivered and signed for, delivery notes, delivery receipts); read again after every change. */
function useInvoiceDetail(id: string | null) {
  const { idx, amending } = useApp()
  const [d, setD] = useState<SInvDetail | null>(null)
  useEffect(() => {
    if (!id) return
    let live = true
    invoiceDetailOnServer(id, amending).then(r => { if (live) setD(r) }, () => { if (live) setD(null) })
    return () => { live = false }
  }, [id, idx, amending])
  // UAT retest (3b): a step taken on the invoice (the delivery receipt) answers with the invoice as it is now; it is shown at
  // once, so the "record what the customer signed for" step goes without waiting for the screens to reload
  return { detail: id && d?.id === id ? d : null, put: setD }
}

/**
 * The customer's delivery receipt (9 Dec): after the invoice, what reached the customer and who signed for it, line by line,
 * in part if need be. Recorded here, on the invoice, without leaving it. Nothing is posted.
 */
function DeliveryReceiptPanel({ inv, open, setOpen, onSaved }: { inv: SInvDetail; open: boolean; setOpen: (v: boolean) => void; onSaved?: (d: SInvDetail) => void }) {
  const { serverAct, busy } = useApp()
  const stock = inv.lines.filter(l => l.stock)
  const [who, setWho] = useState('')
  const [note, setNote] = useState('')
  const [date, setDate] = useState(today())
  const [qty, setQty] = useState<Record<number, string>>({})
  if (!stock.length) return null
  const q = (l: SInvDetail['lines'][number]) => qty[l.lineNo] ?? String(Number(l.toReceive))
  // UX review 11 Dec, problem 8: Waiting is everything the customer has still to receive and sign for, including goods not delivered yet
  const waitingOf = (l: SInvDetail['lines'][number]) => Math.max(0, Number(l.toDeliver)) + Number(l.toReceive)
  const lines = stock.map(l => ({ lineNo: l.lineNo, qty: Number(q(l)) || 0 })).filter(x => x.qty > 0)
  const over = stock.some(l => (Number(q(l)) || 0) > Number(l.toReceive) + 1e-9)
  const save = () => void serverAct(() => deliveryReceiptOnServer(inv.id, { date, receivedBy: who.trim(), note: note.trim(), lines }),
    r => `Delivery receipt ${r.receipt.docNo} recorded, signed by ${who.trim()}.${r.short.length ? ` Still to be signed for: ${r.short.join(', ')}.` : ' Everything delivered is signed for.'}`)
    .then(r => { if (r) { if (r.lines && r.receipts) onSaved?.(r); setOpen(false); setWho(''); setNote(''); setQty({}) } })
  // Round 2: the step's button is the panel footer's Record delivery receipt (as Receive payment is), so the card does not repeat it
  return <Section title="Delivery receipt">
    <table data-qcols="4 5 6 7 8" className="dt dt-stack" data-testid="drc-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Invoiced')}</th><th className="num">{tx('Delivered')}</th><th className="num">{tx('Signed for')}</th><th className="num" title={tAttr('Still to reach the customer and be signed for')}>{tx('Waiting')}</th>{open && <th className="num">{tx('Signed for now')}</th>}</tr></thead>
      <tbody>{stock.map(l => <tr key={l.lineNo}><td className="nm-cell"><ItemLink sku={l.sku} /> <span className="muted">{l.name}</span></td><ItemCols sku={l.sku} desc={l.description} /><td data-stack-label={tx('Invoiced')} className="num">{fmtQty(Number(l.qty))}</td><td data-stack-label={tx('Delivered')} className="num">{fmtQty(Number(l.delivered) - Number(l.returned))}</td>
        <td data-stack-label={tx('Signed for')} className="num">{fmtQty(Number(l.received))}</td><td data-stack-label={tx('Waiting')} className="num"><div><span data-testid={`drc-wait-${l.sku}`}>{fmtQty(waitingOf(l))}</span>{Number(l.toDeliver) > 0 && <div className="small muted" data-testid={`drc-undelivered-${l.sku}`}>{tf('{n} not delivered yet', { n: fmtQty(Number(l.toDeliver)) })}</div>}</div></td>
        {open && <td data-stack-label={tx('Signed for now')} className="num"><input type="number" min={0} max={Number(l.toReceive)} disabled={!(Number(l.toReceive) > 0)} value={q(l)} onChange={e => setQty({ ...qty, [l.lineNo]: e.target.value })} style={{ width: 76 }} aria-label={`Signed for now ${l.sku}`} data-testid={`drc-qty-${l.sku}`} /></td>}</tr>)}</tbody></table>
    {open && <div className="form-grid" data-testid="drc-form">
      <Field label="Received by" required><input value={who} onChange={e => setWho(e.target.value)} placeholder={tx('Name as on the signed delivery receipt')} data-testid="drc-who" autoFocus /></Field>
      <Field label="Date"><input type="date" value={date} max={today()} min={inv.date} onChange={e => setDate(e.target.value)} data-testid="drc-date" /></Field>
      <Field label="Note" wide><input value={note} onChange={e => setNote(e.target.value)} placeholder={tx('e.g. 2 cartons damaged, left with the driver')} data-testid="drc-note" /></Field>
    </div>}
    {open && <div className="inline-form">
      <Btn variant="primary" disabled={busy || who.trim().length < 2 || !lines.length || over} onClick={save} data-testid="drc-save">Save delivery receipt</Btn>
      <Btn variant="ghost" onClick={() => { setOpen(false); setQty({}) }} data-testid="drc-cancel">Cancel</Btn>
      {over && <span className="neg small">{tx('More than is waiting to be signed for.')}</span>}
    </div>}
    {inv.receipts.length > 0 && <table className="dt dt-stack" data-testid="drc-list"><thead><tr><th>{tGoods('Receipt')}</th><th>{tx('Date')}</th><th>{tx('Signed by')}</th><th>{tx('Items')}</th><th>{tx('Note')}</th></tr></thead>
      <tbody>{inv.receipts.map(r => <tr key={r.id}><td>{r.docNo}</td><td data-stack-label={tx('Date')}>{fmtDate(r.date)}</td><td data-stack-label={tx('Signed by')}>{r.receivedBy}</td><td data-stack-label={tx('Items')}>{r.lines.map(l => `${l.sku} × ${fmtQty(Number(l.qty))}`).join(', ')}</td><td data-stack-label={tx('Note')} className="muted">{r.note}</td></tr>)}</tbody></table>}
    {!inv.actions.includes('delivery_receipt') && !inv.receipts.length && <p className="muted small">{tx('Nothing delivered on this invoice yet.')}</p>}
  </Section>
}

export function OpeningView({ id }: { id: string }) {
  const { idx } = useApp()
  const o = idx.data.openings.find(x => x.id === id)
  const mv = idx.sorted.filter(m => m.docId === id)
  return (
    <Drawer wide title={o ? `${o.no} · Opening stock` : 'Opening stock'} head={o ? <DocFacts items={[['Posted', fmtDate(o.date)], ['Lines', mv.length]]} /> : undefined}>
      <table className="dt dt-stack"><thead><tr><th>{tx('SKU')}</th><th>{tx('Warehouse')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Unit cost')}</th></tr></thead>
        <tbody>{mv.map(m => <tr key={m.id}><td>{m.sku}</td><td data-stack-label={tx('Warehouse')}>{idx.whs.get(m.wh)?.name}</td><td data-stack-label={tx('Qty')} className="num">{fmtQty(m.qty)}</td><td data-stack-label={tx('Unit cost')} className="num">{fmtAED(m.unitCost ?? 0)}</td></tr>)}</tbody></table>
      {/* 17 Dec: opening stock posts to the books too: its ledger entries and system information, as on every document */}
      <RecordDetails><Section title="Finance posting"><Postings sourceId={id} /></Section><History docId={id} /></RecordDetails>
    </Drawer>
  )
}

/** On a purchase line: who to buy the item from, by last price and the supplier's rating (50/50). */
function SupplierPick({ sku, current, onUse }: { sku: string; current: string; onUse: (id: string) => void }) {
  const { idx } = useApp()
  const opts = supplierOptions(idx.data, sku)
  if (!opts.length) return null
  const best = opts[0]
  // BR-49: a flag on the line; who is best, their rating and last price, and Use them, open over the line
  return <LineFlag tone={best.supplierId === current ? 'good' : 'info'} icon={<Award size={12} aria-hidden />} label={best.supplierId === current ? tx('Best supplier') : <>{tx('Best')}: {best.name}</>} testid={`sup-flag-${sku}`}>
    <span className="small" data-testid={`sup-pick-${sku}`}>
      {best.supplierId === current ? <span className="pos">Best supplier for this item: rated {best.grade ?? 'not yet'}, last {fmtAED(best.lastPrice)}</span>
        : <>Best: <b>{best.name}</b> ({best.grade ? `rated ${best.grade}, ` : ''}last {fmtAED(best.lastPrice)} on {fmtDate(best.lastDate)}) <button type="button" className="link small" onClick={() => onUse(best.supplierId)} data-testid={`sup-use-${sku}`}>{tx('Use them')}</button></>}
      {opts.length > 1 && <span className="muted"> · {opts.slice(1, 3).map(o => `${o.name}${o.grade ? ` (${o.grade})` : ''} ${fmtAED(o.lastPrice)}`).join(' · ')}</span>}
    </span>
  </LineFlag>
}

/** On the server: the customer's payment against this invoice, from the invoice itself, into the bank or cash account
 *  chosen. It is a customer receipt like one from Finance › Customer Receipts, allocated to this invoice (UAT review F08). */
function InvoicePayOnServer({ inv, bal, onDone }: { inv: import('../lib/types').Invoice; bal: number; onDone?: () => void }) {
  const { idx, serverAct, busy } = useApp()
  const banks = idx.data.accounts.filter(a => a.bank)
  const [bank, setBank] = useState(banks[0]?.code ?? '')
  // UAT 11 Dec: the amount starts at the balance due; more than that asks first (the rest is the customer's advance)
  const [amt, setAmt] = useState<string | null>(null)
  const shown = amt ?? bal.toFixed(2)
  const [ref, setRef] = useState('')
  const [asAdvance, setAsAdvance] = useState(false)
  const amount = round2(Number(shown || bal))
  const excess = overpaid(amount, bal)
  // 22 Dec (PROfixs save concept): kept as a customer receipt draft, edited in the customer receipt form; Submit records it
  const pay = () => void serverAct(() => asDraft({ docType: 'receipt', form: { cust: inv.customerId, branchId: inv.branchId, bank, date: today(), ref: ref.trim(), ticked: [inv.id], amt: shown, asAdvance, typed: {} },
    summary: { party: idx.customers.get(inv.customerId)?.name ?? '', amount, date: today(), text: [ref.trim(), inv.no].filter(Boolean).join(' · ') }, over: true },
    () => receiptOnServer({ customerId: inv.customerId, date: today(), bankAccount: bank, amount, reference: ref.trim(), allocations: [{ invoiceId: inv.id, amount: Math.min(amount, bal) }] })),
    r => `Receipt ${r.docNo} of ${fmtAED(amount)} recorded against ${inv.no}.${amount > bal + 0.005 ? ` ${fmtAED(round2(amount - bal))} is kept on the customer's account as an advance.` : ''}`).then(r => { if (r) { setAmt(null); setRef(''); setAsAdvance(false); onDone?.() } })
  return <><div className="inline-form pay-form" data-testid="inv-pay">
    <MasterSelect kind="bank" newOnServer noOpen value={bank} onChange={setBank} aria-label={tx('Received into')} testid="inv-pay-bank">{banks.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect>
    <input type="number" min={0} step={0.01} value={shown} placeholder={bal.toFixed(2)} onChange={e => { setAmt(e.target.value); setAsAdvance(false) }} aria-label={tx('Payment amount')} data-testid="inv-pay-amount" />
    <input value={ref} onChange={e => setRef(e.target.value)} placeholder={tx('Reference (cheque no. or transfer ref)')} aria-label={tAttr('Payment reference')} data-testid="inv-pay-ref" />
    <Btn perm={['finance', 'post']} variant="primary" disabled={busy || !bank || !(amount > 0) || (excess > 0 && !asAdvance)} onClick={pay} data-testid="inv-pay-save">Save</Btn>
  </div>
  {excess > 0 && <OverpayBox excess={excess} due={bal} checked={asAdvance} onChange={setAsAdvance} testid="inv-pay" />}</>
}
