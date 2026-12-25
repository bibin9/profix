import { retainers, retApplied, retLeft, retRefunded } from '../lib/books'
import { advances, advLeft, advRecovered } from '../lib/terms'
import { depositStatus } from '../lib/deposits'
import { t as tx } from '../lib/i18n'
import { useState } from 'react'
import { costRestricted } from '../lib/costAccess'
import { Pencil, Printer, FileText, Plus, Wallet, Truck, ShoppingCart } from 'lucide-react'
import { useApp, type DrawerSpec } from '../lib/store'
import { Drawer, Section, StatusBadge, Iso } from '../components/ui'
import { Btn, Actions } from './common'
import { PartyStart } from './PartyStart'
import { MasterApproval } from '../components/MasterApproval'
import { Attachments } from '../components/Attachments'
import { customerGroupOf, customerPriceList, invoiceBalance, avgCostAsOf, stockShown, docValue, VAT_RATE } from '../lib/engine'
import { billBalance, billStatus } from '../lib/accounting'
import { invoiceStatus } from '../lib/selling'
import { onOrderQty } from '../lib/onorder'
import { fmtAED, fmtDate, fmtQty, today, cx, downloadText, round2 } from '../lib/util'
import { printHtml } from '../lib/printDoc'
import { Pager } from '../components/Pager'
import { ExportButton } from '../components/ExportMenu'
import { rowsReport } from '../lib/share'
import { Party360 } from './Party360'
import { StatementButton } from './PartyStatement'
import { MergeButton, MergedNote, PartyAddresses } from './CustomerMore'
import { rowKey } from '../lib/party360'
import { customerStage } from '../lib/partyStage'
import { phoneShown } from '../lib/phone'
import { partyShownName } from '../lib/partyRules'
import { LicenceWarning, PartyFinance } from './PartyFinance'
import { poStatusOf } from '../lib/docFacts'
import { itemAttrRows, itemCatPath } from '../lib/catalogue'
import { serverMoveDoc } from '../lib/movedoc'

/**
 * One screen per customer, supplier or item: who or what it is, the money or stock position, every recent transaction
 * in date order and the supporting documents, with Edit, Print, Export (Excel, PDF, CSV, HTML) and the next actions on the same screen.
 * The detail panels stay as they were; this opens from their "Profile" button.
 */
export type ProfileOf = { type: 'customers' | 'suppliers'; id: string } | { type: 'items'; id: string }
interface TxRow { date: string; kind: string; no: string; party?: string; amount?: number; qty?: number; balance?: number; status?: string; open: DrawerSpec }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export function ProfileView({ of }: { of: ProfileOf }) {
  const { server, idx, openDrawer, can, toast, screenOpen } = useApp()
  const d = idx.data
  const [filter, setFilter] = useState<string>('All')
  // round 3: the 360 view narrows the Transactions list to the documents behind a figure (open documents, an age band, a month)
  const [only, setOnly] = useState<{ label: string; keys: Set<string> } | null>(null)
  const [pg, setPg] = useState(0)
  const [pgSize, setPgSize] = useState(25)
  const yearStart = `${today().slice(0, 4)}-01-01`

  let title = '', sub = '', tiles: [string, string, string?][] = [], facts: [string, string][] = [], rows: TxRow[] = [], actions: React.ReactNode = null, edit: DrawerSpec | null = null
  let att: React.ReactNode = null
  let bank: [string, string][] = []
  // round 8: a customer's badge is its stage, by the same rule as the Customers list and the document pickers
  let stage: string | null = null
  if (of.type === 'customers' || of.type === 'suppliers') {
    // an inactive one still opens: its documents, balance and history stay
    const p = (of.type === 'customers' ? idx.customers : idx.suppliers).get(of.id)
    if (!p) return <Drawer title="Not found"><p>This record no longer exists.</p></Drawer>
    // BRD v1.3 BR-73: a company is shown and printed as M/s <name>
    title = partyShownName(p); sub = [p.code, p.city, p.trn ? `TRN ${p.trn}` : ''].filter(Boolean).join(' · ')
    edit = { kind: 'party-edit', type: of.type, id: p.id }
    facts = [['Contact', p.contact || '—'], ['Phone', phoneShown(p.phone, p.phoneCode) || '—'], ['Email', p.email || '—'], ['Address', [p.address, p.city].filter(Boolean).join(', ') || '—'], ['Credit terms', `${p.creditDays} days`]]
    // BRD v1.3 BR-80 and BR-81: CT registration number and the trade licence with its expiry, when on file
    if (p.ctNo) facts.push(['CT registration number', p.ctNo])
    if (p.tradeLicenceNo || p.tradeLicenceExpiry) facts.push(['Trade licence', [p.tradeLicenceNo, p.tradeLicenceExpiry ? `expires ${fmtDate(p.tradeLicenceExpiry)}` : ''].filter(Boolean).join(' · ')])
    // bank details, when any are on file (UAT 8 Dec)
    // BRD BR-05/09: bank details stay on the supplier profile only; a customer's are kept on file but not shown
    if (of.type === 'suppliers' && (p.bankName || p.bankAccountNo || p.iban)) bank = [['Bank', p.bankName || '—'], ['Account name', p.bankAccountName || '—'], ['Account number', p.bankAccountNo || '—'], ['IBAN', p.iban || '—'], ['SWIFT / BIC', p.swift || '—']]
    if (of.type === 'customers') {
      const invs = d.invoices.filter(i => i.customerId === p.id)
      stage = customerStage(p, invs.length > 0 || d.salesOrders.some(so => so.customerId === p.id))
      const due = invs.reduce((s, i) => s + invoiceBalance(i), 0)
      const overdue = invs.filter(i => i.dueDate < today()).reduce((s, i) => s + invoiceBalance(i), 0)
      const ytd = invs.filter(i => i.date >= yearStart).reduce((s, i) => s + i.total, 0)
      tiles = [['Balance due', fmtAED(due)], ['Overdue', fmtAED(overdue), overdue > 0 ? 'neg' : ''], ['Sales this year', fmtAED(ytd)], ['Credit limit', p.creditLimit ? fmtAED(p.creditLimit) : 'No limit']]
      facts.push(['Price list', customerPriceList(d, p.id)?.list.name ?? 'Standard selling'])
      const grp = customerGroupOf(d, p.id)
      if (grp) facts.push(['Customer group', grp.name])
      rows = [
        ...invs.map((i): TxRow => ({ date: i.date, kind: 'Invoice', no: i.no, amount: i.total, balance: invoiceBalance(i), status: invoiceStatus(i), open: { kind: 'invoice', id: i.id } })),
        ...d.payments.filter(x => x.kind === 'receipt' && x.partyId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Receipt', no: x.no, amount: x.amount, open: { kind: 'payment', id: x.id } })),
        // client list 23 Dec (DA-01, DA-05): every deposit held for the customer, with what is still unallocated
        ...retainers(d).filter(x => x.customerId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Deposit', no: x.no, amount: x.amount, balance: -retLeft(x), status: depositStatus(x.amount, retApplied(x), retRefunded(x)), open: { kind: 'deposit', side: 'customer', id: x.id } })),
        ...d.salesOrders.filter(o => o.customerId === p.id).map((o): TxRow => ({ date: o.date, kind: 'Sales order', no: o.no, amount: round2(o.lines.reduce((s, l) => s + l.qty * l.price, 0) * (1 + VAT_RATE)), status: o.status, open: { kind: 'so', id: o.id } })),
        ...d.quotations.filter(q => q.customerId === p.id).map((q): TxRow => ({ date: q.date, kind: 'Quotation', no: q.no, amount: round2(docValue(q.lines) * (1 + VAT_RATE)), status: q.status, open: { kind: 'quote', id: q.id } })),
      ]
      actions = <>
        {!p.inactive && <Btn perm={['sales', 'create']} variant="primary" icon={<Plus size={16} />} onClick={() => openDrawer({ kind: 'invoice-new', customerId: p.id })} data-testid="profile-new-invoice">New invoice</Btn>}
        {!p.inactive && <Btn perm={['sales', 'create']} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'quote-new', customerId: p.id })}>New quotation</Btn>}
        {due > 0 && screenOpen('finance', 'receipts') && <Btn perm={['finance', 'post']} icon={<Wallet size={16} />} onClick={() => openDrawer({ kind: 'receipt-new', customerId: p.id })} data-testid="profile-receive">Receive payment</Btn>}
      </>
    } else {
      const bills = d.bills.filter(b => b.supplierId === p.id)
      const due = bills.reduce((s, b) => s + billBalance(b), 0)
      const ytd = bills.filter(b => b.date >= yearStart).reduce((s, b) => s + b.total, 0)
      const openPos = d.pos.filter(o => o.supplierId === p.id && !['Closed', 'Cancelled', 'Received', 'Billed'].includes(o.status)).length
      tiles = [['Payable', fmtAED(due)], ['Overdue', fmtAED(bills.filter(b => b.dueDate < today()).reduce((s, b) => s + billBalance(b), 0))], ['Purchases this year', fmtAED(ytd)], ['Open purchase orders', String(openPos)]]
      rows = [
        ...bills.map((b): TxRow => ({ date: b.date, kind: 'Bill', no: b.no, amount: b.total, balance: billBalance(b), status: billStatus(b, today()), open: { kind: 'bill', id: b.id } })),
        ...d.payments.filter(x => x.kind === 'supplier' && x.partyId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Payment', no: x.no, amount: x.amount, open: { kind: 'payment', id: x.id } })),
        ...advances(d).filter(x => x.supplierId === p.id).map((x): TxRow => ({ date: x.date, kind: 'Advance', no: x.no, amount: x.amount, balance: -advLeft(x), status: depositStatus(x.amount, advRecovered(x)), open: { kind: 'deposit', side: 'supplier', id: x.id } })),
        ...d.pos.filter(o => o.supplierId === p.id).map((o): TxRow => ({ date: o.date, kind: 'Purchase order', no: o.no, amount: round2(o.lines.reduce((s, l) => s + l.qty * l.cost, 0) * (1 + VAT_RATE)), status: poStatusOf(d, o), open: { kind: 'po', id: o.id } })),
      ]
      actions = <>
        {!p.inactive && <Btn perm={['procurement', 'create']} variant="primary" icon={<ShoppingCart size={16} />} onClick={() => openDrawer({ kind: 'po-new', preset: { supplierId: p.id } })}>New purchase order</Btn>}
        {!p.inactive && <Btn perm={['finance', 'create']} icon={<FileText size={16} />} onClick={() => openDrawer({ kind: 'bill-new', supplierId: p.id })}>New bill</Btn>}
        {due > 0 && <Btn perm={['finance', 'post']} icon={<Wallet size={16} />} onClick={() => openDrawer({ kind: 'supplier-pay', supplierId: p.id })} data-testid="profile-pay">Pay supplier</Btn>}
      </>
    }
    att = <Attachments docType={of.type === 'customers' ? 'customer' : 'supplier'} docId={p.id} canAdd={can('crm', 'create') || can(of.type === 'customers' ? 'sales' : 'procurement', 'create')} />
  } else {
    const it = idx.items.get(of.id)
    if (!it) return <Drawer title="Item not found"><p>This SKU no longer exists.</p></Drawer>
    title = `${it.sku} · ${it.name}`; sub = [itemCatPath(d, it), `Unit ${it.uom}`, it.barcode ? `Barcode ${it.barcode}` : ''].filter(Boolean).join(' · ')
    edit = { kind: 'item-edit', sku: it.sku }
    const stock = d.warehouses.map(w => ({ w, ...stockShown(idx, it.sku, w.id) })), add = (f: (s: (typeof stock)[number]) => number) => stock.reduce((t, s) => t + f(s), 0)
    const onHand = add(s => s.onHand), available = add(s => s.available), net = add(s => s.net)
    const avg = avgCostAsOf(idx, it.sku, today())
    tiles = [['On hand', `${fmtQty(onHand)} ${it.uom}`], ['Available', `${fmtQty(available)} ${it.uom}`, net < it.reorderLevel ? 'neg' : ''], ['On order', `${fmtQty(onOrderQty(d, it.sku))} ${it.uom}`], ['Average cost', costRestricted(d) ? 'Restricted' : fmtAED(avg)], ['List price', fmtAED(it.price)], ['Stock value', fmtAED((onHand - add(s => s.ahead)) * avg)]]
    facts = [...(it.description ? [['Description', it.description] as [string, string]] : []), ...itemAttrRows(d, it), ['Reorder level', `${it.reorderLevel} ${it.uom}`], ['Bottom price', it.minPrice ? fmtAED(it.minPrice) : '—'], ['HS code', it.hsCode || '—'],
      ['Stock by warehouse', stock.map(s => [s.w.name.replace(' Warehouse', ''), s.onHand] as const).filter(([, q]) => q).map(([n, q]) => `${n} ${fmtQty(q)}`).join(' · ') || 'None'],
      ...(add(s => s.ahead) ? [['Delivered before receipt', `${fmtQty(add(s => s.ahead))} ${it.uom}`] as [string, string]] : [])]
    const moveDoc = (m: { docType: string; docId: string; sku: string; src?: string }): DrawerSpec => serverMoveDoc(d, m) ?? (m.docType === 'TRF' ? { kind: 'transfer', id: m.docId } : m.docType === 'PO' ? { kind: 'po', id: m.docId } : m.docType === 'SO' ? { kind: 'so', id: m.docId } : m.docType === 'INV' ? { kind: 'invoice', id: m.docId } : { kind: 'item', sku: it.sku })
    const KIND: Record<string, string> = { OPENING: 'Opening', RECEIPT: 'Purchase receipt', ISSUE: 'Sales delivery', TRANSFER_OUT: 'Transfer out', TRANSFER_IN: 'Transfer in', RETURN_OUT: 'Purchase return', RETURN_IN: 'Sales return', ADJUST: 'Adjustment' }
    rows = idx.sorted.filter(m => m.sku === it.sku).map((m): TxRow => ({ date: m.date, kind: KIND[m.kind] ?? m.kind, no: m.docNo, party: idx.whs.get(m.wh)?.name, qty: m.qty, open: moveDoc(m) }))
    actions = <>
      {/* round 2 (item 6): a service or non-stock item is never in stock: no purchase order, no transfer */}
      {!it.inactive && !it.kind && <Btn perm={['procurement', 'create']} variant="primary" icon={<ShoppingCart size={16} />} onClick={() => openDrawer({ kind: 'po-new', preset: { sku: it.sku } })}>New purchase order</Btn>}
      {!it.inactive && !it.kind && <Btn perm={['inventory', 'create']} icon={<Truck size={16} />} onClick={() => openDrawer({ kind: 'transfer-new', preset: { sku: it.sku } })}>Start transfer</Btn>}
    </>
    att = <Attachments docType="item" docId={it.sku} canAdd={can('inventory', 'create')} />
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no))
  const kinds = ['All', ...new Set(rows.map(r => r.kind))]
  const matching = only ? rows.filter(r => only.keys.has(rowKey(r.kind, r.no))) : rows.filter(r => filter === 'All' || r.kind === filter)
  const showOnly = (label: string, keys: Set<string>) => { setOnly({ label, keys }); setPg(0); requestAnimationFrame(() => document.getElementById('profile-tx')?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
  // pages of 25, like every other grid; Print and PDF take every matching row
  const pageRows = matching.slice(pg * pgSize, pg * pgSize + (pgSize || matching.length))
  const shown = matching
  const isItem = of.type === 'items'
  const sheet = () => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px/1.45 system-ui,sans-serif;color:#1e293b;margin:28px}h1{font-size:20px;margin:0}
    .sub{color:#64748b;margin:2px 0 14px}.tiles{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}.tiles div{border:1px solid #cbd5e1;border-radius:8px;padding:8px 12px}.tiles span{display:block;color:#64748b;font-size:11px}
    dl{display:grid;grid-template-columns:140px 1fr;gap:4px 12px;margin:0 0 14px}dt{color:#64748b}dd{margin:0}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:5px 6px;text-align:left}td.n,th.n{text-align:right}</style></head><body>
    <div style="color:#64748b">${esc(d.company.legalName ?? d.company.name)}</div><h1>${esc(title)}</h1><div class="sub">${esc(sub)}</div>
    <div class="tiles">${tiles.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
    <dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <table><thead><tr><th>Date</th><th>Type</th><th>Document</th>${isItem ? '<th>Warehouse</th><th class="n">Qty</th>' : '<th class="n">Amount</th><th class="n">Balance</th><th>Status</th>'}</tr></thead><tbody>
    ${shown.map(r => `<tr><td>${esc(fmtDate(r.date))}</td><td>${esc(r.kind)}</td><td>${esc(r.no)}</td>${isItem ? `<td>${esc(r.party)}</td><td class="n">${esc(fmtQty(r.qty ?? 0))}</td>` : `<td class="n">${r.amount != null ? esc(fmtAED(r.amount)) : ''}</td><td class="n">${r.balance != null ? esc(fmtAED(r.balance)) : ''}</td><td>${esc(r.status ?? '')}</td>`}</tr>`).join('')}
    </tbody></table><p style="color:#64748b;margin-top:14px">Printed ${esc(fmtDate(today()))} · PROfix</p></body></html>`
  const print = () => printHtml(sheet(), 'profile')
  const pdf = () => { toast('info', 'Choose "Save as PDF" as the printer to save this profile as a PDF.'); setTimeout(print, 150) }
  // Export takes every matching row, like Print: the profile page itself as HTML, the transactions as Excel or CSV
  const fileName = title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
  const html = () => { downloadText(`${fileName}-${today()}.html`, sheet(), 'text/html;charset=utf-8'); toast('ok', `Exported ${fileName}-${today()}.html.`) }
  const report = () => rowsReport(title, sub, d.company.legalName ?? d.company.name, [isItem ? ['Date', 'Type', 'Document', 'Warehouse', 'Qty'] : ['Date', 'Type', 'Document', 'Amount', 'Balance', 'Status'],
    ...shown.map(r => isItem ? [fmtDate(r.date), r.kind, r.no, r.party ?? '', fmtQty(r.qty ?? 0)] : [fmtDate(r.date), r.kind, r.no, r.amount != null ? fmtAED(r.amount) : '', r.balance != null ? fmtAED(r.balance) : '', r.status ?? ''])])
  const kindLabel = of.type === 'customers' ? 'Customer' : of.type === 'suppliers' ? 'Supplier' : 'Item'
  return (
    <Drawer full del={{ type: of.type === 'customers' ? 'customer' : of.type === 'suppliers' ? 'supplier' : 'item', id: of.id }} title={<><span className="party-title-name" title={title}>{title}</span> <StatusBadge status={stage ?? kindLabel} /></>} subtitle={sub}
      footer={<Actions>{actions}
        <Btn icon={<Pencil size={16} />} perm={isItem ? ['inventory', 'create'] : [of.type === 'customers' ? 'sales' : 'procurement', 'create']} onClick={() => edit && openDrawer(edit)} data-testid="profile-edit">Edit</Btn>
        {of.type === 'customers' && idx.customers.get(of.id) && <MergeButton p={idx.customers.get(of.id)!} />}
        <Btn icon={<Printer size={16} />} onClick={print} data-testid="profile-print">Print</Btn>
        {(of.type === 'customers' || of.type === 'suppliers') && <StatementButton side={of.type === 'customers' ? 'customer' : 'supplier'} id={of.id} />}
        <ExportButton own={{ pdf, html }} read={report} testid="profile-export" /></Actions>}>
      <div className="profile" data-testid="profile">
        {server && <MasterApproval kind={isItem ? 'item' : of.type === 'customers' ? 'customer' : 'supplier'} id={of.id} />}
        {(of.type === 'customers' || of.type === 'suppliers') && (() => { const p = (of.type === 'customers' ? idx.customers : idx.suppliers).get(of.id); return p ? <PartyStart type={of.type} id={p.id} name={p.name} inactive={p.inactive} /> : null })()}
        {of.type === 'customers' && idx.customers.get(of.id) && <MergedNote p={idx.customers.get(of.id)!} />}
        {(of.type === 'customers' || of.type === 'suppliers') && <>
          <LicenceWarning expiry={d[of.type].find(x => x.id === of.id)?.tradeLicenceExpiry} />
          {/* BRD v1.3 BR-82: the Finance block; each figure narrows Transactions to what is behind it */}
          <h3 className="form-sub" data-testid="profile-finance-head">{tx('Finance')}</h3>
          <PartyFinance side={of.type} id={of.id} onFilter={showOnly} />
        </>}
        <div className="profile-tiles">{tiles.map(([k, v, tone]) => <div key={k} className="profile-tile"><span>{tx(k)}</span><b className={cx(tone)}>{tx(v)}</b></div>)}</div>
        {(of.type === 'customers' || of.type === 'suppliers') && <Party360 side={of.type} id={of.id} rows={rows} onFilter={showOnly} />}
        <div className="profile-grid">
          {/* Details and Bank details share the narrow column, so Transactions always gets the wide one (retest S1, 12 Dec) */}
          <div className="profile-side">
            <Section title="Details"><dl className="profile-facts">{facts.map(([k, v]) => <div key={k}><dt>{tx(k)}</dt><dd><Iso>{tx(v)}</Iso></dd></div>)}</dl></Section>
            {bank.length > 0 && <Section title="Bank details"><dl className="profile-facts" data-testid="party-bank-view">{bank.map(([k, v]) => <div key={k}><dt>{tx(k)}</dt><dd><Iso>{v}</Iso></dd></div>)}</dl></Section>}
            {(of.type === 'customers' || of.type === 'suppliers') && <PartyAddresses side={of.type} id={of.id} />}
          </div>
          <Section title={`${tx('Transactions')} (${rows.length})`} actions={<select className="profile-filter" value={only ? `\u0001${only.label}` : filter} onChange={e => { setOnly(null); if (!e.target.value.startsWith('\u0001')) setFilter(e.target.value); setPg(0) }} aria-label="Show" data-testid="profile-filter">{kinds.map(k => <option key={k} value={k}>{tx(k)}</option>)}{only && <option value={`\u0001${only.label}`}>{only.label}</option>}</select>}>
            <div className="dt-scroll"><table className="dt dt-stack" id="profile-tx" data-testid="profile-tx"><thead><tr><th>{tx('Date')}</th><th>{tx('Type')}</th><th>{tx('Document')}</th>{isItem ? <><th>{tx('Warehouse')}</th><th className="num">{tx('Qty')}</th></> : <><th className="num">{tx('Amount')}</th><th className="num">{tx('Balance')}</th><th>{tx('Status')}</th></>}</tr></thead>
              <tbody>{pageRows.length ? pageRows.map((r, i) => <tr key={r.no + r.kind + i} className="clickable" onClick={() => openDrawer(r.open)}>
                <td>{fmtDate(r.date)}</td><td>{tx(r.kind)}</td><td className="link">{r.no}</td>
                {isItem ? <><td>{r.party}</td><td className={cx('num', (r.qty ?? 0) < 0 ? 'neg' : 'pos')}>{(r.qty ?? 0) > 0 ? '+' : ''}{fmtQty(r.qty ?? 0)}</td></>
                  : <><td className="num">{r.amount != null ? fmtAED(r.amount) : ''}</td><td className="num">{r.balance != null ? fmtAED(r.balance) : ''}</td><td>{r.status ? <StatusBadge status={r.status} /> : null}</td></>}
              </tr>) : <tr><td colSpan={6} className="empty-cell">{tx('No transactions yet.')}</td></tr>}</tbody></table></div>
            {matching.length > 25 && <Pager total={matching.length} size={pgSize} page={pg} setSize={n => { setPgSize(n); setPg(0) }} setPage={setPg} label="Transactions" />}
          </Section>
        </div>
        {att}
      </div>
    </Drawer>
  )
}
