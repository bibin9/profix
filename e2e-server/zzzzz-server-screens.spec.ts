import { test, expect, type Page } from '@playwright/test'

/* The screens that only saved in the demo, now on the server (9 Dec). One block per screen, every role that sees it.
   Runs after the other server tests; it makes its own records. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const noServerRefusal = async (page: Page) => expect(page.locator('.toast', { hasText: 'not connected to the server' })).toHaveCount(0)
const uniq = () => Date.now().toString(36).slice(-5).toUpperCase()

/* ---------------- Landed cost ---------------- */
test.describe('landed cost on the server', () => {
  let grnNo = '', forwarder = '', fwdName = ''
  test('setup (owner, by API): a forwarder, and an order received in Sharjah', async ({ page }) => {
    await signIn(page, 'layla')
    fwdName = `Seabridge Freight ${uniq()}`
    forwarder = (await apiPost<{ id: string }>(page, '/suppliers', { name: fwdName, city: 'Dubai', creditDays: 30 })).id
    const po = (await apiPost<{ id: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 40, unitPrice: '17.50' }, { sku: 'DB-12W', qty: 4, unitPrice: '145' }] })).id
    await apiPost(page, `/purchase-orders/${po}/confirm`, {})
    grnNo = (await apiPost<{ receipt: { docNo: string } }>(page, `/purchase-orders/${po}/receive`, {})).receipt.docNo
    expect(grnNo).toMatch(/^GRN-/)
    expect(forwarder).toBeTruthy()
  })

  test('warehouse (Sharjah): adds freight and duty to the goods receipt; one bill to the forwarder; the voucher shows the spread', async ({ page }) => {
    await signIn(page, 'yousuf')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.getByRole('heading', { name: 'Landed Costs' })).toBeVisible()
    await page.getByTestId('lcv-new').click()
    const rv = await page.getByTestId('lcv-receipt').locator('option', { hasText: grnNo }).getAttribute('value')
    await page.getByTestId('lcv-receipt').selectOption(rv!)
    await expect(page.getByText(`Goods on ${grnNo}`)).toBeVisible()
    await page.getByTestId('lcv-supplier').selectOption({ label: fwdName })
    await page.getByTestId('lcv-ref').fill(`SB-${uniq()}`)
    await page.getByTestId('lcv-amt-0').fill('320')
    await page.getByTestId('lcv-amt-1').fill('160')
    await expect(page.getByTestId('lcv-save')).toContainText('480.00')
    await shot(page, 'srv-lcv-01-form')
    await page.getByTestId('lcv-save').click()
    await okToast(page, /Landed cost LCV-\d{4}-\d{5} added/)
    await noServerRefusal(page)
    await expect(page.getByText(`${grnNo} on`)).toBeVisible()
    await expect(page.getByText('Added to the cost of each item')).toBeVisible()
    // the warehouse role does not see bills, so no link to one it could not open
    await expect(page.getByTestId('lcv-open-bill')).toHaveCount(0)
    await shot(page, 'srv-lcv-02-voucher')
    // the receipt is no longer offered, and the list shows the voucher
    await page.keyboard.press('Escape')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.locator('main')).toContainText(grnNo)
    await shot(page, 'srv-lcv-03-list')
    await page.getByTestId('lcv-new').click()
    await expect(page.getByTestId('lcv-receipt').locator('option', { hasText: grnNo })).toHaveCount(0)
  })

  test('finance: sees the voucher and the forwarder bill (480 + 16 VAT); the Landed Costs screen button is for receiving only', async ({ page }) => {
    await signIn(page, 'arjun')
    const bills = await apiGet<{ supplierId: string; total: string }[]>(page, '/purchase-bills')
    expect(bills.find(b => b.supplierId === forwarder)?.total).toBe('496.00')
    await page.goto('/#/procurement/landed-costs')
    await expect(page.locator('main')).toContainText(grnNo)
    await expect(page.getByTestId('lcv-new')).toHaveCount(0)
    await page.locator('main').getByText(grnNo).first().click()
    await page.getByTestId('lcv-open-bill').click()
    await expect(page.getByText('496.00').first()).toBeVisible()
    await shot(page, 'srv-lcv-04-finance-charges-bill')
  })

  test('sales: no landed costs screen', async ({ page }) => {
    await signIn(page, 'aisha')
    expect((await page.request.get('/api/landed-costs')).status()).toBe(403)
  })
})
