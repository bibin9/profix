import { test, expect, devices, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* 28 Dec (client): "Can we add help if have any doubt on process or for any creations like an FAQ or assistance".
   - Help on any screen starts with a question box and the questions people ask there; the screen's own help stays under it.
   - Every form and document has a ? that opens its help over it: what was typed stays, Esc and the browser's back close only
     the help, and nothing in it leaves the form or marks it as changed.
   - Each role is answered; what is done on a screen the role does not open says so, without steps or a button.
   - The manual has the FAQ, and answers a question typed in its search. Find a process understands a question too.
   - Arabic, and a phone (390 and 360 wide): nothing runs off the screen. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const panel = (page: Page) => page.getByTestId('help-panel')
const formPanel = (page: Page) => page.getByTestId('form-help-panel')
const form = (page: Page) => page.locator('.drawer-wrap:not(.form-help-wrap) .drawer').last()
const answer = (page: Page) => page.getByTestId('ask-answer')
const ask = (page: Page, q: string) => page.getByTestId('ask-input').fill(q)
/** To another screen the way a menu goes there, so the browser's back has the first one to go back to. */
const goTo = (page: Page, hash: string) => page.evaluate(h => { location.hash = h }, hash)
const openHelp = async (page: Page, route: string) => { await page.goto(route); await page.getByTestId('help-btn').click(); await expect(panel(page)).toBeVisible() }
/** Nothing in the help is cut off at the sides or wider than its box. */
const spills = (page: Page, sel: string) => page.evaluate(s => {
  const w = document.documentElement.clientWidth, out: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>(`${s} *`)) { const r = el.getBoundingClientRect(); if (r.width && (r.right > w + 1 || r.left < -1 || (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'hidden'))) out.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${Math.round(r.left)}-${Math.round(r.right)}`) }
  return out
}, sel)

test('owner: ask on a screen, read the answer, open the screen it is done on', async ({ page }) => {
  await signIn(page, 'layla')
  await openHelp(page, '/#/sales/invoices')
  await expect(page.getByTestId('ask-faq-new-invoice')).toBeVisible()
  await expect(panel(page).locator('.help-purpose')).toBeVisible()
  await expect(page.getByTestId('help-keys')).toBeAttached()
  await shot(page, 'help-01-panel')
  await ask(page, 'how do i return goods')
  await expect(answer(page).locator('h3')).toHaveText('A customer returned goods. What do I do?')
  await expect(answer(page).locator('.help-clicks li').first()).toBeVisible()
  await expect(panel(page).locator('.help-purpose')).toHaveCount(0)
  await shot(page, 'help-02-answer')
  // another answer, then back to the help of the screen
  await page.getByTestId('ask-other').filter({ hasText: 'return goods to a supplier' }).click()
  await expect(answer(page).locator('h3')).toHaveText('How do I return goods to a supplier?')
  await page.getByTestId('ask-back').click()
  await expect(page.getByTestId('ask-input')).toHaveValue('')
  await expect(panel(page).locator('.help-purpose')).toBeVisible()
  // nothing invented
  await ask(page, 'xyzzy plugh')
  await expect(page.getByTestId('ask-none')).toBeVisible()
  await expect(page.getByTestId('ask-assist')).toBeVisible()
  await shot(page, 'help-03-no-answer')
  await ask(page, 'how can i pay a suplier')
  await expect(answer(page).locator('h3')).toHaveText('How do I pay a supplier?')
  await page.getByTestId('ask-open').click()
  await expect(panel(page)).toHaveCount(0)
  await expect(page).toHaveURL(/finance\/supplier-payments/)
})

test('the ? on a form: help over it, and the form keeps everything', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/quotations')
  await expect(page.getByTestId('help-btn')).toBeVisible()
  await goTo(page, '/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  // help read and closed on a form nobody has typed on: it closes without asking
  await page.getByTestId('form-help').click()
  await expect(formPanel(page).locator('.ask-first h4')).toBeVisible()
  await ask(page, 'credit hold')
  await expect(answer(page).locator('h3')).toHaveText('Why is a sales order on credit hold?')
  await page.keyboard.press('Escape')
  await expect(formPanel(page)).toHaveCount(0)
  await expect(form(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  // typed, then help: every value is still there
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  await addItem(form(page), 'LED-12')
  const qty = form(page).getByTestId('qty-LED-12')
  await qty.fill('7')
  await page.getByTestId('form-help').click()
  await expect(formPanel(page)).toBeVisible()
  await shot(page, 'help-04-form')
  await ask(page, 'how do i add a new customer')
  await expect(answer(page).locator('h3')).toHaveText('How do I add a new customer?')
  await expect(page.getByTestId('ask-open')).toHaveCount(0)
  await shot(page, 'help-05-form-answer')
  await page.goBack()
  await expect(formPanel(page)).toHaveCount(0)
  await expect(qty).toHaveValue('7')
  // a click beside it closes it too
  await page.getByTestId('form-help').click()
  await page.mouse.click(40, 500)
  await expect(formPanel(page)).toHaveCount(0)
  await expect(qty).toHaveValue('7')
})

test('the ? is on the forms that create things, and on a saved document', async ({ page }) => {
  await signIn(page, 'layla')
  const forms: [string, RegExp, string][] = [
    ['/#/crm/customers', /New customer/, 'Add a customer'], ['/#/crm/suppliers', /New supplier/, 'Add a supplier'], ['/#/inventory/items', /New item/, 'Add an item'],
    ['/#/sales/quotations', /New quotation|Direct quot/, 'Make a quotation'], ['/#/procurement/orders', /New purchase order/, 'Order from a supplier'], ['/#/finance/journal', /New journal entry/, 'Find or add an entry'],
    ['/#/inventory/transfers', /New transfer/, 'Send stock'], ['/#/hr/employees', /New employee/, 'Add an employee'],
  ]
  for (const [route, button, title] of forms) {
    await page.goto(route)
    await page.getByRole('button', { name: button }).first().click()
    await page.getByTestId('form-help').click()
    await expect(formPanel(page).locator('.ask-first h4'), route).toHaveText(title)
    await page.getByTestId('form-help-close').click()
    await expect(formPanel(page)).toHaveCount(0)
    await expect(form(page), route).toBeVisible()
    // New employee closes with its Cancel only, as before
    if (route === '/#/hr/employees') await page.getByTestId('emp-pop').getByRole('button', { name: 'Cancel' }).first().click()
    else await page.keyboard.press('Escape')
    await expect(page.locator('.drawer'), route).toHaveCount(0)
  }
  // a saved draft: what happens next
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  const customer = await page.getByTestId('so-customer').locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && !v.startsWith('__'))!)
  await page.getByTestId('so-customer').selectOption(customer)
  await addItem(form(page), 'LED-12')
  await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-save')).toHaveCount(0)
  await page.getByTestId('form-help').click()
  await expect(formPanel(page).locator('.help-purpose')).toBeVisible()
  await shot(page, 'help-06-document')
})

test('the ? on the popups that create something, over the form they open from', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [route, button, title] of [['/#/settings/users', /Add user/, 'Add a person'], ['/#/sales/price-lists', /New price list/, 'Set up a list'], ['/#/inventory/categories', /New category/, 'Add a category or subcategory']] as const) {
    await page.goto(route)
    await page.getByRole('button', { name: button }).first().click()
    const pop = page.locator('.modal')
    await pop.locator('input').first().fill('Typed before help')
    await pop.getByTestId('form-help').click()
    await expect(formPanel(page).locator('.ask-first h4'), route).toHaveText(title)
    if (button.source === 'New category') await shot(page, 'help-15-popup')
    await page.keyboard.press('Escape')
    await expect(formPanel(page)).toHaveCount(0)
    await expect(pop.locator('input').first(), route).toHaveValue('Typed before help')
  }
})

for (const [who, route, q, title, locked] of [
  ['arjun', '/#/finance/receipts', 'customer paid me by cheque', 'How do I record a post-dated cheque?', false],
  ['yousuf', '/#/inventory/transfers', 'how do i recieve a transfer', 'How do I receive a stock transfer?', false],
  ['aisha', '/#/sales/orders', 'how do i pay a supplier', 'How do I pay a supplier?', true],
  ['mariam', '/#/hr/employees', 'how to run salary', 'How do I run the monthly payroll?', false],
] as const) test(`${who}: is answered for their own work${locked ? ', and told who does the rest' : ''}`, async ({ page }) => {
  await signIn(page, who)
  await openHelp(page, route)
  await ask(page, q)
  await expect(answer(page).locator('h3')).toHaveText(title)
  await expect(page.getByTestId('ask-locked')).toHaveCount(locked ? 1 : 0)
  await expect(answer(page).locator('.help-clicks')).toHaveCount(locked ? 0 : 1)
  await expect(page.getByTestId('ask-open')).toHaveCount(locked ? 0 : 1)
  await shot(page, `help-07-${who}`)
})

test('the manual has the FAQ and answers a question; Find a process understands one', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/help')
  await page.getByTestId('help-toc-faq').click()
  await page.getByTestId('manual-faq-save-submit').locator('summary').click()
  await expect(page.getByTestId('manual-faq-save-submit')).toContainText('Save keeps a draft')
  await shot(page, 'help-08-manual-faq')
  await page.getByTestId('help-search').fill('how do i count stock')
  await expect(answer(page).locator('h3')).toHaveText('How do I count the stock and correct differences?')
  await expect(page.getByTestId('help-empty')).toHaveCount(0)
  await page.getByTestId('help-search').fill('invoice')
  await expect(answer(page)).toHaveCount(0)
  await page.getByTestId('find-process').click()
  await page.getByTestId('find-process-input').fill('how do i give a discount to one customer')
  await page.getByTestId('find-process-hit-ask:faq:special-price').click()
  await expect(page.getByTestId('find-process-say')).toContainText('customer price')
  await shot(page, 'help-09-find-process')
  await page.getByTestId('find-process-back').click()
  await page.getByTestId('find-process-input').fill('xyzzy nothing')
  await expect(page.getByTestId('find-process-empty')).toBeVisible()
})

test('Arabic: asked and answered right to left', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) })
  await signIn(page, 'layla')
  await openHelp(page, '/#/procurement/orders')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.getByTestId('ask-faq-new-po')).toBeVisible()
  await ask(page, 'كيف أرجع بضاعة إلى مورد')
  await expect(answer(page).locator('h3')).toHaveText('كيف أُرجع بضاعة إلى مورّد؟')
  expect(await spills(page, '.help-drawer')).toEqual([])
  await shot(page, 'help-10-arabic')
})

for (const [name, width, height] of [['iphone', 390, 844], ['android', 360, 800]] as const) test(`phone ${name}: help, a form's ? and its answers fit`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'aisha')
  await openHelp(page, '/#/sales/quotations')
  expect(await spills(page, '.help-drawer')).toEqual([])
  await shot(page, `help-11-${name}-panel`)
  await ask(page, 'customer wants a discount')
  await expect(answer(page)).toBeVisible()
  expect(await spills(page, '.help-drawer')).toEqual([])
  await shot(page, `help-12-${name}-answer`)
  await page.getByTestId('help-close').click()
  await goTo(page, '/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  await expect(page.getByTestId('form-help')).toBeVisible()
  // level with the buttons beside it
  const mid = (id: string) => page.getByTestId(id).evaluate(e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2 })
  expect(Math.abs(await mid('form-help') - await mid('drawer-close'))).toBeLessThan(2)
  expect(await spills(page, '.drawer-head')).toEqual([])
  await shot(page, `help-13-${name}-form`)
  await page.getByTestId('form-help').click()
  await expect(formPanel(page)).toBeVisible()
  expect(await spills(page, '.form-help-wrap')).toEqual([])
  await shot(page, `help-14-${name}-form-help`)
  await page.goBack()
  await expect(formPanel(page)).toHaveCount(0)
  await expect(form(page)).toBeVisible()
  await ctx.close()
})

for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) test(`${name}: "+ New" customer over an order has its own ?, and both keep what was typed`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height }, ...(name === 'phone' ? { isMobile: true, hasTouch: true } : {}), baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: /New sales order/ }).first().click()
  await addItem(form(page), 'LED-12')
  await form(page).getByTestId('qty-LED-12').fill('4')
  const add = await page.getByTestId('so-customer').locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v.startsWith('__'))!)
  await page.getByTestId('so-customer').selectOption(add)
  await expect(page.locator('.drawer-quick')).toBeVisible()
  const nameBox = page.locator('.drawer-quick input:not([type=checkbox]):not([type=radio])').first()
  await nameBox.fill('Typed before help')
  await shot(page, `help-16-${name}-new-customer`)
  await page.locator('.drawer-quick').getByTestId('form-help').click()
  await expect(formPanel(page).locator('.ask-first h4')).toHaveText('Add a customer')
  expect(await spills(page, '.form-help-wrap')).toEqual([])
  await shot(page, `help-17-${name}-new-customer-help`)
  await page.getByTestId('form-help-close').click()
  await expect(nameBox).toHaveValue('Typed before help')
  await page.keyboard.press('Escape')
  const discard = page.locator('.modal-wrap').getByRole('button', { name: /Discard/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('4')
  await ctx.close()
})
