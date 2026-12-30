import { test, expect, type Page } from '@playwright/test'

/* Client, 26 Dec: a request for quotation opened from another document said "RFQ not found". It opens in place now, from the
   search, Related transactions and the register. The same is checked for every document of one chain, from the sales order
   to the supplier payment and return: each link that is offered opens its document, for each role that buys or pays. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 }); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, email: string, pw = PW) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(email); await page.getByTestId('login-password').fill(pw); await page.getByTestId('login-submit').click()
}
const in_ = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
type Row = Record<string, any>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const find = async (page: Page, no: string) => {
  await page.getByTestId('global-search').fill(no)
  const hit = page.locator('.search-hit').filter({ has: page.locator('span:first-child', { hasText: new RegExp('^' + no) }) }).first() // an order made from the request has its number too
  await expect(hit).toBeVisible({ timeout: 15_000 }); await hit.click()
  await expect(drawer(page)).toContainText(no)
}
const lost = /not found|no longer exists|does not exist|Not available/i
/** Opens every link of Related transactions on the panel in view, one after another; each must show its document. */
async function openAll(page: Page, from: string) {
  const top = drawer(page)
  await expect(top.getByTestId('related').or(top.getByTestId('related-none'))).toBeVisible({ timeout: 15_000 })
  const ids = await top.locator('[data-testid^="related-open-"]').evaluateAll(xs => xs.map(x => x.getAttribute('data-testid')!))
  const n = await page.locator('.drawer').count()
  for (const id of ids) {
    await drawer(page).getByTestId(id).click()
    await expect(page.locator('.drawer')).toHaveCount(n + 1)
    const no = id.replace('related-open-', '')
    await expect.soft(drawer(page), `${from} to ${no}`).toContainText(no, { timeout: 10_000 })
    await expect.soft(drawer(page).locator('.drawer-head, header').first(), `${from} to ${no}`).not.toContainText(lost)
    await page.keyboard.press('Escape')
    await expect(page.locator('.drawer')).toHaveCount(n)
  }
  return ids.length
}

test.describe.configure({ mode: 'serial' })
const tag = Date.now() % 100000, email = `linkbuyer${tag}@marwacoast.example`
let so: Row, rfq: Row, po: Row, bill: Row
const docs: string[] = []

test('Owner: from the order to the request, its price, award and order, all in the panel', async ({ page }) => {
  await signIn(page, 'layla@marwacoast.example'); await in_(page)
  const sku = `LINK-${tag}`
  await post(page, '/items', { sku, name: 'Link test fitting', uom: 'PCS', category: 'Lighting', salePrice: '40' })
  so = await post(page, '/sales-orders', { customerId: 'c4', wh: 'WH-SHJ', lines: [{ sku, qty: 5 }] }); await post(page, `/sales-orders/${so.id}/confirm`, {})
  rfq = await post(page, '/rfqs', { wh: 'WH-SHJ', supplierIds: ['s2', 's3'], lines: [{ sku, qty: 7 }], soId: so.id, draft: true })
  await page.goto('/#/sales/orders'); await page.reload(); await in_(page)
  await find(page, so.docNo)
  await drawer(page).getByTestId(`related-open-${rfq.docNo}`).click()
  await expect(drawer(page).getByTestId('rfq-panel')).toBeVisible()
  await shot(page, '20-rfq-opened-from-the-order')
  // the draft is changed and sent here
  await drawer(page).getByTestId('rfq-edit').click(); await drawer(page).getByTestId('rfq-sups-s1').check(); await drawer(page).getByTestId('rfq-save').click()
  await expect(drawer(page).getByTestId('offer-s1-' + sku)).toHaveCount(0)
  await drawer(page).getByTestId('rfq-submit').click()
  await expect(drawer(page).getByTestId('rfq-submit')).toHaveCount(0)
  for (const [s, p] of [['s2', '21'], ['s3', '19']] as const) { await drawer(page).getByTestId(`offer-${s}-${sku}`).fill(p); await drawer(page).getByTestId(`offer-save-${s}-${sku}`).click(); await expect(drawer(page).getByTestId(`rfq-total-${s}`)).toContainText('AED') }
  // Add supplier over the panel, then back on it
  await drawer(page).getByTestId('rfq-add-supplier').click(); await drawer(page).getByTestId('rfq-add-s4').check(); await shot(page, '21-add-supplier-over-the-panel')
  await drawer(page).getByTestId('rfq-add-save').click()
  await expect(drawer(page).getByTestId(`offer-s4-${sku}`)).toBeVisible()
  await drawer(page).getByTestId('rfq-award').click()
  await expect(drawer(page).getByTestId('rfq-awarded')).toContainText('PO-')
  await expect(drawer(page).getByTestId('rfq-award')).toHaveCount(0)
  await drawer(page).getByTestId('rfq-awarded').getByRole('button').click()
  await expect(drawer(page)).toContainText('PO-'); await expect(drawer(page)).not.toContainText(lost)
  await page.keyboard.press('Escape'); await expect(drawer(page).getByTestId('rfq-awarded')).toBeVisible()
  await shot(page, '22-rfq-awarded-in-the-panel')

  // the rest of the chain: received, billed, part paid, one returned
  const now = ((await (await page.request.get(`/api/rfqs/${rfq.id}`)).json()) as Row)
  po = { id: now.poId, docNo: now.poNo }
  await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, {})
  bill = await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `LNK-${tag}`, poId: po.id, lines: [{ poLineNo: 1, qty: 7 }] })
  await post(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '50', allocations: [{ billId: bill.id, amount: '50' }] })
  await post(page, '/purchase-returns', { poId: po.id, reason: 'Damaged', lines: [{ lineNo: 1, qty: 1 }] })
  const rel = (await (await page.request.get(`/api/related/rfq/${rfq.id}`)).json()) as { rows: Row[] }
  docs.push(...rel.rows.map(r => r.no as string))
  expect(new Set(rel.rows.map(r => r.type)).size, docs.join(' ')).toBeGreaterThanOrEqual(6)
  await post(page, '/users', { email, name: `Link Buyer ${tag}`, roleId: 'purchaser', branches: 'all', password: 'Temp-pass-2026' })
})

for (const who of ['layla', 'arjun', 'purchaser', 'yousuf']) test(`${who}: every link offered on every document of the chain opens it`, async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, who === 'purchaser' ? email : `${who}@marwacoast.example`, who === 'purchaser' ? 'Temp-pass-2026' : PW)
  if (who === 'purchaser') { await page.getByTestId('login-new-password').fill('Rashid-own-pass-2026'); await page.getByTestId('login-new-password2').fill('Rashid-own-pass-2026'); await page.getByTestId('login-submit').click() }
  await in_(page)
  await page.goto('/#/procurement/rfqs'); await page.reload(); await in_(page)
  await find(page, rfq.docNo)
  await expect(drawer(page).getByTestId('rfq-panel')).toBeVisible()
  await shot(page, `23-rfq-from-search-${who}`)
  const open = await openAll(page, `${who}: ${rfq.docNo}`)
  expect(open).toBeGreaterThan(0)
  const mine = await drawer(page).locator('[data-testid^="related-open-"]').evaluateAll(xs => xs.map(x => x.getAttribute('data-testid')!))
  for (const id of mine) { await drawer(page).getByTestId(id).click(); await openAll(page, `${who}: ${id.replace('related-open-', '')}`); await page.keyboard.press('Escape'); await expect(page.locator('.drawer')).toHaveCount(1) }
})

test('phone: the request opened from the search fits at 390 wide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla@marwacoast.example'); await in_(page)
  const open = await post(page, '/rfqs', { wh: 'WH-SHJ', supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }], soId: undefined })
  const list = (await (await page.request.get('/api/rfqs')).json()) as { rows: Row[] }
  expect(list.rows.some(r => r.id === open.id)).toBe(true)
  await page.goto('/#/procurement/register/all'); await page.reload(); await in_(page)
  await page.getByText(open.docNo, { exact: true }).first().click()
  await expect(drawer(page).getByTestId('rfq-panel')).toBeVisible()
  expect(await drawer(page).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, '24-phone-rfq-panel')
  await drawer(page).getByTestId('rfq-matrix').scrollIntoViewIfNeeded(); await shot(page, '25-phone-rfq-prices')
})
