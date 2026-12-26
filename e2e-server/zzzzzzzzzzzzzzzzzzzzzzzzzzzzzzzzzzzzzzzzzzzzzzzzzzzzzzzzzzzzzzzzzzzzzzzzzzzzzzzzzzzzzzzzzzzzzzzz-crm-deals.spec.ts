import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 1, deals: a deal with a new contact, another currency and a colleague; edited, quoted from the deal and won by
   accepting the quotation; the list beside the board with the same filters; inactive deals; what each role may do.
   Screenshots go to CRM_SHOTS when set. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 20
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(300); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await expect(page.locator('h1').first()).toBeVisible() }
interface D { id: string; docNo: string; title: string; stage: string; soId: string | null; quoteId: string | null; version: number }
test.describe.configure({ mode: 'serial' })
let api: APIRequestContext
const TITLE = `Marina tower lighting ${T}`
const deal = async (title: string) => ((await (await api.get('/api/deals')).json()) as D[]).find(d => d.title === title)!
test.beforeAll(async ({ playwright }) => { api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } }) })
test.afterAll(async () => { await api.dispose() })
const make = async (data: object) => { const r = await api.post('/api/deals', { data: { customerId: 'c5', expectedClose: '2027-02-28', wh: 'WH-DXB-MAIN', amount: '9000', ...data } }); expect(r.ok(), await r.text()).toBe(true); return deal((data as { title: string }).title) }

test('sales: a deal in US dollars with a new contact, a competitor and a colleague', async ({ page }) => {
  const hotel = await (await api.get('/api/customers/c5')).json(), allow = await api.put('/api/customers/c5', { data: { ...hotel, allowedCurrencies: ['USD'] } }); expect(allow.ok(), await allow.text()).toBe(true)
  await signIn(page, 'aisha'); await go(page, 'crm/pipeline'); await page.getByTestId('new-deal').click()
  await page.getByTestId('deal-title').fill(TITLE)
  await page.getByTestId('deal-customer').selectOption('c5')
  await page.getByTestId('deal-currency').selectOption('USD'); await page.getByTestId('deal-rate').fill('3.6725')
  await page.getByTestId('deal-competitor').fill('Gulf Lighting')
  await page.getByTestId('line-add-item').selectOption('LED-18'); await page.getByTestId('qty-LED-18').fill('12')
  await page.getByTestId('deal-contact').selectOption('__new__')
  await expect(page.getByTestId('con-form')).toBeVisible()
  await page.getByTestId('con-name').fill(`Huda Nasser ${T}`); await page.getByTestId('con-email').fill(`huda${T}@hotel.example`)
  await shot(page, 'sales-new-deal-new-contact-popup')
  await page.getByTestId('con-save').click()
  await expect(page.getByTestId('deal-contact').locator('option:checked')).toHaveText(`Huda Nasser ${T}`)
  await expect(page.getByTestId('deal-title')).toHaveValue(TITLE); await expect(page.getByTestId('qty-LED-18')).toHaveValue('12')
  await page.getByTestId('deal-member-Yousuf Rahman').or(page.getByTestId('deal-members').locator('input').first()).first().check()
  await expect(page.getByTestId('deal-fx-total')).toContainText('USD')
  await shot(page, 'sales-new-deal-usd-filled')
  await page.getByTestId('deal-save').click()
  await expect(toast(page)).toContainText('added to the pipeline')
  await expect(page.getByRole('dialog')).toContainText('Gulf Lighting'); await expect(page.getByTestId('deal-fx')).toContainText('USD'); await expect(page.getByRole('dialog')).toContainText(`Huda Nasser ${T}`)
  await expect(page.getByRole('dialog')).toContainText('Also working on it')
  await shot(page, 'sales-deal-view')
})

test('sales: the deal is edited on the server; a save over someone else\'s change is refused', async ({ page }) => {
  const d = await deal(TITLE)
  await signIn(page, 'aisha'); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click()
  await page.getByTestId('deal-edit').click()
  await expect(page.getByTestId('deal-title')).toHaveValue(TITLE); await expect(page.getByTestId('deal-currency')).toHaveValue('USD'); await expect(page.getByTestId('deal-customer')).toBeDisabled()
  await expect(page.getByTestId('deal-contact').locator('option:checked')).toHaveText(`Huda Nasser ${T}`)
  await page.getByTestId('qty-LED-18').fill('2.5'); await page.getByTestId('deal-next').fill('Send the sample on Sunday')
  await shot(page, 'sales-edit-deal')
  // the owner changes the stage meanwhile
  await api.post(`/api/deals/${d.id}/stage`, { data: { stage: 'Qualified' } })
  await page.getByTestId('deal-save').click(); await expect(toast(page)).toContainText('Someone else changed this deal')
  await expect(page.getByTestId('deal-next')).toHaveValue('Send the sample on Sunday')
  await shot(page, 'sales-edit-refused-someone-else-changed')
  await page.reload(); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click(); await page.getByTestId('deal-edit').click()
  await page.getByTestId('qty-LED-18').fill('3'); await page.getByTestId('deal-next').fill('Send the sample on Sunday'); await page.getByTestId('deal-save').click()
  await expect(toast(page)).toContainText('saved'); await expect(page.getByRole('dialog')).toContainText('Send the sample on Sunday')
})

test('sales: a quotation from the deal, one at a time; accepting it wins the deal', async ({ page }) => {
  const d = await deal(TITLE)
  await signIn(page, 'aisha'); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click()
  await page.getByTestId('deal-quote').click()
  await expect(toast(page)).toContainText('prepared from the deal')
  await expect(page.getByTestId('quote-submit')).toBeVisible(); await expect(page.getByTestId('fx-line')).toContainText('USD')
  await shot(page, 'sales-quotation-from-deal')
  const q = await deal(TITLE); expect(q.stage).toBe('Proposal'); expect(q.quoteId).toBeTruthy()
  await page.reload(); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click()
  await expect(page.getByTestId('deal-quoted')).toBeVisible(); await expect(page.getByTestId('deal-open-quote')).toBeVisible()
  await expect(page.getByTestId('deal-quote')).toHaveCount(0); await expect(page.getByTestId('deal-convert')).toHaveCount(0)
  await shot(page, 'sales-deal-quoted-no-second-quotation')
  await page.getByTestId('deal-open-quote').click(); await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-submit')).toHaveCount(0)
  const so = await api.post(`/api/quotations/${q.quoteId}/convert`, { data: { wh: 'WH-DXB-MAIN' } }); expect(so.ok(), await so.text()).toBe(true)
  await page.reload(); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click()
  for (const b of ['deal-edit', 'deal-quote', 'deal-lose', 'deal-convert']) await expect(page.getByTestId(b)).toHaveCount(0)
  await expect(page.getByRole('dialog')).toContainText('The deal is closed')
  await shot(page, 'sales-deal-won-and-closed')
})

test('the list beside the board: the same filters, inactive deals, and the limit in CRM Settings', async ({ page }) => {
  await make({ title: `Quiet villa ${T}`, date: '2026-06-01', ownerId: null }); await make({ title: `Fresh villa ${T}` })
  await signIn(page, 'layla'); await go(page, 'crm/pipeline')
  await page.getByLabel('Filter deals').fill(T)
  await expect(page.locator('article.deal')).toHaveCount(3)
  await expect(page.locator('article.deal', { hasText: `Quiet villa ${T}` })).toContainText('Inactive for')
  await shot(page, 'owner-board-inactive-badge')
  await page.getByTestId('pipe-view-list').click()
  await expect(page.getByTestId('deal-list').locator('tbody tr')).toHaveCount(3)
  await shot(page, 'owner-deal-list')
  await page.getByTestId('pipe-show').selectOption('inactive'); await expect(page.getByTestId('deal-list')).toContainText(`Quiet villa ${T}`); await expect(page.getByTestId('deal-list')).not.toContainText(`Fresh villa ${T}`)
  await shot(page, 'owner-list-inactive-only')
  await page.reload(); await expect(page.getByTestId('deal-list')).toBeVisible()
  await page.getByTestId('pipe-view-board').click()
  await go(page, 'crm/settings'); await page.getByTestId('inactive-days').fill('0'); await expect(page.getByTestId('inactive-save')).toBeDisabled()
  await page.getByTestId('inactive-days').fill('300'); await page.getByTestId('inactive-save').click(); await expect(toast(page)).toContainText('Saved'); await expect(page.getByTestId('inactive-save')).toHaveCount(0)
  await shot(page, 'owner-inactive-limit')
  await go(page, 'crm/pipeline'); await page.getByLabel('Filter deals').fill(`Quiet villa ${T}`); await expect(page.locator('article.deal')).toHaveCount(1); await expect(page.locator('article.deal')).not.toContainText('Inactive for')
  await page.request.put('/api/crm-setup/limits', { data: { inactiveDays: 14 } })
})

test('finance looks only; the warehouse and HR cannot change a deal; a phone', async ({ page }) => {
  const d = await deal(`Fresh villa ${T}`)
  await signIn(page, 'arjun'); await go(page, 'crm/pipeline'); await page.getByTestId(`deal-${d.docNo}`).click()
  for (const b of ['deal-edit', 'deal-quote', 'deal-lose', 'deal-convert']) await expect(page.getByTestId(b)).toHaveCount(0)
  await shot(page, 'finance-deal-look-only')
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.put(`/api/deals/${d.id}`, { data: {} })).status(), who).toBeGreaterThanOrEqual(400) }
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await go(page, 'crm/pipeline'); await page.getByTestId('pipe-view-list').click()
  await expect(page.getByTestId('deal-list')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'phone-deal-list')
})
