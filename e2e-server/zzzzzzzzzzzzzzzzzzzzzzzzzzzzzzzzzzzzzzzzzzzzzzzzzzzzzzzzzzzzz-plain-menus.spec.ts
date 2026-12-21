import { test, expect, type Page, type Browser, devices } from '@playwright/test'

/* Report step 5 (21 Dec): plain menu names and Quick Actions groups.
   - The Owner's top bar reads Lists, All documents, Sell, Buy & Stock, Money & Contacts, HR & Payroll, Reports and
     Settings; each menu opens with one plain line on what lives there.
   - Every old address still opens its screen, the shortened ones too.
   - A menu saved before this change keeps its own names, hidden screens and pins; only untouched default names change.
   - Quick Actions: Sell, Buy, Stock, Money and Reports first, the most used first, each screen once.
   - Sales, Finance, Warehouse and HR see only their own screens, under the new names.
   - iPhone and Android sizes, and Arabic. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const NAMES = ['Lists', 'All documents', 'Sell, Buy & Stock', 'Money & Contacts']
const OLD = ['Masters', 'Transactions', 'Operations', 'Finance & Relationships']
const topText = async (page: Page) => (await page.locator('nav.topnav [data-testid^="topnav-"]').allInnerTexts()).map(x => x.trim())

test('the Owner sees the plain names, and each menu opens with its line', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home'); await settle(page)
  const names = await topText(page)
  for (const n of [...NAMES, 'HR & Payroll', 'Reports', 'Settings']) expect(names).toContain(n)
  for (const o of OLD) expect(names).not.toContain(o)
  await shot(page, 'pm-01-top-bar')
  const lines: Record<string, RegExp> = { masters: /Customers, suppliers, items/, transactions: /Find any document/, operations: /Quotes, orders, invoices/, money: /Receipts, payments, bank/ }
  for (const [id, line] of Object.entries(lines)) {
    await page.getByTestId(`topnav-${id}`).click()
    await expect(page.getByTestId(`tn-line-${id}`)).toHaveText(line)
    if (id === 'operations') await shot(page, 'pm-02-sell-buy-stock-menu')
    if (id === 'masters') await shot(page, 'pm-03-lists-menu')
    await page.getByTestId(`topnav-${id}`).click()
  }
  // the button says the same line when hovered
  await expect(page.getByTestId('topnav-money')).toHaveAttribute('title', /Receipts, payments, bank/)
})

test('every old address still opens its screen, the shortened ones too', async ({ page }) => {
  await signIn(page, 'layla')
  const go = async (hash: string, heading: RegExp) => { await page.goto(`/${hash}`); await settle(page); await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(heading) }
  await go('#/sales/quotations', /Quotations/)
  await go('#/sales/invoices', /Invoices/)
  await go('#/procurement/orders', /Purchase Orders/)
  await go('#/finance/bills', /Bills|Purchase/)
  await go('#/procurement/bills', /Bills|Purchase/)
  await go('#/finance/receipts', /Receipts/)
  await go('#/inventory/transfers', /Transfer/)
  await go('#/sales/customers', /Customers/)
  await go('#/masters/home', /All lists/)
  await go('#/transactions/home', /All documents/)
  await expect(page.getByTestId('breadcrumbs')).toBeVisible()
  await shot(page, 'pm-04-all-documents')
})

test('a menu saved before keeps its own names, hidden screens and pins; only untouched default names change', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    if (sessionStorage.getItem('pm-seeded')) return
    sessionStorage.setItem('pm-seeded', '1')
    localStorage.setItem('qanat.prefs', JSON.stringify({
      sections: [
        { id: 'masters', label: 'Masters', modules: ['masters'] }, { id: 'transactions', label: 'Transactions', modules: ['transactions'] },
        { id: 'operations', label: 'Our shop floor', modules: ['inventory', 'procurement', 'sales', 'projects', 'manufacturing'] },
        { id: 'money', label: 'Finance & Relationships', modules: ['finance', 'crm'] }, { id: 'people', label: 'People', modules: ['hr'] },
        { id: 'insights', label: 'Insights', modules: ['reports'] }, { id: 'setup', label: 'Setup', modules: ['branches', 'settings'] },
      ],
      hidden: [], hiddenPages: ['sales:pos'], pinned: ['inventory:transfers'], quickCreate: ['transfer', 'po', 'so', 'invoice', 'bill', 'item'],
      defaultBranch: 'all', landing: 'reports', sidebarCollapsed: false, presentation: false, branch: 'all', warehouse: 'all', demoGuide: false, navLayout: 'top', currentUser: 'u1', v: 6, menu: 'full',
    }))
  })
  await signIn(page, 'layla')
  await page.goto('/#/reports/home'); await settle(page)
  const names = await topText(page)
  expect(names).toContain('Our shop floor')
  expect(names).toContain('Lists')
  expect(names).toContain('All documents')
  expect(names).toContain('Money & Contacts')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('qanat.prefs') ?? '{}'))
  expect(saved.v).toBe(7)
  expect(saved.hiddenPages).toEqual(['sales:pos'])
  expect(saved.pinned).toEqual(['inventory:transfers'])
  expect(saved.quickCreate).toEqual(['transfer', 'po', 'so', 'invoice', 'bill', 'item'])
  expect(saved.sections.map((s: { id: string }) => s.id)).toEqual(['masters', 'transactions', 'operations', 'money', 'people', 'insights', 'setup'])
  await shot(page, 'pm-05-saved-menu-kept')
  await ctx.close()
})

test('Quick Actions: Sell, Buy, Stock, Money and Reports first, the most used first, each screen once', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home'); await settle(page)
  await page.getByTestId('quick-actions').click()
  const panel = page.getByTestId('quick-panel')
  await expect(panel).toBeVisible()
  const tabs = (await panel.locator('.qa-tabs [role="tab"]').allInnerTexts()).map(x => x.trim())
  expect(tabs.slice(0, 7)).toEqual(['All', 'Favourites', 'Sell', 'Buy', 'Stock', 'Money', 'Reports'])
  await page.getByTestId('quick-tab-Sell').click()
  const sell = panel.locator('section.qa-sec').first()
  const firstFour = (await sell.locator('.qa-open .qa-label').allInnerTexts()).slice(0, 4)
  expect(firstFour).toEqual(['Sales Invoice', 'Sales Order', 'Quotation', 'Customer Receipt'])
  await shot(page, 'pm-06-quick-sell')
  await page.getByTestId('quick-tab-Buy').click()
  expect((await panel.locator('section.qa-sec').first().locator('.qa-open .qa-label').allInnerTexts()).slice(0, 4)).toEqual(['Purchase Order', 'Goods Receipt (GRN)', 'Purchase Bill', 'Supplier Payment'])
  // each screen once in the areas: the receipt is under Sell, not also under Money
  await page.getByTestId('quick-tab-Money').click()
  await expect(panel.getByTestId('quick-open-tx:receipt')).toHaveCount(0)
  await expect(panel.getByTestId('quick-open-tx:journal')).toBeVisible()
  // New still starts a record straight away
  await page.getByTestId('quick-tab-Sell').click()
  await panel.getByTestId('quick-new-tx:quotation').click()
  await expect(page.locator('.drawer').last()).toBeVisible()
})

for (const [who, role, sees, hides] of [
  ['aisha', 'Sales', 'Sell, Buy & Stock', 'HR & Payroll'],
  ['arjun', 'Finance', 'Money & Contacts', 'Settings'],
  ['yousuf', 'Warehouse', 'Sell, Buy & Stock', 'HR & Payroll'],
  ['mariam', 'HR', 'HR & Payroll', 'Money & Contacts'],
] as const)
  test(`${role} (${who}) sees only their own menus, under the new names`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/reports/home'); await settle(page)
    const names = await topText(page)
    expect(names).toContain(sees)
    expect(names).not.toContain(hides)
    for (const o of OLD) expect(names).not.toContain(o)
    await shot(page, `pm-07-${role.toLowerCase()}`)
  })

const phone = async (browser: Browser, dev: object, name: string) => {
  const ctx = await browser.newContext({ ...dev, baseURL: test.info().project.use.baseURL })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  await page.goto('/#/reports/home'); await settle(page)
  await page.getByTestId('mtab-menu').click()
  const sheet = page.locator('.mob-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText('Lists')
  for (const o of ['Masters', 'Finance & Relationships']) await expect(sheet).not.toContainText(new RegExp(`^${o}$|\\b${o}\\b(?! ›)`))
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(w).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth) + 1)
  await shot(page, `pm-08-${name}`)
  await ctx.close()
}
test('iPhone size: the menu sheet uses the plain names', async ({ browser }) => phone(browser, IPHONE, 'iphone'))
test('Android size: the menu sheet uses the plain names', async ({ browser }) => phone(browser, ANDROID, 'android'))

test('Arabic: the plain names and lines read in Arabic, right to left', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/home'); await settle(page)
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const names = await topText(page)
  expect(names).toContain('القوائم')
  expect(names).toContain('كل المستندات')
  expect(names).toContain('البيع والشراء والمخزون')
  await page.getByTestId('topnav-money').click()
  await expect(page.getByTestId('tn-line-money')).toContainText('المقبوضات')
  await shot(page, 'pm-09-arabic')
  await page.getByTestId('topnav-money').click()
  await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
