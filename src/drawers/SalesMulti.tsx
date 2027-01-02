// D14 (answered yes, customer-wise): several open sales orders of one customer on one delivery note, or billed on one
// tax invoice, the way several purchase orders of one supplier go on one goods receipt (GRNMulti). Server mode only.
import { Packs } from '../components/Packs'
import { tAttr } from '../lib/i18n'
import { AdjustTotals, adjustSum, useAdjust, type AdjustForm } from '../components/Adjust'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { draftTitle, keptDate } from '../lib/draftTitle'
import { useEffect, useState } from 'react'
import { Truck, FileText } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Field, Section } from '../components/ui'
import { Btn, Actions } from './common'
import { t as tr, tf } from '../lib/i18n'
import { SelCheck } from '../components/Selection'
import { pageState, toggle as toggleSel } from '../lib/selection'
import { MasterSelect } from '../components/MasterSelect'
import { openSOLinesOnServer, deliverManyOnServer, invoiceManyOnServer, asDraft, type DraftEdit, type SOpenSOLine } from '../lib/server'
import { useAdvancePick, type AdvanceForm } from './AdvancePick'
import { useSalePay, type SalePayForm } from './SalePay'
import { fmtAED, fmtDate, fmtQty, round2, today } from '../lib/util'
import { PartyRating } from './PartyRating'
import { BatchPick } from '../components/BatchPick'
import { fitPick, pickOf, type OutBatch } from '../lib/batchPick'

const SO_STATE: Record<string, string> = { confirmed: 'Confirmed', partly_invoiced: 'Partly delivered' }

/** fromForm (14 Dec, combine pending documents): opened from a new invoice or delivery note form after its customer was
 *  chosen; once posted, the form closes too and the new document opens. */
export interface MultiForm { cust?: string; picked?: string[]; qty?: Record<string, string>; offLines?: string[]; date?: string; vehicle?: string; withGoods?: boolean; dn?: { id: string; no: string }; adv?: AdvanceForm; /** the sale type, and the payment of a cash sale (31 Dec) */ sale?: SalePayForm; /** the discount and round-off typed on it (26 Dec) */ adj?: AdjustForm; /** the batches chosen, by order and line (27 Dec) */ batches?: Record<string, OutBatch[] | undefined> }
export function SalesMulti({ mode, customerId, soId, fromForm, draft, start: pre }: { mode: 'deliver' | 'invoice'; customerId?: string; soId?: string; fromForm?: boolean; draft?: DraftEdit; /** client list 23 Dec (SI-03): what a delivery note of several orders still has to invoice */ start?: MultiForm }) {
  const df = (draft?.form ?? pre ?? {}) as MultiForm
  const { idx, serverAct, openDrawer, closeAllDrawers, busy, can, refreshTick, amending } = useApp()
  const start = soId ? idx.data.salesOrders.find(s => s.id === soId) : undefined
  const [cust, setCust] = useState(df.cust ?? start?.customerId ?? customerId ?? '')
  // 14 Dec: an invoice can also take goods not yet delivered: they go out on a delivery note with it, in one step
  const mayDeliver = mode === 'invoice' && can('sales', 'post')
  const [withGoods, setWithGoods] = useState(df.withGoods ?? false)
  const [got, setGot] = useState<{ cust: string; wg: boolean; rows: SOpenSOLine[] } | null>(null)
  const rows = !cust ? [] : got?.cust === cust && got.wg === withGoods ? got.rows : null
  const [picked, setPicked] = useState<string[]>(df.picked ?? (soId ? [soId] : []))
  const [qty, setQty] = useState<Record<string, string>>(df.qty ?? {})
  const [offLines, setOffLines] = useState<ReadonlySet<string>>(() => new Set(df.offLines ?? []))
  const [picks, setPicks] = useState<Record<string, OutBatch[] | undefined>>(df.batches ?? {})
  const [date, setDate] = useState(df.date ?? today())
  const [vehicle, setVehicle] = useState(df.vehicle ?? '')
  useEffect(() => {
    if (!cust) return
    let on = true
    openSOLinesOnServer({ customerId: cust, for: mode, withUndelivered: withGoods }, amending).then(r => { if (on) setGot({ cust, wg: withGoods, rows: r }) }, () => { if (on) setGot({ cust, wg: withGoods, rows: [] }) })
    return () => { on = false }
  }, [cust, mode, withGoods, refreshTick, amending])
  const pickCustomer = (v: string) => { setCust(v); setPicked([]); setQty({}); setOffLines(new Set()) }
  const orders = [...new Map((rows ?? []).map(r => [r.soId, r])).values()]
  const first = orders.find(o => o.soId === picked[0])
  // the orders go together only from the same branch and store, in the same currency; the first ticked decides
  const clash = (o: SOpenSOLine, base: SOpenSOLine | undefined) => !base || o.soId === base.soId ? '' : o.branchId !== base.branchId ? tr('another branch') : o.wh !== base.wh ? `${tr('goes out from')} ${o.whName}` : (o.currency ?? '') !== (base.currency ?? '') || (o.currency && o.fxRate !== base.fxRate) ? tf('in {cur}', { cur: o.currency ?? tr('the base currency') }) : ''
  const why = (o: SOpenSOLine) => clash(o, first)
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id])
  const fits = orders.filter(o => !clash(o, first ?? orders[0]))
  const ordersState = pageState(new Set(picked), fits.map(o => o.soId))
  const pickAll = () => { if (ordersState === 'all') { setPicked([]); setOffLines(new Set()) } else setPicked(p => [...p, ...fits.map(o => o.soId).filter(id => !p.includes(id))]) }
  const k = (r: SOpenSOLine) => `${r.soId}:${r.lineNo}`
  // what a line can take now: ready to invoice, plus (with the goods) what is still to deliver
  const cap = (r: SOpenSOLine) => Number(r.left) + (withGoods ? Number(r.undelivered ?? 0) : 0)
  const q = (r: SOpenSOLine) => qty[k(r)] !== undefined ? Number(qty[k(r)]) || 0 : cap(r)
  const chosen = (rows ?? []).filter(r => picked.includes(r.soId))
  // 27 Dec: what goes out of the store with this document, and the batches it goes from: those chosen here, else on the order
  const goes = (r: SOpenSOLine) => r.kind !== 'stock' ? 0 : mode === 'deliver' ? Math.min(q(r), cap(r)) : withGoods ? Math.max(0, Math.min(q(r) - Number(r.left), Number(r.undelivered ?? 0))) : 0
  const pickOn = (r: SOpenSOLine) => fitPick(picks[k(r)] ?? pickOf(r.batchLeft), goes(r), r.wh)
  const lineOn = (r: SOpenSOLine) => !offLines.has(k(r))
  const sending = chosen.filter(r => lineOn(r) && q(r) > 0)
  const linesState = pageState(new Set(chosen.filter(lineOn).map(k)), chosen.map(k))
  const over = chosen.filter(lineOn).find(r => q(r) > cap(r) + 1e-9 || q(r) < 0)
  const sendingOrders = [...new Set(sending.map(r => r.soId))]
  // client 26 Dec: the orders' own discounts in proportion, and the round-off left on each order this invoice completes; both can be typed over
  const part = (r: SOpenSOLine, x: string | undefined) => round2(Number(x ?? 0) * q(r) / Number(r.qty))
  const completed = sendingOrders.filter(id => { const ls = sending.filter(r => r.soId === id); return ls.length === ls[0]!.openLines && ls.every(r => Math.abs(q(r) - Number(r.ofOrder)) < 1e-9) })
  const adj = useAdjust(df.adj, { docDisc: round2(sending.reduce((t, r) => t + part(r, r.docDiscount), 0)), roundOff: round2(completed.reduce((t, id) => t + Number(sending.find(r => r.soId === id)!.roundOffLeft ?? 0), 0)) })
  const sum = adjustSum(sending.map(r => ({ net: round2(part(r, r.net) + part(r, r.docDiscount)), share: part(r, r.docDiscount), rate: Number(r.net) ? Math.round(Number(r.vat) / Number(r.net) * 1000) / 1000 : 0 })), adj)
  // the order's own amounts, in proportion (VAT included on the invoice)
  const value = mode === 'invoice' ? sum.total : round2(sending.reduce((t, r) => t + q(r) / Number(r.qty) * Number(r.net), 0))
  // client 26 Dec: the customer's advances on the invoice: each order's own by itself, one on account when it is tagged here
  const adv = useAdvancePick({ on: mode === 'invoice', customerId: cust, soIds: sendingOrders, branchId: first?.branchId ?? '', date, total: value, initial: df.adv })
  const sale = useSalePay({ on: mode === 'invoice' && sendingOrders.length >= 2, withType: true, total: round2(value - adv.used), foreign: !!first?.currency, initial: df.sale })
  const ready = sendingOrders.length >= 2 && !over && !adv.gap && !sale.gap
  const body = () => sendingOrders.map(id => ({ soId: id, lines: sending.filter(r => r.soId === id).map(r => ({ lineNo: r.lineNo, qty: q(r), ...(pickOn(r).length ? { batches: pickOn(r) } : {}) })) }))
  const nos = () => sendingOrders.map(id => orders.find(o => o.soId === id)?.docNo).join(', ')
  // PROfixs save concept (BR-104 stage 3): Save keeps the document as a draft; Submit posts it
  const keep = <T,>(fn: () => Promise<T>) => asDraft({ docType: mode === 'deliver' ? 'delivery' : 'invoice', form: { multi: true, cust, picked, qty, offLines: [...offLines], date, vehicle, withGoods, adv: adv.form, ...(mode === 'invoice' ? { adj: adj.form, sale: sale.form } : {}), ...(df.dn ? { dn: df.dn } : {}), ...(sending.some(r => pickOn(r).length) ? { batches: Object.fromEntries(sending.filter(r => pickOn(r).length).map(r => [k(r), pickOn(r)])) } : {}) },
    summary: { party: idx.data.customers.find(c => c.id === cust)?.name ?? '', amount: value, date, text: nos() }, edit: draft, closeForm: fromForm }, fn)
  const save = () => mode === 'deliver'
    ? void serverAct(() => keep(() => deliverManyOnServer({ date, vehicle, orders: body() })), r => tf('Delivery note {dn} posted for orders {nos}. Invoice them when you are ready.', { dn: r.docNo, nos: nos() }))
      .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer(draft?.amend ? { kind: 'dn', id: r.id } : { kind: 'so', id: sendingOrders[0]! }, !fromForm) } })
    : void serverAct(() => keep(() => invoiceManyOnServer({ date, orders: body(), ...adj.sent, ...(df.dn ? { deliveryId: df.dn.id } : {}), ...(withGoods ? { deliver: true, vehicle } : {}), advances: adv.body, saleType: sale.saleType, payment: sale.body })),
      r => r.delivery ? tf('Tax invoice {inv} raised for orders {nos}; the goods went out on {dn}.', { inv: r.docNo, nos: nos(), dn: r.delivery.docNo }) : tf('Tax invoice {inv} raised for orders {nos}.', { inv: r.docNo, nos: nos() }))
      .then(r => { if (r) { if (fromForm) closeAllDrawers(); openDrawer({ kind: 'invoice', id: r.id }, !fromForm) } })
  const deliver = mode === 'deliver'
  // Workflow Studio 2A: orders whose invoice comes before the delivery note
  const ahead = !deliver && (rows ?? []).some(r => Number(r.ahead ?? 0) > 0)
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0} title={draftTitle(draft, deliver ? 'delivery note' : 'sales invoice', deliver ? 'Deliver several orders together' : 'Invoice several orders together')}
      subtitle={deliver ? 'One delivery note for goods of several open orders of one customer: tick the orders, change any quantity, and save.' : ahead ? t('One tax invoice for several orders of one customer: tick the orders, change any quantity, and save.') : 'One tax invoice for what was delivered on several orders of one customer: tick the orders, change any quantity, and save.'}
      footer={<Actions>{deliver
        ? <Btn perm={['sales', 'post']} variant="primary" icon={<Truck size={16} />} disabled={busy || !ready} onClick={save} data-testid="so-multi-save">Save</Btn>
        : <Btn variant="primary" icon={<FileText size={16} />} disabled={busy || !ready} onClick={save} data-testid="so-multi-save">Save</Btn>}</Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" value={cust} onChange={pickCustomer} testid="so-multi-customer"><option value="">{tr('Choose…')}</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>{cust && <PartyRating type="customers" id={cust} />}</Field>
        <Field label="Date"><input type="date" value={date} {...keptDate(draft)} onChange={e => setDate(e.target.value)} data-testid="so-multi-date" /></Field>
        {(deliver || withGoods) && <Field label="Vehicle"><input value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder={tAttr('Optional')} data-testid="so-multi-vehicle" /></Field>}
      </div>
      {mayDeliver && cust && <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }} data-testid="so-multi-with-goods-row"><input type="checkbox" checked={withGoods} onChange={e => { setWithGoods(e.target.checked); setQty({}) }} data-testid="so-multi-with-goods" />
        {' '}{t('Also deliver goods not yet sent: they go out on a delivery note with this invoice')}</label>}
      {cust && rows === null && <p className="muted" aria-busy="true">Loading open orders…</p>}
      {cust && rows && !orders.length && <p className="muted" data-testid="so-multi-none">{deliver ? 'No confirmed order of this customer has goods still to deliver in your branches.' : 'No confirmed order of this customer has anything delivered and not yet invoiced in your branches.'}</p>}
      {orders.length > 0 && <Section title="Open orders of this customer">
        <p className="muted small">Orders go together only when they are for the same branch and store and in the same currency. The first order ticked decides. Tick at least two.</p>
        <table data-qcols="7" className="dt dt-stack" data-testid="so-multi-orders"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={ordersState} onChange={pickAll} disabled={!fits.length} label={t('Select every order that can go together')} testid="so-multi-pick-all" /></th><th>{t('Sales order')}</th><th>{t('Date')}</th><th>{t('Customer ref')}</th><th>{t('Ship from')}</th><th>{t('Status')}</th><th>{deliver ? t('Still to deliver') : t('Ready to invoice')}</th></tr></thead>
          <tbody>{orders.map(o => { const off = why(o); return <tr key={o.soId} className={off ? 'muted' : undefined} data-testid={`so-multi-so-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.soId)} disabled={!!off && !picked.includes(o.soId)} onChange={() => toggle(o.soId)} aria-label={`${deliver ? t('Deliver') : t('Invoice')} ${o.docNo}`} data-testid={`so-multi-pick-${o.docNo}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'so', id: o.soId })}>{o.docNo}</button>{off && <div className="small" data-testid={`so-multi-off-${o.docNo}`}>{t('Not with')} {first?.docNo}: {off}</div>}
              {!deliver && (() => { const dns = [...new Set((rows ?? []).filter(r => r.soId === o.soId).flatMap(r => r.deliveryNotes ?? []))]; return dns.length ? <div className="small muted" data-testid={`so-multi-dns-${o.docNo}`}>{t('Delivery notes')}: {dns.join(', ')}</div> : null })()}</td>
            <td>{fmtDate(o.date)}</td><td>{o.customerRef || '-'}</td><td>{o.whName}{o.currency ? ` · ${o.currency}` : ''}</td><td data-testid={`so-multi-status-${o.docNo}`}>{t(SO_STATE[o.status] ?? o.status)}</td>
            <td className="small">{(rows ?? []).filter(r => r.soId === o.soId).map(r => `${fmtQty(cap(r))} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>
      </Section>}
      {chosen.length > 0 && <Section title={deliver ? 'Quantities to deliver' : 'Quantities to invoice'}>
        <p className="small" data-testid="so-multi-lines-count">{tf('{n} of {m} lines selected', { n: chosen.filter(lineOn).length, m: chosen.length })}</p>
        <table data-qcols="6 7 8 9" className="dt dt-stack" data-testid="so-multi-lines"><thead><tr><th className="sel-cell" data-all={t('Select all')}><SelCheck state={linesState} onChange={() => setOffLines(linesState === 'all' ? new Set(chosen.map(k)) : new Set())} label={t('Select every line')} testid="so-multi-lines-all" /></th><th>{t('Sales order')}</th><th>{t('Item')}</th><ItemHeads /><th className="num">{t('Ordered')}</th><th className="num">{deliver ? t('Delivered') : t('Invoiced')}</th><th className="num">{deliver ? t('Still to deliver') : t('Ready to invoice')}</th><th className="num">{deliver ? t('Deliver now') : t('Invoice now')}</th><th className="num">{t('Price')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} className={lineOn(r) ? undefined : 'muted'} data-testid={`so-multi-line-${r.docNo}-${r.lineNo}`}>
            <td className="sel-cell"><SelCheck state={lineOn(r)} onChange={() => setOffLines(s => toggleSel(s, k(r)))} label={`${r.docNo} ${t('line')} ${r.lineNo}`} testid={`so-multi-line-on-${r.docNo}-${r.lineNo}`} /></td>
            <td>{r.docNo} · {r.lineNo}</td><td className="nm-cell"><b>{r.sku}</b> <span className="muted">{r.name}</span></td><ItemCols sku={r.sku} desc={r.description} />
            <td className="num"><span>{fmtQty(Number(r.qty))}<Packs sku={r.sku} qty={Number(r.qty)} /></span></td><td className="num">{fmtQty(Number(deliver ? r.delivered : r.invoiced))}</td><td className="num"><span>{fmtQty(Number(r.left))}<Packs sku={r.sku} qty={Number(r.left)} /></span>{Number(r.ahead ?? 0) > 0 && <div className="small muted" data-testid={`so-multi-ahead-${r.docNo}-${r.lineNo}`}>{tf('{n} not yet sent', { n: fmtQty(Number(r.ahead)) })}</div>}{withGoods && Number(r.undelivered ?? 0) > 0 && <div className="small muted" data-testid={`so-multi-undelivered-${r.docNo}-${r.lineNo}`}>+ {fmtQty(Number(r.undelivered))} {t('not yet sent')}</div>}</td>
            <td className="num"><input type="number" className="amt" min={0} max={cap(r)} disabled={!lineOn(r)} value={qty[k(r)] ?? String(cap(r))} onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${deliver ? t('Deliver now') : t('Invoice now')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`so-multi-qty-${r.docNo}-${r.lineNo}`} />
              {lineOn(r) && goes(r) > 0 && <BatchPick sku={r.sku} qty={goes(r)} wh={r.wh} pick={pickOn(r)} onPick={p => setPicks(x => ({ ...x, [k(r)]: p }))} testid="so-multi" id={`${r.docNo}-${r.lineNo}`} label={`${r.sku} ${r.docNo}`} explicit />}</td>
            <td className="num">{fmtAED(Number(r.unitPrice))}</td></tr>)}</tbody></table>
        {deliver ? <div className="totals"><b data-testid="so-multi-value">{t('Value at order prices')} {fmtAED(value)}</b></div>
          : <AdjustTotals sum={sum} a={adj} id="so-multi" testid="so-multi-totals" grandId="so-multi-value" grand="Invoice total with VAT" fx={first?.currency ? { currency: first.currency, rate: Number(first.fxRate) } : undefined} />}
        {over && <p className="field-error" data-testid="so-multi-over">{over.sku} on {over.docNo}: only {fmtQty(cap(over))} {deliver ? 'is still to deliver' : 'is ready to invoice'}.</p>}
        {!over && picked.length > 0 && sendingOrders.length < 2 && <p className="muted small" data-testid="so-multi-need-two">{deliver ? 'Tick at least two orders with something to deliver. One order is delivered from its own screen.' : 'Tick at least two orders with something to invoice. One order is invoiced from its own screen.'}</p>}
        <p className="muted small">{deliver ? 'Enter less for a part delivery. The rest stays open on its order. Each order keeps its own delivered quantities and status.' : withGoods ? 'Goods not yet sent go out on one delivery note with this invoice. Each order keeps its own delivered and invoiced quantities and status.' : ahead ? t('Goods not yet sent stay in the store: they go out on a delivery note made from the invoice. Each order keeps its own invoiced quantities and status.') : 'Only what went out on delivery notes, and services, can be invoiced. Each order keeps its own invoiced quantities and status.'}</p>
      </Section>}
      {adv.section}
      {sale.section}
    </Drawer>
  )
}
