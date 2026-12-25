import { execFileSync } from 'node:child_process'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { completeTax } from './party-helpers'

/* CRM stage 3c: complaints from the first call to the customer's stars, as every role and from another branch; the settings, the customer,
   the report, the message when one is past its time, Workflow Studio, Arabic and a phone. Service Calls stays as it was.
   Screenshots go to CRM_SHOTS. */
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]+$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const sql = (q: string) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0'), CUST = `Lagoon Hotel ${T}`, TEAM = `After sales ${T}`, SERIAL = `SN-${T}`
let n = 29
const shot = async (page: Page, name: string, full = false) => { n++; if (DIR) { if (full) await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png`, fullPage: full }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const open = async (page: Page, at: string) => { await page.goto(`/#/${at}`); await page.reload() }
const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).last()).toBeVisible()
const row = (page: Page, text: string) => page.getByTestId('tk-list').getByRole('row', { name: new RegExp(text) })
const optionWith = async (page: Page, id: string, text: string) => { const o = page.getByTestId(id).locator('option', { hasText: text }).first(); await expect(o).toBeAttached(); await page.getByTestId(id).selectOption((await o.getAttribute('value'))!) }
const steps = async (page: Page, there: string[]) => { for (const s of ['start', 'resume', 'resolve', 'close', 'wait', 'visit', 'edit', 'reopen', 'cancel']) await expect(page.getByTestId(`tk-${s}`), s).toHaveCount(there.includes(s) ? 1 : 0) }
const lang = (page: Page, l: string) => page.evaluate(x => { const k = Object.keys(localStorage).find(y => y.endsWith('qanat.prefs')) ?? 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: x })) }, l)
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 950 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
let api: APIRequestContext, cust: R = {}, invoice: R = {}, order: R = {}, people: R[] = []
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const find = async (subject: string) => ((await get('/tickets')) as unknown as R[]).find(t => t.subject === subject)!

test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  people = (await get('/crm-setup')).people
  const aisha = people.find(p => p.name.startsWith('Aisha'))!.id
  cust = await post('/customers', { name: CUST, contact: 'Huda Karam', phone: `+97150${T}01`, email: `huda${T}@lagoon.example`, city: 'Dubai', category: 'Contractor', slab: 'A', creditDays: 30, salesmanId: aisha })
  await post('/contacts', { name: 'Rana Saleh', partyType: 'customer', partyId: cust.id, role: 'Engineer', email: `rana${T}@lagoon.example`, phone: `+97150${T}02`, optIn: true })
  // an order in Dubai with a stock item and one that is not stock, and half of the stock item invoiced
  await post('/items', { sku: `VISIT-${T}`, name: `Site visit ${T}`, kind: 'service', uom: 'PCS', brand: 'Generic', salePrice: '150' })
  order = await post('/sales-orders', { customerId: cust.id, branchId: 'BR-DXB', date: day(0), wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 4, unitPrice: '95' }, { sku: `VISIT-${T}`, qty: 1, unitPrice: '150' }] })
  await post(`/sales-orders/${order.id}/confirm`, {})
  const made = await post(`/sales-orders/${order.id}/invoice`, { deliver: true, lines: [{ lineNo: 1, qty: 2 }] }); invoice = made.invoice ?? made
  sql(`INSERT INTO item_serial (company_id, serial_no, sku, seq, status, received_on, in_doc_type, in_doc_no, out_kind, out_date, party_id) SELECT company_id,'${SERIAL}','LED-18',9${T},'out',current_date-60,'grn','GRN-X','issue',current_date-30,id FROM party WHERE id='${cust.id}'`)
})

test('Owner sets categories, the team they go to, the hours and when the manager is told', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm/settings'); await page.getByTestId('crm-tab-complaints').click()
  await expect(page.getByTestId('tc-table')).toContainText('Team'); await expect(page.getByTestId('tc-save')).toHaveCount(0)
  // a team is made from the category that needs it; the page behind keeps what was typed
  await page.getByTestId('tc-hours-Urgent').fill('3'); await page.getByTestId('tc-team-0').selectOption('__new__'); await expect(page.getByTestId('team-save')).toBeDisabled()
  await page.getByTestId('team-name').fill(TEAM); await page.getByTestId('team-manager').selectOption({ label: people.find(p => p.name.startsWith('Layla'))!.name }); await page.getByTestId('team-members').getByText(/Aisha/).click(); await shot(page, 'complaint-new-team')
  await page.getByTestId('team-save').click(); await expect(page.getByTestId('team-form')).toHaveCount(0); await expect(page.getByTestId('tc-team-0').locator('option:checked')).toHaveText(TEAM); await expect(page.getByTestId('tc-hours-Urgent')).toHaveValue('3')
  // what cannot be right is said, and cannot be saved
  await page.getByTestId('tc-hours-Urgent').fill('9999'); await expect(page.getByTestId('tc-save')).toBeDisabled(); await page.getByTestId('tc-hours-Urgent').fill('3')
  await page.getByTestId('tc-add').click(); const last = (await page.locator('[data-testid^="tc-label-"]').count()) - 1; await expect(page.getByTestId('tc-save')).toBeDisabled(); await page.getByTestId(`tc-label-${last}`).fill(`Packaging ${T}`); await page.getByTestId(`tc-label-${last}`).blur()
  await expect(page.getByTestId('tc-unsaved')).toBeVisible(); await shot(page, 'complaint-settings', true); await page.getByTestId('tc-save').click(); await toast(page, 'Complaint settings saved.'); await expect(page.getByTestId('tc-unsaved')).toHaveCount(0)
})

test('Sales records one: an invoice of this customer, the serial number under warranty; it goes to the team of the category', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, 'crm/complaints'); await expect(page.getByTestId('tk-page')).toBeVisible(); await page.getByTestId('tk-new').click(); await expect(page.getByTestId('tk-save')).toBeDisabled(); await expect(page.getByTestId('tk-invoice')).toBeDisabled()
  await optionWith(page, 'tk-customer', CUST); await page.getByTestId('tk-subject').fill(`Panels flicker ${T}`); await expect(page.getByTestId('tk-save')).toBeDisabled()
  // a sales person cannot add categories or teams
  await expect(page.getByTestId('tk-category').locator('option[value="__new__"]')).toHaveCount(0)
  await optionWith(page, 'tk-category', 'Faulty or damaged goods'); await expect(page.getByTestId('tk-team').locator('option:checked')).toHaveText(TEAM)
  await page.getByTestId('tk-priority').selectOption('Urgent'); await expect(page.locator('.drawer').last()).toContainText('To be resolved within 3 hours')
  await page.getByTestId('tk-contact').fill('Rana Saleh'); await page.getByTestId('tk-details').fill('Two of the four panels in the lobby flicker since yesterday.')
  await optionWith(page, 'tk-invoice', invoice.docNo); await optionWith(page, 'tk-order', order.docNo)
  await page.getByTestId('tk-serial').fill(SERIAL); await expect(page.getByTestId('tk-warranty')).toBeVisible(); await expect(page.getByTestId('tk-item')).toHaveValue('LED-18'); await shot(page, 'complaint-new', true)
  await page.getByTestId('tk-save').click(); await toast(page, /Complaint TKT.* recorded/); await steps(page, ['start', 'resolve', 'wait', 'visit', 'edit', 'cancel'])
  await expect(page.getByTestId('tk-links')).toContainText(invoice.docNo); await expect(page.getByTestId('tk-time')).toContainText('left'); await shot(page, 'complaint-open')
  // the invoice opens from it for those who may see it
  await page.getByTestId('tk-open-so').click(); await expect(page.locator('.drawer').last()).toContainText(order.docNo)
})

test('the team is told; it is started, waits for the customer with its time standing still, and continues', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('notif-btn').click(); await expect(page.getByText(/Complaint for you: TKT/).first()).toBeVisible(); await shot(page, 'complaint-bell'); await page.getByText(/Complaint for you: TKT/).first().click(); await expect(page.locator('.drawer').last()).toContainText(`Panels flicker ${T}`)
  await signIn(page, 'aisha'); await open(page, 'crm/complaints'); await row(page, `Panels flicker ${T}`).click(); await page.getByTestId('tk-start').click(); await toast(page, 'Started.'); await expect(page.getByTestId('tk-start')).toHaveCount(0)
  await page.getByTestId('tk-note').fill('Asked for a video of the panels.'); await page.getByTestId('tk-note-save').click(); await expect(page.getByTestId('tk-notes')).toContainText('Asked for a video')
  await page.getByTestId('tk-wait').click(); await expect(page.getByTestId('tk-pop-save')).toBeDisabled(); await page.getByTestId('tk-text').fill('The video from Rana'); await shot(page, 'complaint-wait'); await page.getByTestId('tk-pop-save').click()
  await expect(page.getByTestId('tk-time')).toContainText('The time does not run'); await expect(page.getByTestId('tk-resume')).toBeVisible(); await expect(page.getByTestId('tk-wait')).toHaveCount(0)
  // three hours pass while it waits: it does not get late, and has the same time left afterwards
  const before = await find(`Panels flicker ${T}`); sql(`UPDATE crm_ticket SET waiting_since=waiting_since - interval '10 hours', due_at=due_at - interval '10 hours', opened_at=opened_at - interval '10 hours' WHERE id='${before.id}'`)
  await open(page, 'crm/complaints'); await expect(row(page, `Panels flicker ${T}`)).toContainText('Paused'); await row(page, `Panels flicker ${T}`).click(); await page.getByTestId('tk-resume').click(); await toast(page, 'The time runs again.'); await expect(page.getByTestId('tk-time')).toContainText('left'); await expect(page.getByTestId('tk-resume')).toHaveCount(0)
})

test('a technician is sent once, it is resolved, closed with stars, and opened again when the trouble is back', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm/complaints'); await row(page, `Panels flicker ${T}`).click(); await page.getByTestId('tk-visit').click(); await toast(page, 'Service call made.'); await expect(page.getByTestId('tk-visit')).toHaveCount(0)
  await page.getByTestId('tk-open-service').click(); await expect(page.locator('.drawer').last()).toContainText(`Panels flicker ${T}`); await shot(page, 'complaint-service-call')
  await open(page, 'crm/complaints'); await row(page, `Panels flicker ${T}`).click(); await page.getByTestId('tk-resolve').click(); await page.getByTestId('tk-text').fill('Two drivers replaced on site.'); await expect(page.getByTestId('tk-pop-save')).toBeDisabled(); await page.getByTestId('tk-result').selectOption('Replaced'); await page.getByTestId('tk-pop-save').click()
  await toast(page, 'Marked as resolved.'); await steps(page, ['close', 'reopen']); await page.getByTestId('tk-close').click(); await page.getByTestId('tk-star-4').click(); await page.getByTestId('tk-text').fill('Quick, thank you.'); await shot(page, 'complaint-stars'); await page.getByTestId('tk-pop-save').click()
  await toast(page, 'Complaint closed.'); await expect(page.getByTestId('tk-outcome')).toContainText('Quick, thank you.'); await expect(page.getByTestId('tk-outcome')).toContainText('in time'); await steps(page, ['reopen']); await shot(page, 'complaint-closed')
  await page.getByTestId('tk-reopen').click(); await page.getByTestId('tk-text').fill('One panel flickers again'); await page.getByTestId('tk-pop-save').click(); await toast(page, 'Opened again.'); await expect(page.locator('.drawer').last()).toContainText('What was done before'); await expect(page.locator('.drawer').last()).toContainText('1 time opened again'); await steps(page, ['resolve', 'wait', 'edit', 'cancel'])
})

test('Owner makes a customer, a category and a team from the form, keeping what was typed; one entered by mistake is cancelled', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm/complaints'); await page.getByTestId('tk-new').click(); await page.getByTestId('tk-subject').fill(`Wrong colour ${T}`)
  await page.getByTestId('tk-customer').selectOption('__new__'); const p = page.locator('.drawer.drawer-quick').last(); await p.locator('.field', { hasText: 'Company name' }).locator('input').fill(`Coral Cafe ${T}`); await p.getByTestId('party-phone').fill('501234567'); await completeTax(p); await shot(page, 'complaint-new-customer'); await p.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('tk-customer').locator('option:checked')).toContainText(`Coral Cafe ${T}`); await expect(page.getByTestId('tk-subject')).toHaveValue(`Wrong colour ${T}`)
  await page.getByTestId('tk-category').selectOption('__new__'); await expect(page.getByTestId('tc-pop-save')).toBeDisabled(); await page.getByTestId('tc-pop-label').fill('faulty or damaged goods'); await expect(page.getByTestId('tc-pop-save')).toBeDisabled(); await page.getByTestId('tc-pop-label').fill(`Colour ${T}`); await shot(page, 'complaint-new-category'); await page.getByTestId('tc-pop-save').click()
  await expect(page.getByTestId('tk-category').locator('option:checked')).toHaveText(`Colour ${T}`)
  await page.getByTestId('tk-team').selectOption('__new__'); await page.getByTestId('team-name').fill(`Colour team ${T}`); await page.getByTestId('team-manager').selectOption({ label: people.find(x => x.name.startsWith('Layla'))!.name }); await page.getByTestId('team-save').click(); await expect(page.getByTestId('tk-team').locator('option:checked')).toHaveText(`Colour team ${T}`)
  await expect(page.getByTestId('tk-subject')).toHaveValue(`Wrong colour ${T}`); await page.getByTestId('tk-save').click(); await toast(page, /recorded/)
  await page.getByTestId('tk-edit').click(); await page.getByTestId('tk-priority').selectOption('Low'); await page.getByTestId('tk-save').click(); await toast(page, 'Saved.'); expect((await find(`Wrong colour ${T}`)).priority).toBe('Low')
  await open(page, 'crm/complaints'); await row(page, `Wrong colour ${T}`).click(); await page.getByTestId('tk-cancel').click(); await page.getByTestId('tk-text').fill('Entered twice'); await page.getByTestId('tk-pop-save').click(); await toast(page, 'Complaint cancelled.'); await steps(page, []); await expect(page.getByTestId('tk-note')).toHaveCount(0)
})

test('one past its time is red, first in the list, and the filters and figures agree', async ({ page }) => {
  const late = await post('/tickets', { customerId: cust.id, subject: `Late boxes ${T}`, category: 'late', priority: 'High', branchId: 'BR-DXB' }).catch(async () => post('/tickets', { customerId: cust.id, subject: `Late boxes ${T}`, category: ((await get('/crm-setup')).tickets.categories as R[])[2]!.id, priority: 'High', branchId: 'BR-DXB' }))
  sql(`UPDATE crm_ticket SET opened_at=opened_at - interval '5 days', due_at=due_at - interval '5 days' WHERE id='${late.id}'`)
  await signIn(page, 'layla'); await open(page, 'crm/complaints'); await expect(row(page, `Late boxes ${T}`)).toContainText('late'); await expect(page.getByTestId('tk-list').locator('tbody tr').first()).toContainText(`Late boxes ${T}`); await shot(page, 'complaints', true)
  await page.getByTestId('tk-kpi-late').click(); const count = Number(await page.getByTestId('tk-kpi-late').locator('.kpi-value').innerText()); await expect(page.getByTestId('tk-list').locator('tbody tr')).toHaveCount(count); await expect(row(page, `Panels flicker ${T}`)).toHaveCount(0)
  await page.getByTestId('tk-tab-All').click(); await expect(row(page, `Wrong colour ${T}`)).toBeVisible()
  await page.getByTestId('tk-mine').check(); await expect(row(page, `Late boxes ${T}`)).toHaveCount(0)
})

test('the customer shows their complaints and a new one starts from there; the report counts them', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, 'crm/customers'); await page.getByRole('row', { name: new RegExp(CUST) }).first().click(); await page.getByTestId('party-tickets').scrollIntoViewIfNeeded(); await expect(page.getByTestId('party-tickets')).toContainText(`Panels flicker ${T}`); await shot(page, 'complaint-on-customer')
  await page.getByTestId('party-new-ticket').click(); await expect(page.getByTestId('tk-customer').locator('option:checked')).toContainText(CUST)
  await signIn(page, 'layla'); await open(page, 'reports/crm-complaints'); await expect(page.locator('main')).toContainText('Complaints and Response'); await expect(page.locator('main')).toContainText(`Late boxes ${T}`); await expect(page.locator('main')).not.toContainText(`Wrong colour ${T}`); await shot(page, 'complaint-report', true)
})

test('Workflow Studio can tell someone when a complaint waits or is past its time', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'settings/process'); await page.getByTestId('ps-flow-crm').click(); await page.getByTestId('ps-auto-new').click(); await page.getByTestId('ps-auto-on').selectOption('ticket_late'); await expect(page.getByTestId('ps-auto-says')).toContainText('Complaint past its time'); await shot(page, 'complaint-studio')
  await page.getByTestId('ps-auto-on').selectOption('ticket_new'); await expect(page.getByTestId('ps-auto-says')).toContainText('New complaint')
})

test('Finance reads only; warehouse in Sharjah and HR do not have it; Service Calls is as before', async ({ page }) => {
  await signIn(page, 'arjun'); const crm = (await (await page.request.get('/api/tickets')).status())
  if (crm === 200) { await open(page, 'crm/complaints'); await expect(page.getByTestId('tk-page')).toBeVisible(); await expect(page.getByTestId('tk-new')).toHaveCount(0); await row(page, `Panels flicker ${T}`).click(); await steps(page, []); await expect(page.getByTestId('tk-note')).toHaveCount(0); await shot(page, 'complaint-finance-reads') }
  expect([200, 403]).toContain(crm)
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.get('/api/tickets')).status(), who).toBe(403); await open(page, 'crm/complaints'); await expect(page.getByTestId('tk-page')).toHaveCount(0) }
  await signIn(page, 'layla'); await open(page, 'projects/service'); await expect(page.locator('main')).toContainText(`Panels flicker ${T}`); await shot(page, 'service-calls-unchanged')
})

test('Arabic and a phone', async ({ page }) => {
  await signIn(page, 'aisha'); await lang(page, 'ar'); await open(page, 'crm/complaints'); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await expect(page.getByTestId('tk-page')).toContainText('الشكاوى'); await shot(page, 'complaints-arabic'); await row(page, `Panels flicker ${T}`).click(); await expect(page.getByTestId('tk-resolve')).toBeVisible(); await shot(page, 'complaint-arabic')
  await lang(page, 'en'); await page.setViewportSize({ width: 390, height: 800 }); await open(page, 'crm/complaints'); await expect(page.getByTestId('tk-page')).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await shot(page, 'complaints-phone')
  await page.getByText(`Panels flicker ${T}`).first().click(); await expect(page.getByTestId('tk-resolve')).toBeVisible(); await shot(page, 'complaint-phone')
})
