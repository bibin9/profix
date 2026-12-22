import { test, expect, type Page } from '@playwright/test'

/* Workflow Studio (22 Dec): Move up and Move down for approval rules and approval levels. The first rule that fits is
   the one used, so moving a rule changes who approves; moving a level changes who approves first. Orders already waiting
   keep the order they were sent under. The standard flow is put back at the end. Screenshots go to SHOTS_DIR. */

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publish = async (page: Page, definition: object) => { await page.request.get('/api/process/setup'); await call(page, '/process/templates/pt-sales/draft', { definition }, 'put'); await call(page, '/process/templates/pt-sales/publish', { note: 'browser test' }) }
interface Doc { id: string; docNo: string; approval?: { status: string; message: string }; actions: string[] }
const order = (page: Page) => call<Doc>(page, '/sales-orders', { customerId: CUST, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 20 }] })
const waitingFor = async (page: Page, id: string) => ((await (await page.request.get(`/api/sales-orders/${id}`)).json()) as Doc).approval?.message ?? ''
const level = (role: string) => ({ name: '', need: 'any', roles: [role], users: [] })
const rule = (id: string, name: string, gate: string, ...roles: string[]) => ({ id, name, gate, active: true, conditions: {}, separate: true, levels: roles.map(level) })
const names = (page: Page) => page.getByTestId('ps-rule-list').locator(':scope > li b').allTextContents()
let CUST = '', first = ''

test.describe.configure({ mode: 'serial' })

test('rules move up and down; only possible moves are shown; the rule on top decides after publishing', async ({ page }) => {
  await signIn(page, 'layla')
  CUST = (await call<{ id: string }>(page, '/customers', { name: `Palm Order ${Date.now() % 100000}` })).id
  // a quotation rule sits between the order rules: it must keep its own place
  await publish(page, { approvals: [rule('r1', 'Finance check', 'sales_order.confirm', 'finance', 'owner'), rule('rq', 'Quote check', 'quotation.convert', 'owner'), rule('r2', 'Owner check', 'sales_order.confirm', 'owner'), rule('r3', 'Branch check', 'sales_order.confirm', 'branch_manager')] })
  await signIn(page, 'aisha')
  const o = await order(page); first = o.id
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  expect(await waitingFor(page, o.id)).toMatch(/Finance/)

  await signIn(page, 'layla')
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-open-sales_order').click()
  await expect(page.getByTestId('ps-rule-Finance check-up')).toHaveCount(0)
  await expect(page.getByTestId('ps-rule-Finance check-down')).toBeVisible()
  await expect(page.getByTestId('ps-rule-Branch check-down')).toHaveCount(0)
  await shot(page, 'order-01-rules-before')
  await page.getByTestId('ps-rule-Owner check-up').click()
  expect(await names(page)).toEqual(['Owner check', 'Finance check', 'Branch check'])
  await page.getByTestId('ps-rule-Finance check-down').click()
  expect(await names(page)).toEqual(['Owner check', 'Branch check', 'Finance check'])
  await expect(page.getByTestId('ps-rule-Finance check-down')).toHaveCount(0)
  await shot(page, 'order-02-rules-after')
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Owner first'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByText('“Owner first”')).toBeVisible() // published, not only sent

  await signIn(page, 'aisha')
  const n = await order(page)
  await call(page, '/approvals', { docType: 'sales_order', docId: n.id })
  expect(await waitingFor(page, n.id)).toMatch(/Owner/); expect(await waitingFor(page, n.id)).not.toMatch(/Finance/)
  // the order sent before the change still waits for Finance
  expect(await waitingFor(page, first)).toMatch(/Finance/)
})

test('levels move up and down with their approvers; the new first level is asked first', async ({ page }) => {
  await signIn(page, 'layla')
  await publish(page, { approvals: [rule('r1', 'Two steps', 'sales_order.confirm', 'finance', 'owner')] })
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-open-sales_order').click()
  await expect(page.getByTestId('ps-rule-Two steps-up')).toHaveCount(0); await expect(page.getByTestId('ps-rule-Two steps-down')).toHaveCount(0)
  await page.getByTestId('ps-rule-edit-Two steps').click()
  await expect(page.getByTestId('ps-level-1-up')).toHaveCount(0); await expect(page.getByTestId('ps-level-2-down')).toHaveCount(0)
  await page.getByTestId('ps-level-1-down').scrollIntoViewIfNeeded()
  await shot(page, 'order-03-levels-before')
  await page.getByTestId('ps-level-2-up').click()
  await page.getByTestId('ps-level-1').scrollIntoViewIfNeeded()
  await shot(page, 'order-04-levels-after')
  await page.getByTestId('ps-rule-save').click()
  const words = await page.getByTestId('ps-rule-list').locator('ol > li').allTextContents()
  expect(words[0]).toMatch(/Owner/); expect(words[1]).toMatch(/Finance/)
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Owner, then Finance'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByText('“Owner, then Finance”')).toBeVisible() // published, not only sent
  await signIn(page, 'aisha')
  const o = await order(page)
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  expect(await waitingFor(page, o.id)).toMatch(/Owner.*level 1 of 2/)
})

test('on a phone the move buttons fit; then the standard flow is back', async ({ page }) => {
  await signIn(page, 'layla')
  await page.setViewportSize({ width: 390, height: 844 })
  await publish(page, { approvals: [rule('r1', 'Finance check for large orders', 'sales_order.confirm', 'finance', 'owner'), rule('r2', 'Owner check', 'sales_order.confirm', 'owner')] })
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-open-sales_order').click()
  await expect(page.getByTestId('ps-rule-Owner check-up')).toBeVisible()
  expect(await page.getByTestId('ps-step-panel').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'order-05-phone-rules')
  await page.getByTestId('ps-rule-edit-Finance check for large orders').click()
  await page.getByTestId('ps-level-1-down').scrollIntoViewIfNeeded()
  expect(await page.getByTestId('ps-rule-pop').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, 'order-06-phone-levels')
  await publish(page, {})
  expect((await order(page)).approval).toBeUndefined()
})
