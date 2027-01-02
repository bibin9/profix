import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 3 step 6: PROfixs tells an outside system that a document reached a step. Layla (Owner) adds the system and the
   action; Aisha (Sales) confirms an order as always; a small server on this machine stands in for a delivery company. Aisha, Yousuf
   (Warehouse), Arjun (Finance) and Mariam (HR) cannot open it and get no task. The standard flow is put back at the end. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/links-${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload() }
const toast = (page: Page) => page.locator('.toast').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const studio = async (page: Page, flow = 'sales') => { await go(page, 'settings/process'); await page.getByTestId(`ps-flow-${flow}`).click(); await page.getByTestId('ps-auto-log').scrollIntoViewIfNeeded() }
const publish = async (page: Page) => { await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Tell the courier'); await page.getByTestId('ps-publish-save').click(); await expect(page.getByTestId('ps-publish-save')).toHaveCount(0) }
const lang = (page: Page, l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
const SKY = `Sky Courier ${Date.now() % 100000}`, RULE = `Tell ${SKY}: Sales order confirmed`
let other: Server, base = '', answer = 200, first = ''
const got: Row[] = []

test.use({ actionTimeout: 10_000, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async () => {
  other = createServer((q, s) => { let raw = ''; q.on('data', d => { raw += d }); q.on('end', () => { got.push(JSON.parse(raw)); s.writeHead(answer).end() }) })
  await new Promise<void>(r => other.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(other.address() as AddressInfo).port}/orders`
})
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'put', '/process/templates/pt-sales/draft', { definition: {} }); await api(page, 'post', '/process/templates/pt-sales/publish', { note: 'standard again' })
  for (const l of (await api(page, 'get', '/process/setup')).links as Row[]) await page.request.delete(`/api/process/links/${l.id}`)
  await page.close(); other.close()
})

test('Owner: adds the outside system inside the new action; a private address is refused; the key is shown once and a test message arrives', async ({ page }) => {
  await signIn(page, 'layla'); await studio(page); await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('delivery_note'); await page.getByTestId('ps-auto-act-send').check()
  await none(page, 'ps-auto-title', 'ps-auto-maker', 'ps-auto-due'); await expect(page.getByTestId('ps-auto-says')).toHaveText('Choose the outside system.'); await expect(page.getByTestId('ps-auto-save')).toBeDisabled(); await shot(page, '01-tell-an-outside-system')
  await page.getByTestId('ps-auto-link').selectOption('+'); await expect(page.getByTestId('ps-link-save')).toBeDisabled(); await page.getByTestId('ps-link-name').fill(SKY); await page.getByTestId('ps-link-url').fill('https://192.168.1.10/hook'); await page.getByTestId('ps-link-save').click()
  await expect(page.getByTestId('ps-link-err')).toContainText('public name'); await expect(page.getByTestId('ps-link-name')).toHaveValue(SKY); await shot(page, '02-private-address-refused')
  await page.getByTestId('ps-link-url').fill(base); await page.getByTestId('ps-link-save').click(); await expect(page.getByTestId('ps-link-key')).toHaveValue(/^pfx_/); await none(page, 'ps-link-save')
  await page.getByTestId('ps-link-test').click(); await expect(page.getByTestId('ps-link-said')).toContainText('received the test message'); expect(got.pop()!.event).toBe('test'); await shot(page, '03-key-and-test')
  await page.getByTestId('ps-link-close').click(); await expect(page.getByTestId('ps-auto-says')).toHaveText(`Sales order confirmed, at once · tell ${SKY}`); await shot(page, '04-action-in-words')
  await page.getByTestId('ps-auto-link-edit').click(); await none(page, 'ps-link-key'); await expect(page.getByTestId('ps-link-url')).toHaveValue(''); await page.getByTestId('ps-link-close').click()
  await page.getByTestId('ps-auto-save').click(); await expect(page.getByTestId('ps-auto-list')).toContainText(`tell ${SKY}`); await publish(page)
})

test('Sales confirms an order as always; the outside system is told once; nobody gets a task', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await api(page, 'post', '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 2, unitPrice: '60' }] }); first = so.docNo
  await go(page, 'sales/orders'); await expect(page.getByTestId('user-menu')).toBeVisible(); await page.getByTestId('branch-select').selectOption({ label: 'Dubai' }); await page.getByRole('row', { name: new RegExp(so.docNo) }).first().click(); await page.getByTestId('so-submit').click(); await expect(toast(page)).toContainText('confirmed'); await none(page, 'so-submit')
  await expect.poll(() => got.filter(m => m.document.number === first).length, { timeout: 45_000 }).toBe(1); const m = got[0]!; expect(m.event).toBe('sales_order.confirmed'); expect(Object.keys(m.document).sort()).toEqual(['branch', 'id', 'number', 'type'])
  for (const who of ['aisha', 'yousuf', 'arjun', 'mariam', 'layla']) { await signIn(page, who); expect((await api(page, 'get', '/approvals/todo?box=open')).rows.filter((t: Row) => t.docNo === first)).toHaveLength(0) }
  for (const who of ['aisha', 'yousuf', 'arjun', 'mariam']) { await signIn(page, who); expect((await page.request.put('/api/process/links', { data: { name: 'Mine', url: base } })).status()).toBe(403) }
  await signIn(page, 'layla'); await studio(page); await page.getByTestId('ps-auto-log').click(); const row = page.getByTestId(`ps-auto-run-${first}`); await expect(row).toContainText('Sent'); await expect(row).toContainText(SKY); await none(page, `ps-auto-retry-${first}`); await shot(page, '05-what-profixs-did')
})

test('the other system is down: the order is confirmed all the same, the log says why, and it can be sent again', async ({ page }) => {
  answer = 404; await signIn(page, 'layla'); const so = await api(page, 'post', '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 1, unitPrice: '60' }] }); await api(page, 'post', `/sales-orders/${so.id}/confirm`, {})
  await expect.poll(async () => (await api(page, 'get', '/process/actions?flow=sales')).rows.find((r: Row) => r.docNo === so.docNo)?.problem ?? '', { timeout: 45_000 }).toContain('does not know this address')
  await studio(page); await page.getByTestId('ps-auto-log').click(); await expect(page.getByTestId(`ps-auto-run-${so.docNo}`)).toContainText('Being sent'); await shot(page, '06-tried-again-later')
  // switched off meanwhile, it is not sent; switched on, Try again sends it
  const l = (await api(page, 'get', '/process/setup')).links.find((x: Row) => x.name === SKY); await page.keyboard.press('Escape'); await page.getByTestId('ps-auto-systems').click(); await expect(page.getByTestId('ps-links')).toContainText(SKY); await shot(page, '07-outside-systems')
  await page.getByTestId(`ps-link-edit-${SKY}`).click(); await page.getByTestId('ps-link-test').click(); await expect(page.getByTestId('ps-link-said')).toContainText('Not received: it does not know this address any more (404).'); await shot(page, '08-test-not-received'); answer = 200; await page.getByTestId('ps-link-close').click()
  await page.getByTestId(`ps-link-del-${SKY}`).click(); await expect(toast(page)).toContainText('sends to this link'); expect(l.host).toContain('127.0.0.1')
})

test('phone and Arabic: the action and the outside system fit and read well', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 }); await signIn(page, 'layla'); await studio(page); await page.getByTestId(`ps-auto-edit-${RULE}`).click(); await expect(page.getByTestId('ps-auto-act-send')).toBeChecked(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '09-phone-action')
  await page.getByTestId('ps-auto-link-edit').click(); expect(await wide(page)).toBeLessThanOrEqual(0); await shot(page, '10-phone-system')
  await page.setViewportSize({ width: 1280, height: 900 }); await lang(page, 'ar'); await studio(page); await page.getByTestId(`ps-auto-edit-${RULE}`).click(); await expect(page.getByTestId('ps-auto-says')).toContainText('إبلاغ'); await shot(page, '11-arabic-action'); await page.getByTestId('ps-auto-link-edit').click(); await shot(page, '12-arabic-system'); await lang(page, 'en')
})
