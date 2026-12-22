import { test, expect, type Page } from '@playwright/test'
import { startSmtpSink } from '../server/tests/smtp-sink'

/* Workflow Studio, step 1A (22 Dec), on the screens: Layla (Owner) sets who the managers are, makes a group, and writes a
   rule with grouped conditions; Aisha (Sales) sends, withdraws and sends again; Omar (Branch Manager, Dubai), Arjun and
   Nadia (Finance) decide; Layla reassigns; Sara (Sales, Sharjah) sees only her branch; Yousuf (Warehouse) and Mariam (HR)
   see none of it. The standard flow is put back at the end. Screenshots go to SHOTS_DIR. */

const PW = 'Profix-e2e-2026', NEW_PW = 'Quiet harbour lantern 41' // the three users made here
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(['omar', 'nadia', 'sara'].includes(who) ? NEW_PW : PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publish = async (page: Page, definition: object) => { await call(page, '/process/templates/pt-sales/draft', { definition }, 'put'); await call(page, '/process/templates/pt-sales/publish', { note: 'browser test' }) }
const toast = (page: Page) => page.locator('.toast').last()
interface Doc { id: string; docNo: string; approval?: { status: string; message: string }; actions: string[] }
const order = (page: Page, qty = 150, wh = 'WH-DXB-MAIN') => call<Doc>(page, '/sales-orders', { customerId: CUST, wh, lines: [{ sku: 'LED-18', qty }] })
const openOrder = async (page: Page, no: string) => { await page.goto('/#/reports/approvals'); await page.getByTestId('pa-tab-sent').click(); await page.getByTestId(`pa-open-${no}`).click(); await expect(page.getByTestId('proc-box')).toBeVisible() }
const inbox = async (page: Page, tab = 'mine') => { await page.goto('/#/reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId(`pa-tab-${tab}`).click() }
let CUST = '', A = '', B = ''

test.describe.configure({ mode: 'serial' })

test('Approvers: the Owner sets the branch manager, departments, reporting managers and a head in one side panel; other roles cannot', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['nadia', 'Nadia Aziz', 'finance', 'all'], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']]] as const) {
    await call(page, '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
  }
  CUST = (await call<{ id: string }>(page, '/customers', { name: `Creek Towers ${Date.now() % 100000}` })).id
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-approvers').click()
  await expect(page.getByTestId('ps-people-save')).toBeDisabled()
  await page.getByTestId('ps-bm-DXB').selectOption({ label: 'Omar Farouk' })
  await page.getByTestId('ps-dept-Aisha Karim').fill('Sales')
  await page.getByTestId('ps-mgr-Aisha Karim').selectOption({ label: 'Arjun Menon' })
  await page.getByTestId('ps-head-Sales').selectOption({ label: 'Nadia Aziz' })
  await shot(page, '01-owner-approvers-panel')
  await page.getByTestId('ps-people-save').click()
  await expect(toast(page)).toContainText('Approvers saved')
  await expect(page.getByTestId('ps-people-save')).toBeDisabled()
  await page.reload(); await page.getByTestId('ps-approvers').click()
  await expect(page.getByTestId('ps-dept-Aisha Karim')).toHaveValue('Sales')
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    await page.goto('/#/settings/process')
    await expect(page.getByTestId('ps-approvers')).toHaveCount(0)
    expect((await page.request.put('/api/process/people', { data: { branches: [] } })).status()).toBe(403)
  }
})

test('a rule with grouped conditions, a position, and at least 2 of a new group made without leaving the rule; the test panel names the people', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-open-sales_order').click()
  await page.getByTestId('ps-rule-new').click()
  await page.getByTestId('ps-rule-name').fill('Big or special orders')
  await page.getByTestId('ps-when-start').click()
  await expect(page.getByTestId('ps-rule-problems')).toContainText('Enter the number')
  await page.getByTestId('ps-when-op-0-0').selectOption('gt'); await page.getByTestId('ps-when-value-0-0').fill('50000')
  await page.getByTestId('ps-when-group-0').click()
  await page.getByTestId('ps-when-value-0-1-0').fill('5000')
  await page.getByTestId('ps-when-add-0-1').click()
  await page.getByTestId('ps-when-field-0-1-1').selectOption('newParty')
  await shot(page, '02-owner-rule-grouped-conditions')
  await page.getByTestId('ps-level-pos-1-branch_manager').check()
  await page.getByTestId('ps-level-add').click()
  await page.getByTestId('ps-level-need-2').selectOption('min')
  await expect(page.getByTestId('ps-rule-problems')).toContainText('say how many people')
  await page.getByTestId('ps-level-min-2').fill('2')
  await page.getByTestId('ps-level-group-new-2').click()
  for (const n of ['Arjun Menon', 'Nadia Aziz', 'Omar Farouk']) await page.getByTestId(`ps-group-user-${n}`).check()
  await page.getByTestId('ps-group-name').fill('Big deals committee')
  await shot(page, '03-owner-new-group-popup-over-rule')
  await page.getByTestId('ps-group-save').click()
  // back on the rule: nothing typed is lost and the new group is ticked
  await expect(page.getByTestId('ps-level-group-2-Big deals committee')).toBeChecked()
  await expect(page.getByTestId('ps-rule-name')).toHaveValue('Big or special orders')
  await page.getByTestId('ps-rule-separate').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('ps-rule-separate')).toBeChecked()
  await shot(page, '04-owner-rule-position-and-at-least-2')
  await page.getByTestId('ps-rule-save').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('new customer or supplier')
  await expect(page.getByTestId('ps-rule-list')).toContainText('at least 2 of Big deals committee')
  await shot(page, '05-owner-rule-in-words')
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-test').click()
  await page.getByTestId('ps-t-amount').fill('9000')
  await page.getByTestId('ps-t-branch').selectOption({ label: 'Dubai' })
  await page.getByTestId('ps-t-maker').selectOption({ label: 'Aisha Karim' })
  await page.getByTestId('ps-t-new').check()
  await page.getByTestId('ps-t-run').click()
  await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('Branch manager (Omar Farouk)')
  await page.getByTestId('ps-t-gate-sales_order').scrollIntoViewIfNeeded()
  await shot(page, '06-owner-test-panel-names-people')
  await page.getByTestId('ps-t-new').uncheck(); await page.getByTestId('ps-t-run').click()
  await expect(page.getByTestId('ps-t-gate-sales_order')).toContainText('No approval needed')
  await page.getByTestId('ps-panel-close').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Big or special orders'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByTestId('ps-state')).toContainText('is live')
})

test('Sales sends an order, withdraws it and sends it again; the buttons follow the step; a small order and another branch are not affected', async ({ page }) => {
  await signIn(page, 'aisha')
  const small = await order(page, 5); expect(small.approval).toBeUndefined(); expect(small.actions).toContain('confirm')
  const o = await order(page); A = o.docNo; expect(o.approval?.status).toBe('required')
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  await openOrder(page, A)
  await expect(page.getByTestId('proc-message')).toContainText('Branch manager (Omar Farouk)')
  for (const id of ['proc-approve', 'proc-submit', 'proc-reject']) await expect(page.getByTestId(id)).toHaveCount(0)
  await shot(page, '07-sales-order-waiting-with-withdraw')
  await page.getByTestId('proc-withdraw').click()
  await expect(toast(page)).toContainText('no longer waiting')
  await expect(page.getByTestId('proc-withdraw')).toHaveCount(0); await expect(page.getByTestId('proc-submit')).toBeVisible()
  await shot(page, '08-sales-order-after-withdraw')
  await page.getByTestId('proc-submit').click()
  await expect(page.getByTestId('proc-withdraw')).toBeVisible()
  await inbox(page, 'sent')
  await expect(page.getByTestId(`pa-withdraw-${A}`)).toHaveCount(1); await expect(page.getByTestId(`pa-reassign-${A}`)).toHaveCount(0)
  await shot(page, '09-sales-sent-by-me')
})

test('the Branch Manager approves, then two of the committee, a different person at each level; the order can then be confirmed', async ({ page }) => {
  // the three new users choose their own password at the first sign-in; the test does it through the API
  for (const u of ['omar', 'nadia', 'sara']) {
    await page.context().clearCookies()
    await call(page, '/auth/login', { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' })
    await call(page, '/auth/change-password', { current: 'Profix-start-2026', next: NEW_PW })
  }
  await signIn(page, 'omar'); await inbox(page)
  // every button is inside the list, none cut off at its edge
  await expect(page.getByTestId(`pa-reject-${A}`)).toBeVisible()
  expect(await page.getByTestId(`pa-reject-${A}`).evaluate(e => e.closest('.table-card')!.getBoundingClientRect().right - e.getBoundingClientRect().right)).toBeGreaterThanOrEqual(0)
  await shot(page, '10-branch-manager-inbox')
  await page.getByTestId(`pa-approve-${A}`).click()
  await expect(toast(page)).toContainText('next level')
  await expect(page.getByTestId(`pa-row-${A}`)).toHaveCount(0) // he is in the committee too, but has decided level 1
  await signIn(page, 'arjun'); await inbox(page)
  await page.getByTestId(`pa-approve-${A}`).click()
  await expect(page.getByTestId(`pa-row-${A}`)).toHaveCount(0)
  await signIn(page, 'aisha'); await openOrder(page, A)
  await expect(page.getByTestId('proc-message')).toContainText('1 approved so far')
  await shot(page, '11-sales-one-of-two-approved')
  await signIn(page, 'nadia'); await inbox(page)
  await page.getByTestId(`pa-approve-${A}`).click()
  await expect(toast(page)).toContainText('approved')
  await signIn(page, 'aisha'); await openOrder(page, A)
  await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'approved'); await expect(page.getByTestId('proc-withdraw')).toHaveCount(0)
  await shot(page, '12-sales-order-approved')
  // nothing of it for the Warehouse and HR, or for Sales of another branch
  for (const who of ['yousuf', 'mariam', 'sara']) {
    await signIn(page, who)
    const r = await page.request.get('/api/approvals?scope=all')
    if (r.ok()) expect((await r.json() as { docNo: string }[]).some(x => x.docNo === A)).toBe(false)
  }
})

test('the Owner reassigns a waiting approval with a reason; only the new person has the buttons', async ({ page }) => {
  await signIn(page, 'aisha')
  const o = await order(page); B = o.docNo; await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  await signIn(page, 'layla'); await inbox(page, 'all')
  await page.getByTestId(`pa-reassign-${B}`).click()
  await expect(page.getByTestId('pa-reassign-save')).toBeDisabled()
  await expect(page.getByTestId('pa-reassign-to')).not.toContainText('Aisha Karim')
  await page.getByTestId('pa-reassign-to').selectOption({ label: 'Nadia Aziz' }); await page.getByTestId('pa-reassign-why').fill('Omar is on leave')
  await shot(page, '13-owner-reassign-popup')
  await page.getByTestId('pa-reassign-save').click()
  await expect(page.getByTestId(`pa-row-${B}`)).toContainText('for Nadia Aziz')
  await shot(page, '14-owner-all-after-reassign')
  await signIn(page, 'omar'); await inbox(page); await expect(page.getByTestId(`pa-approve-${B}`)).toHaveCount(0)
  await signIn(page, 'nadia'); await inbox(page); await expect(page.getByTestId(`pa-approve-${B}`)).toBeVisible()
  await shot(page, '15-finance-reassigned-to-me')
  await page.getByTestId(`pa-approve-${B}`).click(); await expect(toast(page)).toContainText('next level')
})

test('approval emails: the screen says when sending is off; once on, the approver gets one, and the list shows it as sent', async ({ page }) => {
  const sink = await startSmtpSink(4198)
  try {
    await signIn(page, 'layla')
    await publish(page, { approvals: [{ id: 'm', name: 'Every order', gate: 'sales_order.confirm', conditions: {}, levels: [{ name: '', need: 'any', roles: [], users: [], positions: ['branch_manager'] }] }], notifications: [{ event: 'approval.requested', approvers: true, channels: ['inapp', 'email'] }] })
    await page.goto('/#/settings/process'); await page.reload()
    await expect(page.getByTestId('ps-email-note')).toContainText('sending is off')
    await call(page, '/settings/mail', { enabled: true, host: '127.0.0.1', port: 4198, secure: false, username: 'x@marwacoast.example', password: 'right-pass', fromName: 'Marwa Coast', fromEmail: 'x@marwacoast.example', replyTo: '', bcc: '' }, 'put')
    await signIn(page, 'aisha')
    const o = await order(page, 1); await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
    await expect.poll(() => sink.mails.length, { timeout: 45_000 }).toBe(1)
    expect(sink.mails[0]!.to).toEqual(['omar@marwacoast.example']); expect(sink.mails[0]!.data).toContain(o.docNo)
    await signIn(page, 'layla'); await page.goto('/#/settings/process')
    await expect(page.getByTestId('ps-email-note')).toContainText('sent from your company')
    await page.getByTestId('ps-outbox').click()
    await expect(page.getByTestId('ps-outbox-table')).toContainText('Sent')
    await shot(page, '16-owner-emails-sent')
    // Abu Dhabi has no manager: it waits for the Owner, who has every button on the row
    await signIn(page, 'aisha')
    const auh = await order(page, 1, 'WH-AUH-MUS')
    await call(page, '/approvals', { docType: 'sales_order', docId: auh.id })
    await signIn(page, 'layla'); await inbox(page)
    await expect(page.getByTestId(`pa-reassign-${auh.docNo}`)).toBeVisible()
    expect(await page.getByTestId(`pa-reassign-${auh.docNo}`).evaluate(e => e.closest('.table-card')!.getBoundingClientRect().right - e.getBoundingClientRect().right)).toBeGreaterThanOrEqual(0)
    await shot(page, '19-owner-every-button-on-the-row')
  } finally { await sink.close() }
})

test('on a phone the new panels fit; then the standard flow is back and orders behave as before', async ({ page }) => {
  await signIn(page, 'layla')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/settings/process')
  await page.getByTestId('ps-approvers').click()
  await expect(page.getByTestId('ps-approvers-panel')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392)
  await shot(page, '17-phone-approvers')
  await page.getByTestId('ps-panel-close').click()
  await page.getByTestId('ps-open-sales_order').click(); await page.getByTestId('ps-rule-new').click(); await page.getByTestId('ps-when-start').click(); await page.getByTestId('ps-when-group-0').click()
  await page.getByTestId('ps-when-0-1').scrollIntoViewIfNeeded()
  expect(await page.getByTestId('ps-rule-pop').evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  await shot(page, '18-phone-grouped-conditions')
  await publish(page, {})
  await call(page, '/settings/mail', { enabled: false, host: '127.0.0.1', port: 4198, secure: false, username: 'x@marwacoast.example', fromName: 'Marwa Coast', fromEmail: 'x@marwacoast.example', replyTo: '', bcc: '' }, 'put')
  const setup = await (await page.request.get('/api/process/setup')).json() as { branches: { id: string }[]; users: { id: string; department: string }[] }
  await call(page, '/process/people', { branches: setup.branches.map(b => ({ id: b.id, managerId: null })), heads: [{ department: 'Sales', userId: null }], users: setup.users.map(u => ({ id: u.id, department: u.department, managerId: null })) }, 'put')
  const o = await order(page); expect(o.approval).toBeUndefined(); expect(o.actions).toContain('confirm')
})
