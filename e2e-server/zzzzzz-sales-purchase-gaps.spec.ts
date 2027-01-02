import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* Sales and purchase flow check (9 Dec): only the valid next step shows, and messages say what really happened.
   The storekeeper and the sales role get no dead forms (sales return, customer payment); Finance, who issues credit
   notes, gets the button; a credit note, receipt or debit note above what is still owed is listed on Customer or
   Supplier Advances, where it can be applied or refunded. Runs last; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const openInvoice = async (page: Page, no: string) => {
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(no) }).first().getByRole('cell', { name: no, exact: true }).click()
  await expect(drawer(page)).toContainText(no)
}

// each test signs in as a fresh user would: on their own default branch, whatever an earlier spec file picked last
test.beforeEach(() => forgetBranches())

test('sales role: a direct invoice says the goods are still in the warehouse; no payment form it cannot save; Finance gets the payment form', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Abu Dhabi' })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Mussafah Industrial Services' })
  await page.getByTestId('so-wh').selectOption('WH-AUH-MUS')
  await addItem(page, 'CBL-25')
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
  await addItem(page, 'CBL-25')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-\S+ raised. Stock issued and the sale posted./)
  // finance sees the payment form on the unpaid invoice
  await signIn(page, 'arjun')
  await openInvoice(page, no)
  await page.getByTestId('inv-receive').click() // the payment form opens from the one Receive payment button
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

test('a credit note on a paid invoice: the rest is held as the customer\'s credit, listed on Customer Advances, refunded from a bank Finance picks; the next invoice uses what is left', async ({ page }) => {
  type Adv = { id: string; docNo: string; partyId: string; ref: string; amount: string; left: string; bankAccount: string }
  await signIn(page, 'layla')
  // its own stock first: in the full run, earlier tests may have sold the sample LED-12 in Dubai (combined regression, 10 Dec)
  const st = await (await page.request.get('/api/stock?wh=WH-DXB-MAIN&sku=LED-12')).json() as { reserved: string }[]
  const held = Math.max(0, Math.ceil(Number(st[0]?.reserved ?? 0))) // open orders hold stock back
  expect((await page.request.post('/api/goods-receipts', { data: { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4 + held, unitCost: '20' }] } })).status()).toBe(200)
  const ir = await page.request.post('/api/sales-invoices', { data: { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 4 }], deliver: true } })
  expect(ir.status(), await ir.text()).toBe(200)
  const inv = await ir.json() as { id: string; docNo: string; total: string }
  expect((await page.request.post('/api/customer-receipts', { data: { customerId: 'c9', bankAccount: '1110', amount: inv.total, allocations: [{ invoiceId: inv.id, amount: inv.total }] } })).status()).toBe(200)
  await signIn(page, 'arjun')
  await openInvoice(page, inv.docNo)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await page.getByTestId('inv-return').click()
  await page.getByTestId('srn-qty-LED-12').fill('2')
  await page.getByTestId('srn-reason').fill('Two panels cracked')
  await page.getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/Credit note (CN-\S+) issued. AED 79.80 more than the invoice still owed is held as the customer's credit/)
  const cn = (await toast(page).innerText()).match(/(CN-[\w-]+)/)![1]!
  await shot(page, 'spg-04-credit-held-for-customer')
  await closeAll(page)
  // it is on Customer Advances, with what came in and what is left
  let adv = (await (await page.request.get('/api/customer-advances')).json() as Adv[]).find(a => a.ref === `Credit note ${cn}`)!
  expect(adv.partyId).toBe('c9'); expect(adv.amount).toBe('79.80'); expect(adv.left).toBe('79.80'); expect(adv.bankAccount).toBe('')
  await page.goto('/#/finance/customer-advances')
  await expect(page.locator('main')).toContainText(`Credit note ${cn}`)
  await expect(page.locator('main')).toContainText('Credit left from a credit note')
  await page.locator('main').getByText(`Credit note ${cn}`).first().click()
  // part refunded in cash: no bank came in with a credit note, so Finance chooses one
  await page.getByTestId('cadv-refund').click()
  await expect(page.getByTestId('cadv-refund-bank')).toBeVisible()
  await page.getByTestId('cadv-refund-amt').fill('30')
  await page.getByTestId('cadv-refund-reason').fill('Customer asked for part back')
  await page.getByTestId('cadv-refund-save').click()
  await expect(toast(page)).toContainText('Refund recorded')
  await shot(page, 'spg-05-customer-credit-refunded')
  adv = (await (await page.request.get('/api/customer-advances')).json() as Adv[]).find(a => a.id === adv.id)!
  expect(adv.left).toBe('49.80')
  // the next invoice: Apply advance uses the rest, and the advance shows used up
  await signIn(page, 'layla')
  const next = await (await page.request.post('/api/sales-invoices', { data: { customerId: 'c9', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }], deliver: true } })).json() as { docNo: string }
  await signIn(page, 'arjun')
  await openInvoice(page, next.docNo)
  await expect(page.getByTestId('adv-held')).toContainText('AED 49.80')
  await page.getByTestId('adv-apply').click()
  await expect(toast(page)).toContainText(/Advance ADV-\S+ of AED 49.80 applied/)
  adv = (await (await page.request.get('/api/customer-advances')).json() as Adv[]).find(a => a.id === adv.id)!
  expect(adv.left).toBe('0.00')
  // a receipt above the invoices it settles is listed too, with the bank it came into
  const r = await (await page.request.post('/api/customer-receipts', { data: { customerId: 'c9', bankAccount: '1110', amount: '100', branchId: 'BR-DXB', reference: 'Overpaid' } })).json() as { docNo: string; advance: string }
  expect(r.advance).toBe('100.00')
  const over = (await (await page.request.get('/api/customer-advances')).json() as Adv[]).find(a => a.ref === `Receipt ${r.docNo}`)!
  expect(over.left).toBe('100.00'); expect(over.bankAccount).toBe('1110')
})

test('a debit note above what the bills still owe is listed on Supplier Advances; landed costs are not offered where they cannot be saved', async ({ page }) => {
  type Adv = { ref: string; amount: string; left: string; partyId: string }
  await signIn(page, 'layla')
  const po = await (await page.request.post('/api/purchase-orders', { data: { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 10, unitPrice: '6.50' }] } })).json() as { id: string; docNo: string }
  expect((await page.request.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} })).status()).toBe(200)
  expect((await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: { lines: [{ lineNo: 1, qty: 10 }] } })).status()).toBe(200)
  const billed = await page.request.post('/api/purchase-bills', { data: { supplierId: 's3', poId: po.id, supplierInvoiceNo: `NG-${Date.now() % 100000}`, lines: [{ poLineNo: 1, qty: '10' }] } })
  expect(billed.status()).toBe(200)
  const bill = await billed.json() as { id: string; total: string }
  expect((await page.request.post('/api/supplier-payments', { data: { supplierId: 's3', bankAccount: '1110', amount: bill.total, allocations: [{ billId: bill.id, amount: bill.total }] } })).status()).toBe(200)
  const pr = await (await page.request.post('/api/purchase-returns', { data: { poId: po.id, reason: 'Broken plates', lines: [{ lineNo: 1, qty: 2 }] } })).json() as { debitNoteNo: string }
  const sa = (await (await page.request.get('/api/supplier-advances')).json() as Adv[]).find(a => a.ref === `Debit note ${pr.debitNoteNo}`)!
  expect(sa.partyId).toBe('s3'); expect(sa.amount).toBe('13.65'); expect(sa.left).toBe('13.65')
  // Finance has no landed cost entry in Transactions (the form saves only for the receiving side)
  await signIn(page, 'arjun')
  await page.goto('/#/transactions')
  await expect(page.getByTestId('tx-landed-cost')).toBeVisible()
  await expect(page.getByTestId('tx-new-landed-cost')).toHaveCount(0)
  await signIn(page, 'layla')
  await page.goto('/#/transactions')
  await expect(page.getByTestId('tx-new-landed-cost')).toBeVisible()
})

test('enquiry to quotation: saved as a draft from the enquiry, then submitted it is Ready to send', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill('Panels for the lobby')
  await addItem(page, 'LED-12')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await page.getByTestId('enq-quote').click()
  // the quotation opens as a copy of the enquiry to change before it is issued (9 Dec)
  await page.getByTestId('qn-save').click()
  // PROfixs concept (20 Dec): Save makes a draft, and the message names the enquiry it came from; Submit issues it
  await expect(toast(page)).toContainText(/Quotation QT-\S+ saved as a draft from ENQ-\S+/)
  await page.getByTestId('quote-submit').click()
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted, valid until/)
  // BRD 20 Dec (BR-107): submitted is Ready to send; it is Sent once it goes to the customer
  await expect(drawer(page)).toContainText('Ready to send')
  await expect(page.getByTestId('quote-accept')).toBeVisible()
  await shot(page, 'spg-06-quote-from-enquiry-issued')
})
