import { test, expect, type Page } from '@playwright/test'

/* UAT 21 Dec: "One order from quotations" refused with "01 is listed twice" when two ticked quotations quoted the same
   item. The same item at the same price, tax code and unit now goes on one order line with the quantities added; the
   same item at another price is refused with a message naming the quotations. Screenshots go to SHOTS_DIR when set. */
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
type Row = Record<string, any>
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const fresh = async (page: Page, hash = '/#/') => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const CUST = 'Same Item Quotes Trading LLC'
let cust: Row
/** a quotation saved (a draft) and submitted (Ready to send), as the screens do */
const quote = async (page: Page, lines: object[]) => { const q = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines, draft: true }); return post(page, `/quotations/${q.id}/submit`, {}) }
const openCombine = async (page: Page) => {
  await fresh(page, '/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(CUST) }).first().click()
  await page.getByTestId('party-profile').click()
  await drawer(page).getByTestId('pending-quotes-party').click()
  await expect(drawer(page).getByTestId('quote-multi-list')).toBeVisible()
}

for (const who of [{ u: 'aisha', role: 'sales' }, { u: 'layla', role: 'owner' }]) {
  test(`${who.role}: two quotations with item LED-12 at the same price make one order with one LED-12 line`, async ({ page }) => {
    await signIn(page, who.u)
    if (!cust) cust = await post(page, '/customers', { name: CUST, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30, creditLimit: '0' })
    const a = await quote(page, [{ sku: 'LED-12', qty: '1', unitPrice: '38' }, { sku: 'SWT-1G', qty: '2' }])
    const b = await quote(page, [{ sku: 'LED-12', qty: '1', unitPrice: '38' }])
    await openCombine(page)
    await drawer(page).getByTestId(`quote-multi-pick-${a.docNo}`).check()
    await drawer(page).getByTestId(`quote-multi-pick-${b.docNo}`).check()
    await shot(page, `cq-${who.role}-01-two-quotations-same-item-ticked`)
    await drawer(page).getByTestId('quote-multi-save').click()
    await expect(toast(page)).toContainText('made from quotations')
    await expect(page.locator('.drawer')).toHaveCount(1)
    await shot(page, `cq-${who.role}-02-one-order-one-line`)
    const qa = await get(page, `/quotations/${a.id}`), qb = await get(page, `/quotations/${b.id}`)
    expect(qa.status).toBe('accepted'); expect(qb.salesOrderId).toBe(qa.salesOrderId)
    const o = await get(page, `/sales-orders/${qa.salesOrderId}`)
    expect(o.lines.map((l: Row) => [l.sku, Number(l.qty), Number(l.unitPrice)])).toEqual([['LED-12', 2, 38], ['SWT-1G', 2, Number(a.lines.find((l: Row) => l.sku === 'SWT-1G').unitPrice)]])
    expect(Number(o.total).toFixed(2)).toBe((Number(a.total) + Number(b.total)).toFixed(2))
    await expect(drawer(page)).toContainText('LED-12')
  })
}

test('sales: the same item at two prices is refused with a message naming both quotations; both stay open', async ({ page }) => {
  await signIn(page, 'aisha')
  const a = await quote(page, [{ sku: 'LED-12', qty: '1', unitPrice: '38' }])
  const b = await quote(page, [{ sku: 'LED-12', qty: '1', unitPrice: '36' }])
  await openCombine(page)
  await drawer(page).getByTestId(`quote-multi-pick-${a.docNo}`).check()
  await drawer(page).getByTestId(`quote-multi-pick-${b.docNo}`).check()
  await drawer(page).getByTestId('quote-multi-save').click()
  await expect(toast(page)).toContainText(`LED-12 is quoted at 38.00 SR on ${a.docNo} and at 36.00 SR on ${b.docNo}`)
  await shot(page, 'cq-sales-03-different-prices-refused')
  // the panel stays, with both still ticked
  await expect(drawer(page).getByTestId(`quote-multi-pick-${a.docNo}`)).toBeChecked()
  expect((await get(page, `/quotations/${a.id}`)).status).toBe('ready')
  expect((await get(page, `/quotations/${b.id}`)).status).toBe('ready')
})
