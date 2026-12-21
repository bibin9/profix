import { test, expect, type Page } from '@playwright/test'

/* Functionality list, item 6: item variants, sales commissions, packages and shipments on the server. Each scenario
   is done through the screens by the role that does it, and read back from the API. */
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
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const month = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 7)
const TPL = `LSP${String(Date.now()).slice(-4)}`

test('variants: the Sharjah storekeeper makes a template with wattage and colour; every combination becomes its own item; Sales can look but not change', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/variants')
  await page.getByTestId('var-new').click()
  await page.getByTestId('var-sku').fill(TPL)
  await page.getByTestId('var-name').fill('LED slim panel')
  await page.getByTestId('var-cost').fill('20')
  await page.getByTestId('var-price').fill('40')
  await page.getByTestId('var-reorder').fill('5')
  await page.getByTestId('var-v1').fill('12W, 18W +6')
  await page.getByTestId('var-v2').fill('Warm white, Cool white, Daylight +2')
  await expect(page.getByTestId('var-count')).toHaveText('6 variants will be made.')
  await shot(page, '474-variants-new-template')
  await page.getByTestId('var-save').click()
  await okToast(page, `${TPL} created with 6 variants`)
  await expect(page.getByTestId('var-save')).toHaveCount(0)
  await expect(page.getByTestId('var-matrix')).toContainText('Daylight')
  await expect(page.getByTestId('var-list')).toContainText(`${TPL}-18W-DAYL`)
  await expect(page.getByTestId('var-make')).toHaveCount(0) // nothing missing, so no button
  const t = await apiGet<Row>(page, `/item-templates/${TPL}`)
  const v = Object.fromEntries(t.variants.map((x: Row) => [x.sku, x]))
  expect(Number(v[`${TPL}-18W-DAYL`].price)).toBe(48); expect(Number(v[`${TPL}-12W-WW`].price)).toBe(40)
  expect(new Set(t.variants.map((x: Row) => x.barcode)).size).toBe(6)
  await shot(page, '475-variants-matrix-and-list')

  // a new base price keeps each surcharge
  await page.getByTestId('var-base').fill('44')
  await page.getByTestId('var-reprice').click()
  await okToast(page, 'New base price set on all 6 variants')
  const t2 = await apiGet<Row>(page, `/item-templates/${TPL}`)
  expect(Number(t2.variants.find((x: Row) => x.sku === `${TPL}-18W-DAYL`).price)).toBe(52)
  await shot(page, '476-variants-repriced')

  // Sales sees the stock matrix but has no buttons to change it, and the server refuses
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/variants')
  await page.getByTestId('var-template').selectOption(TPL)
  await expect(page.getByTestId('var-matrix')).toBeVisible()
  await expect(page.getByTestId('var-new')).toHaveCount(0)
  await expect(page.getByTestId('var-reprice')).toHaveCount(0)
  expect((await page.request.post(`/api/item-templates/${TPL}/reprice`, { data: { price: '1' } })).status()).toBe(403)
  await shot(page, '477-variants-sales-read-only')

  // the template itself can never be sold; a variant sells at its own price
  await signIn(page, 'layla')
  const bad = await page.request.post('/api/sales-invoices', { data: { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: TPL, qty: 1 }] } })
  expect(bad.status()).toBeGreaterThanOrEqual(400); expect(await bad.text()).toContain('variant template')
  const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: `${TPL}-18W-DAYL`, qty: 2 }] })
  expect(inv.subtotal).toBe('104.00')
})

test('commissions: Finance sets Aisha\'s plan; her customer pays; she earns on the money received; Finance approves the month once and it is booked as owed', async ({ page }) => {
  // Aisha sells 50 panels to a Dubai customer and Finance takes the payment
  await signIn(page, 'aisha')
  const me = await apiGet<Row>(page, '/auth/me')
  const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 50 }] })
  await signIn(page, 'arjun')
  await post(page, '/customer-receipts', { customerId: 'c1', bankAccount: '1110', amount: inv.total, reference: 'TT 88120', allocations: [{ invoiceId: inv.id, amount: inv.total }] })

  await page.goto('/#/sales/commissions')
  await page.getByTestId('com-plan-new').click()
  await page.getByTestId('com-plan-user').selectOption(me.user.id)
  await page.getByTestId('com-rate').fill('2')
  await page.getByTestId('com-target').fill('1000')
  await page.getByTestId('com-bonus').fill('3')
  await shot(page, '478-commission-plan')
  await page.getByTestId('com-plan-save').click()
  await okToast(page, 'Commission plan saved')
  await expect(page.getByTestId('com-plan-edit')).toHaveCount(0)
  await expect(page.getByTestId('com-plans')).toContainText('Aisha')
  await expect(page.getByTestId('com-table')).toContainText('Aisha')
  const c = await apiGet<Row>(page, `/commissions?month=${month}`)
  const line = c.lines.find((l: Row) => l.userId === me.user.id)
  expect(line.invoices.some((i: Row) => i.invoiceId === inv.id)).toBe(true)
  const col = Number(line.collected), expected = Math.min(col, 1000) * 0.02 + Math.max(0, col - 1000) * 0.03
  expect(Number(line.commission)).toBeCloseTo(expected, 2)
  await page.getByTestId(`com-open-${me.user.id}`).click()
  await expect(page.getByTestId('com-detail')).toContainText(inv.docNo)
  await shot(page, '479-commission-before-approval')

  // Aisha sees her own commission only, with no approve or plan buttons
  await signIn(page, 'aisha')
  await page.goto('/#/sales/commissions')
  await expect(page.getByTestId('com-table')).toContainText('Aisha')
  await expect(page.getByTestId('com-approve')).toHaveCount(0)
  await expect(page.getByTestId('com-plan-new')).toHaveCount(0)
  await expect(page.getByTestId(`com-edit-${me.user.id}`)).toHaveCount(0)
  expect((await page.request.post('/api/commissions/approve', { data: { month } })).status()).toBe(403)
  await shot(page, '480-commission-salesperson-view')

  // Finance approves once; the button goes and the journal is Dr Sales Commission / Cr Commissions Payable
  await signIn(page, 'arjun')
  await page.goto('/#/sales/commissions')
  await page.getByTestId('com-approve').click()
  await okToast(page, /Commissions COM-.* approved/)
  await expect(page.getByTestId('com-approve')).toHaveCount(0)
  await expect(page.getByTestId('com-status')).toContainText('COM-')
  const after = await apiGet<Row>(page, `/commissions?month=${month}`)
  expect(after.run.total).toBe(c.total)
  const j = await apiGet<Row[]>(page, `/journals?sourceId=${after.run.id}&limit=50`)
  expect(j.length).toBeGreaterThanOrEqual(2)
  expect((await page.request.post('/api/commissions/approve', { data: { month } })).status()).toBe(409)
  await shot(page, '481-commission-approved')

  // HR has no access to commissions
  await signIn(page, 'mariam')
  expect((await page.request.get(`/api/commissions?month=${month}`)).status()).toBe(403)
})

test('packages: the Sharjah storekeeper packs a posted delivery, ships it by courier with the airway bill, and records who signed; each button goes once its step is done', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 3 }] })
  const dn = inv.delivery.docNo as string

  // Sales (Dubai and Abu Dhabi) does not see the Sharjah delivery and cannot pack
  await signIn(page, 'aisha')
  await page.goto('/#/sales/packages')
  await expect(page.getByTestId('pkg-queue')).toBeVisible()
  await expect(page.getByTestId('pkg-queue')).not.toContainText(dn)
  await expect(page.getByTestId('pkg-queue').getByRole('button', { name: 'Pack' })).toHaveCount(0)
  await shot(page, '482-packages-sales-view')

  await signIn(page, 'yousuf')
  await page.goto('/#/sales/packages')
  await page.getByTestId(`pkg-pack-${dn}`).click()
  await page.getByTestId('pkg-boxes').fill('2')
  await page.getByTestId('pkg-weight').fill('6.5')
  await page.getByTestId('pkg-dims').fill('60 x 40 x 30 cm')
  await page.getByTestId('pkg-notes').fill('Fragile, keep upright')
  await shot(page, '483-packages-pack-form')
  await page.getByTestId('pkg-save').click()
  await okToast(page, /PKG-.* packed: 2 boxes/)
  await expect(page.getByTestId('pkg-panel')).toBeVisible()
  await expect(page.getByTestId('pkg-ship')).toBeVisible()
  await expect(page.getByTestId('pkg-unpack')).toBeVisible()
  await expect(page.getByTestId('pkg-deliver')).toHaveCount(0)
  await page.getByTestId('pkg-tab-queue').click()
  await expect(page.getByTestId('pkg-queue')).not.toContainText(dn)
  await page.getByTestId('pkg-tab-Packed').click()
  await page.getByTestId('pkg-list').getByText(dn, { exact: true }).click()

  // courier: the airway bill is needed before Ship is enabled
  await page.getByTestId('pkg-carrier').selectOption('Aramex')
  await expect(page.getByTestId('pkg-ship')).toBeDisabled()
  await page.getByTestId('pkg-tracking').fill('AWB 4411 2290')
  await page.getByTestId('pkg-charge').fill('35')
  await shot(page, '484-packages-ship-form')
  await page.getByTestId('pkg-ship').click()
  await okToast(page, /shipped by Aramex \(SHP-/)
  await expect(page.getByTestId('pkg-ship')).toHaveCount(0)
  await expect(page.getByTestId('pkg-unpack')).toHaveCount(0)
  await expect(page.getByTestId('pkg-ship-info')).toContainText('AWB 4411 2290')
  await expect(page.getByTestId('pkg-deliver')).toBeDisabled()
  await page.getByTestId('pkg-received-by').fill('Omar Haddad (site store)')
  await shot(page, '485-packages-shipped')
  await page.getByTestId('pkg-deliver').click()
  await okToast(page, 'delivered, signed by Omar Haddad')
  await expect(page.getByTestId('pkg-deliver')).toHaveCount(0)
  await expect(page.getByTestId('pkg-delivered-info')).toContainText('Omar Haddad')
  const k = (await apiGet<Row>(page, '/packages')).packages.find((x: Row) => x.deliveryNo === dn)
  expect(k.status).toBe('Delivered'); expect(k.actions).toEqual([])
  await shot(page, '486-packages-delivered')
})

test('packages: a wrong packing is undone before it ships and the delivery goes back to the queue; the own van needs a driver; nothing is posted to the books', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c4', wh: 'WH-SHJ', deliver: true, lines: [{ sku: 'LED-12', qty: 1 }] })
  const dn = inv.delivery.docNo as string
  const jBefore = (await apiGet<Row[]>(page, '/journals?limit=500')).length

  await signIn(page, 'yousuf')
  await page.goto('/#/sales/packages')
  await page.getByTestId(`pkg-pack-${dn}`).click()
  await page.getByTestId('pkg-weight').fill('2')
  await page.getByTestId('pkg-save').click()
  await okToast(page, /PKG-.* packed: 1 box\./)
  await page.getByTestId('pkg-unpack').click()
  await okToast(page, `${dn} is back in the packing queue`)
  await expect(page.getByTestId('pkg-panel')).toHaveCount(0)
  await expect(page.getByTestId('pkg-queue')).toContainText(dn)
  await shot(page, '487-packages-unpacked')

  await page.getByTestId(`pkg-pack-${dn}`).click()
  await page.getByTestId('pkg-boxes').fill('1')
  await page.getByTestId('pkg-weight').fill('2.4')
  await page.getByTestId('pkg-save').click()
  await okToast(page, /packed/)
  await expect(page.getByTestId('pkg-ship')).toBeDisabled() // own van, no driver yet
  await page.getByTestId('pkg-driver').fill('Rafiq / SHJ-3391')
  await page.getByTestId('pkg-ship').click()
  await okToast(page, /shipped by Own van/)
  await expect(page.getByTestId('pkg-ship-info')).toContainText('Rafiq / SHJ-3391')
  await shot(page, '488-packages-own-van')

  await signIn(page, 'layla')
  expect((await apiGet<Row[]>(page, '/journals?limit=500')).length).toBe(jBefore)
  // Finance can see the package but has nothing to do on it
  await signIn(page, 'arjun')
  await page.goto('/#/sales/packages')
  await page.getByTestId('pkg-tab-Shipped').click()
  await page.getByTestId('pkg-list').getByText(dn, { exact: true }).click()
  await expect(page.getByTestId('pkg-panel')).toBeVisible()
  await expect(page.getByTestId('pkg-deliver')).toHaveCount(0)
  await expect(page.getByTestId('pkg-received-by')).toHaveCount(0)
  await shot(page, '489-packages-finance-read-only')
})
