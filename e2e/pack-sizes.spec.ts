import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

const newCompound = async (page: Page, first: string, factor: string, second: string) => {
  await page.getByTestId('cu-new').click()
  await page.getByTestId('cu-first').selectOption(first)
  await page.getByTestId('cu-factor').fill(factor)
  await page.getByTestId('cu-second').selectOption(second)
}

test('units: BOX of 10 PCS and BOX of 24 PCS can both exist; only the same three values twice is refused; an item picks its box size', async ({ page }, info) => {
  await page.goto('/#/inventory/units')
  await expect(page.getByRole('heading', { name: 'Units of Measure', level: 1 })).toBeVisible()
  // the first box size
  await newCompound(page, 'BOX', '10', 'PCS')
  await expect(page.getByTestId('cu-existing')).toHaveCount(0)
  await page.getByTestId('unit-save').click()
  await expect(page.getByTestId('cu-list')).toContainText('BOX of 10 PCS')
  // a second size for the same pair is allowed, and the form says which sizes exist
  await newCompound(page, 'BOX', '24', 'PCS')
  await expect(page.getByTestId('cu-existing')).toContainText('BOX of 10 PCS')
  await expect(page.getByTestId('cu-preview')).toContainText('BOX of 24 PCS')
  await shot(page, `240-box-second-size-${info.project.name}`)
  await page.getByTestId('unit-save').click()
  await expect(page.getByTestId('cu-list')).toContainText('BOX of 24 PCS')
  await expect(page.getByTestId('cu-list')).toContainText('BOX of 10 PCS')
  // all three values the same: refused, and the drawer stays open
  await newCompound(page, 'BOX', '10', 'PCS')
  await page.getByTestId('unit-save').click()
  await expect(page.locator('.toast').last()).toContainText('BOX of 10 PCS already exists.')
  await expect(page.getByRole('dialog', { name: 'New unit' })).toBeVisible()
  await shot(page, `241-box-duplicate-refused-${info.project.name}`)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('cu-list').getByText('BOX of 10 PCS', { exact: true })).toHaveCount(1)

  // a new item counted in PCS: BOX fills the first size and offers the others
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').selectOption({ label: '+ New item…' })
  const itf = page.getByRole('dialog', { name: 'New item' })
  await itf.getByLabel('SKU').fill('CBL-TIE-24')
  await itf.getByLabel('Item name').fill('Cable tie 200 mm, black')
  // "+ New" opens the small popup with the required fields; More details opens the whole item form with what was typed
  await expect(page.getByTestId('quick-item')).toBeVisible()
  await page.getByTestId('quick-more').click()
  await expect(itf.getByLabel('SKU')).toHaveValue('CBL-TIE-24')
  await itf.getByLabel('List price (AED)').fill('0.5')
  await page.getByTestId('iu-add').click()
  await expect(page.getByTestId('iu-uom-0').locator('option', { hasText: 'BOX · Box' })).toContainText('10 or 24 PCS')
  await page.getByTestId('iu-uom-0').selectOption('BOX')
  await expect(page.getByTestId('iu-factor-0')).toHaveValue('10')
  await expect(page.getByTestId('iu-sizes-0')).toBeVisible()
  await page.getByTestId('iu-size-0-24').click()
  await expect(page.getByTestId('iu-factor-0')).toHaveValue('24')
  await page.getByTestId('item-sell-uom').selectOption('BOX')
  await shot(page, `242-item-box-size-${info.project.name}`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  // the order line sells it by the 24-piece box
  await expect(page.getByRole('dialog').locator('.line-table')).toContainText('CBL-TIE-24')
  await expect(page.getByTestId('uom-CBL-TIE-24')).toHaveValue('BOX')
  await expect(page.getByTestId('uom-eq-CBL-TIE-24')).toHaveText('= 24 PCS')
  await expect(page.getByTestId('amt-CBL-TIE-24')).toHaveValue('12')
  await page.getByTestId('qty-CBL-TIE-24').fill('5')
  await expect(page.getByTestId('uom-eq-CBL-TIE-24')).toHaveText('= 120 PCS')
  await shot(page, `243-order-box-of-24-${info.project.name}`)
  await page.getByTestId('so-save').click()
  await expect(page.getByRole('dialog').locator('.qty-shown').first()).toContainText('5 BOX')
  await expect(page.getByRole('dialog').locator('.qty-shown').first()).toContainText('120 PCS')

  // an item with a single size still fills it with no choice to make
  await page.goto('/#/inventory/units')
  await page.getByTestId('unit-items').getByRole('row', { name: /LED-12/ }).click()
  await expect(page.getByTestId('item-units-table')).toContainText('BOX')
})
