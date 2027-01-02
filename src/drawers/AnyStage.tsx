import { docPictures } from '../components/ItemPicture'
import { CostCentreField, saleCc } from '../components/CostCentreField'
import { DocNotes } from '../components/DocNotes'
import { Packs } from '../components/Packs'
import { BatchBoxes, LotGapNote, LotLines } from '../components/BatchBoxes'
import { lotGap, type Lot } from '../lib/lots'
import { BatchPick } from '../components/BatchPick'
import { fitPick, type OutBatch } from '../lib/batchPick'
import { AdjustTotals, adjustSum, useAdjust, type AdjustForm } from '../components/Adjust'
import { advancesTaken, useBillAdvances } from './Advance'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { itemFactsOf } from '../lib/itemFacts'
import { DescBox } from '../components/DescBox'
import { grnBilling } from '../lib/grnBilling'
import { RelatedDocs } from './Related'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { compound, compoundHint } from '../lib/units'
import { draftTitle, keptDate } from '../lib/draftTitle'
import { DraftsFrom, useDraftsFrom } from './PostingDraft'
import { buyTaxDefault, rateOf, saleTaxDefault, taxChoices, useTaxCodes } from '../lib/taxCodes'
import { t as tx, tAccount, tMemo, tAttr } from '../lib/i18n'
import { PendingForParty } from './CombinePending'
import { Attachments, usePendingFiles } from '../components/Attachments'
// Start a purchase or a return at any stage (9 Dec): a goods receipt without a purchase order, the bill for goods
// received that way, and returns to a supplier or from a customer without their order or invoice. Server mode only:
// the demo keeps its documents-from-documents flow.
import { useEffect, useState } from 'react'
import { Eye, PackageCheck, Undo2, FileText, Truck } from 'lucide-react'
import { printView } from '../lib/printDoc'
import { goodsReceiptView } from '../lib/officePaper'
import { useApp } from '../lib/store'
import type { LineDisc, SalesOrder } from '../lib/types'
import { PurchaseChain } from './Chain'
import { StatusBadge, Drawer, Field, Section } from '../components/ui'
import { Btn, LineEditor, Actions, Postings, type EditLine, lineDesc } from './common'
import type { DrawerSpec } from '../lib/store'
import { t as tr, tf } from '../lib/i18n'
import { SelCheck } from '../components/Selection'
import { pageState, toggle as toggleSel } from '../lib/selection'
/** An open order's state, as the receipt screen names it. */
const PO_STATE: Record<string, string> = { open: 'Pending receipt', partly_received: 'Partly received', draft: 'Draft' }
import { MasterSelect } from '../components/MasterSelect'
import { FxAmt } from './Fx'
import { useAdvancePick, type AdvanceForm } from './AdvancePick'
import { useSalePay, type SalePayForm } from './SalePay'
import { useLandedCharges, type LandedValue } from './LandedCharges'
import { ItemLink, ProfileLink } from '../components/ProfileLink'
import { api, deliveryNoteOnServer, goodsReceiptOnServer, openPOLinesOnServer, multiReceiptOnServer, type LandedMade, type SOpenPOLine, billReceiptOnServer, directPurchaseReturnOnServer, directCreditNoteOnServer, invoiceSOEditedOnServer, isReturnRequest, asDraft, type DraftEdit } from '../lib/server'
import { WarrantyTick } from './ReturnRequest'
import { fmtAED, fmtDate, fmtQty, round2, today, round4 } from '../lib/util'
import { VAT_RATE, customerDiscount, key, priceFor } from '../lib/engine'
import { mayDeliverShort, numbered, shortForDelivery } from '../lib/noStock'
import { ShortStockNote } from '../components/ShortStock'
import { unbilledReceipts } from '../lib/accounting'
import { deliversAlone, receivesAlone } from '../lib/docOrder'
import { RecordDetails } from '../components/RecordDetails'
import { History } from '../components/Approvals'
import { frozen } from '../lib/freeze'
import { FrozenBanner, PartyRating } from './PartyRating'
import { PartyDetails } from './PartyDetails'

/** The ledger entry a server document posted, read from the server. */
export function ServerPostings({ sourceId, sourceIds, empty }: { sourceId?: string; sourceIds?: string[]; empty?: string }) {
  const { idx } = useApp()
  type PRow = { docNo: string; date: string; narration: string; account: string; debit: string; credit: string; branchId?: string }
  const [rows, setRows] = useState<PRow[] | null>(null)
  // several documents can post for one (review 11 Dec, problem 17): a transfer's dispatch and each receipt, or an
  // order's goods receipts and bills; each journal is shown under its own heading
  const ids = [...new Set(sourceIds ?? (sourceId ? [sourceId] : []))]
  const key = ids.join('|')
  useEffect(() => {
    let on = true
    Promise.all(ids.map(id => api<PRow[]>('GET', `/journals?sourceId=${encodeURIComponent(id)}`).catch(() => [] as PRow[])))
      .then(r => { if (on) setRows(r.flatMap(x => x ?? [])) })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, idx])
  if (!rows) return <p className="muted small">{tx('Loading…')}</p>
  if (!rows.length) return <p className="muted small">{empty ?? tx('No finance postings for this document.')}</p>
  const acc = new Map(idx.data.accounts.map(a => [a.code, a.name]))
  const groups = [...rows.reduce((m, l) => m.set(l.docNo, [...(m.get(l.docNo) ?? []), l]), new Map<string, PRow[]>()).values()]
    .sort((a, b) => String(a[0]!.date).slice(0, 10).localeCompare(String(b[0]!.date).slice(0, 10)) || a[0]!.docNo.localeCompare(b[0]!.docNo, 'en', { numeric: true }))
  return <div className="postings">{groups.map(g => <div key={g[0]!.docNo} className="posting"><div className="posting-head"><b>{g[0]!.docNo}</b> · {fmtDate(String(g[0]!.date).slice(0, 10))} · {tMemo(g[0]!.narration)}</div>
    <table className="dt compact-table dt-stack" data-testid="server-postings"><thead><tr><th>{tx('Account')}</th><th className="num">{tx('Debit')}</th><th className="num">{tx('Credit')}</th></tr></thead>
      {/* a journal with lines in two branches (an older transfer receipt: Inter-branch debited at one branch and credited
          at the other) names the branch on each line, so the pair reads as two branches' books, not as lines that cancel */}
      <tbody>{g.map((l, i) => <tr key={i}><td>{l.account} {tAccount(acc.get(l.account))}{new Set(g.map(x => x.branchId)).size > 1 && l.branchId ? <span className="muted"> · {idx.branches.get(l.branchId)?.name ?? l.branchId}</span> : null}</td><td className="num">{Number(l.debit) ? fmtAED(Number(l.debit)) : ''}</td><td className="num">{Number(l.credit) ? fmtAED(Number(l.credit)) : ''}</td></tr>)}</tbody></table></div>)}</div>
}

/** A linked document whose postings belong to this one's chain: its delivery notes and invoices, goods receipts and bills, and the
 *  payments against them. open: the panel it opens in, if it has one. */
export interface LinkedDoc { id: string; no: string; open?: DrawerSpec }
/**
 * The Finance posting section of a document that posts nothing itself, or not everything itself (UAT 11 Dec, 5c: sales orders,
 * purchase orders and transfers said "No finance postings yet" though their delivery notes, receipts, invoices and bills had
 * posted). Finance (who may read the ledger) sees the journals of the document and its linked documents, each under its own
 * number. Anyone else is told plainly where the postings sit, with each linked document named and opening where it can.
 * The demo keeps its illustrative postings, now including the linked documents' entries.
 */
export function LinkedPostings({ ownId, docs, what, none }: { ownId: string; docs: LinkedDoc[]; what: string
  /** what to say when nothing has posted yet, e.g. "Nothing posts for a sales order itself: its delivery notes and invoices post when they are made." */
  none: string }) {
  const { server, can, openDrawer } = useApp()
  if (!server) return <Postings sourceId={ownId} sourceIds={docs.map(x => x.id)} empty={none} />
  const named = docs.length > 0 && <span data-testid="postings-linked">{docs.map((x, i) => <span key={x.id}>{i ? ', ' : ''}{x.open ? <button className="link" onClick={() => openDrawer({ ...x.open!, keep: true } as DrawerSpec)}>{x.no}</button> : <b>{x.no}</b>}</span>)}</span>
  if (can('finance', 'view')) return <>
    {docs.length > 0 && <p className="muted small" data-testid="postings-where">{tr('The postings of this {what} are on its linked documents:').replace('{what}', tr(what))} {named}</p>}
    <ServerPostings sourceIds={[ownId, ...docs.map(x => x.id)]} empty={tr(none)} />
  </>
  return <p className="muted small" data-testid="postings-where">{docs.length ? <>{tr('The postings of this {what} are on its linked documents:').replace('{what}', tr(what))} {named}. {tr('The ledger itself is open to Finance.')}</> : tr(none)}</p>
}

/** The stores this user may work in, with the one in view first. */
function useMyStores() {
  const { idx, prefs, branchesAllowed } = useApp()
  const whs = idx.data.warehouses.filter(w => branchesAllowed === 'all' || branchesAllowed.includes(w.branchId))
  const first = prefs.warehouse !== 'all' && whs.some(w => w.id === prefs.warehouse) ? prefs.warehouse : whs[0]?.id ?? ''
  return { whs, first }
}

/** The landed costs a receipt brought with it, for the message after posting. */
export const landedSaid = (v?: LandedMade[]) => v?.length ? ` ${tf('Landed costs added: {list}.', { list: v.map(x => x.chargeBillNo ? tf('{no} (bill {bill})', { no: x.docNo, bill: x.chargeBillNo }) : tf('{no} (owed on {account})', { no: x.docNo, account: x.payableAccount ?? '' })).join(', ') })}` : ''

/** A goods receipt without a purchase order: the supplier, the store, and the items at their cost. */
export function GRNNew({ supplierId, draft, start }: { supplierId?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const { idx, serverAct, openDrawer, busy } = useApp()
  const { whs, first } = useMyStores()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ sup: string; wh: string; dn: string; lines: EditLine[]; landed: LandedValue }>
  // raised from the supplier's screen (10 Dec): the supplier is filled in
  const [sup, setSup] = useState(df.sup ?? supplierId ?? '')
  const [wh, setWh] = useState(df.wh ?? first)
  const [dn, setDn] = useState(df.dn ?? '')
  const [lines, setLines] = useState<EditLine[]>(df.lines ?? [])
  // BR-79: the supplier's delivery note or invoice, attached while receiving
  const att = usePendingFiles('buy')
  const net = round2(lines.reduce((s, l) => s + l.qty * (l.amount ?? 0), 0))
  // client 26 Dec: freight, customs and clearing go with this receipt too, as on a receipt of an order
  const landed = useLandedCharges({ on: true, initial: df.landed, lines: lines.map((l, i) => ({ key: String(i), sku: l.sku, qty: l.qty, cost: l.amount ?? 0 })) })
  const gap = lotGap(idx.data, idx.items, lines)
  // Workflow Studio 2A: a branch that takes the bill first receives nothing before it
  const alone = receivesAlone(idx.data, idx.whs.get(wh)?.branchId)
  const ready = !!sup && !!wh && lines.some(l => l.sku && l.qty > 0) && alone && !landed.gap && !gap
  // PROfixs save concept (BR-104 stage 3): Save keeps a draft; Submit brings the stock in
  const save = () => void serverAct(() => asDraft({ docType: 'grn', form: { sup, wh, dn, lines, landed: landed.value }, summary: { party: idx.data.suppliers.find(x => x.id === sup)?.name ?? '', amount: net, date: today(), text: [dn.trim(), lines.filter(l => l.sku).map(l => `${l.qty} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
    () => goodsReceiptOnServer({ supplierId: sup, wh, deliveryNote: dn, extra: lines.map(l => ({ sku: l.sku, qty: l.qty, cost: l.amount ?? 0, lot: l.lot, ...lineDesc(l) })), landed: landed.value })),
    r => `Goods received into ${idx.whs.get(wh)?.name} (${r.docNo}).${landedSaid(r.landed)} Bill them from the receipt when the supplier's invoice comes.`)
    .then(async r => { if (r) { await att.uploadTo('goods_receipt', r.id); openDrawer({ kind: 'grn', id: r.id }, true) } })
  return (
    <Drawer wide title={draftTitle(draft, 'goods receipt', 'New goods receipt without a purchase order')} subtitle="For goods that arrive with no order behind them. The stock comes in at the cost entered; bill it from the receipt later."
      footer={<Actions><Btn perm={draft?.amend ? undefined : ['procurement', 'post']} variant="primary" icon={<PackageCheck size={16} />} title={landed.gap || gap || undefined} disabled={busy || !ready} onClick={save} data-testid="grn-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Supplier" required><MasterSelect kind="supplier" value={sup} onChange={setSup} testid="grn-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.filter(s => !s.inactive).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{sup && <><PartyDetails type="suppliers" id={sup} /><PartyRating type="suppliers" id={sup} /></>}</Field>
        <Field label="Received into" required><MasterSelect kind="warehouse" value={wh} onChange={setWh} testid="grn-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Supplier delivery note"><input value={dn} onChange={e => setDn(e.target.value)} placeholder={tAttr('Optional')} data-testid="grn-dn" /></Field>
      </div>
      {!alone && <div className="info-note" data-testid="grn-not-first">{tf('At {wh} the supplier bill comes before the goods. Enter the bill with these items; it brings them into the store.', { wh: idx.whs.get(wh)?.name ?? '' })}{' '}
        <button className="link" onClick={() => openDrawer({ kind: 'bill-new', ...(sup ? { supplierId: sup } : {}) }, true)} data-testid="grn-to-bill">{tx('New supplier bill')}</button></div>}
      {sup && !draft?.amend && <PendingForParty kind="receive" partyId={sup} />}
      <Section title="Items received">
        <LineEditor lots wh={wh} side="buy" party={sup || undefined} lines={lines} onChange={setLines} amountLabel="Cost" defaultAmount={it => it.cost} />
        <div className="totals"><b>{tx('Net (before VAT)')} {fmtAED(net)}</b></div>
      </Section>
      {landed.section()}
      {att.picker}
      <p className="muted small">Services and non-stock items are recorded as received and go straight to cost; stock items come into the store.</p>
    </Drawer>
  )
}

/**
 * BR-40 / BR-63: one delivery that brings goods of several open orders of one supplier. Tick the orders that came,
 * change any quantity (less for a part delivery), and post one goods receipt. D8: the orders go together only when
 * they are from the same supplier, for the same branch and store, in the same currency; the others are shown greyed
 * with the reason. Each order keeps its own received quantities and status.
 */
export function GRNMulti({ supplierId, poId, fromForm, draft }: { supplierId?: string; poId?: string; fromForm?: boolean; draft?: DraftEdit } = {}) {
  const df = (draft?.form ?? {}) as { sup?: string; picked?: string[]; offLines?: string[]; qty?: Record<string, string>; lots?: Record<string, Lot>; dn?: string; landed?: LandedValue }
  const { idx, serverAct, openDrawer, closeAllDrawers, busy, refreshTick, amending } = useApp()
  const start = poId ? idx.data.pos.find(p => p.id === poId) : undefined
  const [sup, setSup] = useState(df.sup ?? start?.supplierId ?? supplierId ?? '')
  const [got, setGot] = useState<{ sup: string; rows: SOpenPOLine[] } | null>(null)
  const rows = !sup ? [] : got?.sup === sup ? got.rows : null
  const [picked, setPicked] = useState<string[]>(df.picked ?? (poId ? [poId] : []))
  const [qty, setQty] = useState<Record<string, string>>(df.qty ?? {})
  const [lots, setLots] = useState<Record<string, Lot>>(df.lots ?? {})
  const [dn, setDn] = useState(df.dn ?? '')
  const att = usePendingFiles('buy')
  useEffect(() => {
    if (!sup) return
    let on = true
    openPOLinesOnServer({ supplierId: sup }, amending).then(r => { if (on) setGot({ sup, rows: r }) }, () => { if (on) setGot({ sup, rows: [] }) })
    return () => { on = false }
  }, [sup, refreshTick, amending])
  const pickSupplier = (v: string) => { setSup(v); setPicked([]); setQty({}); setLots({}); setOffLines(new Set()) }
  const orders = [...new Map((rows ?? []).map(r => [r.poId, r])).values()]
  const first = orders.find(o => o.poId === picked[0])
  // D8: what keeps an order off this receipt, once the first order is chosen
  const clash = (o: SOpenPOLine, base: SOpenPOLine | undefined) => !base || o.poId === base.poId ? '' : o.branchId !== base.branchId ? 'another branch' : o.wh !== base.wh ? `delivered to ${o.whName}` : (o.currency ?? '') !== (base.currency ?? '') ? `in ${o.currency ?? 'the base currency'}` : ''
  const why = (o: SOpenPOLine) => clash(o, first)
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  // BR-63, BR-66: the header box ticks every order that can go with the first one ticked (or with the first listed, when
  // none is ticked yet); orders that cannot go together are never ticked by it. Ticked again, it clears them all.
  const fits = orders.filter(o => !clash(o, first ?? orders[0]))
  const ordersState = pageState(new Set(picked), fits.map(o => o.poId))
  const pickAll = () => { if (ordersState === 'all') { setPicked([]); setOffLines(new Set()) } else setPicked(p => [...p, ...fits.map(o => o.poId).filter(id => !p.includes(id))]) }
  // BR-63: specific lines of a ticked order. Every line of a ticked order starts ticked; a line unticked is left off the
  // receipt (it stays open on its order), which is the same as receiving 0 of it but says so plainly.
  const [offLines, setOffLines] = useState<ReadonlySet<string>>(() => new Set(df.offLines ?? []))
  const k = (r: SOpenPOLine) => `${r.poId}:${r.lineNo}`
  const q = (r: SOpenPOLine) => qty[k(r)] !== undefined ? Number(qty[k(r)]) || 0 : Number(r.toReceive)
  const chosen = (rows ?? []).filter(r => picked.includes(r.poId))
  const lineOn = (r: SOpenPOLine) => !offLines.has(k(r))
  const sending = chosen.filter(lineOn)
  const linesState = pageState(new Set(sending.map(k)), chosen.map(k))
  const value = round2(sending.reduce((t, r) => t + q(r) * Number(r.netUnit), 0))
  // client 26 Dec: "multi PO to single GRN: landed cost column is missing": the charges, and each line's share of them
  const landed = useLandedCharges({ on: true, initial: df.landed, lines: sending.map(r => ({ key: k(r), sku: r.sku, qty: q(r), cost: Number(r.netUnit) })) })
  const over = sending.find(r => q(r) > Number(r.toReceive) + 1e-9 || q(r) < 0)
  const gap = lotGap(idx.data, idx.items, sending.map(r => ({ sku: r.sku, qty: q(r), lot: lots[k(r)], on: r.docNo })))
  const ready = picked.length > 0 && sending.some(r => q(r) > 0) && !over && !gap && !landed.gap
  // PROfixs save concept (BR-104 stage 3): Save keeps a draft; Submit brings the stock in
  const save = () => void serverAct(() => asDraft({ docType: 'grn', form: { multi: true, sup, picked, offLines: [...offLines], qty, lots, dn, landed: landed.value },
    summary: { party: idx.data.suppliers.find(x => x.id === sup)?.name ?? '', amount: value, date: today(), text: [dn.trim(), [...new Set(sending.filter(x => q(x) > 0).map(x => x.docNo))].join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id), closeForm: fromForm }, () => multiReceiptOnServer({ deliveryNote: dn, lines: sending.map(r => ({ poId: r.poId, lineNo: r.lineNo, qty: q(r), ...(lots[k(r)]?.batch ? { batch: lots[k(r)]! } : {}) })), landed: landed.value })),
    r => `Goods received into ${first?.whName ?? ''} (${r.docNo}) against ${[...new Set(sending.filter(x => q(x) > 0).map(x => x.docNo))].join(', ')}.${landedSaid(r.landed)}`)
    .then(async r => { if (r) { await att.uploadTo('goods_receipt', r.id); if (fromForm) closeAllDrawers(); openDrawer({ kind: 'grn', id: r.id }, !fromForm) } })
  const unit = (r: SOpenPOLine) => r.uom && Number(r.uomFactor) !== 1 ? ` (${+(Number(r.toReceive) / Number(r.uomFactor)).toFixed(4)} ${r.uom})` : ''
  return (
    <Drawer xwide dirty={picked.length > 0} title={draftTitle(draft, 'goods receipt', 'Receive several orders together')} subtitle="One delivery with goods of several open orders of one supplier: tick the orders, change any quantity, and save one goods receipt."
      footer={<Actions><Btn perm={['procurement', 'post']} variant="primary" icon={<PackageCheck size={16} />} title={landed.gap || gap || undefined} disabled={busy || !ready} onClick={save} data-testid="grn-multi-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Supplier" required><MasterSelect kind="supplier" value={sup} onChange={pickSupplier} testid="grn-multi-supplier"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.filter(s => !s.inactive).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>{sup && <PartyRating type="suppliers" id={sup} />}</Field>
        <Field label="Supplier delivery note"><input value={dn} onChange={e => setDn(e.target.value)} placeholder={tAttr('Optional')} data-testid="grn-multi-dn" /></Field>
      </div>
      {sup && rows === null && <p className="muted" aria-busy="true">Loading open orders…</p>}
      {sup && rows && !orders.length && <p className="muted" data-testid="grn-multi-none">No open order of this supplier is waiting for goods in your branches.</p>}
      {orders.length > 0 && <Section title="Open orders of this supplier">
        <p className="muted small">Orders go on one receipt only when they are for the same branch and store and in the same currency. The first order ticked decides.</p>
        <table data-qcols="7" className="dt line-cards lc-pick" data-testid="grn-multi-orders"><thead><tr><th className="sel-cell"><SelCheck state={ordersState} onChange={pickAll} disabled={!fits.length} label={tr('Select every order that can go on this receipt')} testid="grn-multi-pick-all" /></th><th>{tr('Purchase order')}</th><th>{tr('Date')}</th><th>{tr('Expected')}</th><th>{tr('Deliver to')}</th><th>{tr('Status')}</th><th>{tr('Still to receive')}</th></tr></thead>
          <tbody>{orders.map(o => { const off = why(o); return <tr key={o.poId} className={off ? 'muted' : undefined} data-testid={`grn-multi-po-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.poId)} disabled={!!off && !picked.includes(o.poId)} onChange={() => toggle(o.poId)} aria-label={`Receive ${o.docNo}`} data-testid={`grn-multi-pick-${o.docNo}`} /></td>
            <td className="lc-info lc-name"><button className="link" onClick={() => openDrawer({ kind: 'po', id: o.poId })}>{o.docNo}</button>{off && <div className="small" data-testid={`grn-multi-off-${o.docNo}`}>Not with {first?.docNo}: {off}</div>}</td>
            <td data-label={tr('Date')}>{fmtDate(o.date)}</td><td data-label={tr('Expected')}>{o.expected ? fmtDate(o.expected) : '-'}</td><td data-label={tr('Deliver to')}>{o.whName}{o.currency ? ` · ${o.currency}` : ''}</td><td data-label={tr('Status')} data-testid={`grn-multi-status-${o.docNo}`}>{PO_STATE[o.status] ?? o.status}</td>
            <td className="small lc-info" data-label={tr('Still to receive')}>{(rows ?? []).filter(r => r.poId === o.poId).map(r => `${fmtQty(Number(r.toReceive))} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>
      </Section>}
      {chosen.length > 0 && <Section title="Quantities received">
        <p className="small" data-testid="grn-multi-lines-count">{tf('{n} of {m} lines selected for this receipt', { n: sending.length, m: chosen.length })}</p>
        <table data-qcols="6 7 8 9" className="dt line-cards lc-pick" data-testid="grn-multi-lines"><thead><tr><th className="sel-cell"><SelCheck state={linesState} onChange={() => setOffLines(linesState === 'all' ? new Set(chosen.map(k)) : new Set())} label={tr('Select every line')} testid="grn-multi-lines-all" /></th><th>{tr('Purchase order')}</th><th>{tr('Item')}</th><ItemHeads /><th className="num">{tr('Ordered')}</th><th className="num">{tr('Received')}</th><th className="num">{tr('Still to receive')}</th><th className="num">{tr('Receive now')}</th><th className="num">{tr('Cost')}</th><th className="num">{tr('Landed cost')}</th><th className="num">{tr('Cost per unit after')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} className={lineOn(r) ? undefined : 'muted'} data-testid={`grn-multi-line-${r.docNo}-${r.lineNo}`}>
            <td className="sel-cell"><SelCheck state={lineOn(r)} onChange={() => setOffLines(s => toggleSel(s, k(r)))} label={`${tr('Receive')} ${r.docNo} ${tr('line')} ${r.lineNo}`} testid={`grn-multi-line-on-${r.docNo}-${r.lineNo}`} /></td>
            <td className="lc-info lc-name">{r.docNo} · {r.lineNo}</td><td className="lc-info"><b>{r.sku}</b> <span className="muted">{r.name}</span></td><ItemCols sku={r.sku} desc={r.description} />
            <td className="num" data-label={tr('Ordered')}><span>{fmtQty(Number(r.qty))}<Packs sku={r.sku} qty={Number(r.qty)} /></span></td><td className="num" data-label={tr('Received')}>{fmtQty(Number(r.received))}</td><td className="num" data-label={tr('Still to receive')}><span>{fmtQty(Number(r.toReceive))}{compoundHint(idx.items.get(r.sku), Number(r.toReceive)) ? <Packs sku={r.sku} qty={Number(r.toReceive)} /> : <span className="muted small">{unit(r)}</span>}</span></td>
            <td className="num lc-info" data-label={tr('Receive now')}><input type="number" className="amt" min={0} max={Number(r.toReceive)} disabled={!lineOn(r)} value={qty[k(r)] ?? r.toReceive.replace(/\.?0+$/, '')} onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`Receive quantity for ${r.docNo} line ${r.lineNo}`} data-testid={`grn-multi-qty-${r.docNo}-${r.lineNo}`} />
              {lineOn(r) && <BatchBoxes sku={r.sku} qty={q(r)} lot={lots[k(r)]} onChange={lot => setLots(x => ({ ...x, [k(r)]: lot }))} testid="grn-multi" id={`${r.docNo}-${r.lineNo}`} label={`${r.docNo} line ${r.lineNo}`} />}</td>
            <td className="num" data-label={tr('Cost')}>{fmtAED(Number(r.netUnit))}</td>
            <td className="num" data-label={tr('Landed cost')} data-testid={`grn-multi-landed-${r.docNo}-${r.lineNo}`}>{fmtAED(landed.share(k(r)))}</td>
            <td className="num" data-label={tr('Cost per unit after')} data-testid={`grn-multi-after-${r.docNo}-${r.lineNo}`}>{fmtAED(lineOn(r) && q(r) > 0 ? round2(Number(r.netUnit) + landed.share(k(r)) / q(r)) : Number(r.netUnit))}</td></tr>)}</tbody></table>
        <div className="totals"><b>Value received {fmtAED(value)}</b>{landed.total > 0 && <> <b data-testid="grn-multi-with-landed">{tf('With landed costs {amt}', { amt: fmtAED(round2(value + landed.total)) })}</b></>}</div>
        {over && <p className="field-error" data-testid="grn-multi-over">{over.sku} on {over.docNo}: only {fmtQty(Number(over.toReceive))} is still to receive.</p>}
        <LotGapNote gap={gap} testid="grn-multi-lot-gap" />
        <p className="muted small">Enter less for a part delivery, or 0 for a line that did not come. The rest stays open on its order. Stock comes in at each order's cost after discounts, with its share of any landed costs.</p>
        {landed.section(false)}
      </Section>}
      {sup && att.picker}
    </Drawer>
  )
}

/** One goods receipt as posted, with the bill for its lines that are not on an order. */
export function GRNView({ id, draft }: { id: string; draft?: DraftEdit }) {
  const { idx, serverAct, openDrawer, busy, can } = useApp()
  const g = idx.data.grns?.find(x => x.id === id)
  // 22 Dec: the receipt's own bill is saved as a draft; Edit on that draft opens the receipt again, with what was typed
  const df = (draft?.form ?? {}) as Partial<{ ref: string; qty: Record<number, string>; price: Record<number, string>; adj: AdjustForm; adv: Record<string, string> }>
  const waits = useDraftsFrom(id, draft?.id)
  const [ref, setRef] = useState(df.ref ?? '')
  const [qty, setQty] = useState<Record<number, string>>(df.qty ?? {})
  const [price, setPrice] = useState<Record<number, string>>(df.price ?? {})
  const rateFor = useItemRate('buy', g?.supplierId)
  const adj = useAdjust(df.adj) // client 26 Dec: discount on the whole bill and round-off
  const toBillNow = (g?.lines ?? []).filter(l => l.poLineNo === null && l.toBill > 0)
  const billSum = adjustSum(toBillNow.map(l => ({ net: (qty[l.lineNo!] !== undefined ? Number(qty[l.lineNo!]) || 0 : l.toBill) * (price[l.lineNo!] !== undefined ? Number(price[l.lineNo!]) || 0 : l.cost), rate: rateFor(l.sku) })), adj)
  // client, 26 Dec: an advance on account can be tagged on this bill too (its goods are on no order, so nothing goes by itself)
  const adv = useBillAdvances({ supplierId: g?.supplierId ?? '', poIds: [], saved: df.adv, total: billSum.total })
  if (!g) return <Drawer title="Goods receipt not found"><p>This receipt no longer exists.</p></Drawer>
  const po = g.poId ? idx.data.pos.find(p => p.id === g.poId) : undefined
  // client feedback 16 Dec (3a/3b): each line's amount also in the currency of the order it came in on
  const lineFx = (poId?: string) => (poId ? idx.data.pos.find(p => p.id === poId) : po)?.fx
  const billable = g.lines.filter(l => l.poLineNo === null && l.toBill > 0)
  const canBill = billable.length > 0 && can('finance', 'create') && !waits.some(d => d.docType === 'bill')
  // the order (or the first of several orders) on this receipt with goods received and not billed yet
  // round 6 (15 Dec): a receipt of several orders opens one bill with every one of its orders still to bill ticked,
  // not the one-order bill showing only the first of them
  const ordersToBill = g.lines.some(l => l.poLineNo !== null) ? [...new Set([g.poId, ...(g.orders ?? []).map(o => o.id)].filter((x): x is string => !!x))].filter(pid => unbilledReceipts(idx.data, pid).length > 0) : []
  const orderToBill = ordersToBill[0]
  // client feedback 16 Dec (2.4): freight, customs duty and clearing are added from the receipt itself, while it has none yet
  // (26 Dec: also on a receipt of several orders, and on one without an order)
  const landedNow = !!idx.data.landedReceipts?.some(x => x.id === g.id) && (can('procurement', 'post') || can('procurement', 'create'))
  // what each line took of the landed costs already on this receipt
  const vouchers = (idx.data.landedCosts ?? []).filter(v => v.receiptId === g.id)
  const landedOf = (l: typeof g.lines[number]) => round2(vouchers.flatMap(v => v.alloc).filter(a => a.sku === l.sku && (l.poLineNo !== null ? a.poLineNo === l.poLineNo && (a.poId ?? g.poId) === (l.poId ?? g.poId) : a.poLineNo == null && a.lineNo === l.lineNo)).reduce((t, a) => t + (a.amount ?? 0), 0))
  const q = (n: number, left: number) => qty[n] !== undefined ? Number(qty[n]) || 0 : left
  const pr = (n: number, cost: number) => price[n] !== undefined ? Number(price[n]) || 0 : cost
  const billNet = billSum.net
  const bill = () => void serverAct(() => asDraft({ docType: 'bill', form: { from: 'grn', fromId: g.id, ref, qty, price, adj: adj.form, adv: adv.typed, shown: billable.map(l => ({ sku: l.sku, qty: q(l.lineNo!, l.toBill), price: pr(l.lineNo!, l.cost) })).filter(l => l.qty > 0) }, edit: draft, over: !draft,
    summary: { party: idx.suppliers.get(g.supplierId)?.name ?? '', amount: billSum.total, date: today(), text: [ref.trim(), g.no].filter(Boolean).join(' · ') } }, () => billReceiptOnServer({ advances: adv.body, supplierId: g.supplierId, supplierInvoiceNo: ref, ...adj.sent, lines: billable.map(l => ({ receiptId: g.id, lineNo: l.lineNo!, qty: q(l.lineNo!, l.toBill), price: pr(l.lineNo!, l.cost) })) })),
    r => `Bill ${r.docNo} posted for ${fmtAED(Number(r.total))}.${advancesTaken(r.advances)}`).then(r => { if (r && draft?.amend) { openDrawer({ kind: 'bill', id: r.id }, true); return } if (r) { setRef(''); setQty({}); setPrice({}) } })
  const amend = !!draft?.amend // its posted bill, opened again with Edit: only the bill's form, without the receipt's own buttons
  return (
    <Drawer wide linesWide aside={docPictures(idx, g.lines)} top={amend ? undefined : <Btn icon={<Eye size={16} />} onClick={() => printView(idx.data, goodsReceiptView(g))} data-testid="grn-print">{tx('Preview / PDF')}</Btn>} del={amend ? undefined : { type: 'goods_receipt', id: g.id }} title={amend ? draftTitle(draft, 'supplier bill', '') : <>{g.no} <span data-testid="grn-status"><StatusBadge status={grnBilling(idx.data.grns ?? [], idx.data.pos).get(g.id) ?? 'Received'} /></span></>} subtitle={<><ProfileLink type="suppliers" id={g.supplierId} /></>}
      // the same progress steps as the other panels (problem 29); UAT 11 Dec: the purchase chain's one stepper (Order, Receipt, Bill, Payment)
      head={<PurchaseChain here="receipt" facts={[['Received on', fmtDate(g.date)], ['Warehouse', idx.whs.get(g.wh)?.name], [g.orders ? 'Purchase orders' : 'Purchase order', g.orders ? <span data-testid="grn-orders">{g.orders.map((o, i) => <span key={o.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'po', id: o.id })}>{o.docNo}</button></span>)}</span> : po ? po.no : 'None: received without an order'], ['Supplier delivery note', g.deliveryNote || '-']]} receiptId={g.id} poId={po?.id} billable={billable.length > 0} testid="grn-steps" />}
      // BRD v1.2, BR-55: from the goods receipt straight to its supplier bill, while any of its order goods are still to bill (the
      // bill opens with the order's received, unbilled lines); gone once they are billed. Goods off an order bill below.
      footer={amend ? undefined : po || orderToBill || landedNow ? <Actions>
        {landedNow && <Btn icon={<PackageCheck size={16} />} onClick={() => openDrawer({ kind: 'lcv-new', receiptNo: g.no, keep: true })} data-testid="grn-landed-cost">Add landed cost</Btn>}
        {orderToBill && <Btn perm={['finance', 'create']} variant="primary" icon={<FileText size={16} />} onClick={() => openDrawer(ordersToBill.length > 1 ? { kind: 'bill-multi', supplierId: g.supplierId, poIds: ordersToBill, keep: true } : { kind: 'bill-new', poId: orderToBill, keep: true })} data-testid="grn-bill-order">Record supplier bill</Btn>}
        {po && <Btn onClick={() => openDrawer({ kind: 'po', id: po.id })} data-testid="grn-open-po">{tf('Open order {no}', { no: po.no })}</Btn>}</Actions> : undefined}>
      {!draft && <DraftsFrom rows={waits} />}
      <Section title="Lines" className="lines-lead">
        <div className="dt-scroll lines-scroll"><table data-qcols="5" className="dt dt-stack" data-testid="grn-lines"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th>{tx('From')}</th><th className="num">{tx('Qty')}</th><th className="num">{tx('Cost')}</th><th className="num">{tx('Value')}</th>{vouchers.length > 0 && <><th className="num">{tx('Landed cost')}</th><th className="num">{tx('Cost per unit after')}</th></>}<th className="num">{tx('Billed')}</th></tr></thead>
          <tbody>{g.lines.map((l, i) => <tr key={i}><td className="nm-cell"><b><ItemLink sku={l.sku} /></b> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.description} />
            <td>{l.poLineNo !== null ? (g.orders && l.poNo ? `${l.poNo} · line ${l.poLineNo}` : 'Order line') : <span className="muted">Not on an order</span>}{l.uom && l.uomFactor ? <div className="muted small">{tr('Counted in')} {l.uom} ({l.uomFactor} {idx.items.get(l.sku)?.uom ?? ''})</div> : null}{l.mix ? <div className="muted small" data-testid={`grn-mix-${l.sku}`}>{tr('Mixed units')}: {compound(idx.items.get(l.sku), l.qty)}</div> : null}</td><td className="num"><span>{fmtQty(l.qty)}<Packs sku={l.sku} qty={l.qty} /></span><LotLines sku={l.sku} batches={l.batches} testid={`grn-lot-${l.sku}`} /></td><td className="num"><FxAmt aed={l.cost} fx={lineFx(l.poId)} testid={`grn-fx-cost-${l.sku}`} /></td><td className="num"><FxAmt aed={l.value} fx={lineFx(l.poId)} testid={`grn-fx-value-${l.sku}`} /></td>
            {vouchers.length > 0 && <><td className="num" data-testid={`grn-landed-${i}`}>{fmtAED(landedOf(l))}</td><td className="num" data-testid={`grn-after-${i}`}>{fmtAED(l.qty > 0 ? round2(l.cost + landedOf(l) / l.qty) : l.cost)}</td></>}
            <td className="num">{l.poLineNo !== null ? <span className="muted">on the order</span> : fmtQty(l.billed)}</td></tr>)}</tbody></table></div>
        {vouchers.length > 0 && <p className="small" data-testid="grn-landed-list">{tx('Landed costs')}: {vouchers.map((v, i) => <span key={v.id}>{i ? ', ' : ''}<button className="link" onClick={() => openDrawer({ kind: 'lcv', id: v.id })}>{v.no}</button> {fmtAED(round2(v.charges.reduce((t, c) => t + c.amount, 0)))}</span>)}</p>}
      </Section>
      {canBill && <Section title="Bill the supplier for these goods">
        {/* client feedback 16 Dec (4b): the supplier's invoice number first, above the lines */}
        <div className="form-grid"><Field label="Supplier invoice number" required><input value={ref} onChange={e => setRef(e.target.value)} data-testid="grn-bill-ref" /></Field></div>
        <div className="dt-scroll lines-scroll"><table data-qcols="4 5" className="dt dt-stack" data-testid="grn-bill"><thead><tr><th>{tx('Item')}</th><ItemHeads /><th className="num">{tx('Still to bill')}</th><th className="num">{tx('Bill now')}</th><th className="num">{tx('Price')}</th><th className="num">{tx('With tax')}</th></tr></thead>
          <tbody>{billable.map(l => <tr key={l.lineNo}><td className="nm-cell"><ItemLink sku={l.sku} bold /> <span className="muted">{idx.items.get(l.sku)?.name}</span></td><ItemCols sku={l.sku} desc={l.description} /><td className="num">{fmtQty(l.toBill)}</td>
            <td className="num"><input type="number" className="amt" min={0} max={l.toBill} value={qty[l.lineNo!] ?? l.toBill} onChange={e => setQty(x => ({ ...x, [l.lineNo!]: e.target.value }))} aria-label={`Bill quantity for ${l.sku}`} data-testid={`grn-bill-qty-${l.sku}`} /></td>
            <td className="num"><input type="number" className="amt" min={0} step={0.01} value={price[l.lineNo!] ?? round4(l.cost)} onChange={e => setPrice(x => ({ ...x, [l.lineNo!]: e.target.value }))} aria-label={`Bill price for ${l.sku}`} data-testid={`grn-bill-price-${l.sku}`} /></td><td className="num lc-incl" data-label={tx('With tax')}><WithTax bare sku={l.sku} excl={Number(price[l.lineNo!] ?? l.cost)} rate={rateFor(l.sku)} onExcl={v => setPrice(x => ({ ...x, [l.lineNo!]: String(v) }))} testid={`grn-bill-price-tax-${l.sku}`} /></td></tr>)}</tbody></table></div>
        <AdjustTotals sum={billSum} a={adj} id="grn-bill" testid="grn-bill-totals" />
        {adv.panel}
        <Actions><Btn perm={['finance', 'create']} variant="primary" icon={<FileText size={16} />} disabled={busy || !ref.trim() || billNet <= 0 || !!adv.problem} onClick={bill} data-testid="grn-bill-post">Save</Btn></Actions>
        <p className="muted small">A price above or below the receipt cost is posted as a price difference.</p>
      </Section>}
      {/* BRD v1.3, BR-79: the documents dropbox on the goods receipt (the supplier's delivery note, photos) */}
      <Attachments docType="goods_receipt" docId={g.id} canAdd={can('procurement', 'post') || can('procurement', 'create') || can('inventory', 'create')} />
      {/* 17 Dec: the receipt's system information (who received it, when) beside its ledger entries */}
      <RelatedDocs type="grn" id={g.id} />
      <DocNotes kind="goods_receipt" id={g.id} />
      <RecordDetails><Section title="Finance posting"><ServerPostings sourceId={g.id} /></Section><History docId={g.id} kind="goods_receipt" /></RecordDetails>
    </Drawer>
  )
}

/** A return without its source document: to a supplier (no purchase order) or from a customer (no invoice). */
export function DirectReturnNew({ kind, partyId, draft, start }: { kind: 'prn' | 'srn'; partyId?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> }) {
  const { idx, serverAct, openDrawer, busy } = useApp()
  const { whs, first } = useMyStores()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ party: string; wh: string; reason: string; warranty: boolean; lines: EditLine[]; adj: AdjustForm; cc: string }>
  const [cc, setCc] = useState(df.cc ?? '')
  const [party, setParty] = useState(df.party ?? partyId ?? '')
  const [wh, setWh] = useState(df.wh ?? first)
  const [reason, setReason] = useState(df.reason ?? '')
  const [warranty, setWarranty] = useState(df.warranty ?? false)
  const [lines, setLines] = useState<EditLine[]>(df.lines ?? [])
  const prn = kind === 'prn'
  const att = usePendingFiles(prn ? 'buy' : 'sell')
  const adj = useAdjust(df.adj) // client 26 Dec: discount on the whole note and round-off
  // client 17 Dec: a Tax code column on returns without a source document, as on the other sales and purchase screens;
  // each line starts on the item's code (zero rated for an export customer, reverse charge from an overseas supplier)
  const taxCodes = useTaxCodes()
  const pv = prn ? idx.data.suppliers.find(x => x.id === party)?.vatTreatment : idx.data.customers.find(x => x.id === party)?.vatTreatment
  const side = prn ? 'buy' as const : 'sell' as const
  const taxDefault = (it: import('../lib/types').Item | undefined, sku: string) => { const c = (it ?? idx.items.get(sku))?.taxCode; return prn ? buyTaxDefault(c, pv) : saleTaxDefault(c, pv) }
  const taxOk = (code: string) => !!taxCodes && taxChoices(taxCodes, side, pv).some(c => c.code === code)
  const lineTax = (l: EditLine) => l.tax && taxOk(l.tax) ? l.tax : taxDefault(undefined, l.sku)
  const lineRate = (l: EditLine) => { if (!taxCodes?.length) return VAT_RATE; const c = lineTax(l); return taxCodes.find(x => x.code === c)?.kind === 'reverse' ? 0 : rateOf(taxCodes, c) ?? 0 }
  const sum = adjustSum(lines.map(l => ({ net: l.qty * (l.amount ?? 0), rate: lineRate(l) })), adj)
  // goods a customer brings back come into stock: an item tracked by batch says which batch
  const gap = prn ? '' : lotGap(idx.data, idx.items, lines)
  const ready = !!party && !!wh && reason.trim().length >= 3 && lines.some(l => l.sku && l.qty > 0) && !gap
  const save = () => {
    const ls = lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.tax && taxOk(l.tax) ? { tax: l.tax } : {}), ...lineDesc(l) }))
    // PROfixs save concept (BR-104 stage 3): Save keeps a draft; Submit posts the return (or raises its return request)
    const keep = <T,>(fn: () => Promise<T>) => asDraft({ docType: prn ? 'purchase_return' : 'credit_note', form: { party, wh, reason, warranty, lines, cc, adj: adj.form }, summary: { party: (prn ? idx.data.suppliers : idx.data.customers).find(x => x.id === party)?.name ?? '', amount: sum.total, date: today(), text: [reason.trim(), lines.filter(l => l.sku).map(l => `${l.qty} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) }, fn)
    if (prn) void serverAct(() => keep(() => directPurchaseReturnOnServer({ costCentre: cc || undefined, supplierId: party, wh, reason, warranty, lines: ls, ...adj.sent })),
      r => `Return ${r.docNo} posted with debit note ${r.debitNoteNo}. ${fmtAED(Number(r.refundDue))} is held with the supplier to set against their bills.`)
      .then(async r => { if (r && isReturnRequest(r)) { await att.uploadTo('return_request', r.returnRequest.id); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, true); return } if (r) { await att.uploadTo('purchase_return', r.id); openDrawer({ kind: 'prn', id: r.id }, true) } })
    else void serverAct(() => keep(() => directCreditNoteOnServer({ costCentre: cc || undefined, customerId: party, wh, reason, warranty, lines: ls.map((l, i) => ({ ...l, lot: lines[i]!.lot })), ...adj.sent })),
      r => `Goods received back. Credit note ${r.docNo} issued; ${fmtAED(Number(r.refundDue))} is held as the customer's credit: Apply advance on their next invoice uses it.`)
      .then(async r => { if (r && isReturnRequest(r)) { await att.uploadTo('return_request', r.returnRequest.id); openDrawer({ kind: 'retreq', id: r.returnRequest.id }, true); return } if (r) { await att.uploadTo('credit_note', r.id); openDrawer({ kind: 'srn', id: r.id }, true) } })
  }
  return (
    <Drawer wide title={draftTitle(draft, prn ? 'purchase return' : 'sales return', prn ? 'New purchase return without a purchase order' : 'New sales return without an invoice')}
      subtitle={prn ? 'Goods go back to the supplier at the price they credit. The debit note is held with them to set against their bills.' : 'Goods come back into the store at their current cost. The credit note is held as the customer\'s credit.'}
      footer={<Actions><Btn perm={prn ? ['procurement', 'post'] : ['finance', 'create']} variant="primary" icon={<Undo2 size={16} />} title={gap || undefined} disabled={busy || !ready} onClick={save} data-testid={`${kind}-direct-save`}>Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label={prn ? 'Supplier' : 'Customer'} required>{prn
          ? <MasterSelect kind="supplier" value={party} onChange={setParty} testid="ret-party"><option value="">{tx('Choose…')}</option>{idx.data.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>
          : <MasterSelect kind="customer" value={party} onChange={setParty} testid="ret-party"><option value="">{tx('Choose…')}</option>{idx.data.customers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</MasterSelect>}{party && <PartyDetails type={prn ? 'suppliers' : 'customers'} id={party} />}</Field>
        <Field label={prn ? 'Goods leave from' : 'Goods come back to'} required><MasterSelect kind="warehouse" value={wh} onChange={setWh} testid="ret-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Reason" required wide><input value={reason} onChange={e => setReason(e.target.value)} placeholder={tAttr('e.g. damaged, wrong item, surplus')} data-testid="ret-reason" /></Field>
        <Field label="Cost centre"><CostCentreField value={cc} onChange={setCc} blank="Default" fallback={(prn ? idx.data.suppliers : idx.data.customers).find(x => x.id === party)?.costCentre} testid="ret-cc" /></Field>
        <WarrantyTick value={warranty} set={setWarranty} />
      </div>
      {/* Phase 3: goods from several invoices or orders of this party go back in one step */}
      {party && <PendingForParty kind={prn ? 'preturn' : 'creturn'} partyId={party} />}
      <Section title={prn ? 'Items going back' : 'Items coming back'}>
        <LineEditor lots={!prn} wh={wh} side={prn ? 'buy' : 'sell'} party={party || undefined} lines={lines} onChange={setLines} amountLabel={prn ? 'Price credited' : 'Price credited'} defaultAmount={it => prn ? it.cost : it.price}
          taxCol={taxCodes?.length ? { all: taxCodes, choices: taxChoices(taxCodes, side, pv), defaultFor: taxDefault, locked: prn && pv === 'overseas' } : undefined} />
        <AdjustTotals sum={sum} a={adj} id={`${kind}-direct`} testid={`${kind}-direct-totals`} grand={prn ? 'Debit note' : 'Credit note'} />
      </Section>
      {att.picker}
    </Drawer>
  )
}

/**
 * Invoice a sales order with changes (9 Dec: edit items freely when converting): each line delivered and not yet
 * invoiced at the quantity, rate and description wanted, lines left out, and items the order did not have. The order
 * itself is unchanged; what is left to invoice on it stays right.
 */
export interface InvEditForm { qty?: Record<number, string>; price?: Record<number, string>; desc?: Record<number, string>; gone?: Record<number, boolean>; extra?: EditLine[]; /** the customer's advances used on it (26 Dec) */ adv?: AdvanceForm; /** the sale type, and the payment of a cash sale (31 Dec) */ sale?: SalePayForm; /** the discount and round-off typed on it (26 Dec) */ adj?: AdjustForm
  /** client list 23 Dec (SI-03): created from this delivery note, which it bills first */ dn?: { id: string; no: string }
  /** 27 Dec: its goods go out with it, on their own delivery note (a delivered invoice opened again with Edit) */ withGoods?: boolean
  /** 27 Dec: the batches chosen for the goods that go out with it, by line */ batches?: Record<number, OutBatch[] | undefined> }
/** 27 Dec: Edit on a posted invoice made from its order, with only its own form: the order's other steps are not part of it. */
export function SOInvoiceAmend({ soId, draft }: { soId: string; draft: DraftEdit }) {
  const { idx, closeDrawer } = useApp()
  const so = idx.data.salesOrders.find(s => s.id === soId)
  const f = (draft.form ?? {}) as { mode?: string; inv?: InvEditForm; review?: { qty?: Record<string, number>; adv?: AdvanceForm; sale?: SalePayForm } }
  // delivered and invoiced together, in a form that could not be written again (a foreign currency): its own quantities
  const lines = (draft.payload as { lines?: { lineNo: number; qty: string | number }[] } | undefined)?.lines
  const start = f.mode !== 'both' ? f.inv : { withGoods: true, adv: f.review?.adv, sale: f.review?.sale,
    ...(lines ? { qty: Object.fromEntries(lines.map(l => [l.lineNo, String(l.qty)])), gone: Object.fromEntries((so?.serverFlow?.lines ?? []).filter(l => !lines.some(x => x.lineNo === l.lineNo)).map(l => [l.lineNo, true])) } : {}) }
  return <Drawer wide title={draftTitle(draft, 'sales invoice', '')} subtitle={so && <>{idx.customers.get(so.customerId)?.name} · {tf('from order {no}', { no: so.no })}</>}>
    {so ? <SOInvoiceEdit soId={soId} draft={draft} start={start} onDone={closeDrawer} /> : <p>{tx('Its order cannot be opened.')}</p>}
  </Drawer>
}
export function SOInvoiceEdit({ soId, ...rest }: { soId: string; onDone: () => void; draft?: DraftEdit; start?: InvEditForm }) {
  const { idx } = useApp()
  const so = idx.data.salesOrders.find(s => s.id === soId)
  return so?.serverFlow ? <SOInvoiceEditForm so={so} flow={so.serverFlow} {...rest} /> : null
}
function SOInvoiceEditForm({ so, flow, onDone, draft, start }: { so: SalesOrder; flow: NonNullable<SalesOrder['serverFlow']>; onDone: () => void; draft?: DraftEdit; start?: InvEditForm }) {
  const { idx, serverAct, openDrawer, busy } = useApp()
  const withGoods = !!start?.withGoods
  const rows = flow.lines.map(l => withGoods ? { ...l, toInvoice: l.toInvoice - (l.ahead ?? 0) + (l.kind === 'stock' ? l.toDeliver : 0), ahead: 0 } : l).filter(l => l.toInvoice > 0).map(l => ({ ...l, line: so.lines.find(x => x.sku === l.sku) }))
  const [qty, setQty] = useState<Record<number, string>>(start?.qty ?? {})
  const [price, setPrice] = useState<Record<number, string>>(start?.price ?? {})
  const [desc, setDesc] = useState<Record<number, string>>(start?.desc ?? {})
  const [gone, setGone] = useState<Record<number, boolean>>(start?.gone ?? {})
  const [extra, setExtra] = useState<EditLine[]>(start?.extra ?? [])
  const [picks, setPicks] = useState<Record<number, OutBatch[] | undefined>>(start?.batches ?? {})
  const rateFor = useItemRate('sell', so.customerId)
  const qOf = (r: typeof rows[number]) => gone[r.lineNo] ? 0 : qty[r.lineNo] !== undefined ? Number(qty[r.lineNo]) || 0 : r.toInvoice
  // 27 Dec: of the quantity billed, what goes out of the store with this invoice, and the batches it goes from
  const goes = (r: typeof rows[number]) => withGoods && r.kind === 'stock' ? Math.max(0, Math.min(qOf(r) - (r.toInvoice - r.toDeliver), r.toDeliver)) : 0
  const pickOn = (r: typeof rows[number]) => fitPick(picks[r.lineNo] ?? r.batches, goes(r), so.wh)
  const picksOn = () => { const on = rows.filter(r => pickOn(r).length); return on.length ? { batches: Object.fromEntries(on.map(r => [r.lineNo, pickOn(r)])) } : {} }
  // the order's own rate: its list price, before the discounts
  const rate0 = (r: typeof rows[number]) => (r.line as LineDisc | undefined)?.list ?? r.line?.price ?? 0
  const pOf = (r: typeof rows[number]) => price[r.lineNo] !== undefined ? Number(price[r.lineNo]) || 0 : rate0(r)
  // as the server works it out: at the order's rate a line keeps its share of the order's net, discount included; a rate typed here is the price itself
  const changed = (r: typeof rows[number]) => price[r.lineNo] !== undefined && pOf(r) !== rate0(r)
  // before its share of the order's discount on the whole order, which is shown (and can be changed) under the lines
  const shareOf = (r: typeof rows[number], q: number) => !changed(r) && r.line?.qty ? round2(((r.line as LineDisc).docShare ?? 0) * q / r.line.qty) : 0
  const orderNet = (r: typeof rows[number], q: number) => round2((r.line?.lineNet != null && r.line.qty ? round2(r.line.lineNet * q / r.line.qty) : round2(q * (r.line?.price ?? 0))) + shareOf(r, q))
  const offOf = (r: typeof rows[number]) => { const g = rate0(r) * (r.line?.qty ?? 0); return g > 0 && !changed(r) ? Math.round((1 - orderNet(r, r.line!.qty) / g) * 1000) / 10 : 0 }
  // each line in whole fils, and its VAT too, as the invoice is posted
  const nets = [...rows.map(r => changed(r) ? round2(qOf(r) * pOf(r)) : orderNet(r, qOf(r))), ...extra.map(l => round2(l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100)))]
  // client 26 Dec: the order's discount in proportion and, on the invoice that completes it, what is left of its round-off; both can be typed over
  const completes = flow.lines.every(l => { const r = rows.find(x => x.lineNo === l.lineNo); return Math.abs((r ? qOf(r) : 0) - ((r?.line ?? so.lines.find(x => x.sku === l.sku))?.qty ?? 0) + (l.invoiced ?? 0)) < 1e-9 })
  const adj = useAdjust(start?.adj, { docDisc: round2(rows.reduce((t, r) => t + shareOf(r, qOf(r)), 0)), roundOff: completes ? so.roundOffLeft : 0 })
  const sum = adjustSum([...rows.map((r, i) => ({ net: nets[i]!, share: shareOf(r, qOf(r)), rate: rateFor(r.sku, r.line?.tax) })), ...extra.map((l, i) => ({ net: nets[rows.length + i]!, rate: rateFor(l.sku, l.tax) }))], adj)
  const net = sum.net
  const over = rows.find(r => qOf(r) > r.toInvoice)
  // Workflow Studio 2A: goods still in the store may be invoiced where the invoice comes first
  const someAhead = rows.some(r => (r.ahead ?? 0) > 0)
  // client 26 Dec: the advance of this order by itself, one received on account when it is tagged here
  const adv = useAdvancePick({ customerId: so.customerId, soIds: [so.id], branchId: idx.whs.get(so.wh)?.branchId ?? '', date: today(), total: sum.total, initial: start?.adv })
  const sale = useSalePay({ withType: true, total: round2(sum.total - adv.used), foreign: !!so.fx, initial: start?.sale })
  const ready = !over && net > 0 && !adv.gap && !sale.gap
  // 22 Dec (PROfixs save concept): kept as a draft; Submit raises the invoice
  const post = () => void serverAct(() => asDraft({ docType: 'invoice', form: { from: 'so', fromId: so.id, mode: 'inv', inv: { qty, price, desc, gone, extra, adv: adv.form, sale: sale.form, adj: adj.form, ...(start?.dn ? { dn: start.dn } : {}), ...(withGoods ? { withGoods, ...picksOn() } : {}) }, shown: [...rows, ...extra].map((r, i) => { const q = 'lineNo' in r ? qOf(r) : r.qty; const batches = 'lineNo' in r ? pickOn(r) : fitPick(r.batches, r.qty, so.wh); return { sku: r.sku, qty: q, price: q ? round2(nets[i] / q) : 0, ...(batches.length ? { batches } : {}) } }).filter(l => l.sku && l.qty > 0) }, edit: draft, over: !draft,
    summary: { party: idx.customers.get(so.customerId)?.name ?? '', amount: sum.total, date: today(), text: [so.no, ...(start?.dn ? [start.dn.no] : []), [...rows.map(r => ({ sku: r.sku, qty: qOf(r) })), ...extra].filter(l => l.sku && l.qty > 0).map(l => `${l.qty} × ${l.sku}`).join(', ')].join(' · ') } }, () => invoiceSOEditedOnServer(so.id, today(), rows.map(r => ({ lineNo: r.lineNo, qty: qOf(r), ...(price[r.lineNo] !== undefined ? { price: pOf(r) } : {}), ...(desc[r.lineNo] ? { description: desc[r.lineNo] } : {}), batches: pickOn(r) })),
    extra.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount ?? 0, ...(l.disc ? { disc: l.disc } : {}), ...lineDesc(l), batches: fitPick(l.batches, l.qty, so.wh) })), start?.dn?.id, adv.body, adj.sent, withGoods, { saleType: sale.saleType, payment: sale.body })),
    r => draft?.amend ? tf('Tax invoice {no} changed. The order is unchanged.', { no: r.docNo }) : `Tax invoice ${r.docNo} raised from ${so.no} with your changes${r.delivery ? `; items not on the order went out on ${r.delivery.docNo}` : ''}. The order is unchanged.`)
    .then(r => { if (r) { if (!draft?.amend) onDone(); openDrawer({ kind: 'invoice', id: r.id }, !!draft?.amend) } })
  return (
    <Section title={start?.dn ? tf('Create invoice from {dn}', { dn: start.dn.no }) : 'Invoice with changes'}>
      <p className="muted small" data-testid="so-inv-edit-note">{tx(withGoods ? 'Change the quantity, the rate or the description, leave lines out, or add items the order did not have. The goods go out with this invoice. The order keeps its own lines; what is still to deliver and invoice on it stays right.' : someAhead ? 'Change the quantity (up to what is still to invoice), the rate or the description, leave lines out, or add items the order did not have. Goods not yet sent stay in the store until their delivery note. The order keeps its own lines; what is still to invoice on it stays right.' : 'Change the quantity (up to what is delivered and not invoiced), the rate or the description, leave lines out, or add items the order did not have. The order keeps its own lines; what is still to invoice on it stays right.')}</p>
      <table data-qcols="4 5" className="dt dt-stack" data-testid="so-inv-edit"><thead><tr><th>{tx('Item')}</th><ItemHeads />{someAhead || withGoods ? <th className="num">{tx('Still to invoice')}</th> : <th className="num">{tx('Delivered, not invoiced')}</th>}<th className="num">{tx('Invoice now')}</th><th className="num">{tx('Rate')}</th><th className="num">{tx('With tax')}</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.lineNo} className={gone[r.lineNo] ? 'muted' : undefined}><td className="nm-cell"><b>{r.sku}</b> <span className="muted">{idx.items.get(r.sku)?.name}</span>{' '}<button className="link small" onClick={() => setGone(x => ({ ...x, [r.lineNo]: !x[r.lineNo] }))} data-testid={`so-inv-remove-${r.sku}`}>{tx(gone[r.lineNo] ? 'Put back' : 'Leave out')}</button></td><ItemCols sku={r.sku} edit={<DescBox input className="desc-line" value={desc[r.lineNo] ?? itemFactsOf(idx.items.get(r.sku), r.line?.desc).rich} placeholder={idx.items.get(r.sku)?.name} disabled={gone[r.lineNo]} name={`${r.sku} · ${idx.items.get(r.sku)?.name ?? ''}`} onChange={v => setDesc(x => ({ ...x, [r.lineNo]: v }))} label={`Description for ${r.sku}`} testid={`so-inv-desc-${r.sku}`} />} /><td className="num">{fmtQty(r.toInvoice)}{!!r.ahead && <div className="small muted" data-testid={`so-inv-ahead-${r.sku}`}>{tf('{n} not yet sent', { n: fmtQty(r.ahead) })}</div>}</td>
          <td className="num"><input type="number" className="amt" min={0} max={r.toInvoice} disabled={gone[r.lineNo]} value={gone[r.lineNo] ? 0 : qty[r.lineNo] ?? r.toInvoice} onChange={e => setQty(x => ({ ...x, [r.lineNo]: e.target.value }))} aria-label={`Invoice quantity for ${r.sku}`} data-testid={`so-inv-qty-${r.sku}`} />{goes(r) > 0 && <BatchPick sku={r.sku} qty={goes(r)} wh={so.wh} pick={pickOn(r)} onPick={p => setPicks(x => ({ ...x, [r.lineNo]: p }))} testid="so-inv" explicit />}</td>
          <td className="num"><input type="number" className="amt" min={0} step={0.01} disabled={gone[r.lineNo]} value={price[r.lineNo] ?? round4(rate0(r))} onChange={e => setPrice(x => ({ ...x, [r.lineNo]: e.target.value }))} aria-label={`Rate for ${r.sku}`} data-testid={`so-inv-price-${r.sku}`} />{offOf(r) > 0 && !gone[r.lineNo] && <div className="muted small" data-testid={`so-inv-off-${r.sku}`}>{tf('less {n}% as on the order', { n: offOf(r) })}</div>}</td><td className="num lc-incl" data-label={tx('With tax')}><WithTax bare sku={r.sku} excl={pOf(r)} rate={rateFor(r.sku, r.line?.tax)} disabled={gone[r.lineNo]} onExcl={v => setPrice(x => ({ ...x, [r.lineNo]: String(v) }))} testid={`so-inv-price-tax-${r.sku}`} /></td></tr>)}</tbody></table>
      {over && <p className="error small">{tf(someAhead || withGoods ? '{sku}: only {n} is still to invoice.' : '{sku}: only {n} is delivered and not yet invoiced.', { sku: over.sku, n: fmtQty(over.toInvoice) })}</p>}
      <h4 className="small">{tx('Items not on the order')}</h4>
      <LineEditor picks wh={so.wh} side="sell" lines={extra} onChange={setExtra} amountLabel="Rate" withDisc defaultDisc={customerDiscount(idx.data, so.customerId)} defaultAmount={(it, u) => priceFor(idx.data, so.customerId, it.sku, undefined, u)} priceOf={{ customerId: so.customerId }} />
      <AdjustTotals sum={sum} a={adj} id="so-inv" testid="so-inv-totals" fx={so.fx} />
      {adv.section}
      {sale.section}
      <Actions><Btn variant="ghost" onClick={onDone} data-testid="so-inv-edit-cancel">Cancel</Btn><Btn variant="primary" icon={<FileText size={16} />} disabled={busy || !ready} onClick={post} data-testid="so-inv-edit-post">Save</Btn></Actions>
    </Section>
  )
}

/** A delivery note without a sales order (10 Dec): the customer, the store and the goods going out. The stock leaves at
 *  cost now; an order is kept behind the note so the goods are invoiced from it later, in part if need be. */
export function DNNew({ customerId, fromQuote, draft, start }: { customerId?: string; fromQuote?: string; draft?: DraftEdit; /** 28 Dec: what Copy on a saved document starts it with */ start?: Record<string, unknown> } = {}) {
  const { idx, serverAct, openDrawer, busy, user } = useApp()
  const { whs, first } = useMyStores()
  // BR-104 stage 3: opened again from a saved draft, the form starts with what was saved
  const df = (draft?.form ?? start ?? {}) as Partial<{ fromQuote: string; cust: string; wh: string; date: string; vehicle: string; ref: string; lines: EditLine[]; adj: AdjustForm; cc: string }>
  const [cc, setCc] = useState(df.cc ?? '')
  if (df.fromQuote) fromQuote = df.fromQuote
  // 21 Dec (stationery checklist 1.1): a submitted quotation goes straight to a delivery note, its lines, prices and
  // discounts copied; the quotation is accepted when the goods go out, and the order kept behind the note names it
  const quote = fromQuote ? idx.data.quotations.find(x => x.id === fromQuote) : undefined
  const [cust, setCust] = useState(df.cust ?? quote?.customerId ?? customerId ?? '')
  const [wh, setWh] = useState(df.wh ?? (quote?.wh && whs.some(w => w.id === quote.wh) ? quote.wh : first))
  const [date, setDate] = useState(df.date ?? today())
  const [vehicle, setVehicle] = useState(df.vehicle ?? '')
  const [ref, setRef] = useState(df.ref ?? '')
  const [lines, setLines] = useState<EditLine[]>(() => df.lines ?? (quote?.lines ?? []).filter(l => !idx.items.get(l.sku)?.kind).map(l => { const x = l as typeof l & { list?: number; disc?: number }
    return { sku: l.sku, qty: l.qty, amount: x.list ?? l.price, ...(x.disc ? { disc: x.disc } : {}), ...(l.uom ? { uom: l.uom } : {}), ...(l.mix ? { mix: l.mix } : {}), ...lineDesc(l), ...(l.tax ? { tax: l.tax } : {}) } }))
  const att = usePendingFiles('stock')
  // client 26 Dec: the discount and round-off for the order kept behind the note, starting at the quotation's own
  const rateFor = useItemRate('sell', cust)
  const net = round2(lines.reduce((s, l) => s + l.qty * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100), 0))
  // from a quotation, that order holds everything quoted (as the server keeps it): so do these totals
  const rest = (quote?.lines ?? []).filter(l => !lines.some(x => x.sku === l.sku)), more = lines.some(l => l.qty < (quote?.lines.find(x => x.sku === l.sku)?.qty ?? 0))
  const adj = useAdjust(df.adj, { docDisc: quote?.discount, roundOff: quote?.roundOff })
  const sum = adjustSum([...lines.map(l => ({ net: Math.max(l.qty, quote?.lines.find(x => x.sku === l.sku)?.qty ?? 0) * (l.amount ?? 0) * (1 - (l.disc ?? 0) / 100), rate: rateFor(l.sku, l.tax) })),
    ...rest.map(l => ({ net: l.qty * l.price + ((l as LineDisc).docShare ?? 0), rate: rateFor(l.sku, l.tax) }))], adj)
  const stockLines = lines.filter(l => l.sku && l.qty > 0 && !idx.items.get(l.sku)?.kind)
  // Workflow Studio 2A: a branch that invoices first sends no goods on a note of their own
  const alone = deliversAlone(idx.data, idx.whs.get(wh)?.branchId)
  // client list 23 Dec (DN-03, DN-04): what the store does not hold is said here, before saving; it stops the delivery unless this
  // user may deliver without stock
  const free = (sku: string) => (idx.balance.get(key(sku, wh)) ?? 0) - (idx.reserved.get(key(sku, wh)) ?? 0)
  const short = wh ? shortForDelivery(stockLines.map(l => ({ sku: l.sku, qty: l.qty, avail: free(l.sku) })), mayDeliverShort(idx.data, idx.whs.get(wh)?.branchId), sku => numbered(idx.items.get(sku))) : []
  const ready = !!cust && !!wh && stockLines.length > 0 && alone && !short.some(x => x.stops)
  // 26 Dec: nothing new goes out to a customer frozen for not paying
  const stopped = !!cust && !draft?.amend && frozen(idx.data, cust)
  // PROfixs save concept (BR-104 stage 3): Save keeps a draft; Submit sends the goods out
  const save = () => void serverAct(() => asDraft({ docType: 'delivery', form: { ...(quote ? { fromQuote: quote.id } : {}), cust, wh, date, vehicle, ref, lines, cc, adj: adj.form }, summary: { party: idx.data.customers.find(x => x.id === cust)?.name ?? '', amount: net, date, text: [quote?.no, vehicle.trim(), lines.filter(l => l.sku).map(l => `${l.qty} × ${l.sku}`).join(', ')].filter(Boolean).join(' · ') }, edit: draft, files: id => att.uploadTo('posting_draft', id) },
    () => deliveryNoteOnServer({ costCentre: cc || undefined, customerId: cust, wh, date, vehicle, customerRef: ref, ...(quote ? { quotationId: quote.id } : {}), docDisc: adj.docDisc, roundOff: adj.roundOff, lines: lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.amount, disc: l.disc, uom: l.uom, mix: l.mix, desc: l.desc, tax: l.tax, ...(l.cc ? { cc: l.cc } : {}), batches: fitPick(l.batches, l.qty, wh) })) })),
    r => quote ? `Delivery note ${r.docNo} posted from quotation ${quote.no}: the goods left ${idx.whs.get(wh)?.name}. ${quote.no} is accepted; invoice the goods from order ${r.soNo} when you are ready.`
      : `Delivery note ${r.docNo} posted: the goods left ${idx.whs.get(wh)?.name}. Invoice them from order ${r.soNo} when you are ready.`)
    .then(async r => { if (r) { await att.uploadTo('delivery_note', r.id); openDrawer(draft?.amend ? { kind: 'dn', id: r.id } : { kind: 'so', id: r.soId }, true) } })
  return (
    <Drawer wide title={draftTitle(draft, 'delivery note', quote ? tf('Deliver quotation {no}', { no: quote.no }) : 'New delivery note without a sales order')} subtitle={quote ? tx('The quoted goods go out now, without a separate sales order step. The quotation is accepted and an order is kept behind the note to invoice from.') : 'Goods sent to a customer before anything is ordered or invoiced. The stock goes out now; invoice it later from the order kept behind this note.'}
      footer={<Actions>{stopped && <span className="small neg save-missing foot-reason" role="status" data-testid="save-frozen">{tx('This customer is frozen. Unlock them first.')}</span>}<Btn perm={draft?.amend ? undefined : ['sales', 'post']} variant="primary" icon={<Truck size={16} />} disabled={busy || !ready || stopped} title={stopped ? tx('This customer is frozen. Unlock them first.') : short.some(x => x.stops) ? tx('Not enough stock') : undefined} onClick={save} data-testid="dn-save">Save</Btn></Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" value={cust} onChange={setCust} testid="dn-customer" disabled={!!quote}><option value="">{tx('Choose…')}</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{cust && <><PartyDetails type="customers" id={cust} /><PartyRating type="customers" id={cust} /></>}</Field>
        <Field label="Goods leave from" required><MasterSelect kind="warehouse" value={wh} onChange={setWh} testid="dn-wh">{whs.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        <Field label="Date"><input type="date" value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} data-testid="dn-date" /></Field>
        <Field label="Vehicle"><input value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder={tAttr('Optional')} data-testid="dn-vehicle" /></Field>
        <Field label="Customer reference"><input value={ref} onChange={e => setRef(e.target.value)} placeholder={tAttr('Optional, e.g. their PO number')} data-testid="dn-ref" /></Field>
        <Field label="Cost centre"><CostCentreField value={cc} onChange={setCc} fallback={saleCc(idx.data, cust, user.id)} testid="dn-cc" items={lines} onItems={setLines} /></Field>
      </div>
      {!draft?.amend && <FrozenBanner id={cust} />}
      {!alone && <div className="info-note" data-testid="dn-not-first">{tf('At {wh} the goods go out with or after their invoice, not before it. Raise a sales invoice instead.', { wh: idx.whs.get(wh)?.name ?? '' })}{' '}
        <button className="link" onClick={() => openDrawer({ kind: 'invoice-new', ...(cust ? { customerId: cust } : {}) }, true)} data-testid="dn-to-invoice">{tx('New sales invoice')}</button></div>}
      {cust && alone && !draft?.amend && <PendingForParty kind="deliver" partyId={cust} />}
      <Section title="Goods going out">
        {quote && <p className="info-note" data-testid="dn-from-quote">{tf('From quotation {no}: change any quantity, deliver part of it, or remove lines. Services on the quotation are not delivered; invoice them from the order.', { no: quote.no })}</p>}
        <LineEditor picks wh={wh} side="sell" withDisc defaultDisc={customerDiscount(idx.data, cust)} lines={lines} onChange={setLines} amountLabel="Price" defaultAmount={(it, u) => priceFor(idx.data, cust, it.sku, date, u)} priceOf={{ customerId: cust, date }}
          info={sku => { const it = idx.items.get(sku), x = short.find(y => y.sku === sku); if (!wh || !it || it.kind) return null
            return <span className={x ? (x.stops ? 'neg' : 'warn-text') : 'muted'} data-testid={`dn-avail-${sku}`}>{tf('{n} available', { n: fmtQty(Math.max(0, free(sku))) })}{x ? <> · <b>{tf('short by {n}', { n: fmtQty(x.need - x.avail) })}</b></> : null}</span> }} />
        <ShortStockNote short={short} wh={idx.whs.get(wh)?.name ?? wh} />
        <AdjustTotals sum={sum} a={adj} id="dn" testid="dn-totals" grand={rest.length || more ? 'Order total' : 'To invoice'} fx={quote?.fx} />
      </Section>
      {att.picker}
      <p className="muted small">{tx('Only stock items go on a delivery note. Services on the list are kept on the order and invoiced with the goods. The customer\'s credit limit applies.')}</p>
    </Drawer>
  )
}
