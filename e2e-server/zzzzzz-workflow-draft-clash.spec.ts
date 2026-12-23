import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Two administrators on one Workflow Studio draft (Codex test report 23 Dec, VER-11). The second save is stopped with what the other
   changed, and both sets of changes can be kept. Two browsers, side by side. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Row { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, email: string, pw: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email, password: pw } })).status()).toBe(200) }
const open = async (page: Page) => { await page.setViewportSize({ width: 1280, height: 1000 }); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('ps-state')).toBeVisible({ timeout: 20_000 }) }
const draft = async (page: Page) => ((await api(page, 'get', '/process/setup')).templates as Row[]).find(t => t.id === 'pt-sales')!.draft?.definition ?? null
const HUDA = 'huda.wf@marwacoast.example'
/** Two signed-in administrators with the sales setup open, and nothing in the draft. */
const two = async (page: Page) => {
  await signIn(page, 'layla@marwacoast.example', PW); await api(page, 'get', '/process/setup'); await api(page, 'put', '/process/templates/pt-sales/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-sales/publish', { note: 'test setup' })
  const b = page.context().browser()!, ctx = await b.newContext({ baseURL: test.info().project.use.baseURL }), other = await ctx.newPage()
  if ((await other.request.post('/api/auth/login', { data: { email: HUDA, password: OWN_PW } })).status() !== 200) {
    await api(page, 'post', '/users', { email: HUDA, name: 'Huda Nasser', roleId: 'owner', branches: 'all', password: 'Profix-start-2026' })
    await signIn(other, HUDA, 'Profix-start-2026'); await api(other, 'post', '/auth/change-password', { current: 'Profix-start-2026', next: OWN_PW }); await signIn(other, HUDA, OWN_PW)
  }
  await open(page); await open(other)
  return { other, done: () => ctx.close() }
}
test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await signIn(page, 'layla@marwacoast.example', PW); await api(page, 'put', '/process/templates/pt-sales/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-sales/publish', { note: 'put back' }); await page.close() })

test('part delivery and part invoicing changed by two people: the second save is stopped, Keep both keeps both, and nothing is lost', async ({ page }) => {
  const { other, done } = await two(page)
  await page.getByTestId('ps-rule-partialDelivery').selectOption('no'); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await other.getByTestId('ps-rule-partialInvoice').selectOption('no'); await other.getByTestId('ps-save').click()
  await expect(other.getByTestId('ps-clash')).toContainText('Layla Haddad changed this setup while you were working'); await expect(other.getByTestId('ps-clash').getByTestId('ps-cmp-count')).toHaveText('1 difference'); await expect(other.getByTestId('ps-clash-both')).toHaveCount(0); await shot(other, 'clash-01-the-second-save-is-stopped')
  expect(await draft(page)).toEqual({ rules: { partialDelivery: false } })
  // not now: the changes stay on the screen, and saving asks again
  await other.getByTestId('ps-clash-later').click(); await expect(other.getByTestId('ps-rule-partialInvoice')).toHaveValue('no'); await other.getByTestId('ps-save').click(); await expect(other.getByTestId('ps-clash')).toBeVisible()
  await other.getByTestId('ps-clash-keep').click(); await expect(other.getByTestId('ps-rule-partialInvoice')).toHaveValue('no'); await expect(other.getByTestId('ps-rule-partialDelivery')).toHaveValue('no'); await shot(other, 'clash-02-both-on-the-screen')
  await other.getByTestId('ps-save').click(); await expect(other.getByTestId('ps-save')).toHaveCount(0); expect(await draft(page)).toEqual({ rules: { partialDelivery: false, partialInvoice: false } })
  await done()
})

test('the same setting changed by both is said; Use theirs drops mine; publishing an old screen is stopped; phone and Arabic', async ({ page }) => {
  const { other, done } = await two(page)
  await page.getByTestId('ps-rule-creditLimit').selectOption('off'); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await other.getByTestId('ps-rule-creditLimit').selectOption('approval'); await other.getByTestId('ps-publish').click(); await other.getByTestId('ps-publish-note').fill('Mine'); await other.getByTestId('ps-publish-save').click()
  await expect(other.getByTestId('ps-clash-both')).toContainText('in one place'); await shot(other, 'clash-03-both-changed-the-same-thing')
  await other.setViewportSize({ width: 360, height: 900 }); await expect.poll(() => other.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'the phone layout settles with nothing past the edge').toBeLessThanOrEqual(0); for (const id of ['keep', 'theirs', 'later']) { const b = (await other.getByTestId(`ps-clash-${id}`).boundingBox())!; expect(b.x, id).toBeGreaterThanOrEqual(0); expect(b.x + b.width, id).toBeLessThanOrEqual(360) } await shot(other, 'clash-04-phone'); await other.setViewportSize({ width: 1280, height: 1000 })
  await other.getByTestId('ps-clash-theirs').click(); await expect(other.getByTestId('ps-rule-creditLimit')).toHaveValue('off'); await expect(other.getByTestId('ps-save')).toHaveCount(0); expect(await draft(page)).toEqual({ rules: { creditLimit: 'off' } })
  // nothing of my own on the screen: the draft moved on, so an old Publish or Discard is stopped and the latest is shown
  await page.getByTestId('ps-rule-partialDelivery').selectOption('no'); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await other.getByTestId('ps-publish').click(); await other.getByTestId('ps-publish-note').fill('Old screen'); await other.getByTestId('ps-publish-save').click(); await expect(other.locator('.toast').last()).toContainText('The latest is on the screen now'); await expect(other.getByTestId('ps-rule-partialDelivery')).toHaveValue('no'); expect(await draft(page)).not.toBeNull(); await shot(other, 'clash-05-an-old-publish-is-stopped')
  await other.getByTestId('ps-publish').click(); await other.getByTestId('ps-publish-note').fill('Seen and published'); await other.getByTestId('ps-publish-save').click(); await expect(other.getByTestId('ps-live-note')).toContainText('Seen and published')
  await other.goto('/'); await other.getByTestId('lang-toggle').click(); await open(other); await open(page)
  await page.getByTestId('ps-rule-partialReceipt').or(page.getByTestId('ps-rule-partialInvoice')).first().selectOption('no'); await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await other.getByTestId('ps-rule-creditLimit').selectOption('block'); await other.getByTestId('ps-save').click(); await expect(other.getByTestId('ps-clash')).toContainText('احتفظ بالاثنين'); await shot(other, 'clash-06-arabic')
  await done()
})
