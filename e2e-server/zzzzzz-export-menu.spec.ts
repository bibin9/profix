import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

/* One Export button on every screen (9 Dec 2026): the separate PDF, Excel and CSV buttons are gone, and Export opens a
   menu with Excel, PDF, CSV and HTML. Checked as each role, on report pages, the report builder, sales reports, the
   trial balance and a customer profile, and on a phone. (The RFQ comparison Export is in the demo tests: the server
   RFQ screen never had an export button.) Who may take files is the same as before. */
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
const ALL = ['Excel', 'PDF', 'CSV', 'HTML']
/** No separate PDF, Excel or CSV buttons anywhere on the screen, and exactly one Export button. */
const oneExport = async (page: Page) => {
  for (const b of ['PDF', 'Excel', 'CSV', 'Export CSV', 'Export to Excel', 'Excel (CSV)', 'Print / PDF']) await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0)
  await expect(page.locator('.export-trigger:visible')).toHaveCount(1)
}
// a menu closes when the page under it scrolls, as it does just after a report opens: it is then opened again
const menu = async (page: Page, id: string) => {
  const list = page.getByTestId(`${id}-menu`)
  await expect(async () => { if (!(await list.count())) await page.getByTestId(id).click(); await page.waitForTimeout(400); expect(await list.count()).toBe(1) }).toPass({ timeout: 10_000 })
  return list.getByRole('menuitem')
}
const take = async (page: Page, id: string, fmt: string) => {
  if (!(await page.getByTestId(`${id}-menu`).count())) await page.getByTestId(id).click()
  const dl = page.waitForEvent('download')
  await page.getByTestId(`${id}-${fmt}`).click()
  const d = await dl
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) }
}

test('Owner: trial balance has one Export with Excel, PDF, CSV and HTML, and each file is right', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/trial-balance')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Trial Balance')
  await oneExport(page)
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible()
  await expect(await menu(page, 'share-export')).toHaveText(ALL)
  await shot(page, 'exp-01-trial-balance-menu-owner')
  const x = await take(page, 'share-export', 'excel')
  expect(x.name).toMatch(/^Trial-Balance-\d{4}-\d{2}-\d{2}\.xlsx$/)
  expect(strFromU8(unzipSync(x.bytes)['xl/worksheets/sheet1.xml'])).toMatch(/<v>-?\d+(\.\d+)?<\/v>/)
  const c = await take(page, 'share-export', 'csv')
  expect(c.name).toMatch(/^trial-balance-\d{4}-\d{2}-\d{2}\.csv$/)
  expect(c.bytes.toString()).toContain('Code,Account,Type,Debit (AED),Credit (AED)')
  const h = await take(page, 'share-export', 'html')
  expect(h.name).toMatch(/^Trial-Balance-.*\.html$/)
  const html = h.bytes.toString()
  expect(html).toContain('<h1>Trial Balance</h1>')
  expect(html).toContain('Inventory')
  expect(html).not.toMatch(/<script/i)
  await page.getByTestId('share-export').click()
  await page.getByTestId('share-export-pdf').click()
  await expect(page.locator('.toast').last()).toContainText('Save as PDF')
  await expect(page.getByTestId('share-export-menu')).toHaveCount(0)
})

test('Owner: report builder and sales reports keep their own formatted Excel inside the one Export', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/sales-reports')
  await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Sales Reports')
  await oneExport(page)
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Customise' })).toBeVisible()
  await expect(await menu(page, 'share-export')).toHaveText(ALL)
  await shot(page, 'exp-02-sales-reports-menu')
  const x = await take(page, 'share-export', 'excel')
  expect(x.name).toMatch(/\.xlsx$/)
  const c = await take(page, 'share-export', 'csv')
  expect(c.name).toMatch(/\.csv$/)

  await page.goto('/#/reports/builder')
  // 24 Dec: a new report starts on a first page (name, kind, what it is about)
  await page.getByTestId('rs-go').click()
  await expect(page.getByTestId('rb-save')).toBeVisible()
  await oneExport(page)
  await expect(page.getByTestId('rb-email')).toBeVisible()
  await expect(await menu(page, 'share-export')).toHaveText(ALL)
  await shot(page, 'exp-03-report-builder-menu')
  const bx = await take(page, 'share-export', 'excel')
  expect(bx.name).toMatch(/\.xlsx$/)
  const bh = await take(page, 'share-export', 'html')
  expect(bh.name).toMatch(/\.html$/)
})

test('Owner: a customer profile has Print and one Export; HTML is the profile page, CSV the transactions', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await page.getByTestId('party-profile').click()
  await expect(page.getByTestId('profile')).toBeVisible()
  await expect(page.getByTestId('profile-print')).toBeVisible()
  await expect(page.getByTestId('profile-pdf')).toHaveCount(0)
  await expect(await menu(page, 'profile-export')).toHaveText(ALL)
  await shot(page, 'exp-04-customer-profile-menu')
  const h = await take(page, 'profile-export', 'html')
  // BRD v1.3 BR-73 (customer form on one page): a company shows as M/s <name>, so its export file name starts with M-s
  expect(h.name).toMatch(/^M-s-Desert-Rose-Interiors-.*\.html$/)
  expect(h.bytes.toString()).toContain('Desert Rose Interiors')
  const c = await take(page, 'profile-export', 'csv')
  expect(c.bytes.toString()).toContain('Date,Type,Document,Amount,Balance,Status')
  const x = await take(page, 'profile-export', 'excel')
  expect(x.name).toMatch(/\.xlsx$/)
})

test('Finance: receivables ageing has the full Export menu and the CSV downloads', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/receivables-aging')
  await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Receivables')
  await oneExport(page)
  await expect(await menu(page, 'share-export')).toHaveText(ALL)
  await shot(page, 'exp-06-receivables-finance')
  const c = await take(page, 'share-export', 'csv')
  expect(c.name).toMatch(/\.csv$/)
})

test('Warehouse (Sharjah): stock on hand has the full Export menu', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/reports/stock-valuation')
  await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Stock')
  await oneExport(page)
  await expect(await menu(page, 'share-export')).toHaveText(ALL)
  await shot(page, 'exp-07-stock-warehouse-sharjah')
  const x = await take(page, 'share-export', 'excel')
  expect(x.name).toMatch(/\.xlsx$/)
})

test('Sales: a report it may not export offers PDF only, as before; no Excel, CSV or HTML', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/reports/sales-performance')
  await expect(page.getByRole('heading', { level: 1 }).first()).toContainText('Sales Performance')
  await oneExport(page)
  await expect(await menu(page, 'share-export')).toHaveText(['PDF'])
  await shot(page, 'exp-08-sales-pdf-only')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('share-export-menu')).toHaveCount(0)
})

test('HR: the HR screens have no separate PDF, Excel or CSV buttons', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/employees')
  for (const b of ['PDF', 'Excel', 'CSV', 'Export CSV', 'Export to Excel']) await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0)
  await page.goto('/#/reports/library')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await shot(page, 'exp-09-hr-reports-library')
})

test('phone 390 wide: the Export menu in a customer profile opens fully on screen', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await page.getByTestId('party-profile').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByTestId('profile')).toBeVisible()
  const trig = page.getByTestId('profile-export')
  // on a phone the panel footer keeps its main button and folds the rest under More (phone footer, 10 Dec)
  const more = page.locator('.drawer').last().getByTestId('drawer-foot-more')
  if (!(await trig.isVisible()) && await more.isVisible()) await more.click()
  await trig.scrollIntoViewIfNeeded()
  await trig.click()
  const m = page.getByTestId('profile-export-menu')
  await expect(m.getByRole('menuitem')).toHaveText(ALL)
  const box = (await m.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(844)
  await shot(page, 'exp-10-phone-profile-menu')
  const dl = page.waitForEvent('download')
  await page.getByTestId('profile-export-csv').click()
  expect((await dl).suggestedFilename()).toMatch(/\.csv$/)
})
