import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })
async function enterprise(page: Page) {
  await page.goto('/#/settings/company')
  await page.getByTestId('edition-enterprise').click()
  await expect(page.getByTestId('edition-enterprise')).toHaveAttribute('aria-pressed', 'true')
}

test('paper trader: sample paper, converter by GSM, weight on the item card', async ({ page }, info) => {
  await page.goto('/#/inventory/paper')
  await expect(page.getByRole('heading', { name: 'Paper & Board', level: 1 })).toBeVisible()
  await page.getByTestId('paper-sample').click()
  await page.getByTestId('pc-item').selectOption('PAP-ART300')
  await page.getByTestId('pc-qty').fill('2')
  await page.getByTestId('pc-unit').selectOption('MT')
  await expect(page.getByTestId('pc-sheets')).toContainText('9,524')
  await page.getByTestId('pc-unit').selectOption('PLT')
  await page.getByTestId('pc-qty').fill('1')
  await expect(page.getByTestId('pc-kg')).toContainText('840')
  await shot(page, `180-paper-calculator-${info.project.name}`)
  // the item card shows the paper spec and the stock weight
  await page.getByRole('cell', { name: 'PAP-ART300' }).click({ position: { x: 2, y: 2 } })
  await expect(page.getByTestId('item-paper-flag')).toContainText('300 gsm')
  await expect(page.getByTestId('item-weight')).toContainText('kg')
})

test('Qatar: country pack, and a Qatar company in the group with its own TIN, QAR and no VAT', async ({ page }, info) => {
  await page.goto('/#/settings/country')
  await expect(page.getByTestId('country-qa')).toContainText('QAR')
  await expect(page.getByTestId('country-qa')).toContainText('No VAT')
  await enterprise(page)
  await page.goto('/#/finance/group')
  await page.getByTestId('grp-new').click()
  await page.getByTestId('grpf-name').fill('Marwa Coast Qatar')
  await page.getByTestId('grpf-country').selectOption('qa')
  await page.getByTestId('grpf-trn').fill('5012345678')
  await page.getByTestId('grpf-save').click()
  await expect(page.locator('[data-testid^="grp-country-"]', { hasText: 'Qatar' })).toContainText('books read in QAR')
  await page.getByTestId('ic-to').selectOption({ label: 'Marwa Coast Qatar' })
  await page.getByTestId('ic-net').fill('5000')
  await page.getByTestId('ic-memo').fill('Management fee')
  await page.getByTestId('ic-raise').click()
  // its new Doha branch carries the charge: a cost in QAR, with no VAT on either side
  await expect(page.locator('[data-testid^="grp-local-"]')).toContainText('net profit QAR -')
  await page.locator('[data-testid^="grp-local-"]').scrollIntoViewIfNeeded()
  await shot(page, `181-qatar-group-${info.project.name}`)
})

test('letters of credit: open, documents in, settle by trust receipt, repay', async ({ page }, info) => {
  await page.goto('/#/procurement/lcs')
  await expect(page.getByRole('heading', { name: 'Letters of Credit (LC) & Trust Receipts', level: 1 })).toBeVisible()
  await expect(page.getByTestId('tr-owed')).not.toContainText('AED 0')
  await page.getByTestId('lc-new').click()
  // a new LC starts with no supplier: choose the first real one, past the blank and the "+ New" line
  const sup = page.getByTestId('lcf-supplier')
  await sup.selectOption(await sup.locator('option').evaluateAll(os => os.map(o => o as HTMLOptionElement).find(o => o.value && !/^\s*\+/.test(o.text))!.value))
  await page.getByTestId('lcf-ref').fill('ENBD/ILC/26/09999')
  await page.getByTestId('lcf-amount').fill('12000')
  await page.getByTestId('lcf-charges').fill('450')
  await page.getByTestId('lcf-save').click()
  await expect(page.getByText('ENBD/ILC/26/09999')).toBeVisible()
  await shot(page, `182-letters-of-credit-${info.project.name}`)
  // the open sample LC: documents in, then settle against the supplier's bill with a trust receipt
  const docs = page.locator('[data-testid^="lc-docs-"]').first()
  await docs.click()
  await page.locator('[data-testid^="lc-settle-"]').first().click()
  await expect(page.getByTestId('lc-settle')).toBeVisible()
  if (await page.getByTestId('lcs-bill').locator('option').count() > 1) {
    await page.getByTestId('lcs-bill').selectOption({ index: 1 })
    await expect(page.getByTestId('lcs-split')).toContainText('trust receipt')
    await page.getByTestId('lcs-save').click()
  }
  await page.locator('[data-testid^="tr-repay-"]').first().click()
  await expect(page.getByText(/Repaid/).first()).toBeVisible()
})

test('WooCommerce web shop: push stock, fetch orders, create a sales order', async ({ page }, info) => {
  await enterprise(page)
  await page.goto('/#/settings/web-shop')
  await expect(page.getByRole('heading', { name: 'Web Shop (WooCommerce)', level: 1 })).toBeVisible()
  await expect(page.getByText('Push needed').first()).toBeVisible()
  await page.getByTestId('woo-sync').click()
  await expect(page.getByText('Push needed')).toHaveCount(0)
  await page.getByTestId('woo-fetch').click()
  const btn = page.locator('[data-testid^="woo-import-"]').first()
  await btn.click()
  await expect(page.getByRole('button', { name: /^SO-/ }).first()).toBeVisible()
  await shot(page, `183-web-shop-${info.project.name}`)
})
