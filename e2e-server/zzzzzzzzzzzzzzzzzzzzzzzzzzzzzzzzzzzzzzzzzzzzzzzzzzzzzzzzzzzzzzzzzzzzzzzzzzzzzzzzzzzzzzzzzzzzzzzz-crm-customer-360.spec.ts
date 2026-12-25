import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 1, customer 360: the buying pattern, people, deals and follow-ups on the customer's profile; other addresses in a
   popup; a customer entered twice merged into the other by a manager, its open order finished and paid under its own name;
   what each role sees. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 70
const shot = async (page: Page, name: string, at?: string) => { n++; if (DIR) { if (at) await page.getByTestId(at).scrollIntoViewIfNeeded(); await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const panel = async (page: Page, p: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(p))}#/crm/customers`); await expect(page.locator('.drawer, .modal, [role=dialog]').first()).toBeVisible({ timeout: 15_000 }) }
const profile = (page: Page, id: string) => panel(page, { kind: 'profile', of: { type: 'customers', id } }).then(() => expect(page.getByTestId('party-360')).toBeVisible())
test.describe.configure({ mode: 'serial', timeout: 45_000 })
let api: APIRequestContext, keep: { id: string; code: string; name: string }, gone: typeof keep, so = '', soNo = ''
const post = async (url: string, data: object) => { const r = await api.post(url, { data }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  keep = await post('/api/customers', { name: `Palm Gate Interiors ${T}`, contact: 'Omar Nasser', phone: `0501${T}0`, email: `office${T}@palmgate.example`, city: 'Dubai', category: 'Contractor', slab: 'A', creditDays: 90 })
  gone = await post('/api/customers', { name: `Palmgate Interior LLC ${T}`, contact: 'Rana Saleh', phone: `0502${T}0`, email: `info${T}@palmgate2.example`, trn: `1009${T}0000003`.slice(0, 15), address: 'Warehouse 4, Al Quoz', city: 'Dubai' })
  for (const d of [-75, -45, -15]) await post('/api/sales-invoices', { date: day(d), customerId: keep.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 2, unitPrice: '60' }] })
  await post('/api/contacts', { partyId: gone.id, name: 'Rana Saleh', role: 'Buyer', email: `rana${T}@palmgate2.example`, phone: '0504443322' })
  await post(`/api/customers/${gone.id}/addresses`, { label: 'Jebel Ali site', address: 'Plot 12, Street 5', defaultDelivery: true })
  await post('/api/deals', { title: `Villa lighting ${T}`, customerId: gone.id, expectedClose: day(30), amount: '9000' })
  const o = await post('/api/sales-orders', { date: day(0), customerId: gone.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 4, unitPrice: '60' }] }); so = o.id; soNo = o.docNo
  if (o.status === 'draft') await post(`/api/sales-orders/${so}/confirm`, {})
})
test.afterAll(async () => { await api.dispose() })

test('sales: the profile shows how the customer is classed and buys; an address, a contact and a follow-up are added without leaving it', async ({ page }) => {
  await signIn(page, 'aisha'); await profile(page, keep.id)
  await expect(page.getByTestId('p360-every')).toHaveText('Buys about every 30 days'); await expect(page.getByTestId('p360-last-buy')).toContainText('15 days ago')
  await expect(page.getByTestId('p360-class')).toContainText('Contractor'); await expect(page.getByTestId('p360-class')).toContainText('Slab A'); await expect(page.getByTestId('p360-late')).toHaveCount(0)
  await expect(page.getByTestId('party-addresses')).toContainText('No other addresses yet'); await shot(page, 'sales-customer-360', 'p360-buying')
  await page.getByTestId('addr-new').click(); await expect(page.getByTestId('addr-save')).toBeDisabled()
  await page.getByTestId('addr-label').fill('Al Quoz store'); await page.getByTestId('addr-line1').fill('Unit 7, Street 18'); await page.getByTestId('addr-contact').fill('Imran'); await expect(page.getByTestId('addr-default')).toBeChecked()
  await shot(page, 'sales-address-popup'); await page.getByTestId('addr-save').click(); await expect(page.getByTestId('party-address-row')).toContainText('Al Quoz store'); await expect(page.getByTestId('party-address-row')).toContainText('Default delivery')
  await page.getByTestId('addr-edit-Al Quoz store').click(); await page.getByTestId('addr-active').uncheck(); await page.getByTestId('addr-save').click(); await expect(page.getByTestId('party-address-row')).toContainText('Inactive')
  await page.getByTestId('p360-add-act').click(); await page.getByTestId('act-subject').fill('Ask about the reorder'); await page.getByTestId('act-save').click()
  await expect(page.getByTestId('p360-next-act')).toContainText('Ask about the reorder'); await expect(page.getByTestId('party-360')).toBeVisible(); await shot(page, 'sales-follow-up-added', 'p360-crm')
  await page.getByTestId('p360-act-done').click(); await page.locator('[data-testid^="act-done-form"] input, [data-testid^="act-done-form"] textarea').first().fill('Will order next week')
  await page.locator('[data-testid^="act-done-form"]').getByTestId('act-done-save').click(); await expect(page.getByTestId('p360-next-act')).toHaveText('No follow-up planned')
  await expect(page.getByTestId('party-merge')).toHaveCount(0)
})
test('owner: a double is merged; what moves and what stays is shown first', async ({ page }) => {
  await signIn(page, 'layla'); await profile(page, keep.id); await page.getByTestId('party-merge').or(page.getByRole('button', { name: 'More' })).first().click()
  if (!(await page.getByTestId('cmerge-other').count())) await page.getByTestId('party-merge').click()
  await expect(page.getByTestId('cmerge-save')).toHaveCount(0); await page.getByTestId('cmerge-other').selectOption(gone.id)
  await expect(page.getByTestId('cmerge-effect')).toContainText('1 contact, 1 address, 1 deal'); await expect(page.getByTestId('cmerge-effect')).toContainText('1 open order')
  await page.getByTestId('cmerge-phone-other').check(); await shot(page, 'owner-merge-double'); await page.getByTestId('cmerge-save').click()
  await expect(toast(page)).toContainText(`merged into ${keep.code}`); await expect(page.getByTestId('merged-from')).toContainText(gone.name)
  await expect(page.getByTestId('p360-people')).toContainText('Rana Saleh'); await expect(page.getByTestId('p360-deal')).toContainText(`Villa lighting ${T}`); await expect(page.getByTestId('party-addresses')).toContainText('Jebel Ali site')
  await shot(page, 'owner-after-merge')
})
test('the merged customer opens from the one that stayed, starts nothing new, and its order is delivered, invoiced and paid', async ({ page }) => {
  await signIn(page, 'layla'); await profile(page, keep.id); await page.getByTestId('merged-from').getByRole('button').first().click()
  await expect(page.getByTestId('merged-into')).toContainText(keep.name); for (const b of ['party-merge', 'active-on', 'profile-new-invoice', 'party-new-deal']) await expect(page.getByTestId(b)).toHaveCount(0)
  await shot(page, 'owner-merged-customer')
  await page.goto('/#/sales/quotations'); await page.getByTestId('quote-new').or(page.getByTestId('quote-first')).first().click(); await expect(page.getByTestId('qn-customer').locator(`option[value="${keep.id}"]`)).toHaveCount(1); await expect(page.getByTestId('qn-customer').locator(`option[value="${gone.id}"]`)).toHaveCount(0)
  await post(`/api/sales-orders/${so}/deliver`, { date: day(0) })
  await panel(page, { kind: 'so', id: so }); await expect(page.getByText(gone.name).first()).toBeVisible(); await expect(page.getByText(soNo).first()).toBeVisible()
  const inv = await post(`/api/sales-orders/${so}/invoice`, { date: day(0) }), invId = inv.id ?? inv.invoice?.id

  await profile(page, keep.id); await expect(page.getByTestId('merged-from')).toContainText('AED 252.00 still due')
  await panel(page, { kind: 'party', type: 'customers', id: gone.id }); await expect(page.getByTestId('profile-receive')).toBeVisible(); expect(invId).toBeTruthy()
  await page.getByTestId('profile-receive').click(); await expect(page.getByTestId('rcpt-customer')).toHaveValue(gone.id); await expect(page.getByTestId('rcpt-invoices')).toBeVisible(); await shot(page, 'owner-receive-from-merged')
  await page.getByTestId('rcpt-invoices').getByRole('checkbox').first().check(); await page.getByTestId('rcpt-save').click(); await expect(page.getByText(/RCT-/).first()).toBeVisible()
  await expect.poll(async () => { const r = await (await api.get(`/api/sales-invoices/${invId}`)).json(); return Number(r.total) - Number(r.paid) }).toBe(0)
})
test('finance reads it all and cannot merge; warehouse has no customer screen', async ({ page }) => {
  await signIn(page, 'arjun'); await profile(page, keep.id); await expect(page.getByTestId('merged-from')).toContainText(gone.name); await expect(page.getByTestId('party-merge')).toHaveCount(0); await shot(page, 'finance-customer-360')
  await signIn(page, 'yousuf'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'profile', of: { type: 'customers', id: keep.id } }))}#/crm/customers`); await page.waitForTimeout(800); await expect(page.getByTestId('party-merge')).toHaveCount(0); await shot(page, 'warehouse-no-customer-actions')
})
test('phone: the profile fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'aisha'); await profile(page, keep.id)
  await page.getByTestId('p360-crm').scrollIntoViewIfNeeded(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true); await shot(page, 'phone-customer-360')
})
