import { test, expect, type Locator, type Page } from '@playwright/test'

/* 25 Dec: a document being changed opens in its own currency and rate, not the party's billing currency at today's rate, and
   keeps them when saved: a draft sales order used to become AED. The same on a confirmed order, an order made from a
   quotation, a quotation, and a purchase order. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026', T = String(Date.now() % 100000).padStart(5, '0'), SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any>
const shot = async (page: Page, name: string, at?: Locator) => { if (!SHOTS) return; if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const send = async (page: Page, method: 'POST' | 'PUT', path: string, data: object) => { const r = await page.request.fetch('/api' + path, { method, data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const open = async (page: Page, hash: string, docNo: string) => { await page.goto(`/#/${hash}`); await page.reload(); await page.getByRole('row', { name: new RegExp(docNo) }).first().click() }
const money = (o: Row) => [o.currency ?? 'AED', o.fxRate == null ? 1 : Number(o.fxRate), Number(o.total)]

test.describe.configure({ mode: 'serial' })
let eur: Row, aedSup: Row, eurSup: Row, svc: Row, non: Row
const line = { sku: 'LED-12', qty: '2', unitPrice: '100' }
const order = (page: Page, more: object = {}) => send(page, 'POST', '/sales-orders', { customerId: eur.id, wh: 'WH-AUH-MUS', date: today(), draft: true, lines: [line], fx: { currency: 'EUR', rate: '4.05' }, ...more })
const quote = (page: Page, fx: object) => send(page, 'POST', '/quotations', { customerId: eur.id, branchId: 'BR-AUH', wh: 'WH-AUH-MUS', date: today(), validDays: 30, lines: [line], fx })
const po = (page: Page, supplierId: string, more: object = {}) => send(page, 'POST', '/purchase-orders', { supplierId, wh: 'WH-DXB-MAIN', date: today(), draft: true, lines: [{ sku: 'LED-12', qty: '4', unitPrice: '10' }], fx: { currency: 'USD', rate: '3.7' }, ...more })
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const [currency, rate] of [['EUR', '4'], ['USD', '3.6725']]) await send(page, 'PUT', '/fx-rates', { currency, date: today(), rate })
  eur = await send(page, 'POST', '/customers', { name: `Elbe Lighting ${T}`, currency: 'EUR', allowedCurrencies: ['USD', 'AED'], vatTreatment: 'zero', country: 'DE', creditDays: 30 })
  aedSup = await send(page, 'POST', '/suppliers', { name: `Creek Supplies ${T}`, currency: 'AED', allowedCurrencies: ['USD'] })
  eurSup = await send(page, 'POST', '/suppliers', { name: `Main Supplies ${T}`, currency: 'EUR', allowedCurrencies: ['USD', 'AED'] })
  svc = await send(page, 'POST', '/items', { name: `Site survey ${T}`, uom: 'PCS', kind: 'service', salePrice: '250' })
  non = await send(page, 'POST', '/items', { name: `Cable ties ${T}`, uom: 'PCS', kind: 'nonstock', salePrice: '5' })
  await page.close()
})

test('sales: a draft order opens in its own currency and rate, and keeps them when its lines are changed', async ({ page }) => {
  await signIn(page, 'aisha')
  const so = await order(page)
  await open(page, 'sales/orders', so.docNo); await page.getByTestId('so-amend').click()
  await expect(page.getByTestId('so-currency')).toHaveValue('EUR'); await expect(page.getByTestId('so-rate')).toHaveValue('4.05')
  await page.getByTestId('qty-LED-12').fill('4'); await page.getByTestId('so-lpo').fill('LPO-9')
  // a service and a non-stock item are added on the form, their prices typed in EUR
  for (const [i, price] of [[svc, '250'], [non, '15']] as const) { await page.getByTestId('line-add-item').first().selectOption(i.sku); await page.getByTestId(`amt-${i.sku}`).fill(price) }
  await shot(page, '01-sales-draft-order-edit'); await page.getByTestId('so-amend-save').click(); await okToast(page, 'still a draft')
  const now = await get(page, `/sales-orders/${so.id}`); expect(money(now)).toEqual(['EUR', 4.05, 1473.25]); expect(now.status).toBe('draft'); expect(now.customerRef).toBe('LPO-9')
  await expect(page.getByTestId('fx-line').last()).toContainText('EUR'); await shot(page, '02-sales-draft-order-saved')
})

test('sales: on a draft the currency can still be changed, to AED too; without a rate it is not saved', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await order(page)
  await open(page, 'sales/orders', so.docNo); await page.getByTestId('so-amend').click()
  await page.getByTestId('so-currency').selectOption('USD'); await expect(page.getByTestId('so-rate')).toHaveValue('3.6725')
  await page.getByTestId('so-rate').fill(''); await page.getByTestId('so-amend-save').click()
  await expect(page.locator('.toast').last()).toContainText('Exchange rate'); await shot(page, '03-sales-no-rate-refused')
  expect(money(await get(page, `/sales-orders/${so.id}`))).toEqual(['EUR', 4.05, 200])
  await page.getByTestId('so-rate').fill('3.68'); await page.getByTestId('so-amend-save').click(); await okToast(page, 'still a draft')
  expect(money(await get(page, `/sales-orders/${so.id}`))).toEqual(['USD', 3.68, 200])
  await page.getByTestId('so-amend').click(); await expect(page.getByTestId('so-currency')).toHaveValue('USD'); await page.getByTestId('so-currency').selectOption('AED')
  await page.getByTestId('so-amend-save').click(); await expect.poll(async () => money(await get(page, `/sales-orders/${so.id}`))).toEqual(['AED', 1, 200])
  // and an AED order of a customer billed in EUR opens in AED again
  await page.getByTestId('so-amend').click(); await expect(page.getByTestId('so-currency')).toHaveValue('AED'); await shot(page, '04-sales-aed-order-of-eur-customer')
})

test('sales: a confirmed order shows the currency it keeps, then goes on in it', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await order(page); await send(page, 'POST', `/sales-orders/${so.id}/confirm`, {})
  await open(page, 'sales/orders', so.docNo); await page.getByTestId('so-amend').click()
  await expect(page.getByTestId('so-currency-kept')).toHaveText('EUR 4.05 · rate kept from the order'); await expect(page.getByTestId('so-currency')).toHaveCount(0)
  await page.getByTestId('qty-LED-12').fill('3'); await shot(page, '05-sales-confirmed-order-edit'); await page.getByTestId('so-amend-save').click(); await okToast(page, 'changed')
  expect(money(await get(page, `/sales-orders/${so.id}`))).toEqual(['EUR', 4.05, 300])
})

test('owner: a draft order of the Dubai branch, changed, submitted, delivered and invoiced in part, all in EUR', async ({ page }) => {
  await signIn(page, 'layla'); const so = await order(page, { wh: 'WH-DXB-MAIN' })
  await open(page, 'sales/orders', so.docNo); await page.getByTestId('so-amend').click(); await page.getByTestId('qty-LED-12').fill('5')
  await page.getByTestId('so-amend-save').click(); await okToast(page, 'still a draft')
  await send(page, 'POST', `/sales-orders/${so.id}/confirm`, {}); await send(page, 'POST', `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: '2' }] })
  const inv = await send(page, 'POST', `/sales-orders/${so.id}/invoice`, { lines: [{ lineNo: 1, qty: '2' }] })
  expect(money(await get(page, `/sales-invoices/${inv.id}`))).toEqual(['EUR', 4.05, 200])
  await open(page, 'sales/orders', so.docNo); await expect(page.getByTestId('fx-line').last()).toContainText('4.05')
  await expect(page.getByTestId('so-amend')).toHaveCount(0); await shot(page, '06-owner-order-part-delivered')
})

test('sales: an order from a quotation shows the quotation\'s currency; a quotation in AED stays in AED when changed', async ({ page }) => {
  await signIn(page, 'aisha'); const q = await quote(page, { currency: 'USD', rate: '3.7' })
  await open(page, 'sales/quotations', q.docNo); await page.getByTestId('quote-accept').click()
  if (await page.getByTestId('quote-accept-popup').count()) await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId('so-currency-kept')).toHaveText('USD 3.7 · rate kept from the quotation'); await shot(page, '07-sales-order-from-quotation')
  await page.getByTestId('so-save').click(); await okToast(page, 'saved as a draft')
  const no = /SO-[\w-]+/.exec(await page.locator('.toast').last().innerText())![0], so = ((await get(page, '/sales-orders')) as Row[]).find(x => x.docNo === no)!
  expect(money(await get(page, `/sales-orders/${so.id}`))).toEqual(['USD', 3.7, 200])
  const a = await quote(page, { currency: 'AED', rate: '1' })
  await open(page, 'sales/quotations', a.docNo); await page.getByTestId('quote-edit').click(); await expect(page.getByTestId('qn-currency')).toHaveValue('AED')
  await page.getByTestId('qty-LED-12').fill('6'); await shot(page, '08-sales-aed-quotation-edit'); await page.getByTestId('qn-save-changes').click()
  await expect.poll(async () => money(await get(page, `/quotations/${a.id}`))).toEqual(['AED', 1, 600])
})

test('owner: a purchase order opens in its own currency and keeps it: draft, issued, and after goods came in', async ({ page }) => {
  await signIn(page, 'layla'); const d = await po(page, aedSup.id)
  const edit = async (name: string) => { await open(page, 'procurement/orders', d.docNo); await page.getByTestId('po-amend').click(); await expect(page.getByTestId('po-amend-note')).toBeVisible(); await shot(page, name) }
  const save = async (qty: string) => { await page.getByTestId('qty-LED-12').fill(qty); await page.getByTestId('po-amend-save').click(); const go = page.getByTestId('buy-confirm-issue'); await page.waitForTimeout(600); if (await go.count()) await go.click(); await okToast(page, 'changed'); const o = await get(page, `/purchase-orders/${d.id}`); expect([o.currency, Number(o.fxRate), Number(o.lines[0].qty)]).toEqual(['USD', 3.7, Number(qty)]) }
  await edit('09-owner-draft-purchase-order-edit'); await expect(page.getByTestId('po-currency')).toHaveValue('USD'); await expect(page.getByTestId('po-rate')).toHaveValue('3.7'); await save('5')
  await send(page, 'POST', `/purchase-orders/${d.id}/confirm`, {})
  await edit('10-owner-issued-purchase-order-edit'); await expect(page.getByTestId('po-currency')).toHaveValue('USD'); await save('6')
  await send(page, 'POST', `/purchase-orders/${d.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '2' }] })
  await edit('11-owner-part-received-purchase-order-edit'); await expect(page.getByTestId('po-currency-kept')).toContainText('USD'); await save('7')
  // an AED order to a supplier who bills in EUR opens in AED; a new order still starts in the supplier's currency
  const a = await po(page, eurSup.id, { fx: { currency: 'AED', rate: '1' } }); await open(page, 'procurement/orders', a.docNo); await page.getByTestId('po-amend').click()
  await expect(page.getByTestId('po-currency')).toHaveValue('AED')
})

test('the storekeeper is not offered the change; the form fits a phone', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await order(page)
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto(`/#/sales/orders`); await page.reload(); await page.getByText(so.docNo).first().click(); await page.getByTestId('so-amend').click()
  await expect(page.getByTestId('so-rate')).toHaveValue('4.05'); await shot(page, '12-phone-draft-order', page.getByTestId('so-currency'))
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await signIn(page, 'yousuf'); expect([403, 404]).toContain((await page.request.put(`/api/sales-orders/${so.id}`, { data: { customerId: eur.id, wh: 'WH-AUH-MUS', date: today(), lines: [line], version: so.version } })).status())
})
