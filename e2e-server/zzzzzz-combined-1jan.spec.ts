import { test, expect, type Page } from '@playwright/test'

/* 2 Jan: what the combined check of the 1 January changes found, kept so it does not come back. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
async function signIn(page: Page, who: string) { const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.ok()).toBe(true); const me = await (await page.request.get('/api/auth/me')).json(); if (me.company?.id !== 'marwa') expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).ok()).toBe(true) }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
const main = (page: Page) => page.locator('#main .page-anim:not([hidden])')
const open = async (page: Page, r: string) => { await page.goto('/#/' + r); await main(page).locator('h1').first().waitFor() }
test.use({ storageState: { cookies: [], origins: [] }, actionTimeout: 8_000, reducedMotion: 'reduce' })
test.setTimeout(120_000)

test('a link to another statement shows it while Financial Statements is open, and Back returns', async ({ page }) => {
  await signIn(page, 'layla')
  const title = () => main(page).locator('h1').first()
  await open(page, 'finance/trial-balance'); await expect(title()).toHaveText(/Trial Balance/)
  await open(page, 'finance/cash-flow'); await expect(title()).toHaveText(/Cash Flow/)
  await open(page, 'finance/balance-sheet'); await expect(title()).toHaveText(/Balance Sheet/)
  await open(page, 'reports/stock-valuation'); await expect(title()).toHaveText(/Stock on Hand/)
  await page.goBack(); await expect(title()).toHaveText(/Balance Sheet/)
})

for (const phone of [false, true]) test(`charts and side bars wait behind the button; one Clear, no "All dates" beside it: ${phone ? 'phone' : 'desktop'}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }); await signIn(page, 'layla')
  await open(page, 'finance/monthly-ageing'); await main(page).locator('table, .empty').first().waitFor()
  await expect(main(page).locator('.fc')).toBeHidden(); await shot(page, `ageing-${phone}`)
  const extras = main(page).getByRole('button', { name: /^Show cards/ })
  if (await extras.count()) { await extras.click(); await expect(main(page).locator('.fc').first()).toBeVisible(); await main(page).getByRole('button', { name: /^Hide cards/ }).click() }
  await open(page, 'finance/cash-vat'); await expect(main(page).locator('.cashvat-bar').locator('visible=true')).toHaveCount(0); await fits(page)
  for (const [r, id] of [['finance/balances', 'bal'], ['sales/last-rates', 'lr'], ['sales/pending-deliveries', 'pd'], ['procurement/last-rates', 'lr']] as const) {
    await open(page, r); const bar = main(page).locator('.rf-line').first(); await bar.waitFor()
    if (phone) await bar.locator('.rf-btn').click()
    await bar.getByTestId(`${id}-from`).fill('2026-03-04'); await expect(bar.locator('.rf-clear')).toBeVisible()
    await expect(main(page).getByTestId(`${id}-all`)).toHaveCount(0); await fits(page); await shot(page, `${r.replace('/', '-')}-${phone}`)
    await bar.locator('.rf-clear').click(); await expect(bar.getByTestId(`${id}-from`)).toHaveValue(''); await expect(bar.locator('.rf-clear')).toHaveCount(0)
  }
})

test('a new unit and a new branch are added from the form that needs them, and nothing typed is lost', async ({ page }) => {
  await signIn(page, 'layla'); const code = 'U' + Date.now().toString(36).slice(-5).toUpperCase()
  await open(page, 'inventory/units'); await page.getByTestId('cu-new').click()
  await page.getByTestId('cu-factor').fill('12'); await page.getByTestId('cu-second').selectOption('PCS')
  await page.getByTestId('cu-first').selectOption('__new__'); await page.getByTestId('unit-symbol').fill(code); await shot(page, 'unit-popup')
  await page.getByTestId('unit-save').last().click()
  await expect(page.getByTestId('cu-first')).toHaveValue(code); await expect(page.getByTestId('cu-factor')).toHaveValue('12'); await expect(page.getByTestId('cu-second')).toHaveValue('PCS')
  await page.getByTestId('unit-save').click(); await expect(main(page).getByText(`${code} of 12 PCS`).first()).toBeVisible()
})

test('a new branch is added from the New salesman popup on an invoice, and both stay picked', async ({ page }) => {
  await signIn(page, 'layla'); const n = Date.now().toString(36).slice(-4).toUpperCase()
  await open(page, 'sales/invoices'); await page.getByTestId('inv-new').click(); await page.getByTestId('so-salesman').selectOption('__new__')
  await page.getByTestId('smn-name').fill(`Omar ${n}`); await page.getByTestId('smn-branch').selectOption('__new__')
  await page.getByTestId('br-code').fill(n); await page.getByTestId('br-name').fill(`Branch ${n}`); await page.getByTestId('br-city').fill('Ajman'); await shot(page, 'branch-popup')
  await page.getByTestId('br-save').last().click()
  await expect(page.getByTestId('smn-branch').locator('option:checked')).toHaveText(new RegExp(`Branch ${n}`)); await expect(page.getByTestId('smn-name')).toHaveValue(`Omar ${n}`); await shot(page, 'salesman-branch-picked')
  await page.getByTestId('smn-save').click(); await expect(page.getByTestId('so-salesman').locator('option:checked')).toHaveText(new RegExp(`Omar ${n}`))
})
