import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
// BR-48/49: a line's flags keep one row; those that do not fit wait behind "+N", which lays them all out when tapped
const openFlags = async (page: Page, sku: string, flag: string) => {
  if (await page.getByTestId(flag).evaluate(e => getComputedStyle(e.closest('.lflag-wrap') ?? e).visibility !== 'hidden').catch(() => false)) return
  const m = page.getByTestId(`line-flags-${sku}-more`); if (await m.isVisible().catch(() => false) && (await m.getAttribute('aria-expanded')) !== 'true') await m.click()
}

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('industry-pick'), async () => { await page.getByTestId('industry-continue').click() })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})
const as = async (page: Page, role: string) => { await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const ago = (n: number) => { const t = new Date(); t.setDate(t.getDate() - n); return t.toISOString().slice(0, 10) }
const pickCust = async (page: Page, name: string) => { const sel = page.getByTestId('so-customer'); await sel.selectOption((await sel.locator('option', { hasText: name }).first().getAttribute('value'))!) }
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }

async function invoice(page: Page, customer: string, date?: string) {
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await pickCust(page, customer)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  if (date) await page.getByTestId('inv-date').fill(date)
  await addItem(page, 'LED-12')
}

test('customer rating: a slow payer is rated D; the salesman is warned, Refuse stops sales, Finance rights sell with a reason', async ({ page }, info) => {
  // a customer set up in Masters with cash terms (BRD BR-07: not from the invoice dropdown), and two invoices two months old never paid
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const q = page.locator('.drawer').last()
  await q.getByLabel('Company name').fill('Slow Payer Trading LLC')
  await q.getByLabel('Credit terms (days)').fill('0')
  await q.getByLabel(/Freeze after/).fill('120') // 26 Dec: a customer this late is frozen otherwise, and this test is about the rating
  await q.getByRole('button', { name: 'Save', exact: true }).click()
  await closeAll(page)
  for (const n of [66, 64]) { await invoice(page, 'Slow Payer Trading LLC', ago(n)); await page.getByTestId('inv-save').click(); await expect(page.getByRole('dialog').locator('h2').first()).toContainText('INV-'); await closeAll(page) }
  // warn (the default): the order shows the grade and why, and still goes through
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await pickCust(page, 'Slow Payer Trading LLC')
  await expect(page.getByTestId('grade-chip')).toContainText('Rated D')
  await expect(page.getByTestId('so-risk')).toContainText('High-risk customer')
  await expect(page.getByTestId('so-risk')).toContainText('overdue')
  await expect(page.getByTestId('so-risk-reason')).toHaveCount(0)
  await shot(page, `310-risk-warning-${info.project.name}`)
  await closeAll(page)
  // the customer's own record explains the score
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Slow Payer Trading/ }).first().click()
  await expect(page.locator('.drawer').last().getByTestId('party-rating')).toContainText('overdue')
  await shot(page, `310b-customer-rating-${info.project.name}`)
  await closeAll(page)
  // Refuse D: the sales role cannot sell on credit to them
  await page.goto('/#/settings/controls')
  await page.getByTestId('ctl-customerRisk-block').click()
  await expect(page.getByTestId('ctl-customerRisk-block')).toHaveClass(/on/)
  await as(page, 'sales')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await pickCust(page, 'Slow Payer Trading LLC')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('so-risk')).toContainText('Only Finance can sell')
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText('Only Finance')
  await shot(page, `311-risk-refused-sales-${info.project.name}`)
  await closeAll(page)
  // a user with Finance rights (here the owner; the finance role does not raise sales orders) gives a reason and the order goes through
  await as(page, 'owner')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await pickCust(page, 'Slow Payer Trading LLC')
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText('Give a reason')
  await page.getByTestId('so-risk-reason').fill('Advance cheque received')
  await shot(page, `312-risk-override-finance-${info.project.name}`)
  await page.getByTestId('so-save').click()
  await expect(page.getByRole('dialog').locator('h2').first()).toContainText('SO-')
})

test('customer record: rating breakdown; linked as also a supplier, one balance, contra set-off by Finance', async ({ page }, info) => {
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Palm Grove Property Maintenance/ }).first().click()
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('party-rating')).toContainText('Score')
  await expect(dr.getByTestId('grade-chip').first()).toContainText('Rated')
  // BRD BR-05: the customer profile no longer offers the link; it is made from the supplier with open bills
  await expect(dr.getByTestId('cp-link')).toHaveCount(0)
  await closeAll(page)
  await page.goto('/#/masters/suppliers')
  await page.getByRole('row', { name: /Lumenbay Accessories FZCO/ }).first().click()
  await page.locator('.drawer').last().getByTestId('cp-link').click()
  const pg = await page.getByTestId('cp-link-to').locator('option', { hasText: 'Palm Grove Property Maintenance' }).first().getAttribute('value')
  await page.getByTestId('cp-link-to').selectOption(pg!)
  await page.getByTestId('cp-link-save').click()
  await closeAll(page)
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Palm Grove Property Maintenance/ }).first().click()
  await expect(dr.getByTestId('cp-balance')).toContainText('We owe them')
  await expect(dr.getByTestId('cp-net')).toContainText('They owe us')
  // the most that can be set off is the smaller side
  const most = (await dr.getByTestId('cp-contra').innerText()).match(/([\d,]+\.\d\d)/)![1]
  await shot(page, `313-combined-balance-${info.project.name}`)
  await dr.getByTestId('cp-contra').click()
  await expect(page.getByTestId('cp-contra-amount')).toHaveValue(String(Number(most.replace(/,/g, ''))))
  await page.getByTestId('cp-contra-save').click()
  await expect(page.locator('.toast').last()).toContainText('Contra CTR-0001 posted')
  await expect(dr.getByTestId('cp-contras')).toContainText('CTR-0001')
  // nothing left to set off, and the link stays while a contra exists
  await expect(dr.getByTestId('cp-contra')).toHaveCount(0)
  await expect(dr.getByTestId('cp-unlink')).toHaveCount(0)
  await shot(page, `314-contra-posted-${info.project.name}`)
  // the supplier side shows the same link
  await dr.getByTestId('cp-open').click()
  await expect(page.locator('.drawer').last().getByTestId('cp-balance')).toContainText('Palm Grove')
  await closeAll(page)
  // the sales role sees the balance but cannot set off
  await as(page, 'sales')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Palm Grove Property Maintenance/ }).first().click()
  await expect(page.locator('.drawer').last().getByTestId('cp-balance')).toBeVisible()
  await expect(page.locator('.drawer').last().getByTestId('cp-contra')).toHaveCount(0)
})

test('buying and selling help: best supplier on a PO line, price history on an order line', async ({ page }, info) => {
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const po = page.locator('.drawer').last()
  await po.getByRole('combobox').first().selectOption({ label: 'Coralline Cable Industries FZE' })
  await addItem(page, 'LED-12')
  await expect(page.getByTestId('sup-pick-LED-12')).toContainText('Brightway')
  // BRD v1.2 BR-49: the best supplier is a compact flag on the line; a click pins its detail with Use this supplier
  await openFlags(page, 'LED-12', 'sup-flag-LED-12')
  await page.getByTestId('sup-flag-LED-12').click()
  await expect(page.getByTestId('sup-pick-LED-12')).toBeVisible()
  await shot(page, `315-best-supplier-${info.project.name}`)
  await page.getByTestId('sup-use-LED-12').click()
  await expect(po.getByRole('combobox').first().locator('option:checked')).toContainText('Brightway')
  await expect(page.getByTestId('sup-pick-LED-12')).toContainText('Best supplier for this item')
  await closeAll(page)
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom136 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  if (shipFrom136) await page.getByTestId('so-wh').selectOption(shipFrom136)
  await addItem(page, 'LED-12')
  await page.getByTestId('price-hist-LED-12').click()
  // BRD v1.2 BR-52/53: price history is a side panel: this customer first, then all customers, then purchase prices
  await expect(page.getByTestId('price-hist')).toBeVisible()
  await page.getByTestId('ph-scope-all').click()
  await expect(page.getByTestId('ph-rows')).toBeVisible()
  await page.getByTestId('ph-side-purchase').click()
  await expect(page.getByTestId('ph-rows')).toBeVisible()
  await shot(page, `316-price-history-${info.project.name}`)
  await page.getByTestId('price-hist-close').click()
  await expect(page.getByTestId('price-hist')).toHaveCount(0)
})

test('opening stock: type the total, Enter splits it across stores; the warehouse role sees no opening stock', async ({ page }, info) => {
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByPlaceholder('e.g. LED-24').fill('SPLIT-1')
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill('Split Test Lamp')
  await dr.locator('.field', { hasText: 'Standard cost' }).locator('input').first().fill('10')
  await dr.getByTestId('item-os-total').fill('100')
  await dr.getByTestId('item-os-total').press('Enter')
  const sp = page.getByTestId('os-split')
  await expect(sp).toBeVisible()
  const inputs = sp.locator('input')
  await inputs.nth(0).fill('60')
  await expect(page.getByTestId('os-split-left')).toContainText('40')
  await inputs.nth(0).press('Enter')
  await expect(inputs.nth(1)).toBeFocused()
  await inputs.nth(1).fill('40')
  await expect(page.getByTestId('os-split-left')).toContainText('All allocated')
  await shot(page, `317-opening-split-${info.project.name}`)
  await inputs.nth(1).press('Enter')
  await expect(sp).toHaveCount(0)
  await expect(dr.getByTestId('item-os-qty-0')).toHaveValue('60')
  await expect(dr.getByTestId('item-os-qty-1')).toHaveValue('40')
  await dr.getByTestId('item-os-rate-0').fill('10'); await dr.getByTestId('item-os-rate-1').fill('10') // typed for each store (UAT 8 Dec)
  await dr.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText('Opening stock of 100 PCS posted')
})
