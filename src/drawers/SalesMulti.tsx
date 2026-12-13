// D14 (answered yes, customer-wise): several open sales orders of one customer on one delivery note, or billed on one
// tax invoice, the way several purchase orders of one supplier go on one goods receipt (GRNMulti). Server mode only.
import { useEffect, useState } from 'react'
import { Truck, FileText } from 'lucide-react'
import { useApp } from '../lib/store'
import { Drawer, Field, Section } from '../components/ui'
import { Btn, Actions } from './common'
import { t as tr, tf } from '../lib/i18n'
import { SelCheck } from '../components/Selection'
import { pageState, toggle as toggleSel } from '../lib/selection'
import { MasterSelect } from '../components/MasterSelect'
import { openSOLinesOnServer, deliverManyOnServer, invoiceManyOnServer, type SOpenSOLine } from '../lib/server'
import { fmtAED, fmtDate, fmtQty, round2, today } from '../lib/util'

const SO_STATE: Record<string, string> = { confirmed: 'Confirmed', partly_invoiced: 'Partly delivered' }

export function SalesMulti({ mode, customerId, soId }: { mode: 'deliver' | 'invoice'; customerId?: string; soId?: string }) {
  const { idx, serverAct, openDrawer, busy } = useApp()
  const start = soId ? idx.data.salesOrders.find(s => s.id === soId) : undefined
  const [cust, setCust] = useState(start?.customerId ?? customerId ?? '')
  const [got, setGot] = useState<{ cust: string; rows: SOpenSOLine[] } | null>(null)
  const rows = !cust ? [] : got?.cust === cust ? got.rows : null
  const [picked, setPicked] = useState<string[]>(soId ? [soId] : [])
  const [qty, setQty] = useState<Record<string, string>>({})
  const [offLines, setOffLines] = useState<ReadonlySet<string>>(() => new Set())
  const [date, setDate] = useState(today())
  const [vehicle, setVehicle] = useState('')
  useEffect(() => {
    if (!cust) return
    let on = true
    openSOLinesOnServer({ customerId: cust, for: mode }).then(r => { if (on) setGot({ cust, rows: r }) }, () => { if (on) setGot({ cust, rows: [] }) })
    return () => { on = false }
  }, [cust, mode])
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
  const q = (r: SOpenSOLine) => qty[k(r)] !== undefined ? Number(qty[k(r)]) || 0 : Number(r.left)
  const chosen = (rows ?? []).filter(r => picked.includes(r.soId))
  const lineOn = (r: SOpenSOLine) => !offLines.has(k(r))
  const sending = chosen.filter(r => lineOn(r) && q(r) > 0)
  const linesState = pageState(new Set(chosen.filter(lineOn).map(k)), chosen.map(k))
  // the order's own amounts, in proportion (VAT included on the invoice)
  const value = round2(sending.reduce((t, r) => t + q(r) / Number(r.qty) * (Number(r.net) + (mode === 'invoice' ? Number(r.vat) : 0)), 0))
  const over = chosen.filter(lineOn).find(r => q(r) > Number(r.left) + 1e-9 || q(r) < 0)
  const sendingOrders = [...new Set(sending.map(r => r.soId))]
  const ready = sendingOrders.length >= 2 && !over
  const body = () => sendingOrders.map(id => ({ soId: id, lines: sending.filter(r => r.soId === id).map(r => ({ lineNo: r.lineNo, qty: q(r) })) }))
  const nos = () => sendingOrders.map(id => orders.find(o => o.soId === id)?.docNo).join(', ')
  const save = () => mode === 'deliver'
    ? void serverAct(() => deliverManyOnServer({ date, vehicle, orders: body() }), r => tf('Delivery note {dn} posted for orders {nos}. Invoice them when you are ready.', { dn: r.docNo, nos: nos() }))
      .then(r => { if (r) openDrawer({ kind: 'so', id: sendingOrders[0]! }, true) })
    : void serverAct(() => invoiceManyOnServer({ date, orders: body() }), r => tf('Tax invoice {inv} raised for orders {nos}.', { inv: r.docNo, nos: nos() }))
      .then(r => { if (r) openDrawer({ kind: 'invoice', id: r.id }, true) })
  const deliver = mode === 'deliver'
  const t = (x: string) => tr(x)
  return (
    <Drawer xwide dirty={picked.length > 0} title={deliver ? 'Deliver several orders together' : 'Invoice several orders together'}
      subtitle={deliver ? 'One delivery note for goods of several open orders of one customer: tick the orders, change any quantity, and post.' : 'One tax invoice for what was delivered on several orders of one customer: tick the orders, change any quantity, and post.'}
      footer={<Actions>{deliver
        ? <Btn perm={['sales', 'post']} variant="primary" icon={<Truck size={16} />} disabled={busy || !ready} onClick={save} data-testid="so-multi-save">Deliver goods</Btn>
        : <Btn variant="primary" icon={<FileText size={16} />} disabled={busy || !ready} onClick={save} data-testid="so-multi-save">Raise invoice</Btn>}</Actions>}>
      <div className="form-grid">
        <Field label="Customer" required><MasterSelect kind="customer" value={cust} onChange={pickCustomer} testid="so-multi-customer"><option value="">Choose…</option>{idx.data.customers.filter(c => !c.inactive).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect></Field>
        <Field label="Date"><input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="so-multi-date" /></Field>
        {deliver && <Field label="Vehicle"><input value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder="Optional" data-testid="so-multi-vehicle" /></Field>}
      </div>
      {cust && rows === null && <p className="muted" aria-busy="true">Loading open orders…</p>}
      {cust && rows && !orders.length && <p className="muted" data-testid="so-multi-none">{deliver ? 'No confirmed order of this customer has goods still to deliver in your branches.' : 'No confirmed order of this customer has anything delivered and not yet invoiced in your branches.'}</p>}
      {orders.length > 0 && <Section title="Open orders of this customer">
        <p className="muted small">Orders go together only when they are for the same branch and store and in the same currency. The first order ticked decides. Tick at least two.</p>
        <table className="dt" data-testid="so-multi-orders"><thead><tr><th className="sel-cell"><SelCheck state={ordersState} onChange={pickAll} disabled={!fits.length} label={t('Select every order that can go together')} testid="so-multi-pick-all" /></th><th>{t('Sales order')}</th><th>{t('Date')}</th><th>{t('Customer ref')}</th><th>{t('Ship from')}</th><th>{t('Status')}</th><th>{deliver ? t('Still to deliver') : t('Ready to invoice')}</th></tr></thead>
          <tbody>{orders.map(o => { const off = why(o); return <tr key={o.soId} className={off ? 'muted' : undefined} data-testid={`so-multi-so-${o.docNo}`}>
            <td className="sel-cell"><input type="checkbox" className="sel-check" checked={picked.includes(o.soId)} disabled={!!off && !picked.includes(o.soId)} onChange={() => toggle(o.soId)} aria-label={`${deliver ? t('Deliver') : t('Invoice')} ${o.docNo}`} data-testid={`so-multi-pick-${o.docNo}`} /></td>
            <td><button className="link" onClick={() => openDrawer({ kind: 'so', id: o.soId })}>{o.docNo}</button>{off && <div className="small" data-testid={`so-multi-off-${o.docNo}`}>{t('Not with')} {first?.docNo}: {off}</div>}</td>
            <td>{fmtDate(o.date)}</td><td>{o.customerRef || '-'}</td><td>{o.whName}{o.currency ? ` · ${o.currency}` : ''}</td><td data-testid={`so-multi-status-${o.docNo}`}>{t(SO_STATE[o.status] ?? o.status)}</td>
            <td className="small">{(rows ?? []).filter(r => r.soId === o.soId).map(r => `${fmtQty(Number(r.left))} × ${r.sku}`).join(', ')}</td></tr> })}</tbody></table>
      </Section>}
      {chosen.length > 0 && <Section title={deliver ? 'Quantities to deliver' : 'Quantities to invoice'}>
        <p className="small" data-testid="so-multi-lines-count">{tf('{n} of {m} lines selected', { n: chosen.filter(lineOn).length, m: chosen.length })}</p>
        <table className="dt" data-testid="so-multi-lines"><thead><tr><th className="sel-cell"><SelCheck state={linesState} onChange={() => setOffLines(linesState === 'all' ? new Set(chosen.map(k)) : new Set())} label={t('Select every line')} testid="so-multi-lines-all" /></th><th>{t('Sales order')}</th><th>{t('Item')}</th><th className="num">{t('Ordered')}</th><th className="num">{deliver ? t('Delivered') : t('Invoiced')}</th><th className="num">{deliver ? t('Still to deliver') : t('Ready to invoice')}</th><th className="num">{deliver ? t('Deliver now') : t('Invoice now')}</th><th className="num">{t('Price')}</th></tr></thead>
          <tbody>{chosen.map(r => <tr key={k(r)} className={lineOn(r) ? undefined : 'muted'} data-testid={`so-multi-line-${r.docNo}-${r.lineNo}`}>
            <td className="sel-cell"><SelCheck state={lineOn(r)} onChange={() => setOffLines(s => toggleSel(s, k(r)))} label={`${r.docNo} ${t('line')} ${r.lineNo}`} testid={`so-multi-line-on-${r.docNo}-${r.lineNo}`} /></td>
            <td>{r.docNo} · {r.lineNo}</td><td><b>{r.sku}</b> <span className="muted">{r.name}</span></td>
            <td className="num">{fmtQty(Number(r.qty))}</td><td className="num">{fmtQty(Number(deliver ? r.delivered : r.invoiced))}</td><td className="num">{fmtQty(Number(r.left))}</td>
            <td className="num"><input type="number" className="amt" min={0} max={Number(r.left)} disabled={!lineOn(r)} value={qty[k(r)] ?? r.left.replace(/\.?0+$/, '')} onChange={e => setQty(x => ({ ...x, [k(r)]: e.target.value }))} aria-label={`${deliver ? t('Deliver now') : t('Invoice now')} ${r.docNo} ${t('line')} ${r.lineNo}`} data-testid={`so-multi-qty-${r.docNo}-${r.lineNo}`} /></td>
            <td className="num">{fmtAED(Number(r.unitPrice))}</td></tr>)}</tbody></table>
        <div className="totals"><b data-testid="so-multi-value">{deliver ? t('Value at order prices') : t('Invoice total with VAT')} {fmtAED(value)}</b></div>
        {over && <p className="field-error" data-testid="so-multi-over">{over.sku} on {over.docNo}: only {fmtQty(Number(over.left))} {deliver ? 'is still to deliver' : 'is ready to invoice'}.</p>}
        {!over && picked.length > 0 && sendingOrders.length < 2 && <p className="muted small" data-testid="so-multi-need-two">{deliver ? 'Tick at least two orders with something to deliver. One order is delivered from its own screen.' : 'Tick at least two orders with something to invoice. One order is invoiced from its own screen.'}</p>}
        <p className="muted small">{deliver ? 'Enter less for a part delivery. The rest stays open on its order. Each order keeps its own delivered quantities and status.' : 'Only what went out on delivery notes, and services, can be invoiced. Each order keeps its own invoiced quantities and status.'}</p>
      </Section>}
    </Drawer>
  )
}
