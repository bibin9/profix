import { expect, type APIRequestContext } from '@playwright/test'

/** Documents for the files that open whatever is in the lists: orders and invoices of two customers in the branches Sales and
 *  the Warehouse start in, and a transfer on its way. Without them those tests find empty lists on a fresh database and skip. */
export async function sampleDocuments(request: APIRequestContext) {
  const post = async (url: string, data: object) => { const r = await request.post(`/api${url}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true); return await r.json() as { id: string } }
  await post('/auth/login', { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const customers = ((await (await request.get('/api/projects')).json()) as { customers: { id: string }[] }).customers.slice(0, 2)
  for (const c of customers) {
    for (const wh of ['WH-DXB-MAIN', 'WH-AUH-MUS']) await post(`/sales-orders/${(await post('/sales-orders', { customerId: c.id, wh, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }] })).id}/confirm`, {})
    await post('/sales-invoices', { date, customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  }
  await post('/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', dispatch: true, lines: [{ sku: 'LED-12', qty: 3 }] })
}
