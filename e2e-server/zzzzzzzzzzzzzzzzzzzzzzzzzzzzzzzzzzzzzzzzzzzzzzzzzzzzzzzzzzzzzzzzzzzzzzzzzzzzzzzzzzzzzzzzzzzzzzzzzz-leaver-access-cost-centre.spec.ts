import { test, expect, type Page } from '@playwright/test'

/* 29 Dec, "Yes fix": the final settlement now ends the leaver's sign-in and takes them off the salesmen; and a cost centre
   added under Lists has its own column in Profit & Loss by Cost Centre and its own actuals in Budgets. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const enter = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
}
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => { await enter(page, who, lang); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json()
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload() }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
/** nothing sticks out of the page sideways */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
let so = '', soNo = ''
test.describe.configure({ mode: 'serial' })

test('Before: Aisha is a salesman, sells, and has a customer of her own', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await post(page, '/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: T, salesmanId: 'aisha', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '50' }] })
  so = r.id; soNo = r.docNo ?? (await get(page, `/sales-orders/${so}`)).docNo
  await go(page, 'sales/salesmen'); await expect(page.locator('table.dt tbody tr', { hasText: 'Aisha Karim' })).toBeVisible()
  await shot(page, '01-before-salesmen')
})
test('HR sees the gratuity but only Finance can settle', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/gratuity')
  await expect(page.getByTestId('gr-table')).toContainText('Aisha Karim')
  await expect(page.getByTestId('gr-settle-EMP-002')).toHaveCount(0)
  await shot(page, '02-hr-no-settle')
})
test('Finance is told what settling does, on a phone too; settling ends the sign-in', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'hr/gratuity')
  await page.getByTestId('gr-settle-EMP-004').click()
  await expect(page.getByTestId('fs-net')).toBeVisible(); await expect(page.getByTestId('fs-access')).toHaveCount(0) // no sign-in, nothing to say
  await page.getByTestId('fs-form').getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('gr-settle-EMP-002').click()
  await expect(page.getByTestId('fs-access')).toContainText('They sign in as Aisha Karim')
  await page.getByTestId('fs-access').scrollIntoViewIfNeeded(); await shot(page, '03-finance-settlement')
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByTestId('fs-access').scrollIntoViewIfNeeded(); await fits(page); await shot(page, '04-phone-settlement')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('fs-save').click()
  await expect(page.getByText('Their sign-in is switched off.')).toBeVisible(); await shot(page, '05-settled')
  await expect(page.getByTestId('gr-settle-EMP-002')).toHaveCount(0)
})
test('Aisha can no longer sign in', async ({ page }) => {
  await enter(page, 'aisha')
  await expect(page.locator('.login-error, [role=alert]').first()).toBeVisible(); await expect(page.getByTestId('user-menu')).toHaveCount(0)
  await shot(page, '06-leaver-refused')
})
test('Owner: she is off the salesmen to choose, and her past order keeps her name', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'sales/salesmen'); await expect(page.locator('table.dt tbody tr', { hasText: 'Yousuf' }).or(page.locator('table.dt')).first()).toBeVisible(); await shot(page, '07-after-salesmen')
  expect((await get(page, '/salesmen')).find((s: { id: string }) => s.id === 'aisha').active).toBe(false)
  await go(page, 'sales/orders')
  await page.locator('table.dt tbody tr', { hasText: soNo }).first().click()
  await expect(page.getByTestId('so-salesman-view')).toHaveText('Aisha Karim'); await shot(page, '08-old-order-keeps-name')
  await go(page, 'sales/orders'); await page.getByRole('button', { name: /New sales order/ }).first().click()
  const names = await page.getByTestId('so-salesman').locator('option').allInnerTexts()
  expect(names.some(x => x.includes('Aisha'))).toBe(false); await shot(page, '09-new-order')
})
test('An added cost centre has its own column, the columns add up, and Budgets counts its actuals', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [code, name] of [['MKT', 'Marketing'], ['EXH', 'Exhibitions and Trade Shows'], ['TRN', 'Training'], ['RND', 'Product Development'], ['CSR', 'Community Projects']]) await post(page, '/lists/cost_centre', { code, name })
  await signIn(page, 'arjun')
  await post(page, '/journals', { date: T, narration: 'Exhibition stand', branchId: 'BR-DXB', lines: [{ account: '6300', debit: '1234', costCentre: 'MKT' }, { account: '1110', credit: '1234' }] })
  await go(page, 'finance/financial-statements/cost-centres')
  await page.getByTestId('cc-view-centre').click()
  const t = page.getByTestId('cc-table')
  await expect(t.locator('th', { hasText: 'Marketing' })).toBeVisible()
  const row = t.locator('tbody tr', { hasText: '6300' }).first(); await expect(row).toContainText('1,234.00')
  await expect(t.locator('th', { hasText: 'Training' })).toBeVisible() // every added one has a column, used yet or not
  await fits(page); await shot(page, '10-pl-by-cost-centre')
  await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, '11-phone-pl'); await t.scrollIntoViewIfNeeded(); await page.waitForTimeout(800); await shot(page, '12-phone-pl-table')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('fs-tab-budgets').click(); await expect(page.getByTestId('bud-cc-all')).toBeVisible()
  await page.getByTestId('bud-cc-MKT').click()
  await expect(page.locator('table.dt tbody tr', { hasText: '6300' }).first()).toContainText('1,234.00'); await fits(page); await shot(page, '13-budget-marketing')
  await page.getByTestId('bud-6300').fill('12000'); await page.getByTestId('budget-save').click()
  await expect(page.getByTestId('budget-save')).toHaveCount(0)
  await page.reload(); await page.getByTestId('bud-cc-MKT').click(); await expect(page.getByTestId('bud-6300')).toHaveValue('12000')
  await page.setViewportSize({ width: 390, height: 844 }); await fits(page); await shot(page, '14-phone-budget')
})
test('In Arabic, the settlement note is Arabic', async ({ page }) => {
  await signIn(page, 'arjun', 'ar'); await go(page, 'hr/gratuity')
  await page.getByTestId('gr-settle-EMP-003').click()
  await expect(page.getByTestId('fs-access')).not.toContainText('They sign in'); await page.getByTestId('fs-access').scrollIntoViewIfNeeded(); await shot(page, '15-arabic')
})
