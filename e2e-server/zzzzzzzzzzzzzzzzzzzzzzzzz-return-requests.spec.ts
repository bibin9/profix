import { forgetBranches } from './branch-memory'
import { test, expect, type Page } from '@playwright/test'
import { addItem as typeItem } from './add-item'

/* Return requests (client feedback 16 Dec, 8.2 to 8.5, first part). The Owner sets in Process Setup that every sales
   return is a request first, and that warranty cases wait for the Owner's approval. Finance raises a warranty return
   from the invoice: it is kept as a request and waits; the Owner approves it; Finance posts it and the credit note is
   issued. A return that is not a warranty case is a request that Finance can post at once, or cancel. Sales sees the
   requests but cannot post them. The Warehouse (Sharjah) raises a purchase return as a request and posts it. Each
   button shows only while it is the next step. Runs last; it makes its own records and puts the default setup back. */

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
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() as Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const publish = async (page: Page, flow: string, definition: object, note: string) => { await post(page, `/process/templates/pt-${flow}/draft`, { definition }, 'put'); await post(page, `/process/templates/pt-${flow}/publish`, { note }) }
const fresh = async (page: Page, hash: string) => { await page.goto(hash); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const stockAt = async (page: Page, sku: string, wh: string) => ((await get(page, '/stock')) as { sku: string; wh: string; onHand: string }[]).filter(r => r.sku === sku && r.wh === wh).reduce((t, r) => t + Number(r.onHand), 0)
const addItem = async (page: Page, sku: string, qty: number, amount: number) => {
  await typeItem(drawer(page), sku)
  await drawer(page).getByTestId(`qty-${sku}`).last().fill(String(qty))
  await drawer(page).getByTestId(`amt-${sku}`).last().fill(String(amount))
}

test.describe.configure({ mode: 'serial' })
// a branch another spec left picked for the user hides this spec's documents (21 Dec): every test starts on the user's default
test.beforeEach(() => forgetBranches())
const tag = String(Date.now() % 100000)
const CUST = `Warranty Check Trading ${tag}`
let inv: Row, inv2: Row, warrantyReq = '', plainReq = ''

test('owner: Process Setup shows the new return request step; every sales return becomes a request and warranty cases need the Owner', async ({ page }) => {
  await signIn(page, 'layla')
  // the default templates are made the first time Process Setup is opened; put the standard flow back if a test before left one
  const s = await get(page, '/process/setup') as { templates: { id: string; live?: { definition: object } }[] }
  for (const f of ['sales', 'purchase']) if (JSON.stringify(s.templates.find(t => t.id === `pt-${f}`)?.live?.definition) !== '{}') await publish(page, f, {}, 'Standard flow before the return request tests')
  const c = await post(page, '/customers', { name: CUST, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  inv = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '6', unitPrice: '38' }] })
  inv2 = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '4', unitPrice: '38' }] })
  // stock in Sharjah for the Warehouse's purchase return
  await post(page, '/purchase-bills', { supplierId: 's2', supplierInvoiceNo: `RR-${tag}`, wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 20, unitPrice: '11' }] })

  await fresh(page, '/#/settings/process')
  await expect(page.getByTestId('process-setup')).toBeVisible()
  await expect(page.getByTestId('ps-step-sales_return_request')).toHaveAttribute('data-mode', 'optional')
  await page.getByTestId('ps-mode-sales_return_request-mandatory').click()
  await expect(page.getByTestId('ps-step-sales_return_request')).toHaveAttribute('data-mode', 'mandatory')
  await page.getByTestId('ps-open-sales_return_request').click()
  await expect(page.getByTestId('ps-step-panel')).toBeVisible()
  await page.getByTestId('ps-rule-new').click()
  // a return rule offers the warranty case, not the sales-order checks (discount, margin, credit limit)
  await expect(page.getByTestId('ps-c-warranty')).toBeVisible()
  await expect(page.getByTestId('ps-c-discount')).toHaveCount(0)
  await expect(page.getByTestId('ps-c-credit')).toHaveCount(0)
  await page.getByTestId('ps-rule-name').fill('Warranty returns')
  await page.getByTestId('ps-c-warranty').check()
  await page.getByTestId('ps-level-name-1').fill('Owner')
  await page.getByTestId('ps-level-role-1-owner').check()
  await shot(page, 'rr-01-owner-rule-warranty-case')
  await page.getByTestId('ps-rule-save').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('warranty case')
  await page.getByTestId('ps-rule-list').scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  await shot(page, 'rr-02-owner-return-request-step')
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click()
  await page.getByTestId('ps-publish-note').fill('Sales returns by request; warranty returns need the Owner')
  await page.getByTestId('ps-publish-save').click()
  await expect(toast(page)).toContainText(/ublished/)
  await shot(page, 'rr-03-owner-published')
})

test('finance: a warranty return from the invoice is kept as a request and waits for the Owner; no credit note yet; no Post button', async ({ page }) => {
  await signIn(page, 'arjun')
  const before = await stockAt(page, 'LED-12', 'WH-DXB-MAIN')
  await fresh(page, '/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await drawer(page).getByTestId('pick-filter').fill(inv.docNo)
  await drawer(page).getByTestId(`pick-${inv.docNo}`).click()
  await drawer(page).getByTestId('srn-qty-LED-12').fill('2')
  await drawer(page).getByTestId('srn-reason').fill('Driver failed within a month')
  await drawer(page).getByTestId('ret-warranty').check()
  await shot(page, 'rr-04-finance-return-form-warranty')
  await drawer(page).getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/Sales return request SRR-.* is saved and sent for approval\. Waiting for Owner approval – warranty case/)
  await expect(drawer(page).getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
  await expect(drawer(page).getByTestId('rr-post')).toHaveCount(0)
  await expect(drawer(page).getByTestId('rr-cancel')).toBeVisible()
  await expect(drawer(page)).toContainText('Warranty case')
  await shot(page, 'rr-05-finance-request-waiting')
  const list = await get(page, '/return-requests?kind=sales') as Row[]
  warrantyReq = list.find(r => r.warranty && r.status === 'draft')!.id
  expect(await stockAt(page, 'LED-12', 'WH-DXB-MAIN')).toBe(before)
  // the request is listed on the Sales Returns screen
  await fresh(page, '/#/sales/returns')
  await expect(page.getByTestId('rr-list-sales')).toContainText('Waiting for Owner')
  await shot(page, 'rr-06-finance-sales-returns-list')
})

test('owner: approves the request from the Approvals screen; Approve goes once decided', async ({ page }) => {
  await signIn(page, 'layla')
  await fresh(page, '/#/reports/approvals')
  const r = await get(page, `/return-requests/${warrantyReq}`)
  await expect(page.getByTestId(`pa-row-${r.docNo}`)).toContainText('Sales return request')
  await shot(page, 'rr-07-owner-approvals-inbox')
  await page.getByTestId(`pa-open-${r.docNo}`).click()
  await expect(drawer(page).getByTestId('proc-approve')).toBeVisible()
  await shot(page, 'rr-08-owner-request-approve')
  await drawer(page).getByTestId('proc-approve').click()
  await expect(toast(page)).toContainText('approved')
  await expect(drawer(page).getByTestId('proc-box')).toHaveAttribute('data-status', 'approved')
  await expect(drawer(page).getByTestId('proc-approve')).toHaveCount(0)
  await shot(page, 'rr-09-owner-approved')
})

test('finance: posts the approved request; the credit note is issued and the goods come back; Post and Cancel go', async ({ page }) => {
  await signIn(page, 'arjun')
  const before = await stockAt(page, 'LED-12', 'WH-DXB-MAIN')
  await fresh(page, '/#/sales/returns')
  const r = await get(page, `/return-requests/${warrantyReq}`)
  await page.getByTestId(`rr-row-${r.docNo}`).click()
  await expect(drawer(page).getByTestId('rr-post')).toBeVisible()
  await shot(page, 'rr-10-finance-approved-ready-to-post')
  await drawer(page).getByTestId('rr-post').click()
  await expect(toast(page)).toContainText(/posted: CN-.*credit note is issued/)
  await expect(drawer(page).getByTestId('rr-post')).toHaveCount(0)
  await expect(drawer(page).getByTestId('rr-cancel')).toHaveCount(0)
  await expect(drawer(page)).toContainText('Posted')
  await shot(page, 'rr-11-finance-posted')
  expect(await stockAt(page, 'LED-12', 'WH-DXB-MAIN')).toBe(before + 2)
  const after = await get(page, `/return-requests/${warrantyReq}`)
  expect(after.postedDocs[0].type).toBe('credit_note')
})

test('finance: a return that is not a warranty case is a request ready to post at once; cancelling it posts nothing', async ({ page }) => {
  await signIn(page, 'arjun')
  await fresh(page, '/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await drawer(page).getByTestId('pick-filter').fill(inv2.docNo)
  await drawer(page).getByTestId(`pick-${inv2.docNo}`).click()
  await drawer(page).getByTestId('srn-qty-LED-12').fill('1')
  await drawer(page).getByTestId('srn-reason').fill('Customer ordered one too many')
  await drawer(page).getByTestId('srn-save').click()
  await expect(toast(page)).toContainText(/is saved\. Post it/)
  await expect(drawer(page).getByTestId('proc-box')).toHaveCount(0)
  await expect(drawer(page).getByTestId('rr-ready')).toBeVisible()
  await expect(drawer(page).getByTestId('rr-post')).toBeVisible()
  await shot(page, 'rr-12-finance-request-ready')
  plainReq = ((await get(page, '/return-requests?kind=sales')) as Row[]).find(r => !r.warranty && r.status === 'draft')!.id
  await drawer(page).getByTestId('rr-cancel').click()
  await expect(page.getByTestId('rr-cancel-save')).toBeDisabled()
  await page.getByTestId('rr-cancel-reason').fill('Customer kept the goods after all')
  await shot(page, 'rr-13-finance-cancel-reason')
  await page.getByTestId('rr-cancel-save').click()
  await expect(toast(page)).toContainText('cancelled. Nothing was posted.')
  await expect(drawer(page).getByTestId('rr-post')).toHaveCount(0)
  await expect(drawer(page).getByTestId('rr-cancel')).toHaveCount(0)
  await shot(page, 'rr-14-finance-cancelled')
})

test('sales: sees the return requests but has no Post or Cancel on a request raised by Finance', async ({ page }) => {
  await signIn(page, 'aisha')
  await fresh(page, '/#/sales/returns')
  // Aisha works in Abu Dhabi and Dubai: the list follows the branch chosen at the top, as every list does; these returns are Dubai's
  await expect(async () => {
    await page.getByTestId('branch-select').selectOption({ label: 'Dubai' })
    await expect(page.getByTestId('rr-list-sales')).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 10_000 })
  await page.getByTestId('rr-all-sales').click()
  await expect(page.getByTestId('rr-list-sales')).toContainText('Cancelled')
  const r = await get(page, `/return-requests/${plainReq}`)
  await page.getByTestId(`rr-row-${r.docNo}`).click()
  await expect(drawer(page).getByTestId('rr-post')).toHaveCount(0)
  await expect(drawer(page).getByTestId('rr-cancel')).toHaveCount(0)
  await shot(page, 'rr-15-sales-view-only')
  expect((await page.request.post(`/api/return-requests/${plainReq}/post`, { data: {} })).status()).toBe(403)
})

test('warehouse (Sharjah): a purchase return without an order is kept as a request, then posted; stock leaves only on posting', async ({ page }) => {
  await signIn(page, 'layla')
  await publish(page, 'purchase', { steps: { purchase_return_request: 'mandatory' } }, 'Purchase returns by request')
  await signIn(page, 'yousuf')
  const before = await stockAt(page, 'SWT-1G', 'WH-SHJ')
  await fresh(page, '/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('ret-wh').selectOption('WH-SHJ')
  await page.getByTestId('ret-reason').fill('Wrong colour sent')
  await addItem(page, 'SWT-1G', 3, 11)
  await expect(drawer(page).getByTestId('ret-warranty')).toBeVisible()
  await shot(page, 'rr-16-warehouse-purchase-return-form')
  await page.getByTestId('prn-direct-save').click()
  await expect(toast(page)).toContainText(/Purchase return request PRR-.* is saved/)
  expect(await stockAt(page, 'SWT-1G', 'WH-SHJ')).toBe(before)
  await shot(page, 'rr-17-warehouse-request')
  await drawer(page).getByTestId('rr-post').click()
  await expect(toast(page)).toContainText(/posted: PRN-.*debit note is raised/)
  await expect(drawer(page).getByTestId('rr-post')).toHaveCount(0)
  await shot(page, 'rr-18-warehouse-posted')
  expect(await stockAt(page, 'SWT-1G', 'WH-SHJ')).toBe(before - 3)
  await fresh(page, '/#/procurement/returns')
  await page.getByTestId('rr-all-purchase').click()
  await expect(page.getByTestId('rr-list-purchase')).toContainText('Posted')
  await shot(page, 'rr-19-warehouse-purchase-returns-list')
})

test('owner: the default setup is put back; a sales return posts at once again', async ({ page }) => {
  await signIn(page, 'layla')
  for (const f of ['sales', 'purchase']) await publish(page, f, {}, 'Back to the standard flow')
  const r = await post(page, `/sales-invoices/${inv2.id}/credit-note`, { reason: 'Back to default check', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })
  expect(r.creditNote.docNo).toBeTruthy()
  expect(r.returnRequest).toBeUndefined()
})
