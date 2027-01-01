import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

/*
 * Report Explorer (30 Dec): folders of the library's own reports on one side, the report on the rest of the page, a
 * preview, and PDF, Excel, CSV and HTML files. Checked as each role, on a phone and in Arabic, with the company's
 * switch for it and for the Report Library.
 */
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })
}
const open = async (page: Page, id = '') => {
  await page.goto('/#/reports/report-explorer' + (id && '/' + id))
  await expect(page.getByTestId('report-explorer')).toBeVisible({ timeout: 20_000 })
  if (id) await expect(page.getByTestId('xp-title')).toBeVisible()
}
interface Features { industries: string[]; hiddenPages?: string[]; hiddenModules?: string[]; edition?: string }
const features = async (page: Page, was: Features, hide: string[]) => expect((await page.request.put('/api/company/features', { data: { industries: was.industries, hiddenPages: [...was.hiddenPages ?? [], ...hide], hiddenModules: was.hiddenModules ?? [], edition: was.edition ?? 'business' }, headers: { 'x-requested-with': 'profix' } })).ok()).toBe(true)

test('pick a report from a folder, filter by name, slide the folders away and back', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await expect(page.getByText('Choose a report', { exact: true })).toBeVisible()
  await expect(page.getByTestId('xp-preview')).toHaveCount(0)
  await page.getByTestId('xp-search').fill('credit note')
  await page.getByTestId('xp-lib-selling-credit-note-report').click()
  await expect(page.getByTestId('xp-title')).toHaveText('Credit Note Report')
  await expect(page).toHaveURL(/#\/reports\/report-explorer\/lib-selling-credit-note-report$/)
  await page.getByTestId('xp-search-clear').click()
  await page.getByTestId('xp-hide').click()
  await expect(page.getByTestId('xp-side')).toHaveCount(0)
  await expect(page.getByTestId('xp-hide')).toHaveCount(0)
  await page.getByTestId('xp-show').click()
  await expect(page.getByTestId('xp-lib-selling-credit-note-report')).toHaveAttribute('aria-selected', 'true')
  // the address is the report's: a reload or a shared link opens it again
  await page.reload()
  await expect(page.getByTestId('xp-title')).toHaveText('Credit Note Report')
  await page.getByTestId('xp-search').fill('zzzz'); await expect(page.getByTestId('xp-none')).toBeVisible()
})

test('a report is only its filters and its table: no charts, cards or second heading', async ({ page }) => {
  await signIn(page, 'layla')
  for (const id of ['mis-item', 'mis-returns', 'lib-selling-item-wise-sales-history', 'lib-management-top-20-customers-by-sales']) {
    await open(page, id)
    await expect(page.locator('.xp-sheet').getByRole('table').first()).toBeVisible({ timeout: 20_000 })
    for (const s of ['.recharts-responsive-container', '.kpis', '.mis-metrics', '.page-title-row']) await expect(page.locator(`.xp-sheet ${s} >> visible=true`)).toHaveCount(0)
  }
})

test('the statements keep their tabs, and the page keeps its own address', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'lib-accounts-financial-statements')
  await page.getByTestId('fs-tab-balance-sheet').click()
  await expect(page.getByTestId('bs-check')).toBeVisible()
  await expect(page).toHaveURL(/report-explorer\/lib-accounts-financial-statements$/)
  await page.getByTestId('xp-preview').click()
  await expect(page.frameLocator('[data-testid=xp-paper]').locator('h1')).toContainText('Balance Sheet')
})

test('preview, then each file; the closed preview leaves the report as it was', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'lib-accounts-financial-statements')
  await page.getByTestId('fs-tab-trial-balance').click()
  await page.getByTestId('xp-preview').click()
  const file = async (f: string) => { const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('xp-save-' + f).click()]); return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) } }
  const pdf = await file('pdf'), xls = await file('excel'), csv = await file('csv'), html = await file('html')
  expect(pdf.name).toMatch(/\.pdf$/); expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect(xls.name).toMatch(/\.xlsx$/); expect(Object.keys(unzipSync(new Uint8Array(xls.bytes)))).toContain('xl/worksheets/sheet1.xml')
  expect(csv.bytes.toString()).toMatch(/Code,Account,Type,Debit,Credit/)
  expect(html.bytes.toString()).toContain('Trial Balance')
  await page.getByRole('button', { name: 'Back to report' }).click()
  await expect(page.getByTestId('fs-tab-trial-balance')).toHaveAttribute('aria-selected', 'true')
})

test('WhatsApp: the report goes as a PDF, from the report and from the preview; a role that may not export has no button', async ({ page }) => {
  await page.addInitScript(() => { window.open = u => { (window as never as { wa: string }).wa = String(u); return null } })
  await signIn(page, 'layla'); await open(page, 'lib-stock-stock-by-location')
  await expect(page.locator('.xp-sheet').getByRole('table').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('xp-whatsapp').click()
  await expect(page.getByTestId('wa-attach-pdf')).toBeChecked(); await expect(page.getByTestId('wa-attach')).not.toBeChecked()
  await page.getByTestId('wa-phone').fill('+971 50 123 4567')
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('wa-send').click()])
  expect(d.suggestedFilename()).toMatch(/^Stock-by-Location-.*\.pdf$/); expect(readFileSync(await d.path()).subarray(0, 5).toString()).toBe('%PDF-')
  expect(await page.evaluate(() => (window as never as { wa: string }).wa)).toContain('https://wa.me/971501234567?text=')
  await page.getByTestId('xp-preview').click(); await page.getByTestId('xp-save-whatsapp').click()
  await expect(page.getByTestId('report-wa-popup')).toBeVisible()
  await page.context().clearCookies(); await signIn(page, 'aisha'); await page.reload()
  await expect(page.getByTestId('xp-title')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('xp-export')).toBeVisible(); await expect(page.getByTestId('xp-whatsapp')).toHaveCount(0)
})

test('each role sees the reports the library lets it open, and no other', async ({ page }) => {
  const seen: Record<string, number> = {}
  for (const who of ['layla', 'arjun', 'aisha', 'yousuf']) {
    await page.context().clearCookies(); await signIn(page, who); await page.goto('/#/reports/report-explorer'); await page.reload()
    await expect(page.getByTestId('report-explorer')).toBeVisible({ timeout: 20_000 })
    seen[who] = Number(await page.getByTestId('xp-side').locator('h2 .n').textContent())
  }
  // finance reads every report, as in the library; a salesman and a storekeeper read their own
  expect(seen.arjun).toBe(seen.layla); expect(seen.aisha).toBeLessThan(seen.layla!); expect(seen.yousuf).toBeLessThan(seen.layla!)
  // yousuf keeps a store in Sharjah: no ledger, not even by its address
  await open(page, 'lib-accounts-general-ledger').catch(() => {})
  await expect(page.getByTestId('xp-title')).toHaveCount(0)
  await expect(page.getByText('No access', { exact: true })).toBeVisible()
})

test('the company switches either screen off; without the library its address opens the Explorer', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await (await page.request.get('/api/company')).json() as { features?: Partial<Features> }
  const was: Features = { industries: ['trading'], ...c.features }
  try {
    await features(page, was, ['reports:report-hub']); await page.goto('/#/reports/report-hub')
    await expect(page.getByTestId('report-explorer')).toBeVisible({ timeout: 20_000 })
    await features(page, was, ['reports:report-explorer']); await page.goto('/#/reports/report-hub'); await page.reload()
    await expect(page.getByTestId('hub-search')).toBeVisible({ timeout: 20_000 })
    await page.goto('/#/reports/report-explorer'); await page.reload()
    await expect(page.getByTestId('user-menu')).toBeVisible()
    await expect(page.getByTestId('report-explorer')).toHaveCount(0)
  } finally { await features(page, was, []) }
})

test('on a phone the folders open over the report and close when one is chosen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla'); await open(page)
  await page.getByTestId('xp-search').fill('overdue')
  await page.getByTestId('xp-lib-accounts-overdue-invoices').click()
  await expect(page.getByTestId('xp-side')).toHaveCount(0)
  await expect(page.getByTestId('xp-title')).toHaveText('Overdue Invoices')
  await page.getByTestId('xp-show').click(); await expect(page.getByTestId('xp-side')).toBeVisible()
  await page.getByTestId('xp-hide').click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test('neat: filters and table share their edges, headings stand over their figures, no column is cut off', async ({ page }) => {
  await signIn(page, 'layla')
  for (const id of ['lib-accounts-accounts-receivable', 'lib-selling-customer-wise-sales', 'mis-item', 'lib-accounts-general-ledger', 'lib-stock-stock-value-and-valuation']) {
    await open(page, id)
    await expect(page.locator('.xp-sheet').getByRole('table').first()).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => page.evaluate(() => {
      const sheet = document.querySelector('.xp-sheet')!, b = sheet.getBoundingClientRect(), bad: string[] = []
      for (const x of sheet.querySelectorAll('.toolbar, .sr-filters, .mis-filters, .table-card')) { const e = x.closest('.is-docked > .rf-dock') ?? x /* since 1 Jan the filters are in the bar at the bottom, as wide as the report */, r = e.getBoundingClientRect(); if (r.width && (Math.abs(r.left - b.left) > 1 || Math.abs(r.right - b.right) > 1)) bad.push(e.className) }
      for (const w of sheet.querySelectorAll('.table-wrap')) {
        if (w.scrollWidth > w.clientWidth + 2) bad.push(`cut ${w.scrollWidth - w.clientWidth}`)
        const t = w.querySelector('table')!, row = t.tBodies[0]?.rows[0], head = t.tHead?.rows[0]
        if (row && head && row.cells.length === head.cells.length) [...head.cells].forEach((h, i) => { if (getComputedStyle(h).textAlign !== getComputedStyle(row.cells[i]!).textAlign) bad.push(h.textContent ?? '') })
      }
      return bad
    }), { message: id }).toEqual([])
  }
})

test('in Arabic on a phone the preview shows the page, not an empty sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla'); await open(page)
  await page.evaluate(() => { const k = 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'ar' })) })
  await open(page, 'lib-stock-stock-by-location'); await page.reload()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.getByTestId('xp-preview').click()
  const sheet = page.locator('.xp-paper'), paper = page.getByTestId('xp-paper')
  await expect.poll(async () => { const a = await sheet.boundingBox(), b = await paper.boundingBox(); return a && b ? Math.round(Math.abs(a.x - b.x) + Math.abs(a.width - b.width)) : 999 }).toBeLessThanOrEqual(2)
})
