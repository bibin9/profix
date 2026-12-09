import { test, expect, type Page } from '@playwright/test'

/* Sales and purchase flow check (9 Dec): only the valid next step shows, and messages say what really happened.
   The storekeeper and the sales role get no dead forms (sales return, customer payment); Finance, who issues credit
   notes, gets the button; a credit note above what the invoice still owes says the rest is
   held as the customer's credit. Runs last; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const openInvoice = async (page: Page, no: string) => {
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(no) }).first().getByRole('cell', { name: no, exact: true }).click()
  await expect(drawer(page)).toContainText(no)
}

test('sales role: a direct invoice says the goods are still in the warehouse; no payment form it cannot save; Finance gets the payment form', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Abu Dhabi' })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Mussafah Industrial Services' })
  await page.getByTestId('so-wh').selectOption('WH-AUH-MUS')
  await page.getByPlaceholder(/Scan or type/).fill('CBL-25')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\S+ raised and the sale posted. The goods are still in the warehouse/)
  await expect(toast(page)).not.toContainText('Stock issued')
  const no = (await drawer(page).locator('h2').innerText()).split(/\s/)[0]!
  await expect(page.getByTestId('inv-deliver')).toHaveCount(0)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await expect(drawer(page)).not.toContainText('Record customer payment')
  await shot(page, 'spg-01-sales-invoice-goods-to-follow')
  // the owner raising the same sale delivers it at once, so stock is issued
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Mussafah Industrial Services' })
  await page.getByTestId('so-wh').selectOption('WH-AUH-MUS')
  await page.getByPlaceholder(/Scan or type/).fill('CBL-25')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\S+ raised. Stock issued and the sale posted./)
  // finance sees the payment form on the unpaid invoice
  await signIn(page, 'arjun')
  await openInvoice(page, no)
  await expect(page.getByTestId('inv-pay')).toBeVisible()
  await expect(page.getByTestId('inv-pay-save')).toBeVisible()
})

test('sales returns: the storekeeper is not offered a return it cannot save; Finance starts one from the list and issues the credit note', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c8', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 5 }], deliver: true } })).json() as { id: string; docNo: string }
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/returns')
  await expect(page.locator('main')).toContainText('Sales Returns')
  await expect(page.getByTestId('srn-new')).toHaveCount(0)
  await page.goto('/#/transactions')
  await expect(page.getByTestId('tx-sales-return')).toBeVisible()
  await expect(page.getByTestId('tx-new-sales-return')).toHaveCount(0)
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('inv-return')).toHaveCount(0)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await shot(page, 'spg-02-storekeeper-no-return-or-payment')
  // finance: from the list, pick the invoice, return 2
  await signIn(page, 'arjun')
  await page.goto('/#/transactions')
  await expect(page.getByTestId('tx-new-sales-return')).toBeVisible()
  await page.goto('/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await page.getByTestId('pick-filter').fill(inv.docNo)
  await page.getByTestId(`pick-${inv.docNo}`).click()
  await page.getByTestId('srn-qty-SWT-1G').fill('2')
  await page.getByTestId('srn-reason').fill('Wrong colour')
  await expect(page.getByTestId('srn-save')).toBeVisible()
  await page.getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/Credit note CN-\S+ issued and set off against the invoice/)
  await shot(page, 'spg-03-finance-return-from-list')
})

test('a credit note on a paid invoice says the rest is held as the customer\'s credit, and the next invoice offers it', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4 }], deliver: true } })).json() as { id: string; docNo: string; total: string }
  expect((await page.request.post('/api/customer-receipts', { data: { customerId: 'c9', bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] } })).status()).toBe(200)
  await signIn(page, 'arjun')
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await page.getByTestId('inv-return').click()
  await page.getByTestId('srn-qty-LED-12').fill('1')
  await page.getByTestId('srn-reason').fill('One panel cracked')
  await page.getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/Credit note CN-\S+ issued. AED 39.90 more than the invoice still owed is held as the customer's credit/)
  await shot(page, 'spg-04-credit-held-for-customer')
  await closeAll(page)
  // the next invoice for the customer offers the credit
  await signIn(page, 'layla')
  const next = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }], deliver: true } })).json() as { docNo: string }
  await signIn(page, 'arjun')
  await openInvoice(page, next.docNo)
  await expect(drawer(page)).toContainText('AED 39.90 paid in advance')
})

test('enquiry to quotation: the message says the quotation is issued (it opens as Sent, not as a draft)', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill('Panels for the lobby')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-quote').click()
  await expect(toast(page)).toContainText(/Quotation QT-\S+ issued from ENQ-\S+, valid until/)
  await expect(drawer(page)).toContainText('Sent')
  await expect(page.getByTestId('quote-accept')).toBeVisible()
  await shot(page, 'spg-06-quote-from-enquiry-issued')
})
