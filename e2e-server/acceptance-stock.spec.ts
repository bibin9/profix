import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, kept, ledger, list, onHand, openRow, post, shot, signIn, submit, toast, uniq, type Row } from './acceptance-helpers'

/* Acceptance (25 Dec), stock: a direct sale raised by Sales and delivered by Warehouse, a transfer from Dubai to Sharjah
   received in two parts, a stock count that finds two short, and a breakage written off. The Dubai storekeeper is made by
   acceptance-sales-purchase; Yousuf keeps Sharjah only. */
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const DXB = 'WH-DXB-MAIN', SHJ = 'WH-SHJ', KEEPER = 'keeper.dxb@marwacoast.example', KPW = 'Karama-Lorry-2026'
const n = uniq(), sku = `AST-${n}`
let cust: Row
const invoice = async (page: Page) => (await list(page, '/sales-invoices')).find(i => i.customerId === cust.id)!

test('setup (Owner): a customer and an item with 40 in Dubai at 10.00', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku, name: `Acceptance stock breaker ${n}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20' })
  cust = await post(page, '/customers', { name: `Creek Fit-Out ${n}`, phone: '+971 4 555 0113', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  await post(page, '/adjustments', { wh: DXB, reason: 'found', lines: [{ sku, qty: 40, unitCost: 10 }] })
  expect(await onHand(page, sku, DXB)).toBe(40)
})

test('QAF-011, 026 and 027 direct sale: Sales invoices, Warehouse delivers, Finance takes the payment', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/invoices')
  await expect(page.getByText('else when Warehouse delivers them')).toBeVisible()
  await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').selectOption(cust.id); await page.getByTestId('so-wh').selectOption(DXB)
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('5'); await shot(page, 'QAF-026-01-direct-invoice')
  await page.getByTestId('inv-save').click(); await kept(page, 'QAF-026-02-invoice'); await submit(page, 'QAF-026-02-invoice')
  const inv = await invoice(page); expect(Number(inv.total)).toBeCloseTo(105, 2)
  // Sales may not move goods: nothing left the shelf, and the button to deliver is not theirs
  expect(await onHand(page, sku, DXB)).toBe(40)
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('inv-deliver')).toHaveCount(0)
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/invoices', inv.docNo)
  await expect(page.getByTestId('inv-receive')).toHaveCount(0)
  await page.getByTestId('inv-deliver').click(); await kept(page, 'QAF-026-03-delivery'); await submit(page, 'QAF-026-03-delivery')
  expect(await onHand(page, sku, DXB)).toBe(35)
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('inv-deliver')).toHaveCount(0)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('inv-deliver')).toHaveCount(0)
  await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-save').click(); await kept(page, 'QAF-027-04-payment'); await submit(page, 'QAF-027-04-payment')
  expect(Number((await get(page, `/sales-invoices/${inv.id}`)).outstanding)).toBeCloseTo(0, 2)
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('inv-receive')).toHaveCount(0); await shot(page, 'QAF-027-05-paid')
})

test('QAF-047 to 049 transfer: Dubai sends 10, Sharjah receives 6 and then 4', async ({ page }) => {
  await signIn(page, 'arjun'); const stock0 = await ledger(page, '1300')
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/transfers'); await page.getByTestId('new-transfer').click()
  await page.getByTestId('transfer-from').selectOption(DXB); await page.getByTestId('transfer-to').selectOption(SHJ)
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('10'); await page.getByTestId('transfer-save-draft').click()
  await expect(page.getByTestId('transfer-dispatch')).toBeVisible(); expect(await onHand(page, sku, DXB)).toBe(35); await shot(page, 'QAF-047-01-transfer-draft')
  await page.getByTestId('transfer-dispatch').click(); await expect(toast(page)).toContainText(/dispatched/)
  await expect(page.getByTestId('transfer-dispatch')).toHaveCount(0); await expect(page.getByTestId('transfer-receive')).toHaveCount(0) // Dubai cannot receive for Sharjah
  expect(await onHand(page, sku, DXB)).toBe(25); await shot(page, 'QAF-048-02-dispatched')
  const no = /TRF-\S+/.exec(await drawer(page).innerText())![0]
  await signIn(page, 'yousuf')
  for (const [i, q] of ['6', '4'].entries()) {
    await openRow(page, '/#/inventory/transfers', no); await page.getByTestId(`receive-${sku}`).fill(q); await page.getByTestId('transfer-receive').click()
    await expect(toast(page)).toContainText(/Received at Sharjah/); await shot(page, `QAF-049-0${i + 3}-received-${q}`)
    expect(await onHand(page, sku, SHJ)).toBe(i ? 10 : 6)
  }
  await expect(page.getByTestId('transfer-receive')).toHaveCount(0)
  // moving goods between our own branches does not change what stock is worth
  await signIn(page, 'arjun'); expect(await ledger(page, '1300')).toBeCloseTo(stock0, 2)
})

test('QAF-052 stock count: Dubai counts 23 of 25, and two are written down', async ({ page }) => {
  await signIn(page, 'arjun'); const stock0 = await ledger(page, '1300')
  await signIn(page, KEEPER, KPW); await go(page, '/#/inventory/count')
  await page.getByTestId('count-wh').selectOption(DXB)
  const find = page.getByPlaceholder(/Search|Filter|Scan/).last(); await find.fill(sku)
  await page.getByTestId(`count-${sku}`).fill('23'); await shot(page, 'QAF-052-01-count')
  await page.getByTestId('count-post').click(); await kept(page, 'QAF-052-02-count'); expect(await onHand(page, sku, DXB)).toBe(25)
  await submit(page, 'QAF-052-02-count'); expect(await onHand(page, sku, DXB)).toBe(23)
  await signIn(page, 'arjun'); expect(await ledger(page, '1300')).toBeCloseTo(stock0 - 20, 2)
})

test('QAF-152 damage: Sharjah writes off one broken piece; Sales and Finance have no such button', async ({ page }) => {
  for (const who of ['aisha', 'arjun']) { await signIn(page, who); await go(page, '/#/inventory/damage'); await expect(page.getByTestId('dmg-new'), who).toHaveCount(0) }
  const stock0 = await ledger(page, '1300')
  await signIn(page, 'yousuf'); await go(page, '/#/inventory/damage'); await page.getByTestId('dmg-new').click()
  await page.getByTestId('ste-wh').selectOption(SHJ); await page.getByTestId('ste-damage-type').selectOption({ index: 1 }); await page.getByTestId('ste-reason').fill('Carton dropped from the rack')
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('1'); await shot(page, 'QAF-152-01-damage')
  await page.getByTestId('ste-save').click(); await kept(page, 'QAF-152-02-damage'); await submit(page, 'QAF-152-02-damage')
  expect(await onHand(page, sku, SHJ)).toBe(9)
  await signIn(page, 'arjun'); expect(await ledger(page, '1300')).toBeCloseTo(stock0 - 10, 2)
})
