import { test, expect, type Page } from '@playwright/test'

/* Delete on Masters › Salesmen (25 Dec, "dont we need delete in salesmen?"), as on Item Categories: a bin on every salesman
   nothing uses and Delete in their form, both asked once; one on an invoice, an order or a customer has neither and the form
   says what uses them and offers Active instead. A user who signs in keeps the login. As each role, in Arabic and on a phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en', pw = PW) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(who.includes('@') ? who : `${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(pw)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json()
const n = String(Date.now()).slice(-5)
const agent = async (page: Page, name: string, extra: object = {}) => (await post(page, '/salesmen', { name: `${name} ${n}`, ...extra })).id as string
const open = async (page: Page) => { await page.goto('/#/sales/salesmen'); await page.reload(); await expect(page.locator('table.dt')).toBeVisible() }
const row = (page: Page, name: string) => page.locator('table.dt tbody tr', { hasText: name })
const bin = (page: Page, id: string) => page.getByTestId(`sm-del-${id}`)
const line = { sku: 'LED-12', qty: '1', unitPrice: '50' }
test.describe.configure({ mode: 'serial' })

test('Owner: an unused salesman is made on the screen, kept once, deleted from the row, and stays gone', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await page.getByTestId('sm-new').click()
  await expect(page.getByTestId('rec-delete')).toHaveCount(0)
  await page.getByTestId('sm-name').fill(`Spare Agent ${n}`)
  await page.getByTestId('sm-save').click()
  await expect(row(page, `Spare Agent ${n}`)).toBeVisible()
  const id = (await get(page, '/salesmen')).find((x: Row) => x.name === `Spare Agent ${n}`).id
  await expect(bin(page, id)).toBeVisible()
  await shot(page, 'sd-01-owner-bin-on-unused')
  await bin(page, id).click()
  await expect(page.getByTestId('sm-save')).toHaveCount(0) // the bin does not open the row
  await shot(page, 'sd-02-owner-confirm')
  await page.getByTestId('sm-delete-keep').click()
  await expect(row(page, `Spare Agent ${n}`)).toBeVisible()
  await bin(page, id).click(); await page.getByTestId('sm-delete-yes').click()
  await expect(page.locator('.toast').last()).toContainText(`Spare Agent ${n} deleted.`)
  await expect(row(page, `Spare Agent ${n}`)).toHaveCount(0)
  await shot(page, 'sd-03-owner-deleted')
  await page.reload(); await expect(page.locator('table.dt')).toBeVisible()
  await expect(row(page, `Spare Agent ${n}`)).toHaveCount(0)
})

test('Owner: Delete from the form closes it', async ({ page }) => {
  await signIn(page, 'layla'); await agent(page, 'Form Agent'); await open(page)
  await row(page, `Form Agent ${n}`).click()
  await expect(page.getByTestId('rec-delete')).toBeVisible()
  await expect(page.getByTestId('rec-delete-blocked')).toHaveCount(0)
  await shot(page, 'sd-04-owner-form-delete')
  await page.getByTestId('rec-delete').click(); await page.getByTestId('rec-delete-yes').click()
  await expect(row(page, `Form Agent ${n}`)).toHaveCount(0)
  await expect(page.getByTestId('sm-save')).toHaveCount(0)
})

test('Owner: used on an invoice of another branch, a draft order or a customer there is no Delete and the form names it; inactive drops them from new invoices', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await agent(page, 'Invoice Agent'), so = await agent(page, 'Order Agent'), cu = await agent(page, 'Customer Agent')
  await post(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', saleType: 'cash', salesmanId: inv, lines: [line] })
  await post(page, '/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', salesmanId: so, draft: true, lines: [line] })
  const c = await get(page, '/customers/c7')
  const setSm = async (salesmanId: string | null) => { const now = await get(page, '/customers/c7'); const r = await page.request.put('/api/customers/c7', { data: { ...now, salesmanId } }); expect(r.status(), await r.text()).toBe(200) }
  await setSm(cu)
  await open(page)
  for (const [id, name, what] of [[inv, 'Invoice', 'sales invoice'], [so, 'Order', 'sales order'], [cu, 'Customer', String(c.name)]] as const) {
    await expect(bin(page, id)).toHaveCount(0)
    await row(page, `${name} Agent ${n}`).click()
    await expect(page.getByTestId('rec-delete-why')).toContainText(what)
    await expect(page.getByTestId('rec-delete-instead')).toContainText('Untick Active')
    await expect(page.getByTestId('rec-delete')).toHaveCount(0)
    await shot(page, `sd-05-owner-used-${name.toLowerCase()}`)
  }
  // off the customer, that one can go
  await setSm(c.salesmanId ?? null)
  await open(page)
  await bin(page, cu).click(); await page.getByTestId('sm-delete-yes').click()
  await expect(row(page, `Customer Agent ${n}`)).toHaveCount(0)
  // the way out for one with sales: inactive, no longer offered, the sale still theirs
  await row(page, `Invoice Agent ${n}`).click()
  await page.getByRole('checkbox', { name: 'Active' }).uncheck()
  await page.getByTestId('sm-save').click()
  await expect(row(page, `Invoice Agent ${n}`)).toContainText('Inactive')
  await row(page, `Invoice Agent ${n}`).click()
  await expect(page.getByTestId('rec-delete-why')).toBeVisible()
  await expect(page.getByTestId('rec-delete-instead')).toHaveCount(0)
  await shot(page, 'sd-06-owner-inactive')
  await page.goto('/#/sales/invoices'); await page.getByTestId('inv-new').click()
  const names = await page.getByTestId('so-salesman').locator('option').allInnerTexts()
  expect(names.some(x => x.includes(`Order Agent ${n}`))).toBe(true)
  expect(names.some(x => x.includes(`Invoice Agent ${n}`) || x.includes(`Customer Agent ${n}`))).toBe(false)
})

test('Owner: a user who signs in leaves the list and keeps the login; one in the Sales role says why they cannot go', async ({ page }) => {
  await signIn(page, 'layla')
  expect((await page.request.put('/api/salesmen/arjun', { data: { code: 'AM', area: 'Dubai' } })).status()).toBe(200)
  await open(page)
  await expect(bin(page, 'aisha')).toHaveCount(0)
  await row(page, 'Aisha Karim').click()
  await expect(page.getByTestId('rec-delete-why')).toContainText(/Sales role|Other records use/)
  await shot(page, 'sd-07-owner-sales-role-user')
  await bin(page, 'arjun').click()
  await expect(page.locator('.modal').last()).toContainText('can still sign in')
  await shot(page, 'sd-08-owner-user-keeps-login')
  await page.getByTestId('sm-delete-yes').click()
  await expect(row(page, 'Arjun Menon')).toHaveCount(0)
  await signIn(page, 'arjun')
})

test('Owner: clears the existing salesmen nothing uses in one go; the used ones have no tick box and stay', async ({ page }) => {
  await signIn(page, 'layla')
  const a = await agent(page, 'Old One'), b = await agent(page, 'Old Two'), c = await agent(page, 'Other')
  await open(page)
  await page.getByTestId('sm-select').click()
  await expect(row(page, `Order Agent ${n}`).locator('.sel-check')).toHaveCount(0)
  await page.getByTestId('dt-search').fill('Old ')
  await page.getByTestId('sel-page').click()
  await expect(page.getByTestId('sel-bar-count')).toContainText('2')
  await page.getByTestId('dt-search').fill('')
  await expect(row(page, `Other ${n}`).locator('.sel-check')).not.toBeChecked()
  await shot(page, 'sd-14-select-several')
  await page.getByTestId('sel-page').click()
  await page.getByTestId('sel-delete').click()
  await expect(page.getByTestId('bulk-del-can')).toContainText(`Old One ${n}`)
  await shot(page, 'sd-15-delete-several-confirm')
  await page.getByTestId('bulk-del-yes').click()
  await expect(page.getByTestId('bulk-del-summary')).toBeVisible()
  await page.getByTestId('bulk-del-ok').click()
  for (const id of [a, b, c]) await expect(bin(page, id)).toHaveCount(0)
  await expect(row(page, `Old One ${n}`)).toHaveCount(0)
  await expect(row(page, `Order Agent ${n}`)).toHaveCount(1)
  await shot(page, 'sd-16-cleared')
})

test('Branch manager of Sharjah: may delete an unused salesman', async ({ page }) => {
  await signIn(page, 'layla')
  const id = await agent(page, 'Branch Agent', { branchId: 'BR-SHJ' })
  const email = `bm${n}@marwacoast.example`
  await post(page, '/users', { name: 'Bilal Manager', email, password: 'Copper-Lantern-Harbour-48', roleId: 'branch_manager', allBranches: false, branches: ['BR-SHJ'] })
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(email); await page.getByTestId('login-password').fill('Copper-Lantern-Harbour-48')
  await page.getByTestId('login-submit').click()
  await page.getByLabel('New password', { exact: true }).fill('Silver-Compass-Meadow-73') // the first sign-in asks for their own
  await page.getByLabel('New password again', { exact: true }).fill('Silver-Compass-Meadow-73')
  await page.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(page.getByTestId('user-menu')).toBeVisible(); await open(page)
  await shot(page, 'sd-09-branch-manager')
  await bin(page, id).click(); await page.getByTestId('sm-delete-yes').click()
  await expect(row(page, `Branch Agent ${n}`)).toHaveCount(0)
})

for (const [who, role] of [['aisha', 'Sales'], ['arjun', 'Finance'], ['yousuf', 'Warehouse'], ['mariam', 'HR']] as const) test(`${role}: no bin, no Delete, and the server refuses`, async ({ page }) => {
  await signIn(page, 'layla'); const id = await agent(page, `Role ${role}`)
  await signIn(page, who)
  await page.goto('/#/sales/salesmen'); await page.waitForLoadState('networkidle')
  await expect(page.locator('.sm-del')).toHaveCount(0)
  await expect(page.getByTestId('rec-delete')).toHaveCount(0)
  await shot(page, `sd-10-${who}`)
  expect((await page.request.delete(`/api/records/salesman/${id}`)).status()).toBe(403)
})

test('Arabic, and a phone', async ({ page }) => {
  await signIn(page, 'layla', 'ar'); const id = await agent(page, 'Arabic Agent'); await open(page)
  await row(page, `Order Agent ${n}`).click()
  await expect(page.getByTestId('rec-delete-why')).toContainText('هذا المندوب مستخدم في سجلات أخرى')
  await shot(page, 'sd-11-arabic-used')
  await bin(page, id).click()
  await shot(page, 'sd-12-arabic-confirm')
  await page.getByTestId('sm-delete-keep').click()
  await signIn(page, 'layla'); await page.setViewportSize({ width: 390, height: 844 }); await open(page)
  await bin(page, id).scrollIntoViewIfNeeded()
  const b = (await bin(page, id).boundingBox())!
  expect(b.width).toBeGreaterThanOrEqual(40); expect(b.height).toBeGreaterThanOrEqual(40)
  await shot(page, 'sd-13-phone')
  await bin(page, id).click(); await page.getByTestId('sm-delete-yes').click()
  await expect(bin(page, id)).toHaveCount(0)
})
