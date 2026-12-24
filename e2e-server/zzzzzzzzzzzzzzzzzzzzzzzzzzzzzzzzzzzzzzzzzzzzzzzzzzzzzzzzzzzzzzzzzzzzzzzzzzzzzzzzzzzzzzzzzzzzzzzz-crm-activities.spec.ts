import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 1, activities: visits and emails, a repeating call done and skipped, the calendar (month, week, day, drag, a
   phone), My Work for a salesperson and their manager, the reminder in the bell, and the settings. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 40
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await expect(page.locator('h1').first()).toBeVisible() }
interface A { id: string; no: string; subject: string; type: string; due: string; time: string | null; status: string; repeat: string | null; location: string | null; remindMin: number | null }
test.describe.configure({ mode: 'serial' })
let api: APIRequestContext, aisha = ''
const acts = async (subject: string) => ((await (await api.get('/api/activities')).json()) as A[]).filter(a => a.subject === subject)
const about = async (page: Page) => { await page.getByTestId('act-rel-kind').selectOption('customer'); await page.getByTestId('act-rel').selectOption('c5') }
const VISIT = `Measure the ballroom ${T}`, CALL = `Weekly stock call ${T}`, LATE = `Send samples ${T}`
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = ((await (await api.get('/api/crm-setup')).json()) as { people: { id: string; name: string }[] }).people.find(p => p.name === 'Aisha Karim')!.id
})
test.afterAll(async () => { await api.dispose() })

test('sales: books a visit with its place and a reminder, and a call that repeats', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/activities')
  await page.getByTestId('act-new-Visit').click()
  await page.getByTestId('act-subject').fill(VISIT); await page.getByTestId('act-where').fill('Creek Hotel, Deira'); await about(page)
  await page.getByTestId('act-time').fill('10:30'); await page.getByTestId('act-remind').selectOption('60')
  await shot(page, 'sales-new-visit')
  await page.getByTestId('act-save').click(); await expect(toast(page)).toContainText(/scheduled|saved|booked/i)
  const [v] = await acts(VISIT); expect(v).toMatchObject({ type: 'Visit', location: 'Creek Hotel, Deira', remindMin: 60, time: '10:30' })
  await go(page, 'crm/activities'); await page.getByTestId('act-new-Call').click()
  await page.getByTestId('act-subject').fill(CALL); await about(page); await page.getByTestId('act-repeat').selectOption('Weekly'); await page.getByTestId('act-repeat-until').fill(day(30))
  await shot(page, 'sales-repeating-call')
  await page.getByTestId('act-save').click(); await expect(toast(page)).toContainText(/scheduled|saved|booked/i)
  await go(page, 'crm/activities'); await page.getByTestId('act-new-Email').click(); await expect(page.getByTestId('act-where')).toHaveCount(0); await expect(page.getByText('Direction')).toBeVisible()
})

test('sales: My Work marks it done, the next date is booked, and one date is skipped', async ({ page }) => {
  await api.post('/api/activities', { data: { type: 'Task', subject: LATE, due: day(-1), ownerId: aisha, priority: 'High', related: { kind: 'customer', id: 'c5' }, owner: 'Aisha Karim' } })
  await signIn(page, 'aisha'); await go(page, 'crm/my-work')
  await expect(page.getByTestId('mw-due')).toContainText(LATE); await expect(page.getByTestId('mw-due')).toContainText(CALL); await expect(page.getByTestId('mw-due')).toContainText(VISIT)
  await expect(page.getByTestId('mw-who')).toBeVisible()
  await shot(page, 'sales-my-work')
  const [c] = await acts(CALL)
  await page.getByTestId(`mw-done-${c.no}`).click(); await page.getByTestId('act-done-outcome').fill('Ordered 40 panels'); await shot(page, 'sales-my-work-done-inline')
  await page.getByTestId('act-done-save').click(); await expect(page.getByTestId(`mw-${c.no}`)).toHaveCount(0)
  const next = (await acts(CALL)).find(a => a.status === 'Open')!; expect(next.due).toBe(day(7))
  await expect(page.getByTestId('mw-week')).toContainText(CALL)
  await page.getByTestId(`mw-cancel-${next.no}`).click(); await expect(page.getByTestId('act-cancel-ask')).toBeVisible(); await shot(page, 'sales-skip-or-stop-repeating')
  await page.getByTestId('act-skip-one').click(); await expect(page.getByTestId('act-cancel-ask')).toHaveCount(0)
  expect((await acts(CALL)).find(a => a.status === 'Open')!.due).toBe(day(14))
})

test('sales: the calendar shows them, one is dragged to another day, and a day is clicked to book', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/activities'); await page.getByTestId('act-view-calendar').click()
  const [v] = await acts(VISIT)
  await page.getByTestId('cal-span-week').click(); await expect(page.getByTestId(`cal-${v.no}`)).toBeVisible(); await shot(page, 'sales-calendar-week')
  // another day of the same week
  const dow = (new Date(`${day(0)}T00:00:00Z`).getUTCDay() + 6) % 7, to = day(dow === 6 ? -1 : 1)
  await page.getByTestId(`cal-${v.no}`).dragTo(page.getByTestId(`cal-day-${to}`)); await expect(toast(page)).toContainText('moved')
  expect((await acts(VISIT))[0]).toMatchObject({ due: to, time: '10:30', location: 'Creek Hotel, Deira', remindMin: 60 })
  await page.getByTestId('cal-span-month').click(); await expect(page.getByTestId(`cal-day-${to}`)).toContainText(/\d/); await shot(page, 'sales-calendar-month')
  await page.getByTestId(`cal-day-${to}`).locator('.cal-num').click()
  await expect(page.getByTestId('cal-hour-10')).toContainText(VISIT); await shot(page, 'sales-calendar-day')
  await page.getByTestId('cal-hour-14').hover(); await page.getByTestId(`cal-add-${to}-14`).click()
  await expect(page.getByTestId('act-time')).toHaveValue('14:00'); await expect(page.getByTestId('act-due')).toHaveValue(to)
  await page.keyboard.press('Escape'); await go(page, 'crm/activities'); await expect(page.getByTestId('act-calendar')).toBeVisible()
  await page.getByTestId('act-view-list').click(); await expect(page.getByTestId('act-list')).toBeVisible()
})

test('sales: a deal takes a visit and an email from its own panel', async ({ page }) => {
  const r = await api.post('/api/deals', { data: { title: `Lobby lights ${T}`, customerId: 'c5', expectedClose: day(-1), wh: 'WH-DXB-MAIN', amount: '9000', ownerId: aisha } }); expect(r.ok(), await r.text()).toBe(true)
  await signIn(page, 'aisha'); await go(page, 'crm/my-work'); await expect(page.getByTestId('mw-deals')).toContainText('Past its close date'); await expect(page.getByTestId('mw-deals')).toContainText('No next step booked')
  await page.getByTestId('mw-deals').getByText(`Lobby lights ${T}`).first().click()
  await expect(page.getByTestId('ap-visit')).toBeVisible(); await page.getByTestId('ap-email').click()
  await expect(page.getByTestId('act-type-Email')).toHaveAttribute('aria-checked', 'true'); await page.getByTestId('act-subject').fill(`Send offer ${T}`); await page.getByTestId('act-save').click()
  await expect(toast(page)).toContainText(/scheduled|saved|booked/i); expect((await acts(`Send offer ${T}`))[0].type).toBe('Email')
})

test('owner: sees a colleague\'s work, and sets when an overdue one is reported', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/my-work'); await expect(page.getByTestId('mw-due')).not.toContainText(LATE)
  await page.getByTestId('mw-who').selectOption({ label: 'Aisha Karim' }); await expect(page.getByTestId('mw-due')).toContainText(LATE); await shot(page, 'owner-work-of-aisha')
  await go(page, 'crm/settings'); await page.getByTestId('escalate-days').fill('91'); await expect(page.getByTestId('escalate-save')).toBeDisabled()
  await page.getByTestId('escalate-days').fill('3'); await shot(page, 'owner-report-overdue-after'); await page.getByTestId('escalate-save').click(); await expect(toast(page)).toContainText('Saved')
  await expect(page.getByTestId('escalate-save')).toHaveCount(0); await expect(page.getByTestId('inactive-days')).toHaveValue('14')
  await page.getByTestId('escalate-days').fill('2'); await page.getByTestId('escalate-save').click(); await expect(page.getByTestId('escalate-save')).toHaveCount(0)
})

test('sales: the reminder comes in the bell and opens My Work', async ({ page }) => {
  test.setTimeout(150_000) // waits up to 80 seconds for the server's own look
  // due now: the server looks every minute
  const now = new Date(Date.now() + 4 * 3600e3 - 60e3).toISOString().slice(11, 16)
  await api.post('/api/activities', { data: { type: 'Call', subject: `Ring the hotel ${T}`, due: day(0), time: now, ownerId: aisha, owner: 'Aisha Karim', priority: 'Normal', related: { kind: 'customer', id: 'c5' }, remindMin: 0 } })
  await expect.poll(async () => { const c = await page.request.post('http://localhost:4100/api/auth/login', { data: { email: 'aisha@marwacoast.example', password: PW } }); return c.ok() ? JSON.stringify(await (await page.request.get('http://localhost:4100/api/notifications')).json()).includes(`Ring the hotel ${T}`) : false }, { timeout: 80_000, intervals: [5000] }).toBe(true)
  await signIn(page, 'aisha'); await page.getByTestId('notif-btn').click(); await expect(page.getByText(`Ring the hotel ${T}`).first()).toBeVisible(); await shot(page, 'sales-reminder-in-the-bell')
  await page.getByText(`Ring the hotel ${T}`).first().click(); await expect(page).toHaveURL(/crm\/my-work/)
})

test('warehouse and HR: no CRM rights, no My Work; finance may look but not change', async ({ page }) => {
  await signIn(page, 'arjun'); await go(page, 'crm/activities')
  await expect(page.getByTestId('act-new-Visit')).toHaveCount(0)
  await page.getByTestId('act-view-calendar').click(); await expect(page.locator('.cal-add')).toHaveCount(0); await shot(page, 'finance-calendar-read-only')
  await go(page, 'crm/my-work'); await expect(page.getByTestId('mw-new')).toHaveCount(0)
  await signIn(page, 'mariam'); await page.goto('/#/crm/my-work'); await expect(page.getByTestId('mw-due')).toHaveCount(0)
})

test('phone: the month shows how many, a tap opens the day, and My Work fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'aisha')
  await go(page, 'crm/activities'); await page.getByTestId('act-view-calendar').click(); await shot(page, 'phone-calendar-month')
  await page.getByTestId(`cal-day-${day(0)}`).locator('.cal-num').click(); await expect(page.getByTestId('cal-hour-10')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await go(page, 'crm/my-work'); await shot(page, 'phone-my-work'); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
})
