import { test, expect, type Locator, type Page } from '@playwright/test'
import { partyTab } from './party-helpers'

/* UI gap audit (8 Dec, server build). Every master dropdown a role may add to has "+ New …"; it opens a popup over the
   same document, the typed text stays, the new record is picked, the page does not reload, and the cursor goes back
   to the same dropdown. Buttons a role cannot use are not shown at all. Runs last; it makes its own records. */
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
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const modal = (page: Page) => page.locator('.modal').last()
/** Marks the page, so a reload (which would lose it) is caught. */
const markPage = (page: Page) => page.evaluate(() => { (window as unknown as { __noReload: number }).__noReload = 1 })
const notReloaded = async (page: Page) => expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload)).toBe(1)
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid'))
const chosen = (sel: Locator) => sel.locator('option:checked')
const uniq = () => Date.now().toString(36).slice(-4).toUpperCase()
/** n random capital letters starting with X (no real currency or country uses those), not one of `taken`. */
const letters = (n: number, taken: Set<string>) => { for (;;) { const c = 'X' + Array.from({ length: n - 1 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(''); if (!taken.has(c)) return c } }

test('owner: "+ New currency" on an invoice opens a popup over it; the currency is added, picked, the note kept, no reload, cursor back', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByRole('button', { name: 'New invoice' }).first().click()
  await expect(page.getByTestId('so-paper')).toBeVisible()
  await page.getByTestId('so-customer').selectOption({ label: 'Al Majaz Electrical Works' })
  await markPage(page)
  const cur = page.getByTestId('so-currency')
  await expect(cur.locator('option').first()).toHaveText('+ New currency…')
  await cur.selectOption('__new__')
  await expect(modal(page)).toContainText('New currency')
  await expect(page.getByTestId('so-paper')).toBeVisible() // the invoice stays in view under the popup
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Al Majaz Electrical Works')
  // a code the company does not have yet (KWD, BHD and JPY come with every new company), new on every run
  const have = new Set((await apiGet<{ list: string; code: string }[]>(page, '/list-values')).filter(v => v.list === 'currency').map(v => v.code))
  const code = letters(3, have), curName = `Gap audit dinar ${code}`
  await page.getByTestId('so-currency-new-code').fill(code)
  await page.getByTestId('so-currency-new-name').fill(curName)
  await shot(page, 'gap-01-new-currency-popup')
  await page.getByTestId('so-currency-new-save').click()
  await okToast(page, `${curName} (${code}) added to currencies`)
  await expect(modal(page)).toHaveCount(0)
  await expect(cur).toHaveValue(code)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Al Majaz Electrical Works')
  await notReloaded(page)
  expect(await focused(page)).toBe('so-currency')
  await shot(page, 'gap-02-new-currency-picked')
  // the Currencies & Rates master lists it, so it can be given a rate
  await page.keyboard.press('Escape')
  await page.goto('/#/finance/currencies')
  await expect(page.locator('main')).toContainText(curName)
})

test('owner: material request and RFQ offer "+ New warehouse"; a letter of credit offers "+ New supplier" and "+ New bank account"', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/requests')
  await page.getByRole('button', { name: /New material request/ }).first().click()
  const purpose = page.locator('main input[placeholder^="e.g. Site stock"]')
  await purpose.fill('Gap audit: site stock')
  await markPage(page)
  const wh = page.getByTestId('mr-wh')
  await wh.selectOption('__new__')
  await expect(page.locator('.drawer').last()).toContainText(/New warehouse/)
  const code = `GA${uniq()}`
  await page.getByTestId('wh-code').fill(code)
  await page.getByTestId('wh-name').fill(`Gap Audit Store ${code}`)
  await shot(page, 'gap-03-mr-new-warehouse')
  await page.getByTestId('wh-save').click()
  await expect(chosen(wh)).toHaveText(`Gap Audit Store ${code}`)
  await expect(purpose).toHaveValue('Gap audit: site stock')
  await notReloaded(page)
  expect(await focused(page)).toBe('mr-wh')
  await shot(page, 'gap-04-mr-warehouse-picked')
  await page.goto('/#/procurement/rfqs')
  await page.getByRole('button', { name: /New request for quotation/ }).first().click()
  await expect(page.getByTestId('rfq-wh').locator('option[value="__new__"]')).toHaveCount(1)
  await page.goto('/#/procurement/lcs')
  await page.getByTestId('lc-new').click()
  // 20 Dec: "+ New supplier" is offered on documents again (BR-07 is a company switch, off by default)
  await expect(page.getByTestId('lcf-supplier').locator('option[value="__new__"]')).toHaveCount(1)
  await expect(page.getByTestId('lcf-bank').locator('option[value="__new__"]')).toHaveText('+ New bank account…')
  await shot(page, 'gap-05-lc-new-supplier-bank')
})

test('owner: customer form offers "+ New price list" and the item form "+ New country"; both are picked once saved', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: /New customer/ }).first().click()
  const name = page.locator('.drawer').last().locator('input').first()
  await name.fill('Gap Audit Trading')
  await markPage(page)
  // BRD BR-04: the price list is in the customer's Finance section (round 3, 13 Dec: the Finance tab)
  await partyTab(page.locator('.drawer').last(), 'finance')
  const pl = page.getByTestId('party-price-list')
  await pl.selectOption('__new__')
  await expect(modal(page)).toContainText('New price list')
  await page.getByTestId('pl-name').fill(`Gap audit list ${uniq()}`)
  await page.getByTestId('pl-pct').fill('-5')
  await shot(page, 'gap-06-customer-new-price-list')
  await page.getByTestId('pl-create').click()
  await okToast(page, /Price list Gap audit list .* created/)
  await expect(chosen(pl)).toHaveText(/Gap audit list/)
  await expect(name).toHaveValue('Gap Audit Trading')
  await notReloaded(page)
  expect(await focused(page)).toBe('party-price-list')
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: /New item/ }).first().click()
  await page.locator('.drawer').last().getByTestId('item-form-tab-more').click() // optional fields are on the More tab (13 Dec)
  // was: optional fields folded under More details
  const origin = page.getByTestId('item-origin')
  await expect(origin.locator('option', { hasText: 'Vietnam (VN)' })).toHaveCount(1) // the built-in countries stay
  const countries = new Set((await apiGet<{ list: string; code: string }[]>(page, '/list-values')).filter(v => v.list === 'country').map(v => v.code))
  const cc = letters(2, new Set([...countries, 'VN', 'MV']))
  await origin.selectOption('__new__')
  await page.getByTestId('item-origin-new-code').fill(cc)
  await page.getByTestId('item-origin-new-name').fill(`Gap audit land ${cc}`)
  await shot(page, 'gap-07-item-new-country')
  await page.getByTestId('item-origin-new-save').click()
  await expect(chosen(origin)).toHaveText(`Gap audit land ${cc} (${cc})`)
  expect(await focused(page)).toBe('item-origin')
})

test('finance: a new ledger account offers "+ New group"; the group is created under the one chosen and picked', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/accounts')
  await page.locator('main').getByRole('button', { name: /New (ledger )?account/ }).first().click()
  await page.getByTestId('acc-name').fill('Gap audit fuel')
  const grp = page.getByTestId('acc-group')
  await grp.selectOption('__new__')
  await expect(modal(page)).toContainText('New account group')
  const name = `Gap audit vehicles ${uniq()}`
  await page.getByTestId('acc-group-new-name').fill(name)
  await shot(page, 'gap-11-account-new-group')
  await page.getByTestId('acc-group-new-save').click()
  await okToast(page, `Group ${name} created`)
  await expect(chosen(grp)).toHaveText(new RegExp(name))
  await expect(page.getByTestId('acc-name')).toHaveValue('Gap audit fuel')
  expect(await focused(page)).toBe('acc-group')
})

test('owner: the new-warehouse and bank-account forms offer "+ New branch"; finance and HR do not get it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/bank-accounts')
  await page.getByRole('button', { name: /New bank account/ }).first().click()
  await expect(page.getByTestId('bank-br').locator('option[value="__new__"]')).toHaveText('+ New branch…')
  await page.goto('/#/branches/locations')
  await page.getByRole('button', { name: /New warehouse/ }).first().click()
  await expect(page.getByTestId('wh-branch').locator('option[value="__new__"]')).toHaveText('+ New branch…')
  await shot(page, 'gap-08-warehouse-new-branch')
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank-accounts')
  await page.getByRole('button', { name: /New bank account/ }).first().click()
  await expect(page.getByTestId('bank-br').locator('option[value="__new__"]')).toHaveCount(0)
  await signIn(page, 'mariam')
  await page.goto('/#/hr/employees')
  await page.getByRole('button', { name: /New employee/ }).first().click()
  await expect(page.getByTestId('emp-branch').locator('option[value="__new__"]')).toHaveCount(0)
})

test('buttons a role cannot use are not shown: finance has no New invoice; sales has no "+ New currency" and no Edit on an item', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('main').getByRole('button', { name: 'New invoice' })).toHaveCount(0)
  await expect(page.locator('main').getByRole('button', { name: 'Receive payment' })).toBeVisible()
  await shot(page, 'gap-09-finance-no-new-invoice')
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  await expect(page.getByTestId('so-currency').locator('option[value="__new__"]')).toHaveCount(0)
  await expect(page.locator('.drawer button.btn-denied')).toHaveCount(0)
  await shot(page, 'gap-10-sales-order-no-denied-buttons')
  // and an item's profile has no Edit for the sales role
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/items')
  await page.getByRole('row', { name: /LED-12/ }).first().click()
  await page.getByTestId('item-profile').click()
  await expect(page.getByTestId('profile-print')).toBeVisible()
  await expect(page.getByTestId('profile-edit')).toHaveCount(0)
})

test('owner: screens that cannot save on the server yet are left out of the menus, the Transactions hub and the feature list; a link to one says so; Bank Rules stays', async ({ page }) => {
  await signIn(page, 'layla')
  // every one of them is built on the server now (9 Dec); the list stays so a screen hidden later is checked the same way
  const gone = [] as (readonly [string, string, string])[]
  // built on the server since (9 Dec): back in the menus, the hub and the feature list
  const back = [['procurement', 'landed-costs'], ['procurement', 'advances'], ['finance', 'customer-advances'], ['finance', 'recurring'], ['finance', 'amortization'], ['hr', 'claims'], ['hr', 'recruitment'], ['projects', 'estimates'], ['crm', 'leads'], ['crm', 'activities'], ['crm', 'campaigns'], ['crm', 'contacts']] as const
  // no menu entry links to any of them
  await page.goto('/#/transactions')
  await expect(page.locator('[data-testid^="tx-new-"]').first()).toBeVisible()
  for (const [m, p] of gone) await expect(page.locator(`a[href="#/${m}/${p}"]`)).toHaveCount(0)
  for (const label of ['Campaign', 'Landed Cost', 'Supplier Advance', 'Customer Advance', 'Expense Claim']) await expect(page.locator('main').getByText(label, { exact: true }).first()).toBeVisible()
  // the screens that do save are still there
  await expect(page.locator('main').getByText('Purchase Order', { exact: true }).first()).toBeVisible()
  await shot(page, 'gap-12-transactions-without-demo-only-screens')
  // an old link or bookmark lands on a clear note, not a form that cannot save
  for (const [m, p] of gone) {
    await page.goto(`/#/${m}/${p}`)
    await expect(page.locator('main')).toContainText('Not on the server yet')
  }
  for (const [m, p] of back) {
    await page.goto(`/#/${m}/${p}`)
    await expect(page.locator('main')).not.toContainText('Not on the server yet')
  }
  await shot(page, 'gap-13-old-link-not-on-server-yet')
  // Settings › Industry and features does not offer to switch them on
  await page.goto('/#/settings/company')
  await page.locator('[data-testid=features] summary').click()
  await expect(page.getByTestId('feature-procurement-orders')).toBeVisible()
  for (const [m, p] of gone) await expect(page.getByTestId(`feature-${m}-${p}`)).toHaveCount(0)
  for (const [m, p] of back) await expect(page.getByTestId(`feature-${m}-${p}`)).toHaveCount(1)
  // Bank Rules, which the client asked for by name, still opens
  await page.goto('/#/finance/bank-rules')
  await expect(page.locator('h1')).toContainText(/Bank Rules/i)
})
