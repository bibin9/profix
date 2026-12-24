import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 3d: commission taken back on returns, on Sales Commissions. Finance switches it on; the salesperson sees their own; the switch
   leaves everything as it was while it is off. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 50
const shot = async (page: Page, name: string, full = false) => { n++; if (DIR) { if (full) await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png`, fullPage: full }) } }
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const open = async (page: Page) => { await page.goto('/#/sales/commissions'); await page.reload(); await expect(page.getByTestId('com-table')).toBeVisible() }
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 950 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
let api: APIRequestContext, aisha = '', partial: R = {}
const send = async (m: 'post' | 'put', u: string, data: object) => { const r = await api[m](`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const mine = async () => ((await (await api.get('/api/commissions')).json()) as R).lines.find((l: R) => l.userId === aisha) as R
const sale = async (k: number, qty: number) => { const c = await send('post', '/customers', { name: `Creek Villas ${T} ${k}`, city: 'Dubai', creditDays: 60 }); return { ...(await send('post', '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', salesmanId: aisha, deliver: true, lines: [{ sku: 'LED-12', qty, unitPrice: '50' }] })), customerId: c.id } as R }
const giveBack = (inv: R, qty: number) => send('post', `/sales-invoices/${inv.id}/credit-note`, { reason: 'Wrong colour', lines: [{ lineNo: 1, qty, returnQty: qty }] })

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = ((await (await api.get('/api/users')).json()) as R[]).find(u => u.name === 'Aisha Karim')!.id
  await send('put', `/commission-plans/${aisha}`, { rate: '10', target: '0', bonusRate: '10', basis: 'revenue' }); partial = await sale(1, 8); await giveBack(partial, 3)
})
test.afterAll(async () => { await send('put', '/commission-plans', { takeBack: false }) })

test('Finance switches it on: the credit note comes off the month, and its lines open the invoice', async ({ page }) => {
  await signIn(page, 'arjun'); await open(page); const row = page.getByTestId('com-table').getByRole('row', { name: /Aisha Karim/ }); await expect(page.getByTestId('com-take-back')).not.toBeChecked(); await expect(page.getByTestId('com-table')).not.toContainText('Taken back'); const was = await mine()
  await page.getByTestId('com-take-back').click(); await expect(page.getByTestId('com-take-back')).toBeChecked(); await expect(page.getByTestId('com-returns-note')).toBeVisible(); await expect(page.getByTestId('com-table')).toContainText('Taken back'); await expect(row).toContainText('150')
  const now = await mine(); expect(Number(now.returned)).toBe(150); expect(Number(was.commission) - Number(now.commission)).toBeCloseTo(15, 2)
  await page.getByTestId(`com-open-${aisha}`).click(); await expect(page.getByTestId('com-returns')).toContainText(partial.docNo); await shot(page, 'commission-taken-back', true)
  await page.getByTestId('com-returns').getByRole('row', { name: new RegExp(partial.docNo) }).click(); await expect(page.locator('.drawer').last()).toContainText(partial.docNo)
})
test('the salesperson sees their own, without the switch; Arabic', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page); await expect(page.getByTestId('com-take-back')).toHaveCount(0); await page.getByTestId(`com-open-${aisha}`).click(); await expect(page.getByTestId('com-returns')).toContainText('Creek Villas'); await expect(page.getByTestId('com-table').locator('tbody tr')).toHaveCount(1); await shot(page, 'commission-own')
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith('qanat.prefs')) ?? 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'ar' })) }); await open(page); await expect(page.getByTestId('com-table')).toContainText('المسترد')
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith('qanat.prefs'))!; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), lang: 'en' })) })
})
test('approved with what was taken back; a later return comes off the next month and the approved one stays', async ({ page }) => {
  await signIn(page, 'arjun'); await open(page); await page.getByTestId('com-approve').click(); await expect(page.getByTestId('com-status')).toContainText('COM-'); const was = await mine()
  await giveBack(partial, 2); const now = await mine(); expect(now.commission).toBe(was.commission); expect(now.returned).toBe(was.returned)
  await open(page); await page.getByTestId(`com-open-${aisha}`).click(); await expect(page.getByTestId('com-returns')).toContainText('150'); await shot(page, 'commission-approved', true)
})
