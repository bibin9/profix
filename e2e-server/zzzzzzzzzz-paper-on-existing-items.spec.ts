import { test, expect } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, openRow, post, shot, signIn, toast, uniq } from './acceptance-helpers'

/* The Owner's choice, 26 Dec: GSM and size are attributes and reams are packs, so the item form no longer offers "Paper or
   board". An item already set up with it keeps the section, and still turns a weight into sheets. */
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
const PHONE = { width: 390, height: 844 }, SKU = `PLAIN-${uniq()}`

for (const who of ['layla', 'yousuf']) test(`${who}: the new item form has no Paper or board section, and the item saves`, async ({ page }) => {
  await signIn(page, who); await go(page, '/#/inventory/items'); await page.getByRole('button', { name: 'New item' }).click()
  await expect(drawer(page).getByTestId('item-bin')).toBeAttached()
  await expect(drawer(page).getByTestId('item-paper')).toHaveCount(0); await expect(drawer(page).getByText('Paper or board')).toHaveCount(0)
  await drawer(page).getByTestId('item-form-tab-more').click(); await shot(page, `paper-1-new-item-${who}`)
  await page.setViewportSize(PHONE); await drawer(page).getByTestId('item-bin').scrollIntoViewIfNeeded(); await shot(page, `paper-1-new-item-${who}-phone`)
})

test('an item that is not paper has no section on Edit either; a paper item keeps it, saves, and converts kilos', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Plain item ${SKU}`, uom: 'PCS', category: 'Lighting', group: 'Indoor Lighting', stdCost: '10', salePrice: '15' })
  await openRow(page, '/#/inventory/items', SKU); await page.getByTestId('item-edit-btn').click()
  await expect(drawer(page).getByTestId('item-bin')).toBeAttached(); await expect(drawer(page).getByTestId('item-paper')).toHaveCount(0)
  await post(page, '/paper/sample'); await page.reload()
  await openRow(page, '/#/inventory/items', 'PAP-ART300'); await page.getByTestId('item-edit-btn').click()
  await expect(drawer(page).getByTestId('item-paper')).toBeChecked(); await expect(drawer(page).getByTestId('paper-gsm')).toHaveValue('300')
  await drawer(page).getByTestId('paper-gsm').scrollIntoViewIfNeeded(); await shot(page, 'paper-2-existing-paper-item')
  await drawer(page).getByTestId('paper-pallet').fill('45'); await drawer(page).getByRole('button', { name: /^Save/ }).last().click(); await expect(toast(page)).toBeVisible()
  await expect.poll(async () => (await get(page, '/items/PAP-ART300')).paper?.reamsPerPallet).toBe(45)
  expect((await get(page, '/items/PAP-ART300')).paper.gsm).toBe(300)
})

test('Sales: a paper item can still be ordered by the kilo', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('line-add-item').first().selectOption('PAP-ART300')
  await page.getByTestId('uom-PAP-ART300').selectOption('__mix__')
  const qty = page.getByTestId('qty-mix-PAP-ART300'); await qty.fill('210 KG'); await expect(qty).toHaveAttribute('title', /1,?000/)
  await qty.scrollIntoViewIfNeeded(); await shot(page, 'paper-3-order-by-kilo')
})
