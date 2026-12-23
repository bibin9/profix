import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/* 9 Dec request: a Factory reset for the admin to clear a test company's transactions and the masters that go with
   them. Owner only; the company name is typed and the password entered again; a backup is kept first and can be
   downloaded. It runs on a sister company made here, so the sample company's books stay for every other test,
   and the sample company is checked to be untouched afterwards. */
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
const NAME = 'Reset Test Trading'

for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) {
  test(`${who}: no Factory reset on Company Profile or the Danger zone, and the server refuses it`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/settings/company')
    await expect(page.locator('main')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('factory-reset')).toHaveCount(0)
    await shot(page, `fr-01-no-factory-reset-${who}`)
    // review 11 Dec, batch 6: Factory reset lives under Settings › Data tools › Danger zone, for the Owner only
    await page.goto('/#/settings/danger')
    await expect(page.locator('main')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('factory-reset')).toHaveCount(0)
    const r = await page.request.post('/api/company/factory-reset', { data: { password: PW, confirmName: 'Marwa Coast Trading LLC' } })
    expect(r.status()).toBe(403)
  })
}

test('Owner: factory reset of a test company, with typed name, password, backup and download; other company untouched', async ({ page }) => {
  await signIn(page, 'layla')
  const api = page.request
  const count = async (path: string) => { const j = await (await api.get(path)).json(); return Array.isArray(j) ? j.length : (j.rows ?? j.items ?? []).length }
  const marwa = { customers: await count('/api/customers'), items: await count('/api/items'), invoices: await count('/api/sales-invoices') }
  expect(marwa.customers).toBeGreaterThan(0); expect(marwa.items).toBeGreaterThan(0)
  // a test company with its own branch, then some real business in it
  const co = await api.post('/api/companies', { data: { name: NAME, branch: { code: 'RT', name: 'Reset Branch', city: 'Dubai' } } })
  expect(co.status(), await co.text()).toBe(200)
  const coId = (await co.json()).id
  expect((await api.post('/api/auth/switch', { data: { companyId: coId } })).status()).toBe(200)
  const ok = async (p: Promise<import('@playwright/test').APIResponse>) => { const r = await p; expect(r.status(), await r.text()).toBe(200); return r.json() }
  const cust = await ok(api.post('/api/customers', { data: { name: 'Gulf Fitout Test LLC', city: 'Dubai' } }))
  const sup = await ok(api.post('/api/suppliers', { data: { name: 'Jebel Ali Lighting Test', city: 'Dubai' } }))
  await ok(api.post('/api/items', { data: { brand: 'Generic', sku: 'RT-LED', name: 'Test LED panel', uom: 'PCS', salePrice: '80', stdCost: '50', opening: [{ wh: 'WH-RT-MAIN', qty: 20, unitCost: '50' }] } }))
  await ok(api.post('/api/items', { data: { sku: 'RT-SVC', name: 'Test installation service', uom: 'PCS', salePrice: '150', stdCost: '0', kind: 'service' } }))
  // a stock item and a service on one invoice, part of a PO received
  await ok(api.post('/api/sales-invoices', { data: { customerId: cust.id, wh: 'WH-RT-MAIN', lines: [{ sku: 'RT-LED', qty: 3 }, { sku: 'RT-SVC', qty: 1 }] } }))
  const po = await ok(api.post('/api/purchase-orders', { data: { supplierId: sup.id, wh: 'WH-RT-MAIN', lines: [{ sku: 'RT-LED', qty: 10, unitPrice: 45 }] } }))
  await ok(api.post(`/api/purchase-orders/${po.id}/confirm`, { data: {} }))
  await ok(api.post(`/api/purchase-orders/${po.id}/receive`, { data: { lines: [{ lineNo: 1, qty: 4 }] } }))

  // 22 Dec: a category with a subcategory, cleared with the items
  const cat = await ok(api.post('/api/item-categories', { data: { name: 'Reset Lighting', parentId: null } }))
  await ok(api.post('/api/item-categories', { data: { name: 'Reset Panels', parentId: cat.id } }))
  await page.goto('/#/inventory/categories')
  await page.reload()
  await expect(page.locator('main')).toContainText('Reset Lighting', { timeout: 20_000 })
  await shot(page, 'fr-30-categories-before-reset')

  // 23 Dec: a brand, a unit and an own list with a value, cleared too
  await ok(api.post('/api/lists/brand', { data: { name: 'Reset Brand' } }))
  await ok(api.post('/api/uoms', { data: { code: 'RSTU', name: 'Reset unit', decimals: 0 } }))
  const own = await ok(api.post('/api/list-defs', { data: { label: 'Reset Finish', appliesTo: ['item'] } }))
  await ok(api.post(`/api/lists/${own.list}`, { data: { name: 'Matt' } }))

  // the screens open in the test company
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  // review 11 Dec, batch 6: the reset moved from Company Profile to Settings › Data tools › Danger zone
  await page.goto('/#/settings/danger')
  const box = page.getByTestId('factory-reset')
  await expect(box).toBeVisible()
  await expect(page.getByTestId('factory-reset-areas')).toContainText('Customers and suppliers')
  await expect(page.getByTestId('factory-reset-areas')).toContainText('Sales')
  await expect(page.getByTestId('factory-reset-areas').getByRole('row', { name: 'Item categories 2' })).toBeVisible()
  await expect(page.getByTestId('factory-reset-areas')).toContainText('Brands, units and lists')
  await box.scrollIntoViewIfNeeded()
  await shot(page, 'fr-10-owner-sees-factory-reset')

  // the popup: Clear stays off until the name matches and a password is entered
  await page.getByTestId('factory-reset-open').click()
  const confirm = page.getByTestId('factory-reset-confirm')
  await expect(confirm).toBeDisabled()
  // 22 Dec: the popup says what is still missing while Clear is off
  const missing = page.getByTestId('factory-reset-missing')
  await expect(missing).toContainText('Type the company name')
  await page.getByTestId('factory-reset-password').fill(PW)
  await expect(confirm).toBeDisabled()
  await expect(missing).toContainText('Type the company name')
  await shot(page, 'fr-20-password-only-says-name-missing')
  await page.getByTestId('factory-reset-name').fill('Reset Test')
  await expect(confirm).toBeDisabled()
  await expect(missing).toContainText('does not match yet')
  await shot(page, 'fr-11-name-not-matching')
  await page.getByTestId('factory-reset-name').fill(NAME)
  await page.getByTestId('factory-reset-password').fill('')
  await expect(confirm).toBeDisabled()
  await expect(missing).toContainText('Enter your password')
  await page.getByTestId('factory-reset-name').fill(NAME.toLowerCase())
  await page.getByTestId('factory-reset-password').fill('wrong-password')
  await expect(confirm).toBeEnabled()
  await expect(missing).toHaveCount(0)
  await confirm.click()
  await expect(page.getByTestId('factory-reset-error')).toContainText('password is not right')
  await shot(page, 'fr-12-wrong-password')
  // nothing was cleared
  expect(await count('/api/sales-invoices')).toBe(1)
  // Cancel keeps everything
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByTestId('factory-reset-name')).toHaveCount(0)

  await page.getByTestId('factory-reset-open').click()
  await page.getByTestId('factory-reset-name').fill(NAME)
  await page.getByTestId('factory-reset-password').fill(PW)
  await shot(page, 'fr-13-ready-to-reset')
  await page.getByTestId('factory-reset-confirm').click()
  await expect(page.getByText(/Factory reset done/)).toBeVisible()
  await expect(page.getByTestId('factory-reset-empty')).toBeVisible()
  await expect(page.getByTestId('factory-reset-open')).toHaveCount(0)
  await expect(page.getByTestId('factory-reset-backups')).toContainText('Layla Haddad')
  await page.getByTestId('factory-reset-backups').scrollIntoViewIfNeeded()
  await shot(page, 'fr-14-reset-done-backup-listed')

  // the backup downloads, with what was there
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('factory-reset-download').first().click()])
  const path = await dl.path()
  const bk = JSON.parse(readFileSync(path!, 'utf8'))
  expect(bk.data.sales_invoice.length).toBe(1)
  expect(bk.data.party.length).toBe(2)
  expect(bk.data.item.length).toBe(2)

  // the lists are empty; users, branches and the chart of accounts stay
  expect(await count('/api/sales-invoices')).toBe(0)
  expect(await count('/api/customers')).toBe(0)
  expect(await count('/api/items')).toBe(0)
  expect((await (await api.get('/api/accounts')).json()).length).toBeGreaterThan(20)
  await page.goto('/#/sales/customers')
  await page.waitForLoadState('networkidle')
  await shot(page, 'fr-15-customers-empty-after-reset')

  // the categories are gone, on the screen and after a reload, and do not come back
  await page.goto('/#/inventory/categories')
  await page.waitForLoadState('networkidle')
  await expect(page.locator('main')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Reset Lighting')
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.locator('main')).toContainText('Item Categories')
  await expect(page.locator('main')).not.toContainText('Reset Lighting')
  expect((await (await api.get('/api/item-categories')).json()).nodes).toEqual([])
  await shot(page, 'fr-31-categories-empty-after-reset')

  // brands, own lists and every unit but PCS are gone; cities, currencies and the other standard values stay
  const vals = await (await api.get('/api/list-values')).json() as { list: string; code: string }[]
  expect(vals.filter(v => v.list === 'brand' || v.list.startsWith('u_'))).toEqual([])
  expect(vals.filter(v => v.list === 'city').length).toBeGreaterThan(5); expect(vals.some(v => v.list === 'currency' && v.code === 'AED')).toBe(true)
  expect((await (await api.get('/api/uoms')).json()).map((u: { code: string }) => u.code)).toEqual(['PCS'])
  await page.goto('/#/inventory/units'); await page.reload(); await page.waitForLoadState('networkidle')
  await expect(page.locator('main')).not.toContainText('RSTU')
  await expect(page.locator('main').getByRole('row', { name: /^PCS/ })).toBeVisible()
  for (const u of ['BOX', 'CTN', 'KG']) await expect(page.locator('main').getByRole('row', { name: new RegExp(`^${u}`) })).toHaveCount(0)
  await shot(page, 'fr-32-units-after-reset')
  // the item form still works: the brand is added from its + New popup and is selected
  await page.goto('/#/inventory/items'); await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: /New item/ }).first().click()
  const brand = page.locator('.drawer').last().getByTestId('item-brand')
  expect(await brand.locator('option').allInnerTexts()).not.toContain('Reset Brand')
  await brand.selectOption('__new__')
  await page.getByTestId('item-brand-new-name').fill('Brand after reset')
  await shot(page, 'fr-33-new-brand-popup-after-reset')
  await page.getByTestId('item-brand-new-save').click()
  await expect(brand.locator('option:checked')).toHaveText('Brand after reset')
  await shot(page, 'fr-34-item-form-after-reset')
  // only PCS is offered; another unit is added from its + New popup, and the item is saved in it
  const uom = page.locator('.drawer').last().getByTestId('item-uom')
  expect((await uom.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))).filter(v => v && v !== '__new__')).toEqual(['PCS'])
  await uom.scrollIntoViewIfNeeded()
  await shot(page, 'fr-35-unit-choices-after-reset')
  await page.keyboard.press('Escape')

  // the company works again from empty
  const c2 = await ok(api.post('/api/customers', { data: { name: 'After Reset Customer', city: 'Dubai' } }))
  await ok(api.post('/api/items', { data: { brand: 'Generic', sku: 'RT-NEW', name: 'New after reset', uom: 'PCS', salePrice: '10', stdCost: '5', opening: [{ wh: 'WH-RT-MAIN', qty: 5, unitCost: '5' }] } }))
  const inv = await ok(api.post('/api/sales-invoices', { data: { customerId: c2.id, wh: 'WH-RT-MAIN', lines: [{ sku: 'RT-NEW', qty: 1 }] } }))
  expect(inv.docNo).toMatch(/-00001$/)

  // the sample company is untouched
  expect((await api.post('/api/auth/switch', { data: { companyId: 'marwa' } })).status()).toBe(200)
  expect({ customers: await count('/api/customers'), items: await count('/api/items'), invoices: await count('/api/sales-invoices') }).toEqual(marwa)
  await page.goto('/')
  await page.goto('/#/sales/customers')
  await page.waitForLoadState('networkidle')
  await shot(page, 'fr-16-sample-company-untouched')
})

test('Owner: a double space in the saved company name does not keep Clear everything off', async ({ page }) => {
  await signIn(page, 'layla')
  const co = await page.request.post('/api/companies', { data: { name: 'Double  Space Trading', branch: { code: 'DS', name: 'Space Branch', city: 'Dubai' } } })
  expect(co.status(), await co.text()).toBe(200)
  expect((await page.request.post('/api/auth/switch', { data: { companyId: (await co.json()).id } })).status()).toBe(200)
  expect((await page.request.post('/api/customers', { data: { name: 'Space Test Customer', city: 'Dubai' } })).status()).toBe(200)
  expect((await (await page.request.get('/api/company/factory-reset')).json()).company).toBe('Double  Space Trading')
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/settings/danger')
  await page.getByTestId('factory-reset-open').click()
  // typed as it looks on the screen, with one space
  await page.getByTestId('factory-reset-name').fill('Double Space Trading')
  await page.getByTestId('factory-reset-password').fill(PW)
  await expect(page.getByTestId('factory-reset-confirm')).toBeEnabled()
  await shot(page, 'fr-21-double-space-name-ready')
  await page.getByTestId('factory-reset-confirm').click()
  await expect(page.getByText(/Factory reset done/)).toBeVisible()
  // the business data is gone (the app may write its own save guard or a user preference right after, so not "nothing to clear")
  await expect(page.getByTestId('factory-reset-backups')).toBeVisible()
  const left = await (await page.request.get('/api/customers')).json()
  expect((Array.isArray(left) ? left : left.rows ?? left.items).length).toBe(0)
  expect((await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } })).status()).toBe(200)
})
