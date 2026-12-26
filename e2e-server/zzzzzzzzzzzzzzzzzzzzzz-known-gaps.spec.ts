import { test, expect, type Page } from '@playwright/test'

/* Known gaps from the round three regression (14 Dec): the customer Price list picked on the form is saved; on phones a
   badge in a panel title, the "Working in" line on a new invoice and the employee documents table stay on screen; and
   Data Import's file tab no longer reads like a separate Excel or CSV button. */
const SHOTS = process.env.GAP_SHOTS ?? 'test-results/known-gaps'
const n = String(Date.now()).slice(-6)
const trn = `1${String(Date.now()).slice(-9)}77771`
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const api = async <T,>(page: Page, path: string): Promise<T> => page.evaluate(async p => (await fetch(`/api${p}`, { credentials: 'include' })).json(), path)
type Row = { id: string; name: string; priceListId: string | null }
const find = async (page: Page, name: string) => (await api<{ rows: Row[] }>(page, `/customers?active=all&limit=500&q=${encodeURIComponent(name)}`)).rows.find(r => r.name === name)
/** Elements that stick out past the right or left edge of the screen, inside the given box. */
const pastEdge = (page: Page, sel: string) => page.locator(sel).first().evaluate(root => {
  const vw = document.documentElement.clientWidth
  return [...root.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 2 && (r.right > vw + 2 || r.left < -2) })
    .map(e => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className)} "${((e as HTMLElement).innerText ?? '').slice(0, 40)}"`)
})

test.describe.configure({ mode: 'serial' })

test('Sales: the price list picked on a new customer is saved, and can be changed and cleared from the form', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).first().click()
  const name = `Price List Gap Trading ${n}`
  await dr(page).getByTestId('party-name').fill(name)
  await dr(page).getByTestId('party-phone').fill('050 123 4567')
  await dr(page).getByTestId('party-trn').fill(trn); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-address').fill('Gap Tower 1, Bay Sq')
  await dr(page).getByTestId('party-contact').fill('Test Contact'); await dr(page).getByTestId('party-email').fill('contact@customer.example')
  await dr(page).getByTestId('party-jump-finance').click()
  await dr(page).getByTestId('party-price-list').selectOption({ label: 'Wholesale' })
  await shot(page, 'kg-01-new-customer-price-list-wholesale')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: ${name}.`)
  const c = await find(page, name)
  expect(c?.priceListId).toBe('pl-wholesale')
  // the record shows it
  await page.keyboard.press('Escape')
  await page.goto('/#/crm/customers')
  await page.getByPlaceholder('Filter this list…').fill(name)
  await page.locator('table.dt tbody tr', { hasText: name }).first().click()
  await expect(dr(page)).toContainText('Wholesale')
  await shot(page, 'kg-02-customer-record-shows-wholesale')
  // edit: change it to Contractor
  await dr(page).getByRole('button', { name: /Edit details/ }).click()
  await dr(page).getByTestId('party-jump-finance').click()
  await expect(dr(page).getByTestId('party-price-list')).toHaveValue('pl-wholesale')
  await dr(page).getByTestId('party-price-list').selectOption({ label: 'Contractor' })
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Saved.')
  await expect.poll(async () => (await find(page, name))?.priceListId).toBe('pl-contractor')
  await expect(dr(page)).toContainText('Contractor')
  await shot(page, 'kg-03-customer-changed-to-contractor')
  // and back to the standard selling prices
  await dr(page).getByRole('button', { name: /Edit details/ }).click()
  await dr(page).getByTestId('party-jump-finance').click()
  await dr(page).getByTestId('party-price-list').selectOption({ label: 'Standard selling' })
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Saved.')
  await expect.poll(async () => (await find(page, name))?.priceListId).toBeNull()
  await expect(dr(page)).toContainText('Standard selling')
  await shot(page, 'kg-04-customer-back-to-standard')
})

test('Owner: the price list on a customer is kept when other fields are edited', async ({ page }) => {
  await signIn(page, 'layla')
  const name = `Price List Gap Trading ${n}`
  await page.goto('/#/crm/customers')
  await page.getByPlaceholder('Filter this list…').fill(name)
  await page.locator('table.dt tbody tr', { hasText: name }).first().click()
  await dr(page).getByRole('button', { name: /Edit details/ }).click()
  await dr(page).getByTestId('party-jump-finance').click()
  await dr(page).getByTestId('party-price-list').selectOption({ label: 'Wholesale' })
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Saved.')
  await dr(page).getByRole('button', { name: /Edit details/ }).click()
  await dr(page).getByTestId('party-contact').fill('Kept List Contact')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Saved.')
  await expect.poll(async () => (await find(page, name))?.priceListId).toBe('pl-wholesale')
  await shot(page, 'kg-05-owner-edit-keeps-price-list')
})

for (const [w, h] of [[360, 800], [390, 844], [412, 915]] as const) {
  test(`phone ${w}: title badges, the "Working in" line and the employee documents stay on screen`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await signIn(page, 'layla')
    // a customer record: the "Customer" badge is in the title
    await page.evaluate(() => { location.hash = '#/crm/customers' }); await page.waitForTimeout(800)
    await page.locator('main tbody tr.clickable:visible').first().locator('td').first().click()
    await expect(dr(page).locator('.drawer-head .badge').first()).toBeVisible()
    expect(await pastEdge(page, '.drawer-head')).toEqual([])
    // round 9 (up to 600px): the title row scrolls sideways when the name and badge do not fit; scrolled to its end, the badge is on screen
    await dr(page).locator('.drawer-head h2').first().evaluate(h => { h.scrollLeft = h.scrollWidth })
    const b = await dr(page).locator('.drawer-head .badge').first().boundingBox()
    expect(b!.x + b!.width).toBeLessThanOrEqual(w)
    await shot(page, `kg-${w}-01-customer-badge-on-screen`)
    await page.keyboard.press('Escape')
    // a part-received order: the status badge
    await page.evaluate(() => { location.hash = '#/procurement/orders' }); await page.waitForTimeout(800)
    const part = page.locator('main table.dt tbody tr.clickable:visible', { hasText: 'Partially' }).first()
    const po = (await part.count()) ? part : page.locator('main table.dt tbody tr.clickable:visible').first()
    if (await po.count()) {
      await po.click()
      await expect(dr(page).locator('.drawer-head')).toBeVisible()
      expect(await pastEdge(page, '.drawer-head')).toEqual([])
      await shot(page, `kg-${w}-02-order-title-on-screen`)
      await page.keyboard.press('Escape')
    }
    // a new invoice: "Working in …" has a line of its own
    await page.evaluate(() => { location.hash = '#/sales/invoices' }); await page.waitForTimeout(800)
    await page.locator('main button:visible').filter({ hasText: /^(\+\s*)?New/ }).first().click()
    const scope = dr(page).locator('.drawer-sub .scope-line')
    await expect(scope).toBeVisible()
    await expect(scope).toContainText('Working in')
    const s = await scope.boundingBox()
    expect(s!.x + s!.width).toBeLessThanOrEqual(w)
    expect(await pastEdge(page, '.drawer-head')).toEqual([])
    await shot(page, `kg-${w}-03-invoice-working-in-on-screen`)
    await page.keyboard.press('Escape')
    // an employee: the documents table
    await page.evaluate(() => { location.hash = '#/masters/employees' }); await page.waitForTimeout(800)
    await page.locator('main tbody tr.clickable:visible').first().locator('td').first().click()
    await expect(page.getByTestId('emp-docs')).toBeVisible()
    expect(await pastEdge(page, '[data-testid="emp-docs"]')).toEqual([])
    await page.getByTestId('emp-docs').scrollIntoViewIfNeeded()
    await shot(page, `kg-${w}-04-employee-documents-on-screen`)
  })
}

test('Owner: Data Import offers From Excel or CSV and From Tally, and no separate Excel or CSV button', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/import')
  await expect(page.getByTestId('imp-src-file')).toHaveText('From Excel or CSV')
  await expect(page.getByTestId('imp-src-tally')).toHaveText('From Tally')
  const names = await page.locator('main button:visible').allInnerTexts()
  expect(names.filter(t => /^(PDF|Excel|CSV|HTML)\b/i.test(t.trim()))).toEqual([])
  // the file is still picked the same way
  await expect(page.getByText('Choose Excel or CSV file')).toBeVisible()
  await shot(page, 'kg-06-import-tabs')
})
