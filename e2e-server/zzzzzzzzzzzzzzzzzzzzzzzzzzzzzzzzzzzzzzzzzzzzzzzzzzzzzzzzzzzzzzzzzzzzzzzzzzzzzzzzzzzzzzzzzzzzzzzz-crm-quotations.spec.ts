import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 1, quotations: a direct quotation in Sales works as before with no deal; Revise makes a new version from a sent
   or an expired one; the old one stays readable and closed; who accepted is noted; the deal follows its new version; what
   each role sees. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 60
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  if (who === 'aisha') await page.getByRole('combobox', { name: 'Branch' }).first().selectOption({ label: 'Dubai' })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await expect(page.locator('h1').first()).toBeVisible() }
interface Q { id: string; docNo: string; status: string; acceptedBy: string | null; acceptedOn: string | null; lines: { sku: string; qty: string }[] }
test.describe.configure({ mode: 'serial', timeout: 30_000 })
let api: APIRequestContext, first = '', second = ''
const read = async (no: string) => ((await (await api.get('/api/quotations?full=1')).json()) as Q[]).find(q => q.docNo === no)!
const post = async (url: string, data: object) => { const r = await api.post(url, { data }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
const openQuote = async (page: Page, no: string) => { await go(page, 'sales/quotations'); await page.getByRole('tab', { name: /^All/ }).first().click(); await page.getByText(no, { exact: true }).first().click(); await expect(page.getByTestId('quote-print')).toBeVisible() }
test.beforeAll(async ({ playwright }) => { api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } }) })
test.afterAll(async () => { await api.dispose() })

test('sales: a direct quotation with no lead or deal is made, submitted and sent as before', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'sales/quotations'); await page.getByTestId('quote-new').or(page.getByTestId('quote-first')).first().click()
  if (await page.getByTestId('qn-mode-direct').isEnabled()) await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('qn-customer').selectOption('c5'); await page.getByTestId('line-add-item').selectOption('LED-18'); await page.getByTestId('qty-LED-18').fill('20')
  await page.getByTestId('qn-save').click(); await expect(toast(page)).toContainText('draft')
  first = (await toast(page).textContent())!.match(/QT-[\w-]+/)![0]
  await expect(page.getByTestId('quote-revise')).toHaveCount(0); await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-mark-sent')).toBeVisible()
  await expect(page.getByTestId('quote-revise')).toHaveCount(0); await expect(page.getByTestId('quote-edit')).toBeVisible()
  await page.getByTestId('quote-mark-sent').click(); await expect(page.getByTestId('quote-revise')).toBeVisible()
  for (const b of ['quote-edit', 'quote-email', 'quote-accept', 'quote-decline']) await expect(page.getByTestId(b)).toBeVisible()
  await expect(page.getByTestId('quote-versions')).toHaveCount(0); await shot(page, 'sales-direct-quotation-sent')
})
test('sales: Revise opens a copy; saving closes the old version, which stays readable', async ({ page }) => {
  await signIn(page, 'aisha'); await openQuote(page, first); await page.getByTestId('quote-revise').click()
  await expect(page.getByTestId('qn-customer')).toBeDisabled(); await expect(page.getByTestId('qty-LED-18')).toHaveValue('20'); await page.getByTestId('qty-LED-18').fill('15')
  await shot(page, 'sales-new-version-form'); await page.getByTestId('qn-save').click(); second = `${first}-R1`
  await expect(page.getByTestId('quote-versions')).toContainText(second); await expect(page.getByTestId('quote-submit')).toBeVisible(); await expect(page.getByTestId('quote-revise')).toHaveCount(0)
  await shot(page, 'sales-new-version-draft')
  await page.getByTestId(`quote-version-${first}`).click(); await expect(page.getByTestId('quote-newer')).toBeVisible()
  for (const b of ['quote-edit', 'quote-email', 'quote-accept', 'quote-decline', 'quote-revise', 'quote-submit']) await expect(page.getByTestId(b)).toHaveCount(0)
  await expect(page.getByText('20', { exact: true }).first()).toBeVisible(); await shot(page, 'sales-old-version-read-only')
  expect((await read(first)).status).toBe('revised')
})
test('sales: the new version is accepted, with who said yes and their order number', async ({ page }) => {
  await signIn(page, 'aisha'); await openQuote(page, second); await page.getByTestId('quote-submit').click(); await page.getByTestId('quote-mark-sent').click()
  await expect(page.getByTestId('quote-revise')).toBeVisible(); await page.getByTestId('quote-accept').click()
  await page.getByTestId('qa-by').fill('Sara Khan'); await page.getByTestId('qa-on').fill(day(1)); await expect(page.getByTestId('qa-continue')).toBeDisabled()
  await page.getByTestId('qa-on').fill(day(0)); await shot(page, 'sales-who-accepted'); await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId('qty-LED-18')).toHaveValue('15'); await page.getByTestId('so-save').or(page.getByRole('button', { name: 'Save', exact: true })).first().click()
  await expect.poll(async () => (await read(second)).status).toBe('accepted'); expect(await read(second)).toMatchObject({ acceptedBy: 'Sara Khan', acceptedOn: day(0) })
  await openQuote(page, second); await expect(page.getByTestId('quote-accepted-by')).toHaveText('Sara Khan'); await expect(page.getByTestId('quote-revise')).toHaveCount(0); await shot(page, 'sales-accepted-by')
})
test('sales: a deal\'s expired quotation is revised and the deal shows the new one', async ({ page }) => {
  await post('/api/deals', { title: `Atrium lights ${T}`, customerId: 'c5', expectedClose: day(30), wh: 'WH-DXB-MAIN', amount: '9000' })
  const deal = ((await (await api.get('/api/deals')).json()) as { id: string; title: string }[]).find(d => d.title === `Atrium lights ${T}`)!
  const q = await post('/api/quotations', { customerId: 'c5', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: day(-20), validDays: 5, lines: [{ sku: 'LED-18', qty: 4 }], dealId: deal.id }) as Q
  await signIn(page, 'aisha'); await openQuote(page, q.docNo); await expect(page.getByTestId('quote-accept')).toHaveCount(0); await expect(page.getByTestId('quote-revise')).toBeVisible(); await shot(page, 'sales-expired-can-be-revised')
  await page.getByTestId('quote-revise').click(); await page.getByTestId('qn-save').click(); await expect(page.getByTestId('quote-versions')).toBeVisible()
  await go(page, 'crm/pipeline'); await page.getByText(`Atrium lights ${T}`).first().click(); await expect(page.getByText(`${q.docNo}-R1`).first()).toBeVisible(); await shot(page, 'sales-deal-follows-new-version')
})
test('the list has a Revised tab; finance reads the versions and has no steps', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'sales/quotations'); await page.getByRole('tab', { name: /^Revised/ }).click(); await expect(page.getByText(first, { exact: true }).first()).toBeVisible(); await shot(page, 'finance-revised-tab')
  await openQuote(page, second); await expect(page.getByTestId('quote-versions')).toBeVisible(); await expect(page.getByTestId('quote-revise')).toHaveCount(0)
})
test('phone: the versions fit the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'aisha')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'quote', id: (await read(first)).id }))}#/sales/quotations`); await page.getByTestId('quote-versions').scrollIntoViewIfNeeded(); await shot(page, 'phone-quotation-versions')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
})
