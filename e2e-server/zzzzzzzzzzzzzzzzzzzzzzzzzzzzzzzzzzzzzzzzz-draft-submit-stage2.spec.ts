import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* PROfixs concept (client, 20 Dec): on every transaction screen one Save always makes a Draft; Submit on the saved document
   moves it on through the approval flow. Stage 2: enquiry, sales order, material request, RFQ. Each step's button shows only
   when it is the next valid step. Every check reads the server back. Screenshots go to SHOTS_DIR when it is set. */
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
const drawer = (page: Page) => page.locator('.drawer').last()
const get = async <T,>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
type Row = { id: string; docNo: string; status: string; purpose?: string }

test('enquiry (Sales): one Save makes a Draft; Edit keeps what was typed; Submit makes it Open; then Prepare quotation', async ({ page }) => {
  const subject = `Draft rule enquiry ${Date.now()}`
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await expect(page.getByTestId('enq-save')).toHaveText('Save')
  await expect(page.getByTestId('enq-save-draft')).toHaveCount(0)
  await page.getByTestId('enq-customer').selectOption('c1')
  await page.getByTestId('enq-subject').fill(subject)
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('10')
  await shot(page, 's2-01-enquiry-one-save')
  await page.getByTestId('enq-save').click()
  await okToast(page, /Enquiry ENQ-\S+ saved as a draft/)
  const no = (await toast(page).innerText()).match(/(ENQ-[\w-]+)/)![1]!
  const enq = () => get<Row[]>(page, '/enquiries').then(r => r.find(e => e.docNo === no)!)
  expect((await enq()).status).toBe('Draft')
  await expect(page.getByTestId('enq-submit')).toBeVisible()
  await expect(page.getByTestId('enq-edit')).toBeVisible()
  await expect(page.getByTestId('enq-quote')).toHaveCount(0) // no quotation from a draft
  await shot(page, 's2-02-enquiry-draft-submit-edit')
  // Edit: the same form, the customer fixed, lines kept; still a draft
  await page.getByTestId('enq-edit').click()
  await expect(page.getByTestId('enq-save-changes')).toBeVisible()
  await expect(page.getByTestId('enq-customer')).toBeDisabled()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('10')
  await page.getByTestId('qty-LED-12').fill('12')
  await page.getByTestId('enq-save-changes').click()
  await expect(toast(page)).not.toHaveClass(/err/)
  expect((await enq()).status).toBe('Draft')
  await page.getByTestId('enq-submit').click()
  await okToast(page, 'submitted')
  expect((await enq()).status).toBe('Open')
  await expect(page.getByTestId('enq-submit')).toHaveCount(0)
  await expect(page.getByTestId('enq-quote')).toBeVisible()
  await shot(page, 's2-03-enquiry-open-prepare-quotation')
})

test('sales order (Sales): Save makes a Draft that holds no stock; Submit confirms it; Submit then goes', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await expect(page.getByTestId('so-save')).toHaveText('Save')
  await expect(page.getByTestId('so-save-draft')).toHaveCount(0)
  await expect(page.getByTestId('so-save-invoice')).toHaveCount(0)
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await shot(page, 's2-04-order-one-save')
  await page.getByTestId('so-save').click()
  await okToast(page, /Sales order SO-\S+ saved as a draft/)
  const no = (await toast(page).innerText()).match(/(SO-[\w-]+)/)![1]!
  const so = () => get<Row[]>(page, '/sales-orders').then(r => r.find(e => e.docNo === no)!)
  expect((await so()).status.toLowerCase()).toBe('draft')
  await expect(page.getByTestId('so-submit')).toBeVisible()
  await expect(page.getByTestId('so-send-dn')).toHaveCount(0)
  await expect(page.getByTestId('so-invoice')).toHaveCount(0)
  await shot(page, 's2-05-order-draft-submit-only')
  // Edit order on the draft: the same form with the lines; saved, it stays a draft (nothing confirmed, no stock held)
  await page.getByTestId('so-amend').click()
  await page.getByTestId('qty-LED-12').fill('2')
  await page.getByTestId('so-amend-save').click()
  await okToast(page, `Sales order ${no} changed. It is still a draft`)
  expect((await so()).status.toLowerCase()).toBe('draft')
  await expect(page.getByTestId('so-submit')).toBeVisible()
  await shot(page, 's2-05b-order-draft-edited-still-draft')
  await page.getByTestId('so-submit').click()
  await okToast(page, `Sales order ${no} confirmed`)
  expect((await so()).status.toLowerCase()).toBe('confirmed')
  await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await shot(page, 's2-06-order-confirmed-next-steps')
})

test('material request (Warehouse, Sharjah): Save makes a Draft; Edit; Submit sends it for approval; Finance approves', async ({ page }) => {
  const purpose = `Draft rule MR ${Date.now()}`
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/requests')
  await page.getByTestId('mr-new').click()
  await expect(page.getByTestId('mr-save')).toHaveText('Save')
  await page.getByTestId('mr-purpose').fill(purpose)
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('40')
  await page.getByTestId('mr-save').click()
  await okToast(page, /MR-\S+ saved as a draft/)
  const mr = () => get<{ rows: Row[] }>(page, '/material-requests').then(r => r.rows.find(m => m.purpose === purpose)!)
  expect((await mr()).status).toBe('Draft')
  await expect(page.getByTestId('mr-submit')).toBeVisible()
  await expect(page.getByTestId('mr-edit')).toBeVisible()
  await expect(page.getByTestId('mr-approve')).toHaveCount(0)
  await shot(page, 's2-07-mr-draft')
  await page.getByTestId('mr-edit').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('40')
  await page.getByTestId('qty-LED-12').fill('45')
  await page.getByTestId('mr-save').click()
  await okToast(page, 'It is still a draft')
  expect((await mr()).status).toBe('Draft')
  await page.getByTestId('mr-submit').click()
  await okToast(page, 'submitted and sent for approval')
  expect((await mr()).status).toBe('Awaiting approval')
  await expect(page.getByTestId('mr-submit')).toHaveCount(0)
  await expect(page.getByTestId('mr-edit')).toHaveCount(0)
  await shot(page, 's2-08-mr-awaiting-approval')
  // HR may not submit or edit someone's request
  const id = (await mr()).id
  await signIn(page, 'mariam')
  expect([403, 404]).toContain((await page.request.post(`/api/material-requests/${id}/submit`, { data: {} })).status())
  // Finance approves the submitted one
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/requests')
  await page.getByTestId('mr-list').locator('tr', { hasText: (await mr()).docNo }).click()
  await page.getByTestId('mr-approve').click()
  await okToast(page, 'approved')
  await shot(page, 's2-09-mr-approved-by-finance')
})

test('RFQ (Finance): Save makes a Draft; nothing goes to suppliers until Submit; then quotes can be entered', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/rfqs')
  await page.getByTestId('rfq-new').click()
  await expect(page.getByTestId('rfq-save')).toHaveText('Save')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('25')
  // UAT 21 Dec: suppliers start unticked; pick two
  const sups = page.getByTestId('rfq-sups').locator('input[type=checkbox]')
  await sups.nth(0).check(); await sups.nth(1).check()
  await page.getByTestId('rfq-save').click()
  await okToast(page, /RFQ-\S+ saved as a draft/)
  const no = (await toast(page).innerText()).match(/(RFQ-[\w-]+)/)![1]!
  const rfq = () => get<{ rows: Row[] }>(page, '/rfqs').then(r => r.rows.find(m => m.docNo === no)!)
  expect((await rfq()).status).toBe('Draft')
  await expect(page.getByTestId('rfq-submit')).toBeVisible()
  await expect(page.getByTestId('rfq-edit')).toBeVisible()
  await expect(page.getByTestId('rfq-award')).toHaveCount(0)
  await shot(page, 's2-10-rfq-draft')
  // the server will not take a quote on a draft
  expect((await page.request.post(`/api/rfqs/${(await rfq()).id}/offers`, { data: { supplierId: 's2', sku: 'LED-12', price: '20', leadDays: 3 } })).status()).toBeGreaterThanOrEqual(400)
  await page.getByTestId('rfq-submit').click()
  await okToast(page, 'submitted and sent')
  expect((await rfq()).status).toBe('Open')
  await expect(page.getByTestId('rfq-submit')).toHaveCount(0)
  await expect(page.getByTestId('rfq-edit')).toHaveCount(0)
  await shot(page, 's2-11-rfq-open')
})

test('the server: a draft from the API is a Draft for every document; Sales may not raise a material request', async ({ page }) => {
  await signIn(page, 'layla')
  const e = await (await page.request.post('/api/enquiries', { data: { customerId: 'c1', source: 'Email', subject: 'API draft', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }], draft: true } })).json() as Row
  expect((await get<Row[]>(page, '/enquiries')).find(x => x.id === e.id)!.status).toBe('Draft')
  expect((await page.request.post(`/api/enquiries/${e.id}/quoted`, { data: {} })).status()).toBeGreaterThanOrEqual(400)
  const m = await (await page.request.post('/api/material-requests', { data: { wh: 'WH-DXB-MAIN', neededBy: day(3), purpose: 'API draft', lines: [{ sku: 'LED-12', qty: 1 }], draft: true } })).json() as Row
  expect((await get<{ rows: Row[] }>(page, '/material-requests')).rows.find(x => x.id === m.id)!.status).toBe('Draft')
  await signIn(page, 'aisha')
  expect((await page.request.post('/api/material-requests', { data: { wh: 'WH-DXB-MAIN', neededBy: day(3), purpose: 'x', lines: [{ sku: 'LED-12', qty: 1 }], draft: true } })).status()).toBe(403)
})
