import { expect, type Browser } from '@playwright/test'

/* A few documents for the grid tool checks (20 Dec): the sample company starts with none, so a list's tabs, counts,
   filters and Mine have something to show. Made once per run by the Owner through the API, as a person would through
   the screens: enquiries in the Owner's name, quotations, purchase orders (one confirmed), a transfer, two sales
   invoices and an expense bill. */
const BASE = 'http://localhost:4100'
let done = false, made = false
/** True when this run made the documents (so the Owner made them); false when they were there already (other checks made them). */
export async function seedGridDocs(browser: Browser): Promise<boolean> {
  if (done) return made
  const ctx = await browser.newContext({ baseURL: BASE })
  const r = ctx.request
  const login = await r.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' } })
  expect(login.ok(), await login.text()).toBe(true)
  const me = await (await r.get('/api/auth/me')).json() as { user: { name: string } }
  // already there (a rerun against the same database): nothing more to make
  const pos = await r.get('/api/purchase-orders')
  if (pos.ok()) { const j = await pos.json() as { total?: number; rows?: unknown[] } | unknown[]; const n = Array.isArray(j) ? j.length : j.total ?? j.rows?.length ?? 0; if (n >= 2) { done = true; await ctx.close(); return made } }
  const ok = async (p: Promise<{ ok: () => boolean; text: () => Promise<string>; json: () => Promise<unknown> }>, what: string) => { const x = await p; expect(x.ok(), `${what}: ${await x.text()}`).toBe(true); return x.json() as Promise<{ id: string; docNo: string; total?: string }> }
  for (const [i, subject] of ['Panel lights for the new office', 'Cable for the warehouse'].entries())
    await ok(r.post('/api/enquiries', { data: { customerId: i ? 'c8' : 'c1', subject, owner: me.user.name, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '3' }] } }), 'enquiry')
  for (const c of ['c1', 'c8']) await ok(r.post('/api/quotations', { data: { customerId: c, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '12.5' }] } }), 'quotation')
  const po1 = await ok(r.post('/api/purchase-orders', { data: { supplierId: 's1', wh: 'WH-SHJ', lines: [{ sku: 'CBL-25', qty: '12', unitPrice: '4' }] } }), 'purchase order')
  await ok(r.post(`/api/purchase-orders/${po1.id}/confirm`, { data: {} }), 'confirm')
  await ok(r.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }] } }), 'purchase order')
  await ok(r.post('/api/transfers', { data: { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '1' }] } }), 'transfer')
  const inv = await ok(r.post('/api/sales-invoices', { data: { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '4' }], deliver: true } }), 'invoice')
  await ok(r.post('/api/customer-receipts', { data: { customerId: 'c9', bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] } }), 'receipt')
  await ok(r.post('/api/sales-invoices', { data: { customerId: 'c8', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: '5' }], deliver: true } }), 'invoice')
  await ok(r.post('/api/purchase-bills', { data: { supplierId: 's1', branchId: 'BR-DXB', supplierInvoiceNo: `GT-${Date.now() % 100000}`, lines: [{ account: '6200', description: 'Freight', qty: '1', unitPrice: '300' }] } }), 'bill')
  done = true; made = true
  await ctx.close()
  return made
}
