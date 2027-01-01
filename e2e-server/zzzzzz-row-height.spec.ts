import { test, expect, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/* 27 Dec (client): "height is more between rows". Every one-line row of every list is the same height, on a laptop. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, n: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png` }) }
async function signIn(page: Page, who = 'layla') {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.locator('.content')).toBeVisible({ timeout: 40_000 })
}
const heights = (page: Page) => page.locator('.content table.dt').first().evaluate(t => [...t.querySelectorAll(':scope > tbody > tr:not(.group-row)')].filter(r => !r.querySelector('.empty-cell')).map(r => {
  // 30 Dec (client): a long customer, supplier, item or warehouse name takes more lines in its own column. Those extra lines are counted off.
  const extra = [...r.querySelectorAll('td.col-name, td.reg-name')].map(c => {
    const g = document.createRange(); g.selectNodeContents(c)
    const tops = [...g.getClientRects()].filter(b => b.width > 1 && b.height > 1).map(b => b.top).sort((a, b) => a - b)
    const lines = tops.filter((t, k) => k === 0 || t - tops[k - 1] > 12).length
    return Math.max(0, lines - 1) * parseFloat(getComputedStyle(c).lineHeight)
  })
  return Math.round(r.getBoundingClientRect().height - Math.max(0, ...extra))
}))
const LISTS = ['sales/enquiries', 'sales/quotations', 'sales/invoices', 'sales/register', 'procurement/orders', 'procurement/register', 'inventory/items', 'inventory/transfers', 'inventory/units',
  'crm/customers', 'crm/suppliers', 'finance/bills', 'finance/receipts', 'finance/payment-terms', 'finance/currencies', 'sales/price-lists', 'hr/employees', 'settings/users']

test.beforeAll(async ({ browser }) => {
  await seedGridDocs(browser)
  const ctx = await browser.newContext({ baseURL: 'http://localhost:4100' })
  await ctx.request.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' } })
  const r = await ctx.request.post('/api/enquiries', { data: { customerId: 'c1', subject: 'Full villa', wh: 'WH-DXB-MAIN', lines: ['LED-12', 'LED-06', 'CBL-25', 'MCB-32', 'SWT-1G'].map(sku => ({ sku, qty: '3' })) } })
  expect(r.ok(), await r.text()).toBe(true)
  await ctx.close()
})

test('every list has the same row height, whatever its cells hold', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page)
  for (const r of LISTS) {
    await page.goto(`/#/${r}`)
    await expect(page.locator('.content table.dt tbody tr td:not(.empty-cell)').first(), r).toBeVisible({ timeout: 15_000 })
    await expect.poll(async () => { const h = await heights(page); return h.length > 0 && Math.min(...h) >= 36 && Math.max(...h) <= 39 ? 'one height' : `${r}: ${[...new Set(h)].join(', ')}` }).toBe('one height')
  }
})

test('an enquiry with many items: one line, and "+N more" opens the rest without opening the enquiry', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/sales/enquiries')
  const more = page.getByTestId(/^enq-items-.*-more$/).first(), rest = page.locator('.more-cell:has(.more-btn) .more-rest').first()
  await expect(more).toHaveText('+4 more'); await expect(rest).toBeHidden()
  await shot(page, 'row-height-enquiries')
  await more.click()
  await expect(rest).toBeVisible(); await expect(more).toHaveText('Less'); await expect(page.locator('.drawer')).toHaveCount(0)
  await shot(page, 'row-height-enquiries-open')
  await more.focus(); await page.keyboard.press('Enter')
  await expect(rest).toBeHidden(); await expect(page.locator('.drawer')).toHaveCount(0)
})

test('on a phone the lists keep their cards and nothing runs off the screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Dubai', baseURL: 'http://localhost:4100' }), page = await ctx.newPage()
  await signIn(page)
  for (const r of ['sales/enquiries', 'sales/invoices', 'sales/register', 'procurement/register']) {
    await page.goto(`/#/${r}`)
    await expect(page.locator('.content table.dt tbody tr').first()).toBeVisible({ timeout: 15_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r).toBeLessThanOrEqual(1)
  }
  await ctx.close()
})
