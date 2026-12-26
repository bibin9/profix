import { test, expect, type Page } from '@playwright/test'

/* Base currency (9 Dec): chosen in the Add company popup; the new company's books, amounts and bank accounts are in it;
   Company Profile shows it, changeable until the first posting, then locked. A bank account may be kept in another
   currency: its opening balance is entered in that currency at a rate and its balance shows in both currencies.
   Runs last: it adds a company to the group. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer, .modal').count(); k++) await page.keyboard.press('Escape') }
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const NAME = 'Gulf Dollar Trading'

test('owner: the Add company popup asks for the base currency; the new company is kept in USD, unlocked until the first posting', async ({ page }) => {
  await signIn(page, 'layla')
  // this company is in AED and, with entries posted, locked
  await page.goto('/#/settings/company')
  const base = page.getByTestId('company-base-currency')
  await expect(base).toHaveValue('AED'); await expect(base).toBeDisabled()
  await expect(page.getByText('Locked: entries have been posted in it.')).toBeVisible()
  await base.scrollIntoViewIfNeeded()
  await shot(page, 'bc-01-profile-aed-locked')
  // add a company in USD
  await page.goto('/#/settings/organization')
  await page.getByTestId('co-add').click()
  const cur = page.getByTestId('co-base-currency')
  await expect(cur).toHaveValue('AED') // starts at this company's base currency
  await page.getByTestId('co-name').fill(NAME)
  await page.getByTestId('co-branch-code').fill('JAF'); await page.getByTestId('co-branch-name').fill('JAFZA')
  await cur.selectOption('USD')
  await shot(page, 'bc-02-add-company-usd')
  await page.getByTestId('co-save').click()
  await expect(page.locator('.toast').last()).toContainText(`${NAME} created with its own books`); await expect(page.locator('.toast').last()).toContainText('Its books are kept in USD')
  await expect(page.getByTestId('co-list')).toContainText(NAME)
  // open it: everything is in USD, and the base currency may still change
  await page.getByTestId(/co-open-gulf-dollar-trading/).first().click()
  await expect(page.locator('.toast').last()).toContainText(`Now working in ${NAME}`)
  expect((await apiGet<{ company: { base_currency: string } }>(page, '/auth/me')).company.base_currency).toBe('USD')
  await page.goto('/#/settings/company')
  await expect(page.getByTestId('company-base-currency')).toHaveValue('USD')
  await expect(page.getByTestId('company-base-currency')).toBeEnabled()
  await expect(page.getByText('Currency is USD')).toBeVisible()
  await page.getByTestId('company-base-currency').scrollIntoViewIfNeeded()
  await shot(page, 'bc-03-new-company-usd-unlocked')
  // bank accounts start in USD and show USD amounts
  await page.goto('/#/finance/bank-accounts')
  await expect(page.getByTestId('bank-list')).toContainText('USD')
  await expect(page.getByTestId('bank-list')).not.toContainText('AED')
  await page.getByTestId('bank-new').click()
  await expect(page.getByTestId('bank-currency')).toHaveValue('USD')
  await shot(page, 'bc-04-new-company-bank-usd')
  await closeAll(page)
  // back to Marwa Coast
  await page.getByTestId('company-select').selectOption('marwa')
  await expect(page.locator('.toast').last()).toContainText('Now working in Marwa Coast Trading')
  await signOut(page)
})

test('finance: a USD bank account in an AED company: opening balance in USD at a rate, balance shown in AED and USD; AED money is refused', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank-accounts')
  await page.getByTestId('bank-new').click()
  await page.getByTestId('bank-name').fill('Mashreq USD')
  await page.getByTestId('bank-acc-name').fill('Marwa Coast Trading LLC')
  await page.getByTestId('bank-acc-no').fill('019100900777')
  await page.getByTestId('bank-currency').selectOption('USD')
  await page.getByTestId('bank-ob').fill('1000')
  await expect(page.getByTestId('bank-ob-rate')).toBeVisible()
  await page.getByTestId('bank-ob-rate').fill('3.6725')
  await expect(page.getByText('Booked as AED 3,672.50')).toBeVisible()
  await shot(page, 'bc-05-usd-bank-opening-at-rate')
  await page.getByTestId('bank-save').click()
  await expect(page.locator('.toast').last()).toContainText('opening balance posted')
  const row = page.getByTestId('bank-list').getByRole('row', { name: /Mashreq USD/ })
  await expect(row).toContainText('AED 3,672.50'); await expect(row).toContainText('USD 1,000.00')
  await shot(page, 'bc-06-usd-bank-balance-both')
  // an AED receipt into the USD bank is refused, with the reason
  const banks = await apiGet<{ account: string; bankName: string }[]>(page, '/bank-accounts')
  const usd = banks.find(b => b.bankName === 'Mashreq USD')!
  const r = await page.request.post('/api/customer-receipts', { data: { customerId: 'c1', bankAccount: usd.account, amount: '100' } })
  expect(r.status()).toBe(409); expect((await r.json()).message).toContain('kept in USD')
  // Finance cannot add a company or change the base currency
  await page.goto('/#/settings/organization')
  await expect(page.getByTestId('co-add')).toHaveCount(0)
  expect((await page.request.put('/api/company/base-currency', { data: { currency: 'USD' } })).status()).toBe(403)
  await signOut(page)
})

test('sales: no bank accounts and no company currency settings; its documents still show AED', async ({ page }) => {
  await signIn(page, 'aisha')
  expect((await page.request.get('/api/bank-accounts')).status()).toBe(403)
  expect((await page.request.put('/api/company/base-currency', { data: { currency: 'USD' } })).status()).toBe(403)
  expect((await apiGet<{ baseCurrency: string }>(page, '/company')).baseCurrency).toBe('AED')
  const inv = await page.request.post('/api/sales-invoices', { data: { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] } })
  expect(inv.status(), await inv.text()).toBe(200)
  await page.goto('/#/sales/invoices')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await expect(page.locator('main table')).toContainText('AED')
  await shot(page, 'bc-07-sales-invoices-aed')
  await signOut(page)
})
