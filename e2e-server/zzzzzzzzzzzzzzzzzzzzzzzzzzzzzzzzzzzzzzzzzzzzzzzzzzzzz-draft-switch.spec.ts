import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* 21 Dec (client: "draft and submit can turn on and off? if some client don't want that"): Process Setup has a switch on
   each document that saves as a draft (enquiry, quotation, sales order, purchase request, RFQ). On (the default), Save
   keeps a Draft and Submit moves it on. Off, one Save submits too, through the same checks and approval flow, and Submit
   is not offered. Only an administrator changes it. Each flow is put back to the default at the end. Screenshots to SHOTS_DIR. */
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
const toast = (page: Page) => page.locator('.toast').last()
const okToast = async (page: Page, text: string | RegExp) => { await expect(toast(page)).toContainText(text); await expect(toast(page)).not.toHaveClass(/err/) }
type Row = { id: string; docNo: string; status: string }
const get = async <T,>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const reset = async (page: Page) => {
  for (const f of ['sales', 'purchase']) {
    await page.request.put(`/api/process/templates/pt-${f}/draft`, { data: { definition: {} } })
    await page.request.post(`/api/process/templates/pt-${f}/publish`, { data: { note: 'draft switch test: back to the standard flow' } })
  }
}
const publish = async (page: Page, note: string) => {
  await page.getByTestId('ps-publish').click()
  await page.getByTestId('ps-publish-note').fill(note)
  await page.getByTestId('ps-publish-save').click()
  await expect(toast(page)).toContainText('Published')
}
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('Owner: the switch shows on every document that saves as a draft; quotation switched off and published', async ({ page }) => {
  await signIn(page, 'layla')
  await page.request.get('/api/process/setup')
  await reset(page)
  await page.goto('/#/settings/process')
  await expect(page.getByTestId('process-setup')).toBeVisible()
  for (const s of ['enquiry', 'quotation', 'sales_order']) await expect(page.getByTestId(`ps-draft-${s}`)).toHaveAttribute('data-on', 'true')
  // BR-104 stage 3 (22 Dec): posting documents save as a draft too, so they have the switch as well
  for (const s of ['delivery_note', 'invoice', 'payment']) await expect(page.getByTestId(`ps-draft-${s}`)).toHaveAttribute('data-on', 'true')
  await expect(page.getByTestId('ps-draft-quotation')).toHaveText('Save as draft, then Submit')
  await page.getByTestId('ps-draft-quotation').click()
  await expect(page.getByTestId('ps-draft-quotation')).toHaveAttribute('data-on', 'false')
  await expect(page.getByTestId('ps-draft-quotation')).toHaveText('Save submits at once (no draft)')
  await shot(page, 'ds-01-owner-quotation-draft-off')
  await publish(page, 'Quotations go out without a draft')
  await page.getByTestId('ps-flow-purchase').click()
  for (const s of ['material_request', 'rfq']) await expect(page.getByTestId(`ps-draft-${s}`)).toHaveAttribute('data-on', 'true')
  await expect(page.getByTestId('ps-draft-purchase_order')).toHaveCount(0)
})

test('Sales: one Save submits the quotation (Ready, no Submit button); the sales order still saves as a Draft', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).first().click()
  await page.getByTestId('qn-customer').selectOption('c1')
  await addItem(page, 'LED-12')
  await page.getByTestId('qn-save').click()
  await okToast(page, /Quotation QT-\S+ saved and submitted\. It is ready to send/)
  const no = (await toast(page).innerText()).match(/(QT-[\w-]+)/)![1]!
  expect((await get<Row[]>(page, '/quotations')).find(q => q.docNo === no)?.status).toBe('ready')
  await expect(page.getByTestId('quote-submit')).toHaveCount(0)
  await shot(page, 'ds-02-sales-quotation-submitted-on-save')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('so-save').click()
  await okToast(page, /Sales order SO-\S+ saved as a draft/)
  await expect(page.getByTestId('so-submit')).toBeVisible()
})

test('Sales order switched off: Save confirms it at once, and Submit is not offered', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-draft-sales_order').click()
  await publish(page, 'Orders confirm on Save')
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByTestId('so-save').click()
  await okToast(page, /Sales order SO-\S+ saved and confirmed/)
  const no = (await toast(page).innerText()).match(/(SO-[\w-]+)/)![1]!
  expect((await get<Row[]>(page, '/sales-orders')).find(o => o.docNo === no)?.status).toBe('confirmed')
  await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await shot(page, 'ds-03-sales-order-confirmed-on-save')
})

test('Finance and Sales cannot change the switch; the Owner puts both flows back to the default', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/settings/process')
  const fin = page.getByTestId('ps-draft-quotation')
  if (await fin.count()) await expect(fin).toBeDisabled()
  expect((await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition: { rules: { draft: { quotation: true } } } } })).status()).toBe(403)
  await signIn(page, 'layla')
  await reset(page)
  await page.goto('/#/settings/process')
  await expect(page.getByTestId('ps-draft-quotation')).toHaveAttribute('data-on', 'true')
  await expect(page.getByTestId('ps-draft-sales_order')).toHaveAttribute('data-on', 'true')
})
