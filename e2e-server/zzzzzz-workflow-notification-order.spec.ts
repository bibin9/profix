import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { forgetBranches } from './branch-memory'

/* PFQA-001 on the screens: a reminder that has just come due is at the top of the bell although Finance has more than 30
   older notifications, at the moment the notification numbers get one digit longer. The older ones are written straight into
   the test database; the order, its approval and its reminder are real. Arjun (Finance) reads; Aisha (Sales) sent the order. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]*$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const sql = (q: string) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200) }
const call = async <T,>(page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return r.json() as Promise<T> }
const publish = async (page: Page, definition: object) => { await page.request.get('/api/process/setup'); await call(page, '/process/templates/pt-sales/draft', { definition }, 'put'); await call(page, '/process/templates/pt-sales/publish', { note: 'browser test' }) }
const home = async (page: Page) => { await page.goto('/'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
interface List { unread: number; rows: { id: string; docNo: string; event: string; read: boolean }[] }
const list = async (page: Page) => (await page.request.get('/api/notifications')).json() as Promise<List>
/** The bell, open, with what the server sent in it. */
const bell = async (page: Page) => { await page.getByTestId('notif-btn').click(); await expect(page.getByTestId('notif-proc').first()).toBeVisible(); return page.getByTestId('notif-proc') }
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
let NO = '', TITLE = ''

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage()
  await as(page, 'layla')
  await publish(page, { approvals: [{ id: 'ord', name: 'Every order', gate: 'sales_order.confirm', conditions: {}, levels: [{ roles: ['finance'], remindAfterHours: 4 }] }] })
  const cust = (await call<{ id: string }>(page, '/customers', { name: `Creek Lighting ${Date.now() % 100000}`, creditLimit: 500000 })).id
  await as(page, 'aisha')
  const o = await call<{ id: string; docNo: string }>(page, '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-18', qty: 20 }] })
  await call(page, '/approvals', { docType: 'sales_order', docId: o.id })
  NO = o.docNo; TITLE = `Reminder: Sales order ${NO} still needs approval`
  // 45 older notifications that end just before the next power of ten: the reminder is the first with one digit more
  const last = Number(sql('SELECT coalesce(max(id), 0) FROM notification')); let next = 100
  while (next - 46 < last) next *= 10
  sql(`SELECT setval(pg_get_serial_sequence('notification', 'id'), ${next - 46})`)
  sql(`INSERT INTO notification (company_id, user_id, event, title, body, created_at) SELECT u.company_id, u.id, 'approval.approved', 'Older notification ' || n, 'Test data', now() - interval '1 day' FROM app_user u, generate_series(1, 45) n WHERE u.email = 'arjun@marwacoast.example' ORDER BY n`)
  sql(`UPDATE approval_request SET level_started_at = now() - interval '5 hours' WHERE doc_id = '${o.id}'`)
  await page.request.get('/api/approvals/tasks?box=sent') // the same check as the server's timer
  expect(Number(sql(`SELECT min(id) FROM notification WHERE doc_no = '${NO}' AND event = 'approval.reminder'`))).toBeGreaterThanOrEqual(next)
  await page.close()
})
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await as(page, 'layla'); await publish(page, {}); await page.close() })

test('the reminder is the first of the bell, over 45 older ones; it opens its order and is read, the others stay unread', async ({ page }) => {
  await as(page, 'arjun'); await home(page)
  const was = await list(page)
  expect(was.rows[0]).toMatchObject({ docNo: NO, event: 'approval.reminder', read: false })
  expect(was.rows.length).toBeGreaterThan(45)
  const rows = await bell(page)
  await expect(rows.first()).toContainText(TITLE); await expect(rows.first()).not.toHaveClass(/read/); await expect(rows).toHaveCount(30)
  await shot(page, 'nf-01-finance-bell-newest-first')
  await rows.first().getByRole('button').click()
  await expect(page.getByTestId('proc-box')).toBeVisible(); await expect(page.locator('.drawer').last()).toContainText(NO); await expect(page.getByTestId('proc-approve')).toBeVisible()
  await shot(page, 'nf-02-finance-opens-the-order')
  await expect.poll(async () => (await list(page)).unread).toBe(was.unread - 1)
  await home(page); const again = await bell(page)
  await expect(again.first()).toContainText(TITLE); await expect(again.first()).toHaveClass(/read/); await expect(again.nth(1)).not.toHaveClass(/read/)
})

test('Sales, the Owner and HR are not told, in the bell or by the server', async ({ page }) => {
  for (const who of ['aisha', 'layla', 'mariam']) {
    await as(page, who); expect((await list(page)).rows.filter(r => r.docNo === NO && r.event === 'approval.reminder'), who).toEqual([])
    await home(page); await page.getByTestId('notif-btn').click(); await expect(page.locator('.notif-pop')).toBeVisible(); await expect(page.locator('.notif-pop').getByText(TITLE)).toHaveCount(0)
  }
})

test('tablet, phone, Arabic and dark: the reminder is on top and inside the screen; the keyboard opens the bell, reaches it and closes it', async ({ page }) => {
  await as(page, 'arjun')
  for (const [name, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1180], ['phone', 390, 844]] as const) {
    await page.setViewportSize({ width, height }); await home(page)
    const btn = page.getByTestId('notif-btn'); await btn.focus(); await page.keyboard.press('Enter')
    const first = page.getByTestId('notif-proc').first().getByRole('button'); await expect(first).toContainText(TITLE)
    await expect(first).toBeInViewport(); expect(await wide(page), name).toBeLessThanOrEqual(0)
    for (let i = 0; i < 3 && !(await first.evaluate(e => e === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(first).toBeFocused(); expect(await first.evaluate(e => { const s = getComputedStyle(e); return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 || s.boxShadow !== 'none' }), `${name}: focus is seen`).toBe(true)
    await shot(page, `nf-03-${name}-keyboard-focus`)
    await page.keyboard.press('Escape'); await expect(page.locator('.notif-pop')).toHaveCount(0); await expect(btn).toBeFocused()
  }
  await page.setViewportSize({ width: 1440, height: 900 }); await home(page)
  await page.getByTestId('lang-toggle').click(); await page.getByTestId('user-menu').click(); await page.getByTestId('dark-toggle').click(); await page.keyboard.press('Escape'); await home(page)
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect((await bell(page)).first()).toContainText(NO); await shot(page, 'nf-04-arabic-dark')
})

test('Mark all as read: the server counts none unread, the newest stays first', async ({ page }) => {
  await as(page, 'arjun'); await home(page); await bell(page)
  await page.getByTestId('notif-read').click(); await expect.poll(async () => (await list(page)).unread).toBe(0)
  await home(page); const rows = await bell(page); await expect(rows.first()).toContainText(TITLE); await expect(rows.first()).toHaveClass(/read/); await expect(rows.last()).toHaveClass(/read/)
})
