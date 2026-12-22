import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Financial review 9 Dec: discounts are worked out on the server. The screen sends the line discount % and the total
   discount as entered; the total shown before saving is the server's own sum, so the saved invoice matches it to the fil. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const aed = (s: string) => Number(s.replace(/[^0-9.-]/g, ''))

test('sales: 12.5% off a line and AED 1.11 off the invoice; the saved invoice equals the total shown', async ({ page }) => {
  await signIn(page, 'aisha')
  const posted: { body: Record<string, unknown> }[] = []
  // BR-104 stage 3: Save keeps the invoice's own request as a draft (its payload), and Submit posts exactly that
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/sales-invoices')) posted.push({ body: r.postDataJSON() }); if (r.method() === 'POST' && r.url().endsWith('/api/posting-drafts')) posted.push({ body: r.postDataJSON().payload }) })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('3')
  await page.getByTestId('disc-LED-12').fill('12.5')
  await page.getByTestId('so-discount').fill('1.11')
  const shown = aed(await page.locator('.pt-grand b').first().innerText())
  await shot(page, 'disc-01-invoice-with-line-and-total-discount')
  await page.getByTestId('inv-save').click()
  const toast = page.locator('.toast').last()
  await expect(toast).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  // what went to the server: the % and the total discount as entered, no amounts worked out in the browser
  const line = (posted[0]!.body.lines as Record<string, string>[])[0]!
  expect(line.discountPct).toBe('12.5')
  expect(line.discount).toBeUndefined()
  expect(posted[0]!.body.docDiscount).toBe('1.11')
  const no = (await toast.innerText()).match(/INV-\d{4}-\d{5}/)![0]
  const inv = (await (await page.request.get('/api/sales-invoices')).json() as { docNo: string; total: string }[]).find(i => i.docNo === no)!
  expect(Number(inv.total)).toBe(shown)
  await shot(page, 'disc-02-invoice-saved-total-matches')
})

test('finance: a receipt dated before the invoice it ticks is refused with the reason; the form stays filled; dated on the invoice day it is recorded', async ({ page }) => {
  await signIn(page, 'arjun')
  const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
  const r = await page.request.post('/api/sales-invoices', { data: { customerId: 'c2', wh: 'WH-DXB-MAIN', date: day(-1), lines: [{ sku: 'LED-12', qty: '1', unitPrice: '50' }] } })
  expect(r.status(), await r.text()).toBe(200)
  const inv = await r.json() as { docNo: string }
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // right after a reload the books are still loading and the voucher keys wait for them: press F6 until the receipt opens
  await expect(async () => { await page.keyboard.press('F6'); await expect(page.getByTestId('rcpt-customer')).toBeVisible({ timeout: 1500 }) }).toPass({ timeout: 20_000 })
  await page.getByTestId('rcpt-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  const date = page.getByRole('dialog').locator('input[type=date]').first()
  await date.fill(day(-2))
  await page.getByTestId('rcpt-save').click()
  await expect(page.locator('.toast').last()).toContainText('after this receipt')
  await expect(page.getByTestId(`rcpt-tick-${inv.docNo}`)).toBeChecked()
  await shot(page, 'date-01-receipt-before-invoice-refused')
  await date.fill(day(-1))
  await page.getByTestId('rcpt-save').click()
  await expect(page.locator('.toast').last()).toContainText('recorded against')
  await shot(page, 'date-02-receipt-on-invoice-day-recorded')
})
