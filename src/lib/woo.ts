/* Web shop sync with WooCommerce (demo mode). The shop's product list, prices and stock follow the ERP; orders placed
   on the shop come in as sales orders, with the web customer created on the way. In a live setup the connector calls
   the WooCommerce REST API (wc/v3 products, products/batch, orders) with a consumer key and secret, and WooCommerce's
   "order.created" webhook posts each new order to our /api/v1/sales-orders endpoint. In this demo nothing leaves the
   browser: new web orders are simulated from the published products. Our own code. */
import type { Data, Item } from './types'
import { PostingError, addParty, balance, createSO } from './engine'
import { audit } from './approvals'
import { round2, today } from './util'
import { firstLiveWarehouse } from './locations'

const fail = (m: string): never => { throw new PostingError(m) }
export interface WooProduct { sku: string; wooId: number; price: number; stock: number; syncedOn: string; status: 'publish' | 'draft' }
export interface WooOrder {
  id: number; date: string; customer: { name: string; email: string; phone: string; city: string }
  lines: { sku: string; qty: number; price: number }[]; shipping: number; payment: 'card' | 'cod'
  status: 'processing' | 'imported' | 'skipped'; soId?: string; soNo?: string; note?: string
}
export interface SyncLog { at: string; kind: 'connect' | 'products' | 'stock' | 'orders' | 'import'; count: number; note: string }
export interface WebShop {
  platform: 'woocommerce'; url: string; keyLast4: string; connectedOn: string; by: string; demo: true
  /** Warehouse whose free stock the shop shows, and the price the shop sells at (list price, VAT on top). */
  warehouse: string; autoImport: boolean
  products: WooProduct[]; orders: WooOrder[]; log: SyncLog[]; nextWooId: number; nextOrderId: number
}
export const shopOf = (d: Data) => d.webShop
const now = () => new Date().toISOString().slice(0, 16).replace('T', ' ')
const log = (s: WebShop, kind: SyncLog['kind'], count: number, note: string) => { s.log = [{ at: now(), kind, count, note }, ...s.log].slice(0, 40) }

export function connectShop(d: Data, p: { url: string; consumerKey: string; consumerSecret: string; warehouse: string }, by: string): WebShop {
  let u: URL
  try { u = new URL(p.url.trim()) } catch { return fail('Enter the shop address, starting with https://') }
  if (u.protocol !== 'https:') fail('The shop must use https:// so the keys are not sent in the clear.')
  if (!/^ck_[a-z0-9]{8,}$/i.test(p.consumerKey.trim())) fail('The consumer key starts with ck_ (WooCommerce › Settings › Advanced › REST API).')
  if (!/^cs_[a-z0-9]{8,}$/i.test(p.consumerSecret.trim())) fail('The consumer secret starts with cs_.')
  if (!d.warehouses.some(w => w.id === p.warehouse)) fail('Choose the warehouse the shop sells from.')
  const shop: WebShop = { platform: 'woocommerce', url: u.origin, keyLast4: p.consumerKey.trim().slice(-4), connectedOn: today(), by, demo: true, warehouse: p.warehouse, autoImport: false,
    products: d.webShop?.products ?? [], orders: d.webShop?.orders ?? [], log: d.webShop?.log ?? [], nextWooId: d.webShop?.nextWooId ?? 1201, nextOrderId: d.webShop?.nextOrderId ?? 50311 }
  log(shop, 'connect', 0, `Connected to ${u.host} (demo mode: nothing is sent)`)
  d.webShop = shop
  audit(d, by, 'webshop', u.host, 'Web shop connected', `WooCommerce · key …${shop.keyLast4}`)
  return shop
}
export function disconnectShop(d: Data, by: string) {
  const s = shopOf(d) ?? fail('No shop is connected.')
  audit(d, by, 'webshop', s.url, 'Web shop disconnected')
  d.webShop = undefined
}
const need = (d: Data) => shopOf(d) ?? fail('Connect the shop first.')
/** Items that can be sold online: stocked items, not variant templates or group-internal codes. */
export const sellable = (d: Data) => d.items.filter(i => !i.hasVariants && i.price > 0)
export const freeStock = (d: Data, s: WebShop, sku: string) => {
  // orders confirmed but not yet delivered hold their stock back from the shop
  const reserved = d.salesOrders.filter(o => o.wh === s.warehouse && (o.status === 'Confirmed' || o.status === 'On credit hold')).reduce((t, o) => t + o.lines.filter(l => l.sku === sku).reduce((a, l) => a + l.qty, 0), 0)
  return Math.max(0, Math.floor(balance(d, sku, s.warehouse) - reserved))
}

/** Publish items to the shop (new ones get a WooCommerce product id) and push their price and stock. */
export function pushProducts(d: Data, skus: string[], by: string) {
  const s = need(d)
  if (!skus.length) fail('Tick the items to publish.')
  let added = 0
  for (const sku of skus) {
    const it = d.items.find(i => i.sku === sku) ?? fail(`Unknown item ${sku}.`)
    if (it.hasVariants) fail(`${sku} is a template. Publish its variants.`)
    if (!(it.price > 0)) fail(`${sku} has no list price.`)
    const ex = s.products.find(p => p.sku === sku)
    if (ex) { ex.price = it.price; ex.stock = freeStock(d, s, sku); ex.syncedOn = now(); ex.status = 'publish' }
    else { s.products.push({ sku, wooId: s.nextWooId++, price: it.price, stock: freeStock(d, s, sku), syncedOn: now(), status: 'publish' }); added++ }
  }
  log(s, 'products', skus.length, `${added} new, ${skus.length - added} updated (POST /wp-json/wc/v3/products/batch)`)
  audit(d, by, 'webshop', s.url, 'Products published to the web shop', `${skus.length} items`)
  return added
}
export function unpublish(d: Data, sku: string) {
  const s = need(d)
  const p = s.products.find(x => x.sku === sku) ?? fail(`${sku} is not on the shop.`)
  p.status = 'draft'; p.syncedOn = now()
}
/** What the shop shows against what the ERP has: rows where price or stock moved since the last push. */
export function drift(d: Data) {
  const s = need(d)
  return s.products.filter(p => p.status === 'publish').map(p => {
    const it = d.items.find(i => i.sku === p.sku)
    const stock = freeStock(d, s, p.sku)
    return { sku: p.sku, name: it?.name ?? p.sku, wooId: p.wooId, shopPrice: p.price, price: it?.price ?? p.price, shopStock: p.stock, stock, changed: (it && it.price !== p.price) || stock !== p.stock }
  })
}
/** Push stock and price changes to the shop. */
export function syncStock(d: Data, by: string) {
  const s = need(d)
  const rows = drift(d).filter(r => r.changed)
  for (const r of rows) { const p = s.products.find(x => x.sku === r.sku)!; p.price = r.price; p.stock = r.stock; p.syncedOn = now() }
  log(s, 'stock', rows.length, rows.length ? `Stock and prices pushed for ${rows.map(r => r.sku).join(', ')}` : 'Already in step')
  if (rows.length) audit(d, by, 'webshop', s.url, 'Stock pushed to the web shop', `${rows.length} products`)
  return rows.length
}

const NAMES = [
  { name: 'Rania Print Studio', email: 'orders@raniaprint.example', phone: '+971 50 412 7781', city: 'Dubai' },
  { name: 'Hamad Al Marri', email: 'hamad.m@example.com', phone: '+974 5541 2290', city: 'Doha' },
  { name: 'Kite Packaging FZE', email: 'buy@kitepack.example', phone: '+971 6 557 0193', city: 'Sharjah' },
  { name: 'Sana Ibrahim', email: 'sana.i@example.com', phone: '+971 55 903 1146', city: 'Abu Dhabi' },
  { name: 'Bluewave Signs LLC', email: 'accounts@bluewave.example', phone: '+971 4 339 8820', city: 'Dubai' },
]
/** Demo: fetch new orders placed on the shop (GET /wp-json/wc/v3/orders?status=processing). */
export function fetchOrders(d: Data, by: string, n = 2) {
  const s = need(d)
  const live = s.products.filter(p => p.status === 'publish')
  if (!live.length) fail('Publish some products first: orders can only come in for items on the shop.')
  const made: WooOrder[] = []
  for (let k = 0; k < n; k++) {
    const id = s.nextOrderId++
    const c = NAMES[id % NAMES.length]
    const picks = [live[id % live.length], live[(id * 7 + 3) % live.length]].filter((p, i, a) => a.findIndex(x => x.sku === p.sku) === i)
    const lines = picks.map((p, i) => { const it = d.items.find(x => x.sku === p.sku); const step = it?.paper ? it.paper.sheetsPerReam : 1; return { sku: p.sku, qty: step * (1 + ((id + i) % 3)), price: p.price } })
    const o: WooOrder = { id, date: today(), customer: c, lines, shipping: c.city === 'Doha' ? 85 : 25, payment: id % 2 ? 'card' : 'cod', status: 'processing' }
    s.orders.unshift(o); made.push(o)
  }
  log(s, 'orders', made.length, `Fetched ${made.map(o => '#' + o.id).join(', ')}`)
  if (s.autoImport) for (const o of made) { try { importOrder(d, o.id, by) } catch (e) { o.note = (e as Error).message } }
  return made
}
/** A web order becomes a sales order: the shopper is found by email or added as a customer. */
export function importOrder(d: Data, id: number, by: string) {
  const s = need(d)
  const o = s.orders.find(x => x.id === id) ?? fail(`Web order #${id} not found.`)
  if (o.status === 'imported') fail(`#${id} is already ${o.soNo}.`)
  if (o.status === 'skipped') fail(`#${id} was skipped.`)
  let cust = d.customers.find(c => c.email.toLowerCase() === o.customer.email.toLowerCase())
  if (!cust) cust = addParty(d, 'customers', { name: o.customer.name, contact: o.customer.name, phone: o.customer.phone, email: o.customer.email, city: o.customer.city, trn: '', creditDays: 0, stage: 'Customer',
    ...(o.customer.city === 'Doha' ? { vatTreatment: 'zero' as const, country: 'QA' } : {}) })
  const so = createSO(d, { customerId: cust.id, wh: s.warehouse, lines: o.lines.map(l => ({ sku: l.sku, qty: l.qty, price: l.price })), by })
  o.status = 'imported'; o.soId = so.id; o.soNo = so.no; o.note = undefined
  audit(d, by, so.id, so.no, 'Imported from the web shop', `WooCommerce order #${o.id} · ${o.payment === 'card' ? 'paid by card' : 'cash on delivery'}`)
  log(s, 'import', 1, `#${o.id} → ${so.no} for ${cust.name}`)
  return so
}
export function skipOrder(d: Data, id: number, reason: string) {
  const s = need(d)
  const o = s.orders.find(x => x.id === id) ?? fail(`Web order #${id} not found.`)
  if (o.status !== 'processing') fail(`#${id} is already ${o.status}.`)
  if (!reason.trim()) fail('Say why the order is skipped.')
  o.status = 'skipped'; o.note = reason.trim()
}
export const orderTotal = (o: WooOrder) => round2(o.lines.reduce((t, l) => t + l.qty * l.price, 0) + o.shipping)
export const itemName = (d: Data, sku: string): string => (d.items.find((i: Item) => i.sku === sku)?.name ?? sku)

/* ---------------- demo data ---------------- */
export function seedWoo(d: Data) {
  d.webShop = undefined
  const wh = firstLiveWarehouse(d, w => !w.subcontractor)?.id
  if (!wh) return
  connectShop(d, { url: 'https://shop.marwacoast.example', consumerKey: 'ck_demo4f8a21c9e7b3', consumerSecret: 'cs_demo91d2e6a0f4c8', warehouse: wh }, 'u1')
  const skus = sellable(d).filter(i => balance(d, i.sku, wh) > 0).slice(0, 8).map(i => i.sku)
  if (!skus.length) return
  pushProducts(d, skus, 'u1')
  // the shop showed yesterday's figures: one price change and the stock since then need a push
  const p = d.webShop!.products[0]; p.price = round2(p.price * 0.95); p.stock += 6
  fetchOrders(d, 'u1', 2)
}
