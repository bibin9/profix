/* Round 3: the "360 view" of a customer or supplier, between the figures and the Details on their panel. Four small parts:
 * Money (what is owed by age, and how long payment usually takes), Open documents (each with its one valid next step),
 * Trend (twelve months excl. VAT, and a customer's top items with gross margin) and Credit (limit used, last activity).
 * Every figure opens its source: a document, a filtered Transactions list, or an item. The rules are in lib/party360.ts. */
import { lazy, Suspense, useMemo, useState } from 'react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Section, StatusBadge } from '../components/ui'
import { Btn } from './common'
import { t as tx, tf, tfParts, tCount } from '../lib/i18n'
import { invoicesFirst } from '../lib/docOrder'
import { awaitingDelivery, heldForPayment, docValue, invoiceBalance, soToInvoice, VAT_RATE, billsOrder } from '../lib/engine'
import { billBalance, billStatus, unbilledReceipts } from '../lib/accounting'
import { invoiceStatus } from '../lib/selling'
import { quoteStatus } from './Quotes'
import { facts } from '../reports/home/data'
import { marginText } from '../reports/mis/fmt'
import { cx, fmtAED, fmtDate, monthTick, monthYear, round2, today } from '../lib/util'
import {
  AGE_BUCKET_NAME, ageSplit, avgDaysToPay, billNext, buyingHabit, billOpen, creditUse, firstOpen, invoiceNext, invoiceOpen, lastActivity, monthSeries,
  monthsWithFigures, NEXT_LABEL, rowKey, owedLabel, payLabel, poNext, poOpen, quoteNext, quoteOpen, seriesTotal, shareOfTotal, soNext, soOpen,
  topItems, trendDrawable, type NextStep, type OpenDoc, type PartySide,
} from '../lib/party360'

import { customerRating } from '../lib/ratings'
import { activitiesFor, activityBucket, contacts } from '../lib/crm'
import { stageLabel } from '../lib/stages'
import { customerGroupOf, dealValue } from '../lib/engine'
import { ActivityDone } from './Crm'
import { GradeChip } from './Docs'

const Party360Chart = lazy(() => import('./Party360Chart'))

/** A row of the panel's Transactions list, as far as the 360 view needs it. */
export interface P360Row { date: string; kind: string; no: string; open: DrawerSpec }
/** Narrow the panel's Transactions list to these documents (kind and number), under this label. */
export type P360Filter = (label: string, keys: Set<string>) => void

type Doc = OpenDoc & { open: DrawerSpec; step?: DrawerSpec }

export function Party360({ side, id, rows, onFilter }: { side: PartySide; id: string; rows: P360Row[]; onFilter: P360Filter }) {
  const { idx, openDrawer, can, server } = useApp()
  const d = idx.data
  const asOf = today()
  const p = (side === 'customers' ? idx.customers : idx.suppliers).get(id)

  const v = useMemo(() => {
    if (side === 'customers') {
      const invs = d.invoices.filter(i => i.customerId === id)
      const age = ageSplit(invs.map(i => ({ id: i.id, no: i.no, dueDate: i.dueDate, balance: invoiceBalance(i) })), asOf)
      const pay = avgDaysToPay(invs.map(i => ({ id: i.id, date: i.date, balance: invoiceBalance(i) })), d.payments.filter(x => x.kind === 'receipt' && x.partyId === id), asOf)
      const docs: Doc[] = []
      for (const q of d.quotations.filter(x => x.customerId === id)) {
        const st = quoteStatus(q)
        if (!quoteOpen(st)) continue
        const next = quoteNext({ status: st }, { create: can('sales', 'create'), convert: !server || !!q.actions?.includes('convert') })
        docs.push({ key: rowKey('Quotation', q.no), kind: 'Quotation', no: q.no, date: q.date, amount: round2(docValue(q.lines) * (1 + VAT_RATE)), status: st, next, open: { kind: 'quote', id: q.id },
          step: next === 'make-order' && server ? { kind: 'so-new', fromQuote: q.id } : { kind: 'quote', id: q.id } })
      }
      for (const so of d.salesOrders.filter(x => x.customerId === id)) {
        const flow = server && so.serverFlow ? { deliver: so.serverFlow.actions.includes('deliver') || so.serverFlow.actions.includes('deliver_invoice'), ...(so.saleOrder ? { invoiceFirst: invoicesFirst({ saleOrder: so.saleOrder.slice(0, 1) }) } : {}), invoice: so.serverFlow.actions.includes('invoice') } : undefined
        const f = { status: so.status, pendingDelivery: invs.some(i => billsOrder(i, so.id) && awaitingDelivery(i) && !heldForPayment(i)), leftToInvoice: flow ? 0 : soToInvoice(d, so).reduce((s, l) => s + l.qty, 0), flow }
        if (!soOpen(f)) continue
        const next = soNext(f, { deliver: can('sales', 'post'), invoice: server ? can('sales', 'create') || can('finance', 'create') : can('sales', 'post') })
        docs.push({ key: rowKey('Sales order', so.no), kind: 'Sales order', no: so.no, date: so.date, amount: round2(so.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE)), status: so.status, next, open: { kind: 'so', id: so.id }, step: { kind: 'so', id: so.id } })
      }
      for (const i of invs) {
        const f = { awaitingDelivery: awaitingDelivery(i), payHold: heldForPayment(i), balance: invoiceBalance(i), foreignCurrency: !!i.fx }
        if (!invoiceOpen(f)) continue
        const next = invoiceNext(f, { deliver: can('sales', 'post'), pay: can('finance', 'post') })
        docs.push({ key: rowKey('Invoice', i.no), kind: 'Invoice', no: i.no, date: i.date, amount: Math.max(0, f.balance), status: invoiceStatus(i, asOf), next, open: { kind: 'invoice', id: i.id },
          step: next === 'receive-pay' ? { kind: 'receipt-new', customerId: id, invoiceIds: [i.id] } : { kind: 'invoice', id: i.id } })
      }
      const lines = facts(idx).filter(l => l.customerId === id)
      const series = monthSeries(lines.map(l => ({ date: l.date, amount: l.net })), asOf)
      const from = `${series[0].month}-01`
      const top = topItems(lines.filter(l => l.date >= from && l.date <= asOf).map(l => ({ key: l.sku || `~${l.item}`, label: l.item, net: l.net, cost: l.cost })))
      const monthKeys = (m: string) => new Set(invs.filter(i => i.date.startsWith(m)).map(i => rowKey('Invoice', i.no)))
      return { age, pay, docs, series, top, owed: age.total, monthKeys, ageKind: 'Invoice' }
    }
    const bills = d.bills.filter(b => b.supplierId === id)
    const age = ageSplit(bills.map(b => ({ id: b.id, no: b.no, dueDate: b.dueDate, balance: billBalance(b) })), asOf)
    const pay = avgDaysToPay(bills.map(b => ({ id: b.id, date: b.date, balance: billBalance(b) })), d.payments.filter(x => x.kind === 'supplier' && x.partyId === id), asOf)
    const docs: Doc[] = []
    for (const po of d.pos.filter(x => x.supplierId === id)) {
      const f = { status: po.status, cancelled: po.cancelled, lines: po.lines, deliveries: (po.grns ?? po.receipts).length, unbilledReceipts: unbilledReceipts(d, po.id).length, draft: server && po.status === 'Awaiting approval' && !po.approvalId }
      if (!poOpen(f)) continue
      const next = poNext(f, { confirm: can('procurement', 'create'), receive: can('procurement', 'post'), bill: can('finance', 'create') })
      docs.push({ key: rowKey('Purchase order', po.no), kind: 'Purchase order', no: po.no, date: po.date, amount: round2(po.lines.reduce((s, l) => s + l.qty * l.cost, 0) * (1 + VAT_RATE)), status: po.status, next, open: { kind: 'po', id: po.id },
        step: next === 'bill' ? { kind: 'bill-new', poId: po.id } : { kind: 'po', id: po.id } })
    }
    for (const b of bills) {
      const bal = billBalance(b)
      if (!billOpen({ balance: bal })) continue
      const next = billNext({ balance: bal, hold: b.hold, releasedBy: b.releasedBy }, { pay: can('finance', 'post') })
      docs.push({ key: rowKey('Bill', b.no), kind: 'Bill', no: b.no, date: b.date, amount: bal, status: billStatus(b, asOf), next, open: { kind: 'bill', id: b.id }, step: { kind: 'supplier-pay', supplierId: id, billId: b.id } })
    }
    const series = monthSeries(bills.filter(b => !b.opening).map(b => ({ date: b.date, amount: b.net })), asOf)
    const monthKeys = (m: string) => new Set(bills.filter(b => !b.opening && b.date.startsWith(m)).map(b => rowKey('Bill', b.no)))
    return { age, pay, docs, series, top: [], owed: age.total, monthKeys, ageKind: 'Bill' }
  }, [d, idx, side, id, asOf, can, server])

  if (!p) return null
  const { age, pay, docs, series, top } = v
  const open = firstOpen(docs, 5)
  const credit = creditUse(v.owed, p.creditLimit)
  const last = lastActivity(rows)
  const withFigures = monthsWithFigures(series)
  const total = seriesTotal(series)
  const isCust = side === 'customers'
  const docWord = (n: number) => tCount(n, isCust ? 'invoice' : 'bill', isCust ? 'invoices' : 'bills')
  const openDocsFilter = () => onFilter(tx('Open documents'), new Set(docs.map(x => x.key)))
  const pickBucket = (i: number) => {
    const s = age.slices[i]
    if (s.docs.length === 1) { openDrawer({ kind: isCust ? 'invoice' : 'bill', id: s.docs[0].id }); return }
    onFilter(`${tx('Open documents')} · ${tx(AGE_BUCKET_NAME[s.bucket])}`, new Set(s.docs.map(x => rowKey(v.ageKind, x.no))))
  }
  const pickMonth = (m: string) => onFilter(monthYear(m), v.monthKeys(m))
  const chartData = series.map((s, i) => ({ month: s.month, name: monthYear(s.month), tick: monthTick(s.month, i === 0), value: s.value }))
  const nextBtn = (x: Doc, step: NextStep) => <Btn size="sm" variant="ghost" className="p360-next" onClick={() => openDrawer(x.step ?? x.open)} data-testid={`p360-next-${x.no}`}>{NEXT_LABEL[step]}</Btn>

  return (
    <Section title="360 view" className="p360">
      <div className="p360-grid" data-testid="party-360">
        {/* 1. Money */}
        <div className="p360-part" data-testid="p360-money">
          <h4>{tx('Money')}</h4>
          <div className="p360-owed">
            <span className="muted">{tx(owedLabel(side))}</span>
            {age.total > 0.005
              ? <button className="link p360-big num" onClick={() => onFilter(tx(owedLabel(side)), new Set(age.slices.flatMap(s => s.docs.map(x => rowKey(v.ageKind, x.no)))))} data-testid="p360-owed">{fmtAED(age.total)}</button>
              : <b className="p360-big num" data-testid="p360-owed">{fmtAED(0)}</b>}
            {age.overdue > 0.005 && <span className="neg small">{tf('{amount} overdue', { amount: fmtAED(age.overdue) })}</span>}
          </div>
          {age.total > 0.005 && <>
            <div className="p360-bar" role="img" aria-label={age.slices.filter(s => s.amount > 0.005).map(s => `${tx(AGE_BUCKET_NAME[s.bucket])} ${fmtAED(s.amount)}`).join(', ')}>
              {age.slices.map((s, i) => s.amount > 0.005 && <span key={s.bucket} className={`p360-seg b${i}`} style={{ width: `${shareOfTotal(s.amount, age.total) * 100}%` }} title={`${tx(AGE_BUCKET_NAME[s.bucket])}: ${fmtAED(s.amount)}`} />)}
            </div>
            <div className="p360-chips" data-testid="p360-ageing">
              {age.slices.map((s, i) => <button key={s.bucket} type="button" className={cx('p360-chip', `b${i}`)} disabled={s.amount <= 0.005} onClick={() => pickBucket(i)} data-testid={`p360-age-${i}`}>
                <i aria-hidden /><span>{tx(s.bucket)}</span><b className="num">{fmtAED(s.amount)}</b></button>)}
            </div>
          </>}
          <p className="p360-pay" data-testid="p360-pay">{pay.days == null
            ? <span className="muted">{tx(isCust ? 'Not enough paid invoices yet' : 'Not enough paid bills yet')}</span>
            // round 4 (C2): paid on the day of the document reads as such, not as "0 days"
            : <>{pay.days === 0 ? tx(isCust ? 'Usually pays on the day of the invoice' : 'We usually pay on the day of the bill') : tf(payLabel(side) + ' {days}', { days: tCount(pay.days, 'day', 'days') })} <span className="muted small">{tf('average of {docs} paid in the last 12 months', { docs: docWord(pay.count) })}</span></>}</p>
        </div>

        {/* 2. Open documents */}
        <div className="p360-part" data-testid="p360-open">
          <h4>{tx('Open documents')}</h4>
          {open.total === 0 ? <p className="muted small">{tx('No open documents')}</p> : <>
            <ul className="p360-docs">
              {open.shown.map(x => <li key={x.key} data-testid="p360-doc">
                <button className="link p360-doc-no" onClick={() => openDrawer(x.open)} title={tx(x.kind)}>{x.no}</button>
                <span className="muted small">{tx(x.kind)} · {fmtDate(x.date)}</span>
                <span className="num p360-doc-amt">{fmtAED(x.amount)}</span>
                <StatusBadge status={x.status} />
                {x.next ? nextBtn(x, x.next) : <span className="p360-next-none" aria-hidden />}
              </li>)}
            </ul>
            {open.total > open.shown.length && <button className="link small" onClick={openDocsFilter} data-testid="p360-show-all">{tf('Show all {n}', { n: open.total })}</button>}
          </>}
        </div>

        {/* 3. Trend */}
        <div className="p360-part" data-testid="p360-trend">
          <h4>{tx('Last 12 months')}</h4>
          {withFigures === 0
            ? <p className="muted small" data-testid="p360-trend-note">{tx(isCust ? 'No sales in the last 12 months.' : 'No purchases in the last 12 months.')}</p>
            : !trendDrawable(series)
              ? <p className="small" data-testid="p360-trend-note">{tf('Only one month of the last 12 has figures: {month}, {amount}. The chart appears once two months have figures.', { month: monthYear(series.find(s => Math.abs(s.value) > 0.004)!.month), amount: fmtAED(total) })}</p>
              : <Suspense fallback={<div className="chart-loading p360-chart" aria-busy="true" />}><Party360Chart data={chartData} side={side} onPick={pickMonth} /></Suspense>}
          {withFigures > 0 && <p className="small" data-testid="p360-trend-total">{tfParts(isCust ? 'Net sales, excl. VAT: {total}' : 'Purchases, excl. VAT: {total}', {
            total: <button key="t" className="link num" onClick={() => onFilter(tx(isCust ? 'Invoice' : 'Bill'), new Set(rows.filter(r => r.kind === (isCust ? 'Invoice' : 'Bill') && r.date >= `${series[0].month}-01`).map(r => rowKey(r.kind, r.no))))}>{fmtAED(total)}</button> })}</p>}
          {isCust && top.length > 0 && <div className="p360-top" data-testid="p360-top">
            <span className="muted small">{tx('Top items by value')}</span>
            <ol>{top.map(t => <li key={t.key}>
              {t.key.startsWith('~') ? <span className="p360-top-name">{t.label}</span> : <button className="link p360-top-name" onClick={() => openDrawer({ kind: 'profile', of: { type: 'items', id: t.key } })}>{t.label}</button>}
              <span className="num">{fmtAED(t.net)}</span>
              <span className={cx('small', t.margin != null && t.margin < 0 ? 'neg' : 'muted')}>{t.margin == null ? tx('Not costed yet') : tf('margin {pct}', { pct: marginText(t.margin) })}</span>
            </li>)}</ol>
          </div>}
        </div>

        {/* 4. Credit */}
        <div className="p360-part" data-testid="p360-credit">
          <h4>{tx('Credit and activity')}</h4>
          {credit ? <>
            <p className="small" data-testid="p360-credit-used">{tf('{used} of {limit} used', { used: fmtAED(credit.used), limit: fmtAED(credit.limit) })}</p>
            <div className={cx('p360-meter', credit.tone)} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(credit.ratio * 100)} aria-label={tx('Credit limit used')}>
              <span style={{ width: `${Math.min(100, credit.ratio * 100)}%` }} />
            </div>
            {credit.tone !== 'ok' && <p className={cx('small', credit.tone === 'danger' ? 'neg' : 'p360-warn')} data-testid="p360-credit-note">{credit.tone === 'danger'
              ? tf('Over the limit by {amount}', { amount: fmtAED(round2(credit.used - credit.limit)) })
              : tf('{pct} of the limit is used', { pct: `${Math.round(credit.ratio * 100)}%` })}</p>}
          </> : <p className="muted small" data-testid="p360-credit-used">{tx('No credit limit set')}</p>}
          <p className="small p360-last" data-testid="p360-last">{last
            ? tfParts('Last activity: {date} {doc}', { date: fmtDate(last.date), doc: <button key="l" className="link" onClick={() => openDrawer(last.open)}>{`${tx(last.kind)} ${last.no}`}</button> })
            : <span className="muted">{tx('No activity yet')}</span>}</p>
        </div>
        {isCust && <Buying id={id} />}
        {isCust && can('crm', 'view') && <CrmPart id={id} inactive={p.inactive} />}
      </div>
    </Section>
  )
}

/** CRM stage 1: how the customer is classed, how often they buy, and when they last did. */
function Buying({ id }: { id: string }) {
  const { idx, openDrawer } = useApp(), d = idx.data, asOf = today()
  const c = idx.customers.get(id)!, invs = d.invoices.filter(i => i.customerId === id)
  const h = buyingHabit(invs.map(i => i.date), asOf)
  const lastInv = h.last ? invs.filter(i => i.date === h.last).at(-1) : undefined
  const classed = [c.category, c.customerType, c.slab && tf('Slab {slab}', { slab: c.slab }), customerGroupOf(d, id)?.name].filter(Boolean) as string[]
  return <div className="p360-part" data-testid="p360-buying">
    <h4>{tx('Buying pattern')}</h4>
    <div className="p360-tags" data-testid="p360-class"><GradeChip r={customerRating(d, id, asOf)} />{classed.map(x => <span key={x} className="pchip">{tx(x)}</span>)}</div>
    <p className="small" data-testid="p360-every">{h.every === null
      ? <span className="muted">{tx(h.last ? 'Not enough purchases yet to say how often they buy' : 'No purchases yet')}</span>
      : tf('Buys about every {days}', { days: tCount(h.every, 'day', 'days') })}</p>
    {h.last && <p className="small" data-testid="p360-last-buy">{tfParts('Last purchase: {date} {doc}', { date: fmtDate(h.last), doc: lastInv ? <button key="l" className="link" onClick={() => openDrawer({ kind: 'invoice', id: lastInv.id })}>{lastInv.no}</button> : '' })}
      {' '}<span className="muted">{h.daysSince === 0 ? tx('today') : tf('{days} ago', { days: tCount(h.daysSince!, 'day', 'days') })}</span></p>}
    {h.late && <p className="small p360-warn" data-testid="p360-late">{tx('Longer than usual since they last bought. A call may help.')}</p>}
  </div>
}

/** CRM stage 1: the people, the open deals and the next follow-up, each opening its own record. */
function CrmPart({ id, inactive }: { id: string; inactive?: boolean }) {
  const { idx, openDrawer, can } = useApp(), d = idx.data
  const [closing, setClosing] = useState<string | null>(null)
  const people = contacts(d).filter(c => c.partyType === 'customer' && c.partyId === id).sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
  const deals = d.deals.filter(x => x.customerId === id), open = deals.filter(x => x.stage !== 'Won' && x.stage !== 'Lost')
  const next = activitiesFor(d, 'customer', id).filter(a => a.status === 'Open').sort((a, b) => a.due.localeCompare(b.due))[0]
  const add = can('crm', 'create') && !inactive
  return <div className="p360-part" data-testid="p360-crm">
    <h4>{tx('People, deals and follow-ups')}</h4>
    <p className="small" data-testid="p360-people">{people.length ? <>{people.slice(0, 3).map(c => <span key={c.id} className="p360-person"><b>{c.name}</b>{c.role ? `, ${c.role}` : ''}{c.phone ? ` · ${c.phone}` : ''}</span>)}
      {people.length > 3 && <span className="muted">{tf('and {n} more', { n: people.length - 3 })}</span>}</> : <span className="muted">{tx('No contacts yet')}</span>}</p>
    {open.length ? <ul className="p360-docs">{open.slice(0, 3).map(x => <li key={x.id} data-testid="p360-deal"><button className="link p360-doc-no" onClick={() => openDrawer({ kind: 'deal', id: x.id })}>{x.no}</button>
      <span className="muted small">{x.title}</span><span className="num p360-doc-amt">{fmtAED(dealValue(x))}</span><StatusBadge status={stageLabel(d, x.stage)} /></li>)}</ul>
      : <p className="small muted">{tx(deals.length ? 'No open deals' : 'No deals yet')}</p>}
    {open.length > 3 && <p className="small muted">{tf('and {n} more', { n: open.length - 3 })}</p>}
    <p className="small" data-testid="p360-next-act">{next ? <>{tf('Next: {type} on {date}', { type: tx(next.type), date: fmtDate(next.due) })} <b>{next.subject}</b> {activityBucket(next) === 'Overdue' && <span className="neg">{tx('Overdue')}</span>}
      {can('crm', 'create') && <> <button type="button" className="link" onClick={() => setClosing(next.id)} data-testid="p360-act-done">{tx('Done')}</button></>}</> : <span className="muted">{tx('No follow-up planned')}</span>}</p>
    {add && <div className="p360-acts">
      <Btn size="sm" onClick={() => openDrawer({ kind: 'activity-new', type: 'Call', related: { kind: 'customer', id }, keep: true })} data-testid="p360-add-act">Add follow-up</Btn>
      <Btn size="sm" onClick={() => openDrawer({ kind: 'contact-new', partyId: id, keep: true })} data-testid="p360-add-contact">Add contact</Btn>
      <Btn size="sm" onClick={() => openDrawer({ kind: 'deal-new', preset: { customerId: id }, keep: true })} data-testid="p360-add-deal">New deal</Btn></div>}
    {next && closing === next.id && <ActivityDone a={next} onDone={() => setClosing(null)} />}
  </div>
}
