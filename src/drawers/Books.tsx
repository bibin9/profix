import { docPictures } from '../components/ItemPicture'
import { useLineUndo } from '../lib/lineUndo'
import { DocNotes } from '../components/DocNotes'
import { LotLines } from '../components/BatchBoxes'
import { Packs } from '../components/Packs'
import { lotGap } from '../lib/lots'
import { ProgressStrip } from './ProgressPanel'
import { DescInput, WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { printReceipt, printView } from '../lib/printDoc'
import { billView, journalView, paymentVoucherView } from '../lib/officePaper'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { t as tx, tf, tAccount, tMemo, tAttr } from '../lib/i18n'
import { draftTitle, keptDate } from '../lib/draftTitle'
import { billedLines } from '../lib/asReversed'
import { billPoints, draftBillFile, fillFromEInvoice, pdfFile, needsValue, type BillFill, type BillFlag, type BillReading } from '../lib/readBill'
import { BillPaper, BillPoints, ReadBillButton } from './ReadBill'
import { PendingForParty } from './CombinePending'
import { tGoods } from '../lib/goodsWords'
import { PartyBalance } from './Docs'
import { PartyDetails } from './PartyDetails'
import { advances } from '../lib/terms'
import { heldOnAccount } from '../lib/deposits'
import { ApplyAdvancePanel, advancesTaken, useBillAdvances } from './Advance'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { api, ApiError, isDraftSaved, submitPostingDraftOnServer, billLinesOnServer, unitIn, type SBillLine, billFromPOOnServer, expenseBillOnServer, itemBillOnServer, journalOnServer, oneJournalOnServer, recurringOnServer, supplierPaymentOnServer, type LandedChargeIn, asDraft, type DraftEdit } from '../lib/server'
import { Attachments, usePendingFiles } from '../components/Attachments'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { Plus, Trash2, Eye } from 'lucide-react'
import { AdjustTotals, RoundOffShown, adjustSum, roundShown, adjustState, useAdjust, type AdjustForm } from '../components/Adjust'
import { costCentres, HO } from '../lib/control'
import { ListSelect } from '../components/ListSelect'
import { CostCentreField, CostCentreShown } from '../components/CostCentreField'
import { ForeignPanel, CurrencyPicker, FxTotal, FxLine, FxAmt, fxPick, pickRate, type FxPick } from './Fx'
import { allowedCurrencies, fmtFx, inBooks } from '../lib/currency'
import { useApp } from '../lib/store'
import { Drawer, Section, StatusBadge, Field, AsideBlock, AsideRow, missingFields, DocFacts } from '../components/ui'
import { Btn, Postings, Actions, AgainstPick, SaveNeeds, LineEditor, QtyShown, lineDesc, type EditLine } from './common'
import { PriceHistoryButton } from '../components/PriceHistory'
import { billBalance, billStatus, waitingReceipts, createBillFromPO, createExpenseBill, paySupplier, unbilledReceipts, billPoIds, addJournal, ACC, balances, journalFor } from '../lib/accounting'
import { bankAfterPayment } from '../lib/docFacts'
import { fundedAccount } from '../lib/moneyfigures'
import type { ManualJournal } from '../lib/types'
import { fmtAED, fmtDate, today, round2, currencyCode, fmtQty, round4 } from '../lib/util'
import { releaseHold } from '../lib/buying'
import { ShieldAlert } from 'lucide-react'
import { History } from '../components/Approvals'
import { PurchaseChain } from './Chain'
import { VAT_RATE } from '../lib/engine'
import { t } from '../lib/i18n'
import { billLinesNet, demoBillLines, type BillLineRow } from '../lib/payDue'
import { CashVatNote, PAY_METHOD_LABEL, PayMethodSelect, useCashVatSettings, type PayMethod } from '../components/CashVat'
import { buyTaxDefault, rateOf, taxChoices, taxLabel, useTaxCodes } from '../lib/taxCodes'
import { FREQUENCIES, nextDate, upcoming, type Frequency } from '../lib/books'
import { aheadOf, canBillAhead } from '../lib/imports'
import { billsFirst } from '../lib/docOrder'
import { TaxCodeSelect } from '../components/TaxCodeSelect'
import { RecordDetails } from '../components/RecordDetails'
import { FxJournalLines } from './JournalLines'
import { planPicks } from '../lib/payPick'

const banks = (accounts: { code: string; name: string; bank?: boolean }[]) => accounts.filter(a => a.bank)

/** Server: the bill's own lines, read again whenever the books reload. */
function useServerBillLines(id: string) {
  const { server, idx } = useApp()
  const [rows, setRows] = useState<SBillLine[] | null>(null)
  useEffect(() => { if (!server) return; let on = true; billLinesOnServer(id).then(r => { if (on) setRows(r) }, () => { if (on) setRows([]) }); return () => { on = false } }, [server, id, idx.data])
  return rows
}

/** UAT 11 Dec: the bill's lines (item or account, quantity, price, net and VAT), as the invoice panel shows its own. */
function BillLines({ rows, net, vat, total, fx, discount, roundOff }: { rows: BillLineRow[] | null; net: number; vat: number; total: number; /** on the whole bill (26 Dec) */ discount?: number; roundOff?: number; fx?: { currency: string; rate: number } }) {
  const { idx } = useApp()
  return <Section title="Lines" className="lines-lead">
    {!rows ? <p className="small muted">{t('Loading…')}</p> : !rows.length ? <p className="small muted" data-testid="bill-lines-none">{t('No lines recorded on this bill.')}</p>
      : <div className="dt-scroll lines-scroll"><table data-qcols="4" className="dt dt-stack" data-testid="bill-lines"><thead><tr><th>{t('Item or account')}</th><ItemHeads /><th className="num">{t('Qty')}</th><th className="num">{t('Unit price')}</th><th className="num">{t('Net')}</th><th className="num">{t('VAT')}</th></tr></thead>
        <tbody>{rows.map(l => <tr key={l.key} data-testid={`bill-line-${l.sku ?? l.account ?? l.key}`}>
          <td>{l.sku ? <><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name ?? (l.label !== l.sku ? l.label : '')}</span></>
            : <b>{l.account ? `${l.account} · ${idx.data.accounts.find(a => a.code === l.account)?.name ?? l.label}` : l.label}</b>}
            {l.note && <div className="muted small">{l.note}</div>}</td>{l.sku ? <ItemCols sku={l.sku} desc={l.desc} /> : <><td className="lc-brand" /><td className="lc-desc" /></>}
          <td className="num"><span>{l.sku && (l.uom || l.mix) ? <QtyShown sku={l.sku} qty={l.qty} uom={l.uom} mix={l.mix} /> : fmtQty(l.qty)}</span><LotLines sku={l.sku ?? ''} batches={l.batches} testid={`bill-lot-${l.sku}`} /></td><td className="num"><FxAmt aed={l.price} fx={fx} testid={`bill-fx-price-${l.key}`} /></td><td className="num"><FxAmt aed={l.net} fx={fx} testid={`bill-fx-net-${l.key}`} /></td><td className="num"><FxAmt aed={l.vat} fx={fx} /></td></tr>)}</tbody></table></div>}
    {rows && rows.length > 0 && <div className="totals" data-testid="bill-lines-total">{discount ? <><span>{t('Before discount')} {fmtAED(net + discount)}</span><span data-testid="bill-view-discount">{t('Total discount')} −{fmtAED(discount)}</span></> : null}<span>{t('Net')} {fmtAED(net)}</span><span>{t('VAT')} {fmtAED(vat)}</span><RoundOffShown value={roundOff} testid="bill-view-round-off" /><b>{t('Total')} {fmtAED(total)}</b>{fx && fx.rate > 0 && <span className="muted" data-testid="bill-lines-fx-total">{fmtFx(round2(total / fx.rate), fx.currency)}</span>}</div>}
  </Section>
}

export function BillView({ id }: { id: string }) {
  const { idx, openDrawer, act, user, busy, can, server, screenOpen } = useApp()
  const [note, setNote] = useState('')
  const serverLines = useServerBillLines(id)
  const b = idx.data.bills.find(x => x.id === id)
  if (!b) return <Drawer title="Bill not found"><p>This bill no longer exists.</p></Drawer>
  const bal = billBalance(b)
  const po = b.poId ? idx.data.pos.find(p => p.id === b.poId) : undefined
  const billPos = billPoIds(b).map(id => idx.data.pos.find(p => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p)
  const pays = idx.data.payments.filter(p => p.allocations.some(a => a.docId === b.id))
  const setOff = advances(idx.data).map(a => ({ a, amount: round2(a.recoveries.filter(r => r.billId === b.id).reduce((t, r) => t + r.amount, 0)) })).filter(x => x.amount > 0.004)
  const lines: BillLineRow[] | null = server ? serverLines && serverLines.map(l => ({ key: String(l.lineNo), sku: l.sku ?? undefined, account: l.account ?? undefined,
        label: l.sku ? l.itemName ?? l.sku : l.chargeType ?? l.accountName ?? l.account ?? '', note: [l.sku ? '' : l.description, l.receiptNo].filter(x => x && x !== l.itemName).join(' · ') || undefined,
        qty: Number(l.qty), price: Number(l.unitPrice), net: Number(l.net), vat: Number(l.vat), ...unitIn(l), ...(l.batches?.length ? { batches: l.batches } : {}) })) : demoBillLines(b, po)
  return (
    <Drawer wide top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, billView(b, lines ?? []))} data-testid="bill-print" disabled={!lines}>{tx('Preview / PDF')}</Btn>} del={{ type: 'purchase_bill', id: b.id }} title={<>{b.no} <StatusBadge status={b.hold ? 'On hold' : billStatus(b, today())} /></>} subtitle={<><ProfileLink type="suppliers" id={b.supplierId} /></>}
      // UAT 11 Dec: the purchase chain's one stepper (Order, Receipt, Bill, Payment), as on the purchase order
      head={<PurchaseChain here="bill" facts={[['Supplier invoice number', b.supplierRef], ['Bill date', fmtDate(b.date)], ['Due date', fmtDate(b.dueDate)], ['Branch', idx.branches.get(b.branchId)?.name ?? ''], ['Description', b.memo || '—'], server && ['Cost centre', <CostCentreShown key="cc" cc={b.costCentre} lines={(serverLines ?? []).map(l => ({ key: l.lineNo, name: l.sku ?? l.accountName ?? l.account ?? '', sub: l.itemName ?? l.description, cc: l.costCentre ?? undefined }))} testid="bill-cc-view" />], ['Total', fmtAED(b.total)], ['Balance', fmtAED(bal)]]} billId={b.id} testid="bill-steps" />}
      aside={<><AsideBlock title="Amounts"><AsideRow label="Net">{fmtAED(b.net)}</AsideRow><AsideRow label="VAT 5%">{fmtAED(b.vat)}</AsideRow>{b.roundOff ? <AsideRow label="Round off">{roundShown(b.roundOff)}</AsideRow> : null}<AsideRow label="Total">{fmtAED(b.total)}</AsideRow><AsideRow label="Paid">{fmtAED(b.paid)}</AsideRow>{b.credits ? <AsideRow label="Debit notes">{fmtAED(b.credits)}</AsideRow> : null}{b.supplierTotal ? <AsideRow label="Supplier's invoice">{fmtAED(b.supplierTotal)}</AsideRow> : null}<AsideRow label="Balance">{fmtAED(bal)}</AsideRow></AsideBlock>{docPictures(idx, lines)}</>}
      footer={bal > 0 && !b.hold && screenOpen('finance', 'supplier-payments') ? <Actions><Btn perm={['finance', 'post']} variant="primary" onClick={() => openDrawer({ kind: 'supplier-pay', supplierId: b.supplierId, billId: b.id })} data-testid="bill-pay">Pay this bill</Btn></Actions> : undefined}>
      {b.hold && <div className="approval-box pending" data-testid="bill-hold"><div className="ab-head"><ShieldAlert size={17} aria-hidden /><b>On hold: three-way match failed</b></div>
        <p className="small">{b.hold}. It cannot be paid until Finance checks the supplier's invoice against the PO and the goods received.</p>
        <div className="ab-actions"><input value={note} onChange={e => setNote(e.target.value)} placeholder={tAttr('Why the difference is acceptable')} aria-label={tAttr('Release note')} data-testid="hold-note" />
          <Btn perm={['finance', 'post']} variant="primary" disabled={busy} onClick={() => act(d => releaseHold(d, b.id, user, note), `${b.no} released for payment.`)} data-testid="hold-release">Release for payment</Btn></div></div>}
      <BillLines net={b.net} vat={b.vat} total={b.total} discount={b.docDiscount} roundOff={b.roundOff} fx={b.fx} rows={lines} />
      {/* 15 Dec: a bill over several orders opens each of them */}
      {po && (billPos.length > 1 ? <p data-testid="bill-orders">{tx('Covers')} {billPos.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'po', id: p.id })} data-testid={`bill-order-${p.no}`}>{p.no}</button></span>)}</p>
        : <p><button className="link" onClick={() => openDrawer({ kind: 'po', id: po.id })}>{tf('Open {no}', { no: po.no })}</button> · {tf(b.receiptIds.length === 1 ? 'covers {n} goods receipt' : 'covers {n} goods receipts', { n: b.receiptIds.length })}</p>)}
      {(() => { const extra = idx.data.bills.filter(x => x.landedFor === b.id), main = b.landedFor ? idx.data.bills.find(x => x.id === b.landedFor) : undefined
        return <>
          {main && <p className="small" data-testid="bill-landed-for">A charge for the goods on <button className="link" onClick={() => openDrawer({ kind: 'bill', id: main.id })}>{main.no}</button> from {idx.suppliers.get(main.supplierId)?.name}: added to their cost.</p>}
          {extra.length > 0 && <Section title="Other suppliers' charges for these goods"><div data-testid="bill-landed-charges">{extra.map(x => <div key={x.id} className="wh-row"><span><button className="link" onClick={() => openDrawer({ kind: 'bill', id: x.id })}>{x.no}</button> · {idx.suppliers.get(x.supplierId)?.name} · invoice {x.supplierRef}</span><span>{fmtAED(x.total)}</span></div>)}
            <p className="small muted">Each is owed to its own supplier. {fmtAED(round2(extra.reduce((t, x) => t + x.net, 0)))} before VAT is added to the cost of the goods.</p></div></Section>}
        </> })()}
      <ForeignPanel kind="bill" id={b.id} />
      {!b.hold && <ApplyAdvancePanel kind="bill" id={b.id} partyId={b.supplierId} bal={bal} />}
      {/* client, 26 Dec: which advances this bill used, each one opens */}
      {setOff.length > 0 && <Section title="Advances set off"><div data-testid="bill-advances-used">{setOff.map(({ a, amount }) => <div key={a.id} className="wh-row"><span><button className="link" onClick={() => openDrawer({ kind: 'deposit', side: 'supplier', id: a.id })} data-testid={`bill-advance-${a.no}`}>{a.no}</button> · {fmtDate(a.date)} · {a.poId ? idx.data.pos.find(p => p.id === a.poId)?.no ?? '' : tx('On account')}</span><span>{fmtAED(amount)}</span></div>)}</div></Section>}
      {/* UAT retest (4): each payment opens in its own panel, like the other document links */}
      {pays.length > 0 && <Section title="Payments">{pays.map(p => <div key={p.id} className="wh-row"><span><button className="link" onClick={() => openDrawer({ kind: 'payment', id: p.id })} data-testid={`bill-payment-${p.no}`}>{p.no}</button> · {fmtDate(p.date)}</span><span>{fmtAED(p.allocations.find(a => a.docId === b.id)?.amount ?? 0)}</span></div>)}</Section>}
      {/* UAT retest (4): the bill's own journal and the journals of the payments made against it */}
      <Attachments docType="purchase_bill" docId={b.id} canAdd={can('finance', 'create') || can('procurement', 'create')} />
      <RelatedDocs type="bill" id={b.id} />
      <DocNotes kind="purchase_bill" id={b.id} />
      <RecordDetails><Section title="Finance posting"><Postings sourceId={b.id} sourceIds={pays.map(p => p.id)} /></Section>
      <History docId={b.id} kind="purchase_bill" apart={['purchase_order']} /></RecordDetails>
    </Drawer>
  )
}

export function BillNew({ poId, supplierId, einv, draft, start }: { poId?: string; supplierId?: string; einv?: string; draft?: DraftEdit; start?: Record<string, unknown> }) {
  const att = usePendingFiles('bill')
  const { idx, act, openDrawer, closeDrawer, drawers, server, serverAct, prefs, branchesAllowed, toast, screenOpen, refreshTick } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ mode: 'po' | 'expense' | 'items'; branchId: string; wh: string; glines: EditLine[]; po: string; ref: string; date: string; sup: string; account: string; net: string; memo: string; billCc: string; bcc: Record<number, string>; supTotal: string; fxp: FxPick; billDisc: string; bq: Record<number, string>; bp: Record<number, string>; bt: Record<number, string>; bd: Record<number, string>; bextra: EditLine[]; charges: LandedChargeIn[]; spreadBy: 'value' | 'qty'; aiRead: BillReading; adj: AdjustForm; adjPo: AdjustForm; adv: Record<string, string>; payIntent: PayMethod | '' }>
  // the order's lines are read again when the draft opens: what was typed on them is put back once, after that read
  const restoreLines = useRef(!!draft)
  // Phase 5: the bill read from its file, the file itself, and a count that draws the order's lines again for each file read
  const [reading, setReading] = useState<BillReading | null>(df.aiRead ?? null)
  const [paper, setPaper] = useState<File | null>(null)
  const [readNo, setReadNo] = useState(0)
  const draftId = draft?.id, paperName = df.aiRead?.file
  useEffect(() => { if (draftId && paperName) draftBillFile(draftId, paperName).then(f => setPaper(p => p ?? f), () => undefined) }, [draftId, paperName])
  // a role limited to chosen screens without Purchase Orders (16 Dec) records bills without an order only
  const poTab = screenOpen('procurement', 'orders')
  // on the server an expense bill belongs to a branch: the one in view, else the user's first
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(df.branchId ?? (prefs.branch !== 'all' && myBranches.some(b => b.id === prefs.branch) ? prefs.branch : myBranches[0]?.id ?? ''))
  // 15 Dec 3.1: an import order can also be billed before its goods arrive (server)
  const billable = idx.data.pos.filter(p => unbilledReceipts(idx.data, p.id).length || (server && canBillAhead(idx.data, p)))
  // raised from a supplier's screen (10 Dec): their unbilled orders if they have any, else a bill without an order
  const supBillable = supplierId ? billable.filter(p => p.supplierId === supplierId) : billable
  // 24 Dec: goods bought without an order come before expenses, as the tab and as the start (item bills are server only)
  const [mode, setMode] = useState<'po' | 'expense' | 'items'>(df.mode ?? (poTab && (poId || supBillable.length) ? 'po' : server ? 'items' : 'expense'))
  // goods bought without a PO (server): the bill receives them into this store
  const myWhs = idx.data.warehouses.filter(w => myBranches.some(b => b.id === w.branchId))
  const [wh, setWh] = useState(df.wh ?? (prefs.warehouse !== 'all' && myWhs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : myWhs.find(w => w.branchId === branchId)?.id ?? myWhs[0]?.id ?? ''))
  // 16 Dec (UAT feedback): the item lines are entered as on a purchase order, with the same line editor (scan, Add item, Find items)
  const [glines, setGlines] = useState<EditLine[]>(df.glines ?? [])
  // client 26 Dec: a discount on the whole bill and a round-off, on a bill without an order
  const adj = useAdjust(df.adj)
  // UAT 21 Dec: nothing is chosen for the user; the order (and so the supplier) is picked, or given by the screen it came from
  const [po, setPo] = useState(df.po ?? poId ?? (supplierId && supBillable.length === 1 ? supBillable[0]!.id : ''))
  const [ref, setRef] = useState(df.ref ?? '')
  const [date, setDate] = useState(df.date ?? today())
  const [sup, setSup] = useState(df.sup ?? supplierId ?? '')
  // VAT as the server works it out: 5% on standard-rated items, none from an overseas (reverse charge) or unregistered supplier
  const gsup = idx.data.suppliers.find(x => x.id === sup)
  // client 17 Dec: a bill without a PO has the Tax code column too; VAT follows each line's code (none on reverse charge)
  const gTaxCodes = useTaxCodes()
  const gTax = (it: import('../lib/types').Item | undefined, sku: string) => buyTaxDefault((it ?? idx.items.get(sku))?.taxCode, gsup?.vatTreatment)
  const gTaxOk = (code: string) => gTaxCodes ? taxChoices(gTaxCodes, 'buy', gsup?.vatTreatment).some(c => c.code === code) : false
  const gLineTax = (l: EditLine) => l.tax && gTaxOk(l.tax) ? l.tax : gTax(undefined, l.sku)
  const gRate = (l: EditLine) => { if (gsup?.vatTreatment === 'overseas' || gsup?.vatTreatment === 'zero' || gsup?.vatStatus === 'unregistered') return 0
    if (server && gTaxCodes?.length) { const c = gLineTax(l); return gTaxCodes.find(x => x.code === c)?.kind === 'reverse' ? 0 : rateOf(gTaxCodes, c) ?? 0 }
    const tc = idx.items.get(l.sku)?.taxCode; return !tc || tc === 'SR' ? VAT_RATE : 0 }
  const gsum = adjustSum(glines.map(l => ({ net: l.qty * (l.amount ?? 0), rate: gRate(l) })), adj)
  const [account, setAccount] = useState(df.account ?? '6200')
  const [net, setNet] = useState(df.net ?? '')
  const [memo, setMemo] = useState(df.memo ?? '')
  // server: the cost centre for the bill (blank: the item's, then the supplier's)
  const [billCc, setBillCc] = useState(df.billCc ?? '')
  // 29 Dec: the order's lines billed to a cost centre of their own, by line number
  const [bcc, setBcc] = useState<Record<number, string>>(df.bcc ?? {})
  const [supTotal, setSupTotal] = useState(df.supTotal ?? '')
  const [fxp, setFxp] = useState<FxPick>(() => df.fxp ?? fxPick(idx.data, idx.data.suppliers.find(s => s.id === supplierId)?.currency, today()))
  const pickSup = (v: string) => { setSup(v); setFxp(fxPick(idx.data, idx.data.suppliers.find(s => s.id === v)?.currency, date)) }
  const fr = pickRate(fxp)
  // client, 26 Dec: on the order tab the supplier comes first and lists only their orders. Owner, 28 Dec: no order is listed before
  // the supplier is chosen
  const poSup = idx.data.pos.find(p => p.id === po)?.supplierId ?? sup
  const poList = poSup ? billable.filter(p => p.supplierId === poSup) : server ? [] : billable
  const pickPoSup = (v: string) => {
    pickSup(v)
    const theirs = v ? billable.filter(p => p.supplierId === v) : []
    if (!theirs.some(p => p.id === po)) setPo(theirs.length === 1 ? theirs[0]!.id : '')
  }
  const pickPo = (v: string) => { setPo(v); const s = idx.data.pos.find(p => p.id === v)?.supplierId; if (s && s !== sup) pickSup(s) }
  const open = po ? unbilledReceipts(idx.data, po) : []
  // 10 Dec (server): the order's lines still to bill, each one changeable on the bill (part quantity, the supplier's
  // price, or left out), and items the supplier billed that are not on the order
  const [poLines, setPoLines] = useState<{ lineNo: number; sku: string; desc?: string; toBill: number; price: number; netUnit?: number; lineDisc?: number; ordered?: number; orderGross?: number; tax?: string; /** the order line's own cost centre */ cc?: string; /** 26 Dec: the order's own discount goes to its own ledger */ apart?: boolean; orderQty?: number
    /** 15 Dec 3.1: of toBill, units of an import not received yet: billed now, they wait in Goods in Transit */
    ahead?: number }[] | null>(null)
  // BR-42: the supplier's discount on the whole bill (replaces the order's own order discount; its line discounts still come over)
  const [adjPo, setAdjPo] = useState<AdjustForm>({}), billDisc = adjPo.disc ?? ''
  /** the order's lines not fully billed, and the round-off left on it: the bill that completes the order brings that round-off */
  const [orderLeft, setOrderLeft] = useState<{ lines: { lineNo: number; left: number }[]; roundOff: number }>({ lines: [], roundOff: 0 })
  const oldDisc = df.billDisc ? { disc: df.billDisc } : {}
  const [bq, setBq] = useState<Record<number, string>>({})
  const [bp, setBp] = useState<Record<number, string>>({})
  // BRD v1.3, stream E (BR-99): each order line's tax code on the bill, taken from the order and changeable before saving
  const [bt, setBt] = useState<Record<number, string>>({})
  // 25 Dec: the description typed on a bill line, where it is not the order's
  const [bd, setBd] = useState<Record<number, string>>({})
  const [bextra, setBextra] = useState<EditLine[]>([])
  // the order whose lines are shown: read again on Refresh, the quantities, prices and codes typed on them stay
  const linesOf = useRef('')
  useEffect(() => {
    if (!server || mode !== 'po' || !po) { linesOf.current = ''; return }
    let on = true
    api<{ roundOffLeft?: string; lines: { billed?: string; discountApart?: boolean; lineNo: number; sku: string; unitPrice: string; toBill: string; qty: string; description?: string; netUnit?: string; lineDiscount?: string; docDiscount?: string; taxCode?: string; costCentre?: string | null }[] }>('GET', `/purchase-orders/${po}`)
      .then(r0 => { if (on) { const back = draft?.amend ? billedLines(draft.payload ?? {}) : null, r = back?.size ? { lines: r0.lines.map(l => ({ ...l, toBill: String(Number(l.toBill) + (back.get(l.lineNo) ?? 0)) })) } : r0; const ahead = aheadOf(idx.data, idx.data.pos.find(p => p.id === po)); setOrderLeft({ roundOff: Number(r0.roundOffLeft ?? 0), lines: r0.lines.map(l => ({ lineNo: l.lineNo, left: round2(Number(l.qty) - Number(l.billed ?? 0) + (back?.get(l.lineNo) ?? 0)) })) }); setPoLines(r.lines.filter(l => Number(l.toBill) > 0 || (ahead.get(l.sku) ?? 0) > 0).map(l => ({ lineNo: l.lineNo, sku: l.sku, toBill: round2(Math.max(0, Number(l.toBill)) + (ahead.get(l.sku) ?? 0)), ...(ahead.get(l.sku) ? { ahead: ahead.get(l.sku) } : {}), price: Number(l.unitPrice), ...(l.description ? { desc: l.description } : {}), ...(l.taxCode ? { tax: l.taxCode } : {}), ...(l.costCentre ? { cc: l.costCentre } : {}),
        ...(Number(l.lineDiscount ?? 0) + Number(l.docDiscount ?? 0) > 0 ? { netUnit: Number(l.netUnit), lineDisc: Number(l.lineDiscount ?? 0), ordered: Number(l.lineDiscount ?? 0) + Number(l.docDiscount ?? 0), orderGross: round2(Number(l.qty) * Number(l.unitPrice)), orderQty: Number(l.qty), ...(l.discountApart ? { apart: true } : {}) } : {}) }))); if (linesOf.current !== po) { linesOf.current = po; setBq({}); setBp({}); setBt({}); setBd({}); setBextra([]); setAdjPo({}); if (restoreLines.current) { restoreLines.current = false; setBq(df.bq ?? {}); setBp(df.bp ?? {}); setBt(df.bt ?? {}); setBd(df.bd ?? {}); setBextra(df.bextra ?? []); setAdjPo(df.adjPo ?? oldDisc) } else { const m = reading?.fill.orders.find(o => o.poId === po); if (m) { setBq(Object.fromEntries(m.lines.map(l => [l.lineNo, l.qty]))); setBp(Object.fromEntries(m.lines.flatMap(l => l.price === null ? [] : [[l.lineNo, l.price]]))); setBextra(m.extra.map(l => ({ sku: l.sku, qty: Number(l.qty), amount: Number(l.price) }))); setAdjPo(m.billDiscount ? { disc: m.billDiscount } : {}) } } } } })
      .catch(() => { if (on) setPoLines(null) })
    return () => { on = false }
    // the reading is read once, when its order's lines arrive: ticking a point must not fill them again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, mode, po, refreshTick, readNo])
  const billQ = (l: { lineNo: number; toBill: number }) => bq[l.lineNo] !== undefined ? Number(bq[l.lineNo]) || 0 : l.toBill
  const billP = (l: { lineNo: number; price: number }) => bp[l.lineNo] !== undefined ? Number(bp[l.lineNo]) || 0 : l.price
  const poDoc = idx.data.pos.find(p => p.id === po)
  const returnedOff = round2(idx.data.purchaseReturns.filter(r => r.poId === po && r.mode === 'before-bill' && !r.billId).reduce((s, r) => s + r.net, 0))
  const poNet = round2(open.reduce((s, r) => s + r.lines.reduce((t, l) => t + l.qty * (poDoc?.lines.find(x => x.sku === l.sku)?.cost ?? 0), 0), 0))
  // UAT 11 Dec: on the server the total at the top follows the lines as they are changed here (a part quantity, the
  // supplier's price, items not on the order), not the order's cost of what was received
  // BR-42: the order's discount carried to the bill for the quantity billed, once (as the server works it out)
  const ownBillDisc = Math.max(0, Number(billDisc) || 0)
  const carried = (l: NonNullable<typeof poLines>[number]) => {
    const q = billQ(l), pr = billP(l), g = round2(q * pr)
    if (!l.ordered || !l.orderGross) return 0
    // an order from 26 Dec on keeps its discount on the whole order apart (docOff below): only the line's own is here
    if (l.apart) return !l.lineDisc ? 0 : pr === l.price ? Math.max(0, round2(g - round2(q * (l.netUnit ?? pr)))) : round2(g * l.lineDisc / l.orderGross)
    if (ownBillDisc > 0) return l.lineDisc ? round2(g * l.lineDisc / l.orderGross) : 0
    return pr === l.price ? Math.max(0, round2(g - round2(q * (l.netUnit ?? pr)))) : round2(g * l.ordered / l.orderGross)
  }
  /** Client, 26 Dec: the order's discount on the whole order, for the quantity billed: posted to its own ledger. */
  const docOff = (l: NonNullable<typeof poLines>[number]) => { const doc = round2((l.ordered ?? 0) - (l.lineDisc ?? 0)); if (!l.apart || !doc || !l.orderQty) return 0
    const q = billQ(l), pr = billP(l); return pr === l.price ? round2(doc * q / l.orderQty) : round2(round2(q * pr) * doc / l.orderGross!) }
  // both start at the order's own (its discount in proportion; what is left of its round-off on the bill that completes it) and can be typed over
  const completesOrder = !!poLines && orderLeft.lines.every(l => { const x = poLines.find(y => y.lineNo === l.lineNo); return Math.abs((x ? billQ(x) : 0) - l.left) < 1e-9 })
  const adjRow = adjustState(adjPo, setAdjPo, { docDisc: round2((poLines ?? []).reduce((t, l) => t + docOff(l), 0)), roundOff: completesOrder ? orderLeft.roundOff : 0 })
  const billNet = server && mode === 'po' && poLines ? round2(billLinesNet(poLines.map(l => ({ qty: billQ(l), price: billP(l) })), bextra) - poLines.reduce((t, l) => t + carried(l) + (adjPo.disc === undefined ? docOff(l) : 0), 0) - ownBillDisc) : poNet
  // stream E: the bill's tax codes (an overseas supplier is always reverse charge, so none is added to what is owed)
  const taxCodes = useTaxCodes()
  const poSupVat = idx.data.suppliers.find(x => x.id === poDoc?.supplierId)?.vatTreatment
  const rateFor = useItemRate('buy', poDoc?.supplierId)
  const showTax = server && mode === 'po' && !!poLines && !!taxCodes?.length
  // client answer 15 Dec (4.8): an import is VAT-RCM IMPORT unless VAT 0% or UNREG is chosen
  const billT = (l: { lineNo: number; sku: string; tax?: string }) => bt[l.lineNo] ?? l.tax ?? buyTaxDefault(idx.items.get(l.sku)?.taxCode, poSupVat)
  const extraTax = (it: import('../lib/types').Item | undefined, sku: string) => buyTaxDefault((it ?? idx.items.get(sku))?.taxCode, poSupVat)
  const addedRate = (code: string) => code === 'RC' || taxCodes?.find(c => c.code === code)?.kind === 'reverse' ? 0 : rateOf(taxCodes, code) ?? VAT_RATE
  const billVat = showTax && poLines ? (() => {
    const rows = [...poLines.map(l => ({ net: round2(billQ(l) * billP(l) - carried(l)), share: docOff(l), rate: addedRate(billT(l)) })),
      ...bextra.map(l => ({ net: round2(l.qty * (l.amount ?? 0)), rate: addedRate(l.tax ?? extraTax(undefined, l.sku)) }))]
    return adjustSum(rows, adjRow).vat
  })() : round2(billNet * VAT_RATE)
  const poSum = { gross: round2(billNet + adjRow.docDisc), net: billNet, vat: billVat, before: round2(billNet + billVat), total: round2(billNet + billVat + adjRow.roundOff) }
  // client, 26 Dec: the supplier's advances on the bill itself (the total with VAT, in the company's currency)
  const expenseRate = gsup?.vatTreatment === 'overseas' || gsup?.vatTreatment === 'zero' || gsup?.vatStatus === 'unregistered' ? 0 : VAT_RATE
  const adv = useBillAdvances({ supplierId: mode === 'po' ? poDoc?.supplierId ?? '' : sup, poIds: mode === 'po' && po ? [po] : [], saved: df.adv,
    total: mode === 'po' ? poSum.total : mode === 'items' ? gsum.total : round2((Math.max(0, (Number(net) || 0) - adj.docDisc) * (1 + expenseRate) + adj.roundOff) * fr) })
  // server, PO bill: charges from other suppliers for the same goods (freight, customs, clearing), each its own supplier's bill
  const [charges, setCharges] = useState<LandedChargeIn[]>(df.charges ?? [])
  const [spreadBy, setSpreadBy] = useState<'value' | 'qty'>(df.spreadBy ?? 'value')
  const cset = (i: number, patch: Partial<LandedChargeIn>) => setCharges(cs => cs.map((c, j) => j === i ? { ...c, ...patch } : c))
  const chargeNet = round2(charges.reduce((t, c) => t + Number(c.amount || 0), 0))
  const chargeVat = round2(charges.reduce((t, c) => t + (!c.taxCode || c.taxCode === 'SR' ? Number(c.amount || 0) * VAT_RATE : 0), 0))
  // report step 11 (21 Dec): how the bill will be paid; cash over the limits from 1 Jan 2027 can cost its VAT (warns only)
  const [payIntent, setPayIntent] = useState<PayMethod | ''>(df.payIntent ?? '')
  const cvSup = mode === 'po' ? poDoc?.supplierId : sup
  const cvNet = mode === 'po' ? billNet : mode === 'items' ? (fxp.currency === currencyCode() ? gsum.net : round2(gsum.net * fr)) : (fxp.currency === currencyCode() ? Number(net) || 0 : round2((Number(net) || 0) * fr))
  const cvNoVat = (s => s?.vatTreatment === 'overseas' || s?.vatTreatment === 'zero' || s?.vatStatus === 'unregistered')(idx.data.suppliers.find(x => x.id === cvSup))
  const cvVat = mode === 'po' ? billVat : mode === 'items' ? (fxp.currency === currencyCode() ? gsum.vat : round2(gsum.vat * fr)) : cvNoVat ? 0 : round2(cvNet * VAT_RATE)
  // Phase 5: fill the form from the file read; what the user then changes stays theirs
  const fillFrom = (f: BillFill, file: File | null, from?: { id: string; name: string }) => {
    if (file) { att.put(file, paper); setPaper(file) }
    setReading({ file: file?.name ?? from!.name, fill: f, ticked: [], ...(from ? { einv: from.id } : {}) })
    linesOf.current = ''; restoreLines.current = false; setReadNo(n => n + 1)
    setMode(f.mode === 'po' && !poTab ? 'expense' : f.mode); setPo(f.poId); setSup(f.supplierId); setRef(f.ref); setDate(f.date || today())
    setFxp(fxPick(idx.data, f.currency, f.date || today())); setNet(f.net); setMemo(f.memo); setSupTotal(f.total)
    setGlines(f.items.map(l => ({ sku: l.sku, qty: Number(l.qty), amount: Number(l.price) })))
    adj.setForm({})
  }
  // 25 Dec: made from a supplier's e-invoice (E-Invoicing › Received): filled in the same way, once, when it opens
  const [einvStop, setEinvStop] = useState<{ text: string; bill?: string } | null>(null)
  useEffect(() => {
    if (!einv) return
    let on = true
    fillFromEInvoice(einv).then(r => { if (!on) return
      if (r.fill.duplicate) setEinvStop({ text: tf('This bill is already entered as {no}. Nothing was filled in.', { no: r.fill.duplicate.docNo }), bill: r.fill.duplicate.billId })
      else fillFrom(r.fill, r.pdf && pdfFile(r.pdf), { id: einv, name: r.name }) }, e => { if (on) setEinvStop({ text: (e as Error).message }) })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [einv])
  const now = { supplier: mode === 'po' && poDoc ? poDoc.supplierId : sup, ref, date, po }
  // the form's own total against the one printed: a changed total asks again
  const supCc = (id?: string) => idx.data.suppliers.find(s => s.id === id)?.costCentre
  const poLineCc = (no: number) => poLines?.find(l => l.lineNo === no)?.cc
  const formTotal = mode === 'po' ? (poLines ? round2(poSum.total / (poDoc?.fx?.rate ?? 1)) : null) : mode === 'items' ? gsum.total : Number(net) || 0
  const printed = reading ? Number(mode === 'expense' ? reading.fill.net : reading.fill.total) || 0 : 0
  const offBy = reading && printed && formTotal !== null && !(mode === 'po' && !po) ? round2(formTotal - printed) : 0
  const totalFlag: BillFlag[] = Math.abs(offBy) > 0.05 ? [{ key: `form_total:${formTotal}`, field: 'bill', code: 'form_total', p: { form: formTotal!.toFixed(2), bill: printed.toFixed(2), diff: Math.abs(offBy).toFixed(2) } }] : []
  const points = !reading ? [] : [...billPoints(reading, now, mode === 'po').filter(x => mode === 'po' || x.flag.code !== 'po_guess'),
    ...totalFlag.map(flag => ({ flag, fixed: false, done: reading.ticked.includes(flag.key) }))].map(x => ({ ...x, blocked: needsValue(x.flag, now, mode === 'po') }))
  const amber = (field: BillFlag['field']) => points.some(x => !x.done && x.flag.field === field) ? 'ai-unsure' : undefined
  const tick = (key: string, on: boolean) => setReading(r => r && { ...r, ticked: on ? [...r.ticked, key] : r.ticked.filter(k => k !== key) })
  // an expense bill: its one amount, in the currency it is typed in
  const eForeign = fxp.currency !== currencyCode(), esum = adjustSum([{ net: Number(net) || 0, rate: gRate({ sku: '', qty: 1 }) }], adj)
  /** Kept on the draft: Submit waits while a point is open, and the audit trail shows what was ticked and changed. */
  const aiRead = reading && { ...reading, open: points.filter(x => !x.done).map(x => x.flag.key), checked: points.filter(x => x.done).map(x => x.flag.key),
    changed: Object.fromEntries(([['supplier', reading.fill.supplierId, mode === 'po' ? poDoc?.supplierId ?? '' : sup], ['ref', reading.fill.ref, ref.trim()], ['date', reading.fill.date, date], ['po', reading.fill.poId, mode === 'po' ? po : ''], ['total', reading.fill.total, formTotal === null || mode === 'expense' ? reading.fill.total : String(formTotal)]] as const).filter(([, a, b]) => a !== b && !(Number(a) && Number(a) === Number(b))).map(([k, a, b]) => [k, [a, b]])) }
  // 27 Dec: saved before its order's lines had arrived, a bill was sent without them and refused ("Some fields are missing or invalid")
  const linesAwaited = server && mode === 'po' && !!po && !poLines
  // 27 Dec: goods this bill brings into stock itself: an item tracked by batch says which batch
  const lotMissing = !server ? '' : lotGap(idx.data, idx.items, mode === 'items' ? glines : mode === 'po' ? bextra : [])
  const save = () => {
    if (server) {
      // a charge line started needs its supplier, their invoice no. and an amount
      const halfCharge = mode === 'po' && charges.find(c => (c.supplierId || c.supplierRef || Number(c.amount) > 0) && !(c.supplierId && c.supplierRef.trim() && c.chargeType && Number(c.amount) > 0))
      if (halfCharge) { toast('err', 'Fill in each charge from another supplier: supplier, their invoice no., charge type and amount, or remove the line.'); return }
      // what each kind of bill needs, named before anything is sent (UAT review F11)
      const miss = missingFields(mode === 'po' ? [['Supplier', poSup], ['Purchase order', po]]
        : mode === 'items' ? [['Supplier', sup], ['Supplier invoice no.', ref], ['Goods arrive in', wh], ['Item lines', glines.some(l => l.sku && l.qty > 0) ? 'ok' : '']]
        : [['Supplier', sup], ['Supplier invoice no.', ref], ['Expense account', account], ['Amount before VAT', Number(net) > 0 ? net : '']])
      if (miss.length) { toast('err', `Fill in the required fields: ${miss.join(', ')}.`); return }
      if (adv.problem) { toast('err', adv.problem); return }
      // PROfix save concept (BR-104 stage 3): Save keeps the bill as a draft; Submit posts it
      const billSup = mode === 'po' ? billable.find(p => p.id === po)?.supplierId ?? '' : sup
      void serverAct(() => asDraft({ docType: 'bill', form: { mode, branchId, wh, glines, po, ref, date, sup, account, net, memo, billCc, bcc, supTotal, fxp, billDisc, adj: adj.form, adjPo, adv: adv.typed, bq, bp, bt, bd, bextra, charges, spreadBy, payIntent, ...(aiRead ? { aiRead } : {}) }, summary: { party: idx.data.suppliers.find(x => x.id === billSup)?.name ?? '', amount: mode === 'items' ? gsum.total : mode === 'expense' ? (Number(net) ? round2(esum.net * (eForeign ? fr : 1)) : null) : poSum.total, date, text: [ref.trim(), mode === 'po' ? billable.find(p => p.id === po)?.no : mode === 'items' ? glines.filter(l => l.sku).map(l => `${l.qty} × ${l.sku}`).join(', ') : memo.trim()].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) }, () => mode === 'items' ? itemBillOnServer({ payIntent: payIntent || undefined, advances: adv.body, ...adj.sent, supplierId: sup, supplierRef: ref, wh, date, memo, costCentre: billCc || undefined, lines: glines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, lot: l.lot, ...(l.tax && gTaxOk(l.tax) ? { tax: l.tax } : {}), ...(l.cc ? { cc: l.cc } : {}), ...lineDesc(l) })) }) : mode === 'po' ? billFromPOOnServer(po, { costCentre: billCc || undefined, payIntent: payIntent || undefined, advances: adv.body, supplierRef: ref, date, charges, allocateBy: spreadBy, ...(adjPo.disc !== undefined ? { docDiscount: ownBillDisc } : {}), ...(adjPo.ro !== undefined ? { roundOff: Number(adjPo.ro) || 0 } : {}), ...(poLines ? { edit: { lines: poLines.map(l => ({ poLineNo: l.lineNo, qty: billQ(l), price: billP(l), ...(bt[l.lineNo] && bt[l.lineNo] !== l.tax ? { tax: bt[l.lineNo] } : {}), ...(bcc[l.lineNo] ? { cc: bcc[l.lineNo] } : {}), ...lineDesc({ desc: bd[l.lineNo] }) })), extra: bextra.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, lot: l.lot, ...(l.tax ? { tax: l.tax } : {}), ...(l.cc ? { cc: l.cc } : {}), ...lineDesc(l) })), wh: poDoc?.wh } } : {}) }) : expenseBillOnServer({ payIntent: payIntent || undefined, advances: adv.body, docDisc: round2(adj.docDisc * (eForeign ? fr : 1)), roundOff: round2(adj.roundOff * (eForeign ? fr : 1)), supplierId: sup, supplierRef: ref, account, net: fxp.currency === currencyCode() ? Number(net) : round2(Number(net) * fr), date, memo, branchId, costCentre: billCc || undefined, fx: { currency: fxp.currency, rate: pickRate(fxp) } })), r => { const ch = (r as { charges?: { docNo: string; supplierName: string; chargeType: string; total: string }[] }).charges ?? []; return `Bill ${r.docNo} recorded.${advancesTaken(r.advances)}${ch.length ? ` Other suppliers' charges: ${ch.map(c => `${c.docNo} ${c.supplierName} (${c.chargeType}) ${fmtAED(Number(c.total))}`).join(', ')}. They are owed to those suppliers and added to the cost of the goods.` : ''}` })
        // UAT 16 Dec: once saved, the user lands on the purchase bills list, where the new bill is listed
        .then(async r => { if (r) { await att.uploadTo('purchase_bill', r.id); if (drawers.length > 1 && !draft?.amend) closeDrawer(); else openDrawer({ kind: 'bill', id: r.id }, true) } })
      return
    }
    let id = '', held = false
    const ok = mode === 'po' ? act(d => { const b = createBillFromPO(d, po, { supplierRef: ref, date, supplierTotal: supTotal ? Number(supTotal) : undefined }); id = b.id; held = !!b.hold }, () => held ? "Bill recorded but put on hold: the supplier's total does not match the PO and goods received." : 'Bill recorded and matched against the PO and goods receipts.')
      : act(d => { id = createExpenseBill(d, { supplierId: sup, supplierRef: ref, account, net: fxp.currency === currencyCode() ? Number(net) : round2(Number(net) * fr), date, memo, fx: { currency: fxp.currency, rate: Number(fxp.rate) } }).id }, 'Expense bill recorded.')
    if (ok) openDrawer({ kind: 'bill', id }, true)
  }
  return (
    <Drawer xwide title={draftTitle(draft, 'purchase bill', 'New purchase bill')} subtitle={t(server ? "Record a supplier invoice. VAT is added by each line's tax code." : 'Record a supplier invoice. VAT at 5% is added automatically (demo).')} footer={<Actions><Btn perm={draft?.amend ? undefined : ['finance', 'create']} variant="primary" disabled={linesAwaited || !!lotMissing} title={linesAwaited ? t('Loading…') : lotMissing || undefined} onClick={save} data-testid="bill-save">{server ? 'Save' : 'Save bill'}</Btn></Actions>}>
      <div className={paper ? 'bfile-split' : undefined}>
      {paper && <BillPaper file={paper} />}
      <div>
      {einvStop && <div className="callout warn" role="alert" data-testid="bill-einv-stop">{einvStop.text} {einvStop.bill && <button type="button" className="link" onClick={() => openDrawer({ kind: 'bill', id: einvStop.bill!, keep: true })}>{t('Open the bill')}</button>}</div>}
      {server && !draft?.amend && !einv && !reading?.einv && <ReadBillButton again={!!reading} onRead={fillFrom} />}
      {reading && <BillPoints rows={points} newSupplier={reading.fill.newSupplier} onTick={tick} onSupplier={mode === 'po' ? pickPoSup : setSup} />}
      <div className="seg" role="tablist" style={{ marginBottom: 12 }}>{poTab && <button role="tab" className={mode === 'po' ? 'on' : ''} onClick={() => setMode('po')}>{tx('Match a purchase order')}</button>}{server && <button role="tab" className={mode === 'items' ? 'on' : ''} onClick={() => setMode('items')} data-testid="bill-mode-items">{tx('Items (no PO)')}</button>}<button role="tab" className={mode === 'expense' ? 'on' : ''} onClick={() => setMode('expense')}>{tx('Expense (no PO)')}</button></div>
      {/* 14 Dec (combine pending documents): the supplier's received, unbilled orders on one bill */}
      {server && mode === 'po' && poSup && !draft?.amend && <PendingForParty kind="bill" partyId={poSup} />}
      {/* round 3 (13 Dec): a supplier marked "UAE, not VAT registered" charges no VAT, and none on their bill can be claimed */}
      {server && (() => { const sid = mode === 'po' ? billable.find(p => p.id === po)?.supplierId : sup; const sp = sid ? idx.data.suppliers.find(x => x.id === sid) : undefined
        return sp?.vatStatus === 'unregistered' ? <p className="small warn-text" role="note" data-testid="bill-unregistered">{sp.name} is not registered for VAT: their invoice should carry no VAT, and VAT on it cannot be claimed. Check the VAT before saving.</p> : null })()}
      {server && payIntent && <CashVatNote date={date} method={payIntent} supplierId={cvSup} value={round2(cvNet + cvVat)} net={cvNet} vat={cvVat} testid="bill-cash-vat" />}
      <div className="form-grid">
        {/* client feedback 16 Dec (4b, sheet 4.11): the supplier's own invoice number and the bill date first, at the top of the form */}
        <Field label="Supplier invoice no." required={server} hint={tx("The number printed on the supplier's own invoice")}><input className={amber('ref')} value={ref} onChange={e => setRef(e.target.value)} placeholder={tAttr('e.g. INV-20931')} data-testid="bill-ref" /></Field>
        <Field label="Bill date"><input type="date" className={amber('date')} value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} data-testid="bill-date" /></Field>
        {server && <Field label="How will you pay?" hint={t('Cash over AED 100,000 can cost you its VAT from 1 Jan 2027')}><PayMethodSelect value={payIntent} onChange={setPayIntent} blank="Not decided yet" testid="bill-pay-intent" /></Field>}
        {mode === 'items' ? <>
          {/* 16 Dec (UAT feedback): supplier and store take half a row each, so long names have room; no Open link, as on the PO and SO */}
          <Field label="Supplier" required={server} wide><MasterSelect kind="supplier" noOpen className={amber('supplier')} value={sup} onChange={v => setSup(v)} testid="bill-items-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{sup && <><PartyDetails type="suppliers" id={sup} /><PartyBalance type="suppliers" id={sup} /></>}</Field>
          <Field label="Goods arrive in" required={server} wide hint="The bill receives them into stock: no PO or goods receipt needed"><MasterSelect kind="warehouse" noOpen value={wh} onChange={setWh} testid="bill-wh">{myWhs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
          <div className="field-wide">
            <div data-testid="bill-items"><LineEditor lots wh={wh} side="buy" party={sup || undefined} withNet lines={glines} onChange={setGlines} amountLabel="Unit price (before VAT)" defaultAmount={i => i.cost}
              taxCol={server && gTaxCodes?.length ? { all: gTaxCodes, choices: taxChoices(gTaxCodes, 'buy', gsup?.vatTreatment), defaultFor: gTax, locked: gsup?.vatTreatment === 'overseas' } : undefined} /></div>
            {/* UAT 16 Dec: the sum of the lines, VAT and the total, in the same panel as the sales order */}
            <AdjustTotals sum={gsum} a={adj} id="bill-items" testid="bill-items-total" grandId="bill-items-grand"><div className="pt-row small muted"><span>{tx("VAT by each item's tax code")}</span></div></AdjustTotals>
          </div>
          <Field label="Description"><input value={memo} onChange={e => setMemo(e.target.value)} placeholder={tAttr('e.g. Cash purchase from the market')} /></Field>
        </> : mode === 'po' ? <>
          <Field label="Supplier" required={server} wide><MasterSelect kind="supplier" noOpen className={amber('supplier')} value={poSup} onChange={pickPoSup} testid="bill-po-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{poSup && <><PartyDetails type="suppliers" id={poSup} /><PartyBalance type="suppliers" id={poSup} /></>}</Field>
          <Field label="Purchase order" required={server} wide hint={poSup && !poList.length ? tx('This supplier has no order with goods received and not yet billed.') : undefined}><WrapSelect className={amber('po')} value={po} onChange={e => pickPo(e.target.value)} disabled={server && !poSup} data-testid="bill-po" data-long-name="">{server && !poSup ? <option value="">{tx('Choose the supplier first')}</option> : !poList.length ? <option value="">{tx('No unbilled receipts')}</option> : !po && <option value="">{tx('Choose…')}</option>}{poList.map(p => <option key={p.id} value={p.id}>{p.no} · {idx.suppliers.get(p.supplierId)?.name} · {billsFirst(p) && !unbilledReceipts(idx.data, p.id).length ? tx('Not received yet') : `${unbilledReceipts(idx.data, p.id).length} receipt(s)`}</option>)}</WrapSelect></Field>
          <div className="field-wide muted small" data-line-total data-testid="bill-po-total">{billsFirst(poDoc) && !open.length ? tx('This bill comes before the goods: net') : <>Matches {open.length} unbilled goods receipt{open.length === 1 ? '' : 's'}: net</>} {fmtAED(billNet)}, VAT <span data-testid="bill-po-vat">{fmtAED(billVat)}</span>, total <b>{fmtAED(poSum.total)}</b>{returnedOff > 0 && <> less returns of {fmtAED(returnedOff)} net</>}.</div>
          {server && poLines && poLines.length > 0 && <div className="field-wide" data-testid="bill-po-lines">
            <table data-qcols="4 5" className="dt dt-stack"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx(poLines.some(l => l.ahead) ? 'To bill' : 'Received, not billed')}</th><th className="num">{tx('Bill now')}</th><th className="num lh-amt-tools">{tx('Unit price')}</th><th className="num">{tx('With tax')}</th>{showTax && <th data-testid="bill-tax-head">{tx('Tax code')}</th>}<th className="num">{tx('Amount')}</th><th /></tr></thead>
              <tbody>{poLines.map(l => <tr key={l.lineNo}><td className="nm-cell"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} edit={<DescInput sku={l.sku} desc={bd[l.lineNo] ?? l.desc} onChange={v => setBd(x => ({ ...x, [l.lineNo]: v ?? '' }))} />} /><td className="num"><span>{l.toBill}<Packs sku={l.sku} qty={l.toBill} /></span>{l.ahead ? <div className="muted small" data-testid={`bill-po-ahead-${l.sku}`}>{tf('{n} not received yet: Goods in Transit', { n: fmtQty(l.ahead) })}</div> : null}</td>
                <td className="num"><input type="number" className="amt" min={0} max={l.toBill} step="any" value={bq[l.lineNo] ?? String(l.toBill)} onChange={e => setBq(x => ({ ...x, [l.lineNo]: e.target.value }))} aria-label={`Bill quantity for ${l.sku}`} data-testid={`bill-po-qty-${l.sku}`} /></td>
                <td className="num"><input type="number" className="amt" min={0} step="0.01" value={bp[l.lineNo] ?? String(round4(l.price))} onChange={e => setBp(x => ({ ...x, [l.lineNo]: e.target.value }))} aria-label={`Bill price for ${l.sku}`} data-testid={`bill-po-price-${l.sku}`} /><PriceHistoryButton sku={l.sku} side="purchase" partyId={idx.data.pos.find(x => x.id === po)?.supplierId} /></td><td className="num lc-incl" data-label={tx('With tax')}><WithTax bare sku={l.sku} excl={billP(l)} rate={rateFor(l.sku, billT(l))} onExcl={v => setBp(x => ({ ...x, [l.lineNo]: String(v) }))} testid={`bill-po-price-tax-${l.sku}`} /></td>
                {showTax && taxCodes && <td><TaxCodeSelect all={taxCodes} choices={taxChoices(taxCodes, 'buy', poSupVat)} value={billT(l)} onChange={v => setBt(x => ({ ...x, [l.lineNo]: v }))} label={`${tx('Tax code')} ${l.sku}`} testid={`bill-po-tax-${l.sku}`} /></td>}
                <td className="num" data-line-amount><FxAmt aed={round2(billQ(l) * billP(l) - carried(l))} fx={poDoc?.fx} testid={`bill-po-fx-${l.sku}`} />{carried(l) > 0 && <div className="muted small" data-testid={`bill-po-disc-${l.sku}`}>{tx('Line discount')} −{fmtAED(carried(l))}</div>}</td>
                <td>{billQ(l) > 0 && <button className="icon-btn" onClick={() => setBq(x => ({ ...x, [l.lineNo]: '0' }))} aria-label={`Leave ${l.sku} off this bill`} data-testid={`bill-po-remove-${l.sku}`}><Trash2 size={16} /></button>}</td></tr>)}</tbody></table>
            <div className="small muted">Change the quantity to bill part of what came, the price to the supplier's, or leave a line off (it stays to bill later). A price other than the order's is posted as a price difference.</div>
            {poLines.some(l => l.ordered) && <div className="small muted" data-testid="bill-po-disc-note">The order's discounts come over for the quantity billed, once, so the bill matches what was received.</div>}
            <div className="field-label" style={{ marginTop: 10 }}>Items on the supplier's invoice that are not on the order <span className="muted small">(received into the order's store with this bill)</span></div>
            <LineEditor lots wh={idx.data.pos.find(x => x.id === po)?.wh} side="buy" lines={bextra} onChange={setBextra} party={idx.data.pos.find(x => x.id === po)?.supplierId} amountLabel="Unit price" defaultAmount={it => it.cost}
              taxCol={showTax && taxCodes ? { all: taxCodes, choices: taxChoices(taxCodes, 'buy', poSupVat), defaultFor: extraTax } : undefined} rateTools={sku => <PriceHistoryButton sku={sku} side="purchase" partyId={idx.data.pos.find(x => x.id === po)?.supplierId} />} />
            <AdjustTotals sum={poSum} a={adjRow} id="bill-doc" testid="bill-po-totals" fx={poDoc?.fx}><div className="pt-row small muted"><span>{tx('Change the discount or the round-off if the supplier\'s invoice shows another. A discount typed here replaces the order\'s; line discounts still come over.')}</span></div></AdjustTotals>
          </div>}
          {server && !!poSup && (() => { const loose = (idx.data.grns ?? []).filter(g => g.supplierId === poSup && g.lines.some(l => l.poLineNo === null && l.toBill > 0))
            return loose.length > 0 && <div className="field-wide small" data-testid="bill-grn-links">Goods received without an order are billed from their receipt: {loose.slice(0, 8).map((g, i) => <span key={g.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'grn', id: g.id })}>{g.no}</button></span>)}.</div> })()}
          {poDoc?.fx && <div className="field-wide small" data-testid="bill-po-fx">Ordered in <b>{poDoc.fx.currency}</b> at {poDoc.fx.rate}: this bill is {fmtFx(round2(poSum.total / poDoc.fx.rate), poDoc.fx.currency)} and is paid in {poDoc.fx.currency} from the bill.</div>}
          <Field label="Total on supplier's invoice" hint="Three-way match: a difference holds the bill for Finance"><input type="number" min={0} step="0.01" value={supTotal} onChange={e => setSupTotal(e.target.value)} placeholder={String(server && poLines ? round2(poSum.total - returnedOff * (1 + VAT_RATE)) : round2((billNet - returnedOff) * (1 + VAT_RATE)))} data-testid="bill-supplier-total" /></Field>
          {server && <div className="field-wide" data-testid="bill-charges">
            <div className="field-label">Other suppliers' charges for these goods <span className="muted small">(freight, customs duty, clearing)</span></div>
            {charges.length > 0 && <>
              <table className="dt jv-table"><thead><tr><th>{tx('Supplier')}</th><th>{tx('Their invoice no.')}</th><th>{tx('Charge')}</th><th>{tx('VAT')}</th><th className="num">{tx('Amount before VAT')}</th><th /></tr></thead>
                <tbody>{charges.map((c, i) => <tr key={i}>
                  <td><MasterSelect kind="supplier" value={c.supplierId} onChange={v => cset(i, { supplierId: v })} aria-label={`Charge supplier ${i + 1}`} testid={`bill-charge-sup-${i}`}><option value="">{tx('Choose…')}</option>{idx.data.suppliers.filter(x => x.id !== poDoc?.supplierId).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</MasterSelect></td>
                  <td><input value={c.supplierRef} onChange={e => cset(i, { supplierRef: e.target.value })} placeholder={tAttr('e.g. FRT-5521')} aria-label={`Charge invoice no. ${i + 1}`} data-testid={`bill-charge-ref-${i}`} /></td>
                  <td><ListSelect list="landed_charge" value={c.chargeType} onChange={v => cset(i, { chargeType: v })} blank={false} testid={`bill-charge-type-${i}`} /></td>
                  <td><WrapSelect value={c.taxCode ?? 'SR'} onChange={e => cset(i, { taxCode: e.target.value })} aria-label={`Charge VAT ${i + 1}`} data-testid={`bill-charge-tax-${i}`}><option value="SR">5%</option><option value="ZR">Zero rated</option><option value="EX">Exempt</option><option value="OS">Out of scope</option></WrapSelect></td>
                  <td className="num"><input type="number" min={0} step="0.01" className="amt" value={c.amount} onChange={e => cset(i, { amount: e.target.value })} aria-label={`Charge amount ${i + 1}`} data-testid={`bill-charge-amt-${i}`} /></td>
                  <td><button className="icon-btn" onClick={() => setCharges(cs => cs.filter((_, j) => j !== i))} aria-label={`Remove charge ${i + 1}`} data-testid={`bill-charge-remove-${i}`}><Trash2 size={16} /></button></td></tr>)}</tbody></table>
              <div className="row small" style={{ gap: 12, alignItems: 'center' }}>
                <span>Spread over the items by</span>
                <select value={spreadBy} onChange={e => setSpreadBy(e.target.value as 'value' | 'qty')} data-testid="bill-charge-spread"><option value="value">Value</option><option value="qty">Quantity</option></select>
              </div>
              <div className="muted small" data-testid="bill-charges-total">Charges {fmtAED(chargeNet)} before VAT (VAT about {fmtAED(chargeVat)}). Each is a separate bill owed to its supplier; the {fmtAED(chargeNet)} is added to the cost of the goods on this order, and so to their stock value.</div>
            </>}
            <button className="link small" onClick={() => setCharges(cs => [...cs, { supplierId: '', supplierRef: '', chargeType: 'Freight', amount: '', taxCode: 'SR' }])} data-testid="bill-charge-add"><Plus size={13} /> Add a charge from another supplier</button>
          </div>}
        </> : <>
          <Field label="Supplier" required={server} wide><MasterSelect kind="supplier" noOpen className={amber('supplier')} value={sup} onChange={pickSup} testid="bill-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{sup && <><PartyDetails type="suppliers" id={sup} /><PartyBalance type="suppliers" id={sup} /></>}</Field>
          <Field label="Expense account" required={server}><MasterSelect kind="account" accountType="Expense" value={account} onChange={v => setAccount(v)}>{idx.data.accounts.filter(a => a.type === 'Expense' && !a.system || ['1500', '1510'].includes(a.code)).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
          <CurrencyPicker value={fxp} onChange={setFxp} date={date} partyCurrency={idx.data.suppliers.find(s => s.id === sup)?.currency} side="suppliers" allowed={allowedCurrencies(idx.data.suppliers.find(s => s.id === sup))} kept={draft?.amend && df.sup === sup ? df.fxp?.currency : undefined} testid="bill" />
          <Field required={server} label={fxp.currency === currencyCode() ? 'Amount before VAT' : `Amount before VAT (${fxp.currency})`} hint={fxp.currency !== currencyCode() && Number(net) > 0 ? <FxTotal fx={fxp} aed={round2(Number(net) * fr)} label="" testid="bill-fx-net" /> : undefined}><input type="number" min={0} step="0.01" value={net} onChange={e => setNet(e.target.value)} data-testid="bill-net" /></Field>
          <Field label="Description"><input value={memo} onChange={e => setMemo(e.target.value)} placeholder={tAttr('e.g. DEWA October')} /></Field>
          {server && <div className="field-wide"><AdjustTotals sum={esum} a={adj} id="bill-exp" testid="bill-exp-totals" cur={eForeign ? fxp.currency : undefined} /></div>}
          {server && myBranches.length > 1 && <Field label="Branch"><MasterSelect kind="branch" value={branchId} onChange={setBranchId} testid="bill-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>}
        </>}
        {server && (mode !== 'po' || !!poLines) && <Field label="Cost centre" hint={mode === 'po' ? "Blank: the order's" : "Blank: the item's, then the supplier's"}>{mode === 'po'
          ? <CostCentreField value={billCc} onChange={setBillCc} blank="Default" fallback={poDoc?.costCentre ?? supCc(poSup)} testid="bill-cc" lines={[...(poLines ?? []).map(l => ({ key: `po-${l.lineNo}`, name: l.sku, sub: `${idx.items.get(l.sku)?.name ?? ''} · ${fmtQty(billQ(l))} ${idx.items.get(l.sku)?.uom ?? ''}`, cc: bcc[l.lineNo], own: poLineCc(l.lineNo) ?? poDoc?.costCentre ?? idx.items.get(l.sku)?.costCentre, set: (v: string) => setBcc(x => ({ ...x, [l.lineNo]: v })) })),
            ...bextra.map((l, i) => ({ key: `extra-${i}`, name: l.sku, sub: `${idx.items.get(l.sku)?.name ?? ''} · ${fmtQty(l.qty)} ${idx.items.get(l.sku)?.uom ?? ''}`, cc: l.cc, own: poDoc?.costCentre ?? idx.items.get(l.sku)?.costCentre, set: (v: string) => setBextra(ls => ls.map((x, j) => (j === i ? { ...x, cc: v } : x))) }))]} />
          : <CostCentreField value={billCc} onChange={setBillCc} blank="Default" fallback={supCc(sup)} testid="bill-cc" {...(mode === 'items' ? { items: glines, onItems: setGlines } : {})} />}</Field>}
      </div>
      {adv.panel}
      {att.picker}
      </div></div>
    </Drawer>
  )
}

export function SupplierPay({ supplierId, billId, draft, start }: { supplierId?: string; billId?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, act, openDrawer, server, serverAct, prefs, branchesAllowed } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ branchId: string; sup: string; ticked: string[]; typed: Record<string, string>; amt: string | null; bank: string; date: string; ref: string; asAdvance: boolean; payM: PayMethod | ''; onAccount: boolean }>
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(df.branchId ?? (prefs.branch !== 'all' && myBranches.some(b => b.id === prefs.branch) ? prefs.branch : myBranches[0]?.id ?? ''))
  // one switched off is still paid what is owed
  const withOpen = [...idx.data.suppliers, ...(idx.data.inactiveSuppliers ?? [])].filter(s => idx.data.bills.some(b => b.supplierId === s.id && billBalance(b) > 0))
  // start at any stage (10 Dec, server): a supplier with no open bill can be paid in advance; it is set off against their next bill
  const noBills = server ? idx.data.suppliers.filter(s => !s.inactive && !withOpen.includes(s)) : []
  const [sup, setSup] = useState(df.sup ?? supplierId ?? '')
  const open = idx.data.bills.filter(b => b.supplierId === sup && billBalance(b) > 0 && (!billId || b.id === billId)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.no.localeCompare(b.no))
  const openDue = round2(open.reduce((s, b) => s + billBalance(b), 0))
  // 17 Dec: bills can be ticked, like invoices on a customer receipt, and an amount typed against each one;
  // nothing ticked or typed pays the bills due first, as before
  const [ticked, setTicked] = useState<string[]>(df.ticked ?? [])
  const [typed, setTyped] = useState<Record<string, string>>(df.typed ?? {})
  // 31 Dec (customer feedback, server): paid on account settles no bill now; it is set against bills later. The only choice with no open bill
  const [wantAccount, setWantAccount] = useState(df.onAccount ?? false)
  const onAccount = server && !!sup && !billId && (wantAccount || !open.length)
  const docs = onAccount ? [] : open.map(b => ({ id: b.id, no: b.no, balance: billBalance(b) }))
  const due = onAccount ? 0 : open.length ? planPicks(docs, ticked, typed, null).needed : openDue
  // UAT 11 Dec: the amount starts at what is open on the supplier's bills until the user types one
  const [amt, setAmt] = useState<string | null>(df.amt ?? null)
  const shown = amt ?? (due > 0 ? due.toFixed(2) : '')
  const plan = planPicks(docs, ticked, typed, Number(shown || due))
  const typeRow = (id: string, v: string) => { setTyped(t => ({ ...t, [id]: v })); if (Number(v) > 0) setTicked(t => t.includes(id) ? t : [...t, id]); setAmt(null); setAsAdvance(false) }
  const picking = plan.byRow || ticked.length > 0
  const pickedN = picking ? plan.rows.length : open.length
  const tick = (id: string, on: boolean) => { setTicked(t => on ? [...t, id] : t.filter(x => x !== id)); if (!on) setTyped(t => { const n = { ...t }; delete n[id]; return n }); setAmt(null); setAsAdvance(false) }
  const [bank, setBank] = useState<string>(df.bank ?? ACC.bank)
  const [date, setDate] = useState(df.date ?? today())
  const [ref, setRef] = useState(df.ref ?? '')
  // BRD v1.3, BR-79: the transfer advice or cheque copy, attached while paying
  const att = usePendingFiles('books')
  // more than the open bills (UAT review F09): the excess is only paid as an advance the user agrees to
  const excess = server && !onAccount ? round2(Number(shown || due) - due) : 0
  const [asAdvance, setAsAdvance] = useState(df.asAdvance ?? false)
  // UAT retest (2): a payment that takes the bank or cash account below zero is not blocked (an overdraft can be right), but the
  // panel shows the balance now and after, and the payment is recorded only once the user ticks that it may go overdrawn
  const payAmt = round2(Number(shown || due) || 0)
  const bankNow = useMemo(() => {
    let led: ReturnType<typeof balances> | null = null
    return (code: string) => {
      const rec = idx.data.bankAccounts?.find(x => x.account === code)
      return rec && rec.balance != null && rec.balance !== '' ? Number(rec.balance) : (led ??= balances(idx, journalFor(idx), null, '9999-12-31')).get(code)?.net ?? 0
    }
  }, [idx])
  const od = bankAfterPayment(bankNow(bank), payAmt)
  // 26 Dec (UAT: a payment took 1110 below zero while another account held the money): offer the account that has enough
  const funded = od.overdrawn ? fundedAccount(banks(idx.data.accounts), bankNow, bank, payAmt) : null
  const [odOkFor, setOdOkFor] = useState('')
  const odOk = odOkFor === `${bank}|${payAmt}`
  // report step 11 (21 Dec): how it was paid, from the account unless chosen (a card from the bank account, say)
  const cvs = useCashVatSettings()
  const acctMethod = (cvs?.accountMethods[bank] ?? '') as PayMethod | ''
  const [payM, setPayM] = useState<PayMethod | ''>(df.payM ?? '')
  const payMethod = payM || acctMethod
  const saveOnServer = () => {
    // the ticked bills (or all open ones) due first as far as the amount goes, or the amounts typed per bill
    const allocations = plan.rows.map(r => ({ billId: r.id, amount: r.amount }))
    const supName = idx.suppliers.get(sup)?.name ?? ''
    // PROfix save concept (BR-104 stage 3): Save keeps a draft; Submit records the payment
    void serverAct(() => asDraft({ docType: 'supplier_payment', form: { branchId, sup, ticked, typed, amt: shown, bank, date, ref, asAdvance, payM, onAccount }, summary: { party: supName, amount: Number(shown || due), date, text: [ref.trim(), onAccount ? 'On account' : plan.rows.map(r => docs.find(x => x.id === r.id)?.no).filter(Boolean).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
      () => supplierPaymentOnServer({ supplierId: sup, date, bankAccount: bank, amount: Number(shown || due), reference: ref.trim(), allocations, ...(allocations.length ? {} : { branchId }), ...(payM && payM !== acctMethod ? { payMethod: payM } : {}) })), r => onAccount ? tf('Supplier payment {no} recorded on account.', { no: r.docNo }) : `Supplier payment ${r.docNo} recorded.${excess > 0.005 ? ` ${fmtAED(due)} settles the open bills; ${fmtAED(excess)} is kept as an advance to the supplier, set off against their next bill.` : ''}`).then(async r => { if (r) { await att.uploadTo('supplier_payment', r.id); openDrawer({ kind: 'payment', id: r.id }, true) } })
  }
  const save = () => { if (server) return saveOnServer(); let id = ''; if (act(d => { id = paySupplier(d, { supplierId: sup, amount: Number(shown || due), bankAccount: bank, date, ref: ref.trim() || undefined, billIds: billId ? [billId] : ticked.length ? ticked : undefined, ...(plan.byRow ? { allocations: plan.rows } : {}) }).id }, 'Supplier payment recorded.')) openDrawer({ kind: 'payment', id }, true) }
  return (
    <Drawer wide title={draftTitle(draft, 'supplier payment', 'Pay supplier')} subtitle="Allocated to the bills you tick, to the bills due first, or kept on account." footer={<Actions><Btn perm={draft?.amend ? undefined : ['finance', 'post']} variant="primary" onClick={save} disabled={!sup || !(due || (server && Number(shown) > 0)) || (excess > 0.005 && !asAdvance) || (od.overdrawn && !odOk) || !!plan.error} data-testid="pay-save">{server ? tf('Save payment of {amt}', { amt: fmtAED(Number(shown || due)) }) : <>Record payment of {fmtAED(Number(shown || due))}</>}</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Supplier" required={server} wide><MasterSelect kind="supplier" newOnServer noOpen value={sup} onChange={v => { setSup(v); setTicked([]); setTyped({}); if (sup) setAmt(null); setAsAdvance(false) }} disabled={!!billId} testid="pay-supplier">{!sup && <option value="">{tx('Choose…')}</option>}{withOpen.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          {noBills.length > 0 && <optgroup label={tAttr('No open bills: pay in advance')}>{noBills.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>}</MasterSelect></Field>
        <Field label="Pay from"><MasterSelect kind="bank" newOnServer value={bank} onChange={v => { setBank(v); setPayM('') }} testid="pay-bank">{banks(idx.data.accounts).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect></Field>
        <Field label="Payment date"><input type="date" value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} /></Field>
        <Field label="Amount" hint={tf('Open: {amt}', { amt: fmtAED(openDue) })}><input type="number" min={0} step="0.01" value={shown} placeholder={due.toFixed(2)} onChange={e => { setAmt(e.target.value); setAsAdvance(false) }} data-testid="pay-amount" /></Field>
        <Field label="Reference" hint={t('Cheque no. or transfer reference')}><input value={ref} onChange={e => setRef(e.target.value)} maxLength={60} data-testid="pay-ref" /></Field>
        {onAccount && myBranches.length > 1 && <Field label="Branch"><select value={branchId} onChange={e => setBranchId(e.target.value)} data-testid="pay-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
        {server && cvs && <Field label="Paid by" hint={payM ? undefined : t('From the account it is paid from')}><PayMethodSelect value={payMethod} onChange={setPayM} blank={acctMethod ? undefined : 'Not known'} testid="pay-method" /></Field>}
      </div>
      {server && payMethod && <CashVatNote date={date} method={payMethod} supplierId={sup} billIds={plan.rows.map(r => r.id)} amount={payAmt} testid="pay-cash-vat" />}
      {server && sup && !billId && <AgainstPick side="supplier" onAccount={onAccount} noneOpen={!open.length} onChange={v => { setWantAccount(v); setAsAdvance(false) }} testid="pay" />}
      {excess > 0.005 && <div className="approval-box pending" data-testid="pay-excess"><div className="ab-head"><b>{fmtAED(excess)} more than {picking ? 'the bills picked' : 'the open bills'}</b></div>
        <p className="small">{open.length ? <>{fmtAED(due)} settles {pickedN === 1 ? 'the bill' : `the ${pickedN} bills`}. The rest is paid in advance</> : <>The supplier has no open bill, so all of it is paid in advance</>}: it stays on the supplier's account and is set off against their next bill, or refunded by them.</p>
        <label className="check-row"><input type="checkbox" checked={asAdvance} onChange={e => setAsAdvance(e.target.checked)} data-testid="pay-as-advance" /> Pay {fmtAED(excess)} as an advance to the supplier</label>
        {open.length > 0 && <p className="small muted">Or lower the amount to {fmtAED(due)}.</p>}
        </div>}
      {od.overdrawn && <div className="approval-box pending" data-testid="pay-overdraft"><div className="ab-head"><b>{tf('This payment takes {account} below zero', { account: `${bank} · ${idx.data.accounts.find(a => a.code === bank)?.name ?? ''}` })}</b></div>
        <p className="small">{tx('Balance now')}: <b data-testid="pay-overdraft-before">{fmtAED(od.before)}</b> · {tx('After this payment')}: <b className="neg" data-testid="pay-overdraft-after">{fmtAED(od.after)}</b></p>
        {funded && <p className="small"><Btn size="sm" onClick={() => setBank(funded.code)} data-testid="pay-from-funded">{tf('Pay from {account} instead', { account: `${funded.code} · ${tAccount(funded.name)}` })}</Btn> <span className="muted">{tf('It holds {amt}.', { amt: fmtAED(funded.balance) })}</span></p>}
        <label className="check-row"><input type="checkbox" checked={odOk} onChange={e => setOdOkFor(e.target.checked ? `${bank}|${payAmt}` : '')} data-testid="pay-overdraft-ok" /> {tx('Pay it anyway: the account goes overdrawn')}</label>
        <p className="small muted">{tx('Or pay from another account, or lower the amount.')}</p></div>}
      {onAccount && <Section title="On account">
        <p data-testid="pay-account-note">{!open.length && <>{tx('No open bills.')} </>}{tx('The whole amount is kept on the supplier\'s account. Set it against their bills later: open this payment, or choose it on their next bill.')}</p>
        {open.length > 0 && <p className="small muted" data-testid="pay-left-open">{tf('Their open bills ({n}, {amt}) stay as they are until then.', { n: open.length, amt: fmtAED(openDue) })}</p>}
      </Section>}
      {!onAccount && <Section title={tf('Open bills ({n})', { n: open.length })}>
        <table className="dt" data-testid="pay-bills"><thead><tr><th aria-label={tAttr('Pick')} /><th>{tx('Bill')}</th><th>{tx('Supplier invoice')}</th><th>{tx('Due')}</th><th className="num">{tx('Balance')}</th><th className="num">{tx('Amount to pay')}</th></tr></thead>
          <tbody>{open.map(b => <tr key={b.id}><td><input type="checkbox" checked={ticked.includes(b.id)} onChange={e => tick(b.id, e.target.checked)} aria-label={tf('Pay {no}', { no: b.no })} data-testid={`pay-tick-${b.no}`} /></td><td>{b.no}</td><td>{b.supplierRef}</td><td className={b.dueDate < today() ? 'neg' : ''}>{fmtDate(b.dueDate)}</td><td className="num">{fmtAED(billBalance(b))}{b.fx && <div className="muted small" data-testid={`pay-fx-${b.no}`}>{fmtFx(round2(billBalance(b) / b.fx.rate), b.fx.currency)}</div>}</td>
            <td className="num"><input type="number" min={0} step="0.01" max={billBalance(b)} className="pick-amt" value={typed[b.id] ?? ''} placeholder={plan.byRow ? '' : (plan.rows.find(r => r.id === b.id)?.amount.toFixed(2) ?? '')} onChange={e => typeRow(b.id, e.target.value)} aria-label={`Amount to pay on ${b.no}`} data-testid={`pay-row-amt-${b.no}`} /></td></tr>)}</tbody></table>
        {plan.error && <p className="small bad-text" role="alert" data-testid="pay-pick-error">{plan.error}</p>}
        {open.length > 1 && <p className="small muted">{tx('Tick bills to pay them; leave all unticked to pay the bills due first. Type an amount in a row to pay only that much on it; a ticked row left blank is paid in full.')}</p>}
      </Section>}
      {!onAccount && open.filter(b => b.fx && !b.hold).map(b => <div key={b.id} data-testid={`pay-foreign-${b.no}`}><p className="small muted">{b.no} is in {b.fx!.currency}: pay it in {b.fx!.currency} at today's rate here, and the exchange difference is posted for you.</p><ForeignPanel kind="bill" id={b.id} /></div>)}
      {att.picker}
    </Drawer>
  )
}

export function PaymentView({ id }: { id: string }) {
  const { idx, openDrawer, can, server } = useApp()
  const p = idx.data.payments.find(x => x.id === id)
  if (!p) return <Drawer title="Payment not found"><p>This payment no longer exists.</p></Drawer>
  const acc = idx.data.accounts.find(a => a.code === p.bankAccount)
  // a deposit or a payment on account belongs to no sale or purchase yet, so it has no steps to follow
  const progressOf = p.allocations.length > 0 && p.kind !== 'payroll' && can('finance', 'view') && { type: p.kind === 'receipt' ? 'customer_receipt' as const : 'supplier_payment' as const, id: p.id }
  const party = p.kind === 'receipt' ? idx.customers.get(p.partyId)?.name : p.kind === 'supplier' ? idx.suppliers.get(p.partyId)?.name : 'Employees (WPS salary transfer)'
  return (
    <Drawer wide top={p.kind === 'receipt' ? <Btn icon={<Eye size={16} />} onClick={() => printReceipt(idx.data, p.id)} data-testid="receipt-print">Preview / PDF</Btn> : p.kind === 'supplier' ? <Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, paymentVoucherView(p))} data-testid="payment-print">{tx('Preview / PDF')}</Btn> : undefined} del={p.kind === 'receipt' ? { type: 'customer_receipt', id: p.id } : p.kind === 'supplier' ? { type: 'supplier_payment', id: p.id } : undefined} title={<>{p.no} <StatusBadge status={p.reversed ? 'Reversed' : 'Paid'} /></>} subtitle={<>{p.kind === 'receipt' ? 'Customer receipt' : p.kind === 'supplier' ? 'Supplier payment' : 'Salary payment'} · {party}</>}
      head={<ProgressStrip items={[['Date', fmtDate(p.date)], ['Amount', <span key="a"><b>{fmtAED(p.amount)}</b>{p.fx && p.fx.currency !== currencyCode() && <span className="muted small" data-testid="pay-fx-amount"> · {fmtFx(p.fx.amount, p.fx.currency)} at {p.fx.rate}</span>}</span>], ...(p.method ? [['Paid by', <span key="m" data-testid="pay-method-shown">{tx(PAY_METHOD_LABEL[p.method])}</span>] as [string, React.ReactNode]] : []), [p.kind === 'receipt' ? 'Received into' : 'Paid from', `${acc?.code} · ${acc?.name}`], ['Reference', p.ref]]} of={progressOf} testid="payment-progress" />}>
      {p.allocations.length > 0 && <Section title="Allocated to">{p.allocations.map(a => {
        const inv = idx.data.invoices.find(i => i.id === a.docId), bill = idx.data.bills.find(b => b.id === a.docId)
        return <div key={a.docId} className="wh-row"><button className="link" onClick={() => openDrawer(inv ? { kind: 'invoice', id: inv.id } : { kind: 'bill', id: a.docId })}>{inv?.no ?? bill?.no}</button><span><FxAmt aed={a.amount} fx={(inv ?? bill)?.fx} testid={`pay-fx-alloc-${inv?.no ?? bill?.no}`} /></span></div>
      })}</Section>}
      {(p.kind === 'receipt' || p.kind === 'supplier') && (() => {
        // what the payment settled and what is left over as an advance (UAT review F09)
        const allocated = round2(p.allocations.reduce((t, a) => t + a.amount, 0)), left = round2(p.amount - allocated)
        // the money kept on account is on Customer or Supplier Advances: its panel sets it against invoices or bills
        const held = left > 0.005 && !p.reversed ? heldOnAccount(idx.data, p) : undefined, free = held?.free ?? 0
        if (held) return <div className="totals" data-testid="pay-split"><span>{tf('Allocated {amt}', { amt: fmtAED(allocated) })}</span>{left - free > 0.005 && <span data-testid="pay-split-used">{tf('Used since {amt}', { amt: fmtAED(round2(left - free)) })}</span>}
          <span className={free > 0.005 ? 'warn' : ''}>{tf('Unallocated {amt}', { amt: fmtAED(free) })}</span>{free <= 0.005 && <span className="small muted">{tx('All of it is used.')}</span>}
          {server && can('finance', 'post') && free > 0.005 && <Btn size="sm" variant="primary" onClick={() => openDrawer({ kind: 'deposit', side: p.kind === 'receipt' ? 'customer' : 'supplier', id: held.id })} data-testid="pay-allocate">{p.kind === 'receipt' ? 'Set against invoices' : 'Set against bills'}</Btn>}</div>
        return <div className="totals" data-testid="pay-split"><span>Allocated {fmtAED(allocated)}</span><span className={left > 0.005 ? 'warn' : ''}>Unallocated {fmtAED(Math.max(0, left))}</span>
          {left > 0.005 && <span className="small muted">{p.kind === 'supplier' ? 'Paid in advance to the supplier: set off against their next bill.' : "Kept on the customer's account as an advance: set off against their next invoice."}</span>}</div>
      })()}
      {p.kind === 'payroll' && <p><button className="link" onClick={() => openDrawer({ kind: 'payroll', id: p.partyId })}>{tx('Open payroll run')}</button></p>}
      {(p.kind === 'receipt' || p.kind === 'supplier') && <Attachments docType={p.kind === 'receipt' ? 'customer_receipt' : 'supplier_payment'} docId={p.id} canAdd={can('finance', 'create')} />}
      {(p.kind === 'receipt' || p.kind === 'supplier') && <RelatedDocs type={p.kind === 'receipt' ? 'receipt' : 'payment'} id={p.id} />}
      {(p.kind === 'receipt' || p.kind === 'supplier') && <DocNotes kind={p.kind === 'receipt' ? 'customer_receipt' : 'supplier_payment'} id={p.id} />}
      <RecordDetails><Section title="Finance posting"><Postings sourceId={p.id} /></Section>
      {(p.kind === 'receipt' || p.kind === 'supplier') && <History docId={p.id} kind={p.kind === 'receipt' ? 'customer_receipt' : 'supplier_payment'} />}</RecordDetails>
    </Drawer>
  )
}

export function JournalView({ id }: { id: string }) {
  const { idx, can, server } = useApp()
  // 26 Dec: a journal that is not in the list on this screen (an older one, or one posted by depreciation or a disposal) is read from the server
  const here = idx.data.journals.find(x => x.id === id), known = !!here
  const [far, setFar] = useState<{ id: string; j: (ManualJournal & { manual: boolean }) | null } | null>(null)
  useEffect(() => {
    if (known || !server || !id) return
    let on = true
    oneJournalOnServer(id).catch(() => null).then(j => { if (on) setFar({ id, j }) })
    return () => { on = false }
  }, [id, known, server])
  const away = !here && far?.id === id ? far.j : null, manual = !away || away.manual
  const j = here ?? away
  if (!j && server && id && far?.id !== id) return <Drawer title="Journal"><p className="muted">{tx('Loading…')}</p></Drawer>
  if (!j) return <Drawer title="Journal not found"><p>This journal no longer exists.</p></Drawer>
  // one cost centre on every line reads as the journal's; else each line shows its own
  const jCcs = new Set(j.lines.map(l => l.costCentre ?? '')), jCc = jCcs.size === 1 ? [...jCcs][0] : ''
  const total = round2(j.lines.reduce((s, l) => s + l.debit, 0)), fxTotal = j.fx ? round2(j.fx.lines.reduce((s, l) => s + l.debit, 0)) : 0
  return <Drawer wide copy={manual ? undefined : null} top={<Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, journalView(j))} data-testid="journal-print">{tx('Preview / PDF')}</Btn>} del={manual ? { type: 'journal', id: j.id } : undefined} title={j.no} subtitle={tMemo(j.memo)}
    head={<DocFacts items={[['Date', fmtDate(j.date)], ['Type', !manual ? tx('Automatic entry') : j.auto ? tx('Recurring or opening entry') : tx('Manual journal')], ['Lines', j.lines.length], ...(server ? [['Cost centre', <CostCentreShown key="cc" cc={jCc} lines={j.lines.map((l, i) => ({ key: i, name: `${l.account} ${tAccount(idx.data.accounts.find(a => a.code === l.account)?.name)}`, sub: l.debit ? `${tx('Debit')} ${fmtAED(l.debit)}` : `${tx('Credit')} ${fmtAED(l.credit)}`, cc: l.costCentre }))} testid="jv-cc-view" />] as [string, React.ReactNode]] : []), ['Total', <span key="t"><b>{fmtAED(total)}</b>{j.fx && <span className="muted small" data-testid="jv-fx-amount"> · <span className="fx-nowrap">{fmtFx(fxTotal, j.fx.currency)}</span></span>}</span>]]} />}>
    {j.fx && <><FxLine fx={j.fx} total={total} own={fxTotal} what="journal" />
      <FxJournalLines currency={j.fx.currency} testid="jv-fx-lines" lines={j.lines.map((l, i) => ({ account: l.account, debit: l.debit, credit: l.credit, fxDebit: j.fx!.lines[i]?.debit ?? 0, fxCredit: j.fx!.lines[i]?.credit ?? 0 }))} /></>}
    {away ? <JournalLines j={away} /> : <Postings sourceId={j.id} lineDetails />}
    {/* BRD v1.3, BR-79: the documents dropbox on the journal (the bill, the calculation behind an accrual) */}
    {manual && <Attachments docType="journal" docId={j.id} canAdd={can('finance', 'create') || can('finance', 'post')} />}
    {manual && <DocNotes kind="journal" id={j.id} />}
    {manual && <RecordDetails ledger={false}><History docId={j.id} kind="journal" /></RecordDetails>}</Drawer>
}

/** The entry of a journal read from the server, in the same table as Postings. */
function JournalLines({ j }: { j: ManualJournal }) {
  const { idx } = useApp()
  return <div className="postings"><div className="posting">
    <div className="posting-head"><b>{j.no}</b> · {fmtDate(j.date)} · {tMemo(j.memo)}</div>
    <table className="dt compact-table dt-stack" data-testid="jv-lines"><thead><tr><th>{tx('Account')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th></tr></thead>
      <tbody>{j.lines.map((l, i) => <tr key={i}><td>{l.account} {tAccount(idx.data.accounts.find(a => a.code === l.account)?.name)}</td>
        <td className="num" data-stack-label={tx('Debit')}>{l.debit ? fmtAED(l.debit) : ''}</td><td className="num" data-stack-label={tx('Credit')}>{l.credit ? fmtAED(l.credit) : ''}</td></tr>)}</tbody></table>
  </div></div>
}

export function JournalNew({ draft, start }: { draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const { idx, act, openDrawer, server, serverAct, prefs, branchesAllowed, toast } = useApp()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ date: string; memo: string; cc: string; branchId: string; lines: { account: string; debit: string; credit: string; note?: string; party?: string; tax?: string; cc?: string }[]; fxp: FxPick }>
  const [date, setDate] = useState(df.date ?? today())
  const [memo, setMemo] = useState(df.memo ?? '')
  const [cc, setCc] = useState(df.cc ?? '')
  const myBranches = idx.data.branches.filter(b => branchesAllowed === 'all' || branchesAllowed.includes(b.id))
  const [branchId, setBranchId] = useState(df.branchId ?? (prefs.branch !== 'all' && myBranches.some(b => b.id === prefs.branch) ? prefs.branch : myBranches[0]?.id ?? ''))
  /* client notes 17 Dec: on the server each line may also have its own narration (6.3), the customer or supplier of a
   * receivable or payable line (6.2) and the tax code of an expense or asset line (6.1) */
  type JLine = { account: string; debit: string; credit: string; note?: string; party?: string; tax?: string; /** 29 Dec: its own cost centre, when it is not the journal's */ cc?: string }
  const [lines, setLines] = useState<JLine[]>(df.lines?.length ? df.lines : [{ account: '6300', debit: '', credit: '' }, { account: ACC.bank as string, debit: '', credit: '' }])
  const [fxp, setFxp] = useState<FxPick>(df.fxp ?? { currency: currencyCode(), rate: '' })
  const att = usePendingFiles('books')
  const jfr = pickRate(fxp)
  const taxCodes = useTaxCodes()
  const taxOptions = (taxCodes ?? []).filter(c => c.active && c.kind !== 'reverse')
  const accOf = (code: string) => idx.data.accounts.find(a => a.code === code)
  const partyKind = (code: string) => { const a = accOf(code); return a?.purpose === 'ar' ? 'customer' : a?.purpose === 'ap' ? 'supplier' : null }
  const taxable = (code: string) => { const a = accOf(code); return !!a && !a.purpose && !a.bank && (a.type === 'Expense' || a.type === 'Asset') }
  const vatOf = (l: JLine) => { if (!server || !l.tax || !taxable(l.account)) return 0; const r = rateOf(taxCodes, l.tax) ?? 0; return round2((Number(l.debit || 0) + Number(l.credit || 0)) * r) } // rateOf is already a fraction (0.05)
  const vatDr = round2(lines.reduce((s, l) => s + (Number(l.debit || 0) > 0 ? vatOf(l) : 0), 0)), vatCr = round2(lines.reduce((s, l) => s + (Number(l.credit || 0) > 0 ? vatOf(l) : 0), 0))
  const dr = round2(lines.reduce((s, l) => s + Number(l.debit || 0), 0) + vatDr), cr = round2(lines.reduce((s, l) => s + Number(l.credit || 0), 0) + vatCr)
  // what the books take: each line at the rate, so the total here is the total of the lines once saved and posted
  const booksDr = jfr ? round2(inBooks(lines.flatMap(l => { const debit = Number(l.debit || 0), credit = Number(l.credit || 0), v = vatOf(l); return [{ debit, credit }, ...(v ? [debit > 0 ? { debit: v, credit: 0 } : { debit: 0, credit: v }] : [])] }), jfr).reduce((s, l) => s + l.debit, 0)) : dr
  const grid = useRef<HTMLTableElement>(null); useLineUndo(lines, setLines, grid)
  const set = (i: number, k: keyof JLine, v: string) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'account' && v !== l.account ? { party: undefined, tax: undefined } : {}) } : l)))
  // client notes 17 Dec (6.4): "Make this recurring": posted now, then repeated from the next date on the schedule
  const [rec, setRec] = useState<{ on: boolean; frequency: Frequency; end: string }>({ on: false, frequency: 'Monthly', end: '' })
  const missingParty = lines.findIndex(l => (Number(l.debit || 0) || Number(l.credit || 0)) && partyKind(l.account) && !l.party)
  const serverLines = () => lines.map(l => ({ account: l.account, debit: Number(l.debit || 0), credit: Number(l.credit || 0), ...(l.party && partyKind(l.account) ? { partyId: l.party } : {}), ...(l.tax && taxable(l.account) ? { taxCode: l.tax } : {}), ...(l.note?.trim() ? { narration: l.note.trim() } : {}), ...(l.cc ? { costCentre: l.cc } : {}) }))
  const saveOnServer = () => {
    if (missingParty >= 0) { toast('err', tf('Line {n}: choose the {who} for {acc}.', { n: missingParty + 1, who: tx(partyKind(lines[missingParty]!.account)!), acc: accOf(lines[missingParty]!.account)?.name ?? lines[missingParty]!.account })); return }
    if (rec.on && rec.end && rec.end <= date) { toast('err', tx('The recurring end date must be after the journal date.')); return }
    const jl = serverLines()
    const post = () => journalOnServer({ date, narration: memo, branchId, costCentre: cc || undefined, lines: jl, ...(fxp.currency !== currencyCode() ? { fx: { currency: fxp.currency, rate: Number(fxp.rate) } } : {}) })
    // PROfix save concept (BR-104 stage 3): Save keeps a draft; a recurring journal is set up and posted at once, as before
    const keep = () => asDraft({ docType: 'journal', form: { date, memo, cc, branchId, lines, fxp }, summary: { amount: booksDr, date, text: memo.trim() }, edit: draft, files: id => att.uploadTo('posting_draft', id) }, post)
    const repeat = () => recurringOnServer(undefined, { name: memo.trim() || tx('Recurring journal'), kind: 'journal', frequency: rec.frequency, start: nextDate(date, rec.frequency), end: rec.end || undefined, branchId, memo: memo.trim(), journal: jl.filter(l => l.debit || l.credit).map(l => ({ ...l, ...(l.costCentre || cc ? { costCentre: l.costCentre || cc } : {}) })), ...(fxp.currency !== currencyCode() ? { fx: { currency: fxp.currency, rate: Number(fxp.rate) } } : {}) })
    // Workflow Studio 1B: where the journal needs approval it is kept as a draft and sent, and the repeat is set up all the same
    const postNow = async () => { try { return await post() } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'approval_required') throw e
      const k = await keep() as unknown
      if (isDraftSaved(k)) { if (!k.waiting) k.waiting = (await submitPostingDraftOnServer(k.postingDraft.id)).waiting; const p = await repeat(); toast('ok', tf('Set to repeat {f}: profile {no}, next on {d}.', { f: tx(rec.frequency.toLowerCase()), no: p.no, d: fmtDate(nextDate(date, rec.frequency)) })) }
      return k as Awaited<ReturnType<typeof post>> } }
    void serverAct(() => rec.on ? postNow() : keep(), r => `Journal ${r.docNo} posted.`)
      .then(async r => {
        if (!r) return
        await att.uploadTo('journal', r.sourceId)
        if (rec.on) {
          const made = await serverAct(repeat,
            p => tf('Set to repeat {f}: profile {no}, next on {d}.', { f: tx(rec.frequency.toLowerCase()), no: p.no, d: fmtDate(nextDate(date, rec.frequency)) }))
          if (!made) toast('err', tf('Journal {no} is posted, but the repeat was not set up. Set it up under Finance > Recurring Transactions.', { no: r.docNo }))
        }
        openDrawer({ kind: 'journal', id: r.sourceId }, true)
      })
  }
  const save = () => { if (server) return saveOnServer(); let id = ''; if (act(d => { id = addJournal(d, { date, memo, lines: lines.map(l => ({ account: l.account, debit: Number(l.debit || 0), credit: Number(l.credit || 0) })), costCentre: cc || undefined, ...(fxp.currency !== currencyCode() ? { fx: { currency: fxp.currency, rate: Number(fxp.rate) } } : {}) }).id }, 'Journal posted.')) openDrawer({ kind: 'journal', id }, true) }
  const vatShown = server && lines.some(l => taxable(l.account))
  return (
    <Drawer wide title={draftTitle(draft, 'journal', 'New journal entry')} subtitle="For accruals, corrections and costs without a document. Debits must equal credits."
      footer={<Actions>{fxp.currency === currencyCode() ? <span className={dr === cr && dr > 0 ? 'pos' : 'neg'} data-testid="jv-diff">{tx('Debits')} {fmtAED(dr)} · {tx('Credits')} {fmtAED(cr)}{vatDr || vatCr ? ` · ${tx('VAT included')} ${fmtAED(round2(vatDr + vatCr))}` : ''}{dr !== cr ? ` · ${tx('difference')} ${fmtAED(round2(dr - cr))}` : ''}</span>
        : <span className={dr === cr && dr > 0 ? 'pos' : 'neg'} data-testid="jv-diff">{tx('Debits')} {fmtFx(dr, fxp.currency)} · {tx('Credits')} {fmtFx(cr, fxp.currency)}{dr !== cr ? ` · ${tx('difference')} ${fmtFx(round2(dr - cr), fxp.currency)}` : ''}{jfr ? <span className="muted"> · = {fmtAED(booksDr)}</span> : null}</span>}<SaveNeeds needs={[!(dr > 0 || cr > 0) && 'an amount']} /><Btn perm={['finance', 'post']} variant="primary" disabled={!(dr > 0 || cr > 0)} onClick={save} data-testid="jv-save">{tx(rec.on ? 'Post and set to repeat' : server ? 'Save' : 'Post journal')}</Btn></Actions>}>
      <div className="form-grid"><Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field><Field label="Description"><input value={memo} onChange={e => setMemo(e.target.value)} placeholder={tAttr('e.g. DEWA bill for November')} data-testid="jv-memo" /></Field>
        {server && <Field label="Cost centre" hint="For every line; split it with By line"><CostCentreField value={cc} onChange={setCc} blank="None" testid="jv-cc" lines={lines.map((l, i) => ({ key: i, name: `${l.account} ${tAccount(accOf(l.account)?.name)}`, sub: Number(l.debit) ? `${tx('Debit')} ${fmtFx(Number(l.debit), fxp.currency)}` : Number(l.credit) ? `${tx('Credit')} ${fmtFx(Number(l.credit), fxp.currency)}` : '', cc: l.cc, set: (v: string) => set(i, 'cc', v) }))} /></Field>}
        {server ? myBranches.length > 1 && <Field label="Branch" hint="Income and expense lines are reported under it"><MasterSelect kind="branch" value={branchId} onChange={setBranchId} testid="jv-branch">{myBranches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</MasterSelect></Field>
          : <Field label="Cost centre" hint="Income and expense lines are reported under it"><select value={cc} onChange={e => setCc(e.target.value)} data-testid="jv-cc"><option value="">{tx('Head Office (default)')}</option>{costCentres(idx.data).filter(c => c.id !== HO).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <CurrencyPicker value={fxp} onChange={setFxp} date={date} testid="jv" /></div>
      <table className="dt jv-table line-cards" ref={grid}><thead><tr><th>{tx('Account')}</th>{server && <th>{tx('Line narration')}</th>}{vatShown && <th>{tx('Tax code')}</th>}<th className="num">{tx('Debit')}{fxp.currency !== currencyCode() ? ` (${fxp.currency})` : ''}</th><th className="num">{tx('Credit')}{fxp.currency !== currencyCode() ? ` (${fxp.currency})` : ''}</th>{vatShown && <th className="num">{tx('VAT')}</th>}<th /></tr></thead>
        <tbody>{lines.map((l, i) => { const pk = server ? partyKind(l.account) : null; return <tr key={i}>
          <td className="lc-item"><MasterSelect kind="account" newOnServer value={l.account} onChange={v => set(i, 'account', v)} aria-label={tf('Account line {n}', { n: i + 1 })}>{idx.data.accounts.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</MasterSelect>
            {pk && <div className="jv-party"><MasterSelect kind={pk} value={l.party ?? ''} onChange={v => set(i, 'party', v)} aria-label={tf(pk === 'customer' ? 'Customer line {n}' : 'Supplier line {n}', { n: i + 1 })} testid={`jv-party-${i}`} required>
              <option value="">{tx(pk === 'customer' ? 'Choose customer…' : 'Choose supplier…')}</option>{(pk === 'customer' ? idx.data.customers : idx.data.suppliers).filter(c => !c.inactive || c.id === l.party).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></div>}</td>
          {server && <td data-label={tx('Line narration')}><input value={l.note ?? ''} maxLength={300} onChange={e => set(i, 'note', e.target.value)} placeholder={memo || tx('Same as the description')} aria-label={tf('Narration line {n}', { n: i + 1 })} data-testid={`jv-note-${i}`} /></td>}
          {vatShown && <td data-label={tx('Tax code')}>{taxable(l.account) ? <WrapSelect value={l.tax ?? ''} onChange={e => set(i, 'tax', e.target.value)} aria-label={tf('Tax code line {n}', { n: i + 1 })} data-testid={`jv-tax-${i}`}><option value="">{tx('No VAT')}</option>{taxOptions.map(c => <option key={c.code} value={c.code}>{taxLabel(c, tx)}</option>)}</WrapSelect> : <span className="muted small">—</span>}</td>}
          <td className="num" data-label={`${tx('Debit')}${fxp.currency !== currencyCode() ? ` (${fxp.currency})` : ''}`}><input type="number" min={0} step="0.01" className="amt" value={l.debit} onChange={e => set(i, 'debit', e.target.value)} aria-label={tf('Debit line {n}', { n: i + 1 })} data-testid={`jv-dr-${i}`} /></td>
          <td className="num" data-label={`${tx('Credit')}${fxp.currency !== currencyCode() ? ` (${fxp.currency})` : ''}`}><input type="number" min={0} step="0.01" className="amt" value={l.credit} onChange={e => set(i, 'credit', e.target.value)} aria-label={tf('Credit line {n}', { n: i + 1 })} data-testid={`jv-cr-${i}`} /></td>
          {vatShown && <td className="num" data-label={tx('VAT')} data-testid={`jv-vat-${i}`}>{vatOf(l) ? (fxp.currency === currencyCode() ? fmtAED(vatOf(l)) : fmtFx(vatOf(l), fxp.currency)) : ''}</td>}
          <td className="lc-remove">{lines.length > 2 && <button className="icon-btn" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} aria-label={tf('Remove line {n}', { n: i + 1 })}><Trash2 size={16} /></button>}</td></tr> })}</tbody></table>
      <button className="link small" data-grid-add="" onClick={() => setLines(ls => [...ls, { account: '6700', debit: '', credit: '' }])}><Plus size={13} /> {tx('Add line')}</button>
      {vatShown && (vatDr > 0 || vatCr > 0) && <p className="small muted" data-testid="jv-vat-note">{tf('VAT of {v} goes to VAT Input and is counted in the VAT return (box 9). The amounts typed are before VAT.', { v: fmtAED(round2(vatDr + vatCr)) })}</p>}
      {server && !draft && <div className="jv-recur" data-testid="jv-recur">
        <label className="check-row"><input type="checkbox" checked={rec.on} onChange={e => setRec({ ...rec, on: e.target.checked })} data-testid="jv-recur-on" /> {tx('Make this recurring')}</label>
        {rec.on && <div className="form-grid">
          <Field label="Repeats"><select value={rec.frequency} onChange={e => setRec({ ...rec, frequency: e.target.value as Frequency })} data-testid="jv-recur-freq">{FREQUENCIES.map(f => <option key={f} value={f}>{tx(f)}</option>)}</select></Field>
          <Field label="Until" hint="Blank: no end date"><input type="date" value={rec.end} min={date} onChange={e => setRec({ ...rec, end: e.target.value })} data-testid="jv-recur-end" /></Field>
          <p className="small muted" data-testid="jv-recur-note">{(() => { const ds = upcoming({ nextRun: nextDate(date, rec.frequency), frequency: rec.frequency, end: rec.end || undefined, status: 'Active' }, rec.end ? 120 : 3)
            return ds.length ? tf('Posted now for {d0}, then on {ds}{more}. Manage it under Finance > Recurring Transactions.', { d0: fmtDate(date), ds: ds.map(fmtDate).join(', '), more: rec.end ? ` (${ds.length + 1} ${tx('in all')})` : ' …' }) : tx('No date after this one before the end date.') })()}</p>
        </div>}
      </div>}
      {att.picker}
    </Drawer>
  )
}

/** 'Received, not yet billed' opened: the goods receipts that no bill covers yet, each with its own Create bill. */
export function WaitingReceipts() {
  const { idx, openDrawer } = useApp()
  const rows = waitingReceipts(idx, today())
  const total = round2(rows.reduce((s, r) => s + r.value, 0))
  return (
    <Drawer title="Received, not yet billed" subtitle={rows.length ? `${rows.length} goods receipt${rows.length === 1 ? '' : 's'} waiting for the supplier's bill, ${fmtAED(total)} at order cost` : 'Every goods receipt has a bill.'}>
      {rows.length ? <table className="dt compact-table" data-testid="grni-list"><thead><tr><th>{tGoods('Receipt')}</th><th>{tx('Supplier')}</th><th>{tx('Received')}</th><th className="num">{tx('Value')}</th><th /></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}><td>{r.no}<div className="muted small"><button type="button" className="link" onClick={() => openDrawer({ kind: 'po', id: r.poId })}>{r.poNo}</button></div></td>
          <td className="wrap">{idx.suppliers.get(r.supplierId)?.name ?? ''}</td><td>{fmtDate(r.date)}</td><td className="num">{fmtAED(round2(r.value))}</td>
          <td><Btn size="sm" perm={['finance', 'create']} onClick={() => openDrawer({ kind: 'bill-new', poId: r.poId })} data-testid={`grni-bill-${r.id}`}>Create bill</Btn></td></tr>)}</tbody></table>
        : <p className="muted">Nothing is waiting: every goods receipt has a bill.</p>}
    </Drawer>
  )
}
