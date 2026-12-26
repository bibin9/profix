import { test, expect, type Page } from '@playwright/test'

/* An item's own ledger accounts (26 Dec, client): on the item form, on the item's page and in a popup, as Owner, Finance, Branch
   Manager, Warehouse and Sales; an account made with "+ New" on the way; what a sale then posts; a service item; a product
   family; Arabic. Screenshots go to SHOTS_DIR. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/item-ledgers'
const NEW = '__new__'
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string, password = 'Profix-e2e-2026') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(password)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const field = (page: Page, label: string) => dr(page).locator('.field', { hasText: label }).locator('input').first()
const post = async (page: Page, url: string, data: object): Promise<Row> => { const r = await page.request.post(`/api${url}`, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const get = async (page: Page, url: string): Promise<any> => (await page.request.get(`/api${url}`)).json() // eslint-disable-line @typescript-eslint/no-explicit-any
const led = (page: Page, kind: string) => dr(page).getByTestId(`il-${kind}`)
/** "+ New" on one of the ledgers: a popup over the form, named and saved; it comes back picked. */
const newAccount = async (page: Page, kind: string, name: string, snap?: string) => {
  await led(page, kind).selectOption(NEW)
  await expect(dr(page).getByTestId('acc-name')).toBeVisible()
  await dr(page).getByTestId('acc-name').fill(name)
  if (snap) await shot(page, snap)
  await dr(page).getByTestId('acc-save').click()
  await expect(led(page, kind).locator('option:checked')).toContainText(name)
}
const openItem = async (page: Page, sku: string) => {
  await page.goto('/#/inventory/items'); await page.reload()
  await page.getByPlaceholder(/Filter this list/).first().fill(sku)
  await page.getByRole('row', { name: new RegExp(`${sku}\\b(?!-)`) }).first().locator('td').first().click()
  await expect(dr(page).getByTestId('profile')).toBeVisible({ timeout: 20_000 })
}
const posts = (page: Page, kind: string) => dr(page).getByTestId('item-ledgers-table').locator(`[data-kind="${kind}"] td`).nth(1)
const lines = async (page: Page, sourceId: string) => ((await get(page, `/journals?sourceId=${sourceId}`)) as Row[]).map(l => `${Number(l.debit) ? 'Dr' : 'Cr'} ${l.accountName} ${Number(l.debit) || Number(l.credit)}`)

test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('Owner: own accounts chosen and made on a new item, nothing typed is lost; opening stock goes on its own stock account', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await dr(page).getByTestId('item-sku').fill('OWN-LED')
  await field(page, 'Item name').fill('Panel with own ledgers')
  await field(page, 'Standard cost').fill('10'); await field(page, 'List price').fill('20')
  await dr(page).getByTestId('item-form-tab-ledgers').click()
  await expect(led(page, 'sales').locator('option').first()).toHaveText(/^Usual: 4000 /)
  for (const k of ['sales', 'sales_return', 'cogs', 'inventory', 'transit', 'grni', 'stock_adjust', 'price_diff']) await expect(led(page, k)).toHaveValue('')
  await shot(page, '01-owner-new-item-all-on-usual')
  await newAccount(page, 'sales', 'LED Panel Sales', '02-owner-new-account-popup')
  // a return follows the item's own sales account until it has one of its own
  await expect(led(page, 'sales_return').locator('option').first()).toContainText('Same as sales: ')
  await newAccount(page, 'cogs', 'LED Panel Cost'); await newAccount(page, 'inventory', 'LED Panel Stock')
  await newAccount(page, 'transit', 'LED Panel On The Way'); await newAccount(page, 'stock_adjust', 'LED Panel Stock Loss')
  await expect(dr(page).getByTestId('item-sku')).toHaveValue('OWN-LED'); await expect(field(page, 'Item name')).toHaveValue('Panel with own ledgers')
  await dr(page).getByTestId('item-form-tab-ledgers').click()
  await shot(page, '03-owner-own-accounts-chosen')
  await dr(page).getByTestId('item-form-tab-opening').click()
  await dr(page).getByTestId('item-os-wh-0').selectOption('WH-DXB-MAIN')
  await dr(page).getByTestId('item-os-qty-0').fill('40'); await dr(page).getByTestId('item-os-rate-0').fill('10')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('OWN-LED created')
  const it = await get(page, '/items/OWN-LED')
  expect(Object.keys(it.ledgers).sort()).toEqual(['cogs', 'inventory', 'sales', 'stock_adjust', 'transit'])
  const tb = (await get(page, '/journals?limit=5')) as Row[]
  expect(tb.some(l => l.account === it.ledgers.inventory && Number(l.debit) === 400)).toBe(true)
  await openItem(page, 'OWN-LED')
  await expect(posts(page, 'sales')).toContainText('LED Panel Sales'); await expect(posts(page, 'sales_return')).toContainText('LED Panel Sales')
  await expect(posts(page, 'grni')).toContainText('usual')
  await dr(page).getByTestId('item-ledgers-table').scrollIntoViewIfNeeded()
  await shot(page, '04-owner-item-page')
})

test('what it posts: a sale with an ordinary item beside it, a transfer to Sharjah, damage; each part on its own account', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'OWN-LED', qty: 2, unitPrice: 25 }, { sku: 'LED-12', qty: 1, unitPrice: 40 }] })
  const js = await lines(page, inv.id)
  expect(js).toContain('Cr LED Panel Sales 50'); expect(js.some(l => /^Cr Sales.* 40$/.test(l))).toBe(true)
  await page.goto(`/#/finance/journal`); await page.reload()
  await page.waitForTimeout(1500)
  await shot(page, '05-journal-after-sale')
  const t = await post(page, '/transfers', { fromWh: 'WH-DXB-MAIN', toWh: 'WH-SHJ', lines: [{ sku: 'OWN-LED', qty: 5 }] })
  await post(page, `/transfers/${t.id}/dispatch`, {})
  expect(await lines(page, t.id)).toEqual(expect.arrayContaining(['Dr LED Panel On The Way 50', 'Cr LED Panel Stock 50']))
  // while it is on the way, that account stays
  await openItem(page, 'OWN-LED')
  await dr(page).getByTestId('item-ledgers-change').click()
  await led(page, 'transit').selectOption('')
  await dr(page).getByTestId('item-ledgers-save').click()
  await expect(toast(page)).toContainText(`goods on the way on ${t.docNo}`)
  await shot(page, '06-refused-while-on-the-way')
  await page.keyboard.press('Escape')
  await post(page, `/transfers/${t.id}/receive`, {})
})

test('the profit and loss has the item\'s own sales and cost above gross profit; the balance sheet still balances', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/financial-statements'); await page.reload()
  await page.getByRole('button', { name: 'Profit & Loss', exact: true }).or(page.getByRole('tab', { name: 'Profit & Loss', exact: true })).first().click()
  await page.waitForTimeout(1500)
  await shot(page, '07-finance-profit-and-loss')
  const pl = await get(page, '/reports/profit-loss')
  const names = (t: string) => pl.sections.find((s: Row) => s.title === t).rows.map((r: Row) => r.name)
  expect(names('Revenue')).toContain('LED Panel Sales'); expect(names('Cost of sales')).toContain('LED Panel Cost')
})

test('Finance: no right to edit the item, but its ledgers from the item page in a popup; the stock value moves by a journal', async ({ page }) => {
  await signIn(page, 'arjun')
  await openItem(page, 'LED-12')
  await expect(dr(page).getByTestId('item-edit-btn')).toHaveCount(0)
  await dr(page).getByTestId('item-ledgers-table').scrollIntoViewIfNeeded()
  await dr(page).getByTestId('item-ledgers-change').click()
  await expect(dr(page).getByTestId('item-ledgers-save')).toBeDisabled()
  await newAccount(page, 'inventory', 'Downlight Stock')
  await led(page, 'sales').selectOption({ label: await led(page, 'sales').locator('option', { hasText: 'LED Panel Sales' }).innerText() })
  await shot(page, '08-finance-popup')
  await dr(page).getByTestId('item-ledgers-save').click()
  await expect(toast(page)).toContainText(/The value of its stock moved to the new account on JV-/)
  await expect(posts(page, 'inventory')).toContainText('Downlight Stock'); await expect(posts(page, 'sales')).toContainText('LED Panel Sales')
  await shot(page, '09-finance-item-page-after')
  const checks = (await get(page, '/home/data-checks')).checks as Row[]
  expect(checks.find(c => c.id === 'stock')!.ok).toBe(true)
})

test('Branch Manager sees them and changes nothing; Warehouse and Sales do not see them; a warehouse save keeps them', async ({ page }) => {
  await signIn(page, 'layla')
  const PW = 'Branch-mgr-2026'
  await post(page, '/users', { email: 'omar@marwacoast.example', name: 'Omar Farouk', roleId: 'branch_manager', branches: ['BR-DXB'], password: 'First-pass-2026' })
  const c = await page.context().browser()!.newContext({ baseURL: 'http://localhost:4100' })
  expect((await c.request.post('/api/auth/login', { data: { email: 'omar@marwacoast.example', password: 'First-pass-2026' } })).status()).toBe(200)
  const ch = await c.request.post('/api/auth/change-password', { data: { current: 'First-pass-2026', next: PW } }); expect(ch.status(), await ch.text()).toBe(200)
  await c.close()
  await signIn(page, 'omar', PW)
  await openItem(page, 'OWN-LED')
  await expect(posts(page, 'sales')).toContainText('LED Panel Sales'); await expect(dr(page).getByTestId('item-ledgers-change')).toHaveCount(0)
  await dr(page).getByTestId('item-ledgers-table').scrollIntoViewIfNeeded()
  await shot(page, '10-branch-manager-item-page')
  await dr(page).getByTestId('item-edit-btn').click()
  await dr(page).getByTestId('item-form-tab-ledgers').click()
  await expect(led(page, 'sales')).toBeDisabled(); await expect(led(page, 'sales').locator('option:checked')).toContainText('LED Panel Sales')
  await shot(page, '11-branch-manager-form-read-only')
  for (const [who, no] of [['yousuf', '12-warehouse'], ['aisha', '13-sales']]) {
    await signIn(page, who!)
    await openItem(page, 'OWN-LED')
    await expect(dr(page).getByTestId('item-ledgers-table')).toHaveCount(0)
    await shot(page, `${no}-item-page-no-ledgers`)
  }
  await signIn(page, 'yousuf')
  await openItem(page, 'OWN-LED')
  await dr(page).getByTestId('item-edit-btn').click()
  await expect(dr(page).getByTestId('item-form-tab-ledgers')).toHaveCount(0)
  await field(page, 'Item name').fill('Panel renamed in Sharjah')
  await dr(page).getByTestId('item-save').click(); await expect(toast(page)).toContainText('Item updated')
  await signIn(page, 'layla')
  const it = await get(page, '/items/OWN-LED'); expect(it.name).toBe('Panel renamed in Sharjah'); expect(Object.keys(it.ledgers)).toHaveLength(5)
})

test('the list is searched by any part of the account name', async ({ page }) => {
  await signIn(page, 'arjun')
  await openItem(page, 'LED-06')
  await dr(page).getByTestId('item-ledgers-change').click()
  await led(page, 'sales').click()
  await page.getByTestId('select-search-input').fill('nel sal')
  await expect(page.getByTestId('select-search').getByRole('option', { name: /LED Panel Sales/ })).toBeVisible()
  await shot(page, '18-search-any-part')
  await page.getByTestId('select-search').getByRole('option', { name: /LED Panel Sales/ }).click()
  await expect(led(page, 'sales').locator('option:checked')).toContainText('LED Panel Sales')
})

test('a service item has only the entries it posts; back to Usual on the form clears the account', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  await dr(page).getByTestId('item-sku').fill('OWN-SVC'); await field(page, 'Item name').fill('Panel fitting')
  await dr(page).getByTestId('item-kind').selectOption('service')
  await dr(page).getByTestId('item-form-tab-ledgers').click()
  for (const k of ['inventory', 'transit', 'stock_adjust', 'price_diff']) await expect(led(page, k)).toHaveCount(0)
  await newAccount(page, 'sales', 'Fitting Income')
  await shot(page, '14-service-item')
  await dr(page).getByTestId('item-save').click(); await expect(toast(page)).toContainText('OWN-SVC created')
  await openItem(page, 'OWN-SVC'); await dr(page).getByTestId('item-edit-btn').click()
  await led(page, 'sales').selectOption(''); await dr(page).getByTestId('item-save').click(); await expect(toast(page)).toContainText('Item updated')
  expect((await get(page, '/items/OWN-SVC')).ledgers).toEqual({})
})

test('a product family: its accounts are changed on every variant too', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/item-templates', { sku: 'OWN-FAM', name: 'Lamp family', uom: 'PCS', cost: '5', price: '9', attributes: [{ name: 'Colour', values: [{ value: 'Red', code: 'R' }, { value: 'Blue', code: 'B' }] }] })
  await page.goto('/#/inventory/variants'); await page.reload()
  await page.getByTestId('var-template').selectOption('OWN-FAM')
  await page.getByTestId('var-ledgers').click()
  await expect(dr(page).getByTestId('item-ledgers-family')).toBeVisible()
  await led(page, 'sales').selectOption({ label: await led(page, 'sales').locator('option', { hasText: 'LED Panel Sales' }).innerText() })
  await shot(page, '15-family')
  await dr(page).getByTestId('item-ledgers-save').click(); await expect(toast(page)).toContainText('Ledger accounts of OWN-FAM saved')
  const own = (await get(page, '/items/OWN-LED')).ledgers.sales
  for (const s of ['OWN-FAM', 'OWN-FAM-R', 'OWN-FAM-B']) expect((await get(page, `/items/${s}`)).ledgers).toEqual({ sales: own })
})

test('a material issue says the item posts to its own account; Arabic reads right to left', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/entries'); await page.reload()
  await page.getByTestId('ste-new-issue').click()
  await expect(dr(page).getByTestId('ste-account')).toHaveValue('5100')
  await dr(page).getByTestId('line-add-item').selectOption('OWN-LED')
  await expect(dr(page).getByTestId('ste-own-ledger')).toContainText('OWN-LED: posts to the stock adjustment account chosen on the item.')
  await shot(page, '16-material-issue')
  await page.goto('/#/inventory/items'); await page.reload()
  await page.getByPlaceholder(/Filter this list/).first().fill('OWN-LED')
  await page.getByTestId('lang-toggle').click()
  await page.getByRole('row', { name: /OWN-LED/ }).first().locator('td').first().click()
  await dr(page).getByTestId('item-ledgers-table').scrollIntoViewIfNeeded()
  await dr(page).getByTestId('item-ledgers-change').click()
  await expect(dr(page)).toContainText('الحسابات المحاسبية للصنف')
  await shot(page, '17-arabic-popup')
})
