import { tAttr } from '../lib/i18n'
import { ItemCols, ItemHeads } from '../components/ItemFacts'
import { useState } from 'react'
import { MasterSelect } from '../components/MasterSelect'
import { ShoppingCart, RefreshCw, Download, Upload, Plug, PackageCheck } from 'lucide-react'
import { useApp } from '../lib/store'
import { PostingError } from '../lib/engine'
import { connectShop, disconnectShop, drift, fetchOrders, importOrder, itemName, orderTotal, pushProducts, sellable, shopOf, skipOrder, syncStock, freeStock, unpublish } from '../lib/woo'
import { DataTable } from '../components/DataTable'
import { Kpi } from '../components/Kpi'
import { Btn, PageHeader, Section, Field, Badge, EmptyState } from '../components/ui'
import { fmtAED, fmtAEDShort } from '../lib/util'

/** WooCommerce web shop: publish items, keep stock and prices in step, bring web orders in as sales orders. Demo mode. */
export function WebShopPage() {
  const { idx, act, user, busy, can, openDrawer } = useApp()
  const d = idx.data
  const s = shopOf(d)
  const admin = can('settings', 'create')
  const [c, setC] = useState({ url: 'https://shop.example.com', key: '', secret: '', wh: d.warehouses.find(w => !w.subcontractor)?.id ?? '' })
  const [pick, setPick] = useState<string[]>([])
  const [q, setQ] = useState('')

  if (!s) return (
    <div>
      <PageHeader title="Web Shop (WooCommerce)" subtitle={<span className="muted">Sell online from the same stock: the shop's products, prices and stock follow PROfixs, and every web order comes in as a sales order.</span>} />
      <Section title={<span><Plug size={16} aria-hidden /> Connect your WooCommerce shop</span>}>
        <p className="small muted">In WordPress, go to WooCommerce › Settings › Advanced › REST API, add a key with Read/Write access, and paste it here. This demo checks the details but sends nothing: orders are simulated.</p>
        <div className="form-grid" data-testid="woo-connect">
          <Field label="Shop address"><input value={c.url} onChange={e => setC({ ...c, url: e.target.value })} data-testid="woo-url" /></Field>
          <Field label="Consumer key" hint="Starts with ck_"><input value={c.key} onChange={e => setC({ ...c, key: e.target.value })} placeholder="ck_…" data-testid="woo-key" /></Field>
          <Field label="Consumer secret" hint="Starts with cs_"><input type="password" value={c.secret} onChange={e => setC({ ...c, secret: e.target.value })} placeholder="cs_…" data-testid="woo-secret" /></Field>
          <Field label="Sell from warehouse" hint="The shop shows this warehouse's free stock"><MasterSelect kind="warehouse" newOnServer value={c.wh} onChange={v => setC({ ...c, wh: v })} testid="woo-wh">{d.warehouses.filter(w => !w.subcontractor).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</MasterSelect></Field>
        </div>
        <div className="inline-form">
          <Btn variant="primary" disabled={busy || !admin} onClick={() => act(dd => connectShop(dd, { url: c.url, consumerKey: c.key, consumerSecret: c.secret, warehouse: c.wh }, user.id), 'Shop connected (demo mode).')} data-testid="woo-save">Connect</Btn>
          <Btn variant="ghost" onClick={() => setC({ ...c, key: 'ck_demo4f8a21c9e7b3', secret: 'cs_demo91d2e6a0f4c8' })} data-testid="woo-demo-keys">Use demo keys</Btn>
        </div>
      </Section>
    </div>
  )

  const rows = drift(d)
  const pending = s.orders.filter(o => o.status === 'processing')
  const online = new Set(s.products.filter(p => p.status === 'publish').map(p => p.sku))
  const cands = sellable(d).filter(i => !online.has(i.sku) && (!q || `${i.sku} ${i.name}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 60)
  const wh = d.warehouses.find(w => w.id === s.warehouse)?.name
  return (
    <div>
      <PageHeader title="Web Shop (WooCommerce)" subtitle={<span className="muted">Connected to <b>{s.url.replace('https://', '')}</b> (key …{s.keyLast4}) · selling from {wh} · <Badge tone="amber">Demo mode: nothing is sent</Badge></span>}
        actions={admin && <>
          <Btn icon={<RefreshCw size={16} />} disabled={busy} onClick={() => act(dd => { const n = syncStock(dd, user.id); if (!n) throw new PostingError('The shop is already in step with stock and prices.') }, 'Stock and prices pushed to the shop.')} data-testid="woo-sync">Push stock & prices</Btn>
          <Btn variant="primary" icon={<Download size={16} />} disabled={busy} onClick={() => act(dd => fetchOrders(dd, user.id), 'New web orders fetched.')} data-testid="woo-fetch">Fetch new orders</Btn>
        </>} />
      <div className="kpis kpis-4">
        <Kpi icon={<PackageCheck size={18} />} label="Products online" value={String(online.size)} sub={`${rows.filter(r => r.changed).length} need a stock or price push`} testid="woo-online" />
        <Kpi icon={<ShoppingCart size={18} />} label="Orders waiting" value={String(pending.length)} sub="to bring in as sales orders" tone={pending.length ? 'amber' : 'teal'} testid="woo-pending" />
        <Kpi icon={<Upload size={18} />} label="Imported" value={String(s.orders.filter(o => o.status === 'imported').length)} sub="web orders now sales orders" />
        <Kpi icon={<ShoppingCart size={18} />} label="Web sales" value={fmtAEDShort(s.orders.filter(o => o.status === 'imported').reduce((t, o) => t + orderTotal(o), 0))} sub="imported orders, with shipping" tone="navy" />
      </div>

      <Section title="Web orders" actions={admin && <label className="small check-row"><input type="checkbox" checked={s.autoImport} onChange={e => act(dd => { dd.webShop!.autoImport = e.target.checked }, e.target.checked ? 'New orders will come in as sales orders by themselves.' : 'New orders will wait for you to bring them in.')} data-testid="woo-auto" /> Bring new orders in automatically</label>}>
        <DataTable compact cols={[{ key: 'id', label: 'Order' }, { key: 'date', label: 'Date', type: 'date' }, { key: 'cust', label: 'Customer' }, { key: 'city', label: 'City' }, { key: 'phone', label: 'Phone' }, { key: 'lineCount', label: 'Lines', type: 'num' }, { key: 'pay', label: 'Payment' }, { key: 'total', label: 'Total', type: 'aed', total: true },
          { key: 'status', label: 'Status', render: r => r.so ? <button className="link" onClick={e => { e.stopPropagation(); openDrawer({ kind: 'so', id: String(r.soId) }) }}>{String(r.so)}</button> : <Badge tone={r.status === 'skipped' ? 'neutral' : 'amber'}>{String(r.status)}</Badge> },
          { key: 'act', label: '', noSort: true, render: r => r.status === 'processing' && admin ? <span className="inline-form" onClick={e => e.stopPropagation()}>
            <Btn size="sm" variant="primary" onClick={() => act(dd => importOrder(dd, Number(r._id), user.id), `Web order #${r._id} is now a sales order.`)} data-testid={`woo-import-${r._id}`}>Create sales order</Btn>
            <Btn size="sm" variant="ghost" onClick={() => act(dd => skipOrder(dd, Number(r._id), 'Duplicate or test order'), 'Order skipped.')}>Skip</Btn></span> : null }]}
          rows={s.orders.map(o => ({ _id: String(o.id), id: `#${o.id}`, date: o.date, cust: o.customer.name, city: o.customer.city, phone: o.customer.phone, lines: o.lines.map(l => `${l.qty} × ${l.sku}`).join(', '), lineCount: o.lines.length, pay: o.payment === 'card' ? 'Card (paid)' : 'Cash on delivery', total: orderTotal(o), status: o.status, so: o.soNo ?? '', soId: o.soId ?? '' }))}
          empty="No web orders yet. Publish products, then fetch new orders." />
        {s.orders.some(o => o.note && o.status === 'processing') && <p className="small bad-text">{s.orders.filter(o => o.note && o.status === 'processing').map(o => `#${o.id}: ${o.note}`).join(' · ')}</p>}
      </Section>

      <Section title="Products on the shop">
        <DataTable compact cols={[{ key: 'sku', label: 'SKU' }, { key: 'name', label: 'Item' }, { key: 'wooId', label: 'Shop ID' }, { key: 'shopPrice', label: 'Shop price', type: 'aed' }, { key: 'price', label: 'PROfixs price', type: 'aed' },
          { key: 'shopStock', label: 'Shop stock', type: 'qty' }, { key: 'stock', label: 'Free stock', type: 'qty' }, { key: 'state', label: '', noSort: true, render: r => r.changed ? <Badge tone="amber">Push needed</Badge> : <Badge tone="green">In step</Badge> },
          { key: 'act', label: '', noSort: true, render: r => admin ? <span onClick={e => e.stopPropagation()}><Btn size="sm" variant="ghost" onClick={() => act(dd => unpublish(dd, String(r._id)), 'Taken off the shop (kept as a draft).')}>Unpublish</Btn></span> : null }]}
          rows={rows.map(r => ({ _id: r.sku, ...r }))} onRowClick={r => openDrawer({ kind: 'item', sku: String(r._id) })}
          empty="Nothing published yet. Pick items below." />
      </Section>

      {admin && <Section title="Publish items">
        <div className="inline-form"><input value={q} onChange={e => setQ(e.target.value)} placeholder={tAttr('Search items')} aria-label={tAttr('Search items')} data-testid="woo-search" />
          <Btn variant="primary" disabled={busy || !pick.length} onClick={() => act(dd => pushProducts(dd, pick, user.id), `${pick.length} item${pick.length === 1 ? '' : 's'} published.`) && setPick([])} data-testid="woo-publish">Publish {pick.length || ''}</Btn>
          <Btn variant="ghost" onClick={() => setPick(cands.map(i => i.sku))}>Tick all shown</Btn></div>
        {cands.length ? <table className="dt compact-table" data-testid="woo-cands"><thead><tr><th /><th>SKU</th><th>Item</th><ItemHeads /><th className="num">Price</th><th className="num">Free stock</th></tr></thead>
          <tbody>{cands.map(i => <tr key={i.sku}><td><input type="checkbox" checked={pick.includes(i.sku)} onChange={() => setPick(p => p.includes(i.sku) ? p.filter(x => x !== i.sku) : [...p, i.sku])} aria-label={`Publish ${i.sku}`} data-testid={`woo-pick-${i.sku}`} /></td>
            <td>{i.sku}</td><td>{itemName(d, i.sku)}</td><ItemCols sku={i.sku} /><td className="num">{fmtAED(i.price)}</td><td className="num">{freeStock(d, s, i.sku)}</td></tr>)}</tbody></table>
          : <EmptyState title="Everything is on the shop">No more items to publish.</EmptyState>}
      </Section>}

      <Section title="Sync log">
        <DataTable compact cols={[{ key: 'at', label: 'When' }, { key: 'kind', label: 'What' }, { key: 'note', label: 'Detail' }]} rows={s.log.map((l, i) => ({ _id: String(i), at: l.at, kind: l.kind, note: l.note }))} />
        <p className="small muted">Live, the connector uses the WooCommerce REST API (wc/v3) for products, stock and orders, and WooCommerce's order webhook posts each new order to PROfixs' /api/v1/sales-orders. {admin && <button className="link small" onClick={() => act(dd => disconnectShop(dd, user.id), 'Shop disconnected.')}>Disconnect</button>}</p>
      </Section>
    </div>
  )
}
