import { test, expect, type Page } from '@playwright/test'

/* 29 Dec, "proceed with our findings": one Employee master. The employee record gives the sign-in and marks the sales
   representative; outside agents have their own type; salesmen and users there already are matched by a person. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const enter = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
}
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => { await enter(page, who, lang); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json()
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload() }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 }), desk = (page: Page) => page.setViewportSize({ width: 1440, height: 900 })
const row = (page: Page, id: string, name: string) => page.getByTestId(id).locator('tbody tr', { hasText: name })
let sana = ''
test.describe.configure({ mode: 'serial' })

test('HR adds one record: job, manager, sign-in and sales setup, with one Save', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/employees')
  await page.getByTestId('emp-new').click()
  const f = page.getByTestId('emp-form')
  await f.getByTestId('emp-name').fill('Sana Al Marri')
  await f.getByTestId('emp-basic').fill('6000')
  await expect(page.getByTestId('emp-login-role')).toHaveCount(0); await expect(page.getByTestId('emp-sales-code')).toHaveCount(0) // only what is ticked
  await page.getByTestId('emp-login-on').check()
  await page.getByTestId('emp-login-username').fill('sana.m')
  const roles = await page.getByTestId('emp-login-role').locator('option').allInnerTexts()
  expect(roles.some(r => /^Owner/.test(r))).toBe(false)
  await page.getByTestId('emp-login-role').selectOption('sales')
  await page.getByTestId('emp-login-password').fill('Harbour-Lights-2026')
  await page.getByTestId('emp-sales-on').check()
  await page.getByTestId('emp-sales-area').fill('Deira'); await page.getByTestId('emp-sales-target').fill('40000')
  await page.getByTestId('emp-login').scrollIntoViewIfNeeded(); await shot(page, 'em-01-new-employee'); await fits(page)
  await phone(page); await page.getByTestId('emp-login').scrollIntoViewIfNeeded(); await fits(page); await shot(page, 'em-02-phone-form'); await page.getByTestId('emp-sales').scrollIntoViewIfNeeded(); await shot(page, 'em-03-phone-sales'); await desk(page)
  await expect(page.getByTestId('emp-user')).toHaveCount(0) // a new sign-in, so no other user is picked
  await f.getByTestId('emp-pay-method').selectOption('cash'); await f.getByTestId('emp-docs-later').check()
  await f.getByTestId('emp-save').click()
  await expect(row(page, 'emp-list', 'Sana Al Marri')).toContainText('Signs in · Sales'); await shot(page, 'em-04-employees')
  sana = (await get(page, '/employees')).rows.find((e: { name: string }) => e.name === 'Sana Al Marri').id
})
test('She signs in, and Sales can choose her on an order', async ({ page }) => {
  await enter(page, 'x'); await page.getByTestId('login-email').fill('sana.m'); await page.getByTestId('login-password').fill('Harbour-Lights-2026'); await page.getByTestId('login-submit').click()
  await expect(page.locator('input[type=password]').nth(1)).toBeVisible(); await shot(page, 'em-05-first-sign-in')
  await signIn(page, 'layla'); await go(page, 'sales/orders'); await page.getByRole('button', { name: /New sales order/ }).first().click()
  expect((await page.getByTestId('so-salesman').locator('option').allInnerTexts()).filter(x => x.includes('Sana Al Marri'))).toHaveLength(1); await shot(page, 'em-06-order-salesman')
})
test('An outside agent: no pay, visa or sign-in; own tab; editable', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/employees'); await page.getByTestId('emp-new').click()
  await page.getByTestId('emp-type-agent').click(); await expect(page.getByTestId('emp-basic')).toHaveCount(0)
  await page.getByTestId('agent-name').fill('Khalid Brokers'); await page.getByTestId('agent-area').fill('Sharjah'); await shot(page, 'em-07-agent-form')
  await page.getByTestId('agent-save').click()
  await expect(row(page, 'agent-list', 'Khalid Brokers')).toBeVisible(); await shot(page, 'em-08-agents')
  await row(page, 'agent-list', 'Khalid Brokers').click(); await page.locator('.modal').getByTestId('agent-target').fill('15000'); await page.locator('.modal').getByTestId('agent-save').click()
  await expect(row(page, 'agent-list', 'Khalid Brokers')).toContainText('15,000'); await phone(page); await fits(page); await shot(page, 'em-09-phone-agents')
})
test('Sales adds a representative and HR completes the record', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'sales/salesmen'); await page.getByTestId('sm-new').click()
  await page.getByTestId('sm-who-staff').check(); await page.getByTestId('sm-name').fill('Tariq Nasser'); await shot(page, 'em-10-sales-adds')
  await page.getByTestId('sm-save').click()
  await expect(page.locator('table.dt tbody tr', { hasText: 'Tariq Nasser' })).toContainText('Waiting for HR'); await shot(page, 'em-11-waiting')
  await signIn(page, 'mariam'); await go(page, 'hr/employees'); await page.getByTestId('emp-match').click()
  const m = page.getByTestId('match'); const r = m.locator('.match-row', { hasText: 'Tariq Nasser' }); await expect(r).toContainText('Added by Sales'); await shot(page, 'em-12-match'); await fits(page)
  await phone(page); await fits(page); await shot(page, 'em-13-phone-match'); await desk(page)
  await r.getByRole('button', { name: 'New employee record' }).click()
  await expect(page.getByTestId('emp-name')).toHaveValue('Tariq Nasser'); await page.getByTestId('emp-basic').fill('5000')
  await page.getByTestId('emp-pay-method').selectOption('cash'); await page.getByTestId('emp-docs-later').check()
  await page.getByTestId('emp-save').click(); await expect(row(page, 'emp-list', 'Tariq Nasser')).toContainText('Sales')
  await signIn(page, 'layla'); const s = (await get(page, '/salesmen')).filter((x: { name: string }) => x.name === 'Tariq Nasser'); expect(s).toHaveLength(1); expect(s[0].empName).toBe('Tariq Nasser')
})
test('A spare salesman is joined to the employee; the open order moves', async ({ page }) => {
  await signIn(page, 'layla')
  const old = await post(page, '/salesmen', { name: 'Sana Almarri', phone: '0501112233', area: 'Deira', staff: true })
  const o = await post(page, '/sales-orders', { customerId: 'c3', wh: 'WH-DXB-MAIN', date: T, salesmanId: old.id, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '50' }] })
  await signIn(page, 'mariam'); await go(page, 'hr/employees'); await page.getByTestId('emp-match').click()
  const r = page.getByTestId(`match-${old.id}`); await expect(r).toBeVisible()
  await expect(page.getByTestId(`match-emp-${old.id}`)).toHaveValue(sana); await expect(r).toContainText('same or similar name'); // suggested by name, linked only by the click
  await expect(r).toContainText('customers and open orders move there'); await r.scrollIntoViewIfNeeded(); await shot(page, 'em-14-join')
  await page.getByTestId(`match-link-${old.id}`).click(); await expect(r).toHaveCount(0)
  await signIn(page, 'layla'); expect((await get(page, `/sales-orders/${o.id}`)).salesmanId).not.toBe(old.id)
})
test('The record shows all of it; Stop access now ends the sign-in and the button goes', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, 'hr/employees'); await row(page, 'emp-list', 'Sana Al Marri').click()
  await expect(page.getByTestId('emp-person')).toContainText('sana.m'); await expect(page.getByTestId('emp-person')).toContainText('Deira'); await page.getByTestId('emp-person').scrollIntoViewIfNeeded(); await shot(page, 'em-15-record')
  await page.getByTestId('emp-stop').click(); await shot(page, 'em-16-stop'); await page.getByTestId('emp-stop-yes').click()
  await expect(page.getByTestId('emp-stop')).toHaveCount(0); await expect(page.getByTestId('emp-person')).toContainText('Switched off'); await shot(page, 'em-17-stopped')
  await phone(page); await page.getByTestId('emp-person').scrollIntoViewIfNeeded(); await fits(page); await shot(page, 'em-18-phone-record'); await desk(page)
  await enter(page, 'x'); await page.getByTestId('login-email').fill('sana.m'); await page.getByTestId('login-password').fill('Harbour-Lights-2026'); await page.getByTestId('login-submit').click()
  await expect(page.locator('.login-error, [role=alert]').first()).toBeVisible()
})
test('Finance and Sales cannot add employees or match people', async ({ page }) => {
  for (const who of ['arjun', 'aisha']) { await signIn(page, who); await go(page, 'hr/employees'); await page.waitForTimeout(800); await expect(page.getByTestId('emp-new')).toHaveCount(0); await expect(page.getByTestId('emp-match')).toHaveCount(0) }
})
test('Arabic: the form and matching are Arabic', async ({ page }) => {
  await signIn(page, 'mariam', 'ar'); await go(page, 'hr/employees'); await page.getByTestId('emp-new').click(); await page.getByTestId('emp-login-on').check(); await page.getByTestId('emp-sales-on').check()
  await expect(page.getByTestId('emp-login')).not.toContainText(/Works in|Role|Username/); await expect(page.getByTestId('emp-sales')).not.toContainText(/Sales|Code|target/); await page.getByTestId('emp-login').scrollIntoViewIfNeeded(); await shot(page, 'em-19-arabic')
})
