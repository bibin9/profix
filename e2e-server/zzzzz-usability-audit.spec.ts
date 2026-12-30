import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'
import { addItem } from './add-item'

/* Usability audit (9 Dec, server build). A draft purchase order (from a supplier-quote award or a back order) can be
   confirmed or cancelled from its own screen, and the buttons go once the step is done; the real product does not call
   itself a demo; the invoice form does not promise a number the server will not give; the location trail names the menu
   the screen is in; a dropped connection is explained in plain words. Runs last; it makes its own records. */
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
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const drawer = (page: Page) => page.locator('.drawer').last()
/** A draft order straight from the API, as an RFQ award or a back order leaves it. */
async function draftPO(page: Page, qty: string) {
  const r = await page.request.post('/api/purchase-orders', { data: { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty, unitPrice: '21.00' }] } })
  expect(r.ok()).toBe(true)
  return await r.json() as { id: string; docNo: string; status: string }
}
const openPO = async (page: Page, no: string) => {
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}

test.beforeEach(async ({ page }) => { page.on('pageerror', e => console.log('PAGEERROR', e.message)) })

test('a draft purchase order is confirmed from its own screen, then received; another is cancelled; each button goes once used; sales sees no orders', async ({ page }) => {
  await signIn(page, 'layla')
  const a = await draftPO(page, '30'), b = await draftPO(page, '12')
  expect(a.status).toBe('draft')
  await openPO(page, a.docNo)
  await expect(drawer(page).locator('h2')).toContainText('Draft') // saved and not submitted: a draft, not waiting for anyone
  await expect(page.getByTestId('po-confirm')).toBeVisible()
  await expect(page.getByTestId('po-cancel')).toBeVisible()
  await expect(page.getByTestId('po-receive')).toHaveCount(0) // nothing to receive until the order is issued
  await shot(page, 'ua-01-draft-po-confirm-offered')
  await page.getByTestId('po-confirm').click()
  await okToast(page, `Purchase order ${a.docNo} submitted and issued`)
  expect((await (await page.request.get(`/api/purchase-orders/${a.id}`)).json()).status).toBe('open')
  await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  await expect(page.getByTestId('po-cancel')).toHaveCount(0)
  await expect(page.getByTestId('po-receive')).toBeVisible() // the next step
  await shot(page, 'ua-02-po-confirmed-receive-next')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await okToast(page, 'Goods received')
  await page.keyboard.press('Escape')

  await openPO(page, b.docNo)
  await page.getByTestId('po-cancel').click()
  await okToast(page, `Purchase order ${b.docNo} cancelled`)
  expect((await (await page.request.get(`/api/purchase-orders/${b.id}`)).json()).status).toBe('cancelled')
  await expect(drawer(page)).toContainText('Cancelled')
  await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  await expect(page.getByTestId('po-cancel')).toHaveCount(0)
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await shot(page, 'ua-03-po-cancelled-no-buttons')
  await page.keyboard.press('Escape')
  // the list shows it as cancelled, with nothing left to receive
  await expect(page.getByRole('row', { name: new RegExp(b.docNo) }).first()).toContainText('Cancelled')

  // a role without purchasing has no purchase orders at all
  await signIn(page, 'aisha')
  await page.goto('/#/procurement/orders')
  await expect(page.locator('main')).toContainText('No access')
})

test('the server build reads as the product: no "demo scope" or "illustrative" wording; no invented invoice number; trail names Transactions; plain words when the connection drops', async ({ page, context }) => {
  await signIn(page, 'layla')
  for (const h of ['#/sales/invoices', '#/procurement/orders', '#/reports/receivables-aging', '#/reports/ledger', '#/finance/vat', '#/hr/muster']) {
    await page.goto('/' + h)
    await expect(page.locator('main h1').first()).toBeVisible()
    await expect(page.locator('main')).not.toContainText(/demo scope|illustrative|the prototype/i)
  }
  // a switched-off module says so and where to switch it on, instead of blaming the role (UX-026)
  await page.goto('/#/manufacturing')
  await expect(page.locator('main')).not.toContainText('or it is switched off')
  await shot(page, 'ua-06-switched-off-module')
  // the transactions search hint fits its box (UX-023)
  // the trail below names the four-menu Transactions (every-module menus, the default since 13 Dec, name the module's own menu)
  await switchToFourMenus(page)
  await page.goto('/#/transactions')
  await expect(page.getByTestId('tx-search')).toHaveAttribute('placeholder', 'Find a transaction')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('breadcrumbs')).toContainText('All documents')
  await expect(page.getByTestId('breadcrumbs')).not.toContainText('Sell, Buy & Stock')
  await page.getByTestId('breadcrumbs').getByRole('button', { name: 'All documents' }).click()
  await expect(page).toHaveURL(/#\/transactions\/sales/)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(drawer(page)).toContainText('Given on saving')
  await expect(drawer(page)).not.toContainText('INV-0001')
  await shot(page, 'ua-04-invoice-number-given-on-saving')
  // the connection drops while saving: plain words, and the form stays as typed
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await context.setOffline(true)
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText('Could not reach the server. Check your internet connection, then try again.')
  await expect(page.locator('.toast').last()).not.toContainText('Failed to fetch')
  await expect(page.getByTestId('so-customer')).toHaveValue('c2')
  await shot(page, 'ua-05-offline-plain-words')
  await context.setOffline(false)
  await page.getByTestId('inv-save').click()
  await okToast(page, /Sales invoice INV-\d{4}-\d{5} raised/)
})
