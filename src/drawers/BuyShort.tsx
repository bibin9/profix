import { useState, type ReactNode } from 'react'
import { Award, ShoppingCart, TrendingDown } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Badge, Btn, Field, Modal, Section, StatusBadge } from '../components/ui'
import { MasterSelect } from '../components/MasterSelect'
import { WithTax } from '../components/LinePrice'
import { useItemRate } from '../lib/priceTax'
import { useBuyChecks } from '../lib/useBuyChecks'
import type { BuyCheck } from '../lib/onorder'
import { supplierAdvice, useOrderBuying, useOrdersFor, useSupplierAdvice, type SupplierChoice } from '../lib/buyShort'
import { buyShortOnServer, type BoughtPO, type BuyShortBody } from '../lib/server'
import { poStatusOf } from '../lib/docFacts'
import { t, tf, tStatus } from '../lib/i18n'
import { fmtAED, fmtDate, fmtQty, round2, today } from '../lib/util'
import type { SalesOrder } from '../lib/types'
import { BuyWarning } from './BuyWarning'

/*
 * Buying what a sales order is short of (26 Dec): on a new order in the same Save, on a saved order from Buy the shortage.
 * Each short item comes filled in (quantity, best supplier, their last price) and one draft purchase order is made for each
 * supplier. The order and its purchase orders name each other for good.
 */

/** Under a supplier box: who is best for the item and why, and who had the lowest price when that is someone else. */
export function SupplierAdvice({ sku, current, onUse }: { sku: string; current: string; onUse: (o: SupplierChoice) => void }) {
  const { best, cheapest } = useSupplierAdvice(sku)
  if (!best) return <span className="sup-advice small muted" data-testid={`advice-none-${sku}`}>{t('Not bought before, so there is no supplier to suggest.')}</span>
  const rated = (o: SupplierChoice) => o.grade ? tf('rated {grade}', { grade: o.grade }) : t('not rated yet')
  const why = (o: SupplierChoice) => `${tf('last price {amt}', { amt: fmtAED(o.lastPrice) })} (${fmtDate(o.lastDate)}), ${rated(o)}`
  const use = (o: SupplierChoice, id: string) => <button type="button" className="link small" onClick={() => onUse(o)} data-testid={id}>{t('Use them')}</button>
  return <span className="sup-advice small" data-testid={`advice-${sku}`}>
    {best.supplierId === current ? <span className="pos" data-testid={`advice-best-${sku}`}><Award size={12} aria-hidden /> {t(cheapest ? 'Best supplier' : 'Best supplier and lowest price')}: {why(best)}</span>
      : <span data-testid={`advice-best-${sku}`}><Award size={12} aria-hidden /> {t('Best')}: <b>{best.name}</b>, {why(best)} {use(best, `advice-use-${sku}`)}</span>}
    {cheapest && <span className={cheapest.supplierId === current ? 'pos' : undefined} data-testid={`advice-low-${sku}`}><TrendingDown size={12} aria-hidden /> {t('Lowest price')}: {cheapest.supplierId === current ? '' : <><b>{cheapest.name}</b>, </>}{why(cheapest)} {cheapest.supplierId !== current && use(cheapest, `advice-use-low-${sku}`)}</span>}
  </span>
}

interface BuyPick { off?: boolean; qty?: string; supplierId?: string; price?: string }
interface Row { sku: string; short: number; off: boolean; qty: string; supplierId: string; price: string }
export interface Shortage { rows: Row[]; on: boolean; setOn: (v: boolean) => void; set: (sku: string, p: BuyPick) => void; expected: string; setExpected: (v: string) => void
  checks: Record<string, BuyCheck>; wh: string; body: BuyShortBody | undefined; gap: string; always: boolean }

const KEY = 'profix.buyShortWithOrder'
/** The short items with what will be bought. A figure not typed follows the order: its quantity stays the short quantity. */
export function useShortage({ on: may, rows, wh, always = false }: { on: boolean; rows: { sku: string; short: number }[]; wh: string
  /** the popup: buying is what it is for, so there is no tick to start it */ always?: boolean }): Shortage {
  const { idx, prefs } = useApp()
  const key = `${KEY}.${prefs.currentUser}`
  // what this user chose last time, so someone who always buys with the order does not tick it on every order
  const [ticked, setTicked] = useState(() => { try { return localStorage.getItem(key) === '1' } catch { return false } })
  const [picks, setPicks] = useState<Record<string, BuyPick>>({})
  const [expected, setExpected] = useState('')
  const { checks } = useBuyChecks(may && rows.length ? wh : '', rows.map(r => r.sku))
  const setOn = (v: boolean) => { setTicked(v); try { localStorage.setItem(key, v ? '1' : '0') } catch { /* private mode */ } }
  const list: Row[] = !may ? [] : rows.map(r => {
    const p = picks[r.sku] ?? {}, a = supplierAdvice(idx.data, r.sku)
    const supplierId = p.supplierId ?? a.best?.supplierId ?? ''
    const theirs = a.all.find(o => o.supplierId === supplierId)?.lastPrice
    return { sku: r.sku, short: r.short, off: !!p.off, supplierId, qty: p.qty ?? String(r.short), price: p.price ?? String(round2(theirs ?? idx.items.get(r.sku)?.cost ?? 0) || '') }
  })
  const on = always || ticked
  const buy = list.filter(r => !r.off)
  const bad = !on ? undefined : buy.find(r => !r.supplierId || !(Number(r.qty) > 0) || !(Number(r.price) > 0))
  const gap = !bad ? '' : tf(!bad.supplierId ? 'Choose a supplier for {sku}, or untick it.' : !(Number(bad.qty) > 0) ? 'Enter how many {sku} to buy, or untick it.' : 'Enter the unit cost of {sku}, or untick it.', { sku: bad.sku })
  return { rows: list, on, setOn, set: (sku, p) => setPicks(x => ({ ...x, [sku]: { ...x[sku], ...p } })), expected, setExpected, checks, wh, gap, always,
    body: on && buy.length && !gap ? { ...(expected ? { expectedDate: expected } : {}), lines: buy.map(r => ({ sku: r.sku, supplierId: r.supplierId, qty: Number(r.qty), unitPrice: Number(r.price) })) } : undefined }
}

function ShortRow({ r, s }: { r: Row; s: Shortage }) {
  const { idx } = useApp()
  const it = idx.items.get(r.sku), rateFor = useItemRate('buy', r.supplierId)
  const qty = Number(r.qty)
  return <tr data-testid={`short-${r.sku}`} className={r.off ? 'short-off' : undefined}>
    <td><label className="check"><input type="checkbox" checked={!r.off} onChange={e => s.set(r.sku, { off: !e.target.checked })} aria-label={`${t('Buy')} ${r.sku}`} data-testid={`short-on-${r.sku}`} /> <span><b>{r.sku}</b> <span className="muted">{it?.name}</span></span></label>
      {!r.off && <BuyWarning check={s.checks[r.sku]} wh={s.wh} qty={qty || 0} />}</td>
    <td className="num"><b className="neg" data-testid={`short-qty-${r.sku}`}>{fmtQty(r.short)}</b> <span className="muted small">{it?.uom}</span></td>
    <td className="num">{r.off ? <span className="muted">-</span> : <span className="short-buy"><input type="number" className="amt" min={0} step="any" value={r.qty} onChange={e => s.set(r.sku, { qty: e.target.value })} aria-label={`${t('Quantity to buy')} ${r.sku}`} data-testid={`short-buy-${r.sku}`} />
      {qty > 0 && qty < r.short && <small className="warn-text" data-testid={`short-less-${r.sku}`}>{tf('{n} will still be short', { n: fmtQty(round2(r.short - qty)) })}</small>}</span>}</td>
    <td className="short-sup">{r.off ? <span className="muted">{t('Not bought now')}</span> : <><MasterSelect kind="supplier" noOpen value={r.supplierId} onChange={v => s.set(r.sku, { supplierId: v, price: undefined })} testid={`short-supplier-${r.sku}`} aria-label={`${t('Supplier')} ${r.sku}`}><option value="">{t('Choose a supplier')}</option>{idx.data.suppliers.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</MasterSelect>
      <SupplierAdvice sku={r.sku} current={r.supplierId} onUse={o => s.set(r.sku, { supplierId: o.supplierId, price: undefined })} /></>}</td>
    <td className="num">{r.off ? <span className="muted">-</span> : <span className="short-buy"><input type="number" className="amt" min={0} step={0.01} value={r.price} onChange={e => s.set(r.sku, { price: e.target.value })} aria-label={`${t('Unit cost')} ${r.sku}`} data-testid={`short-price-${r.sku}`} />
      <WithTax sku={r.sku} excl={r.price.trim() === '' ? undefined : Number(r.price)} rate={rateFor(r.sku)} onExcl={v => s.set(r.sku, { price: String(v) })} testid={`short-price-tax-${r.sku}`} /></span>}</td>
  </tr>
}

/** The short items, each filled in to buy, and what Save will make. */
function ShortageTable({ s }: { s: Shortage }) {
  const { idx } = useApp()
  const by = new Map<string, number>()
  for (const l of s.body?.lines ?? []) by.set(l.supplierId, (by.get(l.supplierId) ?? 0) + 1)
  const value = (s.body?.lines ?? []).reduce((a, l) => a + round2(l.qty * l.unitPrice), 0)
  return <div className="pa-stack short-table">
    <table className="dt dt-stack" data-testid="short-table"><thead><tr><th>{t('Item')}</th><th className="num">{t('Short')}</th><th className="num">{t('Qty to buy')}</th><th>{t('Supplier')}</th><th className="num">{t('Unit cost')}</th></tr></thead>
      <tbody>{s.rows.map(r => <ShortRow key={r.sku} r={r} s={s} />)}</tbody></table>
    <div className="short-foot">
      <Field label="Expected on (optional)"><input type="date" min={today()} value={s.expected} onChange={e => s.setExpected(e.target.value)} data-testid="short-expected" /></Field>
      {by.size > 0 && <p className="small" data-testid="short-sum">{tf(by.size === 1 ? 'Save makes 1 draft purchase order, {amt} before VAT:' : 'Save makes {n} draft purchase orders, {amt} before VAT:', { n: by.size, amt: fmtAED(value) })}{' '}
        <b>{[...by].map(([id, k]) => `${idx.suppliers.get(id)?.name ?? ''} (${tf(k === 1 ? '1 item' : '{n} items', { n: k })})`).join(', ')}</b></p>}
    </div>
  </div>
}

/** On a new sales order, under its lines: the items the store cannot cover, bought in the same Save when ticked. */
export function ShortageBox({ s }: { s: Shortage }) {
  if (!s.rows.length) return null
  return <div className="short-box" data-testid="short-box">
    <label className="check"><input type="checkbox" checked={s.on} onChange={e => s.setOn(e.target.checked)} data-testid="short-with-order" /> <span><b>{tf(s.rows.length === 1 ? '1 item is short. Raise its purchase order with this order' : '{n} items are short. Raise their purchase orders with this order', { n: s.rows.length })}</b></span></label>
    {!s.on && <p className="small muted">{t('Left unticked, only the sales order is saved. You can still buy from the order later with Buy the shortage.')}</p>}
    {s.on && <ShortageTable s={s} />}
  </div>
}

/** What was saved, with the purchase orders made in the same step. */
export const boughtText = (bought: BoughtPO[] | undefined, text: string) => bought?.length ? `${text} ${madeText(bought)}` : text
const madeText = (pos: BoughtPO[]) => tf(pos.length === 1 ? 'Purchase order {list} saved as a draft.' : 'Purchase orders {list} saved as drafts.', { list: pos.map(p => `${p.docNo} (${p.supplierName})`).join(', ') })

/** The step on a saved order: shown only to a user who buys, and only while something on it is short and nothing is bringing it in. */
export function useBuyShortage(so: SalesOrder): { can: boolean; open: () => void; popup: ReactNode } {
  const b = useOrderBuying(so.id)
  const { can: may } = useApp()
  const [open, setOpen] = useState(false)
  const rows = (b?.lines ?? []).filter(l => Number(l.toBuy) > 0).map(l => ({ sku: l.sku, short: Number(l.toBuy) }))
  const can = !!b?.actions.includes('buy') && rows.length > 0 && may('procurement', 'create')
  return { can, open: () => setOpen(true), popup: open && can ? <BuyShortPopup so={so} rows={rows} onClose={() => setOpen(false)} /> : null }
}
function BuyShortPopup({ so, rows, onClose }: { so: SalesOrder; rows: { sku: string; short: number }[]; onClose: () => void }) {
  const { idx, serverAct, busy } = useApp()
  const s = useShortage({ on: true, always: true, rows, wh: so.wh })
  const go = async () => { if (s.body && await serverAct(() => buyShortOnServer(so.id, s.body!), r => madeText(r.pos))) onClose() }
  return <Modal entry wide title={tf('Buy the shortage for {no}', { no: so.no })} onClose={onClose} testid="buy-short"
    actions={<><Btn variant="primary" icon={<ShoppingCart size={16} />} disabled={busy || !s.body} title={s.gap || undefined} onClick={() => void go()} data-testid="buy-short-save">Save</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
    <p className="small muted">{tf('{wh} cannot cover these for {customer}. The best supplier and their last price are filled in; change any of them. Each purchase order is saved as a draft and linked to {no}.', { wh: idx.whs.get(so.wh)?.name ?? '', customer: idx.customers.get(so.customerId)?.name ?? '', no: so.no })}</p>
    <ShortageTable s={s} />
    {s.gap && <p className="small neg" role="status" data-testid="buy-short-gap">{s.gap}</p>}
  </Modal>
}

const RAW: Record<string, string> = { draft: 'Draft', open: 'Open', requested: 'Requested', approved: 'Approved', part_approved: 'Part approved', rejected: 'Rejected', dispatched: 'In transit', partly_received: 'Partially Received', received: 'Received', closed: 'Closed', cancelled: 'Cancelled',
  confirmed: 'Confirmed', partly_invoiced: 'Partly invoiced', invoiced: 'Invoiced' }
export const rawStatus = (s: string) => RAW[s] ?? s
type Src = NonNullable<ReturnType<typeof useOrderBuying>>['sources'][number]
export const sourceSpec = (s: Pick<Src, 'type' | 'id' | 'open'>): DrawerSpec | undefined => !s.open ? undefined : { kind: s.type === 'po' ? 'po' : 'transfer', id: s.id }

/** On a sales order: the purchase orders and transfers raised for it, before and after the goods arrive. */
export function SOSources({ so }: { so: SalesOrder }) {
  const { idx, openDrawer } = useApp()
  const list = useOrderBuying(so.id)?.sources ?? []
  if (!list.length) return null
  const status = (s: Src) => { const po = s.type === 'po' ? idx.data.pos.find(p => p.id === s.id) : undefined; return po ? poStatusOf(idx.data, po) : rawStatus(s.status) }
  return <Section title="Bought for this order">
    <div className="pa-stack"><table className="dt dt-stack" data-testid="so-sources"><thead><tr><th>{t('Document')}</th><th>{t('From')}</th><th>{t('Items')}</th><th>{t('Expected')}</th><th>{t('Status')}</th></tr></thead>
      <tbody>{list.map(s => { const spec = sourceSpec(s); return <tr key={s.id} data-testid={`so-source-${s.docNo}`}>
        <td>{spec ? <button type="button" className="link" onClick={() => openDrawer({ ...spec, keep: true } as DrawerSpec)}><b>{s.docNo}</b></button> : <b>{s.docNo}</b>} <span className="muted small">{t(s.type === 'po' ? 'Purchase order' : 'Transfer')}</span></td>
        <td className="nm-cell">{s.supplierName ?? <span className="muted">-</span>}</td>
        <td>{s.lines.map(l => `${fmtQty(Number(l.qty))} × ${l.sku}`).join(', ') || <span className="muted">-</span>}</td>
        <td>{s.expected ? fmtDate(s.expected) : <span className="muted">-</span>}</td>
        <td><StatusBadge status={status(s)} /></td></tr> })}</tbody></table></div>
  </Section>
}

/** On a purchase order or transfer, beside Linked documents: the sales orders it was raised for. */
export function ForOrders({ type, id }: { type: 'po' | 'transfer'; id: string }) {
  const { openDrawer } = useApp()
  const orders = useOrdersFor(type, id)
  if (!orders.length) return null
  return <span className="for-orders" data-testid="for-orders">{t(orders.length === 1 ? 'For sales order' : 'For sales orders')}{' '}
    {orders.map((o, i) => <span key={o.id}>{i ? ', ' : ''}{o.open ? <button type="button" className="link" onClick={() => openDrawer({ kind: 'so', id: o.id, keep: true })} data-testid={`for-order-${o.docNo}`}><b>{o.docNo}</b></button> : <b>{o.docNo}</b>}{o.customerName ? <span className="muted"> · {o.customerName}</span> : null}{o.status === 'cancelled' ? <> <Badge tone="red">{tStatus('Cancelled')}</Badge></> : null}</span>)}</span>
}
