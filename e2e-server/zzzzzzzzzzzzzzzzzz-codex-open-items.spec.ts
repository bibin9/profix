import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

// the Report Builder opens step by step since 20 Dec; these checks drive the drag-and-drop layout, so they open that one
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('profix.builder.view', 'design') } catch { /* ignore */ } }) })
/* Codex UAT audit (9 Dec), the items still open on 14 Dec, and two item master defects confirmed by the user:
   1. The branch picker remembered the last branch per browser: the next person to sign in on the same browser started in
      the previous person's branch. Each user's own last branch is now kept with their account and restored at sign-in.
   2. The Warehouse-wise Stock Value chart showed quantity ("On hand by warehouse"); it now shows the stock value. Charts
      whose report names another figure (outstanding, net pay, headcount) plot that figure too, and the builder can switch.
   3. Masters field audit: the currency master had no "+ New currency" (only the documents' currency dropdowns had it).
   4. A pack of 1 (BOX holding 1 PCS) was left out of the save while the save said it worked: it is now refused, clearly.
   5. A serial-tracked item changed to a Service kept serial tracking on, hidden on the form: it is now switched off. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
/** Sign out the way a person does (the user menu), so the browser and its storage stay the same. */
const signOut = async (page: Page) => {
  await page.getByTestId('user-menu').click()
  await page.getByRole('menuitem', { name: /Sign out/ }).or(page.getByRole('button', { name: /Sign out/ })).first().click()
  await expect(page.getByTestId('login-email')).toBeVisible()
}
type Row = Record<string, any>
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const n = String(Date.now()).slice(-5)
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const branchSel = (page: Page) => page.getByTestId('branch-select')
/** Open a standard report from the Report Library search. */
const openReport = async (page: Page, name: string) => {
  await page.goto('/#/reports/report-hub')
  await page.getByTestId('hub-search').fill(name)
  await page.getByTestId('hub-panel').locator('.hub-open', { hasText: name }).first().click()
}

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test.describe.configure({ mode: 'serial' })

test('branch: each user starts in their own last branch, on the same browser and on another one', async ({ page, browser }) => {
  // the Owner picks Abu Dhabi
  await signIn(page, 'layla')
  const branches = (await get(page, '/branches')) as unknown as Row[]
  const list = Array.isArray(branches) ? branches : (branches.rows ?? [])
  const abu = list.find((b: Row) => /Abu Dhabi/i.test(b.name))!, shj = list.find((b: Row) => /Sharjah/i.test(b.name))!
  await branchSel(page).selectOption(abu.id)
  await expect.poll(async () => (await get(page, '/auth/me')).user.lastBranch).toBe(abu.id)
  await signOut(page)
  // the Sharjah storekeeper signs in on the same browser: only Sharjah
  await signIn(page, 'yousuf')
  await expect(page.getByTestId('branch-fixed').or(branchSel(page))).toContainText(/Sharjah/)
  await shot(page, 'br-01-storekeeper-sharjah')
  await signOut(page)
  // the Owner again, same browser: Abu Dhabi (her own), not Sharjah (the storekeeper's)
  await signIn(page, 'layla')
  await expect(branchSel(page)).toHaveValue(abu.id)
  await shot(page, 'br-02-owner-back-in-her-own-branch')
  // Sales (Dubai and Abu Dhabi) picks Dubai; the Owner is not affected
  await signOut(page)
  await signIn(page, 'aisha')
  const aishaStart = await branchSel(page).inputValue()
  expect(aishaStart).not.toBe(shj.id)
  const dubai = list.find((b: Row) => /Dubai/i.test(b.name))!
  await branchSel(page).selectOption(dubai.id)
  await expect.poll(async () => (await get(page, '/auth/me')).user.lastBranch).toBe(dubai.id)
  await signOut(page)
  await signIn(page, 'layla')
  await expect(branchSel(page)).toHaveValue(abu.id)
  // another browser (fresh storage): the Owner still starts in Abu Dhabi, so it is per user, not per browser
  const other = await browser.newContext({ timezoneId: 'Asia/Dubai', viewport: { width: 1440, height: 900 } })
  const p2 = await other.newPage()
  await signIn(p2, 'layla')
  await expect(branchSel(p2)).toHaveValue(abu.id)
  await shot(p2, 'br-03-owner-other-browser-same-branch')
  // All branches is remembered too
  await branchSel(p2).selectOption('all')
  await expect.poll(async () => (await get(p2, '/auth/me')).user.lastBranch).toBe('all')
  await other.close()
})

test('branch: the server refuses a branch the user may not see', async ({ page }) => {
  await signIn(page, 'yousuf')
  const r = await page.request.put('/api/auth/branch', { data: { branch: 'all' } })
  expect(r.status()).toBe(403)
  const me = await get(page, '/auth/me')
  expect(me.user.branches).not.toBe('all')
})

test('stock value chart: Warehouse-wise Stock Value plots value, and the builder can switch the figure', async ({ page }) => {
  await signIn(page, 'layla')
  await openReport(page, 'Warehouse-wise Stock Value')
  const card = page.getByTestId('rb-chartcard')
  await expect(card.locator('h3')).toHaveText(/^Stock value by warehouse$/i)
  await page.getByTestId('rb-steps-open').click() // 29 Dec: a library report opens on its figures; Steps changes it
  await expect(page.getByTestId('rb-chart-of')).toHaveValue('value')
  await shot(page, 'chart-01-warehouse-stock-value')
  // the builder can switch it to quantity and back
  await page.getByTestId('rb-chart-of').selectOption('qty')
  await expect(card.locator('h3')).not.toHaveText(/value/i)
  await page.getByTestId('rb-chart-of').selectOption('value')
  await expect(card.locator('h3')).toHaveText(/value by warehouse/i)
  // a similar place: Accounts Receivable Summary charts what is outstanding, not the invoice total
  await openReport(page, 'Accounts Receivable Summary')
  await page.getByTestId('rb-steps-open').click()
  // (the fresh test books may have nothing outstanding, so no bars: the figure the chart is set to plot is checked)
  await expect(page.getByTestId('rb-chart-of')).toHaveValue('outstanding')
  await shot(page, 'chart-02-receivable-outstanding')
})

test('stock value chart: Finance and the storekeeper see value too', async ({ page }) => {
  for (const who of ['arjun', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/reports/report-hub')
    await page.getByTestId('hub-search').fill('Warehouse-wise Stock Value')
    const entry = page.getByTestId('hub-panel').locator('.hub-open', { hasText: 'Warehouse-wise Stock Value' }).first()
    await expect(entry).toBeVisible()
    if (await entry.isEnabled()) {
      await entry.click()
      await expect(page.getByTestId('rb-chartcard').locator('h3')).toHaveText(/value by warehouse/i)
      await shot(page, `chart-03-${who}`)
    }
    await signOut(page)
  }
})

test('currency master: "+ New currency" adds one with symbol and decimals, and picks it for its rate', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/currencies')
  await page.getByTestId('cur-new').click()
  const code = 'X' + String.fromCharCode(65 + (Number(n) % 26)) + String.fromCharCode(65 + (Math.floor(Number(n) / 26) % 26))
  await page.getByTestId('cur-new-code').fill(code)
  await page.getByTestId('cur-new-name').fill(`Audit dinar ${n}`)
  await page.getByTestId('cur-new-symbol').fill('AD')
  await page.getByTestId('cur-new-decimals').selectOption('3')
  await shot(page, 'cur-01-new-currency-popup')
  await page.getByTestId('cur-new-save').click()
  await expect(toast(page)).toContainText(`(${code}) added to currencies`)
  await expect(page.getByTestId('fx-cur')).toHaveValue(code)
  const c = ((await get(page, '/currencies')).currencies as Row[]).find(x => x.code === code)!
  expect(c.symbol).toBe('AD'); expect(c.decimals).toBe(3)
  await shot(page, 'cur-02-added-and-picked')
})

test('currency master: Sales sees no "+ New currency"', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/finance/currencies')
  await expect(page.getByTestId('cur-new')).toHaveCount(0)
})

test('item: a BOX of 1 is refused with a clear message, not dropped while the save says it worked', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = `PK1-${n}`
  const r = await page.request.post('/api/items', { data: { sku, name: `Pack test ${n}`, uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '10' } })
  expect(r.status(), await r.text()).toBe(200)
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(sku)
  await page.getByRole('button', { name: `Open ${sku}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).click()
  await dr(page).getByTestId('item-form-tab-units').click()
  await dr(page).getByTestId('iu-add').click()
  await dr(page).getByTestId('iu-uom-0').selectOption('BOX')
  await dr(page).getByTestId('iu-factor-0').fill('1')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('BOX must hold a whole number of PCS, more than 1')
  // the one-page form (BR-86) brings the Unit & Pack segment into view (it opened the Units tab before)
  await expect(dr(page).locator('[data-seg="units"]')).toBeInViewport()
  await shot(page, 'pack-01-box-of-1-refused')
  // a BOX of 12 is saved and is there when the item is opened again
  await dr(page).getByTestId('iu-factor-0').fill('12')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  const it = await get(page, `/items/${sku}`)
  expect(it.units.map((u: Row) => `${u.uom}:${Number(u.factor)}`)).toEqual(['BOX:12'])
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(sku)
  await page.getByRole('button', { name: `Open ${sku}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).click()
  await dr(page).getByTestId('item-form-tab-units').click()
  await expect(dr(page).getByTestId('iu-uom-0')).toHaveValue('BOX')
  await expect(dr(page).getByTestId('iu-factor-0')).toHaveValue('12')
  await shot(page, 'pack-02-box-of-12-kept')
})

test('item: a serial-tracked item changed to a Service is saved with serial tracking off', async ({ page }) => {
  await signIn(page, 'layla')
  const sku = `SR-${n}`
  const r = await page.request.post('/api/items', { data: { sku, name: `Serial test ${n}`, uom: 'PCS', brand: 'Philips', category: 'Lighting', salePrice: '10', serialTracked: true, serialPrefix: 'SR' } })
  expect(r.status(), await r.text()).toBe(200)
  expect((await get(page, `/items/${sku}`)).serialTracked).toBe(true)
  await page.goto('/#/inventory/items')
  await page.getByRole('textbox', { name: 'Filter Items' }).fill(sku)
  await page.getByRole('button', { name: `Open ${sku}`, exact: true }).first().click()
  await dr(page).getByRole('button', { name: 'Edit item' }).click()
  await dr(page).getByTestId('item-kind').selectOption('service')
  await expect(dr(page).getByTestId('item-form-tab-tracking')).toHaveCount(0)
  await shot(page, 'serial-01-changed-to-service')
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Item updated')
  const it = await get(page, `/items/${sku}`)
  expect(it.kind).toBe('service'); expect(it.serialTracked).toBe(false); expect(it.serialPrefix).toBe('')
  // and the server refuses it from any other caller
  const bad = await page.request.post('/api/items', { data: { sku: `SV-${n}`, name: `Service ${n}`, uom: 'PCS', kind: 'service', salePrice: '10', serialTracked: true } })
  expect(bad.status()).toBe(400)
  expect(await bad.text()).toContain('Only stock items can be tracked by serial number')
})
