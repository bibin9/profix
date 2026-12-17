import { test, expect, type Page } from '@playwright/test'

/* UAT 17 Dec ("everything should go like that"): a transaction opened directly (its list, the menu or a key) lands on its
   own list once saved, with the new document listed there; one started from another document (Record supplier bill on
   a PO) goes back to that document, whose next step has moved on. These tests run as a new user would: without the
   older tests' setting that keeps the saved document open. */
test.use({ storageState: { cookies: [], origins: [] } })

const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const press = async (page: Page, key: string) => { await expect(async () => { if (!await page.locator('.drawer').count()) await page.keyboard.press(key); await expect(drawer(page)).toBeVisible({ timeout: 1500 }) }).toPass({ timeout: 15_000 }) }
/** The saved document is not opened over the form: no panel is left, the address is its list, and the toast names it. */
const onList = async (page: Page, hash: RegExp, toastText: RegExp) => {
  await expect(toast(page)).toContainText(toastText)
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page).toHaveURL(hash)
  return (await toast(page).innerText()).match(/[A-Z]+-\d{4}-\d{5}/)?.[0] ?? ''
}

test('Finance: a journal posted with F7 lands on the journal list, where it is listed', async ({ page }) => {
  await signIn(page, 'arjun')
  await press(page, 'F7')
  await page.getByTestId('jv-memo').fill(`List landing ${Date.now() % 100000}`)
  await page.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100')
  await page.getByTestId('jv-dr-0').fill('25')
  await page.getByRole('combobox', { name: 'Account line 2' }).selectOption('1110')
  await page.getByTestId('jv-cr-1').fill('25')
  if (await page.getByTestId('jv-branch').count()) await page.getByTestId('jv-branch').selectOption({ label: 'Dubai' })
  await page.getByTestId('jv-save').click()
  const no = await onList(page, /#\/finance\/journal/, /Journal .+ posted/)
  if (no) await expect(page.locator('main')).toContainText(no)
  await shot(page, 'list-01-journal-saved-on-list')
})

test('Owner: a purchase bill with items (F9) lands on the Purchase Bills list', async ({ page }) => {
  await signIn(page, 'layla')
  await press(page, 'F9')
  await page.getByTestId('bill-mode-items').click()
  await page.getByTestId('bill-items-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('line-add-item').selectOption('LED-12')
  const ref = `LL-${Date.now() % 100000}`
  await page.getByTestId('bill-ref').fill(ref)
  await page.getByTestId('bill-save').click()
  await onList(page, /#\/finance\/bills/, /Bill .+ recorded/)
  await expect(page.locator('main')).toContainText(ref)
  await shot(page, 'list-02-bill-saved-on-list')
})

test('Sales: a sales invoice from its list lands back on the Sales Invoices list', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('inv-save').click()
  const no = await onList(page, /#\/sales\/invoices/, /Sales invoice INV-\d{4}-\d{5} raised/)
  // the list follows the user's branch; the invoice is there on the server
  expect((await api<Row[]>(page, 'GET', '/sales-invoices')).some(i => i.docNo === no)).toBe(true)
  await shot(page, 'list-03-invoice-saved-on-list')
})

test('Sales: a sales order from its list lands on the Sales Orders list', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await page.getByPlaceholder(/Scan or type/).fill('LED-12')
  await page.getByPlaceholder(/Scan or type/).press('Enter')
  await page.getByTestId('so-save').click()
  const no = await onList(page, /#\/sales\/orders/, /Sales order SO-\S+/)
  expect((await api<Row[]>(page, 'GET', '/sales-orders')).some(o => o.docNo === no)).toBe(true)
  await shot(page, 'list-04-so-saved-on-list')
})

test('Owner: a purchase order from its list lands on the Purchase Orders list', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('scan-input').fill('SWT-1G'); await page.getByTestId('scan-input').press('Enter')
  await page.getByTestId('qty-SWT-1G').fill('5')
  await page.getByTestId('po-issue').click()
  // the stock check may ask first: issue it anyway
  const anyway = page.getByTestId('buy-confirm-issue')
  await anyway.waitFor({ timeout: 3000 }).then(() => anyway.click(), () => {})
  const no = await onList(page, /#\/procurement\/orders/, /Purchase order/)
  if (no) await expect(page.locator('main')).toContainText(no)
  await shot(page, 'list-05-po-saved-on-list')
})

test('Owner: Record supplier bill from a received PO goes back to that PO, where the bill step is done', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'TUB-T8', qty: '3', unitPrice: '11' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: po.id }))}#/procurement/orders`)
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
  await drawer(page).getByTestId('drawer-next').getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await drawer(page).getByTestId('drawer-next').getByTestId('po-bill').click()
  await drawer(page).getByTestId('bill-ref').fill(`FROMPO-${Date.now() % 100000}`)
  await drawer(page).getByTestId('bill-save').click()
  await expect(toast(page)).toContainText(/Bill .* recorded/)
  // the bill form closed onto the order, which no longer offers to record a bill
  await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(drawer(page)).toContainText(po.docNo)
  await expect(drawer(page).getByTestId('po-bill')).toHaveCount(0)
  await shot(page, 'list-06-bill-from-po-back-on-po')
})
