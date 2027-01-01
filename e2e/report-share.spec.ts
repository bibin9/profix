import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { midMonth } from './mid-month'

test.beforeEach(midMonth)

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

const excelOf = async (page: Page) => {
  const dl = page.waitForEvent('download')
  await page.getByTestId('share-export').click()
  await page.getByTestId('share-export-excel').click()
  const d = await dl
  const xml = strFromU8(unzipSync(readFileSync(await d.path()))['xl/worksheets/sheet1.xml'])
  return { name: d.suggestedFilename(), xml }
}

for (const [path, title] of [['/#/reports/stock-valuation', 'Stock on Hand'], ['/#/finance/pnl', 'Profit'], ['/#/sales/salesman-reports', 'Salesman Reports'], ['/#/reports/sales-reports', 'Sales Reports'], ['/#/reports/receivables-aging', 'Receivables']] as const) {
  test(`share bar on ${path}: PDF, Excel with numbers, WhatsApp`, async ({ page }) => {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 }).first()).toContainText(title)
    // one Export button; its menu has Excel, PDF, CSV and HTML, and no separate PDF, Excel or CSV buttons
    await expect(page.getByRole('button', { name: /^Export/ })).toHaveCount(1)
    for (const b of ['PDF', 'Excel', 'CSV', 'Export CSV', 'Export to Excel']) await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0)
    await page.getByTestId('share-export').click()
    await expect(page.getByTestId('share-export-menu').getByRole('menuitem')).toHaveText(['Excel', 'PDF', 'CSV', 'HTML'])
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('share-export-menu')).toHaveCount(0)
    const x = await excelOf(page)
    expect(x.name).toMatch(/\.xlsx$/)
    expect(x.xml).toMatch(/<v>-?\d+(\.\d+)?<\/v>/)
  })
}

test('WhatsApp: summary to a chosen number, Excel attached', async ({ page, context }, info) => {
  await page.goto('/#/reports/sales-performance')
  await page.getByTestId('sp-tab-customers').click()
  await page.getByTestId('share-whatsapp').click()
  await expect(page.getByTestId('wa-text')).toHaveText(/Sales Performance/); await expect(page.getByTestId('wa-text').locator('strong').first()).toHaveText('Sales Performance')
  await expect(page.getByTestId('wa-text')).toHaveText(/Business type: /)
  await page.getByTestId('wa-phone').fill('+971 50 555 0104')
  await shot(page, `235-share-whatsapp-${info.project.name}`)
  await context.route('https://wa.me/**', r => r.fulfill({ contentType: 'text/html', body: '<p>WhatsApp</p>' }))
  const popup = context.waitForEvent('page')
  const dl = page.waitForEvent('download')
  await page.getByTestId('wa-send').click()
  expect((await dl).suggestedFilename()).toMatch(/^Sales-Performance-.*\.xlsx$/)
  const p = await popup; await p.waitForLoadState()
  expect(p.url()).toMatch(/^https:\/\/wa\.me\/971505550104\?text=\*Sales%20Performance\*/)
})

test('business type on the customer card and the customers list', async ({ page }) => {
  await page.goto('/#/crm/customers')
  await expect(page.locator('thead')).toContainText('Business type')
  await expect(page.locator('tbody')).toContainText('Hospitality')
  await expect(page.getByTestId('report-share')).toHaveCount(0)
})
