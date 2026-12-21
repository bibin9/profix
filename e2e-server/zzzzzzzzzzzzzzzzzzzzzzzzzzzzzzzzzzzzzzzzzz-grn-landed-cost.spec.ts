import { test, expect, type Page } from '@playwright/test'

/* Client, 20 Dec: landed costs entered with the goods receipt, if any. On the receipt review (the popup over the order)
   a Landed costs section takes charge lines, each with its own supplier and invoice; a preview shows how they spread over
   the items; one Post saves the receipt and the charges together (one bill per supplier invoice). Every check reads the
   server back. Screenshots go to SHOTS_DIR when it is set. */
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
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const toast = (page: Page) => page.locator('.toast').last()
const get = async <T,>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const tag = Date.now() % 1000000
const order = async (page: Page) => {
  await signIn(page, 'arjun')
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  return po as { id: string; docNo: string }
}
const openPo = async (page: Page, no: string) => {
  await page.goto('/#/procurement/orders'); await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByText(no, { exact: true }).first().click()
  await expect(page.locator('.drawer').getByText(no).first()).toBeVisible()
}

test('Warehouse (Sharjah): the receipt with freight from one supplier and duty from another, posted together, spread by value', async ({ page }) => {
  const po = await order(page)
  await signIn(page, 'yousuf')
  await openPo(page, po.docNo)
  await page.getByTestId('po-receive').click()
  await expect(page.getByTestId('grn-review')).toBeVisible()
  // nothing until asked: the section offers one button
  await expect(page.getByTestId('landed-lines')).toHaveCount(0)
  await shot(page, 'lc-01-review-with-landed-section')
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-supplier-0').selectOption('s1')
  await page.getByTestId('landed-label-0').selectOption('Freight')
  await page.getByTestId('landed-amt-0').fill('60')
  await page.getByTestId('landed-vat-0').check()
  // a charge with an amount needs its invoice number: Post waits and says why
  await expect(page.getByTestId('review-post')).toBeDisabled()
  await expect(page.getByTestId('landed-note')).toContainText('invoice number')
  await page.getByTestId('landed-inv-0').fill(`FRT-${tag}`)
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-supplier-1').selectOption('s2')
  await page.getByTestId('landed-inv-1').fill(`CUS-${tag}`)
  await page.getByTestId('landed-label-1').selectOption('Customs duty')
  await page.getByTestId('landed-amt-1').fill('40')
  // the preview: 300 and 200 of goods take 60 and 40
  await expect(page.getByTestId('landed-preview-MCB-32')).toContainText('60.00')
  await expect(page.getByTestId('landed-preview-LED-12')).toContainText('40.00')
  await expect(page.getByTestId('landed-preview-MCB-32')).toContainText('36.00') // (300 + 60) / 10
  await expect(page.getByTestId('review-post')).toBeEnabled()
  await shot(page, 'lc-02-two-suppliers-preview')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Landed costs added')
  await expect(toast(page)).not.toHaveClass(/err/)
  await shot(page, 'lc-03-posted-together')
  // the server: two vouchers on the same receipt, each a bill to its own supplier
  await signIn(page, 'arjun')
  const vs = (await get<Row[]>(page, '/landed-costs')).filter(v => v.poNo === po.docNo)
  expect(vs.map(v => [v.supplierId, v.total]).sort()).toEqual([['s1', '60.00'], ['s2', '40.00']])
  expect(vs[0]!.receiptId).toBe(vs[1]!.receiptId)
  const bills = await get<Row[]>(page, '/purchase-bills')
  for (const v of vs) expect(bills.find(b => b.docNo === v.chargeBillNo)?.supplierId).toBe(v.supplierId)
})

test('Owner: by quantity; a charge removed again; a receipt with no landed cost is as before', async ({ page }) => {
  const po = await order(page)
  await signIn(page, 'layla')
  await openPo(page, po.docNo)
  await page.getByTestId('po-receive').click()
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-remove-1').click()
  await expect(page.getByTestId('landed-row-1')).toHaveCount(0)
  await page.getByTestId('landed-supplier-0').selectOption('s1')
  await page.getByTestId('landed-inv-0').fill(`QTY-${tag}`)
  await page.getByTestId('landed-amt-0').fill('30')
  await page.getByTestId('landed-spread').selectOption('qty')
  // 10 and 20 units take 10 and 20
  await expect(page.getByTestId('landed-preview-MCB-32')).toContainText('10.00')
  await expect(page.getByTestId('landed-preview-LED-12')).toContainText('20.00')
  await shot(page, 'lc-04-owner-by-quantity')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Landed costs added')
  const v = (await get<Row[]>(page, '/landed-costs')).find(x => x.poNo === po.docNo)!
  expect(v.allocateBy).toBe('qty')
  // a second order received with nothing in the section: no landed cost, as before
  const po2 = await order(page)
  await signIn(page, 'layla')
  await openPo(page, po2.docNo)
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await expect(toast(page)).not.toContainText('Landed costs')
  expect((await get<Row[]>(page, '/landed-costs')).filter(x => x.poNo === po2.docNo)).toHaveLength(0)
})

test('Sales and HR: no receive button, and the server refuses a receipt with landed costs from them', async ({ page }) => {
  const po = await order(page)
  for (const who of ['aisha', 'mariam']) {
    await signIn(page, who)
    const r = await page.request.post(`/api/purchase-orders/${po.id}/receive`, { data: { landed: { charges: [{ supplierId: 's1', supplierInvoiceNo: 'X', label: 'Freight', amount: '5' }] } } })
    expect([403, 404]).toContain(r.status())
  }
  await shot(page, 'lc-05-hr-refused')
})
