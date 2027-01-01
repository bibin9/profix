import { BranchFilter, FiltersBtn, ReportFilters } from '../components/ReportFilters'
import { DateSpan } from '../components/DateSpan'
import { inSpan } from '../lib/customPeriod'
import { NO } from '../lib/noName'
import { WrapSelect } from '../components/MasterSelect'
import { useMemo, useState } from 'react'
import { DateSlicer } from '../components/DateSlicer'
import { Banknote, CalendarDays, CreditCard, HandCoins, PackageCheck, PackageX, Truck, Hourglass } from 'lucide-react'
import { useApp } from '../lib/store'
import { t, tAttr, tCount, tf } from '../lib/i18n'
import { key, notBelowZero } from '../lib/engine'
import { dailySales, pendingDeliveries, type PendingState } from '../lib/dailysales'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Badge, PageHeader, ScopeBadge, Section } from '../components/ui'
import { addDays, fmtAED, fmtDate, today } from '../lib/util'

/* Sales › Daily Sales & Collection (stationery checklist 8.4): the day's sales, cash and credit apart, and the money that
   came in, by salesman and by the account it went into. The dates default to today; the branch is the one picked in the
   top bar. A row opens its invoice or receipt. A salesperson (no finance view) sees their own sales, as on Cash Sales
   Collection. */
export function DailySalesPage() {
  const { idx, prefs, can, user, openDrawer } = useApp()
  const d = idx.data
  const [from, setFrom] = useState(today())
  const [to, setTo] = useState(today())
  const mineOnly = !can('finance', 'view')
  const r = useMemo(() => dailySales(d, { from, to, branch: prefs.branch, mineOnly, userId: user.id }), [d, from, to, prefs.branch, mineOnly, user.id])
  const one = from === to
  const day = one ? fmtDate(from) : tf('{from} to {to}', { from: fmtDate(from), to: fmtDate(to) })
  const shift = (n: number) => { setFrom(addDays(from, n)); setTo(addDays(to, n)) }

  return (
    <div>
      <PageHeader title="Daily Sales & Collection" subtitle={<><ScopeBadge /> <span className="muted">{tf('What was sold and what money came in, for {day}. Cash and credit sales apart; collections by salesman and by the account the money went into.', { day })}{mineOnly ? ` ${t('You see your own sales.')}` : ''}</span></>} />
      <ReportFilters testid="ds-bar" clear={{ to: [today(), today()], go: () => { setFrom(today()); setTo(today()) } }}><div className="toolbar slim ds-bar">
          <button className="btn" onClick={() => shift(-1)} data-testid="ds-prev" aria-label={tAttr('Previous day')}>‹</button>
          <label className="tf"><span>{tAttr('From')}</span><input type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} data-testid="ds-from" aria-label={tAttr('From')} /></label>
          <label className="tf"><span>{tAttr('To')}</span><input type="date" value={to} min={from} onChange={e => setTo(e.target.value)} data-testid="ds-to" aria-label={tAttr('To')} /></label>
          <DateSlicer from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} />
          <button className="btn" onClick={() => shift(1)} data-testid="ds-next" aria-label={tAttr('Next day')}>›</button>
          {(from !== today() || to !== today()) && <button className="btn" onClick={() => { setFrom(today()); setTo(today()) }} data-testid="ds-today">{t('Today')}</button>}
          <FiltersBtn /><BranchFilter />
      </div></ReportFilters>
      <div className="kpis kpis-4">
        <Kpi icon={<CalendarDays size={18} />} label="Sales" value={fmtAED(r.totals.sales)} sub={tf('{invoices}, VAT {amount}', { invoices: plural(r.totals.invoices, 'invoice'), amount: fmtAED(r.totals.vat) })} testid="ds-kpi-sales" />
        <Kpi icon={<Banknote size={18} />} label="Cash sales" value={fmtAED(r.totals.cash)} sub={r.totals.cashUnpaid > 0 ? tf('{amount} not paid yet', { amount: fmtAED(r.totals.cashUnpaid) }) : 'all paid'} tone={r.totals.cashUnpaid > 0 ? 'amber' : 'green'} testid="ds-kpi-cash" />
        <Kpi icon={<CreditCard size={18} />} label="Credit sales" value={fmtAED(r.totals.credit)} sub={plural(r.invoices.filter(i => i.saleType === 'credit').length, 'invoice')} testid="ds-kpi-credit" />
        <Kpi icon={<HandCoins size={18} />} label="Collected" value={fmtAED(r.totals.collected)} sub={plural(r.totals.receipts, 'receipt')} tone="green" testid="ds-kpi-collected" />
      </div>

      <Section title="By salesman">
        <div data-testid="ds-salesmen"><DataTable tools cols={[
          { key: 'name', label: 'Salesman' }, { key: 'invoices', label: 'Invoices', type: 'num', total: true },
          { key: 'cash', label: 'Cash sales', type: 'aed', total: true }, { key: 'credit', label: 'Credit sales', type: 'aed', total: true },
          { key: 'total', label: 'Total sales', type: 'aed', total: true }, { key: 'collected', label: 'Collected', type: 'aed', total: true },
        ]} rows={r.bySalesman.map(s => ({ _id: s.salesmanId || '-', name: s.salesman || t(NO.salesman), invoices: s.invoices, cash: s.cash, credit: s.credit, total: s.total, collected: s.collected }))}
          empty="No sales or collections on these dates." /></div>
        <p className="small muted rep-about">{t('Collected: money received on these dates against the salesman\'s invoices (of any date). Money not set against an invoice shows as No salesman.')}</p>
      </Section>

      <Section title="Sales">
        <div data-testid="ds-invoices"><DataTable tools cols={[
          { key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Invoice' }, { key: 'customer', label: 'Customer' }, ...(mineOnly ? [] : [{ key: 'salesman', label: 'Salesman' }]),
          { key: 'type', label: 'Cash or credit', render: x => <span data-testid={`ds-type-${x.doc}`}><Badge tone={x.type === 'Cash' ? 'green' : 'blue'}>{t(String(x.type))}</Badge></span> },
          { key: 'net', label: 'Before VAT', type: 'aed' as const, total: true }, { key: 'vat', label: 'VAT', type: 'aed' as const, total: true },
          { key: 'total', label: 'Total', type: 'aed' as const, total: true }, { key: 'due', label: 'Still unpaid', type: 'aed' as const, total: true },
        ]} rows={r.invoices.map(i => ({ _id: i.id, date: i.date, doc: i.no, customer: i.customer, salesman: i.salesman || t(NO.salesman), type: i.saleType === 'cash' ? 'Cash' : 'Credit', net: i.net, vat: i.vat, total: i.total, due: i.due }))}
          onRowClick={x => openDrawer({ kind: 'invoice', id: String(x._id) })} empty="No sales invoices on these dates." /></div>
      </Section>

      <Section title="Collections">
        {r.byAccount.length > 0 && <div className="chips" data-testid="ds-accounts">
          {r.byAccount.map(a => <span key={a.account} className="chip" data-testid={`ds-account-${a.account}`}>{a.accountName}: <b>{fmtAED(a.amount)}</b> ({plural(a.receipts, 'receipt')})</span>)}
        </div>}
        <div data-testid="ds-receipts"><DataTable tools cols={[
          { key: 'date', label: 'Date', type: 'date' }, { key: 'doc', label: 'Receipt' }, { key: 'customer', label: 'Customer' }, { key: 'account', label: 'Received into' },
          { key: 'invoices', label: 'Against invoices' }, { key: 'ref', label: 'Reference' }, { key: 'amount', label: 'Amount', type: 'aed' as const, total: true },
        ]} rows={r.receipts.map(x => ({ _id: x.id, date: x.date, doc: x.no, customer: x.customer, account: x.accountName, invoices: x.invoices.join(', ') || t('Advance, not set against an invoice'), ref: x.ref, amount: x.amount }))}
          onRowClick={x => openDrawer({ kind: 'payment', id: String(x._id) })} empty="No money received on these dates." /></div>
      </Section>
    </div>
  )
}

const STATE: Record<PendingState, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' }> = {
  ready: { label: 'In stock, ready to send', tone: 'green' },
  part: { label: 'Part in stock', tone: 'amber' },
  waiting: { label: 'Waiting for stock', tone: 'red' },
  hold: { label: 'On credit hold', tone: 'blue' },
}
const plural = (k: number, w: string) => tCount(k, w, `${w}s`)
type Show = 'all' | PendingState

/* Sales › Pending Deliveries (stationery checklist 8.5): every confirmed sales order line whose goods have not all gone
   out, oldest first, with the stock on hand in the order's warehouse, so the store sees what it can send today. A row
   opens the order, where Deliver sends it. Lines waiting for stock are also on Inventory › Back Orders, which is where
   they are sourced; this list is for sending. */
export function PendingDeliveriesPage() {
  const { idx, prefs, openDrawer, branchesAllowed } = useApp()
  const d = idx.data
  const [show, setShow] = useState<Show>('all')
  const [customer, setCustomer] = useState('')
  const all = useMemo(() => pendingDeliveries(d, (sku, wh) => notBelowZero(idx.balance.get(key(sku, wh)) ?? 0), { branch: prefs.branch, asOf: today(), branchesAllowed }), [d, idx.balance, prefs.branch, branchesAllowed])
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const custs = [...new Map(all.map(x => [x.customerId, x.customer])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
  const base = all.filter(x => (!customer || x.customerId === customer) && inSpan(x.date, from, to))
  const rows = base.filter(x => show === 'all' || x.state === show)
  const count = (s: PendingState) => base.filter(x => x.state === s).length
  const orders = new Set(base.map(x => x.soId)).size
  const pick = (s: PendingState) => setShow(cur => cur === s ? 'all' : s)

  return (
    <div>
      <PageHeader title="Pending Deliveries" subtitle={<><ScopeBadge /> <span className="muted">{t('Every confirmed sales order line whose goods have not all gone out yet, oldest first, with the stock on hand in the order\'s warehouse. Click a line to open the order and deliver it.')}</span></>} />
      <ReportFilters testid="pd-bar" clear={{ on: !!(from || to || customer) || undefined, go: () => { setFrom(''); setTo(''); setCustomer(''); setShow('all') } }}><div className="toolbar slim">
          <DateSpan from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b) }} testid="pd" />
          <FiltersBtn /><BranchFilter />
          <label className="tf mis-f"><span>{t('Customer')}</span><WrapSelect value={customer} onChange={e => setCustomer(e.target.value)} aria-label={tAttr('Customer')} data-testid="pd-customer" data-rec-kind="customer"><option value="">{t('All customers')}</option>{custs.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</WrapSelect></label>
      </div></ReportFilters>
      <div className="kpis kpis-4">
        <Kpi icon={<Truck size={18} />} label="Still to deliver" value={fmtAED(base.reduce((t, x) => t + x.value, 0))} sub={tf('{lines} on {orders}', { lines: plural(base.length, 'line'), orders: plural(orders, 'order') })} onClick={() => setShow('all')} testid="pd-kpi-all" />
        <Kpi icon={<PackageCheck size={18} />} label="Ready to send" value={String(count('ready'))} sub="enough stock on hand" tone="green" onClick={() => pick('ready')} testid="pd-kpi-ready" />
        <Kpi icon={<Hourglass size={18} />} label="Part in stock" value={String(count('part'))} sub="some can go now" tone="amber" onClick={() => pick('part')} testid="pd-kpi-part" />
        <Kpi icon={<PackageX size={18} />} label="Waiting for stock" value={String(count('waiting'))} sub={count('hold') ? tf('{n} more on credit hold', { n: count('hold') }) : 'nothing on hand'} tone="red" onClick={() => pick('waiting')} testid="pd-kpi-waiting" />
      </div>
      <Section title="Order lines to deliver" actions={<select value={show} onChange={e => setShow(e.target.value as Show)} aria-label={tAttr('Show')} data-testid="pd-show">
        <option value="all">{t('All lines')}</option>{(Object.keys(STATE) as PendingState[]).map(k => <option key={k} value={k}>{t(STATE[k].label)}</option>)}</select>}>
        <div data-testid="pd-rows"><DataTable tools cols={[
          { key: 'doc', label: 'Sales order' }, { key: 'age', label: 'Days waiting', type: 'num' }, { key: 'customer', label: 'Customer' },
          { key: 'wh', label: 'Warehouse' }, { key: 'item', label: 'Item' },
          { key: 'ordered', label: 'Ordered', type: 'num' }, { key: 'delivered', label: 'Delivered', type: 'num' }, { key: 'toDeliver', label: 'To deliver', type: 'num', total: true },
          { key: 'onHand', label: 'On hand', type: 'num' }, { key: 'value', label: 'Value', type: 'aed', total: true },
          { key: 'state', label: 'Status', render: x => <span data-testid={`pd-state-${x.doc}-${x.sku}`}><Badge tone={STATE[x.st as PendingState].tone}>{t(STATE[x.st as PendingState].label)}</Badge></span> },
        ]} rows={rows.map(x => ({ _id: x.key, so: x.soId, date: x.date, age: x.ageDays, doc: x.soNo, customer: x.customer, salesman: x.salesman || t(NO.salesman), wh: x.whName, sku: x.sku, item: `${x.sku} · ${x.name}`,
          ordered: x.ordered, delivered: x.delivered, toDeliver: x.toDeliver, onHand: x.onHand, value: x.value, st: x.state, state: STATE[x.state].label }))}
          onRowClick={x => openDrawer({ kind: 'so', id: String(x.so) })} empty={show === 'all' ? 'Nothing waiting to be delivered.' : 'None.'} /></div>
        <p className="small muted">{t('Quantities are in each item\'s base unit. On hand counts all stock in the warehouse, including what is held for other orders. Lines waiting for stock are sourced from Inventory › Back Orders.')}</p>
      </Section>
    </div>
  )
}
