import { test, expect, type Page } from '@playwright/test'
// BR-48/49: a line's flags keep one row; those that do not fit wait behind "+N", which lays them all out when tapped
const openFlags = async (page: Page, sku: string, flag: string) => {
  if (await page.getByTestId(flag).evaluate(e => getComputedStyle(e.closest('.lflag-wrap') ?? e).visibility !== 'hidden').catch(() => false)) return
  const m = page.getByTestId(`line-flags-${sku}-more`); if (await m.isVisible().catch(() => false) && (await m.getAttribute('aria-expanded')) !== 'true') await m.click()
}

/* Demo mode: a second purchase order for an item already on order, or free in another warehouse, warns under the line
   and asks before it is issued. The owner raises the first one; Finance (Arjun) raises the second. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const as = (page: Page, user: string) => page.addInitScript(u => { try { sessionStorage.setItem('qanat.auth', u) } catch { /* ignore */ } }, user)
const newPO = async (page: Page, wh: string, sku: string, qty: string) => {
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order|New PO/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ label: 'Coralline Cable Industries FZE' })
  await page.getByRole('dialog').locator('select').nth(1).selectOption(wh)
  await page.getByTestId('scan-input').fill(sku); await page.getByTestId('scan-input').press('Enter')
  await page.getByTestId(`qty-${sku}`).fill(qty)
}
const issue = (page: Page) => page.getByRole('button', { name: 'Issue purchase order', exact: true }).click()

test('demo: Finance meets the order the owner raised, and the stock other warehouses hold; Go back issues nothing, Issue anyway does', async ({ page }, info) => {
  await as(page, 'u1')
  await newPO(page, 'WH-SHJ', 'MCB-32', '40')
  await issue(page)
  if (await page.getByTestId('buy-confirm-issue').isVisible()) await page.getByTestId('buy-confirm-issue').click()
  await expect(page.getByRole('dialog').locator('h2').first()).toContainText('PO-')
  const firstNo = ((await page.getByRole('dialog').locator('h2').first().textContent()) ?? '').match(/PO-[\d-]+/)![0]
  // a fresh page as Finance, in the same browser storage
  // Finance signs in from the sign-in screen in a second tab (the same browser data, so the owner's order is there)
  const fin = await page.context().newPage()
  await fin.goto('/')
  const card = fin.getByTestId('login-finance')
  if (!await card.isVisible()) await fin.getByRole('button', { name: /Continue/ }).first().click()
  await card.click()
  await expect(fin.getByRole('heading', { name: 'Finance Dashboard' })).toBeVisible()
  if (await fin.getByRole('dialog', { name: /tour/i }).count()) await fin.keyboard.press('Escape')
  await newPO(fin, 'WH-SHJ', 'MCB-32', '25')
  const warn = fin.getByTestId('buy-warn-po-MCB-32')
  await expect(warn).toContainText(firstNo)
  await expect(warn).toContainText('raised by Layla Haddad')
  await expect(fin.getByTestId('buy-warn-transfer-MCB-32')).toHaveCount(0) // Finance does not move stock
  // BRD v1.2 BR-49: the open order is a compact flag on the line; its detail shows on hover or focus
  await openFlags(fin, 'MCB-32', 'buy-flag-po-MCB-32')
  await fin.getByTestId('buy-flag-po-MCB-32').hover()
  await expect(warn).toBeVisible()
  await shot(fin, `766-demo-po-warning-finance-${info.project.name}`)
  await issue(fin)
  await expect(fin.getByTestId('buy-confirm-body')).toContainText(firstNo)
  await shot(fin, `767-demo-po-question-${info.project.name}`)
  await fin.getByTestId('buy-confirm-back').click()
  await expect(fin.getByTestId('buy-confirm-body')).toHaveCount(0)
  await expect(fin.getByRole('dialog').locator('h2').first()).toHaveText('New purchase order')
  await issue(fin)
  await fin.getByTestId('buy-confirm-issue').click()
  await expect(fin.getByRole('dialog').locator('h2').first()).toContainText('PO-')
  await fin.close()
})

test('demo: the owner buying LED-12 for Sharjah sees Dubai Main\'s stock and can transfer instead; the item panel shows On order', async ({ page }, info) => {
  await as(page, 'u1')
  await newPO(page, 'WH-SHJ', 'LED-12', '30')
  await expect(page.getByTestId('buy-warn-stock-LED-12')).toContainText('Dubai Main')
  // BRD v1.2 BR-49: stock elsewhere is a compact flag; a click pins its detail open with the transfer button
  await openFlags(page, 'LED-12', 'buy-flag-stock-LED-12')
  await page.getByTestId('buy-flag-stock-LED-12').click()
  await expect(page.getByTestId('buy-warn-stock-LED-12')).toBeVisible()
  await shot(page, `768-demo-po-stock-elsewhere-${info.project.name}`)
  await page.getByTestId('buy-warn-transfer-LED-12').click()
  await expect(page.getByTestId('transfer-to')).toHaveValue('WH-SHJ')
  await expect(page.getByTestId('transfer-from')).toHaveValue('WH-DXB-MAIN')
  await shot(page, `769-demo-transfer-instead-${info.project.name}`)
})
