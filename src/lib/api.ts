/* REST API and webhooks, simulated in the browser: keys with scopes, an explorer that answers from the live data
   with the same rules a server would apply, and webhooks with a delivery log built from the documents raised.
   Ideas from ERPNext's REST API (/api/resource/<DocType>, token auth with key:secret) and Webhooks; our own code. */
import type { Data } from './types'
import { PostingError, createSO, balance, notBelowZero } from './engine'
import { audit } from './approvals'
import { round2, today } from './util'

const fail = (m: string): never => { throw new PostingError(m) }
export const API_RESOURCES = ['items', 'stock', 'customers', 'sales-orders', 'invoices', 'suppliers', 'purchase-orders'] as const
export type ApiResource = typeof API_RESOURCES[number]
export type Scope = `${ApiResource}:${'read' | 'write'}`
export interface ApiKey { id: string; name: string; key: string; secretLast4: string; secretHash: string; scopes: Scope[]; createdOn: string; createdBy: string; revoked?: string; calls?: number; lastUsed?: string }
export const WEBHOOK_EVENTS = [
  { id: 'sales_order.created', label: 'Sales order created' }, { id: 'invoice.created', label: 'Invoice issued' },
  { id: 'payment.received', label: 'Customer payment received' }, { id: 'purchase_order.created', label: 'Purchase order raised' },
] as const
export type WebhookEvent = typeof WEBHOOK_EVENTS[number]['id']
export interface Webhook { id: string; event: WebhookEvent; url: string; active: boolean; createdOn: string; createdBy: string }

const rand = (n: number) => Array.from({ length: n }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')
const hash = (s: string) => { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(16) }

/** A new key; the secret is returned once and only a fingerprint is kept. */
export function createApiKey(d: Data, p: { name: string; scopes: Scope[] }, by: string): { key: ApiKey; secret: string } {
  if (!p.name.trim()) fail('Name the key after the app that will use it.')
  if (!p.scopes.length) fail('Tick at least one permission.')
  const secret = rand(24)
  const key: ApiKey = { id: `key_${rand(8)}`, name: p.name.trim(), key: `qk_${rand(16)}`, secretLast4: secret.slice(-4), secretHash: hash(secret), scopes: [...p.scopes], createdOn: today(), createdBy: by, calls: 0 }
  d.apiKeys = [...(d.apiKeys ?? []), key]
  audit(d, by, key.id, key.name, 'API key created', p.scopes.join(', '))
  return { key, secret }
}
export function revokeApiKey(d: Data, id: string, by: string) {
  const k = (d.apiKeys ?? []).find(x => x.id === id) ?? fail('Key not found.')
  if (k.revoked) fail('This key is already revoked.')
  k.revoked = today()
  audit(d, by, k.id, k.name, 'API key revoked')
}
export function addWebhook(d: Data, p: { event: WebhookEvent; url: string }, by: string): Webhook {
  if (!WEBHOOK_EVENTS.some(e => e.id === p.event)) fail('Choose an event.')
  let u: URL
  try { u = new URL(p.url.trim()) } catch { return fail('Enter the full address, starting with https://') }
  if (u.protocol !== 'https:') fail('Webhooks are only sent to https:// addresses.')
  if ((d.webhooks ?? []).some(w => w.event === p.event && w.url === u.href)) fail('That address already gets this event.')
  const w: Webhook = { id: `wh_${rand(8)}`, event: p.event, url: u.href, active: true, createdOn: today(), createdBy: by }
  d.webhooks = [...(d.webhooks ?? []), w]
  audit(d, by, w.id, p.event, 'Webhook added', u.host)
  return w
}
export function toggleWebhook(d: Data, id: string, by: string) {
  const w = (d.webhooks ?? []).find(x => x.id === id) ?? fail('Webhook not found.')
  w.active = !w.active
  audit(d, by, w.id, w.event, w.active ? 'Webhook switched on' : 'Webhook switched off')
}
/** What would have been sent: every matching document raised since the webhook was added (demo: nothing leaves the browser). */
export function deliveries(d: Data, w: Webhook) {
  const since = w.createdOn
  const docs: { no: string; date: string; amount: number }[] =
    w.event === 'sales_order.created' ? d.salesOrders.map(s => ({ no: s.no, date: s.date, amount: round2(s.lines.reduce((t, l) => t + l.qty * l.price, 0)) }))
    : w.event === 'invoice.created' ? d.invoices.map(i => ({ no: i.no, date: i.date, amount: i.total }))
    : w.event === 'payment.received' ? d.payments.filter(p => p.kind === 'receipt').map(p => ({ no: p.no, date: p.date, amount: p.amount }))
    : d.pos.map(p => ({ no: p.no, date: p.date, amount: round2(p.lines.reduce((t, l) => t + l.qty * l.cost, 0)) }))
  return docs.filter(x => x.date >= since).sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no)).map(x => ({ ...x, status: w.active ? 200 : 0 }))
}

/* ---------------- the API itself ---------------- */
export const ENDPOINTS: { method: 'GET' | 'POST'; path: string; resource: ApiResource; write?: boolean; note: string; sample?: string }[] = [
  { method: 'GET', path: '/api/v1/items', resource: 'items', note: 'All items with price and total stock' },
  { method: 'GET', path: '/api/v1/items/{sku}', resource: 'items', note: 'One item' },
  { method: 'GET', path: '/api/v1/stock/{sku}', resource: 'stock', note: 'Stock of one item by warehouse' },
  { method: 'GET', path: '/api/v1/customers', resource: 'customers', note: 'Customers with balance owed' },
  { method: 'GET', path: '/api/v1/sales-orders', resource: 'sales-orders', note: 'Latest 20 sales orders' },
  { method: 'POST', path: '/api/v1/sales-orders', resource: 'sales-orders', write: true, note: 'Create a sales order (e.g. from a web shop)',
    sample: '{\n  "customer": "C-001",\n  "warehouse": "DXB-MAIN",\n  "lines": [{ "sku": "LED-12", "qty": 2 }]\n}' },
  { method: 'GET', path: '/api/v1/invoices', resource: 'invoices', note: 'Latest 20 invoices with balance' },
  { method: 'GET', path: '/api/v1/suppliers', resource: 'suppliers', note: 'Suppliers' },
  { method: 'GET', path: '/api/v1/purchase-orders', resource: 'purchase-orders', note: 'Latest 20 purchase orders' },
]
export interface ApiResponse { status: number; body: unknown }
const err = (status: number, message: string): ApiResponse => ({ status, body: { error: message } })

/** Answer a request as the server would: authenticate, check the scope, run it. */
export function apiCall(d: Data, auth: string, method: 'GET' | 'POST', path: string, body?: string): ApiResponse {
  const [k, s] = auth.replace(/^token\s+/i, '').split(':')
  const key = (d.apiKeys ?? []).find(x => x.key === k)
  if (!key || hash(s ?? '') !== key.secretHash) return err(401, 'Unknown key or wrong secret.')
  if (key.revoked) return err(401, `This key was revoked on ${key.revoked}.`)
  const m = path.match(/^\/api\/v1\/([a-z-]+)(?:\/([^/?]+))?$/)
  if (!m || !API_RESOURCES.includes(m[1] as ApiResource)) return err(404, `No endpoint ${path}.`)
  const res = m[1] as ApiResource, id = m[2] ? decodeURIComponent(m[2]) : undefined
  const need: Scope = `${res}:${method === 'GET' ? 'read' : 'write'}`
  if (!key.scopes.includes(need)) return err(403, `This key does not have ${need}.`)
  key.calls = (key.calls ?? 0) + 1; key.lastUsed = today()
  const stockOf = (sku: string) => d.warehouses.map(w => ({ warehouse: w.code, qty: notBelowZero(balance(d, sku, w.id)) })).filter(x => x.qty)
  if (method === 'POST') {
    if (res !== 'sales-orders') return err(405, 'Only sales orders can be created through the API in this demo.')
    let p: { customer?: string; warehouse?: string; lines?: { sku: string; qty: number; price?: number }[] }
    try { p = JSON.parse(body || '{}') } catch { return err(400, 'The body is not valid JSON.') }
    const cust = d.customers.find(c => c.code === p.customer || c.id === p.customer)
    if (!cust) return err(422, 'customer: unknown customer code.')
    const wh = d.warehouses.find(w => w.code === p.warehouse || w.id === p.warehouse)
    if (!wh) return err(422, 'warehouse: unknown warehouse code.')
    if (!Array.isArray(p.lines) || !p.lines.length) return err(422, 'lines: at least one line is needed.')
    try {
      const so = createSO(d, { customerId: cust.id, wh: wh.id, lines: p.lines.map(l => ({ sku: l.sku, qty: Number(l.qty), price: l.price ?? d.items.find(i => i.sku === l.sku)?.price ?? 0 })), by: key.createdBy })
      audit(d, key.createdBy, so.id, so.no, 'Created through the API', key.name)
      return { status: 201, body: { name: so.no, status: so.status, customer: cust.code, total: round2(so.lines.reduce((t, l) => t + l.qty * l.price, 0)) } }
    } catch (e) { return err(422, (e as Error).message) }
  }
  switch (res) {
    case 'items': {
      const row = (i: Data['items'][number]) => ({ sku: i.sku, name: i.name, category: i.category, uom: i.uom, price: i.price, barcode: i.barcode, stock: d.warehouses.reduce((t, w) => t + notBelowZero(balance(d, i.sku, w.id)), 0) })
      if (id) { const i = d.items.find(x => x.sku === id); return i ? { status: 200, body: { data: row(i) } } : err(404, `No item ${id}.`) }
      return { status: 200, body: { data: d.items.map(row) } }
    }
    case 'stock': {
      if (!id) return err(400, 'Give the SKU: /api/v1/stock/{sku}.')
      if (!d.items.some(i => i.sku === id)) return err(404, `No item ${id}.`)
      return { status: 200, body: { sku: id, data: stockOf(id) } }
    }
    case 'customers': {
      const rows = d.customers.filter(c => !id || c.code === id).map(c => ({ code: c.code, name: c.name, city: c.city, trn: c.trn, credit_days: c.creditDays, owed: round2(d.invoices.filter(i => i.customerId === c.id).reduce((t, i) => t + i.total - i.paid - (i.credits ?? 0), 0)) }))
      return id && !rows.length ? err(404, `No customer ${id}.`) : { status: 200, body: { data: id ? rows[0] : rows } }
    }
    case 'suppliers': return { status: 200, body: { data: d.suppliers.map(s => ({ code: s.code, name: s.name, city: s.city, trn: s.trn })) } }
    case 'sales-orders': {
      const rows = [...d.salesOrders].sort((a, b) => b.no.localeCompare(a.no)).filter(s => !id || s.no === id).slice(0, 20).map(s => ({ name: s.no, date: s.date, customer: d.customers.find(c => c.id === s.customerId)?.code, status: s.status, total: round2(s.lines.reduce((t, l) => t + l.qty * l.price, 0)), lines: s.lines }))
      return id && !rows.length ? err(404, `No sales order ${id}.`) : { status: 200, body: { data: id ? rows[0] : rows } }
    }
    case 'invoices': {
      const rows = [...d.invoices].sort((a, b) => b.no.localeCompare(a.no)).filter(i => !id || i.no === id).slice(0, 20).map(i => ({ name: i.no, date: i.date, due: i.dueDate, customer: d.customers.find(c => c.id === i.customerId)?.code, total: i.total, balance: round2(i.total - i.paid - (i.credits ?? 0)) }))
      return id && !rows.length ? err(404, `No invoice ${id}.`) : { status: 200, body: { data: id ? rows[0] : rows } }
    }
    case 'purchase-orders': {
      const rows = [...d.pos].sort((a, b) => b.no.localeCompare(a.no)).filter(p => !id || p.no === id).slice(0, 20).map(p => ({ name: p.no, date: p.date, supplier: d.suppliers.find(s => s.id === p.supplierId)?.code, status: p.status, total: round2(p.lines.reduce((t, l) => t + l.qty * l.cost, 0)) }))
      return id && !rows.length ? err(404, `No purchase order ${id}.`) : { status: 200, body: { data: id ? rows[0] : rows } }
    }
  }
}

export function seedApi(d: Data, T: string) {
  d.apiKeys = []; d.webhooks = []
  const shop = createApiKey(d, { name: 'Web shop (WooCommerce)', scopes: ['items:read', 'stock:read', 'customers:read', 'sales-orders:read', 'sales-orders:write'] }, 'u1').key
  shop.calls = 1284; shop.lastUsed = T; shop.createdOn = '2026-06-01'
  const bi = createApiKey(d, { name: 'Power BI dashboard', scopes: ['invoices:read', 'sales-orders:read', 'customers:read'] }, 'u2').key
  bi.calls = 212; bi.lastUsed = T; bi.createdOn = '2026-08-15'
  const old = createApiKey(d, { name: 'Old courier script', scopes: ['sales-orders:read'] }, 'u1').key
  old.createdOn = '2026-03-02'; old.revoked = '2026-09-30'; old.calls = 77
  const w1 = addWebhook(d, { event: 'invoice.created', url: 'https://hooks.zapier.example/qanat/invoices' }, 'u1'); w1.createdOn = '2026-11-01'
  const w2 = addWebhook(d, { event: 'sales_order.created', url: 'https://wms.partner.example/api/orders' }, 'u1'); w2.createdOn = '2026-11-15'
}
