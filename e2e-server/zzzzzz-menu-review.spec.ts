import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'

/* Menu review (9 Dec, server build): a menu click does the same in Edit menu as outside it, the Transactions menu lists
   only screens the role may open, and every master card offers "+ New" where the role may add one. Display settings it
   changes are put back. */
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

test('Edit menu: Masters and Transactions groups open in place, as outside Edit menu; a list can be hidden and shown again', async ({ page }) => {
  await signIn(page, 'layla')
  const before = page.url()
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  // the group opens in the menu; the page does not change
  await expect(page.getByTestId('mnav-finance')).toHaveAttribute('aria-expanded', 'true')
  expect(page.url()).toBe(before)
  for (const m of ['accounts', 'payment-terms', 'bank-rules', 'currencies', 'cost-centre-master', 'bank-accounts']) await expect(page.getByTestId(`mnav-item-${m}`)).toBeVisible()
  await shot(page, 'mr-01-edit-menu-group-in-place')
  // hide Bank Rules, leave Edit menu: it is gone from the menu; then bring it back
  await page.getByTestId('eye-masters-bank-rules').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  await expect(page.getByTestId('mnav-item-payment-terms')).toBeVisible()
  await expect(page.getByTestId('mnav-item-bank-rules')).toHaveCount(0)
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  await page.getByTestId('eye-masters-bank-rules').click()
  // Transactions in Edit menu: an area opens in place too
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('tnav-sales').click()
  await expect(page.getByTestId('tnav-sales')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('tnav-item-delivery-invoice')).toBeVisible()
  expect(page.url()).toBe(before)
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('menu-edit').click()
  await expect(page.getByTestId('menu-edit')).toHaveText(/^Edit menu$/)
})

test('Transactions menu lists only screens the role may open: no Finance or HR for the storekeeper, no Sales for HR', async ({ page }) => {
  await signIn(page, 'yousuf')
  await switchToFourMenus(page) // the areas are in the four-menu Transactions (every-module menus are the default since 13 Dec)
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-inventory')).toBeVisible()
  await expect(page.getByTestId('tnav-finance')).toHaveCount(0)
  await expect(page.getByTestId('tnav-hr')).toHaveCount(0)
  await page.getByTestId('tnav-purchase').click()
  await expect(page.getByTestId('tnav-item-purchase-order')).toBeVisible()
  // the purchase bill and letters of credit are Finance's
  await expect(page.locator('[data-testid^="tnav-item-"]', { hasText: /Purchase Bill|Letter of Credit/ })).toHaveCount(0)
  await shot(page, 'mr-02-storekeeper-transactions')
  await signIn(page, 'mariam')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-hr')).toBeVisible()
  for (const g of ['sales', 'purchase', 'inventory', 'finance', 'crm']) await expect(page.getByTestId(`tnav-${g}`)).toHaveCount(0)
  await shot(page, 'mr-03-hr-transactions')
})

test('master cards: "+ New" on every list the role may add to, and it opens that list\'s New form', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/masters/finance')
  for (const m of ['accounts', 'payment-terms', 'bank-rules', 'currencies', 'cost-centre-master', 'bank-accounts']) await expect(page.getByTestId(`ms-new-${m}`)).toBeVisible()
  await shot(page, 'mr-04-finance-cards-new')
  await page.getByTestId('ms-new-payment-terms').click()
  await expect(page).toHaveURL(/#\/finance\/payment-terms/)
  await expect(page.getByText('New payment terms').last()).toBeVisible()
  await page.goto('/#/masters/finance')
  await page.getByTestId('ms-new-cost-centre-master').click()
  await expect(page.getByTestId('lm-cost_centre-name')).toBeVisible()
  // Finance may not add items or customers: no "+ New" on those cards
  await page.goto('/#/masters/home')
  await expect(page.getByTestId('ms-items')).toBeVisible()
  await expect(page.getByTestId('ms-new-items')).toHaveCount(0)
  // Sales: customers and price lists, not accounts
  await signIn(page, 'aisha')
  await page.goto('/#/masters/home')
  await expect(page.getByTestId('ms-new-customers')).toBeVisible()
  await expect(page.getByTestId('ms-new-price-lists')).toBeVisible()
  await expect(page.getByTestId('ms-new-units')).toHaveCount(0)
  await page.getByTestId('ms-new-price-lists').click()
  await expect(page).toHaveURL(/#\/sales\/price-lists/)
  await expect(page.locator('.modal:visible, .drawer:visible').first()).toBeVisible()
  await shot(page, 'mr-05-sales-new-price-list')
})

test('finance screens that were in no default menu are under Transactions › Finance (Statements of Account under Reports), and a long menu scrolls to its last entry', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await signIn(page, 'arjun')
  await switchToFourMenus(page) // the areas are in the four-menu Transactions (every-module menus are the default since 13 Dec)
  await page.getByTestId('topnav-transactions').click()
  await page.getByTestId('tnav-finance').click()
  for (const x of ['bank', 'vat', 'einvoicing', 'corporate-tax']) await expect(page.getByTestId(`tnav-item-${x}`)).toHaveCount(1)
  // Statements of Account is listed once, under Reports › Finance and VAT (13 Dec, one home per report)
  await expect(page.getByTestId('tnav-item-statements')).toHaveCount(0)
  const last = page.getByTestId('tnav-item-corporate-tax')
  await last.scrollIntoViewIfNeeded()
  expect(await last.evaluate(e => e.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
  await shot(page, 'mr-06-finance-menu-scrolled')
  await page.getByTestId('tnav-item-einvoicing').click()
  await expect(page).toHaveURL(/#\/finance\/einvoicing/)
  await expect(page.getByRole('heading', { name: 'E-Invoicing' }).first()).toBeVisible()
  await page.getByTestId('topnav-insights').click()
  await page.getByTestId('rarea-finance').click()
  await expect(page.getByTestId('rpane-finance').getByTestId('pnav-finance-statements')).toHaveCount(1)
  await expect(page.getByTestId('rpane-finance').getByTestId('pnav-finance-vat')).toHaveCount(0)
  await page.keyboard.press('Escape')
  // the storekeeper still has no Finance area
  await signIn(page, 'yousuf')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-finance')).toHaveCount(0)
})

test('BR-01 (owner, 13 Dec): List and Create stay beside each master while the menu is edited; the eye still hides one; Create only where the role may add', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  for (const m of ['customers', 'suppliers', 'accounts', 'bank-rules']) {
    await expect(page.getByTestId(`mnav-list-${m}`)).toBeVisible()
    await expect(page.getByTestId(`mnav-create-${m}`)).toBeVisible()
    await expect(page.getByTestId(`eye-masters-${m}`)).toBeVisible()
  }
  await shot(page, 'mr-05-edit-menu-list-create')
  // the eye still hides a master, List and Create go with it once editing is done; then it comes back
  await page.getByTestId('eye-masters-bank-rules').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  await expect(page.getByTestId('mnav-list-bank-rules')).toHaveCount(0)
  await expect(page.getByTestId('mnav-create-customers')).toBeVisible()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('mnav-finance').click()
  await page.getByTestId('eye-masters-bank-rules').click()
  // Create in Edit menu opens the master's New form, as outside it
  await page.getByTestId('mnav-create-customers').click()
  await expect(page.locator('aside.drawer').last()).toContainText('New customer')
  await page.keyboard.press('Escape')
  await page.getByTestId('menu-edit').click()
  await expect(page.getByTestId('menu-edit')).toHaveText(/^Edit menu$/)
  // Sales may list customers but not add accounts
  await signIn(page, 'aisha')
  await page.getByTestId('menu-edit').click()
  await page.getByTestId('topnav-masters').click()
  const fin = page.getByTestId('mnav-finance')
  if (await fin.count()) {
    await fin.click()
    await expect(page.getByTestId('mnav-list-customers')).toBeVisible()
    await expect(page.getByTestId('mnav-create-accounts')).toHaveCount(0)
    await shot(page, 'mr-06-edit-menu-sales')
  }
  await page.getByTestId('topnav-masters').click()
  await page.getByTestId('menu-edit').click()
})
