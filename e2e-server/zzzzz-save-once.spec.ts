import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* Financial review 9 Dec: a save is posted once. A double click on Save, or a connection that drops after the server
   saved (the screen sends the change again with the same save key), gives one receipt or invoice, not two. */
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
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const receiptsOf = async (page: Page, customerId: string) => (await apiGet<{ docNo: string; allocations: { invoiceId: string }[] }[]>(page, `/customer-receipts?customerId=${customerId}`))

test('finance: the connection drops after the receipt was saved; the screen sends it again and still one receipt is recorded', async ({ page }) => {
  await signIn(page, 'arjun')
  const c = { id: 'c2' } // C-002 Desert Rose Interiors in the sample company
  const inv = await apiPost<{ id: string; docNo: string }>(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '100' }] })
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const before = (await receiptsOf(page, c.id)).length
  // the first send reaches the server and is saved, then the answer is lost on the way back
  const keys: string[] = []
  let dropped = false
  // BR-104 stage 3: Save sends the receipt as a draft first (then Submit posts it once); that save is the one dropped here
  await page.route('**/api/posting-drafts', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    keys.push(route.request().headers()['idempotency-key'] ?? '')
    if (!dropped) { dropped = true; await route.fetch(); return route.abort('connectionreset') }
    return route.continue()
  })
  await page.keyboard.press('F6')
  await page.getByTestId('rcpt-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await shot(page, 'once-01-receipt-before-save')
  await page.getByTestId('rcpt-save').click()
  await expect(page.locator('.toast').last()).toContainText('recorded against')
  await shot(page, 'once-02-receipt-saved-once-after-dropped-connection')
  expect(keys.length, 'sent twice').toBe(2)
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,100}$/)
  expect(keys[1], 'the same save key both times').toBe(keys[0])
  const after = await receiptsOf(page, c.id)
  expect(after.length - before).toBe(1)
  expect(after.filter(r => r.allocations.some(a => a.invoiceId === inv.id))).toHaveLength(1)
  // and one draft, not two (the repeated save answered from the first)
  const drafts = ((await (await page.request.get('/api/posting-drafts?status=all&type=receipt&mine=1')).json()).drafts as { summary: string }[]).filter(d => d.summary === inv.docNo)
  expect(drafts).toHaveLength(1)
  const open = (await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv.id)!
  expect(Number(open.outstanding)).toBe(0)
})

test('sales: a double click on Post sales invoice raises one invoice', async ({ page }) => {
  await signIn(page, 'aisha')
  const count = async () => (await apiGet<{ customerName: string }[]>(page, '/sales-invoices')).filter(i => i.customerName === 'Desert Rose Interiors').length
  const before = await count()
  const posts: string[] = []
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/sales-invoices')) posts.push(r.headers()['idempotency-key'] ?? '') })
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('1')
  await shot(page, 'once-03-invoice-before-double-click')
  await page.getByTestId('inv-save').dblclick()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await shot(page, 'once-04-invoice-raised-once')
  expect(await count() - before).toBe(1)
  expect(new Set(posts).size, 'at most one save key went out').toBeLessThanOrEqual(1)
})
