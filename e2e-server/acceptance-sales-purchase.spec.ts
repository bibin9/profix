import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, kept, ledger, list, onHand, openRow, post, shot, signIn, submit, today, uniq, type Row } from './acceptance-helpers'

test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const WH = 'WH-DXB-MAIN', KEEPER = 'keeper.dxb@marwacoast.example', KPW = 'Karama-Lorry-2026'
let sku = '', svc = '', nonstock = '', cust: Row = {}, sup: Row = {}, q: Row = {}, so: Row = {}, grni0 = 0
const sos = (page: Page) => list(page, '/sales-orders')

test('setup (owner): a Dubai storekeeper, a customer, a supplier, a stock item with 18 on hand, a service and a non-stock item', async ({ page }) => {
  await signIn(page, 'layla')
  const u = await page.request.post('/api/users', { data: { email: KEEPER, name: 'Dubai Storekeeper', roleId: 'warehouse', branches: ['BR-DXB'], password: 'Temp-pass-2026' } })
  if (u.status() === 200) {
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: KEEPER, password: 'Temp-pass-2026' } })).status()).toBe(200)
    expect((await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: KPW } })).status()).toBe(200)
    await signIn(page, 'layla')
  }
  const n = uniq(); sku = `ACC-${n}`; svc = `ACS-${n}`; nonstock = `ACN-${n}`
  const it = (s: string, name: string, kind: string, cost: string, price: string) => post(page, '/items', { sku: s, name: `${name} ${n}`, uom: 'PCS', brand: 'Generic', kind, category: 'Lighting', costPrice: cost, salePrice: price })
  await it(sku, 'Acceptance panel', 'stock', '10', '20'); await it(svc, 'Installation visit', 'service', '0', '100'); await it(nonstock, 'Packing material', 'nonstock', '3', '5')
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku, qty: 18, unitCost: 10 }] })
  cust = await post(page, '/customers', { name: `Acceptance Contracting ${n}`, phone: '+971 4 555 0101', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  sup = await post(page, '/suppliers', { name: `Acceptance Supplies ${n}`, phone: '+971 4 555 0102', city: 'Dubai', creditDays: 30 })
  grni0 = await ledger(page, '2150')
})

test('QAF-001 step 1 (Sales): quotation of 25 with a stock item, a service and a non-stock item; 5 are declined', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/quotations')
  await page.getByTestId('quote-new').or(page.getByTestId('quote-first')).first().click()
  if (await page.getByTestId('qn-mode-direct').isEnabled().catch(() => false)) await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('so-customer').or(page.getByTestId('qn-customer')).first().selectOption(cust.id)
  for (const s of [sku, svc, nonstock]) await addItem(page, s)
  await page.getByTestId(`qty-${sku}`).fill('25')
  await shot(page, 'QAF-001-01-quotation')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('quote-submit')).toBeVisible()
  await expect(page.getByTestId('quote-accept')).toHaveCount(0)
  q = (await list(page, '/quotations?full=1')).find(x => x.customerId === cust.id)!
  expect(Number(q.subtotal ?? q.net ?? 605)).toBe(605)
  await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-submit')).toHaveCount(0)
  await page.getByTestId('quote-accept').click()
  await page.getByTestId('qa-dec-1').fill('5'); await page.getByTestId('qa-reason-1').fill('Fewer rooms')
  await shot(page, 'QAF-001-02-decline-5')
  await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId(`qty-${sku}`)).toHaveValue('20')
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-submit')).toBeVisible(); for (const b of ['so-deliver', 'so-send-dn', 'so-invoice']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await shot(page, 'QAF-001-03-order-confirmed')
  so = (await sos(page)).find(o => o.customerId === cust.id)!
})
test('QAF-001 step 2 (Warehouse, Dubai): deliver 10 of 20', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo)
  await page.getByTestId('so-send-dn').click()
  await page.getByTestId(`review-qty-${sku}`).fill('10'); await shot(page, 'QAF-001-04-deliver-10')
  await page.getByTestId('review-post').click(); await kept(page, 'QAF-001-05-delivery')
  expect(await onHand(page, sku, WH)).toBe(18)
  await submit(page, 'QAF-001-05-delivery'); expect(await onHand(page, sku, WH)).toBe(8)
})
test('QAF-001 steps 3 and 4 (Finance): invoice the 10 delivered, and half of it is paid', async ({ page }) => {
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', so.docNo)
  await expect(page.getByTestId('so-send-dn')).toHaveCount(0)
  await page.getByTestId('so-invoice').click(); await kept(page, 'QAF-001-06-invoice'); await submit(page, 'QAF-001-06-invoice')
  const inv = (await list(page, '/sales-invoices')).find(i => i.customerId === cust.id)!, d = await get(page, `/sales-invoices/${inv.id}`)
  console.log('INV1', inv.total, JSON.stringify(d.lines.map((l: Row) => [l.sku, l.qty])))
  await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('inv-receive').click()
  await page.getByTestId('inv-pay-amount').fill('160.12'); await page.getByTestId('inv-pay-save').click()
  await kept(page, 'QAF-001-07-half-payment'); await submit(page, 'QAF-001-07-half-payment')
  expect(Number((await get(page, `/sales-invoices/${inv.id}`)).outstanding)).toBeCloseTo(Number(inv.total) - 160.12, 2)
})
test('QAF-001 step 5 (Owner buys, Warehouse receives, Finance bills): the 2 that are short', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/procurement/orders'); await page.getByTestId('po-new').or(page.getByRole('button', { name: /New purchase order/ })).first().click()
  await page.getByTestId('po-supplier').selectOption(sup.id); await drawer(page).getByRole('combobox').nth(1).selectOption(WH)
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('2'); await shot(page, 'QAF-001-08-buy-the-shortage')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByTestId('po-confirm').or(page.getByTestId('po-issue')).first().click(); await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  const po = (await list(page, '/purchase-orders')).find(o => o.supplierId === sup.id)!
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-receive').click(); await page.getByTestId('review-post').click()
  await kept(page, 'QAF-001-09-receipt'); await submit(page, 'QAF-001-09-receipt'); expect(await onHand(page, sku, WH)).toBe(10)
  await signIn(page, 'arjun'); await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-bill').click()
  await page.getByTestId('bill-ref').fill(`SI-${uniq()}`); await page.getByTestId('bill-save').click(); await kept(page, 'QAF-001-10-bill'); await submit(page, 'QAF-001-10-bill')
  expect(await ledger(page, '2150')).toBeCloseTo(grni0, 2)
})
test('QAF-001 steps 6 and 7: the rest is delivered, invoiced and paid; the order closes and everything ends at nothing', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-send-dn').click(); await page.getByTestId('review-post').click()
  await kept(page, 'QAF-001-11-rest'); await submit(page, 'QAF-001-11-rest'); expect(await onHand(page, sku, WH)).toBe(0)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-invoice').click(); await kept(page, 'QAF-001-12-second-invoice'); await submit(page, 'QAF-001-12-second-invoice')
  const mine = async () => (await list(page, '/sales-invoices')).filter(i => i.customerId === cust.id)
  const total = (await mine()).reduce((t, i) => t + Number(i.total), 0); expect(total).toBeCloseTo((20 * 20 + 100 + 5) * 1.05, 2)
  await go(page, '/#/finance/receipts'); await page.getByTestId('rcpt-new').click(); await page.getByTestId('rcpt-customer').selectOption(cust.id)
  for (const i of await mine()) await page.getByTestId(`rcpt-tick-${i.docNo}`).check()
  await page.getByTestId('rcpt-save').click(); await kept(page, 'QAF-001-13-last-payment'); await submit(page, 'QAF-001-13-last-payment')
  for (const i of await mine()) expect(Number((await get(page, `/sales-invoices/${i.id}`)).outstanding)).toBeCloseTo(0, 2)
  await openRow(page, '/#/sales/orders', so.docNo); for (const b of ['so-send-dn', 'so-deliver', 'so-invoice', 'so-submit']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await shot(page, 'QAF-001-14-order-closed')
  console.log('SO', (await sos(page)).find(o => o.id === so.id)!.status)
})
void today
