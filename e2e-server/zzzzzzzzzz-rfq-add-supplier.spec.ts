import { test, expect, type Page } from '@playwright/test'

/* "Add supplier" on a submitted request for quotation (client, 26 Dec): a popup over the comparison, with + New supplier.
   Prices typed or saved on the comparison stay. Only those who buy see it, and only while quotes are coming in. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 }); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, email: string, pw = PW) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(email); await page.getByTestId('login-password').fill(pw); await page.getByTestId('login-submit').click()
}
const as = async (page: Page, who: string) => { await signIn(page, `${who}@marwacoast.example`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
type Row = Record<string, any>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const openRfq = async (page: Page, no: string) => {
  await page.goto('/#/procurement/rfqs'); await page.reload()
  await page.getByRole('tab', { name: 'All', exact: true }).click()
  await page.getByTestId('rfq-list').getByText(no, { exact: true }).first().click()
  await expect(page.getByTestId('rfq-panel')).toBeVisible()
}
const newRfq = (page: Page, wh = 'WH-DXB-MAIN', draft = true) => post(page, '/rfqs', { wh, supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }], draft })
const names = async (page: Page) => page.getByTestId('rfq-matrix').locator('thead th').allTextContents()

test.describe.configure({ mode: 'serial' })
const tag = Date.now() % 100000

test('Finance: draft, submit, add a supplier with a price half typed, quote, award', async ({ page }) => {
  await as(page, 'arjun')
  const r = await newRfq(page)
  await openRfq(page, r.docNo)
  await expect(page.getByTestId('rfq-add-supplier')).toHaveCount(0) // a draft is changed with Edit
  await page.getByTestId('rfq-submit').click(); await okToast(page, /submitted and sent to 2 suppliers/)
  await page.getByTestId('offer-s2-LED-12').fill('21'); await page.getByTestId('offer-save-s2-LED-12').click(); await okToast(page, 'Quote recorded.')
  await page.getByTestId('offer-s3-LED-12').fill('22.5') // typed, not saved
  await shot(page, '01-finance-add-supplier-button')
  await page.getByTestId('rfq-add-supplier').click()
  const pop = page.locator('.drawer').last()
  await expect(pop).toContainText(`Add suppliers to ${r.docNo}`)
  await expect(pop.getByTestId('rfq-add-s2')).toHaveCount(0); await expect(pop.getByTestId('rfq-add-s3')).toHaveCount(0)
  await expect(pop.getByTestId('rfq-add-save')).toBeDisabled()
  await expect(pop.getByTestId('rfq-add-new')).toHaveCount(0) // Finance does not create suppliers
  await pop.getByTestId('rfq-add-s1').check()
  await shot(page, '02-finance-popup-supplier-ticked')
  await pop.getByTestId('rfq-add-save').click(); await okToast(page, `added to ${r.docNo}`)
  await expect(pop.getByTestId('rfq-add-save')).toHaveCount(0)
  await expect(page.getByTestId('offer-s1-LED-12')).toBeVisible()
  await expect(page.getByTestId('offer-s3-LED-12')).toHaveValue('22.5')
  await expect(page.getByTestId('rfq-total-s2')).toContainText('105.00')
  await shot(page, '03-finance-third-column-prices-kept')
  await page.getByTestId('offer-s1-LED-12').fill('18'); await page.getByTestId('offer-save-s1-LED-12').click(); await okToast(page, 'Quote recorded.')
  await expect(page.getByTestId('rfq-pick')).toHaveValue('s1')
  await page.getByTestId('rfq-award').click(); await okToast(page, /Draft purchase order PO-/)
  await expect(page.getByTestId('rfq-awarded')).toBeVisible()
  await expect(page.getByTestId('rfq-add-supplier')).toHaveCount(0)
  await expect(page.locator('[data-action="add_supplier"]')).toContainText('Supplier added')
  await shot(page, '04-finance-awarded-button-gone')
})

test('Owner: + New supplier in the popup comes back ticked and is added; cancelled hides the button', async ({ page }) => {
  await as(page, 'layla')
  const r = await newRfq(page, 'WH-SHJ', false), name = `Gulf Lighting Traders ${tag}`
  await openRfq(page, r.docNo)
  await page.getByTestId('offer-s2-LED-12').fill('19')
  await page.getByTestId('rfq-add-supplier').click()
  await page.getByTestId('rfq-add-s1').check()
  await page.getByTestId('rfq-add-new').click()
  const pop = page.locator('.drawer').last()
  await pop.getByTestId('party-name').fill(name)
  for (const [id, v] of [['party-phone', '501112255'], ['party-contact', 'Rana Aziz'], ['party-email', `rana${tag}@gulf.example`]] as const) if (await pop.getByTestId(id).count()) await pop.getByTestId(id).fill(v)
  await pop.getByTestId('party-vat-status').selectOption('unregistered'); await pop.getByTestId('party-trade-licence').fill(`TL-${tag}`); await pop.getByTestId('party-licence-expiry').fill('2027-12-31'); await pop.getByTestId('party-city').selectOption('Sharjah')
  await shot(page, '05-owner-new-supplier-popup')
  await pop.getByTestId('party-save').click()
  const list = page.getByTestId('rfq-add-sups')
  await expect(list.locator('label').filter({ hasText: name }).locator('input')).toBeChecked()
  await expect(page.getByTestId('rfq-add-s1')).toBeChecked()
  await shot(page, '06-owner-new-supplier-ticked')
  await page.getByTestId('rfq-add-save').click(); await okToast(page, name)
  // the message for the supplier saved a moment ago has the same name, so the table is given time to draw again
  await expect.poll(async () => (await names(page)).join('|')).toContain(name)
  await expect(page.getByTestId('offer-s2-LED-12')).toHaveValue('19')
  await shot(page, '07-owner-four-suppliers')
  await page.getByTestId('rfq-cancel').click(); await okToast(page, 'cancelled')
  await expect(page.getByTestId('rfq-add-supplier')).toHaveCount(0)
})

test('a Sharjah purchaser may; the storekeeper and Sales may not', async ({ page }) => {
  await as(page, 'layla')
  const shj = await newRfq(page, 'WH-SHJ', false), dxb = await newRfq(page, 'WH-DXB-MAIN', false)
  const email = `shjbuyer${tag}@marwacoast.example`
  await post(page, '/users', { email, name: `Sharjah Buyer ${tag}`, roleId: 'purchaser', branches: ['BR-SHJ'], password: 'Temp-pass-2026' })
  await signIn(page, email, 'Temp-pass-2026')
  await page.getByTestId('login-new-password').fill('Rashid-own-pass-2026'); await page.getByTestId('login-new-password2').fill('Rashid-own-pass-2026'); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await openRfq(page, shj.docNo)
  await expect(page.getByTestId('rfq-list')).not.toContainText(dxb.docNo)
  await page.getByTestId('rfq-add-supplier').click(); await page.getByTestId('rfq-add-s1').check()
  await shot(page, '08-sharjah-purchaser-popup')
  await page.getByTestId('rfq-add-save').click(); await okToast(page, 'added to')
  for (const who of ['yousuf', 'aisha']) {
    await as(page, who)
    await page.goto('/#/procurement/rfqs'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    const row = page.getByTestId('rfq-list').getByText(shj.docNo, { exact: true })
    if (who === 'yousuf') { await page.getByRole('tab', { name: 'All', exact: true }).click(); await row.first().click(); await expect(page.getByTestId('rfq-panel')).toBeVisible() }
    await expect(page.getByTestId('rfq-add-supplier')).toHaveCount(0)
    await shot(page, `09-${who}-no-button`)
  }
})

test('phone: the button and popup fit at 390 wide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await as(page, 'layla')
  const r = await newRfq(page, 'WH-DXB-MAIN', false)
  await openRfq(page, r.docNo)
  // a long supplier list has a search that matches anywhere in the name; a ticked one stays in view
  for (let i = 1; i <= 8; i++) await post(page, '/suppliers', { name: `Phone Supplier ${i} ${tag} Trading`, phone: `+971 4 555 01${10 + i}`, city: 'Dubai', creditDays: 30 })
  await openRfq(page, r.docNo)
  const btn = page.getByTestId('rfq-add-supplier'); await btn.scrollIntoViewIfNeeded()
  await shot(page, '10-phone-button')
  await btn.click(); await page.getByTestId('rfq-add-s1').check()
  if (await page.getByTestId('rfq-add-find').count()) {
    await page.getByTestId('rfq-add-find').fill('supplier 4')
    await expect(page.getByTestId('rfq-add-sups').locator('label')).toHaveCount(2)
    await expect(page.getByTestId('rfq-add-s1')).toBeChecked()
  } else throw new Error('the search did not show')
  await shot(page, '11-phone-popup')
  const over = await page.locator('.drawer').last().evaluate(e => e.scrollWidth - e.clientWidth); expect(over).toBeLessThanOrEqual(1)
  await page.getByTestId('rfq-add-save').click(); await okToast(page, 'added to')
  await expect(page.getByTestId('offer-s1-LED-12')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await page.getByTestId('rfq-matrix').scrollIntoViewIfNeeded(); await shot(page, '12-phone-three-suppliers')
})
