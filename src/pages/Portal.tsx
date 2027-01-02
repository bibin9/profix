import { t as tx } from '../lib/i18n'
import { tAttr } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import { ItemOptions } from '../components/LazyOptions'
import { MasterSelect, WrapSelect } from '../components/MasterSelect'
import { portalAccessOnServer, invitePortalOnServer, revokePortalOnServer, type SPortalAccess } from '../lib/server'
import { Globe, UserPlus, Lock, CreditCard, FileText, Package, LifeBuoy, MessageSquarePlus, Download, X } from 'lucide-react'
import { useApp } from '../lib/store'
import { portalUsers, portalUserFor, inviteToPortal, revokePortal, portalView, portalPay, portalAccept, portalRequestQuote, portalTicket } from '../lib/portal'
import { DataTable, type Row } from '../components/DataTable'
import { Btn, PageHeader, Section, Field, StatusBadge, EmptyState } from '../components/ui'
import { downloadText, fmtAED, fmtDate, cx } from '../lib/util'
import { docFile } from '../lib/fileName'

type Tab = 'home' | 'orders' | 'invoices' | 'quotes' | 'request' | 'support'
const TABS: { id: Tab; label: string; icon: typeof Package }[] = [
  { id: 'home', label: 'Home', icon: Globe }, { id: 'orders', label: 'Orders', icon: Package }, { id: 'invoices', label: 'Invoices', icon: FileText },
  { id: 'quotes', label: 'Quotations', icon: FileText }, { id: 'request', label: 'Request a quote', icon: MessageSquarePlus }, { id: 'support', label: 'Support', icon: LifeBuoy },
]

export function PortalPage() {
  const { idx, act, user, busy, can, server, serverAct } = useApp()
  const d = idx.data
  // on the server, who has access is kept there (full test, 9 Dec)
  const [srv, setSrv] = useState<SPortalAccess[] | null>(null)
  const reload = () => portalAccessOnServer().then(setSrv, () => setSrv([]))
  useEffect(() => { if (server) void reload() }, [server, d]) // eslint-disable-line react-hooks/exhaustive-deps
  const users = server ? (srv ?? []).map(a => ({ customerId: a.customerId, email: a.email, invitedOn: a.invitedOn, invitedBy: a.invitedByName ?? '', lastSeen: undefined as string | undefined, id: a.id })) : portalUsers(d)
  const hasAccess = (cid: string) => server ? users.some(u => u.customerId === cid) : !!portalUserFor(d, cid)
  const invite = () => {
    if (server) { void serverAct(() => invitePortalOnServer(inv.customerId, inv.email), r => `${r.customerName} invited as ${r.email}.`).then(r => { if (r) { setWho(r.customerId); setInv({ customerId: '', email: '' }); void reload() } }); return }
    if (act(dd => inviteToPortal(dd, inv.customerId, inv.email, user.id), 'Invitation sent (demo: no email leaves the browser).')) { setWho(inv.customerId); setInv({ customerId: '', email: '' }) }
  }
  const revoke = (cid: string) => {
    const a = (srv ?? []).find(x => x.customerId === cid)
    if (server) { if (a) void serverAct(() => revokePortalOnServer(a.id), 'Access removed.').then(r => { if (r) void reload() }); return }
    act(dd => revokePortal(dd, cid, user.id), 'Access removed.')
  }
  const [who, setWho] = useState(users[0]?.customerId ?? '')
  const [inv, setInv] = useState({ customerId: '', email: '' })
  const canManage = can('sales', 'create')
  const cust = (id: string) => d.customers.find(c => c.id === id)
  const rows: Row[] = users.map(u => ({ _id: u.customerId, cust: cust(u.customerId)?.name ?? u.customerId, email: u.email, since: u.invitedOn, seen: u.lastSeen ?? '' }))
  return (
    <div>
      <PageHeader title="Customer Portal" subtitle={<span className="muted">Customers sign in to your website to follow orders, accept quotations, pay invoices by card, download statements, request quotes and raise support tickets. Everything lands in the same records your team works on.</span>} />
      <div className="portal-layout">
        <div>
          <Section title="Who has access">
            <DataTable compact cols={[{ key: 'cust', label: 'Customer' }, { key: 'email', label: 'Sign-in email' },
              ...(canManage ? [{ key: 'x', label: '', noSort: true, noCsv: true, render: (r: Row) => <button className="link small" onClick={e => { e.stopPropagation(); revoke(String(r._id)) }} aria-label={`Remove access for ${r.cust}`}>Remove</button> }] : [])]}
              rows={rows} onRowClick={r => setWho(String(r._id))} highlight={r => r._id === who} empty={tx('Nobody has portal access yet.')} />
            {canManage && <div className="inline-form portal-invite" data-testid="portal-invite">
              <MasterSelect kind="customer" newOnServer allowNew noOpen value={inv.customerId} onChange={v => setInv(x => ({ ...x, customerId: v }))} aria-label="Customer" testid="pi-customer"><option value="">{tx('Customer…')}</option>
                {d.customers.filter(c => !c.internal && (server || c.stage === 'Customer') && !hasAccess(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</MasterSelect>
              <input value={inv.email} onChange={e => setInv({ ...inv, email: e.target.value })} placeholder={tAttr('buyer@customer.com')} aria-label={tAttr('Email')} data-testid="pi-email" />
              <Btn variant="primary" icon={<UserPlus size={16} />} disabled={busy} onClick={invite} data-testid="pi-send">Invite</Btn>
            </div>}
          </Section>
        </div>
        {who && hasAccess(who) ? (server ? <ServerPortalPreview access={users.find(u => u.customerId === who)!} key={who} /> : <PortalPreview customerId={who} key={who} />) : <EmptyState title="Choose a customer to preview their portal" />}
      </div>
    </div>
  )
}

/** On the server: what the customer's buyer will see. Paying, accepting and requesting are the customer's own steps,
 *  taken when they sign in, so the staff preview shows them without buttons (full test, 9 Dec). */
function ServerPortalPreview({ access }: { access: { customerId: string; email: string; invitedOn: string; invitedBy: string } }) {
  const { idx } = useApp()
  const v = useMemo(() => portalView(idx, access.customerId), [idx, access.customerId])
  const c = idx.data.customers.find(x => x.id === access.customerId)
  return (
    <div className="portal-frame" data-testid="portal-frame">
      <Section title={`${c?.name ?? access.customerId} · portal preview`}>
        <p className="small muted" data-testid="portal-srv-note">{access.email} was invited on {fmtDate(access.invitedOn)}{access.invitedBy ? ` by ${access.invitedBy}` : ''}. When they sign in they see their open invoices, orders and quotations, and pay, accept or ask for a quote themselves.</p>
        <p className="small"><b>{fmtAED(v.owed)}</b> owed on {v.invoices.length} invoices.</p>
      </Section>
    </div>
  )
}

function PortalPreview({ customerId }: { customerId: string }) {
  const { idx, act, busy } = useApp()
  const d = idx.data
  const c = d.customers.find(x => x.id === customerId)!
  const u = portalUserFor(d, customerId)!
  const v = useMemo(() => portalView(idx, customerId), [idx, customerId])
  const [tab, setTab] = useState<Tab>('home')
  const [paying, setPaying] = useState<{ id: string; amount: string; card: string } | null>(null)
  const [req, setReq] = useState({ subject: '', sku: '', qty: '' })
  const [tk, setTk] = useState({ issue: '', sku: '', serial: '', urgent: false })
  const statement = () => downloadText(`${docFile(d.company, { no: `Statement-${c.code}`, party: c.name })}.csv`, ['Date,Document,Due,Total,Paid,Balance', ...v.invoices.map(x => `${x.inv.date},${x.inv.no},${x.inv.dueDate},${x.inv.total.toFixed(2)},${x.inv.paid.toFixed(2)},${x.balance.toFixed(2)}`), `,,,,Total owed,${v.owed.toFixed(2)}`].join('\n'), 'text/csv')
  const item = (sku: string) => d.items.find(i => i.sku === sku)?.name ?? sku
  return (
    <div className="portal-frame" data-testid="portal-frame">
      <div className="portal-chrome"><span className="dots"><i /><i /><i /></span><span className="portal-url"><Lock size={12} aria-hidden /> portal.{d.company.name.toLowerCase().replace(/[^a-z]+/g, '')}.example</span></div>
      <div className="portal-head">
        <b>{d.company.name}</b><span className="muted small">Signed in as {u.email}</span>
      </div>
      <nav className="portal-tabs" aria-label={tAttr('Portal')}>
        {TABS.map(t => <button key={t.id} className={cx(tab === t.id && 'on')} onClick={() => setTab(t.id)} data-testid={`pt-${t.id}`}><t.icon size={14} aria-hidden /> {t.label}{t.id === 'quotes' && v.quotes.length ? ` (${v.quotes.length})` : ''}</button>)}
      </nav>
      <div className="portal-body">
        {tab === 'home' && <>
          <h3>Welcome, {c.name}</h3>
          <div className="portal-tiles">
            <div><span>You owe</span><b data-testid="portal-owed">{fmtAED(v.owed)}</b>{v.overdue > 0 && <em>{fmtAED(v.overdue)} overdue</em>}</div>
            <div><span>Open orders</span><b>{v.openOrders}</b></div>
            <div><span>Quotations to review</span><b>{v.quotes.length}</b></div>
            <div><span>Open tickets</span><b>{v.tickets.filter(t => t.status !== 'Closed' && t.status !== 'Resolved').length}</b></div>
          </div>
          <div className="inline-form"><Btn icon={<CreditCard size={16} />} onClick={() => setTab('invoices')}>Pay invoices</Btn><Btn icon={<Download size={16} />} onClick={statement} data-testid="portal-statement">Download statement</Btn></div>
        </>}
        {tab === 'orders' && <DataTable compact cols={[{ key: 'no', label: 'Order' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'value', label: 'Value', type: 'aed' }, { key: 'pct', label: 'Delivered', render: r => <span className="portal-bar"><span className="track"><span style={{ width: `${r.pct}%` }} /></span><em>{String(r.pct)}%</em></span> }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
          rows={v.orders.map(o => ({ _id: o.so.id, no: o.so.no, date: o.so.date, value: o.value, pct: o.pct, status: o.so.status }))} empty="No orders yet." />}
        {tab === 'invoices' && <>
          {paying && <div className="portal-pay" data-testid="portal-pay">
            <CreditCard size={18} aria-hidden /> <b>Pay {d.invoices.find(i => i.id === paying.id)?.no}</b>
            <input type="number" value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} aria-label={tAttr('Amount')} data-testid="pp-amount" />
            <input value={paying.card} onChange={e => setPaying({ ...paying, card: e.target.value })} placeholder={tAttr('Card last 4 digits')} maxLength={4} inputMode="numeric" aria-label={tAttr('Card last four digits')} data-testid="pp-card" />
            <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => portalPay(dd, customerId, paying.id, Number(paying.amount), paying.card), 'Payment received. Thank you.')) setPaying(null) }} data-testid="pp-pay">Pay now</Btn>
            <button className="icon-btn" onClick={() => setPaying(null)} aria-label={tAttr('Cancel')}><X size={16} /></button>
            <p className="small muted">Demo: no card is charged. The receipt is posted to the bank and matched to the invoice.</p>
          </div>}
          <DataTable compact cols={[{ key: 'no', label: 'Invoice' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'total', label: 'Total', type: 'aed' }, { key: 'balance', label: 'Balance', type: 'aed' },
            { key: 'x', label: '', noSort: true, noCsv: true, render: r => Number(r.balance) > 0.005 ? <button className={cx('link small', r.overdue && 'danger-text')} onClick={() => setPaying({ id: String(r._id), amount: String(r.balance), card: '' })} data-testid={`pay-${r.no}`}>{r.overdue ? 'Overdue: pay' : 'Pay'}</button> : <span className="small muted">Paid</span> }]}
            rows={v.invoices.map(x => ({ _id: x.inv.id, no: x.inv.no, date: x.inv.date, due: x.inv.dueDate, total: x.inv.total, balance: x.balance, overdue: x.overdue }))} empty="No invoices." />
        </>}
        {tab === 'quotes' && (v.quotes.length ? v.quotes.map(q => <div key={q.id} className="portal-quote" data-testid="portal-quote">
          <div><b>{q.no}</b> <span className="muted small">valid until {fmtDate(q.validUntil)}</span>
            <ul>{q.lines.map(l => <li key={l.sku}>{l.qty} × {item(l.sku)} at {fmtAED(l.price)}</li>)}</ul>
            <b>{fmtAED(q.lines.reduce((s, l) => s + l.qty * l.price, 0))}</b> <span className="small muted">before VAT</span></div>
          <div className="inline-form"><Btn variant="primary" disabled={busy} onClick={() => act(dd => portalAccept(dd, customerId, q.id, true), 'Accepted: your order is confirmed.')} data-testid="pq-accept">Accept and order</Btn><Btn disabled={busy} onClick={() => act(dd => portalAccept(dd, customerId, q.id, false), 'Quotation declined.')}>Decline</Btn></div>
        </div>) : <p className="muted">No quotations waiting for you.</p>)}
        {tab === 'request' && <>
          <div className="form-grid" data-testid="portal-request">
            <Field label="What do you need?"><input value={req.subject} onChange={e => setReq({ ...req, subject: e.target.value })} placeholder={tAttr('e.g. Lighting for new villa project')} data-testid="pr-subject" /></Field>
            <Field label="Item"><WrapSelect value={req.sku} onChange={e => setReq({ ...req, sku: e.target.value })} data-testid="pr-sku" data-rec-kind="item"><option value="">{tx('Choose…')}</option>{d.items.filter(i => i.price > 0).map(i => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}</option>)}</WrapSelect></Field>
            <Field label="Quantity"><input type="number" min={1} value={req.qty} onChange={e => setReq({ ...req, qty: e.target.value })} data-testid="pr-qty" /></Field>
          </div>
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => portalRequestQuote(dd, customerId, { subject: req.subject, lines: [{ sku: req.sku, qty: Number(req.qty) }] }), 'Request sent. The sales team will reply with a quotation.')) setReq({ subject: '', sku: '', qty: '' }) }} data-testid="pr-send">Send request</Btn>
          {v.requests.length > 0 && <p className="small muted" data-testid="portal-requests">Your requests: {v.requests.map(e => `${e.no} (${e.status})`).join(', ')}</p>}
        </>}
        {tab === 'support' && <>
          <div className="form-grid" data-testid="portal-ticket">
            <Field label="What is wrong?" wide><input value={tk.issue} onChange={e => setTk({ ...tk, issue: e.target.value })} placeholder={tAttr('e.g. Floodlight flickers after rain')} data-testid="pt-issue" /></Field>
            <Field label="Product (optional)"><WrapSelect value={tk.sku} onChange={e => setTk({ ...tk, sku: e.target.value })} data-rec-kind="item"><option value="">—</option><ItemOptions items={d.items} value={tk.sku} /></WrapSelect></Field>
            <Field label="Serial number (optional)"><input value={tk.serial} onChange={e => setTk({ ...tk, serial: e.target.value })} /></Field>
            <Field label="Urgent"><label className="check"><input type="checkbox" checked={tk.urgent} onChange={e => setTk({ ...tk, urgent: e.target.checked })} /> Site is affected</label></Field>
          </div>
          <Btn variant="primary" disabled={busy} onClick={() => { if (act(dd => portalTicket(dd, customerId, tk), 'Ticket raised. Our service team will be in touch.')) setTk({ issue: '', sku: '', serial: '', urgent: false }) }} data-testid="pt-send">Raise ticket</Btn>
          <DataTable compact cols={[{ key: 'no', label: 'Ticket' }, { key: 'opened', label: 'Opened', type: 'date' }, { key: 'issue', label: 'Issue' }, { key: 'status', label: 'Status', render: r => <StatusBadge status={String(r.status)} /> }]}
            rows={v.tickets.map(t => ({ _id: t.id, no: t.no, opened: t.opened, issue: t.issue, status: t.status }))} empty="No tickets." />
        </>}
      </div>
    </div>
  )
}
