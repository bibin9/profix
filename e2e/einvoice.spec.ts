import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})

test('UAE e-invoicing: send to the demo ASP, fix a rejection, receive a supplier e-invoice', async ({ page }, info) => {
  await page.goto('/#/finance/einvoicing')
  await expect(page.getByRole('heading', { name: 'E-Invoicing (UAE)' })).toBeVisible()
  await expect(page.getByTestId('einv-conn')).toContainText('PROfixs Demo ASP')
  await expect(page.getByTestId('einv-kpi-waiting')).toContainText('2')
  await shot(page, `180-einvoicing-${info.project.name}`)

  // send the two waiting invoices: they move to the ASP, then delivered, then reported with an FTA acknowledgement
  await page.getByTestId('einv-send-all').click()
  await expect(page.getByTestId('einv-kpi-waiting')).toContainText('0')
  await expect(page.getByTestId('einv-kpi-flight')).toContainText('0', { timeout: 10_000 })

  // the rejected one: reasons shown, sent again after the TRN was corrected
  await page.getByTestId('einv-filter-rejected').click()
  await page.locator('table tbody tr').first().click()
  await expect(page.getByTestId('einv-issues')).toContainText('BT-48 Buyer TRN')
  await shot(page, `181-einvoice-rejected-${info.project.name}`)
  await page.getByTestId('einv-send').click()
  await expect(page.getByTestId('einv-kpi-rejected')).toContainText('0')
  await page.getByTestId('einv-filter-all').click()

  // a document's PINT AE XML
  await page.locator('table tbody tr').first().locator('td').first().click()
  await page.getByTestId('einv-xml-toggle').click()
  await expect(page.getByTestId('einv-xml')).toContainText('urn:peppol:pint:billing-1@ae-1')

  // supplier e-invoices
  await page.getByTestId('einv-tab-received').click()
  await page.getByTestId('einv-fetch').click()
  await expect(page.getByTestId('einv-nosupplier')).toBeVisible()
  await page.getByTestId('einv-fetch').click()
  await page.locator('table tbody tr', { hasText: 'Coralline' }).first().click()
  await page.getByTestId('einv-book').click()
  await expect(page.locator('table tbody tr', { hasText: 'Coralline' }).first()).toContainText('Booked')
  await shot(page, `182-einvoice-received-${info.project.name}`)

  // the invoice itself shows its e-invoice status
  await page.getByTestId('einv-tab-documents').click()
  await page.getByTestId('einv-filter-reported').click()
  const no = (await page.locator('table tbody tr td').first().innerText()).trim()
  await page.goto('/#/sales/invoices')
  await page.locator('table tbody tr', { hasText: no }).first().locator('td').first().click()
  await expect(page.getByTestId('einv-events')).toContainText('Tax data reported to the FTA')
  await shot(page, `183-invoice-einvoice-${info.project.name}`)
})

test('a new company connects to the demo ASP from the Connection tab', async ({ page }) => {
  await page.goto('/#/finance/einvoicing')
  await page.getByTestId('einv-tab-connection').click()
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByTestId('einv-conn')).toHaveCount(0)
  await page.getByTestId('einv-asp-wafeq').click()
  await page.getByTestId('einv-key').fill('sbx_test_1234')
  await page.getByTestId('einv-licence').fill('784512')
  await page.getByTestId('einv-connect').click()
  await expect(page.getByRole('alert')).toContainText('PROfixs server')
  await page.getByTestId('einv-asp-demo').click()
  await page.getByTestId('einv-connect').click()
  await expect(page.getByTestId('einv-conn')).toContainText('PROfixs Demo ASP')
})
