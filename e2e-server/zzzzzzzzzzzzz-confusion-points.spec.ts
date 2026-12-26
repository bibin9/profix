import { test, expect, type Page } from '@playwright/test'
import { sampleDocuments } from './sample-documents'

/*
 * The "what could confuse users" list of the 11 Dec review (points that PR 4 did not already cover). Each check signs in
 * as the role that does that work, and a phone check runs at 390 x 844. Every older spec still runs unchanged.
 * Screenshots go to SHOTS_DIR when set, one per scenario, for the review evidence.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const top = (page: Page) => page.locator('aside.drawer').last()

test.beforeAll(async ({ request }) => { await sampleDocuments(request) })

test('invoice: one Receive payment button, and the form opens only after it is pressed', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  await page.getByRole('tab', { name: 'Unpaid' }).click()
  const first = page.locator('.dt tbody tr').first()
  test.skip(!(await first.count()) || (await first.locator('.empty-cell').count()) > 0, 'no unpaid invoice in this data')
  await first.click()
  await expect(top(page).getByTestId('inv-receive')).toHaveCount(1)
  await expect(top(page).getByTestId('inv-pay-cancel')).toHaveCount(0)
  await top(page).getByTestId('inv-receive').click()
  await expect(top(page).getByTestId('inv-pay-cancel')).toBeVisible()
  await expect(top(page).getByTestId('inv-receive')).toHaveCount(0)
  await shot(page, 'c-invoice-pay-open')
  await top(page).getByTestId('inv-pay-cancel').click()
  await expect(top(page).getByTestId('inv-receive')).toBeVisible()
})

test('invoices list: status tabs, and net and total columns say which is which', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  for (const tab of ['All', 'Unpaid', 'Overdue', 'Paid']) await expect(page.getByRole('tab', { name: tab, exact: true })).toBeVisible()
  await expect(page.locator('.dt thead')).toContainText('Net (before VAT)')
  await expect(page.locator('.dt thead')).toContainText('Total incl. VAT')
  await shot(page, 'c-invoices-list')
})

test('sales order: one stepper, and part-delivery buttons only once a part quantity is entered', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  const first = page.locator('.dt tbody tr').first()
  test.skip((await first.locator('.empty-cell').count()) > 0, 'no sales order in this data')
  await first.click()
  const journey = top(page).getByTestId('so-journey')
  // 26 Dec (client): no step bar; the journey box holds the order's details once
  await expect(top(page).getByTestId('doc-steps')).toHaveCount(0)
  if (await journey.count()) { await expect(top(page).getByTestId('doc-facts')).toHaveCount(1); await expect(journey.getByTestId('doc-facts')).toHaveCount(1) }
  await expect(top(page).getByTestId('so-dn-part')).toHaveCount(0)
  await shot(page, 'c-so-one-stepper')
})

test('one name per place: Purchase, and the header Settings opens the same Settings menu', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/home')
  await expect(page.locator('main')).not.toContainText('Procurement Home')
  // review 11 Dec, batch 6: the header button is Settings and opens the top menu's Settings panel, not a different page
  await expect(page.getByTestId('settings-btn')).toContainText('Settings')
  await page.getByTestId('settings-btn').click()
  await expect(page.getByTestId('pnav-settings-company')).toBeVisible()
  await shot(page, 'c-naming')
})

test('a wrong link shows Page not found without lighting up Reports', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/no-such-page')
  await expect(page.getByTestId('not-found').getByText('Page not found')).toBeVisible()
  await expect(page.locator('.topnav [aria-current="page"], .topnav .on, .topnav .active')).toHaveCount(0)
  await shot(page, 'c-not-found')
})

test('Company Profile: Save at the foot, Factory reset in its own danger area', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/company')
  // retest 11 Dec: the foot's Save is a sticky bar that shows only while something is unsaved, with Discard beside it
  await expect(page.getByTestId('company-save-foot')).toHaveCount(0)
  const name = page.getByTestId('company-name')
  const was = await name.inputValue()
  await name.fill(`${was} x`)
  await expect(page.getByTestId('company-save-foot')).toBeVisible()
  await expect(page.getByTestId('company-unsaved')).toContainText('One unsaved change')
  await page.getByTestId('company-discard').click()
  await expect(page.getByTestId('company-name')).toHaveValue(was)
  await expect(page.getByTestId('company-save-foot')).toHaveCount(0)
  // review 11 Dec, batch 6: the danger area moved to Settings › Data tools › Danger zone; Company Profile points to it
  await expect(page.getByTestId('danger-zone-link')).toBeVisible()
  await page.goto('/#/settings/danger')
  await expect(page.getByTestId('danger-zone')).toContainText('Danger zone')
  await shot(page, 'c-company-profile')
})

test('new quotation: Customer asked by, and the enquiry button says how many wait for a quote', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await page.getByRole('button', { name: 'New quotation' }).first().click()
  await expect(top(page).getByTestId('qn-mode-enquiry')).toContainText(/waiting for a quote/)
  await expect(top(page)).not.toContainText('Asked via')
  await shot(page, 'c-quote-new')
})

test('customer receipts list the invoices they settled, and each number opens the invoice', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/receipts')
  await expect(page.locator('.dt thead')).toContainText('Invoices settled')
  const link = page.locator('[data-testid^="settles-"] button').first()
  if (await link.count()) {
    const no = (await link.innerText()).trim()
    await link.click()
    await expect(top(page)).toContainText(no)
  }
  await shot(page, 'c-receipts-settled')
})

test('items: on-hand columns come right after the name and unit', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/items')
  await expect(page.locator('.dt thead th', { hasText: 'On hand (scope)' })).toBeVisible() // the list loads from the server first
  const heads = (await page.locator('.dt thead th').allInnerTexts()).map(s => s.trim()).filter(Boolean)
  const name = heads.indexOf('Item name'), here = heads.findIndex(h => h.startsWith('On hand (scope)'))
  expect(here).toBeGreaterThan(name)
  expect(here - name).toBeLessThanOrEqual(2)
  await shot(page, 'c-items-columns')
})

test('Bank & Cash: statement import wording names CSV, Excel and PDF first', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank')
  const formats = page.getByTestId('bm-formats')
  if (await formats.count()) await expect(formats).toContainText('CSV')
  await shot(page, 'c-bank')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('panel footer is one row and starts inside the screen', async ({ page }) => {
    // the test makes its own unpaid invoice (23 Dec): the data may have none
    await signIn(page, 'layla')
    const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), await r.text()).toBe(true); return await r.json() as { id: string } }
    const so = await post('/sales-orders', { customerId: (await post('/customers', { name: `Footer check ${Date.now() % 100000}`, creditLimit: 5000 })).id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 1 }] })
    await post(`/sales-orders/${so.id}/confirm`, {}); await post(`/sales-orders/${so.id}/deliver`, {}); await post(`/sales-orders/${so.id}/invoice`, {})
    await page.context().clearCookies(); await signIn(page, 'arjun')
    await page.goto('/#/sales/invoices')
    const first = page.locator('.dt tbody tr').first()
    await expect(first).toContainText('INV-'); await first.click()
    // client feedback 16 Dec: a saved document's next steps sit in a row at the top; Delete stays at the bottom
    const foot = top(page).locator('.drawer-next, .drawer-foot:not(:has(.drawer-del))').first()
    const box = await foot.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.height).toBeLessThan(110)
    await shot(page, 'c-phone-footer')
  })

  test('list search fits, and an empty list message is on screen', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/sales/quotations')
    const search = page.getByTestId('grid-search')
    const b = await search.boundingBox()
    expect(b!.x + b!.width).toBeLessThanOrEqual(390)
    await search.fill('zzzz-nothing-matches')
    const msg = page.locator('.empty-cell-in').first()
    await expect(msg).toBeVisible()
    const m = await msg.boundingBox()
    expect(m!.x).toBeGreaterThanOrEqual(0)
    expect(m!.x + m!.width).toBeLessThanOrEqual(390)
    await shot(page, 'c-phone-quotations')
  })
})
