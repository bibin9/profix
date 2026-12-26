import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }

test.beforeEach(async ({ page, context }) => {
  await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } })
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
  // click-to-chat opens WhatsApp in a new tab: answer it locally so nothing leaves the test
  await context.route(/https:\/\/(wa\.me|web\.whatsapp\.com)\/.*/, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>WhatsApp</title>WhatsApp' }))
})
const as = async (page: Page, role: string) => { await page.goto('/#/reports'); await page.getByTestId('user-menu').click(); await page.getByTestId('as-' + role).click() }
const openInvoiceOf = async (page: Page, customer: string) => {
  await page.goto('/#/sales/invoices')
  await page.locator('table tbody tr', { hasText: customer }).first().click()
  await expect(page.getByTestId('inv-wa')).toBeVisible()
}

test('WhatsApp settings: Cloud API connection, messages with delivered and read, templates through Meta review, customer numbers, API log', async ({ page }, info) => {
  await page.goto('/#/settings/whatsapp')
  await expect(page.getByRole('heading', { name: 'WhatsApp', level: 1 })).toBeVisible()
  await expect(page.getByTestId('wa-conn')).toContainText('WhatsApp Cloud API')
  await expect(page.getByTestId('wa-kpi-failed')).toContainText('1')
  await expect(page.getByTestId('wa-kpi-optin')).toContainText('5')
  await expect(page.getByTestId('wa-messages')).toContainText('Read')
  await shot(page, `240-whatsapp-messages-${info.project.name}`)
  // the failed one says why
  await page.getByTestId('wa-filter-failed').click()
  await page.getByTestId('wa-messages').locator('tbody tr').first().click()
  await expect(page.getByTestId('wa-detail')).toContainText('131026')
  // a template of our own goes to Meta for review, then is approved
  await page.getByTestId('wa-tab-templates').click()
  await expect(page.getByTestId('wa-templates')).toContainText('invoice_issued')
  await expect(page.getByTestId('wa-templates')).toContainText('payment_final_notice')
  await page.getByTestId('wa-tpl-new').click()
  await page.getByTestId('wa-tpl-label').fill('Order ready')
  await page.getByTestId('wa-tpl-body').fill('Dear {{1}}, invoice {{2}} for {{3}} is ready for collection.')
  await page.getByTestId('wa-tpl-var-2').selectOption('docNo')
  await page.getByTestId('wa-tpl-var-3').selectOption('amount')
  await page.getByTestId('wa-tpl-save').click()
  const row = page.getByTestId('wa-templates').locator('tbody tr', { hasText: 'order_ready' })
  await expect(row).toContainText('In review')
  await expect(row).toContainText('Approved', { timeout: 10_000 })
  await shot(page, `241-whatsapp-templates-${info.project.name}`)
  // a customer's WhatsApp number and opt-in
  await page.getByTestId('wa-tab-customers').click()
  await expect(page.getByTestId('wa-cust-c1')).toBeVisible()
  await page.getByTestId('wa-cust-num-c7').fill('052 444 1188')
  await page.getByTestId('wa-cust-opt-c7').check()
  await page.getByTestId('wa-cust-save-c7').click()
  await expect(page.getByTestId('wa-cust-save-c7')).toHaveCount(0)
  await expect(page.getByTestId('wa-cust-num-c7')).toHaveValue('+971 52 444 1188')
  await expect(page.getByTestId('wa-kpi-optin')).toContainText('6')
  // a bad number is refused
  await page.getByTestId('wa-cust-num-c8').fill('12')
  await page.getByTestId('wa-cust-save-c8').click()
  await expect(page.locator('.toast').last()).toContainText('not a WhatsApp number')
  // test message, then the Graph API calls and webhooks in the log
  await page.getByTestId('wa-tab-connection').click()
  await expect(page.getByTestId('wa-test-send')).toBeDisabled()
  await page.getByTestId('wa-test-to').fill('+971 50 123 4567')
  await page.getByTestId('wa-test-send').click()
  await expect(page.locator('.toast').last()).toContainText('Test message sent')
  await page.getByTestId('wa-tab-log').click()
  await expect(page.getByTestId('wa-log-detail')).toBeVisible()
  await expect(page.locator('table').first()).toContainText('/messages')
  await shot(page, `242-whatsapp-api-log-${info.project.name}`)
})

test('invoice on WhatsApp: popup on the invoice, sent with the PDF, delivered then read; history shows it; the send button goes once sent', async ({ page }, info) => {
  await openInvoiceOf(page, 'Gulf Spark')
  const no = (await page.locator('.drawer h2').first().innerText()).match(/INV-\d+/)![0]
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-modal')).toBeVisible()
  await expect(page.getByTestId('wa-to')).toHaveValue('+971 50 418 2201')
  await expect(page.getByTestId('wa-text')).toContainText(no)
  await expect(page.getByTestId('wa-attach')).toContainText(`${no}.pdf`)
  await expect(page.getByTestId('wa-optin-row')).toHaveCount(0)
  await shot(page, `243-invoice-whatsapp-popup-${info.project.name}`)
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await expect(page.getByTestId('wa-send')).toHaveCount(0)
  await expect(page.getByTestId('wa-sent')).toContainText('Delivered', { timeout: 10_000 })
  await expect(page.getByTestId('wa-sent')).toContainText('Read', { timeout: 15_000 })
  await shot(page, `244-invoice-whatsapp-read-${info.project.name}`)
  await page.getByTestId('wa-close').click()
  await expect(page.getByTestId('wa-modal')).toHaveCount(0)
  await expect(page.locator('.drawer').last()).toContainText('Sent on WhatsApp')
  // opening it again shows it under Sent before
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-earlier')).toContainText('Read')
  await page.getByRole('button', { name: 'Cancel' }).click()
  // and in the WhatsApp log
  await page.goto('/#/settings/whatsapp')
  await expect(page.getByTestId('wa-messages')).toContainText(no)
})

test('WhatsApp edge cases: customer not opted in, landline, bad number, number not on WhatsApp', async ({ page }, info) => {
  await openInvoiceOf(page, 'Mussafah Industrial')
  await page.getByTestId('inv-wa').click()
  // Meta needs the customer's agreement first
  await expect(page.getByTestId('wa-optin-row')).toBeVisible()
  await expect(page.getByTestId('wa-send')).toBeDisabled()
  // a landline has no WhatsApp
  await page.getByTestId('wa-to').fill('+971 2 555 0196')
  await expect(page.getByTestId('wa-modal')).toContainText('landline')
  await page.getByTestId('wa-optin').check()
  await expect(page.getByTestId('wa-send')).toBeDisabled()
  await page.getByTestId('wa-to').fill('abc')
  await expect(page.getByTestId('wa-modal')).toContainText('country code')
  await expect(page.getByTestId('wa-send')).toBeDisabled()
  // a mobile that is not on WhatsApp: the sandbox reports it the way Meta does
  await page.getByTestId('wa-to').fill('050 777 0000')
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-failed')).toContainText('not on WhatsApp')
  await shot(page, `245-whatsapp-failed-${info.project.name}`)
  // change the number and send again: the opt-in was recorded with the first try
  await page.getByTestId('wa-retry').click()
  await page.getByTestId('wa-to').fill('050 777 1234')
  await expect(page.getByTestId('wa-optin-row')).toHaveCount(0)
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await page.getByTestId('wa-close').click()
})

test('quotation on WhatsApp only once it is sent to the customer; statement and payment reminder from their own screens', async ({ page }, info) => {
  await page.goto('/#/sales/quotations')
  // awaiting approval: not ready to go to the customer, so no WhatsApp button
  await page.getByRole('tab', { name: 'Awaiting approval' }).click()
  await page.locator('table tbody tr', { hasText: 'Awaiting approval' }).first().click()
  await expect(page.getByTestId('quote-accept')).toHaveCount(0)
  await expect(page.getByTestId('quote-wa')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto('/#/sales/quotations')
  // the list keeps the last tab chosen (Awaiting approval above), so open the Sent tab first
  await page.getByRole('tab', { name: 'Sent', exact: true }).click()
  await page.locator('table tbody tr', { hasText: 'Gulf Spark' }).filter({ hasText: 'Sent' }).first().click()
  await page.getByTestId('quote-wa').click()
  await expect(page.getByTestId('wa-text')).toContainText('valid until')
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await page.getByTestId('wa-close').click()
  // accepted: the next step is the sales order, the WhatsApp button goes
  await page.getByTestId('quote-accept').click()
  await expect(page.getByTestId('quote-wa')).toHaveCount(0)

  // statement of account: customers only
  await page.goto('/#/finance/statements')
  await page.getByTestId('soa-party').selectOption('c2')
  await page.getByTestId('share-whatsapp').click()
  await expect(page.getByTestId('wa-text')).toContainText('statement of account')
  await expect(page.getByTestId('wa-attach')).toContainText('Statement-')
  await shot(page, `246-statement-whatsapp-${info.project.name}`)
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await page.getByTestId('wa-close').click()
  await page.getByRole('tab', { name: /Supplier/ }).click()
  await expect(page.getByTestId('soa-wa')).toHaveCount(0)
  // one WhatsApp button only: for a supplier it sends the page as a report, as before
  await page.getByTestId('share-whatsapp').click(); await expect(page.getByTestId('wa-phone')).toBeVisible(); await page.getByRole('button', { name: 'Cancel' }).click()

  // payment reminder: sent and recorded in one step; the Prepare link goes once done
  await page.goto('/#/finance/reminders')
  const list = page.getByTestId('rem-list')
  const due = list.locator('tbody tr', { hasText: 'None yet' }).filter({ has: page.getByRole('button', { name: 'Prepare' }) }).first()
  const id = (await due.locator('[data-testid^="rem-open-"]').getAttribute('data-testid'))!.replace('rem-open-', '')
  await page.getByTestId(`rem-open-${id}`).click()
  await expect(page.getByTestId('rem-wa-send')).toHaveCount(0)
  await page.getByTestId('rem-channel').selectOption('WhatsApp')
  await expect(page.getByTestId('rem-open-wa')).toHaveAttribute('href', /wa\.me/)
  await page.getByTestId('rem-wa-send').click()
  await page.getByTestId('wa-to').fill('+971 50 765 4321')
  if (await page.getByTestId('wa-optin-row').count()) await page.getByTestId('wa-optin').check()
  await expect(page.getByTestId('wa-text')).toContainText('INV-')
  await shot(page, `247-reminder-whatsapp-${info.project.name}`)
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await page.getByTestId('wa-close').click()
  await expect(page.getByTestId(`rem-open-${id}`)).toHaveCount(0)
  await expect(page.getByTestId('rem-history').locator('tbody tr').first()).toContainText('WhatsApp')
})

test('manual WhatsApp: no Meta account, opens WhatsApp with the message and logs it', async ({ page, context }, info) => {
  await page.goto('/#/settings/whatsapp')
  await page.getByTestId('wa-tab-connection').click()
  await page.getByTestId('wa-disconnect').click()
  await expect(page.getByTestId('wa-conn')).toHaveCount(0)
  // the log is kept
  await page.getByTestId('wa-tab-messages').click()
  await expect(page.getByTestId('wa-messages')).toContainText('Read')
  await page.getByTestId('wa-tab-connection').click()
  await page.getByTestId('wa-mode-manual').click()
  await page.getByTestId('wa-number').fill('+971 50 555 0100')
  await page.getByTestId('wa-openwith').selectOption('web')
  await shot(page, `248-whatsapp-manual-setup-${info.project.name}`)
  await page.getByTestId('wa-connect').click()
  await expect(page.getByTestId('wa-conn')).toContainText('manual sending')
  // a Meta token that is not the sandbox's is never kept in the browser
  await page.getByTestId('wa-tab-connection').click()
  await page.getByTestId('wa-change').click()
  await page.getByTestId('wa-mode-cloud').click()
  await page.getByTestId('wa-pnid').fill('106540352242922')
  await page.getByTestId('wa-waba').fill('102290129340398')
  await page.getByTestId('wa-token').fill('EAAliveTokenABCDEFGHIJKLMNOPQ')
  await page.getByTestId('wa-connect').click()
  await expect(page.locator('.toast').last()).toContainText('server')
  await page.getByRole('button', { name: 'Cancel' }).click()

  await openInvoiceOf(page, 'Desert Rose')
  await page.getByTestId('inv-wa').click()
  await expect(page.getByTestId('wa-mode')).toContainText('WhatsApp Web')
  await expect(page.getByTestId('wa-attach-manual')).toBeVisible()
  // the wording can be changed before it opens
  await page.getByTestId('wa-text').fill('Hello, your invoice is attached. Thank you.')
  const popup = context.waitForEvent('page')
  await page.getByTestId('wa-send').click()
  const wa = await popup
  expect(wa.url()).toContain('web.whatsapp.com/send?phone=971557301142')
  expect(decodeURIComponent(wa.url())).toContain('Hello, your invoice is attached.')
  await expect(page.getByTestId('wa-sent')).toContainText('Opened in WhatsApp')
  await shot(page, `249-invoice-whatsapp-manual-${info.project.name}`)
  await page.getByTestId('wa-close').click()
  await page.goto('/#/settings/whatsapp')
  await expect(page.getByTestId('wa-messages').locator('tbody tr').first()).toContainText('Manual')
})

test('roles: Sales sends an invoice, Finance a statement, Warehouse and HR see no WhatsApp screens; only the Owner opens WhatsApp settings', async ({ page }, info) => {
  await page.goto('/#/reports')
  await as(page, 'sales')
  await openInvoiceOf(page, 'Blue Dhow')
  await expect(page.getByTestId('inv-wa')).toBeEnabled()
  await page.getByTestId('inv-wa').click()
  await expect(page.getByRole('button', { name: 'WhatsApp settings' })).toHaveCount(0)
  await page.getByTestId('wa-send').click()
  await expect(page.getByTestId('wa-sent')).toContainText('Sent')
  await page.getByTestId('wa-close').click()
  await page.goto('/#/settings/whatsapp')
  await expect(page.getByText('No access')).toBeVisible()
  await shot(page, `250-whatsapp-sales-role-${info.project.name}`)

  await as(page, 'finance')
  await page.goto('/#/finance/statements')
  await expect(page.getByTestId('share-whatsapp')).toBeEnabled()
  await openInvoiceOf(page, 'Corniche')

  await as(page, 'hr')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('inv-wa')).toHaveCount(0)
  await expect(page.getByText('No access')).toBeVisible()

  await as(page, 'warehouse')
  await page.goto('/#/finance/statements')
  await expect(page.getByTestId('soa-wa')).toHaveCount(0)
})
